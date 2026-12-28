// A list of operations as the page holds it (public/lists.mjs), driven through the races the
// model is (lists-drive.mjs), and the form of what is told of the lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import {HeldList,listsTold,pageMoment} from '../public/lists.mjs';
import {aheadInAnotherLine,everyOrder,longRuns,ORDERS} from './lists-drive.mjs';

/// The list of the page in the place of the model's: what the model's operator says is written as the
/// real one writes it, and read as the page reads it.
const line=text=>[...text].reduce((n,c)=>n*31n+BigInt(c.charCodeAt(0)),7n).toString(16).padStart(16,'0').slice(-16);
const tag='0a'.repeat(16);
const wire=({started,ended,...row})=>({...row,steps:[],tag,started_key:started,ended_key:ended});
const plain=({steps,tag,started_key,ended_key,...row})=>({...row,started:started_key,ended:ended_key});
const inOrder=({id,owner,type,status,started,ended,text})=>({id,...(owner!==undefined&&{owner}),type,status,started,ended,text});
const at=place=>({of:line(place.of),rev:String(place.rev)});
const counted=counts=>Object.entries(counts).map(([pair,n])=>[...pair.split(' '),n]);
export class PageList {
  constructor({kept}={}) { this.list=new HeldList(kept??50);this.lines=new Map(); }
  get at() { const {at}=this.list;return at&&{of:this.lines.get(at.of),rev:at.rev}; }
  /// The page tells one visit's list from another's by the list itself; here the turns go on.
  get turn() { return this.before+this.list.turn; }
  before=0;
  get missing() { return this.list.missing; }
  total(range) { return this.list.total(range); }
  get ranges() { return new Map([...this.shown].map(([name,q])=>{ const range=this.list.ranges.get(name);return [name,range?{...range,q,rows:range.rows.map(row=>inOrder(plain(row)))}:{q,rows:null,bound:null,rev:-1,old:true,short:true}]; })); }
  shown=new Map();
  leave() { this.before=this.turn;this.shown.clear();this.list=new HeldList(this.list.kept); }
  show(name,q) { this.shown.set(name,q);this.list.close(name); }
  place() { const place=this.list.place();return place&&{...this.at,seen:Number(place.seen),missing:place.missing}; }
  // With no place known a page is asked for as well: it says itself where the list stands.
  wanted() { return [...this.ranges].filter(([name,range])=>range.short&&![...this.list.asks].some(ask=>ask.key===name)&&(range.old||!this.list.portions.size)).map(([name])=>name); }
  ask(name) { const q=this.shown.get(name);return Object.assign(this.list.ask(name,q),{name}); }
  lost(asked) { this.list.lost(asked); }
  moment(range) { return Math.max(range.rev,this.list.done); }
  more(range) { return range.bound!==null; }
  page(asked,answer) {
    this.lines.set(line(answer.at.of),answer.at.of);
    const said={schema:1,at:at(answer.at),counts:counted(answer.counts),source:{missing:answer.missing},rows:answer.rows.map(wire)},moment=pageMoment(said);
    assert.ok(moment);
    this.list.page(asked,{...moment,rows:said.rows,more:answer.more});
  }
  told(answer,from) {
    const asked=from&&{of:line(from.of),rev:String(from.rev),seen:String(from.seen),missing:from.missing};
    const said=!answer?{}:{users:answer.resync?{at:at(answer.at),missing:answer.missing,resync:true}
      :{at:at(answer.at),changes:answer.changes.map(({rev,id,row})=>row?{rev:String(rev),row:wire(row)}:{rev:String(rev),gone:id}),more:answer.more,
        ...(answer.more?{upto:String(answer.upto)}:{counts:counted(answer.counts),missing:answer.missing})}};
    if (answer) this.lines.set(line(answer.at.of),answer.at.of);
    const told=listsTold(said,{users:asked},null);
    assert.ok(told,'what the operator says is whole: '+JSON.stringify([said,asked]));
    if (told.users) this.list.told(told.users,asked);
  }
}
const site=PageList;

