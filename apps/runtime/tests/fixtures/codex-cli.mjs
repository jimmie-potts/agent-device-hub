// Executed by codex-cli-launch.test.ts as both sides of a disposable native session.
import {createHash} from 'node:crypto';
import {chmodSync, symlinkSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {dirname, join} from 'node:path';
import {WebSocket, WebSocketServer} from 'ws';

const [mode, ...args] = process.argv.slice(2);
const mark = (file, value = '') => writeFileSync(join(process.env.HOME, file), value);
const handoff = process.env.BUNNY_CODEX_OBSERVER_PID;
const producer = process.env.BUNNY_CODEX_LIFECYCLE_PRODUCER;
const scenario = process.env.SCENARIO;
const version = '0.163.0';
const stop = setTimeout(() => process.exit(17), 12_000);
stop.unref();

if (mode === '--no-alt-screen') {
  if (handoff || producer || args.length) process.exit(20);
  mark('fallback');
  process.exit(7);
} else if (mode === '--version') {
  mark('probed');
  process.stdout.write('codex-cli ' + (scenario === 'unknown' ? 'unknown' : version));
} else if (mode === 'app-server') {
  if (args[0] !== '--listen' || handoff !== String(process.ppid) || producer !== join(process.env.HOME, 'producer.json')) process.exit(18);
  const alias = args[1].slice('unix://'.length);
  const socket = join(dirname(alias), scenario === 'wrong-alias' || scenario === 'cancel' ? 'unrelated' : createHash('sha256').update(alias).digest('hex'));
  mark('directory', dirname(alias));
  if (scenario === 'startup') process.exit(2);
  const http = createServer();
  const app = new WebSocketServer({server: http});
  http.listen(socket, () => {
    chmodSync(socket, 0o600);
    symlinkSync(socket, alias);
  });
  let count = 0;
  app.on('connection', client => {
    const dropped = scenario === 'reconnect' && ++count === 1;
    client.on('message', raw => {
      const rpc = JSON.parse(raw);
      if (rpc.method === 'initialize') client.send(JSON.stringify({id: rpc.id, result: {userAgent: 'fixture'}}));
      if (rpc.method === 'initialized') {
        for (const id of [1, 2]) client.send(JSON.stringify({id, method: 'item/fileChange/requestApproval',
          params: {threadId: 'thread', turnId: 'turn', itemId: 'item'}}));
        if (dropped) client.close();
        else client.send(JSON.stringify({method: 'serverRequest/resolved', params: {requestId: 2, threadId: 'thread'}}));
      }
    });
  });
  process.on('SIGTERM', () => {
    mark('terminating');
    setTimeout(() => {mark('stopped'); process.exit(0);}, scenario === 'cancel' ? 500 : 0);
  });
} else if (mode === '--remote') {
  if (handoff || producer || args[1] !== '--no-alt-screen') process.exit(19);
  function open(reconnect) {
    const terminal = new WebSocket('ws+unix://' + args[0].slice('unix://'.length) + ':/');
    terminal.on('open', () => terminal.send(JSON.stringify({id: '0', method: 'initialize',
      params: {clientInfo: {name: 'codex-tui', version}, capabilities: {optOutNotificationMethods: scenario === 'opt-out' ? ['serverRequest/resolved'] : []}}})));
    terminal.on('message', raw => {
      const rpc = JSON.parse(raw);
      if (rpc.result) terminal.send(JSON.stringify({method: 'initialized'}));
      if (rpc.method === 'serverRequest/resolved') mark('ready');
    });
    if (reconnect) terminal.once('close', () => open(false));
  }
  open(scenario === 'reconnect');
  process.on('SIGTERM', () => {
    if (scenario.startsWith('stalled')) process.stdout.write('native finished', () => process.exit(9));
    else process.exit(9);
  });
}
