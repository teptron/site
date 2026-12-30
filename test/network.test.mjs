import test from 'node:test';
import assert from 'node:assert/strict';
import {renderApp} from '../public/views.mjs';
import {networkOf,hasTestFaucet} from '../public/network.mjs';
import {TronWallet} from '../public/wallet.mjs';
import {dateTime,dateTimeSeconds,dayLabel} from '../public/format.mjs';
import {SAID} from './whole-fixture.mjs';

const network='11'.repeat(32),pool='41'+'22'.repeat(20);
const state=(config,extra={})=>({route:'energy',config,dashboard:null,owner:null,portfolio:null,tep:null,active:null,busy:null,toast:null,error:null,pending:[],
  orderView:'market',tepView:'mint',forms:{rent:{},deposit:{},withdraw:{},mint:{},unmint:{},faucet:{}},...extra});
const privateStand={network_id:network,pool,network:'private',test_only:true,wallet_rpc_url:'http://localhost:19200/node'};
const nile={network_id:network,pool,network:'nile',test_only:false};
// The page without the one "Private" that names no network: the owner's side of the order box.
const networkWords=html=>{
  const side=/(data-action="own-orders" class="(?:active)?">)Private(<\/button>)/g;
  assert.equal(html.match(side)?.length,html.match(/data-action="own-orders"/g)?.length);
  return html.replace(side,'$1$2');
};

test('the site hands out test TRX only where its server says it is the private stand',()=>{
  assert.equal(hasTestFaucet(privateStand),true);
  for(const config of [nile,null,{},{network:'nile',test_only:true},{network:'private'},{network:'private',test_only:'true'}])
    assert.equal(hasTestFaucet(config),false);
  assert.equal(networkOf(nile).id,'nile');assert.equal(networkOf(privateStand).id,'private');
});

test('until the server names the network, no network\'s words are shown — not even for a moment',()=>{
  // While the configuration is loading, without the field, or with a name this page does not know.
  for(const config of [null,undefined,{},{network:'mainnet'},{network:'toString'},{network:'__proto__'}]) {
    const net=networkOf(config);
    assert.deepEqual([net.id,net.label,net.note,net.intro],['unknown','','',''],JSON.stringify(config));
    const html=renderApp(state(config))+renderApp(state(config,{networkDialog:true}));
    assert.doesNotMatch(networkWords(html),/Private|private|Nile|nile|test network|Test TRX|test-trx/,JSON.stringify(config));
    // The place of the name under the logo is kept, so the page does not jump when the name arrives.
    assert.match(html,/<\/a><span class="network-link" aria-hidden="true"><\/span><\/div><nav/);
  }
  assert.doesNotMatch(new TronWallet({windowRef:{addEventListener(){}}}).networkName,/Private|Nile/);
});

test('on the private stand the Test TRX page is offered and the wallet is given the node address',()=>{
  const html=renderApp(state(privateStand));
  assert.match(html,/href="#\/test-trx"/);assert.match(html,/Private test network/);
  const dialog=renderApp(state(privateStand,{networkDialog:true}));
  assert.match(dialog,/Add network/);assert.match(dialog,/Teptron Private/);assert.match(dialog,/http:\/\/localhost:19200\/node/);
});

test('on Nile there is no Test TRX page, by link or by address, and the wallet only selects the network',()=>{
  const html=renderApp(state(nile));
  assert.doesNotMatch(html,/test-trx/);assert.doesNotMatch(networkWords(html),/Private/);
  // The network is named under the logo and opens the wallet set-up; there is no band under the header.
  assert.doesNotMatch(html,/network-band/);
  assert.match(html,/<\/a><button type="button" class="network-link" data-action="network" title="Set up TronLink">Nile test network<\/button><\/div><nav/);
  const byAddress=renderApp(state(nile,{route:'test-trx',owner:'41'+'33'.repeat(20)}));
  assert.doesNotMatch(byAddress,/FAUCET PAYOUT|How many TRX to add|data-form="faucet"/);
  assert.match(byAddress,/Rent Energy<\/h2>/);
  const dialog=renderApp(state(nile,{networkDialog:true}));
  assert.match(dialog,/choose <strong>TRON Nile Testnet<\/strong>/);
  assert.doesNotMatch(dialog,/Add network|Teptron Private|\/node/);
  assert.match(dialog,/nileex\.io\/join\/getJoinPage/);
});

