// Whether the service is in step with the network's time.
//
// The operator says it with every dashboard (`sync`), and with `describe` when
// the dashboard cannot be given at all — a pool that is not there yet has none.
// While it is not `ready` the operator takes nothing that changes anything, from
// anyone; the page says so in one place and offers no such action. What the
// page was told before is never kept past a refresh that did not confirm it:
// no answer is "not known", and not known is not ready.
const STATES=new Set(['ready','syncing','not_set_up','fault']);
// The operator's word, or null where it is not one.
export function checkSync(value) {
  if (!value||typeof value!=='object'||!STATES.has(value.state)) return null;
  for (const key of ['head_time_ms','allowed_ms']) {
    if (value[key]!==null&&value[key]!==undefined&&!Number.isSafeInteger(value[key])) return null;
  }
  return {state:value.state,head_time_ms:value.head_time_ms??null,allowed_ms:value.allowed_ms??null};
}
// The word shown (`state.sync`). It is said by two calls, the dashboard and
// `describe`, asked beside each other: every asking takes its turn (`ask`),
// and what came of it — a word, or null where none was given — is taken
// (`take`) only if nothing asked after it was. So a late `ready` never covers
// a newer `syncing`, nor the reverse, nor does a late failure either.
export function createSyncWord(state) {
  let asked=0,taken=0;
  return {
    ask:()=>++asked,
    take(turn,word) {
      if (turn<=taken) return false;
      taken=turn;state.sync=word;
      return true;
    },
  };
}
// `state.sync`: undefined before the first refresh, null when not known.
export const inStep=state=>state?.sync?.state==='ready';
// The actions of the page that change something, or make a change ready to
// sign (forms are all of them). Opening a form or a history is not one.
export const CHANGING=new Set(['confirm-action','cancel-order','withdraw','cancel-unmint','exclusion','release-rentals']);
const PAUSED='form[data-form] [type="submit"],'+[...CHANGING].map(action=>'[data-action="'+action+'"]').join(',');
// After the page is drawn: what changes something is not offered while out of step.
export function pause(root,state) {
  if (inStep(state)) return;
  for (const control of root.querySelectorAll(PAUSED)) control.disabled=true;
}
// The one notice. Nothing before the first refresh has said anything.
export function syncNotice(state) {
  if (state.sync===undefined||inStep(state)) return '';
  const waiting=state.sync?.state==='syncing'||state.sync?.state==='not_set_up';
  return '<div class="notice warning sync-notice" role="status"><div><strong>'+(waiting?'Synchronizing':'Service unavailable')+
    '</strong><p>Actions are paused.</p></div></div>';
}
