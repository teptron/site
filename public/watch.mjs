// A part of the page kept as it is at the operator: read anew when the
// operator says it changed (events.mjs), and by the page's own refresh.
//
// - `changed()`: it changed, or everything is to be read anew. Shown, it is
//   read at once; not shown, only marked, and read when the page next
//   refreshes with it shown.
// - `refreshed()`: the page's timer. Without a link it reads every time, as
//   the page did before there were events; with one, only what is marked, or
//   what was not read for `insuranceMs` (a number, or what gives one).
// - `asked()`: the page itself, or the visitor, wants it read now, shown or
//   not, busy or not. The promise ends when a reading begun after the asking
//   has ended. `asked(false)`: now, but not `whole` (below).
// - `link(live)`: whether the events come.
// - `free()`: the page is no longer busy with something the visitor does.
// - `reset()`: the page went over to another session, or to none.
// - `over()`: the same for this part alone, the link as it is: what is shown
//   in it is from now on another's (the role lost, or given anew).
// - `owes()`: whether a change is marked and not read; `reading()`: whether one is on its way.
//
// One reading at a time, so that an answer on its way never comes after a
// newer one and is shown in its place. What changes, or is asked, meanwhile
// is one more reading after it, however many changes there were. A reading
// that was not taken leaves the mark: the timer reads again, and nothing is
// tried in a row.
//
// Between a reading's end and the next one that a change or the timer calls
// for `apartMs` pass; what is due within them is read when they are over.
// Only what is `asked()` for keeps no distance.
//
// While the page is busy (a signature is waited for, an action is on its
// way) what is due is held: read once when the page is free, and not lost.
//
// The readings of one session are of that session alone: after `reset` one
// still on its way is nobody's, and the new session's do not wait for it.
//
// `read(whole)` reads the part and says whether it was taken; `whole`: it was
// asked for whole. `now()` and `later(work,ms)` are the clock, given for the tests;
// `later` returns what cancels it.
import {readFailed} from './api.mjs';

export function createWatch({read,open=()=>true,busy=()=>false,apartMs=0,insuranceMs,now=()=>Date.now(),
  later=(work,ms)=>{ const timer=setTimeout(work,ms);return ()=>clearTimeout(timer); }}) {
  let owed=false,held=false,linked=false,readAt=-Infinity;
  const fresh=()=>({reading:null,again:false,asked:false,whole:false,ended:-Infinity,cancel:null});
  let run=fresh();
  const insured=()=>typeof insuranceMs==='function'?insuranceMs():insuranceMs;
  async function readings(mine) {
    do {
      const whole=mine.whole;
      mine.again=false;mine.asked=false;mine.whole=false;owed=false;
      let taken=false;
      try { taken=await read(whole); } catch (error) { readFailed(error); }
      // The page is under another session by now: not this one's any more.
      if (mine!==run) return;
      mine.ended=now();
      if (taken) readAt=mine.ended; else owed=true;
    } while (mine.again&&(mine.asked||(open()&&!apartMs)));
    mine.reading=null;
    if (mine.again) { owed=true;if (open()) soon(mine); }
  }
  function start(mine) {
    mine.cancel?.();mine.cancel=null;
    // Set before the first reading runs: what it draws may tell of a change.
    let done;
    mine.reading=new Promise(resolve=>{ done=resolve; });
    const reading=mine.reading;
    readings(mine).then(done);
    return reading;
  }
  function soon(mine) {
    if (mine.cancel) return;
    mine.cancel=later(()=>{ mine.cancel=null;changed(); },Math.max(0,mine.ended+apartMs-now()));
  }
  function changed() {
    const mine=run;
    owed=true;
    if (!open()) return undefined;
    if (busy()) { held=true;return undefined; }
    if (mine.reading) { mine.again=true;return mine.reading; }
    if (now()-mine.ended<apartMs) { soon(mine);return undefined; }
    return start(mine);
  }
  function over() { run.cancel?.();run=fresh();owed=false;held=false;readAt=-Infinity; }
  return {
    changed,over,
    refreshed() {
      if (!open()) return undefined;
      if (run.reading) return run.reading;
      // What is due is read as a change is: at its distance, and not under the visitor's hands.
      return !linked||owed||now()-readAt>=insured()?changed():undefined;
    },
    asked(whole=true) {
      run.asked=true;if (whole) run.whole=true;
      if (run.reading) { run.again=true;return run.reading; }
      return start(run);
    },
    free() {
      if (!held||busy()) return undefined;
      held=false;
      return open()&&owed?changed():undefined;
    },
    link(live) { linked=live; },
    reset() { over();linked=false; },
    owes:()=>owed,
    reading:()=>run.reading!==null,
  };
}
