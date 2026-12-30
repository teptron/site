import test from 'node:test';
import assert from 'node:assert/strict';
import {IntentLedger} from '../public/api.mjs';
import {SETTINGS,SETTING_FORM,SETTING_METHOD,settingById,settingNow,settingShown,settingHint,settingTerms,createOperatorSettingActions} from '../public/operator-settings.mjs';
import {checkOperatorDashboard} from '../public/operator.mjs';
import {renderOperatorPage,OPERATOR_TABS} from '../public/operator-view.mjs';
import {rentQuote,rentTerms,minimumPrice} from '../public/forms.mjs';
import {checkDashboard} from '../public/data.mjs';
import {WEB_ACTION_METHODS} from '../public/signing.mjs';
import {OWNER,CONFIG,dashboard,authorizing,NONCE} from './operator-fixture.mjs';
import {SAID} from './whole-fixture.mjs';
const PRICE='minimum_price_sun_per_million_energy_day',ENERGY='min_order_energy',FIRST='first_fill_energy',AMOUNT='discount_amount_permille',FULL='discount_full_amount_sun',TERM='discount_term_permille',DAYS='discount_full_term_seconds',PART='min_part_energy';
const ALL=[PRICE,ENERGY,'min_lease_seconds','max_active_orders','price_wait_seconds',PART,FIRST,'next_fill_energy',AMOUNT,FULL,TERM,DAYS,'stake_headroom_permille','reward_holders_permille',
  'session_idle_seconds','sessions_per_wallet','session_history_rows'];
const TERMS={recovery_seconds:'86400',min_lease_seconds:'86400',min_order_energy:'30000',min_part_energy:'20000',first_fill_energy:'97000',next_fill_energy:'68000',discount_amount_permille:'10',discount_full_amount_sun:'1000000000',discount_term_permille:'10',discount_full_term_seconds:'2592000',stake_headroom_permille:'10',price_wait_seconds:'86400',max_active_orders:'10000'};
function ledger() {
  const data=new Map(),l=new IntentLedger({getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)});
  l.setScope(CONFIG);return l;
}
function panel(minimum='35000000',terms=TERMS) {
  const d=dashboard();d.limits={...d.limits,[PRICE]:minimum,rental_terms:{...terms}};return d;
}
function forms() { return {'operator-vote':{votes:[{sr:'',count:''}],fee:'30'},'operator-claim-stake':{fee:'30'},'operator-settings':{...SETTING_FORM}}; }
function fixture() {
  const state={owner:OWNER,isAdmin:true,route:'operator',operatorTab:'settings',operator:panel(),config:{...CONFIG},forms:forms(),operatorIntents:[]};
  const l=ledger(),calls=[],toasts=[];let ids=0,answer=null,now=panel;
  // The page is under a session of the administrator; the wallet's proof names the action's nonce.
  const api={chosen:{owner:OWNER,tag:'ab'.repeat(8)},rpc:async(method,params,options)=>{
    calls.push({method,params,options});
    if(method==='get_operator_dashboard')return now();
    return answer?answer(params):{setting:params.setting,value:params.value};
  }};
  const wallet={matches:owner=>owner===state.owner,verifyNetwork:async()=>{}};
  const deps={state,api,wallet,ledger:l,authorizeAction:authorizing(l),working:(_label,work)=>work(),
    requireWallet:async()=>{},getEpoch:()=>0,newIntent:(kind,summary,id)=>l.save({id,owner:state.owner,kind,summary,stage:'prepared',status:'prepared_only'}),
    requestId:()=>('setting-fixture-'+(++ids)),refresh:async()=>{},render:()=>{},toast:(text,type)=>toasts.push({text,type})};
  return {state,l,calls,toasts,actions:createOperatorSettingActions(deps),answerWith:f=>answer=f,panelIs:f=>now=f};
}
const sent=f=>f.calls.filter(call=>call.method===SETTING_METHOD);

