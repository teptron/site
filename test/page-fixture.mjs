// The page itself (public/app.mjs), run whole: a stand-in for the browser's
// document, a wallet whose signatures the test gives, and an operator whose
// answers the test may hold. What the page draws is the text it draws
// (`html`); what it asks, signs and hands in is counted.
import {given,Places} from './held-fixture.mjs';
import {SessionChoices} from '../public/sessions.mjs';
import {intentLedgerKey} from '../public/api.mjs';
import {tronAddress} from '../public/format.mjs';
import {orderSigningMessage,webActionSigningMessage,withdrawalSigningMessage,ORDER_SIGNATURE_SCHEME} from '../public/signing.mjs';
import {NO_YIELD,SAID,TERMS,cost,depositEnergy,status,wallet} from './whole-fixture.mjs';

export const OWNER='41'+'aa'.repeat(20),NET='1'.repeat(64),POOL='41'+'2'.repeat(40),DEPOSIT='41'+'dd'.repeat(20);
const NOW=1798000000000,TAG='0123456789abcdef';
export const settle=async()=>{ for (let i=0;i<40;i++) await new Promise(resolve=>setImmediate(resolve)); };
let pages=0;
/// The operator's refusal by role, as the server passes it on: 403 where the method is an
/// administrator's, 200 where only what was asked of it is.
export const denied=status=>Object.assign(new Error('operator admin authorization required'),{status,refusal:{code:'admin_required',message:'operator admin authorization required'}});

export const dashboard=(over={})=>({network_id:NET,pool:POOL,head:{number:100,time:NOW},solid:{number:99,time:NOW-3000},
  energy:{available_energy:'9000000',delegated_energy_estimate:'1',total_energy_estimate:'9000001',total_energy_limit:'180000000000',total_energy_weight:'19000000000'},
  tep:{total_supply:'1000000000000000000',total_assets_sun:'2000000',accounted_liquid_sun:'1',non_liquid_sun:'0',total_reserved_sun:'0',ready_liabilities_sun:'0',
    nav:{numerator_sun:'2000000',denominator_units:'1000000000000000000',one_tep_units:'1000000000000000000',one_tep_sun:'2000000'},apy:NO_YIELD,apy_days:[]},
  open_orders:0,release_schedule:{points:[],expired_pending_release_sun:'0'},sync:{state:'ready',head_time_ms:NOW,allowed_ms:30000},
  ...SAID,minimum_price_sun_per_million_energy_day:'60000000',
  rental_terms:{...TERMS,recovery_seconds:'86400',min_lease_seconds:'86400',min_order_energy:'65000',min_part_energy:'32000',stake_headroom_permille:'10'},
  fill_cost:cost({first_fee_limit_sun:'30000000',next_fee_limit_sun:'20000000',network_fee_sun:'400000'}),...over});
/// An own order still open.
export const openOrder=id=>({id,status:'active',energy:'1000000',remaining_energy:'1000000',lease_seconds:'259200',price_sun_per_million_energy_day:'60000000',
  remaining_budget_sun:'240000000',remaining_fee_sun:'50000000',release_reserve_sun:'2400000',max_fills:2,min_part_energy:'500000',paid_sun:'0',fills_used:0,expires_at_ms:NOW+86400000,receiver:OWNER});
const portfolio=orders=>({owner:OWNER,orders,operations:[],named_orders:[],named_operations:[],orders_next:null,wallet:wallet({trx_balance_sun:'900000000000'}),
  account:{balance:'5000000000000000000000',related_deposit:DEPOSIT,deposits:{[DEPOSIT]:{balanceSun:'900000000000',available_sun:'900000000000',reserved_sun:'0',release_reserved_sun:'0',withdrawing_sun:'0',reconciliation_required:false}},deposit_energy:depositEnergy()}});