test('in every order of the answers the page shows what a whole reading gives',()=>{
  const {n,wrong}=everyOrder({site});
  assert.equal(wrong,null);assert.equal(n,2*17*17*ORDERS.length);
});
test('over long runs too: answers lost, pages turned, the operator started anew over its records, others or an older copy',()=>{
  const {wrong,compared,seen}=longRuns(3000,{site});
  assert.equal(wrong,null);
  assert.ok(compared===18000&&Object.values(seen).every(n=>n>500),JSON.stringify({compared,seen}));
  assert.equal(aheadInAnotherLine({site}).wrong,null);
});

const OWNER='41'+'aa'.repeat(20),OF='00ff00ff00ff00ff';
const row=(id,key=1,more={})=>({id,owner:OWNER,type:'rent',status:'pending',steps:[],tag,started_key:key,ended_key:-1,...more});
const place=(rev,seen=rev,missing=[])=>({of:OF,rev:String(rev),seen:String(seen),missing});
const whole=(more={})=>({at:{of:OF,rev:'8'},changes:[{rev:'7',row:row('a')},{rev:'8',gone:'b'}],more:false,counts:[['rent','pending',1]],missing:[],...more});
const part=(more={})=>({at:{of:OF,rev:'7'},changes:[{rev:'7',row:row('a')}],more:true,upto:'9',...more});
const resync={at:{of:OF,rev:'2'},missing:['chain_rows'],resync:true};

