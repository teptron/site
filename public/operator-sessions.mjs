// The sessions of the site as the administrator sees them: who is signed in
// now and from where, and the sessions that are over, with when and why each
// ended. Read when the tab is opened and, while it stays open, with every
// refresh of the page; a page at a time; nothing here changes a session.
import {escapeHtml as e,number,short,dateTime,tronAddress} from './format.mjs';
import {readFailed} from './api.mjs';
import {createWatch} from './watch.mjs';
import {canViewOperator,clearOperatorRole,isOperatorPermissionError} from './operator.mjs';
export const SESSIONS_PAGE=50;
const HEX=/^41[0-9a-f]{40}$/;
const time=value=>Number.isSafeInteger(value)&&value>=0;
const REASONS={signed_out:'Signed out',idle:'Not used in time',limit:'Replaced by a newer sign-in'};
/// One page as the operator gives it, of the open sessions or of the ended.
export function checkOperatorSessions(data,ended) {
  const row=item=>item&&typeof item.id==='string'&&HEX.test(String(item.owner))&&typeof item.origin==='string'&&
    (item.ip===null||typeof item.ip==='string')&&time(item.created_at_ms)&&time(item.last_used_at_ms)&&
    (ended?time(item.closed_at_ms)&&typeof item.close_reason==='string'&&item.expires_at_ms===null
      :time(item.expires_at_ms)&&item.closed_at_ms===null&&item.close_reason===null);
  if(!data||data.schema!==1||data.ended!==ended||!Number.isSafeInteger(data.total)||data.total<0||
    (data.next!==null&&typeof data.next!=='string')||!Array.isArray(data.rows)||!data.rows.every(row)||data.rows.length>data.total)
    throw new Error('The operator returned incomplete data of the sessions.');
  return data;
}
const ask=(api,ended,before)=>api.rpc('get_operator_sessions',{ended,limit:SESSIONS_PAGE,...(before?{before}:{})});
/// As many pages of a list as the page's own refresh reads anew: a list
/// opened deeper than that is shown from its first page again.
export const QUIET_PAGES=4;
/// Reads both lists anew, or (`more`: 'open' | 'ended') the next page of one.
/// Every reading of the lists anew is a turn (`state.operatorSessionsTurn`):
/// only the last one asked is shown, in whatever order the answers come, and
/// a next page belongs to the turn it was asked in. `state.operatorSessionsFailed`
/// says the last reading failed: the tab shows it and offers to read again;
/// the next refresh of the page reads again by itself.
///
/// `quiet`: the page's own refresh, while the tab is open (for now by the
/// page's timer). It reads each list to the depth the administrator has
/// opened — every page of it anew, following the operator's own word of the
/// next — and puts the whole in place of what was shown, never a row read
/// now beside one read before. A list that counts another number of
/// sessions, or is opened deeper than QUIET_PAGES pages, is shown from its
/// first page. It gives way to what the administrator asks: it is no turn
/// of its own, it does not start while a next page is being asked, and its
/// answer is dropped if the lists were changed meanwhile — then it is read
/// once more after that (`then` is called when that reading has ended).
export async function loadOperatorSessions({state,api,getEpoch,more=null,quiet=false,then=()=>{}}) {
  if(!canViewOperator(state)||state.route!=='operator'||state.operatorTab!=='sessions')return {skipped:true};
  if(quiet&&more)return {skipped:true};
  if(quiet&&state.operatorSessionsAsking>0){state.operatorSessionsOwed=true;return {skipped:true};}
  const owner=state.owner,epoch=getEpoch();
  const list=more?state.operatorSessions?.[more]:null;
  if(more&&!list?.next)return {skipped:true};
  const turn=more||quiet?(state.operatorSessionsTurn||0):(state.operatorSessionsTurn=(state.operatorSessionsTurn||0)+1);
  const current=()=>canViewOperator(state)&&state.owner===owner&&getEpoch()===epoch&&(state.operatorSessionsTurn||0)===turn;
  const shown=state.operatorSessions;
  try{
    if(more){
      const ended=more==='ended';
      state.operatorSessionsAsking=(state.operatorSessionsAsking||0)+1;
      let page;
      try{page=checkOperatorSessions(await ask(api,ended,list.next),ended);}
      finally{
        state.operatorSessionsAsking--;
        // A refresh of the page that gave way to this is made now.
        if(!state.operatorSessionsAsking&&state.operatorSessionsOwed){
          state.operatorSessionsOwed=false;
          Promise.resolve().then(()=>loadOperatorSessions({state,api,getEpoch,quiet:true})).then(then,then);
        }
      }
      // The list read anew meanwhile is not continued by a page of the one before.
      if(!current()||state.operatorSessions?.[more]!==list)return {discarded:true};
      const known=new Set(list.rows.map(item=>item.id)),added=page.rows.filter(item=>!known.has(item.id));
      // The list is another by now — sessions ended, or fewer are kept: what
      // was shown is not patched with a page of it, both lists are read anew.
      // The same where the page's word of the end disagrees with the rows:
      // with no next page all of them are shown, with one not yet all.
      if(page.total!==list.total||added.length!==page.rows.length||!whole(page.total,list.rows.length+added.length,page.next))
        return loadOperatorSessions({state,api,getEpoch});
      state.operatorSessions={...state.operatorSessions,[more]:{rows:[...list.rows,...added],total:page.total,next:page.next}};
      state.operatorSessionsFailed=false;
      return {updated:true};
    }
    const [open,ended]=await Promise.all([anew(api,false,quiet?shown?.open:null),anew(api,true,quiet?shown?.ended:null)]);
    if(!current())return {discarded:true};
    if(quiet&&(state.operatorSessions!==shown||state.operatorSessionsAsking>0)){
      // The administrator opened more, or read anew, while this was read:
      // what was done stays, and the refresh is made once more after it.
      if(state.operatorSessionsAsking>0)state.operatorSessionsOwed=true;
      else return loadOperatorSessions({state,api,getEpoch,quiet:true});
      return {discarded:true};
    }
    state.operatorSessions={open,ended};
    state.operatorSessionsFailed=false;
    return {updated:true};
  }catch(error){
    // A next page of a list that was continued or read anew meanwhile fails for nobody;
    // nor does a refresh of the page whose lists were changed meanwhile.
    if(!current()||(more&&state.operatorSessions?.[more]!==list)||(quiet&&state.operatorSessions!==shown))return {discarded:true};
    if(isOperatorPermissionError(error)){clearOperatorRole(state);return {revoked:true};}
    // What was shown before stays, marked as not read anew.
    state.operatorSessionsFailed=true;
    readFailed(error);return {failed:true};
  }
}
/// With a live link the lists are read anew by the page's timer only this
/// often: an insurance, should a change ever go untold.
export const SESSIONS_INSURANCE_MS=120000;
/// Changes told of are read this far apart: many sessions are used at once.
export const SESSIONS_APART_MS=3000;
/// The lists kept as they are at the operator (watch.mjs), while the tab is
/// open and the page is seen. A change is read quietly, at its distance after
/// the reading before; `opened()` — the administrator opened the tab, or asked
/// to read again — reads both lists anew from their first page, at once;
/// `asked(false)` — the page itself is refreshed — at once and quietly.
/// A reading that gave way to what the administrator asked (a next page), was
/// dropped or failed leaves the mark, so the lists are read again.
export function createSessionsWatch({state,api,getEpoch,render=()=>{},hidden=()=>false,now,later}) {
  const watch=createWatch({apartMs:SESSIONS_APART_MS,insuranceMs:SESSIONS_INSURANCE_MS,...(now&&{now}),...(later&&{later}),busy:()=>Boolean(state.busy),
    open:()=>!hidden()&&canViewOperator(state)&&state.route==='operator'&&state.operatorTab==='sessions',
    read:async whole=>{
      const done=await loadOperatorSessions({state,api,getEpoch,quiet:!whole,then:render});
      render();
      return done.updated===true;
    }});
  return {...watch,opened:()=>watch.asked()};
}
/// Whether `count` rows shown agree with a page's word of the end, in a list
/// of `total`: with no next page all of them are shown, with one not yet all.
const whole=(total,count,next)=>next===null?count===total:count<total;
/// One list read anew: its first page, and — for the page's own refresh of a
/// list shown `deep` — the pages after it, each asked by the operator's word
/// of the next, until as many rows are read as were shown. All of them read
/// now; any that fails, fails the whole.
async function anew(api,ended,deep) {
  const first=checkOperatorSessions(await ask(api,ended),ended);
  const list={rows:first.rows,total:first.total,next:first.next};
  const wanted=deep&&deep.total===first.total&&deep.rows.length<=QUIET_PAGES*SESSIONS_PAGE?deep.rows.length:0;
  const known=new Set(list.rows.map(item=>item.id));
  while(list.next&&list.rows.length<wanted){
    const page=checkOperatorSessions(await ask(api,ended,list.next),ended);
    const added=page.rows.filter(item=>!known.has(item.id));
    // The list changed while its pages were read — another count, a session
    // told twice, or the page's word of the end at odds with the rows
    // (whole, below): shown from its first page.
    if(!whole(first.total,list.rows.length+added.length,page.next)||page.total!==first.total||added.length!==page.rows.length||!added.length)
      return {rows:first.rows,total:first.total,next:first.next};
    for(const item of added)known.add(item.id);
    list.rows=[...list.rows,...added];list.next=page.next;
  }
  return list;
}
function address(value) {
  return '<button type="button" class="copy-link" data-action="copy" data-value="'+e(tronAddress(value))+'"><code>'+e(short(tronAddress(value),10))+'</code></button>';
}
const from=item=>item.ip?e(item.ip):'<span class="muted">—</span>';
function more(list,name,busy) {
  return list.next?'<p class="table-note"><button type="button" class="button text" data-action="sessions-more" data-list="'+name+'"'+busy+'>Show more</button> <span class="small muted">'+number(list.rows.length)+' of '+number(list.total)+' are shown.</span></p>':'';
}
/// The Sessions tab of the operator page.
export function operatorSessionsView(state) {
  const data=state.operatorSessions,busy=state.busy?' disabled':'';
  const again='<button type="button" class="button text" data-action="sessions-refresh"'+busy+'>Try again</button>';
  if(!data&&state.operatorSessionsFailed)return '<section class="card operator-empty" role="alert"><h2>The sessions are unavailable</h2><p class="muted">The operator did not answer. It is asked again by itself while this tab is open.</p>'+again+'</section>';
  if(!data)return '<section class="card operator-empty"><h2>Loading the sessions</h2><p class="muted">The data will appear after the operator answers.</p></section>';
  const stale=state.operatorSessionsFailed?'<div class="notice warning" role="alert"><div><strong>The sessions were not read anew</strong><p>The lists below are as they were read before. '+again+'</p></div></div>':'';
  const open=stale+'<section class="card operator-sessions"><div class="section-heading"><div><h2>Open sessions</h2></div><span class="count">'+number(data.open.total)+'</span></div>'+
    '<div class="table-scroll"><table><thead><tr><th>Wallet</th><th>Address</th><th>Signed in</th><th>Last action</th><th>Ends if unused</th></tr></thead><tbody>'+
    (data.open.rows.length?data.open.rows.map(item=>'<tr><td>'+address(item.owner)+'</td><td>'+from(item)+'<small>'+e(item.origin)+'</small></td><td class="nowrap">'+e(dateTime(item.created_at_ms))+'</td><td class="nowrap">'+e(dateTime(item.last_used_at_ms))+'</td><td class="nowrap">'+e(dateTime(item.expires_at_ms))+'</td></tr>').join(''):
      '<tr><td colspan="5"><div class="table-empty">Nobody is signed in.</div></td></tr>')+
    '</tbody></table></div>'+more(data.open,'open',busy)+'</section>';
  const ended='<section class="card operator-sessions"><div class="section-heading"><div><h2>Ended sessions</h2></div><span class="count">'+number(data.ended.total)+'</span></div>'+
    '<div class="table-scroll"><table><thead><tr><th>Wallet</th><th>Address</th><th>Signed in</th><th>Ended</th><th>Why</th></tr></thead><tbody>'+
    (data.ended.rows.length?data.ended.rows.map(item=>'<tr><td>'+address(item.owner)+'</td><td>'+from(item)+'<small>'+e(item.origin)+'</small></td><td class="nowrap">'+e(dateTime(item.created_at_ms))+'</td><td class="nowrap">'+e(dateTime(item.closed_at_ms))+'</td><td>'+e(REASONS[item.close_reason]||'Ended')+'</td></tr>').join(''):
      '<tr><td colspan="5"><div class="table-empty">No session has ended yet.</div></td></tr>')+
    '</tbody></table></div>'+more(data.ended,'ended',busy)+
    '<p class="small muted table-note">How long an unused session lasts, how many one wallet may have and how many ended ones are kept are in Settings.</p></section>';
  return open+ended;
}
