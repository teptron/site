import test from 'node:test';
import assert from 'node:assert/strict';
import {parseUnits,formatUnits,energyStake,resourceForStake,shareQuote,assetQuote,tronAddress} from '../public/format.mjs';
import {RpcClient,ApiError,IntentLedger,randomId} from '../public/api.mjs';
import {TronWallet} from '../public/wallet.mjs';
import {ORDER_SIGNATURE_SCHEME,orderSigningMessage} from '../public/signing.mjs';
import {rentTerms,validatePreparedOrder,walletInput} from '../public/forms.mjs';
import {renderApp,releaseChart,orderReference} from '../public/views.mjs';
import {checkDashboard,checkPortfolio,checkTepStatus} from '../public/data.mjs';
import {SAID,TERMS,cost,rewards} from './whole-fixture.mjs';
const response=(result,status=200)=>({ok:status<400,status,json:async()=>result});
const owner='41'+'11'.repeat(20), pool='41'+'22'.repeat(20), network='ab'.repeat(32);
const config={network_id:network,pool,network:'private',test_only:true,csrf_token:'local-csrf'};
const dashboard={...SAID,head:{number:123,time:1794828000000},solid:{number:105,time:1794827946000},
  energy:{available_energy:'1000000',delegated_energy_estimate:'500000',total_energy_estimate:'1500000',total_energy_limit:'180000000000',total_energy_weight:'12000000000'},
  release_schedule:{points:[],expired_pending_release_sun:'0'},
  open_orders:0,tep:{nav:{numerator_sun:'150000000',denominator_units:'100000000000000000000',one_tep_sun:'1500000'}}};
