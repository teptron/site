import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {IntentLedger} from '../public/api.mjs';
import {checkDashboard,checkTepStatus} from '../public/data.mjs';
import {renderApp,holderRewards,rewardSchedule,formLimit,formMaxInput,overLimit} from '../public/views.mjs';
import {describeOperation,OP_TYPES,OP_LISTS} from '../public/operations.mjs';
import {checkOperatorRewards,exclusionTerms,createOperatorExclusionActions,refreshOperatorRewards,operatorRewardsView,EXCLUSION_METHOD} from '../public/operator-rewards.mjs';
import {renderOperatorPage} from '../public/operator-view.mjs';
import {WEB_ACTION_METHODS} from '../public/signing.mjs';
import {OWNER,CONFIG,dashboard as panel,authorizing} from './operator-fixture.mjs';
import {SAID,rewards,status} from './whole-fixture.mjs';

const owner='41'+'11'.repeat(20),pool='41'+'22'.repeat(20),network='ab'.repeat(32),contract='41'+'77'.repeat(20);
const holder=(patch={})=>({contract,accrued_sun:'400000000',taken_sun:'150000000',available_sun:'250000000',excluded:false,source_available:true,...patch});
const tep=(rewards=holder())=>status(owner,{balance:'5',estimated_value_sun:'5',rewards});
const dashboard={...SAID,head:{number:100,time:1794828000000},solid:{number:80,time:1794827940000},
  energy:{total_energy_limit:'180000000000',total_energy_weight:'12000000000'},open_orders:0,tep:{nav:{numerator_sun:'1',denominator_units:'1000000000000'}}};
function state(patch={}) {
  return {route:'stake',owner,isAdmin:false,busy:null,config:{network_id:network,pool},pending:[],toast:null,error:null,tep:tep(),active:null,dashboard,
    portfolio:{owner,orders:[],operations:[],wallet:{trx_balance_sun:'7000000'},account:{balance:'0',deposits:{}}},accountForm:null,
    forms:{rent:{},deposit:{amount:''},withdraw:{amount:''},delegate:{amount:''},undelegate:{amount:''},mint:{amount:''},unmint:{amount:''},claim:{amount:''},faucet:{amount:''}},...patch};
}

test('the stake says the rewards that can be taken, what was earned and claimed, and offers Claim',()=>{
  const html=renderApp(state());
  assert.ok(html.includes('<div class="stake-rewards"><div class="account-figure"><strong>250 <small class="unit">TRX</small></strong><span class="small muted">Rewards: 400 earned · 150 claimed</span></div>'));
  assert.ok(html.includes('data-action="account-form" data-name="claim" aria-expanded="false">Claim</button>'));
  // The row stands in the card of the stake, after the part of the pool and before Mint and Redeem.
  const at=mark=>{const index=html.indexOf(mark);assert.ok(index>=0,mark);return index;};
  assert.ok(at('of the pool')<at('stake-rewards')&&at('stake-rewards')<at('data-name="mint"'));
  // Nothing to take: the button is shut. No rewards contract: no row at all.
  assert.match(holderRewards(state({tep:tep(holder({available_sun:'0'}))})),/data-name="claim" aria-expanded="false" disabled>Claim/);
  assert.equal(holderRewards(state({tep:tep(holder({contract:null}))})),'');
  assert.equal(holderRewards(state({tep:null})),'');
  // Numbers that cannot be read are a dash, never a zero, and nothing is offered.
  const unknown=holderRewards(state({tep:tep(holder({accrued_sun:null,taken_sun:null,available_sun:null,excluded:null,source_available:false}))}));
  assert.ok(unknown.includes('<strong>— <small class="unit">TRX</small></strong>')&&unknown.includes('Rewards are not known at the moment.')&&unknown.includes(' disabled>Claim'));
  // An excluded address is told so, and may still take what was counted before.
  const excluded=holderRewards(state({tep:tep(holder({excluded:true}))}));
  assert.ok(excluded.includes('This address earns no new rewards.')&&!excluded.includes(' disabled>Claim'));
  // The visitor is told nothing of the parts of the service.
  for(const word of ['signer','indexer','nonce','statement','snapshot'])assert.ok(!html.toLowerCase().includes(word),word);
});

test('Claim opens a form for the amount, with Max all that is available',()=>{
  const open=state({accountForm:'claim'});
  const html=renderApp(open);
  assert.ok(html.includes('<form class="account-form" data-form="claim">')&&html.includes('data-name="claim" aria-expanded="true">Claim</button>'));
  assert.ok(html.includes('Your wallet signs the transaction and pays its network fee.'));
  // Max is all that is available.
  assert.deepEqual(formLimit(open,'claim'),{units:'250000000',max:'250000000',decimals:6,label:'TRX can be claimed now'});
  assert.equal(formMaxInput(open,'claim'),'250');
  assert.equal(overLimit(state({forms:{...open.forms,claim:{amount:'250'}}}),'claim'),false);
  const over=state({accountForm:'claim',forms:{...open.forms,claim:{amount:'250.000001'}}});
  assert.equal(overLimit(over,'claim'),true);
  const refused=renderApp(over);
  assert.ok(refused.includes('More than you have: 250 TRX can be claimed now')&&/<button class="button primary" type="submit" disabled>Claim<\/button>/.test(refused));
  // The form is of the stake tab only.
  assert.ok(!renderApp(state({route:'account',accountForm:'claim'})).includes('data-form="claim"'));
  assert.equal(formLimit(state({tep:null}),'claim'),null);
});

