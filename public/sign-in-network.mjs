// The wallet's network, as the page checks it — for a sign-in and for every
// action.
//
// What the wallet signs for this site is the site's own: a text that names
// its origin, the genesis of its network and its pool, or a transaction the
// operator prepared and itself sends to the site's node. The wallet's node
// takes no part in either. Still the page checks that the wallet stands on
// the site's network (wallet.verifyNetwork), and everywhere that check
// failing ends the work.
//
// One exception: the private test stand (`network: "private"` with
// `test_only: true`, both exactly; a configuration that says less, or
// anything else, gives nothing). A wallet that cannot be told about a private
// network — the TronLink app on a phone — never passes the check there. Then
// the site's own node, at the page's own origin, is asked its first block: if
// that is the network the page was configured for, the work goes on under a
// warning; if it is not, or cannot be read, the work ends. Nothing is taken
// from the wallet's network and the wallet is not switched. Whatever else
// fails — the account changed, the wallet refused — fails as it always did.
// What is checked so is the stand's node, not the wallet: nothing here looks
// into what the wallet signs, and nothing binds a signature to this network.
// That is enough where nothing but test TRX is at stake, and nowhere else.
import {WalletNetworkError} from './wallet.mjs';

const ID=/^[0-9a-f]{64}$/;
/// Whether this site may go on with a wallet whose network it could not
/// verify.
export function unverifiedWalletAllowed(config) {
  return config?.network==='private' && config?.test_only===true && typeof config?.network_id==='string' && ID.test(config.network_id);
}
/// The first block of the site's own node, asked at `origin` itself. An
/// answer that came by a redirection is none: it is not that node's.
export async function ownGenesis(origin,fetchRef=globalThis.fetch) {
  const response=await fetchRef(new URL('/node/wallet/getblockbynum',origin).href,
    {method:'POST',headers:{'Content-Type':'application/json'},body:'{"num":0}',credentials:'omit',cache:'no-store',redirect:'error'});
  if (response?.ok!==true || response.redirected===true) throw new Error('node');
  const block=await response.json();
  if (typeof block?.blockID!=='string') throw new Error('node');
  const id=block.blockID.toLowerCase();
  if (!ID.test(id)) throw new Error('node');
  return id;
}
/// The wallet's network checked. Null: verified. Otherwise what the visitor
/// is warned of — {kind:'mismatch'|'unreachable'} — on a site that may go on
/// without (see above). Throws where the work ends.
export async function walletNetwork({wallet,config,readOwnGenesis}) {
  try { await wallet.verifyNetwork(config.network_id);return null; }
  catch(error) {
    const known=error instanceof WalletNetworkError && ['node_read_failed','network_mismatch'].includes(error.code);
    if (!known || !unverifiedWalletAllowed(config)) throw error;
    let own;
    try { own=await readOwnGenesis(); }
    catch { throw new Error('Could not confirm the network of this site. Try again.'); }
    if (own!==config.network_id) throw new Error('This site\'s node is on another network than the site. The operation was not sent.');
    return {kind:error.code==='network_mismatch'?'mismatch':'unreachable'};
  }
}
/// The page's one check, for a sign-in and for each action: `expected` is the
/// network the work was begun for. What it finds is written to the page's
/// state — a warning, or that the wallet is verified. Work begun for another
/// network than the page's own is checked strictly, whatever the site.
export function createNetworkCheck({wallet,state,readOwnGenesis}) {
  return async function verifyNetwork(expected) {
    const config=state.config;
    if (expected!==config?.network_id) { await wallet.verifyNetwork(expected);return null; }
    const warning=await walletNetwork({wallet,config,readOwnGenesis});
    state.networkWarning=warning;state.networkVerified=warning===null;
    return warning;
  };
}
/// What the page says of the wallet's network, if anything.
///
/// `state.networkWarning` is what the last check found ({kind}); it is said
/// while a sign-in is under way (`state.signingIn`) and for as long as the
/// page is under a session — a sign-out that failed leaves the session, and
/// the warning with it; a visitor's page says nothing. `state.networkVerified`
/// is set by a check that passed. A session taken up without any check (a
/// reload, another account of the wallet) on a site that may sign in without
/// one is told so in neutral words: nothing is said of the wallet that was not
/// looked at.
export function networkNotice(state) {
  if (!state?.owner && !state?.signingIn) return null;
  if (state.networkWarning) return {kind:state.networkWarning.kind==='mismatch'?'mismatch':'unreachable'};
  if (state.owner && !state.networkVerified && unverifiedWalletAllowed(state.config)) return {kind:'unchecked'};
  return null;
}
const CLOSED=' This is a test stand: the site checked the stand\'s own node instead and goes on. The wallet may show the balance and the fees of another network.';
/// The words of it. No address of the wallet's node in them.
export function networkWarningText(notice) {
  if (!notice) return null;
  if (notice.kind==='unchecked') return {title:'The wallet\'s network is not checked yet',text:'It is checked when the wallet is next asked. This is a test stand: if the wallet\'s network cannot be checked, the site checks the stand\'s own node instead. The wallet may show the balance and the fees of another network.'};
  return notice.kind==='mismatch'
    ?{title:'Another network is selected in the wallet',text:'TronLink stands on another network than this site.'+CLOSED}
    :{title:'The wallet\'s network could not be checked',text:'The node of the network selected in TronLink did not answer.'+CLOSED};
}
