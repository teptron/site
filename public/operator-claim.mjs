import {at,parseUnits,formatUnits} from './format.mjs';
import {estimateStands} from './review.mjs';
import {canViewOperator,checkOperatorDashboard,roleRefused} from './operator.mjs';
import {operatorJobFinal,OPERATOR_VOTE_FAILURES,reconcileOperatorJobs,followOperatorJobs,confirmProvenAction} from './operator-vote.mjs';
export const STAKE_CHANGED='The estimate has changed. Nothing was signed: check the new one and confirm again.';
const UINT=/^(0|[1-9][0-9]*)$/;
const MAX_I64=9223372036854775807n;
const UNKNOWN=new Set(['unknown','submission_unknown','reconciliation_required']);
export function hasPendingOperatorClaim(ledger,owner) {
  return ledger.forOwner(owner).some(row=>row.kind==='operator_claim_stake'&&!operatorJobFinal(row));
}
export function hasPendingOperatorAction(ledger,owner) {
  return ledger.forOwner(owner).some(row=>['operator_vote','operator_claim_stake'].includes(row.kind)&&!operatorJobFinal(row));
}
// The operator is at a Claim & Stake, whoever asked for it. Its other work holds none back.
export function claimRuns(dashboard) { return dashboard.maintenance.jobs.some(job=>job.group==='claim'); }
export function claimStakeTerms(form,dashboard) {
  const rewards=dashboard?.rewards;
  if(dashboard?.health?.source_available!==true||rewards?.source_available!==true||rewards?.eligible!==true||
    typeof rewards.expected_stake_sun!=='string'||!UINT.test(rewards.expected_stake_sun))
    throw new Error('No confirmed data about rewards for staking.');
  if(dashboard.health.reorg_pending)throw new Error('Wait until the chain reconciliation is complete.');
  if(!dashboard.health.signer_available)throw new Error('The operator signature is temporarily unavailable.');
  if(claimRuns(dashboard))throw new Error('Wait for the result of the previous Claim & Stake first.');
  const minimum=rewards.min_stake_sun;
  if(typeof minimum!=='string'||!UINT.test(minimum)||BigInt(minimum)<1n)
    throw new Error('Could not confirm the minimum staking amount.');
  if(BigInt(rewards.expected_stake_sun)<BigInt(minimum))
    throw new Error('There are no rewards available for staking right now, given the exit requests.');
  return at('fee',()=>{
    const fee_limit_sun=parseUnits(form.fee,6,'Fee limit');
    if(BigInt(fee_limit_sun)<=0n||BigInt(fee_limit_sun)>MAX_I64)
      throw new Error('Enter a positive fee limit.');
    if(BigInt(fee_limit_sun)>BigInt(dashboard.limits.max_fee_limit_sun))
      throw new Error('The fee limit exceeds the maximum the operator allows.');
    return {fee_limit_sun};
  });
}
// A Claim & Stake the operator took is a job, followed as every job of an
// administrator's action is (operator-vote.mjs).
export function reconcileOperatorClaims(ledger,owner,rows) { reconcileOperatorJobs(ledger,owner,'operator_claim_stake',rows); }
export function refreshOperatorClaims(deps) { return followOperatorJobs({...deps,kind:'operator_claim_stake',read:'get_operator_claim_stake'}); }
export function createOperatorClaimActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch,newIntent,requestId,refresh,render,toast,verifyNetwork=expected=>wallet.verifyNetwork(expected)}) {
  const guard=confirmation=>{
    if(!canViewOperator(state)||state.owner!==confirmation.owner||getEpoch()!==confirmation.authEpoch||
      state.config.network_id!==confirmation.networkId||state.config.pool!==confirmation.pool||
      !wallet.matches(confirmation.owner))
      throw new Error('The administrator or network changed. Claim & Stake was not sent.');
  };
  return {
    prepare:()=>working('Checking the pool rewards…',async()=>{
      await requireWallet();if(!canViewOperator(state))throw new Error('A confirmed administrator right is required.');
      if(hasPendingOperatorClaim(ledger,state.owner))throw new Error('Wait for the result of the previous Claim & Stake first.');
      const owner=state.owner,epoch=getEpoch(),networkId=state.config.network_id,pool=state.config.pool;
      try{
        const current=checkOperatorDashboard(await api.rpc('get_operator_dashboard'),owner,{network_id:networkId,pool});
        guard({owner,authEpoch:epoch,networkId,pool});state.operator=current;
        const terms=claimStakeTerms(state.forms['operator-claim-stake'],current);
        const intent=newIntent('operator_claim_stake','Claim & Stake of rewards',requestId('operator-claim-stake'));
        state.confirm={kind:'operator-claim-stake',title:'Claim & Stake into Energy',intentId:intent.id,owner,authEpoch:epoch,networkId,pool,terms,estimate:current.rewards.expected_stake_sun,
          details:[['Network',networkId],['Pool',pool],['Staking estimate',formatUnits(current.rewards.expected_stake_sun,6,6)+' TRX'],['Resource','Energy'],['Fee limit',formatUnits(terms.fee_limit_sun,6,6)+' TRX']],
          note:'You will confirm the action in TronLink. In one transaction the operator claims the rewards and stakes the available amount into Energy. Exit requests have priority. The estimate may change before execution; the funds stay in the backing of the pool.'};
      }catch(error){roleRefused(state,error,{owner,authEpoch:epoch},getEpoch);throw error;}
    }),
    confirm:confirmation=>confirmation?.refused?undefined:working('Passing Claim & Stake to the operator…',async()=>{
      try{
        let authorization;
        try{
        await requireWallet();guard(confirmation);
        const fresh=checkOperatorDashboard(await api.rpc('get_operator_dashboard'),confirmation.owner,{network_id:confirmation.networkId,pool:confirmation.pool});
        guard(confirmation);state.operator=fresh;
        const fee=formatUnits(confirmation.terms.fee_limit_sun,6,6).replaceAll(' ','');
        const normalized=claimStakeTerms({fee},fresh);
        if(JSON.stringify(normalized)!==JSON.stringify(confirmation.terms))throw new Error('The fee limit changed.');
        // The estimate shown is what is agreed to, within a hundredth: moved more, it is shown first.
        if(!estimateStands(confirmation.estimate,fresh.rewards.expected_stake_sun)){
          confirmation.estimate=fresh.rewards.expected_stake_sun;
          confirmation.details=confirmation.details.map(([label,shown])=>[label,label==='Staking estimate'?formatUnits(confirmation.estimate,6,6)+' TRX':shown]);
          throw new Error(STAKE_CHANGED);
        }
        await verifyNetwork(confirmation.networkId);guard(confirmation);
        authorization=await authorizeAction({method:'request_operator_claim_stake',params:confirmation.terms,id:confirmation.intentId});
        guard(confirmation);
        }catch(error){roleRefused(state,error,confirmation,getEpoch);throw error;}
        await confirmProvenAction({state,api,ledger,confirmation,getEpoch,method:'request_operator_claim_stake',authorization,job:'get_operator_claim_stake',kind:'operator_claim_stake',toast,refresh,
          said:status=>toast(OPERATOR_VOTE_FAILURES.has(status)?'Claim & Stake failed. Check the task status.':status==='solid'?'Claim & Stake is confirmed as final.':UNKNOWN.has(status)?'The result of Claim & Stake is being checked.':'The Claim & Stake request was accepted. Follow the confirmation in the operator tasks.',OPERATOR_VOTE_FAILURES.has(status)?'danger':'success')});
      }finally{render();}
    })
  };
}
