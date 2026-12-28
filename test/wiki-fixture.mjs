// The wiki drawn as a visitor has it, for its tests.
import assert from 'node:assert/strict';
import {renderApp} from '../public/views.mjs';
import {loadWiki} from '../public/wiki.mjs';
import {dashboard} from './page-fixture.mjs';
import {rewards} from './whole-fixture.mjs';

export const POOL='41'+'22'.repeat(20),REWARDS='41'+'77'.repeat(20),NET='ab'.repeat(32);
export const pages=await loadWiki();
export const state=(over={})=>({route:'wiki',config:{network_id:NET,pool:POOL,network:'nile',test_only:false},owner:null,busy:null,pending:[],
  dashboard:dashboard({rewards:rewards({contract:REWARDS,period_seconds:86400})}),wikiPages:pages,forms:{},...over});
export const PRIVATE={network_id:NET,pool:POOL,network:'private',test_only:true};
export const ids=html=>[...html.matchAll(/data-action="wiki" data-id="([^"]+)"/g)].map(one=>one[1]);
/// The wiki with everything in it open.
export function whole(over={}) {
  const all=ids(renderApp(state(over)));
  return renderApp(state({...over,wiki:Object.fromEntries(all.map(id=>[id,true]))}));
}
export const main=html=>html.slice(html.indexOf('<div class="wiki">'),html.indexOf('</main>'));
export const text=html=>main(html).replace(/<[^>]+>/g,' ').replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
/// The part of the page that is one entry, with what it opens.
export function entry(html,id) {
  const from=html.indexOf('id="wiki-at-'+id+'"');
  assert.ok(from>0,'nothing in the wiki is '+id);
  const next=html.indexOf('id="wiki-at-',from+10);
  return html.slice(from,next<0?undefined:next);
}
