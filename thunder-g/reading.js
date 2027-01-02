/* Gmail-like navigation around the native/Conversations message pane.
 * Actions delegate to native Thunderbird commands and the snooze scheduler.
 */
function isReadingClick(event) {
  return event.button === 0 && !event.ctrlKey && !event.metaKey &&
    !event.shiftKey && !event.altKey &&
    !event.target.closest('button, input, a, .button-column, .select-column, .selectcol-column, .twisty, .gm-reading-toolbar, [data-gm-label-link]');
}

function readingMessageWasMoved(previous, move, messages) {
  return !!(move && previous?.message && messages.some(message =>
    message.messageKey === previous.message.key &&
    message.folder?.URI === previous.message.folderURI));
}

// Bare L overrides Thunderbird's Ignore Subthread only in mail browsing UI.
function isLabelShortcut(event) {
  return !(typeof gmailComposerTypingTarget==='function' && gmailComposerTypingTarget(event)) && event.key?.toLowerCase() === 'l' && !event.ctrlKey && !event.metaKey &&
    !event.altKey && !event.shiftKey && !event.repeat && !event.isComposing &&
    !event.defaultPrevented && !event.target?.isContentEditable &&
    !event.target?.ownerDocument?.documentURI?.includes('/messengercompose/') &&
    !event.target?.closest?.('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], search-textbox, dialog, [role="dialog"], [role="menu"]');
}
// Never anchor after_start to the entire scrolling message list: after a
// move/delete its bottom can be far outside the viewport, clipping the panel.
function labelPickerAnchor(doc,toolbar,button,fallback) {
  if(!toolbar.hidden && button?.isConnected!==false){
    const rect=button?.getBoundingClientRect?.();
    if(!rect || (rect.width>0 && rect.height>0))return button;
  }
  return doc.getElementById('threadPaneHeaderBar') || fallback;
}
function labelMatchesQuery(name, query) {
  return name.normalize('NFKC').toLocaleLowerCase().includes(query.trim().normalize('NFKC').toLocaleLowerCase());
}
function labelAssignmentState(tag, messages) {
  const count = messages.filter(message => {
    const keys = (message.getStringProperty('keywords') || '').split(/\s+/);
    return keys.includes(tag.key) || (message.label && tag.key === `$label${message.label}`) ||
      (typeof hasGmailLabel==='function' && hasGmailLabel(message,tag));
  }).length;
  // Tagged everywhere, but not yet a label in Gmail: selecting it finishes the job.
  const ready = typeof labelInPlace!=='function' || messages.every(message=>labelInPlace(message,tag));
  return {checked: messages.length > 0 && count === messages.length && ready,
    mixed: count > 0 && (count < messages.length || !ready)};
}

// Conversations includes messages from Sent/Archive that are absent from gDBView.
// Resolve its own message IDs with its own extension manager, never ours.
function conversationLabelMessages(document, resolve) {
  const lists = document.querySelectorAll('ul[is="message-tags"][msgid]');
  if (!lists.length) return null; // Loading: never silently label a partial scope.
  const messages = new Map();
  for (const list of lists) {
    const id = Number(list.getAttribute('msgid'));
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const message = resolve(id);
    if (!message?.folder?.URI || message.messageKey === undefined) return null;
    messages.set(JSON.stringify([message.folder.URI, message.messageKey]), message);
  }
  return [...messages.values()];
}
function sameLabelMessages(first, second) {
  if (!first || !second || first.length !== second.length) return false;
  const keys = new Set(first.map(message => JSON.stringify([message.folder?.URI, message.messageKey])));
  return second.every(message => keys.has(JSON.stringify([message.folder?.URI, message.messageKey])));
}
// Expand exact References/Message-ID links across local account summaries.
// No subject matching, body reads, network searches or mailbox-wide header scan.
function conversationLabelScope(messages,folders=null,{requireReferences=false}={}) {
  if(folders===null){
    try{folders=Array.from(MailServices.accounts.allFolders);}catch(_){folders=[];}
  }
  const subject=header=>String(header?.mime2DecodedSubject ?? header?.subject ?? '')
    .replace(/^\s*(?:(?:(?:re|aw|fw|fwd|wg)\s*:|\[(?:!|externe|external)\])\s*)+/gi,'').normalize('NFC').trim().toLocaleLowerCase();
  const subjects=new Set(messages.map(subject));
  const found=new Map(),queue=[],lookedUp=new Set(),threads=new Set(),threadIndexes=new Map();
  const normalize=id=>String(id || '').trim().replace(/^<|>$/g,'');
  function references(header){
    const ids=new Set([normalize(header.messageId)]);
    for(let i=0;i<(header.numReferences || 0);i++){
      try{ids.add(normalize(header.getStringReference(i)));}catch(_){break;}
    }
    ids.delete('');return ids;
  }
  const account=folder=>folder?.rootFolder?.URI || folder?.server?.key || folder?.server?.rootFolder?.URI || folder?.URI;
  function remember(header){
    if(!header?.folder?.URI || header.messageKey===undefined)return;
    if(!subjects.has(subject(header)))return;
    const key=JSON.stringify([header.folder.URI,header.messageKey]);
    if(!found.has(key)){found.set(key,header);queue.push(header);}
  }
  for(const header of messages)remember(header);
  for(let cursor=0;cursor<queue.length;cursor++){
    const header=queue[cursor],owner=account(header.folder);
    try{
      const thread=header.folder.msgDatabase?.getThreadContainingMsgHdr(header);
      const key=JSON.stringify([header.folder.URI,thread?.threadKey ?? header.messageKey]);
      if(thread && !threads.has(key)){
        // Subject-based native grouping is useful for display, but must not
        // authorize unattended writes to unrelated messages. Index a thread
        // once so strict matching does not rescan it for every member.
        if(requireReferences){
          let index=threadIndexes.get(key);
          if(!index){
            index=new Map();threadIndexes.set(key,index);
            for(let i=0;i<thread.numChildren;i++){
              const candidate=thread.getChildHdrAt(i);
              for(const id of references(candidate)){
                if(!index.has(id))index.set(id,[]);index.get(id).push(candidate);
              }
            }
          }
          for(const id of references(header))for(const candidate of index.get(id) || [])remember(candidate);
        }else{
          threads.add(key);for(let i=0;i<thread.numChildren;i++)remember(thread.getChildHdrAt(i));
        }
      }
    }catch(_){/* Missing summaries must not block the available messages. */}
    const ids=new Set([normalize(header.messageId)]);
    for(let i=0;i<(header.numReferences || 0);i++){
      try{ids.add(normalize(header.getStringReference(i)));}catch(_){break;}
    }
    for(const id of ids){
      if(!id)continue;
      const key=JSON.stringify([owner,id]);if(lookedUp.has(key))continue;lookedUp.add(key);
      for(const folder of folders){
        if(folder.isServer || account(folder)!==owner)continue;
        try{const candidate=folder.msgDatabase?.getMsgHdrForMessageID(id);if(candidate && normalize(candidate.messageId)===id)remember(candidate);}catch(_){/* Offline/unavailable summary. */}
      }
    }
  }
  return [...found.values()];
}

// One list row can stand for separate messages that share sender and subject. Labels
// must read and change all of them, as the row and the opened conversation show.
function listRowMessages(win,selected){
  const view=win.gDBView;
  if(typeof consecutiveConversationRows!=='function' || !view?.findIndexOfMsgHdr)return selected;
  const rowOf=header=>view.findIndexOfMsgHdr(header,false);
  // An expanded thread is a row of its own.
  const expanded=index=>!!view.isContainer?.(index) && !!view.isContainerOpen?.(index);
  const found=new Map(),seen=new Map();
  const remember=header=>{const key=mailActionKey(header);if(!found.has(key))found.set(key,header);};
  for(const header of selected)remember(header);
  for(const header of selected){
    const index=rowOf(header);
    if(!(index>=0 && index<view.rowCount) || expanded(index))continue;
    const folded=consecutiveConversationRows(view,header,index,MailServices.headerParser,seen).filter(other=>!expanded(rowOf(other)));
    for(const other of [...folded,...independentRowMessages(win,folded)])remember(other);
  }
  return [...found.values()];
}

// A reply stored only in Sent references the selected Inbox message in one
// direction. Resolve those descendants from the local Sent summaries as well.
async function listLabelMessages(selected,folders,win,cancelled,sentCache=null) {
  const messages=conversationLabelScope(selected);
  const account=folder=>folder.rootFolder?.URI || folder.server?.key || folder.URI;
  const accounts=new Set(messages.map(header=>account(header.folder)));
  const result=new Set(messages);
  for(const owner of accounts){
    const ownFolders=folders.filter(folder=>account(folder)===owner);
    const candidates=await (sentCache?sentCache.getSentCandidates(ownFolders):independentSentCandidates(win,ownFolders,cancelled));
    if(cancelled())break;
    for(const anchor of messages.filter(header=>account(header.folder)===owner)){
      const related=independentRelatedSent([anchor],candidates);
      for(const header of independentMessages(related,anchor))result.add(header);
    }
  }
  return [...result];
}

// Union only defined labels. Existing assignments and internal keywords survive.
function inheritConversationLabels(messages,services=MailServices) {
  const definitions=services.tags.getAllTags(),keys=new Set();
  for(const header of messages)for(const tag of assignedTags(header,definitions))keys.add(tag.key);
  const batches=new Map();
  for(const header of messages){
    const existing=new Set(assignedTags(header,definitions).map(tag=>tag.key));
    const missing=[...keys].filter(key=>!existing.has(key));if(!missing.length)continue;
    const keywords=missing.sort().join(' '),id=JSON.stringify([header.folder.URI,keywords]);
    if(!batches.has(id))batches.set(id,{folder:header.folder,headers:[],keywords});
    batches.get(id).headers.push(header);
  }
  for(const {folder,headers,keywords} of batches.values())folder.addKeywordsToMessages(headers,keywords);
}

function installConversationLabelInheritance(services=MailServices,clock={setTimeout,clearTimeout},interfaces=Ci) {
  const pending=new Map();let timer=null,closed=false;
  function enqueue(header){
    if(closed || !header?.folder?.URI || header.messageKey===undefined)return;
    if(header.folder.isSpecialFolder?.(interfaces.nsMsgFolderFlags.Drafts,false))return;
    pending.set(JSON.stringify([header.folder.URI,header.messageKey]),header);
    if(timer===null)timer=clock.setTimeout(drain,0);
  }
  function drain(){
    timer=null;if(closed)return;
    const first=pending.entries().next();if(first.done)return;
    const [key,header]=first.value;pending.delete(key);
    try{
      const messages=conversationPhysicalMessages(conversationLabelScope([header],null,{requireReferences:true}));
      // Arrival/classification must never reconcile labels back into history.
      // Use the closest verified referenced message as the source, rather than
      // unioning every label reachable through a thread or reference graph.
      const normalize=id=>String(id || '').trim().replace(/^<|>$/g,'');
      let parent=null;
      for(let index=(header.numReferences || 0)-1;index>=0 && !parent;index--){
        const id=normalize(header.getStringReference(index));
        if(!id)continue;
        parent=messages.find(item=>item!==header && normalize(item.messageId)===id);
      }
      if(parent){
        const definitions=services.tags.getAllTags();
        const existing=new Set(assignedTags(header,definitions).map(tag=>tag.key));
        const missing=assignedTags(parent,definitions).map(tag=>tag.key).filter(key=>!existing.has(key));
        if(missing.length)header.folder.addKeywordsToMessages([header],missing.join(' '));
      }
    }catch(error){console.warn('Thunder-G: could not inherit conversation labels.',error);}
    if(pending.size)timer=clock.setTimeout(drain,0);
  }
  const listener={msgAdded:enqueue,msgsClassified(headers){
    for(const header of headers || []){
      const key=JSON.stringify([header?.folder?.URI,header?.messageKey]);
      if(pending.has(key))enqueue(header);
    }
  }};
  services.mfn.addListener(listener,interfaces.nsIMsgFolderNotificationService.msgAdded | interfaces.nsIMsgFolderNotificationService.msgsClassified);
  return {close(){closed=true;if(timer!==null)clock.clearTimeout(timer);pending.clear();services.mfn.removeListener(listener);}};
}

// Thunderbird builds these menus from tab.message or the first Inbox row.
// Once the native items exist, reflect the header targeted by the reader.
function installReaderTagChecks(doc,activeMessage){
  const menus=new Set(['hdrTagDropdown','toolbarTagPopup','tagMenu-tagpopup','mailContext-tagpopup']);
  function sync(event){
    const popup=event.target;
    if(!menus.has(popup.id))return;
    const header=activeMessage();
    if(!header)return;
    const keys=new Set((header.getStringProperty('keywords') || '').split(/\s+/));
    if(header.label)keys.add(`$label${header.label}`);
    for(const item of popup.querySelectorAll('[type="checkbox"][value]')){
      item.toggleAttribute('checked',keys.has(item.getAttribute('value')));
    }
  }
  doc.addEventListener('popupshowing',sync);
  return {close(){doc.removeEventListener('popupshowing',sync);}};
}

