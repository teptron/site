// "Renew": the owner of a running rental pays for more whole days and its end moves by them.
// The Energy and its recipient stay as they are.
//
// A renewal does not wait: what cannot be done now is refused with a reason. One signed consent
// is one try, and the very same consent handed in again is answered by what became of the first
// — so while the service only says "not now" it is handed in again as it is (`placeRenewal`),
// and nothing is signed twice.
import {ApiError,friendlyError,handlingEnded,readFailed} from './api.mjs';
import {at,uint,parseUnits,formatUnits as amount,number,dateTime,tronAddress,escapeHtml as e} from './format.mjs';
import {rentalPayment,rentalDiscount,discountOf,unitsInput} from './forms.mjs';
import {ORDER_SIGNATURE_SCHEME,UTF8_SIGNING_MODE,readableSigningText,renewalSigningMessage} from './signing.mjs';

const DAY=86400,DAY_MS=DAY*1000;
/// The longest a consent may stay good, from the chain's time (the signer takes none held longer).
const MOST_WINDOW_MS=3600000;
export const RENEW_DEFAULTS=Object.freeze({days:'1',price:''});
export const RENEWAL_NOTE='The network fee is paid even if the renewal fails. No new Energy is delivered: the rental only runs longer.';
const TERMS_CHANGED='The terms of the renewal have changed. Nothing was signed: check them and try again.';
const LEFT='The account or the form changed while the renewal was being prepared. Nothing was signed.';

const broken=()=>new ApiError('Invalid operator response',{code:'invalid_response',unknown:true});
const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const name=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const address=value=>typeof value==='string'&&/^41[0-9a-f]{40}$/.test(value);
const whole=value=>typeof value==='string'&&/^(0|[1-9][0-9]*)$/.test(value);
const time=value=>Number.isSafeInteger(value)&&value>0;

/// The states of a renewal, and those of them that are its outcome. `paid` and `reverted` are of
/// a block that may still be replaced: no outcome yet.
const STATES=new Set(['asked','sent','paid','reverted','done','failed','dropped']);
const OVER=new Set(['done','failed','dropped']);
/// Whether `value` is a renewal as the operator tells of one, of this lease and this id where named.
export function renewalRecord(value,{lease,id}={}) {
  return record(value)&&STATES.has(value.state)&&name(value.digest)&&name(value.lease)&&typeof value.renewal_id==='string'&&!!value.renewal_id
    &&(lease===undefined||value.lease===lease)&&(id===undefined||value.renewal_id===id)
    &&whole(value.added_days)&&whole(value.payment_sun)&&whole(value.fee_budget_sun)&&(value.fee_sun===null||whole(value.fee_sun))
    &&(value.txid===null||name(value.txid))&&time(value.ends_at_ms)&&time(value.new_end_ms);
}
/// The answer of get_renewal, whole and about this lease; anything else is thrown.
export function checkRenewal(answer,{lease,id}) {
  if (!record(answer)||answer.schema!==1||typeof answer.renewable!=='boolean'||(answer.last!==null&&!renewalRecord(answer.last,{lease,id}))) throw broken();
  if (!answer.renewable) { if (typeof answer.reason!=='string'||!answer.reason) throw broken();return answer; }
  if (!['energy','most_days','price_sun_per_million_energy_day','minimum_price_sun_per_million_energy_day','max_fee_limit_sun','fee_budget_sun'].every(key=>whole(answer[key]))
    ||answer.most_days==='0'||!address(answer.receiver)||!address(answer.deposit)||!time(answer.ends_at_ms)) throw broken();
  return answer;
}
/// What stands of the renewal `id` of a lease, asked under `session`: its record, or null where
/// none was taken. Throws where the operator did not say.
export async function renewalStanding(api,{lease,id,session}) {
  if (!name(lease)||typeof id!=='string'||!id) throw broken();
  return checkRenewal(await api.rpc('get_renewal',{lease,renewal_id:id},{session}),{lease,id}).last;
}

