import {escapeHtml as e,formatUnits as amount,short,number,statusInfo,tronAddress} from './format.mjs';
import {faucetRequestActive} from './faucet.mjs';
function statusPill(status) {const [label,kind]=statusInfo(status);return '<span class="status '+kind+'">'+e(label)+'</span>';}
function copy(value,label=null) {value=tronAddress(value||'');return '<button type="button" class="copy-link" data-action="copy" data-value="'+e(value)+'"><code>'+e(label||value||'—')+'</code><span aria-hidden="true">⧉</span></button>';}
function requestCard(request,loading) {
  if (!request) return '<section class="card"><h2>Transfer status</h2><div class="empty"><h3>'+(loading?'Getting the faucet state…':'A new request will appear here')+'</h3><p>The amount, the real txID and the blockchain confirmation will be shown.</p></div></section>';
  const milestones=['Preparation','Sent','In a block','Solid'];
  const stage=({queued:0,signing:0,submitted:1,included:2,solid:3})[request.status]??0;
  const unsure=['submission_unknown','reconciliation_required'].includes(request.status);
  return '<section class="card"><div class="section-heading"><div><h2>'+e(amount(request.amount_sun,6,6))+' TRX to your wallet</h2></div>'+statusPill(request.status)+'</div>'+
    '<div class="ticket-stages faucet-stages">'+milestones.map((label,index)=>'<span class="'+(request.status!=='rejected'&&index<=stage?'done':'')+'">'+label+'</span>').join('')+'</div>'+
    '<div class="detail-row"><span>Request</span>'+copy(request.request_id,short(request.request_id,12))+'</div>'+
    '<div class="detail-row"><span>Transaction</span>'+(request.txid?copy(request.txid,short(request.txid,12)):'<span>Not created yet</span>')+'</div>'+
    (['included','solid'].includes(request.status)&&request.block_number!==null&&request.block_number!==undefined?'<div class="detail-row"><span>Block</span><strong>'+e(number(request.block_number))+'</strong></div>':'')+
    '<p class="small muted faucet-status-note">'+(unsure?'The result of sending is being reconciled. No repeated payout is created; the same request is being checked.':request.status==='solid'?'The transfer is confirmed as final. The balance shown is the real state of the wallet.':request.status==='included'?'The transfer is included in a block. Waiting for the final confirmation.':request.status==='rejected'?'This payout was rejected. A new request can be created after checking the current limit.':'The payout is being processed. The balance will update after the transfer is actually included in a block.')+'</p>'+
    '<button type="button" class="button secondary" data-action="refresh">Check status</button></section>';
}
export function renderTestTrxPage(state) {
  const heading='<div class="page-title"><div><h1>Test TRX</h1><p>Get native TRX to try Energy rental and TEP operations.</p></div></div>';
  if (!state.owner) return heading+'<section class="card"><div class="empty"><h3>Choose the wallet to receive</h3><p>Connect TronLink and confirm the address. The faucet will send TRX to exactly this wallet.</p><button type="button" class="button primary" data-action="connect">Connect TronLink</button></div></section>';
  const info=state.faucet,request=state.faucetRequest||info?.active_request||null;
  const recipient=state.displayAddress||state.owner;
  const balance=info?info.wallet_balance_sun:state.portfolio?.wallet?.trx_balance_sun;
  const enabled=Boolean(info?.enabled&&info.test_only===true),active=faucetRequestActive(request);
  let funded=false;try{funded=BigInt(info?.max_request_sun||'0')>0n;}catch{}
  const disabled=state.busy||!enabled||!funded||active||state.faucetError;
  // `faucetError`: the last read of the faucet failed. It is not told here (a lost
  // connection is in the account line, anything else in the console); the last
  // balance stays, said as such, and no payout is offered until a read succeeds.
  return heading+
    '<div class="two-column"><section class="stat accent faucet-balance"><span class="eyebrow">'+(state.faucetError?'LAST BALANCE RECEIVED':'IN THE WALLET NOW')+'</span><div class="stat-value">'+e(amount(balance,6,6))+'<span>TRX</span></div><p class="muted">'+(balance===null||balance===undefined?'The node has not returned the balance yet':'These are real native TRX in our private network')+'</p><div class="faucet-recipient"><span>Recipient</span>'+copy(recipient)+'</div><p class="small faucet-balance-note">After the payout you can top up the payment deposit for rentals or put TRX into the pool to mint TEP.</p><div class="button-row"><a class="button secondary" href="#/account">Account</a></div></section>'+
    '<section class="card"><h2>How many TRX to add?</h2><p class="muted">Enter the amount of the transfer, not the desired final balance. Your current balance is not debited.</p><form data-form="faucet"><label class="field"><span>Receive additionally</span><div class="input-wrap"><input id="field-amount" name="amount" type="text" inputmode="decimal" autocomplete="off" value="'+e(state.forms.faucet?.amount||'')+'" placeholder="For example, 1000" required><span>TRX</span></div></label>'+
    '<p class="small muted">Available per request: '+e(amount(info?.max_request_sun,6,6))+' TRX. The smallest step is 0.000001 TRX.</p>'+
    (active?'<div class="form-note">The previous payout is still being processed. The status updates without sending again.</div>':!info?'<div class="form-note">Waiting for a verifiable faucet state.</div>':!enabled?'<div class="form-note">The test faucet is switched off. Payouts are available only in the private Teptron network.</div>':!funded?'<div class="form-note">The faucet has no free amount for a new payout right now.</div>':'<div class="form-note">Check the network, the amount and the recipient once more before sending. No transaction signature by your wallet is needed.</div>')+
    '<button class="button primary wide" type="submit"'+(disabled?' disabled':'')+'>Get TRX</button></form></section></div>'+requestCard(request,!info&&!state.faucetError);
}