// Native Tag acts on the active message or explicit list selection.
function installConversationLabelCommands(win,activeMessage=()=>null) {
  const commands=win.commandController,saved=new Map();
  if(!commands)return {close(){}};
  function selected(){
    const header=activeMessage() || (win.document?.documentURI==='about:message' && win.gMessage);
    return header?[header]:Array.from(win.gDBView?.getSelectedMsgHdrs?.() || []);
  }
  function replace(name,fn,owner=commands){if(typeof owner?.[name]!=='function')return;const original=owner[name];owner[name]=fn;saved.set(name,{owner,original,fn});}
  const editing=()=>typeof gmailComposerHasFocus==='function' && gmailComposerHasFocus(win);
  if(typeof commands._toggleMessageTagKey==='function'){
    const original=commands._toggleMessageTagKey;
    replace('_toggleMessageTagKey',function(...args){
      if(editing())return;
      // Thunderbird only knows the tag: without this, the key could add a label but not remove it.
      const tag=typeof hasGmailLabel==='function' && thunderGUnifiedLabels?MailServices.tags.getAllTags()[args[0]-1]:null,first=tag && selected()[0];
      if(first && hasGmailLabel(first,tag))return applyMessageLabels(selected(),tag.key,false,win);
      return original.apply(this,args);
    });
  }
  // Thunderbird's own key and menus archive any copy, also one that stands for a label.
  const archive=commands._callbackCommands?.cmd_archive;
  replace('cmd_archive',function(...args){
    const messages=Array.from(win.gDBView?.getSelectedMsgHdrs?.() || []);
    if(win.parent?.location?.href==='about:3pane' && win.parent!==win || withoutArchivedCopies(messages).length===messages.length)return archive.apply(this,args);
    return archiveInboxSelection(win,messages);
  },commands._callbackCommands);
  replace('_toggleMessageTag',(key,add)=>{if(!editing())return applyMessageLabels(selected(),key,add,win);});
  replace('_removeAllMessageTags',()=>{
    if(editing())return;
    const messages=selected();
    for(const tag of MailServices.tags.getAllTags())if(messages.some(header=>assignedTags(header,[tag]).length))applyMessageLabels(messages,tag.key,false,win);
  });
  return {close(){for(const [name,{owner,original,fn}] of saved)if(owner[name]===fn)owner[name]=original;saved.clear();}};
}

// Conversation rendering deduplicates Message-IDs, but Inbox and Sent still
// hold separate physical messages. Resolve exact IDs in local summary databases
// when labeling; never scan message bodies or match unrelated subjects.
function conversationPhysicalMessages(messages,copyFolders=null) {
  const physical=new Map(),folders=new Map();
  const remember=message=>physical.set(JSON.stringify([message.folder.URI,message.messageKey]),message);
  for(const message of messages){
    remember(message);
    try{
      const inbox=typeof Ci!=='undefined' && message.folder.rootFolder?.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox);
      if(inbox)folders.set(inbox.URI,inbox);
    }catch(_){/* A provider may not expose a local Inbox summary. */}
  }
  const sent=copyFolders || (typeof independentSentFolders==='function'?independentSentFolders():[]);
  for(const folder of sent)folders.set(folder.URI,folder);
  for(const message of messages){
    const id=String(message.messageId || '').trim().replace(/^<|>$/g,'');if(!id)continue;
    for(const folder of folders.values()){
      if(folder.URI===message.folder.URI)continue;
      const owner=message.folder.rootFolder?.URI || message.folder.server?.key;
      const candidate=folder.rootFolder?.URI || folder.server?.key;
      if(owner && candidate && owner!==candidate)continue;
      try{const copy=folder.msgDatabase?.getMsgHdrForMessageID(id);if(copy?.folder && String(copy.messageId || '').trim().replace(/^<|>$/g,'')===id)remember(copy);}
      catch(_){/* Missing/offline summaries must not block the selected messages. */}
    }
  }
  return [...physical.values()];
}
function withoutArchivedCopies(headers){
  const service=typeof thunderGUnifiedLabels==='undefined'?null:thunderGUnifiedLabels;
  return service?.archived?headers.filter(h=>!service.archived(h)):headers;
}
// A Thunder-G row may span multiple native threads. Dispatch explicit headers
// so a later selection change cannot redirect the archive to a different row.
function archiveInboxSelection(win,selected,opened=null,anchor=null){
  const inbox=h=>h.folder?.isSpecialFolder?.(Ci.nsMsgFolderFlags.Inbox,false);
  const movable=withoutArchivedCopies(selected);
  if(!selected.some(inbox) && movable.length===selected.length)return false;
  const selection=movable.map(h=>({h,key:mailActionKey(h),id:h.messageId}));
  const resolved=opened?.length ? opened : resolveSelectedConversations(win,selected,anchor);
  return Promise.resolve(resolved).then(messages=>{
    if(win.closed)return;
    // Retain explicit selections, but don't move Sent or Archive copies
    // discovered only through conversation expansion.
    const targets=new Map(selection.map(item=>[item.key,item]));
    for(const h of conversationPhysicalMessages(messages,[])){
      if(!inbox(h))continue;
      const key=mailActionKey(h);
      if(!targets.has(key))targets.set(key,{h,key,id:h.messageId});
    }
    // A folder sync can delete or reassign a key while we resolve threads.
    // Validate the whole batch before handing any messages to the archiver.
    const headers=Array.from(targets.values(),({h,key,id})=>{
      const folder=h.folder;
      const lookup=folder?.getMsgHdr || folder?.GetMessageHeader;
      const live=lookup ? lookup.call(folder,h.messageKey) : h;
      if(!live?.folder || mailActionKey(live)!==key || live.messageId!==id)
        throw new Error(gmText('Could not complete the mail action.'));
      return live;
    });
    if(!headers.length)return showConversationActionNotice(win,gmText('Already archived'));
    return runWithMailFeedback(win,'cmd_archive',headers,()=>archiveHeaders(win,headers));
  }).catch(error=>{
    if(!win.closed)showConversationActionNotice(win,String(error),null,'',null,true);
  });
}

const conversationLabelNotices = new WeakMap();
const conversationActionUndos = new WeakMap();
// Feedback never splices the virtual tree. Thunderbird owns its rows, commands
// and undo transactions, even when a server acknowledges a move much later.
const pendingMailActions=new WeakMap();
function mailUndoSnapshot(win){
  try{
    const manager=(win.msgWindow || win.top?.msgWindow)?.transactionManager;
    if(!manager?.peekUndoStack || !manager.undoTransaction)return null;
    return {manager,count:manager.numberOfUndoItems,transaction:manager.numberOfUndoItems ? manager.peekUndoStack() : null};
  }catch(_){return null;}
}
function mailActionKey(h){return JSON.stringify([h.folder.URI,h.messageKey]);}
function runWithMailFeedback(win,name,headers,dispatch){
  const flag=name==='cmd_markAsRead'||name==='cmd_markAsUnread'||name==='cmd_markAsFlagged';
  const move=['cmd_archive','cmd_deleteMessage','cmd_moveMessage'].includes(name);
  if((!flag && !move) || !win.setTimeout || !headers?.length || headers.length>500 ||
     headers.some(h=>!h?.folder?.URI || h.messageKey==null))return dispatch();
  const tree=win.document.getElementById('threadTree');
  const targets=new Set(headers.map(mailActionKey));
  const animations=[];
  const stop=()=>{
    for(const animation of animations)animation.cancel();
    animations.length=0;
  };
  const previous=pendingMailActions.get(win);
  previous?.close();
  conversationLabelNotices.get(win)?.();
  const action={name,targets,before:move && mailUndoSnapshot(win),close(){
    stop();
    win.clearTimeout(action.timer);
    if(pendingMailActions.get(win)===action)pendingMailActions.delete(win);
  }};
  pendingMailActions.set(win,action);
  action.timer=win.setTimeout(action.close,10000);
  const property=name==='cmd_markAsFlagged'?'isFlagged':'isRead';
  const original=flag && headers.map(h=>({was:h[property],key:mailActionKey(h),id:h.messageId}));
  try{
    // Use the identity already bound by inbox.render. A recycled row cancels
    // its animation there, without polling the database on every frame.
    for(const row of tree?.querySelectorAll?.('tr.table-layout, tr.card-layout') || []){
      const identity=row._gmPreviewIdentity;
      if(!identity || !targets.has(JSON.stringify([identity.folderURI,identity.key])))continue;
      if(flag && property==='isRead'){
        const feedback={cancel(){
          if(row._gmMailFeedback!==feedback)return;
          row.removeAttribute('data-gm-pending-read');
          delete row._gmMailFeedback;
        }};
        row.setAttribute('data-gm-pending-read',String(name==='cmd_markAsRead'));
        row._gmMailFeedback=feedback;
        animations.push(feedback);
        continue;
      }
      if(!row.animate || win.matchMedia?.('(prefers-reduced-motion: reduce)').matches)continue;
      const animation=row.animate(move
        ? [{opacity:0.18,offset:0},{opacity:0.18,offset:0.8},{opacity:1}]
        : [{opacity:0.65},{opacity:1}],{duration:move?900:140});
      row._gmMailFeedback=animation;
      animation.onfinish=animation.oncancel=()=>{
        if(row._gmMailFeedback===animation)delete row._gmMailFeedback;
      };
      animations.push(animation);
    }
  }catch(_){stop();}
  function failed(){
    if(pendingMailActions.get(win)!==action)return;
    action.close();
    showConversationActionNotice(win,gmText('Could not complete the mail action.'),null,'',null,true);
  }
  try{
    const result=dispatch();
    if(result===false){action.close();return false;}
    function finishFlags(){
      const method=property==='isRead'?'markMessagesRead':'markMessagesFlagged';
      win.requestAnimationFrame(()=>{
        if(pendingMailActions.get(win)!==action)return;
        action.close();
        const changed=headers.map((h,i)=>({h,...original[i],now:h[property]}))
          .filter(item=>typeof item.was==='boolean' && item.was!==item.now);
        if(!changed.length)return;
        const text=property==='isFlagged'?gmText('Star updated'):
          name==='cmd_markAsRead'?gmText('Marked as read'):gmText('Marked as unread');
        showConversationActionNotice(win,text,()=>{
          const groups=new Map();
          for(const {h,was,now,key,id} of changed){
            const folder=h.folder;
            const lookup=folder?.getMsgHdr || folder?.GetMessageHeader;
            const live=lookup ? lookup.call(folder,h.messageKey) : h;
            if(!live || mailActionKey(live)!==key || live.messageId!==id || live[property]!==now || !folder[method])throw new Error('Selection changed');
            if(!groups.has(h.folder))groups.set(h.folder,[[],[]]);
            groups.get(h.folder)[Number(was)].push(live);
          }
          for(const [folder,lists] of groups)lists.forEach((items,i)=>{
            if(items.length)folder[method](items,Boolean(i));
          });
        },gmText('Could not undo this action.'));
      });
    }
    const accepted=value=>{
      if(value===false)action.close();
      else if(flag && pendingMailActions.get(win)===action)finishFlags();
    };
    if(result?.then)result.then(accepted,failed);
    else accepted(result);
    return result;
  }catch(error){failed();throw error;}
}
function confirmMailMove(win,messages){
  const action=pendingMailActions.get(win);
  if(!action || !messages?.length || messages.length!==action.targets.size ||
     !messages.every(h=>h?.folder && action.targets.has(mailActionKey(h))) ||
     new Set(messages.map(mailActionKey)).size!==action.targets.size)return false;
  const {name,before}=action;
  if(!['cmd_archive','cmd_deleteMessage','cmd_moveMessage'].includes(name))return false;
  action.close();
  const text=name==='cmd_archive'?(messages.length===1?gmText('Message archived'):gmText('$1 messages archived',messages.length)):
    name==='cmd_deleteMessage'?gmText('Moved to Trash'):gmText('Messages moved');
  const after=mailUndoSnapshot(win);
  // Never advertise a generic Undo for an older command or a partial batch.
  const undo=before && after?.transaction && before.manager===after.manager &&
    after.count===before.count+1 && before.transaction!==after.transaction ? ()=>{
      if(mailUndoSnapshot(win)?.transaction!==after.transaction)throw new Error('Undo target changed');
      after.manager.undoTransaction();
    } : null;
  showConversationActionNotice(win,text,undo,gmText('Could not undo this action.'));
  return true;
}

function undoGmailMailAction(win){
  const undo=conversationActionUndos.get(win);
  if(undo)return undo();
  const main=win.top || win;
  // Mail undo lives on the top-level DefaultController, not about:3pane's
  // message command controller. Do not dispatch generic editor undo here.
  const controller=main.DefaultController || main.controllers?.getControllerForCommand?.('cmd_undo');
  if(!controller?.isCommandEnabled?.('cmd_undo'))return false;
  controller.doCommand('cmd_undo');return true;
}

