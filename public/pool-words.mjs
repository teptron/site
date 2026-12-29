// What the page says of the pool in words made of its figures, on the tabs and in the wiki alike.
/// A span of seconds in the largest unit that says it exactly enough: days, hours, minutes.
export function timeSpan(seconds) {
  const n=Number(seconds);
  if (!(n>0)) return null;
  const say=(count,unit)=>count+' '+unit+(count===1?'':'s');
  if (n>=86400&&n%86400===0) return say(n/86400,'day');
  if (n>=7200) return say(Math.round(n/3600),'hour');
  return say(Math.max(1,Math.round(n/60)),'minute');
}
// How long a share takes to leave the pool: the TRX behind it are unstaked, which takes the
// time the network sets, and TRX that are rented out are first released. No end is promised:
// the network has a number of unstakings it takes at once, and the pool starts them at intervals.
// The days are said where the operator names the network's time.
export function exitPeriod(dashboard) {
  const given=dashboard?.unstake_delay_days;
  const why=', and longer while the TRX it needs are rented out: they are released first.';
  if (typeof given!=='string'||!/^[1-9][0-9]{0,3}$/.test(given))
    return 'Leaving the pool usually takes the unstaking time of the network'+why;
  return 'Leaving the pool usually takes '+given+(given==='1'?' day':' days')+', the unstaking time of the network'+why;
}
/// A share of a year as the operator says it ('1084.16'), with its thousands set apart.
export function percents(text) { return String(text).replace(/\B(?=(\d{3})+(?!\d)(?=\.|$))/g,',')+'%'; }
/// What TEP bring in a year, all together: the growth of their price and the rental rewards.
export function apyLabel(tep) {
  const apy=tep?.apy;
  return apy?.status==='available'?percents(apy.percent):'—';
}
/// The same as a round number, with the sign of one: whole percents from ten on, tenths under it.
export function apyAbout(tep) {
  if (tep?.apy?.status!=='available') return '—';
  const n=Number(tep.apy.percent);
  return '~'+percents(Math.abs(n)>=10?Math.round(n):Math.round(n*10)/10);
}
// The operator takes the last seven dates and today, or the history there is when it is shorter.
function apyDays(apy) {
  const days=Math.min(7,Math.max(1,Math.round(apy.window_ms/86400000)));
  return 'the last '+(days===1?'day':days+' days');
}
/// What time it is the average of; why it is not known, while it is not.
export function apyBasis(tep) {
  return tep?.apy?.status==='available'?'Based on the average of '+apyDays(tep.apy):apyNote(tep);
}
/// What of it comes from where, and of what time it is told.
export function apyNote(tep) {
  const apy=tep?.apy;
  if (!tep) return 'Waiting for pool data';
  if (apy?.status==='available') return percents(apy.growth_percent)+' from the growth of TEP and '+percents(apy.rental_percent)+' from rentals, over '+apyDays(apy);
  if (apy?.status==='history_invalidated') return 'The history is recalculated after a change of the canonical chain';
  if (apy?.status==='no_supply') return 'No shares in circulation yet';
  return 'Collecting history: at least one day is needed';
}
