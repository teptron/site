// The renewal of a running rental: what it costs, the text that is signed, the form under its
// row, and what became of what was handed in.
import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {renewalQuote,validatePreparedRenewal,placeRenewal,settleRenewals,openRenewals,renewalOutcome,renewalRecord,checkRenewal,renewButton,RETRY_MS} from '../public/renewal.mjs';
import {renewalSigningMessage} from '../public/signing.mjs';
import {ApiError,IntentLedger,portfolioIntent,walletIntent} from '../public/api.mjs';
import {handIn} from '../public/signed-actions.mjs';
import {describeOperation,OP_LISTS,OP_TYPES} from '../public/operations.mjs';
import {operationEvents} from '../public/notifications.mjs';
import {dateTime,tronAddress} from '../public/format.mjs';
import {openPage,dashboard,settle,OWNER,NET,POOL,DEPOSIT} from './page-fixture.mjs';

const LEASE='cd'.repeat(32),DIGEST='ef'.repeat(32),TX='ab'.repeat(32),DAY=86400000,SIGNATURE='0x'+'11'.repeat(65),RECEIVER='41'+'44'.repeat(20);
const terms=(over={})=>({rental_terms:{discount_amount_permille:'0',discount_full_amount_sun:'1',discount_term_permille:'0',discount_full_term_seconds:'1',...over}});
const offered=(over={})=>({schema:1,renewable:true,reason:null,last:null,energy:'1000000',receiver:RECEIVER,ends_at_ms:1800000000000,most_days:'27',price_sun_per_million_energy_day:'33000000',
  minimum_price_sun_per_million_energy_day:'5000000',added_stake_sun:'0',max_fee_limit_sun:'5000000',fee_budget_sun:'6000000',deposit:DEPOSIT,...over});
const last=(state,over={})=>({digest:DIGEST,renewal_id:'r',order_id:'o',lease:LEASE,state,why:null,txid:TX,added_days:'10',payment_sun:'326700000',fee_budget_sun:'6000000',fee_sun:null,ends_at_ms:1800000000000,new_end_ms:1800000000000+10*DAY,at_ms:1,...over});

test('the text is the one the signer makes of the same terms',()=>{
  const vector=JSON.parse(fs.readFileSync(new URL('./fixtures/renewal-grant-utf8-v1.json',import.meta.url),'utf8'));
  assert.equal(renewalSigningMessage(vector.grant),vector.signing_message);
});
test('the days cost Energy by days by price, rounded up, less the discount; no recovery day',()=>{
  // A million Energy, ten days at 33 TRX, is 330 TRX; a hundredth off is 326.7.
  const quote=renewalQuote({days:'10',price:'33'},offered(),terms({discount_amount_permille:'10'}));
  assert.deepEqual([quote.full_sun,quote.discount_sun,quote.payment_sun,quote.most_sun,quote.new_end_ms],['330000000','3300000','326700000','332700000',1800000000000+10*DAY]);
  // 65,001 × 60,000,001 / 1,000,000 = 3,900,060.065001.
  assert.equal(renewalQuote({days:'1',price:'60.000001'},offered({energy:'65001'}),terms()).payment_sun,'3900061');
  // 18 TRX: 18 of 1,000 TRX and 3 of 30 days, a hundredth each: 3,240 and 18,000 SUN.
  const both=renewalQuote({days:'3',price:'60'},offered({energy:'100000'}),terms({discount_amount_permille:'10',discount_full_amount_sun:'1000000000',discount_term_permille:'10',discount_full_term_seconds:'2592000'}));
  assert.deepEqual([both.full_sun,both.discount_sun,both.payment_sun],['18000000','21240','17978760']);
  for (const days of ['0','28','','1.5','-1','x']) assert.throws(()=>renewalQuote({days,price:'33'},offered(),terms()),error=>error.field==='days'&&/1 to 27 days now/.test(error.message),days);
  assert.throws(()=>renewalQuote({days:'2',price:'33'},offered({most_days:'1'}),terms()),/by 1 day now/);
  for (const price of ['4.999999','0','','x']) assert.throws(()=>renewalQuote({days:'1',price},offered(),terms()),error=>error.field==='price',price);
  assert.throws(()=>renewalQuote({days:'1',price:'4.9'},offered(),terms()),/minimum of the pool: 5 SUN/);
});

