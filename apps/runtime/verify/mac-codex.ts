// Synthetic shared-Mac source only. Never consult an installed client or personal configuration.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {createServer, request} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {CaptureContext} from '@jimmie-potts/app-verify';
import {sessionEntityId, type Session30Record} from '@jimmie-potts/event-contracts/v2/families';
import type {Page, Locator} from 'playwright';
import {SdkError, connectRemote} from '@jimmie-potts/sdk';
import {CodexAttentionPublisher} from '../src/read-receipts/codex-attention-publisher.js';
import {CodexReadObserver} from '../src/read-receipts/codex-observer.js';
import {producerCredentialId, producerSource} from '../src/hook/index.js';
import {tokenDigest, REQUEST_HEADER, type EdgeCredential} from '../src/index.js';
import {configDirOf, credentialsOf, partTokensOf} from './paths.js';
import {HARNESS_PATH} from './protocol.js';

const SOURCE = {provider: 'codex', client: 'local', hostId: 'mac-mini', sourceId: 'codex-local-hooks'} as const;
const hook = fileURLToPath(new URL('../../bin/mac-codex-hook.mjs', import.meta.url));
const tokenFile = (data: string) => join(configDirOf(data), 'mac-producer-token');
export async function prepareMacCodex(data: string): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const file = credentialsOf(data);
  const grants = JSON.parse(await readFile(file, 'utf8')) as {credentials: EdgeCredential[]};
  grants.credentials.push({id: producerCredentialId(SOURCE), source: producerSource(SOURCE), digest: tokenDigest(token), scopes: ['ingest']});
  await writeFile(file, JSON.stringify(grants), {mode: 0o600});
  await writeFile(tokenFile(data), token, {mode: 0o600});
}
async function invoke(file: string, payload: object): Promise<{quiet: boolean; elapsed: number}> {
  const started = performance.now();
  const child = spawn(process.execPath, [hook, file], {stdio: ['pipe', 'pipe', 'pipe']});
  const finished = new Promise<{quiet: boolean; elapsed: number}>(resolve => {
    let output = false;
    child.stdout.on('data', () => {output = true;}); child.stderr.on('data', () => {output = true;});
    const timer = setTimeout(() => child.kill('SIGKILL'), 4500);
    child.once('error', () => {clearTimeout(timer); resolve({quiet: false, elapsed: performance.now() - started});});
    child.once('exit', (code, signal) => {clearTimeout(timer); resolve({quiet: !output && code === 0 && signal === null, elapsed: performance.now() - started});});
  });
  child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify(payload));
  return finished;
}
async function status(url: string, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<number> {
  return new Promise((resolve, reject) => {
    const call = request(new URL(path, url), {method, headers, timeout: 2000}, answer => {answer.resume(); answer.once('end', () => resolve(answer.statusCode ?? 0));});
    call.once('timeout', () => call.destroy(new Error('deadline'))); call.once('error', reject); call.end();
  });
}
async function until(test: () => Promise<boolean>, ms = 5000): Promise<boolean> {
  const end = performance.now() + ms;
  while (performance.now() < end) {if (await test()) return true; await new Promise(r => setTimeout(r, 25));}
  return false;
}
export async function captureMacCodex(t: CaptureContext): Promise<void> {
  const page = t.page as Page;
  const label = async (text: string) => page.evaluate(text => {
    let box = document.getElementById('portable-review-label');
    if (!box) {
      box = document.createElement('div'); box.id = 'portable-review-label';
      box.style.cssText = 'position:fixed;top:12px;left:12px;z-index:2147483647;padding:10px 16px;background:#10263f;color:white;border:2px solid #83c7ff;border-radius:8px;font:16px system-ui;pointer-events:none';
      document.body.append(box);
    }
    box.textContent = text;
  }, text);
  const show = async (target: Locator, text: string) => {
    await target.scrollIntoViewIfNeeded(); await label(text);
    await target.evaluate(element => {element.scrollIntoView({block: 'center'}); (element as HTMLElement).style.outline = '3px solid #58a6ff';});
    await page.waitForTimeout(700);
    await t.expect(`${text}: target fits the recorded viewport`, async () => {
      const box = await target.boundingBox(), viewport = page.viewportSize();
      return box !== null && viewport !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height;
    });
  };
  const click = async (control: Locator, text: string) => {
    await show(control, text);
    const target = await control.boundingBox();
    if (!target) throw new Error('review control is outside the viewport');
    await page.evaluate(() => {
      const pointer = document.createElement('div'); pointer.id = 'portable-review-pointer';
      pointer.style.cssText = 'position:fixed;left:20px;top:20px;width:18px;height:18px;border:3px solid #58a6ff;background:#10263f;border-radius:50%;transform:translate(-50%,-50%);z-index:2147483647;pointer-events:none';
      document.body.append(pointer);
      document.addEventListener('pointermove', event => {pointer.style.left = `${event.clientX}px`; pointer.style.top = `${event.clientY}px`;});
    });
    const reduced = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    await page.mouse.move(20, 20);
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, {steps: reduced ? 1 : 8});
    await page.waitForTimeout(400);
    await page.locator('#portable-review-pointer').evaluate(element => {(element as HTMLElement).style.border = '6px solid #ffcf66';});
    await control.click();
    await page.waitForTimeout(250);
    await page.evaluate(() => document.getElementById('portable-review-pointer')?.remove());
  };
  const origin = new URL(t.url).origin, token = await readFile(tokenFile(t.dataDir), 'utf8');
  const tokens = JSON.parse(await readFile(partTokensOf(t.dataDir), 'utf8')) as Record<string, string>;
  const producer = join(configDirOf(t.dataDir), 'mac-producer.json');
  const write = (port?: number) => writeFile(producer, JSON.stringify({enabled: true, qualified: true, source: SOURCE,
    endpoint: `${port === undefined ? origin : `http://127.0.0.1:${port}`}/api/monitor/v1/events`, token}), {mode: 0o600});
  await write();
  const records = async (): Promise<Session30Record[]> => {
    const answer = await fetch(new URL('/api/v2/families/session', origin), {headers: {authorization: `Bearer ${tokens.reader}`}, signal: AbortSignal.timeout(2000)});
    if (answer.status !== 200) throw new Error('synthetic reader refused');
    return (await answer.json() as {records: Session30Record[]}).records;
  };
  const raw = {session_id: 'portable-root', turn_id: 'portable-turn', source: 'startup', prompt: 'PRIVATE_CANARY',
    last_assistant_message: 'PRIVATE_CANARY', cwd: '/DO_NOT_OPEN', transcript_path: '/DO_NOT_OPEN/transcript.jsonl'};
  const errors: string[] = []; page.on('pageerror', () => errors.push('page-error'));
  await page.goto(new URL('/', origin).href);
  await page.locator('main#main[data-feed="connected"]').waitFor();
  await label('Synthetic Codex lifecycle walkthrough - metadata only');
  for (const hook_event_name of ['SessionStart', 'UserPromptSubmit']) {
    const result = await invoke(producer, {...raw, hook_event_name});
    await t.expect(`${hook_event_name} hook exits silently within its budget`, () => result.quiet && result.elapsed < 4000);
  }
  await t.expect('real core records the shared local known active turn', () => until(async () => (await records()).some(r => r.identity.client === 'local' && r.identity.sessionId === raw.session_id && r.work.state === 'active' && r.turn.status === 'known' && r.turn.id === raw.turn_id)));
  await page.getByText('Mac Codex', {exact: false}).first().waitFor();
  // The root's own card: a subagent's card also names the Mac Codex feed.
  const rootId = sessionEntityId({...SOURCE, sessionId: raw.session_id});
  const card = page.locator(`article.agent-status-card[data-session="${rootId}"]`);
  const working = card.locator('.chip[data-chip="working"]');
  await working.waitFor();
  await show(working, 'Synthetic turn started: observe Working');
  await t.expect('dashboard card renders the active shared local turn as Working', async () => await working.innerText() === 'Working' && await working.isVisible());
  // The selected native connection is synthetic. The publisher, gateway, owner and cards are real.
  let observing = false;
  const publisher = new CodexAttentionPublisher(producer, state => {observing = state === 'observing';});
  await publisher.enrollment;
  const observer = new CodexReadObserver({bind: () => undefined, accept: () => {},
    onReady: () => {publisher.initialized();}, onAttention: fact => {publisher.accept(fact);}, onGap: () => {publisher.gap();}});
  const frame = (direction: 'client' | 'server', message: object) => {observer.observe(direction, Buffer.from(JSON.stringify(message) + '\n'));};
  const approval = card.locator('.chip[data-chip="approval"]');
  const rootWaits = async () => (await records()).find(record => record.id === rootId)?.attention.items;
  try {
    frame('client', {id: 1, method: 'initialize', params: {clientInfo: {name: 'Codex Desktop'}}});
    frame('server', {id: 1, result: {userAgent: 'synthetic'}});
    await t.expect('the synthetic Desktop and lifecycle producer are enrolled', () => until(() => Promise.resolve(observing)));
    const threadId = raw.session_id, turnId = raw.turn_id;
    await label('Demo · Two approval requests arrive together');
    for (const id of [1, '1']) frame('server', {id, method: 'item/commandExecution/requestApproval',
      params: {threadId, turnId, command: 'PRIVATE_CANARY'}});
    await t.expect('two routed requests reach the core', () => until(async () => (await rootWaits())?.length === 2));
    const both = await rootWaits();
    const first = both?.[0]?.id, second = both?.[1]?.id;
    await t.expect('number and string IDs establish distinct requests', () =>
      first?.status === 'known' && second?.status === 'known' && first.id !== second.id);
    await approval.waitFor();
    await t.expect('the dashboard names the routed approval', async () => await approval.innerText() === 'Waiting for approval');
    await show(approval, 'Demo · Approval needed while both requests are open');
    const answer = (requestId: string | number) => frame('server', {method: 'serverRequest/resolved', params: {threadId, requestId}});
    await label('Demo · The second request ends first');
    answer('1');
    await t.expect('only the first approval remains', () => until(async () => {
      const pending = await rootWaits(), remaining = pending?.[0]?.id;
      return pending?.length === 1 && remaining?.status === 'known' && first?.status === 'known' && remaining.id === first.id;
    }));
    await show(approval, 'Demo · The first request still needs attention');
    await label('Demo · The last request ends while work continues');
    answer(1);
    await t.expect('the active turn loses its last routed wait', () => until(async () => (await rootWaits())?.length === 0));
    await working.waitFor();
    await show(working, 'Demo · Back to Working before the turn ends');
  } finally {
    publisher.close();
    observer.close();
  }
  // A hook-only Codex approval carries no request ID (#1867): it is raised on its turn and forgotten at that turn's Stop.
  await label('Demo · Send a PermissionRequest without an ID');
  const asked = await invoke(producer, {...raw, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: {command: 'PRIVATE_CANARY'}});
  await t.expect('PermissionRequest publishes silently', () => asked.quiet && asked.elapsed < 4000);
  await t.expect('real core records an approval without a request ID on the running turn', () => until(async () => (await records()).some(r =>
    r.identity.sessionId === raw.session_id && r.attention.items.length === 1 && r.attention.items[0]?.kind === 'approval' &&
    r.attention.items[0].id.status === 'unknown' && r.attention.items[0].turn.status === 'known' && r.attention.items[0].turn.id === raw.turn_id)));
  await approval.waitFor();
  await show(approval, 'Demo · An unidentified request shows Check approval');
  await t.expect('the dashboard keeps the unidentified approval visible for checking', async () => await approval.innerText() === 'Check approval');
  // A subagent is its own session under the root, with no turn of its own.
  await label('Send synthetic SubagentStart; observe the child session');
  const agent = {...raw, agent_id: 'portable-agent', agent_type: 'PRIVATE_CANARY', agent_transcript_path: '/DO_NOT_OPEN/agent.jsonl'};
  const spawned = await invoke(producer, {...agent, hook_event_name: 'SubagentStart'});
  await t.expect('SubagentStart publishes silently', () => spawned.quiet && spawned.elapsed < 4000);
  await t.expect('real core records the child under the root with no borrowed turn', () => until(async () => (await records()).some(r =>
    r.identity.sessionId === agent.agent_id && r.parent.status === 'known' && r.parent.identity.sessionId === raw.session_id &&
    r.turn.status === 'unknown' && r.work.state === 'active')));
  await t.expect('the root counts its working child', () => until(async () => (await records()).some(r => r.identity.sessionId === raw.session_id && r.relationships.children.working === 1)));
  const childCard = page.locator(`article.agent-status-card[data-session="${sessionEntityId({...SOURCE, sessionId: agent.agent_id})}"]`);
  const childWorking = childCard.locator('.chip[data-chip="working"]');
  await childWorking.waitFor();
  await show(childWorking, 'Subagent started: its own card shows Working');
  await label('Send synthetic SubagentStop; the child stops working');
  const stopped = await invoke(producer, {...agent, hook_event_name: 'SubagentStop', last_assistant_message: 'PRIVATE_CANARY'});
  await t.expect('SubagentStop publishes silently', () => stopped.quiet && stopped.elapsed < 4000);
  await t.expect('the root has no working or unconfirmed children', () => until(async () => (await records()).some(r =>
    r.identity.sessionId === raw.session_id && r.relationships.children.working === 0 && r.relationships.children.unconfirmed === 0)));
  await t.expect('the child is idle without an unread notice', async () => (await records()).some(r =>
    r.identity.sessionId === agent.agent_id && r.work.state === 'idle' && r.turn.status === 'unknown' && r.outcome.notices.length === 0));
  const childIdle = childCard.locator('.chip[data-chip="idle"]');
  await childIdle.waitFor();
  await show(childIdle, 'Stopped subagent is idle and leaves no unread reply');
  const unread = page.locator('.agent-summary div').filter({hasText: 'Unread'}).first().locator('strong');
  await t.expect('the dashboard still has zero unread replies', async () => await unread.innerText() === '0');
  await t.expect('the approval still waits: a child\'s stop is not its parent\'s turn end', async () => (await records()).some(r => r.identity.sessionId === raw.session_id && r.attention.items.length === 1));
  await label('Send synthetic Stop; observe the retained Finished notice');
  const ended = await invoke(producer, {...raw, hook_event_name: 'Stop'});
  await t.expect('Stop publishes silently', () => ended.quiet);
  await t.expect('real core retains the completed unread notice and forgets the turn\'s approval', () => until(async () => (await records()).some(r =>
    r.identity.sessionId === raw.session_id && r.work.state === 'idle' && r.attention.items.length === 0 && r.outcome.notices.some(n => n.kind === 'turn-ended'))));
  const finished = card.locator('.chip[data-chip="finished"]');
  await finished.waitFor();
  await t.expect('dashboard card renders Finished unread', async () => await finished.innerText() === 'Finished · unread');
  await show(finished, 'Finished notice remains unread');
  const beforeExcluded = JSON.stringify(await records());
  for (const [index, payload] of [{...raw, hook_event_name: 'Stop', agent_id: 'child'}, {...raw, hook_event_name: 'SessionStart', source: 'compact'},
    {...raw, hook_event_name: 'PermissionRequest', agent_id: 'child'}, {...raw, hook_event_name: 'PreToolUse'}].entries()) {
    payload.session_id = `excluded-root-${index}`; payload.turn_id = `excluded-turn-${index}`;
    const result = await invoke(producer, payload); await t.expect('excluded input is silent', () => result.quiet);
    await t.expect('distinct excluded identity creates no record and leaves the original unchanged', async () => JSON.stringify(await records()) === beforeExcluded);
  }
  await t.expect('excluded events and private content do not enter retained core records', async () => {
    const found = await records(), text = JSON.stringify(found);
    return found.length === 2 && !/PRIVATE_CANARY|DO_NOT_OPEN/.test(text) && !text.includes(token);
  });
  for (const scope of ['read', 'control', 'admin']) await t.expect(`ingest credential cannot acquire ${scope}`, async () =>
    await status(origin, `/api/v2/authority?scope=${scope}`, {authorization: `Bearer ${token}`}) === 403);
  await t.expect('bad bearer is unauthenticated', async () => await status(origin, '/api/v2/authority?scope=read', {authorization: 'Bearer invalid-synthetic'}) === 401);
  await t.expect('credential cannot connect as another SDK source', async () => {
    try {const remote = await connectRemote({url: origin, source: 'bunny/parts/foreign-source', token}); await remote.close(); return false;}
    catch (error) {return error instanceof SdkError && error.body.error.code === 'forbidden';}
  });
  await t.expect('raw unwanted Host is refused', async () => await status(origin, '/', {host: 'invalid.example'}) === 403);
  await t.expect('unwanted browser Origin is refused', async () => await status(origin, '/api/v2/browser/session',
    {origin: 'http://invalid.example', [REQUEST_HEADER]: '1', 'sec-fetch-site': 'same-origin'}, 'POST') === 403);
  let attempts = 0;
  const stalled = createServer(req => {attempts += 1; req.resume();});
  stalled.listen(0, '127.0.0.1'); await once(stalled, 'listening');
  try {
    await write((stalled.address() as {port: number}).port);
    const result = await invoke(producer, {...raw, hook_event_name: 'Stop'});
    await t.expect('stalled receiver sees one attempt and hook fails open within its budget', () => result.quiet && result.elapsed < 4000 && attempts === 1);
  } finally {stalled.closeAllConnections(); await new Promise<void>(resolve => stalled.close(() => resolve())); await write();}
  const harness = t.endpoints.harness;
  if (harness === undefined) throw new Error('synthetic harness unavailable');
  await label('Simulate receiver loss; the hook must return quietly');
  const restarting = fetch(new URL(`${HARNESS_PATH}/restart`, harness), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({holdMs: 4000})});
  await t.expect('selected synthetic receiver is actually unavailable', () => until(async () => {
    try {await fetch(new URL('/api/v2/health', origin), {signal: AbortSignal.timeout(200)}); return false;} catch {return true;}
  }));
  const offline = await invoke(producer, {...raw, session_id: 'offline-root', hook_event_name: 'UserPromptSubmit'});
  await t.expect('unavailable receiver leaves hook silent and bounded', () => offline.quiet && offline.elapsed < 4000);
  await t.expect('same synthetic core restarts', async () => (await restarting).ok);
  await page.getByRole('button', {name: 'Sign in again', exact: true}).waitFor();
  const signIn = page.getByRole('button', {name: 'Sign in again', exact: true});
  await click(signIn, 'Click Sign in again after the simulated restart');
  await page.locator('main#main[data-feed="connected"]').waitFor();
  await page.getByText('Mac Codex', {exact: false}).first().waitFor();
  await show(finished, 'Feed recovered; the retained finished turn still shows unread');
  await t.expect('recovered card preserves Finished: a restart makes only running work uncertain (#1865)', async () => await finished.innerText() === 'Finished · unread');
  await click(card.locator('summary'), 'Open the recovered card to inspect its retained notice');
  const notice = card.getByText('Turn portable-turn ended', {exact: true});
  await notice.waitFor();
  await show(notice, 'Original turn-ended notice retained');
  await t.expect('retained record survives and lost observation is not invented', async () => {
    const found = await records(), root = found.find(r => r.identity.sessionId === raw.session_id);
    return found.length === 2 && root !== undefined && root.outcome.notices.some(n => n.kind === 'turn-ended') &&
      found.some(r => r.identity.sessionId === agent.agent_id && r.parent.status === 'known');
  });
  await t.expect('rendered page has no private input, token or JavaScript failure', async () => {
    const text = await page.locator('body').innerText(); return !/PRIVATE_CANARY|DO_NOT_OPEN/.test(text) && !text.includes(token) && errors.length === 0;
  });
  await t.attach('checks.json', JSON.stringify({synthetic: true, physical: false, metadataOnly: true,
    components: {actual: ['runtime-core', 'gateway', 'dashboard', 'chromium', 'mac-codex-hook-wrapper'], simulated: ['Codex-input', 'source-identities', 'grants', 'device-transports'], installedClients: false},
    recording: 'synthetic-input walkthrough with review-only labels and pointer cues',
    scopesRefused: ['read', 'control', 'admin'],
    approval: {raised: true, clearedAtStop: true}, subagent: {parentKnown: true, turn: 'unknown'},
    excludedInputs: ['child-stop', 'compact', 'child-permission', 'pre-tool-use'], sourceBinding: true, rawHostRefused: true, originRefused: true,
    stalledAttempts: attempts, offlineFailOpen: true, browserRecovery: true, retainedNotice: true}));
}
