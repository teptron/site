import {uint} from './format.mjs';
import {ApiError} from './api.mjs';
// An answer the page cannot read is unexpected: it goes to the console, and the last confirmed state is kept.
function fail() { throw new ApiError('The operator returned incomplete or invalid data. The last confirmed state is kept.',{code:'invalid_response'}); }
function integers(object,keys) {
  if (!object || typeof object!=='object') fail();
  for (const key of keys) { try { uint(object[key]); } catch { fail(); } }
}
function checkpoint(point) {
  if (!point || !Number.isSafeInteger(point.number)||point.number<0||!Number.isSafeInteger(point.time)||point.time<=0) fail();
}
// The state an answer was read of, by a number that only grows: the later of two is known by it.
function revision(data) { if (!Number.isSafeInteger(data.revision)||data.revision<0) fail(); }
// The rate of TEP, in every part the page reckons by.
function navOf(tep) { integers(tep?.nav,['numerator_sun','denominator_units','one_tep_units','one_tep_sun']); }
// A yield a year in percents: all of it, and its two parts.
function yieldOf(object) { for (const key of ['percent','growth_percent','rental_percent']) if (typeof object?.[key]!=='string'||!/^-?[0-9]+(\.[0-9]+)?$/.test(object[key])) fail(); }
function flags(object,keys) { for (const key of keys) if (typeof object?.[key]!=='boolean') fail(); }
// What the node was asked as the answer was made: it says who answered, and where the node did
// not, every number is told as null.
function fromNode(object,keys) {
  if (!object||typeof object!=='object') fail();
  if (object.source==='live_node') integers(object,keys);
  else if (object.source!=='unavailable'||keys.some(key=>object[key]!==null)) fail();
}
// A statement of rewards: its contract is an address or null, and every number is an
// integer or null — null where the source did not answer.
function rewardNumbers(object,keys) {
  if (!object||typeof object!=='object'||(object.contract!==null&&typeof object.contract!=='string')) fail();
  for (const key of keys) if (object[key]!==null) integers(object,[key]);
  flags(object,['source_available']);
}
// Every part is always told: a part that is missing is a fault. Null is a word of its own — the
// number is not known at the moment — and is taken only where the operator may say it.
export function checkDashboard(data,config) {
  if (!data || data.network_id!==config.network_id || data.pool!==config.pool) fail();
  checkpoint(data.head);checkpoint(data.solid);revision(data);
  integers(data.energy,['available_energy','delegated_energy_estimate','total_energy_estimate','total_energy_limit','total_energy_weight']);
  integers(data.tep,['total_supply','total_assets_sun','accounted_liquid_sun','non_liquid_sun','total_reserved_sun','ready_liabilities_sun']);
  navOf(data.tep);
  // How many orders are open; the orders themselves come by the page (get_book).
  if (!Number.isSafeInteger(data.open_orders)||data.open_orders<0||!Array.isArray(data.release_schedule?.points)) fail();
  // The yield and the time it is of; until it can be told, why.
  const apy=data.tep.apy;
  if (!apy||typeof apy.status!=='string'||!apy.status||(apy.percent!==null&&typeof apy.percent!=='string')) fail();
  if (apy.status==='available') { yieldOf(apy); if (!Number.isSafeInteger(apy.window_ms)||apy.window_ms<=0) fail(); }
  integers(data.release_schedule,['expired_pending_release_sun']);
  for (const p of data.release_schedule.points) {
    integers(p,['release_energy_estimate']);
    if (!Number.isSafeInteger(p.from_time_ms)||!Number.isSafeInteger(p.to_time_ms)||p.to_time_ms<=p.from_time_ms) fail();
  }
  integers(data,['minimum_price_sun_per_million_energy_day']);
  integers(data.rental_terms,['recovery_seconds','min_lease_seconds','min_order_energy','min_part_energy','first_fill_energy','next_fill_energy','discount_amount_permille','discount_full_amount_sun','discount_term_permille','discount_full_term_seconds','stake_headroom_permille']);
  // What an execution costs; null while the node does not give the network's prices.
  if (data.fill_cost!==null) integers(data.fill_cost,['energy_fee_sun','first_fee_limit_sun','next_fee_limit_sun','network_fee_sun','first_cost_sun','next_cost_sun','release_cost_sun','release_budget_sun']);
  // How long the network keeps unstaked TRX; null where the node does not name it.
  if (data.unstake_delay_days!==null) integers(data,['unstake_delay_days']);
  // How the payments of renters are shared.
  integers(data.reward_policy,['reward_holders_permille','reward_operator_permille']);
  // The rewards of the holders: the contract the pool names (null: none) and its totals,
  // which are null while they cannot be read.
  rewardNumbers(data.rewards,['accrued_all_sun','taken_all_sun','unshared_sun','scheduled_sun']);
  // How often they are counted and when they last were; null while that cannot be read, or was not yet.
  const {period_seconds:period,snapshot_time_ms:counted}=data.rewards;
  if (period!==null&&(!Number.isSafeInteger(period)||period<=0)) fail();
  if (counted!==null&&(!Number.isSafeInteger(counted)||counted<0)) fail();
  // What rentals paid, by the dates it is shared on; null while it cannot be read.
  const schedule=data.rewards.schedule;
  if (schedule!==null) {
    // Each date a midnight UTC a Date can hold, one after another; the time its part is shared
    // from within it; and all of them with what is later what the operator says is scheduled.
    const DAY=86400000;
    if (typeof schedule!=='object'||!Array.isArray(schedule.dates)||!schedule.dates.length||schedule.dates.length>31) fail();
    integers(schedule,['later_sun']);integers(data.rewards,['scheduled_sun']);
    let last=-1,sum=BigInt(schedule.later_sun);
    for (const d of schedule.dates) {
      if (!d||typeof d!=='object') fail();
      integers(d,['amount_sun']);
      if (!Number.isSafeInteger(d.date_ms)||d.date_ms<=last||d.date_ms%DAY!==0||d.date_ms>8.64e15-DAY||
        !Number.isSafeInteger(d.distribute_at_ms)||d.distribute_at_ms<d.date_ms||d.distribute_at_ms-d.date_ms>=DAY) fail();
      last=d.date_ms;sum+=BigInt(d.amount_sun);
    }
    if (sum!==BigInt(data.rewards.scheduled_sun)) fail();
    // The day the schedule is told on, and what it gave on the seven days before it and on the
    // day itself, one after another; a day not named gave nothing.
    const today=schedule.today_ms,past=schedule.released;
    if (!Number.isSafeInteger(today)||today<0||today%DAY!==0||today>8.64e15-8*DAY||!Array.isArray(past)||past.length>8) fail();
    let before=today-7*DAY-1;
    for (const d of past) {
      if (!d||typeof d!=='object') fail();
      integers(d,['amount_sun']);
      if (!Number.isSafeInteger(d.date_ms)||d.date_ms<=before||d.date_ms>today||d.date_ms%DAY!==0||BigInt(d.amount_sun)===0n) fail();
      before=d.date_ms;
    }
  }
  // When a new exit would be payable, by its size; null while there is no estimate.
  if (data.exit_schedule!==null) {
    if (!Array.isArray(data.exit_schedule?.steps)) fail();
    for (const s of data.exit_schedule.steps) { integers(s,['exit_sun']); if (!Number.isSafeInteger(s.ready_at_ms)) fail(); }
    // What the requests on their way still wait for, by their group; no time where it cannot be told.
    if (!Array.isArray(data.exit_schedule.waiting)) fail();
    for (const w of data.exit_schedule.waiting) {
      if (!w||typeof w.epoch!=='string'||!w.epoch||(w.ready_at_ms!==null&&!Number.isSafeInteger(w.ready_at_ms))) fail();
      integers(w,['missing_sun']);
    }
  }
  // The yield by UTC date, one after another; a date that cannot be told is left out.
  if (!Array.isArray(data.tep.apy_days)||data.tep.apy_days.length>15) fail();
  let told=-1;
  for (const day of data.tep.apy_days) {
    yieldOf(day);
    if (!Number.isSafeInteger(day.date_ms)||day.date_ms<=told||day.date_ms%86400000!==0) fail();
    told=day.date_ms;
  }
  return data;
}
// A page of the public book — of the open orders, or of those that are over and delivered Energy: the same
// terms in both, energy being what is still wanted in the one and what was delivered in the other.
// The next page follows `next`: of the open book a sealed token (hex), of the book of orders
// that are over a place in the order of ending (a decimal string); null on the last page.
export function checkCompletedBook(data,open=false) {
  if (!data || data.schema!==1 || !Array.isArray(data.rows) || !Number.isSafeInteger(data.total) || data.total<0 ||
    !Number.isSafeInteger(data.limit) || data.limit<1 || data.rows.length>data.limit) fail();
  // A token is the hex of a nonce, a sealed place and its tag (76 to 330 digits).
  if (data.next!==null&&(typeof data.next!=='string'||!(open?/^(?:[0-9a-f]{2}){38,165}$/:/^[1-9][0-9]{0,18}$/).test(data.next))) fail();
  for (const row of data.rows) integers(row,['energy','lease_seconds','price_sun_per_million_energy_day']);
  // An open order's row says whether it is over and only being confirmed.
  if (open&&data.rows.some(row=>typeof row.confirming!=='boolean')) fail();
  return data;
}
// An own order: its terms and what is left of it. How many executions were permitted and used is
// told of an open one alone, null of any other.
function ownOrder(row) {
  if (!row||typeof row.id!=='string'||typeof row.status!=='string'||!row.status||typeof row.receiver!=='string'||!Number.isSafeInteger(row.expires_at_ms)) fail();
  integers(row,['energy','remaining_energy','lease_seconds','price_sun_per_million_energy_day','remaining_budget_sun','remaining_fee_sun','release_reserve_sun','paid_sun']);
  if (row.min_part_energy!==null) integers(row,['min_part_energy']);
  for (const key of ['max_fills','fills_used']) if (row[key]!==null&&(!Number.isSafeInteger(row[key])||row[key]<0)) fail();
}
export function checkPortfolio(data,owner) {
  if (!data || data.owner!==owner || !Array.isArray(data.orders)||!Array.isArray(data.operations)) fail();
  // The orders and operations asked for by name, and the name the open orders go on from.
  for (const key of ['named_orders','named_operations'])
    if (!Array.isArray(data[key])||data[key].some(row=>!row||typeof row.id!=='string')) fail();
  if (data.orders_next!==null&&typeof data.orders_next!=='string') fail();
  for (const row of [...data.orders,...data.named_orders]) ownOrder(row);
  fromNode(data.wallet,['trx_balance_sun','energy_limit','energy_used']);
  integers(data.account,['balance']);
  if (!data.account.deposits||typeof data.account.deposits!=='object') fail();
  // Null: the pool names no deposit yet.
  if (data.account.related_deposit!==null&&typeof data.account.related_deposit!=='string') fail();
  for (const deposit of Object.values(data.account.deposits)) {
    integers(deposit,['balanceSun','available_sun','reserved_sun','release_reserved_sun','withdrawing_sun']);
    flags(deposit,['reconciliation_required']);
  }
  // The Energy of the deposit is read from the node as the answer is made: where the node
  // did not answer, the operator says so and gives no numbers. Null: there is no deposit yet.
  const energy=data.account.deposit_energy;
  if (energy!==null) {
    fromNode(energy,['energy_limit','energy_used','delegated_stake_sun','free_stake_sun']);
    // The withdrawal fee is null also where the node did not give the network's prices.
    if (energy.withdrawal_fee_sun!==null&&energy.source==='unavailable') fail();
    if (energy.withdrawal_fee_sun!==null) integers(energy,['withdrawal_fee_sun']);
  }
  return data;
}
export function checkTepStatus(data,owner) {
  if (!data || data.owner!==owner || !Array.isArray(data.exit_tickets)) fail();
  revision(data);
  integers(data,['balance','estimated_value_sun']);
  navOf(data.tep);
  // What may be done with a request is the operator's word, yes or no.
  for (const row of data.exit_tickets) {
    integers(row,['assets_sun']);flags(row,['can_cancel','can_withdraw']);
    if (typeof row.id!=='string'||!row.id||!['waiting_resource','unstaking','ready'].includes(row.stage)) fail();
  }
  rewardNumbers(data.rewards,['accrued_sun','taken_sun','available_sun']);
  // Whether this address is counted; null while it cannot be read.
  if (data.rewards.excluded!==null) flags(data.rewards,['excluded']);
  return data;
}
