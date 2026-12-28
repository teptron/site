import test from 'node:test';
import assert from 'node:assert/strict';
import {IntentLedger,ApiError} from '../public/api.mjs';
import {claimStakeTerms,createOperatorClaimActions,hasPendingOperatorClaim,hasPendingOperatorAction,refreshOperatorClaims,reconcileOperatorClaims} from '../public/operator-claim.mjs';
import {hasPendingOperatorVote} from '../public/operator-vote.mjs';
import {checkOperatorDashboard,clearOperatorRole} from '../public/operator.mjs';
import {renderOperatorPage} from '../public/operator-view.mjs';
import {renderApp} from '../public/views.mjs';
import {OWNER,POOL,SR,NETWORK,CONFIG,dashboard,job,authorizing} from './operator-fixture.mjs';
function ledger() {
  const data=new Map(),l=new IntentLedger({getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)});
  l.setScope(CONFIG);return l;
}
function fixture() {
  const state={owner:OWNER,isAdmin:true,route:'operator',operator:dashboard(),config:{...CONFIG},forms:{'operator-vote':{votes:[{sr:SR,count:'1'}],fee:'30'},'operator-claim-stake':{fee:'30'}},operatorIntents:[]};
  const l=ledger(),calls=[],toasts=[];let epoch=0,ids=0,signatures=0;
  // The page is under a session of the administrator; the wallet's proof names the action's nonce.
  const api={chosen:{owner:OWNER,tag:'ab'.repeat(8)},rpc:async(method,params,options)=>{
    calls.push({method,params,options});
    if(method==='get_operator_dashboard')return dashboard();
    return job(options.id,'prepared');
  }};
  const wallet={matches:owner=>owner===state.owner,verifyNetwork:async()=>{},signTransaction:async()=>{signatures++;throw new Error('must not sign wallet');}};
  const deps={state,api,wallet,ledger:l,authorizeAction:authorizing(l),working:(_label,work)=>work(),requireWallet:async()=>{
    if(l.unresolved(state.owner).length)throw new Error('unresolved');
  },getEpoch:()=>epoch,newIntent:(kind,summary,id)=>l.save({id,owner:state.owner,kind,summary,stage:'prepared',status:'prepared_only'}),
  requestId:()=>('claim-fixture-'+(++ids)),refresh:async()=>{},render:()=>{},toast:(text,type)=>toasts.push({text,type})};
  return {state,l,calls,api,deps,wallet,toasts,actions:createOperatorClaimActions(deps),setEpoch:v=>epoch=v,signatureCount:()=>signatures};
}
test('claim terms are fee-only and require exit-aware useful stake',()=>{
  assert.deepEqual(claimStakeTerms({fee:'30'},dashboard()),{fee_limit_sun:'30000000'});
  for(const change of [{eligible:false},{source_available:false},{expected_stake_sun:null},{expected_stake_sun:'999999'},{min_stake_sun:null}]){
    const d=dashboard();Object.assign(d.rewards,change);assert.throws(()=>claimStakeTerms({fee:'30'},d));
  }
  for(const fee of ['0','-1','1e3','1001'])assert.throws(()=>claimStakeTerms({fee},dashboard()));
  const d=dashboard();d.maintenance.jobs=[{group:'claim'}];assert.throws(()=>claimStakeTerms({fee:'30'},d),/previous Claim & Stake/);
  d.maintenance.jobs=['leases','exits','vote','exclusion'].map(group=>({group}));claimStakeTerms({fee:'30'},d);
});
test('claim preview integer/eligibility values are verified from backend',()=>{
  const d=dashboard();assert.equal(checkOperatorDashboard(d,OWNER,CONFIG),d);
  d.rewards.expected_stake_sun=1000000;assert.throws(()=>checkOperatorDashboard(d,OWNER,CONFIG));
  d.rewards.expected_stake_sun='1000000';d.rewards.eligible='true';assert.throws(()=>checkOperatorDashboard(d,OWNER,CONFIG));
});
test('claim prepare reviews fixed Energy without dispatch or signature',async()=>{
  const f=fixture();await f.actions.prepare();
  assert.equal(f.state.confirm.kind,'operator-claim-stake');
  assert.deepEqual(f.state.confirm.terms,{fee_limit_sun:'30000000'});
  assert.ok(f.state.confirm.details.some(([label,value])=>label==='Resource'&&value==='Energy'));
  assert.ok(f.state.confirm.details.some(([label])=>label==='Staking estimate'));
  assert.equal(f.calls.filter(r=>r.method==='request_operator_claim_stake').length,0);
  assert.equal(f.signatureCount(),0);
});
test('claim confirmation dispatches once with stable exact ID and no resource/recipient or wallet transaction signature',async()=>{
  const f=fixture();await f.actions.prepare();const c=f.state.confirm;
  await f.actions.confirm(c);
  const writes=f.calls.filter(r=>r.method==='request_operator_claim_stake');
  assert.equal(writes.length,1);assert.deepEqual(writes[0].params,{fee_limit_sun:'30000000'});
  assert.equal(writes[0].options.id,c.intentId);assert.equal(writes[0].options.mutation,true);
  assert.equal(f.l.all()[0].status,'prepared');assert.equal(f.state.confirm,null);assert.equal(f.signatureCount(),0);
});
test('a claim waits for the claim before it, not for a Vote; and a Vote not for a claim',async()=>{
  const f=fixture();f.l.save({id:'old-claim',owner:OWNER,kind:'operator_claim_stake',status:'submitted',stage:'observed'});
  assert.deepEqual([hasPendingOperatorAction,hasPendingOperatorClaim,hasPendingOperatorVote].map(pending=>pending(f.l,OWNER)),[true,true,false]);
  await assert.rejects(f.actions.prepare(),/previous Claim & Stake/);
  f.l.update('old-claim',{status:'solid'});f.l.save({id:'old-vote',owner:OWNER,kind:'operator_vote',status:'submitted',stage:'observed'});
  assert.deepEqual([hasPendingOperatorAction,hasPendingOperatorClaim,hasPendingOperatorVote].map(pending=>pending(f.l,OWNER)),[true,false,true]);
  await f.actions.prepare();assert.equal(f.state.confirm.kind,'operator-claim-stake');
});
test('the board shows every task of the operator; a form is held by a task of its own kind alone',()=>{
  const job=(group,kind)=>({group,kind,id:'job-'+group,status:'submitted',txid:null,indexed:false,solid:false});
  const page=(jobs,intents=[])=>{const d=dashboard();d.maintenance.jobs=jobs;
    return renderOperatorPage({owner:OWNER,isAdmin:true,route:'operator',operator:d,config:{...CONFIG},forms:{'operator-vote':{votes:[{sr:SR,count:'1'}],fee:'30'},'operator-claim-stake':{fee:'30'}},operatorIntents:intents});};
  const held=html=>[/disabled>Review the vote/.test(html),/disabled>Claim &amp; Stake — review/.test(html),html.split('IN PROGRESS NOW').length-1];
  assert.deepEqual(held(page([])),[false,false,0]);
  assert.deepEqual(held(page([job('leases','end_leases'),job('exits','unstake')])),[false,false,2]);
  assert.deepEqual(held(page([job('vote','vote_for_srs')])),[true,false,1]);
  assert.deepEqual(held(page([job('claim','claim_voting_rewards')])),[false,true,1]);
  const mine=kind=>[{id:'mine',owner:OWNER,kind,status:'submitted',stage:'observed'}];
  assert.deepEqual([held(page([],mine('operator_vote'))),held(page([],mine('operator_claim_stake')))],[[true,false,0],[false,true,0]]);
});
test('claim cannot dispatch after auth epoch or scope changes',async()=>{
  for(const change of ['epoch','owner','network','role']){
    const f=fixture();await f.actions.prepare();const c=f.state.confirm;
    if(change==='epoch')f.setEpoch(1);if(change==='owner')f.state.owner=SR;if(change==='network')f.state.config.network_id='bb'.repeat(32);if(change==='role')f.state.isAdmin=false;
    await assert.rejects(f.actions.confirm(c));
    assert.equal(f.calls.filter(r=>r.method==='request_operator_claim_stake').length,0);
  }
});
test('source or reserve change before confirmation rejects without dispatch',async()=>{
  const f=fixture();await f.actions.prepare();
  f.api.rpc=async method=>{assert.equal(method,'get_operator_dashboard');const d=dashboard();d.rewards.eligible=false;d.rewards.expected_stake_sun='0';return d;};
  await assert.rejects(f.actions.confirm(f.state.confirm));
  assert.equal(f.l.all()[0].stage,'prepared');
});
test('an estimate that moved goes back to the review, unsigned, and is confirmed anew; within a hundredth it stands',async()=>{
  const f=fixture();await f.actions.prepare();const c=f.state.confirm;
  const original=f.api.rpc;let stake='6000000';
  f.api.rpc=async(method,...rest)=>{const answer=await original(method,...rest);if(method==='get_operator_dashboard')answer.rewards.expected_stake_sun=stake;return answer;};
  const sent=()=>f.calls.filter(r=>r.method==='request_operator_claim_stake').length;
  await assert.rejects(f.actions.confirm(c),/The estimate has changed/);
  assert.deepEqual([sent(),f.state.confirm===c,c.details.find(([label])=>label==='Staking estimate')[1]],[0,true,'6 TRX']);
  stake='6050000';
  await f.actions.confirm(c);
  assert.equal(sent(),1);
});
test('unknown claim outcome keeps original pending ID across reload and never sends a second write',async()=>{
  const f=fixture();await f.actions.prepare();const id=f.state.confirm.intentId;
  const original=f.api.rpc;f.api.rpc=async(method,params,options)=>{
    if(method==='request_operator_claim_stake'){f.calls.push({method,params,options});throw new ApiError('lost',{unknown:true});}
    return original(method,params,options);
  };
  // No answer, and no clear word of the signed action either: the row waits, nothing is thrown.
  await f.actions.confirm(f.state.confirm);
  assert.equal(f.l.all()[0].id,id);assert.equal(f.l.all()[0].status,'submission_unknown');assert.equal(hasPendingOperatorClaim(f.l,OWNER),true);
  assert.deepEqual(f.toasts.map(t=>t.type),['warning']);
  f.api.rpc=async(method,params)=>{assert.equal(method,'get_operator_claim_stake');assert.equal(params.request_id,id);return job(id,'included');};
  // While it waits for its admission its id is not read as a job.
  assert.deepEqual(await refreshOperatorClaims({state:f.state,api:f.api,ledger:f.l,getEpoch:()=>0}),{updated:0});
  assert.equal(f.l.all()[0].status,'submission_unknown');
  // Known to be taken (get_action_submission, admin-submission.test.mjs), it is followed.
  f.l.update(id,{stage:'observed',status:'prepared',admitted:true});
  await refreshOperatorClaims({state:f.state,api:f.api,ledger:f.l,getEpoch:()=>0});
  assert.equal(f.l.all()[0].status,'included');assert.equal(f.calls.filter(r=>r.method==='request_operator_claim_stake').length,1);
});
test('failed finalized claim stays failed and releases local pending fence',()=>{
  const f=fixture();f.l.save({id:'claim',kind:'operator_claim_stake',owner:OWNER,status:'submitted'});
  // In a block not final it may still end otherwise: the fence holds and it is followed on.
  reconcileOperatorClaims(f.l,OWNER,[job('claim','failed')]);
  assert.equal(f.l.all()[0].status,'failed');assert.equal(f.l.all()[0].final,false);assert.equal(hasPendingOperatorClaim(f.l,OWNER),true);
  reconcileOperatorClaims(f.l,OWNER,[job('claim','failed',{solid:true})]);
  assert.equal(f.l.all()[0].status,'failed');assert.equal(f.l.all()[0].final,true);assert.equal(hasPendingOperatorClaim(f.l,OWNER),false);
});
test('passive missing claim remains unknown; old unsigned signer rejection resolves by exact ID',async()=>{
  const f=fixture();f.l.save({id:'claim',kind:'operator_claim_stake',owner:OWNER,status:'submission_unknown'});
  f.api.rpc=async(method,params)=>job(params.request_id,'not_found');
  await refreshOperatorClaims({state:f.state,api:f.api,ledger:f.l,getEpoch:()=>0});assert.equal(f.l.all()[0].status,'submission_unknown');
  f.api.rpc=async(method,params)=>job(params.request_id,'signer_rejected');
  await refreshOperatorClaims({state:f.state,api:f.api,ledger:f.l,getEpoch:()=>0});assert.equal(f.l.all()[0].status,'signer_rejected');assert.equal(hasPendingOperatorClaim(f.l,OWNER),false);
});
test('stale passive claim response cannot update another owner or epoch',async()=>{
  const f=fixture();f.l.save({id:'claim',kind:'operator_claim_stake',owner:OWNER,status:'submission_unknown'});
  f.api.rpc=async(method,params)=>{f.setEpoch(1);return job(params.request_id,'solid');};
  assert.deepEqual(await refreshOperatorClaims({state:f.state,api:f.api,ledger:f.l,getEpoch:f.deps.getEpoch}),{discarded:true});
  assert.equal(f.l.all()[0].status,'submission_unknown');
});
test('claim review and cache are erased on admin revocation',async()=>{
  const f=fixture();await f.actions.prepare();clearOperatorRole(f.state);
  assert.equal(f.state.confirm,null);assert.equal(f.state.operator,null);assert.equal(f.state.isAdmin,false);
});
test('admin reward panel distinguishes claim preview and hourly proportional skips',()=>{
  const f=fixture();const html=renderOperatorPage(f.state);
  assert.match(html,/Claim &amp; Stake/);assert.match(html,/Every hour/);assert.match(html,/keeping their proportions/);
  assert.match(html,/The vote distribution is already up to date/);assert.doesNotMatch(html,/Last reward claim/);
  f.state.operator.rewards.eligible=false;f.state.operator.rewards.expected_stake_sun='0';
  assert.match(renderOperatorPage(f.state),/disabled[^>]*>Claim &amp; Stake/);
  f.state.isAdmin=false;assert.doesNotMatch(renderOperatorPage(f.state),/claim-stake-fee/);
});
test('portfolio reconciliation never overwrites operator claim failed-finality status',()=>{
  const f=fixture();f.l.save({id:'claim',kind:'operator_claim_stake',owner:OWNER,status:'failed',stage:'observed'});
  f.l.reconcile(OWNER,{operations:[{id:'claim',status:'failed',solid:true,txid:'ab'.repeat(32)}]});
  assert.equal(f.l.all()[0].status,'failed');
});

test('hourly no-votes and rejected preflight have accurate static explanations',()=>{
  const f=fixture();f.state.operator.rewards_maintenance.skip_reason='no_existing_votes';
  assert.match(renderOperatorPage(f.state),/new addresses are not assigned automatically/);
  f.state.operator.rewards_maintenance.skip_reason='preflight_rejected';
  assert.match(renderOperatorPage(f.state),/The preliminary check of the action was rejected by the node/);
});
