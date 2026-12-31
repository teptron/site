// One table for everything a user starts through the pool. Each row is an
// operation as the operator gives it: its name (the first transaction), what it
// is, and its steps. The page only draws what it is told; a step it knows
// nothing about is drawn as unknown, never guessed.
import {escapeHtml as e,formatUnits as amount,number,duration,dateTime,dateTimeSeconds as stamp,expectedAt,tronAddress,addressText} from './format.mjs';
import {readFailed} from './api.mjs';
import {newPages,loadPage,checkOperationPage,checkOperation,shownAfter,nextStack,backStack,pager} from './pages.mjs';
import {requiredMark} from './notifications.mjs';
import {orderEditable} from './forms.mjs';
import {ownOrder} from './own-orders.mjs';
import {hasTestFaucet} from './network.mjs';
import {clearOperatorRole,isOperatorPermissionError} from './operator.mjs';

export const OP_STATUSES=[['failed','Error'],['pending','In progress'],['success','Successful'],['cancelled','Cancelled']];
export const OP_TYPES=[['mint','TEP purchase'],['redeem','TEP redeem'],['rewards','Rewards claim'],['rent','Energy rental'],['renew','Renewal'],['release','Release of a rental'],['deposit','Deposit'],['withdraw','Withdrawal'],['energy','Deposit Energy'],['faucet','Test TRX'],['service','Service']];
// What the owner starts himself, and the releases his deposit pays for, in the order the choice of types shows it.
const OWN_TYPES=['mint','redeem','rewards','rent','renew','release','deposit','withdraw','energy','faucet'];
const TYPE_NAME=Object.fromEntries(OP_TYPES);
// Where each table is shown and what it asks for.
export const OP_LISTS={
  // Activity is two tables under one choice of types: what is in progress, the
  // newest first, and what is over (`done`), the one that ended last first.
  history:{scope:'mine',types:null,statuses:['pending'],limit:100,pick:OWN_TYPES,kind:true,title:'Activity',
    group:'Pending',done:'historyDone',empty:'Nothing in progress.'},
  historyDone:{scope:'mine',types:null,statuses:['failed','success','cancelled'],sort:'ended',limit:50,pick:OWN_TYPES,typesOf:'history',
    paging:true,kind:true,group:'Completed',empty:'No completed operations yet.'},
  // The administrator's lists, as Activity is: what is in progress and what is over, a page of each.
  users:{scope:'users',types:null,statuses:['pending'],limit:20,pick:OWN_TYPES,paging:true,kind:true,owner:true,title:'Operations of all users',
    group:'Pending',done:'usersDone',empty:'Nothing in progress.'},
  usersDone:{scope:'users',types:null,statuses:['failed','success','cancelled'],sort:'ended',limit:20,pick:OWN_TYPES,typesOf:'users',
    paging:true,kind:true,owner:true,group:'Completed',empty:'No completed operations yet.'},
  service:{scope:'operator',types:null,statuses:['pending'],limit:20,paging:true,owner:false,title:'Service transactions',
    group:'Pending',done:'serviceDone',empty:'Nothing in progress.'},
  serviceDone:{scope:'operator',types:null,statuses:['failed','success','cancelled'],sort:'ended',limit:20,paging:true,owner:false,
    group:'Completed',empty:'No completed service transactions yet.'},
  // The stake tab: the mints and redeems of Activity, as its two tables, with no choice of types.
  stake:{scope:'mine',types:['mint','redeem','rewards'],statuses:['pending'],limit:100,kind:true,title:'Stakes & Rewards',group:'Pending',done:'stakeDone',empty:'Nothing in progress.'},
  stakeDone:{scope:'mine',types:['mint','redeem','rewards'],statuses:['failed','success','cancelled'],sort:'ended',limit:20,paging:true,kind:true,group:'Completed',empty:'No completed operations yet.'},
  // One's own orders on the Energy tab, as two tables of the same rows: those
  // in work, the newest first, and those that are over, the one that ended
  // last first. They ask for rentals only, so they tell no type and have no filters.
  orders:{scope:'mine',types:['rent'],statuses:['pending'],limit:100,group:'Pending',done:'ordersDone',empty:'No orders in work.'},
  ordersDone:{scope:'mine',types:['rent'],statuses:['failed','success','cancelled'],sort:'ended',limit:20,paging:true,group:'Completed',empty:'No completed orders yet.'}
};
const SERVICE={claim_voting_rewards:'Reward claim and stake',vote_for_srs:'Voting',end_leases:'Energy release',collect_unfrozen:'TRX withdrawal after unstaking',settle_epochs:'Processing of redeem requests',unstake:'Unstake',withdraw:'Redeem request payout',set_excluded:'Rewards exclusion'};
// Why the operator made a service call, in the words of its plan.
const REASON={manual_vote:'by an administrator',manual_claim_stake:'by an administrator',manual_exclusion:'by an administrator',manual_release:'by an administrator',
  hourly_claim_stake:'on schedule',hourly_vote:'on schedule',undelegate_count:'enough ended rentals',undelegate_energy:'enough ended Energy',
  undelegate_max_age:'an ended rental waited long',funded_order_capacity:'orders wait for Energy',exit_liquidity:'redeem requests wait for TRX',
  unstake_schedule:'redeem requests wait for TRX',mature_principal:'unstaked TRX is ready',fundable_exit_epoch:'TRX is ready for redeem requests',
  ready_exit_ticket:'a redeem request is ready'};
