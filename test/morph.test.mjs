import test from 'node:test';
import assert from 'node:assert/strict';
import {morphChildren} from '../public/morph.mjs';
import {renderApp} from '../public/views.mjs';
import {RENT_DEFAULTS} from '../public/forms.mjs';
import {SAID} from './whole-fixture.mjs';

// A small model of the page tree: what morph reads and changes, no more.
// It counts every change made to it, so a test can say "nothing was touched".
let changes=0;
class Node {
  constructor(type,name,data='') { this.nodeType=type;this.nodeName=name;this.text=data;this.childNodes=[];this.parentNode=null;this.map=new Map();this.typed=undefined; }
  get data() { return this.text; }
  set data(text) { changes++;this.text=text; }
  get attributes() { return [...this.map].map(([name,value])=>({name,value})); }
  getAttribute(name) { return this.map.has(name)?this.map.get(name):null; }
  hasAttribute(name) { return this.map.has(name); }
  setAttribute(name,value) { changes++;this.map.set(name,String(value)); }
  removeAttribute(name) { changes++;this.map.delete(name); }
  get firstChild() { return this.childNodes[0]||null; }
  get nextSibling() { const all=this.parentNode?.childNodes||[];return all[all.indexOf(this)+1]||null; }
  // As in a browser: the text of a field follows its attribute until it is typed in or set.
  get value() { return this.typed===undefined?(this.getAttribute('value')||''):this.typed; }
  set value(text) { changes++;this.typed=String(text); }
  get textContent() { return this.nodeType===3?this.data:this.childNodes.map(child=>child.textContent).join(''); }
  detach() { if (this.parentNode) { const all=this.parentNode.childNodes;all.splice(all.indexOf(this),1);this.parentNode=null; } }
  insertBefore(node,before) {
    changes++;node.detach();
    const at=before?this.childNodes.indexOf(before):this.childNodes.length;
    assert.ok(at>=0,'insertBefore: the reference is not a child');
    this.childNodes.splice(at,0,node);node.parentNode=this;return node;
  }
  removeChild(node) { changes++;assert.equal(node.parentNode,this);node.detach();return node; }
  cloneNode() {
    const copy=new Node(this.nodeType,this.nodeName,this.data);
    for (const [name,value] of this.map) copy.map.set(name,value);
    for (const child of this.childNodes) { const twin=child.cloneNode();twin.parentNode=copy;copy.childNodes.push(twin); }
    return copy;
  }
}
const VOID=new Set(['input','br','img','hr','meta','link']);
function parse(html) {
  const root=new Node(11,'#fragment');let open=root;
  const token=/<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)((?:\s+[^\s=>\/]+(?:="[^"]*")?)*)\s*(\/?)>|[^<]+/g;
  for (const found of html.matchAll(token)) {
    const [text,closing,tag,attrs,selfClosed]=found;
    if (closing) { assert.equal(open.nodeName,closing.toUpperCase(),'unbalanced '+closing);open=open.parentNode; }
    else if (tag) {
      const node=new Node(1,tag.toUpperCase());
      for (const [,name,value] of attrs.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) node.map.set(name,value||'');
      node.parentNode=open;open.childNodes.push(node);
      if (!VOID.has(tag)&&!selfClosed) open=node;
    } else if (!text.startsWith('<!--')) { const node=new Node(3,'#text',text);node.parentNode=open;open.childNodes.push(node); }
  }
  assert.equal(open,root,'unclosed '+open.nodeName);
  return root;
}
function write(node) {
  if (node.nodeType===3) return node.data;
  const inner=node.childNodes.map(write).join('');
  if (node.nodeType!==1) return inner;
  const attrs=[...node.map].sort(([a],[b])=>a<b?-1:1).map(([name,value])=>' '+name+'="'+value+'"').join('');
  return '<'+node.nodeName.toLowerCase()+attrs+'>'+inner+'</'+node.nodeName.toLowerCase()+'>';
}
const find=(node,test)=>test(node)?node:node.childNodes.reduce((found,child)=>found||find(child,test),null);
const byId=(root,id)=>find(root,node=>node.nodeType===1&&node.getAttribute('id')===id);
const all=(node,into=[])=>{ into.push(node);node.childNodes.forEach(child=>all(child,into));return into; };
function bring(page,html,focused=null) { changes=0;morphChildren(page,parse(html),focused);return changes; }

test('the model reads and writes the text of a page as it is',()=>{
  const html='<div class="a"><p id="p">One &amp; two</p><input name="x" value="1"><svg viewBox="0 0 1 1"><path d="M0 0"/></svg></div>';
  assert.equal(write(parse(html)),'<div class="a"><p id="p">One &amp; two</p><input name="x" value="1"></input><svg viewBox="0 0 1 1"><path d="M0 0"></path></svg></div>');
});

test('a page that did not change is not touched at all',()=>{
  const html='<main><h1>Pool</h1><form data-form="rent"><input name="energy" value="65000"></form><p>10 TRX</p></main>';
  const page=parse(html),before=all(page);
  assert.equal(bring(page,html),0);
  assert.deepEqual(all(page),before);
});

test('a value that changed changes its text alone; the field beside it is the same field',()=>{
  const page=parse('<main><form data-form="rent"><input id="e" name="energy" value="65000"></form><p id="cost">10 TRX</p><p>Note</p></main>');
  const input=byId(page,'e'),cost=byId(page,'cost'),text=cost.firstChild;
  input.value='70000';   // typed since the page was drawn
  assert.equal(bring(page,'<main><form data-form="rent"><input id="e" name="energy" value="70000"></form><p id="cost">11 TRX</p><p>Note</p></main>',input),2);
  assert.equal(byId(page,'e'),input);assert.equal(byId(page,'cost'),cost);assert.equal(cost.firstChild,text);
  assert.equal(text.data,'11 TRX');assert.equal(input.value,'70000');assert.equal(input.getAttribute('value'),'70000');
});

test('the field being typed in keeps its text; another field takes the text of the page',()=>{
  const html=value=>'<form data-form="rent"><input id="a" name="a" value="'+value+'"><input id="b" name="b" value="'+value+'"></form>';
  const page=parse(html('1')),a=byId(page,'a'),b=byId(page,'b');
  a.value='12';b.value='12';
  bring(page,html('5'),a);
  assert.equal(a.value,'12');assert.equal(b.value,'5');
  // A form emptied after it was sent is emptied on the screen, though its attribute never changed.
  const sent=parse('<form data-form="rent"><input id="a" name="a" value=""></form>'),field=byId(sent,'a');
  field.value='typed';
  bring(sent,'<form data-form="rent"><input id="a" name="a" value=""></form>');
  assert.equal(field.value,'');
});

test('a notice that comes or goes moves nothing: every other element stays the same element',()=>{
  const body='<div class="page-title"><h1>Pool</h1></div><div class="stats-grid"><p>1</p></div><section class="card"><form data-form="rent"><input id="e" name="energy" value="1"></form></section>';
  const page=parse('<main>'+body+'</main>'),main=page.firstChild,kept=[...main.childNodes],input=byId(page,'e');
  assert.equal(bring(page,'<main><div class="notice success"><span>Copied</span></div>'+body+'</main>',input),1);
  assert.deepEqual(main.childNodes.slice(1),kept);assert.equal(main.firstChild.getAttribute('class'),'notice success');
  assert.equal(bring(page,'<main>'+body+'</main>',input),1);
  assert.deepEqual(main.childNodes,kept);assert.equal(byId(page,'e'),input);
});

test('a list of choices that is being chosen from is left as it is',()=>{
  const html=votes=>'<form data-form="operator-vote"><datalist id="ws"><option value="T1">sr-8 · '+votes+' votes</option></datalist><input id="sr" name="sr" data-vote-index="0" list="ws" value=""><p id="free">'+votes+'</p></form>';
  const page=parse(html('100')),input=byId(page,'sr'),list=byId(page,'ws'),option=list.firstChild;
  bring(page,html('200'),input);
  assert.equal(list.firstChild,option);assert.equal(option.firstChild.data,'sr-8 · 100 votes');
  assert.equal(byId(page,'free').firstChild.data,'200');assert.equal(byId(page,'sr'),input);
  // Once the field is left, the list follows the page again.
  bring(page,html('200'));
  assert.equal(option.firstChild.data,'sr-8 · 200 votes');
});

test('a block the visitor opened stays open, and the page can open one',()=>{
  const html=open=>'<details id="rent-advanced"'+(open?' open=""':'')+'><summary>Fees</summary><p>x</p></details>';
  const page=parse(html(false)),block=byId(page,'rent-advanced');
  block.map.set('open','');   // the visitor opened it
  assert.equal(bring(page,html(false)),0);assert.ok(block.hasAttribute('open'));
  const closed=parse(html(false));
  bring(closed,html(true));assert.ok(byId(closed,'rent-advanced').hasAttribute('open'));
});

test('fields are told apart by what they are for, not by where they stand',()=>{
  const row=index=>'<div class="vote-row"><input id="vote-sr-'+index+'" name="sr" data-vote-index="'+index+'" value="T'+index+'"></div>';
  const page=parse('<form data-form="operator-vote">'+row(0)+row(1)+'</form>'),second=byId(page,'vote-sr-1');
  // Another form in its place is another form: nothing of the old one is reused for it.
  const rent=parse('<section><form data-form="rent"><input name="energy" value="1"></form></section>'),old=find(rent,node=>node.nodeName==='INPUT');
  bring(rent,'<section><form data-form="withdraw"><input name="amount" value=""></form></section>');
  assert.notEqual(find(rent,node=>node.nodeName==='INPUT'),old);
  assert.equal(write(rent),'<section><form data-form="withdraw"><input name="amount" value=""></input></form></section>');
  bring(page,'<form data-form="operator-vote">'+row(0)+row(1)+row(2)+'</form>',second);
  assert.equal(byId(page,'vote-sr-1'),second);assert.ok(byId(page,'vote-sr-2'));
});

const owner='41'+'11'.repeat(20),pool='41'+'22'.repeat(20),network='ab'.repeat(32);
const dashboard={head:{number:100,time:1794828000000},solid:{number:80,time:1794827940000},
  ...SAID,energy:{total_energy_limit:'180000000000',total_energy_weight:'12000000000',available_energy:'1000000'},
  open_orders:1,
  tep:{nav:{numerator_sun:'1',denominator_units:'1000000000000'}}};
const order=(id,remaining)=>({id,energy:'70000',remaining_energy:remaining,price_sun_per_million_energy_day:'35000000',lease_seconds:'86400',
  payment_budget_sun:'2450015',remaining_budget_sun:'2450015',status:'open'});
function state(patch={}) {
  return {route:'energy',config:{pool,network_id:network},dashboard,owner:null,portfolio:null,tep:null,active:null,
    pending:[],busy:null,toast:null,
    forms:{rent:{...RENT_DEFAULTS,energy:'65000',price:'100'},mint:{amount:''},unmint:{amount:''},deposit:{amount:''},withdraw:{amount:''},faucet:{amount:''}},...patch};
}
test('whatever the page was, it becomes exactly the page that is drawn next',()=>{
  const pages=[state(),state({owner}),state({owner,accountMenu:true}),state({toast:{text:'Copied',type:'success',floating:true}}),
    state({owner,orderView:'own',portfolio:{orders:[order('web-order-1','70000')]}}),
    state({owner,orderView:'own',portfolio:{orders:[order('web-order-2','0'),order('web-order-1','25000')]}}),
    state({route:'wiki',owner}),state({route:'account',owner}),state({route:'account',owner}),
    state({busy:'Preparing the rental terms…'}),state({error:'No connection to the operator.'}),
    state({forms:{rent:{...RENT_DEFAULTS,energy:'1',price:'1',duration_unit:'hours'},mint:{amount:'5'},unmint:{amount:''},deposit:{amount:''},withdraw:{amount:''},faucet:{amount:''}}})
  ].map(renderApp);
  for (const from of pages) for (const to of pages) {
    const page=parse(from);
    morphChildren(page,parse(to));
    assert.equal(write(page),write(parse(to)));
  }
});

test('a refresh that changes one number of the page changes that number and nothing else',()=>{
  const first=state({owner}),later=state({owner,dashboard:{...dashboard,energy:{...dashboard.energy,available_energy:'1000001'}}});
  const page=parse(renderApp(first)),before=all(page).filter(node=>node.nodeType===1);
  const made=bring(page,renderApp(later));
  assert.ok(made>=1&&made<=3,'changes: '+made);
  assert.deepEqual(all(page).filter(node=>node.nodeType===1),before);
});
