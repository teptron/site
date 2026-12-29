import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkOperatorWitnesses,loadOperatorWitnesses,operatorWitnessesView,showMoreWitnesses,chooseWitness,witnessesWanted,yearly,WITNESSES_PAGE} from '../public/operator-witnesses.mjs';
import {renderOperatorPage} from '../public/operator-view.mjs';
import {clearOperatorRole} from '../public/operator.mjs';
import {tronAddress} from '../public/format.mjs';
import {OWNER,CONFIG,dashboard} from './operator-fixture.mjs';

const sr=n=>'41'+n.toString(16).padStart(40,'0');
const row=(n,votes,patch={})=>({address:sr(n),url:'sr-'+n,vote_count:String(votes),is_active:n<=27,place:'paid',kept_percent:20,estimated_apr_bps:'386',...patch});
const list=(rows,patch={})=>({schema:1,read_at_ms:1797000600000,cycle_ends_at_ms:1797010000000,basis:'part_of_the_current_cycle',paid_places:127,producers:27,paid_votes:'1',total:rows.length,rows,...patch});
const many=count=>Array.from({length:count},(_,at)=>row(at+1,10000-at,at>=127?{place:'unpaid',kept_percent:null,estimated_apr_bps:null}:{}));
const state=patch=>({owner:OWNER,isAdmin:true,route:'operator',operatorTab:'overview',operator:dashboard(),operatorWitnesses:null,config:{...CONFIG},
  forms:{'operator-vote':{votes:[{sr:'',count:''}],fee:'30'}},operatorIntents:[],...patch});
const quiet=async run=>{const said=console.error;console.error=()=>{};try{return await run();}finally{console.error=said;}};

test('the list of the SRs is taken only whole and by votes',()=>{
  checkOperatorWitnesses(list([row(1,9),row(2,9),row(3,5,{place:'tied',estimated_apr_bps:null}),row(4,0,{place:'unpaid',kept_percent:null,estimated_apr_bps:null,url:null})]));
  checkOperatorWitnesses(list([row(1,9,{kept_percent:0,estimated_apr_bps:'420'}),row(2,8,{kept_percent:100,estimated_apr_bps:'0'}),row(3,7,{kept_percent:null,estimated_apr_bps:null})]));
  checkOperatorWitnesses(list([]));
  for(const data of [null,{...list([]),schema:2},list([row(1,9)],{total:2}),list([row(1,5),row(2,9)]),list([row(1,9),row(1,8)]),
    list([row(1,9,{address:'T-not-hex'})]),list([row(1,9,{vote_count:9})]),list([row(1,9,{vote_count:'09'})]),list([row(1,9,{is_active:null})]),
    list([row(1,9,{place:'first'})]),list([row(1,9,{kept_percent:101})]),list([row(1,9,{kept_percent:20.5})]),list([row(1,9,{kept_percent:'20'})]),
    list([row(1,9,{estimated_apr_bps:386})]),list([row(1,9,{kept_percent:null})]),list([row(1,9,{place:'unpaid'})]),list([row(1,9,{url:7})]),
    list([row(1,9)],{read_at_ms:'now'}),list([row(1,9)],{cycle_ends_at_ms:null})])
    assert.throws(()=>checkOperatorWitnesses(data),/incomplete data of the SRs/);
});

test('hundredths of a percent are shown as a percent',()=>{
  assert.deepEqual(['386','0','5','100','123456'].map(yearly),['3.86','0.00','0.05','1.00','1234.56']);
});

