export function randomId(cryptoImpl=globalThis.crypto) {
  if (cryptoImpl?.randomUUID) return cryptoImpl.randomUUID();
  if (!cryptoImpl?.getRandomValues) throw new Error('The browser does not provide a secure ID generator.');
  const bytes=cryptoImpl.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const h=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
  return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
/// Three kinds of error, each shown in its own place:
/// - 'operation': what the visitor asked for was checked and refused (or the
///   wallet refused it); said where it was asked, with its reason;
/// - 'connection': the server, or what the operator needs, did not answer;
///   nothing was decided. The line under the account button says so, and the
///   action that met it, in the page's own words ([`shownError`]);
/// - 'unexpected': anything else (a broken answer, a failure inside the
///   service); written to the browser console, and told to the action only as
///   far as its code or flag is known.
/// The codes of each are listed; a code in no list is unexpected.
const OPERATION_CODES=new Set(['request_rejected','admin_required','unauthorized','session_over','too_many_session_cookies']);
const CONNECTION_CODES=new Set(['transport_unavailable','operator_outcome_unknown','operator_unavailable']);
/// What the operator says of an error of its own (`kind` beside the text).
const OPERATOR_KINDS=Object.freeze({rejected:'request_rejected',unavailable:'operator_unavailable',internal:'operator_internal'});
export class ApiError extends Error {
  constructor(message, {code='request_failed',unknown=false,status=0,kind}={}) {
    super(message); this.name='ApiError'; this.code=code; this.unknown=unknown; this.status=status;
    this.kind=kind||(OPERATION_CODES.has(code)?'operation':CONNECTION_CODES.has(code)?'connection':'unexpected');
  }
}
export function errorKind(error) {
  // What the page or the wallet refused itself is about the visitor's own action.
  return error instanceof ApiError?error.kind:'operation';
}
/// The page's own words for a service that did not do what was asked, by the code and the
/// flag of the error and never by its text: what may have been carried out is to be
/// checked first. Null for an error these say nothing of.
const AWAY='The service is temporarily unavailable. Try again in a minute.';
const UNSURE='The service did not answer. The request may have been carried out: check before you repeat it.';
const SERVICE_CODES=new Set([...CONNECTION_CODES,'operator_internal','upstream_unavailable']);
function serviceWords(error) {
  if (!(error instanceof ApiError)||error.kind==='operation') return null;
  if (error.unknown) return UNSURE;
  if (/^syncing$/i.test(error.message)) return null;
  return SERVICE_CODES.has(error.code)?AWAY:null;
}
/// What the visitor is told of an error of an action they asked for: a refusal, with its
/// reason, or a service that did not answer. Anything else goes to the console only.
export function shownError(error,log=globalThis.console) {
  const kind=errorKind(error);
  if (kind==='unexpected') log?.error?.(error);
  if (kind==='operation'||/^syncing$/i.test(error.message)) return friendlyError(error);
  return serviceWords(error);
}
/// A failed read of data (not an action the visitor asked for) is never told on
/// the page: a lost connection is said by the account line, anything else goes
/// to the console, and what was shown before stays.
export function readFailed(error) {
  // A session that ended is said under the account button, where it is learnt.
  if (errorKind(error)!=='connection'&&error?.code!=='session_over'&&error?.code!=='unauthorized') console.error(error);
}
/// The network or the pool of the page changed under it: the one thing a
/// refresh says on the page, since only reloading it helps.
export class ScopeChanged extends Error {
  constructor() { super('The network or the pool changed. Reload the page.'); this.name='ScopeChanged'; }
}
function lost(mutation) {
  return new ApiError(mutation ? 'The connection was lost. The result of the operation has to be checked; it is not sent again.' : 'No connection to the operator. The latest data may be out of date.',
    {code:'transport_unavailable',unknown:mutation});
}
/// Requests to the server in flight at once. Reads asked for in the same turn
/// of the page leave together as one request; reads asked for while every
/// place is taken wait and leave together on the next free one.
export const PAGE_SLOTS=5;
export const MAX_BULK=16;
const MAX_BULK_BYTES=28000;
/// Calls about the browser's sessions always go alone.
const ALONE=new Set(['login','logout','use_session','refresh_session']);
/// Of them, those made under no session: a sign-in, and the question whether
/// a session is held (its wallet and tag are in its parameters).
const UNDER_NONE=new Set(['login','use_session']);
/// And those that set or remove a cookie: one at a time in the whole browser.
const CHANGES_COOKIES=new Set(['login','logout','refresh_session']);
/// How long the page waits for an answer about what changed. The server
/// holds such a request for 25 seconds — 30 at most, as it is set — and may
/// take ten more to answer: the page does not know the setting and waits
/// longer than the longest.
export const EVENTS_TIMEOUT_MS=45000;
/// The header that names the session a request is made under.
export const SESSION_HEADER='X-Teptron-Session';
/// A session of the browser as the page names it: its wallet and its tag.
/// Null for what is not one.
export function sessionPair(owner,tag) {
  return /^41[0-9a-f]{40}$/.test(owner||'')&&/^[0-9a-f]{16}$/.test(tag||'')?{owner,tag}:null;
}
export function samePair(a,b) { return !!a&&!!b&&a.owner===b.owner&&a.tag===b.tag; }
const choiceName=choice=>choice?choice.owner+'.'+choice.tag:'';
/// The operator's words for a session that is over, and for one that is not
/// the wallet's it was named for (the server uses the same).
export const SESSION_OVER=Object.freeze(['web session not found','web session expired or revoked']);
export const SESSION_OF_ANOTHER="web session is not the chosen wallet's";
/// Whether an answer is the operator's plain word that the session the
/// call was made under is no more: refused, of the kind that is a refusal,
/// by one of those words exactly, and nothing answered with it. Any other
/// refusal says nothing of the session.
export function sessionEnded(status,body) {
  return status>=200&&status<300&&body?.ok===false&&body.kind==='rejected'&&!Object.hasOwn(body,'result')
    &&typeof body.error==='string'&&(SESSION_OVER.includes(body.error)||body.error===SESSION_OF_ANOTHER);
}
export class RpcClient {
  /// `onConnection(true|false)` follows every answer: false when the server
  /// or what the operator needs did not answer, true when an answer came.
  /// What is said of the session a request was made under — each told that
  /// session (null: none), once for a request of several calls:
  /// - `onUnauthorized(choice)`: refused (401), the browser does not hold it;
  /// - `onSessionOver(choice)`: the operator says it is over ([`sessionEnded`]);
  /// - `onAction(choice)`: something that changes was accepted under it.
  /// A sign-out says none of them: its caller knows what it asked.
  /// `locks` is the browser's Web Locks, where it has them.
  constructor({fetchImpl=globalThis.fetch,onUnauthorized=()=>{},onSessionOver=()=>{},onAction=()=>{},onConnection=()=>{},locks=globalThis.navigator?.locks}={}) {
    this.fetch=(...args)=>fetchImpl.apply(globalThis,args); this.onUnauthorized=onUnauthorized; this.onSessionOver=onSessionOver; this.onAction=onAction;
    this.onConnection=onConnection; this.config=null;
    this.queue=[]; this.inflight=0; this.scheduled=false; this.chosen=null; this.locks=locks;
  }
  /// What an answer's word of the session is passed on to, at most once.
  told(choice,quiet=false) {
    let said=false;
    const once=tell=>()=>{ if (!said&&!quiet) { said=true;tell(); } };
    return {unauthorized:once(()=>this.onUnauthorized(choice)),over:choice?once(()=>this.onSessionOver(choice)):null};
  }
  /// The session the page's requests are made under from now on, or none.
  /// A request already asked for keeps the session it was asked under.
  choose(choice) { this.chosen=choice?sessionPair(choice.owner,choice.tag):null; }
  /// What sets or removes a session's cookie runs alone among the tabs of
  /// the browser: two sign-ins at once would each count the sessions held
  /// without the other's. The wallet's signature is asked before, never here.
  locked(needed,work) {
    if (!needed||typeof this.locks?.request!=='function') return work();
    return this.locks.request('teptron.sessions.'+this.config.network_id+'.'+this.config.pool,work);
  }
  /// The result of an answer, and what it says of the connection.
  settle(get) {
    try { const value=get(); this.onConnection(true); return value; }
    catch (error) { this.onConnection(error?.kind!=='connection'); throw error; }
  }
  async loadConfig() {
    const response=await this.fetch('/api/config',{credentials:'same-origin',cache:'no-store'});
    if (!response.ok) throw new ApiError('Could not load the network settings',{status:response.status});
    this.config=await response.json();
    if (!this.config.csrf_token || !this.config.network_id || !this.config.pool) throw new ApiError('Incomplete server settings');
    return this.config;
  }
  /// Who the chosen session is, as the operator says. No session chosen, or
  /// one the browser does not hold: no one.
  async session() {
    const choice=this.chosen;
    if (!choice) return {authenticated:false};
    const response=await this.fetch('/api/session',{credentials:'same-origin',cache:'no-store',headers:{[SESSION_HEADER]:choiceName(choice)}});
    if (response.status===401) return {authenticated:false};
    // A server that cannot say is an error, not an absent session.
    const body=await response.json();
    return this.settle(()=>this.result(response.status,body,false,this.told(null,true)));
  }
  /// `session`: the session the call is made under — by default the one
  /// chosen when the call is ASKED for, whatever is chosen by the time it
  /// leaves; `null` for none.
  async rpc(method,params={}, {id=randomId(),mutation=false,timeout=20000,authorization,session}={}) {
    // Taken now, before anything is waited for: a call asked under one
    // session never leaves under another.
    const choice=UNDER_NONE.has(method)?null:session===undefined?this.chosen:session?sessionPair(session.owner,session.tag):null;
    if (!this.config) await this.loadConfig();
    const request={id,method,params,...(authorization===undefined?{}:{authorization})};
    // What changes something, or proves who asks, is sent alone and never with others.
    if (mutation || authorization!==undefined || ALONE.has(method)) {
      const value=await this.locked(CHANGES_COOKIES.has(method),()=>this.send(request,{mutation,timeout,choice,quiet:method==='logout'}));
      // Accepted: said after the answer is the caller's, and never its error.
      if (choice && !ALONE.has(method)) { try { this.onAction(choice); } catch (error) { console.error(error); } }
      return value;
    }
    return new Promise((resolve,reject)=>{
      this.queue.push({request,timeout,resolve,reject,choice});
      if (!this.scheduled) { this.scheduled=true; queueMicrotask(()=>{ this.scheduled=false; this.pump(); }); }
    });
  }
  /// Sends what waits, while there is a free place: all of it, or as much as
  /// one request holds. One request is made under one session, or under
  /// none: the calls that leave together are those asked under the same as
  /// the first that waits; the others wait for a request of their own.
  pump() {
    while (this.inflight<PAGE_SLOTS && this.queue.length) {
      const under=choiceName(this.queue[0].choice), batch=[], rest=[]; let bytes=2, full=false;
      for (const item of this.queue) {
        const same=choiceName(item.choice)===under, size=JSON.stringify(item.request).length+1;
        if (same && !full && batch.length<MAX_BULK && !(batch.length && bytes+size>MAX_BULK_BYTES)) { batch.push(item); bytes+=size; }
        else { if (same) full=true; rest.push(item); }
      }
      this.queue=rest;
      this.inflight++;
      const sent=batch.length===1
        ? this.send(batch[0].request,{timeout:batch[0].timeout,choice:batch[0].choice}).then(batch[0].resolve,batch[0].reject)
        : this.sendBulk(batch);
      sent.finally(()=>{ this.inflight--; this.pump(); });
    }
  }
  async post(body,timeout,choice=null) {
    const abort=new AbortController(), timer=setTimeout(()=>abort.abort(),timeout);
    try {
      const response=await this.fetch('/api/rpc',{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json','X-CSRF-Token':this.config.csrf_token,...(choice?{[SESSION_HEADER]:choiceName(choice)}:{})},
        body:JSON.stringify(body),signal:abort.signal});
      return {response,body:await response.json()};
    } finally { clearTimeout(timer); }
  }
  /// What changed for the session `choice` after `cursor` (null: none yet),
  /// waited for: the server holds the request until there is something to
  /// tell, or its hold ends. The answer as it came — its status, its body
  /// and when to come again, if it says — for events.mjs to read; nothing
  /// of it is said of the connection (the page's reads say that). A session
  /// the server refuses is told as for every request. `lists`: the lists of
  /// operations whose changes are to be told too, each with where the page stands
  /// in it (held-rows.mjs `places`). `signal` ends the
  /// waiting from outside; `timeout` is longer than any hold.
  async events(cursor,choice,signal,lists=null,timeout=EVENTS_TIMEOUT_MS) {
    if (!this.config) await this.loadConfig();
    const abort=new AbortController(), timer=setTimeout(()=>abort.abort(),timeout), stop=()=>abort.abort();
    if (signal?.aborted) abort.abort(); else signal?.addEventListener('abort',stop,{once:true});
    try {
      const response=await this.fetch('/api/events',{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json','X-CSRF-Token':this.config.csrf_token,[SESSION_HEADER]:choiceName(choice)},
        body:JSON.stringify(lists?{cursor,lists}:{cursor}),signal:abort.signal});
      let body=null;
      try { body=await response.json(); } catch {}
      if (response.status===401&&!abort.signal.aborted) this.onUnauthorized(choice);
      const again=Number(response.headers?.get?.('Retry-After'));
      return {status:response.status,body,retryAfterMs:Number.isFinite(again)&&again>0?again*1000:null};
    } finally { clearTimeout(timer);signal?.removeEventListener('abort',stop); }
  }
  async send(request,{mutation=false,timeout=20000,choice=null,quiet=false}={}) {
    let answer;
    try { answer=await this.post(request,timeout,choice); }
    catch { this.onConnection(false); throw lost(mutation); }
    return this.settle(()=>this.result(answer.response.status,answer.body,mutation,this.told(choice,quiet)));
  }
  async sendBulk(batch) {
    const choice=batch[0].choice;
    let answer;
    try { answer=await this.post(batch.map(b=>b.request),Math.max(...batch.map(b=>b.timeout)),choice); }
    catch { this.onConnection(false); for (const b of batch) b.reject(lost(false)); return; }
    const items=answer.body;
    // Whatever the calls of one request say of their session is said once.
    const told=this.told(choice);
    if (!answer.response.ok || !Array.isArray(items) || items.length!==batch.length) {
      // The whole request was refused: each call is told as if it had gone alone.
      for (const b of batch) {
        try { b.resolve(this.settle(()=>this.result(answer.response.status,Array.isArray(items)?{}:items,false,told))); }
        catch (error) { b.reject(error); }
      }
      return;
    }
    batch.forEach((b,i)=>{
      const item=items[i]||{}, status=Number.isInteger(item.status)?item.status:200;
      try {
        if (item.id!==b.request.id) throw new ApiError('Invalid operator response',{code:'invalid_response'});
        b.resolve(this.settle(()=>this.result(status,item,false,told)));
      } catch (error) { b.reject(error); }
    });
  }
  /// The result of one call from its HTTP status and body, or the error it
  /// stands for. `told` ([`told`]): where its word of the session goes.
  result(status,body,mutation,told=this.told(null)) {
    if (status===401) {
      told.unauthorized();
      throw new ApiError('The session has ended. Connect TronLink again.',{code:'unauthorized',status:401});
    }
    if (told.over && sessionEnded(status,body)) {
      told.over();
      throw new ApiError('The session has ended. Connect TronLink again.',{code:'session_over',status});
    }
    if (!(status>=200 && status<300) || body?.ok===false || Object.hasOwn(body||{},'error')) {
      const error=body?.error || body || {};
      let code,message;
      if (typeof error==='string' && status>=400) {
        // The web server's own refusal: a code, never a text for the visitor.
        code=/^[a-z_]{1,64}$/.test(error)?error:'request_failed';
        message='The request could not be completed ('+code+')';
      } else if (typeof error==='string') {
        // The operator's: its text, and what kind of failure it is.
        code=Object.hasOwn(OPERATOR_KINDS,body?.kind)?OPERATOR_KINDS[body.kind]:'request_rejected';
        message=error;
      } else {
        code=String(error.code || 'request_rejected');
        message=error.message || error.summary || 'The operator rejected the request';
      }
      throw new ApiError(message,{code,status,unknown:mutation && (status>=500 || code.includes('unknown'))});
    }
    if (!Object.hasOwn(body||{},'result')) throw new ApiError('Invalid operator response',{code:'invalid_response',unknown:mutation});
    return body.result;
  }
}
// A text of what is asked: the same whatever the order of the names in it.
export const asksText=value=>JSON.stringify(value,(_,one)=>one&&typeof one==='object'&&!Array.isArray(one)?Object.fromEntries(Object.keys(one).sort().map(key=>[key,one[key]])):one);
/// The reads of one refresh: what two parts of the page ask at once by the same method with the
/// same parameters is asked once, and its answer, or its refusal, is both's. Shared only while
/// it is waited for — asked again later, it is another request — and only in the visit the
/// refresh began in (`still`); one is made for each refresh, so nothing is shared by two.
export function sharedReads(api,still) {
  const waiting=new Map();
  const read=(method,params)=>{
    if (!still()) return api.rpc(method,params);
    const asks=method+asksText(params);
    if (!waiting.has(asks)) {
      const over=()=>{ waiting.delete(asks); },asked=api.rpc(method,params);
      waiting.set(asks,asked);asked.then(over,over);
    }
    return waiting.get(asks);
  };
  return {rpc:read};
}
export const OPERATOR_VOTE_REASONS=Object.freeze({
  native_vote_preflight_failed:'The node check of the Vote failed before the transaction was sent.',
  operator_vote_rejected:'The request was rejected before sending.',
  operator_vote_failed:'The Vote failed. Check the task status.',
  operator_vote_expired:'The Vote has expired.',
  operator_vote_signer_rejected:'The operator signature was rejected. The Vote was not sent.'
});
const ADMIN_KINDS=new Set(['operator_vote','operator_claim_stake']);
const TERMINAL=new Set(['solid','filled','aborted','cancelled','canceled','expired','failed','rejected','signature_declined','prepared_only']);
/// An intent whose outcome is final: a final status, unless the operator's answer said it is not
/// final yet (`final:false`, a failure in a block not final). Local outcomes (declined, rejected
/// before sending) are final by their status.
function settled(row) { return row.final!==false&&TERMINAL.has(row.status); }
/// What the operator's word on a sent operation makes of its intent, its answer to the sending
/// and its later reads alike. Final only in a final block or expired: a failure in a block that
/// may be taken back, and a refusal by the node, are followed further
/// and may still end otherwise. A failure in a final block stays failed.
export function operationOutcome(op) {
  const final=op?.solid===true||op?.status==='expired';
  return {status:op?.solid===true&&op.status!=='failed'?'solid':String(op?.status||'submitted'),final};
}
/// What a recorded operation can say of itself: the states the operator writes
/// (all but
/// `awaiting_signature`, which is of nothing handed in). The first say where it is —
/// `rejected_waiting_expiry` too: taken and recorded, refused by the node when sent, and
/// followed until it expires or is found in a block after all. The second say that the
/// operator itself does not know yet, and an intent waits on them. Any other word is no
/// state of an operation.
const OPERATION_STATES=new Set(['signed','broadcasting','submitted','included','reorged','failed','solid','rejected','rejected_waiting_expiry','expired']);
const OPERATION_WAITS=new Set(['unknown','reconciliation_required']);
/// Whether `op` is a record of an operation that says a state, and says it without
/// contradicting itself: `solid` is a yes or a no where it is said; what is solid is in a
/// block, and what is not sent yet, or expired, is in none.
export function operationRecord(op) {
  if (!op||typeof op!=='object'||Array.isArray(op)||typeof op.id!=='string'||!op.id) return false;
  if (!OPERATION_STATES.has(op.status)&&!OPERATION_WAITS.has(op.status)) return false;
  if (Object.hasOwn(op,'solid')&&typeof op.solid!=='boolean') return false;
  if (op.status==='solid'&&op.solid===false) return false;
  if (op.solid===true&&!['solid','included','failed'].includes(op.status)) return false;
  return true;
}
/// Whether the operator itself does not know yet what became of the recorded operation.
export function operationWaits(op) { return OPERATION_WAITS.has(op?.status); }
/// Intents that are not a wallet's own transaction handed in with submit_wallet.
const NOT_WALLET=new Set(['order','cancel_order','deposit_withdraw','lease_release','renewal','test_trx','operator_vote','operator_claim_stake',
  'operator_setting','operator_exclusion','operator_release']);
/// Whether the row is of a wallet's transaction: it names the operation and its transaction.
export function walletIntent(row) {
  return !!row&&!NOT_WALLET.has(row.kind)&&typeof row.operationId==='string'&&!!row.operationId&&typeof row.txid==='string'&&!!row.txid;
}
/// Whether what became of the row's thing is told by the portfolio, asked by its name: an
/// order, its cancellation, a withdrawal. A wallet's transaction, a renewal, a request for test
/// TRX and an administrator's action are each asked about in so many words.
export function portfolioIntent(row) {
  return !!row&&!walletIntent(row)&&(!NOT_WALLET.has(row.kind)||['order','cancel_order','deposit_withdraw'].includes(row.kind));
}
export function intentLedgerKey(config) {
  if (!/^[a-f0-9]{64}$/.test(config?.network_id||'') || !/^41[a-f0-9]{40}$/.test(config?.pool||''))
    throw new Error('Could not confirm the network and the pool. Reload the page.');
  return 'teptron.pending.v2.'+config.network_id+'.'+config.pool;
}
// Given up before anything left the page: the review closed, the signature declined.
const NEVER_LEFT=new Set(['prepared_only','signature_declined']);
/// Whether a call that failed was answered by the operator itself, or was never passed on
/// to it (no session): its handling is over, whatever it did. Anything else — no answer, an
/// answer of the web server about the operator, a broken one — says nothing of what became
/// of the call.
export function handlingEnded(error) {
  if (!(error instanceof ApiError)||error.unknown) return false;
  if (error.code==='unauthorized'&&error.status===401) return true;
  return error.status>=200&&error.status<300&&['request_rejected','operator_unavailable','operator_internal','session_over'].includes(error.code);
}
/// Nothing exists before the signed action: an intent is written to the storage when what
/// was signed leaves for the operator (`submitting`) and not before. Until then — prepared,
/// under review, its signature declined — it is kept in the page's memory only and is gone
/// with the page or with `drop`; so is one the operator is known not to have taken
/// (signed-actions.mjs).
export class IntentLedger {
  constructor(storage=globalThis.localStorage,key='teptron.pending.v1') { this.storage=storage; this.key=key; this.drafts=new Map(); }
  setScope(config) {
    // Selecting a fresh scope never rewrites or deletes legacy/other-chain history.
    this.key=intentLedgerKey(config);
    return this.key;
  }
  assertScope(config) {
    if (this.key!==intentLedgerKey(config))
      throw new Error('The network or the pool changed. Reload the page and connect TronLink again.');
    return this.key;
  }
  /// What the storage holds.
  stored() {
    try { const rows=JSON.parse(this.storage.getItem(this.key)||'[]'); return Array.isArray(rows) ? rows.filter(r=>r && typeof r.id==='string') : []; }
    catch { return []; }
  }
  /// What the storage holds, and what this page has prepared and not sent yet.
  all() {
    const rows=this.stored(),ids=new Set(rows.map(r=>r.id));
    for (const draft of this.drafts.values()) if (draft.key===this.key&&!ids.has(draft.row.id)) rows.push(draft.row);
    return rows;
  }
  /// Forgets an intent nothing came of: one prepared and not sent, or one sent that the
  /// operator is known not to have taken — its row waits for an outcome (`submitting`,
  /// `unknown`) and was never told as taken. Anything else stays. The caller answers for
  /// the knowledge (signed-actions.mjs).
  drop(id) {
    this.drafts.delete(id);
    const rows=this.stored(),row=rows.find(r=>r.id===id);
    if (!row||!['prepared','submitting','unknown'].includes(row.stage)) return false;
    this.storage.setItem(this.key,JSON.stringify(rows.filter(r=>r.id!==id)));
    return true;
  }
  save(intent) {
    const allowed=['id','owner','kind','stage','orderId','operationId','txid','createdAt','status','final','summary'];
    const clean=Object.fromEntries(allowed.filter(k=>Object.hasOwn(intent,k)).map(k=>[k,intent[k]]));
    // An action signed by a proof that the operator is known to have taken: from then on
    // its row is the operator's job, whatever state that job is in.
    if(intent.admitted===true)clean.admitted=true;
    // A renewal is asked about by its rental, and may be taken until its consent is over.
    if(clean.kind==='renewal'&&/^[0-9a-f]{64}$/.test(intent.lease)&&Number.isSafeInteger(intent.expiresAt)){clean.lease=intent.lease;clean.expiresAt=intent.expiresAt;}
    if(clean.kind==='operator_vote'&&typeof intent.reasonCode==='string'&&Object.hasOwn(OPERATOR_VOTE_REASONS,intent.reasonCode))clean.reasonCode=intent.reasonCode;
    const action=intent.actionRequest,proof=action?.authorization;
    const expectedMethod={cancel_order:'cancel_order',test_trx:'request_test_trx',operator_vote:'request_operator_vote',operator_claim_stake:'request_operator_claim_stake',operator_setting:'set_operator_setting',operator_exclusion:'request_operator_exclusion',operator_release:'request_operator_release'}[clean.kind];
    if(action&&action.method===expectedMethod&&action.id===clean.id&&proof?.owner===clean.owner&&
      Object.keys(action).sort().join(',')==='authorization,id,method,params'&&
      Object.keys(proof).sort().join(',')==='expires_at_ms,issued_at_ms,nonce,origin,owner,signature,signature_scheme'&&
      action.params&&typeof action.params==='object'&&!Array.isArray(action.params)&&
      typeof proof.origin==='string'&&/^https?:\/\//.test(proof.origin)&&
      /^action\/[a-f0-9]{64}$/.test(proof.nonce)&&/^(0x)?[a-f0-9]{130}$/i.test(proof.signature)&&
      proof.signature_scheme==='tip191_utf8_v1'&&Number.isSafeInteger(proof.issued_at_ms)&&
      Number.isSafeInteger(proof.expires_at_ms)&&proof.issued_at_ms>=0&&
      proof.expires_at_ms>proof.issued_at_ms&&proof.expires_at_ms-proof.issued_at_ms<=180000)
      clean.actionRequest=structuredClone(action);
    const kept=this.stored();
    if (!kept.some(r=>r.id===clean.id)) {
      // Not sent yet: in memory. Given up before it was sent: nothing is left of it.
      if (clean.stage==='prepared') { this.drafts.set(clean.id,{key:this.key,row:clean});return clean; }
      if (NEVER_LEFT.has(clean.status)) { this.drafts.delete(clean.id);return clean; }
    }
    this.drafts.delete(clean.id);
    const rows=kept.filter(r=>r.id!==clean.id);rows.push(clean);
    this.storage.setItem(this.key,JSON.stringify(rows)); return clean;
  }
  update(id,patch) { const row=this.all().find(r=>r.id===id); return row ? this.save({...row,...patch}) : null; }
  forOwner(owner) { return this.all().filter(r=>r.owner===owner); }
  unresolved(owner) { return this.forOwner(owner).filter(r=>r.stage==='unknown' || r.stage==='submitting'); }
  /// What the portfolio is to be asked for by name, at most `max` orders and `max` operations:
  /// every intent whose outcome is not final yet, by its order (orderId) or its operation
  /// (operationId, else its own id: a withdrawal from the deposit is named by the request).
  /// The `orders` given (the one being changed) go first. Of the rest, those that block a new
  /// action take the larger share, those that do not at least a quarter, and each group goes
  /// in turns of its own, separately for orders and operations: whatever either holds, every
  /// name is asked within a few asks. Nothing is sent all at once.
  pendingNames(owner,{orders:extra=[]}={},max=20) {
    const rows=this.forOwner(owner).filter(r=>!ADMIN_KINDS.has(r.kind)&&r.kind!=='renewal'&&!settled(r))
      .sort((a,b)=>(Number(a.createdAt)||0)-(Number(b.createdAt)||0)||(a.id<b.id?-1:a.id>b.id?1:0));
    const blocking=r=>r.stage==='unknown'||r.stage==='submitting';
    const name=id=>typeof id==='string'&&id.length>0&&id.length<=128;
    const keyOf=r=>r.orderId?['orders',r.orderId]:['operations',r.operationId||r.id];
    const out={orders:[...new Set(extra.filter(name))].slice(0,max),operations:[]};
    this.turns||={};
    for (const kind of ['orders','operations']) {
      const ids=group=>[...new Set(rows.filter(r=>blocking(r)===group).map(keyOf).filter(([k,id])=>k===kind&&name(id)).map(([,id])=>id))];
      const first=ids(true).filter(id=>!out[kind].includes(id));
      const rest=ids(false).filter(id=>!out[kind].includes(id)&&!first.includes(id));
      const room=max-out[kind].length;
      let restShare=Math.min(rest.length,first.length?Math.max(1,Math.floor(room/4)):room);
      const firstShare=Math.min(first.length,room-restShare);
      restShare=Math.min(rest.length,room-firstShare);
      for (const [group,list,share] of [['first',first,firstShare],['rest',rest,restShare]]) {
        if (!list.length) continue;
        const turn=kind+'.'+group,start=(this.turns[turn]||0)%list.length;
        for (let i=0;i<share;i++) out[kind].push(list[(start+i)%list.length]);
        this.turns[turn]=start+share;
      }
    }
    return out;
  }
  /// The intents of `owner` as the portfolio tells of them: its open orders and operations in
  /// flight, and those it was asked for by name. One it does not tell of stays as it was:
  /// silence proves nothing (what became of a wallet's hand-in is asked of the operator in
  /// so many words, signed-actions.mjs). An operation is the intent's by the operation id
  /// the row names, and by nothing else where it names one: another operation of the same
  /// transaction is another operation. Only a row that names none (a withdrawal from the
  /// deposit, named by its request; a row of long ago) is told by its own id or, failing
  /// that, by its transaction. One whose transaction is not the row's is not the row's.
  reconcile(owner,portfolio) {
    const operations=[...(portfolio?.operations || []),...(portfolio?.named_operations || [])];
    const orders=[...(portfolio?.orders || []),...(portfolio?.named_orders || [])];
    for (const row of this.forOwner(owner)) {
      // Admin actions reconcile by their exact operator-owned status getters.
      if (ADMIN_KINDS.has(row.kind)) continue;
      // And a renewal by its rental (renewal.mjs).
      if (row.kind==='renewal') continue;
      if (settled(row)) continue;
      // A wallet's hand-in that waits for its outcome leaves the waiting only by the
      // operator's own word of it (get_wallet_submission), never by this projection.
      if (walletIntent(row)&&['unknown','submitting'].includes(row.stage)) continue;
      const named=typeof row.operationId==='string'&&row.operationId.length>0;
      let op=named?operations.find(o=>o.id===row.operationId)
        :operations.find(o=>o.id===row.id) || operations.find(o=>row.txid && o.txid===row.txid);
      // Only a record that says a state, coherently, and — where the row knows its
      // transaction — is of that very transaction.
      if (op && (!operationRecord(op) || (row.txid && op.txid!==row.txid))) op=undefined;
      const order=orders.find(o=>o.id===row.orderId);
      if (op && !operationWaits(op)) {
        this.update(row.id,{stage:'observed',...operationOutcome(op),txid:op.txid || row.txid});
      }
      else if (order && typeof order.status==='string' && order.status && (row.kind!=='cancel_order' || ['cancelled','canceled','filled','expired','aborted'].includes(order.status))) this.update(row.id,{stage:'observed',status:order.status});
    }
  }
}
/// Codes of a read of the indexer that did not come out, whatever the cause: no word for a visitor.
const NOT_READ=new Set(['history_query_failed','active_query_failed','operations_query_failed']);
export function friendlyError(error) {
  const service=serviceWords(error);
  if (service) return service;
  const text=String(error?.message || error || 'The action could not be completed');
  if (NOT_READ.has(text)) return 'We couldn’t load the requested data.';
  if (/denied|rejected by user|cancelled by user|confirmation declined/i.test(text)) return 'The signature was rejected in TronLink. No funds were sent.';
  if (/too many sessions of the site|too_many_session_cookies/.test(text)) return 'This browser is signed in with too many accounts here. Log out of one you no longer use, or clear this site\'s data in the browser, and connect again.';
  if (/transaction signature owner mismatch/i.test(text)) return 'TronLink signed with another account than the one signed in here. Select that account in TronLink and try again. Nothing was sent.';
  if (/insufficient|unfunded|not enough/i.test(text)) return 'Not enough available funds or resources. Check the balance and the limits.';
  if (/reconciliation[ _]required|requires_attention|nonce.*unresolved/i.test(text)) return 'The operator is reconciling an operation sent earlier. Wait for its result.';
  if (/^syncing$/i.test(text)) return 'Synchronizing with the network. Try again in a moment.';
  if (/source.*unavailable|stale|snapshot unavailable/i.test(text)) return 'Current network data is temporarily unavailable. Reload the page later.';
  // A text that names a part of the service is for its operator, not for a visitor.
  if (/signer|executor|poison|sqlite|database|journal/i.test(text)) return 'The service could not complete the action right now. Try again later.';
  return text.slice(0,500);
}
