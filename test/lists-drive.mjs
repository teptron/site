// The races of the lists told by their changes, for the model (lists-model.test.mjs) and for the
// page's own (lists.test.mjs, `site`): every order of a few steps, and long runs of many.
import assert from 'node:assert/strict';
import {Operator,Site,USERS,unlike,torn} from './lists-model.mjs';

export const row=(id,started,more={})=>({id,owner:'a',type:'rent',status:'pending',started,ended:-1,text:'1',...more});
export const PENDING={statuses:['pending'],sort:'started',limit:2},ENDED={statuses:['success','failed'],sort:'ended',limit:2};
export const RENT={types:['rent'],statuses:['pending'],sort:'started',limit:3},DEEP={...PENDING,after:{key:5,id:'d'}};
const RANGES={pending:PENDING,ended:ENDED,rent:RENT,deep:DEEP};

/// A list and one that shows it, with the ways its requests go: at most one for the changes at a
/// time, one a page; each is taken by the operator at one moment and comes back at another.
export function rig({site:Shown=Site,bug=null,who='a',most=1,behind,kept,ranges=RANGES,rows=[]}={}) {
  const operator=new Operator({bug,...(behind&&{behind})}),site=new Shown({bug,...(kept&&{kept})});
  for (const r of rows) operator.put(r);
  for (const [name,q] of Object.entries(ranges)) site.show(name,q);
  let events=null;const pages=new Map();
  // After every answer taken, a portion too.
  const look=()=>{ f.wrong??=torn(site,operator,who); };
  const f={operator,site,who,pages,wrong:null,asked:0,
    watching:()=>events,
    ask:()=>{ events={turn:site.turn,from:site.place()}; },
    serve:()=>{ Object.assign(events,{served:true,answer:operator.changes(who,events.from,most)}); },
    take:()=>{ const {turn,from,answer}=events;events=null;if (turn===site.turn) { site.told(answer,from);look(); } },
    lose:()=>{ events=null; },
    askPage:name=>{ f.asked++;pages.set(name,{asked:site.ask(name)}); },
    servePage:name=>{ const p=pages.get(name);p.answer=operator.page(who,p.asked.q); },
    takePage:name=>{ const {asked,answer}=pages.get(name);pages.delete(name);site.page(asked,answer);look(); },
    losePage:name=>{ const {asked}=pages.get(name);pages.delete(name);site.lost(asked); },
    /// One asking for the changes, there and back.
    tell:()=>{ f.ask();f.serve();const {answer}=events;f.take();return answer; },
    /// Nothing changes any more: all that is on its way arrives, and all that is wanted is asked,
    /// until the operator has nothing to say.
    settle:()=>{
      for (let n=0;n<400;n++) {
        for (const name of [...pages.keys()]) { if (!pages.get(name).answer) f.servePage(name);f.takePage(name); }
        if (events) { if (!events.served) f.serve();f.take(); }
        for (const name of site.wanted()) if (!pages.has(name)) f.askPage(name);
        if (f.tell()===null&&!pages.size&&!site.wanted().length) return;
      }
      assert.fail('it does not come to rest');
    }};
  return f;
}
export const START=[row('a',9),row('b',7),row('d',5),row('e',5),row('g',3),row('x',2,{status:'success',ended:8}),row('y',1,{status:'failed',ended:8}),row('z',1,{status:'success',ended:4}),row('w',4,{owner:'b'}),row('v',4,{owner:''})];
/// What may happen to a list: each is one transaction.
const MOVES={
  'put on top':o=>o.put(row('n',10)),
  'put among equal keys':o=>o.put(row('dd',5)),
  'put last':o=>o.put(row('m',0)),
  'one ends':o=>o.put(row('a',9,{status:'success',ended:9})),
  'another ends with a key that is there':o=>o.put(row('b',7,{status:'failed',ended:8})),
  'one gone':o=>o.remove('b'),
  'an ended one gone':o=>o.remove('y'),
  'taken back and there again':o=>{ o.remove('a');o.put(row('a',9)); },
  'the same id again of another time':o=>{ o.remove('d');o.put(row('d',11,{text:'2'})); },
  'other words at the end of a page':o=>o.put(row('b',7,{text:'2'})),
  'another type':o=>o.put(row('b',7,{type:'mint'})),
  'to another owner':o=>o.put(row('a',9,{owner:'b'})),
  'to another and a third':o=>{ o.put(row('a',9,{owner:'b'}));o.put(row('a',9,{owner:'c'})); },
  'from another owner':o=>o.put(row('w',4)),
  'of no owner, changed':o=>o.put(row('v',4,{owner:'',text:'2'})),
  'two at once':o=>{ o.put(row('n',10));o.remove('d'); },
  'the operator started anew':o=>{ o.start();o.put(row('b',7,{text:'3'})); },
};
/// Every order of these chains, each kept in its own.
function* orders(chains) {
  if (chains.every(chain=>!chain.length)) { yield [];return; }
  for (const [i,chain] of chains.entries()) if (chain.length) for (const rest of orders(chains.map((c,j)=>i===j?c.slice(1):c))) yield [chain[0],...rest];
}
/// What the operator does and what the site does are nothing to each other, nor are two readings: of
/// orders that differ in the turn of such neighbours alone, one is driven.
const RANK=['first','second','serve page','serve','take page','take'],SITE=['take page','take'],READS=['serve page','serve'];
const apart=(x,y)=>SITE.includes(x)!==SITE.includes(y)&&!(x==='take'&&y==='serve')&&!(x==='serve'&&y==='take')&&!(x==='serve page'&&y==='take page')||READS.includes(x)&&READS.includes(y)&&x!==y;
export const ORDERS=[...orders([['first','second'],['serve page','take page'],['serve','take','serve','take']])]
  .filter(steps=>steps.every((step,i)=>!i||!apart(steps[i-1],step)||RANK.indexOf(steps[i-1])<RANK.indexOf(step)));
