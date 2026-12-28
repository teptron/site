// What the page does about its session: taking one up, leaving one, learning
// that one is over, and keeping its cookie on.
//
// One rule runs through all of it. Everything here waits for the server,
// and while it waits the visitor may have gone over to another account, or
// signed in again. So an answer changes only what it is about:
//
// - it may forget only its own session (a wallet and a tag) — never another
//   one of the same wallet, never the one the page is under now;
// - it changes what the page shows only if the page is still under that
//   very session. Otherwise the page, and the work begun on it, is left
//   alone.
//
// `api` is the RpcClient, `choices` the SessionChoices; `clearOwner()` takes
// the page back to a visitor's (and the client under no session);
// `show(session,address)` puts a live session on the page. `now()` and
// `later(work,ms)` are the clock, given for the tests.
import {sessionPair,samePair} from './api.mjs';

/// The cookie of a session is kept for 400 days from when it was last set.
/// A session used by actions can live on past that, so after an accepted
/// action its cookie is set anew, if that was not done for a day.
export const COOKIE_KEPT_ON_EVERY_MS=86_400_000;
/// A keeping-on that failed is tried again by itself.
export const COOKIE_RETRY_MS=60_000;
export const SIGN_IN_AGAIN='The session has ended. Connect TronLink to sign in again.';

export function createSessionFlow({state,api,choices,clearOwner,show,render,requestId,now=()=>Date.now(),later=(work,ms)=>setTimeout(work,ms)}) {
  const name=pair=>pair.owner+'.'+pair.tag;
  const under=pair=>samePair(api.chosen,pair);
  // When each session's cookie was last set, as far as this page knows.
  const keptOn=new Map(),asking=new Set();

  /// The page is under `pair` from now on.
  function take(pair,session,address,{cookieSet=false}={}) {
    api.choose(pair);choices.keep(pair);
    if (cookieSet) keptOn.set(name(pair),now());
    // Whatever was said to a visitor is of no account that is signed in, nor of the visitor after it.
    state.accountNote=null;state.accountLeft=null;
    show(session,address);
  }
  /// A session is no more — the server refused it, or the operator said it
  /// is over. Told of any request, also one asked long ago: only that
  /// session is forgotten, and only a page still under it goes back to a
  /// visitor's, with the reason under the account button.
  function ended(pair) {
    if (!pair) return;
    choices.forget(pair);keptOn.delete(name(pair));
    if (!under(pair)) return;
    clearOwner();state.accountNote=SIGN_IN_AGAIN;render();
  }
  /// At the start: the tab's own session, else the one used last in the
  /// browser. The server is asked whether it lives, and its cookie is kept
  /// on by the asking. True when the page is under it. A server that cannot
  /// say throws, and nothing that is known is lost.
  async function restore(address) {
    const kept=choices.current()||choices.last();
    if (!kept) return false;
    api.choose(kept);
    let session;
    try { session=await api.rpc('refresh_session',{}, {id:requestId('refresh-session'),session:kept}); }
    catch (error) {
      // Refused for want of its cookie: said, and dealt with, by `ended`.
      if (error?.code==='unauthorized') return false;
      // The page went over to another session while the server did not
      // answer: this failure is no longer the page's, and what is known of
      // the session stays as it is.
      if (!under(kept)) return false;
      throw error;
    }
    if (session?.authenticated===true&&session.owner===kept.owner&&session.tag===kept.tag) {
      // The page may have gone elsewhere while the server answered.
      if (!under(kept)) return false;
      take(kept,session,address(session.owner),{cookieSet:true});
      return true;
    }
    ended(kept);
    return false;
  }
  /// A sign-in the operator answered. `wanted()`: whether the page still
  /// waits for it — the same wallet, network and visit as when it was asked.
  /// If not, or if the page is under another session by now, the session
  /// opened is signed out again and nothing of the page is touched. True when
  /// the page is signed in as that wallet in the end: by this session, or by
  /// one of the same wallet it was taken under while the sign-in went on.
  async function opened(session,address,wanted) {
    const pair=sessionPair(session?.owner,session?.tag);
    if (!pair) throw new Error('The service did not open a session. Try again.');
    if (!wanted()||api.chosen) {
      try { await api.rpc('logout',{}, {id:requestId('login-invalidated'),session:pair}); } catch {}
      return wanted()&&api.chosen?.owner===pair.owner;
    }
    take(pair,session,address,{cookieSet:true});
    return true;
  }
  /// The session is signed out. Over already is signed out all the same;
  /// any other failure is the caller's to show, and nothing is forgotten.
  /// The page goes back to a visitor's only if it is still under it.
  async function signOut(pair=api.chosen) {
    if (!pair) return;
    try { await api.rpc('logout',{}, {id:requestId('logout'),session:pair}); }
    catch (error) { if (error?.code!=='session_over'&&error?.code!=='unauthorized') throw error; }
    choices.forget(pair);keptOn.delete(name(pair));
    if (under(pair)) clearOwner();
  }
  /// Something that changes was accepted under `pair`: its cookie is set
  /// anew if that was not done for a day. Under that session whatever the
  /// page is under by then; never an error of the action; tried again by
  /// itself if it fails.
  function used(pair) {
    if (!pair) return;
    const key=name(pair);
    if (asking.has(key)||now()-(keptOn.get(key)??-Infinity)<COOKIE_KEPT_ON_EVERY_MS) return;
    asking.add(key);
    api.rpc('refresh_session',{}, {id:requestId('refresh-session'),session:pair}).then(session=>{
      asking.delete(key);
      if (session?.authenticated===true&&session.owner===pair.owner&&session.tag===pair.tag) keptOn.set(key,now());
      else ended(pair);
    },error=>{
      asking.delete(key);
      // Refused or over: said by the client already. Anything else: again later,
      // for as long as the browser is known to hold the session.
      if (error?.code==='unauthorized'||error?.code==='session_over') return;
      later(()=>{ if (samePair(choices.known(pair.owner),pair)) used(pair); },COOKIE_RETRY_MS);
    });
  }
  return {take,ended,restore,opened,signOut,used};
}
