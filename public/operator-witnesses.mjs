// The SRs the administrator chooses among in "Change votes": every SR of the
// network by its votes, the most first, with what its voters get of its
// rewards and what a vote for it would bring in a year. Read once, when the
// form of the votes is first shown, and again by its own button alone: the
// operator asks the node of every paid SR for it. Nothing here changes a vote.
import {escapeHtml as e,number,short,dateTime,tronAddress} from './format.mjs';
import {readFailed} from './api.mjs';
import {canViewOperator,clearOperatorRole,isOperatorPermissionError} from './operator.mjs';
export const WITNESSES_PAGE=30;
const HEX=/^41[0-9a-f]{40}$/,WHOLE=/^(0|[1-9][0-9]{0,38})$/,PLACES=['paid','unpaid','tied'];
/// The list as the operator gives it: whole, and by votes.
export function checkOperatorWitnesses(data) {
  const row=item=>item&&HEX.test(String(item.address))&&(item.url===null||typeof item.url==='string')&&
    typeof item.vote_count==='string'&&WHOLE.test(item.vote_count)&&typeof item.is_active==='boolean'&&PLACES.includes(item.place)&&
    (item.kept_percent===null||(Number.isInteger(item.kept_percent)&&item.kept_percent>=0&&item.kept_percent<=100))&&
    (item.estimated_apr_bps===null||(typeof item.estimated_apr_bps==='string'&&WHOLE.test(item.estimated_apr_bps)&&item.place==='paid'&&item.kept_percent!==null));
  if(!data||data.schema!==1||!Number.isSafeInteger(data.read_at_ms)||!Number.isSafeInteger(data.cycle_ends_at_ms)||
    !Array.isArray(data.rows)||data.total!==data.rows.length||!data.rows.every(row)||
    data.rows.some((item,at)=>at>0&&BigInt(item.vote_count)>BigInt(data.rows[at-1].vote_count))||
    new Set(data.rows.map(item=>item.address)).size!==data.rows.length)
    throw new Error('The operator returned incomplete data of the SRs.');
  return data;
}
/// Whether the form of the votes is shown and the list for it was never asked for.
/// A reading that failed is asked for again by the button, not by itself.
export function witnessesWanted(state) {
  return canViewOperator(state)&&state.route==='operator'&&(state.operatorTab||'overview')==='overview'&&Boolean(state.operator)&&
    !state.operatorWitnesses&&!state.operatorWitnessesLoading&&!state.operatorWitnessesFailed;
}
/// Reads the list anew. Every reading is a turn (`state.operatorWitnessesTurn`):
/// only the last one asked is shown, in whatever order the answers come.
/// `state.operatorWitnessesFailed` says the last reading failed: what was
/// shown before stays, and the card offers to read again.
export async function loadOperatorWitnesses({state,api,getEpoch}) {
  if(!canViewOperator(state)||state.route!=='operator')return {skipped:true};
  const owner=state.owner,epoch=getEpoch(),turn=state.operatorWitnessesTurn=(state.operatorWitnessesTurn||0)+1;
  const current=()=>canViewOperator(state)&&state.owner===owner&&getEpoch()===epoch&&state.operatorWitnessesTurn===turn;
  state.operatorWitnessesLoading=true;
  try{
    const data=checkOperatorWitnesses(await api.rpc('get_operator_witnesses',{}));
    if(!current())return {discarded:true};
    // As many rows stay open as were.
    state.operatorWitnesses={...data,shown:Math.max(WITNESSES_PAGE,state.operatorWitnesses?.shown||0)};
    state.operatorWitnessesFailed=false;
    return {updated:true};
  }catch(error){
    if(!current())return {discarded:true};
    if(isOperatorPermissionError(error)){clearOperatorRole(state);return {revoked:true};}
    state.operatorWitnessesFailed=true;
    readFailed(error);return {failed:true};
  }finally{
    if(state.operatorWitnessesTurn===turn)state.operatorWitnessesLoading=false;
  }
}
/// One more page of the rows read already.
export function showMoreWitnesses(state) {
  const data=state.operatorWitnesses;
  if(data)state.operatorWitnesses={...data,shown:Math.min(data.rows.length,data.shown+WITNESSES_PAGE)};
}
/// Puts the SR into the form of the votes: into its first row without an
/// SR, or into a new one. An SR that is in the form already stays as it is.
export function chooseWitness(state,address) {
  const rows=state.forms?.['operator-vote']?.votes,known=state.operatorWitnesses?.rows.some(item=>item.address===address);
  if(!Array.isArray(rows)||!known)return false;
  const sr=tronAddress(address);
  if(rows.some(item=>String(item.sr).trim()===sr))return false;
  const free=rows.find(item=>!String(item.sr).trim());
  if(free)free.sr=sr;
  else if(rows.length<30)rows.push({sr,count:''});
  else return false;
  return true;
}
/// Hundredths of a percent as a percent: "386" is 3.86.
export function yearly(bps) {
  const value=BigInt(bps);
  return (value/100n).toString()+'.'+(value%100n).toString().padStart(2,'0');
}
function name(item) {
  const url=item.url?String(item.url).slice(0,60):'';
  return '<strong>'+e(url||short(tronAddress(item.address),8))+'</strong><small><code>'+e(short(tronAddress(item.address),10))+'</code>'+(item.is_active?' · makes blocks':'')+'</small>';
}
function figures(item) {
  if(item.place==='unpaid')return '<td><span class="muted">—</span></td><td><span class="muted">—</span><small>Not among the SRs whose voters are paid</small></td>';
  // Nothing is asked of an SR without votes: there is nothing to divide by.
  if(item.vote_count==='0')return '<td><span class="muted">—</span></td><td><span class="muted">—</span><small>No votes yet</small></td>';
  const gets=item.kept_percent===null?'<span class="muted">—</span>':e(String(100-item.kept_percent))+'%';
  if(item.place==='tied')return '<td>'+gets+'</td><td><span class="muted">—</span><small>Shares the last paid place: it may be paid or not</small></td>';
  if(item.kept_percent===null)return '<td><span class="muted">—</span></td><td><span class="muted">—</span><small>Not read; refresh the list</small></td>';
  return '<td>'+e(String(100-item.kept_percent))+'%</td><td>'+(item.estimated_apr_bps===null?'<span class="muted">—</span>':'≈ '+e(yearly(item.estimated_apr_bps))+'%')+'</td>';
}
/// The card under the form of the votes.
export function operatorWitnessesView(state) {
  const data=state.operatorWitnesses,busy=state.busy||state.operatorWitnessesLoading?' disabled':'';
  const read=label=>'<button type="button" class="button text" data-action="witnesses-load"'+busy+'>'+label+'</button>';
  if(!data){
    if(state.operatorWitnessesFailed&&!state.operatorWitnessesLoading)return '<section class="card operator-witnesses" role="alert"><h2>SRs to vote for</h2><p class="muted">The list of the SRs is unavailable. Nothing is read again by itself here.</p>'+read('Try again')+'</section>';
    return '<section class="card operator-witnesses"><h2>SRs to vote for</h2><p class="muted">Reading the SRs of the network…</p></section>';
  }
  const stale=state.operatorWitnessesFailed?'<div class="notice warning" role="alert"><div><strong>The SRs were not read anew</strong><p>The list below is as it was read before.</p></div></div>':'';
  const inForm=new Set((state.forms?.['operator-vote']?.votes||[]).map(item=>String(item.sr).trim()));
  const rows=data.rows.slice(0,data.shown).map(item=>{
    const chosen=inForm.has(tronAddress(item.address));
    return '<tr><td>'+name(item)+'</td><td class="nowrap">'+e(number(item.vote_count))+'</td>'+figures(item)+
      '<td><button type="button" class="button text" data-action="witness-choose" data-address="'+e(item.address)+'"'+(chosen||state.busy?' disabled':'')+'>'+(chosen?'In the form':'Choose')+'</button></td></tr>';
  }).join('');
  const more=data.shown<data.rows.length?'<p class="table-note"><button type="button" class="button text" data-action="witnesses-more">Show more</button> <span class="small muted">'+number(data.shown)+' of '+number(data.rows.length)+' are shown.</span></p>':'';
  return stale+'<section class="card operator-witnesses"><div class="section-heading"><div><h2>SRs to vote for</h2></div><span class="count">'+number(data.rows.length)+'</span>'+read('Refresh')+'</div>'+
    '<div class="table-scroll"><table><thead><tr><th>SR</th><th>Network votes</th><th>Voters get</th><th>A year, estimate</th><th></th></tr></thead><tbody>'+
    (rows||'<tr><td colspan="5"><div class="table-empty">The network names no SR.</div></td></tr>')+
    '</tbody></table></div>'+more+
    '<p class="small muted table-note">The estimate counts the votes and the part each SR keeps in the current cycle; an SR may declare another part for the next one, and votes added lower it. The list was put together '+e(dateTime(data.read_at_ms))+'; what an SR keeps may have been read up to five minutes before that, and Refresh does not ask it sooner.</p></section>';
}
