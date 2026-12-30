import {escapeHtml as e,formatUnits as amount,number,short,dateTime,statusInfo,tronAddress} from './format.mjs';
import {canViewOperator} from './operator.mjs';
import {operationsCard} from './operations.mjs';
import {SETTINGS,settingShown,settingHint} from './operator-settings.mjs';
/// The tabs of the operator page; anything else is the overview.
export const OPERATOR_TABS=['overview','service','users','rewards','sessions','settings'];
import {operatorRewardsView} from './operator-rewards.mjs';
import {operatorSessionsView} from './operator-sessions.mjs';
import {operatorWitnessesView} from './operator-witnesses.mjs';
import {operatorExitsView} from './operator-exits.mjs';
import {operatorReleasesView} from './operator-releases.mjs';
import {operatorVoteStatus,operatorVoteReason,operatorJobFinal} from './operator-vote.mjs';
import {claimRuns} from './operator-claim.mjs';
function empty(title,note) {
  return '<section class="card operator-empty"><h2>'+e(title)+'</h2><p class="muted">'+e(note)+'</p></section>';
}
function stat(label,value,unit,note) {
  return '<article class="stat"><span class="eyebrow">'+e(label)+'</span><div class="stat-value">'+e(value)+'<span>'+e(unit)+'</span></div><p class="muted">'+e(note)+'</p></article>';
}
function row(label,value) {return '<div class="detail-row"><span>'+e(label)+'</span><strong>'+e(value)+'</strong></div>';}
function status(value) {
  const custom={signer_rejected:['Operator signature rejected','danger'],queued:['Queued','pending'],pending:['Awaiting processing','pending'],preparing:['Being prepared','pending'],signing:['Signature is being prepared','pending'],broadcast:['Sent','pending'],retry:['Awaiting a retry by the operator','pending']};
  const [label,style]=custom[value]||statusInfo(value);
  return '<span class="status '+e(style)+'">'+e(label)+'</span>';
}
function address(value,shown=short(value,10)) {
  return value?'<button type="button" class="copy-link" data-action="copy" data-value="'+e(tronAddress(value))+'"><code>'+e(shown)+'</code></button>':'<span class="muted">—</span>';
}
// The pool's and the operator's own: whole, to be read and pasted elsewhere without a mistake.
function wholeAddress(label,value) {
  return '<div class="detail-row"><span>'+e(label)+'</span>'+address(value,tronAddress(value))+'</div>';
}
function kind(value) {
  value=String(value||'').replace(/^maintenance\./,'');
  return ({operator_claim_stake:'Claim & Stake into Energy',manual_claim_stake:'Manual Claim & Stake',claim_voting_rewards:'Claim & Stake into Energy',vote:'Voting',operator_vote:'Voting',manual_vote:'Manual vote',vote_for_srs:'Voting',end_leases:'Energy release',collect_unfrozen:'TRX withdrawal after unstaking',settle_epochs:'Processing of exit requests',delegate:'Energy delegation',undelegate:'Energy release',release:'Energy release',unstake:'Unstake',withdraw:'Withdrawal after unstaking',collect:'Reward claim',collect_rewards:'Reward claim',stake:'Stake',set_excluded:'Rewards exclusion'})[value]||value||'Task';
}
function tasks(data,state) {
  const counts=Object.entries(data.operation_counts||{}).map(([key,value])=>'<span>'+e(statusInfo(key)[0])+': <strong>'+e(number(value))+'</strong></span>').join('');
  const jobs=(data.recent_actions||[]).map(job=>({...job,reasonCode:(state.operatorIntents||[]).find(item=>item.id===job.operation_id)?.reasonCode})),running=data.maintenance.jobs;
  for(const item of state.operatorIntents||[]){
    if(['expired','signer_rejected','failed','rejected'].includes(item.status)&&!jobs.some(job=>job.operation_id===item.id))
      jobs.push({operation_id:item.id,kind:item.kind==='operator_claim_stake'?'manual_claim_stake':'manual_vote',status:item.status,reasonCode:item.reasonCode,txid:item.txid||null,indexed:false,solid:false});
  }
  const pendingNote=running.map(pending=>'<div class="operator-pending"><div><span class="eyebrow">IN PROGRESS NOW</span><strong>'+e(kind(pending.kind))+'</strong></div>'+status(operatorVoteStatus(pending))+(pending.txid?address(pending.txid):'<span class="small muted">The transaction has not been sent yet</span>')+'</div>').join('');
  const local=(state.operatorIntents||[]).filter(item=>!operatorJobFinal(item)&&!jobs.some(job=>job.operation_id===(item.operationId||item.id)));
  const unobserved=local.map(item=>'<div class="notice warning"><div><strong>The result of the action is being checked</strong><p>Request '+e(short(item.id,12))+' is saved. A refresh checks its result; it is not sent again.</p></div></div>').join('');
  return '<section class="card operator-tasks"><div class="section-heading"><div><h2>Current and recent tasks</h2></div><span class="count">'+jobs.length+'</span></div>'+
    pendingNote+unobserved+(counts?'<div class="operator-counts">'+counts+'</div>':'')+
    '<div class="table-scroll"><table><thead><tr><th>Time</th><th>Action</th><th>Status</th><th>Block / transaction</th></tr></thead><tbody>'+
    (jobs.length?jobs.map(job=>'<tr><td class="nowrap">'+e(dateTime(job.created_at_ms))+'</td><td><strong>'+e(kind(job.kind))+'</strong><small>'+e(short(job.operation_id,10))+'</small>'+(['failed','rejected','expired','signer_rejected'].includes(job.status)&&String(job.kind||'').includes('vote')?'<small class="danger-text">'+e(operatorVoteReason(job))+'</small>':job.error?'<small class="danger-text">'+e(job.error.category||'Operation error')+'</small>':'')+'</td><td>'+status(operatorVoteStatus(job))+(job.solid&&['failed','rejected','expired','signer_rejected'].includes(job.status)?'<small>The block is confirmed as final</small>':'')+'</td><td>'+(job.block_number!=null?'<small>Block '+e(number(job.block_number))+'</small>':'')+(job.txid?address(job.txid):'<span class="small muted">Not sent yet</span>')+'</td></tr>').join(''):'<tr><td colspan="4"><div class="table-empty">No tasks yet.</div></td></tr>')+
    '</tbody></table></div><p class="small muted table-note">Accepting the request, sending, inclusion in a block and final confirmation are separate steps.</p></section>';
}
function voting(data,state) {
  const f=state.forms['operator-vote'],votes=data.voting,witnesses=state.operatorWitnesses?.rows||[];
  const waiting=(state.operatorIntents||[]).some(item=>item.kind==='operator_vote'&&!operatorJobFinal(item))||data.maintenance.jobs.some(job=>job.group==='vote');
  const ready=data.health.source_available&&data.health.signer_available&&!data.health.reorg_pending&&votes.total_votes!==null;
  const reason=waiting?'The previous vote is still being processed.':!ready?'Voting is available once current data is received and the operator signature is connected.':'';
  const current=votes.current_votes?.length?votes.current_votes.map(v=>'<div class="detail-row"><span>'+address(v.sr)+'</span><strong>'+e(number(v.count))+' votes</strong></div>').join('') :votes.current_votes===null||votes.total_votes===null?'<p class="muted">Current votes are not available yet.</p>':'<p class="muted">The pool has not voted for an SR yet.</p>';
  const options=witnesses.map(w=>'<option value="'+e(tronAddress(w.address))+'">'+e((w.url||short(w.address,8))+' · '+number(w.vote_count)+' network votes')+'</option>').join('');
  const rows=f.votes.map((item,index)=>'<div class="vote-row"><label class="field vote-sr"><span>SR '+(index+1)+'</span><div class="input-wrap"><input id="vote-sr-'+index+'" name="sr" data-vote-index="'+index+'" list="operator-witnesses" value="'+e(item.sr)+'" placeholder="SR address · T…" autocomplete="off" required></div></label><label class="field vote-count"><span>Votes</span><div class="input-wrap"><input id="vote-count-'+index+'" name="count" data-vote-index="'+index+'" value="'+e(item.count)+'" inputmode="numeric" pattern="[1-9][0-9]*" placeholder="0" autocomplete="off" required></div></label><button type="button" class="icon-button vote-remove" data-action="vote-remove" data-index="'+index+'" aria-label="Remove SR '+(index+1)+'"'+(f.votes.length===1||state.busy?' disabled':'')+'>×</button></div>').join('');
  return '<div class="two-column operator-voting"><section class="card"><div class="section-heading"><div><h2>Current distribution</h2></div></div>'+current+
    '<div class="operator-vote-totals">'+row('Total votes',number(votes.total_votes))+row('Used',number(votes.used_votes))+row('Free',number(votes.available_votes))+row('Unclaimed rewards',amount(votes.unclaimed_rewards_sun,6,6)+' TRX')+'</div>'+
    (votes.error?'<p class="small danger-text">Voting data is temporarily incomplete.</p>':'')+
    '<p class="small muted">The votes belong to the stake of the pool. They are accounted separately from Energy.</p></section>'+
    '<section class="card operator-vote-form"><h2>Change votes</h2><p class="muted">Choose SRs from the list below or enter their addresses, with the number of votes for each. This list fully replaces the previous one.</p>'+
    '<form data-form="operator-vote"><datalist id="operator-witnesses">'+options+'</datalist>'+rows+
    '<button type="button" class="button text" data-action="vote-add"'+(f.votes.length>=30||state.busy?' disabled':'')+'>+ Add SR</button>'+
    '<label class="field"><span>Fee limit</span><div class="input-wrap"><input id="vote-fee" name="fee" value="'+e(f.fee)+'" inputmode="decimal" autocomplete="off" required><span>TRX</span></div></label>'+
    '<p class="small muted">Operator maximum: '+e(amount(data.limits.max_fee_limit_sun,6,6))+' TRX. The transaction is signed by the operator; the limit is shown before the Vote.</p>'+
    (reason?'<p class="small warning-text">'+e(reason)+'</p>':'')+
    '<button type="submit" class="button primary wide"'+(state.busy||waiting||!ready?' disabled':'')+'>Review the vote</button></form></section></div>'+operatorWitnessesView(state);
}