const STATE_NAME={not_reached:'not started yet',pending:'waiting',failed:'error',done:'included in a block',solid:'confirmed as final',skipped:'skipped',cancelled:'cancelled',unknown:'no data'};
const svg=path=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+path+'</svg>';
const MARK={pending:svg('<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"/>'),failed:svg('<path d="m6 6 12 12M18 6 6 18"/>'),
  done:svg('<path d="m5 12 4 4L19 6"/>'),solid:svg('<path d="m5 12 4 4L19 6"/>'),cancelled:svg('<path d="m6 6 12 12M18 6 6 18"/>'),skipped:svg('<path d="M7 12h10"/>'),unknown:'?',not_reached:''};

export function initOperations(state) {
  state.ops={lists:new Map(),expanded:new Map()};
  state.operatorTab=state.operatorTab||'overview';
}
// The types a table offers to choose from: test TRX only where the site hands them out.
export function pickOf(state,spec) {
  return spec.pick?spec.pick.filter(id=>id!=='faucet'||hasTestFaucet(state.config)):null;
}
function list(state,key) {
  if(!state.ops)initOperations(state);
  if(!state.ops.lists.has(key))state.ops.lists.set(key,{statuses:new Set(OP_STATUSES.map(([id])=>id)),types:new Set(OP_LISTS[key].pick||[]),...newPages(OP_LISTS[key].limit),error:null,asks:null});
  return state.ops.lists.get(key);
}
// Every offered type is chosen: the table asks for its own types, not a list.
function allChosen(state,key) {
  const pick=pickOf(state,OP_LISTS[OP_LISTS[key].typesOf||key]),chosen=chosenTypes(state,key);
  return !pick||pick.every(id=>chosen.has(id));
}
// The types chosen for a table: its own choice, or that of the table it stands under.
function chosenTypes(state,key) { return list(state,OP_LISTS[key].typesOf||key).types; }
/// The tables the current page shows.
export function visibleLists(state) {
  if(!state.owner)return [];
  // Everything the account did is one table, on the account page (the old
  // addresses of the wallet and history pages lead there too).
  if(['account','wallet','history'].includes(state.route))return ['history','historyDone'];
  if(state.route==='stake')return ['stake','stakeDone'];
  if(state.route==='energy'&&state.orderView!=='market')return ['orders','ordersDone'];
  if(state.route==='operator'&&state.isAdmin===true)return state.operatorTab==='users'?['users','usersDone']:state.operatorTab==='service'?['service','serviceDone']:[];
  return [];
}
export function createOperationActions({state,api,getEpoch,render}) {
  // The visit a list is asked in: the owner's; of an administrator's scope, the term of the role too.
  const visit=key=>{
    const owner=state.owner,epoch=getEpoch(),term=state.roleTerm,own=OP_LISTS[key].scope==='mine';
    return ()=>state.owner===owner&&getEpoch()===epoch&&(own||(state.isAdmin===true&&state.roleTerm===term));
  };
  const allowed=key=>Boolean(state.owner)&&(OP_LISTS[key].scope==='mine'||state.isAdmin===true);
  // The method is everyone's and the scope is not: refused by the role, which goes with all shown by it.
  const revoked=(key,error)=>OP_LISTS[key].scope!=='mine'&&isOperatorPermissionError(error);
  function query(key) {
    const spec=OP_LISTS[key],l=list(state,key);
    const params={scope:spec.scope,limit:l.limit};
    const chosen=chosenTypes(state,key);
    const types=spec.pick?(allChosen(state,key)?spec.types:pickOf(state,spec).filter(id=>chosen.has(id))):spec.types;
    if(types)params.types=types;
    if(spec.statuses)params.statuses=spec.statuses;
    else if(l.statuses.size!==OP_STATUSES.length)params.statuses=[...l.statuses];
    if(spec.sort)params.sort=spec.sort;
    return params;
  }
  // The shown page again (a refresh), or with `after` and `stack` another
  // (Back, Next: `moved`). A list asked for another owner, filter, scope,
  // order or size than its cursors were made for begins from its first page.
  // Until a page of the new request is shown, the cursors shown are of
  // the old one: neither the refresh nor Back and Next go by them.
  const signature=key=>JSON.stringify([state.owner,query(key)]);
  // True when the page asked was taken. `reads`: whose request it is, one refresh's or its own.
  async function load(key,after,stack,moved=false,reads=api) {
    const l=list(state,key);
    if(!allowed(key)||(l.loading&&!moved))return false;
    const owner=state.owner,still=visit(key),spec=OP_LISTS[key],params=query(key);
    const asks=JSON.stringify([owner,params]);
    l.asks=asks;
    if(l.shown!==asks){after=null;stack=[null];}
    else if(after===undefined){after=shownAfter(l);stack=l.stack;}
    try {
      const ask=a=>reads.rpc('get_operation_list',a===null?params:{...params,after:a}).then(data=>checkOperationPage(data,params));
      if(!await loadPage(l,ask,after,stack,()=>still()&&l.asks===asks))return false;
      l.error=null;
      // The histories open on this page — of a row that is not on it none is drawn — but one that is of
      // the very version its row is of now: by the tag the history itself came with, never by that of a
      // list read before it. One asked for by that version of the row, and on its way, is of it or later.
      const known=row=>{const {tag,of}=state.ops.expanded.get(key+'|'+row.id);return !!row.tag&&(row.tag===tag||row.tag===of);};
      await Promise.allSettled(l.data.rows.filter(row=>state.ops.expanded.has(key+'|'+row.id)&&!known(row)).map(row=>detail(key,row.id,row.tag)));
      return true;
    } catch(error) {
      // Not told on the page: the list shown before stays.
      if(still()){if(revoked(key,error)){clearOperatorRole(state);render();}else readFailed(error);}
      return false;
    } finally {if(still())render();}
  }
  async function detail(key,id,of) {
    if(!allowed(key))return;
    const still=visit(key),slot=key+'|'+id,previous=state.ops.expanded.get(slot)?.data||null,asked={loading:true,data:previous,error:null,...(of&&{of})};
    state.ops.expanded.set(slot,asked);
    // One asked later, or the history closed since, and this reading is no more waited for.
    const current=()=>still()&&state.ops.expanded.get(slot)===asked;
    try {
      const answer=await api.rpc('get_operation_list',{scope:OP_LISTS[key].scope,id,tag:true});
      if(!current())return;
      const found=checkOperation(answer,{scope:OP_LISTS[key].scope,id});
      // `tag`: of the version read, in the same answer; where it was not read there is none.
      state.ops.expanded.set(slot,found?{loading:false,data:found,error:null,tag:found.tag}:{loading:false,data:previous,error:'The operator did not find this operation.'});
    } catch(error) {
      // Drawn here: the list whose history it was is of a role that is over, and draws nothing.
      if(still()&&revoked(key,error)){clearOperatorRole(state);render();}
      else if(current()){readFailed(error);state.ops.expanded.set(slot,{loading:false,data:previous,error:null});}
    }
  }
  return {
    load,
    /// Every table shown, again; `reads`: the reads of a refresh that asks more than them (api.mjs, `sharedReads`).
    refreshVisible:(reads=api)=>Promise.allSettled(visibleLists(state).map(key=>load(key,undefined,undefined,false,reads))),
    toggle:async(key,id)=>{
      if(!OP_LISTS[key]||!allowed(key))return;
      const slot=key+'|'+id;
      if(state.ops.expanded.has(slot)){state.ops.expanded.delete(slot);render();return;}
      state.ops.expanded.set(slot,{loading:true,data:null,error:null});render();
      await detail(key,id);render();
    },
    filter:(key,group,value,checked)=>{
      if(!OP_LISTS[key])return;
      const l=list(state,key),set=group==='type'?l.types:l.statuses;
      if(checked)set.add(value);else set.delete(value);
      // The choice of types of Activity is the choice of both its tables.
      // A new filter is another list: from its first page (its cursors go with what it asked).
      const both=[key,OP_LISTS[key].done].filter(Boolean);
      render();return Promise.allSettled(both.map(each=>load(each,undefined,undefined,true)));
    },
    page:(key,step)=>{
      if(!OP_LISTS[key])return;
      const l=list(state,key);
      // A choice made since and not yet loaded is another list too.
      if(!state.owner||l.asks!==signature(key))return;
      const stack=step>0?nextStack(l):backStack(l);
      if(!stack)return;
      return load(key,stack[stack.length-1],stack,true);
    },
    limit:(key,value)=>{
      const size=Number(value);
      if(!OP_LISTS[key]||![20,50,100].includes(size))return;
      const l=list(state,key);l.limit=size;return load(key,undefined,undefined,true);
    }
  };
}

