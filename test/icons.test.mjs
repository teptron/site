// The site's icon: every file the page names is there and is what the page says it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderApp} from '../public/views.mjs';

const file=name=>readFileSync(new URL('../public'+name,import.meta.url));
const page=file('/index.html').toString();
const links=[...page.matchAll(/<link ([^>]*)>/g)].map(([,text])=>Object.fromEntries([...text.matchAll(/([a-z]+)="([^"]*)"/g)].map(([,key,value])=>[key,value])));
/// A PNG's own word of its width, height and kind of colour (6: with transparency, 2: without).
function png(data) {
  assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  return {width:data.readUInt32BE(16),height:data.readUInt32BE(20),colour:data[25]};
}

test('a browser tab: one file with the three small sizes, under the name asked for without a link',()=>{
  const link=links.find(link=>link.href==='/favicon.ico');
  assert.equal(link.rel,'icon');
  const data=file(link.href);
  assert.deepEqual([data.readUInt16LE(0),data.readUInt16LE(2)],[0,1]);
  const sizes=Array.from({length:data.readUInt16LE(4)},(_,i)=>{
    const at=6+16*i,length=data.readUInt32LE(at+8),start=data.readUInt32LE(at+12),image=png(data.subarray(start,start+length));
    assert.deepEqual([image.width,image.height],[data[at],data[at+1]]);
    return image.width+'x'+image.height;
  });
  assert.equal(sizes.join(' '),link.sizes);
  assert.equal(link.sizes,'16x16 32x32 48x48');
});

test('the larger icons are of the size the page names',()=>{
  const large=links.filter(link=>/icon/.test(link.rel)&&link.href!=='/favicon.ico');
  assert.deepEqual(large.map(link=>[link.rel,link.sizes]),[['icon','192x192'],['apple-touch-icon','180x180']]);
  for (const link of large) {
    const image=png(file(link.href));
    assert.equal(image.width+'x'+image.height,link.sizes);
    // A phone shows a transparent corner black.
    if (link.rel==='apple-touch-icon') assert.equal(image.colour,2);
  }
});

test('the mark stands beside the name and in the view before the page starts',()=>{
  const state={route:'energy',owner:null,config:{network:'nile'},dashboard:null,portfolio:null,tep:null,active:null,sessions:[]};
  const mark=/<img class="brand-symbol" src="([^"]+)" alt="" width="36" height="36"><span>teptron/.exec(renderApp(state));
  assert.ok(mark);
  assert.match(page,new RegExp('<img class="brand-mark" src="'+mark[1]+'" alt=""'));
  const image=png(file(mark[1]));
  assert.deepEqual([image.width,image.height],[108,108]);
});

test('no icon is asked for with a query, and none is heavy',()=>{
  // The gateway takes a query on the stylesheet's address only.
  for (const name of ['/mark.png',...links.filter(link=>/icon/.test(link.rel)).map(link=>link.href)]) {
    assert.match(name,/^\/[a-z0-9-]+\.(png|ico)$/);
    assert.ok(file(name).length<48*1024,name);
  }
});