function storage() {const map=new Map();return {getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v)};}
test('decimal money and shares stay exact beyond Number precision',()=>{
  assert.equal(parseUnits('9007199254.740991'),'9007199254740991');
  assert.equal(parseUnits('1.000000000000000001',18),'1000000000000000001');
  assert.equal(formatUnits('9007199254740991000000000000000000001',18,18),'9,007,199,254,740,991,000.000000000000000001');
  assert.equal(formatUnits('1',6,4),'0.000001');
  assert.equal(formatUnits('1',18,6),'0.000000000000000001');
  assert.equal(parseUnits('1,000'),'1000000000');assert.equal(parseUnits('12,345,678.5'),'12345678500000');
  for(const value of ['01','1e6','-1','1.0000001','1 000','1,5','1,00','0,001','NaN','']) assert.throws(()=>parseUnits(value));
});
test('resource conversion rounds whole resource-weight TRX upward',()=>{
  assert.equal(energyStake('1','100','1'),'1000000');
  assert.equal(energyStake('101','100','1'),'2000000');
  assert.throws(()=>energyStake('10','0','1'));
});
test('a lease is shown as the Energy or Bandwidth it gives, not as its stake',()=>{
  assert.equal(resourceForStake('207338000000','180000000000','12000000000'),'3110070');
  assert.equal(resourceForStake('1999999','100','1'),'100');
  assert.equal(resourceForStake('5000000','0','1'),null);
  assert.equal(resourceForStake('5000000',undefined,undefined),null);
  const state={...viewState('account'),owner,portfolio:null,forms:{deposit:{amount:''},withdraw:{amount:''}},
    active:{rows:[{order:'aa'.repeat(32),receiver:owner,resource:1,amount_sun:'207338000000',expiry:1794900000,status:'leased'},
      {order:'bb'.repeat(32),receiver:owner,resource:0,amount_sun:'3000000',expiry:1794900000,status:'leased'}]}};
  const html=renderApp(state);
  assert.match(html,/≈ 3,110,070 Energy/);
  // No Bandwidth ratio in this dashboard: the stake is all that can be said.
  assert.match(html,/3 TRX stake · Bandwidth/);
  assert.doesNotMatch(html,/Delegated stake/);
  state.dashboard={...dashboard,energy:{...dashboard.energy,total_net_limit:'43200000000',total_net_weight:'21600000000'}};
  assert.match(renderApp(state),/≈ 6 Bandwidth/);
});
test('a phone browser without a wallet hands the page to the TronLink app; a desktop one asks for the extension',async()=>{
  const phone={navigator:{userAgent:'Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile Safari/537.36'},location:{href:'http://192.0.2.10:19200/#faucet',host:'192.0.2.10:19200'}};
  await assert.rejects(new TronWallet({windowRef:phone}).connect(),/in the TronLink app.*192\.0\.2\.10:19200/);
  const link=phone.location.href;
  assert.ok(link.startsWith('tronlinkoutside://pull.activity?param='));
  assert.deepEqual(JSON.parse(decodeURIComponent(link.split('param=')[1])),{url:'http://192.0.2.10:19200/#faucet',action:'open',protocol:'TronLink',version:'1.0'});
  const desktop={navigator:{userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131 Safari/537.36'},location:{href:'http://localhost/',host:'localhost'}};
  await assert.rejects(new TronWallet({windowRef:desktop}).connect(),/Install the TronLink extension/);
  assert.equal(desktop.location.href,'http://localhost/');
  // Inside the app's browser the wallet is injected, so a phone connects as usual.
  const {windowRef}=fakeWallet();windowRef.navigator=phone.navigator;
  assert.ok((await new TronWallet({windowRef}).connect()).owner);
});
test('the name the wallet gives the connected account stands before Connected; none, nothing',()=>{
  const {windowRef}=fakeWallet(),wallet=new TronWallet({windowRef});
  assert.equal(wallet.accountName(owner),null);
  windowRef.tronWeb.defaultAddress.name='  SUB #1 ';
  assert.equal(wallet.accountName(owner),'SUB #1');
  // Another account selected in the wallet does not lend its name.
  assert.equal(wallet.accountName('41'+'99'.repeat(20)),null);
  windowRef.tronWeb.defaultAddress.name='<b>'.repeat(30);
  assert.equal(wallet.accountName(owner).length,40);
  const state=viewState('energy');
  state.owner=owner;state.walletName='SUB #1';
  // The name stands on the account button in place of the address.
  assert.ok(renderApp(state).includes('<span>SUB #1</span><i class="live-dot"></i></button>'));
  state.walletName='<b>';assert.ok(renderApp(state).includes('<span>&lt;b&gt;</span><i class="live-dot"></i></button>'));
  state.walletName=null;assert.ok(renderApp(state).includes('title="Connected">')&&!renderApp(state).includes('wallet-name'));
});
test('a wallet that never answers can be given up, and its late answer is ignored',async()=>{
  const {windowRef}=fakeWallet(),seen=[],wallet=new TronWallet({windowRef,onWaiting:flag=>seen.push(flag)});
  await wallet.connect();
  assert.deepEqual(seen,[true,false]);assert.equal(wallet.abandon,null);
  let answer;
  windowRef.tronWeb.trx.sign=()=>new Promise(resolve=>{answer=resolve;});
  const waiting=wallet.signTransaction({txID:'tx',raw_data_hex:'original'});
  await Promise.resolve();
  assert.equal(typeof wallet.abandon,'function');
  wallet.abandon();
  await assert.rejects(waiting,/Waiting for the wallet was cancelled/);
  assert.equal(wallet.abandon,null);assert.deepEqual(seen,[true,false,true,false]);
  answer({txID:'tx',raw_data_hex:'original',signature:['late']});
  // A refusal in the wallet is still the wallet's own error.
  windowRef.tronWeb.trx.sign=async()=>{throw new Error('Confirmation declined by user');};
  await assert.rejects(wallet.signTransaction({txID:'tx',raw_data_hex:'original'}),/declined/);
  assert.equal(wallet.abandon,null);
});
test('the dialog can be closed while the wallet is awaited and only then',()=>{
  const confirm={kind:'wallet',title:'Payment deposit top-up',prepared:{transaction:{txID:'tx',raw_data:{}}},details:[]};
  const waiting=renderApp({...viewState('account'),confirm,busy:'Confirm the operation in the TronLink window…',walletWaiting:true});
  assert.match(waiting,/data-action="close-dialog" aria-label="Close"/);
  assert.match(waiting,/data-action="abandon-wallet"/);
  const sending=renderApp({...viewState('account'),confirm,busy:'Passing the signed operation to the operator…',walletWaiting:false});
  assert.match(sending,/data-action="close-dialog" disabled/);
  assert.doesNotMatch(sending,/abandon-wallet/);
});
test('a refusal of what was signed is said in its window, which then only closes',()=>{
  const confirm={kind:'wallet',title:'Payment deposit top-up',prepared:{transaction:{txID:'tx',raw_data:{}}},details:[]};
  const open=renderApp({...viewState('account'),confirm});
  assert.match(open,/data-action="confirm-action"/);
  const refused=renderApp({...viewState('account'),confirm:{...confirm,refused:true,error:'This preparation is no longer available. Prepare the transaction again.'}});
  assert.match(refused,/role="alert"[^]*This preparation is no longer available\. Prepare the transaction again\./);
  assert.doesNotMatch(refused,/data-action="confirm-action"/);
  assert.match(refused,/<button class="button text wide" data-action="close-dialog">Close<\/button>/);
});
test('NAV estimates use integer arithmetic',()=>{
  assert.equal(shareQuote('3000000',dashboard.tep.nav),'2000000000000000000');
  assert.equal(assetQuote('2000000000000000000',dashboard.tep.nav),'3000000');
  assert.equal(shareQuote('1',{numerator_sun:'0',denominator_units:'1'}),null);
});
test('rental materialization retains exact integer strings and recipient',()=>{
  const form={energy:'65000',duration:'1',duration_unit:'days',price:'0.5',fees:'30',receiver:owner};
  const terms=rentTerms(form,dashboard,config,owner,x=>x);
  assert.equal(terms.energy,'65000');assert.equal(terms.payment_budget_sun,'32500');assert.equal(terms.min_part_energy,'65000');
  assert.equal(terms.max_fee_limit_sun,'30000000');assert.equal(terms.receiver,owner);
  const rawGrant={...terms,signature_scheme:ORDER_SIGNATURE_SCHEME,resource:'1',owner,pool,network_id:network,order_id:'order-1',deposit:'41'+'44'.repeat(20),deposit_root:'0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',operator:'41'+'55'.repeat(20),operator_epoch:'1'};
  const grant=Object.fromEntries(Object.entries(rawGrant).map(([k,v])=>[k,typeof v==='number'?String(v):v]));
  const prepared={grant,payload:'cc'.repeat(32),signature_scheme:ORDER_SIGNATURE_SCHEME,signing_mode:'utf8',signing_message:orderSigningMessage(grant)};
  assert.equal(validatePreparedOrder(prepared,terms,config,owner,'order-1'),prepared.grant);
  for(const change of [{receiver:pool},{payment_budget_sun:'5000001'},{network_id:'ee'.repeat(32)},{resource:'0'}])
    assert.throws(()=>validatePreparedOrder({...prepared,grant:{...prepared.grant,...change}},terms,config,owner,'order-1'));
  assert.equal(rentTerms({...form,energy:'18446744073709551615'},dashboard,config,owner).energy,'18446744073709551615');
});
test('mint and redeem sign no minimum: the rate never falls',()=>{
  assert.deepEqual(walletInput('deposit',{amount:'2.5'}),{type:'deposit',amount_sun:'2500000'});
  assert.deepEqual(walletInput('mint',{amount:'3'},dashboard.tep.nav),{type:'mint',assets_sun:'3000000',min_shares:'0',resource:1});
  assert.deepEqual(walletInput('unmint',{amount:'2'},dashboard.tep.nav),{type:'unmint',shares:'2000000000000000000',min_assets_sun:'0'});
  // Without a positive estimate nothing is offered for signing.
  assert.throws(()=>walletInput('mint',{amount:'3'},null));
  assert.throws(()=>walletInput('unmint',{amount:'2'},{numerator_sun:'0',denominator_units:'1'}));
  assert.throws(()=>walletInput('deposit',{amount:'0'}));
});
test('RPC sends same-origin cookies and CSRF but never fabricates auth',async()=>{
  const calls=[];
  const api=new RpcClient({fetchImpl:async(url,options)=>{calls.push([url,options]);return response({ok:true,result:{accepted:true}});}});
  api.config=config;
  assert.deepEqual(await api.rpc('place_order',{grant:{x:'1'}},{id:'stable-id',mutation:true}),{accepted:true});
  const [url,opts]=calls[0];assert.equal(url,'/api/rpc');assert.equal(opts.credentials,'same-origin');
  assert.equal(opts.headers['X-CSRF-Token'],'local-csrf');
  assert.deepEqual(JSON.parse(opts.body),{id:'stable-id',method:'place_order',params:{grant:{x:'1'}}});
  assert.equal(calls.length,1);
});
test('a lost mutation response remains unknown with no automatic retry',async()=>{
  let calls=0;const api=new RpcClient({fetchImpl:async()=>{calls++;throw new Error('offline');}});api.config=config;
  await assert.rejects(api.rpc('submit_wallet',{}, {id:'same-id',mutation:true}),e=>e instanceof ApiError&&e.unknown);
  assert.equal(calls,1);
  await assert.rejects(api.rpc('get_dashboard'),e=>!e.unknown);
});
test('expired session invalidates UI authentication once',async()=>{
  let count=0;const api=new RpcClient({onUnauthorized:()=>count++,fetchImpl:async()=>response({ok:false,error:{message:'expired'}},401)});api.config=config;
  await assert.rejects(api.rpc('get_portfolio'),e=>e.status===401);
  assert.equal(count,1);
});
test('pending store excludes tokens, signatures and transaction bodies',()=>{
  const ledger=new IntentLedger(storage());
  ledger.save({id:'x',owner,kind:'mint',stage:'unknown',status:'unknown',session_token:'secret',signature:'signed',transaction:{raw_data_hex:'signed'}});
  const row=ledger.all()[0];
  assert.equal(row.session_token,undefined);assert.equal(row.signature,undefined);assert.equal(row.transaction,undefined);
  assert.equal(ledger.unresolved(owner).length,1);assert.equal(ledger.unresolved(pool).length,0);
});
test('unknown outcomes reconcile from actual owner operation, not silence',()=>{
  const ledger=new IntentLedger(storage());
  ledger.save({id:'x',operationId:'op',owner,kind:'mint',stage:'unknown',status:'unknown'});
  ledger.reconcile(owner,{operations:[],orders:[]});assert.equal(ledger.unresolved(owner).length,1);
  ledger.reconcile(owner,{operations:[{id:'op',status:'awaiting_signature'}],orders:[]});assert.equal(ledger.unresolved(owner).length,1);
  ledger.reconcile(owner,{operations:[{id:'op',status:'included',solid:false,txid:'tx'}],orders:[]});
  assert.equal(ledger.unresolved(owner).length,0);assert.equal(ledger.all()[0].status,'included');
  ledger.reconcile(owner,{operations:[{id:'op',status:'included',solid:true,txid:'tx'}],orders:[]});
  assert.equal(ledger.all()[0].status,'solid');
});
test('unknown cancellation stays fenced while order is still open',()=>{
  const ledger=new IntentLedger(storage());
  ledger.save({id:'cancel',orderId:'order',owner,kind:'cancel_order',stage:'unknown',status:'unknown'});
  ledger.reconcile(owner,{orders:[{id:'order',status:'open'}]});assert.equal(ledger.unresolved(owner).length,1);
  ledger.reconcile(owner,{orders:[{id:'order',status:'cancelled'}]});assert.equal(ledger.unresolved(owner).length,0);
});
function fakeWallet() {
  const input={message:null,calls:0};
  const windowRef={addEventListener:()=>{},tronLink:{request:async()=>({code:200})},tronWeb:{
    defaultAddress:{base58:'T-owner'},address:{toHex:()=>owner},trx:{
      getBlock:async()=>({blockID:network}),
      signMessageV2:async message=>{assert.equal(typeof message,'string','TronLink4+ provider accepts STRING only');input.message=message;input.calls++;return '11'.repeat(65);},
      sign:async tx=>({...tx,signature:['22'.repeat(65)]})
    }}};
  return {windowRef,input};
}
test('TronLink4+ receives exact UTF8 string and never binary bytes or an opaque digest',async()=>{
  const {windowRef,input}=fakeWallet(),wallet=new TronWallet({windowRef});
  const message='Teptron — a readable text: Größe, 署名\nOrigin: http://localhost';
  await wallet.connect();await wallet.verifyNetwork(network);await wallet.signMessage(message);
  assert.equal(input.message,message);assert.equal(input.calls,1);
  await assert.rejects(wallet.signMessage(new Uint8Array(32)));
  await assert.rejects(wallet.signMessage('0x'+'af'.repeat(32)));
  assert.equal(input.calls,1);
});
test('wallet refuses wrong genesis and changed prepared transaction bytes',async()=>{
  const {windowRef}=fakeWallet(),wallet=new TronWallet({windowRef});
  await wallet.connect();await assert.rejects(wallet.verifyNetwork('ff'.repeat(32)),/Another network/);
  windowRef.tronWeb.trx.sign=async tx=>({...tx,raw_data_hex:'changed',signature:['bad']});
  await assert.rejects(wallet.signTransaction({txID:'tx',raw_data_hex:'original'}),/changed the prepared transaction \(its bytes differ/);
  // Another ID is another transaction, and the message names both.
  windowRef.tronWeb.trx.sign=async tx=>({...tx,txID:'ab12cd34ef',signature:['s']});
  await assert.rejects(wallet.signTransaction({txID:'0011223344',raw_data_hex:'original'}),/its ID 00112233 became ab12cd34/);
  // The phone app gives the signed transaction back without its bytes: the same ID, so they are put back.
  windowRef.tronWeb.trx.sign=async tx=>({txID:tx.txID,raw_data:tx.raw_data,signature:['s']});
  const back=await wallet.signTransaction({txID:'tx',raw_data_hex:'original',raw_data:{}});
  assert.equal(back.raw_data_hex,'original');assert.deepEqual(back.signature,['s']);
});
function viewState(route='energy') {
  return {route,config,dashboard,owner:null,portfolio:null,tep:null,active:null,busy:null,toast:null,error:null,pending:[],orderView:'market',tepView:'mint',
    forms:{rent:{lease_seconds:'86400'},deposit:{},mint:{},unmint:{}}};
}
test('all four user pages render with separate navigation and no fake private balances',()=>{
  for(const route of ['energy','stake','account','wiki']) {
    const html=renderApp(viewState(route));
    for(const path of ['#/energy','#/stake','#/account','#/wiki']) assert.ok(html.includes(path));
    assert.ok(html.includes('Private test network'));
  }
  // The wiki is the last tab; an address of no page opens the first.
  assert.ok(/href="#\/wiki"[^>]*>Wiki<\/a><\/nav>/.test(renderApp(viewState())));
  assert.ok(!renderApp(viewState()).includes('#/tep'));
  assert.ok(renderApp(viewState('history')).includes('<a href="#/energy" class="active" aria-current="page">'));
});
test('the wiki is two lists of questions, for holders of TEP and for renters; a question opens its answer, with the numbers of the moment',()=>{
  const closed=renderApp({...viewState('wiki'),owner});
  // It tells and does nothing; no page title repeats the tab.
  assert.ok(!closed.includes('<form')&&!closed.includes('<h1>'));
  assert.ok(closed.indexOf('<h2>For TEP holders</h2>')>0&&closed.indexOf('<h2>For TEP holders</h2>')<closed.indexOf('<h2>For renters</h2>'));
  for (const title of ['What is TEP?','Where are my TRX kept?','Can I get back fewer TRX than I put in?','Where does the yield come from?','How do I take my rewards?','How do I get TEP?','How long does leaving take?','Can I get my TRX back if the site and the operator are gone?',
    'How is the price of Energy counted?','What else do I pay?','Can the Energy be taken back before the end?','What is the payment wallet?','Can my order be filled in parts?','Can I cancel an order?']) assert.ok(closed.includes('>'+title+'</button></h3>'),title);
  // Closed, a question shows no answer.
  assert.ok(!closed.includes('wiki-body')&&closed.includes('data-action="wiki" data-id="holders-custody" aria-expanded="false" aria-controls="wiki-holders-custody"'));
  const board={...dashboard,unstake_delay_days:'14',minimum_price_sun_per_million_energy_day:'60000000',
    rental_terms:{...TERMS,recovery_seconds:'86400',min_lease_seconds:'300',min_order_energy:'30000',min_part_energy:'30000'},
    fill_cost:cost({first_cost_sun:'9400000',next_cost_sun:'6590000',first_fee_limit_sun:'10340000',next_fee_limit_sun:'7250000'}),
    tep:{...dashboard.tep,apy:{status:'available',percent:'1.18',growth_percent:'0.18',rental_percent:'1.00',window_ms:2*86400000}}};
  const all=Object.fromEntries(['holders-tep','holders-custody','holders-less','holders-yield','holders-rewards','holders-enter','holders-leave','holders-alone','renters-price','renters-fees','renters-locked','renters-wallet','renters-parts','renters-cancel'].map(id=>[id,true]));
  const open=renderApp({...viewState('wiki'),owner,dashboard:board,wiki:all});
  assert.ok(open.includes('aria-expanded="true" aria-controls="wiki-renters-locked"')&&open.includes('<div class="wiki-body" id="wiki-renters-locked">'));
  // The numbers are the pool's and the network's of the moment.
  for (const mark of ['now <strong class="wiki-live">1.5 TRX</strong>','<strong class="wiki-live">1.18% a year</strong>, 0.18% from TEP growth and 1.00% from rentals, over the last 2 days',
    'They are in your wallet with the same transaction: yours to hold, send or return.','Leaving the pool usually takes 14 days, the unstaking time of the network, and longer',
    'the rental period and <strong class="wiki-live">1 day</strong> more','<strong class="wiki-live">60 SUN</strong> per 1 Energy per day','<strong class="wiki-live">30,000 Energy</strong>',
    'up to <strong class="wiki-live">10.34 TRX</strong> for the Energy of the first delivery','up to <strong class="wiki-live">7.25 TRX</strong> for that of each next one','<strong class="wiki-live">0.64 TRX</strong> set aside for the Bandwidth of each',
    'An amount is held for it with each order: now up to <strong class="wiki-live">2.4 TRX</strong>, of which about <strong class="wiki-live">2.18 TRX</strong> is expected to be spent.']) assert.ok(open.includes(mark),mark);
  // What the contract does not promise is said, and nothing more is promised than it holds.
  // Leaving without the site: every step is open to any address, and the days are the network's.
  for (const mark of ['Every step of an exit is a function of the contract that any address can call.','the stake your exit needs cannot be delegated to new rentals',
    'after the network&rsquo;s <strong class="wiki-live">14 days</strong> anyone can collect the TRX','The functions, in order: unmint, endLease, unstake, collectUnfrozen, settleEpochs, withdraw.']) assert.ok(open.includes(mark),mark);
  // Who pays for the release of a rental, and what one that somebody else was quicker with costs.
  for (const mark of ['When the rental is over, one transaction gives the Energy back to the pool. It is sent from your payment wallet, once.','If the transaction fails, for example because somebody else released the rental first, its fee is still paid by you, never more than the amount held; nothing more is taken from you for the release.']) assert.ok(open.includes(mark),mark);
  // Parts are the renter's own choice and a limit, not a plan; an order can be cancelled, partly delivered too.
  for (const mark of ['Only if you allow it. An order is delivered whole unless you set &ldquo;Max partial executions&rdquo; in it','an order that allows 10 parts may well arrive in one',
    'The smallest part is your Energy divided by it, and cannot be under <strong class="wiki-live">30,000 Energy</strong>; a delivery never leaves less than that either, so the last of the order comes whole.','the fee reserve of the order grows with it',
    'Yes, at any time, and one that is partly delivered too.','What was delivered stays with you until its end.']) assert.ok(open.includes(mark),mark);
  // Both are told that the rules are to be fixed for good; no key that can change them is advertised.
  assert.equal(open.split('The contract will be made immutable: once it is final, no key will be able to change its rules.').length,3);
  assert.ok(!open.includes('administrator key')&&!open.includes('upgrade'));
  for (const said of ['The yield is not promised.','It is an estimate, not a promise: both sources are in it, taken to a year without compounding.',
    'The pool contract splits every payment in the transaction that delivers the Energy: a part goes to the rewards contract of the holders, the rest to the operator. The operator sets the part.',
    'What comes into the rewards contract is counted to the holders of TEP, by the balances they held at the count before.',
    'The operator&rsquo;s service keeps this count, not the contract. The contract pays a holder only against a statement of the count signed by the operator&rsquo;s key: never more than it says, and never while more is counted in all than came in.','Without the operator there is none.','a claim needs the operator&rsquo;s signature',
    'The operator can also add TRX of its own part to the pool: no new TEP are issued, so the rate of TEP grows.',
    'with Claim. The TRX come from the rewards contract to your address','What was counted to you stays yours if you later send or return your TEP.',
    'It can be sent nowhere else: exits that wait are paid from it first, and the rest is staked again and gives the pool more Energy.','settleEpochs closes its group and marks it ready',
    'Its key is kept by the operator, not by you, and the contract does not know your orders.','it may still arrive and be paid, or expire','The contract refuses to reduce or shorten a rental until its end']) assert.ok(open.includes(said),said);
  // No wait for new TEP is told, and nothing of the scheme that was only stated before.
  for (const gone of ['before you can claim them','waiting period','split now','to the holders directly','at a time']) assert.ok(!open.includes(gone),gone);
  // The holders' part is said once the operator has set one, and how often it is counted where the pool has a rewards contract.
  const policy=holders=>({reward_holders_permille:holders,reward_operator_permille:String(1000-Number(holders))});
  const rewardsOf=period=>rewards({contract:'41'+'77'.repeat(20),period_seconds:period,accrued_all_sun:'0',taken_all_sun:'0',unshared_sun:'0',reward_holders_permille:'300'});
  const shared=renderApp({...viewState('wiki'),owner,dashboard:{...board,reward_policy:policy('300'),rewards:rewardsOf(86400)},wiki:all});
  assert.ok(shared.includes('The operator sets the part: now <strong class="wiki-live">30%</strong> of every payment.'));
  assert.ok(shared.includes('counted to the holders of TEP every <strong class="wiki-live">day</strong>, by the balances'));
  const quick=renderApp({...viewState('wiki'),owner,dashboard:{...board,reward_policy:policy('125'),rewards:rewardsOf(300)},wiki:all});
  assert.ok(quick.includes('now <strong class="wiki-live">12.5%</strong> of every payment')&&quick.includes('every <strong class="wiki-live">5 minutes</strong>, by the balances'));
  const none=renderApp({...viewState('wiki'),owner,dashboard:{...board,reward_policy:policy('0'),rewards:{...rewardsOf(300),contract:null}},wiki:all});
  assert.ok(none.includes('The operator sets the part.')&&none.includes('counted to the holders of TEP, by the balances'));
  // Before the pool has answered, or while a cost is not known, the answer stands without the number.
  const bare=renderApp({...viewState('wiki'),owner,dashboard:null,wiki:all}),unpriced=renderApp({...viewState('wiki'),owner,dashboard:{...board,fill_cost:null},wiki:all});
  assert.ok(!unpriced.includes('prices now: up to')&&!unpriced.includes('now up to')&&!unpriced.includes('undefined')&&!unpriced.includes('NaN'));
  assert.ok(bare.includes('the rental period and the recovery time')&&bare.includes('The pool has no lowest price now.')&&!bare.includes('undefined')&&!bare.includes('NaN'));
});
test('the account and stake pages keep their actions as buttons in a row; one opens its form under the row',()=>{
  const base={...viewState('account'),owner,forms:{deposit:{amount:''},withdraw:{amount:''},mint:{amount:'100'},unmint:{amount:''}}};
  // Deposit and Withdraw are on the account's tab, Mint and Redeem on the stake's.
  const tabOf=name=>['mint','unmint'].includes(name)?'stake':'account';
  const closed=renderApp(base);
  for(const [name,label] of [['deposit','Deposit'],['withdraw','Withdraw'],['mint','Mint'],['unmint','Redeem']])
    assert.ok(renderApp({...base,route:tabOf(name)}).includes('<button type="button" class="button secondary toggle" data-action="account-form" data-name="'+name+'" aria-expanded="false">'+label+'</button>'),name);
  // A section toggle is never dark green: open it is light green ("on"), closed white.
  for(const name of ['deposit','withdraw','mint','unmint'])
    assert.ok(renderApp({...base,route:tabOf(name),accountForm:name}).includes('<button type="button" class="button secondary toggle on" data-action="account-form" data-name="'+name+'" aria-expanded="true">'),name);
  assert.ok(!/class="button primary"[^>]*data-action="account-form"/.test(renderApp({...base,accountForm:'deposit'})));
  assert.ok(!closed.includes('<form')&&!renderApp({...base,route:'stake'}).includes('<form'));
  // A form of the other tab is not drawn here.
  assert.ok(!renderApp({...base,accountForm:'mint'}).includes('<form')&&!renderApp({...base,route:'stake',accountForm:'deposit'}).includes('<form'));
  // Info first, then the delegated Energy, then the activity.
  const order=['account-info','Delegated Energy','<h2>Activity</h2>'].map(mark=>closed.indexOf(mark));
  assert.ok(order[0]>0&&order[0]<order[1]&&order[1]<order[2],String(order));
  for(const [name,label] of [['deposit','Deposit'],['withdraw','Withdraw'],['mint','Mint'],['unmint','Redeem']]) {
    const open=renderApp({...base,route:tabOf(name),accountForm:name});
    assert.equal(open.match(/<form /g).length,1,name);
    assert.ok(open.includes('<form class="account-form" data-form="'+name+'">'),name);
    assert.ok(new RegExp('type="submit"[^>]*>'+label+'</button></form>').test(open),name);
    assert.ok(open.includes('data-name="'+name+'" aria-expanded="true"'),name);
  }
  // What was paid for a rental is not told in the list of delegations.
  const leased=renderApp({...base,active:{rows:[{order:'aa'.repeat(32),receiver:owner,resource:1,amount_sun:'5000000',expiry:1794900000,status:'leased'}]}});
  assert.ok(!leased.includes('<th>Order</th>')&&leased.includes('<th>Amount</th><th>Recipient</th><th>Expires</th></tr>'));
  assert.ok(renderApp(viewState('account')).includes('Your wallet is your access'));
  assert.ok(renderApp({...viewState('energy'),dashboard:null}).includes('No release chart'));
});
test('public book never renders private IDs or addresses, and hostile text is escaped',()=>{
  const state=viewState();state.orderView='market';
  state.marketOpen={stack:[null],asked:0,limit:20,data:{schema:1,total:1,next:null,limit:20,rows:[{energy:'1',lease_seconds:'3600',price_sun_per_million_energy_day:'1',id:'private-order-id',owner:'private-owner-address'}]}};
  const html=renderApp(state);
  assert.ok(html.includes('Anonymous order'));
  assert.ok(!html.includes('private-order-id'));assert.ok(!html.includes('private-owner-address'));
  const evil=renderApp({...viewState(),toast:{text:'<img src=x onerror=alert(1)>'}});
  assert.ok(evil.includes('&lt;img'));assert.ok(!evil.includes('<img src=x'));
});
test('APY missing history is not displayed as zero, and known schedule contains exact values',()=>{
  const state=viewState('wiki');state.wiki={'holders-yield':true};state.dashboard={...dashboard,tep:{...dashboard.tep,apy:{status:'insufficient_history',percent:null}}};
  const html=renderApp(state);assert.ok(html.includes('The yield is not known yet: collecting history'));assert.ok(!html.includes('0%'));
  const chart=releaseChart({points:[{from_time_ms:1794828000000,release_energy_estimate:'65000'}],expired_pending_release_sun:'0'});
  assert.ok(chart.includes('65,000 Energy'));assert.ok(chart.includes('>Energy to be released</text>')&&!chart.includes('rentals in force'));
});


test('incomplete source data fails visibly rather than replacing balances with zero',()=>{
  assert.throws(()=>checkDashboard({network_id:network,pool,energy:{}},config));
  assert.throws(()=>checkPortfolio({owner,orders:[],operations:[],account:{balance:'broken',deposits:{}}},owner));
  assert.throws(()=>checkPortfolio({owner:pool,orders:[],operations:[],account:{balance:'0',deposits:{}}},owner));
  assert.throws(()=>checkTepStatus({owner,balance:'0',estimated_value_sun:null,exit_tickets:[]},owner));
});


test('wallet matching fails after a provider account change during delayed signing',async()=>{
  const {windowRef}=fakeWallet(),wallet=new TronWallet({windowRef});
  await wallet.connect();assert.ok(wallet.matches(owner));
  windowRef.tronWeb.address.toHex=()=>pool;
  assert.equal(wallet.matches(owner),false);
  wallet.invalidate('accountsChanged');assert.equal(wallet.matches(pool),false);
});


test('HTTP test-network browsers use cryptographic UUID fallback without Math.random',()=>{
  const cryptoImpl={getRandomValues:bytes=>{for(let i=0;i<bytes.length;i++)bytes[i]=i;return bytes;}};
  assert.equal(randomId(cryptoImpl),'00010203-0405-4607-8809-0a0b0c0d0e0f');
  assert.throws(()=>randomId({}));
});


test('native browser fetch is invoked with the Window/global receiver',async()=>{
  const api=new RpcClient({fetchImpl:async function(){assert.equal(this,globalThis);return response({ok:true,result:{}});}});
  api.config=config;await api.rpc('get_dashboard');
});
test('missing source snapshots do not invent empty private or public lists',()=>{
  const publicHtml=renderApp({...viewState(),dashboard:null});
  assert.ok(publicHtml.includes('The order book is not available yet'));
  assert.ok(!publicHtml.includes('There are no open orders right now'));
  const state={...viewState('account'),owner,portfolio:null,tep:null};
  const privateHtml=renderApp(state);
  assert.ok(privateHtml.includes('Loading operations…'));
  assert.ok(!privateHtml.includes('No operations yet'));
});


test('node read failure exposes safe HTTP diagnostics and sanitizes provider URL',async()=>{
  const {windowRef}=fakeWallet(),wallet=new TronWallet({windowRef});
  windowRef.tronWeb.fullNode={host:'http://user:placeholder@localhost:19200/node?key=not-a-real-key'};
  windowRef.tronWeb.trx.getBlock=async()=>{const error=new Error('internal diagnostic');error.response={status:403};throw error;};
  await wallet.connect();
  await assert.rejects(wallet.verifyNetwork(network),error=>error.code==='node_read_failed'&&error.httpStatus===403&&error.nodeUrl==='http://localhost:19200/node'&&error.message.includes('HTTP 403')&&!error.message.includes('internal diagnostic'));
  assert.equal(wallet.genesis,null);
});
test('wrong network does not poison subsequent verification after selected network changes',async()=>{
  const {windowRef}=fakeWallet(),wallet=new TronWallet({windowRef});
  await wallet.connect();windowRef.tronWeb.trx.getBlock=async()=>({blockID:'ff'.repeat(32)});
  await assert.rejects(wallet.verifyNetwork(network),error=>error.code==='network_mismatch');
  windowRef.tronWeb.trx.getBlock=async()=>({blockID:network});
  assert.equal(await wallet.verifyNetwork(network),network);
  assert.ok(wallet.matches(owner));
});
test('network error is visible inside setup with an explicit retry action',()=>{
  const html=renderApp({...viewState(),networkDialog:true,networkError:{message:'The node returned HTTP 403. <detail>',nodeUrl:'http://localhost:19200/node'}});
  assert.ok(html.includes('role="alert"'));assert.ok(html.includes('The node returned HTTP 403. &lt;detail&gt;'));
  // No connect button inside the dialog: the account button connects; the dialog only explains.
  assert.ok(!html.includes('data-action="retry-connect"'));assert.ok(!html.includes('Check the network and connect'));assert.ok(html.includes('data-action="close-dialog"'));
  // Both things to be entered elsewhere are copied whole: the node address and the pool contract.
  assert.ok(html.includes('data-action="copy" data-value="http://localhost:19200/node"')||html.includes('data-action="copy" data-value="http://localhost/node"'));
  // The pool is named as explorers know it, never as hex.
  assert.ok(html.includes('data-action="copy" data-value="'+tronAddress(pool)+'"')&&!html.includes(pool));
});

test('an order is referred to by a stable short reference that omits only its known transport prefix',()=>{
  assert.equal(orderReference('12345678-90ab-4cde-8123-0123456789ab'),'12345678…89ab');
  assert.equal(orderReference('order-1'),'order-1');
  assert.equal(orderReference('web-order-12345678-90ab-4cde-8123-0123456789ab'),'12345678…89ab');
  assert.equal(orderReference('web-order-not-a-uuid'),'web-orde…uuid');
});
test('public aggregate book never reveals an ID even if an unexpected private field is supplied',()=>{
  const id='12345678-90ab-4cde-8123-0123456789ab',state=viewState();
  state.orderView='market';
  state.marketOpen={stack:[null],asked:0,limit:20,data:{schema:1,total:1,next:null,limit:20,rows:[{id,energy:'1000000',price_sun_per_million_energy_day:'10000000',lease_seconds:'3600',owner}]}};
  const html=renderApp(state);
  assert.ok(html.includes('Anonymous order'));
  assert.ok(!html.includes(id));assert.ok(!html.includes(orderReference(id)));
});
test('own order identifier is escaped where the page puts it: on the buttons of its row and in its change',()=>{
  const id='bad"><img src=x onerror=alert(1)>',state=viewState();
  state.owner=owner;state.orderView='own';state.editOrder=id;
  state.portfolio={orders:[{id,energy:'100000',remaining_energy:'100000',price_sun_per_million_energy_day:'1',lease_seconds:'86400',status:'active'}]};
  const row={id:'ab'.repeat(32),type:'rent',owner,started_at_ms:null,status:'pending',summary:{order_id:id,energy:'100000',lease_seconds:'86400'},steps:[],actions:[{type:'cancel_order',id}]};
  state.ops={expanded:new Map(),lists:new Map([['orders',{statuses:new Set(),types:new Set(),stack:[null],asked:0,limit:100,loading:false,error:null,
data:{schema:1,scope:'mine',source:{missing:[]},total:1,next:null,limit:100,rows:[row]}}]])};
  const html=renderApp(state);
  assert.ok(!html.includes('<img src=x'));
  assert.equal(html.match(/data-id="bad&quot;&gt;&lt;img/g).length,2);
  assert.ok(html.includes('<h3>Change order bad&quot;&gt;'));
});
