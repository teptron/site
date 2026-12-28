// The page is drawn as one text of HTML for its whole state. This brings what
// is on the screen to that text by changing only what differs: a text that
// changed, an attribute, a row that came or went. Everything else is the
// same element as before, so a field keeps its caret, an open list stays
// open, a block the visitor opened stays open, nothing moves.
//
// morph(root, html) is for the page; morphChildren(old, fresh, focused)
// does the work on any two trees and is what the tests drive.
const ELEMENT=1,TEXT=3,COMMENT=8;
const FIELD=new Set(['INPUT','TEXTAREA','SELECT']);

// What makes an element the same element in the next drawing. Fields and
// forms are told apart by what they are for, anything else by its id, or
// failing that by its first class.
function identity(node) {
  if (node.nodeType!==ELEMENT) return '#'+node.nodeType;
  const get=name=>node.getAttribute(name)||'';
  let key=get('id')||get('data-key');
  if (!key&&node.nodeName==='FORM') key='form:'+get('data-form')+':'+get('data-setting');
  if (!key&&FIELD.has(node.nodeName)) key='field:'+get('name')+':'+get('data-vote-index')+':'+get('form');
  if (!key) key='.'+get('class').split(' ')[0];
  return node.nodeName+'|'+key;
}
const same=(a,b)=>a.nodeType===b.nodeType&&(a.nodeType!==ELEMENT||identity(a)===identity(b));

function attributes(old,fresh,focused) {
  const field=FIELD.has(old.nodeName),active=old===focused;
  for (const {name} of [...old.attributes]) {
    if (fresh.hasAttribute(name)) continue;
    // A block the visitor opened stays open; the page opens blocks, it never closes them.
    if (name==='open'&&old.nodeName==='DETAILS') continue;
    old.removeAttribute(name);
    if (field&&name==='value'&&!active) old.value='';
  }
  for (const {name,value} of [...fresh.attributes]) {
    const changed=old.getAttribute(name)!==value;
    if (changed) old.setAttribute(name,value);
    // The text of a field is the visitor's while the field is being typed in.
    if (field&&name==='value'&&!active&&old.value!==value) old.value=value;
  }
  if (old.nodeName==='INPUT'&&'checked' in old) {
    const checked=fresh.hasAttribute('checked');
    if (old.checked!==checked) old.checked=checked;
  }
  if (old.nodeName==='OPTION'&&'selected' in old&&old.parentNode!==focused) {
    const selected=fresh.hasAttribute('selected');
    if (old.selected!==selected) old.selected=selected;
  }
}

// A list of choices that is being chosen from is left as it is.
function inUse(node,focused) {
  if (!focused) return false;
  if (node.nodeName==='SELECT') return node===focused;
  if (node.nodeName==='DATALIST') return !!node.getAttribute('id')&&focused.getAttribute?.('list')===node.getAttribute('id');
  return false;
}

function element(old,fresh,focused) {
  if (old.isEqualNode?.(fresh)&&!FIELD.has(old.nodeName)&&!old.querySelector?.('input,textarea,select,details')) return;
  if (inUse(old,focused)) return;
  attributes(old,fresh,focused);
  if (old.nodeName==='TEXTAREA') {
    if (old!==focused&&old.value!==fresh.textContent) old.value=fresh.textContent;
    return;
  }
  morphChildren(old,fresh,focused);
}

export function morphChildren(old,fresh,focused=null) {
  const wanted=[...fresh.childNodes];
  let at=old.firstChild;
  for (let index=0;index<wanted.length;index++) {
    const next=wanted[index];
    // What stands here and has no place further on goes; nothing is moved for it.
    while (at&&!same(at,next)&&!wanted.slice(index+1).some(later=>same(at,later))) {
      const gone=at;at=at.nextSibling;old.removeChild(gone);
    }
    let target=null;
    if (at&&same(at,next)) { target=at;at=at.nextSibling; }
    else {
      for (let ahead=at?.nextSibling;ahead;ahead=ahead.nextSibling) if (same(ahead,next)) { target=ahead;break; }
      if (target) old.insertBefore(target,at);
    }
    if (!target) { old.insertBefore(next.cloneNode(true),at);continue; }
    if (target.nodeType===ELEMENT) element(target,next,focused);
    else if ((target.nodeType===TEXT||target.nodeType===COMMENT)&&target.data!==next.data) target.data=next.data;
  }
  while (at) { const gone=at;at=at.nextSibling;old.removeChild(gone); }
}

export function morph(root,html,documentRef=globalThis.document) {
  const template=documentRef.createElement('template');
  template.innerHTML=html;
  // Nodes of the template belong to another document; a copy that belongs to the page is put in.
  const fresh=documentRef.importNode(template.content,true);
  morphChildren(root,fresh,documentRef.activeElement);
}