test('the SRs are read when asked for, not with the page, and only the last reading is shown',async()=>{
  const calls=[];
  const api={rpc:async(method,params)=>{calls.push([method,params]);return list(many(130));}};
  // Showing the page asks nothing by itself; it says the list is on its way.
  const here=state();
  let html=renderOperatorPage(here);
  assert.ok(html.includes('Reading the SRs')&&!html.includes('data-action="witnesses-load"'));
  assert.equal(calls.length,0);
  // Elsewhere, or for one who is no administrator, nothing is asked.
  assert.deepEqual(await loadOperatorWitnesses({state:state({route:'pool'}),api,getEpoch:()=>0}),{skipped:true});
  assert.deepEqual(await loadOperatorWitnesses({state:state({isAdmin:false}),api,getEpoch:()=>0}),{skipped:true});
  assert.equal(calls.length,0);
  const reading=loadOperatorWitnesses({state:here,api,getEpoch:()=>0});
  assert.equal(here.operatorWitnessesLoading,true);
  assert.ok(operatorWitnessesView(here).includes('Reading the SRs'));
  assert.deepEqual(await reading,{updated:true});
  assert.deepEqual(calls,[['get_operator_witnesses',{}]]);
  assert.deepEqual([here.operatorWitnessesLoading,here.operatorWitnesses.rows.length,here.operatorWitnesses.shown],[false,130,WITNESSES_PAGE]);
  // Thirty at first, by votes; more by the button, without asking.
  html=operatorWitnessesView(here);
  assert.equal(html.match(/data-action="witness-choose"/g).length,30);
  assert.ok(html.includes('30 of 130 are shown.'));
  assert.ok(html.indexOf('sr-1<')<html.indexOf('sr-2<')&&!html.includes('sr-31<'));
  showMoreWitnesses(here);
  assert.equal(operatorWitnessesView(here).match(/data-action="witness-choose"/g).length,60);
  for(let i=0;i<5;i++)showMoreWitnesses(here);
  assert.equal(here.operatorWitnesses.shown,130);
  assert.ok(!operatorWitnessesView(here).includes('data-action="witnesses-more"'));
  assert.equal(calls.length,1);
  // Read anew: as many rows stay open.
  await loadOperatorWitnesses({state:here,api,getEpoch:()=>0});
  assert.equal(here.operatorWitnesses.shown,130);
  // Two readings, the first answering last: the second is shown.
  let release;const held=new Promise(resolve=>{release=resolve;});let asked=0;
  const slow={rpc:async()=>{if(asked++===0){await held;return list([row(1,1)]);}return list([row(2,2)]);}};
  const two=state();
  const first=loadOperatorWitnesses({state:two,api:slow,getEpoch:()=>0});
  assert.deepEqual(await loadOperatorWitnesses({state:two,api:slow,getEpoch:()=>0}),{updated:true});
  release();
  assert.deepEqual(await first,{discarded:true});
  assert.deepEqual([two.operatorWitnesses.rows[0].address,two.operatorWitnessesLoading],[sr(2),false]);
  // Another sign-in meanwhile.
  let epoch=0;
  const other=state();
  assert.deepEqual(await loadOperatorWitnesses({state:other,api:{rpc:async()=>{epoch=1;return list([row(1,1)]);}},getEpoch:()=>epoch}),{discarded:true});
  assert.equal(other.operatorWitnesses,null);
});

test('a failed reading says so and offers another; what was shown before stays',async()=>{
  const down={rpc:async()=>{throw new Error('down');}};
  const here=state();
  assert.deepEqual(await quiet(()=>loadOperatorWitnesses({state:here,api:down,getEpoch:()=>0})),{failed:true});
  let html=operatorWitnessesView(here);
  assert.ok(html.includes('The list of the SRs is unavailable')&&html.includes('Try again')&&html.includes('role="alert"'));
  assert.equal(here.operatorWitnessesLoading,false);
  const kept=state({operatorWitnesses:{...list([row(1,9)]),shown:30}});
  assert.deepEqual(await quiet(()=>loadOperatorWitnesses({state:kept,api:{rpc:async()=>({schema:1})},getEpoch:()=>0})),{failed:true});
  html=operatorWitnessesView(kept);
  assert.ok(html.includes('The SRs were not read anew')&&html.includes('sr-1<'));
  // Read at last: the mark goes.
  await loadOperatorWitnesses({state:kept,api:{rpc:async()=>list([row(2,9)])},getEpoch:()=>0});
  assert.ok(!operatorWitnessesView(kept).includes('not read anew'));
  // The role taken away: the list goes with the page.
  const refused=Object.assign(new Error('no'),{status:403});
  assert.deepEqual(await loadOperatorWitnesses({state:kept,api:{rpc:async()=>{throw refused;}},getEpoch:()=>0}),{revoked:true});
  assert.deepEqual([kept.isAdmin,kept.operatorWitnesses,kept.operatorWitnessesFailed],[false,null,false]);
  const gone=state({operatorWitnesses:{...list([row(1,9)]),shown:30},operatorWitnessesFailed:true,operatorWitnessesLoading:true});
  clearOperatorRole(gone);
  assert.deepEqual([gone.operatorWitnesses,gone.operatorWitnessesFailed,gone.operatorWitnessesLoading],[null,false,false]);
});

test('a row shows what the voters get and the year, or why there is none',()=>{
  const here=state({operatorWitnesses:{...list([
    row(1,900,{kept_percent:0,estimated_apr_bps:'420'}),row(2,800,{kept_percent:100,estimated_apr_bps:'0',url:'<b>bold</b>'}),
    row(3,700,{kept_percent:null,estimated_apr_bps:null}),row(4,600,{place:'tied',estimated_apr_bps:null}),
    row(5,500,{place:'unpaid',kept_percent:null,estimated_apr_bps:null,url:null,is_active:false}),row(6,400,{estimated_apr_bps:null})]),shown:30}});
  const html=operatorWitnessesView(here),rows=html.split('<tr>').slice(2);
  assert.ok(html.includes('<th>SR</th><th>Network votes</th><th>Voters get</th><th>A year, estimate</th>'));
  assert.ok(rows[0].includes('<td>100%</td><td>≈ 4.20%</td>')&&rows[0].includes('makes blocks'));
  assert.ok(rows[1].includes('<td>0%</td><td>≈ 0.00%</td>')&&rows[1].includes('&lt;b&gt;bold')&&!rows[1].includes('<b>bold'));
  assert.ok(rows[2].includes('Not read; refresh the list'));
  // A tie: the part it told is shown, the year is not, and why.
  assert.ok(rows[3].includes('<td>80%</td><td><span class="muted">—</span><small>Shares the last paid place: it may be paid or not</small>'));
  assert.ok(rows[4].includes('Not among the SRs whose voters are paid')&&!rows[4].includes('makes blocks'));
  assert.ok(rows[5].includes('<td>80%</td><td><span class="muted">—</span></td>'));
  assert.ok(html.includes('The estimate counts the votes and the part each SR keeps in the current cycle; an SR may declare another part for the next one'));
  // When the list was put together is not when the parts were asked.
  assert.ok(html.includes('The list was put together ')&&html.includes('may have been read up to five minutes before that, and Refresh does not ask it sooner'));
  assert.ok(!/Read \d/.test(html));
  // An SR without votes is never asked for its part: no refresh is offered
  // for it, tied or paid, and a tie whose part was not told shows none.
  const none=state({operatorWitnesses:{...list([row(1,5,{place:'tied',kept_percent:null,estimated_apr_bps:null}),
    row(2,0,{kept_percent:null,estimated_apr_bps:null}),row(3,0,{place:'tied',kept_percent:null,estimated_apr_bps:null})]),shown:30}});
  const bare=operatorWitnessesView(none).split('<tr>').slice(2);
  assert.ok(bare[0].includes('<td><span class="muted">—</span></td><td><span class="muted">—</span><small>Shares the last paid place'));
  for(const at of [1,2])assert.ok(bare[at].includes('No votes yet')&&!bare[at].includes('refresh'),String(at));
});