/// Every page read anew while two things happen and the changes are told of twice. The first that
/// is shown wrong, or null.
export function everyOrder(options={}) {
  let n=0;
  for (const who of ['a',USERS]) for (const [one,first] of Object.entries(MOVES)) for (const [two,second] of Object.entries(MOVES)) for (const steps of ORDERS) {
    n++;
    const f=rig({...options,who,rows:START});
    f.settle();for (const [name,q] of Object.entries(RANGES)) { f.site.show(name,q);f.askPage(name); }
    f.ask();
    for (const step of steps) {
      if (step==='first') first(f.operator);
      else if (step==='second') second(f.operator);
      else if (step==='serve page') for (const name of f.pages.keys()) f.servePage(name);
      else if (step==='take page') for (const name of [...f.pages.keys()]) f.takePage(name);
      else if (step==='serve') { if (!f.watching()) f.ask();f.serve(); }
      else f.take();
    }
    f.settle();
    const wrong=f.wrong||unlike(f.site,f.operator,who);
    if (wrong) return {n,wrong:[who,one,two,steps.join(', '),wrong].join(' | ')};
  }
  return {n,wrong:null};
}
const random=seed=>()=>{ seed=(seed+0x6d2b79f5)|0;let t=Math.imul(seed^(seed>>>15),1|seed);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)/4294967296; };
/// Long runs of everything there is: pages turned and filters changed, answers lost, the operator
/// started anew, over the same records, none, or an older copy of them, its sources missed and there
/// again, the session left; compared after every answer and, every twenty steps, at rest.
export function longRuns(runs,options={}) {
  let compared=0;const seen={resync:0,lost:0,anew:0,portions:0,started:0,back:0,missing:0};
  for (let seed=1;seed<=runs;seed++) {
    const next=random(seed),pick=list=>list[Math.floor(next()*list.length)],who=pick(['a','a',USERS]);
    const f=rig({most:pick([1,2,5]),behind:pick([4,50]),kept:pick([2,50]),who,...options}),{operator,site,pages}=f;
    const names=Object.keys(RANGES),ids=[...'abcdefgh'];let copy=operator.copy();
    const some=()=>{ const status=pick(['pending','success','failed']);return row(pick(ids),pick([1,2,5,5,9]),{owner:pick(['a','a','b','']),type:pick(['rent','mint']),status,ended:status==='pending'?-1:pick([-1,3,3,8]),text:pick(['1','2'])}); };
    for (let step=0;step<120;step++) {
      const at=next();
      if (at<.25) operator.put(some());
      else if (at<.3) operator.remove(pick(ids));
      else if (at<.5) { const e=f.watching();if (!e) f.ask();else if (!e.served) f.serve();else { if (e.answer?.resync) seen.resync++;if (e.answer?.more) seen.portions++;f.take(); } }
      else if (at<.76) { const name=pick(names),page=pages.get(name);if (page) page.answer?f.takePage(name):f.servePage(name);else if (site.wanted().includes(name)) f.askPage(name); }
      else if (at<.8) { if (f.watching()) { f.lose();seen.lost++; } }
      else if (at<.83) { const name=pick(names);if (pages.has(name)) { f.losePage(name);seen.lost++; } }
      else if (at<.89) { const name=pick(names);pages.delete(name);site.show(name,{...pick(Object.values(RANGES)),limit:pick([1,2,3]),...(next()<.3&&{after:{key:pick([2,5,9]),id:pick(ids)}})}); }
      else if (at<.91) { operator.missing=pick([[],['pool_state'],['chain_rows','operation_index']]);seen.missing++; }
      else if (at<.93) { operator.start();seen.started++; }
      else if (at<.95) copy=operator.copy();
      else if (at<.96) { operator.putBack(copy);seen.back++; }
      else if (at<.97) { operator.begin();copy=operator.copy();seen.anew++; }
      else if (at<.98) { site.leave();pages.clear();for (const name of names) site.show(name,RANGES[name]); }
      if (f.wrong) return {wrong:'run '+seed+' step '+step+': '+f.wrong};
      if (step%20===19) { f.settle();compared++;const wrong=f.wrong||unlike(site,operator,who);if (wrong) return {wrong:'run '+seed+' step '+step+' at rest: '+wrong}; }
    }
  }
  return {wrong:null,compared,seen};
}
/// Asked for the changes; a page comes that was read ahead of the place; an older copy is put back,
/// goes on to the page's own number with something else, and only then answers.
export function aheadInAnotherLine(options={}) {
  const f=rig({...options,rows:START,ranges:{p:PENDING}});f.settle();const copy=f.operator.copy();
  f.operator.put(row('n',10));f.ask();f.site.show('p',PENDING);f.askPage('p');f.servePage('p');f.takePage('p');
  f.operator.putBack(copy);f.operator.put(row('m',11));
  f.serve();f.take();f.settle();return {wrong:unlike(f.site,f.operator,'a')};
}
