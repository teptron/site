import {at,uint,parseUnits,formatUnits,energyStake,stakeLimit,resourceForStake,number,shareQuote,assetQuote} from './format.mjs';
import {ORDER_SIGNATURE_SCHEME,ORDER_RENEWAL_KEYS,validateOrderSigningMessage} from './signing.mjs';
const MAX_SAFE=18446744073709551615n;
const MAX_I64=9223372036854775807n;
const MAX_LEASE_SECONDS=2592000n;
// The parts of one order the contract counts at most (its LEASE_PARTS).
const MAX_FILLS=255n;
// An empty `max_fills` is one execution; `fees` and `max_fee_limit` are not asked
// for on the page and stand for what the executions cost (rentalFeeCaps); an empty
// `order_validity_hours` is thirty days, the longest an order waits. `renew` is 'on' where the
// rental is renewed by itself, `renew_times` how many times.
export const RENT_DEFAULTS={energy:'',duration:'1',price:'',renew:'',renew_times:'1',max_fills:'',fees:'',max_fee_limit:'',receiver:'',order_validity_hours:''};
function positive(value,label) { const n=uint(value,label);if(n<=0n)throw new Error(label+': the value must be greater than zero');return n.toString(); }
// All automatic renewals of a rental together add so many days at the most.
const RENEWED_DAYS=90n;
export const mostRenewals=days=>RENEWED_DAYS/uint(days);
/// How many times a rental is renewed, as typed: from 1 to `most`.
export function renewalTimes(typed,most) {
  return at('renew_times',()=>{
    const text=String(typed??'').trim();
    if (!/^[1-9][0-9]{0,2}$/.test(text)||BigInt(text)>BigInt(most)) throw new Error('The rental can be renewed automatically 1 to '+most+' times.');
    return text;
  });
}
// The automatic renewals that come with an order: each for the order's own days. Null where none are asked for.
function rentRenewals(form,leaseSeconds) {
  if (form.renew!=='on') return null;
  const days=(uint(leaseSeconds)+DAY-1n)/DAY;
  return {renewal_times:renewalTimes(form.renew_times,mostRenewals(days)),renewal_days:days.toString()};
}
/// The most a renewal costs in network fees: what a later execution does. Nothing while it is not known.
export function renewalFee(cost) { return cost?(uint(cost.next_fee_limit_sun)+uint(cost.network_fee_sun)).toString():'0'; }
/// What the renewals an order comes with cost: `terms` are those of the order, its discount and its
/// `renewal_fee_budget_sun` among them. Each is its days at the price less the discount, with no day
/// of recovery: nothing is delivered anew. Null where there are none.
export function orderRenewals(terms) {
  if (terms.renewal_times===undefined||terms.renewal_times===null) return null;
  const seconds=uint(terms.renewal_days)*DAY,full=uint(rentalPayment(terms.energy,seconds,terms.price_sun_per_million_energy_day).estimated_payment_sun);
  const payment=full-uint(discountOf(terms,full,seconds)),fee=uint(terms.renewal_fee_budget_sun),times=uint(terms.renewal_times);
  return {times:times.toString(),days:String(terms.renewal_days),payment_sun:payment.toString(),fee_budget_sun:fee.toString(),reserve_sun:((payment+fee)*times).toString()};
}
function safe(value,label) { const n=uint(value,label);if(n>MAX_SAFE)throw new Error(label+': the value exceeds the integer limit of the operator');return n.toString(); }
const DAY=86400n;
// Energy is rented for whole days only.
export function rentDuration(form) {
  const days=uint(positive(form.duration,'Rental period in days'));
  const seconds=days*DAY;
  if (seconds>MAX_LEASE_SECONDS) throw new Error('The rental period cannot exceed 30 days.');
  return seconds.toString();
}
// The terms of the pool that are not a price, as the dashboard gives them; until
// it has come, terms that bound nothing.
export const NO_RENTAL_TERMS=Object.freeze({recovery_seconds:'0',min_lease_seconds:'1',min_order_energy:'1',min_part_energy:'1'});
export function rentalTerms(dashboard) {
  if (!dashboard) return NO_RENTAL_TERMS;
  const given=dashboard.rental_terms;
  const recovery=uint(given.recovery_seconds,'Recovery time'),lease=uint(given.min_lease_seconds,'Minimum rental period'),energy=uint(given.min_order_energy,'Minimum Energy'),
    part=uint(given.min_part_energy,'Minimum partial execution');
  if (recovery>DAY||lease<1n||energy<1n||part<1n) throw new Error('The pool returned invalid rental terms.');
  return {recovery_seconds:recovery.toString(),min_lease_seconds:lease.toString(),min_order_energy:energy.toString(),min_part_energy:part.toString()};
}
// The discount of the pool, as an order is signed with it: the most for the payment of a part, in
// thousandths, the payment that has it whole, the most for the time of its lease and the time that has it whole.
const DISCOUNT=['discount_amount_permille','discount_full_amount_sun','discount_term_permille','discount_full_term_seconds'];
export function rentalDiscount(dashboard) {
  const [amount,fullAmount,term,fullTerm]=DISCOUNT.map(key=>uint(dashboard.rental_terms[key],'Discount'));
  if (amount+term>500n||fullAmount<1n||fullTerm<1n) throw new Error('The pool returned invalid rental terms.');
  return Object.fromEntries([amount,fullAmount,term,fullTerm].map((value,at)=>[DISCOUNT[at],value.toString()]));
}
// What an order that pays this much for so many seconds is paid less when it comes in this many even
// parts, in SUN: each part has the discount of its own payment, rounded down. The two shares of the
// payment are added; each grows evenly up to its most.
export function discountOf(discount,paymentSun,leaseSeconds,fills=1) {
  const [amount,fullAmount,term,fullTerm]=DISCOUNT.map(key=>uint(discount[key])),count=BigInt(fills),least=(a,b)=>a<b?a:b;
  if (count<1n) return '0';
  const part=uint(paymentSun)/count;
  return (part*(amount*least(part,fullAmount)*fullTerm+term*least(uint(leaseSeconds),fullTerm)*fullAmount)/(1000n*fullAmount*fullTerm)*count).toString();
}
// The room the pool sets in an order's limit of stake, in thousandths.
export function stakeHeadroom(dashboard) {
  const room=uint(dashboard.rental_terms.stake_headroom_permille,'Room in the stake limit');
  if (room>10000n) throw new Error('The pool returned invalid rental terms.');
  return room.toString();
}
// The most partial executions an order for this much Energy may be delivered
// in: as many as fit at the pool's least size of one, always one, and never
// more than the contract counts.
export function mostFills(energy,terms=NO_RENTAL_TERMS) {
  const most=uint(energy)/uint(terms.min_part_energy);
  return most>1n?(most<MAX_FILLS?most:MAX_FILLS):1n;
}
// How many partial executions the order permits. Left empty: one, whatever the
// period — each execution costs a network fee, and one is the cheapest.
export function rentFills(form,energy,leaseSeconds,terms=NO_RENTAL_TERMS) {
  const most=mostFills(energy,terms),typed=String(form.max_fills??'').trim();
  if (!typed) return 1n;
  const asked=uint(positive(typed,'Max partial executions'));
  if (asked>most&&uint(energy)/uint(terms.min_part_energy)>MAX_FILLS) throw new Error('An order can have at most '+MAX_FILLS+' partial executions.');
  if (asked>most) throw new Error('At most '+most+' partial execution'+(most===1n?'':'s')+' for this order: one part is at least '+BigInt(terms.min_part_energy).toLocaleString('en-US')+' Energy.');
  return asked;
}
// The time a lease is charged for, in seconds: its own length and the pool's
// recovery time more. The Energy is the tenant's in full at once, and what he
// spends comes back over the recovery time of the network (a day): a rental of
// one day lets him spend the Energy twice, of thirty days thirty-one times.
// The price for one Energy spent is the same whatever the length.
export function chargedTime(leaseSeconds,recoverySeconds='0') {
  return uint(leaseSeconds)+uint(recoverySeconds);
}
// The least Energy of one part, for an order delivered in up to this many: an
// even share, and one more where shares so small would make a part too many.
export function leastPart(energy,fills) {
  const all=uint(energy),count=uint(fills),share=all/count;
  return share>0n&&all/share<=count?share:share+1n;
}
export function rentalPayment(energy,leaseSeconds,price,maxFills='1',recoverySeconds='0') {
  const quantity=uint(positive(energy,'Energy'));
  const seconds=uint(positive(leaseSeconds,'Rental period'));
  const rate=uint(positive(price,'Price'));
  const fills=uint(positive(maxFills,'Number of fills'));
  const denominator=1000000n*DAY;
  const numerator=quantity*chargedTime(seconds,recoverySeconds)*rate;
  const estimate=(numerator+denominator-1n)/denominator;
  // Each partial fill rounds up independently. At most one SUN per additional
  // permitted fill covers that rounding without disguising it as a network fee.
  const allowance=(quantity<fills?quantity:fills)-1n;
  return {estimated_payment_sun:safe(estimate,'Rental cost'),
    payment_rounding_allowance_sun:allowance.toString(),
    payment_budget_sun:safe(estimate+allowance,'Maximum rental payment')};
}
// The lowest price the pool sells Energy at, as the dashboard gives it (SUN
// per million Energy per day); null when the pool has set none.
export function minimumPrice(dashboard) {
  if (!dashboard) return null;
  const floor=uint(dashboard.minimum_price_sun_per_million_energy_day,'Minimum price');
  return floor>0n?floor.toString():null;
}
export function periodText(seconds) {
  const s=BigInt(seconds);
  for (const [unit,name] of [[86400n,'day'],[3600n,'hour'],[60n,'minute']])
    if (s>=unit&&s%unit===0n) return (s/unit)+' '+name+(s/unit===1n?'':'s');
  return s+' second'+(s===1n?'':'s');
}
export function rentQuote(form,floor=null,terms=NO_RENTAL_TERMS) {
  const energy=at('energy',()=>{
    const value=safe(positive(form.energy,'Energy'),'Energy');
    if (BigInt(value)<BigInt(terms.min_order_energy))
      throw new Error('The order is below the minimum of the pool: '+BigInt(terms.min_order_energy).toLocaleString('en-US')+' Energy.');
    return value;
  });
  const lease_seconds=at('duration',()=>{
    const value=rentDuration(form);
    if (BigInt(value)<BigInt(terms.min_lease_seconds))
      throw new Error('The rental period is below the minimum of the pool: '+periodText(terms.min_lease_seconds)+'.');
    return value;
  });
  // SUN per one Energy/day and TRX per million Energy/day have the same numeric
  // value. The protocol retains integer SUN per million Energy/day.
  const price=at('price',()=>{
    const value=safe(positive(parseUnits(form.price,6,'Price in SUN'),'Price'),'Price');
    if (floor!==null&&BigInt(value)<BigInt(floor))
      throw new Error('The price is below the minimum of the pool: '+formatUnits(floor,6,6)+' SUN per 1 Energy per day.');
    return value;
  });
  // The order is signed with the least part, not with a number of them: as many
  // parts as fit at that size are reserved for, maybe fewer than were asked.
  // One that is renewed by itself comes whole.
  const renewals=rentRenewals(form,lease_seconds);
  const least=renewals?uint(energy):leastPart(energy,at('max_fills',()=>rentFills(form,energy,lease_seconds,terms)));
  const fills=uint(energy)/least;
  return {energy,lease_seconds,price_sun_per_million_energy_day:price,
    ...at('energy',()=>rentalPayment(energy,lease_seconds,price,fills,terms.recovery_seconds)),max_fills:Number(fills),
    // What the payment is reckoned for: the rental and the recovery time, in seconds.
    charged_seconds:chargedTime(lease_seconds,terms.recovery_seconds).toString(),
    // The least one execution delivers, and leaves.
    min_part_energy:least.toString(),...(renewals||{})};
}
// What an execution of an order costs, as the dashboard gives it: the fee
// limit of the first execution and of each later one — the Energy it takes at
// the network's price now and the pool's margin — and what the pool keeps
// aside for the Bandwidth of each; and what the one transaction that releases the
// rental when it is over is expected to cost and what is held for it at the most.
// Null while it is not known.
export function fillCost(dashboard) {
  if (!dashboard||dashboard.fill_cost===null) return null;
  const given=dashboard.fill_cost;
  const first=uint(given.first_fee_limit_sun,'Cost of an execution'),next=uint(given.next_fee_limit_sun,'Cost of an execution'),
    network=uint(given.network_fee_sun,'Cost of an execution');
  // What the Energy of an execution costs without the margin.
  const firstCost=uint(given.first_cost_sun,'Cost of an execution'),
    nextCost=uint(given.next_cost_sun,'Cost of an execution');
  const release=uint(given.release_cost_sun,'Cost of the release'),held=uint(given.release_budget_sun,'Cost of the release');
  if (first<1n||next<1n||firstCost>first||nextCost>next||release>held) throw new Error('The pool returned an invalid cost of an execution.');
  return {first_fee_limit_sun:first.toString(),next_fee_limit_sun:next.toString(),network_fee_sun:network.toString(),
    first_cost_sun:firstCost.toString(),next_cost_sun:nextCost.toString(),
    release_cost_sun:release.toString(),release_budget_sun:held.toString()};
}
// What an order holds for its release, however many parts it comes in: they all end together.
// Nothing while the cost is not known: no order is taken then.
export function releaseBudget(cost) { return cost?cost.release_budget_sun:'0'; }
// All an order holds on the deposit, in SUN: the payment, the network fees of its executions, its
// release, and its automatic renewals with the fee of each.
export function orderReserve(terms) {
  return (uint(terms.payment_budget_sun)+uint(terms.fee_budget_sun)+uint(terms.release_budget_sun)+uint(orderRenewals(terms)?.reserve_sun??0)).toString();
}
/// The same of an order that is being typed, as the form reckons it.
export function quoteReserve(quote,fees,cost,dashboard) {
  return orderReserve({...quote,...fees,release_budget_sun:releaseBudget(cost),...(quote.renewal_times?{...rentalDiscount(dashboard),renewal_fee_budget_sun:renewalFee(cost)}:{})});
}
// What the network fees of this many executions are expected to cost, in SUN: the Energy of
// each without the margin of the limit, and its Bandwidth. null while the cost is not known.
export function feesEstimate(cost,fills) {
  if (!cost) return null;
  const count=BigInt(fills),network=uint(cost.network_fee_sun),firstCost=uint(cost.first_cost_sun),nextCost=uint(cost.next_cost_sun);
  if (count<1n) return null;
  return (firstCost+network+(count-1n)*(nextCost+network)).toString();
}
// The limit per transaction where nothing is typed and the cost is not known.
const USUAL_FEE_LIMIT_SUN=30000000n;
// The reserve for network fees and the limit per transaction. Typed, each is
// what was typed. Left empty, the limit is what the first execution costs
// and the reserve what all the executions the order permits cost, the
// Bandwidth of each with it; while the cost is not known, the limit is 30 TRX
// and the reserve that limit for each execution.
export function rentalFeeCaps(form,fills=1n,cost=null) {
  const input=form.max_fee_limit?.trim();
  if (!String(form.fees??'').trim()) return at('max_fee_limit',()=>{
    const count=BigInt(fills);
    const cap=input?uint(positive(parseUnits(input,6,'Limit per transaction'),'Limit per transaction'))
      :cost?uint(cost.first_fee_limit_sun):USUAL_FEE_LIMIT_SUN;
    if (cap>MAX_I64) throw new Error('The limit per transaction exceeds int64.');
    // A later execution is sent with its own, lower limit; a limit typed by hand bounds every one of them.
    const next=cost&&!input?uint(cost.next_fee_limit_sun):cap,later=next<cap?next:cap;
    const sum=cost?cap+(count-1n)*later+count*uint(cost.network_fee_sun):cap*count;
    return {fee_budget_sun:safe(sum.toString(),'Fee reserve'),max_fee_limit_sun:cap.toString()};
  });
  const fee_budget_sun=at('fees',()=>safe(positive(parseUnits(form.fees,6,'Fee reserve'),'Fee reserve'),'Fee reserve'));
  return at('max_fee_limit',()=>{
    // No limit typed: the usual one, within the reserve that was typed.
    const requested=input?uint(positive(parseUnits(input,6,'Limit per transaction'),'Limit per transaction'))
      :cost?uint(cost.first_fee_limit_sun):USUAL_FEE_LIMIT_SUN;
    const reserve=uint(fee_budget_sun),cap=requested<reserve?requested:reserve;
    if (cap>MAX_I64) throw new Error('The limit per transaction exceeds int64.');
    return {fee_budget_sun,max_fee_limit_sun:cap.toString()};
  });
}
export function rentTerms(form,dashboard,config={},owner,canonAddress=value=>value) {
  const quote=rentQuote(form,minimumPrice(dashboard),rentalTerms(dashboard)),cost=fillCost(dashboard),fees=rentalFeeCaps(form,BigInt(quote.max_fills),cost),en=dashboard?.energy;
  const release_budget_sun=releaseBudget(cost);
  if (!en || !Number.isSafeInteger(dashboard?.head?.time) || dashboard.head.time<=0)
    throw new Error('Wait for the current state of the pool first.');
  at('energy',()=>safe(quoteReserve(quote,fees,cost,dashboard),'Total order reserve'));
  const expires=at('order_validity_hours',()=>{
    // Left empty, the order waits as long as an order may: thirty days.
    const validity=uint(positive(String(form.order_validity_hours??'').trim()||'720','Order validity'));
    if (validity>720n) throw new Error('The order validity cannot exceed 30 days.');
    const end=BigInt(dashboard.head.time)+validity*3600000n;
    if (end>BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('The order validity is too long.');
    return end;
  });
  const result={signature_scheme:ORDER_SIGNATURE_SCHEME,energy:quote.energy,lease_seconds:quote.lease_seconds,
    price_sun_per_million_energy_day:quote.price_sun_per_million_energy_day,payment_budget_sun:quote.payment_budget_sun,
    ...fees,max_target_sun:stakeLimit(quote.energy,en.total_energy_limit,en.total_energy_weight,stakeHeadroom(dashboard)),
    min_part_energy:quote.min_part_energy,...rentalDiscount(dashboard),release_budget_sun,
    ...(quote.renewal_times?{renewal_times:quote.renewal_times,renewal_days:quote.renewal_days}:{}),
    expires_at_ms:Number(expires)};
  at('receiver',()=>{
    if (form.receiver?.trim()) result.receiver=canonAddress(form.receiver.trim());
    if (result.receiver===config.pool) throw new Error('The pool cannot be the recipient of its own delegation.');
  });
  return result;
}
// A price in SUN per million Energy per day as it is typed: SUN per 1 Energy, without idle zeros.
function priceText(price) {
  const fraction=(price%1000000n).toString().padStart(6,'0').replace(/0+$/,'');
  return (price/1000000n).toString()+(fraction?'.'+fraction:'');
}
// The form of a new order as it is first shown once the pool has said its terms: the least
// Energy the pool rents and its lowest price, so that a cost is seen at once. Only what is
// still empty is filled; a pool without a lowest price leaves its field empty.
export function rentStart(form,dashboard) {
  const filled={...form};
  try {
    if (!String(form.energy??'').trim()&&dashboard) filled.energy=rentalTerms(dashboard).min_order_energy;
  } catch {}
  try {
    const floor=minimumPrice(dashboard);
    if (!String(form.price??'').trim()&&floor) filled.price=priceText(uint(floor));
  } catch {}
  return filled;
}
// An own order that can be changed: open, with nothing about it being settled.
export function orderEditable(order) {
  return order?.status==='active'&&typeof order.id==='string'&&order.id.length>0;
}
// The rental form filled with what is left of an own order: the Energy not
// delivered yet, the price, the period in days and the executions that fit in it.
// The owner changes any of it; the result is checked as a new order is.
export function editForm(order,owner,terms=NO_RENTAL_TERMS,nowMs=null) {
  // The order goes on waiting until the moment its owner set: the hours left to it, rounded up.
  // Without the time of the chain, or for a moment that is past, the field is left to its usual value.
  let waits='';
  if (Number.isSafeInteger(nowMs)&&Number.isSafeInteger(order.expires_at_ms)&&order.expires_at_ms>nowMs) {
    const hours=Math.ceil((order.expires_at_ms-nowMs)/3600000);
    waits=String(hours>720?720:hours);
  }
  const left=uint(order.remaining_energy),price=uint(order.price_sun_per_million_energy_day);
  const days=(uint(order.lease_seconds)+DAY-1n)/DAY;
  let fills='';
  if (order.min_part_energy!==null&&order.min_part_energy!==undefined) {
    // As many as what is left holds of the least part signed, and of the pool's least one.
    const part=uint(order.min_part_energy),open=part>0n?left/part:1n,most=left>0n?mostFills(left,terms):1n,fits=open<most?open:most;
    fills=(fits<1n?1n:fits).toString();
  }
  return {...RENT_DEFAULTS,energy:left.toString(),duration:(days<1n?1n:days).toString(),
    price:priceText(price),max_fills:fills,
    ...(order.auto_renewal?.state==='on'?{renew:'on',renew_times:String(order.auto_renewal.left)}:{}),
    receiver:order.receiver&&order.receiver!==owner?order.receiver:'',order_validity_hours:waits};
}
// How the id of a prepared order says which order it takes the place of.
const REPLACEMENT_MARK=/^-replaces-[0-9a-f]{16}$/;
export function validatePreparedOrder(prepared,terms,config,owner,orderId) {
  const g=prepared?.grant;
  // An order that replaces another carries the operator's mark of that order after the id asked for.
  const named=terms?.replaces?typeof g?.order_id==='string'&&g.order_id.startsWith(orderId)&&REPLACEMENT_MARK.test(g.order_id.slice(orderId.length)):g?.order_id===orderId;
  if (!g || g.owner!==owner || g.pool!==config.pool || g.network_id!==config.network_id || !named)
    throw new Error('The prepared order does not match your address, network or pool.');
  for (const key of ['energy','lease_seconds','price_sun_per_million_energy_day','payment_budget_sun','fee_budget_sun','max_fee_limit_sun','max_target_sun','min_part_energy',...DISCOUNT,'release_budget_sun','expires_at_ms']) {
    if (String(g[key])!==String(terms[key])) throw new Error('The operator changed a term of the order: '+key);
  }
  for (const key of ['renewal_times','renewal_days']) if (String(g[key]??'')!==String(terms[key]??'')) throw new Error('The operator changed a term of the order: '+key);
  if (ORDER_RENEWAL_KEYS.some(key=>Object.hasOwn(g,key)!==Object.hasOwn(terms,'renewal_times'))) throw new Error('The operator changed the automatic renewal of the order.');
  if (String(g.resource)!=='1') throw new Error('The resource type was changed.');
  if (g.receiver!==(terms.receiver||owner)) throw new Error('The Energy recipient was changed.');
  validateOrderSigningMessage(prepared);
  return g;
}
/// Kept for the transfer's network fee while the operator has not said what it
/// costs now (`deposit_energy.withdrawal_fee_sun`, null when the node did not answer).
export const WITHDRAW_FEE_RESERVE_SUN=1000000n;
/// How much of the free deposit balance can be taken back; null while unknown.
/// `fee` is what the operator keeps for the transfer now: the whole of it while the deposit holds
/// TRX for something or another withdrawal is on its way; else only what its free Bandwidth does
/// not cover, so that the whole balance can leave.
export function withdrawableDeposit(available,fee=null) {
  if (available===null||available===undefined||available==='') return null;
  const free=uint(available),cost=fee===null||fee===undefined||fee===''?WITHDRAW_FEE_RESERVE_SUN:uint(fee);
  return (free>cost?free-cost:0n).toString();
}
/// The whole withdrawable amount as the form's own input, exact to the sun:
/// no digit grouping, no trailing zeros.
export function withdrawMaxInput(available,fee=null) {
  const limit=withdrawableDeposit(available,fee);
  if (limit===null) return null;
  const sun=BigInt(limit),fraction=(sun%1000000n).toString().padStart(6,'0').replace(/0+$/,'');
  return (sun/1000000n).toString()+(fraction?'.'+fraction:'');
}
export function withdrawInput(form,available,fee=null) {
  return at('amount',()=>{
    const amount_sun=safe(positive(parseUnits(form.amount,6),'Amount'),'Amount');
    const limit=withdrawableDeposit(available,fee);
    if (limit===null) throw new Error('Wait for the current state of the deposit first.');
    if (BigInt(amount_sun)>BigInt(limit)) throw new Error('The amount exceeds what can be withdrawn.');
    return {amount_sun};
  });
}
/// `stake` is what the operator says of the wallet's Energy stake and its
/// deposit (`account.deposit_energy` of the portfolio); it bounds the two
/// delegation forms where it is known, and the operator checks them again.
/// `ratio` is the network's Energy ratio of the moment (`dashboard.energy`): the
/// two delegation forms take Energy, as the wallet shows it, and delegate the
/// TRX of stake that gives it.
/// `held` is what the owner holds of what the form spends, where known — TEP units for a redeem, the
/// wallet's TRX in sun for a mint: more than that is not offered for signing.
export function walletInput(kind,form,nav,stake=null,ratio=null,held=null) { return at('amount',()=>walletAction(kind,form,nav,stake,ratio,held)); }
/// Whether `amount` typed with `decimals` is more than `held`; false while either is unknown.
export function moreThanHeld(amount,decimals,held) {
  if (held===null||held===undefined||held==='') return false;
  try { return BigInt(parseUnits(amount,decimals))>uint(held); } catch { return false; }
}
/// The whole of `units` as the form's own input, exact: no digit grouping, no trailing zeros.
export function unitsInput(units,decimals) {
  if (units===null||units===undefined||units==='') return null;
  const n=uint(units),scale=10n**BigInt(decimals);
  const fraction=(n%scale).toString().padStart(decimals,'0').replace(/0+$/,'');
  return (n/scale).toString()+(fraction?'.'+fraction:'');
}
/// Writes `value` into a field of the page. A field in focus keeps the focus, with the caret
/// after the number; a field out of focus is not given it.
export function fillField(field,value,focused=null) {
  if (!field) return;
  field.value=value;
  if (field===focused) try { field.setSelectionRange?.(value.length,value.length); } catch {}
}
/// The network delegates no less than a whole TRX of stake at once.
export const MIN_DELEGATION_SUN=1000000n;
function known(value) { try { return uint(value); } catch { return null; } }
/// The TRX of stake (SUN, whole TRX) that gives the typed Energy at the network's
/// ratio, and the Energy a stake gives; null where the ratio is not known.
export function stakeForEnergy(energy,ratio) {
  try { return energyStake(energy,ratio.total_energy_limit,ratio.total_energy_weight); } catch { return null; }
}
export function energyForStake(stakeSun,ratio) { return resourceForStake(stakeSun,ratio?.total_energy_limit,ratio?.total_energy_weight); }
function typedEnergy(form) {
  const text=String(form.amount??'').trim().replaceAll(',','');
  if (!/^[0-9]{1,15}$/.test(text)||BigInt(text)===0n) throw new Error('Enter a whole amount of Energy.');
  return text;
}
// The stake for the typed Energy. Where the typed Energy is all that `limit` gives, the
// stake is all of `limit`: asking for everything moves everything, whatever the rounding,
// and no part of a TRX is left behind.
function stakeFor(energy,ratio,limit) {
  let need=stakeForEnergy(energy,ratio);
  if (need===null) throw new Error('The network rate of Energy is not known yet. Try again in a moment.');
  need=BigInt(need);
  if (limit!==null) {
    const all=energyForStake(limit.toString(),ratio);
    if (all!==null&&BigInt(energy)===BigInt(all)) need=limit;
  }
  return need;
}
function walletAction(kind,form,nav,stake,ratio,held=null) {
  if (kind==='delegate') {
    const energy=typedEnergy(form),free=known(stake?.free_stake_sun),need=stakeFor(energy,ratio,free);
    if (need<MIN_DELEGATION_SUN) throw new Error('The network delegates no less than the Energy of 1 TRX of stake at once.');
    if (free!==null&&need>free) throw new Error('The owner wallet has less Energy free to delegate than this: at most '+number(energyForStake(free.toString(),ratio)??'0')+' Energy.');
    return {type:'delegate_energy',amount_sun:need.toString()};
  }
  if (kind==='undelegate') {
    const energy=typedEnergy(form),lent=known(stake?.delegated_stake_sun),need=stakeFor(energy,ratio,lent);
    if (lent!==null&&need>lent) throw new Error('This is more than the Energy delegated to the payment wallet: at most '+number(energyForStake(lent.toString(),ratio)??'0')+' Energy.');
    return {type:'undelegate_energy',amount_sun:need.toString()};
  }
  if (kind==='deposit') {
    if (moreThanHeld(form.amount,6,held)) throw new Error('More TRX than your wallet has.');
    return {type:'deposit',amount_sun:safe(positive(parseUnits(form.amount,6),'Amount'),'Amount')};
  }
  // No tolerance either way in a mint or a redeem: the pool is no market, its
  // rate only grows through these transactions, so fewer TEP are still worth the same TRX and a redeem
  // gets at least its estimate. Nothing is signed as a minimum; the contract still refuses a zero result.
  if (kind==='mint') {
    const assets=safe(positive(parseUnits(form.amount,6),'Amount'),'Amount');
    if (moreThanHeld(form.amount,6,held)) throw new Error('More TRX than your wallet has.');
    const quote=shareQuote(assets,nav);
    if (quote===null || BigInt(quote)<=0n) throw new Error('Could not get a positive TEP estimate. Refresh the pool state.');
    return {type:'mint',assets_sun:assets,min_shares:'0',resource:1};
  }
  if (kind==='unmint') {
    const shares=positive(parseUnits(form.amount,18,'TEP'),'TEP');
    if (moreThanHeld(form.amount,18,held)) throw new Error('More TEP than you have.');
    // An estimate of nothing is no refusal: it does not count rewards the pool has not collected,
    // and the operator asks the pool itself before anything is there to sign.
    if (assetQuote(shares,nav)===null) throw new Error('Could not estimate the TRX return. Refresh the pool state.');
    return {type:'unmint',shares,min_assets_sun:'0'};
  }
  throw new Error('Unknown operation');
}
