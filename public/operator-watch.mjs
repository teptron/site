// The administrator's panels, each kept by a watch of its own (watch.mjs) and
// read by the topic that tells of it (events.mjs), while it is shown:
//
// - the board (`operator`): get_operator_dashboard — the State and the
//   Settings, and nothing else shows it. The heaviest: the operator asks the
//   node for it at each reading. Under the State it is read by every turn of
//   the timer all the same: whether the signer answers is told by no event;
// - the operator's own work (`operator`) and the users' operations (`users`):
//   their two tables each. The users' work reads no board;
// - the rewards (`operator`): the indexer's numbers in them move untold;
// - the jobs the administrator signed (`operator`), in any section, by every
//   turn of the timer until they have ended — and the board with a vote or a
//   Claim & Stake among them;
// - the sessions, by a watch and a topic of their own (operator-sessions.mjs);
//   what the page itself asks for (`asked`, `opened`) it asks of them too.
//
// With no link the timer reads all that is shown, as before there were events.
//
// All of it is of the role: one lost, or given anew, ends what was under way
// and what was owed — a reading begun under the role before is nobody's
// (operator.mjs `roleTerm`), and the new one does not wait for it.
import {createWatch} from './watch.mjs';
import {canViewOperator} from './operator.mjs';
import {HEAVY_APART_MS,INSURANCE_MS} from './parts.mjs';

/// What comes from the node or the indexer moves without being told of: with
/// a live link it is read this often while it is shown.
export const UNTOLD_MS=60000;
/// The tabs that show the board; anything that is no tab is the State.
const TABS=['service','users','rewards','sessions','settings'];

/// Each `read…` reads its part and says whether it was taken; `unfinished()`:
/// whether a job is to be followed, `withBoard()`: whether one the board tells of.
export function createOperatorWatch({state,readBoard,readTables,readRewards,readJobs,unfinished,withBoard,sessions,hidden=()=>false,now,later}) {
  const role=()=>!hidden()&&canViewOperator(state);
  const tab=()=>role()&&state.route==='operator'?TABS.includes(state.operatorTab)?state.operatorTab:'overview':null;
  const followed=()=>role()&&withBoard(),parts=[];
  const kept=(read,open,insuranceMs)=>{
    const watch=createWatch({busy:()=>Boolean(state.busy),apartMs:HEAVY_APART_MS,read,open,insuranceMs,...(now&&{now}),...(later&&{later})});
    parts.push([watch,open]);return watch;
  };
  const board=kept(readBoard,()=>['overview','settings'].includes(tab())||followed(),()=>tab()==='overview'||followed()?0:UNTOLD_MS);
  const work=kept(readTables,()=>tab()==='service',INSURANCE_MS);
  const users=kept(readTables,()=>tab()==='users',INSURANCE_MS);
  const rewards=kept(readRewards,()=>tab()==='rewards',UNTOLD_MS);
  const jobs=kept(readJobs,()=>role()&&unfinished(),0);
  let term=state.roleTerm;
  // Under another role than the readings were begun for: they are over.
  function current() {
    if (term===state.roleTerm) return;
    term=state.roleTerm;
    for (const [watch] of parts) watch.over();
    sessions.over();
  }
  const all=work=>{ current();return Promise.all(parts.map(work)); };
  const told=(...watches)=>({changed() { current();for (const watch of watches) watch.changed(); }});
  const shown=()=>all(([watch,open])=>open()?watch.asked():undefined);
  return {
    topics:{operator:told(board,work,rewards,jobs),users:told(users)},
    ...told(board,work,users,rewards,jobs),
    /// The page's timer.
    refreshed:()=>Promise.all([all(([watch])=>watch.refreshed()),sessions.refreshed()]),
    /// The page itself: all that is shown, now. The sessions not under the visitor's hands.
    asked:()=>Promise.all([shown(),state.busy?sessions.refreshed():sessions.asked(false)]),
    /// A tab was opened.
    opened:()=>Promise.all([shown(),tab()==='sessions'?sessions.opened():undefined]),
    /// A table was turned, filtered or sized: a reading that gave way to it, or is about to, is made after it.
    turned() { current();for (const watch of [work,users]) if (watch.owes()||watch.reading()) watch.changed(); },
    link(live) { for (const [watch] of parts) watch.link(live); },
    free() { for (const [watch] of parts) watch.free(); },
    reset() { term=state.roleTerm;for (const [watch] of parts) watch.reset(); },
  };
}
