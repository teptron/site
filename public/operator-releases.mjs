// The rentals that are over and that the one transaction paid by the renter did not
// release: they wait for an administrator, who ticks them and signs once. The operator
// then ends them itself, from its own wallet.
import {escapeHtml as e,number,short,dateTime,tronAddress} from './format.mjs';
import {readFailed} from './api.mjs';
import {canViewOperator,clearOperatorRole,isOperatorPermissionError,roleRefused} from './operator.mjs';
import {confirmProvenAction} from './operator-vote.mjs';
export const RELEASE_METHOD='request_operator_release';
/// The most the operator gives at once and takes in one request.
export const RELEASES_AT_ONCE=100;
const HEX=/^41[0-9a-f]{40}$/,KEY=/^[0-9a-f]{64}$/,WHOLE=/^(0|[1-9][0-9]*)$/;
const WHY=Object.freeze({budget:'The amount held was not enough',failed:'The transaction failed',not_included:'The transaction got into no block',
  refused:'The signer refused',not_prepared:'The transaction could not be prepared'});
const GONE='The rentals ticked no longer wait to be released.';
/// The list as the operator gives it: whole, each rental once.
export function checkOperatorReleases(data) {
  const seen=new Set(),whole=value=>typeof value==='string'&&WHOLE.test(value);
  const row=item=>{
    if(!item||typeof item.rental!=='string'||!KEY.test(item.rental)||seen.has(item.rental))return false;
    seen.add(item.rental);
    return HEX.test(String(item.owner))&&HEX.test(String(item.receiver))&&whole(item.energy)&&whole(item.stake_sun)&&whole(item.fee_sun)&&
      Number.isSafeInteger(item.ended_at_ms)&&item.ended_at_ms>0&&typeof item.reason==='string'&&Object.hasOwn(WHY,item.reason)&&typeof item.requested==='boolean';
  };
  if(!data||data.schema!==1||!Array.isArray(data.rows)||data.rows.length>RELEASES_AT_ONCE||!Number.isSafeInteger(data.total)||
    data.total<data.rows.length||!data.rows.every(row))
    throw new Error('The operator returned incomplete data of the rentals to release.');
  return data;
}
const shown=state=>canViewOperator(state)&&state.route==='operator'&&(state.operatorTab||'overview')==='overview';
/// The rentals that can be ticked: those nobody asked for yet.
const waiting=state=>(state.operatorReleases?.rows||[]).filter(row=>!row.requested).map(row=>row.rental);
// A tick stays for as long as its rental waits.
function take(state,data) {
  state.operatorReleases=data;
  state.releaseTicks=new Set(waiting(state).filter(id=>state.releaseTicks?.has(id)));
}
/// Reads the list for the tab that shows it.
export async function refreshOperatorReleases({state,api,getEpoch}) {
  if(!shown(state))return {skipped:true};
  const owner=state.owner,epoch=getEpoch(),current=()=>canViewOperator(state)&&state.owner===owner&&getEpoch()===epoch;
  try{
    const data=checkOperatorReleases(await api.rpc('get_operator_releases',{}));
    if(!current())return {discarded:true};
    take(state,data);return {updated:true};
  }catch(error){
    if(!current())return {discarded:true};
    if(isOperatorPermissionError(error)){clearOperatorRole(state);return {revoked:true};}
    // What was shown before stays.
    readFailed(error);return {failed:true};
  }
}
/// Ticks the rental `id`, or takes its tick away; `all` does it for every one that waits.
export function tickRelease(state,id,on) {
  if(!canViewOperator(state)||state.busy)return;
  const can=waiting(state),ticks=state.releaseTicks||=new Set();
  for(const one of id==='all'?can:can.filter(row=>row===id)){ if(on)ticks.add(one);else ticks.delete(one); }
}
export function createOperatorReleaseActions({state,api,wallet,ledger,working,authorizeAction,requireWallet,getEpoch,newIntent,requestId,refresh,render,toast,verifyNetwork=expected=>wallet.verifyNetwork(expected)}) {
  const guard=confirmation=>{
    if(!canViewOperator(state)||state.owner!==confirmation.owner||getEpoch()!==confirmation.authEpoch||
      state.config.network_id!==confirmation.networkId||state.config.pool!==confirmation.pool||
      !wallet.matches(confirmation.owner))
      throw new Error('The administrator or network changed. The request was not sent.');
  };
  // What waits now, as the operator says; the page shows it too.
  async function fresh(confirmation) {
    const data=checkOperatorReleases(await api.rpc('get_operator_releases',{}));
    guard(confirmation);take(state,data);
    return waiting(state);
  }
  return {
    prepare:()=>working('Checking the rentals…',async()=>{
      await requireWallet();if(!canViewOperator(state))throw new Error('A confirmed administrator right is required.');
      const owner=state.owner,epoch=getEpoch(),networkId=state.config.network_id,pool=state.config.pool;
      try{await fresh({owner,authEpoch:epoch,networkId,pool});}
      catch(error){roleRefused(state,error,{owner,authEpoch:epoch},getEpoch);throw error;}
      const terms={rentals:[...state.releaseTicks]};
      if(!terms.rentals.length)throw new Error(GONE);
      const title='Release rentals',intent=newIntent('operator_release',title,requestId('operator-release'));
      state.confirm={kind:'operator-release',title,intentId:intent.id,owner,authEpoch:epoch,networkId,pool,terms,
        details:[['Network',networkId],['Pool',pool],['Rentals',number(terms.rentals.length)],['Paid by','The operator’s wallet']],
        note:'You will confirm the action in TronLink. The operator then ends the rentals in batches.'};
    }),
    confirm:confirmation=>confirmation?.refused?undefined:working('Passing the request to the operator…',async()=>{
      try{
        let authorization;
        try{
          await requireWallet();guard(confirmation);
          // One released meanwhile is passed over by the operator; with none left there is nothing to sign.
          const now=new Set(await fresh(confirmation));
          if(!confirmation.terms.rentals.some(id=>now.has(id)))throw new Error(GONE);
          await verifyNetwork(confirmation.networkId);guard(confirmation);
          authorization=await authorizeAction({method:RELEASE_METHOD,params:confirmation.terms,id:confirmation.intentId});
          guard(confirmation);
        }catch(error){roleRefused(state,error,confirmation,getEpoch);throw error;}
        await confirmProvenAction({state,api,ledger,confirmation,getEpoch,method:RELEASE_METHOD,authorization,toast,refresh,
          // Fewer than were asked for: the others were gone already.
          accept:answer=>{
            if(!Number.isSafeInteger(answer?.requested)||answer.requested<0||answer.requested>confirmation.terms.rentals.length)throw new Error('not this request');
            return answer;
          },
          // Called only while the row is still that of this very signed request.
          taken:()=>{ledger.update(confirmation.intentId,{stage:'observed',status:'solid',admitted:true});},
          done:()=>{for(const id of confirmation.terms.rentals)state.releaseTicks?.delete(id);},
          said:()=>toast('The request was accepted. The operator releases the rentals.','success')});
      }finally{render();}
    })
  };
}
function copy(value,size) {
  return '<button type="button" class="copy-link" data-action="copy" data-value="'+e(value)+'"><code>'+e(short(value,size))+'</code></button>';
}
/// The card of the Overview tab; nothing where no rental waits.
export function operatorReleasesView(state) {
  const data=state.operatorReleases;
  if(!data?.rows.length)return '';
  const ticks=state.releaseTicks||new Set(),can=waiting(state),count=can.filter(id=>ticks.has(id)).length,busy=state.busy?' disabled':'';
  const box=(id,on,label)=>'<label class="op-check"><input type="checkbox" data-release="'+e(id)+'" aria-label="'+e(label)+'"'+(on?' checked':'')+busy+'></label>';
  const row=t=>'<tr><td>'+(t.requested?'<span class="muted">Releasing</span>':box(t.rental,ticks.has(t.rental),'Rental '+short(t.rental,8)))+'</td><td>'+copy(t.rental,8)+'</td><td>'+copy(tronAddress(t.owner),10)+
    '</td><td>'+e(number(t.energy))+'</td><td>'+e(dateTime(t.ended_at_ms))+'</td><td>'+e(WHY[t.reason])+'</td></tr>';
  return '<section class="card operator-releases"><div class="section-heading"><div><h2>Rentals to release</h2></div><span class="count">'+e(number(data.total))+'</span></div>'+
    '<div class="table-scroll"><table><thead><tr><th>'+(can.length?box('all',count===can.length,'All rentals'):'')+'</th><th>Rental</th><th>Renter</th><th>Energy</th><th>Ended</th><th>Why</th></tr></thead><tbody>'+data.rows.map(row).join('')+'</tbody></table></div>'+
    (data.total>data.rows.length?'<p class="small muted table-note">The first '+e(number(data.rows.length))+' rentals are shown.</p>':'')+
    (can.length?'<button type="button" class="button primary" data-action="release-rentals"'+(count&&!state.busy?'':' disabled')+'>Release'+(count?' '+number(count):'')+'</button>':'')+'</section>';
}
