// The owner's own orders as the page knows them. The portfolio gives the first
// open ones and those it was asked for by name; an order beyond them (the 51st
// open one, one that is over) is read by its name when the owner acts on it.
import {checkPortfolio} from './data.mjs';
import {orderEditable} from './forms.mjs';
import {ApiError,readFailed} from './api.mjs';

/// An own order the last portfolio told of, open or asked for by name; null when it told of none.
export function ownOrder(state,id) {
  if (typeof id!=='string'||!id) return null;
  const p=state.portfolio;
  return p?.named_orders?.find(o=>o.id===id)||p?.orders?.find(o=>o.id===id)||null;
}

/// What a portfolio is asked for by name: what the ledger waits for, and the
/// order being changed (and `extra`), so that it stays known whatever the page of open orders holds.
export function portfolioNames(state,ledger,owner,extra=[]) {
  return ledger.pendingNames(owner,{orders:[...extra,state.editOrder].filter(Boolean)});
}

/// The number of a portfolio read, in the order the reads were begun.
export function readStarted(state) { state.readSeq=(state.readSeq||0)+1;return state.readSeq; }
/// A portfolio answer taken into the page and the ledger. Reads end in any order: for each
/// order it tells of, what a read begun later already told stands (an order a later answer
/// says is filled is not made active again by an earlier one), whichever came first. Of an
/// answer asked before the one shown only the orders not known yet are taken.
export function acceptPortfolio(state,ledger,owner,fresh,named,seq) {
  keepEdited(state.portfolio,fresh,named,state.editOrder);
  const seen=state.orderSeen||(state.orderSeen=new Map());
  for (const key of ['orders','named_orders']) fresh[key]=fresh[key].map(o=>{
    const last=seen.get(o.id);
    if (last&&last.seq>seq) return last.order;
    seen.set(o.id,{seq,order:o});return o;
  });
  if (state.portfolio&&seq<(state.portfolioSeq||0)) {
    const known=new Set([...state.portfolio.orders,...state.portfolio.named_orders].map(o=>o.id)),more=[];
    for (const o of [...fresh.named_orders,...fresh.orders]) if (!known.has(o.id)) { known.add(o.id);more.push(o); }
    state.portfolio={...state.portfolio,named_orders:[...state.portfolio.named_orders,...more]};
  } else { state.portfolio=fresh;state.portfolioSeq=seq; }
  ledger.reconcile(owner,fresh);
  return fresh;
}
/// A fresh portfolio of `owner` with `named` in it, taken into the page and the ledger
/// unless the owner changed meanwhile. `same()` says whether the answer still belongs to the page.
export async function loadPortfolio({state,api,ledger},owner,named,same=()=>true) {
  const seq=readStarted(state);
  const answer=await api.rpc('get_portfolio',{named});
  if (!same()||state.owner!==owner) return null;
  return acceptPortfolio(state,ledger,owner,checkPortfolio(answer,owner),named,seq);
}

