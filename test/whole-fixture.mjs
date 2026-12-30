// What the operator always tells, whole, for the tests that are not about it: a pool whose terms
// bound nothing, whose costs are not known and which has no rewards contract.
export const TERMS={recovery_seconds:'0',min_lease_seconds:'1',min_order_energy:'1',min_part_energy:'1',first_fill_energy:'97000',next_fill_energy:'68000',discount_amount_permille:'0',discount_full_amount_sun:'1',discount_term_permille:'0',discount_full_term_seconds:'1',stake_headroom_permille:'0'};
/// The rewards of the holders as the dashboard tells them.
export const rewards=(over={})=>({contract:null,schedule:null,period_seconds:null,snapshot_time_ms:null,accrued_all_sun:null,taken_all_sun:null,unshared_sun:null,scheduled_sun:null,
  reward_holders_permille:'0',source_available:true,...over});
/// The rewards of one holder as the TEP status tells them.
export const holder=(over={})=>({contract:null,accrued_sun:null,taken_sun:null,available_sun:null,excluded:null,source_available:true,...over});
/// The yield of a pool too young to tell it.
export const NO_YIELD={status:'insufficient_history',percent:null};
/// The holder's own wallet as the node told it, and as told when it did not answer.
export const wallet=(over={})=>({trx_balance_sun:'7000000',energy_limit:'0',energy_used:'0',source:'live_node',...over});
export const NO_WALLET=wallet({trx_balance_sun:null,energy_limit:null,energy_used:null,source:'unavailable'});
/// A request to redeem that can still be turned back.
export const ticket=(over={})=>({id:'1',assets_sun:'1',epoch:'1',epoch_sealed:false,epoch_ready:false,stage:'waiting_resource',status:'waiting_resource',can_cancel:true,can_withdraw:false,...over});
/// The TEP status of `owner`, who holds none of a pool of the rate one to one.
export const NAV={numerator_sun:'1',denominator_units:'1',one_tep_units:'1',one_tep_sun:'1'};
export const status=(owner,over={})=>({owner,revision:1,balance:'0',estimated_value_sun:'0',tep:{nav:NAV},exit_tickets:[],rewards:holder(),...over});
/// The parts of the dashboard beside the chain, the Energy and the TEP.
export const SAID={revision:1,minimum_price_sun_per_million_energy_day:'0',rental_terms:TERMS,fill_cost:null,unstake_delay_days:null,exit_schedule:null,
  reward_policy:{reward_holders_permille:'0',reward_operator_permille:'1000'},rewards:rewards()};
/// What an execution costs, from its limits.
export const cost=(over={})=>({first_energy:'97000',next_energy:'68000',energy_fee_sun:'100',margin_permille:'100',
  first_cost_sun:'9700000',next_cost_sun:'6800000',first_fee_limit_sun:'10670000',next_fee_limit_sun:'7480000',network_fee_sun:'640000',release_cost_sun:'2180000',release_budget_sun:'2400000',...over});
/// An own order as the portfolio tells it.
export const ownOrder=(id,over={})=>({id,status:'active',receiver:'41'+'aa'.repeat(20),energy:'100000',remaining_energy:'100000',lease_seconds:'86400',
  price_sun_per_million_energy_day:'60000000',remaining_budget_sun:'5',remaining_fee_sun:'1',release_reserve_sun:'0',max_fills:2,min_part_energy:'500000',paid_sun:'0',fills_used:0,expires_at_ms:1898000000000,...over});
/// The deposit's Energy as the node told it, and as told when it did not answer.
export const depositEnergy=(over={})=>({energy_limit:'0',energy_used:'0',delegated_stake_sun:'0',free_stake_sun:'0',withdrawal_fee_sun:null,source:'live_node',...over});
export const NO_ENERGY=depositEnergy({energy_limit:null,energy_used:null,delegated_stake_sun:null,free_stake_sun:null,source:'unavailable'});