test('each setting is typed in its own unit and travels as the integer the operator keeps',()=>{
  assert.deepEqual(SETTINGS.map(item=>item.id),ALL);
  assert.deepEqual(Object.keys(SETTING_FORM),ALL);
  assert.equal(settingById('short_lease_floor_permille'),null);
  assert.equal(settingById('recovery_seconds'),null);
  const terms=(id,text)=>settingTerms(settingById(id),text);
  assert.deepEqual(terms(PART,'30000'),{setting:PART,value:'30000'});
  // The shortest rental is typed in minutes and kept in seconds.
  assert.deepEqual(terms('min_lease_seconds','5'),{setting:'min_lease_seconds',value:'300'});
  assert.deepEqual(terms('min_lease_seconds','43200'),{setting:'min_lease_seconds',value:'2592000'});
  assert.deepEqual(terms('price_wait_seconds','0'),{setting:'price_wait_seconds',value:'0'});
  assert.deepEqual(terms('price_wait_seconds','90'),{setting:'price_wait_seconds',value:'5400'});
  assert.deepEqual(terms('max_active_orders','100000'),{setting:'max_active_orders',value:'100000'});
  for(const [id,text] of [['min_lease_seconds','0'],['min_lease_seconds','43201'],['min_lease_seconds','1.5'],['max_active_orders','0'],['max_active_orders','100001'],['price_wait_seconds','43201'],['price_wait_seconds','0.5']])
    assert.throws(()=>terms(id,text),id+' '+text);
  for(const text of ['0','1.5','abc',''])assert.throws(()=>terms(PART,text),text);
  assert.deepEqual(terms(PRICE,'60'),{setting:PRICE,value:'60000000'});
  assert.deepEqual(terms(PRICE,'0.5'),{setting:PRICE,value:'500000'});
  assert.deepEqual(terms(PRICE,'0'),{setting:PRICE,value:'0'});
  assert.deepEqual(terms(ENERGY,'65000'),{setting:ENERGY,value:'65000'});
  assert.deepEqual(terms(FIRST,'97000'),{setting:FIRST,value:'97000'});
  assert.deepEqual(terms(TERM,'5'),{setting:TERM,value:'50'});
  assert.deepEqual(terms(AMOUNT,'7.5'),{setting:AMOUNT,value:'75'});
  assert.deepEqual(terms(AMOUNT,'0'),{setting:AMOUNT,value:'0'});
  assert.deepEqual(terms(TERM,'50'),{setting:TERM,value:'500'});
  // The room in an order's stake limit: percent of the stake, up to ten times it.
  assert.deepEqual(terms('stake_headroom_permille','1'),{setting:'stake_headroom_permille',value:'10'});
  assert.deepEqual(terms('stake_headroom_permille','100'),{setting:'stake_headroom_permille',value:'1000'});
  assert.throws(()=>terms('stake_headroom_permille','1000.1'),/from 0 to 1000%/);
  for(const [id,text] of [[PRICE,''],[PRICE,'-1'],[PRICE,'1e3'],[PRICE,'1,5'],[PRICE,'0.0000001'],[PRICE,'18446744073710'],
    [ENERGY,'0'],[ENERGY,'1.5'],[ENERGY,'abc'],[ENERGY,'18446744073709551616'],[FIRST,'0'],[FIRST,'10000001'],[FIRST,'5k'],
    [TERM,'50.1'],[AMOUNT,'7.25'],[AMOUNT,'-1'],[TERM,''],[FULL,'0'],[DAYS,'31']])
    assert.throws(()=>terms(id,text),id+' '+text);
  // The holders' part of a payment may be nothing or all of it.
  assert.deepEqual(terms('reward_holders_permille','30'),{setting:'reward_holders_permille',value:'300'});
  assert.deepEqual(terms('reward_holders_permille','0'),{setting:'reward_holders_permille',value:'0'});
  assert.throws(()=>terms('reward_holders_permille','100.1'));
  for(const gone of ['reward_claim_max_permille','reward_pool_permille','reward_payout_interval_days','reward_min_payout_sun'])assert.equal(settingById(gone),null);
  assert.equal(settingById('max_fee_limit_sun'),null);
  assert.ok(WEB_ACTION_METHODS.has(SETTING_METHOD));
});

