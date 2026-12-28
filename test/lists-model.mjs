// A model of the lists of operations told by their changes: the operator's records, the
// answers, and a site that holds pages and lays the changes over them. No product code: it
// says what the messages must carry for the site to show, whatever the order of the answers,
// what a whole reading would show (lists-model.test.mjs drives it through the orders).
//
// `who` is whose list it is: an owner's own, or 'users' (all of them, an administrator's).
// Every list has a number of its own, moved by one with every change of it: `rev`. A row keeps
// the number of its last change in each list it stands in; one gone from a list leaves its name
// there with the number of its going (`gone`).
//
// `of` names the line the numbers are of: every start of the operator begins one, in memory, and
// a list takes it with its first change after. The list keeps the line before and where it ended
// (`prev`, `began`), so a start costs no one a reading, and numbers given before an older copy of
// the records was put back are told from those given after.
//
// `bug` names one rule left out, to show that the driving finds it missing.

export const USERS='users';
/// The order of a list: by the key, then by the id, both descending.
const before=(a,b,sort)=>a[sort]!==b[sort]?a[sort]>b[sort]:a.id>b.id;
const inOrder=(rows,sort)=>[...rows].sort((a,b)=>before(a,b,sort)?-1:1);
const kind=(row,q)=>(!q.types||q.types.includes(row.type))&&(!q.statuses||q.statuses.includes(row.status));
const fits=(row,q)=>kind(row,q)&&(!q.after||before({id:q.after.id,[q.sort]:q.after.key},row,q.sort));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
/// A row as it is given: in the list of all with its owner.
const given=(who,{id,owner,type,status,started,ended,text})=>({id,...(who===USERS&&{owner}),type,status,started,ended,text});
export const pageOf=(who,rows,q)=>{ const all=inOrder(rows.filter(row=>fits(row,q)),q.sort);return {rows:all.slice(0,q.limit).map(row=>given(who,row)),more:all.length>q.limit}; };
export const countsOf=rows=>{ const n={};for (const row of rows) n[row.type+' '+row.status]=(n[row.type+' '+row.status]||0)+1;return Object.fromEntries(Object.entries(n).sort()); };

