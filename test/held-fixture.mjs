// The operator's part of `have`, `tag` and `at`
// (public/held-rows.mjs, public/lists.mjs), for the tests of the site.
import {createHash} from 'node:crypto';

/// The tag of an operation: of all of it, its history too.
export const tagOf=row=>createHash('sha256').update(JSON.stringify(row)).digest('hex').slice(0,32);
/// Where the lists of one operator stand, as far as its answers tell: a list whose page is given another
/// than it was has moved by a number.
export class Places {
  constructor(of='00ff00ff00ff00ff') { this.of=of;this.lists=new Map(); }
  list(scope) { if (!this.lists.has(scope)) this.lists.set(scope,{rev:1,pages:new Map(),counts:new Map()});return this.lists.get(scope); }
  at(scope) { return {of:this.of,rev:String(this.list(scope).rev)}; }
  /// The moment of a page of `rows`, `total` in all: the counts are of every page given till now.
  moment(answer,{scope,types,statuses,sort,limit,after},rows) {
    const list=this.list(scope),asks=JSON.stringify([types,statuses,sort,limit,after]),said=JSON.stringify([rows.map(row=>row?.tag),answer.total]);
    if (list.pages.has(asks)&&list.pages.get(asks)!==said) list.rev++;
    list.pages.set(asks,said);
    for (const pair of [...list.counts.keys()]) { const [type,status]=pair.split(' ');if ((!types||types.includes(type))&&(!statuses||statuses.includes(status))) list.counts.delete(pair); }
    const add=(type,status,n)=>{ if (n>0) list.counts.set(type+' '+status,(list.counts.get(type+' '+status)||0)+n); };
    for (const row of rows) add(row?.type,row?.status,1);
    add(types?.[0]??'mint',statuses?.[0]??'pending',answer.total-rows.length);
    return {at:this.at(scope),counts:[...list.counts].map(([pair,n])=>[...pair.split(' '),n])};
  }
  /// What the events tell of the lists asked for: nothing of one that did not move, and to read
  /// anew one that did, one with no place, and those of `anew`.
  told(asked,anew=[]) {
    const out={};
    for (const scope of anew) this.list(scope).rev++;
    for (const [scope,from] of Object.entries(asked||{})) {
      const {rev}=this.list(scope);
      if (!from||from.of!==this.of||Number(from.rev)!==rev||Number(from.seen)!==rev||from.missing.length) out[scope]={at:this.at(scope),missing:[],resync:true};
    }
    return out;
  }
}
/// An answer of `get_operation_list` as the operator gives it to `params`: `answer` is the one
/// without tags, whose rows may hold their histories. What is no page, or no row, stays as the test made it.
export function given(answer,params,places=new Places()) {
  if (params.id!==undefined) {
    const op=answer?.operation;
    return params.tag===true&&op&&op.tag===undefined?{...answer,operation:{...op,tag:tagOf(op)}}:answer;
  }
  if (!Array.isArray(answer?.rows)) return answer;
  const rows=answer.rows.map(row=>{
    if (!row||typeof row!=='object') return row;
    const {history,...shown}=row,keys=params.at===true?{started_key:row.started_at_ms??-1,ended_key:row.ended_at_ms??-1}:{};
    return {...shown,tag:row.tag??tagOf(row),...keys};
  }),moment=params.at===true?{source:{missing:[]},...places.moment(answer,params,rows)}:{};
  return {...moment,...answer,rows:rows.map((row,i)=>{
    if (params.have===undefined) { const {tag,...shown}=row??{};return row&&typeof row==='object'?answer.rows[i].tag===undefined?shown:row:row; }
    return params.have.includes(row?.tag)&&answer.rows[i].tag===undefined?row.tag:row;
  })};
}
