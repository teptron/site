import {escapeHtml as e,formatUnits as amount,number,short,expectedAt,dateTime,dayLabel,utcDayLabel,duration,percentage,statusInfo,shareQuote,assetQuote,returnEstimate,parseUnits,resourceForStake,tronAddress} from './format.mjs';
import {syncNotice} from './sync.mjs';
import {networkWarningText,networkNotice} from './sign-in-network.mjs';
import {renderTestTrxPage} from './faucet-view.mjs';
import {pager} from './pages.mjs';
import {renderOperatorPage} from './operator-view.mjs';
import {canViewOperator} from './operator.mjs';
import {stakeForEnergy,energyForStake,rentQuote,rentalPayment,rentalFeeCaps,fillCost,rentalDiscount,discountOf,feesEstimate,orderReserve,quoteReserve,orderRenewals,renewalFee,mostRenewals,rentDuration,rentFills,withdrawableDeposit,moreThanHeld,unitsInput,minimumPrice,rentalTerms,NO_RENTAL_TERMS,RENT_DEFAULTS} from './forms.mjs';
import {operationsCard,operationsGroup,orderWindowView} from './operations.mjs';
import {networkOf,hasTestFaucet} from './network.mjs';
import {noteBell} from './notifications.mjs';
import {ownOrder} from './own-orders.mjs';
import {renewButton,renewForm,mayRenew,renewCheck} from './renewal.mjs';
import {tepRate,tepValue} from './tep-value.mjs';
import {exitPeriod,apyLabel,apyNote,apyAbout,apyBasis,percents} from './pool-words.mjs';
import {wikiPage} from './wiki.mjs';
import {GITHUB,TELEGRAM} from './wiki/text.mjs';
export {exitPeriod};
// The tabs, in the order they stand. TEP is last: it tells about the pool
// and does nothing.
// The administrator's tab is the last one and stands out in its own colour; its address stays #/operator.
export const routes={energy:'Energy',stake:'Stake',account:'Account','test-trx':'Test TRX',wiki:'Wiki',operator:'Admin'};
const icons={
  arrow:'<path d="M5 12h14m-6-6 6 6-6 6"/>',
  wallet:'<path d="M4 7h16v13H4zM4 7V4h13v3m-1 5h4v4h-4z"/>',
  energy:'<path d="m13 2-9 12h7l-1 8 10-12h-7z"/>',
  chart:'<path d="M4 4v16h16M8 15l4-5 4 2 4-7"/>',
  refresh:'<path d="M20 7v5h-5M4 17v-5h5m-4-4a8 8 0 0 1 13-3l2 2M4 17l2 2a8 8 0 0 0 13-3"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  copy:'<path d="M8 8h12v12H8zM4 16V4h12"/>',
  check:'<path d="m5 12 4 4L19 6"/>'
};
const TELEGRAM_MARK='<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0M8.287 5.906q-1.168.486-4.666 2.01-.567.225-.595.442c-.03.243.275.339.69.47l.175.055c.408.133.958.288 1.243.294q.39.01.868-.32 3.269-2.206 3.374-2.23c.05-.012.12-.026.166.016s.042.12.037.141c-.03.129-1.227 1.241-1.846 1.817-.193.18-.33.307-.358.336a8 8 0 0 1-.188.186c-.38.366-.664.64.015 1.088.327.216.589.393.85.571.284.194.568.387.936.629q.14.092.27.187c.331.236.63.448.997.414.214-.02.435-.22.547-.82.265-1.417.786-4.486.906-5.751a1.4 1.4 0 0 0-.013-.315.34.34 0 0 0-.114-.217.53.53 0 0 0-.31-.093c-.3.005-.763.166-2.984 1.09"/></svg>';
const GITHUB_MARK='<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.012 8.012 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
export function icon(name) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(icons[name]||icons.arrow)+'</svg>'; }
export function pill(status) { const [label,style]=statusInfo(status);return '<span class="status '+style+'">'+e(label)+'</span>'; }
function button(action,label,{kind='secondary',attrs='',disabled=false}={}) {
  return '<button type="button" class="button '+kind+'" data-action="'+action+'" '+attrs+(disabled?' disabled':'')+'>'+label+'</button>';
}
function stat(label,value,unit='',note='',className='') {
  return '<article class="stat '+className+'"><span class="eyebrow">'+e(label)+'</span><div class="stat-value">'+e(value)+(unit?'<span>'+e(unit)+'</span>':'')+'</div><p class="muted">'+e(note)+'</p></article>';
}
function empty(title,description='',action='') { return '<div class="empty"><span class="empty-icon">'+icon('wallet')+'</span><h3>'+e(title)+'</h3><p>'+e(description)+'</p>'+action+'</div>'; }
// `max` names the form whose "Max" text button stands inside the field, right of the input.
function field(name,label,value,{placeholder='',unit='',type='text',required=true,extra='',id='field-'+name,under='',max=''}={}) {
  return '<label class="field"><span>'+e(label)+'</span><div class="input-wrap"><input id="'+id+'" name="'+name+'" type="'+type+'" value="'+e(value||'')+'" inputmode="'+(type==='text'?'decimal':'text')+'" autocomplete="off" '+(required?'required ':'')+'placeholder="'+e(placeholder)+'" '+extra+'>'+
    (max?'<button type="button" class="input-max" data-action="form-max" data-form-max="'+e(max)+'">Max</button>':'')+(unit?'<span>'+e(unit)+'</span>':'')+'</div>'+under+'</label>';
}
/// What the network may burn from the wallet for one deposit (a transfer without free Bandwidth:
/// about 0.27 TRX) — kept out of "Max".
export const DEPOSIT_FEE_RESERVE_SUN=1000000n;
/// The Energy of one mint (measured: 117,896 the first time, 73,228 after), kept out of "Max" at the
/// network's price of Energy, with 1 TRX more for its Bandwidth; null while the price is unknown.
export const MINT_ENERGY=120000n;
export function mintFeeReserve(dashboard) {
  try { const price=BigInt(dashboard?.fill_cost?.energy_fee_sun);return MINT_ENERGY*price+1000000n; } catch { return null; }
}
/// The most an account form can take, as the page knows it now, in the form's own `decimals`:
/// `units` for "More than you have", `max` for "Max" — less, where the wallet also pays the
/// transaction's network fee (Max leaves a reserve) — and what it is; null while unknown.
export function formLimit(state,kind) {
  const p=state.portfolio,energy=p?.account?.deposit_energy,live=energy?.source==='live_node',ratio=state.dashboard?.energy;
  const known=(units,decimals,label,reserve=0n)=>{
    if (units===null||units===undefined||units==='') return null;
    let max=null;
    if (reserve!==null) try { const all=BigInt(units);max=(all>reserve?all-reserve:0n).toString(); } catch {}
    return {units:String(units),max,decimals,label};
  };
  switch (kind) {
    case 'deposit': return known(p?.wallet?.trx_balance_sun,6,'TRX in your wallet',DEPOSIT_FEE_RESERVE_SUN);
    case 'mint': return known(p?.wallet?.trx_balance_sun,6,'TRX in your wallet',mintFeeReserve(state.dashboard));
    case 'withdraw': return known(withdrawableDeposit(depositTotals(p).available,withdrawalFee(p)),6,'TRX can be withdrawn');
    case 'delegate': return live?known(resourceForStake(energy.free_stake_sun,ratio?.total_energy_limit,ratio?.total_energy_weight),0,'Energy free to delegate'):null;
    case 'undelegate': return live?known(energyForStake(energy.delegated_stake_sun,ratio),0,'Energy delegated'):null;
    case 'unmint': return known(p?.account?.balance,18,'TEP');
    case 'claim': return known(state.tep?.rewards?.available_sun,6,'TRX can be claimed now');
    default: return null;
  }
}
/// Whether what is typed into the form is more than its limit; false while either is unknown.
export function overLimit(state,kind) {
  const limit=formLimit(state,kind),typed=state.forms?.[kind]?.amount;
  if (!limit) return false;
  if (limit.decimals===0) {
    const text=String(typed??'').trim().replaceAll(',','');
    return /^[0-9]{1,30}$/.test(text)&&BigInt(text)>BigInt(limit.units);
  }
  return moreThanHeld(typed,limit.decimals,limit.units);
}
function overNote(state,kind,tag='p') {
  const limit=formLimit(state,kind);
  return overLimit(state,kind)?'<'+tag+' class="quote-error danger-text small" data-over-held>More than you have: '+e(limit.decimals===0?number(limit.units):amount(limit.units,limit.decimals,6))+' '+e(limit.label)+'</'+tag+'>':'';
}
/// What "Max" fills into the form, exact; null while it cannot be said.
export function formMaxInput(state,kind) {
  const limit=formLimit(state,kind);
  return limit?.max==null?null:unitsInput(limit.max,limit.decimals);
}
// The amount field of an account form: its "Max", and marked while it is more than the limit.
function limitedField(state,kind,label,unit,extra='') {
  return field('amount',label,state.forms[kind].amount,{placeholder:unit==='Energy'?'10000':unit==='TEP'?'100':'10',unit,max:formMaxInput(state,kind)===null?'':kind,
    extra:(extra+(overLimit(state,kind)?' aria-invalid="true"':'')).trim()});
}
const pageField=field;
function walletGate() { return empty('Your wallet is your access','Connect TronLink and confirm the address with one signature. We do not receive your keys.',button('connect','Connect TronLink',{kind:'primary'})); }
function footerLink(to,name,mark) { return '<a class="footer-link" href="'+e(to)+'" target="_blank" rel="noopener noreferrer" aria-label="Teptron on '+name+'" title="'+name+'">'+mark+'</a>'; }
// The block the pool shown was read at, not the network's latest: the pool is read when it changes.
function latestFooter(state) {
  const head=state.dashboard?.head;
  return '<div class="data-foot"><span>'+(head?'Pool as of block '+e(number(head.number))+' · '+e(dateTime(head.time)):'Waiting for network data')+'</span></div>';
}
/// A number of a chart's axis from a thousand on, shortened (697.2K, 97.5M, 932B, 1.8T): it has the
/// margin's width, and a size read on a phone. Cut, not rounded up; null under a thousand.
function shortNumber(value) {
  for (const [unit,size] of [['T',1000000000000n],['B',1000000000n],['M',1000000n],['K',1000n]]) if (value>=size) { const tenths=value*10n/size; return number(tenths/10n)+(tenths%10n?'.'+tenths%10n:'')+unit; }
  return null;
}
export function releaseChart(schedule) {
  if (!schedule || !Array.isArray(schedule.points) || !schedule.points.length) return empty('No release chart','The operator has not returned a current schedule yet.');
  const points=schedule.points.slice(0,14), values=points.map(p=>{ try { return BigInt(p.release_energy_estimate); } catch { return 0n; } });
  const max=values.reduce((a,b)=>a>b?a:b,1n), width=760,height=180, left=54,bottom=34, plotH=height-bottom-12, step=(width-left-12)/points.length;
  // The axis is shortened: written out, a number from ten million on would lose its first digits at the edge.
  const axis=value=>shortNumber(value)??String(value);
  const grid=[0,.5,1].map(v=>'<line class="chart-grid" x1="'+left+'" x2="'+(width-8)+'" y1="'+(height-bottom-v*plotH)+'" y2="'+(height-bottom-v*plotH)+'"/><text class="chart-axis" x="'+(left-8)+'" y="'+(height-bottom-v*plotH+4)+'" text-anchor="end">'+e(axis(max*BigInt(Math.round(v*100))/100n))+'</text>').join('');
  const bars=points.map((p,i)=>{
    const h=Number(values[i]*10000n/max)/10000*plotH,x=left+i*step+step*.18,y=height-bottom-h;
    return '<g><rect class="chart-bar" tabindex="0" x="'+x+'" y="'+y+'" width="'+(step*.64)+'" height="'+h+'" rx="4"><title>'+e(dayLabel(p.from_time_ms)+': '+number(p.release_energy_estimate)+' Energy to be released')+'</title></rect>'+(i%2===0||points.length<8?'<text class="chart-axis" text-anchor="middle" x="'+(x+step*.32)+'" y="'+(height-11)+'">'+e(dayLabel(p.from_time_ms))+'</text>':'')+'</g>';
  }).join('');
  return '<div class="chart-wrap"><svg class="release-chart" role="img" aria-label="Planned Energy release by day for the next 14 days" viewBox="0 0 '+width+' '+height+'">'+grid+bars+
    // What the bars are is said in the chart itself, with their colour beside it.
    // It stands at the left, where the chart begins: on a narrow screen the right end is out of sight.
    '<rect class="chart-bar chart-key" x="'+(left+8)+'" y="1" width="7" height="7" rx="2"/><text class="chart-axis" text-anchor="start" x="'+(left+20)+'" y="8">Energy to be released</text></svg></div>'+
    (BigInt(schedule.expired_pending_release_sun||0)>0n?'<p class="small muted">Another '+e(amount(schedule.expired_pending_release_sun))+' TRX in expired delegations are waiting for the actual release.</p>':'');
}
/// What rentals paid for the holders, by day of the chain's calendar (`rewards.schedule`), as
/// fifteen bars: the seven days before the day it is told on, that day in the middle, the seven
/// after. Behind: what the schedule gave for the periods that ended on the day (`released`) —
/// the pool's total by its schedule, nobody's own part, and not what holders got. Ahead: what is
/// on the day still. Today: both. Each day is looked up by its own date, never by its place in
/// the answer; what lies after the seven days ahead is one line. Nothing where the operator does
/// not tell the schedule whole: an unknown one is never a chart of zeros.
/// Over the bars, by an axis of its own on the right, the yield a year of the same days
/// (`tep.apy_days`, the growth of TEP and the rental rewards together): a line up to today and a
/// broken one ahead, where it is what is expected by the rewards already scheduled. Both axes have
/// one zero; a yield under it makes room below the bars.
export function rewardSchedule(rewards,yields=[]) {
  const s=rewards?.schedule,DAY=86400000;
  if (!s||!Array.isArray(s.dates)||!s.dates.length||!Number.isSafeInteger(s.today_ms)||s.today_ms%DAY!==0||!Array.isArray(s.released)) return '';
  let later;try{later=BigInt(s.later_sun);}catch{return '';}
  const today=s.today_ms,coming=new Map();
  for (const d of s.dates) {
    let sun;try{sun=BigInt(d.amount_sun);}catch{return '';}
    if (!Number.isSafeInteger(d.date_ms)||d.date_ms<today) return '';
    const date=d.date_ms-d.date_ms%DAY;
    if (date>today+7*DAY) later+=sun; else coming.set(date,(coming.get(date)||0n)+sun);
  }
  const gave=new Map();
  for (const d of s.released) {
    let sun;try{sun=BigInt(d.amount_sun);}catch{return '';}
    gave.set(d.date_ms,sun);
  }
  const days=Array.from({length:15},(_,i)=>{
    const date=today+(i-7)*DAY,was=gave.get(date)||0n,to=coming.get(date)||0n;
    return {date,kind:i<7?'past':i>7?'future':'today',value:i<7?was:i>7?to:was+to,was,to,apy:yields.find(y=>y.date_ms===date)};
  });
  const line=days.flatMap((d,i)=>d.apy?[{i,value:Number(d.apy.percent)}]:[]);
  const trx=value=>amount(String(value),6,6);
  // The axis in whole TRX where there are any: its numbers have the margin's width, the exact
  // ones are with the bars and in the table.
  // Where the tallest bar is under one TRX the axis counts in SUN, and says so: its numbers stay
  // short and no sum above nothing is written as 0. The numbers are cut, not rounded up.
  const tallest=days.reduce((a,d)=>d.value>a?d.value:a,0n),inSun=tallest>0n&&tallest<1000000n;
  const axis=value=>{
    if (inSun) return shortNumber(value)??String(value);
    const hundredths=value/10000n,part=String(hundredths%100n).padStart(2,'0').replace(/0+$/,'');
    return shortNumber(value/1000000n)??(String(hundredths/100n)+(part?'.'+part:''));
  };
  const head='<p class="small muted reward-days-title">Rental rewards by day (UTC), '+(inSun?'SUN':'TRX')+'</p>';
  // Zeros are drawn as any other sums: the fifteen days, Today and the exact table stay.
  const earns=d=>d.apy?percents(d.apy.percent)+' APY'+(d.kind==='future'?' expected':'')+' — '+percents(d.apy.growth_percent)+' TEP growth, '+percents(d.apy.rental_percent)+' rentals':'';
  const gives=d=>d.kind==='past'?utcDayLabel(d.date)+': '+trx(d.value)+' TRX released'
    :d.kind==='future'?utcDayLabel(d.date)+': '+trx(d.value)+' TRX scheduled'
    :'Today, '+utcDayLabel(d.date)+': '+trx(d.value)+' TRX — '+trx(d.was)+' released, '+trx(d.to)+' to come';
  const says=d=>gives(d)+(d.apy?'; '+earns(d):'');
  const max=days.reduce((a,d)=>d.value>a?d.value:a,1n),width=440,over=line.length>0,height=over?246:200,left=58,right=over?54:6,top=over?40:18,bottom=34,step=(width-left-right)/15;
  // The yield's axis: a round number at its top and, where a day is under zero, one at its foot. The bars keep two fifths of the height at least.
  const values=line.map(p=>p.value),under=Math.min(0,...values),low=under<0?-roundUp(-under):0,high=roundUp(Math.max(1,-low*2/3,...values));
  const plotH=(height-bottom-top)*high/(high-low),foot=top+plotH,yieldAt=value=>foot-value/high*plotH;
  // With nothing to draw the axis is its zero line alone; a line whose number would repeat the one below is left out.
  const drawn=days.some(d=>d.value>0n),marks=(drawn?[0,.5,1]:[0]).filter(v=>v!==.5||max>=2n);
  const across=y=>'<line class="chart-grid" x1="'+left+'" x2="'+(width-right)+'" y1="'+y+'" y2="'+y+'"/>';
  const percent=value=>Math.abs(value)>=1000?(value<0?'-':'')+shortNumber(BigInt(Math.abs(value)))+'%':percents(value);
  const steps=over?[0,.5,1]:marks;
  const grid=steps.map(v=>across(foot-v*plotH)).join('')+(low<0?across(yieldAt(low)):'')+
    marks.map(v=>'<text class="chart-axis" x="'+(left-8)+'" y="'+(foot-v*plotH+4)+'" text-anchor="end">'+e(axis(max*BigInt(Math.round(v*100))/100n))+'</text>').join('')+
    // The number at the foot is left out where it would run into the zero's.
    (over?[0,high/2,high,...(low<0&&yieldAt(low)-foot>=13?[low]:[])].map(value=>'<text class="chart-axis" x="'+(width-right+8)+'" y="'+(yieldAt(value)+4)+'" text-anchor="start">'+e(percent(value))+'</text>').join(''):'');
  const middle=i=>left+(i+.5)*step;
  const bars=days.map((d,i)=>{
    const x=left+i*step+step*.18,mid=middle(i);
    // A day that gave something is seen, however little beside the others.
    const h=d.value===0n?0:Math.max(2,Number(d.value*10000n/max)/10000*plotH);
    const bar='<rect class="chart-bar reward-'+d.kind+'" tabindex="0" x="'+x+'" y="'+(foot-h)+'" width="'+(step*.64)+'" height="'+h+'" rx="'+Math.min(4,h/2)+'"><title>'+e(says(d))+'</title></rect>';
    const label=i===7?'<text class="chart-axis reward-today-label" text-anchor="middle" x="'+mid+'" y="'+(height-11)+'">Today</text>'
      // Beside a second axis the days stand closer: every third is named, not every other.
      :(over?i%3===1:i%2===1)?'<text class="chart-axis" text-anchor="middle" x="'+mid+'" y="'+(height-11)+'">'+e(utcDayLabel(d.date))+'</text>':'';
    return '<g>'+bar+label+'</g>';
  }).join('');
  // What the bars are is said in the chart itself, each colour with its word beside it.
  const keys=[['past','Released'],['today','Today'],['future','Scheduled']].map(([kind,word],i)=>'<rect class="chart-bar chart-key reward-'+kind+'" x="'+(left+8+i*82)+'" y="6" width="7" height="7" rx="2"/><text class="chart-axis" text-anchor="start" x="'+(left+20+i*82)+'" y="13">'+word+'</text>').join('')+
    (over?[['','APY'],[' chart-expected','APY expected']].map(([kind,word],i)=>'<line class="chart-line'+kind+'" x1="'+(left+8+i*82)+'" x2="'+(left+22+i*82)+'" y1="27" y2="27"/><text class="chart-axis" text-anchor="start" x="'+(left+28+i*82)+'" y="31">'+word+'</text>').join(''):'');
  // A day is pointed at anywhere in its column, and says all there is of it.
  const columns=over?days.map((d,i)=>'<rect class="chart-column" x="'+(left+i*step)+'" y="'+top+'" width="'+step+'" height="'+(height-bottom-top)+'"><title>'+e(says(d))+'</title></rect>').join(''):'';
  // The table says in words all a bar says when pointed at: today in its two parts and their sum.
  const cell=(name,value,apy)=>'<div role="row"><span role="cell">'+name+'</span><strong role="cell">'+value+'</strong>'+(apy?'<span role="cell">'+e(percents(apy.percent))+' APY</span>':'')+'</div>';
  const sum=value=>e(trx(value))+' <small class="unit">TRX</small>';
  const rows=days.map(d=>d.kind!=='today'?cell(e(utcDayLabel(d.date)),sum(d.value),d.apy)
    :cell('Today, '+e(utcDayLabel(d.date)),sum(d.value),d.apy)+cell('· released',sum(d.was))+cell('· to come',sum(d.to))).join('');
  return head+'<div class="chart-wrap"><svg class="release-chart reward-chart" role="img" aria-label="Rental rewards by day: released by the schedule in the seven days before today, today, and scheduled for the seven days ahead'+(over?'; over them the APY of each day':'')+'" viewBox="0 0 '+width+' '+height+'">'+grid+columns+bars+(over?yieldLine(line,middle,yieldAt):'')+keys+'</svg></div>'+
    (later>0n?'<p class="small muted">Later: '+e(trx(later))+' TRX</p>':'')+
    '<details class="reward-exact"><summary>Exact amounts</summary><div class="reward-days" role="table" aria-label="Rental rewards by day">'+rows+'</div></details>';
}
/// The yield of the days over their bars: `line` its points `{i,value}` by the place of the day,
/// `at` where a value stands. Up to today what was, from today on what is expected: the two meet on
/// today's point.
function yieldLine(line,middle,at) {
  const through=(points,kind)=>points.length>1?'<polyline class="chart-line'+kind+'" points="'+points.map(p=>middle(p.i)+','+at(p.value)).join(' ')+'"/>':'';
  return through(line,' chart-halo')+through(line.filter(p=>p.i<=7),'')+through(line.filter(p=>p.i>=7),' chart-expected')+
    line.map(p=>'<circle class="chart-dot'+(p.i>7?' chart-expected':'')+'" cx="'+middle(p.i)+'" cy="'+at(p.value)+'" r="3.5"/>').join('');
}
/// The end of an axis of percents: a round number not under `value`, whose half is round too.
function roundUp(value) {
  const ten=10**Math.floor(Math.log10(Math.max(value,1)));
  return [1,2,3,4,5,6,8,10].find(n=>n*ten>=value)*ten;
}
function poolTerms(state) { try { return rentalTerms(state.dashboard); } catch { return NO_RENTAL_TERMS; } }
// The rental form stands on the page twice at most: the form of a new order
// ('rent') and, under an own order being changed, the form of the change
// ('edit'). Each has its own fields; neither touches the other.
function rentFormOf(state,name) { return state.forms?.[name]||RENT_DEFAULTS; }
// Said before an order is signed, wherever its release is told of.
const RELEASE_LOST='If the transaction fails, for example because somebody else released the rental first, its fee is still paid by you, never more than the amount held; nothing more is taken from you for the release.';
export function renderRentQuote(state,name='rent') {
  const form=rentFormOf(state,name);
  let quote,fees,error=null;
  const terms=poolTerms(state);
  try {quote=rentQuote(form,minimumPrice(state.dashboard),terms);} catch(problem) {
    if (form.energy&&form.duration&&form.price) error=problem.message;
  }
  // The reserve follows the executions the order permits; without a valid order it is shown for one.
  let off='0',expected=null,cost=null,renewed=null,total=null;
  try {
    cost=fillCost(state.dashboard);
    fees=rentalFeeCaps(form,quote?BigInt(quote.max_fills):1n,cost);
    // What renewals cost is known with the pool's discount only.
    if (quote&&(state.dashboard||!quote.renewal_times)) total=quoteReserve(quote,fees,cost,state.dashboard);
    if (quote&&state.dashboard) off=discountOf(rentalDiscount(state.dashboard),quote.estimated_payment_sun,quote.lease_seconds,quote.max_fills);
    // What the fees are expected to cost; while that is not known, the reserve for them.
    if (quote) expected=feesEstimate(cost,quote.max_fills)??fees.fee_budget_sun;
    if (quote&&state.dashboard) renewed=orderRenewals({...quote,...rentalDiscount(state.dashboard),renewal_fee_budget_sun:renewalFee(cost)});
  } catch(problem) {
    // The reserve has no field of its own: what is wrong with it is said here.
    if (quote) error=error||problem.message;
  }
  // A renewal costs in fees what a later execution does.
  const again=renewed?(BigInt(renewed.payment_sun)+BigInt(cost?.next_cost_sun??0)+BigInt(cost?.network_fee_sun??0))*BigInt(renewed.times):0n;
  // The rental, the fees and the release expected, less the discount, and its renewals.
  const final=total!==null&&expected!==null?(BigInt(quote.estimated_payment_sun)+BigInt(expected)+BigInt(cost?.release_cost_sun??0)-BigInt(off)+again).toString():null;
  const lacks=depositShortfall(state,name,total),short=lacks!==null&&lacks!=='0';
  // A line of the bill with a mark beside its name: the mark opens the note under the line.
  const marked=(key,label,about,value,mark,note)=>{
    const id=name+'-'+key,open=state.hints?.[id]===true;
    return row(label+' <button type="button" class="hint-mark" data-action="hint" data-hint="'+id+'" aria-expanded="'+(open?'true':'false')+'" aria-controls="'+id+'-hint" aria-label="'+about+'">!</button>',value,mark)+
      '<p class="small muted hint" id="'+id+'-hint"'+(open?'':' hidden')+'>'+note+'</p>';
  };
  const row=(label,value,mark='')=>'<div><span class="muted">'+label+'</span><strong'+(mark?' '+mark:'')+'>'+value+'</strong></div>';
  // Two sums are said at once: what the order is expected to cost, and what the deposit must hold for it.
  return '<div class="quote-box rent-quote'+(short?' short':'')+'">'+
    row('Estimated total cost',e(amount(final,6,6))+' TRX','data-rent-final')+
    row('Reservation required',e(amount(total,6,6))+' TRX','data-rent-total')+
    // The deposit that does not hold the whole reserve is said here, in red, before anything is sent.
    (short?'<p class="small danger-text" data-deposit-short role="alert">The deposit lacks '+e(amount(lacks,6,6))+' TRX for this order. Add TRX to the deposit, or make the order smaller.</p>':'')+
    (quote?'':'<p class="small muted">Enter the amount, period and price — the cost updates automatically.</p>')+
    // The whole bill, line by line, is opened by whoever wants it.
    // Only the parts: the two sums above are not said again.
    '<details class="bill" id="'+name+'-bill"><summary>Details</summary>'+
    row('Rental without network fees',e(amount(quote?.payment_budget_sun,6,6))+' TRX','data-rent-cap')+
    // Who pays the fees, and how they are made less, is said under the line by the mark beside its name.
    marked('fees','Network fees, expected','About the network fees',e(amount(expected,6,6))+' TRX','data-fees-expected',
      'The network fees are paid from your payment deposit. You can make them less: stake TRX for Energy on the deposit, and it pays for the executions with its own Energy first.')+
    // Nothing is held for the release while its cost is not known, and nothing is said of it.
    (cost?marked('release','Release after the rental','About the release after the rental',e(amount(quote?cost.release_cost_sun:null,6,6))+' TRX','data-release-expected',
      'One transaction after the rental ends, paid from your payment deposit. Up to '+e(amount(cost.release_budget_sun,6,6))+' TRX are held for it until then, and what is not spent is free again. '+RELEASE_LOST):'')+
    (off!=='0'&&fees?row('Discount','−'+e(amount(off,6,6))+' TRX','data-discount'):'')+
    (renewed?row('Automatic renewals, '+e(renewed.times)+' × '+e(amount(renewed.payment_sun,6,6))+' TRX and the network fee',e(amount(again.toString(),6,6))+' TRX','data-renewals'):'')+
    '<p class="small muted">Unspent funds will be released.</p></details></div>'+
    // After a submission the same remark stands beside its field; it is not said twice.
    (error&&state.formError?.form!==name?'<p class="small danger-text" role="alert">'+e(error)+'</p>':'');
}
// What the empty "Max partial executions" field stands for, and the least
// Energy one execution delivers when the order is split evenly. Nothing is
// said until the amount and the period are entered.
function partialExecutions(state,terms,f) {
  let usual=null,part=null;
  try {
    const typed=String(f.energy??'').trim(),seconds=rentDuration(f);
    if (/^[1-9][0-9]*$/.test(typed)) {
      usual=rentFills({max_fills:''},typed,seconds,terms).toString();
      part=(BigInt(typed)/rentFills(f,typed,seconds,terms)).toString();
    }
  } catch {}
  return {placeholder:usual===null||!state.dashboard?'':usual,
    smallest:part===null?'—':number(part)+' Energy'};
}
// Where the slider of days stands for what is typed in the period: the days typed,
// within the pool's shortest rental and thirty; the shortest when nothing valid is typed.
export function sliderDays(typed,leastDays=1n) {
  const least=leastDays>1n?leastDays:1n,text=String(typed??'').trim();
  if (!/^[0-9]{1,2}$/.test(text)) return least.toString();
  const days=BigInt(text);
  return (days<least?least:days>30n?30n:days).toString();
}
// What the deposit lacks for the order typed, in SUN: the whole reserve of the order beyond
// what is free on the deposit. '0' when it is enough; null while either is not known. An order
// that is being changed gives back what is still held for it.
/// What the deposit lacks for the order typed in the form of that name, in SUN; null where that is not known.
export function rentShortfall(state,name='rent') {
  try {
    const form=rentFormOf(state,name),quote=rentQuote(form,minimumPrice(state.dashboard),poolTerms(state));
    const cost=fillCost(state.dashboard),fees=rentalFeeCaps(form,BigInt(quote.max_fills),cost);
    const lacks=depositShortfall(state,name,quoteReserve(quote,fees,cost,state.dashboard));
    return lacks!==null&&lacks!=='0'?lacks:null;
  } catch { return null; }
}
export function depositShortfall(state,name,totalSun) {
  const free=depositTotals(state.portfolio).available;
  if (!state.owner||free===null||totalSun===null) return null;
  let have=BigInt(free);
  if (name==='edit') {
    const order=ownOrder(state,state.editOrder);
    try { if (order) have+=BigInt(order.remaining_budget_sun||0)+BigInt(order.remaining_fee_sun||0); } catch {}
    // What is held for the release comes back only while nothing of the order was delivered.
    try { if (order&&order.remaining_energy===order.energy) have+=BigInt(order.release_reserve_sun||0); } catch {}
    try { if (order) have+=BigInt(order.auto_renewal?.reserved_sun||0); } catch {}
  }
  const need=BigInt(totalSun);
  return (need>have?need-have:0n).toString();
}
// The fields of a rental and its submit button, for the form of that name.
function rentFields(state,name) {
  const f=rentFormOf(state,name),edit=name==='edit';
  // The two forms have fields of the same names; on the page each field has its own id.
  const field=(key,label,value,options={})=>pageField(key,label,value,{...options,id:(edit?'edit-field-':'field-')+key});
  const floor=minimumPrice(state.dashboard),terms=poolTerms(state);
  // The least that is accepted is said in the empty field itself, not in a line of text.
  // Until the pool has said its terms the fields stand empty: no number is shown that is not the pool's.
  const known=Boolean(state.dashboard);
  const leastEnergy=known&&BigInt(terms.min_order_energy)>1n?'Min '+BigInt(terms.min_order_energy):'';
  const leastPrice=known&&floor?'Min '+amount(floor,6,6):'';
  // The rental is in whole days: the pool's shortest rental rounded up to a day, never less than one.
  const leastDays=(BigInt(terms.min_lease_seconds)+86399n)/86400n;
  const leastPeriod=known?'Min '+(leastDays>1n?leastDays:1n):'';
  const parts=partialExecutions(state,terms,f),renewed=f.renew==='on';
  let most='90';try{most=mostRenewals(BigInt(rentDuration(f))/86400n).toString();}catch{}
  // The reserve for network fees and the limit per transaction are not asked for: they are what the
  // executions cost, reckoned by the page and shown with the cost above.
  // What the pool has to rent now stands beside the name of the field it bounds.
  let free=null;try{free=BigInt(state.dashboard.energy.available_energy);}catch{}
  return '<form data-form="'+name+'">'+field('energy','Energy amount'+(free===null?'':' ('+number(free)+' available)'),f.energy,{placeholder:leastEnergy,unit:'Energy',extra:'maxlength="24"'})+
    // The period is typed, or set by the thin slider under the field, from the pool's shortest
    // to thirty days: the cost follows as it moves.
    field('duration','Rental period',f.duration,{placeholder:leastPeriod,unit:'days',extra:'maxlength="2" inputmode="numeric"',
      under:'<div class="days-range"><button type="button" data-action="range-step" data-step="-1" aria-label="One day less">−</button>'+
        '<input id="'+(edit?'edit-':'')+'days-range" type="range" data-sets="duration" min="'+(leastDays>1n?leastDays:1n)+'" max="30" step="1" value="'+e(sliderDays(f.duration,leastDays))+'" aria-label="Rental period in days">'+
        '<button type="button" data-action="range-step" data-step="1" aria-label="One day more">+</button></div>'})+
    field('price','Price per 1 Energy per day',f.price,{placeholder:leastPrice,unit:'SUN'})+
    renewCheck(renewed,name)+
    (renewed?field('renew_times','How many times',f.renew_times,{placeholder:'1 to '+most,extra:'maxlength="2" inputmode="numeric"'})+
      '<p class="small muted">Each time for the same period at the same price. Such an order is delivered whole: a large one waits until the pool has all of its Energy.</p>':'')+
    '<details class="advanced" id="'+name+'-advanced"><summary>More options</summary>'+
    (renewed?'':field('max_fills','Max partial executions',f.max_fills,{placeholder:parts.placeholder,required:false,extra:'maxlength="3" inputmode="numeric"'})+
    '<p class="small muted" data-smallest-delegate>Smallest delegate: '+e(parts.smallest)+'</p>')+
    field('receiver','Energy recipient',f.receiver,{placeholder:'T…',required:false,extra:'inputmode="text"'})+
    '<p class="small muted">Empty field — your address receives the Energy.</p>'+
    field('order_validity_hours','How many hours the order waits to be filled',f.order_validity_hours,{placeholder:'720',unit:'h',required:false})+
    '<p class="small muted">Empty field — the order waits 30 days, the longest it may. This limits how long the order is accepted; the rental period itself is entered above.</p></details>'+
    // The cost stands last, under everything it follows from and above the button that accepts it.
    '<div id="'+name+'-quote" aria-live="polite">'+renderRentQuote(state,name)+'</div>'+
    // An order the deposit cannot hold is not offered for signing.
    '<button class="button primary wide" type="submit" data-rent-submit'+(!state.owner||state.busy||rentShortfall(state,name)?' disabled':'')+'>'+(!state.owner?'Connect the wallet':edit?'Review the change':'Review the terms')+icon('arrow')+'</button></form>';
}
function rentForm(state) {
  const deposit=depositTotals(state.portfolio);
  return '<section class="card rent-card"><div class="section-heading"><div><h2>Rent Energy</h2></div><span class="icon-tile">'+icon('energy')+'</span></div>'+
    // What the rental is paid from, in whole TRX (the part of a TRX is dropped; the account shows it in full),
    // and the way to add to it: the top-up form of the account.
    (state.owner?'<div class="rent-balance"><div><span class="eyebrow">PAYMENT BALANCE</span><strong>'+e(amount(deposit.available,6,0))+' <small>TRX available</small></strong></div>'+button('open-deposit','Deposit')+'</div>':'')+
    rentFields(state,'rent')+
    (!state.owner?button('connect','Connect TronLink',{kind:'text wide'}):'')+'</section>';
}
// The change of an own open order, drawn under its row where its history
// would be: the fields hold what is left of the order, and signing puts an
// order with the new terms in its place. The page does not move.
function orderEditView(state,id) {
  const head='<div class="order-edit-heading"><div><h3>Change order '+e(orderReference(id))+'</h3></div>'+button('edit-cancel','Keep as is',{kind:'subtle'})+'</div>';
  if (state.editLoading) return head+'<p class="muted" role="status">Reading the order…</p>';
  return head+'<p class="small muted">The fields hold what is left of the order. Change any of them: the order is replaced as a whole when you sign.</p>'+
    rentFields(state,'edit');
}
/// A notice; one about an order that took another's place leads to it.
/// The wallet's network is not verified (a private test stand's sign-in went
/// on without, or its session was taken up without a check): said for as
/// long as it stays so. `notice`: networkNotice(state).
export function networkWarningView(notice) {
  const said=networkWarningText(notice);
  return said?'<div class="notice warning network-warning" role="status"><div><strong>'+e(said.title)+'</strong><p>'+e(said.text)+'</p></div></div>':'';
}
export function toastView(toast) {
  if (!toast) return '';
  return '<div class="notice '+(toast.type||'success')+(toast.floating?' floating-toast':'')+'" role="status" aria-live="polite" aria-atomic="true"><span>'+e(toast.text)+
    (toast.order?' <button type="button" class="button text" data-action="order-open" data-id="'+e(toast.order)+'">Open the new order</button>':'')+
    '</span><button class="icon-button" data-action="dismiss-toast" aria-label="Close">'+icon('close')+'</button></div>';
}
export function orderReference(value) {
  const id=String(value||'');
  const reference=id.match(/^web-order-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(-replaces-[0-9a-f]{16})?$/i)?.[1]||id;
  return reference.length>15?reference.slice(0,8)+'…'+reference.slice(-4):reference;
}
// What an order costs, in TRX: the price of all of it at the terms of the pool.
export function orderPayment(order,recoverySeconds='0') {
  try { return amount(rentalPayment(order.energy,order.lease_seconds,order.price_sun_per_million_energy_day,'1',recoverySeconds).estimated_payment_sun,6,6)+' TRX'; } catch { return '—'; }
}
// The public book as two tables, as one's own orders are: those open now, and
// those that are over, the one that ended last first. An order whose delivery
// is not final yet stands among the open ones and says so. Both show the same
// anonymous terms; an order that is over says how much of it was delivered.
const PUBLIC_HEAD='<thead><tr><th>Amount</th><th>Price</th><th>Period</th><th>Payment</th><th>Participant</th></tr></thead>';
function publicOrders(state) {
  const floor=poolTerms(state).recovery_seconds;
  // The open orders, the highest price first; how many there are is known from the dashboard before their page comes.
  return '<div class="order-ops">'+publicPage(state.marketOpen,floor,'Pending','There are no open orders right now.','market-open-page',state.dashboard?.open_orders)+
    // Only orders that delivered something, said as the Energy delivered: whether it was all that was ordered is not told.
    publicPage(state.marketDone,floor,'Completed','No completed orders yet.','market-page')+'</div>';
}
// One list of the public book, a page of it: the open orders or those that are over.
function publicPage(pages,floor,title,none,action,known) {
  const data=pages?.data;
  const total=data?data.total:known;
  const head='<h3 class="order-group">'+title+(total===undefined?'':' <span>'+total+'</span>')+'</h3>';
  if(!data)return head+'<p class="muted" role="status">Loading orders…</p>';
  const body=data.rows.length?data.rows.map(o=>'<tr><td><strong>'+e(number(o.energy))+'</strong><small>'+(o.confirming?'Delivered, confirming':'Energy')+'</small></td><td>'+
      e(amount(o.price_sun_per_million_energy_day,6,6))+' SUN</td><td>'+e(duration(o.lease_seconds))+'</td><td>'+e(orderPayment(o,floor))+'</td><td class="muted">Anonymous order</td></tr>').join(''):
    '<tr><td colspan="5"><div class="table-empty">'+none+'</div></td></tr>';
  const buttons=pager(pages,action);
  const pagerHtml=buttons?'<div class="op-pager">'+buttons+'</div>':'';
  // Back and Next stand in the line of the list's name, above its rows.
  return '<div class="group-head">'+head+pagerHtml+'</div><div class="table-scroll"><table>'+PUBLIC_HEAD+'<tbody>'+body+'</tbody></table></div>';
}
// One's own orders are drawn as the operations they are, in the rows of the
// Activity table: the steps of each, what can be done with it under them, its
// history under the row. Those in work stand above those that are over.
function ownOrders(state) {
  const extra={editView:order=>orderEditView(state,order)};
  return '<div class="order-ops">'+operationsGroup(state,'orders',extra)+operationsGroup(state,'ordersDone',extra)+'</div>';
}
function orderBook(state) {
  // One's own orders are what the box opens with; the public book is shown only when asked for.
  const own=state.orderView!=='market';
  return '<section class="card orders-card"><div class="section-heading"><div><h2>Orders</h2></div><div class="segmented"><button type="button" data-action="own-orders" class="'+(own?'active':'')+'">Private</button><button type="button" data-action="market-orders" class="'+(!own?'active':'')+'">Public</button></div></div>'+
    (own?(state.owner?ownOrders(state):walletGate()):!state.dashboard?empty('The order book is not available yet','Wait for current operator data.'):publicOrders(state))+
    // What the public book hides is said under the public book only, not under one's own orders.
    (own?'':'<p class="small muted table-note">The public book shows no addresses or owner IDs. A higher price gets priority.</p>')+'</section>';
}
// The Energy tab is three boxes in the order of use — the rental, what the
// pool has, the orders — with nothing between them.
// The wording is chosen, not made up here.
export const POOL_CALL='Mint TEP to add energy to the pool and earn rewards from both staking and energy rentals.';
function energyPage(state) {
  const en=state.dashboard?.energy,day=state.dashboard?.release_schedule?.points?.[0]?.release_energy_estimate;
  return '<div class="energy-layout">'+rentForm(state)+
    '<section class="card pool-card"><div class="section-heading"><div><h2>Energy pool</h2></div></div>'+
    // Plain numbers: the heading already says Energy. What is available leads; the others are a step smaller.
    // What a day brings is the first bar of the chart under them.
    '<div class="account-row pool-figures">'+poolFigure('Available now',number(en?.available_energy))+poolFigure('Next 24 hours',day===undefined?'—':'+'+number(day),true)+poolFigure('In rent',number(en?.delegated_energy_estimate),true)+poolFigure('Total',number(en?.total_energy_estimate),true)+'</div>'+
    releaseChart(state.dashboard?.release_schedule)+
    // Under the chart: what the pool gives those who put TRX into it, and the way there.
    '<div class="pool-call"><p>'+POOL_CALL+'</p>'+button('open-mint','Mint')+'</div></section>'+orderBook(state)+'</div>';
}
export function depositTotals(portfolio) {
  const rows=Object.values(portfolio?.account?.deposits || {});
  if (!portfolio) return {available:null,reserved:null,releases:null,withdrawing:null,balance:null,reconciliation:false};
  return rows.reduce((a,d)=>({available:(BigInt(a.available)+BigInt(d.available_sun)).toString(),reserved:(BigInt(a.reserved)+BigInt(d.reserved_sun)).toString(),releases:(BigInt(a.releases)+BigInt(d.release_reserved_sun)).toString(),withdrawing:(BigInt(a.withdrawing)+BigInt(d.withdrawing_sun)).toString(),balance:(BigInt(a.balance)+BigInt(d.balanceSun)).toString(),reconciliation:a.reconciliation||!!d.reconciliation_required}),{available:'0',reserved:'0',releases:'0',withdrawing:'0',balance:'0',reconciliation:false});
}
/// What a withdrawal's transfer costs now, as the operator read it from the node; null while unknown.
export function withdrawalFee(portfolio) {
  const fee=portfolio?.account?.deposit_energy?.withdrawal_fee_sun;
  return fee??null;
}
function withdrawalFeeNote(fee) {
  if (fee===null) return 'Up to 1 TRX stays on the payment wallet for the network fee of the transfer.';
  if (fee==='0') return 'No network fee: the payment wallet has free Bandwidth for the transfer.';
  return 'Network fee of the transfer: up to '+e(amount(fee))+' TRX.';
}
// A lease is shown as what the receiver gets — Energy or Bandwidth at the
// network's current ratio — not as the stake behind it. Without a ratio the
// stake is all that can be said.
function leaseResource(row,ratios) {
  const energy=Number(row.resource)===1, name=energy?'Energy':'Bandwidth';
  const given=resourceForStake(row.amount_sun,energy?ratios?.total_energy_limit:ratios?.total_net_limit,energy?ratios?.total_energy_weight:ratios?.total_net_weight);
  return given===null?e(amount(row.amount_sun))+' TRX stake · '+name:'<span title="At the current network rate; stake '+e(amount(row.amount_sun))+' TRX">≈ '+e(number(given))+' '+name+'</span>';
}
// Only delegations in force are listed, so no row says its status.
function activeLeases(state) {
  const rows=state.active?.rows || [], ratios=state.dashboard?.energy;
  const row=r=>'<tr><td>'+leaseResource(r,ratios)+'</td><td><code>'+e(short(r.receiver||r.account,9))+'</code></td><td><div class="lease-end"><span>'+e(dateTime(Number(r.expiry)*1000))+'</span>'+renewButton(state,r)+'</div></td></tr>'+
    // The form of the rental being renewed stands under its row.
    (state.renew?.lease===r.order&&mayRenew(state,r)?'<tr class="renew-row"><td colspan="3">'+renewForm(state,{free:depositTotals(state.portfolio).available,field})+'</td></tr>':'');
  return '<section class="card"><div class="section-heading"><div><h2>Delegated Energy</h2></div></div>'+
    (!state.active&&!state.activeError?empty('Rental data has not been received yet'):state.activeError?'<p class="muted">Rental data is temporarily unavailable.</p>':rows.length?'<div class="table-scroll leases"><table><thead><tr><th>Amount</th><th>Recipient</th><th>Expires</th></tr></thead><tbody>'+rows.map(row).join('')+'</tbody></table></div>':empty('No delegations in force yet','A rental for you or paid by you will appear here.'))+'</section>';
}
// What can be done with the account's TRX and TEP. Each is a button in the
// row of what it acts on; pressing it opens its form right under that row,
// pressing it again closes the form.
export const ACCOUNT_FORMS={deposit:'Deposit',withdraw:'Withdraw',delegate:'Delegate',undelegate:'Undelegate',mint:'Mint',unmint:'Redeem',claim:'Claim'};
// The Energy of the payment deposit: what it has now. The deposit pays for the
// fills of the owner's orders with this Energy first, and TRX is burnt only for
// what it does not cover.
function depositEnergy(state) {
  const energy=state.portfolio?.account?.deposit_energy,known=energy?.source==='live_node';
  let left=null;
  if (known) try { const all=BigInt(energy.energy_limit),used=BigInt(energy.energy_used);left=(all>used?all-used:0n).toString(); } catch { left=null; }
  return figure('Energy',number(left),'available',known?'of '+e(number(energy.energy_limit))+' Energy':energy?'The node temporarily did not return the Energy':'');
}
// What the owner's wallet can still delegate, in whole Energy: its free stake at the
// network's rate of the moment; '—' while it cannot be said. Said in the Delegate form.
function freeEnergy(state) {
  const energy=state.portfolio?.account?.deposit_energy;
  const own=energy?.source==='live_node'?resourceForStake(energy.free_stake_sun,state.dashboard?.energy?.total_energy_limit,state.dashboard?.energy?.total_energy_weight):null;
  return own===null?'—':number(own)+' Energy';
}
// The TRX of stake the typed Energy takes at the network's rate of the moment; '' while it cannot be said.
function energyStakeNote(state,typed) {
  const text=String(typed??'').trim().replaceAll(',','');
  if (!/^[0-9]{1,15}$/.test(text)||BigInt(text)===0n) return '';
  const stake=stakeForEnergy(text,state.dashboard?.energy);
  return stake===null?'':'≈ '+amount(stake,6,0)+' TRX of stake at the current network rate. ';
}
// The Energy of the stake delegated to the payment wallet, at the rate of the moment.
function lentEnergy(state) {
  const given=energyForStake(state.portfolio?.account?.deposit_energy?.delegated_stake_sun,state.dashboard?.energy);
  return given===null?'—':'≈ '+number(given)+' Energy';
}
function accountAction(state,name) {
  const open=state.accountForm===name;
  // A button that opens a section is light green while it is open and white while closed; dark green is for what signs.
  return '<button type="button" class="button secondary toggle'+(open?' on':'')+'" data-action="account-form" data-name="'+name+'" aria-expanded="'+(open?'true':'false')+'">'+ACCOUNT_FORMS[name]+'</button>';
}
// `note` is markup: the caller escapes what it puts there.
// SUN as TRX rounded half up to four decimals; '—' when there is no number.
function rounded(sun) {
  try { return amount(((BigInt(String(sun))+50n)/100n*100n).toString(),6,4); } catch { return '—'; }
}
// A tile of the Energy pool: a label and a number, no unit word.
function poolFigure(label,value,minor=false) {
  return '<div class="account-figure'+(minor?' pool-minor':'')+'"><span class="eyebrow">'+e(label)+'</span><strong>'+e(value)+'</strong></div>';
}
function figure(label,value,unit,note='') {
  return '<div class="account-figure">'+(label?'<span class="eyebrow">'+e(label)+'</span>':'')+'<strong>'+e(value)+' <small'+(['TRX','TEP','Energy'].includes(unit)?' class="unit"':'')+'>'+e(unit)+'</small></strong>'+(note?'<span class="small muted">'+note+'</span>':'')+'</div>';
}
/// When `sun` taken out now would be payable, by the operator's estimate from the pool's
/// state and the times its leases end (`dashboard.exit_schedule`); null where there is none.
export function exitWait(dashboard,sun) {
  const steps=dashboard?.exit_schedule?.steps,now=Number(dashboard?.head?.time);
  if (!Array.isArray(steps)||sun===null||sun===undefined||!Number.isFinite(now)) return null;
  let want;try{want=BigInt(sun);}catch{return null;}
  if (want<=0n) return null;
  const step=steps.find(s=>{try{return BigInt(s.exit_sun)>=want;}catch{return false;}});
  if (!step) return steps.length?'after '+dateTime(steps[steps.length-1].ready_at_ms):null;
  return expectedAt(step.ready_at_ms,now);
}
function accountForm(state,d) {
  const name=state.accountForm, busy=state.busy?' disabled':'';
  // Every form has its "Max"; more than the limit is said under the field and cannot be signed.
  const off=busy||(overLimit(state,name)?' disabled':'');
  if (name==='deposit') return '<form class="account-form" data-form="deposit">'+limitedField(state,'deposit','Add to the payment wallet','TRX')+overNote(state,'deposit')+
    '<button class="button primary" type="submit"'+off+'>Deposit</button></form>';
  if (name==='withdraw') return '<form class="account-form" data-form="withdraw">'+limitedField(state,'withdraw','Withdraw to my address','TRX')+overNote(state,'withdraw')+
    '<p class="small muted">Available to withdraw: '+e(amount(withdrawableDeposit(d.available,withdrawalFee(state.portfolio))))+' TRX</p>'+
    // The fee is the operator's answer of the moment: the whole of it while the payment wallet holds TRX for
    // something or another withdrawal is on its way, else what its free Bandwidth does not cover.
    '<p class="small muted">'+withdrawalFeeNote(withdrawalFee(state.portfolio))+'</p>'+
    '<button class="button primary" type="submit"'+off+'>Withdraw</button></form>';
  // Both forms take Energy, as the wallet shows it; the page delegates the TRX of stake that gives it.
  if (name==='delegate') return '<form class="account-form" data-form="delegate">'+limitedField(state,'delegate','Energy to delegate to the payment wallet','Energy','inputmode="numeric"')+overNote(state,'delegate')+
    '<p class="small muted">Free to delegate from your wallet: '+e(freeEnergy(state))+'</p>'+
    '<p class="small muted" data-stake-energy>'+e(energyStakeNote(state,state.forms.delegate.amount))+'The payment wallet pays for the fills of your orders with this Energy first; TRX is burnt only for what it does not cover.</p>'+
    '<p class="small muted">The delegation is signed by your wallet and is not locked: you can take it back at any time. TRX must be staked for Energy in the wallet first. What an order reserves for fees does not change.</p>'+
    '<button class="button primary" type="submit"'+off+'>Delegate</button></form>';
  if (name==='undelegate') return '<form class="account-form" data-form="undelegate">'+limitedField(state,'undelegate','Energy to take back from the payment wallet','Energy','inputmode="numeric"')+overNote(state,'undelegate')+
    '<p class="small muted">Delegated to the payment wallet now: '+e(lentEnergy(state))+'. Fills of your orders then burn TRX of the payment wallet for the Energy it lacks.</p>'+
    '<button class="button primary" type="submit"'+off+'>Undelegate</button></form>';
  // The rewards: how much to take now, up to what one claim may take.
  if (name==='claim') return '<form class="account-form" data-form="claim">'+limitedField(state,'claim','I claim','TRX')+overNote(state,'claim')+
    '<p class="small muted">The TRX come from the rewards contract to your address. Your wallet signs the transaction and pays its network fee.</p>'+
    '<button class="button primary" type="submit"'+off+'>Claim</button></form>';
  if (name==='mint'||name==='unmint') {
    const mint=name==='mint', f=state.forms[name], nav=state.dashboard?.tep?.nav;
    let quote=null,energy=null;
    // Beside the estimate, a guide to what it means for the pool: the Energy the TRX add to
    // it or take from it, at the network's Energy ratio of the moment.
    try { const units=parseUnits(f.amount,mint?6:18);quote=mint?shareQuote(units,nav):assetQuote(units,nav);energy=!mint&&quote==='0'?null:energyForStake(mint?units:quote,state.dashboard?.energy); } catch {}
    const wait=mint?null:exitWait(state.dashboard,quote);
    // More than the owner holds is said at the top of the summary and cannot be signed; the rest stays useful.
    const over=overLimit(state,name);
    return '<form class="account-form" data-form="'+name+'">'+limitedField(state,name,mint?'I deposit':'I return',mint?'TRX':'TEP')+
      '<div class="quote-box">'+overNote(state,name,'div')+'<div><span class="muted">I receive</span><strong>'+e(mint?'≈ '+amount(quote,18,6)+' TEP':returnEstimate(quote))+'</strong></div><div><span class="small muted">'+(mint?'Energy added to the pool':'Energy taken from the pool')+'</span><span class="small">'+(energy===null?'—':'≈ '+e(number(energy))+' Energy')+'</span></div>'+
        // Redeeming: when the TRX would be payable, by the pool's state and the times its leases end.
        (mint||wait===null?'':'<div><span class="small muted">Payable</span><span class="small" data-exit-wait>'+e(wait)+'</span></div>')+'</div>'+
      '<p class="small muted">'+(mint?'The TEP come to your wallet with the transaction.':'The TRX become available after the request is processed and the resources are released.')+' The estimate does not include rewards not yet claimed. The exact terms are shown before signing.</p>'+
      // How long leaving takes is said before the TRX go in, and where they are taken out while no estimate is known.
      (mint||wait===null?'<p class="small muted" data-exit-period>'+e(exitPeriod(state.dashboard))+'</p>':'')+
      '<button type="submit" class="button primary"'+(state.busy||quote===null||over?' disabled':'')+'>'+(mint?'Mint':'Redeem')+'</button></form>';
  }
  return '';
}
// The account: the payment wallet and what can be done with it, packed closely, with the
// Energy delegated now beside it; then everything the account has done.
function accountPage(state) {
  // No page title: the tab says "Account". The owner's own address stands on the wallet button.
  if (!state.owner) return '<section class="card">'+walletGate()+'</section>';
  const p=state.portfolio, d=depositTotals(p), form=state.accountForm;
  // The payment wallet's address, as wallets show it, stands under its balance as the address to
  // deposit to: a deposit is a plain transfer of TRX to it.
  const deposit=p?.account?.related_deposit||Object.keys(p?.account?.deposits||{})[0]||null;
  const depositAddress=value=>'<p class="small muted row-note deposit-address"><span>Deposit address</span> '+
    '<button type="button" class="copy-link" data-action="copy" data-value="'+e(value)+'" title="Copy '+e(value)+'"><code>'+e(value)+'</code></button>'+
    '<span>TRX sent to it adds to this balance.</span></p>';
  return (d.reconciliation?'<div class="notice warning">The payment wallet has obligations that need reconciliation. The operator keeps the related reserves.</div>':'')+
    // Two halves: the payment wallet with its Energy, and what is delegated now. The owner's own
    // wallet is not repeated here: the wallet shows its balance.
    // The balance takes a third of the width, the delegations two.
    '<div class="account-split account-thirds">'+
    '<section class="card account-info account-payment"><div class="section-heading"><div><h2>Payment wallet balance</h2></div></div>'+
    '<div class="account-row">'+figure('',amount(d.available),'TRX',e(amount(d.reserved))+' reserved · '+e(amount(d.withdrawing))+' being withdrawn')+
      '<div class="account-actions">'+accountAction(state,'deposit')+accountAction(state,'withdraw')+'</div>'+
      (d.releases!==null&&d.releases!=='0'?'<p class="small muted row-note" data-release-held>'+e(amount(d.releases,6,6))+' TRX of the reserved is held to release your rentals when they are over.</p>':'')+
      // What the balance is for, and that it is the owner's to take back, is said under its row.
      '<p class="small muted row-note">This TRX pays for your rental orders. What is not reserved for an order can be withdrawn to your wallet.</p>'+
      (deposit?depositAddress(tronAddress(deposit)):'')+'</div>'+
    (form==='deposit'||form==='withdraw'?accountForm(state,d):'')+
    '<div class="account-row">'+depositEnergy(state)+
      '<div class="account-actions">'+accountAction(state,'delegate')+accountAction(state,'undelegate')+'</div>'+
      // What the Energy of the deposit is for is said under its row.
      '<p class="small muted row-note">This Energy is used only for your own rental orders: it pays the network fees of their executions. It is not rented out.</p></div>'+
    (form==='delegate'||form==='undelegate'?accountForm(state,d):'')+
    '</section>'+
    // Beside the balance, white: the delegations in force. The stake has its own tab.
    activeLeases(state)+'</div>'+operationsCard(state,'history',{editView:order=>orderEditView(state,order)});
}
/// The part of the pool `balance` TEP are, in percent with up to four decimals; null where
/// it cannot be said.
export function poolShare(balance,supply) {
  let held,all;try{held=BigInt(String(balance));all=BigInt(String(supply));}catch{return null;}
  if (all<=0n||held<0n) return null;
  if (held===0n) return '0';
  const parts=held*1000000n/all;
  if (parts===0n) return '<0.0001';
  const fraction=(parts%10000n).toString().padStart(4,'0').replace(/0+$/,'');
  return (parts/10000n).toString()+(fraction?'.'+fraction:'');
}
// What the owner's TEP have earned from renters' payments and can be claimed now, with the
// button that claims it. Nothing is shown while the pool has no rewards contract.
export function holderRewards(state) {
  const r=state.tep?.rewards;
  if (!r||!r.contract) return '';
  const known=r.available_sun!==null,claimable=known&&BigInt(r.available_sun)>0n;
  const note=!known?'Rewards are not known at the moment.':
    'Rewards: '+e(amount(r.accrued_sun,6,6))+' earned · '+e(amount(r.taken_sun,6,6))+' claimed'+(r.excluded?'. This address earns no new rewards.':'');
  // The button opens the form, as Mint and Redeem do; with nothing to claim it stays shut.
  const open=state.accountForm==='claim';
  return '<div class="stake-rewards">'+figure('',known?amount(r.available_sun,6,6):'—','TRX',note)+
    '<button type="button" class="button secondary toggle'+(open?' on':'')+'" data-action="account-form" data-name="claim" aria-expanded="'+(open?'true':'false')+'"'+(claimable||open?'':' disabled')+'>Claim</button></div>';
}
// The stake, headed by what it is: TEP with the yield beside it in brackets — how the yield is
// reckoned opens over the page from its mark, moving nothing; under it, small, what the TEP
// are worth in TRX and the rate on one line; then what part of the pool they are with the
// Energy that part gives; the buttons last, at the left.
function stakeCard(state) {
  const p=state.portfolio, d=depositTotals(p), form=state.accountForm;
  const share=poolShare(p?.account?.balance,state.dashboard?.tep?.total_supply);
  const worth=tepValue(state),rate=tepRate(state);
  const gives=energyForStake(worth,state.dashboard?.energy);
  // What a share is expected to earn in a year, as the TEP tab reckons it.
  // It stands beside the balance as a tile as tall as its two lines: the name over the number.
  // The tile is its own mark: pointed at or pressed, it says how the yield is reckoned.
  const apy='<span class="tip"><button type="button" class="apy-tile" aria-describedby="apy-tip"><span>APY <i aria-hidden="true">!</i></span><strong>'+e(apyLabel(state.dashboard?.tep))+'</strong></button><span class="tip-text" id="apy-tip" role="tooltip">'+e(apyNote(state.dashboard?.tep))+'</span></span>';
  return '<section class="card account-info account-stake"><div class="section-heading"><div><h2>Your share of the Energy pool</h2></div></div>'+
    '<div class="stake-rows">'+
      '<div class="stake-balance"><div class="account-figure"><strong>'+e(amount(p?.account?.balance,18,2))+' <small class="unit">TEP</small></strong><span class="small muted">'+
        e(rounded(worth))+' TRX'+(rate!=null?' · 1 TEP = '+e(rounded(rate))+' TRX':'')+'</span></div>'+apy+'</div>'+
      figure('',share===null?'—':share+'%','of the pool',gives===null?'':'≈ '+e(number(gives))+' Energy at the current network rate')+
      holderRewards(state)+'</div>'+
    '<div class="account-actions stake-actions">'+accountAction(state,'mint')+accountAction(state,'unmint')+'</div>'+
    (form==='mint'||form==='unmint'||form==='claim'?accountForm(state,d):'')+
    '</section>';
}
// The stake tab: the stake and what can be done with it, beside the pool as a whole; then
// everything done with it — the mints and redeems of Activity, and no other operation.
function stakePage(state) {
  // No page title: the tab says "Stake", and the card is headed by what it holds.
  const title='';
  // Beside the stake, white: what TEP bring in a year, about, and by day. Its mark says what it is based on.
  const tep=state.dashboard?.tep,rewards=state.dashboard?.rewards;
  const pool='<section class="card pool-card"><div class="section-heading"><div><h2>Rewards and APY</h2></div></div>'+
    '<div class="pool-apy"><span class="tip"><button type="button" aria-describedby="pool-apy-tip">APY: '+e(apyAbout(tep))+' <i aria-hidden="true">!</i></button><span class="tip-text" id="pool-apy-tip" role="tooltip">'+e(apyBasis(tep))+'</span></span></div>'+
    (rewardSchedule(rewards,tep?.apy_days)||'<p class="small muted chart-none">'+(rewards&&!rewards.contract?'This pool pays no rental rewards yet.':'The rewards by day are not known at the moment.')+'</p>')+'</section>';
  if (!state.owner) return title+'<div class="account-split"><section class="card">'+walletGate()+'</section>'+pool+'</div>';
  return title+'<div class="account-split">'+stakeCard(state)+pool+'</div>'+operationsCard(state,'stake');
}
// What an order signed with automatic renewals says of them.
function renewalRows(g) {
  const of=orderRenewals(g);
  if (!of) return [];
  return [['Automatic renewals',of.times+' × '+of.days+(of.days==='1'?' day':' days')],['Each renewal',amount(of.payment_sun,6,6)+' TRX and a network fee up to '+amount(of.fee_budget_sun,6,6)+' TRX'],
    ['Reserved for the renewals',amount(of.reserve_sun,6,6)+' TRX']];
}
function dialog(state) {
  if (state.networkDialog) {
    const net=networkOf(state.config);
    const url=state.config?.wallet_rpc_url || new URL('/node',globalThis.location?.origin||'http://localhost').href;
    // The private stand is a network the wallet has to be told about; a public
    // one is already in the wallet's list and only has to be selected.
    const how=net.id==='private'
      ?'<p>In TronLink open the network selector → Add network. Enter the same address for Full Node, Solidity Node and Event Server.</p><div class="address-block"><strong>'+e(net.wallet)+'</strong><button class="copy-link" data-action="copy" data-value="'+e(url)+'"><code>'+e(url)+'</code>'+icon('copy')+'</button></div>'
      :'<p>In TronLink open the network selector and choose <strong>'+e(net.wallet)+'</strong>. Nothing has to be added.</p>'+(net.faucetUrl?'<p class="small muted">Test TRX for this network are given by its own faucet: <a class="inline-link" href="'+e(net.faucetUrl)+'" target="_blank" rel="noopener noreferrer">'+e(net.faucetUrl.replace(/^https:\/\//,''))+'</a></p>':'');
    return'<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><button class="icon-button modal-close" data-action="close-dialog"'+(state.busy&&!state.walletWaiting?' disabled':'')+' aria-label="Close">'+icon('close')+'</button><h2 id="dialog-title">'+(net.id==='private'?'Connecting to our network':net.label?'Connecting to '+e(net.label):'Connecting the wallet')+'</h2>'+ (state.networkError?'<div class="notice warning" role="alert"><div><strong>'+e(state.networkError.message)+'</strong>'+(state.networkError.nodeUrl?'<p>Current Full Node: <code>'+e(state.networkError.nodeUrl)+'</code></p>':'')+'</div></div>':'') +how+'<p class="small muted">'+e(net.intro)+'</p><div class="detail-row"><span>Pool contract</span><button class="copy-link" data-action="copy" data-value="'+e(tronAddress(state.config?.pool||''))+'" title="'+e(tronAddress(state.config?.pool||''))+'"><code>'+e(short(state.config?.pool,12))+'</code>'+icon('copy')+'</button></div><button class="button text wide" data-action="close-dialog"'+(state.busy&&!state.walletWaiting?' disabled':'')+'>Close</button></section></div>';
  }
  const c=state.confirm;
  if (!c) return orderWindowView(state);
  // A renewal is told by its own lines.
  const g=['renewal','auto-renewal'].includes(c.kind)?null:c.prepared?.grant;
  let rows='';
  if (g) {
    const release=String(g.release_budget_sun)!=='0'?amount(g.release_budget_sun,6,6)+' TRX':null;
    rows=[...(c.replaces?[['Takes the place of order',orderReference(c.replaces)]]:[]),['Energy',number(g.energy)],['Recipient',tronAddress(g.receiver)],['Rental period',duration(g.lease_seconds)],
      ['Price per 1 Energy per day',amount(g.price_sun_per_million_energy_day,6,6)+' SUN'],
      ['Rental without network fees',amount(g.payment_budget_sun,6,6)+' TRX'],
      ['Total fee reserve',amount(g.fee_budget_sun,6,6)+' TRX'],
      ['Energy fee limit / transaction',amount(g.max_fee_limit_sun,6,6)+' TRX'],
      ...(release?[['Reserved for the release',release]]:[]),
      ...renewalRows(g),
      ['Total reserved on the deposit',amount(orderReserve(g),6,6)+' TRX'],
      ...(orderRenewals(g)?[['Delivered','whole']]:[['Max partial executions',number((BigInt(g.energy)/BigInt(g.min_part_energy)).toString())],
      ['Smallest partial execution',number(g.min_part_energy)+' Energy']]),
      ['Discount','up to '+amount(g.discount_amount_permille,1,1)+'% for the amount and '+amount(g.discount_term_permille,1,1)+'% for the period'],
      ['The order is valid until',dateTime(g.expires_at_ms)]].map(([a,b])=>'<div class="detail-row"><span>'+e(a)+'</span><strong>'+e(b)+'</strong></div>').join('')+
      (release?'<p class="small muted">When the rental is over, one transaction from your payment deposit releases it, for '+e(release)+' at the most. What is not spent is free again. '+RELEASE_LOST+'</p>':'');
  }
  else rows=(c.details||[]).map(([a,b])=>'<div class="detail-row"><span>'+e(a)+'</span><strong>'+e(b)+'</strong></div>').join('');
  // The transaction's own fee limit is not a row here: the wallet shows the network fee when
  // it signs, by the Energy the owner has.
  const feedback=c.error?'<div class="notice danger" role="alert"><div><strong>Could not continue</strong><p>'+e(c.error)+'</p></div></div>':'';
  const pending=state.busy?'<div class="work-indicator" role="status" aria-live="polite"><i class="spinner" aria-hidden="true"></i><span>'+e(state.busy)+'</span>'+abandonWait(state)+'</div>':'';
  return '<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-busy="'+(state.busy?'true':'false')+'" aria-labelledby="dialog-title"><button class="icon-button modal-close" data-action="close-dialog"'+(state.busy&&!state.walletWaiting&&!state.reviewChecking?' disabled':'')+' aria-label="Close">'+icon('close')+'</button><h2 id="dialog-title">'+e(c.title)+'</h2>'+rows+'<p class="small muted">'+e(c.note||'The wallet signs only the prepared operation. Sending and the final confirmation are shown separately.')+'</p>'+
    // Said where the choice to sign is made: the page behind the dialog is covered.
    // Refused by the operator: what was signed is of no use any more, the window only closes.
    networkWarningView(networkNotice(state))+feedback+pending+(c.refused?'<button class="button text wide" data-action="close-dialog">Close</button></section></div>':'<button class="button primary wide" data-action="confirm-action"'+(state.busy?' disabled':'')+'>'+(state.busy?'Waiting for the answer…':c.kind==='cancel-order'?'Cancel the rest':c.kind==='test-trx'?'Get TRX':c.kind==='operator-vote'?'Vote — replace the votes':c.kind==='operator-claim-stake'?'Claim & Stake — into Energy':c.kind==='operator-minimum-price'?'Set the minimum price':'Sign in TronLink')+'</button></section></div>');
}
// The wallet may never answer (its window closed by a click elsewhere), so the
// wait for it can always be given up.
function abandonWait(state) {
  return state.walletWaiting||state.renewalWaiting?' <button type="button" class="inline-link" data-action="abandon-wallet">Stop waiting</button>':'';
}
// One line under the account button says what the page is doing, and ends
// as what went wrong (red) or, while an account is signed in, "Connected".
// The line is always there and keeps the height of one line of text, so the
// page does not move when its words change; only an error longer than one
// line takes more room and moves the page down instead of covering it. A
// dialog shows its own wait. While the server does not answer, the line says
// so in place of "Connected" (for a visitor not signed in too), until the
// next answer comes.
// What the account button is named by: the name the wallet gives the account, where it gives
// one, else the address in short.
function accountLabel(state) {
  return state.walletName||short(state.displayAddress||tronAddress(state.owner),6);
}
// How a signed-in account stands: what is wrong, or "Connected". The button's dot is red for
// the first and green for the second; the words are said on pointing at the button and inside
// its menu.
function accountStatus(state) {
  if (state.offline) return {text:'No connection',bad:true};
  if (state.accountNote) return {text:String(state.accountNote),bad:true};
  return {text:'Connected',bad:false};
}
// Under the button: what the page is doing, and for a visitor not signed in what went wrong
// with signing in. A signed-in account says its state on its own button, not here.
function accountLine(state) {
  if (state.busy&&!state.confirm) return '<p class="small account-note account-work" role="status"><span class="spinner" aria-hidden="true"></span><span>'+e(state.busy)+'</span>'+abandonWait(state)+'</p>';
  if (state.owner) return '<p class="small account-note" aria-hidden="true"></p>';
  if (state.offline) return '<p class="small account-note danger-text account-offline" role="status">No connection</p>';
  if (state.accountNote) return '<p class="small account-note danger-text" role="alert">'+e(state.accountNote)+'</p>';
  return '<p class="small account-note" aria-hidden="true"></p>';
}
export function renderApp(state) {
  const net=networkOf(state.config), faucet=hasTestFaucet(state.config);
  const route=routes[state.route]&&(state.route!=='test-trx'||faucet)?state.route:'energy';
  const pending=state.pending || [];
  // The network is named under the logo, level with the account line; pressing it opens the wallet set-up.
  return '<header class="header"><div class="header-brand"><a href="#/energy" class="brand" aria-label="Teptron, home"><img class="brand-symbol" src="/mark.png" alt="" width="36" height="36"><span>teptron<span class="brand-dot">.</span></span></a>'+(net.label?'<button type="button" class="network-link" data-action="network" title="Set up TronLink">'+e(net.label)+'</button>':'<span class="network-link" aria-hidden="true"></span>')+'</div><nav class="navigation" aria-label="Main sections">'+Object.entries(routes).filter(([id])=>(id!=='operator'||canViewOperator(state))&&(id!=='test-trx'||faucet)).map(([id,label])=>'<a href="#/'+id+'" class="'+[route===id?'active':'',id==='operator'?'admin-tab':''].filter(Boolean).join(' ')+'"'+(route===id?' aria-current="page"':'')+'>'+e(label)+'</a>').join('')+'</nav><div class="header-wallet"><div class="wallet-row">'+noteBell(state)+
    '<span class="account-anchor">'+(state.owner?'<button type="button" class="wallet-chip" data-action="account-menu" aria-haspopup="menu" aria-expanded="'+(state.accountMenu?'true':'false')+'" aria-label="Account '+e(accountLabel(state))+', '+e(accountStatus(state).text)+'" title="'+e(accountStatus(state).text)+'">'+icon('wallet')+'<span>'+e(accountLabel(state))+'</span><i class="live-dot'+(accountStatus(state).bad?' bad':'')+'"></i></button>'+
      // Opened, the button says first how the account stands — connected, or what is wrong — and its whole address; Log out is under them.
      (state.accountMenu?'<div class="account-menu" role="menu">'+
        '<p class="account-status'+(accountStatus(state).bad?' danger-text':'')+'" role="'+(accountStatus(state).bad?'alert':'status')+'">'+e(accountStatus(state).text)+'</p>'+
        '<button type="button" class="account-address-copy" data-action="copy" data-value="'+e(state.displayAddress||tronAddress(state.owner))+'" title="Copy the address"><code>'+e(state.displayAddress||tronAddress(state.owner))+'</code></button>'+
        '<button type="button" class="account-logout" role="menuitem" data-action="disconnect">Log out</button></div>':''):button('connect',icon('wallet')+'<span>Connect TronLink</span>',{kind:'primary',disabled:state.busy}))+'</span></div>'+
    accountLine(state)+'</div></header>'+
    '<main id="main" class="container">'+
    // Said only when the page cannot go on by itself: nothing loaded at the start,
    // or the network changed under it. A failed refresh is never told here.
    (state.error?'<div class="notice warning" role="alert"><div><strong>'+e(state.error)+'</strong></div>'+button('refresh','Refresh',{kind:'secondary'})+'</div>':'')+
    syncNotice(state)+
    // Once on the page: with a confirmation open it is said in that dialog.
    (state.confirm?'':networkWarningView(networkNotice(state)))+
    toastView(state.toast)+
    (pending.length?'<div class="notice warning"><div><strong>Checking the result of the operation</strong><p>It is not sent again. Check the status: '+e(pending.map(p=>short(p.operationId||p.orderId||p.id,8)).join(', '))+'.</p></div>'+button('refresh','Check status',{kind:'secondary'})+'</div>':'')+
    (route==='account'?accountPage(state):route==='stake'?stakePage(state):route==='wiki'?wikiPage(state,icon('copy')):route==='test-trx'?renderTestTrxPage(state):route==='operator'?renderOperatorPage(state):energyPage(state))+latestFooter(state)+'</main>'+
    '<footer class="footer"><span class="footer-brand">teptron.</span><span>Energy to work with. TEP to take part in the pool.</span><span class="footer-note">Sign-in is confirmed by your wallet.</span>'+
      '<span class="footer-links">'+footerLink(TELEGRAM,'Telegram',TELEGRAM_MARK)+(GITHUB?footerLink(GITHUB,'GitHub',GITHUB_MARK):'')+'</span></footer>'+dialog(state);
}