test('what is told of the lists is taken whole, going on from the place asked from, or not at all',()=>{
  const told=(said,from=place(6),name='mine')=>listsTold({[name]:said},{[name]:from},OWNER);
  assert.deepEqual(told(whole()),{mine:{at:{of:OF,rev:8},changes:[{rev:7,id:'a',row:row('a')},{rev:8,id:'b',row:null}],more:false,counts:[['rent','pending',1]],missing:[]}});
  assert.deepEqual(told(part()).mine.upto,9);
  assert.deepEqual(told(resync,null),{mine:{at:{of:OF,rev:2},missing:['chain_rows'],resync:true}});
  assert.deepEqual(told({denied:true},null,'users'),{users:{denied:true}});
  // Nothing said: nothing new — but of a list with no place, or read past it, something is said always.
  assert.deepEqual(listsTold({},{mine:place(6),users:place(3)},OWNER),{});
  for (const from of [null,place(6,7)]) assert.equal(listsTold({},{mine:from},OWNER),null);
  // What is missing alone; a part that ends below what is held; another line.
  const none=(rev,missing)=>whole({at:{of:OF,rev},changes:[],counts:[],missing});
  assert.ok(told(none('6',['chain_rows']))&&told(part(),place(6,9))&&told(whole({at:{of:'1'.repeat(16),rev:'8'}})));
  // An administrator is told of everyone's rows, and of rows of no one.
  assert.ok(told(whole({changes:[{rev:'8',row:row('a',1,{owner:'41'+'bb'.repeat(20)})}]}),place(6),'users'));
  const more=said=>({...said,extra:1});
  for (const [what,said,from] of [
    ['nothing',null],['a list',[]],['denied one\'s own',{denied:true}],['a word more',more(whole())],['a word more of a part',more(part())],
    ['a line of no form',whole({at:{of:'0',rev:'8'}})],['a number that is no text',whole({at:{of:OF,rev:8}})],['a number in another form',whole({at:{of:OF,rev:'08'}})],['a number past what is counted exactly',resync.at&&{...resync,at:{of:OF,rev:'9999999999999999'}}],
    ['past a change not told',whole({at:{of:OF,rev:'9'}})],['no change and another number',none('7',['chain_rows'])],['no change and nothing else',none('6',[])],
    ['from where one stood',whole(),place(7)],['a part from where one stood',part(),place(7)],['with no place',whole(),null],['a part with no place',part(),null],
    ['older than what is held',whole(),place(6,9)],['a part of a list older than that',part(),place(6,10)],['a part to its end',part({upto:'7'})],['a part with nothing',part({changes:[],at:{of:OF,rev:'6'}})],
    ['out of order',whole({changes:[{rev:'8',gone:'b'},{rev:'7',row:row('a')}]})],['one number twice',whole({changes:[{rev:'8',gone:'b'},{rev:'8',row:row('a')}]})],
    ['a change of two kinds',whole({changes:[{rev:'8',gone:'b',row:row('b')}]})],['one gone with no name',whole({changes:[{rev:'8',gone:''}]})],
    ['another\'s row for one\'s own',whole({changes:[{rev:'8',row:row('a',1,{owner:'41'+'bb'.repeat(20)})}]})],
    ['a row with no tag',whole({changes:[{rev:'8',row:row('a',1,{tag:undefined})}]})],['a row with no key',whole({changes:[{rev:'8',row:row('a',null)}]})],['a row that is none',whole({changes:[{rev:'8',row:{id:'a'}}]})],
    ['counts of nothing',whole({counts:[['rent','pending',0]]})],['no counts',whole({counts:null})],['a word that is none',whole({missing:['A']})],['to read anew, and not',{...resync,resync:false}],
  ]) assert.equal(told(said,from===undefined?place(6):from),null,what);
  // One wrong, and nothing is taken of the others; nor of a list not asked for.
  assert.equal(listsTold({mine:whole(),users:more(whole())},{mine:place(6),users:place(6)},OWNER),null);
  assert.equal(listsTold({mine:whole()},{users:place(6)},OWNER),null);
  assert.equal(listsTold([],{mine:place(6)},OWNER),null);
});
test('the moment of a page is read whole or not at all',()=>{
  const page={at:{of:OF,rev:'8'},counts:[['rent','pending',1]],source:{missing:[]},rows:[row('a')]};
  assert.deepEqual(pageMoment(page),{at:{of:OF,rev:8},counts:page.counts,missing:[]});
  for (const [name,value] of [['at',undefined],['at',{of:OF}],['counts',undefined],['counts',[['rent','pending']]],['source',undefined],['source',{missing:null}],['rows',[row('a',null)]]]) assert.equal(pageMoment({...page,[name]:value}),null,name);
});
test('no more is gathered than so much: of a long answer the list is read anew, and a page long on its way is asked for again',()=>{
  const at=rev=>({of:OF,rev}),change=n=>({rev:n,id:'r'+n,row:row('r'+n,n)}),q={sort:'started',limit:9};
  const begun=()=>{ const list=new HeldList(2);assert.equal(list.page(list.ask('p',q),{at:at(1),counts:[],missing:[],rows:[],more:false}),true);return list; };
  const portion=(from,to)=>({at:at(to),changes:Array.from({length:to-from},(_,i)=>change(from+1+i)),more:true,upto:9});
  let list=begun();
  list.told(portion(1,3),list.place());assert.equal(list.place().rev,'3');
  list.told(portion(3,4),list.place());assert.deepEqual([list.place(),list.portions.size,list.view('p')],[null,0,null]);
  list=begun();const early=list.ask('late',q),last=(from,to)=>({...portion(from,to),more:false,counts:[],missing:[]});
  list.told(last(1,3),list.place());assert.equal(list.log.length,2);
  list.told(last(3,4),list.place());assert.equal(list.log.length,0);
  assert.equal(list.page(early,{at:at(1),counts:[],missing:[],rows:[],more:false}),false,'read before what is no more kept');
});
test('what the list misses is by the latest reading of it, whichever page comes last',()=>{
  const list=new HeldList(),q={sort:'started',limit:9},page=(rev,missing)=>({at:{of:OF,rev},counts:[],missing,rows:[],more:false});
  list.page(list.ask('first',q),page(1,[]));
  const early=list.ask('early',q),late=list.ask('late',q);
  assert.ok(list.page(late,page(3,['chain_rows']))&&list.page(early,page(2,[])));
  assert.deepEqual(list.place(),{of:OF,rev:'1',seen:'3',missing:['chain_rows']});
});