const HEAD=1799000000000;
const grant=(over={})=>({renewal_id:'renewal-1',network_id:NET,pool:POOL,owner:OWNER,deposit:DEPOSIT,deposit_root:'02'+'ee'.repeat(32),operator:'41'+'ff'.repeat(20),operator_epoch:'1',rental:'ab'.repeat(32),lease:LEASE,
  lease_end:'1800000000',lease_payments:'7',receiver:RECEIVER,resource:'1',energy:'1000000',added_days:'10',price_sun_per_million_energy_day:'33000000',payment_sun:'326700000',fee_budget_sun:'6000000',
  max_fee_limit_sun:'5000000',max_target_sun:'100000000',expires_at_ms:String(HEAD+300000),signature_scheme:'tip191_utf8_v1',...over});
// As components/executor/src/renewal.rs writes it.
const TEXT='TEP energy rental renewal UTF-8 v1\n'+
  'Authorize one payment that moves the end of a running Energy rental by added_days and delivers no new Energy, by one transaction from the deposit, whose fee is paid also if it fails and is fee_budget_sun at the most:\n'+
  'signature_scheme: tip191_utf8_v1\nrenewal_id: renewal-1\nnetwork_id: '+NET+'\npool: '+POOL+'\nowner: '+OWNER+'\ndeposit: '+DEPOSIT+'\ndeposit_root: 02'+'ee'.repeat(32)+'\noperator: 41'+'ff'.repeat(20)+'\noperator_epoch: 1\n'+
  'rental: '+'ab'.repeat(32)+'\nlease: '+LEASE+'\nlease_end: 1800000000\nlease_payments: 7\nreceiver: '+RECEIVER+'\nresource: 1\nenergy: 1000000\nadded_days: 10\nprice_sun_per_million_energy_day: 33000000\n'+
  'payment_sun: 326700000\nfee_budget_sun: 6000000\nmax_fee_limit_sun: 5000000\nmax_target_sun: 100000000\nexpires_at_ms: '+(HEAD+300000);
const signable=(g=grant(),over={})=>({grant:g,digest:DIGEST,signing_message:renewalSigningMessage(g),signing_mode:'utf8',signature_scheme:'tip191_utf8_v1',new_end_ms:1800000000000+10*DAY,...over});
const scope=()=>({renewal_id:'renewal-1',lease:LEASE,network_id:NET,pool:POOL,owner:OWNER,offer:offered(),quote:renewalQuote({days:'10',price:'33'},offered(),terms({discount_amount_permille:'10'})),head_ms:HEAD});

test('the text is made here anew, and any other field than what was asked and shown is refused',()=>{
  assert.equal(renewalSigningMessage(grant()),TEXT);
  assert.equal(validatePreparedRenewal(signable(),scope(),HEAD),TEXT);
  const other='41'+'99'.repeat(20);
  for (const change of [{renewal_id:'renewal-2'},{network_id:'9'.repeat(64)},{pool:other},{owner:other},{deposit:other},{lease:'9'.repeat(64)},{lease_end:'1800000001'},{receiver:other},{resource:'0'},{energy:'999999'},{added_days:'11'},
    {price_sun_per_million_energy_day:'33000001'},{payment_sun:'326700001'},{payment_sun:'326699999'},{fee_budget_sun:'6000001'},{max_fee_limit_sun:'5000001'},{expires_at_ms:String(HEAD)},{expires_at_ms:String(HEAD+3600001)}])
    assert.throws(()=>validatePreparedRenewal(signable(grant(change)),scope(),HEAD),undefined,JSON.stringify(change));
  // Whatever the grant says, the text says it too: every field changed under the same text is refused.
  for (const key of Object.keys(grant())) {
    const value=grant()[key],changed=grant({[key]:/^[0-9]$/.test(value)?String(Number(value)+1):value.slice(0,-1)+(value.endsWith('1')?'2':'1')});
    assert.throws(()=>validatePreparedRenewal({...signable(),grant:changed},scope(),HEAD),undefined,key);
    const {[key]:gone,...less}=grant();
    assert.throws(()=>validatePreparedRenewal({...signable(),grant:less},scope(),HEAD),undefined,'without '+key);
  }
  for (const change of [{to:other},{energy:1000000},{lease:LEASE.toUpperCase()},{added_days:'010'}]) assert.throws(()=>renewalSigningMessage(grant(change)),undefined,JSON.stringify(change));
  for (const over of [{signing_message:TEXT+' '},{signing_mode:'hex'},{signature_scheme:'x'},{new_end_ms:1},{digest:''}]) assert.throws(()=>validatePreparedRenewal(signable(grant(),over),scope(),HEAD),undefined,JSON.stringify(over));
});

