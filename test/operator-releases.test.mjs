// The rentals that wait for an administrator to release them: what the card shows, what is
// ticked, and the one signed request. (What becomes of the request — refused, its answer
// lost — is with every other administrator's action in admin-submission.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiError,IntentLedger} from '../public/api.mjs';
import {checkOperatorReleases,refreshOperatorReleases,tickRelease,operatorReleasesView,RELEASE_METHOD} from '../public/operator-releases.mjs';
import {clearOperatorRole} from '../public/operator.mjs';
import {renderOperatorPage} from '../public/operator-view.mjs';
import {describeOperation} from '../public/operations.mjs';
import {tronAddress} from '../public/format.mjs';
import {OWNER,SR,CONFIG,dashboard} from './operator-fixture.mjs';
import * as pageOf from './page-fixture.mjs';
const RENTER='41'+'77'.repeat(20),key=n=>String(n).padStart(2,'0').repeat(32),ENDED=1798000000000;
const row=(n,more={})=>({rental:key(n),owner:RENTER,receiver:'41'+'88'.repeat(20),energy:'65000',stake_sun:'7000000000',ended_at_ms:ENDED+n,reason:'budget',fee_sun:'0',requested:false,...more});
const list=(rows,total=rows.length)=>({schema:1,total,rows});
function fixture(rows) {
  const state={owner:OWNER,isAdmin:true,route:'operator',operator:dashboard(),config:{...CONFIG},forms:{'operator-vote':{votes:[{sr:SR,count:'1'}],fee:'30'},'operator-claim-stake':{fee:'30'}},operatorIntents:[]};
  const f={state,rows,calls:[],refuse:null,epoch:0};
  f.deps={state,getEpoch:()=>f.epoch,api:{rpc:async(method,params)=>{ f.calls.push([method,params]);if(f.refuse)throw f.refuse;return structuredClone(list(f.rows)); }}};
  f.read=()=>refreshOperatorReleases(f.deps);
  f.ticks=()=>[...state.releaseTicks||[]];
  return f;
}
const button=html=>/<button type="button" class="button primary" data-action="release-rentals"[^>]*>[^<]*/.exec(html)?.[0].replace(/^.*release-rentals"/,'')??null;

test('without a rental that waits there is no card, read or not',async()=>{
  const f=fixture([]);
  assert.equal(operatorReleasesView(f.state),'');
  assert.deepEqual(await f.read(),{updated:true});
  assert.deepEqual(f.calls,[['get_operator_releases',{}]]);
  assert.equal(operatorReleasesView(f.state),'');
  assert.ok(!renderOperatorPage(f.state).includes('Rentals to release'));
});

test('each rental is told with its renter, Energy, end and why, above the exit requests; one asked for has no tick',async()=>{
  const why={budget:'The amount held was not enough',failed:'The transaction failed',not_included:'The transaction got into no block',refused:'The signer refused',not_prepared:'The transaction could not be prepared'};
  const f=fixture([...Object.keys(why).map((reason,i)=>row(i+1,{reason})),row(9,{requested:true})]);
  await f.read();
  const html=operatorReleasesView(f.state),page=renderOperatorPage(f.state);
  assert.ok(page.includes(html)&&page.indexOf('<h2>Rentals to release</h2>')<page.indexOf('<h2>Exit requests</h2>'));
  assert.ok(html.includes('<h2>Rentals to release</h2>')&&html.includes('<span class="count">6</span>'));
  for(const text of Object.values(why))assert.ok(html.includes('<td>'+text+'</td>'),text);
  assert.ok(html.includes('data-value="'+key(1)+'"')&&html.includes('data-value="'+tronAddress(RENTER)+'"')&&html.includes('<td>65,000</td>'));
  // A tick for each that waits and one for all; the one asked for says so.
  assert.equal(html.match(/type="checkbox"/g).length,6);
  assert.ok(!html.includes('data-release="'+key(9)+'"')&&html.includes('Releasing'));
  assert.equal(button(html),' disabled>Release');
  assert.ok(!html.includes('are shown'));
  assert.match(operatorReleasesView({...f.state,operatorReleases:list([row(1)],140)}),/count">140<.*The first 1 rentals are shown/);
  // All of them asked for: nothing to tick or press.
  const asked=operatorReleasesView({...f.state,operatorReleases:list([row(9,{requested:true})])});
  assert.ok(!asked.includes('checkbox')&&button(asked)===null);
  // While something is being sent nothing is ticked or pressed.
  assert.equal(operatorReleasesView({...f.state,busy:'x'}).match(/ disabled>/g).length,7);
});

test('rentals are ticked one by one or all, and a tick stays over a refresh while its rental waits',async()=>{
  const f=fixture([row(1),row(2),row(3),row(4,{requested:true})]);await f.read();
  tickRelease(f.state,key(2),true);tickRelease(f.state,key(4),true);tickRelease(f.state,key(8),true);
  assert.deepEqual(f.ticks(),[key(2)]);
  assert.equal(button(operatorReleasesView(f.state)),'>Release 1');
  tickRelease(f.state,'all',true);
  assert.deepEqual(f.ticks().sort(),[key(1),key(2),key(3)]);
  let html=operatorReleasesView(f.state);
  assert.equal(button(html),'>Release 3');assert.equal(html.match(/ checked/g).length,4);
  // One gone, one asked for by another administrator, one come.
  f.rows=[row(2,{requested:true}),row(3),row(5)];await f.read();
  assert.deepEqual(f.ticks(),[key(3)]);
  html=operatorReleasesView(f.state);
  assert.equal(html.match(/ checked/g).length,1);assert.equal(button(html),'>Release 1');
  // Gone and come back: it is not ticked by itself.
  f.rows=[row(3),row(2)];await f.read();assert.deepEqual(f.ticks(),[key(3)]);
  tickRelease(f.state,key(3),false);assert.deepEqual(f.ticks(),[]);
  tickRelease(f.state,'all',true);tickRelease(f.state,'all',false);assert.deepEqual(f.ticks(),[]);
  // With the role go the list and the ticks.
  tickRelease(f.state,'all',true);clearOperatorRole(f.state);
  assert.deepEqual([f.state.operatorReleases,f.ticks()],[null,[]]);
  tickRelease(f.state,key(3),true);assert.deepEqual(f.ticks(),[]);
});

test('the list is read on the tab that shows it alone; what fails leaves what was shown, and nothing of another role is taken',async()=>{
  const f=fixture([row(1)]);
  for(const other of [{route:'energy'},{operatorTab:'users'},{isAdmin:false}])assert.deepEqual(await refreshOperatorReleases({...f.deps,state:{...f.state,...other}}),{skipped:true});
  assert.equal(f.calls.length,0);
  await f.read();tickRelease(f.state,key(1),true);
  const said=console.error;console.error=()=>{};
  try{
    f.refuse=new ApiError('away',{status:503});assert.deepEqual(await f.read(),{failed:true});
    f.refuse=null;f.rows=[row(1,{reason:'other'})];assert.deepEqual(await f.read(),{failed:true});
  }finally{console.error=said;}
  assert.deepEqual([f.state.operatorReleases.rows.length,f.ticks()],[1,[key(1)]]);
  // Answered, or refused, after the role changed.
  for(const refuse of [null,new ApiError('no',{status:403})]){
    f.rows=[row(2)];f.refuse=refuse;const reading=f.read();f.epoch++;
    assert.deepEqual(await reading,{discarded:true});
    assert.deepEqual([f.state.isAdmin,f.state.operatorReleases.rows[0].rental],[true,key(1)]);
  }
  assert.deepEqual(await f.read(),{revoked:true});
  assert.deepEqual([f.state.isAdmin,f.state.operatorReleases],[false,null]);
});

test('a list is taken whole or not at all',()=>{
  const good=list([row(1),row(2,{requested:true,fee_sun:'1200000'})],7);
  assert.equal(checkOperatorReleases(good),good);
  assert.ok(checkOperatorReleases(list(Array.from({length:100},(_,i)=>row(i,{rental:i.toString(16).padStart(64,'0')})),500)));
  for(const bad of [null,{...good,schema:2},{...good,rows:null},{...good,total:1},{...good,total:'7'},list([row(1),row(1)]),
    list(Array.from({length:101},(_,i)=>row(i,{rental:i.toString(16).padStart(64,'0')}))),
    ...[{rental:'ab'},{rental:key(1).slice(1)+'A'},{owner:'x'},{receiver:null},{energy:65000},{stake_sun:'01'},{fee_sun:null},{ended_at_ms:0},{ended_at_ms:'1'},{reason:'other'},{reason:'toString'},{requested:1}].map(more=>list([row(1,more)]))])
    assert.throws(()=>checkOperatorReleases(bad),/incomplete data of the rentals/);
});

test('the signed request is kept exactly, and its transaction is told as an administrator\'s',()=>{
  const data=new Map(),l=new IntentLedger({getItem:name=>data.get(name),setItem:(name,value)=>data.set(name,value)});l.setScope(CONFIG);
  const id='web-operator-release-1',authorization={owner:OWNER,origin:'https://site.example',nonce:'action/'+'ab'.repeat(32),issued_at_ms:1000,expires_at_ms:61000,signature:'0x'+'11'.repeat(65),signature_scheme:'tip191_utf8_v1'};
  const actionRequest={method:RELEASE_METHOD,id,params:{rentals:[key(1)]},authorization};
  l.save({id,owner:OWNER,kind:'operator_release',summary:'Release rentals',stage:'prepared',status:'prepared_only'});
  assert.deepEqual(l.update(id,{actionRequest}).actionRequest,actionRequest);
  assert.match(describeOperation({type:'service',summary:{kind:'end_leases',leases:2,reason:'manual_release'}}),/by an administrator/);
});

/// The page itself, open on the operator's Overview.
async function page(t,rows,answers={}) {
  const board=()=>({...dashboard(),owner:pageOf.OWNER,network_id:pageOf.NET,pool:pageOf.POOL});
  const p=await pageOf.openPage({hash:'#/operator',admin:true,answers:{get_operator_dashboard:board,get_operator_exits:()=>({schema:1,total:0,limit:20,next:null,rows:[]}),
    get_operator_releases:()=>list(p_.rows),[RELEASE_METHOD]:call=>{
      p_.rows=p_.rows.map(one=>call.params.rentals.includes(one.rental)?{...one,requested:true}:one);return {requested:call.params.rentals.length};
    },...answers}});
  t.after(()=>p.close());
  p.move(5000);await p.link();
  return p;
}
const p_={rows:[]};

test('on the page: ticked, reviewed, signed once and handed in — then the rentals are being released',async t=>{
  p_.rows=[row(1),row(2),row(3)];
  const p=await page(t);
  assert.ok(p.html.includes('Rentals to release'));
  await p.change({release:'all'},true);await p.change({release:key(2)},false);
  assert.equal(button(p.html),'>Release 2');
  await p.click('release-rentals');
  assert.equal(p.dialog(),'Release rentals');
  const dialog=p.html.slice(p.html.indexOf('role="dialog"'));
  for(const text of [pageOf.NET,'<span>Rentals</span><strong>2</strong>','<span>Paid by</span><strong>The operator’s wallet</strong>','ends the rentals in batches'])assert.ok(dialog.includes(text),text);
  assert.equal(p.signs.length,0);
  p.click('confirm-action');await pageOf.settle();
  assert.equal(p.signs.length,1);
  assert.ok(p.signs[0].what.includes(key(1))&&p.signs[0].what.includes(key(3))&&!p.signs[0].what.includes(key(2)));
  p.signs[0].resolve('0x'+'11'.repeat(65));await pageOf.settle();
  const sent=p.requests.filter(call=>call.method===RELEASE_METHOD);
  assert.deepEqual(sent.map(call=>[call.params,typeof call.authorization?.nonce]),[[{rentals:[key(1),key(3)]},'string']]);
  assert.equal(p.dialog(),null);assert.equal(p.toast(),'The request was accepted. The operator releases the rentals.');
  assert.equal(p.html.match(/>Releasing</g).length,2);
  assert.equal(button(p.html),' disabled>Release');
  assert.deepEqual(p.rows().map(one=>[one.kind,one.status]),[['operator_release','solid']]);
  // The topic that tells of the exit requests tells of these: with the last one gone the card goes.
  p_.rows=[];await p.told('operator');
  assert.ok(!p.html.includes('Rentals to release'));
});

test('on the page: what was ticked and is gone or asked for meanwhile is not asked again, before the review and before the signature',async t=>{
  p_.rows=[row(1),row(2)];
  const p=await page(t);
  await p.change({release:'all'},true);
  p_.rows=[row(1,{requested:true})];
  await p.click('release-rentals');
  assert.equal(p.dialog(),null);assert.equal(p.toast(),'The rentals ticked no longer wait to be released.');
  p_.rows=[row(1),row(2)];await p.told('operator');
  await p.change({release:'all'},true);await p.click('release-rentals');
  assert.equal(p.dialog(),'Release rentals');
  p_.rows=[];
  await p.click('confirm-action');
  assert.equal(p.signs.length,0);assert.equal(p.count(RELEASE_METHOD),0);
  assert.ok(p.html.includes('The rentals ticked no longer wait to be released.'));
});
