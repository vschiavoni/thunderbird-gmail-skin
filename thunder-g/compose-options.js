// The "more options" menu of embedded composers: plain text mode and printing.
const COMPOSE_OPTIONS_CSS=`
  #composeToolbar2 > :is(#gm-more-options,#gm-discard-draft){display:inline-flex!important;flex:none!important;align-items:center;justify-content:center;box-sizing:border-box;width:28px;min-width:0;height:28px;min-height:0;margin:0;padding:0;border:0;border-radius:50%;background:transparent;color:light-dark(#444746,#c4c7c5);cursor:pointer}
  #composeToolbar2 > #gm-more-options{order:3!important;margin-inline-start:4px}
  #composeToolbar2 > :is(#gm-more-options,#gm-discard-draft):is(:hover,[aria-expanded="true"]){background:light-dark(rgb(68 71 70 / .1),rgb(227 227 227 / .12))}
  #composeToolbar2 > :is(#gm-more-options,#gm-discard-draft):focus-visible{outline:2px solid #1a73e8}
  :root[data-gm-plain-text] #FormatToolbox{display:none!important}
`;
// Text is sent without styles in this mode, so do not show any.
const PLAIN_TEXT_CSS=`@media screen{body *{font-family:inherit!important;font-size:inherit!important;font-weight:inherit!important;font-style:inherit!important;text-decoration:none!important;color:inherit!important;background:none!important}}`;
const INLINE_FORMATTING='b,strong,i,em,u,s,strike,del,ins,tt,code,kbd,samp,var,big,small,sub,sup,font,span[style],span[class],mark,cite,abbr,acronym,dfn,q';

// Thunderbird keeps an HTML editor and converts on delivery. Use that same
// setting, which is also stored in drafts, and keep formatting out of the text.
function installPlainTextMode(native,formats=Ci.nsIMsgCompSendFormat){
  const compose=native.gMsgCompose,editor=native.GetCurrentEditor?.(),doc=editor?.document,root=native.document.documentElement;
  const inert={available:false,active:false,set(){},close(){}};
  if(!compose?.composeHTML || !doc)return inert;
  const fields=compose.compFields,utils=doc.defaultView.windowUtils;
  const uri='data:text/css;charset=utf-8,'+encodeURIComponent(PLAIN_TEXT_CSS);
  let active=false,closed=false,converting=false,rich=fields.deliveryFormat===formats.PlainText?formats.Auto:fields.deliveryFormat;
  // The quote and the signature keep their structure, which delivery converts.
  function ownText(){
    const range=doc.createRange();range.selectNodeContents(doc.body);
    const end=[...doc.body.children].find(node=>node.matches('.moz-cite-prefix,blockquote[type=cite],.moz-signature,.moz-forward-container'));
    if(end)range.setEndBefore(end);
    return range;
  }
  function inside(range,selector){return [...doc.body.querySelectorAll(selector)].filter(node=>range.intersectsNode(node));}
  function textOffset(range,node,offset){
    const before=range.cloneRange();
    try{before.setEnd(node,offset)}catch(_){return null}
    return before.toString().length;
  }
  function restoreCaret(range,offset){
    const walker=doc.createTreeWalker(doc.body,4);let left=offset,node,last=null;
    while((node=walker.nextNode()) && range.intersectsNode(node)){
      last=node;if(left<=node.length){doc.getSelection().collapse(node,left);return;}left-=node.length;
    }
    if(last)doc.getSelection().collapse(last,last.length);
  }
  function removeFormatting(){
    const selection=doc.getSelection(),range=ownText(),focus=selection.focusNode;
    const images=inside(range,'img'),formatted=inside(range,INLINE_FORMATTING).length>0;
    converting=true;editor.beginTransaction();
    try{
      for(const image of images)editor.deleteNode(image);
      if(formatted){
        const offset=focus && range.comparePoint(focus,selection.focusOffset)===0?textOffset(range,focus,selection.focusOffset):null;
        selection.removeAllRanges();selection.addRange(ownText());
        doc.execCommand('removeFormat');
        restoreCaret(ownText(),offset ?? 0);
      }
      // Also drop a style that was switched on for the next character.
      if(selection.isCollapsed && selection.rangeCount)for(const style of ['bold','italic','underline','strikeThrough','subscript','superscript'])
        if(doc.queryCommandState(style))doc.execCommand(style);
    }finally{editor.endTransaction();converting=false;}
  }
  function insertPlain(event){
    const text=event.dataTransfer?.getData('text/plain') || event.data || '',target=event.getTargetRanges()[0];
    event.preventDefault();
    if(!text)return;
    if(event.inputType==='insertFromDrop' && target)doc.getSelection().setBaseAndExtent(target.startContainer,target.startOffset,target.endContainer,target.endOffset);
    // Beforeinput listeners cannot edit the document themselves.
    native.setTimeout(()=>{if(active && !closed)editor.insertText(text.replace(/\r\n?/g,'\n'))},0);
  }
  function beforeInput(event){
    const type=event.inputType || '';
    if(converting)return;
    if(/^format(?!Remove)/.test(type) || ['insertOrderedList','insertUnorderedList','insertHorizontalRule','insertLink'].includes(type))event.preventDefault();
    else if(['insertFromPaste','insertFromDrop','insertFromYank'].includes(type) && event.dataTransfer?.types.length && [...event.dataTransfer.types].some(name=>name!=='text/plain'))insertPlain(event);
  }
  // Undoing the conversion brings the formatting back, so leave the mode as well.
  function undone(event){
    if(event.inputType==='historyUndo' && inside(ownText(),INLINE_FORMATTING+',img').length)mode.set(false);
  }
  function show(value){
    if(active===value)return;active=value;
    root.toggleAttribute('data-gm-plain-text',value);
    if(value){utils.loadSheetUsingURIString(uri,utils.USER_SHEET);doc.addEventListener('beforeinput',beforeInput,true);doc.addEventListener('input',undone);}
    else {try{utils.removeSheetUsingURIString(uri,utils.USER_SHEET)}catch(_){}doc.removeEventListener('beforeinput',beforeInput,true);doc.removeEventListener('input',undone);}
  }
  const mode={
    available:true,
    get active(){return active;},
    set(value){
      if(closed || value===active)return;
      if(value)rich=fields.deliveryFormat;
      fields.deliveryFormat=value?formats.PlainText:rich;
      show(value);native.gContentChanged=true;
      // Delivery already converts the text; tidying it up must not undo that.
      if(value)try{removeFormatting()}catch(error){console.error('Thunder-G: could not remove the formatting.',error)}
    },
    close(){if(closed)return;show(false);closed=true;}
  };
  // "Send as plain text only" may already be the user's default.
  show(fields.deliveryFormat===formats.PlainText);
  return mode;
}

