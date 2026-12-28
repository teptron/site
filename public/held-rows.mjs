// The lists of operations, kept by one who holds pages of them and is told of their
// changes (lists.mjs). While the events come, a page that is held is given at once, as it
// is by all that was told; nothing is asked. A page not held, or of which something is not
// known, and every page while no events come, is read: asked with the tags of the rows it
// was given last (`have`), and what the operator names by its tag alone is put back from
// them. Whoever asks for a page gets it whole and
// checked, each row with its tag, and knows nothing of this.
//
// Held in memory only, for the owner's visit; of an administrator's scopes, for the term
// of the role (operator.mjs lets them go with the rest that was shown by it).
import {asksText} from './api.mjs';
import {checkOperationPage,isTag} from './pages.mjs';
import {HeldList,LIST_NAMES,pageMoment} from './lists.mjs';

/// So many pages of a list are held at most; the one not asked for longest goes first.
export const HELD_PAGES=16;
/// So often a page is asked for while what comes is of before what was told.
const TRIES=4;
const unverifiable=()=>new Error('The operator did not return a verifiable list of operations.');

/// The rows of an answer with the tags alone put back from `held`; null when they do not fit it:
/// a tag not named in the request, a row without its own or given whole under a tag that was
/// named, one row or one operation twice.
function putBack(rows,held) {
  const tags=new Set(),ids=new Set(),whole=[];
  for (const given of rows) {
    const row=typeof given==='string'?held.get(given):held.has(given?.tag)?null:given;
    if (!row||!isTag(row.tag)||tags.has(row.tag)||ids.has(row.id)) return null;
    tags.add(row.tag);ids.add(row.id);whole.push(row);
  }
  return whole;
}
/// `api` with its pages of operations read so; every other call, and an operation by its id, as it is.
export function heldLists({state,api,getEpoch}) {
  // The lists whose changes come: those the last answer of the events was asked for.
  let live=new Map();
  // The lists held of this visit, by their scopes; begun anew with another.
  function lists() {
    const by=JSON.stringify([state.owner,getEpoch()]);
    if (!state.ops.held||state.ops.heldBy!==by) { state.ops.held=new Map();state.ops.heldBy=by; }
    return state.ops.held;
  }
  function listOf(name) {
    const held=lists();
    if (!held.has(name)) held.set(name,new HeldList());
    return held.get(name);
  }
  function answered(list,range,{scope,limit}) {
    const {rows,bound}=range;
    return {schema:1,scope,source:{missing:list.missing},total:list.total(range),limit,next:bound,rows};
  }
  // The pages on their way, of each list.
  const flying=new WeakMap();
  /// While the events come, all that is told till a page comes is laid over it: whoever asks for
  /// one that is on its way needs no reading of their own.
  function page(params) {
    const list=listOf(params.scope),key=asksText(params);
    if (live.get(params.scope)!==list) return read(params,list,key);
    if (!flying.has(list)) flying.set(list,new Map());
    const ways=flying.get(list);
    if (!ways.has(key)) {
      const over=()=>{ ways.delete(key); },asked=read(params,list,key);
      ways.set(key,asked);asked.then(over,over);
    }
    return ways.get(key);
  }
  async function read(params,list,key) {
    const held=lists(),owner=state.owner,epoch=getEpoch(),term=state.roleTerm,own=params.scope==='mine';
    const still=()=>state.ops.held===held&&held.get(params.scope)===list&&state.owner===owner&&getEpoch()===epoch&&(own||(state.isAdmin===true&&state.roleTerm===term));
    const known=live.get(params.scope)===list?list.view(key):null;
    if (known) {
      list.ranges.delete(key);list.ranges.set(key,known);
      return answered(list,known,params);
    }
    try {
      for (let whole=false,n=0;n<TRIES;n++) {
        // Of this request alone: what is put back is what it named, whatever is read meanwhile.
        const had=whole?new Map():new Map((list.ranges.get(key)?.rows||[]).map(row=>[row.tag,row])),ask=list.ask(key,params);
        let data;
        try { data=await api.rpc('get_operation_list',{...params,have:[...had.keys()],at:true}); }
        catch (error) { list.lost(ask);throw error; }
        if (!still()) throw new Error('The visit this list was asked in is over.');
        const rows=Array.isArray(data?.rows)?putBack(data.rows,had):null;
        if (!rows) {
          list.lost(ask);
          if (!Array.isArray(data?.rows)) checkOperationPage(data,params);
          // Not to be put together: asked once more, whole; that one wrong too is no answer.
          if (!had.size) throw unverifiable();
          whole=true;continue;
        }
        let moment;
        try {
          moment=pageMoment(checkOperationPage({...data,rows},params));
          if (!moment||rows.length>params.limit||data.next!==null&&!rows.length) throw unverifiable();
        } catch (error) { list.lost(ask);throw error; }
        if (!list.page(ask,{...moment,rows,more:data.next!==null})) continue;
        for (const other of list.ranges.keys()) { if (list.ranges.size<=HELD_PAGES) break;if (other!==key) list.close(other); }
        const range=list.ranges.get(key);
        // By what was told while it was on its way a row went from it, and there is more beyond.
        if (range.short&&n<TRIES-1) continue;
        return answered(list,range,params);
      }
      throw new Error('The list changed while it was read.');
    } catch (error) {
      // Whatever went wrong, the next reading is whole.
      if (still()) list.close(key);
      throw error;
    }
  }
  return {
    rpc:(method,params,...more)=>method==='get_operation_list'&&params.id===undefined?page(params):api.rpc(method,params,...more),
    /// What the events are to tell of too: each list with where the page stands in it, or null, and
    /// `held`, for [`told`] to know what was asked. An administrator's lists only under the role.
    places() {
      if (!state.owner) return null;
      const asked={},held={};
      for (const name of LIST_NAMES) {
        if (name!=='mine'&&state.isAdmin!==true) continue;
        const list=listOf(name);
        asked[name]=list.place();held[name]={list,turn:list.turn};
      }
      return {lists:asked,held};
    },
    /// What was told of the lists asked for (events.mjs has checked it), to one who asked by `asked`.
    /// `changed`: a page may be another now; `denied`: the role is not this session's.
    told(said,{lists:asked,held}) {
      let changed=false,denied=false;
      const now=lists();live=new Map();
      for (const [name,{list,turn}] of Object.entries(held)) {
        // Of a visit, a term of the role or a place that is over: nothing to what is held now.
        if (now.get(name)!==list||list.turn!==turn) continue;
        const one=said[name];
        if (one?.denied) { denied=true;continue; }
        if (one) { list.told(one,asked[name]);if (!one.more) changed=true; }
        if (list.at) live.set(name,list);
      }
      return {changed,denied};
    },
    /// Whether the changes of one's own lists are told.
    live() { const list=lists().get('mine');return list!==undefined&&live.get('mine')===list; },
    /// Whether the events come: while they do not, what is held may be of before.
    link(on) { if (!on) live=new Map(); },
  };
}
