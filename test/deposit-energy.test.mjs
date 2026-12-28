import test from 'node:test';
import assert from 'node:assert/strict';
import {walletInput,unitsInput,moreThanHeld,fillField} from '../public/forms.mjs';
import {checkPortfolio,checkDashboard} from '../public/data.mjs';
import {renderApp,exitPeriod,exitWait,formLimit,formMaxInput,overLimit,mintFeeReserve,poolShare,apyChart,routes} from '../public/views.mjs';
import {describeOperation} from '../public/operations.mjs';
import {tronAddress,dateTime,unmintDetails} from '../public/format.mjs';
import {readFileSync} from 'node:fs';
import {SAID,NO_ENERGY,cost,wallet} from './whole-fixture.mjs';

test('the two halves of the account stand equally tall on a wide screen and one under the other on a narrow one',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  // One column by default; two equal columns from 851px; the cards stretch to the taller one.
  assert.match(css,/\.account-split\{display:grid;grid-template-columns:minmax\(0,1fr\);gap:0 18px;align-items:stretch\}/);
  assert.match(css,/@media\(min-width:851px\)\{\.account-split\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/);
  assert.ok(!/\.account-split\{[^}]*align-items:start/.test(css));
  // Cards otherwise stand at the top of their cell; in the split they stretch.
  assert.ok(css.includes('.account-split>.card{align-self:stretch}'));
});

const owner='41'+'11'.repeat(20),pool='41'+'22'.repeat(20),network='ab'.repeat(32),deposit='41'+'33'.repeat(20);
const energy=(patch={})=>({energy_limit:'150000',energy_used:'30000',delegated_stake_sun:'2000000000',free_stake_sun:'500000000',withdrawal_fee_sun:null,source:'live_node',...patch});
const account=more=>({balance:'0',related_deposit:deposit,deposits:{[deposit]:{balanceSun:'9000000',available_sun:'9000000',reserved_sun:'0',withdrawing_sun:'0',reconciliation_required:false}},...more});
const portfolio=(more={deposit_energy:energy()})=>({owner,orders:[],operations:[],named_orders:[],named_operations:[],orders_next:null,wallet:wallet(),account:account(more)});
// 1 TRX of stake gives 15 Energy a day at this rate.
const dashboard={...SAID,head:{number:100,time:1794828000000},solid:{number:80,time:1794827940000},
  energy:{total_energy_limit:'180000000000',total_energy_weight:'12000000000'},open_orders:0,tep:{nav:{numerator_sun:'1',denominator_units:'1000000000000'}}};
// The forms of the stake stand on its own tab; everything else on the account's.
function state(patch={}) {
  return {route:['mint','unmint'].includes(patch.accountForm)?'stake':'account',owner,isAdmin:false,busy:null,config:{network_id:network,pool},pending:[],toast:null,error:null,tep:null,active:null,
    dashboard,portfolio:portfolio(),accountForm:null,
    forms:{rent:{},deposit:{amount:''},withdraw:{amount:''},delegate:{amount:''},undelegate:{amount:''},mint:{amount:''},unmint:{amount:''},faucet:{amount:''}},...patch};
}

test('mint and redeem show the Energy they add to the pool or take from it, not a tolerance',()=>{
  // 1 TEP is 1 TRX at this rate, and 1 TRX of stake gives 15 Energy.
  const redeem=renderApp(state({accountForm:'unmint',forms:{...state().forms,unmint:{amount:'1000'}}}));
  assert.ok(redeem.includes('<span class="small muted">Energy taken from the pool</span><span class="small">≈ 15,000 Energy</span>'));
  assert.ok(!redeem.includes('tolerance'));
  const mint=renderApp(state({accountForm:'mint',forms:{...state().forms,mint:{amount:'100'}}}));
  assert.ok(mint.includes('<span class="small muted">Energy added to the pool</span><span class="small">≈ 1,500 Energy</span>'));
  // Nothing typed, or no ratio known: a dash.
  assert.ok(renderApp(state({accountForm:'unmint'})).includes('Energy taken from the pool</span><span class="small">—</span>'));
  assert.ok(renderApp(state({accountForm:'mint',dashboard:{...dashboard,energy:null},forms:{...state().forms,mint:{amount:'100'}}})).includes('Energy added to the pool</span><span class="small">—</span>'));
});

test('redeem says when the TRX would be payable, by the pool\'s own schedule',()=>{
  const now=dashboard.head.time,day=86400000;
  // 5 TRX at once, up to 1,000 in 3 days, up to 5,000 in 14 days.
  const schedule={steps:[{exit_sun:'5000000',ready_at_ms:now},{exit_sun:'1000000000',ready_at_ms:now+3*day-1},{exit_sun:'5000000000',ready_at_ms:now+14*day}],estimate:true};
  const board={...dashboard,unstake_delay_days:'14',exit_schedule:schedule};
  assert.equal(exitWait(board,'5000000'),'right away');
  assert.equal(exitWait(board,'5000001'),'in ≈ 3 days ('+dateTime(now+3*day-1)+')');
  assert.equal(exitWait(board,'1000000001'),'in ≈ 14 days ('+dateTime(now+14*day)+')');
  assert.equal(exitWait(board,'5000000001'),'after '+dateTime(now+14*day));
  // Less than a day is told in hours, less than an hour in minutes.
  for (const [wait,words] of [[1,'1 minute'],[7*60000,'7 minutes'],[3600000,'1 hour'],[3600001,'2 hours'],[day-1,'24 hours'],[day,'1 day'],[day+1,'2 days']])
    assert.equal(exitWait({...board,exit_schedule:{steps:[{exit_sun:'5',ready_at_ms:now+wait}]}},'5'),'in ≈ '+words+' ('+dateTime(now+wait)+')');
  for (const none of [null,'0']) assert.equal(exitWait(board,none),null);
  assert.equal(exitWait(dashboard,'1'),null);
  // 1,000 TEP is 1,000 TRX at this rate: the second step.
  const redeem=renderApp(state({dashboard:board,accountForm:'unmint',forms:{...state().forms,unmint:{amount:'1000'}}}));
  assert.ok(redeem.includes('<span class="small muted">Payable</span><span class="small" data-exit-wait>in ≈ 3 days ('+dateTime(now+3*day-1)+')</span>'));
  // With an estimate the general period is not said again; minting still says it.
  assert.ok(!redeem.includes('data-exit-period'));
  const mint=renderApp(state({dashboard:board,accountForm:'mint',forms:{...state().forms,mint:{amount:'100'}}}));
  assert.ok(mint.includes('data-exit-period')&&!mint.includes('data-exit-wait'));
});

