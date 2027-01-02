/* Priority chosen by the sender. It travels with the message, unlike Gmail's own
 * importance, but is shown with the same marker. */
// Gmail's marker in an 18 by 14 pixel box. Thunderbird's conversation summary does
// not load images from data: addresses, so clip the color instead of masking it.
const GM_PRIORITY_SHAPE='M1.56 13.13h9.63c.59 0 1.11-.29 1.43-.74L16.44 7 12.62 1.61A1.75 1.75 0 0 0 11.19.88H1.56L5.8 7z';
function isHighPriority(header) {
  // nsMsgPriority: 5 is high and 6 is highest.
  return header?.priority>=5;
}
function createPriorityMark(doc,className) {
  const mark=doc.createElement('span');
  mark.className=className;mark.setAttribute('role','img');
  mark.title=gmText('High priority');mark.setAttribute('aria-label',mark.title);
  return mark;
}
// Gmail repeats the marker after the subject of an open conversation.
function createTitlePriorityMark(doc) {
  const mark=createPriorityMark(doc,'gm-title-priority');
  mark.style.cssText=`display:inline-block;flex:none;align-self:center;vertical-align:middle;inline-size:18px;block-size:14px;margin-inline:8px 6px;background:light-dark(#f4b400,#fdd663);clip-path:path("${GM_PRIORITY_SHAPE}");`;
  if(doc.defaultView?.getComputedStyle?.(doc.documentElement).direction==='rtl')mark.style.scale='-1 1';
  return mark;
}
function installTitlePriority(win,anchor,isHigh) {
  let mark=null;
  function refresh() {
    let high=false;
    try{high=isHigh();}catch(_){/* The message can be gone already. */}
    const target=high?anchor():null;
    if(target?(mark && mark.previousSibling===target):!mark)return;
    mark?.remove();mark=null;
    if(target){mark=createTitlePriorityMark(win.document);target.after(mark);}
  }
  return {refresh,close(){mark?.remove();mark=null;}};
}

// Thunderbird's own view of one message, used while the conversation reader is off.
function installMessagePriority(win) {
  const title=installTitlePriority(win,()=>win.document.getElementById('expandedsubjectBox'),()=>isHighPriority(win.gMessage));
  win.addEventListener('MsgLoaded',title.refresh,true);title.refresh();
  return {close(){win.removeEventListener('MsgLoaded',title.refresh,true);title.close();}};
}
// Thunderbird's own view of a collapsed conversation. The same page also sums up
// several selected conversations, which have no common priority.
function installSummaryPriority(win) {
  return installTitlePriority(win,()=>win.document.getElementById('summaryTitle'),()=>{
    const messages=win.browsingContext.embedderElement.ownerDocument.defaultView.gDBView.getSelectedMsgHdrs();
    return new Set(messages.map(header=>header.folder.URI+'\0'+header.threadId)).size===1 && messages.some(isHighPriority);
  });
}
