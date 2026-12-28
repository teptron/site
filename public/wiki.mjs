// The Wiki tab: how the pages of public/wiki are drawn and where their links lead. What they say
// is theirs (wiki/text.mjs tells how one is written); the questions about the pool come with the
// page, the ones for developers when the tab is first opened.
import {escapeHtml as e} from './format.mjs';
import {hasTestFaucet} from './network.mjs';
import {HOLDERS,RENTERS} from './wiki/pool.mjs';
import {GITHUB} from './wiki/text.mjs';
const POOL=[HOLDERS,RENTERS];
export async function loadWiki() {
  const [api,contract,links]=await Promise.all([import('./wiki/api.mjs'),import('./wiki/contract.mjs'),import('./wiki/links.mjs')]);
  return [...api.API,contract.CONTRACT,links.LINKS];
}
/// The place `#/wiki/<rest>` names: a group, or an entry of one; null for what can be neither.
export function wikiPlace(rest) {
  const place=rest.join('-');
  return /^[a-z0-9_-]{1,80}$/.test(place)?place:null;
}
function blockView(block,copy) {
  if (typeof block==='string') return '<p>'+block+'</p>';
  if (block.code) return '<figure class="wiki-code"><figcaption><span>'+e(block.label||'')+'</span><button type="button" class="copy-link wiki-copy" data-action="copy" data-value="'+e(block.code)+'">'+copy+'Copy</button></figcaption><pre tabindex="0"><code>'+e(block.code)+'</code></pre></figure>';
  if (block.list) { const tag=block.ordered?'ol':'ul';return '<'+tag+' class="wiki-list">'+block.list.map(line=>'<li>'+line+'</li>').join('')+'</'+tag+'>'; }
  if (block.rows) return '<div class="wiki-table"><table><thead><tr>'+block.head.map(cell=>'<th>'+e(cell)+'</th>').join('')+'</tr></thead><tbody>'+block.rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  return '<div class="wiki-address"><span>'+e(block.label)+'</span>'+[block.address,block.hex].map(form=>'<button type="button" class="copy-link" data-action="copy" data-value="'+e(form)+'"><code>'+e(form)+'</code>'+copy+'</button>').join('')+'</div>';
}
/// `copy` is the sign of copying.
export function wikiPage(state,copy='') {
  const faucet=hasTestFaucet(state.config),groups=[...POOL,...(state.wikiPages||[])].filter(group=>!group.faucet||faucet);
  const item=(group,[name,title,blocks,says])=>{
    const id=group.name+'-'+name,open=state.wiki?.[id]===true;
    return '<div class="wiki-item" id="wiki-at-'+id+'"><h3><button type="button" class="wiki-head'+(says?' wiki-method':'')+'" data-action="wiki" data-id="'+id+'" aria-expanded="'+(open?'true':'false')+'" aria-controls="wiki-'+id+'" data-link="#/wiki/'+group.name+'/'+name+'">'+
      (says?'<span><code>'+e(title)+'</code> '+e(says)+'</span>':e(title))+'</button></h3>'+
      (open?'<div class="wiki-body" id="wiki-'+id+'">'+(typeof blocks==='function'?blocks():blocks).filter(Boolean).map(block=>blockView(block,copy)).join('')+'</div>':'')+'</div>';
  };
  return '<nav class="wiki-nav" aria-label="Wiki">'+groups.filter(group=>group.nav!==null).map(group=>'<a data-action="wiki-go" href="#/wiki/'+(group.at||group.name)+'">'+e(group.nav||group.title)+'</a>').join('')+'</nav>'+
    '<div class="wiki">'+groups.map(group=>'<section class="card wiki-card'+(group.wide?' wiki-wide':'')+'" id="wiki-at-'+(group.at||group.name)+'"><div class="section-heading"><div><h2>'+e(group.title)+'</h2></div></div>'+
      group.items(state,GITHUB).map(one=>item(group,one)).join('')+'</section>').join('')+
    (state.wikiFailed?'<p class="muted wiki-wide" role="alert">The pages for developers did not load. Reload the page.</p>':'')+'</div>';
}
