import {useEffect, useState} from 'react';
import type {ActivityLabelState} from '@jimmie-potts/event-contracts/v2/companions';
import type {FrontendContext} from '@jimmie-potts/sdk/frontend';
import {followCopy} from '@jimmie-potts/sdk/remote';
import type {LabelView} from '../activity/contract.js';

export const labelsPath = '/modules/companions/content/activity-labels';
export async function readLabels(api: FrontendContext['api'], before?: number): Promise<LabelView> {
  const data = await api.read(labelsPath + (before === undefined ? '' : '?beforeRevision=' + String(before))) as LabelView | undefined;
  if (data?.schema !== 'activity-labels/1.0' || !Number.isSafeInteger(data.nowMs) || !Number.isSafeInteger(data.revision) ||
    !Array.isArray(data.records) || !Array.isArray(data.zones)) throw new Error('unavailable');
  return data;
}

/** Refresh only on a user request or a change from this module's synchronized owner. */
export function useLabels({api, connected}: FrontendContext, before: number | undefined) {
  const [revision, setRevision] = useState<number>();
  const [view, setView] = useState<LabelView>();
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    setRevision(undefined);
    if (!connected) return;
    let replacing = false;
    const lost = () => {replacing = true; setRevision(undefined);};
    return followCopy<ActivityLabelState>((changed, options) => api.sync(['activity-label-state'], changed, options), {
      current: copy => {if (!replacing) setRevision(copy.states()[0]?.data.revision);},
      changed: (change, copy) => {
        if (change.type === 'synced') {replacing = false; setRevision(copy?.states()[0]?.data.revision);}
        else if (change.type === 'removed') lost();
        else if (!replacing) setRevision(change.message.data.revision);
      },
      restarted: lost,
      refused: () => {replacing = false; setRevision(undefined); setFailed(true);},
    });
  }, [api, connected]);
  useEffect(() => {
    if (!connected || revision === undefined) return;
    let active = true;
    void readLabels(api, before).then(next => {
      if (!active) return;
      if (next.revision < revision) {setFailed(true); return;}
      setView(next); setFailed(false);
    }, () => {if (active) setFailed(true);});
    return () => {active = false;};
  }, [api, connected, revision, before, refresh]);
  return {view, failed, current: connected && revision !== undefined && !failed && view !== undefined && view.revision >= revision,
    refresh: () => setRefresh(v => v + 1)};
}