test('more than the owner holds is said in the summary and cannot be signed; redeem has Max',()=>{
  // The owner holds 1,799.5 TEP and 7 TRX in the wallet.
  const held=s=>({...s,portfolio:{...s.portfolio,account:{...s.portfolio.account,balance:'1799500000000000000000'}}});
  const redeem=amount=>renderApp(held(state({accountForm:'unmint',forms:{...state().forms,unmint:{amount}}})));
  const over=redeem('1800');
  assert.ok(over.includes('<div class="quote-error danger-text small" data-over-held>More than you have: 1,799.5 TEP</div>'));
  assert.match(over,/<button type="submit" class="button primary" disabled>Redeem<\/button>/);
  assert.ok(over.includes('aria-invalid="true"'));
  // The rest of the summary is still there.
  assert.ok(over.includes('<span class="muted">I receive</span><strong>≈ ')&&over.includes('Energy taken from the pool'));
  const fits=redeem('1799.5');
  assert.ok(!fits.includes('data-over-held')&&/<button type="submit" class="button primary">Redeem<\/button>/.test(fits));
  // "Max" stands inside the redeem field, before the unit.
  assert.ok(fits.includes('<button type="button" class="input-max" data-action="form-max" data-form-max="unmint">Max</button><span>TEP</span>'));
  assert.equal(unitsInput('1799500000000000000000',18),'1799.5');
  assert.equal(unitsInput('1',18),'0.000000000000000001');
  assert.equal(unitsInput(null,18),null);
  // A mint of more TRX than the wallet has (7) is said and refused the same way; without the price
  // of Energy the fee reserve is unknown, so there is no Max.
  const mint=renderApp(state({accountForm:'mint',forms:{...state().forms,mint:{amount:'8'}}}));
  assert.ok(mint.includes('More than you have: 7 TRX in your wallet')&&/disabled>Mint<\/button>/.test(mint));
  assert.ok(!mint.includes('input-max'));
  assert.throws(()=>walletInput('mint',{amount:'8'},dashboard.tep.nav,null,null,'7000000'),/More TRX than your wallet has/);
  assert.throws(()=>walletInput('unmint',{amount:'1800'},dashboard.tep.nav,null,null,'1799500000000000000000'),/More TEP than you have/);
  assert.equal(walletInput('unmint',{amount:'1799.5'},dashboard.tep.nav,null,null,'1799500000000000000000').type,'unmint');
  // Unknown holdings: nothing is said and nothing refused here.
  assert.equal(moreThanHeld('8',6,null),false);
});

test('TEP the estimate finds worth nothing are handed on to be asked of the pool, with no number promised',()=>{
  // The rate as said does not count rewards the pool has not collected: 999,999,999,999 parts are
  // under a SUN here, and the pool may still give one.
  const least='0.000000999999999999',nav=dashboard.tep.nav;
  assert.deepEqual(walletInput('unmint',{amount:least},nav),{type:'unmint',shares:'999999999999',min_assets_sun:'0'});
  assert.throws(()=>walletInput('unmint',{amount:least},null),/Could not estimate the TRX return/);
  assert.throws(()=>walletInput('unmint',{amount:least},{numerator_sun:'0',denominator_units:'1'}),/Could not estimate the TRX return/);
  for(const none of ['0','0.0','']) assert.throws(()=>walletInput('unmint',{amount:none},nav));
  // The form says so and lets it be sent; with no rate it cannot be.
  const holds=portfolio({balance:'999999999999'});
  const form=patch=>renderApp(state({portfolio:holds,accountForm:'unmint',forms:{...state().forms,unmint:{amount:least}},...patch}));
  const shown=form();
  assert.ok(shown.includes('<span class="muted">I receive</span><strong>Too small to estimate</strong>'));
  assert.ok(shown.includes('Energy taken from the pool</span><span class="small">—</span>'));
  assert.match(shown,/<button type="submit" class="button primary">Redeem<\/button>/);
  assert.match(form({dashboard:{...dashboard,tep:null}}),/<button type="submit" class="button primary" disabled>Redeem<\/button>/);
  // The review before signing: the TEP to the last part, and the same words.
  assert.deepEqual(unmintDetails('999999999999',nav),[['I return',least+' TEP'],['Estimate','Too small to estimate']]);
  assert.deepEqual(unmintDetails('1',nav),[['I return','0.000000000000000001 TEP'],['Estimate','Too small to estimate']]);
  assert.deepEqual(unmintDetails('1000000000001',nav),[['I return','0.000001000000000001 TEP'],['Estimate','≈ 0.000001 TRX']]);
  assert.deepEqual(unmintDetails('1000000000000',null),[['I return','0.000001 TEP'],['Estimate','≈ — TRX']]);
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.ok(app.includes("case 'unmint':return unmintDetails(action.shares,state.dashboard?.tep?.nav);"));
});
test('every account form has Max, and more than its limit is said and cannot be signed',()=>{
  // Wallet 7 TRX; deposit 9 TRX free; 500 TRX of stake free = 7,500 Energy; 2,000 TRX delegated = 30,000 Energy.
  const priced={...dashboard,fill_cost:cost({energy_fee_sun:'10'})};
  const s=(kind,amount,board=dashboard)=>({...state({dashboard:board,accountForm:kind}),forms:{...state().forms,[kind]:{amount}}});
  // Max: the deposit keeps 1 TRX for its fee, the mint 120,000 Energy at 10 sun and 1 TRX: 2.2 TRX.
  assert.equal(formMaxInput(s('deposit',''),'deposit'),'6');
  assert.equal(formMaxInput(s('mint','',priced),'mint'),'4.8');
  assert.equal(formMaxInput(s('mint',''),'mint'),null);
  assert.equal(mintFeeReserve(priced),2200000n);
  assert.equal(formMaxInput(s('withdraw',''),'withdraw'),'8');
  assert.equal(formMaxInput(s('delegate',''),'delegate'),'7500');
  assert.equal(formMaxInput(s('undelegate',''),'undelegate'),'30000');
  for (const kind of ['deposit','withdraw','delegate','undelegate'])
    assert.ok(renderApp(s(kind,'')).includes('data-action="form-max" data-form-max="'+kind+'">Max</button>'),kind);
  assert.ok(renderApp(s('mint','',priced)).includes('data-form-max="mint">Max</button>'));
  // More than the limit: said under the field, the field marked, the button off.
  const cases=[['deposit','7.000001','More than you have: 7 TRX in your wallet','Deposit'],
    ['withdraw','8.1','More than you have: 8 TRX can be withdrawn','Withdraw'],
    ['delegate','7,501','More than you have: 7,500 Energy free to delegate','Delegate'],
    ['undelegate','30001','More than you have: 30,000 Energy delegated','Undelegate']];
  for (const [kind,typed,note,label] of cases) {
    const html=renderApp(s(kind,typed));
    assert.ok(html.includes('<p class="quote-error danger-text small" data-over-held>'+note+'</p>'),kind+': '+note);
    assert.ok(html.includes('aria-invalid="true"')&&html.includes('disabled>'+label+'</button>'),kind);
    // At the limit nothing is said.
    const at=renderApp(s(kind,formMaxInput(s(kind,''),kind)));
    assert.ok(!at.includes('data-over-held')&&!at.includes('disabled>'+label+'</button>'),kind+' at max');
  }
  assert.throws(()=>walletInput('deposit',{amount:'7.1'},null,null,null,'7000000'),/More TRX than your wallet has/);
  // Unknown limits: no Max, nothing said.
  assert.equal(formLimit({portfolio:null,dashboard,forms:{}},'deposit'),null);
  assert.equal(overLimit({portfolio:null,dashboard,forms:{deposit:{amount:'5'}}},'deposit'),false);
});

