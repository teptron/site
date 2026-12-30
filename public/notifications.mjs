// The bell: what happened to one's operations without one's hand — an order
// executed in part or in full, expired or closed by the operator, an operation
// that failed, TEP or TRX ready to be taken. What the visitor did himself is
// not told back to him. Each line leads to its operation under Activity.
// A transaction that is not final yet makes no line.
//
// The events are read from the visitor's own operations as the operator gives
// them; what has been seen is one time per wallet, kept in this browser.
import {checkOperationPage} from './pages.mjs';
import {escapeHtml as e,formatUnits as amount,number,dateTime,dateTimeSeconds as stamp,addressText} from './format.mjs';

export const NOTE_LIMIT=30;
/// What the bell is made of: the first page of what is in progress — the newest first, a hundred;
/// what waits beyond them is not in the bell, the Activity's list has the same first hundred —
/// and what ended last, whenever it was begun. As the Activity asks for the same (operations.mjs),
/// one request serves both.
const IN_PROGRESS={scope:'mine',limit:100,statuses:['pending']};
const ENDED={scope:'mine',limit:50,statuses:['failed','success','cancelled'],sort:'ended'};
const step=(op,key)=>op.steps?.find(s=>s.key===key)||null;
const time=(...values)=>values.find(v=>Number.isSafeInteger(v))??null;
const FAILED_NAME={mint:'TEP purchase',redeem:'TEP redeem',rent:'Order',release:'Release of a rental',renew:'Renewal of a rental',deposit:'Deposit',withdraw:'Withdrawal',energy:'Deposit Energy',faucet:'Test TRX'};

/// The events of one operation, each {id, op, list, at, text, tone}.
export function operationEvents(op) {
  if (!op||typeof op.id!=='string'||!Array.isArray(op.steps)) return [];
  const out=[], s=op.summary||{};
  const list=op.status==='pending'?'history':'historyDone';
  const add=(kind,at,text,tone='info')=>{ if (at!==null) out.push({id:op.id+'|'+kind,kind,op:op.id,list,at,text,tone}); };
  if (op.type==='rent'&&s.chain_only===true) {
    // Known only from its payments: that they are final, not how the order ended.
    const payments=step(op,'payments'), n=s.chain_payments;
    if (op.status==='success'&&Number.isSafeInteger(n)) add('paid-'+n,time(payments?.at_ms,op.started_at_ms),
      'Rental '+(n===1?'payment':'payments')+' confirmed: '+number(n)+', '+amount(s.chain_paid_sun,6,6)+' TRX; the order\'s outcome is unknown','info');
  } else if (op.type==='rent') {
    const delivery=step(op,'delivery'), closed=step(op,'closed');
    const energy=s.energy!=null?number(s.energy):'';
    // Only what is final is told: a delivery in a block that may still be
    // replaced is no event yet. The line's number, its time and its Energy
    // are of the final deliveries alone, so nothing that happens to a later
    // part moves it. Energy the operator does not tell is not made up.
    const final=Number.isSafeInteger(delivery?.parts_final)?delivery.parts_final:0;
    const finalEnergy=typeof s.final_energy==='string'&&/^\d+$/.test(s.final_energy)?s.final_energy:null;
    if (op.status==='pending'&&final>0)
      add('part-'+final,time(delivery.final_at_ms),'Order of '+energy+' Energy executed in part'+(finalEnergy!==null?': '+number(finalEnergy)+' Energy delivered':''));
    if (op.status==='success') add('done',time(closed?.at_ms,delivery?.at_ms),'Order of '+energy+' Energy executed in full','good');
    // A cancellation the visitor asked for is his own; the rest closed without him.
    if (op.status==='cancelled'&&closed?.label==='Expired') add('expired',time(closed.at_ms),'Order of '+energy+' Energy expired'+(Number(s.delivered_energy)>0?' with '+number(s.delivered_energy)+' Energy delivered':''));
    else if (op.status==='cancelled'&&s.cancel_requested!==true) add('closed',time(closed?.at_ms),'Order of '+energy+' Energy closed by the operator');
  }
  if (op.status==='failed') {
    const bad=op.steps.find(x=>x.state==='failed');
    // A failed execution in a block can be undone with the block: the operator
    // says of every failed transaction whether it stands (`final`), and one
    // that may not is not told. An order closed by the book is no transaction
    // and has no such word.
    if (bad?.final!==false) add('failed',time(bad?.at_ms,op.started_at_ms),(FAILED_NAME[op.type]||'Operation')+' failed'+(bad?.error?': '+bad.error:''),'bad');
  }
  // What waits for the owner's hand is required: it stays in the bell until it is done.
  const required=x=>{ if (out.length&&out.at(-1).kind===x) out.at(-1).required=true; };
  for (const action of op.actions||[]) {
    if (action.type==='withdraw') { add('payout',time(step(op,'unstake')?.at_ms,op.started_at_ms,0),amount(s.assets_sun)+' TRX ready to collect from the redeem','good');required('payout'); }
  }
  if (op.type==='renew'&&op.status==='success'&&step(op,'transfer')?.state==='solid') add('renewed',time(step(op,'transfer')?.at_ms,op.started_at_ms),'Rental renewed: it runs until '+dateTime(s.new_end_ms),'good');
  if (op.type==='faucet'&&op.status==='success'&&step(op,'transfer')?.state==='solid') add('received',time(step(op,'transfer')?.at_ms,op.started_at_ms),'+'+amount(s.amount_sun,6,6)+' test TRX received','good');
  return out;
}
/// The action that waits for the owner — Get TRX; an order's Edit or Cancel does not.
export const REQUIRED_ACTIONS=['withdraw'];
export const actionRequired=op=>(op?.actions||[]).some(a=>REQUIRED_ACTIONS.includes(a.type));
/// All events of the operations given: what is required first, then the newest first; those of one
/// time by their names, so that they stand in one order whichever reading they came by. An
/// operation given twice is told as it is given first.
export function noteEvents(rows) {
  const seen=new Set(),unique=(rows||[]).filter(op=>op&&!seen.has(op.id)&&seen.add(op.id));
  return unique.flatMap(operationEvents).sort((a,b)=>(b.required?1:0)-(a.required?1:0)||b.at-a.at||(a.id<b.id?1:a.id>b.id?-1:0)).slice(0,NOTE_LIMIT);
}