test('an answer that is not whole, or of another rental, is no answer',()=>{
  const about={lease:LEASE,id:'r'};
  assert.ok(checkRenewal(offered({last:last('sent')}),about));
  assert.ok(checkRenewal({schema:1,renewable:false,reason:'This rental is over.',last:null},about));
  for (const bad of [null,{},offered({schema:2}),offered({energy:5}),offered({most_days:'0'}),offered({receiver:'x'}),offered({last:undefined}),offered({last:last('gone')}),offered({last:last('sent',{lease:DIGEST})}),
    offered({last:last('sent',{renewal_id:'q'})}),{schema:1,renewable:false,reason:'',last:null}]) assert.throws(()=>checkRenewal(bad,about),undefined,JSON.stringify(bad));
  assert.equal(renewalRecord(last('done'),about),true);
});

test('an outcome is told only when it is final, and says what was spent',()=>{
  for (const state of ['asked','sent','paid','reverted']) assert.equal(renewalOutcome(last(state)),null,state);
  assert.equal(renewalOutcome(null),null);
  assert.deepEqual(renewalOutcome(last('done')),{good:true,text:'The rental is renewed: it runs until '+dateTime(1800000000000+10*DAY)+'.'});
  assert.equal(renewalOutcome(last('failed',{fee_sun:'4210000'})).text,'The rental was not renewed. Nothing was paid, but the network fee of 4.21 TRX was spent.');
  assert.equal(renewalOutcome(last('dropped',{why:'not_included',txid:null})).text,'The rental was not renewed. Nothing was spent.');
});

// ---- Handed in ----
const A={owner:OWNER,tag:'a'.repeat(16)};
const refusal=(kind='rejected')=>new ApiError('Try again in a minute.',{code:kind==='rejected'?'request_rejected':'operator_unavailable',status:200});
const lost=()=>new ApiError('lost',{code:'transport_unavailable',unknown:true});
function ledgerWith(row={}) {
  const kept=new Map(),ledger=new IntentLedger({getItem:key=>kept.get(key)??null,setItem:(key,value)=>kept.set(key,value)},'scope');
  ledger.save({id:'r',owner:OWNER,kind:'renewal',summary:'Renewal of a rental by 10 days',stage:'prepared',status:'prepared_only',createdAt:1,lease:LEASE,expiresAt:1000,...row});
  return ledger;
}
/// The operator: `standing` is what it has of the renewal (an Error: it refuses), `now` its clock.
const operator=(said)=>({calls:[],async rpc(method,params,options) {
  this.calls.push([method,params,options?.session]);
  if (method==='get_time') return {now_ms:said.now??0};
  if (said.standing instanceof Error) throw said.standing;
  return {schema:1,renewable:false,reason:'x',last:said.standing};
}});
const hand=(ledger,api,send)=>handIn({api,ledger,kind:'renewal',intentId:'r',owner:OWNER,session:A,lease:LEASE,send});