function showConversationLabelNotice(win, name, add, undo) {
  showConversationActionNotice(win,add ? gmText("Conversation added to $1", name) : gmText("Conversation removed from $1", name),undo,gmText("Could not undo the label change."));
}
function showConversationActionNotice(win,text,undo=null,undoFailure='',onDismiss=null,isError=false) {
  conversationLabelNotices.get(win)?.();
  const doc = win.document;
  const notice = doc.createElement('div');
  notice.style.cssText = [
    'position:fixed;inset-block-end:24px;inset-inline-start:24px;z-index:10000',
    'display:flex;align-items:center;gap:8px;box-sizing:border-box',
    'min-block-size:48px;inline-size:max-content;max-inline-size:calc(100vw - 48px);padding:8px 12px 8px 16px',
    'font:400 14px/20px var(--gm-ui-font, system-ui, sans-serif)',
    'border-radius:4px;background:#202124;color:#fff;box-shadow:0 4px 16px #0004',
  ].join(';');
  const message = doc.createElement('span');
  message.setAttribute('role',isError?'alert':'status');
  message.style.cssText = 'min-inline-size:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
  message.textContent = text;
  message.title = message.textContent;
  // Thunderbird chrome gives buttons a minimum width even with an explicit padding.
  const actionStyle = 'appearance:none;flex:none;min-inline-size:0!important;margin:0!important;border:0!important;background:transparent;cursor:pointer;';
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = gmText("Undo");
  button.style.cssText = actionStyle + 'inline-size:max-content!important;margin-inline-start:8px!important;padding:4px 0!important;color:#a8c7fa;font:inherit;white-space:nowrap;';
  const dismiss = doc.createElement('button');
  dismiss.type = 'button';
  dismiss.textContent = '×';
  dismiss.setAttribute('aria-label',gmText("Dismiss"));
  dismiss.style.cssText = actionStyle + 'inline-size:24px!important;block-size:28px;padding:0!important;color:inherit;font:400 20px/1 sans-serif;';
  const keyboardUndo=()=>{if(button.disabled)return false;button.click();return true;};
  function close() {
    if(conversationActionUndos.get(win)===keyboardUndo)conversationActionUndos.delete(win);
    win.clearTimeout(timer);
    notice.remove();
    if(conversationLabelNotices.get(win)===close)conversationLabelNotices.delete(win);
  }
  button.addEventListener('click',async()=>{
    if(button.disabled)return;
    button.disabled=true;
    try {
      await undo();
      close();
    } catch(error) {
      message.textContent = undoFailure;
      message.title = message.textContent;
      button.disabled = true;
      console.error(error);
    }
  });
  dismiss.addEventListener('click',()=>{onDismiss?.();close();});
  notice.append(message);
  if(undo)notice.append(button);
  notice.append(dismiss);
  doc.documentElement.append(notice);
  const timer = win.setTimeout(close,10000);
  conversationLabelNotices.set(win,close);
  if(undo)conversationActionUndos.set(win,keyboardUndo);
  return close;
}

// Native keyword writes notify synchronously for each physical message.
// Refresh the visible conversation once after the complete label transaction.
let labelUpdateDepth=0;
const pendingLabelRefreshes=new Set();
function deferLabelRefresh(refresh){
  if(!labelUpdateDepth)return false;
  pendingLabelRefreshes.add(refresh);return true;
}
function runLabelUpdates(update){
  labelUpdateDepth++;
  try{return update();}finally{
    if(--labelUpdateDepth===0){
      const refreshes=[...pendingLabelRefreshes];pendingLabelRefreshes.clear();
      for(const refresh of refreshes)refresh();
    }
  }
}

function applyConversationLabel(messages, key, add, win=null, refresh=null) {
  return applyMessageLabels(conversationLabelScope(messages),key,add,win,refresh);
}

function applyMessageLabels(messages,key,add,win=null,refresh=null,physicalResolved=false){
  const resolved = physicalResolved ? messages : conversationPhysicalMessages(messages);
  const gmail = typeof gmailLabelEdit==='function' ? gmailLabelEdit(resolved,key,add) : null;
  // Gmail messages get the label itself. A tag beside it would only be a second
  // copy that Gmail never shows; one that exists already is removed with it.
  let physical = gmail && add ? resolved.filter(header=>!gmail.covers(header)) : resolved;
  if(gmail && !gmail.isTag){
    if(!add)physical=[];
    else if(physical.length)key=tagKeyForLabel(gmail.path);
  }
  const announce=()=>{if(win?.dispatchEvent && win.CustomEvent)win.dispatchEvent(new win.CustomEvent('gm-labels-written'));};
  function write(headers, adding) {
    const folders = new Map();
    for (const header of headers) {
      if (!folders.has(header.folder.URI)) folders.set(header.folder.URI, {folder:header.folder, messages:[]});
      folders.get(header.folder.URI).messages.push(header);
    }
    runLabelUpdates(()=>{
      for (const {folder,messages} of folders.values()) {
        if (adding) folder.addKeywordsToMessages(messages, key);
        else folder.removeKeywordsFromMessages(messages, key);
      }
    });
    if(headers.length)announce();
  }
  if (!win) {
    if(gmail?.pending)gmail.start().catch(console.error);
    write(physical,add);
    if(!add)for(const header of physical)if(header.label && key===`$label${header.label}`)header.label=0;
    return;
  }
  const changed = [], legacy = [];
  for (const header of physical) {
    const hasKeyword = (header.getStringProperty?.('keywords') || '').split(/\s+/).includes(key);
    const oldLabel = header.label;
    const hasLegacy = oldLabel && key === `$label${oldLabel}`;
    if (add ? !hasKeyword && !hasLegacy : hasKeyword) changed.push(header);
    if (!add && hasLegacy) legacy.push([header,oldLabel]);
  }
  write(changed,add);
  for (const [header] of legacy) header.label=0;
  if (!changed.length && !legacy.length && !gmail?.pending) return;
  if(gmail?.pending){
    gmail.start().catch(error=>{
      console.error(error);refresh?.();
      showConversationActionNotice(win,error.message,null,'',null,true);
    });
    announce();
  }
  const name = MailServices.tags.getAllTags().find(tag=>tag.key===key)?.tag || gmail?.path || key;
  showConversationLabelNotice(win,name,add,()=>{
    write(changed,!add);
    for (const [header,label] of legacy) header.label=label;
    const undone=gmail?.pending ? gmail.undo() : null;
    if(undone)announce();
    refresh?.();
    return undone;
  });
}

function adjacentMessageIndex(view, index, direction, inside = () => false) {
  for (let next = index + direction; next >= 0 && next < view.rowCount; next += direction) {
    try {
      // Group headers do not represent messages.
      if (!(view.getFlagsAt(next) & 0x20000000) && view.getMsgHdrAt(next) && !inside(next)) return next;
    } catch (_) { /* Skip invalid view rows. */ }
  }
  return -1;
}

function sameMessage(header, identity) {
  return !!(header && identity && header.messageKey === identity.key && header.folder?.URI === identity.folderURI);
}
function messageViewIndex(view, identity, hint) {
  if(Number.isInteger(hint) && hint>=0 && hint<view?.rowCount){
    try { if(sameMessage(view.getMsgHdrAt(hint),identity))return hint; } catch (_) {}
  }
  for (let index=0; index < (view?.rowCount || 0); index++) {
    try { if (sameMessage(view.getMsgHdrAt(index), identity)) return index; } catch (_) {}
  }
  return -1;
}

