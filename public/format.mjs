const GROUP = ',';
export function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
// What is wrong with a value is shown beside the field it was typed in. A
// check names its field by running inside at(): an error that leaves it
// carries the field's name (and, for a field of a repeated row, the row).
export function at(field, work, index) {
  try { return work(); }
  catch (error) {
    if (error && typeof error==='object' && !error.field) { error.field=field; if (index!==undefined) error.index=index; }
    throw error;
  }
}
// SHA-256 of bytes, synchronously: the address below is drawn as the page renders.
function sha256(bytes) {
  const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const H=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const length=bytes.length, padded=new Uint8Array(((length+9+63)>>6)<<6);
  padded.set(bytes);padded[length]=0x80;
  const bits=length*8;padded[padded.length-4]=bits>>>24;padded[padded.length-3]=bits>>>16;padded[padded.length-2]=bits>>>8;padded[padded.length-1]=bits;
  const w=new Array(64), r=(x,n)=>(x>>>n)|(x<<(32-n));
  for (let o=0;o<padded.length;o+=64) {
    for (let i=0;i<16;i++) w[i]=(padded[o+4*i]<<24)|(padded[o+4*i+1]<<16)|(padded[o+4*i+2]<<8)|padded[o+4*i+3];
    for (let i=16;i<64;i++) w[i]=(w[i-16]+(r(w[i-15],7)^r(w[i-15],18)^(w[i-15]>>>3))+w[i-7]+(r(w[i-2],17)^r(w[i-2],19)^(w[i-2]>>>10)))|0;
    let [a,b,c,d,e,f,g,h]=H;
    for (let i=0;i<64;i++) {
      const t1=(h+(r(e,6)^r(e,11)^r(e,25))+((e&f)^(~e&g))+K[i]+w[i])|0, t2=((r(a,2)^r(a,13)^r(a,22))+((a&b)^(a&c)^(b&c)))|0;
      h=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;
    }
    H[0]=(H[0]+a)|0;H[1]=(H[1]+b)|0;H[2]=(H[2]+c)|0;H[3]=(H[3]+d)|0;H[4]=(H[4]+e)|0;H[5]=(H[5]+f)|0;H[6]=(H[6]+g)|0;H[7]=(H[7]+h)|0;
  }
  return Uint8Array.from(H.flatMap(x=>[x>>>24&255,x>>>16&255,x>>>8&255,x&255]));
}
/// The address as wallets show it (T…), from the 41-prefixed hex the operator uses;
/// anything else is given back as it came.
export function tronAddress(hex) {
  const text=String(hex??'').toLowerCase();
  if (!/^41[0-9a-f]{40}$/.test(text)) return String(hex??'');
  const bytes=Uint8Array.from(text.match(/../g).map(x=>parseInt(x,16)));
  const full=new Uint8Array(25);full.set(bytes);full.set(sha256(sha256(bytes)).slice(0,4),21);
  const ALPHABET='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n=BigInt('0x'+[...full].map(x=>x.toString(16).padStart(2,'0')).join('')), out='';
  while (n>0n) { out=ALPHABET[Number(n%58n)]+out;n/=58n; }
  return out;
}
const ALPHABET58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/// The 41-prefixed hex of a T… address whose checksum holds; null otherwise.
export function hexAddress(text) {
  const value=String(text??'').trim();
  if (/^41[0-9a-fA-F]{40}$/.test(value)) return value.toLowerCase();
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return null;
  let n=0n;
  for (const c of value) n=n*58n+BigInt(ALPHABET58.indexOf(c));
  const hex=n.toString(16).padStart(50,'0');
  if (hex.length!==50||!hex.startsWith('41')) return null;
  const bytes=Uint8Array.from(hex.match(/../g).map(x=>parseInt(x,16)));
  const check=sha256(sha256(bytes.slice(0,21))).slice(0,4);
  return check.every((b,i)=>b===bytes[21+i])?hex.slice(0,42):null;
}
/// A text with every 41-prefixed hex address in it written as wallets write it.
export function addressText(text) {
  return String(text??'').replace(/\b41[0-9a-fA-F]{40}\b/g,tronAddress);
}
export function uint(value, label='Value') {
  const text = String(value ?? '');
  if (!/^(0|[1-9]\d*)$/.test(text)) throw new Error(label + ': a non-negative integer is required');
  return BigInt(text);
}
export function parseUnits(value, decimals=6, label='Amount') {
  // A comma is read only as a thousands separator, and only where it stands
  // as one (1,000 or 12,345.5): `1,5` is refused rather than read as 1.5 or 15.
  const typed = String(value ?? '').trim();
  const text = /^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(typed) ? typed.replaceAll(',', '') : typed;
  if (!/^(0|[1-9]\d*)(\.\d+)?$/.test(text)) throw new Error(label + ': enter a positive number with a dot as the decimal separator');
  const [whole,fraction=''] = text.split('.');
  if (fraction.length > decimals) throw new Error(label + ': at most ' + decimals + ' decimal places');
  return (BigInt(whole) * 10n ** BigInt(decimals) + BigInt((fraction + '0'.repeat(decimals)).slice(0,decimals) || '0')).toString();
}
export function formatUnits(value, decimals=6, precision=4) {
  if (value === null || value === undefined || value === '') return '—';
  let amount;
  try { amount = uint(value); } catch { return '—'; }
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const rawFraction=(amount % scale).toString().padStart(decimals,'0');
  const first=rawFraction.search(/[1-9]/);
  const shown=whole===0n&&first>=0?Math.max(precision,first+Math.min(precision,3)):precision;
  const fraction=rawFraction.slice(0,shown).replace(/0+$/,'');
  return whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g,GROUP) + (fraction ? '.'+fraction : '');
}
export function number(value) { return formatUnits(value,0,0); }
export function short(value, size=6) {
  // An address is never shown as hex: explorers and wallets know it as T….
  const text = tronAddress(value ?? '');
  return text.length > size*2+3 ? text.slice(0,size)+'…'+text.slice(-size) : text || '—';
}
// Every time on the pages is in the visitor's own time zone, as the browser
// has it: no zone is named in the code, and none is named on the page.
export function dateTime(value) {
  if (!Number.isFinite(Number(value)) || Number(value) <= 0) return '—';
  return new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(Number(value)));
}
/// When something is expected, from `now` (the chain's time): how long it is and the time itself.
export function expectedAt(at,now) {
  const wait=Number(at)-now;
  if (!(wait>0)) return 'right away';
  const [unit,ms]=wait<3600000?['minute',60000]:wait<86400000?['hour',3600000]:['day',86400000],n=Math.ceil(wait/ms);
  return 'in ≈ '+n+' '+unit+(n===1?'':'s')+' ('+dateTime(at)+')';
}
export function dateTimeSeconds(value) {
  if (!Number.isFinite(Number(value)) || Number(value) <= 0) return '—';
  return new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(Number(value)));
}
export function dayLabel(value) {
  return new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short'}).format(new Date(Number(value)));
}
// The one date that is not the visitor's own: a day of the chain's calendar,
// which the rewards are counted by, named as such where it is shown.
export function utcDayLabel(value) {
  // The months by name here, three letters each: what a browser calls them differs ("Sept"), and
  // a chart's labels are measured for these.
  const date=new Date(Number(value));
  return date.getUTCDate()+' '+['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][date.getUTCMonth()];
}
export function duration(seconds) {
  let value; try { value=uint(seconds); } catch { return '—'; }
  if (value % 86400n === 0n) return number(value/86400n)+' d';
  if (value % 3600n === 0n) return number(value/3600n)+' h';
  if (value % 60n === 0n) return number(value/60n)+' min';
  return number(value)+' s';
}
// What a delegated stake gives its receiver at the network's ratio of the
// moment: whole TRX times limit over weight, as the chain counts it. `null`
// when the ratio is not known.
export function resourceForStake(stakeSun, limit, weight) {
  let s,l,w;
  try { s=uint(stakeSun);l=uint(limit);w=uint(weight); } catch { return null; }
  if (l===0n || w===0n) return null;
  return ((s/1000000n)*l/w).toString();
}
export function energyStake(energy, limit, weight) {
  const e=uint(energy), l=uint(limit), w=uint(weight);
  if (e===0n || l===0n || w===0n) throw new Error('The current Energy ratio is unavailable');
  return (((e*w+l-1n)/l)*1000000n).toString();
}
// The most of the pool's stake an order lets its Energy take: what it needs
// now and the room the pool sets (thousandths of it, rounded up to a whole
// TRX). The stake the same Energy needs grows with the network's whole stake.
export function stakeLimit(energy, limit, weight, headroomPermille='0') {
  const stake=uint(energyStake(energy,limit,weight))/1000000n, room=uint(headroomPermille);
  return ((stake+(stake*room+999n)/1000n)*1000000n).toString();
}
export function shareQuote(assetsSun, nav) {
  if (!nav || !nav.numerator_sun || !nav.denominator_units) return null;
  const n=uint(nav.numerator_sun), d=uint(nav.denominator_units);
  return n>0n && d>0n ? (uint(assetsSun)*d/n).toString() : null;
}
export function assetQuote(shares, nav) {
  if (!nav || !nav.numerator_sun || !nav.denominator_units) return null;
  const n=uint(nav.numerator_sun), d=uint(nav.denominator_units);
  return n>0n && d>0n ? (uint(shares)*n/d).toString() : null;
}
// What TEP turned back are estimated to give. The rate does not count rewards the pool has not
// collected, so an estimate of nothing is no number to show: the operator asks the pool itself.
export function returnEstimate(quote) {
  return quote!==null&&uint(quote)===0n?'Too small to estimate':'≈ '+formatUnits(quote,6,6)+' TRX';
}
// The review of TEP turned back: the TEP to the last part, as they are signed.
export function unmintDetails(shares, nav) {
  return [['I return',formatUnits(shares,18,18)+' TEP'],['Estimate',returnEstimate(assetQuote(shares,nav))]];
}
export function percentage(numerator, denominator) {
  try { const d=uint(denominator); return d>0n ? Number(uint(numerator)*1000n/d)/10 : 0; } catch { return 0; }
}
export function statusInfo(value) {
  const map={
    recorded:['Recorded','neutral'],planned:['Scheduled','pending'],queued:['In the faucet queue','pending'],signing:['Transaction is being prepared','pending'],submission_unknown:['The result of sending is being checked','danger'],awaiting_signature:['Awaiting signature','neutral'],prepared:['Prepared','neutral'],
    signed:['Signed','pending'],broadcasting:['Sending','pending'],
    submitted:['Sent','pending'],accepted:['Accepted by the network','pending'],
    included:['Included in a block','pending'],indexed:['Included and accounted','pending'],
    solid:['Confirmed as final','success'],confirmed:['Accounted by the operator','pending'],
    active:['Active','success'],open:['Queued','pending'],partially_filled:['Partially filled','pending'],
    filled:['Filled','success'],cancelled:['Cancelled','neutral'],canceled:['Cancelled','neutral'],
    aborted:['Stopped','danger'],aborting:['Ending · reconciliation','pending'],
    expired:['Expired','neutral'],failed:['Error','danger'],rejected:['Rejected','danger'],
    reconciliation:['Reconciling the execution','pending'],reconciliation_required:['Reconciliation needed','danger'],unknown:['The result is being checked','danger'],
    waiting_resource:['Waiting for the resource to be released','pending'],unstaking:['Unstaking','pending'],
    received:['Received','success'],closed:['Closed','neutral'],
    ready:['Ready to claim','success'],
    leased:['Rental is active','success'],expired_pending_release:['Awaiting release','pending']
  };
  return map[value] || [String(value || 'Unknown'),'neutral'];
}
export function operationKind(value) {
  return ({test_trx:'Test TRX',deposit:'Deposit top-up',mint:'TEP mint',unmint:'TEP redeem',
    withdraw:'TRX claim',cancel_unmint:'Redeem cancellation',order_delegate:'Energy rental',cancel_order:'Order cancellation'})[value] || value || 'Operation';
}