/// Reading an own order by its name for a change (Edit) and for a cancellation. Each has its
/// own generation: a later ask of the same kind, the change closed, another owner or a new
/// sign-in (`getEpoch`) make an earlier answer, or its error, belong to nothing.
/// `fillEdit(order)` fills the change from the order read; `closeHistories(id)` closes the
/// histories of its rows; `friendly(error)` is the visitor's text of an error.
export function createOrderReads({state,api,ledger,getEpoch,render,toast,friendly,fillEdit,closeHistories=()=>{}}) {
  let editAsk=0,cancelAsk=0;
  async function read(id,same) {
    const owner=state.owner;
    const named=portfolioNames(state,ledger,owner);
    if (!named.orders.includes(id)) named.orders=[id,...named.orders].slice(0,20);
    const fresh=await loadPortfolio({state,api,ledger},owner,named,same);
    return fresh?{order:ownOrder(state,id)}:null;
  }
  function closeEdit() { editAsk++;state.editOrder=null;state.editLoading=false; }
  return {
    closeEdit,
    /// Opens the change at once ("Reading the order…") and fills it from the order read anew.
    async openEdit(id) {
      const ask=++editAsk,owner=state.owner,epoch=getEpoch();
      const current=()=>ask===editAsk&&epoch===getEpoch()&&state.owner===owner&&state.editOrder===id;
      state.editOrder=id;state.editLoading=true;state.formError=null;
      closeHistories(id);render();
      let found;
      try { found=await read(id,current); }
      catch(error) {
        if (!current()) return;
        closeEdit();render();toast(friendly(error),'danger');return;
      }
      if (!current()||!found) return;
      state.editLoading=false;
      if (!orderEditable(found.order)) { closeEdit();render();toast('This order can no longer be changed. Refresh the data.','warning');return; }
      fillEdit(found.order);render();
    },
    /// The order a cancellation is for: the one the page has, else read by its name. Null
    /// when there is none to cancel or the answer no longer belongs to the page.
    async cancelTarget(id) {
      // Every choice is a new generation, the one the page has too: only the last chosen
      // may open its confirmation.
      const ask=++cancelAsk,owner=state.owner,epoch=getEpoch();
      const current=()=>ask===cancelAsk&&epoch===getEpoch()&&state.owner===owner;
      const known=ownOrder(state,id);
      if (known) return known;
      let found;
      try { found=await read(id,current); }
      catch(error) { if (current()) toast(friendly(error),'danger');return null; }
      if (!current()||!found) return null;
      if (!found.order) { toast('The order was not found in your current list. Refresh the data.','warning');return null; }
      return found.order;
    }
  };
}

/// An answer asked before the change of an order began does not name it: the
/// order being changed is kept as the page had it until an answer names it.
export function keepEdited(previous,fresh,named,id) {
  if (!id||named?.orders?.includes(id)) return;
  if (fresh.named_orders.some(o=>o.id===id)||fresh.orders.some(o=>o.id===id)) return;
  const known=previous?.named_orders?.find(o=>o.id===id)||previous?.orders?.find(o=>o.id===id);
  if (known) fresh.named_orders=[...fresh.named_orders,known];
}

/// What a cancellation came to, by the operator's answer, and the order to lead to where
/// another took this one's place. A mark that a cancel was asked may outlive the order: how
/// the order ended is looked at first.
export function cancelNotice(result) {
  const status=result?.status,next=result?.replaced_by;
  const say=(text,type='success',order=null)=>({text,type,order});
  if (typeof next==='string'&&next) return say('This order has already been replaced. The cancellation did not affect the new order.','warning',next);
  if (status==='filled') return say('The order was already filled. There was nothing left to cancel.','warning');
  if (status==='cancelled') return say('The rest of the order is cancelled. Related obligations are still accounted for.');
  if (status==='expired'||status==='aborted') return say('The order was already closed.','warning');
  if (status==='reconciliation'&&result.cancel_requested===true) return say('The cancellation is accepted. A part is still being delivered; no new parts will follow.');
  return say('The cancellation is accepted. Its result will appear in your orders.');
}

/// The window of one own order, read by its exact id: it needs no table to hold the order, sends
/// nothing and follows no further change of it. An answer after the window closed, another was
/// opened, or the owner or the sign-in changed belongs to nothing.
export function createOrderWindow({state,api,getEpoch,render}) {
  let ask=0;
  return {
    close() { ask++;state.orderWindow=null;render(); },
    async open(id) {
      if (!state.owner||typeof id!=='string'||!id) return;
      const mine=++ask,owner=state.owner,epoch=getEpoch();
      const current=()=>mine===ask&&epoch===getEpoch()&&state.owner===owner&&state.orderWindow!==null;
      const show=more=>{ state.orderWindow={id,owner,loading:false,missing:false,data:null,...more};render(); };
      state.toast=null;show({loading:true});
      try {
        const data=await api.rpc('get_order_history',{id});
        if (!current()) return;
        if (data?.order_id!==id||data.owner!==owner||typeof data.status!=='string'||!Array.isArray(data.events)) throw new Error('The operator did not return this order.');
        show({data});
      } catch(error) {
        if (!current()) return;
        const missing=error instanceof ApiError&&error.message==='order not found';
        if (!missing) readFailed(error);
        show({missing});
      }
    }
  };
}