function installReadingMode(win) {
  const doc = win.document;
  const layout = doc.getElementById('paneLayout');
  const tree = doc.getElementById('threadTree');
  const folderTree = doc.getElementById('folderTree');
  if (!layout || !tree || !folderTree) return { close() {} };
  let active = false;
  const stateListeners = new Set();
  const beforeOpenListeners = new Set();
  function notifyState() { for (const listener of stateListeners) try { listener(); } catch (_) {} }
  let draftOpener = null, draftResolver = null;
  let useIndependent = false, independent = null;
  let closed = false;
  let pending = null, openTicket = 0;
  let previous = null;
  let bulk = false;
  const threadPane = doc.getElementById('threadPane');
  const headingTargets = ['threadPaneFolderName', 'threadPaneFolderCountContainer']
    .map(id => doc.getElementById(id)).filter(Boolean);
  const originalMessagePaneVisible = layout.messagePaneVisible;
  // A message replaces the list inside the current mail tab.
  layout.messagePaneVisible = false;
  const style = doc.createElement('style');
  style.textContent = `
    #paneLayout.gm-reading:not(.account-central) {
      grid-template:
        "folders folderPaneSplitter readingbar" 44px
        "folders folderPaneSplitter message" minmax(0, 1fr)
        / minmax(var(--gm-folder-pane-min-width, 100px), var(--folderPaneSplitter-width)) min-content minmax(0, 1fr) !important;
    }
    #paneLayout.gm-reading > :is(#threadPane, #messagePaneSplitter) { display:none !important; }
    #paneLayout.gm-reading > #messagePane { min-height:0 !important; min-width:0 !important; }
    .gm-reading-toolbar {
      grid-area:readingbar; display:flex; align-items:center; gap:4px;
      box-sizing:border-box; block-size:44px!important; min-block-size:44px!important; max-block-size:44px!important; margin-block:0!important; padding:3px 5px!important; background:var(--layout-background-0, white);
      color:var(--layout-color-0, #202124); border-radius:16px 16px 0 0;
      border-bottom:0;
      font:inherit; min-width:0; overflow-x:auto; flex-shrink:0;
    }
    .gm-reading-toolbar[hidden], .gm-reading-toolbar [hidden] { display:none !important; }
    .gm-reading-back {
      display:inline-flex; align-items:center; justify-content:center;
      appearance:none; box-sizing:border-box;
      inline-size:36px !important; min-inline-size:36px !important; max-inline-size:36px !important;
      block-size:36px !important; min-block-size:36px !important; max-block-size:36px !important;
      margin:0; font:inherit; color:inherit; border:0; border-radius:50%;
      background:transparent; padding:8px; cursor:pointer; flex:0 0 36px;
    }
    @media (prefers-reduced-motion:no-preference) {
      .gm-reading-back { transition:background-color 150ms cubic-bezier(.2,0,0,1); }
    }
    .gm-reading-back:hover { background:var(--treeitem-background-hover, #e9eef6); }
    .gm-reading-back[data-gm-discard] {
      inline-size:auto !important; max-inline-size:none !important; flex:0 0 auto;
      border-radius:18px; padding:0 12px; white-space:nowrap; font-size:14px; font-weight:500;
    }

    :is(.gm-reading-back) { position:relative; isolation:isolate; background:transparent !important; }
    :is(.gm-reading-back):is(:hover,:focus-visible) { background:transparent !important; }
    :is(.gm-reading-back)::before {
      content:''; position:absolute; inset:0; border-radius:inherit; z-index:-1;
      pointer-events:none; background:light-dark(#20212414,#ffffff20); opacity:0; transform:scale(.65);
    }
    :is(.gm-reading-back):is(:hover,:focus-visible):not(:disabled):is(:hover,:focus-visible) { background:transparent !important; }
    :is(.gm-reading-back):is(:hover,:focus-visible):not(:disabled)::before { opacity:1; transform:scale(1); }
    @media (prefers-reduced-motion:no-preference) {
      :is(.gm-reading-back):is(:hover,:focus-visible) { background:transparent !important; }
    :is(.gm-reading-back)::before { transition:transform 180ms cubic-bezier(.2,0,0,1), opacity 120ms ease-out; }
    }
    .gm-reading-back:focus-visible { outline:2px solid #1a73e8; outline-offset:-2px; }
    .gm-reading-back:disabled { opacity:.38; cursor:default; background:transparent; }
    .gm-reading-back svg { display:block; inline-size:20px; block-size:20px; flex:none; }
    .gm-reading-toolbar > .gm-reading-back:not(.gm-reading-action) { margin-inline-end:16px; }
    .gm-reading-toolbar > .gm-action-separator {
      display:block; inline-size:1px; block-size:20px; margin-inline:8px;
      background-color:light-dark(#eef0f2, #3c4043); flex:0 0 1px;
    }
    @media (forced-colors:active) {
      .gm-reading-toolbar > .gm-action-separator { background-color:CanvasText; forced-color-adjust:none; }
    }
    /* Replace the folder heading with actions, rather than adding another row. */
    #threadPane.gm-bulk-selecting > #threadPaneHeaderBar { display:none !important; }
    #threadPaneHeaderBar { min-block-size:44px; box-sizing:border-box; }
    #threadPane > .gm-reading-toolbar { min-block-size:44px;
      border-radius:16px 16px 0 0; background:var(--layout-background-0, white); }
    #threadTree :is(.tree-view-header-select, .tree-view-row-select) img {
      inline-size:18px !important; block-size:18px !important;
      min-inline-size:18px; min-block-size:18px; opacity:.75;
    }
    #threadTree :is(#selectColButton:hover, .tree-view-row-select:hover) img,
    #threadTree .selected .tree-view-row-select img,
    #threadTree :is(.some-selected, .all-selected) .tree-view-header-select img { opacity:1; }
    @media not (prefers-contrast) {
      :root #threadTree tbody > tr.table-layout.selected,
      :root #threadTree tbody > tr.table-layout.selected:hover {
        background:var(--gm-selected, #c2dbff) !important; color:var(--gm-ink, #202124) !important;
        box-shadow:inset 0 -1px var(--gm-border, #b5cfee) !important;
      }
      :root #threadTree tbody > tr.table-layout.selected:is(:hover,[data-gm-keyboard-cursor="true"]) {
        box-shadow:0 -1px 3px var(--gm-shadow), 0 2px 4px var(--gm-shadow),
          inset 0 -1px var(--gm-border, #b5cfee) !important;
      }
      :root #threadTree .tree-view-row-select img,
      :root #threadTree .tree-view-header-select img { color:var(--gm-muted, #444746) !important; }
    }
  `;
  doc.head.append(style);
  const toolbar = doc.createElement('div');
  toolbar.className = 'gm-reading-toolbar';
  toolbar.hidden = true;
  toolbar.setAttribute('role', 'toolbar');
  gmBindAttribute(toolbar, 'aria-label', () => gmText("Conversation navigation"));
  const back = doc.createElement('button');
  back.className = 'gm-reading-back';
  back.type = 'button';
  setBackIcon(false);
  toolbar.append(back);
  const popups = [];
  function icon(path) {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '20');
    svg.setAttribute('height', '20'); svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('aria-hidden', 'true');
    const shape = doc.createElementNS(svg.namespaceURI, 'path');
    shape.setAttribute('d', path); svg.append(shape);
    return svg;
  }
  function setBackIcon(selection) {
    const label = selection ? gmText("Clear selection") : gmText("Back to message list");
    back.textContent = '';
    back.title = label;
    back.setAttribute('aria-label', label);
    back.append(materialIcon(selection
      ? 'm256-200-56-56 224-224-224-224 56-56 224 224 224-224 56 56-224 224 224 224-56 56-224-224-224 224Z'
      : 'm313-440 224 224-57 56-320-320 320-320 57 56-224 224h487v80H313Z'));
  }
  function separator() {
    const divider = doc.createElement('span');
    divider.className = 'gm-action-separator';
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-orientation', 'vertical');
    toolbar.append(divider);
  }
  function action(label, path, handler) {
    const button = doc.createElement('button');
    button.className = 'gm-reading-back gm-reading-action';
    button.type = 'button'; gmBindAction(button,'title',label);
    gmBindAction(button,'aria-label',label,true);
    button.append(icon(path));
    button.addEventListener('click', () => handler(button));
    toolbar.append(button); return button;
  }
  function materialAction(label, path, handler) {
    const button = action(label, path, handler);
    button.replaceChildren(materialIcon(path));
    return button;
  }
  function stillResolving(){
    if(!active || !useIndependent || !independent?.isResolving?.())return false;
    showConversationActionNotice(win,gmText('Loading conversation…'));
    return true;
  }
  function dispatchMail(name,arg){
    if(['cmd_deleteMessage','cmd_moveMessage','cmd_markAsJunk','cmd_markAsNotJunk'].includes(name) && typeof selectRowsInside==='function')selectRowsInside(win,tree);
    const selected=Array.from(win.gDBView?.getSelectedMsgHdrs?.() || []);
    if(name==='cmd_archive' && archiveInboxSelection(win,selected,
      active && useIndependent ? independent?.getMessages() : null))return;
    return runWithMailFeedback(win,name,selected,()=>arg===undefined?
      win.commandController.doCommand(name):win.commandController.doCommand(name,arg));
  }
  function command(name, returnToList = false) {
    if(stillResolving())return;
    if (!win.commandController.isCommandEnabled(name)) return;
    const removesRows=['cmd_archive','cmd_deleteMessage','cmd_markAsJunk','cmd_markAsNotJunk'].includes(name);
    const pendingSelection=tree._gmSmartActionPending;
    // Native asynchronous removal selects a successor after we clear bulk
    // selection. Keep that implicit selection suppressed until real user input.
    if(removesRows)tree._gmSmartActionPending=true;
    try{
      const discarded=name==='cmd_deleteMessage' && typeof gmDiscardDrafts==='function' && gmDiscardDrafts(win,Array.from(win.gDBView?.getSelectedMsgHdrs?.() || []));
      if(!discarded)dispatchMail(name);
    }
    catch(error){tree._gmSmartActionPending=pendingSelection;throw error;}
    if (returnToList) { if (active) leave(true); else clearBulk(); }
  }
  function folderActionState() {
    const messages = win.gDBView?.getSelectedMsgHdrs?.() || [];
    const folder = win.gFolder || messages[0]?.folder || null;
    const flags = typeof Ci !== 'undefined' ? Ci.nsMsgFolderFlags : null;
    const inboxFlag = flags?.Inbox ?? 0x1000;
    const archiveFlag = flags?.Archive ?? 0x4000;
    const junkFlag = flags?.Junk ?? 0x40000000;
    const trashFlag = flags?.Trash ?? 0x0100;
    const inInbox = !!folder?.isSpecialFolder?.(inboxFlag, false);
    const inJunk = !!folder?.isSpecialFolder?.(junkFlag, false);
    const inTrash = !!folder?.isSpecialFolder?.(trashFlag, false);
    const inArchive = !!folder?.isSpecialFolder?.(archiveFlag, false);
    const inAllMail = !!win.folderPane?.activeModes?.includes?.('gmAllMail');
    const inboxFolder = !inInbox && (inArchive || inJunk || inTrash || inAllMail)
      ? (messages[0]?.folder || folder)?.server?.rootFolder?.getFolderWithFlags?.(inboxFlag) || null
      : null;
    const anyJunk = inJunk || messages.some(m => m.getStringProperty?.('junkscore') === '100');
    const inDrafts = typeof gmAllDrafts === 'function' && gmAllDrafts(Array.from(messages));
    return { inboxFolder, anyJunk, inTrash, inDrafts };
  }
  function materialIcon(path) {
    const svg = icon(path);
    svg.setAttribute('viewBox', '0 -960 960 960');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('stroke', 'none');
    return svg;
  }
  function syncFolderActions() {
    const { inboxFolder, anyJunk, inTrash, inDrafts } = folderActionState();
    const archiveLabel = inboxFolder ? gmText("Move to inbox") : gmText("Archive");
    archiveButton.title = archiveLabel;
    archiveButton.setAttribute('aria-label', archiveLabel);
    if (inboxFolder) {
      archiveButton.replaceChildren(materialIcon('M200-120q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h560q33 0 56.5 23.5T840-760v560q0 33-23.5 56.5T760-120H200Zm0-80h560v-120H640q-30 38-71.5 59T480-240q-47 0-88.5-21T320-320H200v120Zm280-120q38 0 69-22t43-58h168v-360H200v360h168q12 36 43 58t69 22ZM480-400 320-560l56-58 64 64v-166h80v166l64-64 56 58-160 160Z'));
    } else {
      archiveButton.replaceChildren(materialIcon('m480-240 160-160-56-56-64 64v-168h-80v168l-64-64-56 56 160 160ZM200-640v440h560v-440H200Zm0 520q-33 0-56.5-23.5T120-200v-499q0-14 4.5-27t13.5-24l50-61q11-14 27.5-21.5T250-840h460q18 0 34.5 7.5T772-811l50 61q9 11 13.5 24t4.5 27v499q0 33-23.5 56.5T760-120H200Zm16-600h528l-34-40H250l-34 40Zm264 300Z'));
    }
    const spamLabel = anyJunk ? gmText("Not spam") : gmText("Move to spam");
    spamButton.title = spamLabel;
    spamButton.setAttribute('aria-label', spamLabel);
    spamButton.replaceChildren(materialIcon(anyJunk
      ? 'M820-28 692-156l-62 36H330L120-330v-300l36-62L28-820l56-56L876-84l-56 56ZM364-200h230l41-41-435-435-41 41v229l205 206Zm396-130-43-43v-221L551-760H366l-52-52 16-28h300l210 210v300ZM480-320q17 0 28.5-11.5T520-360q0-17-11.5-28.5T480-400q-17 0-28.5 11.5T440-360q0 17 11.5 28.5T480-320Z'
      : 'M330-120 120-330v-300l210-210h300l210 210v300L630-120H330Zm36-80h228l166-166v-228L594-760H366L200-594v228l166 166Zm114-120q17 0 28.5-11.5T520-360q0-17-11.5-28.5T480-400q-17 0-28.5 11.5T440-360q0 17 11.5 28.5T480-320Zm-40-120h80v-200h-80v200Zm40-40Z'));
    // Drafts: Gmail shows a text "Discard drafts" button and no spam action.
    spamButton.hidden = inDrafts;
    if (inDrafts) {
      discardMode = true;
      deleteButton.setAttribute('data-gm-discard', 'true');
      const discardLabel = gmText("Discard drafts");
      deleteButton.title = discardLabel;
      deleteButton.setAttribute('aria-label', discardLabel);
      deleteButton.replaceChildren(discardLabel);
      if (back.nextElementSibling !== deleteButton) back.after(deleteButton);
      return;
    }
    if (discardMode) {
      discardMode = false;
      deleteButton.removeAttribute('data-gm-discard');
      deleteHome.before(deleteButton);
    }
    const deleteLabel = inTrash ? gmText("Delete forever") : gmText("Delete");
    deleteButton.title = deleteLabel;
    deleteButton.setAttribute('aria-label', deleteLabel);
    deleteButton.replaceChildren(materialIcon('M280-120q-33 0-56.5-23.5T200-200v-520h-40v-80h200v-40h240v40h200v80h-40v520q0 33-23.5 56.5T680-120H280Zm400-600H280v520h400v-520ZM360-280h80v-360h-80v360Zm160 0h80v-360h-80v360ZM280-720v520-520Z'));
  }
  const archiveButton = action(gmText("Archive"), 'M4 8h16v13H4z M3 3h18v5H3z M9 12h6 M12 10v7 m-3-3 3 3 3-3', () => {
    const { inboxFolder } = folderActionState();
    if (inboxFolder) {
      if(stillResolving())return;
      const pendingSelection = tree._gmSmartActionPending;
      tree._gmSmartActionPending = true;
      try { dispatchMail('cmd_moveMessage', inboxFolder); }
      catch (error) { tree._gmSmartActionPending = pendingSelection; throw error; }
      if (active) leave(true); else clearBulk();
    } else {
      command('cmd_archive', true);
    }
  });
  const spamButton = action(gmText("Move to spam"), 'M8 3h8l5 5v8l-5 5H8l-5-5V8z M12 7v7 M12 17v1', () => {
    command(folderActionState().anyJunk ? 'cmd_markAsNotJunk' : 'cmd_markAsJunk', true);
  });
  const deleteButton = action(gmText("Delete"), 'M5 6h14 M9 6V3h6v3 M7 6l1 15h8l1-15 M10 9v9 M14 9v9',
    () => command('cmd_deleteMessage', true));
  // Placeholder marking where Delete returns after leaving Drafts.
  let discardMode = false;
  const deleteHome = doc.createElement('span'); deleteHome.hidden = true; toolbar.append(deleteHome);
  syncFolderActions();
  separator();
  function readAction() {
    const messages = win.gDBView?.getSelectedMsgHdrs() || [];
    return messages.some(message => !message.isRead)
      ? {name:'cmd_markAsRead', label:gmText("Mark as read")}
      : {name:'cmd_markAsUnread', label:gmText("Mark as unread")};
  }
  function syncReadAction() {
    const {label,name} = readAction();
    gmBindValue(readButton,'title',()=>readAction().label);
    gmBindAttribute(readButton,'aria-label',()=>readAction().label);
    const unread=name==='cmd_markAsUnread';
    const svg=unread
      ? (() => { const s = icon(MATERIAL_MARK_EMAIL_UNREAD); s.setAttribute('fill','currentColor'); s.setAttribute('stroke','none'); return s; })()
      : materialIcon('M160-80q-33 0-56.5-23.5T80-160v-440q0-23 11.5-42t31.5-30l357-214 357 214q20 11 31.5 30t11.5 42v440q0 33-23.5 56.5T800-80H160Zm320-260 318-190-318-190-318 190 318 190Zm0 94L160-436v276h640v-276L480-246Zm0 86h320-640 320Z');
    readButton.replaceChildren(svg);
  }
  const readButton = action('Mark as unread', MATERIAL_MARK_EMAIL_UNREAD,
    // Reading can change flags after opening (including delayed auto-read).
    // Resolve the operation at click time, not from the initial button label.
    () => command(readAction().name, true));
  syncReadAction();
  const snoozeUI = typeof thunderGSnooze !== 'undefined' && thunderGSnooze ? installSnoozeUI(win,thunderGSnooze,{onMoveAccepted(context){
    if(closed||!snoozeSelectionUnchanged(win,context))return;
    // Native row removal may select a successor. Suppress that implicit
    // selection until the next deliberate pointer/keyboard action.
    tree._gmSmartActionPending=true;
    leave(false);clearBulk();
  }}) : null;
  const snoozeButton = materialAction(gmText("Snooze until…"), 'm612-292 56-56-148-148v-184h-80v216l172 172ZM480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q133 0 226.5-93.5T800-480q0-133-93.5-226.5T480-800q-133 0-226.5 93.5T160-480q0 133 93.5 226.5T480-160Zm0-320Z', () => {
    if(stillResolving())return;
    const headers=snoozeSelectedMessages(win.gDBView,resolveConversation(conversationDocument()),!!(win.gDBView?.viewFlags&Ci.nsMsgViewFlagsType.kThreadedDisplay));
    if(headers.length)snoozeUI?.choose(headers,null,snoozeButton);
  });
  const movePopup = doc.createXULElement('menupopup', {is:'folder-menupopup'});
  movePopup.setAttribute('is', 'folder-menupopup');
  movePopup.setAttribute('mode', 'filing');
  movePopup.setAttribute('showFileHereLabel', 'true');
  movePopup.setAttribute('showRecent', 'true');
  movePopup.setAttribute('showFavorites', 'true');
  doc.documentElement.append(movePopup); popups.push(movePopup);
  movePopup.addEventListener('command', event => {
    if (event.target._folder) {
      if(stillResolving())return;
      const pendingSelection=tree._gmSmartActionPending;
      tree._gmSmartActionPending=true;
      try{dispatchMail('cmd_moveMessage', event.target._folder);}
      catch(error){tree._gmSmartActionPending=pendingSelection;throw error;}
      if (active) leave(true); else clearBulk();
    }
  });
  const moveButton = materialAction(gmText("Move to…"), 'M480-320 640-480l-56-56-64 64v-168h-80v168l-64-64-56 56 160 160ZM160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h240l80 80h320q33 0 56.5 23.5T880-640v400q0 33-23.5 56.5T800-160H160Zm0-80h640v-400H447l-80-80H160v480Zm0 0v-480 480Z',
    button => movePopup.openPopup(button, 'after_start', 0, 0, false, false));
  const tagPopup = doc.createXULElement('panel');
  tagPopup.classList.add('gm-label-panel');
  tagPopup.setAttribute('noautofocus', 'true');
  gmBindAttribute(tagPopup, 'aria-label', () => gmText("Label as"));
  doc.documentElement.append(tagPopup); popups.push(tagPopup);
  const picker = doc.createElement('div');
  picker.className = 'gm-label-picker';
  const heading = doc.createElement('div');
  const scopeNote = doc.createElement('p'); scopeNote.className = 'gm-label-scope';
  gmBindValue(scopeNote, "textContent", () => gmText("Includes sent replies in this conversation."));
  scopeNote.hidden = true;
  const search = doc.createElement('input');
  search.type = 'search';
  const searchBox = doc.createElement('div'); searchBox.className = 'gm-label-search';
  const searchIcon = icon('M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15 M16 16l5 5');
  searchBox.append(search, searchIcon);
  gmBindAttribute(search, 'aria-label', () => gmText("Search labels"));
  const tagList = doc.createElement('div'); tagList.className = 'gm-label-list';
  const empty = doc.createElement('div'); gmBindValue(empty, "textContent", () => gmText("No matching labels"));
  empty.setAttribute('role', 'status');
  const footer = doc.createElement('div'); footer.className = 'gm-label-footer';
  for (const [title, command] of [[gmText("Create new"), 'cmd_addTag'], [gmText("Manage labels"), 'cmd_manageTags']]) {
    const button = doc.createElement('button'); button.type = 'button'; gmBindAction(button,'textContent',title);
    button.addEventListener('click', () => {
      if (command === 'cmd_addTag' && !sameSelection()) { tagPopup.hidePopup(); return; }
      const initialName=command === 'cmd_addTag' ? search.value.trim() : '';
      tagPopup.hidePopup();
      if (command === 'cmd_addTag') showNewLabel(button,true,initialName);
      else win.commandController.doCommand(command);
    });
    footer.append(button);
  }
  picker.append(heading, scopeNote, searchBox, tagList, empty, footer); tagPopup.append(picker);
  let pickerMessages = [], pickerSelection = [], pickerTags = [], pickerOpen = false, returnFocus = null;
  let pickerConversation = null;
  const pendingLabels=new Map();
  const pickerOptions=new Map();
  function conversationDocument() {
    if (!active) return null;
    if (useIndependent) return independent;
    const document = doc.getElementById('multiMessageBrowser')?.contentDocument;
    return document?.documentURI === 'chrome://conversations/content/experiment-api/stub.html' ? document : null;
  }
  function resolveConversation(document) {
    if(document===independent) {
      const messages=independent?.getMessages();
      return messages?.length ? messages : null;
    }
    try {
      const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
      const extension = ExtensionParent.GlobalManager.extensionMap.get('gconversation@xulforum.org');
      return conversationLabelMessages(document, id => extension?.messageManager?.get(id));
    } catch (_) { return null; }
  }
  function applyPickerLabel(key, add, messages=pickerMessages) {
    if (pickerConversation) {
      applyConversationLabel(pickerMessages, key, add, win, () => independent?.refresh?.());
      independent?.refresh?.();
    }
    else applyConversationLabel(messages, key, add, win);
  }
  const pickerLabels=()=>typeof labelDefinitions==='function'?labelDefinitions():MailServices.tags.getAllTags();
  function sameSelection() {
    const selected = win.gDBView?.getSelectedMsgHdrs() || [];
    // A sent draft can disappear from the list or leave a successor selected.
    // The active reader’s validated native scope, not that stale row, is authoritative.
    if(pickerConversation && pickerConversation===independent)return conversationDocument()===independent && sameLabelMessages(independent.getMessages(),pickerMessages);
    if (!sameLabelMessages(Array.from(selected), pickerSelection)) return false;
    return !pickerConversation || (conversationDocument() === pickerConversation &&
      sameLabelMessages(resolveConversation(pickerConversation), pickerMessages));
  }
  function showLabelState(checkbox,tag){
    const state=labelAssignmentState(tag,pickerMessages),pending=pendingLabels.has(tag.key);
    checkbox.checked=pending?pendingLabels.get(tag.key):state.checked;
    checkbox.indeterminate=!pending && state.mixed;
  }
  function renderTags() {
    pickerOptions.clear();
    tagList.replaceChildren();
    for (const tag of pickerTags.filter(tag=>labelMatchesQuery(tag.tag,search.value))) {
      const row = doc.createElement('label'); row.className = 'gm-label-option';
      const checkbox = doc.createElement('input'); checkbox.type = 'checkbox';
      pickerOptions.set(checkbox,tag.key);
      if(pickerOptions.size===1)row.setAttribute('data-gm-first-label','true');
      showLabelState(checkbox,tag);
      checkbox.setAttribute('aria-label', tag.tag);
      const name = doc.createElement('span'); name.textContent = tag.tag;
      row.title=tag.tag;
      row.append(checkbox,name);tagList.append(row);
      checkbox.addEventListener('change', () => {
        if (!sameSelection()) { tagPopup.hidePopup(); return; }
        pendingLabels.set(tag.key,checkbox.checked);
        checkbox.indeterminate=false;
      });
    }
    empty.hidden = tagList.childElementCount > 0;
  }
  function showLabels(anchor) {
    pendingLabels.clear();
    if(!active)syncBulk();
    anchor=labelPickerAnchor(doc,toolbar,labelsButton,anchor);
    const messages = win.gDBView?.getSelectedMsgHdrs() || [];
    if (!messages.length && !(active && useIndependent)) return;
    pickerSelection = Array.from(messages);
    pickerConversation = conversationDocument();
    pickerMessages = pickerConversation ? resolveConversation(pickerConversation) : listRowMessages(win,pickerSelection);
    if (pickerConversation && pickerConversation!==independent && pickerMessages && !pickerSelection.every(selected =>
      pickerMessages.some(message => message.messageKey === selected.messageKey && message.folder.URI === selected.folder?.URI))) pickerMessages = null;
    const count = pickerMessages?.length;
    gmBindValue(heading, "textContent", () => gmText("Label as:"));
    scopeNote.hidden = true;
    gmBindAttribute(tagPopup, 'aria-label', () => pickerConversation
      ? gmText("Label as — entire conversation, $1 messages, includes sent replies", count ?? 'loading')
      : gmText("Label as — $1 selected messages", count));
    if (!pickerMessages) {
      pickerTags = []; pickerMessages = []; search.disabled = true;
      returnFocus = doc.activeElement; search.value = ''; renderTags();
      empty.hidden = false; gmBindValue(empty, "textContent", () => gmText("Conversation is still loading. Close this panel and try again."));
      tagPopup.openPopup(anchor, 'after_start', 0, 0, false, false); return;
    }
    search.disabled = false; gmBindValue(empty, "textContent", () => gmText("No matching labels"));
    pickerTags = pickerLabels();
    returnFocus = doc.activeElement; search.value = ''; renderTags();
    tagPopup.openPopup(anchor, 'after_start', 0, 0, false, false);
  }
  function sentLabelScopeReady(){
    if(closed || !pickerOpen || !active || !useIndependent || pickerConversation!==independent || pickerMessages.length)return;
    const messages=independent?.getMessages();if(!messages?.length)return;
    pickerMessages=messages;pickerTags=pickerLabels();search.disabled=false;
    gmBindValue(empty,'textContent',()=>gmText('No matching labels'));renderTags();search.focus();
  }
  win.addEventListener('gm-conversation-messages-changed',sentLabelScopeReady);
  const createPopup=doc.createXULElement('panel');createPopup.classList.add('gm-label-panel');
  gmBindAttribute(createPopup, 'aria-label', () => gmText("New label"));doc.documentElement.append(createPopup);popups.push(createPopup);
  const form=doc.createElement('form');form.className='gm-new-label';
  const title=doc.createElement('h2');gmBindValue(title, "textContent", () => gmText("New label"));
  const nameLabel=doc.createElement('label');gmBindValue(nameLabel, "textContent", () => gmText("Please enter a new label name:"));
  const newName=doc.createElement('input');newName.type='text';gmBindAttribute(newName, 'aria-label', () => gmText("New label name"));nameLabel.append(newName);
  const nestLabel=doc.createElement('label');nestLabel.className='gm-nest-label';
  const nest=doc.createElement('input');nest.type='checkbox';const nestText=doc.createElement('span');gmBindValue(nestText, "textContent", () => gmText("Nest label under:"));nestLabel.append(nest,nestText);
  const parentSearch=doc.createElement('input');parentSearch.type='text';parentSearch.disabled=true;
  gmBindAttribute(parentSearch,'aria-label',()=>gmText('Search labels'));gmBindAttribute(parentSearch,'placeholder',()=>gmText('Search labels'));
  const parent=doc.createElement('select');parent.size=6;gmBindAttribute(parent, 'aria-label', () => gmText("Parent label"));parent.disabled=true;
  const error=doc.createElement('p');error.setAttribute('role','alert');error.hidden=true;
  const buttons=doc.createElement('div');buttons.className='gm-new-label-buttons';
  const cancel=doc.createElement('button');cancel.type='button';gmBindValue(cancel, "textContent", () => gmText("Cancel"));
  const create=doc.createElement('button');create.type='submit';gmBindValue(create, "textContent", () => gmText("Create"));
  buttons.append(cancel,create);form.append(title,nameLabel,nestLabel,parentSearch,parent,error,buttons);createPopup.append(form);
  function validateNewLabel(){
    create.disabled=!newName.value.trim() || (nest.checked && !parent.value);
    parent.disabled=!nest.checked;parentSearch.disabled=!nest.checked;
    parent.hidden=!nest.checked;parentSearch.hidden=!nest.checked;
  }
  let applyNewLabel=true;
  function showNewLabel(anchor,apply=true,initialName=''){
    applyNewLabel=apply;
    newName.value=initialName;nest.checked=false;parentSearch.value='';error.hidden=true;renderParents();
    validateNewLabel();createPopup.openPopup(apply?labelPickerAnchor(doc,toolbar,labelsButton,anchor):anchor,'after_start',0,0,false,false);
  }
  function renderParents(){
    const previous=parent.value,query=parentSearch.value.trim().normalize('NFC').toLocaleLowerCase();
    const matches=nestedLabelRows(pickerLabels()).filter(entry=>entry.path.normalize('NFC').toLocaleLowerCase().includes(query));
    parent.replaceChildren();
    const placeholder=doc.createElement('option');placeholder.value='';placeholder.disabled=true;
    gmBindValue(placeholder,'textContent',()=>gmText(matches.length?'Choose a parent label':'No matching labels'));parent.append(placeholder);
    for(const entry of matches){const option=doc.createElement('option');option.value=entry.path;option.textContent=entry.path;parent.append(option);}
    parent.value=matches.some(entry=>entry.path===previous)?previous:'';validateNewLabel();
  }
  parentSearch.addEventListener('input',renderParents);
  parentSearch.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='ArrowDown' && parent.options?.length>1){event.preventDefault();parent.selectedIndex=1;validateNewLabel();parent.focus();}
    if(event.key==='Enter'){event.preventDefault();parent.focus();}
  });
  nest.addEventListener('change',()=>{validateNewLabel();if(nest.checked)parentSearch.focus();});
  newName.addEventListener('input',validateNewLabel);nest.addEventListener('change',validateNewLabel);parent.addEventListener('change',validateNewLabel);
  cancel.addEventListener('click',()=>createPopup.hidePopup());
  createPopup.addEventListener('popupshown',()=>newName.focus());
  form.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();createPopup.hidePopup();}});
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(applyNewLabel && !sameSelection()){error.hidden=false;gmBindValue(error, "textContent", () => gmText("Message selection changed. Close this panel and try again."));return;}
    try {
      const path=nestedLabelName(newName.value,nest.checked?parent.value:'',MailServices.tags.getAllTags(),pickerLabels());
      MailServices.tags.addTag(path,'','');
      if(applyNewLabel)applyPickerLabel(MailServices.tags.getKeyForTag(path),true);
      createPopup.hidePopup();
    }catch(failure){error.hidden=false;gmBindValue(error, "textContent", () => failure.message || gmText("Could not create or apply this label."));}
  });
  function createSidebarLabel(event){event.preventDefault();showNewLabel(event.detail.anchor,false);}
  win.addEventListener('gm-create-sidebar-label',createSidebarLabel);
  const labelsButton = materialAction(gmText("Labels… (L)"), 'M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h440q19 0 36 8.5t28 23.5l216 288-216 288q-11 15-28 23.5t-36 8.5H160Zm0-80h440l180-240-180-240H160v480Zm220-240Z', showLabels);
  search.addEventListener('input', renderTags);
  tagPopup.addEventListener('popupshown', () => {
    pickerOpen = true; search.focus();
    // Use the time spent choosing a label to resolve Sent descendants.
    // No labels are written until Apply and selection validation succeeds.
    preparePickerMessages();
  });
  tagPopup.addEventListener('popuphidden', () => {
    pickerOpen = false;
    pendingLabels.clear();
    pickerResolution=null;
    if (returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
  });
  let confirmingSelection=null,labelLookups=null,pickerResolution=null;
  function preparePickerMessages(){
    if(pickerConversation || typeof independentSentFolders!=='function')return null;
    const folders=independentSentFolders();if(!folders.length)return null;
    const selection=pickerSelection;
    if(pickerResolution?.selection===selection)return pickerResolution;
    if(!labelLookups && typeof acquireConversationLookups==='function')labelLookups=acquireConversationLookups(win);
    const cancelled=()=>closed || !pickerOpen || pickerSelection!==selection;
    const job={selection};
    // Capture failures so background preparation cannot reject unhandled;
    // Apply reports them through the existing error UI.
    job.promise=listLabelMessages(pickerMessages,folders,win,cancelled,labelLookups)
      .then(messages=>({messages}),error=>({error}));
    pickerResolution=job;
    // Sent replies count too: a tick must mean the whole conversation.
    job.promise.then(({messages})=>{
      if(!messages || cancelled() || pickerResolution!==job)return;
      pickerMessages=messages;
      for(const [checkbox,key] of pickerOptions){
        const tag=pickerTags.find(item=>item.key===key);
        if(tag)showLabelState(checkbox,tag);
      }
    });
    return job;
  }
  async function confirmPickerLabels(){
      if(!sameSelection()){tagPopup.hidePopup();return;}
      if(!pendingLabels.size){tagPopup.hidePopup();return;}
      const selection=pickerSelection;
      if(confirmingSelection===selection)return;
      confirmingSelection=selection;
      const cancelled=()=>closed || !pickerOpen || pickerSelection!==selection;
      try{
        let messages=pickerMessages;
        const preparation=preparePickerMessages();
        if(preparation){
          const result=await preparation.promise;
          if(cancelled())return;
          if(!sameSelection()){tagPopup.hidePopup();return;}
          if(result.error)throw result.error;
          messages=result.messages;
        }
        // Resolve membership and exact physical copies once, not once per
        // checked label.
        const scope=conversationLabelScope(messages);
        const physical= pendingLabels.size ? conversationPhysicalMessages(scope) : [];
        runLabelUpdates(()=>{
          for(const [key,add] of pendingLabels){
            applyMessageLabels(physical,key,add,win,()=>independent?.refresh?.(),true);
            pendingLabels.delete(key);
          }
          if(pickerConversation)independent?.refresh?.();
        });
        tagPopup.hidePopup();
      }catch(error){
        renderTags();
        empty.hidden=false;
        gmBindValue(empty,'textContent',()=>gmText("Could not update every message. Check labels and try again."));
        console.error(gmText("Conversation label update failed:"),error);
      }finally{if(confirmingSelection===selection)confirmingSelection=null;}
  }
  const applyLabelsButton=doc.createElement('button');
  applyLabelsButton.type='button';
  gmBindAction(applyLabelsButton,'textContent',gmText("Apply"));
  applyLabelsButton.addEventListener('click',confirmPickerLabels);
  footer.append(applyLabelsButton);
  picker.addEventListener('keydown', event => {
    if(event.key==='Enter' && !event.isComposing &&
        (event.target===search || event.target?.type==='checkbox')){
      event.preventDefault();event.stopPropagation();
      if(!pendingLabels.size){
        const option=event.target===search?pickerOptions.keys().next().value:event.target;
        const key=pickerOptions.get(option);
        if(key)pendingLabels.set(key,true);
      }
      confirmPickerLabels();
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); tagPopup.hidePopup(); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const options = [search, ...tagList.querySelectorAll('input,button:not(:disabled)')];
      const index = options.indexOf(doc.activeElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      options[(index + step + options.length) % options.length]?.focus();
      event.preventDefault(); event.stopPropagation();
    }
  });
  // Capture in each document of this mail pane, including Conversations' browser.
  // Other tabs, compose editors, search fields and modified shortcuts are untouched.
  const keyDocuments = new Set();
  function zoomReading(action) {
    if(!closed && zoomMailInterface(win,action))return true;
    if(closed || !active)return false;
    if(useIndependent){independent?.zoom(action);return true;}
    const browser=conversationDocument() ? doc.getElementById('multiMessageBrowser') :
      doc.getElementById('messageBrowser')?.contentWindow?.getMessagePaneBrowser?.();
    zoomNativeMessage(win,browser,action);
    // Consume the shortcut even while loading, so it cannot resize the UI.
    return true;
  }
  const shortcutRouter=typeof createGmailShortcutRouter==='function'?createGmailShortcutRouter(runGmailAction):null;
  let shortcutHelp=null;
  let keyboardCursor=null;
  function syncKeyboardCursor(){
    for(const row of doc.querySelectorAll?.('#threadTree tr.table-layout, #threadTree tr.card-layout') || [])
      row.setAttribute('data-gm-keyboard-cursor',String(keyboardCursor!=null && keyboardCursor.view===win.gDBView && row.index===keyboardCursor.index));
  }
  // Rows shown inside another one are not stops of their own.
  function insideAnotherRow(view){
    const seen=new Map(),folded=new Set(Array.from(tree.querySelectorAll?.('[data-gm-folded-member]') || [],row=>row.index));
    return index=>folded.has(index) || (typeof isRepeatedMailInside==='function' && !win.gViewWrapper?.showGroupedBySort &&
      isRepeatedMailInside(view,index,MailServices.headerParser,seen));
  }
  function cursorIndex(view){
    if(keyboardCursor!=null && view!=null && keyboardCursor.view===view && keyboardCursor.index>=0 && keyboardCursor.index<view.rowCount)
      return keyboardCursor.index;
    return tree.currentIndex>=0?tree.currentIndex:tree.selectedIndex>=0?tree.selectedIndex:0;
  }
  function moveKeyboardCursor(view,direction){
    const next=adjacentMessageIndex(view,cursorIndex(view),direction,insideAnotherRow(view));
    if(next<0)return;
    keyboardCursor={view,index:next};tree._gmKeyboardCursor=keyboardCursor;
    tree.scrollToIndex?.(next);syncKeyboardCursor();
  }
  function resetKeyboardCursor(){keyboardCursor=null;tree._gmKeyboardCursor=null;syncKeyboardCursor();}
  function runGmailAction(action){
    const tabmail=win.top.document.getElementById('tabmail');
    if(closed || pickerOpen || (tabmail && tabmail.currentAbout3Pane!==win))return false;
    const view=win.gDBView;
    if(action==='back'){if(active)backClick();return true;}
    if(action==='compose'){win.commandController.doCommand('cmd_newMessage');return true;}
    if(action==='search'){
      return focusGmailSearch(win);
    }
    if(action==='undo')return undoGmailMailAction(win);
    if(action==='help'){
      if(!shortcutHelp){
        shortcutHelp=doc.createElement('dialog');
        shortcutHelp.hidePopup=()=>shortcutHelp.close();shortcutHelp.setAttribute('aria-label',gmText('Gmail keyboard shortcuts'));
        shortcutHelp.classList.add('gm-shortcut-help');
        shortcutHelp.style.cssText='box-sizing:border-box;position:fixed;inset:16px;margin:auto;padding:0;border:0;border-radius:16px;background:rgba(32,33,36,.86);color:#fff;max-width:calc(100vw - 32px);max-height:calc(100vh - 32px);box-shadow:0 12px 40px #0003;';
        const sheet=doc.createElement('div');sheet.className='gm-shortcut-sheet';
        const header=doc.createElement('header'),title=doc.createElement('h2'),closeHelp=doc.createElement('button');
        title.textContent=gmText('Keyboard shortcuts');closeHelp.textContent='×';closeHelp.setAttribute('aria-label',gmText('Close'));
        closeHelp.addEventListener('click',()=>shortcutHelp.hidePopup());header.append(title,closeHelp);
        const content=doc.createElement('div');content.className='gm-shortcut-sections';content.tabIndex=0;
        const accel=/Mac/i.test(win.navigator?.platform || '')?'⌘':'Ctrl';
        const sections=[
          ['Compose and reply',[
            ['c','Compose'],['r / a / f','Reply / Reply all / Forward'],['Shift + r / a / f','Reply or forward in a separate window'],
            [accel+' + Enter','Send'],[accel+' + Shift + c / b','Show Cc / Bcc'],[accel+' + Shift + f','Focus From']]],
          ['Navigation',[
            ['/','Search'],['j / k','Next / Previous conversation'],['o / Enter','Open conversation'],['u','Return to list'],
            ['n / p','Next / Previous message'],['; / :','Expand / Collapse all messages'],['g then i / t / d','Inbox / Sent / Drafts'],['g then n / p','Next / Previous page']]],
          ['Actions',[
            ['e','Archive'],['#','Delete'],['!','Mark as spam'],['s','Toggle star'],['Shift + i / u','Mark as read / unread'],
            ['l / v','Labels / Move to'],['b','Snooze'],['z','Undo'],[',','Focus toolbar']]],
          ['Selection',[
            ['x','Toggle focused row'],['* then a / n','Select all / none'],['* then r / u','Select read / unread'],['* then s / t','Select starred / unstarred']]],
          ['Formatting',[
            [accel+' + b / i / u','Bold / Italic / Underline'],[accel+' + Shift + 7 / 8','Numbered / Bulleted list'],
            [accel+' + Shift + l / e / r','Align left / center / right'],[accel+' + [ / ]','Outdent / Indent'],[accel+' + \\','Remove formatting']]]
        ];
        for(const [name,rows] of sections){
          const section=doc.createElement('section'),heading=doc.createElement('h3');heading.textContent=gmText(name);section.append(heading);
          for(const [keys,description] of rows){
            const row=doc.createElement('div'),key=doc.createElement('kbd'),label=doc.createElement('span');
            row.className='gm-shortcut-row';key.textContent=keys;label.textContent=gmText(description);row.append(key,label);section.append(row);
          }
          content.append(section);
        }
        const footer=doc.createElement('footer');footer.textContent=gmText('Esc: close · Letter shortcuts are inactive while typing.');
        sheet.append(header,content,footer);
        const helpStyle=doc.createElement('style');helpStyle.textContent=`
          .gm-shortcut-help::backdrop{background:transparent;}
          .gm-shortcut-sheet{box-sizing:border-box;display:flex;flex-direction:column;width:min(960px,calc(100vw - 64px));max-height:calc(100vh - 96px);color:#fff;background:transparent;font:14px/1.55 var(--gm-ui-font, sans-serif);border-radius:16px;overflow:hidden;}
          .gm-shortcut-sheet header{display:flex;align-items:center;justify-content:space-between;padding:18px 24px;border-bottom:1px solid #ffffff60;gap:16px;}
          .gm-shortcut-sheet h2{margin:0;font-size:22px;font-weight:600;}
          .gm-shortcut-sheet header button{appearance:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:0 0 32px;min-width:32px;max-width:32px;width:32px;min-height:32px;max-height:32px;height:32px;margin:0;padding:0;border:0;border-radius:50%;background:transparent;color:#f1f3f4;font:26px/1 var(--gm-ui-font, sans-serif);cursor:pointer;}
          .gm-shortcut-sheet header button:hover{background:#ffffff20;}
          .gm-shortcut-sheet header button:focus-visible{outline:2px solid #a8c7fa;outline-offset:-2px;}
          .gm-shortcut-sections:focus{outline:none;}
          .gm-shortcut-sections{min-height:0;overflow:auto;overscroll-behavior:contain;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px 36px;padding:20px 24px;}
          .gm-shortcut-sheet h3{margin:0 0 12px;color:#e8ea4e;font-size:16px;font-weight:600;text-align:center;}
          .gm-shortcut-row{display:grid;grid-template-columns:minmax(110px,40%) 1fr;gap:12px;margin:8px 0;align-items:baseline;}
          .gm-shortcut-row kbd{font:600 13px/1.6 monospace;color:#e8ea4e;overflow-wrap:anywhere;text-align:right;}
          .gm-shortcut-row kbd::after{content:" :";color:#fff;}
          .gm-shortcut-sheet footer{padding:12px 24px;border-top:1px solid #ffffff40;color:#bdc1c6;font-size:12px;}
          @media(max-width:700px){.gm-shortcut-sections{grid-template-columns:1fr;}}
        `;
        sheet.prepend(helpStyle);

        shortcutHelp.addEventListener('close',()=>shortcutRouter?.reset());
        shortcutHelp.append(sheet);doc.documentElement.append(shortcutHelp);popups.push(shortcutHelp);
      }
      if(!shortcutHelp.open)shortcutHelp.showModal();
      shortcutRouter?.reset();
      const helpContent=shortcutHelp.querySelector('.gm-shortcut-sections');
      helpContent.scrollTop=0;helpContent.focus({preventScroll:true});return true;
    }
    if(action.startsWith('folder-')){
      const name=action.slice(7),flags={inbox:Ci.nsMsgFolderFlags.Inbox,sent:Ci.nsMsgFolderFlags.SentMail,drafts:Ci.nsMsgFolderFlags.Drafts};
      const folder=win.gFolder?.server?.rootFolder?.getFolderWithFlags(flags[name]);
      if(folder){leave(false);win.displayFolder(folder.URI);}return true;
    }
    if(action==='toolbar'){(toolbar.hidden?doc.querySelector('.gm-inbox-select-group input'):back)?.focus();return true;}
    if(!view?.rowCount)return true;
    const index=cursorIndex(view);
    if(action==='next' || action==='previous'){
      if(active)navigate(action==='next'?1:-1);
      else moveKeyboardCursor(view,action==='next'?1:-1);
      return true;
    }
    if(action==='message-next' || action==='message-previous'){if(active && useIndependent)independent.navigateMessage?.(action==='message-next'?1:-1);return true;}
    if(action==='expand-all' || action==='collapse-all'){if(active && useIndependent)independent.expandAll?.(action==='expand-all');return true;}
    if(action==='page-next' || action==='page-previous'){tree.dispatchEvent(new win.CustomEvent('gm-shortcut-page',{detail:action==='page-next'?1:-1}));return true;}
    if(action==='open'){
      if(!active){tree.selectedIndex=index;open({index,dataset:{}});}
      return true;
    }
    if(action.startsWith('select-') || action==='toggle-selection'){
      const selected=new Set(!active || bulk?tree.selectedIndices:[]);
      if(action==='toggle-selection'){if(selected.has(index))selected.delete(index);else selected.add(index);}
      else {
        selected.clear();const mode=action.slice(7),range=tree._gmPageSelectionBounds?.() || {rowStart:0,rowEnd:view.rowCount};
        for(let i=range.rowStart;mode!=='none' && i<range.rowEnd;i++){
          const flags=view.getFlagsAt(i);if(flags&0x20000000)continue;
          if(mode==='all' || mode==='read' && (flags&1) || mode==='unread' && !(flags&1) || mode==='starred' && (flags&4) || mode==='unstarred' && !(flags&4))selected.add(i);
        }
      }
      if(active)leave(false);tree.selectedIndices=[...selected];bulk=selected.size>0;win.threadPaneHeader?.updateSelectedCount();syncBulk();return true;
    }
    if(active && useIndependent && !independent?.getMessages().length)return true;
    if(action.startsWith('reply') || action.startsWith('forward')){
      const separate=action.endsWith('-window'),kind=action.replace('-window',''),name={reply:'cmd_replySender','reply-all':'cmd_replyall',forward:'cmd_forwardInline'}[kind];
      if(active && useIndependent)independent.compose?.(name,separate);
      else if(win.commandController.isCommandEnabled(name))win.commandController.doCommand(name);
      return true;
    }
    if(action==='labels'){showLabels(toolbar.hidden?tree:labelsButton);return true;}
    if(action==='move'){movePopup.openPopup(toolbar.hidden?tree:moveButton,'after_start',0,0,false,false);return true;}
    if(action==='snooze'){if(!snoozeButton.disabled)snoozeButton.click();return true;}
    const commands={archive:'cmd_archive',delete:'cmd_deleteMessage',spam:'cmd_markAsJunk',star:'cmd_markAsFlagged',read:'cmd_markAsRead',unread:'cmd_markAsUnread'};
    if(commands[action]){command(commands[action],['archive','delete','spam','unread'].includes(action));return true;}
    return false;
  }
  function labelKey(event) {
    if(gmailComposerTypingTarget(event) || gmailComposerHasFocus(win)){shortcutRouter?.reset();return;}
    if(handleGmailShortcutHelpKey(event,shortcutHelp,shortcutRouter))return;
    // Native arrow navigation changes selection. In the list, move only
    // the visual cursor; checkbox selection remains explicit (click or X).
    if(!active && !pickerOpen && !closed && !event.ctrlKey && !event.metaKey &&
       !event.altKey && !event.shiftKey && !gmailTypingTarget(event) &&
       (event.target===tree || event.target?.closest?.('#threadTree')===tree) &&
       (event.key==='ArrowDown' || event.key==='ArrowUp') &&
       runGmailAction(event.key==='ArrowDown'?'next':'previous')){
      event.preventDefault();event.stopImmediatePropagation();return;
    }
    if(shortcutRouter?.handle(event))return;
    const action=mailZoomAction(event);
    if(action && zoomReading(action)){event.preventDefault();event.stopImmediatePropagation();return;}
    if(active && useIndependent && !pickerOpen && independent?.handleTagKey?.(event))return;
    if (!isLabelShortcut(event) || pickerOpen || closed) return;
    const tabmail = win.top.document.getElementById('tabmail');
    if (tabmail && tabmail.currentAbout3Pane !== win) return;
    if (!win.gDBView?.getSelectedMsgHdrs().length) return;
    event.preventDefault(); event.stopImmediatePropagation();
    showLabels(toolbar.hidden ? tree : labelsButton);
  }
  function watchKeys(document) {
    if (!document || keyDocuments.has(document)) return;
    keyDocuments.add(document); document.addEventListener('keydown', labelKey, true);
    for (const browser of document.querySelectorAll('browser, iframe')) {
      try { watchKeys(browser.contentDocument); } catch (_) {}
    }
  }
  function documentLoaded(event) { if (event.target?.nodeType === 9) watchKeys(event.target); }
  // Tests without a browser document do not need nested key routing.
  if (doc.querySelectorAll) {
    watchKeys(doc); win.addEventListener('load', documentLoaded, true);
  }
  style.textContent += `
    .gm-new-label { width:min(420px,80vw); padding:24px; color:var(--layout-color-0,#202124); background:var(--layout-background-0,#fff); }
    .gm-new-label h2 { margin:0 0 24px; font-size:22px; font-weight:400; }
    .gm-new-label input[type=text],.gm-new-label select { display:block; box-sizing:border-box; width:100%; padding:10px; margin:10px 0 18px; color:inherit; background:var(--layout-background-0,#fff); border:1px solid var(--layout-border-0,#888); border-radius:4px; font:inherit; }
    .gm-nest-label { display:flex; align-items:center; gap:8px; }
    .gm-new-label-buttons { display:flex; justify-content:flex-end; gap:12px; margin-top:24px; }
    .gm-new-label button { padding:8px 16px; border:0; border-radius:18px; font:inherit; color:inherit; background:var(--layout-background-1,#f1f3f4); cursor:pointer; }
    .gm-new-label button:disabled { opacity:.5; cursor:default; }
    .gm-label-panel { --panel-padding:0; --panel-border-radius:4px; }
    .gm-label-picker { width:360px; max-width:80vw; padding:12px 0 6px; box-sizing:border-box;
      background:var(--layout-background-0, white); color:var(--layout-color-0, #3c4043);
      font:inherit; font-size:1rem; border-radius:4px; }
    .gm-label-picker > div:first-child { font-weight:400; margin:0 12px 6px; }
    .gm-label-scope { margin:0 16px 12px; font-size:.85em; color:var(--layout-color-1, #5f6368); }
    .gm-label-search { display:flex; align-items:center; margin:0 8px 10px 12px;
      border-bottom:1px solid var(--layout-border-0, #dadce0); }
    .gm-label-search:focus-within { border-bottom:2px solid #4285f4; }
    .gm-label-search > input { appearance:none; box-sizing:border-box; width:100%; min-width:0;
      height:28px; padding:0; color:inherit; background:transparent; font:inherit;
      border:0; border-radius:0; outline:none; box-shadow:none; }
    .gm-label-search > svg { width:20px; height:20px; flex:none; margin-inline:8px; }
    .gm-label-list { max-height:260px; overflow-y:auto; padding-block:4px 8px; }
    .gm-label-option { display:flex; align-items:center; gap:10px; height:24px; min-height:24px; margin:0;
      box-sizing:border-box; padding:2px 20px; cursor:pointer; }
    .gm-label-option:hover, .gm-label-option:focus-within,
    .gm-label-footer > button:hover { background:var(--treeitem-background-hover, #f1f3f4); }
    .gm-label-picker:has(.gm-label-search input:focus) .gm-label-option[data-gm-first-label] {
      background:light-dark(#eee,#3c4043);
    }
    .gm-label-option input { appearance:none; box-sizing:border-box; width:15px; height:15px;
      margin:0; flex:none; border:1.5px solid currentColor; border-radius:1px; color:inherit;
      background:transparent; display:grid; place-content:center; }
    .gm-label-option input:checked::before { content:''; width:8px; height:4px;
      border-left:2px solid currentColor; border-bottom:2px solid currentColor; transform:translateY(-1px) rotate(-45deg); }
    .gm-label-option input:indeterminate::before { content:''; width:8px; height:2px; background:currentColor; }
    .gm-label-option input:focus-visible { outline:2px solid #4285f4; outline-offset:2px; }
    .gm-label-option > span:last-child { min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .gm-label-picker > [role="status"] { padding:8px 22px; }
    .gm-label-footer { border-top:1px solid var(--layout-border-0, #e8eaed); padding-top:4px; }
    .gm-label-footer > button { display:block; width:100%; text-align:start; font:inherit;
      color:inherit; background:transparent; border:0; border-radius:0; margin:0;
      padding:4px 12px 4px 45px; height:26px; min-height:26px; box-sizing:border-box; cursor:pointer; }
    `;
  const printButton = materialAction(gmText("Print conversation"), 'M640-640v-120H320v120h-80v-200h480v200h-80Zm-480 80h640-640Zm560 100q17 0 28.5-11.5T760-500q0-17-11.5-28.5T720-540q-17 0-28.5 11.5T680-500q0 17 11.5 28.5T720-460Zm-80 260v-160H320v160h320Zm80 80H240v-160H80v-240q0-51 35-85.5t85-34.5h560q51 0 85.5 34.5T880-520v240H720v160Zm80-240v-160q0-17-11.5-28.5T760-560H200q-17 0-28.5 11.5T160-520v160h80v-80h480v80h80Z', () => {
    if(useIndependent) {independent?.print();return}
    const conversationDoc = doc.getElementById('multiMessageBrowser')?.contentDocument;
    const print = conversationDoc?.querySelector('conversation-footer')?.shadowRoot?.querySelector('.print');
    if (print) print.click();
    else command('cmd_print');
  });
  const navigation = doc.createElement('span');
  navigation.style.marginInlineStart = 'auto';
  toolbar.append(navigation);
  function navigate(direction) {
    const current = messageViewIndex(win.gDBView, previous?.message, previous?.index);
    if (current < 0) { previousButton.disabled = nextButton.disabled = true; return; }
    const index = adjacentMessageIndex(win.gDBView, current, direction, insideAnotherRow(win.gDBView));
    if (index < 0) return;
    tree.selectedIndex = index;
    tree.scrollToIndex?.(index);
    open({index, dataset:{}});
  }
  const previousButton = materialAction(gmText("Previous message"), 'M560-240 320-480l240-240 56 56-184 184 184 184-56 56Z', () => navigate(-1));
  const nextButton = materialAction(gmText("Next message"), 'M504-480 320-664l56-56 240 240-240 240-56-56 184-184Z', () => navigate(1));
  previousButton.hidden = nextButton.hidden = true;
  layout.append(toolbar);
  let selectionControl=null,selectionControlHome=null;
  const bulkFolders = new Set();
  function syncBulk() {
    syncFolderActions();
    syncReadAction();
    if (active || closed || !threadPane) return;
    previousButton.hidden = nextButton.hidden = true;
    printButton.hidden = true;
    const selectedRows = tree.selectedIndices?.length || 0;
    const count = win.gDBView?.getSelectedMsgHdrs().length || 0;
    const folderURI = win.gFolder?.URI;
    if (!bulk && (selectedRows > 1 || (folderURI && bulkFolders.has(folderURI) && selectedRows > 0))) {
      bulk = true;
    }
    if (bulk && count > 0 && folderURI) bulkFolders.add(folderURI);
    toolbar.hidden = !bulk || !count;
    if(selectionControl){
      if(!toolbar.hidden){toolbar.prepend(selectionControl);back.hidden=true;}
      else {selectionControlHome?.prepend(selectionControl);back.hidden=false;}
    }
    if (toolbar.hidden) threadPane.classList.remove('gm-bulk-selecting');
    else threadPane.classList.add('gm-bulk-selecting');
    if (!toolbar.hidden) {
      threadPane.prepend(toolbar);
      setBackIcon(true);
      gmBindAttribute(toolbar, 'aria-label', () => gmText("Selected message actions"));
      snoozeButton.disabled = count === 0 || !snoozeUI;
    }
  }
  function clearBulk() {
    bulk = false;
    if (win.gFolder?.URI) bulkFolders.delete(win.gFolder.URI);
    tree.selectedIndices = [];
    win.threadPaneHeader?.updateSelectedCount();
    syncBulk();
    if(win.Event)tree.dispatchEvent?.(new win.Event('gm-selection-cleared'));
  }
  function headingClick(event) {
    if (event.button !== 0) return;
    // Clear a pending single-click open as well as any native row selection.
    if (pending !== null) { win.cancelAnimationFrame(pending); pending = null; ++openTicket; }
    leave(false);
    clearBulk();
    layout.messagePaneVisible = false;
  }
  for (const heading of headingTargets) heading.addEventListener('click', headingClick);
  function selectionChanged() {
    tagPopup.hidePopup();
    if (!(tree.selectedIndices?.length || 0) && win.gFolder?.URI) bulkFolders.delete(win.gFolder.URI);
    // A collapsed thread can select several messages as one row. Only explicit
    // checkbox/modifier clicks enter bulk mode; let the native reader show threads.
    syncBulk();
  }
  function selectionClick(event) {
    if(event.target.closest('.gm-message-drag-handle')){
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.target.closest('.gm-row-actions')) {
      if (pending !== null) { win.cancelAnimationFrame(pending); pending = null; ++openTicket; }
      return;
    }
    const selectionCell = event.target.closest('.select-column, .selectcol-column, #selectCol, .tree-view-row-select');
    if (selectionCell ||
        event.ctrlKey || event.metaKey || event.shiftKey) {
      if (pending !== null) { win.cancelAnimationFrame(pending); pending = null; ++openTicket; }
      if (active) leave(false);
      bulk = true;
      // Native selection only toggles on the checkbox image, not its cell,
      // and ignores rapid clicks. Handle the whole selection cell consistently.
      if (event.button === 0 && selectionCell) {
        const row = event.target.closest('tr.table-layout, tr.card-layout');
        if (row && tree.contains(row) && !row.hasAttribute('data-gm-outside-page')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (event.shiftKey) tree._selectRange(-1, row.index, event.ctrlKey || event.metaKey);
          else tree._toggleSelected(row.index);
          tree.ensureCorrectFocus?.();
        }
      }
      win.requestAnimationFrame(() => { if (!closed) syncBulk(); });
    }
  }

  function leave(restorePosition = true) {
    if (pending !== null) { win.cancelAnimationFrame(pending); pending = null; ++openTicket; }
    if (!active) return;
    active = false;
    independent?.hide(false);
    layout.classList.remove('gm-reading');
    bulk = false;
    toolbar.hidden = true;
    layout.messagePaneVisible = false;
    // Reader selection can include every member of a collapsed conversation.
    // Returning to the inbox must not retain that implicit bulk selection.
    // Native selection and message-property notifications update affected rows.
    // Invalidating the whole list here repeats row decoration and expensive
    // accessibility position calculations just to return to the same view.
    if (restorePosition) { clearBulk(); restoreSelection(); }
    if (restorePosition && win.gFolder?.URI === previous.folderURI) {
      tree.scrollTop = previous.scrollTop;
      tree.scrollLeft = previous.scrollLeft;
      tree.table?.body?.focus({ preventScroll:true });
      win.requestAnimationFrame(() => {
        if (!active && !closed) tree.scrollTop = previous.scrollTop;
      });
    }
    notifyState();
  }
  function open(row) {
    if (closed || !win.gDBView || row.index < 0) return;
    if ((row.dataset.properties || '').split(' ').includes('dummy')) return;
    let header;
    try { header = win.gDBView.getMsgHdrAt(row.index); } catch (_) { return; }
    if (!header) return;
    // A Drafts-folder row opens its draft in the mini composer; a draft inside
    // another folder's conversation is resumed inline in that conversation.
    const ownDraft=typeof gmAllDrafts==='function' && gmAllDrafts([header]);
    const inlineDraft=!ownDraft && useIndependent && typeof inlineReplyEnabled!=='undefined' && inlineReplyEnabled ? draftResolver?.(row) : null;
    if (!inlineDraft && draftOpener?.(row)) {
      leave(false);
      // Opening a draft in the composer drops the clicked row's implicit
      // selection; an earlier checkbox selection comes back unchanged.
      clearBulk();restoreSelection();
      return;
    }
    if(typeof acknowledgeSnoozeReturn==='function'){
      const opened=[header];
      if(win.gDBView.viewFlags&Ci.nsMsgViewFlagsType?.kThreadedDisplay){
        try{const thread=win.gDBView.getThreadContainingMsgHdr(header);for(let i=0;i<thread.numChildren;i++)opened.push(thread.getChildHdrAt(i));}catch(_){}
      }
      acknowledgeSnoozeReturn(opened);
    }
    if (!active) {
      for (const listener of beforeOpenListeners) {
        try { listener(); } catch (error) { console.error("Thunder-G navigation history:", error); }
      }
    }
    previous = {
      index:row.index,
      message:{key:header.messageKey, folderURI:header.folder?.URI},
      folderURI:win.gFolder?.URI, scrollTop:tree.scrollTop, scrollLeft:tree.scrollLeft };
    active = true;
    threadPane?.classList.remove('gm-bulk-selecting');
    bulk = false;
    layout.append(toolbar);
    setBackIcon(false);
    if(selectionControl)selectionControlHome?.prepend(selectionControl);
    back.hidden=false;
    snoozeButton.disabled = !snoozeUI;
    gmBindAttribute(toolbar, 'aria-label', () => gmText("Conversation navigation"));
    toolbar.hidden = false;
    syncFolderActions();
    syncReadAction();
    previousButton.hidden = nextButton.hidden = false;
    printButton.hidden = false;
    gmBindValue(printButton, "title", () => useIndependent ? gmText("Print message") : gmText("Print conversation"));
    gmBindAttribute(printButton,'aria-label',()=>printButton.title);
    const inside = insideAnotherRow(win.gDBView);
    previousButton.disabled = adjacentMessageIndex(win.gDBView, row.index, -1, inside) < 0;
    nextButton.disabled = adjacentMessageIndex(win.gDBView, row.index, 1, inside) < 0;
    layout.classList.add('gm-reading');
    // A single click must both reveal the pane and display the selected mail.
    // Do not rely only on a splitter expansion event to refresh the reader.
    if (useIndependent) {
      independent ||= installIndependentReader(win,leave);
      const identity = previous.message;
      independent.open(header,inlineDraft).catch(() => {
        if (!active || !sameMessage(header,previous?.message) || !sameMessage(header,identity)) return;
        independent.hide();
        layout.messagePaneVisible = true;
        win.threadPane?._onSelect(new win.Event('select'));
      });
    } else {
      if (!layout.messagePaneVisible) layout.messagePaneVisible = true;
      win.threadPane?._onSelect(new win.Event('select'));
    }
    back.focus({preventScroll:true});
    notifyState();
  }
  // A checkbox selection survives opening a message to inspect it: snapshot it
  // before the native click replaces it, and restore it on return to the list.
  let savedSelection = null;
  function rememberSelection(event) {
    if (active || event.button !== 0) return;
    const keepsSelection = event.target.closest?.('.select-column, .selectcol-column, #selectCol, .tree-view-row-select, .gm-row-actions, .twisty') ||
      event.ctrlKey || event.metaKey || event.shiftKey;
    if (keepsSelection) return;
    savedSelection = toolbar.hidden ? null : Array.from(win.gDBView?.getSelectedMsgHdrs?.() || []);
  }
  function restoreSelection() {
    const saved = savedSelection; savedSelection = null;
    const view = win.gDBView;
    if (!saved?.length || !view?.findIndexOfMsgHdr) return;
    const indices = saved.map(header => { try { return view.findIndexOfMsgHdr(header, false); } catch (_) { return -1; } }).filter(index => index >= 0);
    if (!indices.length) return;
    bulk = true;
    if (win.gFolder?.URI) bulkFolders.add(win.gFolder.URI);
    tree.selectedIndices = indices;
    win.threadPaneHeader?.updateSelectedCount();
    syncBulk();
  }
  function click(event) {
    if(event.target.closest('.twisty')) {
      // A preceding text click may still be waiting for the next frame.
      // Expanding a thread must cancel it rather than open the reader afterward.
      if(pending!==null){win.cancelAnimationFrame(pending);pending=null;++openTicket;}
      return;
    }
    if (!isReadingClick(event)) return;
    const row = event.target.closest('tr.table-layout') || event.target.closest('tr.card-layout');
    if (!row || !tree.contains(row)) return;
    if (pending !== null) win.cancelAnimationFrame(pending);
    const view = win.gDBView, index = row.index, ticket = ++openTicket;
    let header;
    try { header = view?.getMsgHdrAt(index); } catch (_) { return; }
    if (!header) return;
    const identity = {key:header.messageKey, folderURI:header.folder?.URI};
    // Recycled rows and folder changes must not redirect a queued click.
    pending = win.requestAnimationFrame(() => {
      if (ticket !== openTicket || closed) return;
      pending = null;
      if (win.gDBView !== view || row.index !== index) return;
      try { if (!sameMessage(view.getMsgHdrAt(index),identity)) return; } catch (_) { return; }
      open(row);
    });
  }
  function doubleClick(event) {
    // Selection controls must never trigger Thunderbird's bulk message opener.
    if (event.target.closest('.select-column, .selectcol-column, #selectCol, .tree-view-row-select')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (!isReadingClick(event) || !(event.target.closest('tr.table-layout') || event.target.closest('tr.card-layout'))) return;
    // The first click already opened the in-tab reader; avoid a second tab.
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  // Conversations archives via the messages API, bypassing our toolbar.
  // Observe successful moves so every archive entry point returns to the list.
  const moveListener = {
    msgsMoveCopyCompleted(move, messages, destination) {
      const archiveFlag=Ci.nsMsgFolderFlags?.Archive;
      const pending=pendingMailActions.get(win);
      const label=move && typeof thunderGUnifiedLabels!=='undefined' && thunderGUnifiedLabels?.writer?.removed(messages);
      const confirmed=move && !label && confirmMailMove(win,messages);
      if(pending && !confirmed && !label)pending.before=null;
      if(move && !label && !confirmed && !pending && messages?.length && archiveFlag!=null &&
          destination?.isSpecialFolder?.(archiveFlag,true) &&
          messages.some(message=>message.folder?.URI===win.gFolder?.URI)){
        showConversationActionNotice(win,messages.length===1?gmText("Message archived"):gmText("$1 messages archived",messages.length));
      }
      if (active && readingMessageWasMoved(previous, move, messages)) {
        tree._gmSmartActionPending=true;
        leave(true);
      }
    }
  };
  MailServices.mfn.addListener(moveListener, Ci.nsIMsgFolderNotificationService.msgsMoveCopyCompleted);
  function folderChange() {
    resetKeyboardCursor();tagPopup.hidePopup(); savedSelection = null; leave(false); bulk = false; toolbar.hidden = true; threadPane?.classList.remove('gm-bulk-selecting');
    win.requestAnimationFrame?.(() => { if (!closed) syncBulk(); });
  }
  function labelViewOpened(){leave(true);}
  win.addEventListener('gm-open-label-view',labelViewOpened);
  function backClick() {
    if (!active) clearBulk();
    else if (!win._gmNavigationHistory?.backFromMessage()) leave(true);
  }
  tree.addEventListener('click', selectionClick, true);
  tree.addEventListener('pointerdown',resetKeyboardCursor,true);
  tree.addEventListener('pointerdown',rememberSelection,true);
  function onViewChange() { resetKeyboardCursor(); syncBulk(); }
  tree.addEventListener('viewchange', onViewChange);
  function onRowCountChange() { resetKeyboardCursor(); syncBulk(); }
  tree.addEventListener('rowcountchange', onRowCountChange);
  tree.addEventListener('select', selectionChanged);
  tree.addEventListener('click', click, true);
  tree.addEventListener('dblclick', doubleClick, true);
  folderTree.addEventListener('select', folderChange, true);
  back.addEventListener('click', backClick);
  function close() {
    if(closed)return;
    closed = true;
    resetKeyboardCursor();delete tree._gmKeyboardCursor;
    leave(false);
    pendingMailActions.get(win)?.close();
    conversationLabelNotices.get(win)?.();
    labelLookups?.close();
    independent?.close();
    threadPane?.classList.remove('gm-bulk-selecting');
    layout.messagePaneVisible = originalMessagePaneVisible;
    MailServices.mfn.removeListener(moveListener);
    tree.removeEventListener('click', selectionClick, true);
    tree.removeEventListener('pointerdown',resetKeyboardCursor,true);
    tree.removeEventListener('pointerdown',rememberSelection,true);
    tree.removeEventListener('viewchange', onViewChange);
    tree.removeEventListener('rowcountchange', onRowCountChange);
    tree.removeEventListener('select', selectionChanged);
    tree.removeEventListener('click', click, true);
    tree.removeEventListener('dblclick', doubleClick, true);
    folderTree.removeEventListener('select', folderChange, true);
    back.removeEventListener('click', backClick);
    win.removeEventListener('gm-open-label-view',labelViewOpened);
    win.removeEventListener('gm-create-sidebar-label',createSidebarLabel);
    for (const heading of headingTargets) heading.removeEventListener('click', headingClick);
    for (const document of keyDocuments) document.removeEventListener("keydown", labelKey, true);
    win.removeEventListener("gm-conversation-messages-changed",sentLabelScopeReady);
    win.removeEventListener("load", documentLoaded, true);
    tagPopup.hidePopup?.();
    for (const popup of popups) popup.remove();
    snoozeUI?.close();
    toolbar.remove(); style.remove();
    stateListeners.clear();
    beforeOpenListeners.clear();
    win.removeEventListener('unload', close);
  }
  win.addEventListener('unload', close, {once:true});
  return {close,getActiveMessage:()=>active && useIndependent ? independent?.getActiveMessage() : null,zoom:zoomReading,showList(){const wasActive=active;leave(false);if(wasActive){clearBulk();restoreSelection();}},
    openSnooze(anchor,resolvedHeaders=null){
      const headers=resolvedHeaders || snoozeSelectedMessages(win.gDBView,resolveConversation(conversationDocument()),!!(win.gDBView?.viewFlags&Ci.nsMsgViewFlagsType.kThreadedDisplay));
      if(headers.length)snoozeUI?.choose(headers,null,anchor||snoozeButton);
    },
    isActive:()=>active,
    isPickerOpen:()=>pickerOpen || shortcutHelp?.open===true,
    getCurrentMessage:()=>active ? (previous?.message || null) : null,
    onBeforeOpen(listener){
      beforeOpenListeners.add(listener);
      return () => beforeOpenListeners.delete(listener);
    },
    onStateChange(listener){
      if(typeof listener!=='function')return ()=>{};
      stateListeners.add(listener);
      return ()=>stateListeners.delete(listener);
    },
    openMessage(identity){
      const view=win.gDBView;
      if(closed || !view || !identity?.folderURI || identity.key==null)return false;
      const index=messageViewIndex(view,identity,previous?.index ?? tree.selectedIndex);
      if(index>=0){
        tree.selectedIndex=index;
        open({index,dataset:{}});
        return active;
      }
      return false;
    },
    setSelectionControl(control,home=null){
      if(selectionControl && selectionControlHome)selectionControlHome.prepend(selectionControl);
      selectionControl=control;selectionControlHome=home;
      if(!control)back.hidden=false;
      syncBulk();
    },
    setDraftOpener(opener,resolver) { draftOpener = typeof opener === 'function' ? opener : null; draftResolver=typeof resolver==='function'?resolver:null; },
    refreshLabels() { if (active && useIndependent) independent?.refresh(); },
    setIndependent(enabled) {
      if (useIndependent === (enabled === true)) return;
      if (active) leave(true);
      useIndependent = enabled === true;
    },
    openIndex(index) {
      tree.selectedIndex = index;
      open({index,dataset:{}});
    },
    selectIndices(indices) {
      if(indices.length)tree._gmSmartActionPending=false;
      if (active) leave(false);
      tree.selectedIndices = indices;
      bulk = indices.length > 0;
      win.threadPaneHeader?.updateSelectedCount();
      syncBulk();
      if(!indices.length&&win.Event)tree.dispatchEvent?.(new win.Event('gm-selection-cleared'));
    }
  };
}
