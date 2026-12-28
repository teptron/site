// The rewards of TEP holders as the administrator sees them: the rewards
// contract and its totals, who is left out of the count, the holders with
// something counted to them — and the signed request that leaves an address
// out or takes it back. The operator's key sends the transaction; the page
// only asks for it.
import {escapeHtml as e,formatUnits as amount,number,short,dateTime,tronAddress} from './format.mjs';
import {readFailed} from './api.mjs';
import {canViewOperator,clearOperatorRole,isOperatorPermissionError,roleRefused} from './operator.mjs';
import {OPERATOR_VOTE_FAILURES,followOperatorJobs,confirmProvenAction} from './operator-vote.mjs';
export const EXCLUSION_METHOD='request_operator_exclusion';
const NO_CONTRACT='The pool names no rewards contract: no address can be excluded or returned.';
const LIST_UNKNOWN='The list of excluded addresses is unavailable right now. Nothing was sent: try again later.';
const UINT=/^(0|[1-9][0-9]*)$/;
const HEX=/^41[0-9a-f]{40}$/;
const sum=value=>value===null||value===undefined||(typeof value==='string'&&UINT.test(value));
export function checkOperatorRewards(data) {
  if(!data||data.schema!==1||(data.contract!==null&&!HEX.test(String(data.contract)))||typeof data.source_available!=='boolean'||
    !Array.isArray(data.excluded)||!Array.isArray(data.holders)||data.excluded.some(a=>!HEX.test(String(a)))||
    !['income_sun','accrued_all_sun','taken_all_sun','unshared_sun','scheduled_sun'].every(key=>sum(data[key]))||
    data.holders.some(row=>!row||!HEX.test(String(row.address))||!['accrued_sun','taken_sun','available_sun'].every(key=>sum(row[key]))))
    throw new Error('The operator returned incomplete data of the rewards.');
  return data;
}
export async function refreshOperatorRewards({state,api,getEpoch}) {
  if(!canViewOperator(state)||state.route!=='operator'||state.operatorTab!=='rewards')return {skipped:true};
  const owner=state.owner,epoch=getEpoch();
  const current=()=>canViewOperator(state)&&state.owner===owner&&getEpoch()===epoch;
  try{
    const result=checkOperatorRewards(await api.rpc('get_operator_rewards',{limit:200}));
    if(!current())return {discarded:true};
    state.operatorRewards=result;return {updated:true};
  }catch(error){
    if(!current())return {discarded:true};
    if(isOperatorPermissionError(error)){clearOperatorRole(state);return {revoked:true};}
    // Not told on the page: what was shown before stays.
    readFailed(error);return {failed:true};
  }
}
/// What a request to leave `account` out (or take it back) says; the address as typed or as listed.
export function exclusionTerms(account,excluded,canonicalAddress) {
  const text=String(account??'').trim();
  if(!text)throw new Error('Enter the address.');
  const hex=canonicalAddress(text);
  if(!HEX.test(hex))throw new Error('Invalid address.');
  return {account:hex,excluded:excluded===true};
}
export function createOperatorExclusionActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch,newIntent,requestId,canonicalAddress,refresh,render,toast,verifyNetwork=expected=>wallet.verifyNetwork(expected)}) {
  const guard=confirmation=>{
    if(!canViewOperator(state)||state.owner!==confirmation.owner||getEpoch()!==confirmation.authEpoch||
      state.config.network_id!==confirmation.networkId||state.config.pool!==confirmation.pool||
      !wallet.matches(confirmation.owner))
      throw new Error('The administrator or network changed. The request was not sent.');
  };
  // Who is excluded, as the operator says now; the page shows it too.
  async function freshList(confirmation) {
    const fresh=checkOperatorRewards(await api.rpc('get_operator_rewards',{limit:200}));
    guard(confirmation);state.operatorRewards=fresh;
    // Without a contract or its source the list is empty and says nothing of the address.
    if(fresh.contract===null)throw new Error(NO_CONTRACT);
    if(!fresh.source_available)throw new Error(LIST_UNKNOWN);
    const {terms}=confirmation,listed=fresh.excluded.includes(terms.account);
    if(listed===terms.excluded)throw new Error(listed?'This address is already excluded.':'This address is not excluded.');
  }
  return {
    prepare:(account,excluded)=>working('Checking the address…',async()=>{
      await requireWallet();if(!canViewOperator(state))throw new Error('A confirmed administrator right is required.');
      const owner=state.owner,epoch=getEpoch(),networkId=state.config.network_id,pool=state.config.pool;
      const terms=exclusionTerms(account,excluded,canonicalAddress);
      try{await freshList({owner,authEpoch:epoch,networkId,pool,terms});}
      catch(error){roleRefused(state,error,{owner,authEpoch:epoch},getEpoch);throw error;}
      const title=terms.excluded?'Exclude from rewards':'Return to rewards';
      const intent=newIntent('operator_exclusion',title,requestId('operator-exclusion'));
      state.confirm={kind:'operator-exclusion',title,intentId:intent.id,owner,authEpoch:epoch,networkId,pool,terms,
        details:[['Network',networkId],['Pool',pool],['Address',tronAddress(terms.account)],['Rewards',terms.excluded?'Not counted from the next count on':'Counted again from the next count on']],
        note:'You will confirm the action in TronLink. The operator then sends one transaction to the rewards contract. What was already counted to the address stays its own.'};
    }),
    confirm:confirmation=>confirmation?.refused?undefined:working('Passing the request to the operator…',async()=>{
      try{
        let authorization;
        try{
          await requireWallet();guard(confirmation);
          await freshList(confirmation);
          await verifyNetwork(confirmation.networkId);guard(confirmation);
          authorization=await authorizeAction({method:EXCLUSION_METHOD,params:confirmation.terms,id:confirmation.intentId});
          guard(confirmation);
        }catch(error){roleRefused(state,error,confirmation,getEpoch);throw error;}
        // The operator makes a job of it: its row says the job's own state, as it stands,
        // and is followed by the job's reading (refreshOperatorExclusions).
        await confirmProvenAction({state,api,ledger,confirmation,getEpoch,method:EXCLUSION_METHOD,authorization,job:EXCLUSION_JOB,kind:'operator_exclusion',toast,refresh,
          done:()=>{state.forms['operator-exclusion']={account:''};},
          said:status=>toast(OPERATOR_VOTE_FAILURES.has(status)?'The request failed. Check the operator tasks.':'The request was accepted. Follow the transaction in the operator tasks.',OPERATOR_VOTE_FAILURES.has(status)?'danger':'success')});
      }finally{render();}
    })
  };
}
/// An exclusion the operator took is a job, followed as every job of an administrator's
/// action is (operator-vote.mjs).
export const EXCLUSION_JOB='get_operator_exclusion';
export function refreshOperatorExclusions(deps) { return followOperatorJobs({...deps,kind:'operator_exclusion',read:EXCLUSION_JOB}); }
function row(label,value) {return '<div class="detail-row"><span>'+e(label)+'</span><strong>'+e(value)+'</strong></div>';}
function address(value) {
  return '<button type="button" class="copy-link" data-action="copy" data-value="'+e(tronAddress(value))+'"><code>'+e(short(tronAddress(value),10))+'</code></button>';
}
const trx=value=>value==null?'—':amount(value,6,6)+' TRX';
function span(seconds) {
  const n=Number(seconds);
  if(!(n>0))return '—';
  return n%86400===0?number(n/86400)+(n===86400?' day':' days'):n%3600===0?number(n/3600)+(n===3600?' hour':' hours'):n%60===0?number(n/60)+' min':number(n)+' s';
}
/// The Rewards tab of the operator page.
export function operatorRewardsView(state) {
  const data=state.operatorRewards,busy=state.busy?' disabled':'';
  if(!data)return '<section class="card operator-empty"><h2>Loading the rewards</h2><p class="muted">The data will appear after the operator answers.</p></section>';
  if(data.contract===null)return '<section class="card operator-empty"><h2>No rewards contract</h2><p class="muted">The pool names no rewards contract: nothing is sent to holders and nothing is counted.</p></section>';
  const policy=key=>data[key]!=null?amount(data[key],1,1)+'%':'—';
  const totals='<section class="card"><div class="section-heading"><div><h2>Holders&rsquo; rewards</h2></div></div>'+
    '<div class="detail-row"><span>Rewards contract</span>'+address(data.contract)+'</div>'+
    row('Part of every payment',policy('reward_holders_permille'))+
    row('Counted every',span(data.period_seconds))+row('Last count',data.snapshot_time_ms!=null?dateTime(Number(data.snapshot_time_ms)):'Not yet')+
    row('Came in',trx(data.income_sun))+row('Counted to holders',trx(data.accrued_all_sun))+row('Claimed',trx(data.taken_all_sun))+row('Not yet counted',trx(data.unshared_sun))+
    (data.scheduled_sun!=null?row('Of which, scheduled rental rewards',trx(data.scheduled_sun)):'')+
    (data.source_available?'':'<p class="small warning-text">The numbers are unavailable right now.</p>')+'</section>';
  const f=state.forms['operator-exclusion']||{account:''};
  // Not there, a list is not an empty one.
  const known=data.source_available,unknown='The list is unavailable right now.',count=text=>known?'<span class="count">'+text+'</span>':'';
  const excluded='<section class="card operator-exclusions"><div class="section-heading"><div><h2>Excluded addresses</h2></div>'+count(data.excluded.length)+'</div>'+
    '<p class="muted">An excluded address is counted no rewards from the next count on. What was counted before stays its own.</p>'+
    (data.excluded.length?data.excluded.map(a=>'<div class="detail-row"><span>'+address(a)+'</span><button type="button" class="button text" data-action="exclusion" data-account="'+e(a)+'" data-excluded="false"'+busy+'>Remove</button></div>').join(''):'<p class="muted">'+(known?'No address is excluded.':unknown)+'</p>')+
    '<form data-form="operator-exclusion"><label class="field"><span>Address</span><div class="input-wrap"><input id="exclusion-account" name="account" value="'+e(f.account)+'" placeholder="T…" autocomplete="off" required></div></label>'+
    '<button type="submit" class="button primary"'+busy+'>Exclude</button></form></section>';
  const holders='<section class="card"><div class="section-heading"><div><h2>Holders</h2></div>'+count(data.holders.length+(data.more?'+':''))+'</div>'+
    '<div class="table-scroll"><table><thead><tr><th>Address</th><th>Earned</th><th>Claimed</th><th>Available</th><th></th></tr></thead><tbody>'+
    (data.holders.length?data.holders.map(h=>'<tr><td>'+address(h.address)+(h.excluded?'<small>excluded</small>':'')+'</td><td>'+e(trx(h.accrued_sun))+'</td><td>'+e(trx(h.taken_sun))+'</td><td>'+e(trx(h.available_sun))+'</td><td>'+
      '<button type="button" class="button text" data-action="exclusion" data-account="'+e(h.address)+'" data-excluded="'+(h.excluded?'false':'true')+'"'+busy+'>'+(h.excluded?'Include':'Exclude')+'</button></td></tr>').join(''):
      '<tr><td colspan="5"><div class="table-empty">'+(known?'Nothing is counted to anyone yet.':unknown)+'</div></td></tr>')+
    '</tbody></table></div>'+(data.more?'<p class="small muted table-note">The first '+data.holders.length+' holders are shown.</p>':'')+'</section>';
  return '<div class="two-column operator-overview">'+totals+excluded+'</div>'+holders;
}