test('taken, refused and unknown: the row says what is known and nothing more',async()=>{
  let ledger=ledgerWith(),api=operator({});
  assert.equal((await hand(ledger,api,async()=>last('asked',{txid:null}))).outcome,'taken');
  assert.deepEqual([ledger.all()[0].stage,ledger.all()[0].status,ledger.all()[0].final,ledger.unresolved(OWNER).length,openRenewals(ledger,OWNER).length,api.calls.length],['observed','asked',false,0,1,0]);
  // Refused, and none stands: forgotten. Asked by its name under the session it was handed in under.
  ledger=ledgerWith();api=operator({standing:null});
  assert.equal((await hand(ledger,api,async()=>{ throw refusal(); })).outcome,'refused');
  assert.deepEqual([ledger.all(),api.calls],[[],[['get_renewal',{lease:LEASE,renewal_id:'r'},A]]]);
  // An error after it was written down is no refusal.
  ledger=ledgerWith();
  assert.equal((await hand(ledger,operator({standing:last('sent')}),async()=>{ throw refusal(); })).outcome,'taken');
  assert.equal(ledger.all()[0].status,'sent');
  // No answer, an answer of something else, or nobody to ask: unknown.
  for (const [send,standing] of [[async()=>{ throw lost(); },null],[async()=>last('asked',{renewal_id:'q'}),null],[async()=>({ok:true}),null],[async()=>{ throw refusal(); },lost()]]) {
    ledger=ledgerWith();
    assert.equal((await hand(ledger,operator({standing}),send)).outcome,'unknown');
    assert.deepEqual([ledger.all()[0].stage,ledger.unresolved(OWNER).length],['unknown',1]);
  }
  // It is neither a wallet's transaction nor told by the portfolio.
  const row=ledger.all()[0];
  assert.deepEqual([walletIntent(row),portfolioIntent(row),ledger.pendingNames(OWNER)],[false,false,{orders:[],operations:[]}]);
});

test('"not now" is answered by the very same consent again, while it has time and the visitor waits',async()=>{
  const run=async({answers,expiresAt=1000000,stopAt=0,still=()=>true})=>{
    const state={busy:null},waits=[],busy=[];let now=0,sent=0;
    const result=await placeRenewal({state,expiresAt,still,now:()=>now,render:()=>busy.push(state.busy),
      pause:async ms=>{ waits.push(ms);now+=ms;if (waits.length===stopAt) state.renewalWaiting(); },
      send:async()=>{ const one=answers[Math.min(sent++,answers.length-1)];if (one instanceof Error) throw one;return one; }}).catch(error=>error);
    assert.equal(state.renewalWaiting,null);
    return {result,sent,waits,busy};
  };
  const passing=refusal('unavailable'),good=last('asked');
  const twice=await run({answers:[passing,passing,good]});
  assert.deepEqual([twice.result,twice.sent,twice.waits,twice.busy[0]],[good,3,[RETRY_MS,RETRY_MS],'Waiting for the network…']);
  // At 85 s before its end it goes again at 75 and at 65, and no more.
  assert.deepEqual((({result,sent})=>[result,sent])(await run({answers:[passing],expiresAt:85000})),[passing,3]);
  assert.deepEqual((({result,sent})=>[result,sent])(await run({answers:[passing],stopAt:2})),[passing,2]);
  assert.equal((await run({answers:[passing],still:()=>false})).sent,1);
  // A refusal, a lost answer, and the web server's own 503 are not sent again.
  for (const error of [refusal(),lost(),new ApiError('x',{code:'operator_unavailable',status:503,unknown:true})]) assert.deepEqual((({result,sent})=>[result,sent])(await run({answers:[error,good]})),[error,1]);
});

