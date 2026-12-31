export const UTF8_SIGNING_MODE='utf8';
export const ORDER_SIGNATURE_SCHEME='tip191_utf8_v1';
export const MAX_SIGNING_BYTES=32768;
export function readableSigningText(message) {
  if (typeof message!=='string' || !message.trim()) throw new Error('The wallet must receive a non-empty readable text to sign.');
  if (/^(?:0x)?[0-9a-fA-F]+$/.test(message.trim())) throw new Error('An opaque hash must not be signed instead of a readable message.');
  if (new TextEncoder().encode(message).length>MAX_SIGNING_BYTES) throw new Error('The message to sign exceeds the allowed size.');
  return message;
}
function text(value,label) {
  if (typeof value!=='string'||!value||/[\r\n\0]/.test(value)) throw new Error('Invalid message field: '+label);
  return value;
}
function decimal(value,label) {
  if (typeof value==='number') {
    if (!Number.isSafeInteger(value)||value<0) throw new Error('Inexact integer message field: '+label);
    return String(value);
  }
  if (typeof value!=='string'||!/^(0|[1-9]\d*)$/.test(value)) throw new Error('Non-canonical integer message field: '+label);
  return value;
}
// How long a sign-in's text holds from when it is composed: the operator takes none held longer.
export const SIGN_IN_GOOD_FOR_MS=180000;
function hexField(value,label,bytes) {
  if (typeof value!=='string'||value.length!==bytes*2||!/^[0-9a-f]+$/.test(value)) throw new Error('Invalid message field: '+label);
  return value;
}
// The text of a sign-in, as the wallet signs it and the operator makes it
// again from the same fields: these lines exactly. `Genesis` is the id of
// the network's first block.
export function loginSigningMessage(signIn) {
  if (!/^41[0-9a-f]{40}$/.test(text(signIn.owner,'owner'))) throw new Error('Invalid message field: owner');
  if (!Number.isSafeInteger(signIn.issued_at_ms)||!Number.isSafeInteger(signIn.expires_at_ms)||signIn.issued_at_ms<0
    ||signIn.expires_at_ms<=signIn.issued_at_ms||signIn.expires_at_ms-signIn.issued_at_ms>SIGN_IN_GOOD_FOR_MS) throw new Error('Invalid time of the sign-in text.');
  return ['Sign in to Teptron',
    'Origin: '+text(signIn.origin,'origin'),
    'Wallet: '+signIn.owner,
    'Genesis: '+hexField(signIn.network_id,'network_id',32),
    'Pool: '+text(signIn.pool,'pool'),
    'Nonce: '+hexField(signIn.nonce,'nonce',32),
    'Issued at: '+decimal(signIn.issued_at_ms,'issued_at_ms'),
    'Expires at: '+decimal(signIn.expires_at_ms,'expires_at_ms'),
    'This signature only opens a website session. It does not authorize a transaction or an Energy order.'].join('\n');
}
// A sign-in composed by the site: for this wallet, site, network and pool,
// from the operator's time `nowMs` for three minutes, with a nonce of 32
// random bytes. `message` is what the wallet signs; the rest, with the
// signature, is what the operator is handed.
export function composeSignIn(scope,nowMs,random=bytes=>crypto.getRandomValues(bytes)) {
  const nonce=Array.from(random(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
  const signIn={owner:scope.owner,origin:scope.origin,network_id:scope.network_id,pool:scope.pool,nonce,issued_at_ms:nowMs,expires_at_ms:nowMs+SIGN_IN_GOOD_FOR_MS};
  return {...signIn,message:readableSigningText(loginSigningMessage(signIn))};
}
export const ORDER_MESSAGE_KEYS=['order_id','network_id','pool','owner','deposit','deposit_root','operator','operator_epoch','receiver','resource','energy','lease_seconds','price_sun_per_million_energy_day','payment_budget_sun','fee_budget_sun','max_fee_limit_sun','max_target_sun','min_part_energy','discount_amount_permille','discount_full_amount_sun','discount_term_permille','discount_full_term_seconds','release_budget_sun','expires_at_ms'];
const NUMERIC_KEYS=new Set(['operator_epoch','resource','energy','lease_seconds','price_sun_per_million_energy_day','payment_budget_sun','fee_budget_sun','max_fee_limit_sun','max_target_sun','min_part_energy','discount_amount_permille','discount_full_amount_sun','discount_term_permille','discount_full_term_seconds','release_budget_sun','expires_at_ms']);
const HEX_KEYS=new Set(['network_id','pool','owner','deposit','deposit_root','operator','receiver']);
// What an order signed with automatic renewals says more, before the time it is good until: all of it or none.
export const ORDER_RENEWAL_KEYS=['renewal_times','renewal_days','renewal_fee_budget_sun','renewal_max_target_sun','renewal_expires_at_ms'];
export function orderSigningMessage(grant) {
  if (!grant||grant.signature_scheme!==ORDER_SIGNATURE_SCHEME) throw new Error('Unknown scheme of the rental permission.');
  const allowed=new Set([...ORDER_MESSAGE_KEYS,...ORDER_RENEWAL_KEYS,'signature_scheme']);
  if (Object.keys(grant).some(key=>!allowed.has(key))) throw new Error('The permission contains unknown fields.');
  const renewed=ORDER_RENEWAL_KEYS.some(key=>Object.hasOwn(grant,key));
  const lines=[...(renewed?['TEP standing energy order UTF-8 v5',
    'Authorize cumulative limits for Energy rental, delivered whole, and up to renewal_times payments that keep it running. Each of them is made in the last hour of the rental, or after its end while its Energy is still delivered, adds renewal_days to that end and is paid at the same price and discount. Each is one transaction from the deposit, whose fee is paid also if it fails and is renewal_fee_budget_sun at the most. The operator counts the payments made and stops them when you cancel. Once the rental is over, authorize one attempt to release it by a transaction from the deposit, whose fee is paid also if it fails, is release_budget_sun at the most, and stays allowed after the order is closed, replaced or past expires_at_ms:']
    :['TEP standing energy order UTF-8 v4',
    'Authorize cumulative limits for Energy rental and, once the rental is over, one attempt to release it by a transaction from the deposit, whose fee is paid also if it fails, is release_budget_sun at the most, and stays allowed after the order is closed, replaced or past expires_at_ms:']),
    'signature_scheme: '+ORDER_SIGNATURE_SCHEME];
  for(const key of renewed?[...ORDER_MESSAGE_KEYS.slice(0,-1),...ORDER_RENEWAL_KEYS,'expires_at_ms']:ORDER_MESSAGE_KEYS) {
    let value;
    if (key==='max_target_sun'||key==='renewal_max_target_sun') {
      if (typeof grant[key]!=='string'||!/^\d+$/.test(grant[key])) throw new Error('Invalid maximum target of the permission.');
      const target=BigInt(grant[key]);
      if (target>=(1n<<256n)) throw new Error('The maximum target of the permission exceeds uint256.');
      value=target.toString();
    } else value=NUMERIC_KEYS.has(key)||ORDER_RENEWAL_KEYS.includes(key)?decimal(grant[key],key):text(grant[key],key);
    if (HEX_KEYS.has(key)&&/^[0-9a-fA-F]+$/.test(value)) value=value.toLowerCase();
    lines.push(key+': '+value);
  }
  return readableSigningText(lines.join('\n'));
}
export function validateOrderSigningMessage(prepared) {
  if (prepared?.signature_scheme!==ORDER_SIGNATURE_SCHEME || prepared?.signing_mode!==UTF8_SIGNING_MODE) throw new Error('The operator did not return a supported text format of the rental permission.');
  const message=readableSigningText(prepared.signing_message);
  if(message!==orderSigningMessage(prepared.grant))throw new Error('The rental signature text does not match the verified terms of the order.');
  return message;
}
export const WITHDRAWAL_MESSAGE_KEYS=['request_id','network_id','pool','owner','deposit','amount_sun','ref_block_bytes','ref_block_hash','timestamp_ms','expiration_ms'];
const WITHDRAWAL_NUMERIC=new Set(['amount_sun','timestamp_ms','expiration_ms']);
const WITHDRAWAL_HEX=new Set(['network_id','pool','owner','deposit']);
// The same text the signer builds: one transfer from the deposit to its owner.
export function withdrawalSigningMessage(withdrawal) {
  if (!withdrawal||typeof withdrawal!=='object') throw new Error('The operator did not return the withdrawal terms.');
  if (Object.keys(withdrawal).sort().join(',')!==[...WITHDRAWAL_MESSAGE_KEYS].sort().join(',')) throw new Error('The withdrawal request contains unknown fields.');
  const lines=['TEP deposit withdrawal UTF-8 v1','Authorize one transfer from my payment deposit to my own wallet:'];
  for(const key of WITHDRAWAL_MESSAGE_KEYS) {
    let value=WITHDRAWAL_NUMERIC.has(key)?decimal(withdrawal[key],key):text(withdrawal[key],key);
    if (WITHDRAWAL_HEX.has(key)) value=value.toLowerCase();
    lines.push(key+': '+value);
  }
  return readableSigningText(lines.join('\n'));
}
/// What the wallet may sign: exactly the requested amount, from this owner's
/// deposit, on this network and pool, good for a short time.
export function validatePreparedWithdrawal(prepared,scope,now=Date.now()) {
  if (prepared?.signature_scheme!==ORDER_SIGNATURE_SCHEME || prepared?.signing_mode!==UTF8_SIGNING_MODE) throw new Error('The operator did not return a supported text format of the withdrawal request.');
  const w=prepared.withdrawal;
  const message=readableSigningText(prepared.signing_message);
  if (message!==withdrawalSigningMessage(w)) throw new Error('The signature text does not match the withdrawal terms.');
  for(const key of ['request_id','network_id','pool','owner','deposit']) if (w[key]!==scope[key]) throw new Error('The withdrawal request was prepared for another address, deposit or network.');
  if (decimal(w.amount_sun,'amount_sun')!==String(scope.amount_sun)) throw new Error('The operator changed the withdrawal amount.');
  const from=Number(decimal(w.timestamp_ms,'timestamp_ms')),until=Number(decimal(w.expiration_ms,'expiration_ms'));
  if (!(until>from)||until-from>600000||until<=now) throw new Error('The withdrawal request has expired. Prepare it again.');
  return message;
}
export const RENEWAL_MESSAGE_KEYS=['renewal_id','network_id','pool','owner','deposit','deposit_root','operator','operator_epoch','rental','lease','lease_end','lease_payments','receiver','resource','energy','added_days','price_sun_per_million_energy_day','payment_sun','fee_budget_sun','max_fee_limit_sun','max_target_sun','expires_at_ms'];
const RENEWAL_HEX={network_id:/^[0-9a-f]{64}$/,rental:/^[0-9a-f]{64}$/,lease:/^[0-9a-f]{64}$/,replaces:/^(none|[0-9a-f]{64})$/,deposit_root:/^0[23][0-9a-f]{64}$/,
  pool:/^41[0-9a-f]{40}$/,owner:/^41[0-9a-f]{40}$/,deposit:/^41[0-9a-f]{40}$/,operator:/^41[0-9a-f]{40}$/,receiver:/^41[0-9a-f]{40}$/};
// The text of a renewal, as the signer makes it from the same fields: one payment that moves the
// end of a running rental. Every number of it is a decimal text.
export function renewalSigningMessage(grant) {
  if (!grant||grant.signature_scheme!==ORDER_SIGNATURE_SCHEME) throw new Error('Unknown scheme of the renewal.');
  if (Object.keys(grant).sort().join(',')!==[...RENEWAL_MESSAGE_KEYS,'signature_scheme'].sort().join(',')) throw new Error('The renewal contains unknown fields.');
  return termsText(grant,'TEP energy rental renewal UTF-8 v1',
    'Authorize one payment that moves the end of a running Energy rental by added_days and delivers no new Energy, by one transaction from the deposit, whose fee is paid also if it fails and is fee_budget_sun at the most:',RENEWAL_MESSAGE_KEYS);
}
export const SERIES_MESSAGE_KEYS=['series_id','network_id','pool','owner','deposit','deposit_root','operator','operator_epoch','rental','replaces','receiver','resource','energy','added_days','times','price_sun_per_million_energy_day','discount_amount_permille','discount_full_amount_sun','discount_term_permille','discount_full_term_seconds','payment_sun','fee_budget_sun','max_fee_limit_sun','max_target_sun','expires_at_ms'];
// The text of automatic renewals of a running rental, as the signer makes it from the same fields.
export function seriesSigningMessage(grant) {
  if (!grant||grant.signature_scheme!==ORDER_SIGNATURE_SCHEME) throw new Error('Unknown scheme of the automatic renewal.');
  if (Object.keys(grant).sort().join(',')!==[...SERIES_MESSAGE_KEYS,'signature_scheme'].sort().join(',')) throw new Error('The automatic renewal contains unknown fields.');
  return termsText(grant,'TEP energy rental automatic renewal UTF-8 v1',
    'Authorize payments that keep an Energy rental running, up to the number in times. Each is made in the last hour of the rental, or after its end while its Energy is still delivered, adds added_days to that end and delivers no new Energy. Each is one transaction from the deposit, whose fee is paid also if it fails and is fee_budget_sun at the most. The operator counts the payments made and stops them when you cancel:',SERIES_MESSAGE_KEYS);
}
function termsText(grant,title,says,keys) {
  const lines=[title,says,'signature_scheme: '+ORDER_SIGNATURE_SCHEME];
  for(const key of keys) {
    const hex=Object.hasOwn(RENEWAL_HEX,key),value=hex||key===keys[0]?text(grant[key],key):decimal(grant[key],key);
    if (typeof grant[key]!=='string'||hex&&!RENEWAL_HEX[key].test(value)) throw new Error('Invalid message field: '+key);
    lines.push(key+': '+value);
  }
  return readableSigningText(lines.join('\n'));
}

export const WEB_ACTION_METHODS=new Set(['cancel_order','cancel_auto_renewal','request_test_trx','request_operator_vote','request_operator_claim_stake','set_operator_setting','request_operator_exclusion','request_operator_release']);
export function canonicalSortedJson(value) {
  if(value===null||typeof value==='string'||typeof value==='boolean')return JSON.stringify(value);
  if(typeof value==='number'){
    if(!Number.isSafeInteger(value))throw new Error('An action parameter contains an inexact number.');
    return JSON.stringify(value);
  }
  if(Array.isArray(value))return '['+value.map(canonicalSortedJson).join(',')+']';
  if(!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value)))
    throw new Error('Unsupported action parameter.');
  return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonicalSortedJson(value[key])).join(',')+'}';
}
export function webActionSigningMessage(challenge) {
  const proof=challenge.authorization;
  return readableSigningText(['Authorize Teptron account action',
    'Origin: '+text(proof.origin,'origin'),'Wallet: '+text(proof.owner,'owner'),
    'Network: '+text(challenge.network_id,'network_id'),'Pool: '+text(challenge.pool,'pool'),
    'Method: '+text(challenge.method,'method'),'Request ID: '+text(challenge.request_id,'request_id'),
    'Nonce: '+text(proof.nonce,'nonce'),'Issued at: '+decimal(proof.issued_at_ms,'issued_at_ms'),
    'Expires at: '+decimal(proof.expires_at_ms,'expires_at_ms'),
    'Parameters: '+canonicalSortedJson(challenge.params),
    'This signature authorizes only the concrete action and limits shown above.'].join('\n'));
}
export function validateWebActionChallenge(challenge,scope,now=Date.now()) {
  const proof=challenge?.authorization;
  if(!challenge||!WEB_ACTION_METHODS.has(scope.method)||challenge.signing_mode!=='utf8'||
    challenge.method!==scope.method||challenge.request_id!==scope.request_id||
    challenge.network_id!==scope.network_id||challenge.pool!==scope.pool||
    !proof||proof.owner!==scope.owner||proof.origin!==scope.origin||
    Object.keys(proof).sort().join(',')!=='expires_at_ms,issued_at_ms,nonce,origin,owner,signature,signature_scheme'||
    proof.signature_scheme!==ORDER_SIGNATURE_SCHEME||proof.signature!==''||
    !/^action\/[a-f0-9]{64}$/.test(proof.nonce)||!Number.isSafeInteger(proof.issued_at_ms)||
    !Number.isSafeInteger(proof.expires_at_ms)||proof.issued_at_ms<0||
    proof.issued_at_ms>now+5000||proof.expires_at_ms<=now||
    proof.expires_at_ms<=proof.issued_at_ms||proof.expires_at_ms-proof.issued_at_ms>180000||
    !/^[a-f0-9]{64}$/.test(challenge.digest_hex||'')||
    canonicalSortedJson(challenge.params)!==canonicalSortedJson(scope.params))
    throw new Error('The signature request does not match the specific action, account or network.');
  const message=readableSigningText(challenge.message);
  if(message!==webActionSigningMessage(challenge))throw new Error('The signature text does not match the verified parameters of the action.');
  return message;
}
