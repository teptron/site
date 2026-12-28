// What is wrong with a form is shown in the form, beside the field it
// concerns, until something has been reviewed or signed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {workWithFeedback,formError,placeFormError} from '../public/feedback.mjs';
import {at} from '../public/format.mjs';
import {RENT_DEFAULTS,rentQuote,rentalFeeCaps,rentTerms,withdrawInput,walletInput} from '../public/forms.mjs';
import {testTrxAmount} from '../public/faucet.mjs';
import {voteTerms} from '../public/operator-vote.mjs';
import {claimStakeTerms} from '../public/operator-claim.mjs';
import {renderRentQuote} from '../public/views.mjs';
import {dashboard as panel} from './operator-fixture.mjs';
import {SAID,TERMS} from './whole-fixture.mjs';

// The few parts of a page these functions touch.
class Node {
  constructor(tag,attrs={},children=[]) {
    this.tag=tag;this.attrs={...attrs};this.children=[];this.parent=null;this.textContent='';this.open=false;
    for(const child of children)this.appendChild(child);
  }
  get className() {return this.attrs.class||'';}
  set className(value) {this.attrs.class=value;}
  get id() {return this.attrs.id||'';}
  setAttribute(name,value) {this.attrs[name]=String(value);}
  appendChild(child) {child.remove?.();child.parent=this;this.children.push(child);return child;}
  remove() {if(this.parent){this.parent.children=this.parent.children.filter(item=>item!==this);this.parent=null;}}
  insertAdjacentElement(where,node) {
    const list=this.parent.children,at=list.indexOf(this)+(where==='afterend'?1:0);
    node.remove();node.parent=this.parent;list.splice(at,0,node);return node;
  }
  matches(selector) {
    const [,tag,rest]=selector.match(/^([a-z]*)(.*)$/);
    if(tag&&tag!==this.tag)return false;
    for(const [,cls] of rest.matchAll(/\.([a-z-]+)/g))if(!this.className.split(' ').includes(cls))return false;
    for(const [,name,,value] of rest.matchAll(/\[([a-z-]+)(="([^"]*)")?\]/g))
      if(!(name in this.attrs)||value!==undefined&&this.attrs[name]!==value)return false;
    return true;
  }
  all() {return this.children.flatMap(child=>[child,...child.all()]);}
  querySelectorAll(selector) {return this.all().filter(node=>node.matches(selector));}
  querySelector(selector) {return this.querySelectorAll(selector)[0]||null;}
  closest(selector) {for(let node=this;node;node=node.parent)if(node.matches(selector))return node;return null;}
}
const el=(tag,attrs,...children)=>new Node(tag,attrs,children);
const create=tag=>new Node(tag);
function rentPage() {
  const duration=el('input',{name:'duration'}),fees=el('input',{name:'fees'});
  const hidden=el('details',{id:'rent-advanced'},el('label',{class:'field'},fees));
  const submit=el('button',{type:'submit'});
  const form=el('form',{'data-form':'rent'},el('label',{class:'field'},el('input',{name:'energy'})),
    el('div',{class:'rent-duration'},el('label',{class:'field'},duration)),hidden,submit);
  return {root:el('main',{},form),form,duration,fees,hidden,submit};
}

test('a check names its field, and the first name given stays',()=>{
  assert.equal(at('price',()=>7),7);
  assert.throws(()=>at('price',()=>{throw new Error('low');}),error=>error.field==='price'&&error.index===undefined);
  assert.throws(()=>at('outer',()=>at('inner',()=>{throw new Error('x');},2)),error=>error.field==='inner'&&error.index===2);
  // Something that is not an error object passes through as it is.
  assert.throws(()=>at('price',()=>{throw 'declined';}),error=>error==='declined');
});

test('every form says which field is wrong',()=>{
  const TERMS={recovery_seconds:'86400',min_lease_seconds:'300',min_order_energy:'30000',min_part_energy:'30000'};
  const form=(patch={})=>({...RENT_DEFAULTS,energy:'65000',price:'100',...patch});
  const field=(work,name,index)=>assert.throws(work,error=>error.field===name&&error.index===index,name);
  field(()=>rentQuote(form({max_fills:'3'}),null,TERMS),'max_fills');
  field(()=>rentQuote(form({max_fills:'0'}),null,TERMS),'max_fills');
  field(()=>rentQuote(form({energy:'29999'}),null,TERMS),'energy');
  field(()=>rentQuote(form({energy:'abc'}),null,TERMS),'energy');
  field(()=>rentQuote(form({duration:'1'}),null,{...TERMS,min_lease_seconds:'172800'}),'duration');
  field(()=>rentQuote(form({duration:'1.5'}),null,TERMS),'duration');
  field(()=>rentQuote(form({duration:'31'}),null,TERMS),'duration');
  field(()=>rentQuote(form({price:'1'}),'35000000',TERMS),'price');
  field(()=>rentQuote(form({price:'x'}),null,TERMS),'price');
  field(()=>rentalFeeCaps(form({fees:'0'})),'fees');
  field(()=>rentalFeeCaps(form({max_fee_limit:'x'})),'max_fee_limit');
  const pool={...SAID,head:{time:1794828000000},energy:{total_energy_limit:'180000000000',total_energy_weight:'12000000000'}};
  const config={pool:'41'+'22'.repeat(20),network_id:'ab'.repeat(32)},owner='41'+'11'.repeat(20);
  field(()=>rentTerms(form({order_validity_hours:'721'}),pool,config,owner),'order_validity_hours');
  field(()=>rentTerms(form({receiver:config.pool}),pool,config,owner),'receiver');
  field(()=>rentTerms(form({receiver:'bad'}),pool,config,owner,()=>{throw new Error('Not an address.');}),'receiver');
  // Nothing the visitor typed is wrong here, so no field is named.
  assert.throws(()=>rentTerms(form(),{},config,owner),error=>error.field===undefined);
  field(()=>withdrawInput({amount:'5'},'3000000'),'amount');
  field(()=>withdrawInput({amount:''},'3000000'),'amount');
  field(()=>walletInput('deposit',{amount:'0'}),'amount');
  field(()=>walletInput('mint',{amount:'x'},{}),'amount');
  field(()=>testTrxAmount('0',{enabled:true,test_only:true,max_request_sun:'10'}),'amount');
  field(()=>testTrxAmount('1',{enabled:true,test_only:true,max_request_sun:'10'}),'amount');
  assert.throws(()=>testTrxAmount('1',{enabled:false}),error=>error.field===undefined);
  const hex=value=>value,sr='41'+'33'.repeat(20),other='41'+'44'.repeat(20);
  field(()=>voteTerms({votes:[{sr,count:'1'},{sr:'nope',count:'1'}],fee:'30'},panel(),hex),'sr',1);
  field(()=>voteTerms({votes:[{sr,count:'1'},{sr,count:'1'}],fee:'30'},panel(),hex),'sr',1);
  field(()=>voteTerms({votes:[{sr,count:'0'}],fee:'30'},panel(),hex),'count',0);
  field(()=>voteTerms({votes:[{sr,count:'1'},{sr:other,count:'900000'}],fee:'30'},panel(),hex),'count',1);
  field(()=>voteTerms({votes:[{sr,count:'1'}],fee:'0'},panel(),hex),'fee');
  field(()=>voteTerms({votes:[{sr,count:'1'}],fee:'1001'},panel(),hex),'fee');
  field(()=>claimStakeTerms({fee:'0'},panel()),'fee');
  field(()=>claimStakeTerms({fee:'1001'},panel()),'fee');
});

test('what is wrong before any review goes to the form, not to a notice',async()=>{
  const state={busy:null,confirm:null},toasts=[];let renders=0;
  const ui={render:()=>renders++,toast:(text,type)=>toasts.push({text,type})};
  const wrong=Object.assign(new Error('The rental period is below the minimum of the pool: 5 minutes.'),{field:'duration'});
  await workWithFeedback(state,'Preparing…',async()=>{throw wrong;},{...ui,form:{form:'rent',setting:null}});
  assert.deepEqual(state.formError,{form:'rent',setting:null,field:'duration',index:null,message:wrong.message});
  assert.deepEqual(toasts,[]);assert.equal(state.busy,null);
  // The next submission starts clean, and a success leaves nothing behind.
  let during;
  await workWithFeedback(state,'Preparing…',async()=>{during=state.formError;},{...ui,form:{form:'rent',setting:null}});
  assert.equal(during,null);assert.equal(state.formError,null);
  // An operator's refusal has no field: it still belongs to the form.
  await workWithFeedback(state,'Preparing…',async()=>{throw new Error('The deposit balance is too low.');},{...ui,form:{form:'operator-settings',setting:'min_order_energy'}});
  assert.deepEqual(state.formError,{form:'operator-settings',setting:'min_order_energy',field:null,index:null,message:'The deposit balance is too low.'});
  // Work that no form started keeps the notice.
  state.formError=null;
  await workWithFeedback(state,'Refreshing…',async()=>{throw new Error('The operator is unavailable.');},ui);
  assert.equal(state.formError,null);assert.equal(toasts.length,1);
  // Once there is a review dialog the error is the dialog's.
  const confirmation={kind:'order'};state.confirm=confirmation;
  await workWithFeedback(state,'Signing…',async()=>{throw new Error('The signature was not given.');},{...ui,form:{form:'rent',setting:null}});
  assert.equal(state.formError,null);assert.ok(confirmation.error);assert.equal(toasts.length,1);
  // A field name that could not have come from a form is not used as one.
  assert.equal(formError({form:'rent'},Object.assign(new Error('x'),{field:'a"]b'})).field,null);
  assert.equal(formError({form:'rent'},Object.assign(new Error('x'),{field:'count',index:-1})).index,null);
});

test('the remark stands inside the label of its field and marks the field',()=>{
  const page=rentPage();
  const note=placeFormError(page.root,{form:'rent',setting:null,field:'duration',index:null,message:'Too short.'},create);
  assert.equal(note.parent,page.duration.parent);
  assert.equal(note.textContent,'Too short.');
  assert.equal(note.attrs.role,'alert');assert.match(note.className,/form-error/);
  assert.equal(page.duration.attrs['aria-invalid'],'true');
  // Drawn again for another field, the earlier remark is gone and a hidden field is shown.
  assert.equal(page.hidden.open,false);
  const second=placeFormError(page.root,{form:'rent',setting:null,field:'fees',index:null,message:'Too small.'},create);
  assert.equal(page.root.querySelectorAll('.form-error').length,1);
  assert.equal(second.parent,page.fees.parent);assert.equal(page.hidden.open,true);
  // Without a field, or with a field the form does not have, it stands above the submit button.
  for(const field of [null,'unknown']) {
    const third=placeFormError(page.root,{form:'rent',setting:null,field,index:null,message:'Refused.'},create);
    const siblings=page.form.children;
    assert.equal(siblings[siblings.indexOf(page.submit)-1],third);
    assert.equal(page.root.querySelectorAll('.form-error').length,1);
  }
  // Nothing to show removes what was shown; a form that is not on the page shows nothing.
  assert.equal(placeFormError(page.root,null,create),null);
  assert.equal(page.root.querySelectorAll('.form-error').length,0);
  assert.equal(placeFormError(page.root,{form:'withdraw',setting:null,field:'amount',index:null,message:'x'},create),null);
  assert.equal(placeFormError(page.root,{form:'re"nt',setting:null,field:null,index:null,message:'x'},create),null);
});

test('a row of a table and a repeated row get the remark in their own place',()=>{
  // Settings: the field stands in another cell than its form and names it.
  const row=id=>{
    const input=el('input',{name:id,form:'setting-form-'+id});
    const label=el('label',{class:'settings-new','data-form-error':'setting-form-'+id},el('div',{class:'input-wrap'},input));
    const form=el('form',{id:'setting-form-'+id,'data-form':'operator-settings','data-setting':id},el('button',{type:'submit'}));
    return {input,label,form,tr:el('tr',{},el('td',{},label),el('td',{},form))};
  };
  const energy=row('min_order_energy'),lease=row('min_lease_seconds');
  const root=el('main',{},el('table',{},energy.tr,lease.tr));
  let note=placeFormError(root,{form:'operator-settings',setting:'min_lease_seconds',field:'min_lease_seconds',index:null,message:'From 1 second.'},create);
  assert.equal(note.parent,lease.label);assert.equal(lease.input.attrs['aria-invalid'],'true');
  assert.equal(energy.label.children.length,1);
  // A refusal without a field goes to the same cell of that row, not beside the button.
  note=placeFormError(root,{form:'operator-settings',setting:'min_order_energy',field:null,index:null,message:'Refused.'},create);
  assert.equal(note.parent,energy.label);assert.equal(lease.label.children.length,1);
  // Votes: the row is told by its index.
  const sr=i=>el('input',{name:'sr','data-vote-index':String(i)}),rows=[sr(0),sr(1)];
  const votes=el('main',{},el('form',{'data-form':'operator-vote'},...rows.map(input=>el('label',{class:'field'},input)),el('button',{type:'submit'})));
  note=placeFormError(votes,{form:'operator-vote',setting:null,field:'sr',index:1,message:'Check the address.'},create);
  assert.equal(note.parent,rows[1].parent);assert.equal(rows[0].parent.children.length,1);
});

test('the rental estimate does not repeat a remark that stands beside its field',()=>{
  const forms={rent:{...RENT_DEFAULTS,energy:'65000',duration:'1',price:'100'}};
  const pool={...SAID,rental_terms:{...TERMS,recovery_seconds:'86400',min_lease_seconds:'172800',min_order_energy:'30000',min_part_energy:'30000'}};
  const state={forms,dashboard:pool,config:{}};
  assert.match(renderRentQuote(state),/role="alert">The rental period is below the minimum of the pool: 2 days\./);
  assert.ok(!renderRentQuote({...state,formError:{form:'rent',field:'duration'}}).includes('role="alert"'));
  // A remark of another form does not hide it.
  assert.ok(renderRentQuote({...state,formError:{form:'withdraw',field:'amount'}}).includes('role="alert"'));
});
