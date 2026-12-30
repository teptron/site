import test from 'node:test';
import assert from 'node:assert/strict';
import {withdrawalSigningMessage,validatePreparedWithdrawal} from '../public/signing.mjs';
import {withdrawInput,withdrawableDeposit,withdrawMaxInput} from '../public/forms.mjs';
import {describeOperation,OP_LISTS} from '../public/operations.mjs';
import {depositTotals,withdrawalFee} from '../public/views.mjs';

const OWNER='41'+'aa'.repeat(20),DEPOSIT='41'+'bb'.repeat(20),POOL='41'+'11'.repeat(20),NETWORK='22'.repeat(32);
const NOW=1700000000000;
// As the operator returns it: integers as JSON numbers.
const withdrawal=()=>({request_id:'web-withdraw-1',network_id:NETWORK,pool:POOL,owner:OWNER,deposit:DEPOSIT,
  amount_sun:7500000,ref_block_bytes:'0a0b',ref_block_hash:'0102030405060708',timestamp_ms:NOW,expiration_ms:NOW+300000});
// The same text the signer's own test fixes.
const TEXT='TEP deposit withdrawal UTF-8 v1\nAuthorize one transfer from my payment deposit to my own wallet:\n'+
  'request_id: web-withdraw-1\nnetwork_id: '+NETWORK+'\npool: '+POOL+'\nowner: '+OWNER+'\ndeposit: '+DEPOSIT+'\namount_sun: 7500000\n'+
  'ref_block_bytes: 0a0b\nref_block_hash: 0102030405060708\ntimestamp_ms: 1700000000000\nexpiration_ms: 1700000300000';
const prepared=(change={})=>({withdrawal:withdrawal(),signing_message:TEXT,signing_mode:'utf8',signature_scheme:'tip191_utf8_v1',
  withdrawable_sun:'9000000',network_fee_sun:'1000000',...change});
const scope=(change={})=>({request_id:'web-withdraw-1',network_id:NETWORK,pool:POOL,owner:OWNER,deposit:DEPOSIT,amount_sun:'7500000',...change});

test('the wallet is shown the signer\'s exact withdrawal text',()=>{
  assert.equal(withdrawalSigningMessage(withdrawal()),TEXT);
  assert.equal(validatePreparedWithdrawal(prepared(),scope(),NOW+1000),TEXT);
});

test('a prepared withdrawal that differs from what was asked is not signed',()=>{
  for (const change of [{amount_sun:'7500001'},{owner:'41'+'cc'.repeat(20)},{deposit:'41'+'cc'.repeat(20)},{pool:'41'+'12'.repeat(20)},
    {network_id:'23'.repeat(32)},{request_id:'web-withdraw-2'}])
    assert.throws(()=>validatePreparedWithdrawal(prepared(),scope(change),NOW+1000),JSON.stringify(change));
  // The text and the fields must be the same thing.
  const other=prepared();other.withdrawal.amount_sun=9000000;
  assert.throws(()=>validatePreparedWithdrawal(other,scope({amount_sun:'9000000'}),NOW+1000));
  // No room for a field the text does not show, such as another recipient.
  const extra=prepared();extra.withdrawal.to='41'+'cc'.repeat(20);
  assert.throws(()=>validatePreparedWithdrawal(extra,scope(),NOW+1000));
  assert.throws(()=>validatePreparedWithdrawal(prepared({signing_mode:'hex'}),scope(),NOW+1000));
  assert.throws(()=>validatePreparedWithdrawal(prepared({signing_message:'ab'.repeat(32)}),scope(),NOW+1000));
  // Expired, or valid for longer than the signer allows.
  assert.throws(()=>validatePreparedWithdrawal(prepared(),scope(),NOW+300000));
  const long=prepared();long.withdrawal.expiration_ms=NOW+600001;
  long.signing_message=withdrawalSigningMessage(long.withdrawal);
  assert.throws(()=>validatePreparedWithdrawal(long,scope(),NOW+1000));
});

test('the form offers the free balance less the transfer fee',()=>{
  assert.equal(withdrawableDeposit(null),null);
  assert.equal(withdrawableDeposit('0'),'0');
  assert.equal(withdrawableDeposit('1000000'),'0');
  assert.equal(withdrawableDeposit('10000000'),'9000000');
  assert.deepEqual(withdrawInput({amount:'7.5'},'10000000'),{amount_sun:'7500000'});
  assert.deepEqual(withdrawInput({amount:'9'},'10000000'),{amount_sun:'9000000'});
  assert.throws(()=>withdrawInput({amount:'9.000001'},'10000000'));
  assert.throws(()=>withdrawInput({amount:'0'},'10000000'));
  assert.throws(()=>withdrawInput({amount:'1'},null));
});

test('"Maximum" fills in exactly what can be withdrawn',()=>{
  assert.equal(withdrawMaxInput(null),null);
  assert.equal(withdrawMaxInput('500000'),'0');
  assert.equal(withdrawMaxInput('8458536400'),'8457.5364');
  assert.equal(withdrawMaxInput('1234000001'),'1233.000001');
  assert.equal(withdrawMaxInput('6000000'),'5');
  // What it fills in is accepted by the form as the same number of sun.
  for (const free of ['8458536400','1234000001','6000000','1000001'])
    assert.equal(withdrawInput({amount:withdrawMaxInput(free)},free).amount_sun,withdrawableDeposit(free));
});

test('with the operator\'s fee the form offers down to zero',()=>{
  // Nothing held and free Bandwidth: nothing is kept, the whole free balance can leave.
  assert.equal(withdrawableDeposit('732000','0'),'732000');
  assert.equal(withdrawMaxInput('732000','0'),'0.732');
  assert.deepEqual(withdrawInput({amount:'0.732'},'732000','0'),{amount_sun:'732000'});
  // The fee in full, while something is held or without Bandwidth: the bytes burnt are kept, and only they.
  assert.equal(withdrawableDeposit('732000','280000'),'452000');
  assert.throws(()=>withdrawInput({amount:'0.452001'},'732000','280000'));
  assert.equal(withdrawableDeposit('200000','280000'),'0');
  // Unknown fee: 1 TRX as before.
  assert.equal(withdrawableDeposit('732000',null),'0');
  assert.equal(withdrawalFee({account:{deposit_energy:{withdrawal_fee_sun:'0'}}}),'0');
  assert.equal(withdrawalFee({account:{deposit_energy:{withdrawal_fee_sun:null}}}),null);
  assert.equal(withdrawalFee(null),null);
});

test('money on its way out is shown and is not offered a second time',()=>{
  const totals=depositTotals({account:{deposits:{d:{balanceSun:'10000000',reserved_sun:'2000000',release_reserved_sun:'1500000',withdrawing_sun:'3000000',available_sun:'5000000'}}}});
  assert.equal(totals.withdrawing,'3000000');assert.equal(totals.releases,'1500000');
  assert.equal(withdrawableDeposit(totals.available),'4000000');
  assert.throws(()=>withdrawInput({amount:'4.5'},totals.available));
});

test('a withdrawal is listed with the deposit operations',()=>{
  assert.ok(OP_LISTS.history.pick.includes('withdraw'));
  assert.match(describeOperation({type:'withdraw',summary:{assets_sun:'7500000'}}),/7[.,]5.*TRX from the payment wallet/);
});
