import test from 'node:test';
import assert from 'node:assert/strict';
import {newPages,loadPage,shownAfter,nextStack,backStack,pager,cursorRefused} from '../public/pages.mjs';
import {ApiError} from '../public/api.mjs';

// A list of `n` rows by pages of `limit`: the cursor is the index of the last row given.
const book=(n,limit)=>async after=>{
  const from=after===null?0:Number(after);
  const rows=Array.from({length:Math.max(0,Math.min(limit,n-from))},(_,i)=>from+i);
  return {total:n,limit,rows,next:from+limit<n?String(from+limit):null};
};
const walk=async(p,ask,step)=>{
  const stack=step>0?nextStack(p):backStack(p);
  if(!stack)return false;
  return loadPage(p,ask,stack[stack.length-1],stack);
};

test('Next follows each page\'s next, Back the cursor below; the page number is how deep the pages go',async()=>{
  const p=newPages(3),ask=book(8,3);
  assert.ok(await loadPage(p,ask,null,[null]));
  assert.deepEqual([p.data.rows,p.stack],[[0,1,2],[null]]);
  assert.ok(await walk(p,ask,1));
  assert.ok(await walk(p,ask,1));
  assert.deepEqual([p.data.rows,p.stack,p.data.next],[[6,7],[null,'3','6'],null]);
  assert.equal(await walk(p,ask,1),false,'no page after the last');
  assert.match(pager(p,'go'),/Page 3 · 8 in all.*data-step="-1">.*data-step="1" disabled/);
  assert.ok(await walk(p,ask,-1));
  assert.deepEqual([p.data.rows,p.stack],[[3,4,5],[null,'3']]);
  assert.ok(await walk(p,ask,-1));
  assert.deepEqual([p.data.rows,p.stack,shownAfter(p)],[[0,1,2],[null],null]);
  assert.equal(await walk(p,ask,-1),false,'no page before the first');
  assert.match(pager(p,'go'),/Page 1 · 8 in all.*data-step="-1" disabled/);
  // One page alone has no pager unless asked to.
  const one=newPages(20);await loadPage(one,book(3,20),null,[null]);
  assert.equal(pager(one,'go'),'');
  assert.match(pager(one,'go',{always:true,middle:'<select>'}),/<\/span><select><button/);
});
test('a page past the end of a list that shrank, or a cursor refused after a restart, leads to the first page, asked once',async()=>{
  const p=newPages(3);
  await loadPage(p,book(9,3),null,[null]);await walk(p,book(9,3),1);await walk(p,book(9,3),1);
  // Six rows before the cursor are gone: nothing after it now; total says 2.
  const asked=[];
  const shrunk=async after=>{asked.push(after);return book(2,3)(after);};
  assert.ok(await loadPage(p,shrunk,shownAfter(p),p.stack));
  assert.deepEqual([asked,p.data.rows,p.stack],[['6',null],[0,1],[null]]);
  // The operator restarted: its cursor is refused, the first page is asked, once.
  await loadPage(p,book(9,3),null,[null]);await walk(p,book(9,3),1);
  const tries=[];
  const restarted=async after=>{tries.push(after);if(after!==null)throw new ApiError('invalid_cursor');return book(9,3)(null);};
  assert.ok(await loadPage(p,restarted,shownAfter(p),p.stack));
  assert.deepEqual([tries,p.stack],[['3',null],[null]]);
  // Refused on the first page too: no loop, the error is told.
  const never=async()=>{throw new ApiError('invalid_cursor');};
  await walk(p,book(9,3),1);
  await assert.rejects(loadPage(p,never,shownAfter(p),p.stack),error=>cursorRefused(error));
  // An empty list: the cursors go.
  const q=newPages(3);await loadPage(q,book(9,3),null,[null]);await walk(q,book(9,3),1);
  await loadPage(q,book(0,3),shownAfter(q),q.stack);
  assert.deepEqual([q.stack,q.data.total],[[null],0]);
});
test('a failed read keeps the page shown; an answer a newer request replaced is dropped',async()=>{
  const p=newPages(3),ask=book(9,3);
  await loadPage(p,ask,null,[null]);await walk(p,ask,1);
  await assert.rejects(loadPage(p,async()=>{throw new ApiError('lost',{code:'transport_unavailable'});},'6',[null,'3','6']));
  assert.deepEqual([p.data.rows,p.stack,p.loading],[[3,4,5],[null,'3'],false]);
  // Back asked, then Next before Back's answer came: Next's answer stands, Back's is dropped.
  let release;
  const slow=after=>new Promise(done=>{release=()=>done(ask(after));});
  const back=loadPage(p,slow,null,[null]);
  const next=loadPage(p,ask,'6',[null,'3','6']);
  assert.ok(await next);
  release();
  assert.equal(await back,false);
  assert.deepEqual([p.data.rows,p.stack,p.loading],[[6,7,8],[null,'3','6'],false]);
  // An answer no longer wanted (another owner) is not taken.
  assert.equal(await loadPage(p,ask,null,[null],()=>false),false);
  assert.deepEqual(p.stack,[null,'3','6']);
});
