// One list of operations as the page holds it: the pages of it that were read, and
// what the events tell of its changes laid over them. Nothing is asked here: held-rows.mjs asks.
//
// Every list has a number moved by one with each change, and a page says at which it
// was read. So whatever the order the answers come in, a change is laid on a page
// that is older than it and on no other, and what is shown is a page as the operator
// would give it. What cannot be known from the changes — what stands beyond a page
// that lost a row — is asked for: such a page is `short`.
//
// The same rules as a model, driven through every order of a few steps and long runs
// of many: test/lists-model.mjs; this is driven so too (test/lists.test.mjs).
import {isOperation,isTag} from './pages.mjs';

/// As many changes as the operator tells one who stands behind; more gathered than so
/// many, and the list is read anew.
export const CHANGES_KEPT=1000;
/// The lists there are; the last two are an administrator's.
export const LIST_NAMES=['mine','operator','users'];

const fields=(value,names)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join()===names;
/// A number of the operator's as it is written: a decimal string in its one form.
const number=text=>typeof text==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(text)&&Number.isSafeInteger(Number(text))?Number(text):null;
const word=text=>typeof text==='string'&&/^[a-z_]{1,32}$/.test(text);
const isMissing=words=>Array.isArray(words)&&words.length<=8&&words.every(word);
const isCounts=counts=>Array.isArray(counts)&&counts.every(one=>Array.isArray(one)&&one.length===3&&typeof one[0]==='string'&&typeof one[1]==='string'&&Number.isSafeInteger(one[2])&&one[2]>0);
const isRow=row=>isOperation(row)&&isTag(row.tag)&&Number.isSafeInteger(row.started_key)&&Number.isSafeInteger(row.ended_key);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
/// Where a list stood, read from an answer; null for anything else.
function placed(at) {
  if (!fields(at,'of,rev')||typeof at.of!=='string'||!/^[0-9a-f]{16}$/.test(at.of)) return null;
  const rev=number(at.rev);
  return rev===null?null:{of:at.of,rev};
}
/// The moment a page was read at (`at`, `counts` and what the list misses beside its rows),
/// or null where the answer does not say it whole.
export function pageMoment(data) {
  const at=placed(data?.at);
  return at&&isCounts(data.counts)&&isMissing(data.source?.missing)&&data.rows.every(isRow)?{at,counts:data.counts,missing:data.source.missing}:null;
}
/// What an answer tells of one list, whole and going on from the place it was asked from (`from`,
/// or null) — past it, and past no change it does not tell — or null: no answer.
function toldOf(name,told,from,owner) {
  if (fields(told,'denied')) return name!=='mine'&&told.denied===true?{denied:true}:null;
  const at=placed(told?.at);
  if (!at) return null;
  if (fields(told,'at,missing,resync')) return told.resync===true&&isMissing(told.missing)?{at,missing:told.missing,resync:true}:null;
  const more=fields(told,'at,changes,more,upto'),upto=more?number(told.upto):at.rev;
  if (!from||told.more!==more||!more&&!fields(told,'at,changes,counts,missing,more')||!Array.isArray(told.changes)||upto===null||upto<number(from.seen)) return null;
  let last=number(from.rev);
  const changes=[];
  for (const change of told.changes) {
    const rev=number(change?.rev),gone=fields(change,'gone,rev');
    if (rev===null||rev<=last||!(gone?typeof change.gone==='string'&&change.gone:fields(change,'rev,row')&&isRow(change.row)&&(name!=='mine'||change.row.owner===owner))) return null;
    last=rev;changes.push({rev,id:gone?change.gone:change.row.id,row:gone?null:change.row});
  }
  if (last!==at.rev) return null;
  if (more) return changes.length&&upto>at.rev?{at,changes,more,upto}:null;
  return isCounts(told.counts)&&isMissing(told.missing)&&(changes.length||!same(told.missing,from.missing))?{at,changes,more,counts:told.counts,missing:told.missing}:null;
}
/// What an answer tells of the lists asked for (`asked`: each with its place, or null), by their
/// names; null where any of it is not whole: then nothing of the answer is taken. A list with no
/// place, or one asked by a page ahead of it, is told something always.
export function listsTold(told,asked,owner) {
  if (told===null||typeof told!=='object'||Array.isArray(told)||!Object.keys(told).every(name=>Object.hasOwn(asked,name))) return null;
  const out={};
  for (const [name,from] of Object.entries(asked)) {
    if (!Object.hasOwn(told,name)) { if (!from||number(from.seen)>number(from.rev)) return null;continue; }
    const one=toldOf(name,told[name],from,owner);
    if (!one) return null;
    out[name]=one;
  }
  return out;
}

