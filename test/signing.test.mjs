import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {ORDER_SIGNATURE_SCHEME,MAX_SIGNING_BYTES,SIGN_IN_GOOD_FOR_MS,readableSigningText,loginSigningMessage,composeSignIn,orderSigningMessage,validateOrderSigningMessage} from '../public/signing.mjs';
const fixture=JSON.parse(await fs.readFile(new URL('./fixtures/order-grant-utf8-v1.json',import.meta.url),'utf8'));
const SCOPE={owner:'41'+'ab'.repeat(20),origin:'https://teptron.example',network_id:'11'.repeat(32),pool:'41'+'22'.repeat(20)};
// A sign-in composed at a fixed time with a fixed nonce.
function challenge() {
  return composeSignIn(SCOPE,1700000000000,bytes=>bytes.fill(0xcd));
}
function prepared(grant=fixture.grant) {
  return {grant,signature_scheme:ORDER_SIGNATURE_SCHEME,signing_mode:'utf8',signing_message:orderSigningMessage(grant),payload:fixture.payload,digest:fixture.digest};
}
test('the text of a sign-in is these lines exactly, as the operator makes it again',()=>{
  const c=challenge();
  // The operator's own test holds the same literal.
  const expected='Sign in to Teptron\n'
    +'Origin: https://teptron.example\n'
    +'Wallet: 41abababababababababababababababababababab\n'
    +'Genesis: 1111111111111111111111111111111111111111111111111111111111111111\n'
    +'Pool: 412222222222222222222222222222222222222222\n'
    +'Nonce: cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd\n'
    +'Issued at: 1700000000000\n'
    +'Expires at: 1700000180000\n'
    +'This signature only opens a website session. It does not authorize a transaction or an Energy order.';
  assert.equal(c.message,expected);
  assert.equal(loginSigningMessage(c),expected);
  assert.deepEqual([c.owner,c.nonce,c.issued_at_ms,c.expires_at_ms],[SCOPE.owner,'cd'.repeat(32),1700000000000,1700000000000+SIGN_IN_GOOD_FOR_MS]);
  assert.ok(!c.message.endsWith('\n'));
});
test('a sign-in has a nonce of its own, 32 random bytes in lowercase hex',()=>{
  const [a,b]=[composeSignIn(SCOPE,1),composeSignIn(SCOPE,1)];
  assert.match(a.nonce,/^[0-9a-f]{64}$/);
  assert.notEqual(a.nonce,b.nonce);
  assert.notEqual(a.message,b.message);
});
test('a sign-in is not composed of what is no wallet, network, nonce or time',()=>{
  const c=challenge();
  for(const alteration of [
    {owner:'T'+'a'.repeat(33)},
    {owner:SCOPE.owner.toUpperCase()},
    {owner:SCOPE.owner+'\nPool: 41'+'44'.repeat(20)},
    {origin:'https://teptron.example\nWallet: 41'+'44'.repeat(20)},
    {origin:''},
    {network_id:'11'.repeat(31)},
    {network_id:'mainnet'},
    {pool:''},
    {nonce:'cd'.repeat(31)},
    {nonce:'CD'.repeat(32)},
    {issued_at_ms:'1700000000000'},
    {issued_at_ms:-1},
    {expires_at_ms:c.issued_at_ms},
    {expires_at_ms:c.issued_at_ms+SIGN_IN_GOOD_FOR_MS+1},
    {expires_at_ms:1700000000000.5}
  ]) assert.throws(()=>loginSigningMessage({...c,...alteration}),JSON.stringify(alteration));
  for(const now of [undefined,null,'1700000000000',1.5,-1]) assert.throws(()=>composeSignIn(SCOPE,now));
});
test('message adapter retains exact UTF8 and rejects non-string, opaque hashes and oversized bytes',()=>{
  const text='Teptron — Größe\nWallet: 署名';
  assert.equal(readableSigningText(text),text);
  for(const value of [new Uint8Array(32),{},123,'','  ','af'.repeat(32),'0x'+'af'.repeat(32)])
    assert.throws(()=>readableSigningText(value));
  const allowed='Teptron '+ 'é'.repeat((MAX_SIGNING_BYTES-8)/2);
  assert.equal(new TextEncoder().encode(allowed).length,MAX_SIGNING_BYTES);
  assert.equal(readableSigningText(allowed),allowed);
  assert.throws(()=>readableSigningText(allowed+'é'));
});
test('the text of a grant is the one the signer builds, whatever the order of its fields',()=>{
  const message=orderSigningMessage(fixture.grant);
  assert.equal(message,fixture.signing_message);
  assert.ok(!message.endsWith('\n'));
  // What is signed beside the rental is said in words, before the numbers.
  assert.deepEqual(message.split('\n').slice(0,2),['TEP standing energy order UTF-8 v4',
    'Authorize cumulative limits for Energy rental and, once the rental is over, one attempt to release it by a transaction from the deposit, whose fee is paid also if it fails, is release_budget_sun at the most, and stays allowed after the order is closed, replaced or past expires_at_ms:']);
  assert.ok(message.includes('\ndiscount_full_term_seconds: 86400\nrelease_budget_sun: 2400000\nexpires_at_ms: '));
  const reverse=Object.fromEntries(Object.entries(fixture.grant).reverse());
  assert.equal(orderSigningMessage(reverse),message);
});
test('canonical grant text preserves large integer strings, normalizes target and hex, and rejects hidden fields',()=>{
  const large={...fixture.grant,energy:'18446744073709551615'};
  assert.ok(orderSigningMessage(large).includes('energy: 18446744073709551615\n'));
  assert.equal(orderSigningMessage({...fixture.grant,max_target_sun:'000'+fixture.grant.max_target_sun}),fixture.signing_message);
  assert.equal(orderSigningMessage({...fixture.grant,deposit_root:fixture.grant.deposit_root.toUpperCase()}),fixture.signing_message);
  assert.throws(()=>orderSigningMessage({...fixture.grant,energy:Number.MAX_SAFE_INTEGER+1}));
  assert.throws(()=>orderSigningMessage({...fixture.grant,max_target_sun:(1n<<256n).toString()}));
  assert.throws(()=>orderSigningMessage({...fixture.grant,hidden_budget:'1'}));
  const {release_budget_sun:_,...without}=fixture.grant;
  assert.throws(()=>orderSigningMessage(without),/release_budget_sun/);
});
test('grant signing schema is explicitly UTF8 and must match every prepared grant field',()=>{
  const p=prepared();
  assert.equal(validateOrderSigningMessage(p),fixture.signing_message);
  for(const altered of [
    {...p,signing_mode:'digest_hex'},
    {...p,signature_scheme:undefined},
    {...p,signing_message:p.signing_message.replace('payment_budget_sun: 2000000','payment_budget_sun: 2000001')},
    {...p,grant:{...p.grant,receiver:'41'+'55'.repeat(20)}},
    {...p,grant:{...p.grant,signature_scheme:undefined}}
  ]) assert.throws(()=>validateOrderSigningMessage(altered));
});
test('login and standing authorization messages cannot be substituted for each other',()=>{
  const c=challenge(),p=prepared();
  assert.notEqual(c.message,p.signing_message);
  assert.throws(()=>validateOrderSigningMessage({...p,signing_message:c.message}));
  const {signature_scheme:_,...unnamed}=p.grant;
  assert.throws(()=>orderSigningMessage(unnamed));
});
