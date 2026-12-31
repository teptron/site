// "Renew": the owner of a running rental pays for more whole days and its end moves by them.
// The Energy and its recipient stay as they are.
//
// A renewal does not wait: what cannot be done now is refused with a reason. One signed consent
// is one try, and the very same consent handed in again is answered by what became of the first
// — so while the service only says "not now" it is handed in again as it is (`placeRenewal`),
// and nothing is signed twice.
import {ApiError,friendlyError,handlingEnded,readFailed} from './api.mjs';
import {at,uint,parseUnits,formatUnits as amount,number,dateTime,tronAddress,escapeHtml as e} from './format.mjs';
import {rentalPayment,rentalDiscount,discountOf,unitsInput,renewalTimes} from './forms.mjs';
import {REVIEW_CLOSED} from './review.mjs';
import {ORDER_SIGNATURE_SCHEME,UTF8_SIGNING_MODE,readableSigningText,renewalSigningMessage,seriesSigningMessage} from './signing.mjs';

const DAY=86400,DAY_MS=DAY*1000;
/// The longest a consent may stay good, from the chain's time (the signer takes none held longer).
const MOST_WINDOW_MS=3600000;
export const RENEW_DEFAULTS=Object.freeze({days:'1',price:''});
export const AUTO_DEFAULTS=Object.freeze({renew:'',renew_times:'1'});
export const AUTO_NOTE='The TRX for all renewals are held at once and the rest is free when you switch it off. A renewal that fails still costs its network fee, and none is made after it.';
export const OFF_NOTE='In TronLink you will confirm a permission to switch off exactly these renewals. What is held for those not begun is free again; one begun before that is still paid and finished. The rental runs to its end.';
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
/// Automatic renewals as the operator tells of them.
export function seriesRecord(value) {
  return record(value)&&['on','over'].includes(value.state)&&name(value.digest)&&['added_days','times','left','payment_sun','fee_budget_sun','reserved_sun'].every(key=>whole(value[key]));
}
/// What may be switched on for a rental.
function seriesOffer(value) {
  return record(value)&&name(value.rental)&&['energy','added_days','most_times','price_sun_per_million_energy_day','payment_sun','fee_budget_sun'].every(key=>whole(value[key]))&&value.most_times!=='0'
    &&address(value.receiver)&&address(value.deposit)&&time(value.ends_at_ms);
}
/// The answer of get_renewal, whole and about this lease; anything else is thrown.
export function checkRenewal(answer,{lease,id}) {
  if (!record(answer)||answer.schema!==1||typeof answer.renewable!=='boolean'||(answer.last!==null&&!renewalRecord(answer.last,{lease,id}))) throw broken();
  if ((answer.auto??null)!==null&&!seriesRecord(answer.auto)||(answer.auto_offer??null)!==null&&!seriesOffer(answer.auto_offer)) throw broken();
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
/// What the automatic renewals typed cost: so many, each for the rental's own days at its price.
export function autoQuote(form,offer) {
  const times=renewalTimes(form.renew_times,offer.most_times),each=uint(offer.payment_sun)+uint(offer.fee_budget_sun);
  return {times,added_days:offer.added_days,payment_sun:offer.payment_sun,fee_budget_sun:offer.fee_budget_sun,most_sun:(each*BigInt(times)).toString()};
}
/// What the wallet may sign: the very automatic renewals asked for, in a text made here anew.
export function validatePreparedSeries(prepared,scope,now=Date.now()) {
  if (prepared?.signature_scheme!==ORDER_SIGNATURE_SCHEME||prepared?.signing_mode!==UTF8_SIGNING_MODE) throw new Error('The operator did not return a supported text format of the renewal.');
  const g=prepared.grant,message=readableSigningText(prepared.signing_message);
  if (message!==seriesSigningMessage(g)) throw new Error('The signature text does not match the terms of the renewal.');
  const {offer,quote}=scope;
  for (const key of ['series_id','network_id','pool','owner']) if (g[key]!==scope[key]) throw new Error('The renewal was prepared for another rental, address or network.');
  const asked={rental:offer.rental,deposit:offer.deposit,receiver:offer.receiver,resource:'1',energy:offer.energy,added_days:offer.added_days,times:quote.times,
    price_sun_per_million_energy_day:offer.price_sun_per_million_energy_day,payment_sun:offer.payment_sun,fee_budget_sun:offer.fee_budget_sun,replaces:scope.replaces};
  for (const [key,value] of Object.entries(asked)) if (g[key]!==value) throw Object.assign(new Error(TERMS_CHANGED),{changed:key});
  if (!name(prepared.digest)||Number(g.expires_at_ms)<=now) throw new Error(TERMS_CHANGED);
  return message;
}
export function autoDetails(offer,quote) {
  return [['Automatic renewals',quote.times+' × '+quote.added_days+(quote.added_days==='1'?' day':' days')],['Energy',number(offer.energy)],['Recipient',tronAddress(offer.receiver)],
    ['Each renewal',amount(quote.payment_sun,6,6)+' TRX and a network fee up to '+amount(quote.fee_budget_sun,6,6)+' TRX'],['Total reserved on the deposit',amount(quote.most_sun,6,6)+' TRX']];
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
/// What is said of the renewals that were to be switched off, and how: they may have ended otherwise
/// before, and others may be on in their place.
function offOutcome({why}) {
  if (why==='cancelled') return ['The renewals you chose are off. One already on its way is still finished.'];
  if (why==='replaced') return ['The renewals you chose had been replaced by others, which are still on. Switch those off separately.','warning'];
  return ['The renewals you chose had already ended. Nothing was switched off.','warning'];
}
/// "Renew automatically" of a form.
export function renewCheck(on,form) {
  return '<label class="op-check renew-check"><input type="checkbox" id="'+form+'-renew" name="renew" value="on"'+(on?' checked':'')+'><span>Renew automatically</span></label>';
}
/// The automatic renewals of the rental: those that are on, with the way to change their number
/// and to switch them off, or the box that switches them on. Where a rental that may be renewed
/// by hand may have none, that is said.
function autoForm(state,offer,{free,field}) {
  const on=offer.auto?.state==='on'?offer.auto:null,may=offer.auto_offer??null,typed=state.forms['auto-renew'];
  if (!on&&!may) return offer.renewable?'<p class="small muted">This rental cannot be renewed automatically. A new order can.</p>':'';
  const trx=sun=>e(amount(sun,6,6))+' TRX',row=(label,value)=>'<div><span class="muted">'+label+'</span><strong>'+value+'</strong></div>',shown=typed.renew==='on';
  let quote=null,wrong=null;
  if (may&&shown) try { quote=autoQuote(typed,may); } catch (error) { wrong=error; }
  const same=on&&quote&&quote.times===on.left,lacks=quote?shortfall(quote,free===null||free===undefined?null:(uint(free)+uint(on?.reserved_sun??0)).toString()):null;
  return '<form class="account-form renew-form" data-form="auto-renew">'+
    (on?'<p class="small" role="status">Renews automatically: '+e(on.left)+(on.left==='1'?' time':' times')+' more, '+e(on.added_days)+(on.added_days==='1'?' day':' days')+' each. '+trx(on.reserved_sun)+' are held for it.</p>':'')+
    (may?(on?'':renewCheck(shown,'auto'))+(shown?field('renew_times','How many times',typed.renew_times,{id:'auto-renew-times',placeholder:'1 to '+may.most_times,extra:'maxlength="2" inputmode="numeric"'+(wrong?' aria-invalid="true"':'')})+
      '<div class="quote-box" aria-live="polite">'+(wrong&&state.formError?.form!=='auto-renew'?'<div class="quote-error danger-text small" role="alert">'+e(wrong.message)+'</div>':'')+
        row('Each renewal, '+e(may.added_days)+(may.added_days==='1'?' day':' days'),trx(may.payment_sun))+row('Network fee of each','up to '+trx(may.fee_budget_sun))+
        row('Reservation required',quote?trx(quote.most_sun):'—')+
        (lacks?'<p class="small danger-text" role="alert">Your payment wallet has '+trx(free)+' free: '+trx(lacks)+' more are needed.</p>':'')+'</div>'+
      '<button class="button primary" type="submit"'+(quote&&!lacks&&!same&&!state.busy?'':' disabled')+'>'+(on?'Change':'Sign in TronLink')+'</button>':''):'')+
    (on?' <button type="button" class="button secondary" data-action="auto-off" data-id="'+e(on.digest)+'"'+(state.busy?' disabled':'')+'>Switch off</button>':'')+'</form>';
}
/// The form under the row. `free`: what is free on the payment wallet; `field`: the page's field.
export function renewForm(state,has) {
  const offer=state.renew.offer;
  return manualForm(state,has)+(offer?autoForm(state,offer,has):'');
}
function manualForm(state,{free,field}) {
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
export function createRenewals({state,api,ledger,working,requireWallet,fresh,free,getEpoch,here,newIntent,requestId,render,sign,authorizeAction,toast,refresh}) {
  let asked=0;
  async function read() {
    const shown=state.renew;
    if (!shown||!state.owner) return;
    const mine=++asked,epoch=getEpoch(),current=()=>mine===asked&&epoch===getEpoch()&&state.renew===shown;
    try {
      const offer=checkRenewal(await api.rpc('get_renewal',{lease:shown.lease}),{lease:shown.lease});
      if (!current()) return;
      const on=offer.auto?.state==='on'?offer.auto:null;
      // The number typed stays; what is on is shown first, and once more when it is another.
      if (shown.series!==(on?.digest??null)+'/'+(on?.left??'')) { shown.series=(on?.digest??null)+'/'+(on?.left??'');state.forms['auto-renew']=on?{renew:'on',renew_times:on.left}:{...AUTO_DEFAULTS}; }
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
    close() { asked++;state.renew=null;state.forms.renew={...RENEW_DEFAULTS};state.forms['auto-renew']={...AUTO_DEFAULTS};if (['renew','auto-renew'].includes(state.formError?.form)) state.formError=null; },
    open(lease) {
      this.close();
      if (!state.owner||!name(lease)) return;
      state.renew={lease,offer:null,error:null,filled:false};render();
      return read();
    },
    prepareAuto() {
      return working('Preparing the renewal…',async()=>{
        const epoch=getEpoch(),shown=state.renew,offer=shown?.offer?.auto_offer,on=shown?.offer?.auto?.state==='on'?shown.offer.auto:null,input={...state.forms['auto-renew']};
        const still=()=>{ if (epoch!==getEpoch()||!here()||state.renew!==shown) throw new Error(LEFT); };
        if (!offer||input.renew!=='on') return;
        await requireWallet();
        still();
        const quote=autoQuote(input,offer),id=requestId('auto-renewal');
        const scope={series_id:id,network_id:state.config.network_id,pool:state.config.pool,owner:state.owner,offer,quote,replaces:on?.digest??'none'};
        const prepared=await api.rpc('prepare_auto_renewal',{lease:shown.lease,added_days:offer.added_days,times:quote.times,price_sun_per_million_energy_day:offer.price_sun_per_million_energy_day},{id});
        still();
        try { validatePreparedSeries(prepared,scope); } catch (error) { if (error.changed) read();throw error; }
        state.confirm={kind:'auto-renewal',title:'Automatic renewal of the rental',prepared,scope,id,details:autoDetails(offer,quote),note:AUTO_NOTE};
      });
    },
    /// Signed and handed in. Nothing is followed afterwards: whether it is on is what the rental itself says.
    confirmAuto(confirmation) {
      return working('Checking the wallet and the network…',async()=>{
        const epoch=getEpoch(),open=()=>state.confirm===confirmation&&epoch===getEpoch();
        await requireWallet();
        if (!open()||!here()) throw new Error(LEFT);
        const message=validatePreparedSeries(confirmation.prepared,confirmation.scope);
        state.busy='Confirm the operation in the TronLink window…';render();
        const signature=await sign(message),session=api.chosen;
        if (!open()||session?.owner!==confirmation.scope.owner) throw new Error('The account changed or the confirmation was closed during signing. The operation was not sent.');
        state.busy='Passing the signed operation to the operator…';render();
        try {
          const answer=await api.rpc('place_auto_renewal',{grant:confirmation.prepared.grant,grant_authorization:signature},{id:confirmation.id+'-submit',mutation:true,session});
          if (!seriesRecord(answer)||answer.digest!==confirmation.prepared.digest) throw broken();
          if (!open()) return;
          state.confirm=null;toast('The automatic renewal is on.');
        } catch (error) {
          if (!open()) return;
          if (handlingEnded(error)) { confirmation.refused=true;confirmation.error=friendlyError(error); }
          else { state.confirm=null;toast('The operator gave no clear answer. The rental shows whether the automatic renewal is on.','warning'); }
        }
        await read();await refresh(true);
      });
    },
    /// The one named, of a rental or of an order of the list: what ends is shown where it is known, and signed for.
    prepareOff(digest) {
      if (!name(digest)||!state.owner||state.busy) return;
      const known=[state.renew?.offer?.auto,...[...state.portfolio?.orders??[],...state.portfolio?.named_orders??[]].map(order=>order.auto_renewal)],on=known.find(one=>one?.digest===digest&&one.state==='on');
      state.confirm={kind:'auto-off',title:'Switch off the automatic renewal?',id:requestId('auto-off'),digest,owner:state.owner,
        details:on?[['Renewals left now',on.left],['Held for them now',amount(on.reserved_sun,6,6)+' TRX']]:[],note:OFF_NOTE};
      render();
    },
    /// Nothing is followed afterwards here either.
    confirmOff(confirmation) {
      return working('Checking the wallet and the network…',async()=>{
        const epoch=getEpoch(),open=()=>state.confirm===confirmation&&epoch===getEpoch(),{digest,id}=confirmation;
        await requireWallet();
        if (!open()||!here()) throw new Error(REVIEW_CLOSED);
        const authorization=await authorizeAction({method:'cancel_auto_renewal',params:{digest},id,kept:false}),session=api.chosen;
        if (!open()||session?.owner!==confirmation.owner) throw new Error(REVIEW_CLOSED);
        state.busy='Passing the signed operation to the operator…';render();
        try {
          const answer=await api.rpc('cancel_auto_renewal',{digest},{id,mutation:true,authorization,session});
          if (!seriesRecord(answer)||answer.digest!==digest||answer.state!=='over') throw broken();
          if (!open()) return;
          state.confirm=null;toast(...offOutcome(answer));
        } catch (error) {
          if (!open()) return;
          if (handlingEnded(error)) { confirmation.refused=true;confirmation.error=friendlyError(error); }
          else { state.confirm=null;toast('The operator gave no clear answer. The rental shows whether the automatic renewal is on.','warning'); }
        }
        await read();await refresh(true);
      });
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