/// What the days typed cost at the price typed. No day of recovery is added, unlike in a new
/// order: nothing is delivered anew. An error names the field it is about.
export function renewalQuote(form,offer,dashboard) {
  const days=at('days',()=>{
    const typed=String(form.days??'').trim(),most=BigInt(offer.most_days);
    if (!/^[1-9][0-9]{0,3}$/.test(typed)||BigInt(typed)>most) throw new Error(most===1n?'This rental can be renewed by 1 day now.':'This rental can be renewed by 1 to '+most+' days now.');
    return typed;
  });
  const price=at('price',()=>{
    const typed=parseUnits(form.price,6,'Price in SUN'),least=BigInt(offer.minimum_price_sun_per_million_energy_day);
    if (BigInt(typed)<=0n) throw new Error('Price: the value must be greater than zero');
    if (BigInt(typed)<least) throw new Error('The price is below the minimum of the pool: '+amount(least,6,6)+' SUN per 1 Energy per day.');
    return typed;
  });
  const seconds=String(BigInt(days)*BigInt(DAY));
  const full=rentalPayment(offer.energy,seconds,price).estimated_payment_sun,off=discountOf(rentalDiscount(dashboard),full,seconds,1);
  const payment=uint(full)-uint(off);
  return {added_days:days,price_sun_per_million_energy_day:price,full_sun:full,discount_sun:off,payment_sun:payment.toString(),
    fee_budget_sun:offer.fee_budget_sun,most_sun:(payment+uint(offer.fee_budget_sun)).toString(),new_end_ms:offer.ends_at_ms+Number(days)*DAY_MS};
}
/// What the free balance lacks for it, in SUN; null where it is enough or not known.
function shortfall(quote,free) {
  if (free===null||free===undefined) return null;
  const lacks=uint(quote.most_sun)-uint(free);
  return lacks>0n?lacks.toString():null;
}
/// What the wallet may sign: the very renewal asked for (`scope`: its id, the lease, the owner,
/// the pool, the network, what was offered and what was reckoned), in a text made here anew.
export function validatePreparedRenewal(prepared,scope,now=Date.now()) {
  if (prepared?.signature_scheme!==ORDER_SIGNATURE_SCHEME||prepared?.signing_mode!==UTF8_SIGNING_MODE) throw new Error('The operator did not return a supported text format of the renewal.');
  const g=prepared.grant,message=readableSigningText(prepared.signing_message);
  if (message!==renewalSigningMessage(g)) throw new Error('The signature text does not match the terms of the renewal.');
  const {offer,quote}=scope;
  for (const key of ['renewal_id','network_id','pool','owner','lease']) if (g[key]!==scope[key]) throw new Error('The renewal was prepared for another rental, address or network.');
  const asked={deposit:offer.deposit,receiver:offer.receiver,resource:'1',energy:offer.energy,lease_end:String(offer.ends_at_ms/1000),
    added_days:quote.added_days,price_sun_per_million_energy_day:quote.price_sun_per_million_energy_day,payment_sun:quote.payment_sun,
    fee_budget_sun:offer.fee_budget_sun,max_fee_limit_sun:offer.max_fee_limit_sun};
  for (const [key,value] of Object.entries(asked)) if (g[key]!==value) throw Object.assign(new Error(TERMS_CHANGED),{changed:key});
  if (prepared.new_end_ms!==quote.new_end_ms||!name(prepared.digest)) throw new Error(TERMS_CHANGED);
  const until=Number(g.expires_at_ms);
  if (until<=now) throw new Error('The time to sign this renewal is over. Prepare it again.');
  if (until>scope.head_ms+MOST_WINDOW_MS) throw new Error('The renewal would stay valid for too long. Nothing was signed.');
  return message;
}
/// The lines of the review.
export function renewalDetails(offer,quote) {
  return [['Days added',quote.added_days],['Runs until',dateTime(quote.new_end_ms)],['Energy',number(offer.energy)],['Recipient',tronAddress(offer.receiver)],
    ['Payment',amount(quote.payment_sun,6,6)+' TRX'],['Network fee','up to '+amount(offer.fee_budget_sun,6,6)+' TRX']];
}

