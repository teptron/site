// The API for programs, for one who has never seen the pool: how a call is made, how a wallet
// signs in, what each method takes and gives. The server's code is what this is written from, and
// it is held to the methods, the addresses and the refusals the server has by tests kept beside it.
import {formatUnits,tronAddress} from '../format.mjs';
import {discountOf,orderReserve} from '../forms.mjs';
import {ORDER_SIGNATURE_SCHEME as SCHEME,loginSigningMessage,orderSigningMessage,renewalSigningMessage,seriesSigningMessage,withdrawalSigningMessage,webActionSigningMessage} from '../signing.mjs';
import {p,code,list,steps,table,json} from './text.mjs';
// Every address, id and hash of the examples is made up.
const NET='0'.repeat(16)+'5e1ec7ed'.repeat(6),POOL='41'+'b0a7'.repeat(10),OWNER='41'+'a11ce'.repeat(8),DEPOSIT='41'+'de90517ab1'.repeat(4),REWARDS='41'+'4e3a4d'.repeat(6)+'4e3a',OPERATOR='41'+'0be4a704'.repeat(5);
const TX='f00d'.repeat(16),BLOCK='0'.repeat(9)+'2faf080'+'b10c'.repeat(12),ORDER='0a4de4'.repeat(10)+'0a4d',LEASE=ORDER,RENEWAL_DIGEST='4e3e'.repeat(16),NOW=1800000000000,HEX32='c0de'.repeat(16),SIGNATURE='51'.repeat(64)+'1b',TOKEN='made-up-token-0123456789-abcdefghijklmnop';
const HEAD={number:50000000,hash:BLOCK,time:NOW-2000},SOLID={number:49999981,hash:'0'.repeat(9)+'2faf06d'+'b10c'.repeat(12),time:NOW-59000};
const site=()=>globalThis.location?.origin||'https://pool.example';
const signIn=()=>{
  const said={owner:OWNER,origin:site(),network_id:NET,pool:POOL,nonce:'7e57'.repeat(16),issued_at_ms:NOW,expires_at_ms:NOW+180000};
  return {...said,message:loginSigningMessage(said)};
};
const TERMS={energy:'100000',lease_seconds:'86400',price_sun_per_million_energy_day:'60000000',payment_budget_sun:'12000000',fee_budget_sun:'11310000',max_fee_limit_sun:'10670000',
  max_target_sun:'10662000000',min_part_energy:'100000',discount_amount_permille:'10',discount_full_amount_sun:'1000000000',discount_term_permille:'10',discount_full_term_seconds:'2592000',release_budget_sun:'2400000',expires_at_ms:NOW+2592000000-2000};
// What follows from the terms: what the order holds of the payment wallet, what is free there beside
// it, and what its one delivery pays; and what a transfer costs whole.
const BALANCE='110000000',TRANSFER_FEE='280000',HELD=orderReserve(TERMS),LEFT=String(BigInt(BALANCE)-BigInt(HELD)),
  PAID=String(BigInt(TERMS.payment_budget_sun)-BigInt(discountOf(TERMS,TERMS.payment_budget_sun,TERMS.lease_seconds))),trx=sun=>formatUnits(sun,6,6)+' TRX';
const GRANT={order_id:'my-order-1',network_id:NET,pool:POOL,owner:OWNER,deposit:DEPOSIT,deposit_root:'02'+HEX32,operator:OPERATOR,operator_epoch:'1',receiver:OWNER,resource:'1',...TERMS,expires_at_ms:String(TERMS.expires_at_ms),signature_scheme:SCHEME};
// The rental of that order, a day before its end, renewed by three days at its price.
const LEASE_END=1800086400,DAYS=3,RENEWAL_FULL=String(100000n*BigInt(DAYS)*60n),RENEWAL_FEE='8120000';
const RENEWAL={renewal_id:'my-renewal-1',network_id:NET,pool:POOL,owner:OWNER,deposit:DEPOSIT,deposit_root:'02'+HEX32,operator:OPERATOR,operator_epoch:'1',rental:ORDER,lease:LEASE,lease_end:String(LEASE_END),lease_payments:'1',receiver:OWNER,resource:'1',
  energy:TERMS.energy,added_days:String(DAYS),price_sun_per_million_energy_day:TERMS.price_sun_per_million_energy_day,payment_sun:String(BigInt(RENEWAL_FULL)-BigInt(discountOf(TERMS,RENEWAL_FULL,String(DAYS*86400)))),
  fee_budget_sun:RENEWAL_FEE,max_fee_limit_sun:'7480000',max_target_sun:'10662000000',expires_at_ms:String(NOW+300000),signature_scheme:SCHEME};
const RENEWED={digest:RENEWAL_DIGEST,renewal_id:'my-renewal-1',order_id:'my-order-1',lease:LEASE,state:'asked',why:null,txid:null,added_days:String(DAYS),payment_sun:RENEWAL.payment_sun,fee_budget_sun:RENEWAL_FEE,fee_sun:null,
  ends_at_ms:LEASE_END*1000,new_end_ms:(LEASE_END+DAYS*86400)*1000,at_ms:NOW};
// The same rental renewed by itself ten times, a day each.
const AUTO_TIMES='10',AUTO_DIGEST='a070'.repeat(16),DAY_FULL=String(100000n*60n),DAY_PAID=String(BigInt(DAY_FULL)-BigInt(discountOf(TERMS,DAY_FULL,'86400'))),AUTO_HELD=String((BigInt(DAY_PAID)+BigInt(RENEWAL_FEE))*BigInt(AUTO_TIMES)),TARGET_TWICE='21112000000';
const SERIES={series_id:'my-auto-1',network_id:NET,pool:POOL,owner:OWNER,deposit:DEPOSIT,deposit_root:'02'+HEX32,operator:OPERATOR,operator_epoch:'1',rental:ORDER,replaces:'none',receiver:OWNER,resource:'1',energy:TERMS.energy,added_days:'1',times:AUTO_TIMES,
  price_sun_per_million_energy_day:TERMS.price_sun_per_million_energy_day,discount_amount_permille:TERMS.discount_amount_permille,discount_full_amount_sun:TERMS.discount_full_amount_sun,discount_term_permille:TERMS.discount_term_permille,discount_full_term_seconds:TERMS.discount_full_term_seconds,
  payment_sun:DAY_PAID,fee_budget_sun:RENEWAL_FEE,max_fee_limit_sun:'7480000',max_target_sun:TARGET_TWICE,expires_at_ms:String((LEASE_END+100*86400)*1000),signature_scheme:SCHEME};