test('the claim is prepared by the operator for the amount asked and signed by the wallet as its own transaction',()=>{
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  const actions=readFileSync(new URL('../public/wallet-actions.mjs',import.meta.url),'utf8');
  assert.ok(actions.includes("api.rpc('prepare_reward_claim',{amount_sun:asked},{id})"));
  // Only the owner's own claim of exactly the amount asked, from the contract the page was told of,
  // is taken (wallet-actions.test.mjs plays it through).
  assert.ok(actions.includes("claim?.holder!==owner||claim.amount_sun!==asked||claim.rewards!==contract"));
  assert.ok(app.includes("if (kind==='claim') return prepareRewardClaim(source);"));
});

test('the answers that carry rewards are checked: an address or none, numbers or unknown',()=>{
  checkTepStatus(tep(),owner);
  checkTepStatus(tep(holder({accrued_sun:null,taken_sun:null,available_sun:null,source_available:false})),owner);
  assert.throws(()=>checkTepStatus({...tep(),rewards:undefined},owner));
  assert.throws(()=>checkTepStatus(tep(holder({available_sun:'1.5'})),owner));
  assert.throws(()=>checkTepStatus(tep(holder({contract:5})),owner));
  const full={...SAID,network_id:network,pool,head:{number:100,time:1794828000000},solid:{number:80,time:1794827940000},open_orders:0,
    energy:{available_energy:'1',delegated_energy_estimate:'1',total_energy_estimate:'2',total_energy_limit:'180000000000',total_energy_weight:'12000000000'},
    tep:{total_supply:'1',total_assets_sun:'1',accounted_liquid_sun:'1',non_liquid_sun:'0',total_reserved_sun:'0',ready_liabilities_sun:'0',
      nav:{numerator_sun:'1',denominator_units:'1',one_tep_units:'1',one_tep_sun:'1'},apy:{status:'insufficient_history',percent:null},apy_days:[]},
    release_schedule:{points:[],expired_pending_release_sun:'0'}};
  const said=rewards({contract,period_seconds:300,accrued_all_sun:'7',taken_all_sun:'2',unshared_sun:'3',reward_holders_permille:'300'});
  checkDashboard({...full,rewards:said},{network_id:network,pool});
  checkDashboard({...full,rewards:{...said,contract:null,accrued_all_sun:null,taken_all_sun:null,unshared_sun:null}},{network_id:network,pool});
  assert.throws(()=>checkDashboard({...full,rewards:{...said,accrued_all_sun:'x'}},{network_id:network,pool}));
  // The schedule by days: whole, or the answer is refused; none told is no fault.
  const day=86400000,dates=[{date_ms:20001*day,distribute_at_ms:20001*day,amount_sun:'10007'},{date_ms:20002*day,distribute_at_ms:20002*day,amount_sun:'0'}];
  const scheduled=patch=>({...full,rewards:{...said,scheduled_sun:'10010',schedule:{dates,later_sun:'3',today_ms:20000*day,released:[],...patch}}});
  checkDashboard(scheduled(),{network_id:network,pool});
  checkDashboard({...full,rewards:{...said,schedule:null}},{network_id:network,pool});
  for (const bad of [{later_sun:'1.5'},{later_sun:undefined},{dates:[]},{dates:'x'},{dates:[{...dates[0],amount_sun:'-1'}]},{dates:[{...dates[0],date_ms:'x'}]},{dates:[dates[1],dates[0]]},{dates:[dates[0],dates[0]]},{dates:[{...dates[0],distribute_at_ms:1}]},
    {later_sun:'4'},{dates:[dates[1]]},{dates:[{...dates[0],distribute_at_ms:20002*day}]},{dates:[{date_ms:20001*day+1,distribute_at_ms:20001*day+1,amount_sun:'10007'}]},
    {dates:[{date_ms:8.64e15,distribute_at_ms:8.64e15,amount_sun:'10007'}]},{dates:[null]},
    {dates:Array.from({length:32},(_,i)=>({date_ms:(20001+i)*day,distribute_at_ms:(20001+i)*day,amount_sun:i?'0':'10007'}))}])
    assert.throws(()=>checkDashboard(scheduled(bad),{network_id:network,pool}),JSON.stringify(bad));
  assert.throws(()=>checkDashboard({...full,rewards:{...said,scheduled_sun:'x'}},{network_id:network,pool}));
  // A schedule without the sum it is of is refused; thirty-one dates, the last a Date can hold, pass.
  assert.throws(()=>checkDashboard({...full,rewards:{...said,schedule:{dates,later_sun:'3',today_ms:20000*day,released:[]}}},{network_id:network,pool}));
  checkDashboard(scheduled({dates:Array.from({length:31},(_,i)=>({date_ms:(20001+i)*day,distribute_at_ms:(20002+i)*day-1,amount_sun:i?'0':'10007'}))}),{network_id:network,pool});
});