test('the Energy tab is three boxes: the rental with the payment balance, the pool, the orders',()=>{
  const owner='41'+'33'.repeat(20);
  // 7.9999 TRX free is shown here as 7 whole TRX.
  const portfolio={orders:[],account:{deposits:{d:{balanceSun:'9999900',reserved_sun:'2000000',release_reserved_sun:'0',available_sun:'7999900',withdrawing_sun:'0'}}}};
  const html=renderApp(state(nile,{owner,portfolio,dashboard:{...SAID,energy:{available_energy:'1000',delegated_energy_estimate:'250',total_energy_estimate:'1250'},open_orders:0,
    release_schedule:{expired_pending_release_sun:'0',points:[{from_time_ms:1795000000000,release_energy_estimate:'70'},{from_time_ms:1795086400000,release_energy_estimate:'9'}]}}}));
  const main=html.slice(html.indexOf('<main'),html.indexOf('</main>'));
  const order=['class="card rent-card"','class="card pool-card"','class="card orders-card"'].map(mark=>main.indexOf(mark));
  assert.ok(order[0]>0&&order[0]<order[1]&&order[1]<order[2],String(order));
  // Nothing stands between the boxes, and no title above them.
  assert.match(main,/<div class="energy-layout"><section class="card rent-card">/);
  assert.equal(main.split('</section><section').length,3);
  assert.doesNotMatch(main,/page-title|stats-grid/);
  const rent=main.slice(order[0],order[1]),pool=main.slice(order[1],order[2]);
  // The free balance and, level with it, the button; what is reserved is not repeated here.
  assert.match(rent,/PAYMENT BALANCE<\/span><strong>7 <small>TRX available<\/small><\/strong><\/div><button[^>]*data-action="open-deposit" >Deposit<\/button><\/div>/);
  assert.doesNotMatch(rent,/TRX reserved/);
  for(const text of ['Available now','In rent','Total','1,000','250','1,250']) assert.ok(pool.includes(text),text);
  // Plain numbers in the tiles (the heading says Energy); in rent and total a step smaller than available.
  assert.match(pool,/<div class="account-figure"><span class="eyebrow">Available now<\/span><strong>1,000<\/strong><\/div>/);
  assert.match(pool,/<div class="account-figure pool-minor"><span class="eyebrow">Next 24 hours<\/span><strong>\+70<\/strong><\/div>/);
  assert.match(pool,/<div class="account-figure pool-minor"><span class="eyebrow">In rent<\/span><strong>250<\/strong><\/div>/);
  assert.match(pool,/<div class="account-figure pool-minor"><span class="eyebrow">Total<\/span><strong>1,250<\/strong><\/div>/);
  assert.doesNotMatch(pool.slice(0,pool.indexOf('chart')>0?pool.indexOf('chart'):pool.length),/<small class="unit">Energy<\/small>/);
  assert.ok(pool.includes('chart-wrap')||pool.includes('No release chart'));
  // Without a signed-in account there is no balance to show.
  assert.doesNotMatch(renderApp(state(nile)),/PAYMENT BALANCE|open-deposit/);
});

test('times are in the visitor\'s own zone and the page names no country',()=>{
  const at=1795000000000;
  const local=options=>new Intl.DateTimeFormat('en-GB',options).format(new Date(at));
  assert.equal(dateTime(at),local({day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}));
  assert.equal(dateTimeSeconds(at),local({day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}));
  assert.equal(dayLabel(at),local({day:'numeric',month:'short'}));
  for(const route of ['energy','account','tep'])
    assert.doesNotMatch(renderApp(state(nile,{route,dashboard:{...SAID,head:{number:'5',time:at},energy:{},open_orders:0}})),/local time|time zone|GMT/,route);
});

test('a wallet on another network is told which network to select',async()=>{
  const windowRef={addEventListener(){},tronLink:{request:async()=>({code:200})},
    tronWeb:{defaultAddress:{base58:'T'},address:{toHex:()=>'41'+'33'.repeat(20)},fullNode:{host:'https://nile.trongrid.io'},trx:{getBlock:async()=>({blockID:'ff'.repeat(32)})}}};
  const wallet=new TronWallet({windowRef});
  wallet.networkName=networkOf(privateStand).wallet;
  await assert.rejects(wallet.verifyNetwork(network),/Select Teptron Private and connect again/);
  wallet.networkName=networkOf(nile).wallet;
  await assert.rejects(wallet.verifyNetwork(network),/Select TRON Nile Testnet and connect again/);
});
