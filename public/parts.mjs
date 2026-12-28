// The page in the parts it is read by, each kept by a watch of its own
// (watch.mjs) and by the topic that tells of it (events.mjs):
//
// - the pool (`pool`): the dashboard. The heaviest reading, so changes are
//   read HEAVY_APART_MS apart; it drifts with every block without being told
//   of, so where it is shown it is read once in POOL_INSURANCE_MS too;
// - the market (`market`): the two pages of the public book, while shown;
// - the sync (`sync`): whether the service is in step with the network, by
//   the light `describe`. It never waits for the pool's reading;
// - the account (`account`): what is the signed-in owner's. Some of it moves
//   without being told of (the rewards, the Energy of the deposit), so it is
//   read by the insurance too, and at once where a section that shows it is
//   opened;
// - the lists of operations (`lists`): told not by a topic but by their changes
//   themselves (held-rows.mjs), as soon as these are laid; what shows them takes
//   them anew, which asks the operator only for what cannot be known from them.
//   The account's reading takes them with it where they are not told;
// - what the owner sent and has no outcome of (`waiting`): asked about by
//   every turn of the timer, whether anything is told or not, until it has
//   one. The account's own reading asks about it too;
// - the operator's panels (`operator`, `users`): each its own watch, while it
//   is shown (operator-watch.mjs);
// - the sessions (operator-sessions.mjs);
// - the role: told by no event. It changes with the operator's start, and the
//   page learns of one by being told to read everything anew: it is asked for
//   then, and by every turn of the timer until it was read.
//
// With no link — a visitor who has not signed in has none — the timer reads
// all of them, as before there were events; the sync then comes with the
// dashboard, which says it too.
//
// The dashboard is asked from more than one place (the watch, and `fresh`
// before something is reckoned from it), and the sync is said by two calls.
// So every asking has its turn, and an answer is taken only if none asked
// after it was: a late one never covers a fresher one, in either direction.
// What it says is the pool's, the same for whoever asked: a change of
// account drops none of it, a change of the network or the pool all.
import {readFailed,ScopeChanged} from './api.mjs';
import {createWatch} from './watch.mjs';
import {checkDashboard} from './data.mjs';
import {checkSync,createSyncWord} from './sync.mjs';
import {rentStart} from './forms.mjs';

/// Changes of the pool, of the market and of the account are read this far apart.
export const HEAVY_APART_MS=3000;
/// With a live link a part is read by the timer only this often: an
/// insurance, should a change ever go untold.
export const INSURANCE_MS=120000;
/// The same of the pool and of the account, in the sections that show them.
export const POOL_INSURANCE_MS=60000;
const SHOWS_POOL=new Set(['energy','stake','account']);