test('the pool card draws the rental rewards by day: seven days back, today in the middle, seven ahead',()=>{
  const day=86400000,today=Date.UTC(2026,11,25);
  // As at noon of 25 Dec: what is to come from today on, and what the schedule gave up to today.
  const dates=Array.from({length:14},(_,i)=>({date_ms:today+i*day,distribute_at_ms:today+i*day,amount_sun:i===0?'12500007':i<3?'12500000':i===9?'4000000':'0'}));
  const released=[{date_ms:today-7*day,amount_sun:'3000000'},{date_ms:today-day,amount_sun:'25000000'},{date_ms:today,amount_sun:'2500000'}];
  const whole={dates,later_sun:'0',today_ms:today,released};
  const withSchedule=schedule=>state({dashboard:{...dashboard,rewards:rewards({contract,schedule})}});
  const html=renderApp(withSchedule(whole));
  const at=mark=>{const index=html.indexOf(mark);assert.ok(index>=0,mark);return index;};
  // In the card of the pool, its one chart; the dates are the chain's, said so.
  assert.ok(at('<h2>Rewards and APY</h2>')<at('Rental rewards by day (UTC)')&&at('Rental rewards by day (UTC)')<at('Stakes &amp; Rewards'));
  const drawn=rewardSchedule({schedule:whole});
  const bars=kind=>drawn.split('class="chart-bar reward-'+kind+'" tabindex="0"').length-1;
  // Fifteen days, one after another: seven behind, today the eighth, seven ahead; each can be
  // pointed at or reached by the keyboard and says its exact amount.
  assert.deepEqual([bars('past'),bars('today'),bars('future')],[7,1,7]);
  const order=['18 Dec: 3 TRX released','24 Dec: 25 TRX released','Today, 25 Dec: 15.000007 TRX','26 Dec: 12.5 TRX scheduled','1 Jan: 0 TRX scheduled'].map(text=>{const i=drawn.indexOf('<title>'+text);assert.ok(i>=0,text);return i;});
  assert.deepEqual([...order].sort((a,b)=>a-b),order);
  assert.ok(drawn.includes('<title>Today, 25 Dec: 15.000007 TRX — 2.5 released, 12.500007 to come</title>'));
  // A day that gave nothing is a known nothing, not a gap.
  assert.ok(drawn.includes('<title>19 Dec: 0 TRX released</title>'));
  // The middle one is named, and the three kinds are told apart in words too, not by colour alone.
  assert.ok(drawn.includes('class="chart-axis reward-today-label"')&&drawn.includes('>Today</text>'));
  assert.equal(drawn.split('class="chart-grid"').length-1,3);
  // The axis' numbers are short whatever the sums, so that they can be of a size read on a phone.
  const axisOf=top=>[...rewardSchedule({schedule:{dates:dates.map((d,i)=>i===0?{...d,amount_sun:top}:{...d,amount_sun:'0'}),later_sun:'0',today_ms:today,released:[]}})
    .matchAll(/<text class="chart-axis" x="[^"]*" y="[^"]*" text-anchor="end">([^<]*)</g)].map(m=>m[1]);
  assert.deepEqual(axisOf('697279396734'),['0','348.6K','697.2K']);
  assert.deepEqual(axisOf('97532086000000'),['0','48.7M','97.5M']);
  assert.deepEqual(axisOf('1864197532086419753'),['0','932B','1.8T']);
  assert.deepEqual(axisOf('999000000'),['0','499.5','999']);
  assert.deepEqual(axisOf('2000000000'),['0','1K','2K']);
  // Under a thousand TRX: two places at most, cut — never longer, and never 0 for a sum that is not.
  assert.deepEqual(axisOf('1000001'),['0','0.5','1']);
  assert.deepEqual(axisOf('1999999'),['0','0.99','1.99']);
  // The tallest bar under one TRX: the axis counts in SUN and the heading says so.
  assert.deepEqual(axisOf('123456'),['0','61.7K','123.4K']);
  assert.deepEqual(axisOf('999999'),['0','499.9K','999.9K']);
  assert.deepEqual(axisOf('500'),['0','250','500']);
  assert.deepEqual(axisOf('1'),['0','1']);
  const headOf=top=>rewardSchedule({schedule:{dates:dates.map((d,i)=>({...d,amount_sun:i===0?top:'0'})),later_sun:'0',today_ms:today,released:[]}}).match(/reward-days-title">([^<]*)</)[1];
  assert.deepEqual([headOf('123456'),headOf('1000001'),headOf('0')],['Rental rewards by day (UTC), SUN','Rental rewards by day (UTC), TRX','Rental rewards by day (UTC), TRX']);
  // The months are named here, three letters each, whatever the browser calls them.
  const autumn=Date.UTC(2026,8,24);
  const sep=rewardSchedule({schedule:{dates:[{date_ms:autumn,distribute_at_ms:autumn,amount_sun:'5'}],later_sun:'0',today_ms:autumn,released:[]}});
  assert.ok(sep.includes('>18 Sep</text>')&&sep.includes('>30 Sep</text>')&&!sep.includes('Sept')&&sep.includes('<span role="cell">1 Oct</span>'));
  for (const key of ['>Released</text>','>Today</text>','>Scheduled</text>']) assert.ok(drawn.includes(key),key);
  assert.ok(!drawn.includes('received')&&!drawn.includes('earned'),'what the schedule gave is not what holders got');
  // The exact amounts without pointing: a table that opens, by touch and by the keyboard.
  assert.ok(drawn.includes('<details class="reward-exact"><summary>Exact amounts</summary><div class="reward-days" role="table" aria-label="Rental rewards by day">'));
  // Fifteen days, and under today its two parts: all a bar says when pointed at is there in words.
  assert.equal(drawn.split('role="row"').length-1,17);
  for (const row of ['<span role="cell">18 Dec</span><strong role="cell">3 <small class="unit">TRX</small></strong>',
    '<span role="cell">Today, 25 Dec</span><strong role="cell">15.000007 <small class="unit">TRX</small></strong></div><div role="row"><span role="cell">· released</span><strong role="cell">2.5 <small class="unit">TRX</small></strong></div>'+
      '<div role="row"><span role="cell">· to come</span><strong role="cell">12.500007 <small class="unit">TRX</small></strong></div><div role="row"><span role="cell">26 Dec</span>',
    '<span role="cell">1 Jan</span><strong role="cell">0 <small class="unit">TRX</small></strong>']) assert.ok(drawn.includes(row),row);
  // What is scheduled after the seven days ahead is one line, with what is beyond the dates told.
  assert.ok(drawn.includes('<p class="small muted">Later: 4 TRX</p>'));
  assert.ok(rewardSchedule({schedule:{...whole,later_sun:'170000000'}}).includes('<p class="small muted">Later: 174 TRX</p>'));
  assert.ok(!rewardSchedule({schedule:{...whole,dates:dates.map((d,i)=>i===9?{...d,amount_sun:'0'}:d)}}).includes('Later:'));

  // The dates are looked up by their own time, never by their place: at 23:59 the schedule's
  // first date is tomorrow already, and today is all given.
  const late=rewardSchedule({schedule:{dates:dates.map(d=>({...d,date_ms:d.date_ms+day,distribute_at_ms:d.date_ms+day})),later_sun:'0',today_ms:today,released}});
  assert.ok(late.includes('<title>Today, 25 Dec: 2.5 TRX — 2.5 released, 0 to come</title>')&&late.includes('<title>26 Dec: 12.500007 TRX scheduled</title>')&&late.includes('<title>1 Jan: 0 TRX scheduled</title>'));
  assert.ok(late.includes('<p class="small muted">Later: 4 TRX</p>'),'the date now eight days ahead is later');
  // A period longer than a day: a date no period ends on has nothing.
  const sparse=rewardSchedule({schedule:{dates:[dates[1],{...dates[3],amount_sun:'7000000'}],later_sun:'0',today_ms:today,released}});
  assert.ok(sparse.includes('<title>27 Dec: 0 TRX scheduled</title>')&&sparse.includes('<title>28 Dec: 7 TRX scheduled</title>'));

  // Nothing in all fifteen days is the same chart, of zeros: fifteen days, Today, the exact
  // table, one zero line.
  const zeros=dates.map(d=>({...d,amount_sun:'0'}));
  const none=rewardSchedule({schedule:{dates:zeros,later_sun:'0',today_ms:today,released:[]}});
  assert.ok(!none.includes('Nothing was released')&&none.includes('<svg')&&none.includes('>Today</text>'));
  assert.ok(none.split('<g>').length-1===15&&none.split('role="row"').length-1===17&&none.split('class="chart-grid"').length-1===1);
  assert.ok(none.includes('<title>18 Dec: 0 TRX released</title>')&&none.includes('<title>Today, 25 Dec: 0 TRX — 0 released, 0 to come</title>')&&none.includes('<title>1 Jan: 0 TRX scheduled</title>'));
  // A schedule not told, damaged, or without the day it is told on, is no chart of zeros.
  for (const unknown of [undefined,null,{},{schedule:null},{schedule:{...whole,dates:[]}},{schedule:{...whole,later_sun:'x'}},{schedule:{...whole,dates:[{...dates[0],amount_sun:'1.5'}]}},{schedule:{...whole,dates:[{...dates[0],date_ms:'x'}]}},
    {schedule:{dates,later_sun:'0',released}},{schedule:{dates,later_sun:'0',today_ms:today}},{schedule:{...whole,released:null}},{schedule:{...whole,released:{dates:[]}}},{schedule:{...whole,released:[{date_ms:today,amount_sun:'x'}]}},{schedule:{...whole,today_ms:today+1}},{schedule:{...whole,today_ms:'x'}},{schedule:{...whole,dates:[{...dates[0],date_ms:today-day}]}}])
    assert.equal(rewardSchedule(unknown),'',JSON.stringify(unknown));
  assert.ok(!renderApp(state()).includes('Rental rewards by day'));
  // A guest sees the same card.
  assert.ok(renderApp({...withSchedule(whole),owner:null}).includes('class="release-chart reward-chart"'));
  // Past, today and what is to come have a colour each; the chart is whole on a narrow screen, with
  // today in the middle of it; the table keeps to its column's own width.
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  for (const rule of ['.reward-past{fill:#8ebd9b}','.reward-today{fill:#5b8fd9}','.reward-future{fill:#e9a04e}','.reward-days{columns:2 220px;']) assert.ok(css.includes(rule),rule);
  assert.ok(!/@media[^{]*\{[^}]*\.reward-days/.test(css)&&/@media\(max-width:580px\)\{[^@]*\.reward-chart\{width:100%;margin-left:0\}/.test(css));
});

test('over the rewards stands the yield of the same days: what it was, and broken on, what is expected',()=>{
  const day=86400000,today=Date.UTC(2026,11,25);
  const schedule={dates:[{date_ms:today,distribute_at_ms:today,amount_sun:'1000000'}],later_sun:'0',today_ms:today,released:[]};
  const of=(n,percent,growth='1.00',rental='2.00')=>({date_ms:today+n*day,percent,growth_percent:growth,rental_percent:rental});
  const draw=yields=>rewardSchedule({schedule},yields),count=(html,mark)=>html.split(mark).length-1;
  const chart=draw([of(-2,'4.00'),of(-1,'-2.00'),of(0,'6.00'),of(1,'1084.16','0.50','1083.66'),of(2,'3.00')]);
  // One line to today, one broken from today on, meeting on it; a point a day.
  const linesOf=html=>[...html.matchAll(/<polyline class="chart-line([^"]*)" points="([^"]*)"/g)].map(m=>[m[1],m[2].split(' ').map(p=>p.split(',').map(Number))]).filter(([kind])=>kind!==' chart-halo');
  const lines=linesOf(chart);
  assert.deepEqual(lines.map(([kind,points])=>[kind,points.length]),[['',3],[' chart-expected',3]]);
  assert.deepEqual(lines[0][1][2],lines[1][1][0]);
  assert.deepEqual([count(chart,'<circle class="chart-dot"'),count(chart,'<circle class="chart-dot chart-expected"')],[3,2]);
  // The higher stands higher, each over the middle of the bar of its own day, drawn after the bars.
  const [before,yesterday,now]=lines[0][1];
  assert.ok(yesterday[1]>before[1]&&before[1]>now[1]);
  const bars=[...chart.matchAll(/<rect class="chart-bar reward-[a-z]+" tabindex="0" x="([^"]+)" y="([^"]+)" width="([^"]+)"/g)].map(m=>m.slice(1).map(Number));
  assert.ok(Math.abs(bars[7][0]+bars[7][2]/2-now[0])<1e-9&&Math.abs(bars[5][0]+bars[5][2]/2-before[0])<1e-9);
  assert.ok(chart.lastIndexOf('<rect class="chart-bar reward-future" tabindex="0"')<chart.indexOf('<polyline'));
  // Two axes with one zero, their lines the same: the rewards on the left, the yield on the right to
  // a round number, and under zero to one too, left out where it would run into the zero's.
  const axes=html=>['end','start'].map(side=>[...html.matchAll(new RegExp('<text class="chart-axis" x="[^"]*" y="([^"]*)" text-anchor="'+side+'">([^<]*)<','g'))].map(m=>[m[2],Number(m[1])]));
  const [ofRewards,ofYield]=axes(chart);
  assert.deepEqual([ofRewards.map(([n])=>n),ofYield.map(([n])=>n)],[['0','0.5','1'],['0%','1K%','2K%']]);
  assert.deepEqual(ofRewards.map(([,y])=>y),ofYield.map(([,y])=>y));
  const ends=(...values)=>axes(draw(values.map((value,i)=>of(i-values.length+1,value))))[1].map(([n])=>n);
  assert.deepEqual(ends('86.67'),['0%','50%','100%']);
  assert.deepEqual(ends('2.40'),['0%','1.5%','3%']);
  assert.deepEqual(ends('-2.00','2.00'),['0%','1%','2%','-2%']);
  assert.deepEqual(ends('-25000.00'),['0%','10K%','20K%','-30K%']);
  for (const mark of ['>APY</text>','>APY expected</text>']) assert.ok(chart.includes(mark),mark);
  // A point stands by the right axis: 100 % at its top, where the tallest bar ends.
  const full=draw([of(0,'100.00')]),[,[point]]=full.match(/<circle class="chart-dot" cx="[^"]*" cy="([^"]*)"/).slice(0,2).map((m,i)=>i?[Number(m)]:m);
  assert.ok(Math.abs(point-Number(full.match(/reward-today" tabindex="0" x="[^"]+" y="([^"]+)"/)[1]))<1e-9);
  // Below zero there is room: the point under the foot of the bars, inside the chart.
  const deep=draw([of(-1,'-1000.00'),of(0,'5.00')]),depth=linesOf(deep)[0][1];
  assert.ok(depth[0][1]>axes(deep)[1][0][1]&&depth[0][1]<=246-34);
  // The days are named so that the names do not touch: every third beside the second axis.
  const named=html=>[...html.matchAll(/text-anchor="middle"[^>]*>([^<]*)</g)].map(m=>m[1]);
  assert.deepEqual(named(chart),['19 Dec','22 Dec','Today','28 Dec','31 Dec']);
  assert.equal(named(draw([])).length,8-1);
  // Each day says its yield and its two parts, a day ahead that it is expected; the table says it too.
  for (const said of ['<title>23 Dec: 0 TRX released; 4.00% APY — 1.00% growth of TEP, 2.00% rentals</title>','<title>26 Dec: 0 TRX scheduled; 1,084.16% APY expected — 0.50% growth of TEP, 1,083.66% rentals</title>',
    '<span role="cell">23 Dec</span><strong role="cell">0 <small class="unit">TRX</small></strong><span role="cell">4.00% APY</span>']) assert.ok(chart.includes(said),said);
  assert.ok(chart.includes('; over them the APY of each day'));
  // A day not told has no point; none told is the chart of the rewards as it was.
  assert.ok(chart.includes('<title>22 Dec: 0 TRX released</title>')&&!chart.includes('undefined'));
  const alone=draw([of(0,'0.00')]);
  assert.equal(count(alone,'<polyline'),0);assert.equal(count(alone,'<circle'),1);assert.deepEqual(ends('0.00'),['0%','0.5%','1%']);
  const none=draw([]);
  assert.ok(!none.includes('APY')&&none.includes('viewBox="0 0 440 200"')&&chart.includes('viewBox="0 0 440 246"'));
});

test('the dashboard\'s word of what the schedule gave is taken whole or refused',()=>{
  const day=86400000,today=20000*day;
  const dates=[{date_ms:today,distribute_at_ms:today+day-1,amount_sun:'10'}];
  const full={...SAID,network_id:network,pool,head:{number:100,time:1794828000000},solid:{number:80,time:1794827940000},open_orders:0,
    energy:{available_energy:'1',delegated_energy_estimate:'1',total_energy_estimate:'2',total_energy_limit:'180000000000',total_energy_weight:'12000000000'},
    tep:{total_supply:'1',total_assets_sun:'1',accounted_liquid_sun:'1',non_liquid_sun:'0',total_reserved_sun:'0',ready_liabilities_sun:'0',
      nav:{numerator_sun:'1',denominator_units:'1',one_tep_units:'1',one_tep_sun:'1'},apy:{status:'insufficient_history',percent:null},apy_days:[]},
    release_schedule:{points:[],expired_pending_release_sun:'0'}};
  const board=patch=>({...full,rewards:{contract,period_seconds:300,snapshot_time_ms:null,accrued_all_sun:'0',taken_all_sun:'0',unshared_sun:'10',scheduled_sun:'10',
    reward_holders_permille:'300',source_available:true,
    schedule:{dates,later_sun:'0',today_ms:today,released:[{date_ms:today-7*day,amount_sun:'5'},{date_ms:today,amount_sun:'7'}],...patch}}});
  const config={network_id:network,pool};
  checkDashboard(board(),config);
  checkDashboard(board({released:[]}),config);
  for (const bad of [{today_ms:today+1},{today_ms:'x'},{today_ms:null},{today_ms:undefined},{released:null},{released:undefined},{released:'x'},{released:{dates:[]}},{released:[null]},
    {released:[{date_ms:today-8*day,amount_sun:'5'}]},{released:[{date_ms:today+day,amount_sun:'5'}]},{released:[{date_ms:today,amount_sun:'0'}]},{released:[{date_ms:today,amount_sun:'1.5'}]},
    {released:[{date_ms:today-day+1,amount_sun:'5'}]},{released:[{date_ms:today,amount_sun:'5'},{date_ms:today-day,amount_sun:'5'}]},{released:[{date_ms:today,amount_sun:'5'},{date_ms:today,amount_sun:'5'}]}])
    assert.throws(()=>checkDashboard(board(bad),config),JSON.stringify(bad));
});

test('a claim is a type of its own among the operations, on the stake tab too',()=>{
  assert.ok(OP_TYPES.some(([id,label])=>id==='rewards'&&label==='Rewards claim'));
  assert.deepEqual(OP_LISTS.stake.types,['mint','redeem','rewards']);
  assert.deepEqual(OP_LISTS.stakeDone.types,['mint','redeem','rewards']);
  assert.equal(describeOperation({type:'rewards',summary:{assets_sun:'99999999'}}),'+99.999999 TRX of rewards');
  assert.equal(describeOperation({type:'service',summary:{kind:'set_excluded'}}),'Rewards exclusion');
});

const A='41'+'aa'.repeat(20),B='41'+'bb'.repeat(20);
const admin=(patch={})=>({schema:1,contract,epoch:'1',operator:'41'+'55'.repeat(20),statement_key:'41'+'88'.repeat(20),period_seconds:300,snapshot_time_ms:1794867000000,
  snapshot:{number:20,hash:'aa'.repeat(32),time:1794867000000},income_sun:'1000000000',paid_sun:'900000000',funded_sun:'100000000',accrued_all_sun:'700000000',taken_all_sun:'250000000',unshared_sun:'300000000',
  reward_holders_permille:'300',excluded:[A],
  holders:[{address:B,accrued_sun:'400000000',taken_sun:'150000000',available_sun:'250000000',excluded:false},{address:A,accrued_sun:'300000000',taken_sun:'100000000',available_sun:'200000000',excluded:true}],
  more:false,next_after:null,source_available:true,...patch});
function forms() { return {'operator-vote':{votes:[{sr:'',count:''}],fee:'30'},'operator-claim-stake':{fee:'30'},'operator-settings':{},'operator-exclusion':{account:''}}; }
function page(patch={}) {
  return {owner:OWNER,isAdmin:true,route:'operator',operatorTab:'rewards',operator:panel(),operatorRewards:admin(),config:{...CONFIG},forms:forms(),operatorIntents:[],...patch};
}

test('Rewards is a tab of the operator page: the totals, the excluded with Remove, the holders with Exclude',()=>{
  const html=renderOperatorPage(page());
  assert.match(html,/data-tab="rewards" class="active">Rewards/);
  for(const row of ['<span>Part of every payment</span><strong>30%</strong>','<span>Counted every</span><strong>5 min</strong>',
    '<span>Came in</span><strong>1,000 TRX</strong>','<span>Counted to holders</span><strong>700 TRX</strong>','<span>Claimed</span><strong>250 TRX</strong>','<span>Not yet counted</span><strong>300 TRX</strong>'])
    assert.ok(html.includes(row),row);
  // What rentals paid for the time they still run is a part of what is not yet counted, on a row of its own where the operator tells it.
  assert.ok(!html.includes('scheduled rental rewards'));
  const spread=renderOperatorPage(page({operatorRewards:admin({income_sun:'1500000000',unshared_sun:'800000000',scheduled_sun:'500000000'})}));
  for(const row of ['<span>Came in</span><strong>1,500 TRX</strong>','<span>Not yet counted</span><strong>800 TRX</strong>','<span>Of which, scheduled rental rewards</span><strong>500 TRX</strong>'])
    assert.ok(spread.includes(row),row);
  assert.throws(()=>checkOperatorRewards(admin({scheduled_sun:'1.5'})),/incomplete data/);
  // An excluded address can be taken back; a holder that is not excluded can be excluded; the form adds any address.
  assert.ok(html.includes('data-action="exclusion" data-account="'+A+'" data-excluded="false">Remove</button>'));
  assert.ok(html.includes('data-action="exclusion" data-account="'+B+'" data-excluded="true">Exclude</button>'));
  assert.equal(html.split('data-excluded="true"').length,2);
  // In its own row of the holders too an excluded address is taken back.
  assert.ok(html.includes('data-action="exclusion" data-account="'+A+'" data-excluded="false">Include</button></td></tr>'));
  assert.equal(html.split('data-account="'+A+'" data-excluded="false"').length,3);
  assert.ok(html.includes('<form data-form="operator-exclusion">')&&html.includes('<button type="submit" class="button primary">Exclude</button>'));
  assert.ok(html.includes('<td>400 TRX</td><td>150 TRX</td><td>250 TRX</td>'));
  // No hex address is shown.
  assert.ok(!html.includes('<code>41'));
  // While something is sent nothing can be asked.
  assert.equal(renderOperatorPage(page({busy:'x'})).split(' disabled>').length,5);
  // A pool without a rewards contract says so; before the answer, a note.
  assert.match(operatorRewardsView(page({operatorRewards:admin({contract:null,excluded:[],holders:[]})})),/No rewards contract/);
  assert.match(operatorRewardsView(page({operatorRewards:null})),/Loading the rewards/);
  const blind=operatorRewardsView(page({operatorRewards:admin({income_sun:null,accrued_all_sun:null,taken_all_sun:null,unshared_sun:null,excluded:[],holders:[],source_available:false})}));
  assert.ok(blind.includes('The numbers are unavailable right now.')&&blind.includes('<span>Came in</span><strong>—</strong>')&&!blind.includes('NaN'));
  checkOperatorRewards(admin());
  for(const bad of [{schema:2},{excluded:['x']},{holders:[{address:B,accrued_sun:'1.5',taken_sun:'0',available_sun:'0'}]},{income_sun:'-1'},{source_available:undefined},{contract:'T'}])
    assert.throws(()=>checkOperatorRewards(admin(bad)),JSON.stringify(bad));
});

function fixture() {
  const state=page();
  const data=new Map(),l=new IntentLedger({getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)});l.setScope(CONFIG);
  const calls=[],toasts=[],sign=authorizing(l);let ids=0,answer=null,now=admin,signed=0;
  // The page is under a session of the administrator; the wallet's proof names the action's
  // nonce; the operator answers with the job it made, as it leaves it at admission.
  const api={chosen:{owner:OWNER,tag:'ab'.repeat(8)},rpc:async(method,params,options)=>{calls.push({method,params,options});
    if(method==='get_operator_rewards')return now();
    return answer?answer(params,options):{operation_id:options.id,request_id:options.id,status:'prepared',txid:null,indexed:false,solid:false};}};
  const wallet={matches:o=>o===state.owner,verifyNetwork:async()=>{}};
  const hex=text=>{if(/^41[0-9a-f]{40}$/.test(text))return text;throw new Error('Invalid recipient address.');};
  const deps={state,api,wallet,ledger:l,authorizeAction:(...asked)=>{signed++;return sign(...asked);},working:(_label,work)=>work(),
    requireWallet:async()=>{},getEpoch:()=>0,newIntent:(kind,summary,id)=>l.save({id,owner:state.owner,kind,summary,stage:'prepared',status:'prepared_only'}),
    requestId:()=>('exclusion-fixture-'+(++ids)),canonicalAddress:hex,refresh:async()=>{},render:()=>{},toast:(text,type)=>toasts.push({text,type})};
  return {state,l,calls,toasts,actions:createOperatorExclusionActions(deps),answerWith:f=>answer=f,rewardsAre:f=>now=f,signed:()=>signed};
}
const sent=f=>f.calls.filter(call=>call.method===EXCLUSION_METHOD);

test('the administrator reviews an exclusion, signs once, and exactly that address is sent',async()=>{
  assert.ok(WEB_ACTION_METHODS.has(EXCLUSION_METHOD));
  assert.deepEqual(exclusionTerms(' '+B+' ',true,x=>x),{account:B,excluded:true});
  assert.throws(()=>exclusionTerms('',true,x=>x),/Enter the address/);
  assert.throws(()=>exclusionTerms('T123',true,x=>x),/Invalid address/);
  const f=fixture();
  await f.actions.prepare(B,true);
  const confirmation=f.state.confirm;
  assert.equal(confirmation.kind,'operator-exclusion');
  assert.deepEqual(confirmation.terms,{account:B,excluded:true});
  assert.equal(confirmation.title,'Exclude from rewards');
  assert.equal(sent(f).length,0);
  await f.actions.confirm(confirmation);
  assert.equal(sent(f).length,1);
  assert.deepEqual(sent(f)[0].params,{account:B,excluded:true});
  assert.equal(sent(f)[0].options.id,confirmation.intentId);
  assert.equal(sent(f)[0].options.mutation,true);
  // The proof handed in is the one signed for this very request, kept with its row.
  assert.deepEqual(f.l.forOwner(OWNER)[0].actionRequest,{method:EXCLUSION_METHOD,id:confirmation.intentId,params:{account:B,excluded:true},authorization:sent(f)[0].options.authorization});
  assert.equal(f.state.confirm,null);
  assert.equal(f.l.unresolved(OWNER).length,0);
  assert.equal(f.toasts[0].type,'success');
  // Taking an address back is the same request with the other answer.
  const back=fixture();
  await back.actions.prepare(A,false);
  assert.deepEqual(back.state.confirm.terms,{account:A,excluded:false});
  assert.equal(back.state.confirm.title,'Return to rewards');
});

test('what is already so is not asked for, another administrator stops it, and a wrong answer is not success',async()=>{
  const f=fixture();
  await assert.rejects(f.actions.prepare(A,true),/already excluded/);
  await assert.rejects(f.actions.prepare(B,false),/is not excluded/);
  await assert.rejects(f.actions.prepare('nonsense',true),/Invalid/);
  assert.equal(f.state.confirm,undefined);
  await f.actions.prepare(B,true);const confirmation=f.state.confirm;
  f.state.config.pool='41'+'99'.repeat(20);
  await assert.rejects(f.actions.confirm(confirmation),/was not sent/);
  assert.equal(sent(f).length,0);
  const wrong=fixture();
  await wrong.actions.prepare(B,true);wrong.answerWith(()=>({operation_id:'other',request_id:'other',status:'queued'}));
  // An answer that names another request says nothing of this one, and the operator says
  // nothing clear of the signed action here: no refusal is proven, the row waits.
  await wrong.actions.confirm(wrong.state.confirm);
  assert.equal(sent(wrong).length,1);
  assert.equal(wrong.state.confirm,null);
  assert.equal(wrong.l.unresolved(OWNER).length,1);
  assert.equal(wrong.l.forOwner(OWNER)[0].status,'submission_unknown');
  assert.deepEqual(wrong.toasts.map(t=>t.type),['warning']);
});

test('who is excluded is read at the operator before the review and before the signature, not taken from what is shown',async()=>{
  const f=fixture();
  // Shown excluded, taken back since; and the other way round.
  f.rewardsAre(()=>admin({excluded:[B]}));
  await assert.rejects(f.actions.prepare(B,true),/already excluded/);
  assert.deepEqual(f.state.operatorRewards.excluded,[B],'the page shows what was read');
  await f.actions.prepare(A,true);
  f.rewardsAre(()=>admin({excluded:[A,B]}));
  for(let n=0;n<2;n++)await assert.rejects(f.actions.confirm(f.state.confirm),/already excluded/);
  assert.equal(sent(f).length,0);
  f.rewardsAre(()=>{throw new Error('not now');});
  await assert.rejects(f.actions.confirm(f.state.confirm),/not now/);
  assert.equal(sent(f).length,0);
});

// The operator's own answers: with the indexer silent the lists are empty, and that says
// nothing of who is excluded; with no contract nothing is asked, so nothing is unavailable.
const NOTHING={income_sun:null,accrued_all_sun:null,taken_all_sun:null,unshared_sun:null,excluded:[],holders:[]};
const UNKNOWN=[['the source',{...NOTHING,source_available:false},/unavailable right now/],['no contract',{...NOTHING,contract:null,source_available:true},/names no rewards contract/],
  ['no contract, no source',{...NOTHING,contract:null,source_available:false},/names no rewards contract/]];

test('a list of the excluded that is not there says nothing of an address: no review, no signature, nothing sent, either way and at either stage',async()=>{
  for(const [what,patch,reason] of UNKNOWN)for(const [account,excluded] of [[B,true],[A,false]]){
    const f=fixture(),said=what+(excluded?' exclude':' return'),refused=async work=>{
      const error=await work.then(()=>null,failed=>failed);
      assert.ok(error,said+': refused');assert.match(error.message,reason,said);assert.doesNotMatch(error.message,/already excluded|is not excluded/,said);
      assert.deepEqual([sent(f).length,f.signed()],[0,0],said);
    };
    f.rewardsAre(()=>admin(patch));
    await refused(f.actions.prepare(account,excluded));
    assert.equal(f.state.confirm,undefined,said+': no review');assert.equal(f.l.forOwner(OWNER).length,0,said+': and no request kept');
    // There again, the same request is reviewed; gone once more, it is not signed and the review stays.
    f.rewardsAre(admin);await f.actions.prepare(account,excluded);
    const review=f.state.confirm;assert.deepEqual(review.terms,{account,excluded},said);
    f.rewardsAre(()=>admin(patch));
    for(let n=0;n<2;n++)await refused(f.actions.confirm(review));
    assert.equal(f.state.confirm,review,said+': the review stays');
    f.rewardsAre(admin);await f.actions.confirm(review);
    assert.deepEqual([sent(f).length,f.signed()],[1,1],said+': signed when it is there');
    assert.deepEqual(sent(f)[0].params,{account,excluded},said);
  }
});

test('the panel does not call the lists empty when they are not there',()=>{
  const view=patch=>operatorRewardsView(page({operatorRewards:admin(patch)}));
  const blind=view({...NOTHING,source_available:false});
  assert.ok(!blind.includes('No address is excluded')&&!blind.includes('Nothing is counted to anyone yet'));
  assert.ok(blind.includes('The list is unavailable right now.')&&!blind.includes('<span class="count">0'));
  const none=view({excluded:[],holders:[]});
  assert.ok(none.includes('No address is excluded.')&&none.includes('Nothing is counted to anyone yet.')&&!none.includes('unavailable'));
  assert.equal(none.split('<span class="count">0</span>').length,3);
});

test('the rewards of the administrator are read only on their tab, and the signed request is kept exactly',async()=>{
  const calls=[],api={rpc:async(method,params)=>{calls.push([method,params]);return admin();}};
  const elsewhere=page({operatorTab:'overview',operatorRewards:null});
  assert.deepEqual(await refreshOperatorRewards({state:elsewhere,api,getEpoch:()=>0}),{skipped:true});
  assert.deepEqual(await refreshOperatorRewards({state:page({isAdmin:false}),api,getEpoch:()=>0}),{skipped:true});
  assert.equal(calls.length,0);
  const here=page({operatorRewards:null});
  assert.deepEqual(await refreshOperatorRewards({state:here,api,getEpoch:()=>0}),{updated:true});
  assert.deepEqual(calls,[['get_operator_rewards',{limit:200}]]);
  assert.deepEqual(here.operatorRewards.excluded,[A]);
  // An answer that cannot be read leaves what was shown.
  const kept=page();
  const broken={rpc:async()=>({schema:9})};
  const silent=console.error;console.error=()=>{};
  try{assert.deepEqual(await refreshOperatorRewards({state:kept,api:broken,getEpoch:()=>0}),{failed:true});}finally{console.error=silent;}
  assert.deepEqual(kept.operatorRewards.excluded,[A]);
  const data=new Map(),l=new IntentLedger({getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)});l.setScope(CONFIG);
  const id='web-operator-exclusion-1';
  const authorization={owner:OWNER,origin:'https://site.example',nonce:'action/'+'ab'.repeat(32),issued_at_ms:1000,expires_at_ms:61000,signature:'0x'+'11'.repeat(65),signature_scheme:'tip191_utf8_v1'};
  const actionRequest={method:EXCLUSION_METHOD,id,params:{account:B,excluded:true},authorization};
  l.save({id,owner:OWNER,kind:'operator_exclusion',summary:'Exclude from rewards',stage:'prepared',status:'prepared_only'});
  assert.deepEqual(l.update(id,{actionRequest}).actionRequest,actionRequest);
});