const keyOf=(row,q)=>q.sort==='ended'?row.ended_key:row.started_key;
/// The order of a list: by the key, then by the id, both descending. A place in it is {key,id}.
const before=(a,b)=>a.key!==b.key?a.key>b.key:a.id>b.id;
const spot=(row,q)=>({key:keyOf(row,q),id:row.id});
const kind=(type,status,q)=>(!q.types||q.types.includes(type))&&(!q.statuses||q.statuses.includes(status));
const fits=(row,q)=>kind(row.type,row.status,q)&&(!q.after||before(q.after,spot(row,q)));

/// `ranges`: the pages held, by what was asked. Of each: its `rows`; `bound`, the last place it
/// is known to, that place too — null where it is known to the end; `rev`, the number it was read
/// at; `counts`, of the whole list at the moment the rows are of now; `old`: of no place known now, its rows good for nothing but to be named in the next
/// asking; `short`: right, and not all of it.
export class HeldList {
  constructor(kept=CHANGES_KEPT) { this.kept=kept;this.turn=0;this.ranges=new Map();this.asks=new Set();this.#anew(null,null); }
  /// Everything held is of nothing known. A page on its way is good if it was read since.
  #anew(at,missing) {
    this.turn++;this.at=at;this.missing=missing;this.done=at?at.rev:-1;this.base=null;this.said=this.done;this.portions=new Map();this.upto=0;
    for (const range of this.ranges.values()) Object.assign(range,{old:true,short:true});
    this.#late();
  }
  /// What is told from now on is kept for the pages on their way, and what was before is not:
  /// one read before now is asked for again.
  #late() { this.log=[];for (const ask of this.asks) Object.assign(ask,{from:this.at?this.at.rev:null,late:true}); }
  /// Where one stands, for the next asking, and the highest number anything held was read at. Between
  /// the portions of a long answer too, so that a break there costs nothing.
  place() {
    if (!this.at) return null;
    const seen=Math.max(this.at.rev,this.upto,...[...this.ranges.values()].filter(range=>!range.old).map(range=>range.rev));
    return {of:this.at.of,rev:String(this.at.rev),seen:String(seen),missing:this.missing};
  }
  /// A page is asked for. `q`: the scope aside, what is asked (types, statuses, sort, after, limit).
  ask(key,q) { const ask={key,q,of:this.at?this.at.of:null,from:this.at?this.at.rev:null,late:false};this.asks.add(ask);return ask; }
  lost(ask) { this.asks.delete(ask);this.#forget(); }
  /// The page is held no more, and one on its way is no longer waited for.
  close(key) { this.ranges.delete(key);for (const ask of this.asks) if (ask.key===key) this.asks.delete(ask);this.#forget(); }
  /// The page came: `rows` of the moment `at`, `counts` and `missing`; `more`: there is more beyond.
  /// False: it is of before what was told, and is to be asked for again.
  page(ask,{at,counts,missing,rows,more}) {
    if (!this.asks.delete(ask)) return false;
    const other=this.at!==null&&at.of!==this.at.of;
    // Of another line than the place, which was told or read since this was asked for: numbers of two
    // lines are not to be compared. It says nothing of what is held, and is asked for again.
    if (other&&(ask.late||ask.of!==this.at.of)) { this.#forget();return false; }
    // Of another line, or of a reading older than what was taken before it was asked for: what is held
    // is not of the records it was read of.
    if (other||this.at&&at.rev<ask.from&&!ask.late) this.#anew(null,null);
    // With no place known the page's own is one as good as any the operator gives.
    if (!this.at) { this.at=at;this.missing=missing;this.done=at.rev;this.#late(); }
    else if (at.rev<ask.from) { this.#forget();return false; }
    const known=this.ranges.get(ask.key);
    // Asked twice, and the later reading came first.
    if (known&&!known.old&&known.rev>at.rev) { this.#forget();return true; }
    const range={q:ask.q,rows,bound:more?spot(rows.at(-1),ask.q):null,rev:at.rev,old:false,short:false,unsure:false};
    this.ranges.delete(ask.key);this.ranges.set(ask.key,range);
    // What was told while it was on its way, and is newer than it.
    this.#lay(range,this.log);
    if (at.rev>=Math.max(this.done,this.said)) { this.missing=missing;this.said=at.rev; }
    // The counts are of the moment the rows are of now: of the reading, or of the last told if that is later.
    this.#count(range,at.rev>=this.done?counts:this.base);this.#forget();
    return true;
  }
  /// What was told to one who asked from `asked` (a place as [`place`] gives it, or null), in the turn it was asked in.
  told(answer,asked) {
    if (answer.resync) {
      // A page came meanwhile and said where the list stands: the next asking goes on from there.
      if (asked||!this.at) this.#anew(answer.at,answer.missing);
      return;
    }
    // Of another line, while a page came that is ahead of the place: whether that page is of what this
    // line goes on from was not asked.
    if (answer.at.of!==this.at.of&&Number(this.place().seen)>Number(asked.seen)) { this.#anew(null,null);return; }
    for (const change of answer.changes) { this.portions.delete(change.id);this.portions.set(change.id,change); }
    this.at=answer.at;this.upto=answer.more?answer.upto:0;
    // A portion is no moment of the list: nothing of it is shown before the last has come.
    if (answer.more) { if (this.portions.size>this.kept) this.#anew(null,null);return; }
    const changes=[...this.portions.values()].sort((a,b)=>a.rev-b.rev);this.portions=new Map();
    if (this.asks.size) this.log.push(...changes);
    this.done=answer.at.rev;this.missing=answer.missing;this.base=answer.counts;
    // A page read later than all that is told now stays as it is, its counts too.
    for (const range of this.ranges.values()) if (!range.old) { this.#lay(range,changes);if (this.done>=range.rev) this.#count(range,this.base); }
    // Too much told while a page is on its way: it is good only if it was read by now.
    if (this.log.length>this.kept) this.#late();
  }
  /// The page as it is now, or null where it has to be read.
  view(key) { const range=this.ranges.get(key);return range&&!range.old&&!range.short?range:null; }
  /// How many the list has of what a page asks for, on all its pages, at the moment of its rows.
  total({q,counts}) { return counts.reduce((n,[type,status,of])=>kind(type,status,q)?n+of:n,0); }
  /// Nothing is kept of what is on no page once no page is on its way.
  #forget() { if (!this.asks.size) this.log=[]; }
  #count(range,counts) {
    range.counts=counts;
    // A first page that holds all there is, by the counts of its own moment, has nothing beyond it.
    if (!range.q.after&&this.total(range)<=range.rows.length) Object.assign(range,{bound:null,short:false});
  }
  /// The changes of one series, in the order of their numbers, laid as one: what a page comes to is
  /// told by where the series ends, not by what was between.
  #lay(range,series) {
    const {q,bound}=range,last=new Map(series.filter(change=>change.rev>range.rev).map(change=>[change.id,change.row]));
    if (!last.size) return;
    const had=new Set(range.rows.map(row=>row.id)),rows=range.rows.filter(row=>!last.has(row.id));let unsure=false;
    for (const [id,row] of last) {
      // All is known down to the bound, that place too; beyond it, only that there is more.
      const fit=row&&fits(row,q),beyond=fit&&bound&&before(bound,spot(row,q));
      if (fit&&!beyond) rows.push(row);
      // Beyond the page no more, gone or come onto it: it may have been all there was beyond a deep one.
      if (q.after&&bound&&!had.has(id)&&!beyond) unsure=true;
    }
    range.rows=rows.sort((a,b)=>before(spot(a,q),spot(b,q))?-1:1);
    if (rows.length>q.limit) { range.rows=rows.slice(0,q.limit);Object.assign(range,{bound:spot(range.rows.at(-1),q),unsure:false,short:false});return; }
    range.unsure=range.bound!==null&&(range.unsure||unsure);
    range.short=range.unsure||range.bound!==null&&rows.length<q.limit;
  }
}