/// How long the page waits before the same consent goes again, and the least time it must then
/// have left: the transaction needs a minute of it.
export const RETRY_MS=10000,LEAST_LEFT_MS=65000;
/// "Not now" of the operator itself: nothing was decided, and the same consent may go again.
const passing=error=>handlingEnded(error)&&error.code==='operator_unavailable';
/// Hands the consent in by `send()`, and again as it is while the operator only says "not now",
/// until its time is nearly over, the visitor stops waiting (`state.renewalWaiting()`), or the
/// page is no more the one that asked (`still`). Then the last refusal is thrown.
export async function placeRenewal({send,expiresAt,state,render,still=()=>true,now=Date.now,pause=ms=>new Promise(done=>setTimeout(done,ms))}) {
  let stopped=false,wake=()=>{};
  try {
    for (;;) {
      try { return await send(); }
      catch (error) {
        if (!passing(error)||stopped||!still()||expiresAt-now()-RETRY_MS<LEAST_LEFT_MS) throw error;
        const stop=new Promise(done=>{ wake=done; });
        state.busy='Waiting for the network…';state.renewalWaiting=()=>{ stopped=true;wake(); };render();
        await Promise.race([pause(RETRY_MS),stop]);
        if (stopped||!still()) throw error;
      }
    }
  } finally { state.renewalWaiting=null; }
}
/// The words of a proven refusal.
export const renewalRefusal=error=>passing(error)?'The renewal could not be made now. Nothing was paid. Try again in a minute.':friendlyError(error);

/// What became of a renewal, for its owner; null while that is not final.
export function renewalOutcome(last) {
  if (!OVER.has(last?.state)) return null;
  if (last.state==='done') return {good:true,text:'The rental is renewed: it runs until '+dateTime(last.new_end_ms)+'.'};
  return {good:false,text:'The rental was not renewed. '+(last.state==='failed'?'Nothing was paid, but the network fee'+(last.fee_sun===null?'':' of '+amount(last.fee_sun,6,6)+' TRX')+' was spent.':'Nothing was spent.')};
}
/// The rows of renewals that are not over: those with no answer to their hand-in, and those
/// taken whose outcome is not final.
const waitsForAnswer=row=>['submitting','unknown'].includes(row.stage);
export const openRenewals=(ledger,owner)=>ledger.forOwner(owner).filter(row=>row.kind==='renewal'&&(waitsForAnswer(row)||row.stage==='observed'&&row.final!==true));
/// The row of a renewal the operator told of. Its outcome is told by the reading that finds it
/// (settleRenewals), so the row stays open until then, whatever the first answer said.
export function renewalTaken(ledger,id,last) {
  return ledger.update(id,{stage:'observed',status:last.state,final:false,...(last.txid?{txid:last.txid}:{})});
}
/// Asks what became of the open renewals of `owner`, under `session` — that owner's, or nothing
/// is asked — at most `most` at once, in turns. Returns what is to be said, each once:
/// `outcomes` ({good,text}) and `notTaken` (rows, forgotten).
/// "Not taken" of a lost hand-in is believed only when the consent could no longer be taken, by
/// the operator's own clock: until then it may still be on its way.
export async function settleRenewals({api,ledger,owner,session},most=5) {
  const said={outcomes:[],notTaken:[]};
  if (!session||session.owner!==owner) return said;
  const all=openRenewals(ledger,owner).sort((a,b)=>(Number(a.createdAt)||0)-(Number(b.createdAt)||0)||(a.id<b.id?-1:a.id>b.id?1:0));
  if (!all.length) return said;
  const turns=ledger.turns||(ledger.turns={}),turn='renewals.'+ledger.key+'.'+owner,start=(turns[turn]||0)%all.length,share=Math.min(most,all.length);
  turns[turn]=start+share;
  await Promise.all(Array.from({length:share},(_,i)=>all[(start+i)%all.length]).map(async row=>{
    // Null: none was taken. It is told by the renewal's own record, also once the rental is
    // over; a refusal says nothing of it, and the row waits.
    const ask=()=>renewalStanding(api,{lease:row.lease,id:row.id,session});
    try {
      let last=await ask();
      if (!last&&waitsForAnswer(row)) {
        const clock=await api.rpc('get_time',{},{session});
        if (!Number.isSafeInteger(clock?.now_ms)||!Number.isSafeInteger(row.expiresAt)||clock.now_ms<=row.expiresAt) return;
        last=await ask();
      }
      // The row as it is now: another reading, or another tab, may have settled it meanwhile.
      const now=openRenewals(ledger,owner).find(one=>one.id===row.id);
      if (!now) return;
      if (last) {
        renewalTaken(ledger,row.id,last);
        const outcome=renewalOutcome(last);
        if (outcome) { ledger.update(row.id,{final:true});said.outcomes.push(outcome); }
      } else if (waitsForAnswer(now)) { if (ledger.drop(row.id)) said.notTaken.push(now); }
      else ledger.update(row.id,{stage:'observed',status:'unknown',final:true});
    } catch {}
  }));
  return said;
}

