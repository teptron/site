// The wiki: what a holder of TEP and what a renter of Energy asks before trusting the pool,
// each question a heading that opens its answer. Nothing is done here. What it says about the
// safety of funds is what the contract and the operator's code enforce, no more; what they do
// not promise is said as plainly. The numbers are the network's and the pool's of the moment.
import {escapeHtml as e,formatUnits as amount,number} from '../format.mjs';
import {timeSpan,exitPeriod,apyLabel,apyNote} from '../pool-words.mjs';
import {live} from './text.mjs';
// Said to both: the rules are to be fixed for good once the contract is final.
const IMMUTABLE='The contract will be made immutable: once it is final, no key will be able to change its rules.';
export const HOLDERS={name:'holders',title:'For TEP holders',items:({dashboard:d})=>{
    const tep=d?.tep, rate=tep?.nav?.one_tep_sun, apy=apyLabel(tep);
    // The holders' part of every payment, said once the operator has set one; and how often
    // what came in is counted to the holders, where the pool has a rewards contract.
    const permille=d?.reward_policy.reward_holders_permille??'0';
    const part=BigInt(permille)>0n?amount(permille,1,1)+'%':null;
    const every=d?.rewards.contract?timeSpan(d.rewards.period_seconds):null;
    const days=d?.unstake_delay_days, unstake=typeof days==='string'&&/^[1-9][0-9]{0,3}$/.test(days)?days+(days==='1'?' day':' days'):null;
    return [
      ['tep','What is TEP?',[
        'The pool is a contract on the TRON network. It stakes TRX and rents out the Energy the stake gives. TEP is its share token: it says what part of the pool is yours.',
        'The pool has a rate, TRX for 1 TEP'+(rate!=null?': now '+live(amount(rate,6,6)+' TRX'):'')+'. Income is added to the pool without new TEP being issued, so the rate grows with it.']],
      ['custody','Where are my TRX kept?',[
        'In the pool contract, staked there. Not in the operator&rsquo;s wallet. Every deposit and exit is signed by your wallet; the site never receives your keys.',
        'They leave the contract in one way: as the payout of an exit, to the address that asked for it. It can go to no other address.',
        'The operator&rsquo;s key delegates Energy for paid orders, votes with the stake and adds income to the pool. It cannot take the TRX behind TEP.',
        IMMUTABLE]],
      ['less','Can I get back fewer TRX than I put in?',[
        'The contract takes nothing from the pool: no fee on entering or leaving, no charge on the stake. So the rate of TEP does not go down.',
        'Amounts are rounded down, by a fraction too small to see. You pay the network fee of your own transactions.',
        'The yield is not promised. And the TRX of an exit are fixed when you ask for it: they earn nothing while you wait for the payout.']],
      ['yield','Where does the yield come from?',[
        'One source is held by the contract: the staking rewards. The pool votes with its stake, and what the network pays for the votes goes into the pool. It can be sent nowhere else: exits that wait are paid from it first, and the rest is staked again and gives the pool more Energy.',
        'The other is what renters pay for Energy. The pool contract splits every payment in the transaction that delivers the Energy: a part goes to the rewards contract of the holders, the rest to the operator. The operator sets the part'+(part?': now '+live(part)+' of every payment':'')+'. It can change, and can be nothing.',
        'What comes into the rewards contract is counted to the holders of TEP'+(every?' every '+live(every.replace(/^1 /,'')):'')+', by the balances they held at the count before. The operator&rsquo;s service keeps this count, not the contract. The contract pays a holder only against a statement of the count signed by the operator&rsquo;s key: never more than it says, and never while more is counted in all than came in.',
        'What one rental pays the holders is not counted at once: it is spread evenly over the time of the rental.',
        'The operator can also add TRX of its own part to the pool: no new TEP are issued, so the rate of TEP grows.',
        (apy!=='—'?'The yield now: '+live(apy+' a year')+', ':'The yield is not known yet: ')+e(apyNote(tep).replace(/^./,c=>c.toLowerCase()))+'. It is an estimate, not a promise: both sources are in it, taken to a year without compounding.']],
      ['rewards','How do I take my rewards?',[
        'On the <a class="inline-link" href="#/stake">Stake</a> tab, with Claim. The TRX come from the rewards contract to your address; your wallet signs the transaction and pays its network fee.',
        'You take them when you like. What was counted to you stays yours if you later send or return your TEP.',
        'A claim needs a statement the operator&rsquo;s key has just signed. It holds for ten minutes at most: it ends sooner when the administrator sets the operator anew or voids the statements given. The site gets a new one for each claim. Without the operator there is none.']],
      ['enter','How do I get TEP?',[
        'On the <a class="inline-link" href="#/stake">Stake</a> tab you deposit TRX and the pool stakes them. The TEP are counted at the rate of that moment.',
        'They are in your wallet with the same transaction: yours to hold, send or return.']],
      ['leave','How long does leaving take?',[
        'You return TEP and the pool unstakes the TRX behind them. '+e(exitPeriod(d)),
        'An exit can be turned back until its group is closed. That happens when the unstaking for it begins, or when the pool has the TRX for every exit already. The TEP come back to your wallet at the rate of that moment.']],
      ['alone','Can I get my TRX back if the site and the operator are gone?',[
        'Yes. Every step of an exit is a function of the contract that any address can call. None needs this site, the operator or an administrator. Rewards you have not claimed are another matter: a claim needs the operator&rsquo;s signature.',
        'You return your TEP to the contract from your wallet. Within minutes the stake your exit needs cannot be delegated to new rentals.',
        'Stake that is rented out comes back when its rental ends: anyone can undelegate it then. Anyone can start the unstaking; after the network&rsquo;s '+(unstake?live(unstake):'unstaking time')+' anyone can collect the TRX and send your payout, and it goes only to your address.',
        'The pool may have the TRX for your exit already. Then nothing is unstaked for it, and settleEpochs closes its group and marks it ready. It does so once there are TRX for every exit; if the contract does not say yet that the group is ready, call it again later.',
        'If a contract holds the TEP, it must accept TRX: one that refuses them cannot be paid.',
        'All of it is on the blockchain. The contract, your exit and the rentals with their ends can be read from any TRON node or explorer. The functions, in order: unmint, endLease, unstake, collectUnfrozen, settleEpochs, withdraw.']]];
  }};
