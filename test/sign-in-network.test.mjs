import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderApp,networkWarningView} from '../public/views.mjs';
import {TronWallet,WalletNetworkError} from '../public/wallet.mjs';
import {walletNetwork,unverifiedWalletAllowed,ownGenesis,networkWarningText,networkNotice,createNetworkCheck} from '../public/sign-in-network.mjs';
import {composeSignIn} from '../public/signing.mjs';

const network='11'.repeat(32),other='ff'.repeat(32),pool='41'+'22'.repeat(20),owner='41'+'33'.repeat(20);
const stand={network_id:network,pool,network:'private',test_only:true};
const nile={network_id:network,pool,network:'nile',test_only:false};
const mainnet={network_id:network,pool,network:'mainnet',test_only:false};
// Every configuration that is not exactly the private test stand.
const strict=[nile,mainnet,null,{},{network_id:network,pool},{...stand,test_only:false},{...stand,test_only:'true'},{...stand,test_only:1},
  {network_id:network,pool,test_only:true},{...stand,network:'nile'},{...stand,network:'mainnet'},{...stand,network:'Private'},
  {...stand,network:['private']},{...stand,network_id:undefined},{...stand,network_id:'11'}];
/// A wallet as TronLink gives it, its node answering `block` (a function).
function walletOn(block,control={owner}) {
  const windowRef={addEventListener(){},tronLink:{request:async()=>({code:200})},
    tronWeb:{defaultAddress:{get base58(){return control.owner;}},address:{toHex:value=>value},fullNode:{host:'https://node.example/?key=secret-key'},
      trx:{getBlock:block,signMessageV2:async()=>{control.asked=(control.asked||0)+1;await control.onSign?.();return 'ab'.repeat(65);}}}};
  return new TronWallet({windowRef});
}
const mismatch=async()=>({blockID:other});
const unreachable=async()=>{throw new Error('Network Error');};
const own=id=>{const calls=[];return Object.assign(async()=>{calls.push(1);return id;},{calls});};

test('only the private test stand, said exactly, may go on without the wallet\'s network',()=>{
  assert.equal(unverifiedWalletAllowed(stand),true);
  for (const config of strict) assert.equal(unverifiedWalletAllowed(config),false,JSON.stringify(config));
});

test('a verified wallet is warned of nothing, and the site\'s own node is not asked',async()=>{
  for (const config of [stand,nile,mainnet]) {
    const readOwnGenesis=own(network);
    assert.equal(await walletNetwork({wallet:walletOn(async()=>({blockID:network})),config,readOwnGenesis}),null);
    assert.equal(readOwnGenesis.calls.length,0);
  }
});

test('on the private test stand both failures of the wallet\'s network go on under their own warning',async()=>{
  for (const [block,kind] of [[mismatch,'mismatch'],[unreachable,'unreachable']]) {
    const readOwnGenesis=own(network);
    assert.deepEqual(await walletNetwork({wallet:walletOn(block),config:stand,readOwnGenesis}),{kind});
    assert.equal(readOwnGenesis.calls.length,1);
  }
});

test('everywhere else both failures end the sign-in as before, the site\'s own node not asked',async()=>{
  for (const config of strict.filter(config=>config?.network_id)) for (const [block,code] of [[mismatch,'network_mismatch'],[unreachable,'node_read_failed']]) {
    const readOwnGenesis=own(network);
    await assert.rejects(walletNetwork({wallet:walletOn(block),config,readOwnGenesis}),error=>error instanceof WalletNetworkError&&error.code===code,JSON.stringify(config));
    assert.equal(readOwnGenesis.calls.length,0);
  }
});

