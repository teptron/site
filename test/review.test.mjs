// What was shown for signing is what is signed: before the signature the pool
// is read once more, and a review it no longer agrees with goes back to the
// visitor, unsigned (review.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {orderStands,estimateOf,estimateStands,reviewStands,TERMS_CHANGED,ESTIMATE_CHANGED,ESTIMATE_UNKNOWN,NO_ESTIMATE,REVIEW_CLOSED} from '../public/review.mjs';
import {rentTerms,RENT_DEFAULTS} from '../public/forms.mjs';
import {createWalletActions} from '../public/wallet-actions.mjs';
import {SAID,TERMS,cost} from './whole-fixture.mjs';

const OWNER='41'+'aa'.repeat(20),config={network_id:'1'.repeat(64),pool:'41'+'2'.repeat(40)};
const NOW=1798000000000;
const pool=(over={})=>({...SAID,head:{number:100,time:NOW},energy:{total_energy_limit:'180000000000',total_energy_weight:'19000000000'},
  minimum_price_sun_per_million_energy_day:'60000000',tep:{nav:{numerator_sun:'2000000',denominator_units:'1000000000000000000'}},
  rental_terms:{...TERMS,recovery_seconds:'86400',min_lease_seconds:'86400',min_order_energy:'65000',min_part_energy:'32000',stake_headroom_permille:'10'},
  fill_cost:cost({first_fee_limit_sun:'30000000',next_fee_limit_sun:'20000000',network_fee_sun:'400000'}),...over});
const FORM={...RENT_DEFAULTS,energy:'1000000',duration:'3',price:'60',max_fills:'2'};
const terms=(dashboard=pool(),form=FORM)=>rentTerms(form,dashboard,config,OWNER);
const stands=(dashboard,signed=terms())=>orderStands({form:FORM,terms:signed,dashboard,config,owner:OWNER});

test('an order stands while the pool would make the same of the same form; a head that moved is no reason',()=>{
  assert.equal(stands(pool()),true);
  assert.equal(stands(pool({head:{number:1300,time:NOW+3600000}})),true,'an hour later: the term shown is signed as shown');
  // The network's whole stake moves with every block: within the pool's room the limit still holds.
  for (const weight of ['19000000001','19050000000','18950000000']) assert.equal(stands(pool({energy:{total_energy_limit:'180000000000',total_energy_weight:weight}})),true,weight);
  // Each of these is another order than the one shown.
  const other={
    'the stake it needs is past the limit shown':{energy:{total_energy_limit:'180000000000',total_energy_weight:'19500000000'}},
    'the limit shown is past what it needs and the room':{energy:{total_energy_limit:'180000000000',total_energy_weight:'18500000000'}},
    'the fees':{fill_cost:{...pool().fill_cost,first_fee_limit_sun:'30000001'}},
    'a later execution\'s fees':{fill_cost:{...pool().fill_cost,next_fee_limit_sun:'21000000'}},
    'what is held for the release':{fill_cost:{...pool().fill_cost,release_budget_sun:'2400001'}},
    'the time charged for':{rental_terms:{...pool().rental_terms,recovery_seconds:'0'}},
    'the least price':{minimum_price_sun_per_million_energy_day:'60000001'},
    'the least Energy':{rental_terms:{...pool().rental_terms,min_order_energy:'2000000'}},
    'the least part':{rental_terms:{...pool().rental_terms,min_part_energy:'900000'}},
    'the ratio is not known':{energy:null},
    'its term is over':{head:{number:9,time:NOW+31*86400000}},
  };
  for (const [what,change] of Object.entries(other)) assert.equal(stands(pool(change)),false,what);
  // A lower least price changes nothing of this order.
  assert.equal(stands(pool({minimum_price_sun_per_million_energy_day:'50000000'})),true);
});

test('an estimate stands within a hundredth; what has none is not asked about',()=>{
  const mint={type:'mint',assets_sun:'100000000'},unmint={type:'unmint',shares:'50000000000000000000'},delegate={type:'delegate_energy',amount_sun:'1000000000'};
  assert.deepEqual([mint,unmint,delegate].map(action=>estimateOf(action,pool())),['50000000000000000000','100000000','9473']);
  for (const action of [{type:'deposit',amount_sun:'1'},{type:'withdraw',id:'x'},{type:'cancel_unmint',id:'x'}]) assert.equal(estimateOf(action,pool()),null);
  assert.equal(estimateStands('1000','1010'),true);assert.equal(estimateStands('1000','990'),true);
  assert.equal(estimateStands('1000','1011'),false);assert.equal(estimateStands('1000','989'),false);
  assert.equal(estimateStands('1000',null),false,'no longer known');
  assert.equal(estimateStands('0','0'),true,'too small to say, before and now');
  assert.equal(estimateStands('0','1'),false);assert.equal(estimateStands('0','5000'),false);assert.equal(estimateStands('5000','0'),false);
});

