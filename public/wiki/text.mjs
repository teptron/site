// What the pages of the wiki are written with. A page is a list of groups; a group is
// {name, title, items(state)}, an item [name, title, blocks, says]: its link is
// #/wiki/<group>/<item>, `says` is what stands beside a title that is code, `blocks` (or what
// gives them when the item is open) is what the title opens. A block is a paragraph of HTML —
// p() makes one of plain text — or what code(), table(), list() and address() give. To add a
// page is to add an item.
import {escapeHtml as e} from '../format.mjs';
// Where the source code is published, or null: then nothing of it is said, here, in the footer and in llms.txt.
export const GITHUB='https://github.com/teptron';
// The group for questions and feedback.
export const TELEGRAM='https://t.me/teptron';
export const live=text=>'<strong class="wiki-live">'+e(text)+'</strong>';
/// Plain text as HTML: `code` in backquotes, [words](#/section) and [words](https://…) as links.
export function rich(text) {
  return e(text).replace(/`([^`]+)`/g,'<code>$1</code>')
    .replace(/\[([^\][]+)\]\((#\/[a-z0-9_/-]+|https:\/\/[^\s()]+)\)/g,(all,words,to)=>to[0]==='#'
      ?'<a class="inline-link"'+(to.startsWith('#/wiki')?' data-action="wiki-go"':'')+' href="'+to+'">'+words+'</a>'
      :'<a class="inline-link" href="'+to+'" target="_blank" rel="noopener noreferrer">'+words+'</a>');
}
export const p=text=>rich(text);
export const code=(text,label)=>({code:text,label});
export const list=(...lines)=>({list:lines.map(rich)});
export const steps=(...lines)=>({list:lines.map(rich),ordered:true});
export const table=(head,rows)=>({head,rows:rows.map(row=>row.map(rich))});
/// An address of the pool's own, in both of its forms.
export const address=(label,base58,hex)=>({address:base58,hex,label});
/// A value as JSON that is short and still readable: what fits on a line stays on it.
export function json(value,indent='') {
  const flat=JSON.stringify(value);
  if (value===null||typeof value!=='object'||flat.length+indent.length<=76) return flat;
  const next=indent+'  ',array=Array.isArray(value);
  return (array?'[':'{')+'\n'+(array?value.map(one=>next+json(one,next)):Object.entries(value).map(([key,one])=>next+JSON.stringify(key)+': '+json(one,next))).join(',\n')+'\n'+indent+(array?']':'}');
}