test('the site\'s own node on another network, or not answering, ends the sign-in on the stand too',async()=>{
  for (const block of [mismatch,unreachable]) {
    await assert.rejects(walletNetwork({wallet:walletOn(block),config:stand,readOwnGenesis:own(other)}),/node is on another network/);
    await assert.rejects(walletNetwork({wallet:walletOn(block),config:stand,readOwnGenesis:async()=>{throw new Error('down');}}),/Could not confirm the network of this site/);
    await assert.rejects(walletNetwork({wallet:walletOn(block),config:stand,readOwnGenesis:async()=>undefined}),/node is on another network/);
  }
});

test('an account changed in the wallet ends the sign-in on the stand as anywhere — also while its node was read',async()=>{
  // Changed before the check.
  const control={owner};
  const wallet=walletOn(mismatch,control);
  await wallet.connect();control.owner='41'+'44'.repeat(20);
  const readOwnGenesis=own(network);
  await assert.rejects(walletNetwork({wallet,config:stand,readOwnGenesis}),/The account in TronLink changed/);
  assert.equal(readOwnGenesis.calls.length,0);
  // Changed while the wallet's node was read and refused: the page's own
  // check after the wait (wallet.matches) says so.
  const during={owner};
  const late=walletOn(async()=>{during.owner='41'+'55'.repeat(20);throw new Error('Network Error');},during);
  const current=await late.connect();
  assert.deepEqual(await walletNetwork({wallet:late,config:stand,readOwnGenesis:own(network)}),{kind:'unreachable'});
  assert.equal(late.matches(current.owner),false);
});

test('the site\'s own first block is asked at the page\'s origin and read strictly',async()=>{
  const asked=[];
  const fetchRef=answer=>async(url,options)=>{asked.push([url,options]);return answer;};
  assert.equal(await ownGenesis('https://loc.example',fetchRef({ok:true,json:async()=>({blockID:network.toUpperCase()})})),network);
  assert.equal(asked[0][0],'https://loc.example/node/wallet/getblockbynum');
  assert.deepEqual([asked[0][1].method,asked[0][1].body,asked[0][1].credentials],['POST','{"num":0}','omit']);
  await assert.rejects(ownGenesis('https://loc.example',fetchRef({ok:false,json:async()=>({blockID:network})})));
  for (const body of [{},{blockID:'11'},{blockID:null},null,{block_id:network}])
    await assert.rejects(ownGenesis('https://loc.example',fetchRef({ok:true,json:async()=>body})),JSON.stringify(body));
});

test('the sign-in text is the site\'s own whatever the wallet stands on',()=>{
  const signIn=composeSignIn({owner,network_id:network,pool,origin:'https://loc.example'},1795000000000);
  assert.ok(signIn.message.includes('https://loc.example')&&signIn.message.includes(network)&&signIn.message.includes(pool));
  assert.ok(!signIn.message.includes(other));
});