/// The page opened by a visitor signed in already.
/// `rows`: what the browser keeps of what was handed in before — the page is opened as after a
/// reload. `network`: more of the server's configuration. `admin`: the session is the
/// administrator's (`p.admin`: what the operator says of it from then on). `answers`: the
/// operator's own answers from the first call on. `down`: the server does not give its settings,
/// until `p.down` is false. `p.sent`: the requests, each the calls it carried.
export async function openPage({hash='',rows=[],network={},admin=false,answers={},down=false}={}) {
  const listeners={},timers=[],p={events:[],html:'',formError:null,requests:[],sent:[],signs:[],held:[],hold:new Set(),dashboard:dashboard(),orders:[],answers:{...answers},admin,down};
  // Where the operator's lists of operations stand.
  const places=p.places=new Places();
  const node=()=>({nodeType:1,children:[],childNodes:[],style:{},dataset:{},attributes:[],querySelector:()=>null,querySelectorAll:()=>[],closest:()=>null,
    setAttribute(){},removeAttribute(){},getAttribute:()=>null,appendChild(){},insertBefore(){},removeChild(){},remove(){},focus(){},getBoundingClientRect:()=>({left:0,top:0,right:9,bottom:9,width:9,height:9})});
  const app=node();
  // The one thing the page looks up in what it drew and this cares for: a form, for the place its error is said at.
  app.querySelector=selector=>{
    const form=/^form\[data-form="([a-z-]+)"\]/.exec(selector)?.[1];
    if (!form||!p.html.includes('data-form="'+form+'"')) return null;
    return {...node(),querySelector:inner=>inner==='[data-form-error]'?{appendChild:note=>{ p.formError={form,message:note.textContent}; }}:null};
  };
  const document={hidden:false,title:'',activeElement:null,getElementById:id=>id==='app'?app:null,querySelector:()=>null,querySelectorAll:()=>[],importNode:content=>content,
    createElement:tag=>tag==='template'?{content:{childNodes:[],children:[]},set innerHTML(text) { p.html=text;p.formError=null; }}:node(),
    addEventListener:(name,work)=>(listeners[name]??=[]).push(work)};
  const store=()=>{ const kept=new Map();return {kept,getItem:key=>kept.get(key)??null,setItem:(key,value)=>{ kept.set(key,String(value)); },removeItem:key=>{ kept.delete(key); }}; };
  const local=store(),tab=store(),location={hash,origin:'https://pool.test',host:'pool.test',href:'https://pool.test/'};
  const config={network_id:NET,pool:POOL,csrf_token:'t'.repeat(43),...network};
  if (rows.length) local.setItem(intentLedgerKey(config),JSON.stringify(rows));
  const choices=new SessionChoices({tab,shared:local});choices.setScope(config);choices.keep({owner:OWNER,tag:TAG});

  // The wallet: every signature waits for the test.
  const base58=tronAddress(OWNER);
  const ask=kind=>what=>new Promise((resolve,reject)=>p.signs.push({kind,what,resolve,reject}));
  const tronWeb={defaultAddress:{base58},address:{toHex:value=>value===base58?OWNER:String(value)},fullNode:{host:'https://node.test'},
    trx:{getBlock:async()=>({blockID:NET}),signMessageV2:ask('message'),sign:ask('transaction')}};
  const tronLink={request:async()=>({code:200}),on(){},tronWeb};

  // The operator.
  const answer=call=>{
    const {method,params,id}=call,own=p.answers[method];
    // What a test answers of the operations is told as the operator tells it: by the tags asked with.
    if (own) return method==='get_operation_list'?given(own(call),params,places):own(call);
    switch (method) {
      case 'get_time':return {now_ms:Date.now()};
      case 'login':return {authenticated:true,owner:OWNER,tag:TAG,is_admin:p.admin,expires_at_ms:Date.now()+86400000,closed:[]};
      case 'logout':return {authenticated:false};
      case 'refresh_session':return {authenticated:true,owner:OWNER,tag:TAG,is_admin:p.admin,expires_at_ms:NOW};
      case 'session_info':return {authenticated:true,owner:OWNER,is_admin:p.admin,expires_at_ms:Date.now()+86400000};
      case 'get_dashboard':if (p.dashboard instanceof Error) throw p.dashboard;return structuredClone(p.dashboard);
      case 'describe':return {sync:p.dashboard.sync??{state:'ready'}};
      case 'get_portfolio':return portfolio(structuredClone(p.orders));
      case 'get_tep_status':return status(OWNER,{tep:{nav:p.dashboard.tep.nav}});
      case 'get_active_delegations':return {rows:[]};
      case 'get_operation_list':return given({schema:1,scope:params.scope,rows:[],total:0,limit:params.limit,next:null},params,places);
      case 'get_book':case 'get_completed_book':return {schema:1,rows:[],total:0,limit:20,next:null};
      case 'prepare_order': {
        const {replaces,signature_scheme,...terms}=params;
        const grant={...terms,signature_scheme:ORDER_SIGNATURE_SCHEME,order_id:id,network_id:NET,pool:POOL,owner:OWNER,deposit:DEPOSIT,deposit_root:'ee'.repeat(32),
          operator:'41'+'ff'.repeat(20),operator_epoch:1,receiver:terms.receiver||OWNER,resource:1};
        return {grant,signature_scheme:ORDER_SIGNATURE_SCHEME,signing_mode:'utf8',signing_message:orderSigningMessage(grant)};
      }
      case 'prepare_web_action': {
        const now=Date.now(),challenge={signing_mode:'utf8',method:params.method,request_id:params.request_id,params:params.params,network_id:NET,pool:POOL,digest_hex:'cd'.repeat(32),
          authorization:{owner:OWNER,origin:location.origin,nonce:'action/'+'ef'.repeat(32),issued_at_ms:now,expires_at_ms:now+180000,signature:'',signature_scheme:ORDER_SIGNATURE_SCHEME}};
        return {...challenge,message:webActionSigningMessage(challenge)};
      }
      case 'prepare_deposit_withdrawal': {
        const now=Date.now(),withdrawal={request_id:id,network_id:NET,pool:POOL,owner:OWNER,deposit:DEPOSIT,amount_sun:params.amount_sun,ref_block_bytes:'0a0b',ref_block_hash:'c0'.repeat(8),timestamp_ms:now,expiration_ms:now+300000};
        return {withdrawal,signature_scheme:ORDER_SIGNATURE_SCHEME,signing_mode:'utf8',signing_message:withdrawalSigningMessage(withdrawal)};
      }
      case 'cancel_order':return {spec:{id:params.id},status:'cancelled'};
      case 'place_order':return {spec:{id:params.grant.order_id},status:'active'};
      case 'prepare_wallet':return {operation_id:id,operation:{id,owner:OWNER,kind:params.action.type},transaction:{txID:'ab'.repeat(32),raw_data_hex:'0a02'}};
      case 'submit_wallet':return {id:params.operation_id,owner:OWNER,txid:params.transaction.txID,status:'submitted',solid:false};
      default:throw new Error('not here: '+method);
    }
  };
  const fetch=async(url,options={})=>{
    const say=(body,status=200)=>({ok:status<300,status,json:async()=>body,headers:{get:()=>null}});
    if (url==='/api/config') { p.configs=(p.configs??0)+1;return p.down?say({},503):say(config); }
    if (url==='/api/events') return new Promise((resolve,reject)=>{
      options.signal.addEventListener('abort',()=>reject(new Error('aborted')));
      const {cursor,lists}=JSON.parse(options.body);
      p.events.push({cursor,lists,answer:body=>resolve(say(body))});
    });
    const body=JSON.parse(options.body),calls=[].concat(body);
    p.sent.push(calls);
    const answered=await Promise.all(calls.map(async call=>{
      p.requests.push(call);
      if (p.hold.has(call.method)) await new Promise(resolve=>p.held.push({method:call.method,call,go:resolve}));
      // Every answer is an object of its own, as one that came over the network is.
      try { return {id:call.id,ok:true,result:structuredClone(answer(call))}; }
      catch (error) { return error.refusal?{id:call.id,ok:false,status:error.status,error:error.refusal}:{id:call.id,ok:false,kind:'rejected',error:error.message}; }
    }));
    return Array.isArray(body)?say(answered):say(answered[0],answered[0].status);
  };

  // The clock goes on by itself, and by the test's word (`move`).
  const realNow=Date.now.real||Date.now;let ahead=0;
  Date.now=()=>realNow()+ahead;Date.now.real=realNow;
  // Its timers keep no test waiting; its own refresh is the test's to run.
  const realTimeout=globalThis.setTimeout;
  Object.assign(globalThis,{window:globalThis,document,location,localStorage:local,sessionStorage:tab,fetch,tronWeb,tronLink,
    scrollX:0,scrollY:0,scrollTo(){},innerWidth:1200,innerHeight:900,addEventListener:(name,work)=>(listeners[name]??=[]).push(work),
    setInterval:work=>{ timers.push(work);return timers.length; },
    setTimeout:(...all)=>{ const timer=(realTimeout.real||realTimeout)(...all);timer.unref?.();return timer; },
    FormData:class { constructor(form) { this.fields=form.fields; } [Symbol.iterator]() { return Object.entries(this.fields)[Symbol.iterator](); } }});
  globalThis.setTimeout.real=realTimeout.real||realTimeout;
  const said=console.error;console.error=()=>{};
  await import('../public/app.mjs?page='+(++pages));
  await settle();

  const fire=(name,event)=>{ for (const work of listeners[name]||[]) work({preventDefault(){},...event}); };
  return Object.assign(p,{
    count:method=>p.requests.filter(call=>call.method===method).length,
    async click(action,data={},attributes={}) { const target={...node(),dataset:{action,...data},getAttribute:name=>attributes[name]??null};target.closest=selector=>selector==='[data-action]'||selector.startsWith('button')?target:null;fire('click',{target});await settle(); },
    async submit(name,fields,data={}) { const form={...node(),dataset:{form:name,...data},fields};form.closest=()=>form;fire('submit',{target:form});await settle(); },
    /// A field of a form typed in.
    async type(form,name,value) { const field={...node(),name,value,form:{...node(),dataset:{form}}};fire('input',{target:field});await settle(); },
    /// A box of a form ticked, or its tick taken away.
    async tick_(form,name,checked) { const field={...node(),type:'checkbox',name,value:'on',checked,form:{...node(),dataset:{form}}};fire('input',{target:field});await settle(); },
    /// A box ticked, or its tick taken away.
    async change(data,checked) { fire('change',{target:{...node(),dataset:data,checked}});await settle(); },
    async go(to) { location.hash=to;fire('hashchange',{});await settle(); },
    async key(key) { fire('keydown',{key,target:node()});await settle(); },
    async tick() { for (const work of timers) work();await settle(); },
    move(ms) { ahead+=ms; },
    /// The timer's next turn, 15 seconds later.
    async turn() { ahead+=15000;await this.tick(); },
    /// The link lives: the first answer tells to read everything anew.
    async link() { await this.told();p.move(5000); },
    /// What changed is told: the request that waits is answered (with nothing named: to read anew).
    async told(...topics) { await this.say({topics,resync:!topics.length}); },
    /// Told so, and with it to read the lists of `anew` again; `lists`: the very words of them.
    async say({topics=[],resync=false,anew=[],lists}) {
      p.move(5000);const waits=p.events.pop(),cursor='ab'.repeat(44);
      waits.answer({cursor,...(resync?{resync:true}:{events:topics.map(topic=>({topic,at_ms:1})),more:false}),lists:lists??places.told(waits.lists,anew)});await settle();
    },
    /// The section hidden or seen again.
    async seen(shown) { document.hidden=!shown;fire('visibilitychange',{});await settle(); },
    /// The answers held of `method` are let go.
    async release(method) { p.hold.delete(method);for (const held of p.held.filter(one=>one.method===method)) held.go();p.held=p.held.filter(one=>one.method!==method);await settle(); },
    dialog:()=>p.html.includes('role="dialog"')?/id="dialog-title">([^<]*)/.exec(p.html)?.[1]:null,
    toast:()=>/floating-toast"[^>]*><span>([^<]*)/.exec(p.html)?.[1]??null,
    rows:()=>JSON.parse(local.getItem(intentLedgerKey(config))||'[]'),
    close() { console.error=said;Date.now=realNow; }});
}