/// `scope()` names the network and the pool, or throws; `readMarket`,
/// `readAccount`, `readLists`, `readRole` and `readWaiting` read those parts and say whether they were taken; `waits()`: whether something sent has no outcome;
/// `panels` and `sessions` are the watches of the operator's panels and of the sessions.
export function createParts({state,api,scope,render,readMarket,readAccount,readLists=async()=>true,readRole,readWaiting,waits,panels,sessions,marketShown,hidden=()=>false,now,later}) {
  const said=createSyncWord(state);
  let shownTurn=0,linked=false;
  // Asks the dashboard and takes the answer, unless one asked after it is
  // shown already. Gives the one shown.
  async function dashboard() {
    const under=scope(),turn=said.ask();
    try {
      const answer=await api.rpc('get_dashboard');
      if (scope()!==under) throw new ScopeChanged();
      checkDashboard(answer,state.config);
      said.take(turn,checkSync(answer.sync));
      if (turn>shownTurn) {
        shownTurn=turn;state.dashboard=answer;state.error=null;
        // The first answer of the pool fills the empty form of a new order with its minimums, once:
        // what the visitor then clears stays cleared.
        if (!state.rentStarted) { state.rentStarted=true;state.forms.rent=rentStart(state.forms.rent,answer); }
      }
      return state.dashboard;
    } catch (error) {
      // What was said before is not kept past a reading that did not confirm it.
      said.take(turn,null);
      throw error;
    }
  }
  // A failed reading changes nothing else on the page: the account line says a
  // lost connection, the console anything else.
  const failed=error=>{ if (error instanceof ScopeChanged) state.error=error.message; else readFailed(error); };
  async function readPool() {
    try { await dashboard();return true; }
    catch (error) {
      failed(error);
      // No dashboard (a pool not there yet has none): the one thing the operator can always say.
      if (!(error instanceof ScopeChanged)) await sync.asked();
      return false;
    } finally { render(); }
  }
  async function readSync() {
    const turn=said.ask();
    let word=null;
    try {
      const under=scope(),answer=await api.rpc('describe');
      if (scope()===under) word=checkSync(answer?.sync);
    } catch {}
    said.take(turn,word);
    render();
    return word!==null;
  }
  const often=()=>SHOWS_POOL.has(state.route)?POOL_INSURANCE_MS:INSURANCE_MS;
  const seen=()=>!hidden(),clock={busy:()=>Boolean(state.busy),...(now&&{now}),...(later&&{later})};
  const pool=createWatch({...clock,read:readPool,open:seen,apartMs:HEAVY_APART_MS,insuranceMs:often});
  const market=createWatch({...clock,read:readMarket,open:()=>seen()&&marketShown(),apartMs:HEAVY_APART_MS,insuranceMs:INSURANCE_MS});
  const sync=createWatch({...clock,read:readSync,open:seen,insuranceMs:INSURANCE_MS});
  const owned=()=>seen()&&Boolean(state.owner);
  const account=createWatch({...clock,read:readAccount,open:owned,apartMs:HEAVY_APART_MS,insuranceMs:often});
  const lists=createWatch({...clock,read:readLists,open:owned,insuranceMs:Infinity});
  const waiting=createWatch({...clock,read:readWaiting,open:()=>owned()&&waits(),apartMs:HEAVY_APART_MS,insuranceMs:0});
  const role=createWatch({...clock,read:readRole,open:owned,insuranceMs:Infinity});
  const all=[role,pool,market,sync,account,lists,waiting,panels,sessions],topics={pool,market,sync,account,sessions,...panels.topics};
  return {
    pool,market,sync,lists,
    /// The page's refresh. `force`: of the page itself (opened, an action
    /// taken), everything is read; else by the timer, what is due.
    async refresh(force=false) {
      if (hidden()&&!force) return;
      const read=part=>force?part.asked():part.refreshed();
      if (linked&&!force) sync.refreshed();
      if (role.owes()) role.changed();
      if (lists.owes()) lists.changed();
      await read(pool);
      if (marketShown()) await read(market);
      if (state.owner) {
        const own=read(account);
        await Promise.all([own,read(panels),...(own||force?[]:[waiting.refreshed()])]);
      }
    },
    /// The dashboard asked now, for something about to be reckoned from it or
    /// signed by it. Throws when there is none: what is shown may be old. The
    /// sync, not known then, is asked of as soon as the page is free.
    async fresh() {
      try { return await dashboard(); }
      catch (error) { sync.changed();throw error; }
    },
    /// Another section is shown: under a live link what it owes is read now, and
    /// the account where the section shows it, for what is not told of.
    shown() {
      if (!linked) return;
      pool.refreshed();market.refreshed();
      if (SHOWS_POOL.has(state.route)) account.changed(); else account.refreshed();
    },
    topics(changed) { for (const topic of changed) if (Object.hasOwn(topics,topic)) topics[topic].changed(); },
    resync() { for (const part of [role,sync,pool,market,account,panels,sessions]) part.changed(); },
    link(live) { linked=live;for (const part of all) part.link(live); },
    free() { for (const part of all) part.free(); },
    reset() { linked=false;for (const part of all) part.reset(); },
  };
}
