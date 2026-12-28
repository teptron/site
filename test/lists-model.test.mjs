// The races of the lists told by their changes, driven through the model (lists-model.mjs): every
// order of a few steps, and long runs of many. What is shown must be what a whole reading gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Operator,USERS,unlike} from './lists-model.mjs';
import {rig,row,everyOrder,longRuns,aheadInAnotherLine,ORDERS,START,PENDING,ENDED} from './lists-drive.mjs';

const ids=(f,name)=>f.site.ranges.get(name).rows.map(r=>r.id+r.text);
const settled=(f,move)=>{ f.asked=0;move(f.operator);f.settle();assert.equal(f.wrong||unlike(f.site,f.operator,f.who),null);return f.asked; };

test('a page read while two things happen, in every order of the answers: what is shown is what a whole reading gives',()=>{
  const {n,wrong}=everyOrder();
  assert.equal(wrong,null);assert.equal(n,2*17*17*ORDERS.length);assert.equal(ORDERS.length,50);
});
test('long runs with answers lost, pages turned, the operator started anew over its records, others or an older copy come to the same',()=>{
  const {wrong,compared,seen}=longRuns(3000);
  assert.equal(wrong,null);
  assert.ok(compared===18000&&Object.values(seen).every(n=>n>500),JSON.stringify({compared,seen}));
});
test('a page is asked for again only where a row went from it and there is more beyond; not for other words of its last row',()=>{
  const rows=[row('a',9),row('b',7),row('d',5),row('c',5)];
  for (const limit of [1,2,3]) {
    const f=rig({rows,ranges:{p:{...PENDING,limit}}}),last=rows[limit-1];f.settle();
    assert.equal(settled(f,o=>o.put({...last,text:'2'})),0,limit+': other words of the last');
    assert.equal(settled(f,o=>o.put({...last,started:10,text:'2'})),0,limit+': the last, further up');
    assert.equal(settled(f,o=>o.put(row('n',11))),0,'put on top');
    assert.equal(settled(f,o=>o.put(row('w',4,{owner:'b'}))),0,'another owner\'s');
    assert.equal(settled(f,o=>o.put(row('n',11,{status:'success',ended:12}))),1,'one went, and there is more');
    assert.equal(settled(f,o=>o.put(row('n',11,{status:'success',ended:13}))),0);
  }
  // A last row of a key that others beyond it have.
  let f=rig({rows,ranges:{p:{...PENDING,limit:3}}});f.settle();assert.deepEqual(ids(f,'p'),['a1','b1','d1']);
  assert.equal(settled(f,o=>o.put(row('d',5,{text:'2'}))),0);
  // Down past others: what is there now is not known.
  assert.equal(settled(f,o=>o.put(row('b',1))),1);assert.deepEqual(ids(f,'p'),['a1','d2','c1']);
  // What was beyond goes: the counts say that nothing is there now, and then no gap is one.
  f=rig({rows:rows.slice(0,3),ranges:{p:PENDING}});f.settle();
  assert.equal(settled(f,o=>o.remove('d')),0);assert.equal(f.site.more(f.site.ranges.get('p')),false);
  assert.equal(settled(f,o=>o.remove('b')),0);
  // Beyond a deep page they do not: it is asked for again, once for all that was told together.
  f=rig({rows:[...rows,row('e',4),row('g',3)],ranges:{p:{...PENDING,limit:1,after:{key:9,id:'a'}}}});f.settle();
  assert.equal(settled(f,o=>{ o.remove('c');o.remove('d');o.remove('e'); }),1);
  // The last beyond it come onto it in the place of one that went.
  f=rig({most:9,rows:[row('a',9),row('b',7),row('d',5)],ranges:{p:{...PENDING,limit:1,after:{key:9,id:'a'}}}});f.settle();
  assert.equal(settled(f,o=>{ o.remove('b');o.put(row('d',8)); }),1);assert.equal(f.site.more(f.site.ranges.get('p')),false);
});
test('a series is laid as one: a page it leaves full is not asked for again, in whatever order and however cut',()=>{
  const rows=[row('a',9),row('b',7),row('c',5)];
  const series={'gone, then one put':[o=>o.remove('a'),o=>o.put(row('d',10))],'one put, then gone':[o=>o.put(row('d',10)),o=>o.remove('a')]};
  for (const [what,moves] of Object.entries(series)) for (const most of [1,9]) {
    const f=rig({rows,most,ranges:{p:PENDING}});f.settle();
    assert.equal(settled(f,o=>{ for (const move of moves) move(o); }),0,what+', '+most+' at a time');assert.deepEqual(ids(f,'p'),['d1','b1']);
    // And over a page that was on its way.
    f.site.show('p',PENDING);f.askPage('p');f.servePage('p');
    f.operator.remove('d');f.operator.put(row('e',11));while (f.tell()?.more);
    f.asked=0;f.takePage('p');f.settle();assert.deepEqual([ids(f,'p'),f.asked],[['e1','b1'],0]);
  }
});
test('a start of the operator among the changes told costs no reading, cut there too; an older copy put back between the portions does',()=>{
  const at=()=>{ const f=rig({rows:[row('a',9),row('b',7),row('c',5)],ranges:{p:PENDING}}),{operator:o}=f;f.settle();
    o.put(row('b',7,{text:'2'}));const early=o.copy();o.put(row('a',9,{text:'2'}));const late=o.copy();o.start();o.put(row('c',5,{text:'2'}));
    f.asked=0;assert.equal(f.tell().more,true);return {f,early,late}; };
  let {f}=at();assert.deepEqual([f.tell().more,f.tell().more,f.tell(),ids(f,'p'),f.asked],[true,false,null,['a2','b2'],0]);
  // Back to where the first portion ended, and to where the line before did; moved on since, or not.
  for (const which of ['early','late']) for (const more of [0,1,4]) {
    const it=at();({f}=it);f.operator.putBack(it[which]);for (let n=0;n<more;n++) f.operator.put(row('n'+n,20+n));
    assert.equal(f.tell().resync,true,which+' '+more);f.settle();assert.equal(f.wrong||unlike(f.site,f.operator,'a'),null);
  }
  // A page read before the start, come after the first portion of the line begun by it: the list
  // is read anew, for the page does not say that its line goes on in this one.
  { const g=rig({rows:START,ranges:{p:PENDING}});g.settle();g.site.show('p',PENDING);g.askPage('p');g.servePage('p');
    g.operator.start();g.operator.put(row('n',10));g.tell();g.takePage('p');assert.equal(g.site.at,null);g.settle();assert.equal(g.wrong||unlike(g.site,g.operator,'a'),null); }
});
test('between the portions nothing is shown of what they tell, and a break there costs nothing',()=>{
  // b, a, b again: the first portion is of a alone, for b is told by its last number.
  const f=rig({rows:[row('a',9),row('b',7)],ranges:{p:PENDING}}),{operator:o}=f;f.settle();
  o.put(row('b',7,{text:'2'}));o.put(row('a',9,{text:'2'}));o.put(row('b',7,{text:'3'}));
  const {counts}=f.site.ranges.get('p');
  assert.equal(f.tell().more,true);
  assert.deepEqual([ids(f,'p'),f.site.wanted(),f.site.ranges.get('p').counts===counts],[['a1','b1'],[],true]);
  // Lost, and asked for again from where the portion ended: the second is the last.
  f.ask();f.serve();f.lose();
  assert.equal(f.tell().more,false);assert.deepEqual([ids(f,'p'),f.asked,f.wrong],[['a2','b3'],1,null]);
  // Cut within one transaction, a page coming meanwhile.
  o.put(row('n',10));o.remove('a');o.put(row('c',8,{status:'success',ended:9}));
  assert.equal(f.tell().more,true);assert.deepEqual(ids(f,'p'),['a2','b3']);
  f.site.show('q',ENDED);f.askPage('q');f.servePage('q');f.takePage('q');
  assert.deepEqual([ids(f,'p'),ids(f,'q')],[['a2','b3'],['c1']]);
  f.settle();assert.deepEqual([ids(f,'p'),ids(f,'q'),f.wrong,unlike(f.site,o,'a')],[['n1','b3'],['c1'],null,null]);
});
test('portions without an end are not gathered without one: the list is read anew, and what was shown stays till then',()=>{
  const f=rig({kept:3,rows:[row('a',9),row('b',7)],ranges:{p:PENDING}});f.settle();const turn=f.site.turn;
  for (let n=0;n<2;n++) f.operator.put(row('n'+n,20+n));
  for (let n=2;f.site.turn===turn;n++) { assert.ok(n<10);f.operator.put(row('n'+n,20+n));assert.equal(f.tell().more,true);assert.ok(f.site.portions.size<=3);assert.deepEqual(ids(f,'p'),['a1','b1']); }
  f.settle();assert.equal(f.wrong||unlike(f.site,f.operator,'a'),null);
});
test('an owner is told nothing of what is another\'s; an administrator\'s row says whose it is, and that alone may change',()=>{
  const o=new Operator();for (const r of START) o.put(r);
  const from=who=>{ const {at}=o.page(who,PENDING);return {...at,seen:at.rev,missing:[]}; },at=from('a'),all=from(USERS);
  o.put(row('w',4,{owner:'b',text:'2'}));o.put(row('u',4,{owner:'c'}));o.remove('u');o.put(row('v',4,{owner:'',text:'2'}));
  assert.equal(o.changes('a',at,5),null);
  // Given over: the former owner is told that it went, and not where.
  o.put(row('a',9,{owner:'b'}));o.put(row('a',9,{owner:'c'}));
  assert.deepEqual(o.changes('a',at,5).changes,[{rev:at.rev+1,id:'a',row:null}]);
  assert.deepEqual(o.changes(USERS,all,9).changes.map(c=>[c.id,c.row&&c.row.owner]),[['w','b'],['u',null],['v',''],['a','c']]);
  const f=rig({who:USERS,rows:START,ranges:{pending:PENDING}});f.settle();
  assert.equal(settled(f,o=>o.put(row('a',9,{owner:'b'}))),0);assert.equal(f.site.ranges.get('pending').rows[0].owner,'b');
});
test('what is missing is told with no row changed, both ways, and again when the answer was lost',()=>{
  const f=rig({rows:START});f.settle();
  for (const missing of [['chain_rows'],['chain_rows','pool_state'],[]]) {
    f.operator.missing=missing;
    f.ask();f.serve();f.lose();
    assert.deepEqual([f.tell().changes,f.site.missing,f.tell()],[[],missing,null]);
  }
});
test('as far behind as is kept is told, one further reads anew; a start of the operator is no reason to',()=>{
  const f=rig({behind:5,most:9,rows:START});f.settle();let words=1;const put=n=>{ for (let i=0;i<n;i++) f.operator.put(row('n',10,{text:String(++words)})); };
  put(5);assert.equal(f.tell().resync,undefined);
  put(6);assert.equal(f.tell().resync,true);f.settle();
  f.operator.start();assert.equal(f.tell(),null);
  put(1);f.operator.start();put(1);assert.equal(f.tell().resync,true,'two starts, a change after each: the line it stood on is not kept');f.settle();
  f.operator.start();put(2);assert.equal(f.tell().resync,undefined);
  // An older copy put back, and as many changes made since as the site had seen.
  const copy=f.operator.copy();put(3);f.settle();f.operator.putBack(copy);
  assert.equal(f.tell().resync,true);f.settle();
  // A page read ahead of what was told, and it is of what the copy does not have.
  { const back=f.operator.copy();put(1);f.site.show('p',PENDING);f.askPage('p');f.servePage('p');f.takePage('p');f.operator.putBack(back);assert.equal(f.tell().resync,true);f.settle(); }
  // Between two portions, back to just where the first ended.
  { const g=rig({rows:START});g.settle();g.operator.put(row('n',10));const back=g.operator.copy();g.operator.put(row('m',11));assert.equal(g.tell().more,true);g.operator.putBack(back);assert.equal(g.tell().resync,true);g.settle();assert.equal(unlike(g.site,g.operator,'a'),null); }
  assert.equal(aheadInAnotherLine().wrong,null);
  put(2);f.settle();const back=f.operator.copy();put(3);f.settle();f.operator.putBack(back);put(4);
  assert.equal(f.tell().resync,true);
});
test('each rule is needed: left out, the driving finds it',()=>{
  const rules=['nothing kept of what went','the former owner not told','the last number for a portion','nothing laid over a late page','a page newer than the changes not minded',
    'a row beyond the bound taken','a gap left','counts of before taken','a later page counted back','a page of before taken','the end of a deep page trusted','the names gone let go too soon',
    'portions shown one by one','what is missing told with rows alone','a copy put back not told','numbers of before a copy put back taken','a page ahead of the place not said','another line taken with a page ahead','a portion\'s reading not said'];
  const missed=rules.filter(bug=>!aheadInAnotherLine({bug}).wrong&&!longRuns(3000,{bug}).wrong&&!everyOrder({bug}).wrong);
  assert.deepEqual(missed,[]);
});