const REWARD_SKIP={
  no_rewards:'No rewards to stake yet.',
  no_stakeable_rewards:'No rewards to stake yet.',
  below_minimum:'The available amount is below the minimum stake.',
  below_min_stake:'The available amount is below the minimum stake.',
  below_minimum_stake:'The available amount is below the minimum stake.',
  exit_reserves:'The funds are needed for exit requests right now.',
  exit_priority:'The funds are needed for exit requests right now.',
  no_votes:'The pool has not chosen an SR yet: new addresses are not assigned automatically.',
  no_current_votes:'The pool has not chosen an SR yet: new addresses are not assigned automatically.',
  no_existing_votes:'The pool has not chosen an SR yet: new addresses are not assigned automatically.',
  preflight_rejected:'The preliminary check of the action was rejected by the node.',
  unchanged:'The vote distribution is already up to date.',
  votes_unchanged:'The vote distribution is already up to date.',
  not_due:'Waiting for the next hourly check.',
  waiting_confirmation:'The operator is waiting for the confirmation of the current transaction.',
  source_unavailable:'Current reward data is temporarily unavailable.'
};
function rewardSkip(code) {return code?(REWARD_SKIP[code]||'No new action is needed right now.'):'';}
function rewards(data,state) {
  const r=data.rewards,a=data.rewards_maintenance,f=state.forms['operator-claim-stake']||{fee:'30'};
  const waiting=(state.operatorIntents||[]).some(item=>item.kind==='operator_claim_stake'&&!operatorJobFinal(item))||claimRuns(data);
  const source=data.health.source_available&&data.health.signer_available&&!data.health.reorg_pending&&r.source_available===true;
  const eligible=source&&r.eligible===true&&r.expected_stake_sun!=null&&r.min_stake_sun!=null&&BigInt(r.expected_stake_sun)>=BigInt(r.min_stake_sun);
  const reason=waiting?'The previous Claim & Stake is still being processed.':!source?'Current reward data and an available operator signature are required.':!eligible?(rewardSkip(r.skip_reason)||'There are no rewards available for staking right now, given the exit requests.'):'';
  const phases={idle:'Awaiting check',claim_stake:'Reward claim and staking',vote_refresh:'Vote update',waiting_confirmation:'Awaiting confirmation'};
  const cadence=BigInt(a.interval_secs)===3600n?'Every hour':number(a.interval_secs)+' s';
  const stamp=value=>dateTime(value!=null?Number(value)*1000:null);
  return '<div class="two-column operator-rewards"><section class="card"><div class="section-heading"><div><h2>Claim &amp; Stake</h2></div><span class="tag">Energy</span></div>'+
    '<p class="muted">Claim the voting rewards and stake the available amount into Energy in one transaction.</p>'+
    row('Unclaimed rewards',amount(r.unclaimed_rewards_sun,6,6)+' TRX')+
    row('Rewards already claimed',amount(r.voting_reward_liquid_sun,6,6)+' TRX')+
    row('Can be staked now',amount(r.expected_stake_sun,6,6)+' TRX')+
    '<p class="small muted">The funds stay in the pool. Exit requests have priority; the minimum stake is '+e(amount(r.min_stake_sun,6,6))+' TRX.</p>'+
    '<form data-form="operator-claim-stake"><label class="field"><span>Fee limit</span><div class="input-wrap"><input id="claim-stake-fee" name="fee" value="'+e(f.fee)+'" inputmode="decimal" autocomplete="off" required><span>TRX</span></div></label>'+
    '<p class="small muted">Operator maximum: '+e(amount(data.limits.max_fee_limit_sun,6,6))+' TRX. The transaction is signed by the operator.</p>'+
    (reason?'<p class="small warning-text">'+e(reason)+'</p>':'')+
    '<button type="submit" class="button primary wide"'+(state.busy||waiting||!eligible?' disabled':'')+'>Claim &amp; Stake — review</button></form></section>'+
    '<section class="card"><div class="section-heading"><div><h2>Rewards and votes</h2></div><span class="tag">'+(a.enabled?'On':'Off')+'</span></div>'+
    row('Check',cadence)+row('State',phases[a.phase]||'—')+
    row('Last check',stamp(a.last_check_at))+row('Next check',stamp(a.next_check_at))+
    row('Last Claim & Stake',stamp(a.last_claim_at))+row('Last vote update',stamp(a.last_vote_at))+
    (a.skip_reason?'<p class="small muted">'+e(rewardSkip(a.skip_reason))+'</p>':'')+
    '<p class="muted">The operator stakes the rewards into Energy and distributes the votes among the SRs already chosen, keeping their proportions.</p>'+
    '<p class="small muted">If there is nothing to stake or the votes are already distributed correctly, no new transaction is created.</p></section></div>';
}

