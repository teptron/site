import {friendlyError,shownError} from './api.mjs';

// Keep feedback inside the dialog that initiated the work. Do not recreate an
// operation, sign again or retry a request when a provider/preflight call fails.
//
// `form` names the form whose submission started the work ({form,setting}).
// While nothing has been reviewed or signed yet, what is wrong is shown in
// that form, beside the field it concerns (state.formError), not in a notice
// at the top of the page. Once the visitor has the review dialog, errors
// belong to the dialog, and after the request has left, to the operation.
//
// A refusal of the action is said with its reason. A service that did not answer is said in
// the page's own words, by the error's code or flag, and the dialog stays ready to be
// confirmed again; where the request may have been carried out, that is said first.
// Anything else goes to the console only. Reading in the background says nothing here
// (api.mjs readFailed).
export async function workWithFeedback(state,label,work,{render,toast,form=null,log=globalThis.console}) {
  if (state.busy) return;
  const confirmation=state.confirm;
  if (confirmation) confirmation.error=null;
  if (form) state.formError=null;
  state.busy=label;render();
  try {return await work();}
  catch(error) {
    const message=shownError(error,log);
    if (message===null) return;
    if (state.networkDialog) {
      state.networkError={message,nodeUrl:error?.nodeUrl||null};render();
    } else if (confirmation && state.confirm===confirmation) {
      confirmation.error=message;render();
    } else if (form && !confirmation && !state.confirm) {
      state.formError=formError(form,error,message);render();
    } else toast(message,'danger');
  } finally {state.busy=null;render();}
}
const NAME=/^[A-Za-z0-9_-]+$/;
/// What is wrong, where: the form, its row if it has rows, the field if known.
export function formError(form,error,message=friendlyError(error)) {
  const field=typeof error?.field==='string'&&NAME.test(error.field)?error.field:null;
  const index=field!==null&&Number.isSafeInteger(error?.index)&&error.index>=0?error.index:null;
  return {form:form.form,setting:form.setting||null,field,index,message};
}
/// Puts the message into the drawn page: inside the label of its field, or,
/// when no field is known, where the form says its errors go
/// ([data-form-error]) or above its submit button. A field hidden in a
/// collapsed block is shown. Returns the note, or null when the form is not
/// on the page.
export function placeFormError(root,found,create) {
  for (const old of root.querySelectorAll('.form-error')) old.remove();
  if (!found || !NAME.test(String(found.form)) || found.setting&&!NAME.test(String(found.setting))) return null;
  const form=root.querySelector('form[data-form="'+found.form+'"]'+(found.setting?'[data-setting="'+found.setting+'"]':''));
  if (!form) return null;
  const note=create('p');
  note.className='small danger-text form-error';note.setAttribute('role','alert');note.textContent=found.message;
  // A field or an error place may stand outside its form and name it (form="id").
  const own=NAME.test(String(form.id||''))?form.id:null;
  const within=(inside,outside)=>form.querySelector(inside)||(own?root.querySelector(outside):null);
  const named=found.field?'[name="'+found.field+'"]'+(found.index===null?'':'[data-vote-index="'+found.index+'"]'):null;
  const input=named?within(named,'[form="'+own+'"]'+named):null;
  if (input) {
    const hidden=input.closest('details');if (hidden) hidden.open=true;
    const label=input.closest('label');
    if (label) label.appendChild(note); else input.insertAdjacentElement('afterend',note);
    input.setAttribute('aria-invalid','true');
    return note;
  }
  const place=within('[data-form-error]','[data-form-error="'+own+'"]'),submit=form.querySelector('button[type="submit"]');
  if (place) place.appendChild(note);
  else if (submit) submit.insertAdjacentElement('beforebegin',note);
  else form.appendChild(note);
  return note;
}

/// Where a notice stands in the window: under the control that caused it
/// (above it when there is no room below), kept inside the window; at the top
/// in the middle when nothing on the page caused it. `at` is the rectangle of
/// the control in window coordinates, `size` the notice, `view` the window.
export function noticePlace(at,size,view,gap=8) {
  const fit=(value,most)=>Math.round(Math.max(gap,Math.min(value,most)));
  const mostLeft=view.width-size.width-gap,mostTop=view.height-size.height-gap;
  if (!at) return {left:fit((view.width-size.width)/2,mostLeft),top:fit(16,mostTop)};
  const below=at.bottom+gap,above=at.top-gap-size.height;
  const top=below+size.height+gap<=view.height||above<gap?below:above;
  return {left:fit(at.left+at.width/2-size.width/2,mostLeft),top:fit(top,mostTop)};
}
/// The rectangle of a control, as noticePlace takes it.
export function anchorOf(element) {
  const box=element?.getBoundingClientRect?.();
  if (!box||!(box.width>0||box.height>0)) return null;
  return {left:box.left,top:box.top,bottom:box.bottom,width:box.width};
}

export async function copyWithFeedback(value,{clipboard=globalThis.navigator?.clipboard,toast}) {
  if (!value) return false;
  try {
    if (typeof clipboard?.writeText!=='function') throw new Error('clipboard unavailable');
    await clipboard.writeText(value);
  } catch {
    toast('Could not copy. Copy it by hand: '+value,'warning',{floating:true,duration:8000});
    return false;
  }
  toast('Copied','success',{floating:true,duration:1800});
  return true;
}