const AUTO={digest:AUTO_DIGEST,series_id:'my-auto-1',order_id:'my-order-1',state:'on',why:null,added_days:'1',times:AUTO_TIMES,left:AUTO_TIMES,payment_sun:DAY_PAID,fee_budget_sun:RENEWAL_FEE,reserved_sun:AUTO_HELD,at_ms:NOW,expires_at_ms:Number(SERIES.expires_at_ms)};
const RENEWED_ORDER={...GRANT,renewal_times:AUTO_TIMES,renewal_days:'1',renewal_fee_budget_sun:RENEWAL_FEE,renewal_max_target_sun:String(2n*BigInt(TERMS.max_target_sun)),renewal_expires_at_ms:String(TERMS.expires_at_ms+101*86400000)};
const WITHDRAWAL={request_id:'my-withdrawal-1',network_id:NET,pool:POOL,owner:OWNER,deposit:DEPOSIT,amount_sun:'5000000',ref_block_bytes:'f06d',ref_block_hash:'b10c'.repeat(4),timestamp_ms:NOW,expiration_ms:NOW+300000};
const action=()=>{
  const said={network_id:NET,pool:POOL,method:'cancel_order',request_id:'my-cancel-1',params:{id:'my-order-1'},
    authorization:{owner:OWNER,origin:site(),nonce:'action/'+'0d1e'.repeat(16),issued_at_ms:NOW,expires_at_ms:NOW+180000,signature:'',signature_scheme:SCHEME},signing_mode:'utf8',digest_hex:HEX32};
  return {...said,message:webActionSigningMessage(said)};
};
export const EXAMPLES={
  dashboard:{pool:POOL,network_id:NET,head:HEAD,solid:SOLID,energy:{available_energy:'8878793',delegated_energy_estimate:'1000000',total_energy_limit:'180000000000',total_energy_weight:'19000000000'},
    open_orders:3,minimum_price_sun_per_million_energy_day:'60000000',
    rental_terms:{recovery_seconds:'86400',min_lease_seconds:'86400',min_order_energy:'65000',min_part_energy:'32000',discount_amount_permille:'10',discount_full_amount_sun:'1000000000',discount_term_permille:'10',discount_full_term_seconds:'2592000',stake_headroom_permille:'10'},
    fill_cost:{first_cost_sun:'9700000',next_cost_sun:'6800000',first_fee_limit_sun:'10670000',next_fee_limit_sun:'7480000',network_fee_sun:'640000',release_cost_sun:'2180000',release_budget_sun:'2400000'},
    unstake_delay_days:'14',reward_policy:{reward_holders_permille:'300',reward_operator_permille:'700'},rewards:{contract:REWARDS,period_seconds:86400,accrued_all_sun:'120000000'},
    tep:{total_supply:'1000000000000000000000',total_assets_sun:'1050000000',nav:{numerator_sun:'1050000001',denominator_units:'1000000001000000000000',one_tep_sun:'1049999'},
          apy:{status:'available',percent:'14.20',growth_percent:'4.20',rental_percent:'10.00',window_ms:640800000},
          apy_days:[{date_ms:1797033600000,percent:'14.20',growth_percent:'4.20',rental_percent:'10.00'}]},sync:{state:'ready'}},
  get signIn() { return signIn(); },
  get action() { return action(); },
  info:{ok:true,result:{network_id:NET,pool:POOL,network:'nile',test_only:true,origin:'https://pool.example',rpc:'/api/v1/rpc',events:'/api/v1/events',docs:['/llms.txt','/llms-full.txt','/openapi.json'],max_bulk:50,max_request_bytes:32768,
    getters:['/api/v1/book','/api/v1/dashboard','/api/v1/describe','/api/v1/pool','/api/v1/resources']}},
  order:{grant:GRANT,payload:ORDER,signature_scheme:SCHEME,signing_mode:'utf8',receiver_defaulted:true,signing_message:orderSigningMessage(GRANT)},
  renewal:{grant:RENEWAL,digest:RENEWAL_DIGEST,signing_message:renewalSigningMessage(RENEWAL),signing_mode:'utf8',signature_scheme:SCHEME,new_end_ms:RENEWED.new_end_ms},
  auto:{grant:SERIES,digest:AUTO_DIGEST,signing_message:seriesSigningMessage(SERIES),signing_mode:'utf8',signature_scheme:SCHEME,reserved_sun:AUTO_HELD},
  withdrawal:{withdrawal:WITHDRAWAL,signature_scheme:SCHEME,signing_mode:'utf8',withdrawable_sun:String(BigInt(LEFT)-BigInt(TRANSFER_FEE)),network_fee_sun:TRANSFER_FEE,signing_message:withdrawalSigningMessage(WITHDRAWAL)},
};
/// The mint of the examples, whole: its id and its bytes are of what it says.
const MINT={txID:'bc1e2c1e586486d7c290d0b8c89509abd5677b24f9eeefb9f903cbfed53cb840',
  raw_data_hex:'0a02f06d2208b10cb10cb10cb10c40e0f4f4c2b1345ab301081f12ae010a31747970652e676f6f676c65617069732e636f6d2f70726f746f636f6c2e54726967676572536d617274436f6e747261637412790a1541a11cea11cea11cea11cea11cea11cea11cea11ce121541b0a7b0a7b0a7b0a7b0a7b0a7b0a7b0a7b0a7b0a71880ade2042244fb2f1ffb000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000017080a0f1c2b134900180c2d72f',
  raw_data:{contract:[{parameter:{value:{data:'fb2f1ffb'+'0'.repeat(127)+'1',owner_address:OWNER,contract_address:POOL,call_value:10000000},type_url:'type.googleapis.com/protocol.TriggerSmartContract'},type:'TriggerSmartContract'}],
    ref_block_bytes:'f06d',ref_block_hash:'b10c'.repeat(4),expiration:NOW+60000,fee_limit:100000000,timestamp:NOW}};
const OPERATION={id:'my-mint-1',owner:OWNER,kind:'mint',txid:MINT.txID,status:'submitted',block:null,indexed:false,solid:false,error:null};
const ORDER_VIEW={spec:{id:'my-order-1',owner:OWNER,receiver:OWNER,energy:100000,lease_seconds:86400,price_sun_per_million_energy_day:60000000,budget_sun:Number(TERMS.payment_budget_sun),fee_reserve_sun:Number(TERMS.fee_budget_sun),release_reserve_sun:Number(TERMS.release_budget_sun),expires_at_ms:TERMS.expires_at_ms},
  status:'active',remaining_energy:100000,remaining_budget_sun:Number(TERMS.payment_budget_sun),remaining_fee_sun:Number(TERMS.fee_budget_sun),created_at_ms:NOW+1000};