test('what was left unknown is settled by the operator’s word, and an outcome is told once',async()=>{
  const settleOnce=(ledger,said)=>settleRenewals({api:operator(said),ledger,owner:OWNER,session:A});
  const none={outcomes:[],notTaken:[]};
  let ledger=ledgerWith({stage:'unknown',status:'unknown'});
  // None stands, and the consent is still good: it may be on its way.
  assert.deepEqual(await settleOnce(ledger,{standing:null,now:1000}),none);
  assert.equal(ledger.unresolved(OWNER).length,1);
  // Past its time, none can be taken any more.
  assert.deepEqual((await settleOnce(ledger,{standing:null,now:1001})).notTaken.map(row=>row.id),['r']);
  assert.deepEqual(ledger.all(),[]);
  // Taken all the same: followed to its outcome, that is told once.
  ledger=ledgerWith({stage:'unknown',status:'unknown'});
  assert.deepEqual(await settleOnce(ledger,{standing:last('paid',{fee_sun:'1'})}),none);
  assert.deepEqual([ledger.unresolved(OWNER).length,openRenewals(ledger,OWNER).length],[0,1]);
  assert.deepEqual(await settleOnce(ledger,{standing:lost()}),none);
  const both=await Promise.all([1,2].map(()=>settleOnce(ledger,{standing:last('done',{fee_sun:'1'})})));
  assert.equal(both.flatMap(one=>one.outcomes).length,1);
  assert.deepEqual([await settleOnce(ledger,{standing:last('done')}),ledger.all()[0].status],[none,'done']);
  // A refusal says nothing of what became of it: not that it was not taken, however late, nor that it is over.
  for (const row of [{stage:'unknown',status:'unknown'},{stage:'observed',status:'sent',final:false}]) {
    ledger=ledgerWith(row);const before=ledger.all();
    assert.deepEqual([await settleOnce(ledger,{standing:refusal(),now:9000}),ledger.all(),openRenewals(ledger,OWNER).length],[none,before,1]);
  }
  // Taken once, and the operator has no record of it any more: nothing can be told, and nothing waits.
  assert.deepEqual([await settleOnce(ledger,{standing:null}),ledger.all()[0].status,openRenewals(ledger,OWNER).length],[none,'unknown',0]);
  // Under no session of its owner nothing is asked.
  ledger=ledgerWith({stage:'unknown'});const api=operator({standing:null});
  assert.deepEqual([await settleRenewals({api,ledger,owner:OWNER,session:{...A,owner:POOL}}),api.calls],[none,[]]);
});

// ---- The lists ----
test('a renewal is an operation of its own, and the bell tells its end',()=>{
  const op=(over={})=>({id:TX,type:'renew',status:'success',started_at_ms:1,actions:[],summary:{added_days:'3',new_end_ms:1800000000000,payment_sun:'45200000',fee_sun:null},steps:[{key:'transfer',state:'solid',at_ms:2}],...over});
  const line='+3 days · until '+dateTime(1800000000000)+' · 45.2 TRX';
  assert.equal(describeOperation(op()),line);
  assert.equal(describeOperation(op({summary:{...op().summary,added_days:'1',fee_sun:'4210000'}})),line.replace('3 days','1 day')+' · Network fee 4.21 TRX');
  assert.ok(OP_LISTS.history.pick.includes('renew')&&OP_TYPES.some(([id,label])=>id==='renew'&&label==='Renewal'));
  assert.deepEqual(operationEvents(op()).map(x=>[x.text,x.tone]),[['Rental renewed: it runs until '+dateTime(1800000000000),'good']]);
  assert.deepEqual(operationEvents(op({steps:[{key:'transfer',state:'done',at_ms:2}]})),[]);
  assert.equal(operationEvents(op({status:'failed',steps:[{key:'transfer',state:'failed',final:true,at_ms:2,error:'Refused'}]}))[0].text,'Renewal of a rental failed: Refused');
});