function installComposeOptions(native,{print,plainText=installPlainTextMode(native)}={}){
  const doc=native.document,toolbar=doc.getElementById('composeToolbar2');
  if(!toolbar || !doc.createXULElement)return {close(){plainText.close();}};
  const button=doc.createElementNS('http://www.w3.org/1999/xhtml','button');
  button.type='button';button.id='gm-more-options';
  button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');
  gmBindValue(button,'title',()=>gmText('More options'));gmBindAttribute(button,'aria-label',()=>gmText('More options'));
  const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
  for(const [name,value] of Object.entries({viewBox:'0 0 24 24',width:20,height:20,fill:'currentColor','aria-hidden':'true'}))svg.setAttribute(name,value);
  for(const y of [6,12,18]){const dot=doc.createElementNS('http://www.w3.org/2000/svg','circle');dot.setAttribute('cx',12);dot.setAttribute('cy',y);dot.setAttribute('r',1.8);svg.append(dot);}
  button.append(svg);toolbar.append(button);
  const popups=doc.createXULElement('popupset'),popup=doc.createXULElement('menupopup');popup.id='gm-more-options-menu';
  const item=(label,run)=>{
    const node=doc.createXULElement('menuitem');gmBindAttribute(node,'label',()=>gmText(label));
    node.addEventListener('command',run);popup.append(node);return node;
  };
  const plain=item('Plain text mode',()=>{plainText.set(!plainText.active);doc.getElementById('messageEditor')?.contentWindow?.focus();});
  plain.setAttribute('type','checkbox');plain.setAttribute('autocheck','false');
  const printItem=item('Print',()=>print?.());
  popups.append(popup);doc.documentElement.append(popups);
  const busy=()=>!native.gMsgCompose || native.gWindowLocked || native.gSendOperationInProgress || native.gSaveOperationInProgress;
  let openAtPress=false;
  popup.addEventListener('popupshowing',()=>{
    plain.hidden=!plainText.available;plain.toggleAttribute('checked',plainText.active);if(plainText.active)plain.setAttribute('checked','true');
    for(const node of [plain,printItem])node.toggleAttribute('disabled',Boolean(busy()));
    button.setAttribute('aria-expanded','true');
  });
  popup.addEventListener('popuphidden',()=>button.setAttribute('aria-expanded','false'));
  // Pressing the button closes an open menu; the click must not open it again.
  button.addEventListener('mousedown',()=>{openAtPress=['open','showing','hiding'].includes(popup.state);});
  button.addEventListener('click',event=>{
    if(event.detail && openAtPress){popup.hidePopup();return;}
    popup.openPopup(button,'before_start',0,0,false,false,event);
  });
  return {plainText,close(){popup.hidePopup?.();popups.remove();button.remove();plainText.close();}};
}
// The compose window's own print command stays silent inside the mail window, and
// printing the composer would include its buttons: print only the message frame.
function printEmbeddedMessage(native,printUtils){
  const editor=native.document.getElementById('messageEditor');
  if(!editor || !printUtils)return;
  const subject=native.document.getElementById('msgSubject')?.value.trim();
  const doc=editor.contentDocument;
  if(subject){
    // The page header needs a title, which must not travel with the message: the
    // subject may still change after printing.
    if(!doc.querySelector('title'))native.addEventListener('compose-send-message',()=>doc.querySelector('title')?.remove(),{once:true,capture:true});
    doc.title=subject;
  }
  printUtils.startPrintWindow(editor.browsingContext,{printFrameOnly:true});
}