const CLAIM={txID:TX,raw_data_hex:'0a02f06d2208b10cb10cb10cb10c40…',raw_data:{expiration:NOW+60000,timestamp:NOW,'…':'…'}},CYCLE=POOL+'/'+TX+'/0';
/// The methods as data, for the files made for programs (tools/api-files.mjs).
export const METHODS={};
/// One method: what it is for, what it takes and gives. A parameter is [name, what it is, its kind]:
/// `text`, `amount`, `integer`, `boolean`, `address`, `hash`, `object` or `list`, with `?` where it may be left out.
function method(name,says,{session=true,open=null,signed=false,get=null,params=[],call={},id='q-1',answer,notes=[],after=[],more={}}) {
  METHODS[name]={says,session,open,signed,get,params,
    request:()=>({id,method:name,params:call,...(typeof more==='function'?more():more)}),answer:()=>({id,ok:true,result:typeof answer==='function'?answer():answer})};
  return [name,name,()=>[
    p((open||(session?'Needs a session.':'No session needed.'))+(signed?' Signed as an action: [how](#/wiki/api/sign-action).':'')+(get?' Also as `GET '+get+'`.':'')),
    ...notes.map(p),
    params.length?table(['Parameter','What it is'],params.map(([key,what])=>['`'+key+'`',what])):p('No parameters.'),
    code(json(METHODS[name].request()),'POST /api/v1/rpc'),
    code(json(METHODS[name].answer()),'Answer, shortened, values made up'),
    ...after.map(one=>typeof one==='string'?p(one):one)],says];
}
/// A whole program: sign in, put TRX into the pool, and learn what became of it, also when an
/// answer is lost, the session ends or the program is stopped on the way.
export const PROGRAM=origin=>`import {randomBytes, randomUUID} from 'node:crypto';
import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {TronWeb, utils} from 'tronweb';

const SITE = '${origin}';
const KEPT = 'mint.json';
// What it is to do: 10 TRX into the pool. And the call of the contract that does it.
const ACTION = {type: 'mint', assets_sun: '10000000', min_shares: '0', resource: 1};
const word = value => BigInt(value).toString(16).padStart(64, '0');
const CALL = TronWeb.sha3('mint(uint256,uint8)', false).slice(0, 8) + word(ACTION.min_shares) + word(ACTION.resource);
const tron = new TronWeb({fullHost: SITE, privateKey: process.env.WALLET_KEY});
const owner = TronWeb.address.toHex(tron.defaultAddress.base58).toLowerCase();
const pause = ms => new Promise(done => setTimeout(done, ms));
let token = null, at = null;

// One request, sent once. An error with \`refused\` is a plain no: nothing was done.
// Any other error leaves open whether it was.
async function send(path, body) {
  const headers = {'User-Agent': 'my-program/1.0'};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  let status = 0, answer = null;
  try {
    const got = await fetch(SITE + path, body ? {method: 'POST', headers, body: JSON.stringify(body)} : {headers});
    status = got.status;
    answer = await got.json();
  } catch { /* no answer, or not a whole one */ }
  if (status === 200 && answer?.ok === true && answer.result && (!body || answer.id === body.id)) return answer.result;
  const said = String(answer?.message || answer?.error || 'no answer');
  const error = new Error((body?.method || path) + ': ' + said);
  error.signedOut = status === 401 || ['web session not found', 'web session expired or revoked'].includes(answer?.error);
  error.refused = status === 200 ? answer?.ok === false && answer.kind === 'rejected' : status >= 400 && status < 500 && status !== 429;
  throw error;
}
const call = (method, params = {}, id = randomUUID()) => send('/api/v1/rpc', {id, method, params});

async function signIn() {
  const pool = await send('/api/v1');
  // Another pool knows nothing of what was begun with this one.
  at ??= {network_id: pool.network_id, pool: pool.pool};
  if (pool.network_id !== at.network_id || pool.pool !== at.pool)
    throw Object.assign(new Error('Another pool is served here than the one this was begun with. ' + KEPT + ' stays: look for its txid on the network.'), {refused: true});
  const {now_ms} = await call('get_time');
  const said = {owner, nonce: randomBytes(32).toString('hex'), issued_at_ms: now_ms, expires_at_ms: now_ms + 180000};
  const text = [
    'Sign in to Teptron',
    'Origin: ' + pool.origin,
    'Wallet: ' + owner,
    'Genesis: ' + pool.network_id,
    'Pool: ' + pool.pool,
    'Nonce: ' + said.nonce,
    'Issued at: ' + said.issued_at_ms,
    'Expires at: ' + said.expires_at_ms,
    'This signature only opens a website session. It does not authorize a transaction or an Energy order.',
  ].join('\\n');
  token = (await call('login', {...said, signature: await tron.trx.signMessageV2(text)})).session_token;
}

// A question or a preparation changes nothing: it is asked until it is answered,
// signing in anew when the session is over. An answer that does not \`fit\`, of something
// else or not whole, tells nothing: it is asked again.
async function ask(method, params, fit, id) {
  for (;;) {
    try {
      if (!token) await signIn();
      const got = await call(method, params, id);
      if (fit(got)) return got;
      console.log(method + ': not an answer to this');
    } catch (error) {
      if (error.signedOut) token = null;
      else if (error.refused) throw error;
      console.log(error.message);
    }
    await pause(3000);
  }
}

// Only this is signed: one call of the pool by this wallet, with these TRX and nothing
// beside them. And the bytes and the id are of what the transaction says.
function isAsked(tx) {
  const all = tx?.raw_data?.contract;
  if (typeof tx?.txID !== 'string' || !/^[0-9a-f]{64}$/.test(tx.txID) || tx.signature !== undefined
    || !Array.isArray(all) || all.length !== 1 || all[0]?.type !== 'TriggerSmartContract') return false;
  const said = all[0].parameter?.value ?? {};
  return Object.keys(said).length === 4 && said.owner_address === owner && said.contract_address === at.pool
    && said.call_value === Number(ACTION.assets_sun) && said.data === CALL && utils.transaction.txCheck(tx);
}
// The one step of a mint, if it is of the transaction \`txid\`.
const stepOf = (operation, txid) => {
  const steps = Array.isArray(operation?.steps) ? operation.steps.filter(step => step?.key === 'request') : [];
  return steps.length === 1 && steps[0].txid === txid ? steps[0] : null;
};

// 1. Begun before and not seen to its end? Then that one goes on, and nothing new is made.
let mint = existsSync(KEPT) ? JSON.parse(readFileSync(KEPT, 'utf8')) : null;
if (mint && mint.owner !== owner) throw new Error(KEPT + ' is of another wallet.');
if (mint) at = {network_id: mint.network_id, pool: mint.pool};
else {
  // 2. Prepare it. What is prepared otherwise is not signed.
  const operation_id = 'mint-' + randomUUID();
  const {transaction} = await ask('prepare_wallet', {action: ACTION},
    got => got.operation_id === operation_id && isAsked(got.transaction), operation_id);
  const signed = await tron.trx.sign(transaction);
  // 3. Keep its names first, then hand it in, once.
  mint = {...at, owner, operation_id, txid: transaction.txID};
  writeFileSync(KEPT, JSON.stringify(mint), {flag: 'wx'});
  try {
    await call('submit_wallet', {operation_id, transaction: signed}, operation_id + '-submit');
  } catch (error) {
    // Whatever was said, what became of it is asked below. It is never sent anew.
    console.log(error.message);
  }
}

// 4. Was it taken? While it is open it still may be: wait.
for (;;) {
  const {state} = await ask('get_wallet_submission', {operation_id: mint.operation_id}, got => got.operation_id === mint.operation_id
    && (got.state === 'open' || got.state === 'closed' || got.state === 'taken' && got.operation.id === mint.operation_id && got.operation.txid === mint.txid));
  if (state === 'taken') break;
  if (state === 'closed') {
    rmSync(KEPT);
    throw new Error('Not taken, and it will not be. Run this again to make a new one.');
  }
  await pause(3000);
}

// 5. Follow it to its end: done in a block that is final, or failed for good.
// A failure in a block that is not final yet may still be undone.
for (;;) {
  const {operation} = await ask('get_operation_list', {id: mint.txid},
    got => got.operation === null || got.operation.id === mint.txid && got.operation.type === 'mint' && got.operation.status && stepOf(got.operation, mint.txid));
  console.log(mint.txid, operation?.status ?? 'not listed yet');
  const step = stepOf(operation, mint.txid);
  if (operation?.status === 'success' && step?.state === 'solid') break;
  if (operation?.status === 'failed' && step?.state === 'failed' && step.final === true) break;
  await pause(3000);
}
rmSync(KEPT);
`;
/// The terms of an order out of the dashboard, as the form of the site reckons them.
export const ORDER_TERMS=`// What you choose.
const energy = 100000n, lease_seconds = 86400n;
const price = 60000000n;                            // SUN for a million Energy a day
const least = energy;                               // the smallest part: here, one delivery

// \`dashboard\` is the result of get_dashboard as it came: amounts are decimal texts in it.
if (!dashboard.fill_cost) throw new Error('The costs are not known yet. Ask again later.');
const whole = object => Object.fromEntries(Object.entries(object)
  .filter(([, value]) => /^[0-9]+$/.test(value)).map(([name, value]) => [name, BigInt(value)]));
const t = whole(dashboard.rental_terms), c = whole(dashboard.fill_cost), e = whole(dashboard.energy);

const min = (a, b) => a < b ? a : b;
const up = (a, b) => (a + b - 1n) / b;              // a / b, rounded up

const parts = energy / least;                       // at most 255
const pays = x => up(x * (lease_seconds + t.recovery_seconds) * price, 86400000000n);
const payment_budget_sun = pays(energy) + parts - 1n;

const max_fee_limit_sun = c.first_fee_limit_sun;
const later = min(c.next_fee_limit_sun, max_fee_limit_sun);
const fee_budget_sun = max_fee_limit_sun + (parts - 1n) * later + parts * c.network_fee_sun;
const release_budget_sun = c.release_budget_sun;     // held for the release, as the pool says it

const stake = up(energy * e.total_energy_weight, e.total_energy_limit);
const max_target_sun = (stake + up(stake * t.stake_headroom_permille, 1000n)) * 1000000n;
const expires_at_ms = dashboard.head.time + 30 * 86400000;   // a number; or sooner`;
const guide=[
  ['start','Where it is and how to begin',()=>[
    p('Everything a visitor does here a program can do too: read the pool, sign in with a wallet’s key, prepare an action, sign it, hand it in and follow it. The address is this site’s own.'),
    table(['Address','What it is'],[
      ['`GET /api/v1`','The network, the pool and the limits. Begin here.'],
      ...['get_dashboard','get_pool','get_resources','get_book','describe'].map(name=>['`GET /api/v1/'+name.replace('get_','')+'`','['+name+'](#/wiki/api/'+name+') without parameters']),
      ['`POST /api/v1/rpc`','Any method, or a list of them'],
      ['`POST /api/v1/events`','What changed, waited for']]),
    code('curl -s '+site()+'/api/v1','Request'),
    code(json(EXAMPLES.info),'Answer, values made up'),
    p('`test_only` is true on a test network: nothing there has a value.'),
    p('All of this in one text file: [llms-full.txt]('+site()+'/llms-full.txt). The same for tools, as OpenAPI: [openapi.json]('+site()+'/openapi.json).'),
    p('It is for programs, not for pages of other sites: a request with an `Origin` header is refused. Everything below is over HTTPS, JSON in UTF-8. Name your program in `User-Agent`: what stands in front of the site may refuse the name a library gives itself, with 403 and no JSON.')]],
  ['calls','A call and its answer',()=>[
    p('A call is a `POST` with `Content-Type: application/json` and a `Content-Length`. It has these three fields and no others, but for `authorization` where [an action is signed](#/wiki/api/sign-action).'),
    table(['Field','What it is'],[
      ['`id`','A name you give the request: 1 to 128 of `A–Z a–z 0–9 . _ : / -`'],
      ['`method`','One of the methods below'],
      ['`params`','An object, `{}` where there are none. Texts in it are plain ASCII without spaces']]),
    code("curl -s "+site()+"/api/v1/rpc \\\n  -H 'Content-Type: application/json' \\\n  -d '"+JSON.stringify({id:'q-1',method:'get_time',params:{}})+"'",'Request'),
    code(json({id:'q-1',ok:true,result:{now_ms:NOW}}),'Answer'),
    code(json({id:'q-1',ok:false,error:'insufficient unreserved deposit',kind:'rejected'}),'A refusal'),
    p('For whatever changes something the `id` matters: the same id with the same content is the same request, done once however often it is sent. The same id with other content is refused. Take a new id for each new action, and keep it.'),
    p('Up to 50 calls may go as one JSON list. The answers come as a list in the same order, each with its own `status`. `login` and `logout` go alone.')]],
  ['values','Amounts, addresses, time',()=>[
    list('TRX are given in SUN: 1 TRX = 1,000,000 SUN. TEP are given in units of 10⁻¹⁸.',
      'Amounts are whole numbers. Send them as decimal texts, `"10000000"`, and read them whether text or number: `get_resources`, `get_account`, `get_orders` and the answers to an order give JSON numbers. Never use floating point.',
      'Prices are SUN per million Energy per day: 60 SUN per 1 Energy per day is `"60000000"`.',
      'Addresses are 21 bytes in hex, small letters, beginning with `41`. The usual form that begins with `T` is the same bytes in Base58Check; it is not taken here.',
      'Times that end in `_ms` are milliseconds, and so is `time` of `head` and of `solid`; others are seconds. All are since 1970 in UTC.',
      '`head` is the last block an answer is made of; `solid` is the last block that cannot change any more.'),
    p('In the examples every address, id, hash and signature is made up. `'+OWNER+'` would be `'+tronAddress(OWNER)+'`.')]],
  ['sign-in','Sign in with a key',()=>{
    const said=signIn();
    return [
      p('Your own data and every action need a session. There is no password and nothing to register: the wallet signs a text.'),
      steps('Read `network_id`, `pool` and `origin` from `GET /api/v1`, and the time from [get_time](#/wiki/api/get_time).',
        'Make this text: nine lines joined by a line feed, none at the end. `Nonce` is 32 random bytes of your own, new each time. It may hold for three minutes at most.',
        'Sign it: TIP-191, what TronLink and TronWeb call `signMessageV2`.',
        'Send [login](#/wiki/api/login) and keep the `session_token`.',
        'Send the token with every later request, in the header `Authorization: Bearer …`.'),
      code(said.message,'Text to sign, values made up'),
      p('Without a library: the signature is secp256k1 over the Keccak-256 of the bytes `0x19`, `TRON Signed Message:`, a line feed, the length of the text in bytes as a decimal number, and the text. It is 65 bytes in hex, `r`, `s`, `v`, with `s` in the lower half and `v` 27 or 28.'),
      p('A text opens one session. A session lives on while you act and ends after a time without actions: `expires_at_ms` in [session_info](#/wiki/api/session_info) tells when. A wallet has at most 10; an eleventh closes the one unused the longest. When a method answers `session_required`, `web session expired or revoked` or `web session not found`, sign in again.'),
      p('The session lets you read and prepare. It moves nothing: every action has a signature of its own. Keep the token as you would a password.')];
  }],
  ['sign-transaction','Sign a transaction',()=>[
    p('For TEP, for the payment wallet and for rewards you sign a TRON transaction.'),
    steps('Ask for it: [prepare_wallet](#/wiki/api/prepare_wallet) or [prepare_reward_claim](#/wiki/api/prepare_reward_claim), under a new id. The transaction holds for a minute.',
      'Check it: `txID` is the SHA-256 of the bytes in `raw_data_hex`, and `raw_data` says what you asked for.',
      'Sign the 32 bytes of `txID` with secp256k1, 65 bytes in hex as for a text but with nothing put before it, and add `"signature": ["…"]` to the transaction. `trx.sign` of TronWeb does both.',
      'Hand it in: [submit_wallet](#/wiki/api/submit_wallet), under an id of its own.'),
    p('Preparing does nothing yet: what you do not sign never happens. A preparation that is over answers `This preparation is no longer available. Prepare the transaction again.` Then prepare under a new id.')]],
  ['sign-text','Sign an order, a renewal or a withdrawal',()=>[
    p('An Energy order, the renewal of a rental and a withdrawal from the payment wallet are signed as a text. You prepare, sign `signing_message` as at [sign-in](#/wiki/api/sign-in), and hand in the same terms with the signature.'),
    list('Energy order: [prepare_order](#/wiki/api/prepare_order), then [place_order](#/wiki/api/place_order).',
      'Renewal: [get_renewal](#/wiki/api/get_renewal), [prepare_renewal](#/wiki/api/prepare_renewal), then [place_renewal](#/wiki/api/place_renewal).',
      'Automatic renewals: with the order, or for a rental that runs [get_renewal](#/wiki/api/get_renewal), [prepare_auto_renewal](#/wiki/api/prepare_auto_renewal), then [place_auto_renewal](#/wiki/api/place_auto_renewal).',
      'Withdrawal: [prepare_deposit_withdrawal](#/wiki/api/prepare_deposit_withdrawal), then [submit_deposit_withdrawal](#/wiki/api/submit_deposit_withdrawal).'),
    p('Read the terms before you sign, and make the text from them yourself: after the opening lines each is `name: value`, in the order of the example.'),
    code(EXAMPLES.order.signing_message,'Text of an order, values made up'),
    code(orderSigningMessage(RENEWED_ORDER),'Text of an order with automatic renewals, values made up'),
    code(EXAMPLES.renewal.signing_message,'Text of a renewal, values made up'),
    code(EXAMPLES.auto.signing_message,'Text of automatic renewals, values made up'),
    code(EXAMPLES.withdrawal.signing_message,'Text of a withdrawal, values made up')]],
  ['sign-action','Sign a cancellation',()=>{
    const said=action();
    return [
      p('Cancelling an order, or switching its automatic renewals off, is signed as a text too, one that names the method, the id of the request and its parameters.'),
      steps('Send [prepare_web_action](#/wiki/api/prepare_web_action) with the method, the id you will use, and the parameters.',
        'Check that the text names them, and sign `message` as at [sign-in](#/wiki/api/sign-in). It holds for three minutes at most.',
        'Send the method itself with that very `id` and `params`, and beside them `authorization` as you got it, with your `signature` in it.'),
      code(said.message,'Text to sign, values made up'),
      code(json({id:said.request_id,method:said.method,params:said.params,authorization:{...said.authorization,signature:SIGNATURE}}),'Then the request itself')];
  }],
  ['outcome','Follow an action; when an answer is lost',()=>[
    p('An accepted action is not yet a finished one. It is sent to the network, comes into a block, and is final when that block is `solid`. Until then even a failure may be undone, when the network replaces the block.'),
    p('A connection may break before the answer. A read or a preparation is then sent again under the same id. For what was handed in, ask first what became of it.'),
    p('An unknown outcome is asked again, never sent anew. If the connection broke, the answer was no whole JSON object, or it has `"outcome_unknown": true`, any status of 500 and above or `"kind": "internal"`, the action may have been carried out. A new one under a new id may do it twice. So keep its id, and the `txID`, before you hand it in: a program that is started again then asks instead of beginning anew. Keep `network_id` and `pool` of `GET /api/v1` with them, and believe an answer only from that pool and only about that id: another pool would tell `closed` of an id it never saw.'),
    table(['You sent','Ask'],[
      ['`submit_wallet`','[get_wallet_submission](#/wiki/api/get_wallet_submission): only `taken` leads on to following it, only `closed` allows a new one'],
      ['`cancel_order`','[get_cancel_submission](#/wiki/api/get_cancel_submission)'],
      ['`place_order`','[get_order_history](#/wiki/api/get_order_history) with the order’s id, or send the very same request again: same id, same content'],
      ['`place_renewal`','[get_renewal](#/wiki/api/get_renewal) with `renewal_id`: `last` tells of it. Null: not taken, and once its `expires_at_ms` is past it will not be. Or send the very same request again'],
      ['`place_auto_renewal` `cancel_auto_renewal`','[get_renewal](#/wiki/api/get_renewal): `auto` tells what is on, by its `digest`; for an order still waiting, its `auto_renewal` in [get_portfolio](#/wiki/api/get_portfolio). Or send the very same request again'],
      ['`submit_deposit_withdrawal`','[get_operations](#/wiki/api/get_operations) for a record with its id, or send the very same request again'],
      ['A read, or anything that begins with `prepare_`','Nothing was done: ask again']]),
    p('Then follow it: [get_operation_list](#/wiki/api/get_operation_list) with the `txID` for one transaction, [get_portfolio](#/wiki/api/get_portfolio) for orders and the payment wallet, [get_tep_status](#/wiki/api/get_tep_status) for TEP. Or let [changes](#/wiki/api/changes) tell you when to read.')]],
  ['errors','Refusals and what to do',()=>[
    p('Most refusals come with status 200, `"ok": false`, a sentence in `error` and a `kind`.'),
    table(['Kind','What to do'],[
      ['`rejected`','Refused, nothing was done. `error` says why: correct it. Send the correction under a new id'],
      ['`unavailable`','Nothing was decided. Try again in a minute, under the same id. `syncing`: the service is catching up with the chain, wait'],
      ['`internal`','Something failed on the way: [ask what became of it](#/wiki/api/outcome) first']]),
    p('The others have a status of their own and a code in `error`.'),
    table(['Status and code','What to do'],[
      ['400 `invalid_rpc_request`','Not a call: a field too many or missing, an unknown method, a space or a letter beyond ASCII in a text, a bad `id`'],
      ['400 `invalid_rpc_bulk` `not_in_bulk`','A list of none or of more than 50; `login` or `logout` in a list'],
      ['400 `invalid_json` `incomplete_request` `invalid_events_request`','The body is not what the address takes. A key named twice is refused as well'],
      ['400 `query_not_supported`','Parameters go into `params`, not behind a `?`'],
      ['400 `invalid_authorization_header`','The header is `Bearer`, one space and the token, once'],
      ['400 `action_authorization_required` `invalid_action_authorization`','[Sign the action](#/wiki/api/sign-action) and send `authorization` whole'],
      ['401 `session_required`','[Sign in](#/wiki/api/sign-in)'],
      ['403 `browser_not_supported`','Send no `Origin` header'],
      ['404 `not_found`, 405 `method_not_allowed`','No such address, or not with this HTTP method'],
      ['411 `content_length_required`, 415 `json_required`','Send `Content-Length` and `Content-Type: application/json`. Chunked bodies are not taken'],
      ['413 `request_too_large`','More than 32,768 bytes: send fewer calls at once'],
      ['429 `too_many_event_waits`','Wait as long as `Retry-After` says'],
      ['502 `operator_outcome_unknown`','No answer in time. It may have been done: [ask first](#/wiki/api/outcome). A plain read: ask again'],
      ['503 `operator_unavailable` `events_unavailable`','Nothing was done. Try again in a minute']])]],
  ['changes','Wait for changes',()=>[
    p('Instead of asking again and again, ask once and wait. Needs a session.'),
    code("curl -s "+site()+"/api/v1/events \\\n  -H 'Content-Type: application/json' \\\n  -H 'Authorization: Bearer "+TOKEN+"' \\\n  -d '"+JSON.stringify({cursor:null})+"'",'Request, token made up'),
    code(json({cursor:'5eed'.repeat(22),events:[{topic:'account',at_ms:NOW}],more:false}),'Answer, values made up'),
    steps('Send `{"cursor": null}` the first time, then the `cursor` of the last answer.',
      'The answer comes as soon as something changed, else after about 25 seconds with no events. Give your client 40 seconds.',
      '`more`: there is more to tell, ask again at once.',
      '`"resync": true` in place of `events`: read everything you keep anew, then go on from this cursor.',
      'On 503 keep your cursor and come again after a pause.'),
    p('An event says that something changed, not what: read it with the methods of its topic. The answer is this object itself, without `ok` and `result`.'),
    table(['Topic','Read'],[
      ['`market`','`get_book`, `get_completed_book`'],
      ['`pool`','`get_pool`, `get_dashboard`'],
      ['`account`','`get_portfolio`, `get_tep_status`, `get_active_delegations`, `get_operation_list`'],
      ['`sync`','`describe`: whether the service keeps up with the chain']]),
    p('Pass over a topic you do not know. New blocks, growing rewards and Energy that recovers are not told: read them when you need them.')]],
  ['limits','Limits',()=>[
    list('A request: 32,768 bytes, up to 50 calls, 16 levels of nesting.',
      'Waiting for changes: 2 requests at a time for a session.',
      'Sessions: 10 for a wallet.',
      'Prepared transactions not handed in: 8 for a wallet.',
      'An answer is not kept anywhere on its way: `Cache-Control: no-store`. Each request is a connection of its own.',
      'Lists come in pages. `limit` sets the size; what to send for the next page is in the answer.')]],
  ['program','A whole program',()=>[
    p('Node.js 18 or newer and [TronWeb](https://tronweb.network) 6. It signs in, puts 10 TRX into the pool and follows them to the end. The key is taken from the environment and never sent. The names of the transaction are kept in `mint.json` before it is handed in: stopped on the way and run again, the program goes on with that one and makes no second.'),
    code(PROGRAM(site()),'JavaScript')]],
];
const PAGE=[['limit','Rows on a page','integer?'],['cursor','`next_cursor` of the page before','text?']];
const VIEW=['view','`solid`: only what is final. `latest`: up to the last block','text?'];
const publicReads=[
  method('get_time','The clock to sign by',{session:false,answer:{now_ms:NOW}}),
  method('get_dashboard','The pool at a glance',{session:false,get:'/api/v1/dashboard',
    answer:()=>EXAMPLES.dashboard,
    after:['`energy` is what the pool can rent out and the network’s rate of Energy to stake. `rental_terms` and `fill_cost` are what [an order](#/wiki/api/prepare_order) is reckoned from; `fill_cost` is null while the costs are not known. In it `release_cost_sun` is what the release of a rental that is over is expected to cost, and `release_budget_sun` what an order holds for it. `tep.nav` is the rate of TEP: `numerator_sun` for `denominator_units`, rounded down. Voting rewards the pool has not collected yet are not in it; [the contract](#/wiki/contract/read) counts them. `exit_schedule` and `release_schedule` tell when stake comes free.',
      '`…_permille` is a share in thousandths. The yield, `tep.apy`, is an estimate for a year, without compounding: `growth_percent` from the growth of the rate of TEP, `rental_percent` from the rental rewards, `percent` both together, by the last seven days. Until there is a day of history `status` is `insufficient_history` and the percents are null.',
          '`tep.apy_days` is the same by UTC date, from seven days back to seven ahead. The days ahead are what is expected: the rewards already scheduled and the growth of the last day. A day that cannot be told is left out.']}),
  method('get_pool','The contract’s own state',{session:false,get:'/api/v1/pool',
    answer:{head:HEAD,solid:SOLID,revision:7,state:{pool:POOL,totalSupply:'1000000000000000000000',accountedLiquid:'0',nonLiquid:'1050000000',inFlight:'0',totalReserved:'0',readyLiabilities:'0',nextUnstakeAt:'0',openEpoch:'0'},sync:{state:'ready'}},
    after:['The fields of `state` are named as [in the contract](#/wiki/contract/read).']}),
  method('get_resources','The pool’s stake in the network',{session:false,get:'/api/v1/resources',
    answer:{EnergyLimit:9950000,EnergyUsed:120000,total_energy_limit:180000000000,total_energy_weight:19000000000,available_energy:8878793,available_stake_sun:937206666666,free_stake_sun:[0,950000000000],used_stake_sun:12793333334,unstake_needed_sun:0,exit_window_blocks:20,head:HEAD},
    after:['Numbers here are JSON numbers. `free_stake_sun` is for Bandwidth, then Energy. `available_stake_sun` is less: without `used_stake_sun`, whose Energy was used and recovers within a day, and without what exits need.']}),
  method('get_book','Orders that wait for Energy',{session:false,get:'/api/v1/book',params:[['limit','1 to 50, else 20','integer?'],['after','`next` of the page before','text?']],call:{limit:20},
    answer:{schema:1,total:1,limit:20,next:null,rows:[{energy:'100000',lease_seconds:'86400',price_sun_per_million_energy_day:'60000000',expires_at_ms:TERMS.expires_at_ms,confirming:false}]},
    after:['The highest price comes first, orders of one price by their ids. That is not who is served first among them: there the one placed earlier is, if the free stake is enough for it. Whose an order is, is not told. `confirming`: a delivery of it is on its way. On `invalid_cursor` begin again from the first page.']}),
  method('get_completed_book','Orders that are over',{session:false,params:[['limit','1 to 50, else 20','integer?'],['after','`next` of the page before','text?']],call:{limit:20},
    answer:{schema:1,total:41,limit:20,next:'22',rows:[{energy:'100000',lease_seconds:'86400',price_sun_per_million_energy_day:'60000000',expires_at_ms:TERMS.expires_at_ms}]}}),
  method('get_active_delegations','Energy that is rented out now',{session:false,open:'No session needed where `account` is named. Without it, the wallet of the session is meant.',
    params:[['account','Whose: an address','address?'],['role','`receiver` who has the Energy, `owner` who ordered it, `deposit` the payment wallet it was paid from, or `any`','text?'],VIEW,['include_expired','`false` leaves out what is over but not taken back yet','boolean?'],['from_expiry, to_expiry','Seconds: ends between these','integer?'],['order','`asc` or `desc`, by the end','text?'],...PAGE],
    call:{account:OWNER,role:'receiver',view:'latest',limit:100},
    answer:{schema:1,pool:POOL,rows:[{order:ORDER,receiver:OWNER,resource:1,amount_sun:'10556000000',expiry:1800086400,cycle_id:CYCLE,paid_parts:1,payment_sun:PAID,status:'leased'}],next_cursor:null,head:HEAD,solid:SOLID},
    after:['`amount_sun` is the stake delegated; `resource` 1 is Energy. `order` is the order’s name in the contract, and is not the `id` you gave it.']}),
  method('get_active_delegation_parts','The deliveries behind one of them',{session:false,params:[['order_id','`order` of the row, 64 hex','hash'],['cycle_id','`cycle_id` of the row, as it came','text'],VIEW,['order','`asc` or `desc`','text?'],...PAGE],
    call:{order_id:ORDER,cycle_id:CYCLE},answer:{rows:[{sequence:1,event:'lease_set',txid:TX,time_ms:NOW-86400000,delta_sun:'10556000000',payment_sun:PAID,effective_expiry:1800086400,status:'leased'}],next_cursor:null},
    after:['`inactive_lease`: it is over. `cursor_invalidated`: begin again from the first page.']}),
  method('get_delegation_history','Every delivery and every end of one',{session:false,open:'No session needed where `account` is named. Without it, the wallet of the session is meant.',
    params:[['account','Whose: an address','address?'],['role','`receiver`, `owner`, `deposit` or `any`','text?'],VIEW,['from_time_ms, to_time_ms','Between these times','integer?'],['order','`desc`, the newest first, or `asc`','text?'],['limit','1 to 1000, else 100','integer?'],PAGE[1]],
    call:{account:OWNER,role:'receiver',limit:100},
    answer:{schema:1,pool:POOL,rows:[{event:'lease_set',order:ORDER,txid:TX,block_height:49990000,time_ms:NOW-86400000,receiver:OWNER,resource:1,amount_sun:'10556000000',delta_sun:'10556000000',expiry:1800086400,owner:OWNER,payment_sun:PAID}],next_cursor:null,head:HEAD,solid:SOLID},
    after:['`event` is `lease_set` or `lease_ended`. `delta_sun` is how much stake came or went with it.']}),
  method('describe','Whether the service is in step',{session:false,get:'/api/v1/describe',answer:{network_id:NET,pool:POOL,sync:{state:'ready',head_time_ms:NOW-2000,allowed_ms:30000}},
    after:['While `sync.state` is `syncing` reads may be behind the chain and actions are refused. `allowed_ms` is how old the last block may be. Do not build on the other fields.']}),
];
const account=[
  method('login','Open a session',{session:false,params:[['owner','The wallet’s address','address'],['nonce','32 random bytes, 64 hex','hash'],['issued_at_ms, expires_at_ms','The times in the text, as numbers','integer'],['signature','Of [the text](#/wiki/api/sign-in), hex','text']],
    call:{owner:OWNER,nonce:'7e57'.repeat(16),issued_at_ms:NOW,expires_at_ms:NOW+180000,signature:SIGNATURE},answer:{session_token:TOKEN,owner:OWNER,expires_at_ms:NOW+86400000},
    after:['The token is given in this answer only. `sign-in already used: sign again`: make a new text.']}),
  method('session_info','Whose the session is and until when',{answer:{authenticated:true,owner:OWNER,expires_at_ms:NOW+86400000}}),
  method('logout','Close the session',{answer:{authenticated:false}}),
  method('get_portfolio','Your orders, payment wallet and actions under way',{params:[['named','Orders and operations to tell of whatever became of them: `{"orders": [id…], "operations": [id…]}`, up to 20 of each','object?']],
    answer:{owner:OWNER,head:HEAD,solid:SOLID,account:{owner:OWNER,balance:'9523809523809523809',related_deposit:DEPOSIT,deposits:{[DEPOSIT]:{balanceSun:BALANCE,reserved_sun:HELD,release_reserved_sun:TERMS.release_budget_sun,renewal_reserved_sun:'0',withdrawing_sun:'0',available_sun:LEFT}},
      deposit_energy:{energy_limit:'0',energy_used:'0',delegated_stake_sun:'0',free_stake_sun:'0',withdrawal_fee_sun:TRANSFER_FEE,source:'live_node'}},wallet:{trx_balance_sun:'900000000',energy_limit:'0',energy_used:'0',source:'live_node'},
      orders:[{id:'my-order-1',status:'active',energy:'100000',remaining_energy:'100000',remaining_budget_sun:TERMS.payment_budget_sun,remaining_fee_sun:TERMS.fee_budget_sun,release_reserve_sun:TERMS.release_budget_sun,paid_sun:'0',fills_used:0,max_fills:1,auto_renewal:null,expires_at_ms:TERMS.expires_at_ms}],orders_next:null,operations:[]},
    after:['`account.balance` is TEP. `related_deposit` is your payment wallet; `available_sun` in it is what is not held, `release_reserved_sun` the part of `reserved_sun` held for releases: of orders that wait and of rentals that run. `release_reserve_sun` of an order is its own part of that, until something of it is delivered. `renewal_reserved_sun` is the part held for automatic renewals not begun, and `auto_renewal` of an order tells of its own, as `auto` in [get_renewal](#/wiki/api/get_renewal). `orders` are the open ones, up to 50: for more, [get_orders](#/wiki/api/get_orders).']}),
  method('get_tep_status','Your TEP, exits and rewards',{
    answer:{owner:OWNER,head:HEAD,balance:'9523809523809523809',estimated_value_sun:'9999999',exit_tickets:[{id:'12',assets_sun:'5000000',stage:'unstaking',can_cancel:false,can_withdraw:false}],rewards:{contract:REWARDS,accrued_sun:'340000',taken_sun:'0',available_sun:'340000',excluded:false}},
    after:['An exit goes through the stages `waiting_resource`, `unstaking`, `ready`. `rewards.available_sun` can be taken now.']}),
  method('get_operation_list','What you have done, and how it goes',{params:[['id','One operation, by its name, with its history','text?'],['types','`mint` `redeem` `deposit` `withdraw` `energy` `rewards` `rent` `renew` `release`: some of these','list?'],['statuses','`pending` `success` `failed` `cancelled`: some of these','list?'],['sort','`started` or `ended`','text?'],['limit','1 to 100, else 50','integer?'],['after','`next` of the page before','object?']],
    call:{limit:50},
    answer:{schema:1,scope:'mine',total:3,limit:50,next:null,rows:[{id:MINT.txID,type:'mint',owner:OWNER,started_at_ms:NOW,status:'pending',summary:{assets_sun:'10000000',shares:null},steps:[{key:'request',label:'TRX contribution',state:'pending',at_ms:NOW,txid:MINT.txID,block:null,error:null}]},
      {id:TX,type:'release',owner:OWNER,started_at_ms:NOW-600000,status:'success',summary:{order:ORDER,fee_sun:'1870000'},steps:[{key:'transfer',label:'Release of the rental',state:'solid',at_ms:NOW-597000,txid:TX,block:49999800,error:null}]},
      {id:'4e3ed'.repeat(12)+'4e3e',type:'renew',owner:OWNER,started_at_ms:NOW-900000,status:'success',summary:{automatic:false,order:ORDER,digest:RENEWAL_DIGEST,lease:LEASE,energy:RENEWAL.energy,receiver:OWNER,added_days:RENEWAL.added_days,payment_sun:RENEWAL.payment_sun,fee_budget_sun:RENEWAL_FEE,fee_sun:'6910000',ends_at_ms:RENEWED.ends_at_ms,new_end_ms:RENEWED.new_end_ms},
        steps:[{key:'transfer',label:'Renewal of the rental',state:'solid',at_ms:NOW-897000,txid:'4e3ed'.repeat(12)+'4e3e',block:49999700,error:null}]}]},
    after:['An operation is named by its first transaction, the `txID` you signed. The payout or the cancellation of an exit is a step of that exit. A rental is named by the `payload` of [prepare_order](#/wiki/api/prepare_order). A `release` is the transaction from your payment wallet that gives the Energy of a rental back when it is over; `summary.order` in it names the rental, `summary.fee_sun` is the network fee it took from the wallet, also when it failed: `"0"` where it never got into a block, null while it is in none yet. A `renew` is the transaction from your payment wallet that moved the end of a rental: `added_days`, what was paid, the network fee and the end before and after it; `automatic` where the rental was renewed by itself.','With `id` the answer has `operation`, its history with it; null means that there is none, or none yet. An operation is `pending` until its last block is final. Only `failed` is told at once: while a step of it has `"final": false` the network may still undo the failure and the operation may succeed, so go on asking.']}),
  method('get_order_history','What happened to an order',{params:[['id','The order','text']],call:{id:'my-order-1'},
    answer:{order_id:'my-order-1',status:'active',terminal:false,events:[{id:'book:41',at_ms:String(NOW+1000),stage:'admission',status:'active',message:'Order accepted; reserved '+trx(BigInt(TERMS.payment_budget_sun)+BigInt(TERMS.fee_budget_sun)+BigInt(TERMS.release_budget_sun))+' — '+trx(TERMS.payment_budget_sun)+' for Energy, '+trx(TERMS.fee_budget_sun)+' for network fees and '+trx(TERMS.release_budget_sun)+' for the release after the rental.',error:null,txid:null,block_number:null,solid:false}]}}),
  method('get_orders','All your orders',{params:[['open_only','`true`: only those still open','boolean?'],['limit','1 to 100, else 50','integer?'],['after','`spec.id` of the last order you have','text?']],call:{open_only:true,limit:50},answer:[ORDER_VIEW],
    after:['The `result` is the list itself, not an object. The orders come in the order of their ids; a page that is full may have a next one. `status`: `active`; `filled`, `cancelled`, `expired`, `aborted` are the ends; `reconciliation` while a delivery is being made sure of. Amounts here are JSON numbers.']}),
  method('get_operations','The records of your transactions',{params:[['limit','1 to 100, else 50','integer?'],['before','`next_before` of the page before','integer?']],call:{limit:50},answer:{operations:[OPERATION],next_before:null},
    after:['`status` goes `submitted`, `included` in a block, `solid`. `rejected` and `expired` are ends too, and `failed` is one once `solid` is true: before that its block may be replaced. `unknown` and `reorged` are no ends: it is still followed.']}),
  method('get_account','Your TEP and payment wallet, short',{answer:{owner:OWNER,balance:'9523809523809523809',exit_tickets:{},deposits:{[DEPOSIT]:{balanceSun:BALANCE,reserved_sun:Number(HELD),release_reserved_sun:Number(TERMS.release_budget_sun),renewal_reserved_sun:0,available_sun:Number(LEFT)}}},after:['[get_portfolio](#/wiki/api/get_portfolio) tells the same and more.']}),
  method('get_events','What was noted of your orders',{params:[['after','`sequence` of the last one you have','integer?']],call:{after:0},answer:{events:[{sequence:41,kind:'order',data:ORDER_VIEW}]},
    after:['For new programs [changes](#/wiki/api/changes) serves better.']}),
];
const tep=[
  method('prepare_wallet','Get a transaction to sign',{params:[['action','What it is to do, one of the table below','object']],id:'my-mint-1',call:{action:{type:'mint',assets_sun:'10000000',min_shares:'0',resource:1}},
    answer:{operation_id:'my-mint-1',transaction:MINT,operation:{...OPERATION,status:'awaiting_signature'}},
    after:[table(['Action','What it does'],[
      ['`{"type":"mint","assets_sun","min_shares","resource":1}`','TRX into the pool for TEP, from 1 TRX. Fewer TEP than `min_shares` and it fails; `"0"` sets no bound'],
      ['`{"type":"unmint","shares","min_assets_sun"}`','Ask for the TRX behind TEP: an exit begins'],
      ['`{"type":"cancel_unmint","id","min_shares"}`','Turn an exit back, while `can_cancel` is true'],
      ['`{"type":"withdraw","id","assets_sun"}`','Take the TRX of an exit that is `ready`'],
      ['`{"type":"deposit","amount_sun"}`','TRX to your payment wallet: a plain transfer to its address, no call of the contract'],
      ['`{"type":"delegate_energy","amount_sun"}`','Lend the payment wallet Energy of your own stake, for its network fees'],
      ['`{"type":"undelegate_energy","amount_sun"}`','Take it back']]),
    'Keep the `id` of this request: it is the `operation_id`. Asked again under it, the same transaction comes. `"transaction": null` means the operation is done already. Then [sign and hand in](#/wiki/api/sign-transaction).']}),
  method('submit_wallet','Hand in the signed transaction',{params:[['operation_id','From the preparation','text'],['transaction','The transaction with `signature`','object']],id:'my-mint-1-submit',
    call:{operation_id:'my-mint-1',transaction:{...MINT,signature:[SIGNATURE]}},answer:OPERATION,
    after:['The same signed transaction handed in twice is sent once.']}),
  method('get_wallet_submission','Whether it was taken',{params:[['operation_id','From the preparation','text']],call:{operation_id:'my-mint-1'},answer:{operation_id:'my-mint-1',state:'taken',operation:OPERATION},
    after:[table(['State','What it means'],[['`taken`','It is on its way or done: `operation` tells'],['`open`','Not taken yet, and still may be: ask again'],['`closed`','Not taken, and will not be: you may prepare anew']])]}),
  method('prepare_reward_claim','Get your rewards',{params:[['amount_sun','How much; left out, all there is','amount?']],id:'my-claim-1',call:{},
    answer:{operation_id:'my-claim-1',transaction:CLAIM,claim:{rewards:REWARDS,holder:OWNER,accrued_sun:'340000',taken_sun:'0',available_sun:'340000',amount_sun:'340000'}},
    after:['Then as any [transaction](#/wiki/api/sign-transaction). `Another claim is in progress. Please wait until it is final.`: one at a time. `Nothing is available to claim.`: nothing has been counted to you since the last.']}),
];
const rent=[
  method('prepare_order','Get the terms of an order to sign',{params:[
      ['energy','How much','amount'],['lease_seconds','For how long, up to 30 days; the rental may be [renewed](#/wiki/api/get_renewal) while it runs','amount'],['price_sun_per_million_energy_day','Your price','amount'],['payment_budget_sun','The most the Energy may cost: at least its price and one SUN for each part after the first','amount'],['fee_budget_sun','The most the network fees may cost','amount'],
      ['max_fee_limit_sun','The most one delivery may burn for Energy','amount'],['max_target_sun','The most stake of the pool the order may take','amount'],['min_part_energy','The least that may be delivered at once; as much as `energy` for one delivery','amount'],
      ['discount_amount_permille','`rental_terms.discount_amount_permille` of the dashboard','amount'],['discount_full_amount_sun','`rental_terms.discount_full_amount_sun` of the dashboard','amount'],['discount_term_permille','`rental_terms.discount_term_permille` of the dashboard','amount'],['discount_full_term_seconds','`rental_terms.discount_full_term_seconds` of the dashboard','amount'],
      ['release_budget_sun','What is held for the release of the rental: exactly `fill_cost.release_budget_sun` of the dashboard. While `fill_cost` is null no order is taken','amount'],['expires_at_ms','Until when the order waits, up to 30 days; a number','integer'],['signature_scheme','`'+SCHEME+'`','text'],
      ['receiver','Who gets the Energy; left out, you. With the address of your payment wallet its next deliveries burn less TRX','address?'],['replaces','An open order of yours this one takes the place of','text?'],
      ['renewal_times','How many times the rental is renewed by itself; left out, never','amount?'],['renewal_days','How many whole days each of these adds, 1 to 30, and all together 90 at most; with `renewal_times` only','amount?']],
    id:'my-order-1',call:{signature_scheme:SCHEME,...TERMS},answer:()=>EXAMPLES.order,
    after:['The TRX are taken from your payment wallet: top it up first, by [prepare_wallet](#/wiki/api/prepare_wallet) with `deposit`. The order holds `payment_budget_sun`, `fee_budget_sun` and `release_budget_sun` there.',
      'When the rental is over, one transaction from your payment wallet gives the Energy back to the pool. `release_budget_sun` is held for it until then, also after the order has ended. Its fee is taken from that and the rest is free again. If the transaction fails, for example because somebody else released the rental first, its fee, never more than is held, is still paid by you; nothing more is taken from you for the release. An order that ends with nothing delivered frees the amount at once.',
      'Reckon the terms from [get_dashboard](#/wiki/api/get_dashboard), in whole numbers of any size. You choose `energy`, `lease_seconds`, `price` in SUN for a million Energy a day, and `least`, the smallest part: `energy` for one delivery, and never under the smaller of `rental_terms.min_part_energy` and `energy`. While `fill_cost` is null the costs are not known: wait and read the dashboard again.',
      code(ORDER_TERMS,'The terms, in JavaScript with BigInt'),
      'Each delivery pays its price less the discount of `rental_terms`: `discount_amount_permille` thousandths of it, evenly less where the price is under `discount_full_amount_sun`, and `discount_term_permille` thousandths, evenly less where the time left is under `discount_full_term_seconds`; added, and rounded down.',
      'What the payment and the network fees did not take is free again when the order ends. If the network’s prices rise above what you signed, the order waits.',
      'With `replaces` the answer’s `order_id` is your id with an ending: use it as it is, and name the same order in [place_order](#/wiki/api/place_order). Refused as under the minimum of the pool, or as `insufficient unreserved deposit`: nothing was placed.',
      'With `renewal_times` and `renewal_days` the rental is renewed by itself. Such an order is delivered whole: `min_part_energy` is its `energy`. The `grant` then has five fields more, and [its text](#/wiki/api/sign-text) other opening lines. `renewal_fee_budget_sun` is the most the network fee of one renewal may be, now `next_fee_limit_sun` and `network_fee_sun` of `fill_cost`; a renewal pays what [place_auto_renewal](#/wiki/api/place_auto_renewal) says. The payment wallet must have both free for every renewal, beside the order: they are held with it.']}),
  method('place_order','Place the signed order',{params:[['grant','The terms as you got them','object'],['grant_authorization','Your signature of `signing_message`','text'],['replaces','As in the preparation','text?']],id:'my-order-1-place',
    call:{grant:GRANT,grant_authorization:SIGNATURE},answer:ORDER_VIEW,
    after:['The order waits in the book and is delivered as the pool has free stake. Delivered in parts, they all end with the first, and what has not come by the middle of the period is given up. Follow it by [get_portfolio](#/wiki/api/get_portfolio). Amounts here are JSON numbers.']}),
  method('get_renewal','Whether a rental can be renewed, and what became of a renewal',{params:[['lease','The rental: `order` of its row in [get_active_delegations](#/wiki/api/get_active_delegations)','hash'],['renewal_id','The `id` of a preparation: tell of that renewal; left out, of the last one','text?']],call:{lease:LEASE},
answer:{schema:1,renewable:true,reason:null,last:null,energy:RENEWAL.energy,receiver:OWNER,ends_at_ms:RENEWED.ends_at_ms,most_days:'30',price_sun_per_million_energy_day:RENEWAL.price_sun_per_million_energy_day,minimum_price_sun_per_million_energy_day:'60000000',added_stake_sun:'0',max_fee_limit_sun:RENEWAL.max_fee_limit_sun,fee_budget_sun:RENEWAL_FEE,deposit:DEPOSIT,
  auto:null,auto_offer:{rental:ORDER,energy:TERMS.energy,receiver:OWNER,deposit:DEPOSIT,ends_at_ms:RENEWED.ends_at_ms,added_days:'1',most_times:'90',price_sun_per_million_energy_day:TERMS.price_sun_per_million_energy_day,payment_sun:DAY_PAID,fee_budget_sun:RENEWAL_FEE}},
after:['Whoever pays for a running rental may move its end by whole days, at any time and again and again, to at most 31 days from now: `most_days` tells by how many now. The Energy and its receiver stay. A rental you do not pay for is refused: `This account pays for no such rental.`',
  'Where it cannot be renewed now the answer is `"renewable": false` with the `reason`, a sentence, and `last`. `price_sun_per_million_energy_day` is the price of the order; you may name another, not under the minimum. `fee_budget_sun` is the most the network fee may take.',
  '`last` is the last renewal of this rental, or the one named, as [place_renewal](#/wiki/api/place_renewal) answers; null where there is none. One of yours named by its `renewal_id` is told of also when the rental is over.',
  '`auto` is the last automatic renewal of this rental as [place_auto_renewal](#/wiki/api/place_auto_renewal) answers, on or over. `auto_offer` is what may be switched on: `added_days` are those of the order and `most_times` goes with them, `payment_sun` is what one renewal pays. `rental` is the order it is for: `grant.rental` must be the same before you sign. Null where nothing may, as for a rental of an older order: it is renewed by hand only.']}),
  method('prepare_renewal','Get the terms of a renewal to sign',{params:[['lease','The rental, as in get_renewal','hash'],['added_days','How many whole days more, 1 to `most_days`','amount'],['price_sun_per_million_energy_day','Your price','amount']],id:'my-renewal-1',
call:{lease:LEASE,added_days:RENEWAL.added_days,price_sun_per_million_energy_day:RENEWAL.price_sun_per_million_energy_day},answer:()=>EXAMPLES.renewal,
after:['Keep the `id` of this request: it is the `renewal_id`. Nothing is held or written yet. All numbers in `grant` are decimal texts. Sign `signing_message` within five minutes.',
  '`payment_sun` is `energy` × `added_days` × the price / 1,000,000, rounded up, less the discount of `rental_terms` for that payment and `added_days` × 86,400 seconds, reckoned as for [an order](#/wiki/api/prepare_order). The recovery time is not charged: no new Energy is delivered. The payment wallet must have `payment_sun` and `fee_budget_sun` free.']}),
  method('place_renewal','Hand in the signed renewal',{params:[['grant','The terms as you got them','object'],['grant_authorization','Your signature of `signing_message`','text']],id:'my-renewal-1-place',
call:{grant:RENEWAL,grant_authorization:SIGNATURE},answer:RENEWED,
after:['One signature is one try. The very same request sent again gives the same renewal, whatever became of it; after a failure sign a new one. It does not wait in a book: what cannot be done now is refused, and nothing is paid.',
  'With `"kind": "unavailable"` nothing was decided: near the end of a price period of the network it is so for a minute or two. Send the very same request again every 10 seconds while it has at least 65 seconds left until `expires_at_ms`.',
  table(['State','What it means'],[['`asked` `sent`','On its way'],['`paid` `reverted`','In a block that may still be replaced: no outcome yet'],['`done`','Final: the rental runs until `new_end_ms`'],['`failed`','Final: nothing was paid for the days, but the network fee, `fee_sun`, was spent'],['`dropped`','It never got into a block: nothing was spent. `why` is `not_included`, `refused` or `not_signed`']]),
  'Follow it by [get_renewal](#/wiki/api/get_renewal) with its `renewal_id`.']}),
  method('prepare_auto_renewal','Get the terms of automatic renewals to sign',{params:[['lease','The rental, as in get_renewal','hash'],['added_days','How many whole days each renewal adds, 1 to 30','amount'],['times','How many renewals; `added_days` × `times` is 90 at most','amount'],['price_sun_per_million_energy_day','Your price, the same for all of them','amount']],id:'my-auto-1',
call:{lease:LEASE,added_days:SERIES.added_days,times:SERIES.times,price_sun_per_million_energy_day:SERIES.price_sun_per_million_energy_day},answer:()=>EXAMPLES.auto,
after:['For a rental that runs; a new order may bring its own, by `renewal_times` in [prepare_order](#/wiki/api/prepare_order). Nothing is held or written yet. `replaces` in `grant` is the `digest` of the automatic renewal that is on and ends with this one, or `none`.',
  '`payment_sun` is what one renewal pays, reckoned as for [prepare_renewal](#/wiki/api/prepare_renewal). `reserved_sun` is what will be held: `payment_sun` and `fee_budget_sun`, `times` times. It must be free in the payment wallet, with what the one replaced holds.']}),
  method('place_auto_renewal','Switch automatic renewals on',{params:[['grant','The terms as you got them','object'],['grant_authorization','Your signature of `signing_message`','text']],id:'my-auto-1-place',
call:{grant:SERIES,grant_authorization:SIGNATURE},answer:AUTO,
after:['From an hour before the end of the rental the next renewal is paid from what is held, and the end moves by `added_days`: `left` and `reserved_sun` go down by one. The Energy stays without a break.',
  '`state` is `on` or `over`, and `why` says how it ended. The rest of the money is free then.',
  table(['Why','What it means'],[['`done`','Every renewal was made'],['`cancelled` `replaced`','You switched it off, or another on'],['`not_delivered`','The order ended with nothing delivered'],['`failed`','A renewal failed: its network fee is spent, and no other is made'],['`ended_outside`','Somebody else ended the rental after its time'],
    ['`no_stake` `fee` `deposit`','At the end the pool had no stake for it, the network fee was above what you signed, or the payment wallet was short'],['`refused` `not_prepared` `late` `expired` `operator_changed`','The renewal could not be made in time']]),
  'Each renewal stands in [get_operation_list](#/wiki/api/get_operation_list) as a `renew` with `"automatic": true`. The very same request sent again switches nothing on: it tells what became of the first. While a renewal is on its way another may take the place of what is on: that one still goes to its outcome. If it ends as `failed` or `refused`, what has taken its place is over too: no other renewal is made.']}),
  method('cancel_auto_renewal','Switch them off',{signed:true,params:[['digest','`digest` of the automatic renewal, from get_renewal, of your order in get_portfolio, or from its `actions` in get_operation_list','hash']],id:'my-auto-off-1',call:{digest:AUTO_DIGEST},more:()=>({authorization:{...action().authorization,nonce:'action/'+'0ff0'.repeat(16),signature:SIGNATURE}}),answer:{...AUTO,state:'over',why:'cancelled',reserved_sun:'0'},
after:['Signed [as a cancellation is](#/wiki/api/sign-action). It is about the renewals of this `digest` only: `why` other than `cancelled` says that they had ended otherwise before, and after `replaced` others are on, to be switched off by their own `digest`. What is held for the renewals not begun is free again. A renewal already on its way goes on to its outcome. The rental runs to its end.']}),
  method('cancel_order','Cancel what is not delivered',{signed:true,params:[['id','The order','text']],id:'my-cancel-1',call:{id:'my-order-1'},more:()=>({authorization:{...action().authorization,signature:SIGNATURE}}),answer:{...ORDER_VIEW,status:'cancelled'},
    after:['What was delivered stays until its end, and so does what is held for its release. A delivery already on its way may still arrive, or expire; until that is known what it holds stays reserved, and the status is `active` with `cancel_requested`, or `reconciliation`. `replaced_by` names the order that took the place of this one.']}),
  method('get_cancel_submission','Whether a cancellation was taken',{params:[['request_id','The `id` of the cancellation','text']],call:{request_id:'my-cancel-1'},answer:{request_id:'my-cancel-1',state:'admitted',order_id:'my-order-1',done:true},
    after:['`none`: it was not. `admitted` without `done`: send the very same request again and it is finished.']}),
  method('prepare_web_action','Get the text of an action to sign',{params:[['method','`cancel_order` or `cancel_auto_renewal`','text'],['request_id','The `id` you will send it under','text'],['params','Its parameters','object']],call:{method:'cancel_order',request_id:'my-cancel-1',params:{id:'my-order-1'}},answer:action,
    after:['Then [sign and send it](#/wiki/api/sign-action).']}),
  method('prepare_deposit_withdrawal','Take TRX back from the payment wallet',{params:[['amount_sun','How much; at most `withdrawable_sun`','amount']],id:'my-withdrawal-1',call:{amount_sun:'5000000'},answer:()=>EXAMPLES.withdrawal,
    after:['The TRX go to your own address only. What orders and releases hold cannot be taken. `network_fee_sun` is what is kept for the fee of the transfer: the whole of it while anything is held in the wallet or another withdrawal is on its way, else only what its free Bandwidth does not cover. Sign `signing_message` within five minutes.']}),
  method('submit_deposit_withdrawal','Hand in the signed withdrawal',{params:[['withdrawal','The terms as you got them','object'],['authorization','Your signature of `signing_message`','text']],id:'my-withdrawal-1-submit',call:{withdrawal:WITHDRAWAL,authorization:SIGNATURE},
    answer:{...OPERATION,id:'my-withdrawal-1',kind:'deposit_withdraw',txid:TX},after:['Sent again as it was, it gives the same record: the TRX are sent once.']}),
];
const FAUCET_REQUEST={request_id:'my-test-trx-1',owner:OWNER,amount_sun:'1000000000',status:'submitted',txid:TX,solid:false,error_code:null};
const faucet=[
  method('get_test_faucet','What can be had',{answer:{enabled:true,test_only:true,owner:OWNER,wallet_balance_sun:'0',max_request_sun:'1000000000000',active_request:null}}),
  method('request_test_trx','Ask for test TRX',{signed:true,params:[['amount_sun','How much','amount']],id:'my-test-trx-1',call:{amount_sun:'1000000000'},
    more:()=>({authorization:{...action().authorization,nonce:'action/'+'7e57'.repeat(16),signature:SIGNATURE}}),answer:FAUCET_REQUEST,after:['One at a time. Prepare it by [prepare_web_action](#/wiki/api/prepare_web_action) with this method.']}),
  method('get_test_trx_request','How a request goes',{params:[['request_id','Its `id`','text']],call:{request_id:'my-test-trx-1'},answer:{...FAUCET_REQUEST,status:'solid',solid:true}}),
  method('get_test_trx_submission','Whether a request was taken',{params:[['request_id','Its `id`','text']],call:{request_id:'my-test-trx-1'},answer:{request_id:'my-test-trx-1',state:'taken',request:FAUCET_REQUEST},after:['`none`: it was not.']}),
  method('get_action_submission','The same, told by the very content that was signed',{params:[['method','`request_test_trx`','text'],['request_id','Its `id`','text'],['params','Its parameters','object']],call:{method:'request_test_trx',request_id:'my-test-trx-1',params:{amount_sun:'1000000000'}},
    answer:{request_id:'my-test-trx-1',state:'taken',nonce:'action/'+'7e57'.repeat(16)},after:['`taken`, `open` or `closed`, as at [get_wallet_submission](#/wiki/api/get_wallet_submission).']}),
];
export const API=[
  {name:'api',title:'API',wide:true,items:()=>guide},
  {name:'api',at:'api-reads',nav:null,title:'API: public data',items:()=>publicReads},
  {name:'api',at:'api-account',nav:null,title:'API: your account',items:()=>account},
  {name:'api',at:'api-tep',nav:null,title:'API: TEP, deposits, rewards',items:()=>tep},
  {name:'api',at:'api-rent',nav:null,title:'API: renting Energy',items:()=>rent},
  {name:'api',at:'api-faucet',nav:null,title:'API: test TRX',faucet:true,items:()=>faucet},
];