/// The payments of a rental known only from the chain: how many, what they paid, how many final.
export function chainRent(s) {
  const n=s.chain_payments,done=s.final_payments;
  const count=Number.isSafeInteger(n)?number(n)+' '+(n===1?'payment':'payments'):'Payments';
  const waiting=Number.isSafeInteger(n)&&Number.isSafeInteger(done)&&done<n?' · '+number(n-done)+' not yet final':'';
  return 'Rental '+count+' · '+amount(s.chain_paid_sun,6,6)+' TRX'+waiting+' · order outcome unknown';
}
export function describeOperation(op) {
  const s=op.summary||{};
  switch(op.type) {
    case 'mint':return amount(s.assets_sun)+' TRX → '+amount(s.shares,18,4)+' TEP';
    case 'redeem':return amount(s.shares,18,4)+' TEP → '+amount(s.assets_sun)+' TRX';
    case 'rewards':return '+'+amount(s.assets_sun,6,6)+' TRX of rewards';
    case 'deposit':return '+'+amount(s.assets_sun)+' TRX to the payment wallet';
    case 'withdraw':return '−'+amount(s.assets_sun)+' TRX from the payment wallet';
    // An order is delivered in parts: how much of it is delivered, of how much.
    // Its price stands beside it: among one's orders that is what tells them apart.
    // A rental known only from its payments on the chain: what they confirm, and that the
    // outcome of its order is unknown — no terms, no Energy, no price.
    case 'rent':if(s.chain_only===true)return chainRent(s);
      return (s.delivered_energy!=null?number(s.delivered_energy)+' / ':'')+number(s.energy)+' Energy · '+duration(s.lease_seconds)+
      (s.price_sun_per_million_energy_day!=null?' · '+amount(s.price_sun_per_million_energy_day,6,6)+' SUN':'');
    // The days paid for, the end they lead to and what they cost; the network fee where it is known.
    case 'renew':return (s.automatic===true?'Automatic · ':'')+'+'+number(s.added_days)+(String(s.added_days)==='1'?' day':' days')+' · until '+dateTime(s.new_end_ms)+' · '+amount(s.payment_sun,6,6)+' TRX'+
      (s.fee_sun!=null?' · Network fee '+amount(s.fee_sun,6,6)+' TRX':'');
    // The rental is named as its own row is: by the first digits of its id.
    // The fee it took from the deposit, failed or not; none is told while it is in no block.
    case 'release':return 'Rental '+String(s.order??'').slice(0,8)+(s.fee_sun!=null?' · Network fee '+amount(s.fee_sun,6,6)+' TRX':'');
    // The wallet's own stake lent to its deposit for Energy, or taken back.
    case 'energy':return (s.direction==='to_wallet'?'−':'+')+amount(s.stake_sun)+' TRX of stake '+(s.direction==='to_wallet'?'back from the payment wallet':'delegated to the payment wallet');
    case 'faucet':return '+'+amount(s.amount_sun)+' test TRX';
    // Ending leases tells what it gives back: how many delegations, their Energy and their stake.
    // An operation prepared before these were kept tells only how many.
    // Every other call tells what the contract answered when the call was tried before it
    // was signed, and why the operator made it.
    case 'service':return (SERVICE[s.kind]||s.kind||'Operator transaction')+
      (Number.isInteger(s.leases)?' · '+number(s.leases)+' '+(s.leases===1?'delegation':'delegations'):'')+
      (s.energy!=null?' · '+number(s.energy)+' Energy':'')+(s.stake_sun!=null?' · '+amount(s.stake_sun)+' TRX of stake':'')+
      (s.unstaked_sun!=null?' · '+amount(s.unstaked_sun)+' TRX unstaked':'')+
      (s.collected_sun!=null?' · '+amount(s.collected_sun,6,6)+' TRX collected':'')+
      (s.staked_sun!=null?' · '+amount(s.staked_sun,6,6)+' TRX staked':'')+
      (s.epochs!=null?' · '+number(s.epochs)+' '+(String(s.epochs)==='1'?'group':'groups')+' funded':'')+
      (s.exit_id!=null?' · request '+number(s.exit_id):'')+(s.assets_sun!=null?' · '+amount(s.assets_sun)+' TRX':'')+
      (s.srs!=null?' · '+number(s.srs)+' SR · '+number(s.votes)+' votes':'')+
      (s.account?' · '+tronAddress(s.account)+(s.excluded?' excluded':' included'):'')+
      (REASON[s.reason]?' · '+REASON[s.reason]:'');
    default:return op.type;
  }
}
function copy(value,size=8) {
  const text=tronAddress(value||'');
  return '<button type="button" class="copy-link op-id" data-action="copy" data-value="'+e(text)+'" title="'+e(text)+'" aria-label="Copy '+e(text)+'"><code>'+e(text.slice(0,size))+'</code></button>';
}
// A transaction: a link to the explorer where the network has one, a copyable id otherwise.
export function transaction(state,txid) {
  if(!txid)return '';
  const base=state.config?.explorer_tx_url;
  return base?'<a class="inline-link op-tx" href="'+e(base+txid)+'" target="_blank" rel="noopener noreferrer" title="'+e(txid)+'">tx '+e(String(txid).slice(0,8))+'</a>':
    '<button type="button" class="copy-link op-tx" data-action="copy" data-value="'+e(txid)+'" title="'+e(txid)+'">tx <code>'+e(String(txid).slice(0,8))+'</code></button>';
}
/// When an operation ended, as the operator orders the finished ones: the latest time a step of it
/// tells, and its start where no step tells a time.
export function endedAt(op) {
  const times=(op.steps||[]).map(step=>step.at_ms).filter(at=>Number.isSafeInteger(at));
  return times.length?Math.max(...times):op.started_at_ms;
}
/// The steps of a redeem by their keys: its row keeps the name a step had when it was last written.
const REDEEM_STEP={release:'Payout queue',unstake:'TRX ready'};
const redeemName=(op,key)=>op.type==='redeem'&&Object.hasOwn(REDEEM_STEP,key)?REDEEM_STEP[key]:null;
/// A line of the history, "name of the step: what happened", under the name the step has now.
function lineText(op,item) {
  const name=redeemName(op,item.step),at=name===null?-1:item.text.indexOf(': ');
  return at<0?item.text:name+item.text.slice(at);
}
function stepLabel(step) {
  return (step.key==='delivery'||step.key==='payments')&&Number.isInteger(step.parts)?step.label+' '+step.parts_done+'/'+step.parts:step.label;
}
function stepTip(step) {
  const lines=[stepLabel(step)+': '+(STATE_NAME[step.state]||step.state)];
  if(step.at_ms!=null)lines.push(stamp(step.at_ms));
  else if(step.state==='pending'&&step.until_ms!=null)lines.push('until '+stamp(step.until_ms));
  else if(['done','solid','failed'].includes(step.state))lines.push('time not recorded');
  if(step.error)lines.push(addressText(step.error));
  return lines.join('\n');
}
export function operationSteps(op) {
  return '<ol class="op-steps" aria-label="Operation steps">'+op.steps.map(kept=>{
    const step={...kept,label:redeemName(op,kept.key)??kept.label};
    const known=Object.hasOwn(MARK,step.state)?step.state:'unknown',tip=stepTip(step);
    return '<li class="op-step s-'+known+'" tabindex="0" aria-label="'+e(tip)+'"><i>'+MARK[known]+'</i><span>'+e(stepLabel(step))+'</span></li>';
  }).join('')+'</ol>';
}
const ACTION={withdraw:['withdraw','Get TRX'],cancel_unmint:['cancel-unmint','Cancel withdrawal'],cancel_order:['cancel-order','Cancel order'],cancel_auto_renewal:['auto-off','Stop renewing']};
// The own open order a rental row stands for, while its row says it can be changed: the
// order may lie beyond the open ones the portfolio gave. Edit reads it by name and checks it.
function editableOrder(state,op) {
  const id=op.type==='rent'&&op.summary?.editable===true?op.summary.order_id:null;
  return typeof id==='string'&&id?id:null;
}
/// The order a row of a list stands for, if that row is a rental.
export function operationOrder(state,key,id) {
  return state.ops?.lists.get(key)?.data?.rows.find(op=>op.id===id)?.summary?.order_id||null;
}
/// Closes the history of every row that stands for this order: its change takes that place.
export function closeOrderHistories(state,orderId) {
  for(const [key,l] of state.ops?.lists||[]) for(const op of l.data?.rows||[]) if(op.summary?.order_id===orderId)state.ops.expanded.delete(key+'|'+op.id);
}
function actions(state,op,order,editing) {
  return (order?'<button type="button" class="button secondary toggle op-action'+(editing?' on':'')+'" data-action="edit-order" data-id="'+e(order)+'" aria-expanded="'+(editing?'true':'false')+'"'+(state.busy?' disabled':'')+'>Edit</button>':'')+(op.actions||[]).map(action=>{
    const known=ACTION[action.type];
    // What waits for the owner (TEP to claim, TRX to take) stands out as the confirming buttons do.
    return known?'<button type="button" class="button '+(action.type.startsWith('cancel')?'text':'primary')+' op-action" data-action="'+known[0]+'" data-id="'+e(action.id)+'"'+(state.busy?' disabled':'')+'>'+known[1]+'</button>':'';
  }).join('');
}
/// What a redeem on its way still waits for (`dashboard.exit_schedule.waiting`): requests are paid
/// by whole groups, so a part that is back pays nobody yet. Null where there is nothing to say.
export function redeemWait(dashboard,op) {
  if(op?.type!=='redeem'||op.status!=='pending')return null;
  const found=dashboard?.exit_schedule?.waiting?.find(w=>w.epoch===op.summary?.epoch),now=Number(dashboard?.head?.time);
  if(!found||found.missing_sun==='0')return null;
  return 'Waiting for '+amount(found.missing_sun)+' TRX more to come back from stake. '+
    (found.ready_at_ms===null||!Number.isFinite(now)?'The time is not known yet.':'Expected '+expectedAt(found.ready_at_ms,now)+', sooner if new TRX are staked.');
}
function history(state,entry) {
  if(!entry||entry.loading&&!entry.data)return '<p class="muted" role="status">Loading the operation history…</p>';
  const warning=entry.error?'<p class="danger-text" role="alert">'+e(entry.error)+'</p>':'';
  const op=entry.data;
  if(!op)return warning;
  const rows=op.history||[];
  return warning+(op.partial?'<p class="small muted">This operation began before the stored network history: some steps are unknown.</p>':'')+
    (op.summary?.chain_only===true?'<p class="small muted">Known only from its payments on the network: '+e(chainRent(op.summary))+
      '. What was ordered and how the order ended are not known here.</p>':'')+
    '<div class="op-full"><span class="small muted">Operation ID</span><code>'+e(op.id)+'</code></div>'+
    (redeemWait(state.dashboard,op)?'<p class="small muted">'+e(redeemWait(state.dashboard,op))+'</p>':'')+
    (rows.length?'<ol class="op-history">'+rows.map(item=>'<li class="h-'+e(item.status)+'"><time>'+(item.at_ms!=null?e(stamp(item.at_ms)):'time not recorded')+'</time><span>'+e(addressText(lineText(op,item)))+(item.error?' <em class="danger-text">'+e(addressText(item.error))+'</em>':'')+'</span><small>'+
      (item.block!=null?'block '+e(number(item.block))+' ':'')+transaction(state,item.txid)+'</small></li>').join('')+'</ol>':'<p class="muted">No changes of this operation are recorded.</p>');
}
// The states an order is told in, in its own window.
const ORDER_STATE={active:'Open',reconciliation:'Being checked',filled:'Filled',cancelled:'Cancelled',expired:'Expired',aborted:'Closed'};
/// One order by its id, whatever the tables hold (own-orders.mjs createOrderWindow): how it
/// stands and what happened to it, or that it could not be read, or that there is none.
export function orderWindowView(state) {
  const w=state.orderWindow;
  if(!w||w.owner!==state.owner)return '';
  const data=w.data;
  const body=w.loading?'<p class="muted" role="status">Reading the order…</p>':
    w.missing?'<p role="alert">There is no such order in your account.</p>':
    !data?'<p class="danger-text" role="alert">The order could not be read.</p><button type="button" class="button secondary" data-action="order-open" data-id="'+e(w.id)+'">Try again</button>':
    '<div class="detail-row"><span>State</span><strong>'+e(Object.hasOwn(ORDER_STATE,data.status)?ORDER_STATE[data.status]:'Unknown')+'</strong></div>'+
    '<ol class="op-history">'+data.events.map(item=>'<li class="h-'+e(item.status)+'"><time>'+(item.at_ms!=null?e(stamp(Number(item.at_ms))):'time not recorded')+'</time><span>'+e(addressText(item.message))+
      (item.error?.message?' <em class="danger-text">'+e(addressText(item.error.message))+'</em>':'')+'</span><small>'+(item.block_number!=null?'block '+e(number(item.block_number))+' ':'')+transaction(state,item.txid)+'</small></li>').join('')+'</ol>';
  return '<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title">Order</h2>'+
    '<div class="op-full"><span class="small muted">Order ID</span><code>'+e(w.id)+'</code></div>'+body+'<button type="button" class="button text wide" data-action="close-dialog">Close</button></section></div>';
}
function checks(key,group,options,chosen) {
  return options.map(([id,label])=>'<label class="op-check c-'+id+'"><input type="checkbox" id="op-'+key+'-'+group+'-'+id+'" data-op-list="'+key+'" data-op-filter="'+group+'" value="'+id+'"'+(chosen.has(id)?' checked':'')+'><span>'+e(label)+'</span></label>').join('');
}
export function operationsCard(state,key,extra) {
  const spec=OP_LISTS[key],l=list(state,key),data=l.data;
  const done=spec.done?list(state,spec.done).data:null;
  const total=spec.done?(data&&done?data.total+done.total:null):data?data.total:null;
  // A card of two tables has no choice of status: the tables are that choice.
  const head='<div class="section-heading"><div>'+(spec.eyebrow?'<span class="eyebrow">'+e(spec.eyebrow)+'</span>':'')+'<h2>'+e(spec.title)+'</h2></div>'+(total!==null?'<span class="count">'+total+'</span>':'')+'</div>'+
    '<div class="op-filters">'+(spec.done?'':'<div class="op-checks" role="group" aria-label="Status">'+checks(key,'status',OP_STATUSES,l.statuses)+'</div>')+
    (spec.pick?'<div class="op-checks" role="group" aria-label="Operation type">'+checks(key,'type',OP_TYPES.filter(([id])=>pickOf(state,spec).includes(id)),l.types)+'</div>':'')+'</div>';
  if(spec.done)return '<section class="card op-card order-ops">'+head+operationsGroup(state,key,extra)+operationsGroup(state,spec.done,extra)+'</section>';
  return '<section class="card op-card">'+head+operationsTable(state,key,extra)+'</section>';
}
/// One table of a pair under its name — "Pending", "Completed" — with how many it holds.
export function operationsGroup(state,key,extra) {
  const total=list(state,key).data?.total??null;
  return operationsTable(state,key,extra,'<h3 class="order-group">'+e(OP_LISTS[key].group)+(total===null?'':' <span>'+total+'</span>')+'</h3>');
}
/// The rows of a list. `editView(order)` draws the change of an own open
/// order; given, a rental that can still be changed is offered Edit, and the
/// change opens under its row in the place of its history.
/// `name`: the heading of the table where it has one; Back and Next stand in its line, above the rows.
function operationsTable(state,key,{editView=null}={},name='') {
  const spec=OP_LISTS[key],l=list(state,key),data=l.data;
  if(!data)return name+(l.error?'<p class="danger-text" role="alert">'+e(l.error)+'</p>':'<p class="muted" role="status">Loading operations…</p>');
  const columns=3+(spec.kind?1:0)+(spec.owner?1:0)+1;
  const mine=spec.scope==='mine';
  // A table of what is over tells when each ended — the order it stands in; any other, when each began.
  const ended=spec.sort==='ended',when=op=>ended?endedAt(op):op.started_at_ms;
  const body=data.rows.length?data.rows.map(op=>{
    // While its change is open the order itself, read by name, says whether it stays open:
    // one that closed meanwhile takes its change with it, whatever the list said.
    const listed=mine&&editView&&op.type==='rent'?op.summary?.order_id:null;
    const stays=id=>state.editOrder!==id||state.editLoading||orderEditable(ownOrder(state,id));
    const flagged=mine&&editView?editableOrder(state,op):null;
    const order=flagged&&stays(flagged)?flagged:listed&&state.editOrder===listed&&stays(listed)&&(state.editLoading||ownOrder(state,listed))?listed:null;
    const editing=order!==null&&state.editOrder===order;
    const slot=key+'|'+op.id,open=!editing&&state.ops.expanded.has(slot);
    // What the owner can do with an operation stands at the foot of its history, at the left;
    // a line of the bell that led here makes them blink.
    const buttons=mine?actions(state,op,order,editing):'';
    const flash=state.noteFlash&&state.noteFlash.list===key&&state.noteFlash.id===op.id&&Date.now()<state.noteFlash.until;
    const foot=buttons?'<div class="button-row op-buttons'+(flash?' flash':'')+'">'+buttons+'</div>':'';
    // The whole row opens and closes its history.
    return '<tr class="op-row st-'+e(op.status)+(open||editing?' open':'')+'" data-action="op-toggle" data-list="'+key+'" data-id="'+e(op.id)+'" tabindex="0" aria-expanded="'+(open?'true':'false')+'" aria-label="History of operation '+e(op.id.slice(0,8))+'">'+
      // Beside the id of an own operation that waits for its owner, a small bell.
      '<td><span class="op-id">'+copy(op.id)+(mine?requiredMark(op):'')+'</span></td><td class="op-time">'+(when(op)!=null?e(stamp(when(op))):'<span class="muted">—</span>')+'</td>'+
      (spec.kind?'<td>'+e(TYPE_NAME[op.type]||op.type)+'</td>':'')+(spec.owner?'<td>'+(op.owner?copy(op.owner,10):'<span class="muted">—</span>')+'</td>':'')+
      '<td><strong>'+e(describeOperation(op))+'</strong>'+(op.partial?'<small class="muted">history incomplete</small>':'')+'</td>'+
      '<td class="op-progress">'+operationSteps(op)+'</td></tr>'+
      (editing?'<tr class="op-edit-row"><td colspan="'+columns+'"><section class="order-edit" aria-label="Change of the order">'+editView(order)+'</section>'+foot+'</td></tr>':'')+
      (open?'<tr class="op-history-row"><td colspan="'+columns+'">'+history(state,state.ops.expanded.get(slot))+foot+'</td></tr>':'');
  }).join(''):'<tr><td colspan="'+columns+'"><div class="table-empty">'+e(data.total===0&&(spec.statuses||l.statuses.size===OP_STATUSES.length)&&allChosen(state,key)?spec.empty:'Nothing matches the selected filters.')+'</div></td></tr>';
  const size='<label class="small muted">Per page <select data-op-list="'+key+'" data-op-limit id="op-'+key+'-limit">'+[20,50,100].map(n=>'<option value="'+n+'"'+(l.limit===n?' selected':'')+'>'+n+'</option>').join('')+'</select></label>';
  const paging=spec.paging?'<div class="op-pager">'+pager(l,'op-page',{list:key,middle:size,always:true})+'</div>':'';
  const note=!spec.paging&&data.total>data.rows.length?'<p class="small muted table-note">Showing the latest '+data.rows.length+' of '+data.total+'. All operations are under Activity on the tab <a class="inline-link" href="#/account">Account</a>.</p>':'';
  const missing=data.source?.missing?.length?'<p class="small warning-text">Part of the data is unavailable right now; what is known is shown.</p>':'';
  return '<div class="group-head">'+name+paging+'</div>'+(l.error?'<p class="danger-text" role="alert">'+e(l.error)+'</p>':'')+missing+
    '<div class="table-scroll"><table class="op-table"><thead><tr><th>ID</th><th>'+(ended?'Ended':'Created')+'</th>'+(spec.kind?'<th>Type</th>':'')+(spec.owner?'<th>Owner</th>':'')+'<th>Operation</th><th>Steps</th></tr></thead><tbody>'+body+'</tbody></table></div>'+note;
}