test('the warning tells a mismatch from a node that did not answer, names no node, and says what was checked and no more',()=>{
  const a=networkWarningText({kind:'mismatch'}),b=networkWarningText({kind:'unreachable'});
  assert.match(a.title,/Another network/);assert.match(b.title,/could not be checked/);
  for (const said of [a,b]) {
    assert.match(said.text,/test stand/);assert.match(said.text,/checked the stand's own node/);
    assert.match(said.text,/may show the balance and the fees of another network/);
    // Nothing is said to be checked of what is signed, nor a signature to be bound to a network.
    assert.doesNotMatch(said.text,/transaction|only on this|this stand alone|cannot be used|safe/i);
    assert.doesNotMatch(said.title+said.text,/https?:|secret-key|node\.example/);
  }
  assert.equal(networkWarningText(null),null);assert.equal(networkWarningView(null),'');
  // Before the signature is asked: the sign-in under way, no session yet.
  assert.match(renderApp(page({signingIn:true,networkWarning:{kind:'mismatch'}})),/network-warning[^>]*role="status"[\s\S]*Another network is selected in the wallet/);
  assert.match(renderApp(page({signingIn:true,networkWarning:{kind:'unreachable'},busy:'Confirm the sign-in in TronLink…'})),/The wallet&#39;s network could not be checked|The wallet's network could not be checked/);
  assert.doesNotMatch(renderApp(page({signingIn:true,networkWarning:null})),/network-warning/);
});
const page=extra=>({route:'energy',config:stand,dashboard:null,owner:null,portfolio:null,tep:null,active:null,busy:null,toast:null,error:null,pending:[],
  orderView:'market',tepView:'mint',forms:{rent:{},deposit:{},withdraw:{},mint:{},unmint:{},faucet:{}},...extra});

test('what is not a string is no network and no block; an answer by redirection is none',async()=>{
  assert.equal(unverifiedWalletAllowed({...stand,network_id:[network]}),false);
  assert.equal(unverifiedWalletAllowed({...stand,network_id:{toString:()=>network}}),false);
  const asked=[];
  const fetchRef=answer=>async(url,options)=>{asked.push(options);return answer;};
  for (const blockID of [[network],{toString:()=>network},1,true])
    await assert.rejects(ownGenesis('https://loc.example',fetchRef({ok:true,json:async()=>({blockID})})));
  assert.ok(asked.every(options=>options.redirect==='error'));
  await assert.rejects(ownGenesis('https://loc.example',fetchRef({ok:true,redirected:true,json:async()=>({blockID:network})})));
  await assert.rejects(ownGenesis('https://loc.example',fetchRef({ok:1,json:async()=>({blockID:network})})));
  // A fetch that refuses the redirection throws: the sign-in ends.
  const refused=async()=>{throw new TypeError('redirect');};
  await assert.rejects(walletNetwork({wallet:walletOn(mismatch),config:stand,readOwnGenesis:()=>ownGenesis('https://loc.example',refused)}),/Could not confirm the network of this site/);
  await assert.rejects(walletNetwork({wallet:walletOn(unreachable),config:stand,readOwnGenesis:()=>ownGenesis('https://loc.example',fetchRef({ok:true,json:async()=>({blockID:[network]})}))}),/Could not confirm the network of this site/);
  await assert.rejects(walletNetwork({wallet:walletOn(mismatch),config:{...stand,network_id:[network]},readOwnGenesis:own(network)}),error=>error instanceof WalletNetworkError);
});

test('a session taken up without a check is told so in neutral words, on the private test stand alone',()=>{
  // Restored at a reload, or another account of the wallet: nothing looked at.
  assert.deepEqual(networkNotice(page({owner})),{kind:'unchecked'});
  const said=networkWarningText({kind:'unchecked'});
  assert.match(said.title,/not checked yet/);
  assert.doesNotMatch(said.title+said.text,/Another network|did not answer|another network than/);
  assert.match(said.text,/test stand/);assert.match(said.text,/may show the balance and the fees of another network/);
  assert.match(renderApp(page({owner})),/network-warning[\s\S]*not checked yet/);
  for (const config of strict) assert.equal(networkNotice(page({owner,config})),null,JSON.stringify(config));
  // A check that passed, and a visitor's page, say nothing.
  assert.equal(networkNotice(page({owner,networkVerified:true})),null);
  assert.equal(networkNotice(page({})),null);
  assert.doesNotMatch(renderApp(page({owner,networkVerified:true})),/network-warning/);
});

test('the warning stays with a sign-out that failed and goes with one that was confirmed',async()=>{
  const {createSessionFlow}=await import('../public/session-flow.mjs');
  const pair={owner,tag:'aa'.repeat(8)};
  const flowOn=(state,logout)=>{
    const api={chosen:pair,choose(next){this.chosen=next;},rpc:logout};
    return createSessionFlow({state,api,choices:{forget(){},keep(){}},clearOwner:()=>{api.choose(null);state.owner=null;},show(){},render(){},requestId:kind=>kind});
  };
  // 502: the session is still the page's, and so is what was found of the wallet.
  const kept=page({owner,networkWarning:{kind:'mismatch'}});
  await assert.rejects(flowOn(kept,async()=>{throw Object.assign(new Error('bad gateway'),{status:502});}).signOut());
  assert.equal(kept.owner,owner);assert.deepEqual(networkNotice(kept),{kind:'mismatch'});
  // Confirmed: a visitor's page says nothing.
  const gone=page({owner,networkWarning:{kind:'mismatch'}});
  await flowOn(gone,async()=>({})).signOut();
  assert.equal(gone.owner,null);assert.equal(networkNotice(gone),null);
  // A late answer of a sign-out, the page under another session by then: that one's notice is not touched.
  const later=page({owner,networkWarning:{kind:'unreachable'}});
  let answer;
  const flow=flowOn(later,()=>new Promise(resolve=>{answer=resolve;}));
  const leaving=flow.signOut();
  later.owner='41'+'66'.repeat(20);flow.take({owner:later.owner,tag:'bb'.repeat(8)},{},null);
  answer({});await leaving;
  assert.equal(later.owner,'41'+'66'.repeat(20));assert.deepEqual(networkNotice(later),{kind:'unreachable'});
  // The page itself does not clear it at a sign-out.
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  const disconnect=app.slice(app.indexOf('async function disconnect()'),app.indexOf('async function loadMarketPage'));
  assert.doesNotMatch(disconnect,/networkWarning=|networkVerified=/);
  // A wallet gone to another node or network is one not looked at; an account changed says nothing of it.
  assert.match(app,/if \(reason==='setNode'\|\|reason==='chainChanged'\) \{state\.networkWarning=null;state\.networkVerified=false;\}/);
});

// An action signed as a text, through the page's own check and the real
// authorizer: `block` is what the wallet's node answers, `ownId` the first
// block of the site's own node.
async function action(config,block,ownId,control={owner}) {
  const {createWebActionAuthorizer}=await import('../public/action-auth.mjs');
  const {webActionSigningMessage}=await import('../public/signing.mjs');
  const {IntentLedger}=await import('../public/api.mjs');
  const id='web-cancel-1',params={id:'web-order-1'},origin='https://loc.example',now=1795000000000;
  const data=new Map(),ledger=new IntentLedger({getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)});
  ledger.setScope({network_id:network,pool});ledger.save({id,owner,kind:'cancel_order',stage:'prepared',status:'prepared_only'});
  const state=page({owner,config});
  const wallet=walletOn(block,control);await wallet.connect();
  const readOwnGenesis=own(ownId);
  const verifyNetwork=createNetworkCheck({wallet,state,readOwnGenesis});
  const challenge={owner,pool,network_id:network,origin,method:'cancel_order',request_id:id,params,signing_mode:'utf8',digest_hex:'cd'.repeat(32),
    authorization:{owner,origin,nonce:'action/'+'ef'.repeat(32),issued_at_ms:now,expires_at_ms:now+180000,signature:'',signature_scheme:'tip191_utf8_v1'}};
  challenge.message=webActionSigningMessage(challenge);
  const authorize=createWebActionAuthorizer({state,api:{rpc:async()=>structuredClone(challenge)},wallet,ledger,getEpoch:()=>control.epoch||0,render(){},origin,now:()=>now,verifyNetwork});
  // What would be sent: the signed request the ledger holds. None: nothing can be sent.
  return {state,control,readOwnGenesis,run:()=>authorize({method:'cancel_order',params,id}),toSend:()=>ledger.all()[0].actionRequest};
}

test('an action on the private test stand goes on with a wallet of another network, under the warning',async()=>{
  for (const [block,kind] of [[mismatch,'mismatch'],[unreachable,'unreachable']]) {
    const a=await action(stand,block,network);
    const authorization=await a.run();
    assert.equal(authorization.signature,'ab'.repeat(65));assert.equal(a.toSend().authorization.signature,'ab'.repeat(65));
    assert.deepEqual(a.state.networkWarning,{kind});assert.equal(a.state.networkVerified,false);
    assert.deepEqual(networkNotice(a.state),{kind});
  }
  // A wallet on the site's network: verified, and warned of no longer.
  const a=await action(stand,async()=>({blockID:network}),network);
  a.state.networkWarning={kind:'mismatch'};
  await a.run();
  assert.equal(a.state.networkWarning,null);assert.equal(a.state.networkVerified,true);assert.equal(a.readOwnGenesis.calls.length,0);
});

test('nothing is sent: the stand\'s own node on another network, every other site, a wallet that refuses, an action gone stale',async()=>{
  // The site's own node is not the network the page was configured for, or does not answer.
  for (const ownId of [other,undefined]) {
    const a=await action(stand,mismatch,ownId);
    // Found after the wallet had signed: said as not sent, never as not signed.
    await assert.rejects(a.run(),error=>/node is on another network/.test(error.message)&&/The operation was not sent/.test(error.message)&&!/Nothing was signed/.test(error.message));
    assert.equal(a.control.asked,1);assert.equal(a.toSend(),undefined);
  }
  // Nile, mainnet and every configuration that is not exactly the stand: strict, the site's node not asked.
  for (const config of strict.filter(config=>config?.network_id===network)) for (const block of [mismatch,unreachable]) {
    const a=await action(config,block,network);
    await assert.rejects(a.run(),error=>error instanceof WalletNetworkError,JSON.stringify(config));
    assert.equal(a.toSend(),undefined);assert.equal(a.readOwnGenesis.calls.length,0);assert.equal(a.state.networkWarning,undefined);assert.equal(networkNotice(a.state),null);
  }
  // The wallet refuses: its refusal is the end, on the stand as anywhere.
  const refused=await action(stand,mismatch,network,{owner,onSign:()=>{throw new Error('declined');}});
  await assert.rejects(refused.run(),/declined/);assert.equal(refused.toSend(),undefined);assert.equal(refused.control.asked,1);
  // While the wallet waited: another visit, another account, the account changed and changed back.
  const away='41'+'77'.repeat(20);
  for (const stale of [c=>{c.epoch=1;},c=>{c.owner=away;},c=>{c.owner=away;c.epoch=1;c.owner=owner;}]) {
    const control={owner};control.onSign=()=>stale(control);
    const a=await action(stand,mismatch,network,control);
    await assert.rejects(a.run());assert.equal(a.toSend(),undefined);
  }
  // Work begun for another network than the page's own is checked strictly, also on the stand.
  const state=page({owner,config:stand});
  const wallet=walletOn(mismatch);await wallet.connect();
  const readOwnGenesis=own(network);
  await assert.rejects(createNetworkCheck({wallet,state,readOwnGenesis})('22'.repeat(32)),error=>error instanceof WalletNetworkError);
  assert.equal(readOwnGenesis.calls.length,0);assert.equal(state.networkWarning,undefined);
});

test('with a confirmation open the warning is said in that dialog, before its button, and once on the page',()=>{
  const dialogOf=html=>{const from=html.indexOf('role="dialog"');assert.ok(from>0);return html.slice(from,html.indexOf('</section>',from));};
  const confirmations=[
    {kind:'wallet',title:'TRX deposit',prepared:{},details:[['Amount','100 TRX']]},
    {kind:'cancel-order',title:'Cancel the order',order:{id:'web-order-1'},details:[['Order','web-order-1']]},
    {kind:'deposit-withdraw',title:'TRX withdrawal from the payment deposit',prepared:{},details:[['Amount','1 TRX']]},
  ];
  for (const confirm of confirmations) for (const [kind,title] of [['mismatch','Another network is selected in the wallet'],['unreachable','network could not be checked']]) {
    const html=renderApp(page({owner,networkWarning:{kind},confirm}));
    const dialog=dialogOf(html);
    const warning=dialog.indexOf('network-warning'),button=dialog.indexOf('data-action="confirm-action"');
    assert.ok(warning>0&&button>warning,confirm.kind+' '+kind);
    assert.ok(dialog.slice(warning,button).includes(title)&&dialog.slice(warning,button).includes('may show the balance and the fees of another network'),confirm.kind+' '+kind);
    // No second copy behind the dialog for a screen reader to read twice.
    assert.equal(html.split('network-warning').length-1,1,confirm.kind+' '+kind);
  }
  // A wallet that was verified: no warning in the dialog or behind it. Another site: none either.
  for (const state of [page({owner,networkVerified:true,confirm:confirmations[0]}),page({owner,config:nile,confirm:confirmations[0]}),page({owner,config:mainnet,confirm:confirmations[1]})])
    assert.doesNotMatch(renderApp(state),/network-warning/);
  // A session not checked yet says so in the dialog too.
  assert.match(dialogOf(renderApp(page({owner,confirm:confirmations[0]}))),/network-warning[\s\S]*not checked yet[\s\S]*data-action="confirm-action"/);
  // No confirmation open: on the page, once.
  assert.equal(renderApp(page({owner,networkWarning:{kind:'mismatch'}})).split('network-warning').length-1,1);
});

test('the page: one check for the sign-in and every action; what was signed is sent only by the page that asked',()=>{
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.match(app,/const verifyNetwork=createNetworkCheck\(\{wallet,state,readOwnGenesis:\(\)=>ownGenesis\(location\.origin\)\}\);/);
  // No bare check of the wallet's network is left on the page.
  assert.doesNotMatch(app,/wallet\.verifyNetwork/);
  const connect=app.slice(app.indexOf('async function connect()'),app.indexOf('async function disconnect()'));
  const check='await verifyNetwork(state.config.network_id);',guard='if (!sameWallet() || !sameScope()) throw changed();';
  const first=connect.indexOf(check),sign=connect.indexOf('wallet.signMessage'),again=connect.indexOf(check,sign),login=connect.indexOf("api.rpc('login'");
  // Checked, and so warned, before the signature is asked and again after it; the wallet and the scope after each wait.
  assert.ok(first>0&&first<sign&&sign<again&&again<login);
  assert.ok(connect.slice(first,sign).includes(guard)&&connect.slice(again,login).includes(guard));
  assert.match(connect,/state\.signingIn=true;\s*try \{/);assert.match(connect,/\} finally \{ state\.signingIn=false; \}/);
  const require=app.slice(app.indexOf('async function requireWallet()'),app.indexOf('function newIntent('));
  assert.ok(require.includes(check));
  // Every module that signs an action is handed the same check, and none checks by itself.
  assert.equal(app.match(/,verifyNetwork\}\);/g).length,7);
  for (const file of ['action-auth','faucet-actions','operator-claim','operator-releases','operator-rewards','operator-settings','operator-vote']) {
    const source=readFileSync(new URL('../public/'+file+'.mjs',import.meta.url),'utf8');
    assert.match(source,/verifyNetwork=expected=>wallet\.verifyNetwork\(expected\)\}\)/,file);
    assert.equal(source.match(/wallet\.verifyNetwork/g).length,1,file);
    assert.match(source,/await verifyNetwork\((network|confirmation\.networkId)\);guard\(/,file);
  }
  // Before a signed operation is sent: the same visit, the confirmation still open, the same account in the wallet.
  const confirm=app.slice(app.indexOf('async function confirmAction()'),app.indexOf("state.busy='Passing the signed operation to the operator…'"));
  const signed=confirm.indexOf('} catch(error) {');
  assert.ok(signed>0);
  const after=confirm.slice(signed);
  assert.match(after,/requireScope\(\);/);
  assert.match(after,/if \(epoch!==authEpoch \|\| state\.confirm!==confirmation\) throw new Error\(/);
  assert.match(after,/if \(state\.owner!==intentOwner \|\| !wallet\.matches\(intentOwner\)\) throw new Error\(/);
  assert.match(confirm,/const epoch=authEpoch;/);
});
