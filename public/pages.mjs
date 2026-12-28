// A list read by the page: each page is asked after the `next` of the
// one before it, never by a number of rows to skip. The cursors each shown
// page was asked with are kept, the first page's (null) at the bottom, so
// Back asks again with the one below and the page's number is how deep it
// is. A page past the end of a list that shrank, or a cursor the operator no
// longer takes (`invalid_cursor`, after a restart), leads to the first page,
// asked once. An answer to a request a newer one replaced is dropped.
import {ApiError} from './api.mjs';

// A list whose request can change (another filter, size, owner) names it in
// `asks`; the cursors shown are of the request in `shown`. While the two
// differ the shown page's cursors are of another list: no Back or Next by
// them, only its first page.
export function newPages(limit) {
  return {stack:[null],limit,data:null,loading:false,asked:0,asks:null,shown:null};
}
/// Whether the cursors shown are of the list asked for now.
export function pagesCurrent(p) { return p.shown===p.asks; }
/// The operator no longer takes the cursor (it restarted, or the cursor is not its own).
export function cursorRefused(error) {
  return error instanceof ApiError&&error.message==='invalid_cursor';
}
/// The cursor the shown page was asked with.
export function shownAfter(p) { return p.stack[p.stack.length-1]; }
/// The cursors of the next page and of the one before, or null where there is none.
export function nextStack(p) { return pagesCurrent(p)&&p.data&&p.data.next!==null&&p.data.next!==undefined?[...p.stack,p.data.next]:null; }
export function backStack(p) { return pagesCurrent(p)&&p.stack.length>1?p.stack.slice(0,-1):null; }
export const isOperation=row=>!!row&&typeof row.id==='string'&&!!row.id&&typeof row.type==='string'&&typeof row.status==='string'&&Array.isArray(row.steps);
/// The form of the tag of an operation: 32 hex digits.
export const isTag=tag=>typeof tag==='string'&&/^[0-9a-f]{32}$/.test(tag);
/// A page of operations (`get_operation_list`) that answers what was asked: of the scope, whole
/// in its form, every row of a status asked for. One check for all who read such a page — two who
/// share an answer must not take it differently. Anything else is thrown: no answer.
export function checkOperationPage(data,{scope,statuses}) {
  // The next page follows `next`: the place of the last row given, null on the last page.
  const next=data?.next;
  if(!data||data.schema!==1||data.scope!==scope||!Array.isArray(data.rows)||!Number.isSafeInteger(data.total)||
    (next!==null&&(!next||!Number.isSafeInteger(next.key)||next.key<-1||typeof next.id!=='string'||!next.id||next.id.length>128))||
    data.rows.some(row=>!isOperation(row)||(statuses&&!statuses.includes(row.status))))
    throw new Error('The operator did not return a verifiable list of operations.');
  return data;
}
const isLine=line=>!!line&&typeof line.status==='string'&&typeof line.text==='string'&&[line.at_ms,line.block].every(n=>n==null||Number.isSafeInteger(n))&&
  [line.txid,line.error].every(text=>text==null||typeof text==='string');
/// The operation asked for by its id, with its whole history — a list, though there be nothing in
/// it; null when the operator says there is none. Anything else is thrown: no answer.
export function checkOperation(data,{scope,id}) {
  const op=data?.operation;
  if(!data||data.schema!==1||data.scope!==scope||
    (op!==null&&(!isOperation(op)||op.id!==id||!Array.isArray(op.history)||!op.history.every(isLine)||(op.tag!==undefined&&!isTag(op.tag)))))
    throw new Error('The operator did not return a verifiable operation.');
  return op;
}
/// Asks the page after `after` with `ask(after)`; shown, `stack` is the
/// pages' cursors from then on. `still()` says whether the answer is still
/// wanted (the owner, the network). True when the page was taken; its
/// cursors are then of the request `p.asks` named when it was asked.
export async function loadPage(p,ask,after,stack,still=()=>true,again=false) {
  const asked=++p.asked,asks=p.asks;
  p.loading=true;
  const current=()=>asked===p.asked&&still();
  try {
    const data=await ask(after);
    if (!current()) return false;
    // Nothing at the cursor: the list shrank under it. From the first page, once.
    if (!data.rows.length&&after!==null&&!again) return await loadPage(p,ask,null,[null],still,true);
    p.data=data;p.shown=asks;
    p.stack=data.total===0||after===null?[null]:stack;
    return true;
  } catch (error) {
    if (!current()) return false;
    if (cursorRefused(error)&&after!==null&&!again) return await loadPage(p,ask,null,[null],still,true);
    throw error;
  } finally {
    if (asked===p.asked) p.loading=false;
  }
}
/// Back and Next above a list, with its page's number and how many there
/// are in all: a range of rows would be wrong once rows before the cursor
/// are gone.
/// `middle` stands between the count and the buttons; `always`: shown with one page too.
export function pager(p,action,{list='',middle='',always=false}={}) {
  const data=p.data;
  if (!data||(!always&&p.stack.length<=1&&(data.next===null||data.next===undefined))) return '';
  const attr=list?' data-list="'+list+'"':'';
  return '<span class="small muted">'+(data.total?'Page '+p.stack.length+' · '+data.total+' in all':'0')+'</span>'+middle+
    '<button type="button" class="button text" data-action="'+action+'"'+attr+' data-step="-1"'+(p.stack.length<=1?' disabled':'')+'>← Back</button>'+
    '<button type="button" class="button text" data-action="'+action+'"'+attr+' data-step="1"'+(nextStack(p)?'':' disabled')+'>Next →</button>';
}
