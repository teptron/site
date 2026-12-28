// What the owner's TEP are worth, and the rate it is reckoned by. The pool is told of apart
// from the account (parts.mjs), so the page has the rate from two readings: the pool's
// dashboard and the owner's own `get_tep_status`. Each says the state it was read of by a
// number that only grows (`revision`), a block taken back included, so the later of the two
// is known whatever order their answers came in, and the earlier never covers it.
const WHOLE=/^(0|[1-9][0-9]*)$/;
const whole=value=>typeof value==='string'&&WHOLE.test(value);
const later=(pool,tep)=>Number.isSafeInteger(pool?.revision)&&Number.isSafeInteger(tep?.revision)&&pool.revision>tep.revision;
/// The rate of one TEP in SUN, of the later reading.
export function tepRate(state) {
  const tep=state.tep,pool=state.dashboard,own=tep?.tep?.nav?.one_tep_sun,ofPool=pool?.tep?.nav?.one_tep_sun;
  return own!=null&&Number.isSafeInteger(tep.revision)&&Number.isSafeInteger(pool?.revision)&&!later(pool,tep)?own:ofPool;
}
/// What the owner's TEP are worth in SUN: the operator's own word, or — the pool read since —
/// the same balance by the pool's rate, in whole numbers and rounded down as the operator does.
export function tepValue(state) {
  const tep=state.tep,nav=state.dashboard?.tep?.nav;
  if (later(state.dashboard,tep)&&whole(tep.balance)&&whole(nav?.numerator_sun)&&whole(nav.denominator_units)&&nav.denominator_units!=='0')
    return (BigInt(tep.balance)*BigInt(nav.numerator_sun)/BigInt(nav.denominator_units)).toString();
  return tep?.estimated_value_sun;
}
