import {readableSigningText} from './signing.mjs';
export class WalletNetworkError extends Error {
  constructor(code,message,{httpStatus=null,nodeUrl=null}={}) {
    super(message);this.name='WalletNetworkError';this.code=code;this.httpStatus=httpStatus;this.nodeUrl=nodeUrl;
  }
}
function publicNodeUrl(value) {
  try { const url=new URL(String(value));url.username='';url.password='';url.search='';url.hash='';return url.href.replace(/\/$/,''); }
  catch { return null; }
}
// TronLink's documented link that opens a page in the app's built-in browser
// (docs.tronlink.org/mobile/deeplink, "Open DApp", app v4.10.0 and later).
export function tronLinkAppLink(url) {
  return 'tronlinkoutside://pull.activity?param='+encodeURIComponent(JSON.stringify({url:String(url),action:'open',protocol:'TronLink',version:'1.0'}));
}
export class TronWallet {
  constructor({windowRef=globalThis.window,onInvalidated=()=>{},onWaiting=()=>{}}={}) {
    this.window=windowRef;this.onInvalidated=onInvalidated;this.onWaiting=onWaiting;this.abandon=null;
    this.owner=null;this.address=null;this.genesis=null;
    // What the site's network is called in the wallet's network list; the
    // page sets it once it knows which network it stands on.
    this.networkName='the network of this site';
    this.listener=event=>{
      if (event.source && event.source!==this.window) return;
      const action=event.data?.message?.action;
      if (['accountsChanged','setAccount','setNode','chainChanged','disconnect','disconnectWeb'].includes(action)) {
        // The wallet may name the account it went over to; the page still
        // asks the session kept for that account, it takes nothing on trust.
        const address=event.data?.message?.data?.address;
        this.owner=null;this.address=null;this.genesis=null;this.onInvalidated(action,typeof address==='string'?address:undefined);
      }
    };
    this.window?.addEventListener?.('message',this.listener);
    this.window?.tronLink?.on?.('accountsChanged',()=>this.invalidate('accountsChanged'));
    this.window?.tronLink?.on?.('chainChanged',()=>this.invalidate('chainChanged'));
  }
  invalidate(reason) { this.owner=null;this.address=null;this.genesis=null;this.onInvalidated(reason); }
  // The account selected in the wallet right now, when the wallet shows it
  // to this page; null when it does not.
  selected() {
    try {
      const address=this.tron.defaultAddress.base58;
      const owner=String(this.tron.address.toHex(address)).replace(/^0x/,'').toLowerCase();
      return /^41[0-9a-f]{40}$/.test(owner)?{owner,address}:null;
    } catch { return null; }
  }
  // The name the wallet gives the selected account ("Wallet", "SUB #1"), when it
  // gives one and that account is `owner`; null otherwise. Only shown, never trusted.
  accountName(owner) {
    try {
      const chosen=this.selected(), name=this.tron?.defaultAddress?.name;
      if (!chosen||chosen.owner!==owner||typeof name!=='string') return null;
      const text=name.trim().slice(0,40);
      return text||null;
    } catch { return null; }
  }
  get tron() { return this.window?.tronWeb || this.window?.tronLink?.tronWeb; }
  get mobile() {
    const browser=this.window?.navigator;
    return browser?.userAgentData?.mobile===true || /Android|iPhone|iPad|iPod/i.test(String(browser?.userAgent||''));
  }
  // The wallet window can be dismissed (a click elsewhere closes it) without any
  // answer ever reaching the page. So the wait for the user's decision can be
  // given up from the page: abandon() ends it, and an answer that comes later is
  // ignored. Nothing was sent by then: a signature alone sends nothing.
  // `signing`: what is waited for is a signature; onWaiting is told so.
  async answer(request,signing=false) {
    let abandon;
    const abandoned=new Promise((_,reject)=>{abandon=()=>reject(new Error('Waiting for the wallet was cancelled. Nothing was sent.'));});
    Promise.resolve(request).catch(()=>{});
    this.abandon=abandon;this.onWaiting(true,signing);
    try { return await Promise.race([request,abandoned]); }
    finally { this.abandon=null;this.onWaiting(false,signing); }
  }
  async connect() {
    if (!this.window?.tronLink?.request || !this.tron) {
      if (!this.mobile) throw new Error('Install the TronLink extension and open a wallet in it.');
      // A phone browser has no extension: the wallet is the TronLink app, and the
      // page works inside its built-in browser. Hand the page over to the app.
      const page=this.window.location;
      page.href=tronLinkAppLink(page.href);
      throw new Error('Opening this page in the TronLink app. If the app did not open, open its “Browser” and enter the address '+page.host+'.');
    }
    const result=await this.answer(this.window.tronLink.request({method:'tron_requestAccounts'}));
    if (result?.code!==undefined && ![0,200].includes(result.code)) throw new Error(result.message || 'TronLink did not allow the connection');
    const tron=this.tron, address=tron.defaultAddress?.base58;
    if (!address) throw new Error('Unlock the wallet in TronLink and select an account.');
    const owner=String(tron.address.toHex(address)).replace(/^0x/,'').toLowerCase();
    if (!/^41[0-9a-f]{40}$/.test(owner)) throw new Error('TronLink returned an invalid address');
    this.owner=owner;this.address=address;return {owner,address};
  }
  matches(owner) {
    try {
      const actual=String(this.tron.address.toHex(this.tron.defaultAddress.base58)).replace(/^0x/,'').toLowerCase();
      return this.owner===owner && actual===owner;
    } catch { return false; }
  }
  async verifyNetwork(expected) {
    if (!this.owner) await this.connect();
    const current=String(this.tron.address.toHex(this.tron.defaultAddress.base58)).replace(/^0x/,'').toLowerCase();
    if (current!==this.owner) { this.invalidate('accountsChanged');throw new Error('The account in TronLink changed. Connect it again.'); }
    const nodeUrl=publicNodeUrl(this.tron.fullNode?.host);
    let block;
    try { block=await this.tron.trx.getBlock(0); }
    catch(error) {
      this.genesis=null;
      const status=Number(error?.response?.status || error?.status);
      const httpStatus=Number.isInteger(status)&&status>=100&&status<=599?status:null;
      // A node that answers and refuses is reached: it is this site's own node asked
      // under another address than the page is opened at, which it does not serve.
      const why=httpStatus===403?' The node refused the request (HTTP 403): in TronLink the Full Node address of the network must be the address this page is opened at, followed by /node.'
        :httpStatus?' The node returned HTTP '+httpStatus+'.':' Check that its Full Node is reachable.';
      throw new WalletNetworkError('node_read_failed','Could not read the first block of the network selected in TronLink.'+why,{httpStatus,nodeUrl});
    }
    const actual=String(block?.blockID || block?.block_id || '').replace(/^0x/,'').toLowerCase();
    if (!actual || actual!==String(expected).replace(/^0x/,'').toLowerCase()) {
      this.genesis=null;
      throw new WalletNetworkError('network_mismatch','Another network is selected in TronLink. Select '+this.networkName+' and connect again.',{nodeUrl});
    }
    this.genesis=actual;return actual;
  }
  async signMessage(message) {
    if (!this.owner) throw new Error('Connect TronLink first');
    const exactText=readableSigningText(message);
    if (typeof this.tron.trx.signMessageV2!=='function') throw new Error('This TronLink version does not support text signing. Update the extension.');
    const signature=await this.answer(this.tron.trx.signMessageV2(exactText),true);
    if (!/^(0x)?[a-fA-F0-9]{130}$/.test(String(signature))) throw new Error('TronLink did not return a signature');
    return signature;
  }
  async signTransaction(transaction) {
    if (!this.owner) throw new Error('Connect TronLink first');
    const unsigned=structuredClone(transaction), beforeHex=unsigned.raw_data_hex, beforeId=unsigned.txID;
    if (!beforeHex || !beforeId) throw new Error('The operator did not return a prepared transaction');
    const signed=await this.answer(this.tron.trx.sign(unsigned),true);
    if (!signed || typeof signed!=='object') throw new Error('TronLink did not return the signed transaction. It was not sent.');
    // The ID is the hash of the transaction's bytes: the same ID is the same
    // transaction. Some wallet versions (the phone app) give the signed
    // transaction back without its bytes in hex; those are put back from what
    // was prepared. Bytes that differ, or another ID, are another transaction.
    const id=String(signed.txID||'').replace(/^0x/,'').toLowerCase();
    if (id!==String(beforeId).toLowerCase()) throw new Error('TronLink changed the prepared transaction (its ID '+String(beforeId).slice(0,8)+' became '+(id.slice(0,8)||'empty')+'). It was not sent.');
    if (signed.raw_data_hex!=null&&String(signed.raw_data_hex).toLowerCase()!==String(beforeHex).toLowerCase()) throw new Error('TronLink changed the prepared transaction (its bytes differ under the same ID). It was not sent.');
    if (!Array.isArray(signed.signature) || !signed.signature.length) throw new Error('The transaction is not signed');
    return {...signed,txID:beforeId,raw_data_hex:beforeHex};
  }
}
