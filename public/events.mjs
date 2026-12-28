// What changed, learnt as it happens. One request at a time is kept waiting
// at the server for the session the page is under — whatever section is
// open — and is answered when something changed that the session may see.
// An event says only that something of a topic changed: what is shown is
// read anew by whoever shows it (`onTopics`), with the page's usual reads.
// Of the lists of operations the changes themselves come with it (`onLists`),
// from where the page stands in each (`places`): given first, so that whoever is
// told of a topic finds them laid.
//
// The cursor is the server's word of where the session stands. The page
// keeps the last one and comes again with it; it is never made up here and
// never moved by an answer that failed.
//
// - Told to read everything anew (`resync`): the cursor of that answer is
//   kept FIRST, then everything is read (`onResync`) — what changes while
//   it is read is told by the next answer, nothing falls between.
// - No place at the server (429), the server cannot say (503), no answer:
//   the cursor stays, the link is said to be down (`onLink(false)` — the
//   page then reads by its timer, as without this), and the request is
//   made again after a pause that is not the same for every tab.
// - The page goes over to another session, or to none: the waiting ends,
//   and an answer that comes late is not applied.
//
// `api.events(cursor,choice,signal)` is the RpcClient's; `later(work,ms)`
// calls `work` after `ms` and returns what cancels it; `now()` is the clock
// and `random()` the chance, given for the tests.
import {listsTold} from './lists.mjs';

/// The pause before a request is made again after one that failed.
export const EVENTS_RETRY_MS=15000;
/// And how much is added to it by chance, at most.
export const EVENTS_JITTER_MS=5000;
/// Two requests are never begun closer than this, whatever the answers.
export const EVENTS_APART_MS=1000;

/// The most events of one answer: a page of the operator's.
export const EVENTS_PAGE=256;
const CURSOR=/^[0-9a-f]{88}$/,TOPIC=/^[a-z_]{1,32}$/;
const fields=(value,names)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join()===names;
/// An answer that says what changed, taken only whole — before the cursor
/// moves by it: a cursor of the server's form, and exactly one of the two
/// forms. Either the word to read anew and nothing else; or a page's worth
/// of events at most, each a topic and a time, and whether more wait —
/// which is said only after a full page. Anything else is no answer: the
/// cursor stays where the last whole answer left it. `asked`: the lists asked for
/// with it, each with its place or null, by the session of `owner`: the answer
/// has `lists` then and only then, whole too (lists.mjs `listsTold`).
export function told(body,asked=null,owner=null) {
  if (asked) {
    if (!body||typeof body!=='object') return null;
    const {lists,...rest}=body,said=listsTold(lists,asked,owner),news=said&&told(rest);
    return news?{...news,lists:said}:null;
  }
  if (!fields(body,'cursor,resync')&&!fields(body,'cursor,events,more')) return null;
  if (typeof body.cursor!=='string'||!CURSOR.test(body.cursor)) return null;
  if (Object.hasOwn(body,'resync')) return body.resync===true?{cursor:body.cursor,resync:true,topics:[]}:null;
  const whole=event=>fields(event,'at_ms,topic')&&typeof event.topic==='string'&&TOPIC.test(event.topic)&&Number.isSafeInteger(event.at_ms)&&event.at_ms>0;
  if (typeof body.more!=='boolean'||!Array.isArray(body.events)||body.events.length>EVENTS_PAGE||(body.more&&body.events.length!==EVENTS_PAGE)||!body.events.every(whole)) return null;
  return {cursor:body.cursor,resync:false,topics:[...new Set(body.events.map(event=>event.topic))]};
}

export function createEvents({api,onTopics,onResync,onLink=()=>{},places=()=>null,onLists=()=>{},later=(work,ms)=>{const timer=setTimeout(work,ms);return ()=>clearTimeout(timer);},now=()=>Date.now(),random=Math.random}) {
  let turn=0,linked=false,stop=null,under='';
  const link=value=>{ if (linked!==value) { linked=value;onLink(value); } };
  const safely=work=>{ try { work(); } catch (error) { console.error(error); } };

  async function wait(mine,choice) {
    const abort=new AbortController();
    let cancel=null,wake=null;
    stop=()=>{ abort.abort();cancel?.();wake?.(); };
    const current=()=>mine===turn;
    const pause=ms=>new Promise(resolve=>{ wake=resolve;cancel=later(resolve,ms); });
    let cursor=null;
    while (current()) {
      const began=now(),asked=places();
      let answer=null;
      try { answer=await api.events(cursor,choice,abort.signal,asked?.lists); } catch {}
      // The page is under another session by now: not its answer any more.
      if (!current()) return;
      const news=answer?.status===200?told(answer.body,asked?.lists,choice.owner):null;
      if (news) {
        // Where to go on from is kept before anything is read anew.
        cursor=news.cursor;
        link(true);
        if (asked) safely(()=>onLists(news.lists,asked));
        if (news.resync) safely(()=>onResync(choice));
        else if (news.topics.length) safely(()=>onTopics(news.topics,choice));
        const soon=EVENTS_APART_MS-(now()-began);
        if (soon>0) await pause(soon);
        continue;
      }
      link(false);
      // Refused for want of its session: said by the client, and the end of this waiting.
      if (answer?.status===401) return;
      await pause((answer?.status===429&&answer.retryAfterMs||EVENTS_RETRY_MS)+random()*EVENTS_JITTER_MS);
    }
  }
  /// The page is under `choice` from now on (null: under no session).
  /// Under the session it is under already nothing begins anew.
  function follow(choice) {
    const name=choice?choice.owner+'.'+choice.tag:'';
    if (name===under&&(!name||stop)) return;
    under=name;
    const mine=++turn;
    stop?.();stop=null;
    link(false);
    // A waiting that ended by itself (its session refused) leaves nothing behind.
    if (choice) wait(mine,choice).finally(()=>{ if (mine===turn) stop=null; });
  }
  return {follow,linked:()=>linked};
}