test('choosing an SR fills the form of the votes and leaves what is typed there',()=>{
  const here=state({operatorWitnesses:{...list([row(1,9),row(2,8),row(3,7)]),shown:30}});
  const votes=here.forms['operator-vote'].votes;
  assert.equal(chooseWitness(here,sr(2)),true);
  assert.deepEqual(votes,[{sr:tronAddress(sr(2)),count:''}]);
  votes[0].count='15';
  // The same once more: nothing; another: a new row.
  assert.equal(chooseWitness(here,sr(2)),false);
  assert.equal(chooseWitness(here,sr(1)),true);
  assert.deepEqual(votes,[{sr:tronAddress(sr(2)),count:'15'},{sr:tronAddress(sr(1)),count:''}]);
  // A row typed by hand stays; an empty one between is taken first.
  votes.splice(1,0,{sr:' ',count:'4'});
  votes[2].sr='T-typed-by-hand';
  assert.equal(chooseWitness(here,sr(3)),true);
  assert.deepEqual(votes.map(item=>item.sr),[tronAddress(sr(2)),tronAddress(sr(3)),'T-typed-by-hand']);
  assert.equal(votes[1].count,'4');
  // An address the list does not hold is not put anywhere.
  assert.equal(chooseWitness(here,sr(99)),false);
  // The row of a chosen SR says so and cannot be chosen again.
  const html=operatorWitnessesView(here);
  assert.equal(html.match(/In the form/g).length,2);
  // Thirty rows are the most.
  const full=state({operatorWitnesses:{...list([row(1,9)]),shown:30}});
  full.forms['operator-vote'].votes=Array.from({length:30},(_,at)=>({sr:'T'+at,count:'1'}));
  assert.equal(chooseWitness(full,sr(1)),false);
  assert.equal(full.forms['operator-vote'].votes.length,30);
});

test('the list is wanted once, where the form of the votes is shown',async()=>{
  assert.equal(witnessesWanted(state()),true);
  assert.equal(witnessesWanted(state({operatorTab:undefined})),true);
  for(const patch of [{isAdmin:false},{owner:null},{route:'pool'},{operatorTab:'service'},{operator:null},{operatorWitnessesLoading:true},{operatorWitnessesFailed:true}])
    assert.equal(witnessesWanted(state(patch)),false,JSON.stringify(patch));
  // Not while it is read, nor after; the form then has what to choose among.
  const here=state(),reading=loadOperatorWitnesses({state:here,api:{rpc:async()=>list([row(1,9)])},getEpoch:()=>0});
  assert.equal(witnessesWanted(here),false);
  await reading;
  assert.equal(witnessesWanted(here),false);
  assert.ok(renderOperatorPage(here).includes('<option value="'+tronAddress(sr(1))+'">'));
  // Failed: by the button alone.
  const down=state();
  await quiet(()=>loadOperatorWitnesses({state:down,api:{rpc:async()=>{throw new Error('down');}},getEpoch:()=>0}));
  assert.equal(witnessesWanted(down),false);
  assert.ok(renderOperatorPage(down).includes('Try again'));
  // An answer that came for another session is no list: wanted still.
  let epoch=0;const other=state();
  await loadOperatorWitnesses({state:other,api:{rpc:async()=>{epoch=1;return list([row(1,1)]);}},getEpoch:()=>epoch});
  assert.equal(witnessesWanted(other),true);
});

test('the page wires the card and its buttons',()=>{
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  for(const action of ['witnesses-load','witnesses-more','witness-choose'])assert.ok(app.includes("action==='"+action+"'"),action);
  const board=app.slice(app.indexOf('async function readBoard()'),app.indexOf('async function readTables()'));
  assert.ok(board.includes('if (witnessesWanted(state)) loadOperatorWitnesses('));
});