/// A review under the page's hands: what was read, dropped, and is shown.
function review(confirmation,dashboard,{meanwhile=()=>{}}={}) {
  const said={read:0,dropped:[]},state={confirm:confirmation,owner:OWNER,config,formError:null,forms:{rent:{...FORM}}};
  const run=()=>reviewStands({state,confirmation,ledger:{drop:id=>said.dropped.push(id)},canonicalAddress:value=>value,
    fresh:async()=>{ said.read++;meanwhile(state);if (dashboard instanceof Error) throw dashboard;state.dashboard=dashboard;return dashboard; },
    current:()=>state.confirm===confirmation&&!state.left,details:action=>[['Estimate',estimateOf(action,state.dashboard)]]});
  return {said,state,run};
}
const order=()=>({kind:'order',intentId:'i1',form:'rent',input:{...FORM},terms:terms(),prepared:{grant:{}}});

test('an order that no longer stands goes back to its form, with what was typed, and nothing is signed',async()=>{
  let r=review(order(),pool({head:{number:200,time:NOW+300000}}));
  assert.equal(await r.run(),true);
  assert.deepEqual([r.said,r.state.confirm!==null,r.state.formError],[{read:1,dropped:[]},true,null]);
  r=review(order(),pool({fill_cost:{...pool().fill_cost,first_fee_limit_sun:'40000000'}}));
  assert.equal(await r.run(),false);
  assert.deepEqual([r.said.dropped,r.state.confirm,r.state.forms.rent],[['i1'],null,FORM],'the unsigned record goes, the input stays');
  assert.deepEqual(r.state.formError,{form:'rent',setting:null,field:null,index:null,message:TERMS_CHANGED});
  // The change of an order goes back to its own form.
  r=review({...order(),form:'edit'},pool({energy:null}));
  assert.equal(await r.run(),false);
  assert.equal(r.state.formError.form,'edit');
});

test('a pool that cannot be read, or a review closed or left meanwhile, signs nothing and changes nothing',async()=>{
  let r=review(order(),new Error('down'));
  await assert.rejects(r.run(),/down/);
  assert.ok(r.state.confirm);assert.deepEqual(r.said.dropped,[]);
  const changed=pool({fill_cost:{...pool().fill_cost,first_fee_limit_sun:'40000000'}});
  for (const meanwhile of [state=>{ state.confirm=null; },state=>{ state.confirm={kind:'order',intentId:'other'}; },state=>{ state.left=true; }]) {
    r=review(order(),changed,{meanwhile});
    await assert.rejects(r.run(),{message:REVIEW_CLOSED});
    assert.deepEqual([r.said.dropped,r.state.formError],[[],null],'another review is left alone');
  }
});

test('a changed estimate is shown in the same review, to be confirmed again; what depends on nothing reads nothing',async()=>{
  const action={type:'mint',assets_sun:'100000000'},nav=numerator_sun=>pool({tep:{nav:{...pool().tep.nav,numerator_sun}}});
  const confirmation={kind:'wallet',intentId:'i2',action,estimate:estimateOf(action,pool()),details:'as shown'};
  let r=review(confirmation,nav('2010000'));
  assert.equal(await r.run(),true);
  assert.equal(confirmation.details,'as shown');
  r=review(confirmation,nav('2200000'));
  await assert.rejects(r.run(),{message:ESTIMATE_CHANGED});
  assert.equal(r.state.confirm,confirmation);assert.deepEqual(r.said.dropped,[]);
  assert.deepEqual([confirmation.estimate,confirmation.details],['45454545454545454545',[['Estimate','45454545454545454545']]]);
  assert.equal(await r.run(),true,'confirmed again, at the estimate now shown');
  // A redeem too small to say that is worth something now: said, and confirmed again. Back to nothing: the same.
  const small={kind:'wallet',intentId:'i3',action:{type:'unmint',shares:'1000000000000'},estimate:'0',details:'as shown'};
  r=review(small,nav('5000000000'));
  await assert.rejects(r.run(),{message:ESTIMATE_CHANGED});
  assert.deepEqual([small.estimate,small.details],['5000',[['Estimate','5000']]]);
  assert.equal(await r.run(),true);
  r=review(small,nav('1'));
  await assert.rejects(r.run(),{message:ESTIMATE_CHANGED});
  assert.equal(await r.run(),true,'a redeem of nothing said is prepared too');
  // A mint for nothing, or for what is not known, is not signed however often it is confirmed.
  for (const pooled of [nav('9'.repeat(40)),pool({tep:{}})]) {
    const none={kind:'wallet',intentId:'i4',action,estimate:'50000000000000000000',details:'as shown'};
    r=review(none,pooled);
    for (let n=0;n<3;n++) await assert.rejects(r.run(),{message:NO_ESTIMATE});
    assert.equal(r.state.confirm,none);
  }
  // What rests on the pool is read for by its kind, whether an estimate was shown or not: with none
  // nothing is signed; one that appears is shown first.
  for (const one of [action,{type:'unmint',shares:'50000000000000000000'},{type:'delegate_energy',amount_sun:'1000000000'},{type:'undelegate_energy',amount_sun:'1000000000'}]) {
    const unknown={kind:'wallet',intentId:'i5',action:one,estimate:null,details:'as shown'};
    r=review(unknown,pool({tep:{},energy:null}));
    for (let n=1;n<=2;n++) { await assert.rejects(r.run(),{message:one.type==='mint'?NO_ESTIMATE:ESTIMATE_UNKNOWN});assert.equal(r.said.read,n,one.type); }
    r=review(unknown,pool());
    await assert.rejects(r.run(),{message:ESTIMATE_CHANGED});
    assert.equal(unknown.estimate,estimateOf(one,pool()));
    assert.equal(await r.run(),true);
    // Shown, and not known any more: not signed, and shown anew when it is back.
    r=review(unknown,pool({tep:{},energy:null}));
    await assert.rejects(r.run());assert.equal(unknown.estimate,null);
  }
  // A cancellation, a withdrawal, a claim: never kept from their signature by the pool's state.
  for (const plain of [{kind:'cancel-order'},{kind:'deposit-withdraw'},{kind:'wallet',action:{type:'withdraw'},estimate:null},{kind:'wallet'}]) {
    r=review(plain,new Error('down'));
    assert.equal(await r.run(),true);assert.equal(r.said.read,0);
  }
});