test('the settings of the sessions: the life is typed in minutes and kept in seconds',()=>{
  const terms=(id,text)=>settingTerms(settingById(id),text);
  const IDLE='session_idle_seconds',PER='sessions_per_wallet',KEPT='session_history_rows';
  assert.deepEqual(terms(IDLE,'1440'),{setting:IDLE,value:'86400'});
  assert.deepEqual(terms(IDLE,'1'),{setting:IDLE,value:'60'});
  assert.deepEqual(terms(IDLE,'525600'),{setting:IDLE,value:'31536000'});
  assert.deepEqual(terms(PER,'1'),{setting:PER,value:'1'});
  assert.deepEqual(terms(PER,'100'),{setting:PER,value:'100'});
  assert.deepEqual(terms(KEPT,'0'),{setting:KEPT,value:'0'});
  assert.deepEqual(terms(KEPT,'100000'),{setting:KEPT,value:'100000'});
  for(const [id,text] of [[IDLE,'0'],[IDLE,'525601'],[IDLE,'1.5'],[IDLE,''],[PER,'0'],[PER,'101'],[PER,'x'],[KEPT,'100001'],[KEPT,'-1']])
    assert.throws(()=>terms(id,text),id+' '+text);
  // Shown in the largest whole unit; the empty field hints the value as it is typed.
  const said=panel();said.limits.session_terms={session_idle_seconds:'86400',sessions_per_wallet:'10',session_history_rows:'1000'};
  checkOperatorDashboard(said,OWNER,CONFIG);
  assert.deepEqual([IDLE,PER,KEPT].map(id=>[settingShown(said,settingById(id)),settingHint(said,settingById(id))]),
    [['1 day','1440'],['10','10'],['1,000','1000']]);
  const show=settingById(IDLE).show;
  assert.deepEqual(['172800','7200','3600','5400','90'].map(show),['2 days','2 hours','1 hour','90 min','90 s']);
  said.limits.session_terms.sessions_per_wallet='ten';
  assert.throws(()=>checkOperatorDashboard(said,OWNER,CONFIG),/sessions_per_wallet/);
});

test('the value in force is shown the way it is typed',()=>{
  const shown=id=>settingShown(panel(),settingById(id));
  assert.equal(shown(PRICE),'35 SUN per 1 Energy per day');
  assert.equal(shown(ENERGY),'30,000 Energy');
  assert.equal(shown(PART),'20,000 Energy');
  assert.equal(shown('min_lease_seconds'),'1 day');
  assert.equal(shown('max_active_orders'),'10,000 orders');
  assert.equal(shown('price_wait_seconds'),'1 day');
  assert.equal(settingShown(panel('0',{...TERMS,price_wait_seconds:'0'}),settingById('price_wait_seconds')),'No wait');
  assert.equal(shown(FIRST),'97,000 Energy');
  assert.deepEqual([shown(AMOUNT),shown(FULL),shown(TERM),shown(DAYS)],['1% of the price','1,000 TRX','1% of the price','30 days']);
  assert.equal(settingShown(panel('0'),settingById(PRICE)),'Not set');
  assert.equal(settingShown(panel('0',{...TERMS,discount_term_permille:'75'}),settingById(TERM)),'7.5% of the price');
  assert.equal(settingShown(panel('0',{...TERMS,discount_amount_permille:'0'}),settingById(AMOUNT)),'None');
  // The empty field of a setting shows the value in force as it would be typed, not an example.
  const hint=(id,p=panel())=>settingHint(p,settingById(id));
  assert.equal(hint(PRICE),'35');assert.equal(hint(PRICE,panel('45160000')),'45.16');assert.equal(hint(PRICE,panel('0')),'0');
  assert.equal(hint(ENERGY),'30000');assert.equal(hint(PART),'20000');assert.equal(hint(FIRST),'97000');
  assert.equal(hint('min_lease_seconds'),'1440');assert.equal(hint('max_active_orders'),'10000');
  assert.deepEqual([AMOUNT,FULL,TERM,DAYS].map(id=>hint(id)),['1','1000','1','30']);assert.equal(hint(TERM,panel('0',{...TERMS,discount_term_permille:'75'})),'7.5');
  assert.deepEqual([[AMOUNT,'0.5'],[FULL,'1500.5'],[DAYS,'10']].map(([id,text])=>settingById(id).parse(text)),['5','1500500000','864000']);
  for (const [id,text] of [[AMOUNT,'50.1'],[TERM,'0.05'],[FULL,'0'],[DAYS,'0'],[DAYS,'31'],[DAYS,'1.5']]) assert.throws(()=>settingById(id).parse(text),id+' '+text);
  const page=renderOperatorPage({owner:OWNER,isAdmin:true,route:'operator',operatorTab:'settings',operator:panel('45000000',{...TERMS,min_order_energy:'150000',min_part_energy:'50000'}),config:{...CONFIG},forms:forms(),operatorIntents:[]});
  assert.match(page,/<input id="setting-minimum_price_sun_per_million_energy_day"[^>]*value=""[^>]*placeholder="45"/);
  assert.match(page,/<input id="setting-min_order_energy"[^>]*placeholder="150000"/);
  assert.match(page,/<input id="setting-min_part_energy"[^>]*placeholder="50000"/);
  assert.equal(settingNow(panel(),settingById(PRICE)),'35000000');
});

