import {readFailed} from './api.mjs';
const UINT=/^(0|[1-9][0-9]*)$/;
const HEX=/^41[0-9a-f]{40}$/;
function quantity(value,label) {
  if(value!==null&&(typeof value!=='string'||!UINT.test(value)))throw new Error('Invalid value: '+label+'.');
}
function optionalQuantities(object,names) {
  for(const name of names)if(Object.hasOwn(object||{},name))quantity(object[name],name);
}
/// The numbers of a part the operator always tells; null only where `unknown` says it may be.
function quantities(object,names,part,unknown=false) {
  if(!object||typeof object!=='object'||Array.isArray(object))throw new Error('Invalid value: '+part+'.');
  for(const name of names){
    if(object[name]===undefined||(object[name]===null&&!unknown))throw new Error('Invalid value: '+name+'.');
    quantity(object[name],name);
  }
}
export function canViewOperator(state) {
  return typeof state?.owner==='string'&&state.owner.length>0&&state.isAdmin===true;
}
/// The lists of the scopes an administrator alone is given (operations.mjs OP_LISTS).
export const ADMIN_LISTS=['users','usersDone','service','serviceDone'];
// All that is on the page by the role: the panels and the lists with the histories opened in them.
function dropOperatorData(state) {
  state.operator=null;state.operatorRewards=null;state.operatorSessions=null;state.operatorSessionsFailed=false;state.operatorWitnesses=null;state.operatorExits=null;state.operatorReleases=null;state.releaseTicks=null;state.operatorWitnessesFailed=false;state.operatorWitnessesLoading=false;
  for(const key of ADMIN_LISTS){
    state.ops?.lists.delete(key);
    for(const slot of [...(state.ops?.expanded.keys()||[])])if(slot.startsWith(key+'|'))state.ops.expanded.delete(slot);
  }
  // And what is held of the lists themselves (held-rows.mjs).
  for(const scope of [...(state.ops?.held?.keys()||[])])if(scope!=='mine')state.ops.held.delete(scope);
}
/// Takes the role from the page, with all that was shown by it. `state.roleTerm` counts the
/// times the role was given or lost: an answer or a refusal of a call made in one term is
/// nothing to another, though the owner and the session be the same.
export function clearOperatorRole(state) {
  if(state.isAdmin===true)state.roleTerm=(state.roleTerm||0)+1;
  state.isAdmin=false;state.operatorError=null;dropOperatorData(state);
  if(['operator-vote','operator-claim-stake','operator-setting','operator-exclusion','operator-release'].includes(state.confirm?.kind))state.confirm=null;
}
/// A call refused for lack of the administrator's right takes the role from the page —
/// if the page is still of the owner and the visit (`authEpoch`) the call was made for.
/// Another account chosen meanwhile, or the same signed in anew, is not answered for it.
export function roleRefused(state,error,{owner,authEpoch},getEpoch) {
  if(isOperatorPermissionError(error)&&state.owner===owner&&getEpoch()===authEpoch)clearOperatorRole(state);
}
export function acceptOperatorRole(state,session) {
  const allowed=typeof state.owner==='string'&&session?.owner===state.owner&&session?.is_admin===true;
  if(!allowed)clearOperatorRole(state);
  else if(state.isAdmin!==true){state.roleTerm=(state.roleTerm||0)+1;dropOperatorData(state);}
  state.isAdmin=allowed;state.operatorError=null;
  return allowed;
}
/// Asks the operator whose the session is and whether an administrator's: when the page is told
/// to read everything anew — the operator was started again, perhaps with other administrators.
/// `getEpoch` tells the visit and the term of the role: a word asked for in another is not taken.
export async function refreshRole({state,api,getEpoch}) {
  const owner=state.owner,epoch=getEpoch(),current=()=>state.owner===owner&&getEpoch()===epoch;
  try{
    const told=await api.rpc('session_info');
    if(!current())return {discarded:true};
    if(told?.authenticated!==true||told.owner!==owner||typeof told.is_admin!=='boolean')throw new Error('The operator did not return a verifiable session.');
    const had=canViewOperator(state);
    return {updated:true,given:acceptOperatorRole(state,told)&&!had};
  }catch(error){
    if(!current())return {discarded:true};
    // A session over is said where it is learnt (session-flow.mjs); anything else leaves the role as it was.
    readFailed(error);return {failed:true};
  }
}
export function isOperatorPermissionError(error) {
  return [401,403].includes(error?.status)||['unauthorized','forbidden','admin_required','not_admin'].includes(error?.code);
}
/// The tasks the operator is at: one of a group at most, each with all the page reads of it.
const JOB_GROUPS=['leases','exits','vote','claim','exclusion'];
function jobsWhole(maintenance) {
  const bad=()=>{throw new Error('Could not confirm the current tasks of the operator.');};
  const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value),named=value=>typeof value==='string'&&value!=='';
  if(!object(maintenance)||!Array.isArray(maintenance.jobs))bad();
  const groups=new Set();
  for(const job of maintenance.jobs){
    if(!object(job)||!JOB_GROUPS.includes(job.group)||groups.has(job.group)||!named(job.id)||!named(job.kind)||!named(job.status)||
      (job.txid!==null&&!(typeof job.txid==='string'&&/^[0-9a-f]{64}$/.test(job.txid)))||typeof job.indexed!=='boolean'||typeof job.solid!=='boolean')bad();
    groups.add(job.group);
  }
}
export function checkOperatorDashboard(data,owner,config) {
  if(!data||data.schema!==1||data.owner!==owner||data.is_admin!==true||
    data.network_id!==config.network_id||data.pool!==config.pool)
    throw new Error('Could not confirm the owner, network and pool of the operator panel.');
  if(!data.health||!data.voting||!data.resources||!data.operator_wallet||
    (data.voting.current_votes!==null&&!Array.isArray(data.voting.current_votes))||
    !Array.isArray(data.recent_actions))
    throw new Error('The operator returned incomplete panel data.');
  for(const flag of ['requires_attention','source_available','reorg_pending','signer_available'])
    if(typeof data.health[flag]!=='boolean')throw new Error('Could not confirm the operator state.');
  optionalQuantities(data.voting,['total_votes','used_votes','available_votes','unclaimed_rewards_sun']);
  if(!Object.hasOwn(data.voting,'total_votes'))throw new Error('Could not confirm the number of votes.');
  optionalQuantities(data.resources.state,['available_energy','available_stake_sun','unstake_needed_sun','used_stake_sun','exit_window_blocks','EnergyLimit','EnergyUsed','TotalEnergyLimit','TotalEnergyWeight','tronPowerLimit','tronPowerUsed']);
  optionalQuantities(data.operator_wallet,['balance_sun']);
  // The rewards contract is one of three things, whole: no contract; the
  // contract and what it holds; the contract and why that is unknown.
  const r=data.holder_rewards,bad=()=>{throw new Error('Invalid value: holder_rewards.');};
  if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).sort().join()!=='balance_sun,contract,error')bad();
  const failed=r.error!==null;
  if(failed&&(typeof r.error!=='object'||Array.isArray(r.error)||typeof r.error.category!=='string'||!r.error.category))bad();
  if(r.contract===null){if(r.balance_sun!==null||failed)bad();}
  else{
    if(typeof r.contract!=='string'||!HEX.test(r.contract))bad();
    if(failed?r.balance_sun!==null:(typeof r.balance_sun!=='string'||!UINT.test(r.balance_sun)))bad();
  }
  quantities(data.limits,['max_fee_limit_sun','minimum_price_sun_per_million_energy_day'],'limits');
  quantities(data.limits.reward_policy,['reward_holders_permille','reward_operator_permille'],'reward_policy');
  quantities(data.limits.rental_terms,['recovery_seconds','min_lease_seconds','min_order_energy','min_part_energy','first_fill_energy','next_fill_energy','discount_amount_permille','discount_full_amount_sun','discount_term_permille','discount_full_term_seconds','stake_headroom_permille','price_wait_seconds','max_active_orders'],'rental_terms');
  quantities(data.limits.session_terms,['session_idle_seconds','sessions_per_wallet','session_history_rows'],'session_terms');
  if(typeof data.rewards?.source_available!=='boolean'||typeof data.rewards.eligible!=='boolean')
    throw new Error('Could not confirm the availability of rewards.');
  quantities(data.rewards,['unclaimed_rewards_sun','voting_reward_liquid_sun','expected_stake_sun','min_stake_sun'],'rewards',true);
  if(typeof data.rewards_maintenance?.enabled!=='boolean')throw new Error('Could not confirm the hourly automation.');
  quantities(data.rewards_maintenance,['interval_secs','last_check_at','next_check_at','last_claim_check_at','last_vote_check_at','last_claim_at','last_vote_at'],'rewards_maintenance',true);
  jobsWhole(data.maintenance);
  // Null: the pool's exits cannot be read at the moment.
  if(data.exit_requests===undefined)throw new Error('Could not confirm the list of exit requests.');
  if(data.exit_requests){
    const x=data.exit_requests;
    quantity(x.count,'number of exit requests');quantity(x.open_total_sun,'total of exit requests');
    optionalQuantities(x.open_by_stage_sun,['waiting_resource','unstaking','ready']);
  }
  for(const row of data.voting.current_votes||[]){
    if(!HEX.test(row.sr))throw new Error('Invalid address in the current vote.');
    quantity(row.count,'SR votes');
  }
  return data;
}
export async function refreshOperator({state,api,getEpoch,force=false}) {
  if(!canViewOperator(state)||(!force&&state.route!=='operator'))return {skipped:true};
  const owner=state.owner,epoch=getEpoch(),network=state.config?.network_id,pool=state.config?.pool;
  const current=()=>canViewOperator(state)&&state.owner===owner&&getEpoch()===epoch&&
    state.config?.network_id===network&&state.config?.pool===pool;
  try{
    const result=await api.rpc('get_operator_dashboard');
    if(!current())return {discarded:true};
    state.operator=checkOperatorDashboard(result,owner,state.config);state.operatorError=null;
    return {updated:true};
  }catch(error){
    if(!current())return {discarded:true};
    if(isOperatorPermissionError(error)){state.operator=null;clearOperatorRole(state);return {revoked:true};}
    // A failed read of the panel is not told on the page: the last panel stays
    // (a lost connection is in the account line, anything else in the console).
    readFailed(error);return {failed:true};
  }
}