test('addresses are shown as wallets show them: the owner on the wallet button, the owner and the deposit on the account',()=>{
  // A known pair: the USDT contract on mainnet.
  assert.equal(tronAddress('41a614f803b6fd780986a42c78ec9c7f77e6ded13c'),'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
  assert.equal(tronAddress('not an address'),'not an address');
  const html=renderApp(state());
  const own=tronAddress(owner),dep=tronAddress(deposit);
  assert.ok(own.startsWith('T')&&dep.startsWith('T')&&own!==dep);
  // The account has no page title and does not repeat the owner's address: the tab and the wallet button say them.
  assert.ok(!html.includes('<h1>')&&!html.includes('page-title')&&!html.includes('Owner wallet')&&!html.includes('data-value="'+own+'"'));
  // The payment wallet's address stands under its balance as the address to deposit to, and is copied by a press.
  assert.ok(html.includes('can be withdrawn to your wallet.</p><p class="small muted row-note deposit-address"><span>Deposit address</span> <button type="button" class="copy-link" data-action="copy" data-value="'+dep+'" title="Copy '+dep+'"><code>'+dep+'</code></button><span>TRX sent to it adds to this balance.</span></p></div>'));
  assert.ok(!html.includes('<code>'+owner+'</code>'));
  // A visitor not signed in sees the way in and no title.
  const stranger=renderApp(state({owner:null}));
  assert.ok(!stranger.includes('<h1>')&&stranger.includes('Connect TronLink'));
  // The balance card is titled by whose balance it is; its TRX stand as large as their number, with no label of their own.
  assert.ok(html.includes('<section class="card account-info account-payment"><div class="section-heading"><div><h2>Payment wallet balance</h2></div></div><div class="account-row"><div class="account-figure"><strong>9 <small class="unit">TRX</small></strong>'));
  // The owner's own wallet is not repeated as a figure: the wallet shows its balance.
  assert.ok(!html.includes('<span class="eyebrow">Owner wallet</span>')&&!html.includes('Owner wallet Energy')&&!html.includes('<span class="eyebrow">Payment wallet</span>'));
  assert.ok(!html.includes('TRX free')&&!html.includes('Pool share')&&!html.includes('TEP rate'));
  // What the stake is worth stands small under the TEP, with the rate on the same line.
  const valued=renderApp(state({route:'stake',tep:{estimated_value_sun:'1500123456'},dashboard:{...dashboard,tep:{...dashboard.tep,nav:{...dashboard.tep.nav,one_tep_sun:'1000082'}}}}));
  assert.ok(valued.includes('<small class="unit">TEP</small></strong><span class="small muted">1,500.1235 TRX · 1 TEP = 1.0001 TRX</span></div>'));
  assert.ok(!valued.includes('<span class="eyebrow">Value</span>'));
  // A session restored without the wallet still shows a T… address on the button.
  assert.ok(html.includes('<span>'+own.slice(0,6)));
});
test('the account is Balance with its Energy and, beside it, the delegations; the stake has its own tab',()=>{
  const html=renderApp(state()),stake=renderApp(state({route:'stake'}));
  // The Energy row is named "Energy" alone, said in Energy, whole.
  assert.ok(html.includes('<span class="eyebrow">Energy</span><strong>120,000 <small>available</small></strong><span class="small muted">of 150,000 Energy</span>'));
  assert.ok(!html.includes('Payment wallet Energy')&&!html.includes('free to delegate to the payment wallet'));
  assert.ok(!html.includes('Stake free to delegate')&&!html.includes('of your stake delegated'));
  const at=(mark,page=html)=>{const index=page.indexOf(mark);assert.ok(index>=0,mark);return index;};
  // Two cards side by side in one split: the balance first, a third wide, the delegations second.
  assert.ok(html.includes('<div class="account-split account-thirds"><section class="card account-info account-payment">'));
  assert.ok(!html.includes('account-stake')&&!html.includes('data-name="mint"'));
  const stakeCard=at('<section class="card account-info account-stake">',stake);
  const places=['account-payment','<h2>Payment wallet balance</h2>','data-name="withdraw"','<span class="eyebrow">Energy</span>','data-name="delegate"','data-name="undelegate"','This Energy is used only'].map(mark=>at(mark));
  assert.deepEqual([...places].sort((a,b)=>a-b),places);
  assert.ok(places.at(-1)<at('<section class="card"><div class="section-heading"><div><h2>Delegated Energy</h2>'));
  // Only delegations in force are listed: no column of status.
  const leased=renderApp(state({active:{rows:[{resource:'1',amount_sun:'1000000',receiver:owner,expiry:'1794900000',status:'active'}]}}));
  assert.ok(leased.includes('<th>Amount</th><th>Recipient</th><th>Expires</th></tr>')&&!leased.includes('<th>Status</th>'));
  // The stake tab: the stake beside the pool, in halves.
  assert.ok(stake.includes('<div class="account-split"><section class="card account-info account-stake">'));
  // The word "Stake" is said once, by the tab: no page title and no card title repeat it.
  assert.ok(!stake.includes('<h1>')&&!stake.includes('<h2>Stake</h2>')&&!stake.includes('page-title'));
  assert.ok(!stake.includes('account-payment')&&!stake.includes('<h2>Delegated Energy</h2>'));
  // The stake: the title "Stake", TEP with Mint and Redeem on its row, as Deposit and Withdraw stand
  // on the balance's; then the yield with "APY" beside the number, and nothing under it.
  // (Now: headed by what it is; TEP and its worth in two lines, and beside them, as tall as both, a
  // tile of the yield — its name over the number — that opens how it is reckoned over the page;
  // under it the part of the pool; Mint and Redeem last.)
  assert.match(stake,/<section class="card account-info account-stake"><div class="section-heading"><div><h2>Your share of the Energy pool<\/h2><\/div><\/div><div class="stake-rows"><div class="stake-balance"><div class="account-figure"><strong>[^<]* <small class="unit">TEP<\/small><\/strong><span class="small muted">[^<]*<\/span><\/div><span class="tip"><button type="button" class="apy-tile" aria-describedby="apy-tip"><span>APY <i aria-hidden="true">!<\/i><\/span><strong>—<\/strong><\/button><span class="tip-text" id="apy-tip" role="tooltip">[^<]*<\/span><\/span><\/div>/);
  assert.ok(!stake.includes('Pool stake')&&!stake.includes('Estimated APY')&&!stake.includes('<span class="eyebrow">Value</span>'));
  const rows=[stakeCard,at('<h2>Your share of the Energy pool</h2>',stake),at('<small class="unit">TEP</small>',stake),at('class="apy-tile"',stake),at('<small>of the pool</small>',stake),at('data-name="mint"',stake),at('data-name="unmint"',stake)];
  assert.deepEqual([...rows].sort((a,b)=>a-b),rows);
  // Under the balance, the part of the pool — a dash while the pool's TEP are not known; the buttons end the card.
  assert.match(stake,/<div class="account-figure"><strong>— <small>of the pool<\/small><\/strong><\/div><\/div><div class="account-actions stake-actions"><button[^>]*data-name="mint"[^>]*>Mint<\/button><button[^>]*data-name="unmint"[^>]*>Redeem<\/button><\/div><\/section><section class="card pool-card">/);
  // The note of the yield lies over the page and takes no room: shown while its mark is pointed at or has the focus.
  const stakeCss=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  for (const rule of ['.tip-text{display:none;position:absolute;','.tip:focus-within .tip-text{display:block}','@media(hover:hover){.tip:hover .tip-text{display:block}}','.account-info .stake-actions{margin-left:0;','.stake-balance{position:relative;display:flex;align-items:stretch;gap:16px}','background:var(--green);color:#fff;']) assert.ok(stakeCss.includes(rule),rule);
  const appSource=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.ok(appSource.includes("const mark=event.target.closest?.('.tip button');")&&appSource.includes('if (document.activeElement===mark) mark.blur(); else mark.focus();'));
  // Every section has one heading, with no small label above.
  assert.ok(!html.includes('RENTALS IN FORCE')&&!html.includes('ALL MY OPERATIONS'));
  for(const title of ['Payment wallet balance','Delegated Energy','Activity']) assert.ok(html.includes('<div class="section-heading"><div><h2>'+title+'</h2>'),title);
  for(const title of ['Your share of the Energy pool','APY history','Stakes &amp; Rewards']) assert.ok(stake.includes('<div class="section-heading"><div><h2>'+title+'</h2>'),title);
  // The yield is never a zero where there is no history.
  assert.ok(stake.includes('</span><strong>—</strong></button>')&&stake.includes('role="tooltip">Collecting history: at least one day is needed</span>'));
  const earning=renderApp(state({route:'stake',dashboard:{...dashboard,tep:{...dashboard.tep,apy_14d:{status:'available',percent:'7.25',window_ms:14*86400000}}}}));
  assert.ok(earning.includes('</span><strong>7.25%</strong></button>')&&!earning.includes('7,25')&&earning.includes('role="tooltip">By the change of the rate over the last 14 days, staking rewards included</span>'));
  // A shorter history says how long it is.
  const young=renderApp(state({route:'stake',dashboard:{...dashboard,tep:{...dashboard.tep,apy_14d:{status:'available',percent:'3.10',window_ms:86400000+3600000}}}}));
  assert.ok(young.includes('over the last day, staking rewards included'));
  const three=renderApp(state({route:'stake',dashboard:{...dashboard,tep:{...dashboard.tep,apy_14d:{status:'available',percent:'3.10',window_ms:3*86400000}}}}));
  assert.ok(three.includes('over the last 3 days, staking rewards included'));
  // The forms that mint and that leave say how long leaving takes, in the days of the network where it names them.
  assert.equal(exitPeriod({unstake_delay_days:'14'}),'Leaving the pool usually takes 14 days, the unstaking time of the network, and longer while the TRX it needs are rented out: they are released first.');
  assert.match(exitPeriod({unstake_delay_days:'1'}),/usually takes 1 day, the unstaking time of the network, and longer/);
  for(const silent of [{},null,{unstake_delay_days:null},{unstake_delay_days:'0'},{unstake_delay_days:14},{unstake_delay_days:'x'}])
    assert.match(exitPeriod(silent),/^Leaving the pool usually takes the unstaking time of the network, and longer/);
  for(const form of ['mint','unmint']) {
    const opened=renderApp(state({accountForm:form,dashboard:{...dashboard,unstake_delay_days:'14'}}));
    assert.ok(opened.includes('<p class="small muted" data-exit-period>Leaving the pool usually takes 14 days, the unstaking time of the network, and longer'),form);
  }
  assert.ok(!html.includes('data-exit-period'));
  // A dashboard names the days or says null; anything else is not accepted.
  const fullDashboard={...SAID,network_id:network,pool,head:{number:100,time:1794828000000},solid:{number:80,time:1794827940000},open_orders:0,
    energy:{available_energy:'1',delegated_energy_estimate:'1',total_energy_estimate:'2',total_energy_limit:'180000000000',total_energy_weight:'12000000000'},
    tep:{total_supply:'1',total_assets_sun:'1',accounted_liquid_sun:'1',non_liquid_sun:'0',total_reserved_sun:'0',ready_liabilities_sun:'0',
      nav:{numerator_sun:'1',denominator_units:'1',one_tep_units:'1',one_tep_sun:'1'},apy_14d:{status:'insufficient_history',percent:null},apy_daily:[]},
    release_schedule:{points:[],expired_pending_release_sun:'0'}};
  checkDashboard(fullDashboard,{network_id:network,pool});
  checkDashboard({...fullDashboard,unstake_delay_days:'14'},{network_id:network,pool});
  checkDashboard({...fullDashboard,unstake_delay_days:null},{network_id:network,pool});
  assert.throws(()=>checkDashboard({...fullDashboard,unstake_delay_days:'x'},{network_id:network,pool}));
  // Minting says what is received, about; nothing of it waits.
  const minting=renderApp(state({accountForm:'mint'}));
  assert.ok(minting.includes('<span class="muted">I receive</span><strong>≈ '));
  assert.ok(minting.includes('The TEP come to your wallet with the transaction.')&&!minting.includes('Claim after'));
  assert.ok(!minting.includes('Estimate at the current rate'));
  // How the operator states the payments are shared: all its numbers.
  const stated={reward_holders_permille:'300',reward_operator_permille:'700'};
  checkDashboard({...fullDashboard,reward_policy:stated},{network_id:network,pool});
  assert.throws(()=>checkDashboard({...fullDashboard,reward_policy:{...stated,reward_operator_permille:'x'}},{network_id:network,pool}));
  // What that Energy is for is said under its row, after its buttons.
  assert.match(html,/data-name="undelegate"[^>]*>Undelegate<\/button><\/div><p class="small muted row-note">This Energy is used only for your own rental orders: it pays the network fees of their executions\. It is not rented out\.<\/p><\/div>/);
  // More used than there is — a stake just taken back — is nothing available, never a negative number.
  assert.ok(renderApp(state({portfolio:portfolio({deposit_energy:energy({energy_limit:'10',energy_used:'30000'})})})).includes('<strong>0 <small>available</small></strong>'));
  // A node that did not answer is said so and no number is made up; without a deposit the row has no note.
  const silent=renderApp(state({portfolio:portfolio({deposit_energy:NO_ENERGY})}));
  assert.ok(silent.includes('The node temporarily did not return the Energy')&&!silent.includes('of 150,000 Energy'));
  assert.ok(renderApp(state({accountForm:'delegate',portfolio:portfolio({deposit_energy:NO_ENERGY})})).includes('<p class="small muted">Free to delegate from your wallet: —</p>'));
  const none=renderApp(state({portfolio:portfolio({deposit_energy:null})}));
  assert.ok(none.includes('<span class="eyebrow">Energy</span>')&&!none.includes('did not return the Energy'));
});

test('Delegate and Undelegate open their forms under the row; both take Energy and say the stake it takes',()=>{
  const lend=renderApp(state({accountForm:'delegate',forms:{...state().forms,delegate:{amount:'1500'}}}));
  assert.match(lend,/data-name="delegate" aria-expanded="true">Delegate<\/button>/);
  assert.match(lend,/<form class="account-form" data-form="delegate">/);
  assert.ok(lend.includes('Energy to delegate to the payment wallet')&&lend.includes('>Energy</span>'));
  // What the wallet can still delegate is said in the form: its free stake of 500 TRX at 15 Energy a TRX.
  assert.ok(lend.includes('<p class="small muted">Free to delegate from your wallet: 7,500 Energy</p>'));
  assert.equal(lend.split('Free to delegate').length,2);
  assert.ok(!renderApp(state()).includes('Free to delegate from your wallet'));
  // The form opens inside the payment card, before the card of the delegations.
  assert.ok(lend.indexOf('data-form="delegate"')<lend.indexOf('<h2>Delegated Energy</h2>'));
  const minting=renderApp(state({accountForm:'mint'}));
  assert.ok(minting.indexOf('data-form="mint"')>minting.indexOf('stake-actions')&&minting.indexOf('data-form="mint"')<minting.indexOf('</section></div>'));
  // 1,500 Energy at 15 Energy a TRX is 100 TRX of stake.
  assert.ok(lend.includes('≈ 100 TRX of stake at the current network rate.'));
  assert.ok(lend.includes('is not locked: you can take it back at any time')&&lend.includes('What an order reserves for fees does not change.'));
  // The form stands under its own row.
  assert.ok(lend.indexOf('data-form="delegate"')>lend.indexOf('<span class="eyebrow">Energy</span>'));
  // Nothing typed, or no rate known: no estimate is shown.
  assert.ok(!renderApp(state({accountForm:'delegate'})).includes('TRX of stake at'));
  assert.ok(!renderApp(state({accountForm:'delegate',dashboard:null,forms:{...state().forms,delegate:{amount:'1500'}}})).includes('TRX of stake at'));
  const back=renderApp(state({accountForm:'undelegate'}));
  assert.match(back,/<form class="account-form" data-form="undelegate">/);
  assert.ok(back.includes('Energy to take back from the payment wallet'));
  assert.ok(back.includes('Delegated to the payment wallet now: ≈ 30,000 Energy.'));
  assert.ok(!back.includes('data-form="delegate"'));
});

test('the Energy typed becomes a delegation of the stake that gives it, within what the wallet has free and what it has delegated',()=>{
  const rate=dashboard.energy;
  // 15 Energy a TRX: whole TRX of stake, rounded up so that the Energy asked for is given.
  assert.deepEqual(walletInput('delegate',{amount:'1500'},null,energy(),rate),{type:'delegate_energy',amount_sun:'100000000'});
  assert.deepEqual(walletInput('delegate',{amount:'1,501'},null,energy(),rate),{type:'delegate_energy',amount_sun:'101000000'});
  // All the free Energy delegates all the free stake.
  assert.deepEqual(walletInput('delegate',{amount:'7500'},null,energy(),rate),{type:'delegate_energy',amount_sun:'500000000'});
  assert.throws(()=>walletInput('delegate',{amount:'7501'},null,energy(),rate),/at most 7,500 Energy/);
  assert.throws(()=>walletInput('delegate',{amount:'1.5'},null,energy(),rate),/whole amount of Energy/);
  assert.throws(()=>walletInput('delegate',{amount:''},null,energy(),rate));
  assert.throws(()=>walletInput('delegate',{amount:'0'},null,energy(),rate));
  assert.throws(()=>walletInput('delegate',{amount:'1500'},null,energy(),null),/rate of Energy is not known/);
  assert.deepEqual(walletInput('undelegate',{amount:'30000'},null,energy(),rate),{type:'undelegate_energy',amount_sun:'2000000000'});
  assert.deepEqual(walletInput('undelegate',{amount:'15'},null,energy(),rate),{type:'undelegate_energy',amount_sun:'1000000'});
  assert.throws(()=>walletInput('undelegate',{amount:'30001'},null,energy(),rate),/at most 30,000 Energy/);
  // A stake that is not a whole number of TRX gives the Energy of its whole TRX: asking for all of it takes all of it back.
  const odd=energy({delegated_stake_sun:'2000500000'});
  assert.deepEqual(walletInput('undelegate',{amount:'30000'},null,odd,rate),{type:'undelegate_energy',amount_sun:'2000500000'});
  assert.throws(()=>walletInput('undelegate',{amount:'30001'},null,odd,rate),/at most 30,000 Energy/);
  // Where the stake is not known the amount is passed on: the operator checks it against the node.
  for(const unknown of [null,undefined,{source:'unavailable',free_stake_sun:null,delegated_stake_sun:null}]) {
    assert.equal(walletInput('delegate',{amount:'13500'},null,unknown,rate).amount_sun,'900000000');
    assert.equal(walletInput('undelegate',{amount:'135000'},null,unknown,rate).amount_sun,'9000000000');
  }
  // What is wrong is said beside the amount.
  try { walletInput('delegate',{amount:'0.5'},null,energy(),rate);assert.fail('accepted'); } catch(error) { assert.equal(error.field,'amount'); }
});

test('the operator\'s account of the deposit\'s Energy is taken only whole',()=>{
  assert.ok(checkPortfolio(portfolio(),owner));
  assert.ok(checkPortfolio(portfolio({deposit_energy:null}),owner));
  assert.ok(checkPortfolio(portfolio({deposit_energy:NO_ENERGY}),owner));
  for(const bad of [energy({energy_limit:'x'}),energy({free_stake_sun:null}),energy({delegated_stake_sun:'-1'}),energy({source:'guess'}),'150000'])
    assert.throws(()=>checkPortfolio(portfolio({deposit_energy:bad}),owner),JSON.stringify(bad));
});

test('a delegation to the deposit and its return are told in Activity by the stake and its direction',()=>{
  assert.equal(describeOperation({type:'energy',summary:{stake_sun:'50000000',direction:'to_deposit'}}),'+50 TRX of stake delegated to the payment wallet');
  assert.equal(describeOperation({type:'energy',summary:{stake_sun:'20500000',direction:'to_wallet'}}),'−20.5 TRX of stake back from the payment wallet');
});
test('one heading is enough: no small label above a section or page title, and the rent page headings are one style',()=>{
  const rent=renderApp(state({route:'energy'}));
  for (const title of ['Rent Energy','Energy pool','Orders']) assert.ok(rent.includes('<h2>'+title+'</h2>'),title);
  assert.ok(!rent.includes('Rental market')&&!rent.includes('<h2>Energy in the pool'));
  // A label that names a value stays: the payment balance in the rent form.
  assert.ok(rent.includes('PAYMENT BALANCE'));
  for (const route of ['energy','account','tep']) {
const html=renderApp(state({route}));
assert.doesNotMatch(html,/<span class="eyebrow">[^<]*<\/span>\s*<h[123]/,route);
  }
  // The same in every view's source, the operator's and the faucet's included.
  for (const file of ['views.mjs','faucet-view.mjs','operator-view.mjs','operations.mjs']) {
    const source=readFileSync(new URL('../public/'+file,import.meta.url),'utf8');
    assert.doesNotMatch(source,/<span class="eyebrow">[^<]*<\/span><h[123]/,file);
    assert.doesNotMatch(source,/eyebrow:'/,file);
  }
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.ok(!css.includes('.orders-card h2{'));
  // The administrator's tab is called Admin, comes last, after TEP, and has its own colour; its address stays.
  const nav=html=>html.slice(html.indexOf('<nav class="navigation"'),html.indexOf('</nav>'));
  const admin=nav(renderApp(state({isAdmin:true})));
  assert.ok(admin.indexOf('>TEP</a>')<admin.indexOf('>Admin</a>'));
  assert.match(admin,/<a href="#\/operator" class="admin-tab">Admin<\/a>$/);
  assert.ok(!admin.includes('>Operator</a>'));
  assert.match(nav(renderApp(state({isAdmin:true,route:'operator'}))),/<a href="#\/operator" class="active admin-tab" aria-current="page">Admin<\/a>$/);
  assert.ok(!nav(renderApp(state())).includes('Admin'));
  assert.ok(css.includes('.navigation a.admin-tab{')&&css.includes('.navigation a.admin-tab.active{'));
});
test('the balance says what it pays for and that it can be withdrawn',()=>{
  const html=renderApp(state());
  const at=html.indexOf('This TRX pays for your rental orders. What is not reserved for an order can be withdrawn to your wallet.');
  assert.ok(at>0);
  assert.ok(at<html.indexOf('This Energy is used only for your own rental orders'));
});
test('"Max" fills its field without taking the focus from it',()=>{
  // A field in focus is written into and keeps its caret after the number.
  const typed={value:'5',range:null,setSelectionRange(a,b){this.range=[a,b];}};
  fillField(typed,'1799.5',typed);
  assert.equal(typed.value,'1799.5');assert.deepEqual(typed.range,[6,6]);
  // A field out of focus is written into and is not given the caret.
  const idle={value:'',range:null,setSelectionRange(a,b){this.range=[a,b];}};
  fillField(idle,'12',typed);
  assert.equal(idle.value,'12');assert.equal(idle.range,null);
  fillField(null,'1');
  // The button does not take the focus: the page stops its press before the click.
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.match(app,/addEventListener\('mousedown',event=>\{\s*if \(event\.target\.closest\?\.\('\[data-action="form-max"\]'\)\) event\.preventDefault\(\);/);
});
test('"more than you have" follows the typing in every account form, from what the page holds',()=>{
  const s=amount=>({...state({accountForm:'deposit'}),forms:{...state().forms,deposit:{amount}}});
  // The same state (wallet 7 TRX) with another text in the field: the note is there, and is gone.
  assert.ok(renderApp(s('10')).includes('More than you have: 7 TRX in your wallet'));
  assert.ok(!renderApp(s('')).includes('data-over-held'));
  assert.ok(!renderApp(s('2')).includes('data-over-held'));
  // The page is drawn anew on each input of an account form, at once and without a request.
  const app=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8');
  assert.ok(app.includes("if (Object.hasOwn(ACCOUNT_FORMS,form.dataset.form)) { clearTimeout(renderTimer);render();return; }"));
});
test('the review of an operation leaves the network fee to the wallet',()=>{
  // The transaction carries the operator's common fee limit; the dialog does not show it.
  const modal=renderApp({...state({accountForm:'unmint'}),confirm:{kind:'unmint',title:'TEP redeem request',
    details:[['I return','6,000 TEP'],['Estimate','≈ 6,000.220926 TRX']],prepared:{transaction:{raw_data:{fee_limit:1000000000}}}}});
  assert.ok(modal.includes('TEP redeem request'));assert.ok(modal.includes('≈ 6,000.220926 TRX'));
  assert.ok(!modal.includes('fee limit'));assert.ok(!modal.includes('1,000 TRX'));
});
test('the stake tab stands between Energy and Account, with the share of the pool, the pool beside it and its own history',()=>{
  assert.deepEqual(Object.keys(routes).slice(0,3),['energy','stake','account']);
  const nav=renderApp(state({route:'stake'}));
  assert.ok(nav.indexOf('href="#/energy"')<nav.indexOf('<a href="#/stake" class="active" aria-current="page">Stake</a>'));
  assert.ok(nav.indexOf('href="#/stake"')<nav.indexOf('href="#/account"'));
  // The part of the pool: exact to four decimals of a percent, never a zero for a holder.
  assert.equal(poolShare('2500000000000000000','1000000000000000000000'),'0.25');
  assert.equal(poolShare('1000000000000000000000','1000000000000000000000'),'100');
  assert.equal(poolShare('333333333333333333','1000000000000000000000'),'0.0333');
  assert.equal(poolShare('1','1000000000000000000000'),'<0.0001');
  assert.equal(poolShare('0','1000000000000000000000'),'0');
  for (const none of [[null,'1'],['1',null],['1','0'],['x','1']]) assert.equal(poolShare(...none),null);
  // 1,000 TEP of 4,000 worth 1,000 TRX: a quarter of the pool, 15,000 Energy at 15 Energy a TRX.
  const held=renderApp(state({route:'stake',tep:{estimated_value_sun:'1000000000'},
portfolio:{...portfolio(),account:account({balance:'1000000000000000000000',deposit_energy:energy()})},
dashboard:{...dashboard,energy:{...dashboard.energy,total_energy_estimate:'60000'},tep:{...dashboard.tep,total_supply:'4000000000000000000000',
  apy_daily:[{from_ms:1794655200000,to_ms:1794741600000,percent:'4.00',energy_sold:'0'},{from_ms:1794741600000,to_ms:1794828000000,percent:'-2.00',energy_sold:'0'}]}}}));
  assert.ok(held.includes('<strong>25% <small>of the pool</small></strong><span class="small muted">≈ 15,000 Energy at the current network rate</span>'));
  // Beside it the pool: all its TEP, all its Energy, and its yield by day.
  assert.ok(held.includes('<span class="eyebrow">Total TEP</span><strong>4,000</strong>')&&held.includes('<span class="eyebrow">Total Energy</span><strong>60,000</strong>'));
  assert.ok(held.includes('aria-label="Yield of the pool and Energy sold by day"')&&held.includes('<h2>APY history</h2>')&&!held.includes('<h2>Pool</h2>'));
  // The two totals stand on one line.
  assert.ok(held.includes('<div class="account-row pool-figures pool-pair"><div class="account-figure"><span class="eyebrow">Total TEP</span>'));
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.ok(css.includes('.pool-pair{flex-wrap:nowrap;gap:10px 20px}')&&css.includes('.pool-pair .account-figure{flex:1 1 0;min-width:0}'));
  // Its history is the mints and redeems only, under its own name.
  assert.ok(held.includes('<h2>Stakes &amp; Rewards</h2>')&&!held.includes('<h2>Activity</h2>'));
  // A visitor not signed in sees the pool and the way in.
  const guest=renderApp(state({route:'stake',owner:null}));
  assert.ok(!guest.includes('<h1>')&&guest.includes('Connect TronLink')&&guest.includes('<h2>APY history</h2>')&&!guest.includes('Stakes &amp; Rewards'));
});
test('the yield by day is a line with a point a day; the Energy sold stands under it as bars with their own axis',()=>{
  assert.ok(apyChart(undefined).includes('The yield by day is shown after the first day of history.'));
  assert.ok(apyChart([]).includes('chart-none'));
  const count=(html,mark)=>html.split(mark).length-1;
  const chart=apyChart([{from_ms:0,to_ms:86400000,percent:'4.00',energy_sold:'0'},{from_ms:86400000,to_ms:172800000,percent:'-2.00',energy_sold:'0'}]);
  // One line through a point for each day; no bar on a day without sales.
  assert.equal(count(chart,'<polyline class="chart-line" '),1);assert.equal(count(chart,'<circle class="chart-dot" '),2);
  assert.equal(count(chart,'<rect class="chart-bar" tabindex'),0);
  assert.ok(chart.includes('>APY</text>')&&!chart.includes(' Energy sold</title>'));
  // The axis says the lowest, zero and the highest; each point says its day and value.
  for (const mark of ['>-2%</text>','>0%</text>','>4%</text>',': 4% a year</title>',': -2% a year</title>']) assert.ok(chart.includes(mark),mark);
  // The points stand on the line, the higher value higher on the page.
  const dots=[...chart.matchAll(/<circle class="chart-dot" tabindex="0" cx="([^"]+)" cy="([^"]+)" r="4"/g)].map(m=>m.slice(1).map(Number));
  assert.ok(dots[0][0]<dots[1][0]&&dots[0][1]<dots[1][1]);
  assert.ok(chart.includes('points="'+dots.map(d=>d.join(',')).join(' ')+'"'));
  // One day is a point without a line; a day of no change still has its point.
  const single=apyChart([{from_ms:0,to_ms:86400000,percent:'0.00',energy_sold:'0'}]);
  assert.equal(count(single,'<polyline'),0);assert.equal(count(single,'<circle class="chart-dot" '),1);assert.ok(single.includes('>1%</text>'));
  // No more than fourteen days are drawn.
  const many=apyChart(Array.from({length:20},(_,i)=>({from_ms:i*86400000,to_ms:(i+1)*86400000,percent:'1.00',energy_sold:'0'})));
  assert.equal(count(many,'<circle class="chart-dot" '),14);
  // With sales: a bar a day up from the foot, the most as tall as the chart, on the right axis.
  const selling=apyChart([{from_ms:0,to_ms:86400000,percent:'4.00',energy_sold:'500000'},{from_ms:86400000,to_ms:172800000,percent:'2.00',energy_sold:'1000000'},
    {from_ms:172800000,to_ms:259200000,percent:'3.00',energy_sold:'0'}]);
  const bars=[...selling.matchAll(/<rect class="chart-bar" tabindex="0" x="[^"]+" y="([^"]+)" width="([^"]+)" height="([^"]+)"/g)].map(m=>m.slice(1).map(Number));
  // A day without sales has no bar.
  assert.equal(bars.length,2);
  assert.ok(Math.abs(bars[0][2]*2-bars[1][2])<1e-9&&Math.abs(bars[0][0]+bars[0][2]-(bars[1][0]+bars[1][2]))<1e-9);
  assert.ok(bars.every(b=>b[1]<=36));
  for (const mark of ['>1,000,000</text>','>500,000</text>',': 1,000,000 Energy sold</title>','>Energy sold</text>','aria-label="Yield of the pool and Energy sold by day"']) assert.ok(selling.includes(mark),mark);
  // The bars are drawn first: the line and its points stand over them.
  assert.ok(selling.indexOf('<rect class="chart-bar" tabindex')<selling.indexOf('<polyline')&&selling.indexOf('<polyline')<selling.indexOf('<circle'));
  // The dashboard tells the sales of every day as a whole number, and nothing else.
  const board={...SAID,network_id:network,pool,head:{number:100,time:1794828000000},solid:{number:80,time:1794827940000},open_orders:0,
    energy:{available_energy:'1',delegated_energy_estimate:'1',total_energy_estimate:'2',total_energy_limit:'180000000000',total_energy_weight:'12000000000'},
    tep:{total_supply:'1',total_assets_sun:'1',accounted_liquid_sun:'1',non_liquid_sun:'0',total_reserved_sun:'0',ready_liabilities_sun:'0',
      nav:{numerator_sun:'1',denominator_units:'1',one_tep_units:'1',one_tep_sun:'1'},apy_14d:{status:'insufficient_history',percent:null},apy_daily:[]},
    release_schedule:{points:[],expired_pending_release_sun:'0'}};
  const day=more=>({...board,tep:{...board.tep,apy_daily:[{from_ms:1,to_ms:2,percent:'1.50',...more}]}});
  checkDashboard(day({energy_sold:'12'}),{network_id:network,pool});
  for (const bad of [{},{energy_sold:null},{energy_sold:'-1'},{energy_sold:'x'},{energy_sold:'1',percent:'x'},{energy_sold:'1',to_ms:1}]) assert.throws(()=>checkDashboard(day(bad),{network_id:network,pool}));
});