/// Whether the row of a delegation is offered "Renew": Energy, still running. Whose it is the
/// row does not tell (a list asked for any role names none), so one received only is offered it
/// too, and the operator's refusal is shown.
export function mayRenew(state,row) {
  return Number(row?.resource)===1&&name(row.order)&&row.status!=='expired_pending_release'&&Number(row.expiry)*1000>(Number(state.dashboard?.head?.time)||0);
}
export function renewButton(state,row) {
  if (!mayRenew(state,row)) return '';
  const open=state.renew?.lease===row.order;
  return '<button type="button" class="button secondary toggle'+(open?' on':'')+'" data-action="renew" data-id="'+e(row.order)+'" aria-expanded="'+(open?'true':'false')+'">Renew</button>';
}
/// The form under the row. `free`: what is free on the payment wallet; `field`: the page's field.
export function renewForm(state,{free,field}) {
  const shown=state.renew,offer=shown.offer;
  const submit=enabled=>'<button class="button primary" type="submit"'+(enabled&&!state.busy?'':' disabled')+'>Sign in TronLink</button>';
  const form=body=>'<form class="account-form renew-form" data-form="renew">'+body+'</form>';
  if (shown.error) return form('<p class="small danger-text" role="alert">'+e(shown.error)+'</p>'+submit(false));
  if (!offer) return form('<p class="small muted" role="status">Checking the rental…</p>'+submit(false));
  if (!offer.renewable) return form('<p class="small" role="status">'+e(friendlyError(offer.reason))+'</p>'+submit(false));
  const typed=state.forms.renew,least=offer.minimum_price_sun_per_million_energy_day;
  let quote=null,wrong=null;
  try { quote=renewalQuote(typed,offer,state.dashboard); } catch (error) { wrong=error; }
  const lacks=quote?shortfall(quote,free):null,trx=sun=>e(amount(sun,6,6))+' TRX';
  const mark=key=>wrong?.field===key?' aria-invalid="true"':'';
  const row=(label,value)=>'<div><span class="muted">'+label+'</span><strong>'+value+'</strong></div>';
  return form(field('days','Days ('+(offer.most_days==='1'?'1 at most':'1 to '+number(offer.most_days))+')',typed.days,{id:'renew-days',placeholder:'1',unit:'days',extra:'maxlength="2" inputmode="numeric"'+mark('days')})+
    field('price','Price per 1 Energy per day',typed.price,{id:'renew-price',placeholder:least==='0'?'':'Min '+amount(least,6,6),unit:'SUN',extra:mark('price').trim()})+
    '<div class="quote-box" aria-live="polite">'+
      // After a submission the same remark stands beside its field; it is not said twice.
      (wrong&&state.formError?.form!=='renew'?'<div class="quote-error danger-text small" role="alert">'+e(wrong.message)+'</div>':'')+
      row('Payment',quote?trx(quote.payment_sun):'—')+
      (quote&&quote.discount_sun!=='0'?row('Discount, included','−'+trx(quote.discount_sun)):'')+
      row('Network fee','up to '+trx(offer.fee_budget_sun))+
      row('Runs until',quote?e(dateTime(quote.new_end_ms)):'—')+
      (lacks?'<p class="small danger-text" role="alert">Your payment wallet has '+trx(free)+' free: '+trx(lacks)+' more are needed.</p>':'')+
    '</div>'+submit(!!quote&&!lacks));
}