test('the administrator reviews one setting, signs once, and that exact value is sent',async()=>{
  const f=fixture();f.state.forms['operator-settings'][ENERGY]='65000';f.state.forms['operator-settings'][FIRST]='120000';
  await f.actions.prepare(ENERGY);
  const confirmation=f.state.confirm;
  assert.equal(confirmation.kind,'operator-setting');
  assert.deepEqual(confirmation.terms,{setting:ENERGY,value:'65000'});
  assert.deepEqual(confirmation.details.slice(2),[['Setting','Smallest order'],['Current value','30,000 Energy'],['New value','65,000 Energy']]);
  assert.match(confirmation.note,/no transaction is sent/);
  assert.equal(sent(f).length,0);
  await f.actions.confirm(confirmation);
  assert.equal(sent(f).length,1);
  assert.deepEqual(sent(f)[0].params,{setting:ENERGY,value:'65000'});
  assert.equal(sent(f)[0].options.id,confirmation.intentId);
  assert.equal(sent(f)[0].options.mutation,true);
  // The proof handed in is the one signed for this very request, kept with its row.
  assert.deepEqual(f.l.forOwner(OWNER)[0].actionRequest,{method:SETTING_METHOD,id:confirmation.intentId,params:{setting:ENERGY,value:'65000'},authorization:sent(f)[0].options.authorization});
  assert.equal(sent(f)[0].options.authorization.nonce,NONCE);
  assert.equal(f.state.confirm,null);
  // Only the row that was sent is cleared; what was typed in another stays.
  assert.equal(f.state.forms['operator-settings'][ENERGY],'');
  assert.equal(f.state.forms['operator-settings'][FIRST],'120000');
  assert.equal(f.l.forOwner(OWNER)[0].status,'solid');
  assert.equal(f.l.unresolved(OWNER).length,0);
  assert.deepEqual(f.toasts,[{text:'The setting is changed.',type:'success'}]);
});

test('a value changed since the review was opened goes back to it with the value of now, unsigned; the same as asked for is not asked for',async()=>{
  const f=fixture();f.state.forms['operator-settings'][ENERGY]='65000';
  await f.actions.prepare(ENERGY);const confirmation=f.state.confirm;
  f.panelIs(()=>panel('35000000',{...TERMS,min_order_energy:'40000'}));
  await assert.rejects(f.actions.confirm(confirmation),/The current value has changed/);
  assert.deepEqual([sent(f).length,f.state.confirm===confirmation,f.l.unresolved(OWNER).length],[0,true,0]);
  assert.deepEqual(confirmation.details.slice(2),[['Setting','Smallest order'],['Current value','40,000 Energy'],['New value','65,000 Energy']]);
  // Another setting changed is no matter of this one.
  f.panelIs(()=>panel('99000000',{...TERMS,min_order_energy:'40000'}));
  await f.actions.confirm(confirmation);
  assert.deepEqual([sent(f).length,sent(f)[0].params.value],[1,'65000']);
  const g=fixture();g.state.forms['operator-settings'][ENERGY]='65000';
  await g.actions.prepare(ENERGY);g.panelIs(()=>panel('35000000',{...TERMS,min_order_energy:'65000'}));
  for(let n=0;n<2;n++)await assert.rejects(g.actions.confirm(g.state.confirm),/already in force/);
  assert.equal(sent(g).length,0);
  // An operator that cannot say it now: nothing is signed.
  const h=fixture();h.state.forms['operator-settings'][ENERGY]='65000';
  await h.actions.prepare(ENERGY);h.panelIs(()=>{throw new Error('not now');});
  await assert.rejects(h.actions.confirm(h.state.confirm),/not now/);
  assert.equal(sent(h).length,0);
});

