// Which of the browser's sessions this tab is under, and which the browser
// is known to hold for the site.
//
// The sessions themselves are cookies the page cannot read. What is kept
// here are only their names — a wallet and a tag — and a name gives no
// right: the server takes a session by its cookie, and the operator by the
// wallet it belongs to.
//
// - The tab's own choice is in the tab's storage (sessionStorage): a reload
//   stays under the same session, another tab is not moved by it.
// - What the browser holds is a hint in the shared storage (localStorage),
//   for this network and pool alone: the session last signed in for each
//   wallet, and the one used last. A new tab starts from it; the account
//   chosen in the wallet is looked up in it. A hint that proves wrong —
//   the server says the session is over, or the browser holds no cookie for
//   it — is forgotten. A server that could not say keeps it.
import {sessionPair,samePair} from './api.mjs';

/// As many wallets as a browser may hold sessions for, and a few more.
const HINTS=32;
export function sessionsKey(config) {
  if (!/^[a-f0-9]{64}$/.test(config?.network_id||'') || !/^41[a-f0-9]{40}$/.test(config?.pool||''))
    throw new Error('Could not confirm the network and the pool. Reload the page.');
  return 'teptron.sessions.v1.'+config.network_id+'.'+config.pool;
}
function read(storage,key) {
  try { const value=JSON.parse(storage?.getItem(key)||'null'); return value&&typeof value==='object'&&!Array.isArray(value)?value:{}; }
  catch { return {}; }
}
function write(storage,key,value) {
  try { if (value===null) storage?.removeItem(key); else storage?.setItem(key,JSON.stringify(value)); } catch {}
}
export class SessionChoices {
  /// `tab` and `shared`: the tab's storage and the browser's, or null where
  /// the browser gives none (the choice then lives as long as the page).
  constructor({tab=null,shared=null}={}) { this.tab=tab; this.shared=shared; this.key=null; }
  setScope(config) { this.key=sessionsKey(config); return this.key; }
  /// The session this tab is under.
  current() { const kept=read(this.tab,this.key); return sessionPair(kept.owner,kept.tag); }
  hints() {
    const kept=read(this.shared,this.key), by={};
    for (const [owner,tag] of Object.entries(kept.by&&typeof kept.by==='object'?kept.by:{}).slice(-HINTS))
      if (sessionPair(owner,tag)) by[owner]=tag;
    return {by,last:sessionPair(kept.last?.owner,kept.last?.tag)};
  }
  /// The session the browser is known to hold for a wallet.
  known(owner) { return sessionPair(owner,this.hints().by[owner]); }
  /// The session used last in the browser.
  last() { return this.hints().last; }
  /// This tab is under `pair` from now on, and the browser holds it.
  keep(pair) {
    pair=sessionPair(pair?.owner,pair?.tag);
    if (!pair) return;
    write(this.tab,this.key,pair);
    const {by}=this.hints();
    delete by[pair.owner];by[pair.owner]=pair.tag;
    write(this.shared,this.key,{by:Object.fromEntries(Object.entries(by).slice(-HINTS)),last:pair});
  }
  /// This tab is under no session; what the browser holds stays.
  leave() { write(this.tab,this.key,null); }
  /// The session is over, or the browser does not hold it.
  forget(pair) {
    if (!pair) return;
    if (samePair(this.current(),pair)) this.leave();
    const {by,last}=this.hints();
    if (by[pair.owner]===pair.tag) delete by[pair.owner];
    write(this.shared,this.key,{by,last:samePair(last,pair)?null:last});
  }
}
