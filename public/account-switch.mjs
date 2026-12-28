// What the page does when the wallet reports another account or network.
//
// A session only opens the page for an account; everything that moves funds
// is signed by the wallet again. So changing the account in the wallet ends
// nothing: the browser keeps one session for each account that signed in,
// and the page goes over to the session of the account now selected. An
// account that has not signed in here sees the page as a visitor until it
// connects. Only "Log out", or disconnecting the site in the wallet, ends a
// session.
export const USE_SESSION='use_session';
const DISCONNECTED=['disconnect','disconnectWeb'];
const NETWORK=['setNode','chainChanged'];
// Why the page left the account it was signed in with, as the visitor is told it.
const LEFT={disconnected:'TronLink was disconnected from this site. Connect the wallet again.',
  another:'Another account is selected in TronLink. Connect to sign in with it; the previous account stays signed in.'};

//
// Nothing is announced when it goes well: the account button shows who is
// signed in. What needs the visitor's attention is said in one line under
// that button (state.accountNote), not in a notice. Why the page is a
// visitor's is kept beside it (state.accountLeft) until an account is signed
// in: the wallet tells of one change more than once, and other notices come
// between, so what is said follows from what happened, not from the notice
// that came last or from when the server answered.
//
// `choices` (sessions.mjs) knows which session the browser holds for an
// account: the page asks the server whether that one lives, and goes over
// to it only on the server's word. A session said to be over is forgotten;
// a server that could not say keeps what is known.
//
// `take(pair,session,address)` puts a live session on the page: the page's
// one way of it (session-flow.mjs `take`), so that everything that follows
// the page's session — its role, what is waited for under it — follows
// here too. Left out, the page is put under the session in the plain way.
export function createAccountSwitch({state,api,wallet,choices,signOut,clearOwner,dropWork,acceptRole,refresh,render,requestId,
  take=(pair,session,address)=>{ api.choose(pair);choices.keep(pair);state.owner=session.owner;state.displayAddress=address;state.accountNote=null;state.accountLeft=null;acceptRole(state,session); }}) {
  // Says to a visitor why; an account signed in meanwhile is told nothing of it.
  const say=()=>{ if (state.owner||api.chosen) return;if (state.accountLeft) state.accountNote=LEFT[state.accountLeft];render(); };
  // The changes of account and the disconnections: the last of them decides.
  let latest=0;
  // The account the wallet names in its notice, or the one it shows now.
  function target(address) {
    if (typeof address==='string'&&address) {
      try {
        const owner=String(wallet.tron.address.toHex(address)).replace(/^0x/,'').toLowerCase();
        if (/^41[0-9a-f]{40}$/.test(owner)) return {owner,address};
      } catch {}
    }
    return wallet.selected();
  }
  // Goes over to the session kept for an account. True when there is one.
  async function use(account,turn) {
    const known=choices.known(account.owner);
    if (!known) return false;
    let session;
    try { session=await api.rpc(USE_SESSION,{owner:known.owner,tag:known.tag},{id:requestId('use-session')}); }
    catch { session=null; }
    if (turn!==latest) return null;
    // While the server answered the visitor may have signed in by hand
    // (Connect): the page is under that session now, and this answer is no
    // longer the page's — it is not taken up, and nothing is said of it.
    const answer=found=>api.chosen?null:found;
    // No word of the session: it is not taken, and not forgotten either.
    if (!session) return answer(false);
    // Said to be absent: that session is forgotten, whatever the page is
    // under by now. An answer of another form says nothing.
    if (session.authenticated===false) { choices.forget(known);return answer(false); }
    if (session.authenticated!==true||session.owner!==account.owner||session.tag!==known.tag) return answer(false);
    if (api.chosen) return null;
    take(known,session,account.address);
    return true;
  }
  async function changed(reason,address) {
    if (DISCONNECTED.includes(reason)) {
      latest++;
      // The session the page was under, taken before the page leaves it.
      const left=state.owner?api.chosen:null;
      if (left||state.accountLeft) state.accountLeft='disconnected';
      clearOwner();say();
      // Signed out under that very session (session-flow.mjs): forgotten
      // when it is closed or was over, kept when the server could not say.
      if (left) try { await signOut(left); } catch {}
      return;
    }
    const account=NETWORK.includes(reason)?null:target(address);
    if (!account) {
      // Another network: it is checked again before anything is signed. No account shown: the
      // wallet is locked. Either way the session stays, and a change of account under way goes on.
      dropWork();render();return;
    }
    if (account.owner===state.owner) return;
    const turn=++latest;
    if (state.owner) state.accountLeft='another';
    clearOwner();state.accountNote=null;render();
    const found=await use(account,turn);
    if (turn!==latest) return;
    if (found) await refresh(true); else say();
  }
  // At the start: the page opens with the session used last. When the wallet
  // already shows another account, the page goes over to that account.
  async function settle() {
    const account=wallet.selected();
    if (!account||account.owner===state.owner) return;
    const turn=++latest;
    clearOwner();
    await use(account,turn);
  }
  return {changed,settle};
}