const key=(config,owner)=>'tep-notes-seen:'+(config?.network_id||'')+':'+owner;
/// The time up to which the visitor has seen the events. The first visit sees
/// what was before it as seen: the bell starts from now, not from all history.
export function seenAt(storage,config,owner,now=Date.now()) {
  try {
    const value=Number(storage?.getItem(key(config,owner)));
    if (Number.isSafeInteger(value)&&value>0) return value;
    storage?.setItem(key(config,owner),String(now));
  } catch {}
  return now;
}
export function markSeen(storage,config,owner,at) {
  try { storage?.setItem(key(config,owner),String(at)); } catch {}
}
/// What the bell counts: every required line until it is done, and the other lines not yet seen.
export function unread(events,seen) { return events.filter(x=>x.required||x.at>seen).length; }

export function createNoteActions({state,api,storage,getEpoch,render}) {
  return {
    /// True when the events were read anew. Each half is checked whole before anything is changed,
    /// as a table's page is: one that is refused, or is no answer to what was asked, and the bell
    /// stays as it was. `reads`: the reads of the refresh it is a part of (api.mjs, `sharedReads`).
    async load(reads=api) {
      if (!state.owner) { state.notes=null;return false; }
      const owner=state.owner,epoch=getEpoch();
      try {
        const [pending,ended]=await Promise.all([IN_PROGRESS,ENDED].map(asks=>reads.rpc('get_operation_list',asks).then(data=>checkOperationPage(data,asks))));
        if (state.owner!==owner||getEpoch()!==epoch) return false;
        // The two are read apart. An operation in both is told once, as over: a rule, not a word of
        // which is the newer. One that moved between them, back with its block, may be told as it
        // was, or be in neither, until the next reading.
        state.notes={owner,events:noteEvents([...ended.rows,...pending.rows]),seen:seenAt(storage,state.config,owner)};
        return true;
      } catch { return false; }
    },
    close() { state.notesOpen=false;if (state.notes) delete state.notes.seenBefore; },
    toggle() {
      const open=!state.notesOpen;this.close();state.notesOpen=open;
      // What the open list shows is seen.
      if (state.notesOpen&&state.notes?.events.length) {
        const newest=Math.max(...state.notes.events.map(x=>x.at));
        if (newest>state.notes.seen) { state.notes.seenBefore=state.notes.seen;state.notes.seen=newest;markSeen(storage,state.config,state.owner,newest); }
      }
      render();
    }
  };
}

export const BELL='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0"/></svg>';
/// The small bell beside the id of an operation that waits for the owner.
export function requiredMark(op) {
  return actionRequired(op)?'<span class="op-required" title="Action required" aria-label="Action required" role="img">'+BELL+'</span>':'';
}
/// The bell beside the account button, and its list under it.
export function noteBell(state) {
  if (!state.owner) return '';
  const notes=state.notes?.owner===state.owner?state.notes:null;
  const events=notes?.events||[], count=notes?unread(events,notes.seen):0;
  const required=events.filter(x=>x.required).length;
  // Lines new at the moment the list was opened stay marked while it is open.
  const fresh=notes?.seenBefore??notes?.seen??Infinity;
  const label=count?(required?required+' action'+(required===1?'':'s')+' required'+(count>required?', ':''):'')+(count>required?(count-required)+' new event'+(count-required===1?'':'s'):''):'Events';
  return '<span class="note-anchor"><button type="button" class="note-bell'+(required?' required':'')+'" data-action="notes" aria-haspopup="menu" aria-expanded="'+(state.notesOpen?'true':'false')+'" aria-label="'+label+'" title="'+label+'">'+BELL+
    (count?'<span class="note-count">'+(count>9?'9+':count)+'</span>':'')+'</button>'+
    (state.notesOpen?'<div class="note-list" role="menu">'+(events.length?events.map(x=>'<button type="button" role="menuitem" class="note t-'+x.tone+(x.required?' required':x.at>fresh?' new':'')+'" data-action="note-open" data-list="'+x.list+'" data-id="'+e(x.op)+'"><time>'+e(stamp(x.at))+'</time><span>'+e(addressText(x.text))+'</span></button>').join(''):
      '<p class="small muted note-empty">No events yet.</p>')+'</div>':'')+'</span>';
}