test('a value already in force is not asked for again, and a wrong answer is not taken for success',async()=>{
  const same=fixture();same.state.forms['operator-settings'][TERM]='1';
  // What is wrong with a value names its row, so it is shown beside that field.
  await assert.rejects(same.actions.prepare(TERM),error=>/already in force/.test(error.message)&&error.field===TERM);
  assert.equal(same.state.confirm,undefined);
  await assert.rejects(same.actions.prepare(FIRST),error=>/enter the new value/.test(error.message)&&error.field===FIRST);
  await assert.rejects(same.actions.prepare('short_lease_floor_permille'),/Unknown setting/);
  same.state.forms['operator-settings'][ENERGY]='0';
  await assert.rejects(same.actions.prepare(ENERGY),error=>/at least 1/.test(error.message)&&error.field===ENERGY);
  await assert.rejects(same.actions.prepare('max_fee_limit_sun'),/Unknown setting/);
  const f=fixture();f.state.forms['operator-settings'][PRICE]='60';
  await f.actions.prepare(PRICE);f.answerWith(params=>({setting:params.setting,value:'1'}));
  // An answer that is not this setting changed says nothing of what was done, and neither
  // does the operator of the signed action here: no refusal is proven, the row waits.
  await f.actions.confirm(f.state.confirm);
  assert.equal(sent(f).length,1);
  assert.equal(f.state.confirm,null);
  assert.equal(f.l.forOwner(OWNER)[0].status,'submission_unknown');
  assert.equal(f.l.unresolved(OWNER).length,1);
  assert.deepEqual(f.toasts.map(t=>t.type),['warning']);
  assert.equal(f.state.forms['operator-settings'][PRICE],'60');
});

test('another administrator or network stops the change before anything is signed',async()=>{
  const f=fixture();f.state.forms['operator-settings'][PRICE]='60';
  await f.actions.prepare(PRICE);const confirmation=f.state.confirm;
  f.state.config.pool='41'+'99'.repeat(20);
  await assert.rejects(f.actions.confirm(confirmation),/was not changed/);
  assert.equal(sent(f).length,0);
});

test('the signed request for a setting is kept exactly, as for other signed actions',()=>{
  const l=ledger(),id='web-operator-setting-1';
  const authorization={owner:OWNER,origin:'https://site.example',nonce:'action/'+'ab'.repeat(32),issued_at_ms:1000,expires_at_ms:61000,
    signature:'0x'+'11'.repeat(65),signature_scheme:'tip191_utf8_v1'};
  const actionRequest={method:SETTING_METHOD,id,params:{setting:ENERGY,value:'65000'},authorization};
  l.save({id,owner:OWNER,kind:'operator_setting',summary:'Smallest order',stage:'prepared',status:'prepared_only'});
  assert.deepEqual(l.update(id,{actionRequest}).actionRequest,actionRequest);
  // Under another kind the same request is not kept.
  l.save({id:'other',owner:OWNER,kind:'cancel_order',summary:'x',stage:'prepared',status:'prepared_only'});
  assert.equal(l.update('other',{actionRequest:{...actionRequest,id:'other'}}).actionRequest,undefined);
});