test('the row offers Renew for Energy that still runs',()=>{
  const state={dashboard:{head:{time:1000000}},renew:null},row={order:LEASE,resource:1,expiry:1001,status:'leased'};
  assert.match(renewButton(state,row),new RegExp('data-action="renew" data-id="'+LEASE+'" aria-expanded="false">Renew<'));
  assert.match(renewButton({...state,renew:{lease:LEASE}},row),/toggle on".*aria-expanded="true"/);
  for (const over of [{resource:0},{expiry:1000},{status:'expired_pending_release'},{order:'<x>'}]) assert.equal(renewButton(state,{...row,...over}),'',JSON.stringify(over));
});

// ---- The page ----
/// The account page with one rental, whose renewal the test answers for.
async function page(t,over={}) {
  const now=Date.now(),ends=Math.floor(now/1000)*1000+4*DAY,said={offer:offered({energy:'100000',ends_at_ms:ends,price_sun_per_million_energy_day:'60000000',...over}),last:null,change:{}};
  const p=await openPage({hash:'#/account',answers:{
    get_active_delegations:()=>({rows:[{order:LEASE,receiver:RECEIVER,resource:1,amount_sun:'1000000',expiry:ends/1000,status:'leased',match:{account:OWNER,role:'any'}}]}),
    get_renewal:()=>{ if (said.offer instanceof Error) throw said.offer;return {...said.offer,last:said.last}; },
    prepare_renewal:({id,params})=>{
      const days=Number(params.added_days),g=grant({renewal_id:id,lease:params.lease,lease_end:String(ends/1000),energy:'100000',added_days:params.added_days,price_sun_per_million_energy_day:params.price_sun_per_million_energy_day,
        payment_sun:String(days*Number(params.price_sun_per_million_energy_day)/10),expires_at_ms:String(Date.now()+300000),...said.change});
      return signable(g,{new_end_ms:ends+days*DAY});
    },
    place_renewal:({params})=>{
      if (said.refuse) throw said.refuse;
      const g=params.grant;
      return said.last=last('asked',{txid:null,renewal_id:g.renewal_id,added_days:g.added_days,payment_sun:g.payment_sun,ends_at_ms:ends,new_end_ms:ends+Number(g.added_days)*DAY});
    }}});
  t.after(()=>p.close());
  p.dashboard=dashboard({head:{number:101,time:now},solid:{number:99,time:now-3000}});
  return Object.assign(p,{said,ends,open:()=>p.click('renew',{id:LEASE}),form:()=>/<form class="account-form renew-form"[^]*?<\/form>/.exec(p.html)?.[0]??null});
}
const disabled=form=>/type="submit" disabled>Sign in TronLink</.test(form);

test('the form asks first, says why not, and reckons as it is typed in',async t=>{
  const p=await page(t);
  assert.equal(p.form(),null);assert.match(p.html,/aria-expanded="false">Renew</);
  p.hold.add('get_renewal');await p.open();
  assert.ok(p.form().includes('Checking the rental…')&&disabled(p.form()));
  await p.release('get_renewal');
  assert.match(p.form(),/Days \(1 to 27\)/);assert.match(p.form(),/name="days"[^>]*value="1"/);assert.match(p.form(),/name="price"[^>]*value="60"/);
  assert.ok(p.form().includes('<strong>6 TRX</strong>')&&p.form().includes('up to 6 TRX')&&p.form().includes(dateTime(p.ends+DAY))&&!disabled(p.form())&&!p.form().includes('Discount'));
  await p.type('renew','days','3');
  assert.ok(p.form().includes('<strong>18 TRX</strong>')&&p.form().includes(dateTime(p.ends+3*DAY)));
  await p.type('renew','days','28');
  assert.ok(p.form().includes('1 to 27 days now')&&disabled(p.form()));
  await p.type('renew','days','3');await p.type('renew','price','4');
  assert.ok(p.form().includes('below the minimum of the pool')&&disabled(p.form()));
  // Read anew with the page, what was typed stays.
  await p.turn();
  assert.match(p.form(),/name="price"[^>]*value="4"/);
  assert.ok(!/signer|nonce|lease|digest/i.test(p.form().replace(/<[^>]*>/g,'')));
  await p.open();assert.equal(p.form(),null);
});

test('what cannot be renewed says why, and too few TRX say how many are needed',async t=>{
  const p=await page(t);
  p.said.offer={schema:1,renewable:false,reason:'A renewal is <on> its way.'};await p.open();
  assert.ok(p.form().includes('A renewal is &lt;on&gt; its way.')&&disabled(p.form()));
  p.said.offer=new Error('This account pays for no such rental.');await p.open();await p.open();
  assert.ok(p.form().includes('This account pays for no such rental.')&&disabled(p.form()));
  // 900,000 TRX are free; a price under the least of now is not offered.
  p.said.offer=offered({energy:'100000000000',ends_at_ms:p.ends,price_sun_per_million_energy_day:'1',minimum_price_sun_per_million_energy_day:'10000000'});await p.open();await p.open();
  assert.match(p.form(),/name="price"[^>]*value="10"/);
  assert.ok(p.form().includes('has 900,000 TRX free: 100,006 TRX more are needed.')&&disabled(p.form()));
});

test('prepared, reviewed, signed and handed in once; the outcome is told once',async t=>{
  const p=await page(t);
  await p.open();await p.submit('renew',{days:'3',price:'60'});
  assert.deepEqual([p.dialog(),p.count('prepare_renewal'),p.signs.length],['Renewal of the rental',1,0]);
  const dialog=p.html.slice(p.html.indexOf('role="dialog"'));
  for (const said of ['<span>Days added</span><strong>3</strong>','<strong>'+dateTime(p.ends+3*DAY)+'</strong>','<strong>100,000</strong>',tronAddress(RECEIVER),'<strong>18 TRX</strong>','<strong>up to 6 TRX</strong>','The network fee is paid even if the renewal fails. No new Energy is delivered: the rental only runs longer.'])
    assert.ok(dialog.includes(said),said);
  assert.deepEqual(p.rows(),[]);
  await p.click('confirm-action');
  assert.match(p.signs[0].what,/^TEP energy rental renewal UTF-8 v1\n/);
  p.signs[0].resolve(SIGNATURE);await settle();
  assert.deepEqual([p.dialog(),p.count('place_renewal'),p.signs.length],[null,1,1]);
  assert.match(p.toast(),/The renewal was accepted/);
  assert.deepEqual(p.rows().map(row=>[row.kind,row.stage,row.status]),[['renewal','observed','asked']]);
  const sent=p.requests.find(call=>call.method==='place_renewal');
  assert.deepEqual([sent.id,Object.keys(sent.params)],[sent.params.grant.renewal_id+'-submit',['grant','grant_authorization']]);
  await p.click('dismiss-toast');await p.turn();assert.equal(p.toast(),null);
  p.said.last={...p.said.last,state:'done',txid:TX,fee_sun:'5000000'};
  await p.turn();
  assert.equal(p.toast(),'The rental is renewed: it runs until '+dateTime(p.ends+3*DAY)+'.');
  await p.click('dismiss-toast');await p.turn();assert.equal(p.toast(),null);
});

test('other terms than were shown open no review; the wait for the network can be ended, and nothing is left',async t=>{
  const p=await page(t);
  await p.open();
  p.said.change={fee_budget_sun:'7000000'};await p.submit('renew',{days:'3',price:'60'});
  assert.deepEqual([p.dialog(),p.signs.length,p.rows()],[null,0,[]]);
  assert.match(p.formError.message,/terms of the renewal have changed/);
  p.said.change={};await p.submit('renew',{days:'3',price:'60'});
  p.said.refuse=Object.assign(new Error('later'),{status:200,refusal:{code:'operator_unavailable',message:'later'}});
  await p.click('confirm-action');p.signs[0].resolve(SIGNATURE);await settle();
  assert.ok(p.html.includes('Waiting for the network…')&&p.html.includes('Stop waiting'));
  await p.click('abandon-wallet');
  assert.deepEqual([p.count('place_renewal'),p.signs.length,p.rows()],[1,1,[]]);
  assert.ok(p.html.includes('The renewal could not be made now. Nothing was paid.')&&!p.html.includes('data-action="confirm-action"'));
  await p.click('close-dialog');assert.equal(p.dialog(),null);
});