test('a wallet operation is reckoned from the pool as it is now, and only by the page that asked',async()=>{
  const made=[],state={owner:OWNER,dashboard:pool()};
  let epoch=1,read=0,during=()=>{};
  const actions=createWalletActions({state,ledger:{update:()=>{}},working:(_label,work)=>work(),requireWallet:async()=>{},getEpoch:()=>epoch,scope:()=>'net.pool',
    api:{rpc:async(_method,params,{id})=>{ made.push(params.action);return {operation_id:id,operation:{owner:OWNER},transaction:{txID:'ab'}}; }},
    newIntent:(_kind,_summary,id)=>({id}),requestId:kind=>kind,refresh:async()=>{},toast:()=>{},titles:{mint:'TEP mint'},details:()=>'shown',
    fresh:async()=>{ read++;during();state.dashboard=pool({tep:{nav:{...pool().tep.nav,numerator_sun:'4000000'}}}); }});
  const mint=()=>({type:'mint',assets_sun:state.dashboard.tep.nav.numerator_sun});
  await actions.prepareWallet(mint);
  assert.deepEqual([read,made[0].assets_sun,state.confirm.action,state.confirm.estimate],[1,'4000000',made[0],estimateOf(made[0],state.dashboard)]);
  // An action that is what it is reads nothing.
  await actions.prepareWallet({type:'withdraw',id:'x'});
  assert.deepEqual([read,state.confirm.estimate],[1,null]);
  // Another visit by the time the pool answered: nothing is prepared.
  state.confirm=null;during=()=>{ epoch++; };
  await assert.rejects(actions.prepareWallet(mint),/changed/);
  assert.deepEqual([made.length,state.confirm],[2,null]);
});

test('the page reads the pool before it reckons an order and before every signature that rests on it',()=>{
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  const prepare=app.slice(app.indexOf('async function prepareRent('),app.indexOf('function energyLine('));
  const at=(text,where)=>{ const found=where.indexOf(text);assert.ok(found>=0,text);return found; };
  assert.ok(at('await freshPool(epoch)',prepare)<at('rentShortfall(state,form)',prepare)&&at('rentShortfall(state,form)',prepare)<at('rentTerms(input,dashboard,',prepare));
  assert.ok(at("api.rpc('prepare_order'",prepare)<at('state.confirm={',prepare));
  assert.equal(prepare.split('if (!still()) throw').length,3,'after each wait');
  const confirm=app.slice(app.indexOf('async function confirmAction()'));
  // Nothing stands between the last look at the review and the wallet (what happens then: app.test.mjs).
  assert.equal(confirm.match(/stillOpen\(\);\n\s+(const signature|parameters=\{withdrawal,authorization|const transaction)[^\n]*await wallet\.sign/g).length,3);
  assert.ok(at('if (!await reviewStands({',confirm)<at('wallet.signMessage(',confirm)&&at('if (!await reviewStands({',confirm)<at('wallet.signTransaction(',confirm));
  assert.ok(app.includes("if (!inStep(state)) throw new Error('syncing');"));
});