// The settings of the pool as a table: what is in force, a field for the new
// value and its own Update. Every row is a form of its own, so one Update
// sends one setting.
function settings(state) {
  if(state.operatorError)return '<div class="notice warning" role="alert"><div><strong>The operator panel is unavailable</strong><p>'+e(state.operatorError)+'</p></div></div>';
  const data=state.operator;
  if(!data)return empty('Loading the settings','The data will appear after the operator answers.');
  const typed=state.forms['operator-settings']||{};
  // A form cannot enclose the cells of a row, so the form of a row stands in
  // its last cell and the field in the cell before it names that form.
  const rows=SETTINGS.map(item=>{
    const form='setting-form-'+item.id;
    return '<tr><td><strong>'+e(item.label)+'</strong><small>'+e(item.note)+'</small></td>'+
      '<td><strong>'+e(settingShown(data,item))+'</strong></td>'+
      '<td><label class="settings-new" data-form-error="'+e(form)+'"><div class="input-wrap"><input id="setting-'+e(item.id)+'" form="'+e(form)+'" name="'+e(item.id)+'" value="'+e(typed[item.id]||'')+'" inputmode="decimal" placeholder="'+e(settingHint(data,item))+'" autocomplete="off" aria-label="'+e(item.label)+': new value" required><span>'+e(item.unit)+'</span></div></label></td>'+
      '<td><form id="'+e(form)+'" data-form="operator-settings" data-setting="'+e(item.id)+'"><button type="submit" class="button primary"'+(state.busy?' disabled':'')+'>Update</button></form></td></tr>';
  }).join('');
  return '<section class="card operator-settings"><div class="section-heading"><div><h2>Settings</h2></div></div>'+
    '<p class="muted">Each change is reviewed and confirmed with a signature in TronLink; no transaction is sent. A new value takes effect at once.</p>'+
    '<div class="table-scroll"><table class="settings-table"><thead><tr><th>Config Description</th><th>Value</th><th>New Value</th><th>Update</th></tr></thead><tbody>'+rows+'</tbody></table></div></section>';
}

