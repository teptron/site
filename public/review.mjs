// What was shown for signing is what is signed. A review may stand open for
// long, so before the signature the pool is read once more, and one the pool
// no longer agrees with goes back to the visitor, unsigned:
//
// - an order: to its form, with what was typed kept, to be prepared again;
// - an estimate (a mint, a redeem, Energy delegated): the transaction is the
//   same, so the new estimate is shown in the same review, to be confirmed.
//
// The time passing is no reason: what was shown is signed as it was shown.
import {shareQuote,assetQuote,stakeLimit} from './format.mjs';
import {rentTerms,energyForStake} from './forms.mjs';

export const TERMS_CHANGED='The terms of the pool have changed. Nothing was signed: check the order and prepare it again.';
export const ESTIMATE_CHANGED='The rate has changed. Nothing was signed: check the new estimate and confirm again.';
export const NO_ESTIMATE='Could not get a positive TEP estimate. Nothing was signed. Refresh the pool state.';
export const ESTIMATE_UNKNOWN='The estimate is not known at the moment. Nothing was signed. Try again in a moment.';
export const REVIEW_CLOSED='Confirmation cancelled. The operation was not sent.';
const SHOWN=['energy','lease_seconds','price_sun_per_million_energy_day','payment_budget_sun','fee_budget_sun','max_fee_limit_sun','min_part_energy','discount_amount_permille','discount_full_amount_sun','discount_term_permille','discount_full_term_seconds','release_budget_sun'];

/// Whether the pool would make the same order of the same form now. The limit
/// of stake follows the network's whole stake, which moves with every block:
/// it stands while it differs by no more than the room the pool sets in it.
export function orderStands({form,terms,dashboard,config,owner,canonicalAddress}) {
  try {
    const now=rentTerms(form,dashboard,config,owner,canonicalAddress);
    if (terms.expires_at_ms<=dashboard.head.time||SHOWN.some(key=>String(now[key])!==String(terms[key]))) return false;
    const limit=BigInt(now.max_target_sun),shown=BigInt(terms.max_target_sun);
    const room=limit-BigInt(stakeLimit(now.energy,dashboard.energy.total_energy_limit,dashboard.energy.total_energy_weight));
    return shown>=limit-room&&shown<=limit+room;
  } catch { return false; }
}
/// The wallet operations reckoned from the pool: before their signature it is read, whether an
/// estimate was shown or not.
const RESTS_ON_POOL=new Set(['mint','unmint','delegate_energy','undelegate_energy']);
/// What a wallet operation is estimated to give; null where nothing is estimated.
export function estimateOf(action,dashboard) {
  switch (action?.type) {
    case 'mint':return shareQuote(action.assets_sun,dashboard?.tep?.nav);
    case 'unmint':return assetQuote(action.shares,dashboard?.tep?.nav);
    case 'delegate_energy':case 'undelegate_energy':return energyForStake(action.amount_sun,dashboard?.energy);
    default:return null;
  }
}
/// Whether an estimate shown still holds: within a hundredth of it. One of nothing (too small to
/// say) holds only while it is nothing.
export function estimateStands(shown,now) {
  if (shown===null||now===null) return false;
  const was=BigInt(shown),is=BigInt(now);
  return (is>was?is-was:was-is)*100n<=was;
}
/// True: the review stands, and may be signed. False: it went back to its
/// form. Throws where the review stays open with something to say: the pool
/// was not read, the review was closed meanwhile, the estimate is another.
/// `fresh()` reads the pool, `current()` says whether this review is still
/// the page's. What rests on nothing of the pool is not kept waiting for it.
export async function reviewStands({state,confirmation,ledger,fresh,current,details,canonicalAddress}) {
  const order=confirmation.kind==='order';
  if (!order&&!RESTS_ON_POOL.has(confirmation.action?.type)) return true;
  const dashboard=await fresh();
  if (!current()) throw new Error(REVIEW_CLOSED);
  if (order) {
    if (orderStands({form:confirmation.input,terms:confirmation.terms,dashboard,config:state.config,owner:state.owner,canonicalAddress})) return true;
    ledger.drop(confirmation.intentId);
    state.confirm=null;
    state.formError={form:confirmation.form,setting:null,field:null,index:null,message:TERMS_CHANGED};
    return false;
  }
  const now=estimateOf(confirmation.action,dashboard),stands=estimateStands(confirmation.estimate??null,now);
  // One not known any more is not kept: when it is back it is shown first.
  if (!stands) { confirmation.estimate=now;confirmation.details=details(confirmation.action); }
  // A mint for nothing is not prepared (forms.mjs walletInput), nor signed however often it is confirmed.
  if (confirmation.action.type==='mint'&&(now===null||BigInt(now)<=0n)) throw new Error(NO_ESTIMATE);
  if (stands) return true;
  if (now===null) throw new Error(ESTIMATE_UNKNOWN);
  throw new Error(ESTIMATE_CHANGED);
}