test('Settings is a tab of the operator page with a row and an Update for every setting',()=>{
  assert.deepEqual(OPERATOR_TABS,['overview','service','users','rewards','sessions','settings']);
  const state={owner:OWNER,isAdmin:true,route:'operator',operatorTab:'settings',operator:panel(),config:{...CONFIG},forms:forms(),operatorIntents:[]};
  state.forms['operator-settings'][ENERGY]='65000';
  checkOperatorDashboard(state.operator,OWNER,CONFIG);
  const html=renderOperatorPage(state);
  assert.match(html,/data-tab="settings" class="active">Settings/);
  assert.ok(html.includes('<thead><tr><th>Config Description</th><th>Value</th><th>New Value</th><th>Update</th></tr></thead>'));
  assert.equal(html.match(/<tr><td>/g).length,17);
  assert.equal(html.match(/data-form="operator-settings"/g).length,17);
  // Update asks for a signature and looks like every button that does.
  assert.equal(html.match(/<button type="submit" class="button primary">Update<\/button>/g).length,17);
  // The Energy of an execution is typed and sent as it is, within what the operator takes.
  assert.deepEqual(settingTerms(settingById('first_fill_energy'),'120000'),{setting:'first_fill_energy',value:'120000'});
  assert.throws(()=>settingTerms(settingById('next_fill_energy'),'0'),/from 1 to 10,000,000/);
  assert.throws(()=>settingTerms(settingById('first_fill_energy'),'10000001'),/from 1 to 10,000,000/);
  assert.ok(html.includes('Smallest partial execution')&&html.includes('<strong>20,000 Energy</strong>'));
  // The field of a row stands in another cell than its form and names it.
  for(const id of ALL)
    assert.ok(html.includes('<form id="setting-form-'+id+'" data-form="operator-settings" data-setting="'+id+'">')&&
      html.includes('<input id="setting-'+id+'" form="setting-form-'+id+'" name="'+id+'"')&&
      html.includes('data-form-error="setting-form-'+id+'"'),id);
  assert.ok(html.includes('<strong>35 SUN per 1 Energy per day</strong>'));
  assert.ok(html.includes('<strong>30,000 Energy</strong>'));
  assert.ok(html.includes('<strong>97,000 Energy</strong>'));
  assert.ok(html.includes('<strong>1% of the price</strong>'));
  assert.ok(html.includes('Shortest rental')&&html.includes('<strong>1 day</strong>'));
  assert.ok(html.includes('Open orders at once')&&html.includes('<strong>10,000 orders</strong>'));
  assert.ok(!html.includes('price of a day')&&!html.includes('short_lease'));
  assert.match(html,/name="min_order_energy" value="65000"/);
  // While something is being sent no row can be submitted.
  assert.equal(renderOperatorPage({...state,busy:'x'}).match(/class="button primary" disabled>Update/g).length,17);
  // The settings are on their own tab only: the state tab has no such form.
  const overview=renderOperatorPage({...state,operatorTab:'overview'});
  assert.ok(!overview.includes('operator-settings')&&!overview.includes('Minimum price'));
  assert.match(overview,/data-tab="settings" class="">Settings/);
  // Every setting has its value in force.
  assert.equal(html.match(/<strong>—<\/strong>/g),null);
  assert.match(renderOperatorPage({...state,operator:null}),/Loading the settings/);
  assert.match(renderOperatorPage({...state,operator:null,operatorError:'down'}),/operator panel is unavailable/);
  assert.throws(()=>checkOperatorDashboard(panel('1.5'),OWNER,CONFIG));
  assert.throws(()=>checkOperatorDashboard(panel('0',{...TERMS,min_order_energy:'x'}),OWNER,CONFIG));
  assert.throws(()=>checkOperatorDashboard({...panel(),limits:{...panel().limits,rental_terms:null}},OWNER,CONFIG));
});

test('the rental form refuses a price under the minimum before anything is prepared',()=>{
  const form={energy:'65000',duration:'1',duration_unit:'days',price:'59.999999',fees:'100',max_fee_limit:'30',receiver:'',order_validity_hours:'24'};
  assert.equal(minimumPrice({[PRICE]:'60000000'}),'60000000');
  assert.equal(minimumPrice({[PRICE]:'0'}),null);
  assert.equal(minimumPrice(null),null);
  for(const bad of [{},{[PRICE]:'x'}])assert.throws(()=>minimumPrice(bad));
  assert.throws(()=>rentQuote(form,'60000000'),/below the minimum of the pool: 60 SUN per 1 Energy per day/);
  assert.equal(rentQuote(form).price_sun_per_million_energy_day,'59999999');
  assert.equal(rentQuote({...form,price:'60'},'60000000').price_sun_per_million_energy_day,'60000000');
  const pool={...SAID,head:{time:1000000},energy:{total_energy_limit:'180000000000',total_energy_weight:'2450000000'},[PRICE]:'60000000'};
  assert.throws(()=>rentTerms(form,pool,CONFIG,OWNER),/below the minimum/);
  assert.equal(rentTerms({...form,price:'60'},pool,CONFIG,OWNER).price_sun_per_million_energy_day,'60000000');
});

test('a dashboard with a malformed minimum is not accepted',()=>{
  const base={network_id:CONFIG.network_id,pool:CONFIG.pool};
  assert.throws(()=>checkDashboard({...base,[PRICE]:'-1'},CONFIG));
});