// The discount of the pool in words: nothing where there is none.
function discountSaid(terms) {
  const part=(share,of,until)=>BigInt(share)>0n?['up to '+live(amount(share,1,1)+'%')+' for '+of+', whole from '+live(until)]:[];
  const parts=[...part(terms.discount_amount_permille,'the amount',amount(terms.discount_full_amount_sun,6,6)+' TRX'),
    ...part(terms.discount_term_permille,'the period',timeSpan(terms.discount_full_term_seconds))];
  return parts.length?['There is a discount: '+parts.join(', and ')+'. Below that it grows evenly. Each delivery has the discount of what it pays and of the time it has left: one large order gets more than many small ones, and one delivered whole more than one in parts.']:[];
}
export const RENTERS={name:'renters',title:'For renters',items:({dashboard:d})=>{
    const terms=d?.rental_terms, cost=d?.fill_cost, floor=d?.minimum_price_sun_per_million_energy_day;
    const recovery=timeSpan(terms?.recovery_seconds);
    const minimum=floor&&BigInt(floor)>0n?amount(floor,6,6)+' SUN':null;
    return [
      ['price','How is the price of Energy counted?',[
        'You name the price yourself, in SUN per 1 Energy per day. The order with the higher price is served first; of orders at one price, the one placed earlier.',
        'Payment = Energy × price × days charged. The days charged are the rental period'+(recovery?' and '+live(recovery)+' more':' and the recovery time')+': used Energy takes that long to come back, and the stake behind it cannot be rented again sooner.',
        (minimum?'The lowest price the pool takes now: '+live(minimum)+' per 1 Energy per day. ':'The pool has no lowest price now. ')+
          (terms?'The smallest order: '+live(number(terms.min_order_energy)+' Energy')+'.':''),
        ...(terms?discountSaid(terms):[]),
        'You pay only for what was delivered. What an order did not spend stays in your payment wallet.']],
      ['fees','What else do I pay?',[
        'The network fee of each delivery. It is paid from your payment wallet, because the delivery is sent from it. On a small order it can be more than the payment for the Energy.',
        (cost?'At the network&rsquo;s prices now: up to '+live(amount(cost.first_fee_limit_sun,6,2)+' TRX')+' for the Energy of the first delivery of an order and up to '+live(amount(cost.next_fee_limit_sun,6,2)+' TRX')+' for that of each next one, and '+live(amount(cost.network_fee_sun,6,2)+' TRX')+' set aside for the Bandwidth of each. ':'')+
          'Energy and Bandwidth are paid apart. Energy delegated to the payment wallet pays for the Energy first; TRX is burnt only for what it does not cover. You can delegate it from your own stake, or rent it here with the payment wallet&rsquo;s address as the receiver. It does not pay for the Bandwidth. For that the network first checks the wallet&rsquo;s staked or delegated Bandwidth, then its free allowance. If neither covers the transaction, the wallet pays for Bandwidth in TRX.',
        'When the rental is over, one transaction gives the Energy back to the pool. It is sent from your payment wallet, once. An amount is held for it with each order'+(cost?': now up to '+live(amount(cost.release_budget_sun,6,2)+' TRX')+', of which about '+live(amount(cost.release_cost_sun,6,2)+' TRX')+' is expected to be spent':'')+'. What is not spent is free again.',
        'If the transaction fails, for example because somebody else released the rental first, its fee is still paid by you, never more than the amount held; nothing more is taken from you for the release.']],
      ['locked','Can the Energy be taken back before the end?',[
        'No. The contract refuses to reduce or shorten a rental until its end: neither the operator nor anyone else can take it back sooner.',
        'Payment and delivery are one transaction. Either both happen or neither: a payment is never taken for Energy that did not arrive.',
        'What is delegated to you is stake of the pool. The Energy it gives is the network&rsquo;s figure for that stake and moves a little with the network.',
        'After the end the stake returns to the pool.',
        IMMUTABLE]],
      ['renew','Can a rental run longer?',[
    'Yes. An order is for at most 30 days. While its rental runs, whoever pays for it can renew it at any time, and again and again, to end up to 31 days from that moment: on the <a class="inline-link" href="#/account">Account</a> tab, with Renew.',
    'You pay for the days added: Energy × price × days, less the discount. The price is that of your order, or the lowest the pool takes now if that is higher. The recovery time is not charged again: no new Energy is delivered, the same Energy stays longer.',
    'A renewal is one transaction from your payment wallet, and it does not wait: what cannot be done now is refused with the reason. If the transaction fails, nothing is paid for the days, but its network fee is spent.',
    'It can also be renewed by itself. Tick &ldquo;Renew automatically&rdquo; in a new order, or later with Renew on the Account tab, and say how many times: each time it is for the period of the order again, at the price you signed, and all together for 90 days at most. The TRX for all of them, with the network fees, are held in your payment wallet from the start.',
    'Each renewal is paid shortly before the rental ends. You can change the number or switch it off at any time; what is held for the renewals not made is then free. It stops by itself, and frees the rest, when the pool has no stake for it, when a renewal fails, or when somebody else ends the rental.']],
  ['wallet','What is the payment wallet?',[
        'An address of your own inside the pool&rsquo;s service. You top it up, and your orders are paid from it.',
        'Its key is kept by the operator, not by you, and the contract does not know your orders. It is the operator&rsquo;s service that checks each payment from it against the order your wallet signed: the receiver, the Energy, the price, the period, the fee limit and the date it ends.',
        'What is not reserved for an order can be withdrawn, and only to your own address. Keep there what your orders need.']],
      ['parts','Can my order be filled in parts?',[
        'Only if you allow it. An order is delivered whole unless you set &ldquo;Max partial executions&rdquo; in it; then it may arrive in up to that many parts, as the pool has free stake. An order that is renewed automatically always comes whole.',
        'The number is a limit, not a plan. Each time the pool delivers as much as it can: an order that allows 10 parts may well arrive in one.',
        'The number sets two things. The smallest part is your Energy divided by it'+(terms?', and cannot be under '+live(number(terms.min_part_energy)+' Energy'):'')+'; a delivery never leaves less than that either, so the last of the order comes whole. And the fee reserve of the order grows with it: every part is a delivery of its own and pays its own network fee.',
        'You pay for each part as it arrives. All parts end together with the first: a later one is shorter, and its price is for the time left. What has not arrived by the middle of the period does not come any more, and the rest of the order ends.']],
      ['cancel','Can I cancel an order?',[
        'Yes, at any time, and one that is partly delivered too.',
        'What was delivered stays with you until its end. What the order had not spent is free again; it never left your payment wallet. Only the amount for the release of what was delivered is held until that rental is over. If nothing was delivered, it is free at once.',
        'A delivery already sent to the network cannot be called back: it may still arrive and be paid, or expire. What it holds stays reserved until that is known.',
        'An order that is not filled in time ends by itself in the same way. So does one whose Energy has come to need more stake than you signed for.']]];
  }};
