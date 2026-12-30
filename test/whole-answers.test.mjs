import test from 'node:test';
import assert from 'node:assert/strict';
import {checkDashboard,checkPortfolio,checkTepStatus} from '../public/data.mjs';
import {checkOperatorDashboard} from '../public/operator.mjs';
import {dashboard,NET,POOL,OWNER} from './page-fixture.mjs';
import {OWNER as ADMIN,CONFIG,dashboard as panel} from './operator-fixture.mjs';
import {cost,depositEnergy,holder,NO_ENERGY,NO_WALLET,NO_YIELD,ownOrder,status,ticket,wallet} from './whole-fixture.mjs';
const config={network_id:NET,pool:POOL};
/// `value` with the part at `path` changed: taken away where `to` is not given.
function changed(value,path,to) {
  const whole=structuredClone(value),keys=path.split('.'),last=keys.pop();let at=whole;
  for (const key of keys) at=at[key];
  assert.ok(Object.hasOwn(at,last),path);
  if (to===undefined) delete at[last];else at[last]=to;
  return whole;
}
// `parts`: what is always told; of them `unknown` may be null, a number not known at the moment.
function told(check,value,parts,unknown=[]) {
  check(value);
  for (const path of [...parts,...unknown]) assert.throws(()=>check(changed(value,path)),undefined,path+' is missing');
  for (const path of parts) assert.throws(()=>check(changed(value,path,null)),undefined,path+' is null');
  for (const path of unknown) check(changed(value,path,null));
}
const under=(part,names)=>names.map(name=>part+'.'+name);

test('the dashboard is taken whole: a part that is missing is a fault, a number not known is null where it may be',()=>{
  const day=86400000,schedule={dates:[{date_ms:20001*day,distribute_at_ms:20001*day,amount_sun:'10'}],later_sun:'0',today_ms:20000*day,released:[]};
  const value=dashboard({fill_cost:cost(),unstake_delay_days:'14',exit_schedule:{steps:[{exit_sun:'1',ready_at_ms:1}],waiting:[{epoch:'4',missing_sun:'1',ready_at_ms:1}]}});
  const parts={percent:'1.50',growth_percent:'-0.50',rental_percent:'2.00'};
  value.tep.apy_days=[{date_ms:20000*day,...parts}];
  value.rewards={...value.rewards,contract:'41'+'77'.repeat(20),accrued_all_sun:'1',taken_all_sun:'1',unshared_sun:'1',scheduled_sun:'10',schedule};
  value.rewards={...value.rewards,period_seconds:86400,snapshot_time_ms:1};
  told(data=>checkDashboard(data,config),value,['revision','minimum_price_sun_per_million_energy_day','rental_terms',
    ...under('rental_terms',['recovery_seconds','min_lease_seconds','min_order_energy','min_part_energy','first_fill_energy','next_fill_energy','discount_amount_permille','discount_full_amount_sun','discount_term_permille','discount_full_term_seconds','stake_headroom_permille']),
    ...under('fill_cost',['energy_fee_sun','first_fee_limit_sun','next_fee_limit_sun','network_fee_sun','first_cost_sun','next_cost_sun','release_cost_sun','release_budget_sun']),
    'reward_policy',...under('reward_policy',['reward_holders_permille','reward_operator_permille']),
    'rewards','rewards.source_available','exit_schedule.steps','exit_schedule.waiting','exit_schedule.waiting.0.epoch','exit_schedule.waiting.0.missing_sun','tep.apy','tep.apy.status','tep.apy_days',...under('tep.apy_days.0',['date_ms','percent','growth_percent','rental_percent']),...under('tep.nav',['numerator_sun','denominator_units','one_tep_units','one_tep_sun'])],
    ['fill_cost','unstake_delay_days','exit_schedule','exit_schedule.waiting.0.ready_at_ms','tep.apy.percent','rewards.contract','rewards.period_seconds','rewards.snapshot_time_ms','rewards.schedule','rewards.accrued_all_sun','rewards.taken_all_sun','rewards.unshared_sun']);
  // A yield that is told is told with the time it is of.
  const yields=over=>changed(value,'tep.apy',{status:'available',...parts,window_ms:86400000,...over});
  checkDashboard(yields(),config);checkDashboard(changed(value,'tep.apy',NO_YIELD),config);
  for (const bad of [{percent:null},{percent:1.5},{growth_percent:null},{rental_percent:undefined},{window_ms:undefined},{window_ms:'1'}]) assert.throws(()=>checkDashboard(yields(bad),config),undefined,JSON.stringify(bad));
  // The days: midnights one after another, fifteen at most.
  const days=list=>changed(value,'tep.apy_days',list.map(date_ms=>({date_ms,...parts})));
  checkDashboard(days(Array.from({length:15},(_,i)=>(20000+i)*day)),config);
  for (const bad of [[1],[2*day,day],[day,day],Array.from({length:16},(_,i)=>i*day)]) assert.throws(()=>checkDashboard(days(bad),config),undefined,JSON.stringify(bad));
  for (const [path,bad] of [['revision','1'],['revision',-1],['revision',1.5],['rewards.source_available','true'],['rewards.period_seconds',0]])
    assert.throws(()=>checkDashboard(changed(value,path,bad),config),undefined,path);
  // What is scheduled is not known only together with its schedule.
  assert.throws(()=>checkDashboard(changed(value,'rewards.scheduled_sun',null),config));
  checkDashboard(changed(changed(value,'rewards.schedule',null),'rewards.scheduled_sun',null),config);
});

