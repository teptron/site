// The open exit requests of the pool, for its administrator: how many there are
// and what waits at each stage, as the board tells it, and the requests
// themselves by pages, the oldest first.
import {escapeHtml as e,formatUnits as amount,number,short,statusInfo,tronAddress} from './format.mjs';
import {readFailed} from './api.mjs';
import {canViewOperator,clearOperatorRole,isOperatorPermissionError} from './operator.mjs';
import {newPages,loadPage,shownAfter,nextStack,backStack,pager} from './pages.mjs';
export const EXITS_PAGE=20;
const HEX=/^41[0-9a-f]{40}$/,WHOLE=/^(0|[1-9][0-9]*)$/,STAGES=['waiting_resource','unstaking','ready'];
/// A page as the operator gives it: whole, of requests after `after`, each after the one before it.
export function checkOperatorExits(data,after=null) {
  let last=BigInt(after??0);
  const row=item=>{
    if(!item||!WHOLE.test(String(item.id))||BigInt(item.id)<=last)return false;
    last=BigInt(item.id);
    return HEX.test(String(item.owner))&&typeof item.assets_sun==='string'&&WHOLE.test(item.assets_sun)&&STAGES.includes(item.stage);
  };
  if(!data||data.schema!==1||!Array.isArray(data.rows)||!Number.isSafeInteger(data.total)||data.total<data.rows.length||
    !data.rows.every(row)||(data.next!==null&&(!data.rows.length||data.next!==data.rows[data.rows.length-1].id)))
    throw new Error('The operator returned incomplete data of the exit requests.');
  return data;
}
const shown=state=>canViewOperator(state)&&state.route==='operator'&&(state.operatorTab||'overview')==='overview';
async function read({state,api,getEpoch},after,stack) {
  const owner=state.owner,epoch=getEpoch(),pages=state.operatorExits||=newPages(EXITS_PAGE);
  const still=()=>canViewOperator(state)&&state.owner===owner&&getEpoch()===epoch&&state.operatorExits===pages;
  const ask=async after=>checkOperatorExits(await api.rpc('get_operator_exits',{limit:EXITS_PAGE,...(after?{after}:{})}),after);
  try{
    return await loadPage(pages,ask,after,stack,still)?{updated:true}:{discarded:true};
  }catch(error){
    if(isOperatorPermissionError(error)){clearOperatorRole(state);return {revoked:true};}
    // What was shown before stays.
    readFailed(error);return {failed:true};
  }
}
/// The page that is shown, anew; the first one at first. A page being turned to goes first:
/// it is not asked over, and what it came to is what is read anew after it, once.
export async function refreshOperatorExits(deps) {
  const {state,getEpoch}=deps;
  if(!shown(state))return {skipped:true};
  const pages=state.operatorExits||=newPages(EXITS_PAGE);
  if(!pages.turning)return read(deps,shownAfter(pages),pages.stack);
  const owner=state.owner,epoch=getEpoch();
  return pages.afterTurn||=(async()=>{
    while(pages.turning)await pages.turning;
    pages.afterTurn=null;
    if(!shown(state)||state.owner!==owner||getEpoch()!==epoch||state.operatorExits!==pages)return {discarded:true};
    return read(deps,shownAfter(pages),pages.stack);
  })();
}
/// The next page (`step` 1) or the one before (-1); none where there is none.
export async function turnOperatorExits(deps,step) {
  const {state}=deps,pages=state.operatorExits,stack=shown(state)&&pages?(step>0?nextStack(pages):backStack(pages)):null;
  if(!stack)return {skipped:true};
  const turning=pages.turning=read(deps,stack[stack.length-1],stack);
  try{ return await turning; }finally{ if(pages.turning===turning)pages.turning=null; }
}
function owner(value) {
  return '<button type="button" class="copy-link" data-action="copy" data-value="'+e(tronAddress(value))+'"><code>'+e(short(tronAddress(value),10))+'</code></button>';
}
export function operatorExitsView(state) {
  const board=state.operator?.exit_requests,pages=state.operatorExits,data=pages?.data;
  const heading=count=>'<div class="section-heading"><div><h2>Exit requests</h2></div>'+(count===undefined?'':'<span class="count">'+e(number(count))+'</span>')+'</div>';
  if(!board)return '<section class="card operator-exits">'+heading()+'<p class="muted">The list of requests is unavailable right now.</p></section>';
  const by=board.open_by_stage_sun||{};
  const total=(label,value)=>'<div><span>'+e(label)+'</span><strong>'+e(amount(value,6,6))+' TRX</strong></div>';
  const row=t=>{
    const [label,style]=statusInfo(t.stage);
    return '<tr><td><strong>№ '+e(t.id)+'</strong></td><td>'+owner(t.owner)+'</td><td>'+e(amount(t.assets_sun,6,6))+' TRX</td><td><span class="status '+e(style)+'">'+e(label)+'</span></td></tr>';
  };
  const note=text=>'<tr><td colspan="4"><div class="table-empty">'+e(text)+'</div></td></tr>';
  const rows=!data?note('The requests are not read yet.'):data.rows.length?data.rows.map(row).join(''):note('There are no open exit requests.');
  const buttons=pages?pager(pages,'exits-page'):'';
  return '<section class="card operator-exits">'+heading(board.count)+
    '<div class="exit-totals">'+total('Total in progress',board.open_total_sun)+total('Waiting for the resource to be released',by.waiting_resource)+total('Unstaking',by.unstaking)+total('Ready to claim',by.ready)+'</div>'+
    '<div class="table-scroll"><table><thead><tr><th>Request</th><th>Owner</th><th>Amount</th><th>Step</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+
    (buttons?'<div class="op-pager">'+buttons+'</div>':'')+
    '<p class="small muted table-note">Every request has its own step. Completed requests are on the user operations tab.</p></section>';
}