/// What the page does with the form: opens and closes it, reads what may be done, and prepares
/// the consent for its review. An answer that comes after the form was closed, another was
/// opened or the visit changed belongs to nothing.
export function createRenewals({state,api,ledger,working,requireWallet,fresh,free,getEpoch,here,newIntent,requestId,render}) {
  let asked=0;
  async function read() {
    const shown=state.renew;
    if (!shown||!state.owner) return;
    const mine=++asked,epoch=getEpoch(),current=()=>mine===asked&&epoch===getEpoch()&&state.renew===shown;
    try {
      const offer=checkRenewal(await api.rpc('get_renewal',{lease:shown.lease}),{lease:shown.lease});
      if (!current()) return;
      shown.offer=offer;shown.error=null;
      if (offer.renewable&&!shown.filled) {
        // The price of the order, or the least the pool takes now where that is more.
        const [price,least]=[offer.price_sun_per_million_energy_day,offer.minimum_price_sun_per_million_energy_day].map(BigInt);
        state.forms.renew={...RENEW_DEFAULTS,price:unitsInput(price>least?price:least,6)};shown.filled=true;
      }
    } catch (error) {
      if (!current()) return;
      const refused=error instanceof ApiError&&error.kind==='operation';
      if (!refused) readFailed(error);
      // What was read before stays through a reading that did not come out.
      if (refused) { shown.offer=null;shown.error=friendlyError(error); }
      else if (!shown.offer) shown.error='The rental could not be checked. Try again in a moment.';
    }
    render();
  }
  return {
    read,
    close() { asked++;state.renew=null;state.forms.renew={...RENEW_DEFAULTS};if (state.formError?.form==='renew') state.formError=null; },
    open(lease) {
      this.close();
      if (!state.owner||!name(lease)) return;
      state.renew={lease,offer:null,error:null,filled:false};render();
      return read();
    },
    prepare() {
      return working('Preparing the renewal…',async()=>{
        const epoch=getEpoch(),shown=state.renew,offer=shown?.offer,input={...state.forms.renew};
        const still=()=>{ if (epoch!==getEpoch()||!here()||state.renew!==shown) throw new Error(LEFT); };
        if (!offer?.renewable) return;
        await requireWallet();
        const dashboard=await fresh();
        still();
        const quote=renewalQuote(input,offer,dashboard);
        if (shortfall(quote,free())) throw new Error('Not enough TRX on the payment wallet for this renewal.');
        const id=requestId('renewal'),scope={renewal_id:id,lease:shown.lease,network_id:state.config.network_id,pool:state.config.pool,owner:state.owner,offer,quote,head_ms:dashboard.head.time};
        const prepared=await api.rpc('prepare_renewal',{lease:shown.lease,added_days:quote.added_days,price_sun_per_million_energy_day:quote.price_sun_per_million_energy_day},{id});
        still();
        // Other terms than were shown: what is offered now is read, to be shown first.
        try { validatePreparedRenewal(prepared,scope); } catch (error) { if (error.changed) read();throw error; }
        const intent=newIntent('renewal','Renewal of a rental by '+quote.added_days+(quote.added_days==='1'?' day':' days'),id);
        ledger.update(intent.id,{lease:shown.lease,expiresAt:Number(prepared.grant.expires_at_ms)});
        state.confirm={kind:'renewal',title:'Renewal of the rental',prepared,scope,intentId:intent.id,details:renewalDetails(offer,quote),note:RENEWAL_NOTE};
      });
    },
  };
}