export function renderOperatorPage(state) {
  const heading='<div class="page-title"><div><h1>Operator</h1><p>Pool resources, votes and operator work.</p></div></div>';
  if(!canViewOperator(state))return heading+empty('Administrator access is not confirmed',
    state.owner?'This section requires an administrator right confirmed by the operator.':'Connect the administrator wallet through TronLink.');
  const tab=OPERATOR_TABS.includes(state.operatorTab)?state.operatorTab:'overview';
  const tabs='<div class="segmented large operator-tabs" role="tablist">'+[['overview','State'],['service','Operator work'],['users','User operations'],['rewards','Rewards'],['sessions','Sessions'],['settings','Settings']].map(([id,label])=>
    '<button type="button" role="tab" aria-selected="'+(tab===id?'true':'false')+'" data-action="operator-tab" data-tab="'+id+'" class="'+(tab===id?'active':'')+'">'+label+'</button>').join('')+'</div>';
  if(tab==='settings')return heading+tabs+settings(state);
  if(tab==='rewards')return heading+tabs+operatorRewardsView(state);
  if(tab==='sessions')return heading+tabs+operatorSessionsView(state);
  if(tab!=='overview')return heading+tabs+operationsCard(state,tab);
  if(state.operatorError)return heading+tabs+'<div class="notice warning" role="alert"><div><strong>The operator panel is unavailable</strong><p>'+e(state.operatorError)+'</p></div></div>';
  const d=state.operator;
  if(!d)return heading+empty('Loading the operator state','The data will appear after the operator answers.');
  const h=d.health,r=d.resources.state,w=d.operator_wallet,v=d.voting,m=d.maintenance;
  const issues=[!h.source_available?'The data source is unavailable':null,h.reorg_pending?'The chain state is being recalculated':null,!h.signer_available?'The operator signature is unavailable':null,h.requires_attention?'There are tasks that need reconciliation':null].filter(Boolean);
  const health='<div class="operator-health '+(issues.length?'attention':'healthy')+'"><div><span class="live-dot"></span><strong>'+(issues.length?'Attention required':'The operator is working')+'</strong><span>'+e(issues.join(' · ')||'The data source and the signature are available')+'</span></div><span class="small">'+(h.automatic_matching?'Auto-matching is on':'Auto-matching is off')+'</span></div>';
  const asOf='<div class="data-foot operator-checkpoints"><span>Current block: '+e(number(d.as_of?.head?.number))+'</span><span>Confirmed as final: '+e(number(d.as_of?.solid?.number))+'</span></div>';
  // What the rewards contract holds for the holders of TEP; no card while
  // the pool names no such contract.
  const held=d.holder_rewards.contract?stat('Staking rewards',amount(d.holder_rewards.balance_sun,6,6),'TRX','Balance of the rewards contract'):'';
  return heading+tabs+health+'<div class="stats-grid four'+(held?' five':'')+'">'+
    stat('Available Energy',number(r?.available_energy),'Energy','Pool resource for rentals')+
    stat('Stake for Energy',amount(r?.free_stake_sun?.[1],6,3),'TRX','Free stake of the pool')+
    stat('Free votes',number(v.available_votes),'','Of '+number(v.total_votes)+' pool votes')+
    stat('Rewards to claim',amount(v.unclaimed_rewards_sun,6,6),'TRX','Voting rewards of the pool')+held+'</div>'+
    '<div class="two-column operator-overview"><section class="card"><div class="section-heading"><div><h2>Resources in use</h2></div></div>'+
    row('Energy: limit / used',number(r?.EnergyLimit)+' / '+number(r?.EnergyUsed))+
    row('To be released for unstaking',amount(r?.unstake_needed_sun,6,6)+' TRX')+
    row('Recovering after rentals',amount(r?.used_stake_sun,6,6)+' TRX')+
    row('Exit window',r?.exit_window_blocks===undefined?'—':number(r.exit_window_blocks)+' blocks')+
    row('Available stake',amount(r?.available_stake_sun,6,6)+' TRX')+
    wholeAddress('Pool',d.pool)+
    '<p class="small muted">Last claim of unstaked funds: '+e(dateTime(m?.last_collect_at?Number(m.last_collect_at)*1000:null))+'</p></section>'+
    '<section class="card"><div class="section-heading"><div><h2>Operator wallet</h2></div></div>'+
    wholeAddress('Address',w.address||d.operator?.address)+
    row('Balance for fees',amount(w.balance_sun,6,6)+' TRX')+
    row('Energy: limit / used',number(w.resources?.EnergyLimit)+' / '+number(w.resources?.EnergyUsed))+
    row('Bandwidth: limit / used',number(w.resources?.NetLimit)+' / '+number(w.resources?.NetUsed))+
    (w.error?'<p class="small danger-text">The balance or resources of the operator wallet are unavailable right now.</p>':'')+
    '<p class="small muted">It pays for the transactions of the operator. Its TRX and resources are not a free balance of the pool.</p></section></div>'+
    rewards(d,state)+voting(d,state)+operatorReleasesView(state)+operatorExitsView(state)+tasks(d,state)+asOf;
}