let lines=0;
export class Operator {
  constructor({bug=null,behind=50}={}) { this.bug=bug;this.behind=behind;this.missing=[];this.begin(); }
  /// Records with nothing in them.
  begin() { this.lists=new Map();this.rows=new Map();this.gone=new Map();this.past=new Map();this.start(); }
  start() { this.line='l'+(++lines); }
  /// The records as they are now, to be put back later: the operator starts anew over them.
  copy() { return {lists:new Map(this.lists),rows:new Map(this.rows),gone:new Map(this.gone),past:new Map(this.past)}; }
  putBack({lists,rows,gone,past}) {
    Object.assign(this,{lists:new Map(lists),rows:new Map(rows),gone:new Map(gone),past:new Map(past)});
    if (this.bug!=='a copy put back not told') this.start();
  }
  #list(who) { return this.lists.get(who)||{rev:0,line:'none',began:0,prev:null}; }
  place(who) { const {line,rev}=this.#list(who);return {of:line,rev}; }
  #move(who) {
    const list=this.#list(who),rev=list.rev+1;
    this.lists.set(who,list.line===this.line?{...list,rev}:{rev,line:this.line,began:list.rev,prev:list.line});
    // Whoever stands further behind reads anew: what went before that is asked for by no one.
    const kept=this.behind-(this.bug==='the names gone let go too soon'?1:0);
    for (const [key,g] of this.gone) if (g.who===who&&g.rev<=rev-kept) this.gone.delete(key);
    return rev;
  }
  /// Whether a place is of this line of numbers, and not too far behind. `seen`: the highest number
  /// anything held was read at, a page or a portion, which may be ahead of the place; in an older
  /// copy put back it is not there.
  known(who,from) {
    if (!from) return false;
    const {rev,line,began,prev}=this.#list(who),seen=this.bug==='a page ahead of the place not said'?from.rev:from.seen;
    return seen<=rev&&rev-from.rev<=this.behind&&(from.of===line||from.of===prev&&(seen<=began||this.bug==='numbers of before a copy put back taken'));
  }
  #went(who,id) { const rev=this.#move(who);if (this.bug!=='nothing kept of what went') this.gone.set(who+' '+id,{who,id,rev}); }
  /// Kept for the driving alone: each list as it was at each of its numbers.
  #keep(...whose) { for (const who of new Set(whose)) this.past.set(who+' '+this.place(who).rev,this.of(who)); }
  was(who,rev) { return this.past.get(who+' '+rev)||[]; }
  put(row) {
    const old=this.rows.get(row.id),whose=[row.owner,USERS].filter(Boolean);
    if (old&&old.owner===row.owner&&same(given(USERS,old),given(USERS,row))) return;
    if (old?.owner&&old.owner!==row.owner&&this.bug!=='the former owner not told') this.#went(old.owner,row.id);
    this.rows.set(row.id,{...row,revs:Object.fromEntries(whose.map(who=>[who,this.#move(who)]))});
    for (const who of whose) this.gone.delete(who+' '+row.id);
    this.#keep(...[old?.owner].filter(Boolean),...whose);
  }
  remove(id) {
    const old=this.rows.get(id);if (!old) return;
    const whose=[old.owner,USERS].filter(Boolean);this.rows.delete(id);for (const who of whose) this.#went(who,id);this.#keep(...whose);
  }
  of(who) { return [...this.rows.values()].filter(row=>who===USERS||row.owner===who); }
  /// A page, of one reading of the records: `at` is where the list stood in it.
  page(who,q) { const rows=this.of(who);return {at:this.place(who),...pageOf(who,rows,q),counts:countsOf(rows),missing:[...this.missing]}; }
  /// What changed after `from`, in the order of the numbers, `most` at a time: a row as it is
  /// now, or the name of one that went. `at` is where to go on from; only after the last portion
  /// is it a moment of the list, and the counts come with that one alone. What the list misses of
  /// its sources is told whenever the one who asks knows it otherwise. Nothing new: null. `upto` of a
  /// portion: where the list stood as it was read — a row changed since the portion's end is not in it.
  changes(who,from,most) {
    const at=this.place(who),missing=[...this.missing];
    if (!this.known(who,from)) return {at,resync:true,missing};
    if (from.rev===at.rev&&(same(from.missing,missing)||this.bug==='what is missing told with rows alone')) return null;
    const all=[...this.of(who).map(row=>({rev:row.revs[who],id:row.id,row:given(who,row)})),...[...this.gone.values()].filter(g=>g.who===who).map(({id,rev})=>({rev,id,row:null}))]
      .filter(change=>change.rev>from.rev).sort((a,b)=>a.rev-b.rev);
    const changes=all.slice(0,most),more=all.length>changes.length;
    if (!more) return {at,changes,more,counts:countsOf(this.of(who)),missing};
    // Of the line of this reading, where the number is of the line before too: it was found to go on in this one.
    return {at:this.bug==='the last number for a portion'?at:{of:at.of,rev:changes.at(-1).rev},upto:at.rev,changes,more};
  }
}

/// One list as a site holds it. `ranges`: pages asked for, each with the number it is true to, and
/// `bound`: the last place it is known to — null where it is known to the end. `old`: shown still,
/// and not of these numbers. `short`: to be asked again; its rows are right, and not all.
export class Site {
  constructor({bug=null,kept=50}={}) { this.bug=bug;this.kept=kept;this.turn=0;this.ranges=new Map();this.#anew(null); }
  /// Everything held is of nothing any more; the pages stay shown till they are read again.
  #anew(at,missing=null) {
    this.turn++;this.at=at;this.done=at?.rev??-1;this.missing=missing;this.base=null;this.log=[];this.loading=new Map();this.portions=new Map();this.upto=0;
    for (const range of this.ranges.values()) Object.assign(range,{old:true,short:true});
  }
  /// Another owner, session or term of the role: nothing stays.
  leave() { this.ranges.clear();this.#anew(null); }
  show(name,q) { this.ranges.set(name,{q,rows:null,bound:null,rev:-1,old:true,short:true,unsure:false});this.loading.delete(name); }
  /// Where it stands, for the next asking: between portions too, so that a break costs nothing.
  place() { return this.at&&{...this.at,seen:Math.max(this.at.rev,this.bug==='a portion\'s reading not said'?0:this.upto,...[...this.ranges.values()].filter(range=>!range.old).map(range=>range.rev)),missing:this.missing}; }
  /// The pages to be asked for: once it is known from where the changes are told, and one that is
  /// shown already only when all that is told has come.
  wanted() { return this.at?[...this.ranges].filter(([name,range])=>range.short&&!this.loading.has(name)&&(range.old||!this.portions.size)).map(([name])=>name):[]; }
  ask(name) { const asked={name,q:this.ranges.get(name).q,from:this.at.rev};this.loading.set(name,asked);return asked; }
  lost(asked) { if (this.loading.get(asked.name)===asked) this.loading.delete(asked.name);this.#forget(); }
  page(asked,answer) {
    if (this.loading.get(asked.name)!==asked&&this.bug!=='a page of before taken') return;
    this.loading.delete(asked.name);
    const range=this.ranges.get(asked.name);if (!range) return;
    // Of another line, or of a reading older than what was taken before it was asked for.
    if (answer.at.of!==this.at?.of||answer.at.rev<asked.from) { this.#anew(null);return; }
    Object.assign(range,{rows:answer.rows,bound:answer.more?answer.rows.at(-1):null,rev:answer.at.rev,old:false,short:false,unsure:false});
    // What was told while it was on its way, and is newer than it.
    if (this.bug!=='nothing laid over a late page') this.#lay(range,this.log);
    // The counts are of the moment the rows are of now: of the reading, or of the last told if that is later.
    this.#count(range,answer.at.rev>=this.done||this.bug==='counts of before taken'?answer.counts:this.base);this.#forget();
  }
  /// `asked`: the place it was asked from.
  told(answer,asked) {
    if (!answer) return;
    if (answer.resync) { this.#anew(answer.at,answer.missing);return; }
    // Of another line, while a page came that is ahead of the place: whether that page is of what this
    // line goes on from was not asked.
    if (answer.at.of!==this.at.of&&this.place().seen>asked.seen&&this.bug!=='another line taken with a page ahead') { this.#anew(null);return; }
    // A portion is no moment of the list: nothing of it is shown before the last has come.
    for (const change of answer.changes) { this.portions.delete(change.id);this.portions.set(change.id,change); }
    this.at=answer.at;this.upto=answer.more?answer.upto:0;
    if (answer.more&&this.bug!=='portions shown one by one') { if (this.portions.size>this.kept) this.#anew(null);return; }
    const changes=[...this.portions.values()].sort((a,b)=>a.rev-b.rev);this.portions=new Map();
    if (this.loading.size) this.log.push(...changes);
    this.done=answer.at.rev;
    if (answer.counts) { this.missing=answer.missing;this.base=answer.counts; }
    // A page read later than all that is told now stays as it is, its counts too.
    for (const range of this.ranges.values()) if (!range.old) { this.#lay(range,changes);if (answer.counts&&(answer.at.rev>=range.rev||this.bug==='a later page counted back')) this.#count(range,answer.counts); }
    // Too much told while a page is on its way: that page is no use, and is asked for again.
    if (this.log.length>this.kept) { this.loading.clear();this.log=[]; }
  }
  /// Nothing is kept of what is on no page once no page is on its way.
  #forget() { if (!this.loading.size) this.log=[]; }
  #count(range,counts) {
    range.counts=counts;
    // A first page that holds all there is, by the counts of its own moment, has nothing beyond it.
    if (!range.q.after&&this.total(range)<=range.rows.length) Object.assign(range,{bound:null,short:false});
  }
  /// The number a page is true to.
  moment(range) { return Math.max(range.rev,this.done); }
  /// How many the list has of what a page asks for, on all its pages, at the moment of its rows.
  total({q,counts}) { return Object.entries(counts||{}).reduce((n,[pair,of])=>{ const [type,status]=pair.split(' ');return kind({type,status},q)?n+of:n; },0); }
  more(range) { return range.bound!==null; }
  /// The changes of one series, in the order of their numbers, laid as one: what a page comes to is
  /// told by where the series ends, not by what was between.
  #lay(range,series) {
    const {q,bound}=range,last=new Map(series.filter(change=>change.rev>range.rev||this.bug==='a page newer than the changes not minded').map(change=>[change.id,change.row]));
    const had=new Set(range.rows.map(row=>row.id)),rows=range.rows.filter(row=>!last.has(row.id));let unsure=false;
    for (const [id,row] of last) {
      // All is known down to the bound, that place too; beyond it, only that there is more.
      const fit=row&&fits(row,q),beyond=fit&&bound&&before(bound,row,q.sort);
      if (fit&&(!beyond||this.bug==='a row beyond the bound taken')) rows.push(row);
      // Beyond the page no more, gone or come onto it: it may have been all there was beyond a deep one.
      if (q.after&&bound&&!had.has(id)&&!beyond) unsure=true;
    }
    range.rows=inOrder(rows,q.sort);
    if (range.rows.length>q.limit) { range.rows=range.rows.slice(0,q.limit);range.bound=range.rows.at(-1);range.unsure=false;range.short=false;return; }
    range.unsure=range.bound!==null&&(range.unsure||unsure)&&this.bug!=='the end of a deep page trusted';
    range.short=range.unsure||range.bound!==null&&range.rows.length<q.limit&&this.bug!=='a gap left';
  }
}
const totalOf=(rows,q)=>rows.filter(row=>kind(row,q)).length;
/// At rest what a site shows is what a whole reading gives: its pages, how many there are, what is missing.
export function unlike(site,operator,who) {
  for (const [name,range] of site.ranges) {
    const page=pageOf(who,operator.of(who),range.q);
    if (range.old||!same(range.rows,page.rows)) return name+': '+JSON.stringify(range.rows)+' and not '+JSON.stringify(page.rows);
    if (site.more(range)!==page.more) return name+': more beyond it '+site.more(range);
    if (site.total(range)!==totalOf(operator.of(who),range.q)) return name+': '+site.total(range)+' in all';
  }
  return same(site.missing,operator.missing)?null:'missing '+JSON.stringify(site.missing);
}
/// And after every answer before that: a page is the list as it was at one moment — one that is
/// `short` as far as it goes — and how many there are is said of that very moment.
export function torn(site,operator,who) {
  if (!operator.known(who,site.place())||site.at.of!==operator.place(who).of) return null;
  for (const [name,range] of site.ranges) {
    if (range.old) continue;
    const then=operator.was(who,site.moment(range)),{rows}=pageOf(who,then,range.q);
    if (!same(range.rows,range.short?rows.slice(0,range.rows.length):rows)) return name+' is of no moment: '+JSON.stringify(range.rows)+' and not '+JSON.stringify(rows);
    if (site.total(range)!==totalOf(then,range.q)) return name+': '+site.total(range)+' in all, and at the moment of its rows '+totalOf(then,range.q);
  }
  return null;
}