test('the account is taken whole; without a deposit it has no Energy, and one the node did not tell has no numbers',()=>{
  const deposit='41'+'dd'.repeat(20);
  const value={owner:OWNER,wallet:wallet(),orders:[ownOrder('o-1')],operations:[],named_orders:[ownOrder('o-2')],named_operations:[],orders_next:'o-1',account:{balance:'0',related_deposit:deposit,
    deposits:{[deposit]:{balanceSun:'1',available_sun:'1',reserved_sun:'0',release_reserved_sun:'0',withdrawing_sun:'0',reconciliation_required:false}},deposit_energy:depositEnergy({withdrawal_fee_sun:'0'})}};
  const check=data=>checkPortfolio(data,OWNER);
  const terms=['receiver','energy','remaining_energy','lease_seconds','price_sun_per_million_energy_day','remaining_budget_sun','remaining_fee_sun','release_reserve_sun','expires_at_ms','status'];
  const deposits=under('account.deposits.'+deposit,['balanceSun','available_sun','reserved_sun','release_reserved_sun','withdrawing_sun','reconciliation_required']);
  const of=under('account.deposit_energy',['energy_limit','energy_used','delegated_stake_sun','free_stake_sun','source']),own=under('wallet',['trx_balance_sun','energy_limit','energy_used','source']);
  told(check,value,['orders','operations','named_orders','named_operations','wallet','account.deposits',...own,...deposits,...of,...under('orders.0',terms),...under('named_orders.0',terms)],
    ['orders_next','account.related_deposit','account.deposit_energy','account.deposit_energy.withdrawal_fee_sun','orders.0.max_fills','orders.0.fills_used']);
  for (const [path,bad] of [['wallet.source','guess'],['account.deposits.'+deposit+'.reconciliation_required','false'],['orders.0.max_fills','2'],['orders.0.expires_at_ms','1']])
    assert.throws(()=>check(changed(value,path,bad)),undefined,path);
  // The node did not answer: each number is told as null, none is left out and none is given.
  for (const [part,none] of [['wallet',NO_WALLET],['account.deposit_energy',NO_ENERGY]]) {
    const silent=changed(value,part,none),numbers=Object.keys(none).filter(key=>key!=='source');
    check(silent);
    for (const key of numbers) for (const bad of [undefined,'1']) assert.throws(()=>check(changed(silent,part+'.'+key,bad)),undefined,part+'.'+key+' '+bad);
  }
});

test('the TEP status is taken whole: with the rewards of the holder, each number or null',()=>{
  const value=status(OWNER,{exit_tickets:[ticket()],
    rewards:holder({contract:'41'+'77'.repeat(20),accrued_sun:'3',taken_sun:'1',available_sun:'2',excluded:false})});
  const check=data=>checkTepStatus(data,OWNER);
  told(check,value,['revision','balance','estimated_value_sun','tep','tep.nav',...under('tep.nav',['numerator_sun','denominator_units','one_tep_units','one_tep_sun']),
    'exit_tickets',...under('exit_tickets.0',['id','assets_sun','stage','can_cancel','can_withdraw']),'rewards','rewards.source_available'],
    under('rewards',['contract','accrued_sun','taken_sun','available_sun','excluded']));
  for (const [path,bad] of [['revision','1'],['revision',-1],['exit_tickets.0.id',1],['exit_tickets.0.stage','gone'],['exit_tickets.0.can_cancel','true'],['exit_tickets.0.can_withdraw',1],
    ['rewards.excluded','false'],['rewards.source_available',1]]) assert.throws(()=>check(changed(value,path,bad)),undefined,path);
});

test('the operator panel is taken whole: every limit in force, the rewards and their automation',()=>{
  const value=panel();
  value.exit_requests={count:'0',open_total_sun:'0',open_by_stage_sun:{}};
  value.rewards_maintenance={...value.rewards_maintenance,last_claim_at:'1',last_vote_at:'1'};
  told(data=>checkOperatorDashboard(data,ADMIN,CONFIG),value,['holder_rewards','limits',...under('limits',['max_fee_limit_sun','minimum_price_sun_per_million_energy_day','rental_terms','reward_policy','session_terms']),
    ...under('limits.rental_terms',Object.keys(value.limits.rental_terms)),...under('limits.reward_policy',Object.keys(value.limits.reward_policy)),
    ...under('limits.session_terms',Object.keys(value.limits.session_terms)),'rewards','rewards.source_available','rewards.eligible','rewards_maintenance','rewards_maintenance.enabled','maintenance','maintenance.jobs'],
    ['exit_requests',...under('rewards',['unclaimed_rewards_sun','voting_reward_liquid_sun','expected_stake_sun','min_stake_sun']),
      ...under('rewards_maintenance',['last_check_at','next_check_at','last_claim_check_at','last_vote_check_at','last_claim_at','last_vote_at'])]);
});
