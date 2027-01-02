// Opt-in Gmail mappings. Native commands retain validation and sending policy.
var gmailShortcutsEnabled=false;
// Embedded compose keystrokes can be retargeted to a browser, document or
// shadow host. Follow only the focus/document chain, not every open composer.
function gmailComposerTypingTarget(event){
  const pending=[event.target,event.originalTarget,event.currentTarget,event.view?.document,...(event.composedPath?.() || [])],seen=new Set();
  while(pending.length && seen.size<64){
    const node=pending.shift();if(!node || seen.has(node))continue;seen.add(node);
    try{
      const doc=node.nodeType===9 || node.documentURI!==undefined?node:node.ownerDocument;
      if(String(doc?.designMode).toLowerCase()==='on' || doc?.documentURI?.includes('/messengercompose/') ||
        node.closest?.('.gm-inline-compose'))return true;
      // designMode editors are not reliably reported as contenteditable.
      if(doc && !seen.has(doc))pending.push(doc);
      if(doc?.defaultView?.frameElement)pending.push(doc.defaultView.frameElement);
      if(node.document)pending.push(node.document);
      if(node.activeElement)pending.push(node.activeElement);
      if(node.shadowRoot?.activeElement)pending.push(node.shadowRoot.activeElement);
      if(node.contentDocument)pending.push(node.contentDocument);
    }catch(_){/* An inaccessible or closing frame is not a typing target. */}
  }
  return false;
}
// Native XUL key commands may execute without the original keyboard event.
// Inspect the focused window/element chain, including the top mail window.
function gmailComposerHasFocus(win){
  try{
    const top=win.top || win,dispatcher=top.document?.commandDispatcher;
    return gmailComposerTypingTarget({target:dispatcher?.focusedElement,
      originalTarget:dispatcher?.focusedWindow?.document,
      currentTarget:top.document,view:win});
  }catch(_){return false;}
}
function gmailTypingTarget(event){
  const target=event.target,doc=target?.ownerDocument;
  return !!(gmailComposerTypingTarget(event) || target?.isContentEditable || doc?.designMode==='on' ||
    doc?.documentURI?.includes('/messengercompose/') ||
    target?.closest?.('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], search-textbox, panel, menupopup, [role="dialog"], [role="menu"]'));
}
function handleGmailShortcutHelpKey(event,panel,router){
  if(!panel || !(panel.open || ['open','showing'].includes(panel.state)))return false;
  router?.reset();
  event.stopImmediatePropagation();
  const scrollKey=!event.ctrlKey && !event.metaKey && !event.altKey &&
    ['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key);
  if(!scrollKey)event.preventDefault();
  if(event.key==='Escape')panel.hidePopup();
  return true;
}
function gmailShortcutAction(key,prefix=''){
  if(prefix==='*')return ({a:'select-all',n:'select-none',r:'select-read',u:'select-unread',s:'select-starred',t:'select-unstarred'})[key];
  if(prefix==='g')return ({i:'folder-inbox',t:'folder-sent',d:'folder-drafts',n:'page-next',p:'page-previous'})[key];
  return ({c:'compose',r:'reply',R:'reply-window',a:'reply-all',A:'reply-all-window',f:'forward',F:'forward-window',
    e:'archive','#':'delete','!':'spam',s:'star',I:'read',U:'unread',u:'back',j:'next',k:'previous',o:'open',Enter:'open',
    n:'message-next',p:'message-previous',';':'expand-all',':':'collapse-all',x:'toggle-selection',v:'move',l:'labels','/':'search',z:'undo',',':'toolbar',b:'snooze','?':'help'})[key];
}
function createGmailShortcutRouter(run,now=()=>Date.now()){
  let prefix='',deadline=0;
  return {handle(event){
    if(!gmailShortcutsEnabled || event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || gmailTypingTarget(event)){
      prefix='';return false;
    }
    const key=event.key;
    if(key==='Enter' && event.target?.closest?.('button, a, [role="button"]')){prefix='';return false;}
    if(key==='g' || key==='*'){prefix=key;deadline=now()+1000;event.preventDefault();event.stopImmediatePropagation();return true;}
    const action=gmailShortcutAction(key,now()<=deadline?prefix:'');prefix='';
    if(!action || !run(action))return false;
    event.preventDefault();event.stopImmediatePropagation();return true;
  },reset(){prefix='';}};
}
function installGmailComposeShortcuts(native){
  const documents=new Set(),recipientUndo=[];let closed=false;
  const clearRecipientUndo=()=>{recipientUndo.length=0;};
  function removeWithUndo(recipients,remove){
    const items=Array.from(recipients.getAllSelectedPills?.() || [],pill=>({pill,parent:pill.parentNode,next:pill.nextSibling}));
    remove();
    const removed=items.filter(item=>!item.pill.isConnected && item.parent);
    if(removed.length){recipientUndo.push({area:recipients,items:removed});if(recipientUndo.length>20)recipientUndo.shift();}
  }
  // The chip's own remove button drops only that recipient, even when others
  // are selected, and leaves the cursor in the row like Gmail.
  function removeRecipient(pill){
    const recipients=pill.closest('mail-recipients-area'),input=pill.rowInput;
    if(!recipients)return;
    recipients.deselectAllPills();pill.toggleAttribute('selected',true);
    removeWithUndo(recipients,()=>recipients.removeSelectedPills());
    input?.focus();
  }
  function key(event){
    if(closed || event.defaultPrevented || event.isComposing)return;
    const mac=/Mac/i.test(native.navigator?.platform || ''),accel=mac?event.metaKey&&!event.ctrlKey:event.ctrlKey&&!event.metaKey;
    if(accel && !event.altKey && !event.shiftKey && event.key?.toLowerCase()==='z' && recipientUndo.length){
      const entry=recipientUndo.at(-1);
      const targets=[event.target,event.originalTarget,...(event.composedPath?.() || [])];
      if(targets.some(node=>node?.closest?.('mail-recipients-area')===entry.area) &&
         entry.items.every(item=>item.parent.isConnected && !item.pill.isConnected)){
        event.preventDefault();event.stopImmediatePropagation();recipientUndo.pop();
        entry.area.deselectAllPills();
        // Reverse insertion preserves order when multiple adjacent pills vanished.
        for(const item of [...entry.items].reverse()){
          item.parent.insertBefore(item.pill,item.next?.parentNode===item.parent?item.next:null);
          item.pill.toggleAttribute('selected',true);
        }
        native.updateAriaLabelsAndTooltipsOfAllAddressRows?.();
        native.onRecipientsChanged?.();entry.items[0].pill.focus();return;
      }
    }
    // Native recipient pills delete on keypress. In an embedded composer the
    // outer mail window can dispatch its Delete command before that event.
    // Consume keydown and delegate to the native pill handler instead, including
    // its selection, focus and recipient-change notifications. This is a safety
    // fix independent of the optional Gmail shortcut mappings.
    if(!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey &&
       (event.key==='Delete' || event.key==='Backspace')){
      const targets=[event.target,event.originalTarget,...(event.composedPath?.() || [])];
      const pill=targets.map(node=>node?.closest?.('mail-address-pill')).find(Boolean);
      const recipients=pill?.closest?.('mail-recipients-area');
      if(pill && !pill.isEditing && !pill.hasAttribute('disabled') &&
         typeof recipients?.handleKeyPress==='function'){
        event.preventDefault();event.stopImmediatePropagation();
        removeWithUndo(recipients,()=>recipients.handleKeyPress(pill,event));
        return;
      }
    }
    if(!gmailShortcutsEnabled || event.repeat || event.altKey)return;
    if(!accel)return;
    const k=event.key?.toLowerCase();let command=null;
    if(k==='enter' && !event.shiftKey)command='cmd_sendButton';
    else if(event.shiftKey)command=({'7':'cmd_ol','8':'cmd_ul',l:'align-left',e:'align-center',r:'align-right'})[event.code==='Digit7'?'7':event.code==='Digit8'?'8':k];
    else command=({'[':'cmd_outdent',']':'cmd_indent','\\':'cmd_removeStyles'})[k];
    if(event.shiftKey && ['c','b','f'].includes(k)){
      event.preventDefault();event.stopImmediatePropagation();
      if(k==='f')native.document.getElementById('msgIdentity')?.focus();
      else {native.document.getElementById(k==='c'?'addr_ccShowAddressRowButton':'addr_bccShowAddressRowButton')?.click();native.document.getElementById(k==='c'?'ccAddrInput':'bccAddrInput')?.focus();}
      return;
    }
    if(!command)return;
    // Consume recognized shortcuts even while busy so native key bindings
    // cannot initiate a second send/save through a different command.
    event.preventDefault();event.stopImmediatePropagation();
    if(!native.gMsgCompose || native.gSendOperationInProgress || native.gSaveOperationInProgress)return;
    const align=command.startsWith('align-')?command.slice(6):null;
    const controller=native.document.commandDispatcher?.getControllerForCommand(align?'cmd_align':command);
    if(controller?.isCommandEnabled(align?'cmd_align':command)){if(align)native.doStatefulCommand('cmd_align',align);else native.goDoCommand(command);}
  }
  function watch(doc){if(doc && !documents.has(doc)){documents.add(doc);doc.addEventListener('keydown',key,true);for(const type of ['beforeinput','input','change'])doc.addEventListener(type,clearRecipientUndo,true);}}
  function loaded(){watch(native.document.getElementById('messageEditor')?.contentDocument);}
  watch(native.document);loaded();native.addEventListener('load',loaded,true);
  return {
    removeRecipient,
    close() {
      closed = true;
      native.removeEventListener('load', loaded, true);
      for (const doc of documents) {
        doc.removeEventListener('keydown', key, true);
        for (const type of ['beforeinput', 'input', 'change'])
          doc.removeEventListener(type, clearRecipientUndo, true);
      }
      documents.clear();
      clearRecipientUndo();
    }
  };
}

// Thunderbird 161 exposes the real search input through a shadow-root host.
function focusGmailSearch(win){
  const main=win.top || win,doc=main.document;
  const bar=doc.querySelector?.('global-search-bar');
  const input=bar?.shadowRoot?.querySelector('input') || bar ||
    doc.getElementById('unifiedGlobalSearch') || doc.querySelector?.('search-bar input');
  if(input?.focus){input.focus();return true;}
  if(main.goDoCommand){main.goDoCommand('cmd_searchAllMessages');return true;}
  return false;
}
