// Per-window scheduling hint only. No viewer lifetime or read-state changes.
var openingMetadataWindows=new WeakMap();
function beginMessageOpening(win){
  const state={until:Date.now()+2000};openingMetadataWindows.set(win,state);
  return ()=>{if(openingMetadataWindows.get(win)===state)openingMetadataWindows.delete(win);};
}
function metadataOpeningPaused(win){
  const state=openingMetadataWindows.get(win);
  if(!state)return false;
  if(Date.now()<state.until)return true;
  openingMetadataWindows.delete(win);return false;
}
function yieldMessageMetadata(win,isCurrent=()=>true){
  return new Promise(resolve=>{
    const resume=()=>{if(!isCurrent() || !metadataOpeningPaused(win))resolve();else win.setTimeout(resume,50);};
    win.setTimeout(resume,0);
  });
}

// Share visible-row discovery across asynchronous decorators. Native fillRow
// remains synchronous; pending jobs always inspect the current recycled row.
var inboxRowUpdates=new WeakMap();
function inboxRowUpdateStats(win){const state=inboxRowUpdates.get(win);return state?{...state.stats}:null;}
function recordInboxRowUpdate(win,name){const stats=inboxRowUpdates.get(win)?.stats;if(stats)stats[name]=(stats[name]||0)+1;}
function registerInboxRowUpdates(win,render,afterFlush=()=>{}){
  let state=inboxRowUpdates.get(win);
  if(!state){
    state={users:0,pending:new Map(),frame:null,stats:{requests:0,frames:0,scans:0,rowVisits:0,handlerCalls:0,badgeCreates:0,badgeWrites:0,errors:0}};
    inboxRowUpdates.set(win,state);
  }
  state.users++;let closed=false;
  function flush(){
    state.frame=null;const pending=state.pending;state.pending=new Map();state.stats.frames++;
    // Explicit rows need no selector scan. Filters and full refreshes share one.
    let visible=null;
    if([...pending.values()].some(job=>job.all || job.filters.size)){
      state.stats.scans++;visible=Array.from(win.document.querySelectorAll('#threadTree tr.table-layout, #threadTree tr.card-layout'));
      state.stats.rowVisits+=visible.length;
    }
    for(const [client,job] of pending){
      if(client.closed())continue;
      const rows=new Set(job.rows);
      const filters=[...job.filters];
      for(const row of visible || []){try{if(job.all || filters.some(filter=>filter(row)))rows.add(row);}catch(_){state.stats.errors++;}}
      for(const row of rows){
        if(client.closed())break;if(row.isConnected===false)continue;
        // Native fillRow must finish before decorating a recycled row.
        if(row._animationFrame){client.retry(row);continue;}
        state.stats.handlerCalls++;try{client.render(row);}catch(_){state.stats.errors++;}
      }
      client.afterFlush();
    }
  }
  const client={render,afterFlush,closed:()=>closed,retry:row=>request(row)};
  function request(row,filter,all=false){
    if(closed)return;state.stats.requests++;
    let job=state.pending.get(client);
    if(!job){job={rows:new Set(),filters:new Set(),all:false};state.pending.set(client,job);}
    if(row)job.rows.add(row);if(filter)job.filters.add(filter);job.all ||= all;
    if(state.frame===null)state.frame=win.requestAnimationFrame(flush);
  }
  return {
    row: (row) => request(row),
    where: (filter) => request(null, filter),
    all: () => request(null, null, true),
    close() {
      if (closed) return;
      closed = true;
      state.pending.delete(client);
      if (!state.pending.size && state.frame !== null) {
        win.cancelAnimationFrame(state.frame);
        state.frame = null;
      }
      if (--state.users === 0) {
        if (state.frame !== null) win.cancelAnimationFrame(state.frame);
        state.pending.clear();
        inboxRowUpdates.delete(win);
      }
    }
  };
}

var conversationPreparationEnabled=false;
// Experimental intent hint: metadata only; never select, read, or load a body.
function installConversationPreparation(win,tree,prepare,now=()=>Date.now()){
  let timer=null,target=null,running=false,closed=false,quietUntil=0;
  const doc=win.document;
  function cancel(){if(timer!==null)win.clearTimeout(timer);timer=null;target=null;}
  function allowed(){return !closed && conversationPreparationEnabled && (typeof conversationCacheSize==='undefined' || conversationCacheSize>0) &&
    !(typeof metadataOpeningPaused==='function' && metadataOpeningPaused(win)) &&
    !doc.getElementById?.('paneLayout')?.classList?.contains('gm-independent-open');}
  function valid(item){
    try{return allowed() && now()>=quietUntil && item?.view===win.gDBView &&
      (!item.row || (item.row.isConnected!==false && item.row.index===item.index)) &&
      item.view.getMsgHdrAt(item.index)===item.header;}catch(_){return false;}
  }
  function arm(){
    if(timer!==null || !target || running || !allowed())return;
    const item=target;
    timer=win.setTimeout(()=>{
      timer=null;if(target!==item)return;
      target=null;if(!valid(item))return;
      running=true;
      Promise.resolve().then(()=>valid(item)?prepare(item.header):null).catch(()=>{}).finally(()=>{
        running=false;if(!closed)arm();
      });
    },200);
  }
  function nominate(index,row=null){
    if(!allowed() || now()<quietUntil){cancel();return;}
    const view=win.gDBView;let header;
    try{if(!Number.isInteger(index) || index<0 || index>=view.rowCount)return;header=view.getMsgHdrAt(index);}catch(_){return;}
    if(!header?.folder)return;
    if(target?.view===view && target.index===index && target.header===header)return;
    cancel();target={view,index,header,row};arm();
  }
  function hover(event){
    if(event.buttons){cancel();return;}
    if(event.target?.closest?.('button,input,[role="checkbox"]')){cancel();return;}
    const row=event.target?.closest?.('tr.table-layout,tr.card-layout');
    if(row)nominate(row.index,row);else cancel();
  }
  function keyboard(event){
    if(!['j','k','ArrowDown','ArrowUp','Home','End','PageDown','PageUp'].includes(event.key) || event.ctrlKey || event.metaKey || event.altKey ||
      event.target?.closest?.('input,textarea,[contenteditable="true"]'))return;
    const cursor=tree._gmKeyboardCursor;
    nominate(cursor?.view===win.gDBView?cursor.index:tree.currentIndex ?? tree.selectedIndex);
  }
  function scrolled(){quietUntil=now()+250;cancel();}
  function focused(){nominate(tree.currentIndex ?? tree.selectedIndex);}
  const handlers={pointerover:hover,pointermove:hover,pointerleave:cancel,keyup:keyboard,focusin:focused,
    wheel:scrolled,scroll:scrolled,pointerdown:cancel,dragstart:cancel,viewchange:cancel,'gm-page-changed':cancel};
  for(const [name,handler] of Object.entries(handlers))tree.addEventListener?.(name,handler,true);
  win.addEventListener?.('blur',cancel);
  return {close(){closed=true;cancel();for(const [name,handler] of Object.entries(handlers))tree.removeEventListener?.(name,handler,true);win.removeEventListener?.('blur',cancel);}};
}

function isSavedDraft(header) {
  return !!header?.folder?.isSpecialFolder?.(0x0400,true);
}
// Everything a collapsed row stands for, in Gmail's order. Related messages can
// come from any folder: Sent and Drafts belong here, Trash and Junk do not.
function collapsedRowMessages(view,index,header,related=[]) {
  const native=[],ids=new Set();
  const thread=view?.getThreadContainingIndex?.(index);
  if(thread?.numChildren>1)for(let i=0;i<thread.numChildren;i++)native.push(thread.getChildHdrAt(i));
  else native.push(header);
  for(const child of native)if(child?.messageId)ids.add(child.messageId);
  const others=related.filter(child=>child && !native.includes(child) &&
    // A read copy of a message shown here adds nothing; an unread one does.
    !(child.isRead!==false && ids.has(child.messageId)) && !child.folder?.isSpecialFolder?.(0x40000100,true));
  // At the same time, the row's own messages come last.
  return gmailMessageOrder([...others,...native]);
}
function threadPreviewHeader(view,index,header,related=[]) {
  // Like Gmail: the first unread message or, once all are read, whatever came
  // last, including your own reply in Sent or a draft.
  try {
    const messages=collapsedRowMessages(view,index,header,related);
    // An unread saved draft is yours; it does not make the conversation unread.
    return messages.find(child=>child.isRead===false && !isSavedDraft(child)) || messages.at(-1) || header;
  }catch(_){return header;}
}
// Thunderbird marks a collapsed row only when its first message has a file.
function conversationHasAttachment(view,index,header,related=[]) {
  try{return collapsedRowMessages(view,index,header,related).some(child=>child.flags&0x10000000);}
  catch(_){return false;}
}
// Show the priority chosen by the sender between the star and the names, where
// Gmail puts its importance marker. The list keeps its order.
function renderRowPriority(win,row,high) {
  const cell=row.querySelector('.flaggedcol-column');
  let mark=row.querySelector('.gm-priority-mark');
  if(!high || !cell){mark?.remove();delete row.dataset.gmHighPriority;return;}
  row.dataset.gmHighPriority='true';
  if(mark)return;
  mark=createPriorityMark(win.document,'gm-priority-mark');
  // With personal level indicators on, both share one marker, like Gmail.
  const level=row.querySelector('.gm-personal-indicator')?.title;
  if(level){mark.title+=' · '+level;mark.setAttribute('aria-label',mark.title);}
  cell.append(mark);
}

// Gmail lists the people in a conversation instead of one sender. With one
// participant it shows the full name. With several it shows short names, in
// message order, as many as fit in 20 characters. Checked against Gmail in
// December 2026, the places go to:
//   1. the first message's sender;
//   2. the first unread message's sender;
//   3. the last message's sender, then the previous ones, newest first.
// Two names always fit; long ones are cut ("Massimi. .. Alessan."). ".." stands
// for messages the list did not reach. Each name is bold only when the message
// it stands for is unread, so whoever started a conversation and has a new
// reply appears twice: "Al, me, **Al**". Your own messages appear as "me".
const gmailParticipantBudget=20;
function gmailParticipantShortName(name,email) {
  name=String(name || '').replace(/^["'\s]+|["'\s]+$/g,'');
  if(!name || name.includes('@'))return String(email || name).split('@')[0] || name;
  // "Surname, Given" names put the given name after the comma.
  if(name.includes(',')){const given=name.split(',').slice(1).join(',').trim().split(/\s+/)[0];if(given)return given;}
  return name.split(/\s+/)[0];
}
// Thunderbird's own settings come before the Gmail look: senders are shortened
// only with "Name only", and people who read mail as plain text (View > Message
// Body As) get plain text previews.
function sendersAreNameOnly() {
  try{return typeof Services==='undefined' || Services.prefs.getIntPref('mail.addressDisplayFormat',0)===2;}
  catch(_){return false;}
}
function mailIsReadAsPlainText() {
  try{
    return typeof Services!=='undefined' && (Services.prefs.getBoolPref('mailnews.display.prefer_plaintext',false) ||
      Services.prefs.getIntPref('mailnews.display.html_as',0)===1);
  }catch(_){return false;}
}
// Gmail cuts a lone sender at 20 characters and shows a bare address without
// its domain. The full text stays available as the tooltip.
function gmailSenderLabel(text) {
  const value=String(text || '').trim(),label=/^[^\s@,]+@[^\s@,]+\.[^\s@.,]+$/.test(value)?value.split('@')[0]:value;
  return gmailCutName(label,gmailParticipantBudget);
}
// Shorten to at most `limit` characters, "." included, without splitting an
// emoji or an accented letter.
var gmailNameSegmenter=null;
function gmailCutName(text,limit) {
  if(text.length<=limit)return text;
  gmailNameSegmenter ||= new Intl.Segmenter(undefined,{granularity:'grapheme'});
  let kept='';
  for(const {segment} of gmailNameSegmenter.segment(text)){
    if(kept && kept.length+segment.length>limit-1)break;
    kept+=segment;
  }
  return kept+'.';
}
function gmailConversationParticipants(messages,{parser,isMe=()=>false,meLabel='me',isDraft=()=>false,draftLabel='Draft',addressCache=new Map()}={}) {
  const seen=new Map(),people=new Map(),entries=[];let drafts=0;
  for(const message of gmailMessageOrder(messages)){
    const key=message.messageId || JSON.stringify([message.folder?.URI,message.messageKey]);
    const previous=seen.get(key);
    // A message filed in several folders counts once; it is unread if any copy is.
    if(previous){previous.unread=previous.unread || message.isRead===false;continue;}
    seen.set(key,{message,unread:message.isRead===false});
  }
  const ordered=[...seen.values()];
  ordered.forEach((item,index)=>{
    // Gmail lists your saved draft as a red "Draft" marker, never as "me".
    let draft=false;try{draft=!!isDraft(item.message);}catch(_){}
    if(draft){drafts++;return;}
    let address=null;
    const author=item.message.mime2DecodedAuthor || item.message.author || '';
    address=addressCache.get(author);
    if(address===undefined){
      try{
        const parsed=parser?.parseDecodedHeader(author)?.[0];
        address=parsed?{name:parsed.name,email:parsed.email}:null;
        // Cache strings only, never message headers or native address objects.
        if(addressCache.size>=256)addressCache.delete(addressCache.keys().next().value);
        addressCache.set(author,address);
      }catch(_){address=null;}
    }
    const email=String(address?.email || item.message.author || '').trim().toLowerCase();
    const person=people.get(email) || {email,name:address?.name?.trim() || '',me:isMe(email),unread:false,last:index};
    person.unread=person.unread || item.unread;person.last=index;
    if(!person.name && address?.name)person.name=address.name.trim();
    people.set(email,person);entries.push({person,unread:item.unread});
  });
  const count=ordered.length;
  const draftItems=drafts?[{label:draftLabel,draft:true}]:[];
  if(!people.size)return {count,items:draftItems,title:draftItems.length?draftLabel:''};
  const full=person=>person.me?meLabel:(person.name || person.email);
  const everyone=[...people.values()].sort((a,b)=>a.last-b.last);
  const title=everyone.map(full).join(', ');
  if(everyone.length===1){const [person]=everyone;return {count,title,items:[{label:sendersAreNameOnly()?gmailSenderLabel(full(person)):full(person),unread:person.unread},...draftItems]};}
  for(const person of everyone)person.label=person.me?meLabel:gmailParticipantShortName(person.name,person.email);
  return {count,title,items:[...gmailVisibleParticipants(entries),...draftItems]};
}
// entries: one {person,unread} per message, oldest first, from several people.
function gmailVisibleParticipants(entries) {
  const end=entries.length;
  let shown=[],reached=end;
  // Messages between two names were skipped only if the walk back from the
  // newest one has not reached them; repeated senders leave no "..".
  const gapAfter=(list,i,from)=>Math.min(list[i+1] ?? end,from)-list[i]>1;
  const width=(list,from,size)=>list.reduce((total,index,i)=>total+size(entries[index].person)+
    (gapAfter(list,i,from)?(i+1<list.length?4:3):(i+1<list.length?2:0)),0);
  // Gmail does not charge "me" to the budget when choosing names.
  const cost=person=>person.me?0:person.label.length;
  const add=(index,from)=>{
    const {person,unread}=entries[index];
    // A sender is repeated only to show an unread message beside a read one.
    if(shown.some(i=>entries[i].person===person && (entries[i].unread || !unread))){reached=from;return true;}
    const next=[...shown,index].sort((a,b)=>a-b);
    if(shown.length>=2 && width(next,from,cost)>gmailParticipantBudget)return false;
    shown=next;reached=from;return true;
  };
  add(0,end);
  const firstUnread=entries.findIndex(entry=>entry.unread);
  if(firstUnread>0)add(firstUnread,end);
  for(let i=end-1;i>0 && (shown.includes(i) || add(i,i));i--)reached=i;
  // Cut every name to the longest common length that fits.
  let longest=Math.max(...shown.map(i=>entries[i].person.label.length));
  const cut=person=>person.me?person.label.length:Math.min(person.label.length,longest);
  while(longest>2 && width(shown,reached,cut)>gmailParticipantBudget)longest--;
  const items=[];
  shown.forEach((index,i)=>{
    const {person,unread}=entries[index];
    const label=person.me?person.label:gmailCutName(person.label,longest);
    items.push({label,unread});
    if(gapAfter(shown,i,reached))items.push({gap:true});
  });
  return items;
}
function clearConversationParticipants(row) {
  row.querySelector('.gm-participants')?.remove();
  // Put Thunderbird's own sender text back where it was.
  for(const wrapper of row.querySelectorAll?.('.gm-native-thread-sender') || [])wrapper.replaceWith(...wrapper.childNodes);
}
// "var" so that each piece of the list can reach the state of a row.
var participantSettings=new WeakMap(),participantMessages=new WeakMap(),savedRowDrafts=new WeakMap();
// The people of a row, with the draft saved in Drafts as reply to one of them.
function withSavedDraft(row,messages) {
  const saved=savedRowDrafts.get(row),list=Array.from(messages || []);
  if(!saved || !list.some(item=>item?.messageId===saved.id))return list;
  // Gmail's All Mail keeps a copy of the draft that does not look like one.
  const others=list.map(item=>item?.messageId===saved.draft.messageId?saved.draft:item);
  return others.includes(saved.draft)?others:[...others,saved.draft];
}
function renderConversationParticipants(win,row,messages,options={}) {
  participantSettings.set(row,options);participantMessages.set(row,messages);
  const cell=row.querySelector('.sendercol-column, .correspondentcol-column');
  if(!cell || cell.querySelector('.gm-draft-sender-content')){clearConversationParticipants(row);return null;}
  let summary=gmailConversationParticipants(withSavedDraft(row,messages),options);
  const single=summary.count<2;
  if(single){
    // A single message keeps the name Thunderbird chose (an address book name,
    // or the recipient of sent mail), only shortened the way Gmail does it.
    const native=(cell.querySelector('.gm-native-thread-sender')?.textContent ??
      [...cell.childNodes].filter(node=>node.nodeType===3).map(node=>node.textContent).join('')).trim();
    const item=summary.items[0],mine=!item?.draft && !!options.meLabel && summary.title===options.meLabel;
    // The Sender column names the author; Correspondent can name a recipient.
    const sender=cell.matches?.('.sendercol-column');
    // A list of recipients is not one long name: leave it to the column width.
    const label=mine && sender?options.meLabel:!sender && native.includes(',')?native:gmailSenderLabel(native);
    if(!item || item.draft || label===native || !sendersAreNameOnly()){clearConversationParticipants(row);return null;}
    summary={count:1,title:native,items:[{label,unread:item.unread}]};
  }else if(!summary.items.length){clearConversationParticipants(row);return null;}
  const signature=JSON.stringify([summary.title,summary.items]);
  const previous=cell.querySelector('.gm-participants');
  if(previous && previous._gmSignature===signature)return single?null:summary;
  clearConversationParticipants(row);
  const doc=win.document;
  // Native fillRow writes the sender as plain text straight into the cell
  // (cell.textContent), replacing any children on the next fill. Wrap that
  // text so it can be hidden; clearing unwraps it again.
  const native=[...cell.childNodes].filter(node=>!(node.nodeType===1 && /(^|\s)gm-/.test(node.className || '')));
  if(native.length){
    const wrapper=doc.createElement('span');wrapper.className='gm-native-thread-sender';
    cell.insertBefore(wrapper,native[0]);wrapper.append(...native);
  }
  const list=doc.createElement('span');
  list.className='gm-participants';list.title=summary.title;list._gmSignature=signature;
  summary.items.forEach((item,index)=>{
    if(item.gap){list.append(doc.createTextNode(' .. '));return;}
    if(index>0 && !summary.items[index-1].gap)list.append(doc.createTextNode(', '));
    const name=doc.createElement('span');
    name.className='gm-participant';name.textContent=item.label;
    if(item.unread)name.setAttribute('data-gm-unread','true');
    if(item.draft)name.setAttribute('data-gm-draft','true');
    list.append(name);
  });
  // Keep the list before the message count, which is appended after it.
  const count=cell.querySelector('.gm-thread-count');
  if(count)cell.insertBefore(list,count);else cell.append(list);
  return single?null:summary;
}
function nativeThreadMessages(view,index) {
  try{
    const thread=view?.getThreadContainingIndex?.(index),messages=[];
    for(let i=0;i<(thread?.numChildren || 0);i++)messages.push(thread.getChildHdrAt(i));
    return messages;
  }catch(_){return [];}
}

// Fold adjacent rendered rows without changing Thunderbird's message indexes.
function installConsecutiveInboxRows(win,tree,updatePreview=null){
  if(!win.requestAnimationFrame)return {schedule(){},refreshUnread(){},close(){}};
  let frame=null,closed=false;
  const foldedParticipants=new WeakSet();
  let readStateChanged=false;
  function refresh(){
    frame=null;
    const refreshReadState=readStateChanged;readStateChanged=false;
    const view=win.gDBView;
    const rows=Array.from(tree.querySelectorAll('tr.table-layout, tr.card-layout')).sort((a,b)=>a.index-b.index);
    const groupedIds=new Map(),combined=new Map(),members=new Set();
    const messageId=h=>h.messageId || (h.folder?.URI && h.messageKey!=null ? independentMessageKey(h) : h);
    let run=[],lastKey=null;
    function finish(){
      for(const [offset,row] of run.entries()){
        row.toggleAttribute('data-gm-folded-member',offset>0);
        if(offset>0)members.add(row);
        if(offset===0 && run.length>1){
          // Each lookup covers one root. Keep the union for the visible row,
          // including native children while other roots are still resolving.
          const ids=new Set(),participants=[];
          for(const member of run){
            const header=view.getMsgHdrAt(member.index);
            const resolved=member._gmResolvedConversation;
            const messages=nativeThreadMessages(view,member.index);
            if(resolved?.some(h=>messageId(h)===messageId(header)))messages.push(...resolved);
            for(const h of messages.length ? messages : [header]){ids.add(messageId(h));participants.push(h);}
          }
          groupedIds.set(row,ids);combined.set(row,participants);
          const count=ids.size;
          row.dataset.gmRunCount=String(count);
          renderThreadCount(win,row,count);
        }else if(row.dataset.gmRunCount){
          delete row.dataset.gmRunCount;
          renderThreadCount(win,row);
        }
      }
      run=[];
    }
    for(const row of rows){
      let key=null;
      try{
        if(view && !row.hasAttribute('data-gm-outside-page') && !win.gViewWrapper?.showGroupedBySort && !view.getLevel?.(row.index) &&
           !(view.getFlagsAt?.(row.index)&0x20000000) && !(view.isContainer?.(row.index) && view.isContainerOpen(row.index))){
          const header=view.getMsgHdrAt(row.index);
          key=consecutiveConversationKey(header,MailServices.headerParser);
        }
      }catch(_){/* A recycled or non-container row may not have a header yet. */}
      if(key && lastKey && key!==lastKey && run.length===1 && row.index===run[0].index+1 &&
         adjacentReplyChain(view,run[0].index,row.index,MailServices.headerParser).length){
        run.push(row);finish();lastKey=null;continue;
      }
      if(!key || key!==lastKey || row.index!==run.at(-1)?.index+1)finish();
      run.push(row);lastKey=key;
    }
    finish();
    // Resolved membership can join roots separated by other conversations.
    const owners=new Map(),resolvedRows=new Set();
    for(const row of rows){
      if(members.has(row))continue;
      const group=groupedIds.get(row);
      const messages=row._gmResolvedConversation;
      if(!group){
        if(!messages?.length)continue;
        let header;try{header=view.getMsgHdrAt(row.index)}catch(_){continue;}
        if(!messages.some(h=>independentMessageKey(h)===independentMessageKey(header)))continue;
      }
      const ids=group ? [...group] : messages.map(messageId);
      const owner=ids.map(id=>owners.get(id)).find(Boolean);
      if(owner){
        row.toggleAttribute('data-gm-folded-member',true);
        const union=combined.get(owner) || [...owner._gmResolvedConversation];
        union.push(...(combined.get(row) || messages));
        combined.set(owner,union);
        combined.delete(row);
        for(const id of ids)owners.set(id,owner);
      }
      else{
        for(const id of ids)owners.set(id,row);
        if(!group){resolvedRows.add(row);row.dataset.gmRunCount=String(ids.length);renderThreadCount(win,row,ids.length);}
      }
    }
    // The visible row must summarize the same messages as its folded count.
    for(const row of rows){
      const messages=combined.get(row) || (resolvedRows.has(row) ? row._gmResolvedConversation : null);
      if(updatePreview && !members.has(row)){
        updatePreview(row,messages || []);
      }
      const options=participantSettings.get(row);
      if(!options)continue;
      if(messages && (combined.has(row) || refreshReadState || foldedParticipants.has(row))){
        const summary=renderConversationParticipants(win,row,messages,options);
        if(summary && row.dataset.gmRunCount!==String(summary.count)){
          row.dataset.gmRunCount=String(summary.count);
          renderThreadCount(win,row,summary.count);
        }
        if(combined.has(row))foldedParticipants.add(row);
        else foldedParticipants.delete(row);
      }else if(foldedParticipants.delete(row) || (refreshReadState && !members.has(row))){
        if(view?.getLevel?.(row.index)>0 || (view?.isContainer?.(row.index) && view.isContainerOpen(row.index)))clearConversationParticipants(row);
        else renderConversationParticipants(win,row,resolvedRows.has(row)?row._gmResolvedConversation:nativeThreadMessages(view,row.index),options);
      }
    }
  }
  function schedule(){
    if(!closed && frame===null)frame=win.requestAnimationFrame(refresh);
  }
  function refreshUnread(){readStateChanged=true;schedule();}
  // Changing a reply in another folder need not refill the visible root row.
  const folderFlag=typeof Ci==='undefined'?null:Ci.nsIFolderListener?.intPropertyChanged;
  const session=typeof MailServices==='undefined'?null:MailServices.mailSession;
  const folderListener={onFolderIntPropertyChanged(folder,property,oldValue,newValue){
    if(property==='TotalUnreadMessages' && oldValue!==newValue)refreshUnread();
  }};
  if(folderFlag!=null)session?.AddFolderListener?.(folderListener,folderFlag);
  const events=['viewchange','rowcountchange','gm-page-changed','gm-conversation-resolved','scroll'];
  for(const event of events)tree.addEventListener(event,schedule);
  const observer=new win.MutationObserver(records=>{
    if(records.some(record=>[...record.addedNodes,...record.removedNodes].some(node=>node.localName==='tr')))schedule();
  });
  observer.observe(tree,{childList:true,subtree:true});
  return {schedule,refreshUnread,close(){
    closed=true;observer.disconnect();if(frame!==null)win.cancelAnimationFrame(frame);
    if(folderFlag!=null)session?.RemoveFolderListener?.(folderListener);
    for(const event of events)tree.removeEventListener(event,schedule);
    for(const row of tree.querySelectorAll('[data-gm-folded-member],[data-gm-run-count]')){
      row.removeAttribute('data-gm-folded-member');delete row.dataset.gmRunCount;
    }
  }};
}

function renderThreadCount(win,row,total) {
  let badge=row.querySelector('.gm-thread-count');
  try {
    const view=win.gDBView;
    const sender=row.querySelector('.sendercol-column, .correspondentcol-column');
    let count=1;
    if(sender && view && !(view.isContainer?.(row.index) && view.isContainerOpen(row.index)) &&
        !(view.getLevel?.(row.index)>0) && !(row.dataset.properties || '').split(' ').includes('dummy'))
      count=Number(row.dataset.gmRunCount) || (total ?? (view.isContainer?.(row.index)?view.getThreadContainingIndex(row.index)?.numChildren:1));
    if(!(count>1)){badge?.remove();return;}
    if(badge?.parentNode && badge.parentNode!==sender){badge.remove();badge=null;}
    if(!badge){badge=win.document.createElement('span');badge.className='gm-thread-count';sender.append(badge);recordInboxRowUpdate(win,'badgeCreates');}
    const value=count.toLocaleString();
    if(badge.textContent!==value){badge.textContent=value;recordInboxRowUpdate(win,'badgeWrites');}
  }catch(_){badge?.remove();/* The view can change while a row is being recycled. */}
}

// Index local draft summary headers, including replies stored outside the inbox.
// References identify conversations; subjects alone must never match a draft.
function draftMessageIds(header) {
  const normalize=value=>String(value || '').trim().replace(/^<|>$/g,'');
  const ids=new Set();
  if(header.messageId)ids.add(normalize(header.messageId));
  for(let i=0;i<(header.numReferences || 0);i++) {
    const id=normalize(header.getStringReference(i));if(id)ids.add(id);
  }
  return ids;
}
function draftRowTarget(header,view,index,drafts,isDraft) {
  const match=message=>isDraft(message.folder)?message:drafts.get(String(message.messageId || '').trim().replace(/^<|>$/g,''));
  let target=match(header);
  if(!view?.isContainer?.(index) || view.isContainerOpen?.(index))return target;
  try {
    const thread=view.getThreadContainingIndex?.(index) || header.folder.msgDatabase.getThreadContainingMsgHdr(header);
    for(let i=0;i<thread.numChildren;i++) {
      const candidate=match(thread.getChildHdrAt(i));
      if(candidate && (!target || candidate.dateInSeconds>target.dateInSeconds))target=candidate;
    }
  }catch(_){/* Transiently unavailable summaries are retried on refresh. */}
  return target;
}
function installSenderDraftLabels(win,mail=globalThis.MailServices,interfaces=typeof Ci==='undefined'?null:Ci) {
  if(!mail?.accounts || !interfaces)return {render(){},refresh(){},close(){}};
  const doc=win.document;let drafts=new Map(),folders=new Set(),closed=false,timer=null,generation=0;
  const normalize=value=>String(value || '').trim().replace(/^<|>$/g,'');
  function isDraft(folder) {
    try{return !!folder && (folders.has(folder.URI) || folder.isSpecialFolder(interfaces.nsMsgFolderFlags.Drafts,false));}
    catch(_){return false;}
  }
  // Saved drafts are "new" to Thunderbird, but they are not incoming mail:
  // mark them so the new-message symbol is never drawn on them.
  // A row is the draft itself when it lives in Drafts, or when it is another
  // folder's copy (Gmail's All Mail keeps one) of the same saved draft.
  function ownDraft(header,target) {
    if(!header || !target)return null;
    if(target===header)return header;
    const id=normalize(header.messageId);
    return id && id===normalize(target.messageId)?target:null;
  }
  function markDraftRow(row,header,target) {
    let own=false;try{own=!!ownDraft(header,target);}catch(_){}
    if(own)row.dataset.gmDraftRow='true';else delete row.dataset.gmDraftRow;
  }
  function clear(row) {
    const content=row.querySelector('.gm-draft-sender-content');
    const name=content?.querySelector('.gm-draft-sender-name');
    if(name){name.hidden=false;content.replaceWith(...name.childNodes);}
  }
  // Gmail labels a saved reply draft with the conversation's other party
  // (for a reply, the draft's recipient) and a new draft with no name at all.
  // null keeps the native name; '' shows only the Draft label.
  function draftCounterpart(header) {
    try {
      if(!isDraft(header.folder))return null;
      if(!(header.numReferences>0))return '';
      const parsed=mail.headerParser?.parseDecodedHeader?.(header.mime2DecodedRecipients || header.recipients || '') || [];
      return parsed.map(address=>address.name || address.email).filter(Boolean).join(', ');
    }catch(_){return null;}
  }
  function showCounterpart(content,text) {
    if(!content)return;
    const name=content.querySelector('.gm-draft-sender-name');
    let other=content.querySelector('.gm-draft-recipient');
    if(text===null){other?.remove();if(name)name.hidden=false;return;}
    if(name)name.hidden=true;
    if(!text){other?.remove();return;}
    if(!other){other=doc.createElement('span');other.className='gm-draft-recipient';content.prepend(other);}
    if(other.textContent!==text)other.textContent=text;
  }
  function render(row) {
    if(closed || (row.dataset.properties || '').split(' ').includes('dummy')){delete row.dataset.gmDraftRow;clear(row);return;}
    let header;try{header=win.gDBView?.getMsgHdrAt(row.index)}catch(_){delete row.dataset.gmDraftRow;clear(row);return;}
    const target=header?draftRowTarget(header,win.gDBView,row.index,drafts,isDraft):null;
    markDraftRow(row,header,target);
    // A row that lists its people shows "Draft" among them, like Gmail. The
    // label below would hide everyone but the first.
    const listed=participantSettings.has(row) && participantMessages.get(row) && inboxRowIsConversation(win.gDBView,row.index);
    const saved=listed && target && !ownDraft(header,target)?target:null,before=savedRowDrafts.get(row);
    if(saved)savedRowDrafts.set(row,{id:header.messageId,draft:saved});else savedRowDrafts.delete(row);
    if(saved || !target)clear(row);
    if(listed && (before?.draft!==saved || (saved && before?.id!==header.messageId)) && (saved || before)){
      renderConversationParticipants(win,row,participantMessages.get(row),participantSettings.get(row));
      row._gmDraftChanged?.();
    }
    if(saved || !target)return;
    const locale=win.Services?.locale?.appLocaleAsBCP47 || win.navigator?.language || 'en';
    const labelText=String(locale).toLowerCase().startsWith('it')?'Bozza':'Draft';
    const counterpart=draftCounterpart(ownDraft(header,target) || header);
    const existing=row.querySelector('.gm-sender-draft');
    if(existing){if(existing.textContent!==labelText)existing.textContent=labelText;showCounterpart(row.querySelector('.gm-draft-sender-content'),counterpart);return;}
    clear(row);
    const cell=row.querySelector('.sendercol-column') || row.querySelector('.correspondentcol-column');
    if(!cell)return;
    const name=doc.createElement('span');name.className='gm-draft-sender-name';
    const content=doc.createElement('span');content.className='gm-draft-sender-content';
    name.append(...cell.childNodes);content.append(name);cell.append(content);
    const label=doc.createElement('span');label.className='gm-sender-draft';
    label.textContent=labelText;
    content.append(label);showCounterpart(content,counterpart);
  }
  function getRowDraft(row) {
    if(closed)return null;
    try {const header=win.gDBView?.getMsgHdrAt(row.index);return header?draftRowTarget(header,win.gDBView,row.index,drafts,isDraft):null}catch(_){return null}
  }
  function openRow(row) {
    if(closed || (row.dataset.properties || '').split(' ').includes('dummy'))return false;
    try {
      const view=win.gDBView,header=view?.getMsgHdrAt(row.index);
      if(!header)return false;
      const draft=draftRowTarget(header,view,row.index,drafts,isDraft);
      if(!draft)return false;
      // Like Gmail, a saved draft opens in the floating mini composer.
      if(typeof resumeInlineDraft==='function' && typeof inlineDraftParams==='function'){
        resumeInlineDraft(win,draft,{presentation:'floating'}).catch(error=>console.warn('Thunder-G: could not open saved draft.',error));
        return true;
      }
      mail.compose.OpenComposeWindow(null,draft,draft.folder.getUriForMsg(draft),
        interfaces.nsIMsgCompType.Draft,interfaces.nsIMsgCompFormat.Default,null,null,win.msgWindow);
      return true;
    }catch(error){console.warn('Thunder-G: could not open saved draft.',error);refresh();return false;}
  }
  const rowUpdates=win.requestAnimationFrame?registerInboxRowUpdates(win,render):null;
  function renderAll(){if(closed)return;if(rowUpdates)rowUpdates.all();else for(const row of doc.querySelectorAll('#threadTree tr.table-layout'))render(row)}
  // Ask each account for its Drafts-flagged folders and resolve identity draft
  // URIs directly, instead of walking every folder of every account.
  function draftFolders() {
    const found=new Map(),servers=mail.accounts.allServers,lookup=mail.folderLookup;
    if(servers && lookup?.getFolderForURL) {
      for(const server of servers) {
        try{for(const folder of server.rootFolder?.getFoldersWithFlags(interfaces.nsMsgFolderFlags.Drafts) || [])found.set(folder.URI,folder);}
        catch(_){/* A server can be unavailable while accounts load. */}
      }
      for(const uri of folders) {
        try{const folder=lookup.getFolderForURL(uri);if(folder && !folder.isServer)found.set(folder.URI,folder);}catch(_){}
      }
      return [...found.values()];
    }
    return Array.from(mail.accounts.allFolders).filter(isDraft);
  }
  async function rebuild() {
    timer=null;const revision=++generation,next=new Map();let visited=0,sliceStart=Date.now();
    if(metadataOpeningPaused(win))await yieldMessageMetadata(win,()=>!closed && revision===generation);
    if(closed || revision!==generation)return;
    try {
      folders=new Set(Array.from(mail.accounts.allIdentities,identity=>identity.draftFolder).filter(Boolean));
      for(const folder of draftFolders()) {
        if(closed || revision!==generation)return;
        try {
          for(const header of folder.messages) {
            for(const id of draftMessageIds(header)) {
              const key=normalize(id),previous=next.get(key);
              if(!previous || header.dateInSeconds>previous.dateInSeconds)next.set(key,header);
            }
            if(++visited%50===0 || Date.now()-sliceStart>=4){await yieldMessageMetadata(win,()=>!closed && revision===generation);sliceStart=Date.now();}
            if(closed || revision!==generation)return;
          }
        }catch(_){/* Read local metadata only; no server fetch or body access. */}
      }
    }catch(_){/* Account setup can be temporarily unavailable during startup. */}
    if(!closed && revision===generation){drafts=next;renderAll()}
  }
  function refresh() {
    if(closed)return;
    generation++;
    if(timer!==null)win.clearTimeout(timer);
    timer=win.setTimeout(rebuild,100);
  }
  const listener={};let flags=0;
  for(const name of ['msgAdded','msgsDeleted','msgsMoveCopyCompleted','folderAdded','folderDeleted','folderRenamed','msgKeyChanged']) {
    listener[name]=refresh;flags|=interfaces.nsIMsgFolderNotificationService[name] || 0;
  }
  // Unrelated arrivals/deletions must not rescan every Drafts folder or
  // recreate visible sender cells. Unknown notification shapes stay conservative.
  const changed=folder=>{if(!folder || isDraft(folder))refresh();};
  listener.msgAdded=header=>changed(header?.folder);
  listener.msgsDeleted=headers=>{if(!headers || Array.from(headers).some(header=>!header?.folder || isDraft(header.folder)))refresh();};
  listener.msgsMoveCopyCompleted=(_move,headers,destination)=>{
    if(!headers || !destination || isDraft(destination) || Array.from(headers).some(header=>!header?.folder || isDraft(header.folder)))refresh();
  };
  listener.msgKeyChanged=(_oldKey,header)=>changed(header?.folder);
  mail.mfn?.addListener(listener,flags);
  const style=doc.createElement('style');style.textContent=`
    #threadTree .gm-draft-sender-content { display:inline-flex; max-width:100%; align-items:center; gap:4px; vertical-align:bottom; }
    #threadTree .gm-draft-sender-name[hidden] { display:none !important; }
    #threadTree tr[data-gm-draft-row] .subject-line > img { display:none !important; }
    #threadTree .gm-draft-recipient::after { content:','; }
    #threadTree :is(.gm-draft-sender-name,.gm-draft-recipient) { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    #threadTree .gm-sender-draft { flex:none; color:light-dark(#b3261e,#f28b82); font-weight:400; }
    @media (forced-colors:active) { #threadTree .gm-sender-draft { color:CanvasText; } }
  `;doc.head.append(style);
  // Draft saves, deletions and moves arrive as folder notifications above.
  // Returning to the window changes no draft, so it must not rescan Drafts.
  // A different Drafts location in account settings does need a rescan.
  const prefs=globalThis.Services?.prefs;
  const draftLocation={observe(_subject,_topic,name){if(String(name).endsWith('.draft_folder'))refresh();}};
  try{prefs?.addObserver('mail.identity.',draftLocation);}catch(_){}
  refresh();
  return {render,refresh,openRow,getRowDraft,close(){
    closed=true;rowUpdates?.close();generation++;if(timer!==null)win.clearTimeout(timer);
    mail.mfn?.removeListener(listener);try{prefs?.removeObserver('mail.identity.',draftLocation);}catch(_){}
    for(const row of doc.querySelectorAll('#threadTree tr.table-layout'))clear(row);
    style.remove();drafts.clear();folders.clear();
  }};
}

/* Native quick filters, cached previews, and row-scoped actions. */
function previewTextSettings(value) {
  return {enabled:value?.enabled===true,
    smartCrop:value?.smartCrop!==false,
    lines:Math.max(0,Math.min(100,Math.floor(Number(value?.lines)||0))),
    text:typeof value?.text==='string'?value.text.trim().slice(0,2000):''};
}
// Latin-1 entity names in code point order, starting at U+00A0.
const PREVIEW_LATIN1_ENTITIES=new Map(('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest '+
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig '+
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ').map((name,i)=>[name,String.fromCharCode(160+i)]));
for(const [name,value] of Object.entries({euro:'€',bull:'•',trade:'™',lsaquo:'‹',rsaquo:'›',sbquo:'‚',bdquo:'„',OElig:'Œ',oelig:'œ',Scaron:'Š',scaron:'š',Yuml:'Ÿ'}))PREVIEW_LATIN1_ENTITIES.set(name,value);
function decodePreviewEntities(text) {
  const named={nbsp:' ',amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",rsquo:"'",lsquo:"'",rdquo:'"',ldquo:'"',mdash:'—',ndash:'–',hellip:'…',zwnj:'',zwj:'',shy:'',lrm:'',rlm:'',ensp:' ',emsp:' ',thinsp:' ',hairsp:' ',numsp:' ',puncsp:' '};
  return text.replace(/&([a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);/gi,(full,entity)=>{
    const lower=entity.toLowerCase();
    if(Object.hasOwn(named,lower))return named[lower];
    // Case matters here: &Eacute; and &eacute; are different letters.
    if(PREVIEW_LATIN1_ENTITIES.has(entity))return PREVIEW_LATIN1_ENTITIES.get(entity);
    const code=lower.startsWith('#x')?parseInt(lower.slice(2),16):lower.startsWith('#')?parseInt(lower.slice(1),10):NaN;
    return Number.isFinite(code) && code>=32 && code<=0x10FFFF && !(code>=0xD800 && code<=0xDFFF)?String.fromCodePoint(code):full;
  });
}
const PREVIEW_INVISIBLE_RE=/[\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\u00AD]/g;
function cleanPreviewBody(text) {
  let body=String(text || '').replace(PREVIEW_INVISIBLE_RE,'').replace(/\r\n?/g,'\n');
  if(/<(?:!--|!|\/?[a-z][a-z0-9:_-]{1,}(?:[\s/>]|$)|\/?[a-z]\s+[^>]*(?:>|$))/i.test(body)){
    body=body
      .replace(/<!--[\s\S]*?-->/g,' ')
      .replace(/<!DOCTYPE[^>]*>/gi,' ')
      .replace(/<(head|style|script|title|xml)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
      // Also strip unclosed <style>/<script>/<head>/<xml> blocks truncated at 240 chars.
      .replace(/<(style|script|head|xml)\b[^>]*>[\s\S]*$/gi,' ')
      .replace(/<\/?[a-z!/?][^>]*>/gi,' ')
      // Strip a truncated trailing tag at the end of a 240-char preview (e.g. '<div class="x').
      .replace(/<\/?[a-z!/?][^>]*$/i,' ');
  }
  body=decodePreviewEntities(body)
    .replace(PREVIEW_INVISIBLE_RE,'')
    // Strip Markdown-style links: drop boilerplate links, keep meaningful labels.
    .replace(/\[\s*([^\]]+?)\s*\]\(\s*https?:\/\/[^)\s]+\s*\)/gi,(_,label)=>/^(?:view\s+(?:this\s+)?(?:email|message\s+)?in\s+(?:your\s+)?browser|view\s+online|unsubscribe|privacy\s+policy|terms(?:\s+of\s+(?:use|service))?|manage\s+preferences)$/i.test(label)?' ':label)
    // Strip truncated trailing Markdown link fragments (e.g. "[Un" or "[View in browser](https://...")
    .replace(/\[\s*[^\]]{0,80}(?:\]\([^)]*)?$/,' ')
    // Strip raw URLs (tracking links, angle-bracketed links, etc.).
    .replace(/<?https?:\/\/[^\s>]+>?/gi,' ')
    // Strip common email-client / HTML-only / header-nav boilerplate phrases.
    .replace(/this\s+(?:email|message)\s+was\s+sent\s+to\s+you\s+as\s+html-only\.?\s*(?:to\s+view\s+it,?\s*please\s+visit:?)?/gi,' ')
    .replace(/if\s+you\s+(?:are\s+having\s+trouble|cannot|can't)\s+view(?:ing)?\s+this\s+(?:email|message)[^.\n]*\.?/gi,' ')
    .replace(/\bview\s+(?:this\s+)?(?:email|message\s+)?in\s+(?:your\s+)?browser\.?/gi,' ')
    // Strip leading nav bar email+pipe clutter (e.g. "✉️ support@domain.com | ") and leading "<Brand> Logo ".
    .replace(/^(?:[\u2709\uFE0F\s|]*[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}[\s|]*)+/i,' ')
    .replace(/^\s*(?:[A-Za-z0-9._-]+\s+Logo|Banner\s+image)\s+/i,'');
  const cleaned=body.split('\n').filter(line=>!/^\s*>/.test(line));
  const kept=[];
  for(const line of cleaned){
    if(kept.length && (/^--\s*$/.test(line) || /^-{5,}\s*Original Message\s*-{5,}$/i.test(line) || /^On .+wrote:\s*$/i.test(line)))break;
    kept.push(line);
  }
  let result=kept.join('\n');
  // "+++ heading ++" markers. Keep "A+++", "C++" and a lone " ++ ".
  if(/(?<!\S)\+{3,}(?!\S)/.test(result))result=result.replace(/(?<!\S)\+{2,}(?!\S)/g,' ');
  // Drop drawn separators: rules and dot leaders.
  return result.replace(/[─━│┃┄┅┆┇┈┉┊┋═║•·∙‣⁃*_=-]{3,}|\.{4,}|…{2,}|(?<!\S)(?:[-_=*.·•][^\S\n]+){3,}[-_=*.·•]?(?!\S)/g,' ');
}
function cropPreviewWordBoundary(text,limit=239) {
  if(text.length<=limit+1)return text;
  const slice=text.slice(0,limit);
  const lastSpace=slice.lastIndexOf(' ');
  const cropped=(lastSpace>Math.floor(limit*0.6)?slice.slice(0,lastSpace):slice).trimEnd();
  // Never leave half an emoji before the ellipsis.
  return `${cropped.replace(/[\ud800-\udbff]$/,'')}…`;
}
function trimPreviewText(text,settings) {
  text=String(text || '');
  if(settings?.enabled){
    const lines=text.replace(/\r\n?/g,'\n').split('\n');
    text=lines.slice(settings.lines).join('\n').trimStart();
    if(settings.text){
      // Match only a leading literal banner. Whitespace differences introduced
      // by MIME extraction do not prevent a match.
      const normalized=decodePreviewEntities(text).replace(/\s+/g,' ').trimStart();
      const prefix=settings.text.replace(/\s+/g,' ');
      if(normalized.startsWith(prefix))text=normalized.slice(prefix.length).trimStart();
    }
  }
  if(settings?.smartCrop!==false)text=cleanPreviewBody(text);
  return text;
}
function cachedMessagePreview(header,settings) {
  try {
    let normalized=trimPreviewText(header.getStringProperty?.('preview') || '',settings)
      .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ')
      // Thunderbird can cut its stored preview in the middle of a character.
      .replace(/\ufffd+\s*$/,'').trim();
    if(settings?.smartCrop!==false){
      const subject=String(header.mime2DecodedSubject || header.subject || '').replace(/\s+/g,' ').trim();
      if(subject && normalized.toLowerCase().startsWith(subject.toLowerCase())){
        const rest=normalized.slice(subject.length).replace(/^[\s\-:|—–]+/,'').trim();
        if(rest)normalized=rest;
      }
      return cropPreviewWordBoundary(normalized,239);
    }
    return normalized.slice(0,240).replace(/[\ud800-\udbff]$/,'');
  } catch (_) { return ''; }
}
function openMsgInputStream(folder,header) {
  try{return folder.getMsgInputStream(header);}
  catch(_){return folder.getMsgInputStream(header,{});}
}
function isTruncatedNativePreview(header,cached,settings) {
  if(!cached)return true;
  if(settings?.smartCrop===false)return false;
  try{
    const raw=String(header.getStringProperty?.('preview') || '');
    return raw.length>=150 && cached.length<40;
  }catch(_){return false;}
}
function localMessagePreview(header,settings) {
  const cached = settings?.enabled && settings.lines>0?'':cachedMessagePreview(header,settings);
  if (cached && !isTruncatedNativePreview(header,cached,settings)) return cached;
  const folder = header.folder;
  if (!folder?.getMsgInputStream || !folder.getMsgTextFromStream) return cached;
  // Long headers or leading MIME parts can put the body beyond the first 16 KiB.
  // Retry only empty results, with a bounded local read and a fresh stream.
  let fallback=cached;
  for (const bytes of [16384, 262144]) {
    let stream;
    try {
      stream = openMsgInputStream(folder,header);
      const streamLimit=settings?.enabled?16384:settings?.smartCrop?8192:240;
      const text = folder.getMsgTextFromStream(stream, header.charset || '', bytes, streamLimit, true, true, {});
      const preview = cachedMessagePreview({getStringProperty:()=>text,mime2DecodedSubject:header.mime2DecodedSubject,subject:header.subject},settings);
      if (preview) {
        if(!(settings?.smartCrop!==false && String(text || '').length>=150 && preview.length<40))return preview;
        if(preview.length>fallback.length)fallback=preview;
      }
    } catch (_) { break; }
    finally { try { stream?.close(); } catch (_) {} }
  }
  return fallback;
}

function fetchMessagePreview(header,ready) {
  const folder=header.folder;
  if(!folder?.fetchMsgPreviewText)return false;
  try {
    return folder.fetchMsgPreviewText([header.messageKey],{
      OnStartRunningUrl(){},
      OnStopRunningUrl(){ready();},
    });
  } catch (_) { return false; }
}

const PREVIEW_SKIPPED_TAGS=new Set(['head','style','script','title','template','xml']);
const PREVIEW_BLOCK_TAGS=new Set(('address article aside blockquote body br center dd div dl dt fieldset footer form '+
  'h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table tbody td tfoot th thead tr ul').split(' '));
// Text of an HTML body in reading order. Like Gmail, this includes the hidden
// introduction newsletters put first. One forward pass that stops as soon as
// there is enough text, so a huge or malformed body stays cheap.
function previewHtmlText(html,limit=4000) {
  html=String(html || '');
  const end=Math.min(html.length,524288),tag=/<(\/?)([a-z][a-z0-9:-]*)/iy;
  let text='',at=0;
  while(at<end && text.length<limit){
    let open=html.indexOf('<',at);
    if(open<0 || open>end)open=end;
    text+=html.slice(at,open).replace(/\s+/g,' ');
    if(open===end)break;
    if(html.startsWith('<!--',open)){
      const close=html.indexOf('-->',open+4);
      if(close<0)break;
      at=close+3;continue;
    }
    tag.lastIndex=open;
    const match=tag.exec(html),declaration=!match && /[!?]/.test(html[open+1] || '');
    if(!match && !declaration){text+='<';at=open+1;continue;}
    // The tag ends at the first ">" outside a quoted attribute value.
    let close=open+1,quote='';
    for(;close<end;close++){
      const char=html[close];
      if(quote){if(char===quote)quote='';}
      else if(match && (char==='"' || char==="'") && html[close-1]==='=')quote=char;
      else if(char==='>')break;
    }
    if(close>=end)break;
    at=close+1;
    if(!match)continue;
    const name=match[2].toLowerCase();
    if(PREVIEW_SKIPPED_TAGS.has(name) && !match[1] && html[close-1]!=='/'){
      const closing=new RegExp('</'+name+'\\s*>','gi');closing.lastIndex=at;
      if(!closing.exec(html))break;
      at=closing.lastIndex;
    }else if(PREVIEW_BLOCK_TAGS.has(name))text+='\n';
  }
  return text;
}
function extractMimeBody(message,folder) {
  if(!message)return '';
  let count=0,pictures=false;
  const preferHtml=!mailIsReadAsPlainText();
  const filled=text=>!!cleanPreviewBody(text).replace(/[\s\u0000-\u001f\u007f]/g,'');
  // Gmail previews the HTML version when a message offers both. Elsewhere the
  // first part with text wins, so an attached message never hides the real one.
  function visit(part) {
    if(!part || ++count>100 || part.isEncrypted)return null;
    const type=String(part.contentType || '').toLowerCase();
    if(type.startsWith('multipart/') || type==='message/rfc822') {
      let first=null;
      for(const child of part.parts || []){
        const found=visit(child);
        if(found && (found.html===preferHtml || type!=='multipart/alternative'))return found;
        first ||= found;
      }
      return first;
    }
    if(typeof part.body!=='string' || !['text/plain','text/html'].includes(type))return null;
    const html=type==='text/html',text=html?previewHtmlText(part.body):part.body;
    if(filled(text))return {text,html};
    if(html && preferHtml && /<img\b/i.test(part.body))pictures=true;
    return null;
  }
  const found=visit(message);
  if(found)return found.text;
  // Gmail shows no preview for a mail that is only pictures, not their labels.
  if(pictures)return null;
  const coerced=message.coerceBodyToPlaintext?.(folder) || '';
  return filled(coerced)?coerced:message.body || '';
}

function mimeMessagePreview(header,settings,done,allowDownload=true) {
  let loader=null;
  const cu=typeof ChromeUtils!=='undefined'?ChromeUtils:globalThis.ChromeUtils;
  try{loader=cu?.importESModule?.('resource:///modules/gloda/MimeMessage.sys.mjs')?.MsgHdrToMimeMessage || null;}
  catch(_){loader=null;}
  if(!loader)return false;
  let settled=false;
  const finish=(text,empty)=>{if(settled)return;settled=true;done(text,empty);};
  try{
    loader(header,null,(_hdr,message)=>{
      let text='',empty=false;
      try{
        const raw=extractMimeBody(message,header.folder);
        empty=raw===null;
        const effective=settings?.smartCrop===false && /<(?:!--|!|\/?[a-z][a-z0-9:_-]{1,}(?:[\s/>]|$))|&(?:[a-z][a-z0-9]*|#x?[0-9a-f]+);/i.test(raw)?{...settings,smartCrop:true}:settings;
        text=raw?cachedMessagePreview({getStringProperty:()=>raw,mime2DecodedSubject:header.mime2DecodedSubject,subject:header.subject},effective):'';
      }catch(_){text='';}
      finish(text,empty);
    },allowDownload,{saneBodySize:(header.messageSize || 0)>2097152,examineEncryptedParts:false});
    return true;
  }catch(_){return false;}
}

var sharedPreviewCaches=new WeakMap();
function createPreviewQueue(win) {
  let shared=sharedPreviewCaches.get(win);
  if(!shared){shared={cache:new Map(),html:new Map(),users:0};sharedPreviewCaches.set(win,shared);}
  shared.users++;
  const cache=shared.cache,jobs=new Map();
  const stamp=header=>JSON.stringify([header.messageId || '',header.messageSize || 0,header.dateInSeconds || 0]);
  function lookup(header,key){
    const entry=cache.get(key);
    // Message bodies are immutable at this identity; read/unread changes and
    // elapsed time must not turn a warm list into another body-reading queue.
    // LRU eviction still bounds memory; missing previews retain their retry TTL.
    if(!entry || entry.stamp!==stamp(header) || (!entry.text && entry.expiresAt<=Date.now()))return null;
    if(!entry.text && (entry.retryAt<=Date.now() || entry.flags!==header.flags))return null;
    cache.delete(key);cache.set(key,entry);return entry;
  }
  let timer = null, fetchGuard = null, closed = false, fetching = false, activeJob = null;
  // Second pass: rows first show the preview Thunderbird already has, then the
  // text of the HTML version, which is what Gmail shows. It reads only messages
  // stored on this computer, one at a time, after all missing previews.
  const htmlCache=shared.html,htmlJobs=new Map();
  let htmlTimer=null,htmlBusy=null;
  const htmlRetries=new Map();
  function htmlEntry(header,key){
    const entry=htmlCache.get(key);
    if(!entry || entry.stamp!==stamp(header) || (!entry.text && entry.expiresAt<=Date.now()))return null;
    htmlCache.delete(key);htmlCache.set(key,entry);return entry;
  }
  function queueHtml(key,job){
    const {header,settings}=job;
    // A redrawn row takes over the retry its previous contents were waiting for.
    const retry=htmlRetries.get(key);
    if(retry && retry.stamp===stamp(header)){
      if(!retry.isCurrent()){retry.isCurrent=job.isCurrent;retry.ready=job.ready;}
      return;
    }
    // Skipping lines counts those of the plain text, and raw previews are a choice.
    if(closed || mailIsReadAsPlainText() || (settings?.enabled && settings.lines>0) || settings?.smartCrop===false || !(header.messageSize<=1048576) || htmlEntry(header,key))return;
    if(htmlBusy?.key===key && htmlBusy.stamp===stamp(header)){
      if(!htmlBusy.isCurrent()){htmlBusy.isCurrent=job.isCurrent;htmlBusy.ready=job.ready;}
      return;
    }
    const waiting=htmlJobs.get(key);
    if(waiting?.isCurrent())return;
    if(htmlJobs.size>=100 && !waiting)htmlJobs.delete(htmlJobs.keys().next().value);
    htmlJobs.set(key,{key,stamp:stamp(header),header,settings,isCurrent:job.isCurrent,ready:job.ready,failures:job.failures || 0});
    scheduleHtml();
  }
  function scheduleHtml(delay=16){
    if(!closed && htmlTimer===null && !htmlBusy && htmlJobs.size)htmlTimer=win.setTimeout(drainHtml,delay);
  }
  function drainHtml(){
    htmlTimer=null;
    if(closed)return;
    if(fetching || jobs.size || metadataOpeningPaused(win)){scheduleHtml(50);return;}
    for(const [key,job] of htmlJobs){
      htmlJobs.delete(key);
      if(!job.isCurrent())continue;
      htmlBusy=job;
      let guard=null;
      const finish=(text,empty=false)=>{
        if(htmlBusy!==job)return;
        htmlBusy=null;
        if(guard!==null)win.clearTimeout(guard);
        if(closed)return;
        if(htmlCache.size>=300)htmlCache.delete(htmlCache.keys().next().value);
        // Reading can fail for a moment, for example while the folder is being
        // synchronized. Try again after 2, 8 and 32 seconds if still on screen.
        const delay=!text && !empty && job.failures<3?2000*4**job.failures:0;
        htmlCache.set(key,{text,empty,stamp:job.stamp,expiresAt:Date.now()+(delay || 300000)});
        if((text || empty) && job.isCurrent())job.ready();
        if(delay){
          const retry={...job,failures:job.failures+1};
          if(htmlRetries.has(key))win.clearTimeout(htmlRetries.get(key).timer);
          retry.timer=win.setTimeout(()=>{
            if(htmlRetries.get(key)===retry)htmlRetries.delete(key);
            if(retry.isCurrent())queueHtml(key,retry);
          },delay+50);
          htmlRetries.set(key,retry);
        }
        scheduleHtml();
      };
      if(!mimeMessagePreview(job.header,job.settings,finish,false))finish('');
      else if(htmlBusy===job)guard=win.setTimeout(()=>{guard=null;finish('');},5000);
      return;
    }
  }
  function clearFetchGuard(){if(fetchGuard!==null){win.clearTimeout?.(fetchGuard);fetchGuard=null;}}
  function armFetchGuard(onTimeout){
    clearFetchGuard();
    fetchGuard=win.setTimeout(()=>{
      fetchGuard=null;
      if(closed || !fetching)return;
      fetching=false;
      onTimeout?.();
      schedule();
    },5000);
  }
  function runMimeFallback(key,job,entry){
    fetching=true;
    let done=false;
    if(mimeMessagePreview(job.header,job.settings,mimeText=>{
      if(done || closed)return;
      done=true;clearFetchGuard();fetching=false;
      if(entry)entry.text=mimeText;
      if(job.isCurrent())job.ready();
      schedule();
    })){
      if(!done)armFetchGuard(()=>{done=true;});
      return true;
    }
    done=true;clearFetchGuard();fetching=false;
    return false;
  }
  function schedule(delay=16) {
    if(!fetching)activeJob=null;
    if (!closed && timer === null && !fetching && jobs.size) timer = win.setTimeout(drain, delay);
  }
  function drain() {
    timer = null;
    if (closed) return;
    if(metadataOpeningPaused(win)){schedule(50);return;}
    const [key, job] = jobs.entries().next().value || [];
    if (!key) return;
    jobs.delete(key);
    if (job.isCurrent()) {
      activeJob=job;
      // Another consumer may already have read this message while queued.
      const found=lookup(job.header,key),text=found?found.text:localMessagePreview(job.header,job.settings);
      if(!found){
        if(cache.size>=300)cache.delete(cache.keys().next().value);
        cache.set(key,{text,stamp:stamp(job.header),flags:job.header.flags,retryAt:Date.now()+30000,expiresAt:Date.now()+300000});
      }
      if(!text && job.fetchMissing && win.navigator?.onLine!==false && !found?.fetched){
        cache.get(key).fetched=true;
        fetching=true;
        let finished=false;
        const finish=()=>{
          if(finished || closed)return;
          if(metadataOpeningPaused(win)){timer=win.setTimeout(()=>{timer=null;finish();},50);return;}
          finished=true;clearFetchGuard();fetching=false;
          // Some folders populate only the local store, not the preview property.
          if(!closed){
            const entry=cache.get(key);
            if(entry)entry.text=localMessagePreview(job.header,job.settings);
            if(entry && !entry.text && runMimeFallback(key,job,entry))return;
            // Queue with this callback: refreshing the row below cannot repaint it later.
            if(entry?.text)queueHtml(key,job);
          }
          if(!closed && job.isCurrent())job.ready();
          schedule();
        };
        if(fetchMessagePreview(job.header,finish)){
          if(!finished)armFetchGuard(()=>{
            finished=true;
            const entry=cache.get(key);
            if(entry && !entry.text)runMimeFallback(key,job,entry);
          });
          return;
        }
        finished=true;clearFetchGuard();fetching=false;
      }
      if(!text && !found?.fetched){
        const entry=cache.get(key);
        if(entry){
          entry.fetched=true;
          if(runMimeFallback(key,job,entry))return;
        }
      }
      if(text)queueHtml(key,job);
      if (!closed && job.isCurrent()) job.ready();
    }
    schedule();
  }
  return {
    get(header, isCurrent, ready, fetchMissing=false,settings=null) {
      if (closed) return '';
      const key = header.folder?.URI && header.messageKey !== undefined
        ? header.folder.URI+'#'+header.messageKey+((settings?.enabled || settings?.smartCrop===false)?JSON.stringify(settings):'') : null;
      const html = key && !mailIsReadAsPlainText() && htmlEntry(header,key);
      if (html?.text || html?.empty) return html.text;
      const native = settings?.enabled && settings.lines>0?'':cachedMessagePreview(header,settings);
      if (native && !isTruncatedNativePreview(header,native,settings)) {
        if (key) queueHtml(key,{header,settings,isCurrent,ready});
        return native;
      }
      if (!key) return '';
      // fillRow invalidates its old callback even when the same body is still loading.
      if(fetching && activeJob?.key===key && activeJob.stamp===stamp(header) && !activeJob.isCurrent()){
        activeJob.isCurrent=isCurrent;activeJob.ready=ready;
        return '';
      }
      const found=lookup(header,key);
      if(found?.text)queueHtml(key,{header,settings,isCurrent,ready});
      if(found && (found.text || !fetchMissing || found.fetched))return found.text;
      // Keep the queue bounded when scrolling through many virtual rows.
      if (jobs.size >= 100 && !jobs.has(key)) jobs.delete(jobs.keys().next().value);
      jobs.set(key,{key,stamp:stamp(header),header,isCurrent,ready,fetchMissing,settings}); schedule();
      return '';
    },
    close() {
      if(closed)return;closed = true;
      clearFetchGuard();
      if (timer !== null) win.clearTimeout(timer);
      timer = null; activeJob=null; jobs.clear();
      if(htmlTimer!==null)win.clearTimeout(htmlTimer);
      for(const retry of htmlRetries.values())win.clearTimeout(retry.timer);
      htmlRetries.clear();htmlTimer=null;htmlBusy=null;htmlJobs.clear();
      if(--shared.users===0){cache.clear();htmlCache.clear();sharedPreviewCaches.delete(win);}
    }
  };
}

function inboxRowIsConversation(view,index) {
  return !(view.getLevel?.(index)>0 || (view.isContainer?.(index) && view.isContainerOpen?.(index)));
}

function runRowAction(win, row, name, expected, reader=null) {
  if (!row || row.index < 0 || (row.dataset.properties || '').split(' ').includes('dummy')) return;
  let header;
  try { header = win.gDBView?.getMsgHdrAt(row.index); } catch (_) { return; }
  if (!header || (expected && (header.messageKey !== expected.key || header.folder?.URI !== expected.folderURI))) return;
  // Replace any earlier multi-selection. A collapsed row retains Thunderbird's
  // native conversation scope; unrelated selected rows are never included.
  const tree=win.document.getElementById('threadTree');
  tree._gmSmartActionPending=false;
  tree.setAttribute?.('data-gm-smart-action-done','');
  try {
    if(name==='cmd_markAsRead' && inboxRowIsConversation(win.gDBView,row.index)){
      // Native selection may contain only the already-read root. Use the same
      // native children and folded roots that contributed to the snippet.
      const messages=[header,...nativeThreadMessages(win.gDBView,row.index),...(expected?.related || [])];
      if(messages.length>1){
        runConversationContextAction(win,name,messages);
        return;
      }
    }
    tree.selectedIndex = row.index;
    const drafts=name==='cmd_deleteMessage' && typeof gmDiscardDrafts==='function' ? Array.from(win.gDBView?.getSelectedMsgHdrs?.() || []) : null;
    const discarded=!!drafts && gmDiscardDrafts(win,drafts);
    if (!discarded && win.commandController.isCommandEnabled(name)) {
      if(name==='cmd_archive' && typeof archiveInboxSelection==='function' &&
         archiveInboxSelection(win,[header],null,header))return;
      const dispatch=()=>win.commandController.doCommand(name);
      if(typeof runWithMailFeedback==='function')runWithMailFeedback(win,name,Array.from(win.gDBView.getSelectedMsgHdrs?.() || [header]),dispatch);
      else dispatch();
    }
  } finally {
    tree._gmSmartActionPending=true;
    if(reader)reader.selectIndices([]);
    else {tree.selectedIndices=[];win.threadPaneHeader?.updateSelectedCount();}
  }
}

function visibleInboxIndices(tree,view) {
  const viewport=tree.getBoundingClientRect(),heading=tree.querySelector('thead')?.getBoundingClientRect().height || 0;
  const indices=[];
  for(const row of tree.querySelectorAll('tr.table-layout, tr.card-layout')) {
    const rect=row.getBoundingClientRect();
    if(row.index>=0 && rect.bottom>viewport.top+heading && rect.top<viewport.bottom &&
      !((view?.getFlagsAt(row.index) || 0)&0x20000000))indices.push(row.index);
  }
  return indices;
}
function inboxSelectionMatches(header,mode) {
  if(mode==='all')return true;
  if(mode==='none')return false;
  if(mode==='read')return !!header.isRead;
  if(mode==='unread')return !header.isRead;
  if(mode==='starred')return !!header.isFlagged;
  if(mode==='unstarred')return !header.isFlagged;
  return false;
}
function selectInboxMode(win,reader,mode) {
  const tree=win.document.getElementById('threadTree'),view=win.gDBView;
  if(!tree || !view)return;
  tree._gmSmartActionPending=false;
  const apply=indices=>{if(reader)reader.selectIndices(indices);else tree.selectedIndices=indices;};
  if(mode==='none'){apply([]);return;}
  if(tree.hasAttribute('data-gm-paginated')){
    tree.dispatchEvent(new win.CustomEvent('gm-select-page',{detail:{mode}}));return;
  }
  // Native commands already own select-all and starred selection, including
  // collapsed threads. Synchronize our toolbar with their resulting selection.
  const command=mode==='all'?'cmd_selectAll':mode==='starred'?'cmd_selectFlagged':null;
  if(command && win.commandController?.isCommandEnabled(command)){
    win.commandController.doCommand(command);
    apply(Array.from(tree.selectedIndices || []));return;
  }
  // Thunderbird exposes no equivalent select-read/unread/unstarred commands.
  // Read its current view and message flags, without changing any filters.
  const indices=[];
  for(let index=0;index<view.rowCount;index++){
    try{
      if(!(view.getFlagsAt(index)&0x20000000) && inboxSelectionMatches(view.getMsgHdrAt(index),mode))indices.push(index);
    }catch(_){ /* A changing view can briefly contain an unavailable row. */ }
  }
  apply(indices);
}
// Recycled row images and native ancestor styles must not retain a checkmark
// after the actual selection has been cleared by a message action.
function syncInboxRowCheckbox(row,selected){
  const checkbox=row.querySelector('.tree-view-row-select-checkbox');
  if(!checkbox?.setAttribute)return;
  const isSelected=typeof selected==='function'?selected(row.index):selected.has(row.index);
  const value=String(!(row.dataset.properties||'').split(' ').includes('dummy')&&!!isSelected);
  if(checkbox.getAttribute?.('data-gm-selection-checked')!==value)checkbox.setAttribute('data-gm-selection-checked',value);
}
// Rows are redrawn while scrolling. Ask the native selection about one row
// instead of copying every selected index (all rows after Select all).
function inboxRowSelection(view,tree){
  const selection=view?.selection;
  if(typeof selection?.isSelected==='function')return index=>{try{return selection.isSelected(index);}catch(_){return false;}};
  return new Set(tree?.selectedIndices || []);
}

function inboxSelectionState(view,selectedIndices,range=null){
  const selected=new Set(selectedIndices || []);let total=0,count=0;
  const start=range?.rowStart ?? 0,end=range?.rowEnd ?? view?.rowCount ?? 0;
  for(let index=start;index<end;index++){
    try{if(view.getFlagsAt(index)&0x20000000)continue;}catch(_){continue;}
    total++;if(selected.has(index))count++;
  }
  return {checked:total>0 && count===total,indeterminate:count>0 && count<total};
}
// The toolbar checkbox follows every selection change, including each arrow
// key. Without group headers every row is selectable, so the native selection
// count answers in constant time. Pages and grouped views keep the exact scan:
// a page is bounded, and group headers must not count as messages.
function inboxSelectionSummary(view,tree,range=null,grouped=false){
  const selection=view?.selection;
  if(range || grouped || !selection || !Number.isFinite(selection.count) || !Number.isFinite(view.rowCount))
    return inboxSelectionState(view,tree?.selectedIndices,range);
  const total=view.rowCount,count=Math.min(selection.count,total);
  return {checked:total>0 && count===total,indeterminate:count>0 && count<total};
}
// Refreshes can reuse an already-running IMAP URL, which does not necessarily
// call a newly supplied URL listener. FolderLoaded is the native completion
// signal for that path. Never overlap two updates of the same folder.
function refreshInboxFolder(main,folder,done,services=typeof MailServices==='undefined'?null:MailServices) {
  let closed=false,active=null;
  const session=services?.mailSession || main.MailServices?.mailSession;
  const interfaces=typeof Ci==='undefined'?null:Ci;
  const flags=interfaces?.nsMsgFolderFlags || {Inbox:0x1000};
  const jobs=[];
  function close(){if(closed)return;closed=true;active?.();active=null;jobs.length=0;}
  function finish(error){if(closed)return;close();done(error);}
  function next(){
    if(closed)return;
    const job=jobs.shift();if(!job){finish();return;}
    let stopped=false,registered=false;
    function release(){
      if(stopped)return;stopped=true;
      if(registered)session.RemoveFolderListener(folderListener);
    }
    function stop(error){
      if(stopped || closed)return;release();active=null;
      if(error)finish(error);else next();
    }
    const folderListener={onFolderEvent(updated,event){
      if(event==='FolderLoaded' && (updated===job.folder || (updated?.URI && updated.URI===job.folder.URI)))stop();
    }};
    const errors=typeof main.TransportErrorUrlListener==='function'?new main.TransportErrorUrlListener():null;
    const listener={OnStartRunningUrl(){},OnStopRunningUrl(url,status){
      if(stopped || closed)return;
      try{errors?.OnStopRunningUrl?.(url,status);}
      finally{stop(status?new Error(gmText("Could not refresh mail.")):undefined);}
    }};
    active=release;
    try{
      if(session && interfaces?.nsIFolderListener?.event!==undefined){
        session.AddFolderListener(folderListener,interfaces.nsIFolderListener.event);registered=true;
      }
      job.start(listener);
    }catch(error){stop(error);}
  }
  try{
    const offline=main.MailOfflineMgr;
    if(offline && !offline.isOnline() && !offline.getNewMail()){finish();return {close};}
    folder ||= main.GetDefaultAccountRootFolder?.();
    if(!folder){finish();return {close};}
    let target=folder,server=folder.server;
    if(server?.type==='none' && !server.isDeferredTo){target=main.GetDefaultAccountRootFolder?.();server=target?.server;}
    // IMAP's getNewMessages checks Inbox even when Sent/Archive was selected.
    // Supply the listener on Inbox, not on the unrelated selected folder.
    if(server?.type==='imap')target=server.rootMsgFolder?.getFolderWithFlags(flags.Inbox) || server.rootFolder || target;
    const targets=target?.isServer && server?.type==='nntp'?Array.from(server.rootFolder.subFolders):target?[target]:[];
    for(const item of targets)jobs.push({folder:item,start(listener){
      if(server.type==='nntp' && target.isServer)item.getNewMessages(main.msgWindow,listener);
      else{item.biffState=1;item.clearNewMessages();server.getNewMessages(item,main.msgWindow,listener);}
    }});
    // Download already updates Inbox. Only refresh a different selected folder,
    // and do so after the download, so listeners cannot overwrite each other.
    if(!folder.isServer && !targets.some(item=>item===folder || (item.URI && item.URI===folder.URI))){
      if(typeof folder.updateFolderWithListener==='function')jobs.push({folder,start:listener=>folder.updateFolderWithListener(main.msgWindow,listener)});
      else folder.updateFolder?.(main.msgWindow);
    }
    next();
  }catch(error){finish(error);}
  return {close};
}

function installInboxIdleActions(win,reader=null) {
  const doc=win.document,header=doc.getElementById('threadPaneHeaderBar');
  const host=header?.querySelector?.('.list-header-bar-container-start');
  if(!host)return {close(){}};
  let closed=false,selectionFrame=null,refreshTimer=null,refreshing=false,refreshJob=null;
  const loading=doc.createElement('div');loading.className='gm-inbox-refresh-notice';loading.hidden=true;
  loading.setAttribute('role','status');loading.setAttribute('aria-live','polite');
  gmBindValue(loading,'textContent',()=>gmText("Loading…"));doc.documentElement.append(loading);
  const bar=doc.createElement('div');bar.className='gm-inbox-idle-actions';bar.setAttribute('role','toolbar');gmBindAttribute(bar, 'aria-label', () => gmText("Message list actions"));
  const select=doc.createElement('input');select.type='checkbox';gmBindValue(select, "title", () => gmText("Select all messages on this page"));gmBindAttribute(select,'aria-label',()=>select.title);
  function syncSelection(){
    if(closed)return;
    const tree=doc.getElementById('threadTree');
    const range=tree?.hasAttribute('data-gm-paginated')?tree._gmPageSelectionBounds?.():null;
    const state=inboxSelectionSummary(win.gDBView,tree,range,!!win.gViewWrapper?.showGroupedBySort);
    select.checked=state.checked;select.indeterminate=state.indeterminate;
  }
  select.addEventListener('change',()=>{
    const tree=doc.getElementById('threadTree');
    if(tree)tree._gmSmartActionPending=false;
    // The browser clears indeterminate before change fires. Read the native
    // selection instead: both a partial and a full selection toggle to none.
    const range=tree?.hasAttribute('data-gm-paginated')?tree._gmPageSelectionBounds?.():null;
    const previous=inboxSelectionSummary(win.gDBView,tree,range,!!win.gViewWrapper?.showGroupedBySort);
    if(previous.checked || previous.indeterminate){
      selectInboxMode(win,reader,'none');
    }else if(tree?.hasAttribute('data-gm-paginated')){
      // Native pagination owns page boundaries, including collapsed threads.
      const nativeSelect=doc.getElementById('selectColButton');
      if(!nativeSelect){select.checked=false;return;}
      nativeSelect.click();
    }else{
      selectInboxMode(win,reader,select.checked?'all':'none');
    }
    if(selectionFrame!==null)win.cancelAnimationFrame(selectionFrame);
    selectionFrame=win.requestAnimationFrame(()=>{
      selectionFrame=null;if(closed)return;
      const tree=doc.getElementById('threadTree');
      reader?.selectIndices(Array.from(tree?.selectedIndices || []));syncSelection();
    });
  });
  function button(label,path,handler){
    const node=doc.createElement('button');node.type='button';node.className='gm-inbox-action';gmBindAction(node,'title',label);gmBindAction(node,'aria-label',label,true);
    const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','20');svg.setAttribute('height','20');svg.setAttribute('aria-hidden','true');
    const shape=doc.createElementNS('http://www.w3.org/2000/svg','path');shape.setAttribute('d',path);shape.setAttribute('fill','none');shape.setAttribute('stroke','currentColor');shape.setAttribute('stroke-width','1.8');shape.setAttribute('stroke-linecap','round');svg.append(shape);node.append(svg);
    if(handler)node.addEventListener('click',handler);return node;
  }
  const refresh=button(gmText("Refresh"),'M20 7v5h-5 M19 12a7 7 0 1 0-1 5',()=>{
    if(closed || refreshing)return;
    if(refreshTimer!==null)win.clearTimeout(refreshTimer);
    refresh.removeAttribute('data-gm-refresh-feedback');
    // Restart the short pulse even when Refresh is clicked repeatedly.
    void refresh.offsetWidth;
    refresh.setAttribute('data-gm-refresh-feedback','true');loading.hidden=false;
    refreshTimer=win.setTimeout(()=>{refreshTimer=null;refresh.removeAttribute('data-gm-refresh-feedback');},300);
    refreshing=true;
    const finish = (error) => {
      refreshing = false;
      refreshJob = null;
      if (error && refreshTimer !== null) {
        win.clearTimeout(refreshTimer);
        refreshTimer = null;
        refresh.removeAttribute('data-gm-refresh-feedback');
      }
      if (!closed) {
        loading.hidden = true;
        gmBindValue(refresh, 'title', () => error?.message || gmText('Refresh'));
      }
    };
    const main=win.browsingContext?.topChromeWindow;
    try{
      if(!main)throw new Error(gmText("Mail refresh is unavailable."));
      const job=refreshInboxFolder(main,win.gFolder,finish);
      if(refreshing)refreshJob=job;
    }catch(error){
      win.clearTimeout(refreshTimer);refreshTimer=null;finish();refresh.removeAttribute('data-gm-refresh-feedback');
      gmBindValue(refresh, "title", () => error.message || gmText("Could not refresh mail."));
    }
  });
  const cancelRefresh=()=>{refreshJob?.close();refreshJob=null;refreshing=false;loading.hidden=true;};
  win.addEventListener?.('folderURIChanged',cancelRefresh);
  const group=doc.createElement('div');group.className='gm-inbox-select-group';
  const dropdown=button('Select messages','M8 10l4 4 4-4');dropdown.className='gm-inbox-select-dropdown';
  dropdown.setAttribute('aria-haspopup','menu');dropdown.setAttribute('aria-expanded','false');
  const popup=doc.createXULElement('panel');popup.className='gm-inbox-selection-popup';
  popup.setAttribute('noautofocus','true');
  const menu=doc.createElement('div');menu.setAttribute('role','menu');menu.setAttribute('aria-label','Select messages');
  function choose(mode){
    popup.hidePopup();
    if(!closed){selectInboxMode(win,reader,mode);syncSelection();}
  }
  for(const [label,mode] of [['All','all'],['None','none'],['Read','read'],['Unread','unread'],['Starred','starred'],['Unstarred','unstarred']]){
    const item=doc.createElement('button');item.type='button';item.textContent=label;item.setAttribute('role','menuitem');
    item.addEventListener('click',()=>choose(mode));menu.append(item);
  }
  popup.append(menu);doc.documentElement.append(popup);
  dropdown.addEventListener('click',()=>popup.openPopup(group,'after_start',0,0,false,false));
  popup.addEventListener('popupshown',()=>{dropdown.setAttribute('aria-expanded','true');menu.children[0]?.focus();});
  popup.addEventListener('popuphidden',()=>{dropdown.setAttribute('aria-expanded','false');dropdown.focus();});
  menu.addEventListener('keydown',event=>{
    const items=[...menu.children],index=items.indexOf(doc.activeElement);
    if(event.key==='Escape'){event.preventDefault();popup.hidePopup();}
    if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
      event.preventDefault();
      const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
      items[next].focus();
    }
  });
  group.append(select,dropdown);
  const more=button(gmText("More options (not available yet)"),'M12 5v.01 M12 12v.01 M12 19v.01');more.disabled=true;
  bar.append(group,refresh,more);host.prepend(bar);
  reader?.setSelectionControl?.(group,bar);
  const labelBack=button('Back to previous message list','M14 5l-7 7 7 7',()=>returnFromNativeLabelView(win));
  labelBack.className+=' gm-label-back';labelBack.hidden=!win._gmLabelHistory?.length;bar.append(labelBack);
  const syncLabelBack=()=>{labelBack.hidden=!win._gmLabelHistory?.length;};
  win.addEventListener?.('gm-label-navigation',syncLabelBack);

  const style=doc.createElement('style');style.textContent=`
    .gm-inbox-action[hidden]{display:none!important;}
    .gm-label-back{order:-1;}
    #threadPaneFolderName,#threadPaneFolderCountContainer{display:none!important}
    #threadPaneHeaderBar{box-sizing:border-box!important;block-size:44px!important;min-block-size:44px!important;max-block-size:44px!important;padding:3px 5px!important;padding-inline-start:0!important;margin-block:0!important;align-items:center!important;}
    #threadPaneHeaderBar > .list-header-bar-container-start{padding:0!important;margin-block:0!important;min-block-size:0!important;block-size:36px;align-items:center;}
    .gm-inbox-idle-actions{display:flex;align-items:center;gap:8px;min-height:36px;flex:0 0 auto;overflow:visible;}
    .gm-inbox-select-group{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;block-size:36px;flex:0 0 auto;margin:0;padding:0 6px;border-radius:6px;gap:2px;}
    .gm-inbox-select-group{background:transparent!important;}
    .gm-inbox-select-group{padding-inline-start:calc(6px + var(--gm-selection-gutter, 0px));}
    #threadPane > .gm-reading-toolbar:has(> .gm-inbox-select-group){padding-inline-start:0!important;}
    .gm-inbox-select-group input{appearance:none!important;box-sizing:border-box;border:2px solid currentColor!important;background:transparent!important;inline-size:16px!important;block-size:16px!important;min-inline-size:16px!important;flex:0 0 16px;padding:0!important;margin:0!important;accent-color:#1a73e8;cursor:pointer;border-radius:2px!important;}
    /* All three states keep the same square shape, independent of OS accent. */
    .gm-inbox-select-group input:checked{appearance:none!important;background:transparent url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2016%2016%22%3E%3Cpath%20d%3D%22m3%208%203%203%207-7%22%20fill%3D%22none%22%20stroke%3D%22%23444746%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%2F%3E%3C%2Fsvg%3E") center/14px 14px no-repeat!important;}
    .gm-inbox-select-group input:indeterminate{appearance:none!important;background:linear-gradient(currentColor,currentColor) center/8px 2px no-repeat!important;}
    @media(prefers-color-scheme:dark){.gm-inbox-select-group input:checked{background-image:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2016%2016%22%3E%3Cpath%20d%3D%22m3%208%203%203%207-7%22%20fill%3D%22none%22%20stroke%3D%22%23e3e3e3%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%2F%3E%3C%2Fsvg%3E")!important;}}
    .gm-inbox-select-dropdown{display:inline-flex;align-items:center;justify-content:center;appearance:none;inline-size:22px;block-size:24px;min-inline-size:0;min-block-size:0;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;box-shadow:none!important;background:transparent!important;color:inherit;cursor:pointer;}
    .gm-inbox-select-dropdown:is(:hover,:focus-visible){background:var(--treeitem-background-hover,#e9eef6)!important;border-radius:4px!important;}
    .gm-inbox-select-group input:focus-visible{outline:2px solid Highlight;outline-offset:3px;}
    .gm-inbox-select-dropdown svg{width:16px;height:16px;}
    .gm-inbox-selection-popup{--panel-padding:0;--panel-border-radius:4px;}
    .gm-inbox-selection-popup [role=menu]{padding:8px 0;min-width:160px;background:var(--layout-background-0,#fff);color:var(--layout-color-0,#202124);}
    .gm-inbox-selection-popup [role=menuitem]{display:block;width:100%;padding:8px 24px;border:0;border-radius:0;text-align:start;font:inherit;background:transparent;color:inherit;cursor:pointer;}
    .gm-inbox-selection-popup [role=menuitem]:is(:hover,:focus-visible){background:var(--treeitem-background-hover,#e9eef6);outline:none;}

    .gm-inbox-action{appearance:none;box-sizing:border-box;display:inline-flex;flex:0 0 36px;align-items:center;justify-content:center;inline-size:36px;min-inline-size:36px;max-inline-size:36px;block-size:36px;min-block-size:36px;max-block-size:36px;margin:0;padding:8px;border:0;border-radius:50%;background:transparent;color:inherit;cursor:pointer}
    .gm-inbox-action:hover:enabled{background:var(--treeitem-background-hover,#e9eef6)}

    :is(.gm-inbox-action) { position:relative; isolation:isolate; background:transparent !important; }
    :is(.gm-inbox-action):is(:hover,:focus-visible) { background:transparent !important; }
    :is(.gm-inbox-action)::before {
      content:''; position:absolute; inset:0; border-radius:inherit; z-index:-1;
      pointer-events:none; background:light-dark(#20212414,#ffffff20); opacity:0; transform:scale(.65);
    }
    :is(.gm-inbox-action):is(:hover,:focus-visible):not(:disabled):is(:hover,:focus-visible) { background:transparent !important; }
    :is(.gm-inbox-action):is(:hover,:focus-visible):not(:disabled)::before { opacity:1; transform:scale(1); }
    @media (prefers-reduced-motion:no-preference) {
      :is(.gm-inbox-action):is(:hover,:focus-visible) { background:transparent !important; }
    :is(.gm-inbox-action)::before { transition:transform 180ms cubic-bezier(.2,0,0,1), opacity 120ms ease-out; }
    }
    .gm-inbox-refresh-notice{position:fixed;inset-block-start:0;inset-inline-start:50%;transform:translateX(-50%);z-index:2147483647;padding:3px 10px;border:1px solid #e6c873;border-radius:0 0 2px 2px;background:#fff1c2;color:#202124;box-shadow:0 1px 4px #0003;font:500 12px/1.4 var(--gm-ui-font, system-ui,sans-serif);pointer-events:none;}
    .gm-inbox-refresh-notice[hidden]{display:none!important;}
    @keyframes gm-refresh-collapse{from{opacity:1;transform:scale(1);}to{opacity:0;transform:scale(0);}}
    @media(prefers-reduced-motion:no-preference){
      .gm-inbox-action[data-gm-refresh-feedback]::before{animation:gm-refresh-collapse 280ms ease-out forwards;}
    }
    @media(prefers-reduced-motion:reduce){
      .gm-inbox-action[data-gm-refresh-feedback]::before{opacity:0!important;}
    }
    .gm-inbox-action:disabled{opacity:.5;cursor:default}
    .gm-inbox-action:focus-visible{outline:2px solid #1a73e8;outline-offset:-2px}
  `;doc.head.append(style);
  const alignmentTree=doc.getElementById('threadTree');
  function alignCheckbox(){
    const rowCheckbox=alignmentTree?.querySelector?.('tr.table-layout .tree-view-row-select img, tr.card-layout .tree-view-row-select img');
    if(group.parentNode!==bar || !rowCheckbox || !select.getBoundingClientRect)return;
    const target=rowCheckbox.getBoundingClientRect(),current=select.getBoundingClientRect();
    if(!target.width || !current.width)return;
    const rtl=win.getComputedStyle(bar).direction==='rtl';
    const offset=parseFloat(bar.style.marginInlineStart)||0;
    const delta=(target.left+target.width/2)-(current.left+current.width/2);
    // Never use a negative offset: the rounded header clips the checkbox.
    const next=Math.max(0,offset+(rtl?-delta:delta));
    if(Math.abs(next-offset)>.5)bar.style.marginInlineStart=`${next}px`;
  }
  const alignmentObserver=win.ResizeObserver?new win.ResizeObserver(alignCheckbox):null;
  alignmentObserver?.observe(header);
  if(alignmentTree)alignmentObserver?.observe(alignmentTree);
  for(const name of ['select','viewchange','rowcountchange','gm-page-changed','gm-selection-cleared'])alignmentTree?.addEventListener?.(name,syncSelection);
  syncSelection();
  alignmentTree?.addEventListener?.('viewchange',alignCheckbox);
  alignmentTree?.addEventListener?.('rowcountchange',alignCheckbox);
  alignCheckbox();
  return {
    close() {
      closed = true;
      cancelRefresh();
      win.removeEventListener?.('folderURIChanged', cancelRefresh);
      if (refreshTimer !== null) win.clearTimeout(refreshTimer);
      loading.remove();
      win.removeEventListener?.('gm-label-navigation', syncLabelBack);
      reader?.setSelectionControl?.(null);
      alignmentObserver?.disconnect();
      for (const name of [
        'select',
        'viewchange',
        'rowcountchange',
        'gm-page-changed',
        'gm-selection-cleared'
      ])
        alignmentTree?.removeEventListener?.(name, syncSelection);
      alignmentTree?.removeEventListener?.('viewchange', alignCheckbox);
      alignmentTree?.removeEventListener?.('rowcountchange', alignCheckbox);
      if (selectionFrame !== null) win.cancelAnimationFrame(selectionFrame);
      popup.hidePopup();
      popup.remove();
      bar.remove();
      style.remove();
    }
  };
}

function installComposeLabel(doc) {
  const button = doc.getElementById('folderPaneWriteMessage');
  if (!button?.getAttribute) return {close(){}};
  const attributes = ['data-l10n-id', 'data-l10n-args', 'aria-label'];
  const saved = attributes.map(name => [name, button.getAttribute(name)]);
  const text = button.textContent;
  button.removeAttribute('data-l10n-id');
  button.removeAttribute('data-l10n-args');
  gmBindValue(button, "textContent", () => gmText("Compose"));
  gmBindAttribute(button, 'aria-label', () => gmText("Compose a new message"));
  return {close() {
    button.textContent = text;
    for (const [name, value] of saved) {
      if (value === null) button.removeAttribute(name);
      else button.setAttribute(name, value);
    }
  }};
}

function installResponsiveColumns(win) {
  const tree = win.document.getElementById('threadTree');
  if (!tree || !win.ResizeObserver) return {close(){}};
  const saved = new Map();
  const preferred = new Map();
  const enabledSplitters = new Map();
  let dragWidths = null;
  let subjectDrag = null;
  let currentTable = null;
  let manualWidth = null;
  let closed = false, frame = null;
  function set(element, name, value) {
    if (!saved.has(element)) saved.set(element,new Map());
    const properties = saved.get(element);
    if (!properties.has(name)) properties.set(name,[element.style.getPropertyValue(name),element.style.getPropertyPriority(name)]);
    if(element.style.getPropertyValue(name)!==value || element.style.getPropertyPriority(name)!=='important')
      element.style.setProperty(name,value,'important');
  }
  function restore() {
    for (const [element,properties] of saved) for (const [name,[value,priority]] of properties) {
      if (value) element.style.setProperty(name,value,priority); else element.style.removeProperty(name);
    }
    saved.clear();
    const last = [...(currentTable?.querySelectorAll('thead th') || [])].filter(item =>
      !item.hidden && item.dataset.type !== 'icon' &&
      currentTable.columns?.find(column => column.id === item.id)?.resizable !== false).at(-1);
    for (const [header,wasResizable] of enabledSplitters) {
      delete header.dataset.gmLastResizable;
      // Native layout enables this column itself if it is no longer last.
      if (header === last && !wasResizable) header.resizable = false;
    }
    enabledSplitters.clear();
  }
  function fit() {
    frame = null;
    if (closed || manualWidth === tree.clientWidth) return;
    manualWidth = null;
    const table = tree.table;
    const width = tree.clientWidth;
    if (!table || width <= 0) return;
    if (table !== currentTable) {restore();preferred.clear();currentTable=table;}
    const headers = [...table.querySelectorAll('thead th')].filter(header =>
      !header.hidden && win.getComputedStyle(header).display !== 'none');
    const lastResizable = headers.filter(header => header.dataset.type !== 'icon' &&
      table.columns?.find(column => column.id === header.id)?.resizable !== false).at(-1);
    for (const header of enabledSplitters.keys()) if (header !== lastResizable) {
      delete header.dataset.gmLastResizable;
      enabledSplitters.delete(header);
    }
    if (lastResizable && typeof lastResizable.resizable === 'boolean') {
      if (!enabledSplitters.has(lastResizable)) enabledSplitters.set(lastResizable,lastResizable.resizable);
      if(lastResizable.dataset.gmLastResizable!=='true')lastResizable.dataset.gmLastResizable = 'true';
      if (!lastResizable.resizable) lastResizable.resizable = true;
    }
    for (const header of headers) {
      const nativeWidth=header.style.getPropertyValue(`--${header.id}Splitter-width`).trim();
      const value=parseFloat(nativeWidth)*(nativeWidth.endsWith('%')?width/100:1);
      if(Number.isFinite(value) && value>0){
        preferred.set(header.id,value);
        const properties=saved.get(header);
        if(properties?.has(`--${header.id}Splitter-width`))properties.set(`--${header.id}Splitter-width`,[nativeWidth,'']);
      }
    }
    const subject = headers.find(header=>header.id==='subjectCol');
    const date = headers.find(header=>header.id==='dateCol');
    if (!subject || !date) return;
    const icons = headers.filter(header=>header.dataset.type==='icon');
    const fixed = icons.reduce((sum,header)=>sum+header.getBoundingClientRect().width,0);
    const others = headers.filter(header=>header!==subject && header!==date && !icons.includes(header));
    const available = Math.max(0,width-fixed-4);
    const desiredDate = preferred.get('dateCol') ?? Math.max(88,8*(parseFloat(win.getComputedStyle(tree).fontSize)||14));
    const dateWidth = Math.min(desiredDate,Math.max(0,available-Math.min(100,available*.4)));
    const space = Math.max(0,width-fixed-dateWidth-4);
    const desired = others.map(header => preferred.get(header.id) ?? Math.min(180,width*.18));
    const total = desired.reduce((sum,value)=>sum+value,0);
    const budget = Math.max(0,space-Math.min(100,space));
    const ratio = total > budget ? budget/total : 1;
    const widths = desired.map(value=>value*ratio);
    const subjectWidth = Math.max(0,space-widths.reduce((sum,value)=>sum+value,0));
    for (const [header,pixels] of [[date,dateWidth],[subject,subjectWidth],...others.map((header,index)=>[header,widths[index]])]) {
      set(header,'width',`${pixels}px`); set(header,'inline-size',`${pixels}px`);
      set(header,'min-inline-size','0');
    }
    set(table,'width',`${width}px`); set(table,'inline-size',`${width}px`);
    set(table,'max-inline-size',`${width}px`); set(table,'min-inline-size','0');
    set(table,'flex',`0 1 ${width}px`);
  }
  function schedule() { if (!closed && frame === null) frame=win.requestAnimationFrame(fit); }
  function manualResize(event) {
    const splitter = event.target.closest?.('hr[is="pane-splitter"]');
    if (!splitter) return;
    // Hand the native splitter the CURRENT geometry, never the old wide layout.
    manualWidth = tree.clientWidth;
    if (frame !== null) { win.cancelAnimationFrame(frame); frame = null; }
    const headers = [...(tree.table?.querySelectorAll('thead th') || [])].filter(header =>
      !header.hidden && header.dataset.type !== 'icon' && win.getComputedStyle(header).display !== 'none');
    const widths = headers.map(header=>header.getBoundingClientRect().width);
    dragWidths = new Map(headers.map((header,index)=>[header.id,widths[index]]));
    subjectDrag = splitter.resizeElement?.id === 'subjectCol' && Number.isFinite(event.clientX) ?
      {x:event.clientX,date:headers.find(header=>header.id==='dateCol'),rtl:win.getComputedStyle(tree).direction==='rtl'} : null;
    headers.forEach((header,index) => {
      const variable = `--${header.id}Splitter-width`;
      set(header,variable,`${widths[index]}px`);
      set(header,'width',`var(${variable})`);
      set(header,'inline-size',`var(${variable})`);
    });
  }
  function resizingSubject(event) {
    if (!subjectDrag?.date || !dragWidths) return;
    const delta = (event.clientX-subjectDrag.x)*(subjectDrag.rtl?-1:1);
    // Balance while dragging: a fixed-width HTML table would otherwise give
    // the freed space straight back to Subject before the native splitter reads it.
    const width = Math.max(48,Math.min(dragWidths.get('dateCol')+dragWidths.get('subjectCol')-100,
      dragWidths.get('dateCol')-delta));
    subjectDrag.date.style.setProperty('--dateColSplitter-width',`${width}px`);
    subjectDrag.width = width;
  }
  function finishResize() {
    if (manualWidth === null) return;
    if (Number.isFinite(subjectDrag?.width) && Math.abs(subjectDrag.width-dragWidths.get('dateCol')) >= 1) {
      tree.table?.setColumnsWidths?.('messenger',{detail:{column:'dateCol',splitter:{width:subjectDrag.width}}});
    }
    manualWidth = null;
    subjectDrag = null;
    schedule();
  }
  function resizedColumn(event) {
    const {column,splitter} = event.detail || {};
    // Subject fills the remaining space. Its native divider must redistribute
    // that space to Date rather than have the next fit undo the user's drag.
    if (column === 'subjectCol' && Number.isFinite(splitter?.width) && dragWidths?.has('dateCol')) {
      const date = [...(tree.table?.querySelectorAll('thead th') || [])].find(item=>item.id==='dateCol');
      const width = Math.max(48,dragWidths.get('dateCol')+dragWidths.get('subjectCol')-splitter.width);
      if (date) {
        date.style.setProperty('--dateColSplitter-width',`${width}px`);
        tree.table.setColumnsWidths?.('messenger',{detail:{column:'dateCol',splitter:{width}}});
      }
    }
    if (column && Number.isFinite(splitter?.width) && splitter.width > 0) {
      preferred.set(column,splitter.width);
      const header = [...(tree.table?.querySelectorAll('thead th') || [])].find(item=>item.id===column);
      const properties = saved.get(header);
      if (properties) {
        // Keep the native choice when removing our temporary sizing styles.
        properties.set(`--${column}Splitter-width`,[`${splitter.width}px`,'']);
        properties.set('width',[`var(--${column}Splitter-width)`,'']);
      }
    }
    // Refit after the native drag finishes, including a drag of the last
    // column: its preferred width must not push the table beyond the pane.
    manualWidth = null;
    dragWidths = null;
    subjectDrag = null;
    schedule();
  }
  tree.addEventListener('pointerdown',manualResize,true);
  tree.addEventListener('column-resized',resizedColumn);
  win.addEventListener?.('mousemove',resizingSubject,true);
  win.addEventListener?.('mouseup',finishResize);
  const resize = new win.ResizeObserver(schedule); resize.observe(tree);
  const changes = new win.MutationObserver(records=>{
    // Row text, previews and recycled cells do not change the column layout.
    if(records.some(record=>record.target===tree || record.target===tree.table ||
      record.target.closest?.('thead')))schedule();
  });
  changes.observe(tree,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','data-resizable','style']});
  tree.addEventListener('viewchange',schedule);
  schedule();
  return {close(){closed=true;resize.disconnect();changes.disconnect();if(frame!==null)win.cancelAnimationFrame(frame);
    win.removeEventListener?.('mousemove',resizingSubject,true);win.removeEventListener?.('mouseup',finishResize);
    tree.removeEventListener('pointerdown',manualResize,true);tree.removeEventListener('column-resized',resizedColumn);
    tree.removeEventListener('viewchange',schedule);restore();}};
}

// Native folders remember independent column layouts, including different
// defaults for outgoing folders. Normalize the active list before templates
// are built; never walk accounts or persist changes into folder databases.
function installUniformColumns(win) {
  const pane=win.threadPane,original=pane?.updateColumns,restore=pane?.restoreColumnsState;
  if(typeof original!=='function')return {close(){}};
  const saved=new WeakMap();
  const order=['selectCol','flaggedCol','senderCol','subjectCol','attachmentCol','dateCol'];
  const snapshot=columns=>columns.map(column=>({column,hidden:column.hidden,ordinal:column.ordinal}));
  function restoreColumnsState(...args){
    const result=restore.apply(this,args);
    if(Array.isArray(pane.columns))saved.set(pane.columns,snapshot(pane.columns));
    return result;
  }
  function update(...args){
    const columns=pane.columns;
    if(!Array.isArray(columns))return original.apply(this,args);
    if(!saved.has(columns))saved.set(columns,snapshot(columns));
    const before=columns.map(column=>[column.id,column.hidden]);
    for(const column of columns)column.hidden=!order.includes(column.id);
    columns.sort((a,b)=>(order.includes(a.id)?order.indexOf(a.id):order.length)-(order.includes(b.id)?order.indexOf(b.id):order.length));
    columns.forEach((column,index)=>{column.ordinal=index+1});
    const changed=columns.some((column,index)=>column.id!==before[index][0] || column.hidden!==before[index][1]);
    return original.call(this,changed?false:args[0],...args.slice(1));
  }
  if(typeof restore==='function')pane.restoreColumnsState=restoreColumnsState;
  pane.updateColumns=update;update.call(pane);win.document.getElementById('threadTree')?.reset?.();
  return {close(){
    if(pane.updateColumns!==update)return;
    pane.updateColumns=original;
    if(pane.restoreColumnsState===restoreColumnsState)pane.restoreColumnsState=restore;
    const previous=saved.get(pane.columns);
    if(previous){pane.columns.splice(0,pane.columns.length,...previous.map(item=>item.column));for(const item of previous){item.column.hidden=item.hidden;item.column.ordinal=item.ordinal;}}
    // Reload the current folder's saved layout, including changes made by
    // native folder switches while this controller was active.
    if(win.gFolder && typeof restore==='function')restore.call(pane);
    original.call(pane);win.document.getElementById('threadTree')?.reset?.();
  }};
}

function installCompleteViewCopy(win) {
  const pane=win.threadPane, original=pane?._applyView;
  if(typeof original!=='function' || typeof pane._applyColumns!=='function')return {close(){}};
  function applyView(folder,useChildren=false){
    if(!win.gFolder || !folder)return;
    pane._applyColumns(folder,useChildren);
    return original.call(this,folder,useChildren);
  }
  pane._applyView=applyView;
  return {close(){if(pane._applyView===applyView)pane._applyView=original;}};
}

function installThreadToggles(win, enabled=false) {
  const tree=win.document.getElementById('threadTree');
  if(!tree?.expandRowAtIndex || !tree.collapseRowAtIndex)return {close(){}};
  const expand=tree.expandRowAtIndex;
  const controller=win.commandController,command=controller?.doCommand;
  function doCommand(name,...args){
    if(name!=='cmd_expandAllThreads' || allowed())return command.call(this,name,...args);
  }
  function allowed(){return enabled || win.gViewWrapper?.showGroupedBySort;}
  function expandRow(...args){return allowed()?expand.apply(this,args):0;}
  function setEnabled(value){
    enabled=value===true;
    tree.toggleAttribute('data-gm-hide-thread-arrows',!enabled);
    if(!allowed() && win.gViewWrapper?.showThreaded && win.gDBView){
      win.gViewWrapper._threadExpandAll=false;
      win.gDBView.doCommand(Ci.nsMsgViewCommandType.collapseAll);
    }
  }
  function keydown(event){
    if(!allowed() && ['ArrowRight','+','*'].includes(event.key) &&
        !event.target.closest?.('input, textarea, [contenteditable="true"]')){
      event.preventDefault();event.stopImmediatePropagation();
    }
  }
  tree.expandRowAtIndex=expandRow;
  if(command)controller.doCommand=doCommand;
  tree.addEventListener('keydown',keydown,true);
  setEnabled(enabled);
  function threadRow(event) {
    if(event.button!==0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)return null;
    const row=event.target.closest?.('.twisty')?.closest('tr.table-layout, tr.card-layout');
    return row && tree.contains(row) && !row.hasAttribute('data-gm-outside-page') ? row : null;
  }
  function click(event) {
    const row=threadRow(event),view=win.gDBView;
    if(!row || !view?.isContainer(row.index))return;
    // The native row-click handler ignores detail=0 (button activation) and
    // detail>1 (rapid clicks). Each arrow activation must toggle exactly once.
    event.preventDefault();event.stopImmediatePropagation();
    if(!allowed())return;
    if(view.isContainerOpen(row.index))tree.collapseRowAtIndex(row.index);
    else {
      const added=tree.expandRowAtIndex(row.index);
      tree.scrollExpandedRowIntoView?.(row.index,added);
    }
    tree.ensureCorrectFocus?.();
  }
  function doubleClick(event) {
    if(!threadRow(event))return;
    // Both click events have already toggled the thread. Do not let dblclick
    // open a message window or apply a second native thread operation.
    event.preventDefault();event.stopImmediatePropagation();
  }
  tree.addEventListener('click',click,true);
  tree.addEventListener('dblclick',doubleClick,true);
  return {setEnabled,close(){
    if(controller?.doCommand===doCommand)controller.doCommand=command;
    if(tree.expandRowAtIndex===expandRow)tree.expandRowAtIndex=expand;
    tree.removeAttribute?.('data-gm-hide-thread-arrows');
    tree.removeEventListener('keydown',keydown,true);
    tree.removeEventListener('click',click,true);
    tree.removeEventListener('dblclick',doubleClick,true);
  }};
}

function threadGuidePosition(view,index) {
  if(!view || !Number.isInteger(index) || index<0 || index>=view.rowCount)return null;
  try {
    if((view.getFlagsAt?.(index) || 0)&0x20000000)return null;
    const level=view.getLevel(index),next=index+1<view.rowCount?view.getLevel(index+1):0;
    if(level>0)return next>0?'middle':'end';
    if(view.isContainer(index) && view.isContainerOpen(index) && next>0)return 'start';
  }catch(_){/* A changing native view can briefly invalidate a virtual row. */}
  return null;
}

function installCollapsedThreadDefaults(win) {
  const listener=win.dbViewWrapperListener;
  if(!listener?.onCreatedView || !listener.onMessagesLoaded)return {close(){}};
  const created=listener.onCreatedView,loaded=listener.onMessagesLoaded;
  const completed=new WeakSet();
  function collapse() {
    const view=win.gDBView,wrapper=win.gViewWrapper;
    if(!view || !wrapper?.showThreaded || wrapper.showGroupedBySort)return;
    wrapper._threadExpandAll=false;
    view.doCommand(Ci.nsMsgViewCommandType.collapseAll);
  }
  function onCreatedView(...args) {
    if(win.gViewWrapper?.showThreaded && !win.gViewWrapper.showGroupedBySort)
      win.gViewWrapper._threadExpandAll=false;
    const result=created.apply(this,args);
    collapse();
    return result;
  }
  function onMessagesLoaded(all,...args) {
    const result=loaded.call(this,all,...args),view=win.gDBView;
    // Native search and selection restoration can re-expand threads during
    // loading. Apply the default once, then allow the user to expand freely.
    if(all && view && !completed.has(view)){completed.add(view);collapse();}
    return result;
  }
  listener.onCreatedView=onCreatedView;listener.onMessagesLoaded=onMessagesLoaded;
  collapse();
  if(win.gDBView && listener.allMessagesLoaded)completed.add(win.gDBView);
  return {close(){
    if(listener.onCreatedView===onCreatedView)listener.onCreatedView=created;
    if(listener.onMessagesLoaded===onMessagesLoaded)listener.onMessagesLoaded=loaded;
  }};
}

var gmToolbarBrands=new WeakMap();
function installFolderPaneToggle(win) {
  const doc=win.document,splitter=doc.getElementById('folderPaneSplitter');
  if(!splitter?.toggleCollapsed || !doc.body)return {close(){}};
  const body=doc.body,button=doc.createElement('button');
  button.type='button';button.className='gm-folder-pane-toggle';button.textContent='';
  button.setAttribute('aria-controls','folderPane');
  const spaces=win.top?.document?.getElementById('spacesToolbar');
  let animations=[],compact=false,toolbarEntry=null;
  function sync(){
    const expanded=!compact&&!splitter.isCollapsed;
    const label=expanded?gmText("Hide main menu"):gmText("Show main menu");
    button.setAttribute('aria-expanded',String(expanded));
    button.setAttribute('aria-label',label);button.title=label;
    body.toggleAttribute('data-gm-folder-pane-closed',!expanded);
    body.toggleAttribute('data-gm-spaces-visible',!!spaces&&!spaces.hidden);
    if(toolbarEntry?.activeDocument()===doc){toolbarEntry.menu.disabled=false;toolbarEntry.menu.setAttribute('aria-expanded',String(expanded));toolbarEntry.menu.setAttribute('aria-label',label);toolbarEntry.menu.title=label;}
  }
  function cancelAnimations(){
    for(const animation of animations)animation.cancel();
    animations=[];
  }
  function toggle(){
    // Read the currently painted positions before cancelling an interrupted
    // transition. Settle the native grid once; never relayout mail per frame.
    const targets=['threadPane','messagePane','accountCentral']
      .map(id=>doc.getElementById(id)).filter(node=>node?.getBoundingClientRect && node.animate);
    const readingToolbar=doc.querySelector?.('.gm-reading-toolbar');
    if(readingToolbar?.animate && !targets.some(node=>node.contains?.(readingToolbar)))targets.push(readingToolbar);
    const before=targets.map(node=>node.getBoundingClientRect());
    cancelAnimations();
    if(splitter.isCollapsed){splitter.toggleCollapsed();compact=false;}else compact=!compact;
    sync();
    if(win.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const after=targets.map(node=>node.getBoundingClientRect());
    for(let i=0;i<targets.length;i++){
      if(!before[i].width || !after[i].width)continue;
      const dx=before[i].left-after[i].left,dy=before[i].top-after[i].top;
      if(Math.abs(dx)<.5 && Math.abs(dy)<.5)continue;
      const animation=targets[i].animate([
        {transform:`translate(${dx}px, ${dy}px)`},{transform:'translate(0px, 0px)'}
      ],{duration:220,easing:'cubic-bezier(.2,0,0,1)'});
      animations.push(animation);
      animation.onfinish=()=>{animations=animations.filter(item=>item!==animation);};
    }
  }
  button.addEventListener('click',toggle);
  const observer=new win.MutationObserver(sync);
  observer.observe(doc.getElementById('folderPane'),{attributes:true,attributeFilter:['class']});
  if(spaces)observer.observe(spaces,{attributes:true,attributeFilter:['hidden']});
  const brand=doc.createElement('span');
  brand.className='gm-sidebar-brand';
  const logo=doc.createElement('img');logo.alt='';
  if(typeof GM_SIDEBAR_BRAND!=='undefined')logo.src=GM_SIDEBAR_BRAND;
  const wordmark=doc.createElement('span');wordmark.textContent='Thunder-G';
  brand.append(logo,wordmark);
  const toolbar=win.top?.document?.getElementById('unifiedToolbar');
  let releaseBrand=()=>{};
  if(toolbar){
    let entry=gmToolbarBrands.get(toolbar);
    if(!entry){
      brand.className='gm-toolbar-brand';
      const style=doc.createElement('style');
      style.textContent=`.gm-toolbar-brand{display:inline-flex;align-items:center;flex:none;gap:4px;margin-inline:12px 18px;white-space:nowrap;color:light-dark(#5f6368,#e8eaed);font:400 21px/1 "Google Sans","Product Sans",system-ui,sans-serif;letter-spacing:-.7px;-moz-window-dragging:no-drag}.gm-toolbar-brand img{width:30px;height:30px;object-fit:contain}`;
      const topDoc=toolbar.ownerDocument;
      const menu=topDoc.createElementNS('http://www.w3.org/1999/xhtml','button');
      menu.type='button';menu.className='gm-toolbar-menu';
      const handlers=new Map();
      const activeDocument=()=>topDoc.getElementById('tabmail')?.currentAbout3Pane?.document;
      menu.addEventListener('click',()=>handlers.get(activeDocument())?.toggle());
      const refresh=()=>{const active=handlers.get(activeDocument());menu.disabled=!active;active?.sync();};
      const tabs=topDoc.getElementById('tabmail')?.tabContainer;
      tabs?.addEventListener('TabSelect',refresh);
      style.textContent+=`#spacesPinnedButton{display:none!important}.gm-toolbar-menu{appearance:none;display:grid;place-items:center;box-sizing:border-box!important;flex:0 0 32px!important;width:32px!important;min-width:32px!important;max-width:32px!important;height:32px!important;min-height:32px!important;max-height:32px!important;margin-inline:12px 0;padding:0!important;border:0!important;border-radius:50%!important;background:transparent;color:light-dark(#202124,#e8eaed);cursor:pointer;-moz-window-dragging:no-drag}.gm-toolbar-menu::before{content:"";width:16px;height:2px;background:currentColor;box-shadow:0 -4px currentColor,0 4px currentColor}.gm-toolbar-menu:hover{background:light-dark(#e9eef6,#353941)}.gm-toolbar-menu:focus-visible{outline:2px solid light-dark(#0b57d0,#a8c7fa);outline-offset:2px}.gm-toolbar-menu:disabled{opacity:.4;cursor:default}`;
      const content=topDoc.getElementById('unifiedToolbarContent');
      toolbar.insertBefore(menu,content);
      toolbar.insertBefore(brand,content);toolbar.append(style);
      entry={brand,style,menu,handlers,activeDocument,tabs,refresh,users:0};gmToolbarBrands.set(toolbar,entry);
    }
    toolbarEntry=entry;entry.handlers.set(doc,{toggle,sync});entry.users++;
    releaseBrand = () => {
      entry.handlers.delete(doc);
      if (--entry.users === 0) {
        entry.tabs?.removeEventListener('TabSelect', entry.refresh);
        entry.menu.remove();
        entry.brand.remove();
        entry.style.remove();
        gmToolbarBrands.delete(toolbar);
      } else entry.refresh();
    };
  }else body.append(button,brand);
  sync();
  return {close(){
    cancelAnimations();observer.disconnect();button.remove();if(!toolbar)brand.remove();releaseBrand();
    body.removeAttribute('data-gm-folder-pane-closed');body.removeAttribute('data-gm-spaces-visible');
  }};
}

function installInboxSettingsButton(doc,openSettings) {
  const filter=doc.getElementById('threadPaneQuickFilterButton');
  if(!filter || !openSettings)return {close(){}};
  const button=doc.createElement('button');
  button.type='button';
  button.className='gm-inbox-settings';
  gmBindAttribute(button,'aria-label',()=>gmText("Thunder-G settings"));
  gmBindAttribute(button,'title',()=>gmText("Thunder-G settings"));
  button.addEventListener('click',openSettings);
  filter.after(button);
  return {close(){button.removeEventListener('click',openSettings);button.remove();}};
}

function installInboxEdgeBounce(win, tree) {
  const reducedMotion = win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const maxOffset = 32;
  const followTime = 34;
  const returnTime = 53;
  const releaseGap = 25;
  const gestureGap = 130;
  let frame = null;
  let lastFrame = 0;
  let lastWheel = -Infinity;
  let peakDelta = 0;
  let lastDelta = 0;
  let tailEvents = 0;
  let renewedEvents = 0;
  let releasing = false;
  let offset = 0;
  let target = 0;
  let edge = 1;

  function reset() {
    if (frame !== null) win.cancelAnimationFrame(frame);
    frame = null;
    offset = target = peakDelta = lastDelta = tailEvents = renewedEvents = 0;
    lastWheel = -Infinity;
    releasing = false;
    tree.style.removeProperty('--gm-inbox-edge-translate');
  }

  function animate(now) {
    const top = tree._gmPageScrollLimits?.min ?? 0;
    const bottom=tree._gmPageScrollLimits?.max ?? tree.scrollHeight-tree.clientHeight;
    if (reducedMotion?.matches || tree.scrollTop < top - 1 || tree.scrollTop > bottom + 1) {
      reset();
      return;
    }

    if (now - lastWheel >= releaseGap || (edge===1 ? tree.scrollTop > top + 1 : tree.scrollTop < bottom - 1)) releasing = true;
    const elapsed = Math.max(0, now - lastFrame);
    lastFrame = Math.max(lastFrame, now);
    if (releasing) {
      offset *= Math.exp(-elapsed / returnTime);
      if (offset < .1) {
        // Keep the gesture state so its inertial tail cannot restart it.
        frame = null;
        offset = target = 0;
        tree.style.removeProperty('--gm-inbox-edge-translate');
        return;
      }
    } else {
      offset += (target - offset) * -Math.expm1(-elapsed / followTime);
    }

    tree.style.setProperty('--gm-inbox-edge-translate', `0 ${edge*offset}px`);
    frame = win.requestAnimationFrame(animate);
  }

  function onWheel(event) {
    if (reducedMotion?.matches || event.ctrlKey || event.metaKey || (event.defaultPrevented && !tree._gmPageScrollLimits) ||
        Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    const page = tree._gmPageScrollLimits;
    const top = page?.min ?? 0;
    const bottom = page?.max ?? tree.scrollHeight - tree.clientHeight;
    const direction=event.deltaY<0?1:-1;
    const distanceToTop = direction===1 ? tree.scrollTop-top : bottom-tree.scrollTop;
    if (bottom <= top || distanceToTop < -1) return;

    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? tree.clientHeight : 1;
    const overshoot = Math.abs(event.deltaY) * unit - Math.max(0, distanceToTop);
    if (overshoot <= 0) {
      if(direction!==edge){releasing=true;lastWheel=-Infinity;}
      return;
    }
    if(direction!==edge){reset();edge=direction;}

    const now = win.performance.now();
    if (releasing) {
      // Wheel events have no gesture phase. A sustained increase can be a
      // fresh pull even while smaller momentum events are still arriving.
      const minRenewedDelta = Math.max(6, peakDelta * .2);
      const growing = overshoot >= minRenewedDelta &&
        (renewedEvents ? overshoot >= lastDelta * .85 : overshoot >= lastDelta * 1.6);
      renewedEvents = growing ? renewedEvents + 1 : 0;
    }
    if (now - lastWheel >= gestureGap || renewedEvents >= 2) {
      peakDelta = tailEvents = renewedEvents = 0;
      releasing = false;
      target = offset;
    }
    lastWheel = now;
    lastDelta = overshoot;
    peakDelta = Math.max(peakDelta, overshoot);
    tailEvents = overshoot < peakDelta * .7 ? tailEvents + 1 : 0;
    if (tailEvents >= 2) releasing = true;
    if (releasing) return;

    const strength = maxOffset * -Math.expm1(-peakDelta / 52);
    target = Math.max(target, strength);
    if (frame === null) {
      lastFrame = now;
      frame = win.requestAnimationFrame(animate);
    }
  }

  tree.addEventListener('wheel', onWheel, {passive:true});
  tree.addEventListener('viewchange', reset);
  tree.addEventListener('gm-page-changed', reset);
  return {close() {
    if (frame !== null) reset();
    tree.removeEventListener('wheel', onWheel);
    tree.removeEventListener('viewchange', reset);
    tree.removeEventListener('gm-page-changed', reset);
  }};
}

function personalRecipientLevel(header, identities, parser) {
  if (!header || !identities.size || header.getStringProperty?.('list-id')) return 0;
  const to = parser.parseDecodedHeader(header.mime2DecodedRecipients || header.recipients || '');
  const cc = parser.parseDecodedHeader(header.ccList || '');
  const recipients = new Set([...to, ...cc].map(address => personalMailbox(address.email)).filter(Boolean));
  const mine = new Set([...identities].map(personalMailbox));
  if (![...recipients].some(email => mine.has(email))) return 0;
  return recipients.size === 1 ? 2 : 1;
}

// Gmail stores its importance marker as a label, which Thunderbird keeps with
// each message. Returns null for other servers, which have no such marker.
function gmailImportance(messages) {
  let known=false;
  for(const message of messages){
    if(/\\Important(?!\w)/.test(message?.getStringProperty?.('X-GM-LABELS') || ''))return true;
    try{
      const server=message?.folder?.server;
      known ||= !!(server?.isGMailServer ?? server?.QueryInterface?.(Ci.nsIImapIncomingServer).isGMailServer);
    }catch(_){ /* Local folders and other server types. */ }
  }
  return known?false:null;
}

// Native range invalidations schedule one animation callback per row. Merge
// overlapping notifications before scheduling that work, using the latest view.
function installInboxRangeUpdates(win,tree) {
  const original=tree.invalidateRange;
  if(typeof original!=='function')return ()=>{};
  const own=Object.getOwnPropertyDescriptor(tree,'invalidateRange');
  const originalRowCountChanged=tree.rowCountChanged;
  const rowCountOwn=Object.getOwnPropertyDescriptor(tree,'rowCountChanged');
  let pending=null,frame=null,structural=0,rebuild=null;
  function scheduleRebuild(){
    if(rebuild!==null)return;
    const view=tree.view;
    rebuild=win.requestAnimationFrame(()=>{
      rebuild=null;
      if(tree.view===view){
        tree.reset();
        // reset creates the visible rows but defers their fill by another
        // animation frame. Complete just those rows before this frame paints,
        // keeping the duplicate-row repair without a blank intermediate list.
        for(const row of tree.table?.body?.children || []){
          if(row._animationFrame && typeof row.fillRow==='function')row.fillRow();
        }
      }
    });
  }
  function rowCountChanged(index,...args){
    // A removal may leave native row objects inconsistent with the row map.
    // Repainting by index keeps those same objects. Reset the native buffer
    // once after the structural notifications settle; reset preserves the
    // view/selection and recreates only the viewport and its tolerance buffer.
    cancel();structural++;
    try {return originalRowCountChanged.call(this,index,...args);}
    finally{
      structural--;cancel();
      if(typeof tree.reset==='function')scheduleRebuild();
      else original.call(this,index,Math.max(0,(tree.view?.rowCount || 0)-1));
    }
  }
  function viewChanged(){
    cancel();if(rebuild!==null)win.cancelAnimationFrame(rebuild);rebuild=null;
  }
  function cancel(){
    if(frame!==null)win.cancelAnimationFrame(frame);
    frame=null;pending=null;
  }
  function flush(){
    frame=null;
    const range=pending;pending=null;
    if(range && range.view===tree.view)original.call(tree,range.start,range.end);
  }
  function invalidateRange(start,end){
    if(structural || rebuild!==null)return; // The fresh native buffer will read the latest view.
    const view=this.view;
    if(pending?.view!==view)cancel();
    if(pending){
      pending.start=Math.min(pending.start,start);
      pending.end=Math.max(pending.end,end);
    }else pending={view,start,end};
    if(frame===null)frame=win.requestAnimationFrame(flush);
  }
  tree.invalidateRange=invalidateRange;
  if(typeof originalRowCountChanged==='function')tree.rowCountChanged=rowCountChanged;
  tree.addEventListener('viewchange',viewChanged);
  // Deleting a child from a collapsed thread can leave rowCount unchanged.
  // Rebuild after the mailbox operation completes as well as structural events.
  const mail=typeof MailServices==='undefined'?null:MailServices;
  const flags=typeof Ci==='undefined'?null:Ci.nsIMsgFolderNotificationService;
  function removed(headers){
    const uri=win.gFolder?.URI;
    if(!uri || !headers || typeof tree.reset!=='function')return;
    if(Array.from(headers).some(header=>header.folder?.URI===uri)){cancel();scheduleRebuild();}
  }
  const listener={msgsDeleted:removed,msgsMoveCopyCompleted(move,headers){if(move)removed(headers);}};
  const mask=(flags?.msgsDeleted || 0)|(flags?.msgsMoveCopyCompleted || 0);
  if(mask)mail?.mfn?.addListener(listener,mask);
  return ()=>{
    if(mask)mail?.mfn?.removeListener(listener);
    if(rebuild!==null)win.cancelAnimationFrame(rebuild);rebuild=null;
    if(frame!==null){win.cancelAnimationFrame(frame);flush();}
    tree.removeEventListener('viewchange',viewChanged);
    if(tree.rowCountChanged===rowCountChanged){
      if(rowCountOwn)Object.defineProperty(tree,'rowCountChanged',rowCountOwn);else delete tree.rowCountChanged;
    }
    if(tree.invalidateRange===invalidateRange){
      if(own)Object.defineProperty(tree,'invalidateRange',own);else delete tree.invalidateRange;
    }
  };
}

// Thunderbird scans the view in both directions to count a row's siblings.
// Adjacent roots in the same paint share a set size and consecutive positions.
function installInboxRowPositions(win,tree) {
  const original=tree._setRowAriaAttributes;
  if(typeof original!=='function')return ()=>{};
  let previous=null;
  const invalidators=['invalidateRange','invalidateRow'];
  const restores=[];
  function replace(name,method){
    const own=Object.getOwnPropertyDescriptor(tree,name);
    tree[name]=method;
    restores.push(()=>{if(tree[name]===method){if(own)Object.defineProperty(tree,name,own);else delete tree[name];}});
  }
  for(const name of invalidators){
    const native=tree[name];
    if(typeof native==='function')replace(name,function(...args){previous=null;return native.apply(this,args);});
  }
  replace('_setRowAriaAttributes',function(row){
    const view=this.view,frame=win.document.timeline?.currentTime,index=row.index;
    if(frame==null || !view || view.rowAt || !(win.Services ?? globalThis.Services)?.appinfo?.accessibilityEnabled ||
        view.getLevel(index)!==0){
      previous=null;
      return original.call(this,row);
    }
    const delta=index-(previous?.index ?? index);
    if(previous && previous.view===view && previous.frame===frame && previous.count===view.rowCount &&
        Math.abs(delta)===1){
      row.ariaRowIndex=index+1;
      row.ariaLevel=1;
      row.ariaSetSize=previous.size;
      row.ariaPosInSet=previous.position+delta;
    }else{
      original.call(this,row);
    }
    previous={view,frame,count:view.rowCount,index,size:row.ariaSetSize,position:Number(row.ariaPosInSet)};
  });
  return ()=>{previous=null;for(const restore of restores)restore();};
}

function densityRowHeightOffset(preset) {
  return preset==='comfortable'?14:preset==='compact'?0:6;
}

// Fluent can replace titles asynchronously after a row is recycled.
function shortenInboxTitle(event) {
  // Fluent sets the title on the cell after fillRow. Leave the accessible
  // label and the individual controls' own titles intact.
  const subject = event.target.closest?.('.subjectcol-column');
  if (subject) {
    if (subject.hasAttribute('title')) subject.removeAttribute('title');
    return;
  }
  const checkbox = event.target.closest?.('.tree-view-row-select-checkbox');
  if (checkbox) {
    checkbox.title = gmText("Select");
    return;
  }
  const button = event.target.closest?.('.flaggedcol-column button');
  if (!button) return;
  const title = button.title || '';
  const short = title.replace(/^Message (.)/i, (_, first) => first.toUpperCase());
  if (short !== title) button.title = short;
}

function installInboxControls(win,{threadGuides=true,threadExpandArrows=false,personalIndicators=false,inboxDensity='native',coloredStars=null,previewTrimming=null,reader=null,openSettings=null}={}) {
  const doc = win.document;
  const tree = doc.getElementById('threadTree');
  if (!tree) return {close(){}};
  tree.addEventListener('mouseover', shortenInboxTitle);
  let indicatorIdentities = new Set();
  function renderPersonalIndicator(row) {
    row.querySelector('.gm-personal-indicator')?.remove();
    if (!personalIndicators || !indicatorIdentities.size) return;
    const cell = row.querySelector('.flaggedcol-column');
    if (!cell || (row.dataset.properties || '').split(' ').includes('dummy')) return;
    try {
      const header = win.gDBView?.getMsgHdrAt(row.index);
      if (!header) return;
      const level = personalRecipientLevel(header, indicatorIdentities, MailServices.headerParser);
      // The shape says who received the message, the colour whether Gmail marked
      // it (or any message of a collapsed conversation) as important.
      const collapsed = !(win.gDBView.isContainer?.(row.index) && win.gDBView.isContainerOpen(row.index)) &&
        !(win.gDBView.getLevel?.(row.index)>0);
      const important = gmailImportance(collapsed?[header,...nativeThreadMessages(win.gDBView,row.index)]:[header]);
      const indicator = doc.createElement('span');
      indicator.className = 'gm-personal-indicator';
      indicator.dataset.level = String(level);
      indicator.dataset.important = String(important ?? level>0);
      const meaning = [important?gmText("Important"):'',level===2?gmText("Sent only to me"):level?gmText("Sent to me and others"):''].filter(Boolean);
      if (meaning.length) {
        indicator.title = meaning.join(' · ');
        indicator.setAttribute('role', 'img');
        indicator.setAttribute('aria-label', indicator.title);
      } else {
        indicator.setAttribute('aria-hidden', 'true');
      }
      cell.append(indicator);
    } catch (_) { /* A recycled row can temporarily lose its header. */ }
  }
  function setPersonalIndicators(enabled) {
    personalIndicators = enabled === true;
    indicatorIdentities = new Set(personalIndicators
      ? Array.from(globalThis.MailServices?.accounts?.allIdentities || [], identity => identity.email?.toLowerCase()).filter(Boolean)
      : []);
    tree.toggleAttribute?.('data-gm-personal-indicators', personalIndicators);
    reader?.refreshLabels?.();
    for (const row of tree.querySelectorAll('tr.table-layout')) {
      renderPersonalIndicator(row);
      const high = row.dataset.gmHighPriority === 'true';
      renderRowPriority(win, row, false);
      renderRowPriority(win, row, high);
    }
  }
  setPersonalIndicators(personalIndicators);
  const restoreRangeUpdates=installInboxRangeUpdates(win,tree);
  const restoreRowPositions=installInboxRowPositions(win,tree);
  const edgeBounce = installInboxEdgeBounce(win, tree);
  const settingsButton=installInboxSettingsButton(doc,openSettings);
  const folderToggle=installFolderPaneToggle(win);
  const stars=installColoredStars(win,coloredStars);
  const drafts = installSenderDraftLabels(win);
  const conversationCounts=installConversationCounts(win);
  const preparation=installConversationPreparation(win,tree,header=>conversationCounts.prepare?.(header));
  const previewUpdates=new WeakMap();
  const consecutiveRows=installConsecutiveInboxRows(win,tree,(row,messages)=>previewUpdates.get(row)?.(messages));
  const stopReaderUpdates=reader?.onStateChange?.(()=>{
    if(!reader.isActive())consecutiveRows.refreshUnread();
  });
  reader?.setDraftOpener?.(drafts.openRow,drafts.getRowDraft);
  const compose = installComposeLabel(doc);
  const uniformColumns=installUniformColumns(win);
  const idleActions=installInboxIdleActions(win,reader);
  const responsive = installResponsiveColumns(win);
  const viewCopy = installCompleteViewCopy(win);
  const newMessage = installInlineNewMessage(win);
  const threadToggles = installThreadToggles(win,threadExpandArrows);
  const threadDefaults = installCollapsedThreadDefaults(win);
  let closed = false, prototype, original, wrapped, rowClass, originalHeight;
  let showThreadGuides=threadGuides===true;
  function renderThreadGuide(row) {
    delete row.dataset.gmThreadGuide;
    if(!showThreadGuides || (row.dataset.properties || '').split(' ').includes('dummy') ||
      win.gViewWrapper?.showGroupedBySort || win.gViewWrapper?.showThreaded===false)return;
    const position=threadGuidePosition(win.gDBView,row.index);
    if(position)row.dataset.gmThreadGuide=position;
  }
  function setThreadGuides(enabled) {
    showThreadGuides=enabled===true;
    if(!closed)for(const row of doc.querySelectorAll('#threadTree tr.table-layout'))renderThreadGuide(row);
  }
  let previewSettings=previewTextSettings(previewTrimming);
  const previews = createPreviewQueue(win);
  let activeDensity=inboxDensity || 'native';
  function setInboxDensity(preset){
    activeDensity=preset || 'native';
    if(!closed && rowClass && Number.isFinite(originalHeight)){
      rowClass.ROW_HEIGHT=originalHeight+densityRowHeightOffset(activeDensity);
      tree.reset();
    }
  }
  const filter = win.quickFilterBar;
  const wasVisible = filter?.filterer?.visible;
  if (filter?._showFilterBar) filter._showFilterBar(false);
  const style = doc.createElement('style');
  style.textContent = `
    #threadTree tr[data-gm-folded-member] { display:none !important; }
    #threadTree[data-gm-hide-thread-arrows] tr:not([data-properties~="dummy"]) .twisty { display: none !important; }
    .gm-inbox-settings {
      appearance:none;
      display:grid;
      place-items:center;
      flex:0 0 auto !important;
      inline-size:32px !important;
      min-inline-size:32px !important;
      max-inline-size:32px !important;
      block-size:32px !important;
      min-block-size:32px !important;
      max-block-size:32px !important;
      box-sizing:border-box;
      margin:0;
      padding:0;
      border:0;
      border-radius:50%;
      background:transparent !important;
      color:var(--gm-muted, ButtonText);
      cursor:pointer;
    }
    .gm-inbox-settings::before {
      content:"";
      inline-size:24px;
      block-size:24px;
      background-color:currentColor;
      mask:url("data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%2224%22%20height=%2224%22%20viewBox=%220%200%2024%2024%22%3E%3Cpath%20d=%22M13.85%2022.25h-3.7c-.74%200-1.36-.54-1.45-1.27l-.27-1.89c-.27-.14-.53-.29-.79-.46l-1.8.72c-.7.26-1.47-.03-1.81-.65L2.2%2015.53c-.35-.66-.2-1.44.36-1.88l1.53-1.19c-.01-.15-.02-.3-.02-.46%200-.15.01-.31.02-.46l-1.52-1.19c-.59-.45-.74-1.26-.37-1.88l1.85-3.19c.34-.62%201.11-.9%201.79-.63l1.81.73c.26-.17.52-.32.78-.46l.27-1.91c.09-.7.71-1.25%201.44-1.25h3.7c.74%200%201.36.54%201.45%201.27l.27%201.89c.27.14.53.29.79.46l1.8-.72c.71-.26%201.48.03%201.82.65l1.84%203.18c.36.66.2%201.44-.36%201.88l-1.52%201.19c.01.15.02.3.02.46s-.01.31-.02.46l1.52%201.19c.56.45.72%201.23.37%201.86l-1.86%203.22c-.34.62-1.11.9-1.8.63l-1.8-.72c-.26.17-.52.32-.78.46l-.27%201.91c-.1.68-.72%201.22-1.46%201.22zm-3.23-2h2.76l.37-2.55.53-.22c.44-.18.88-.44%201.34-.78l.45-.34%202.38.96%201.38-2.4-2.03-1.58.07-.56c.03-.26.06-.51.06-.78s-.03-.53-.06-.78l-.07-.56%202.03-1.58-1.39-2.4-2.39.96-.45-.35c-.42-.32-.87-.58-1.33-.77l-.52-.22-.37-2.55h-2.76l-.37%202.55-.53.21c-.44.19-.88.44-1.34.79l-.45.33-2.38-.95-1.39%202.39%202.03%201.58-.07.56a7%207%200%200%200-.06.79c0%20.26.02.53.06.78l.07.56-2.03%201.58%201.38%202.4%202.39-.96.45.35c.43.33.86.58%201.33.77l.53.22.38%202.55z%22%3E%3C/path%3E%3Ccircle%20cx=%2212%22%20cy=%2212%22%20r=%223.5%22%3E%3C/circle%3E%3C/svg%3E") center / contain no-repeat;
    }
    .gm-inbox-settings:hover {
      background:radial-gradient(circle, var(--gm-hover, ButtonFace) 15px, transparent 16px)
        center / 32px 32px no-repeat !important;
    }
    .gm-inbox-settings:focus-visible { outline:2px solid Highlight; outline-offset:-2px; }
    @media (forced-colors:active) {
      .gm-inbox-settings::before { forced-color-adjust:none; background-color:ButtonText; }
    }
    .gm-folder-pane-toggle {
      position: absolute;
      inset-block-start: 5px;
      inset-inline-start: 16px;
      z-index: 2;
      box-sizing: border-box !important;
      inline-size: 32px !important;
      min-inline-size: 32px !important;
      max-inline-size: 32px !important;
      block-size: 32px !important;
      min-block-size: 32px !important;
      max-block-size: 32px !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      border-radius: 50% !important;
      display: grid !important;
      place-items: center;
      background: transparent !important;
      color: var(--gm-ink);
      cursor: pointer;
    }
    .gm-folder-pane-toggle::before {
      content: "" !important;
      inline-size: 14px;
      block-size: 2px;
      background: currentColor;
      box-shadow: 0 -4px currentColor, 0 4px currentColor;
    }
    .gm-folder-pane-toggle:hover { background: var(--gm-hover) !important; }
    .gm-sidebar-brand {
      position: absolute;
      inset-block-start: 5px;
      inset-inline-start: 54px;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      block-size: 32px;
      color: light-dark(#5f6368, #e8eaed);
      font: 400 21px/1 "Google Sans", "Product Sans", system-ui, sans-serif;
      letter-spacing: -.7px;
      white-space: nowrap;
      pointer-events: none;
      z-index: 2;
    }
    .gm-sidebar-brand img { inline-size: 30px; block-size: 30px; object-fit: contain; }
    body:has(> .gm-folder-pane-toggle) #folderPane {
      padding-block-start: 54px !important;
    }
    body[data-gm-folder-pane-closed] { --gm-rail-width: 64px; --folderPaneSplitter-width: var(--gm-rail-width) !important; --gm-folder-pane-min-width: var(--gm-rail-width); }
    body[data-gm-folder-pane-closed][data-gm-spaces-visible] { --gm-rail-width: 0px; }
    body[data-gm-folder-pane-closed][data-gm-spaces-visible] :is(#folderPane,#folderPaneSplitter) { display: none !important; }
    body[data-gm-folder-pane-closed]:not(.layout-vertical), body[data-gm-folder-pane-closed].account-central { grid-template-columns: var(--gm-rail-width) min-content minmax(0,1fr) !important; }
    body[data-gm-folder-pane-closed].layout-vertical:not(.account-central) { grid-template-columns: var(--gm-rail-width) min-content minmax(0,1fr) min-content minmax(0,var(--messagePaneSplitter-width)) !important; }
    body[data-gm-folder-pane-closed] #folderPane { min-inline-size: 0 !important; inline-size: var(--gm-rail-width) !important; }
    body[data-gm-folder-pane-closed] #folderPaneSplitter { pointer-events: none; }
    body[data-gm-folder-pane-closed] #folderPaneMoreButton { display: none !important; }
    body[data-gm-folder-pane-closed] #folderPaneGetMessages:not([hidden]) { inline-size: 44px !important; min-inline-size: 44px !important; }
    body[data-gm-folder-pane-closed] #folderTree .mode-container { display: none !important; }
    body[data-gm-folder-pane-closed] #folderTree li > ul { display: none !important; }
    body[data-gm-folder-pane-closed] #folderTree > li > ul { display: block !important; }
    body[data-gm-folder-pane-closed] #folderTree .container > :not(.icon) { display: none !important; }
    body[data-gm-folder-pane-closed] #folderTree .container > .icon { margin: 0 !important; }

    #threadTree tr:not([data-properties~="flagged"]) .flaggedcol-column button:not([data-gm-star]) {
      --gm-star-image: ${gmStarImage()};
    }
    #threadTree button[data-gm-star],
    #threadTree tr:not([data-properties~="flagged"]) .flaggedcol-column button:not([data-gm-star]) {
      background-image: none !important;
      position: relative;
    }
    #threadTree button[data-gm-star] img,
    #threadTree tr:not([data-properties~="flagged"]) .flaggedcol-column button:not([data-gm-star]) img {
      visibility: hidden;
    }
    #threadTree button[data-gm-star]::after,
    #threadTree tr:not([data-properties~="flagged"]) .flaggedcol-column button:not([data-gm-star])::after {
      content: '';
      background-color: var(--gm-star-color,var(--gm-muted));
      mask: var(--gm-star-image) center / contain no-repeat;
      position: absolute;
      inset: 0;
      margin: auto;
      inline-size: var(--gm-row-star-size);
      block-size: var(--gm-row-star-size);
      pointer-events: none;
    }
    #threadTree tr:not(.selected, :hover) button[data-gm-star="☆"]::after,
    #threadTree tr:not(.selected, :hover, [data-properties~="flagged"]) .flaggedcol-column button:not([data-gm-star])::after {
      background-color: color-mix(in srgb, var(--gm-muted) 48%, transparent);
    }
    #quick-filter-bar .quickFilterButtons {
      gap:6px; flex-wrap:wrap; border:0 !important; box-shadow:none !important;
    }
    #quick-filter-bar :is(#qfb-unread,#qfb-starred,#qfb-tags,#qfb-attachment,#qfb-inaddrbook) {
      border:0 !important; box-shadow:none !important; border-radius:18px !important;
      padding:6px 12px 6px 32px !important;
      background-color:transparent; color:inherit;
      background-size:16px !important; background-repeat:no-repeat !important;
      background-position:10px center !important;
      -moz-context-properties:fill,stroke; fill:currentColor; stroke:currentColor;
    }
    #quick-filter-bar .quickFilterButtons button:dir(rtl) {
      padding-inline:32px 12px !important; background-position:right 10px center !important;
    }
    #quick-filter-bar .quickFilterButtons button span { display:inline !important; }
    #quick-filter-bar .quickFilterButtons button:hover { background-color:var(--gm-hover, ButtonFace); }
    #quick-filter-bar .quickFilterButtons button[aria-pressed="true"] {
      background-color:var(--gm-selected, Highlight); color:var(--gm-selection-ink, HighlightText);
    }
    #threadTree .subject-line.gm-has-snippet > span:not(.gm-inline-labels) {
      flex:0 1 auto !important; max-width:65%; min-width:32px;
    }
    #threadTree .gm-message-snippet {
      flex:1 1 0; min-width:0; margin-inline-start:4px; overflow:hidden;
      white-space:nowrap; text-overflow:ellipsis;
      color:light-dark(#5f6368, #bdc1c6) !important;
      font-weight:400 !important;
    }
    /* Keep centering on the same height when 28px hover actions appear.
       Fractional label/text heights otherwise round to different baselines. */
    #threadTree .subject-line { min-block-size:28px; }
    #threadTree .subject-line[data-gm-no-subject]::before { content:attr(data-gm-no-subject); flex:none; white-space:nowrap; }
    /* The native subject span is empty here: never reserve its 32px minimum. */
    #threadTree .subject-line[data-gm-no-subject] > span:not(.gm-inline-labels,.gm-message-snippet) { min-width:0 !important; }
    #threadTree .gm-row-actions {
      display:none; flex:0 0 auto; gap:2px; margin-inline-start:auto;
      pointer-events:auto;
    }
    #threadTree tr:is(:hover,[data-gm-keyboard-cursor="true"],:has(.gm-row-actions button:focus-visible)) .gm-row-actions {
      display:flex !important;
    }
    #threadTree[data-gm-smart-action-done] .gm-row-actions { display:none !important; }
    #threadTree .gm-row-actions button {
      display:inline-flex !important; align-items:center; justify-content:center;
      pointer-events:auto; flex:0 0 auto; box-sizing:border-box;
      width:28px; height:28px; padding:5px; border:0; border-radius:50%;
      background:transparent; color:inherit; cursor:pointer;
    }
    @media (prefers-reduced-motion:no-preference) {
      #threadTree .gm-row-actions button { transition:background-color 150ms cubic-bezier(.2,0,0,1); }
    }
    #threadTree .gm-row-actions button:hover { background:var(--gm-selected, ButtonFace); }

    :is(#threadTree .gm-row-actions button) { position:relative; isolation:isolate; background:transparent !important; }
    :is(#threadTree .gm-row-actions button):is(:hover,:focus-visible) { background:transparent !important; }
    :is(#threadTree .gm-row-actions button)::before {
      content:''; position:absolute; inset:0; border-radius:inherit; z-index:-1;
      pointer-events:none; background:light-dark(#20212414,#ffffff20); opacity:0; transform:scale(.65);
    }
    :is(#threadTree .gm-row-actions button):is(:hover,:focus-visible):not(:disabled):is(:hover,:focus-visible) { background:transparent !important; }
    :is(#threadTree .gm-row-actions button):is(:hover,:focus-visible):not(:disabled)::before { opacity:1; transform:scale(1); }
    @media (prefers-reduced-motion:no-preference) {
      :is(#threadTree .gm-row-actions button):is(:hover,:focus-visible) { background:transparent !important; }
    :is(#threadTree .gm-row-actions button)::before { transition:transform 180ms cubic-bezier(.2,0,0,1), opacity 120ms ease-out; }
    }
    #threadTree .gm-row-actions button:focus-visible { outline:2px solid Highlight; }
    #threadTree .gm-row-actions svg { width:18px; height:18px; }
    #threadTree tr:is(:hover,[data-gm-keyboard-cursor="true"],:has(.gm-row-actions button:focus-visible)) .subject-line > span:not(.gm-inline-labels) {
      min-width:0 !important;
    }
    @media (hover:none) { #threadTree .gm-row-actions { display:flex; } }
    @media (prefers-contrast:more) {
      #threadTree .gm-message-snippet { color:CanvasText !important; }
      #quick-filter-bar .quickFilterButtons button[aria-pressed="true"] { background:Highlight; color:HighlightText; }
    }
  `;
  doc.head.append(style);
  const actionTargets=new WeakMap();
  function rowActionEvent(event){
    const button=event.target.closest?.('.gm-row-actions button');
    if(!button || !tree.contains(button))return;
    event.stopPropagation();
    if(event.type!=='click')return;
    event.preventDefault();button.blur();
    const row=button.closest('tr'),target=actionTargets.get(row);
    if(!closed && target)runRowAction(win,row,button.dataset.gmCommand,target,reader);
  }
  for(const name of ['mousedown','dblclick','click'])tree.addEventListener(name,rowActionEvent,true);
  const originalTips = new WeakMap();
  function render(row) {
    row.setAttribute('data-gm-keyboard-cursor',String(tree._gmKeyboardCursor?.view===win.gDBView && tree._gmKeyboardCursor?.index===row.index));
    syncInboxRowCheckbox(row,inboxRowSelection(win.gDBView,tree));
    const line = row.querySelector('.subject-line');
    const selectionCell=row.querySelector('.selectcol-column, .tree-view-row-select');
    const checkbox = row.querySelector('.tree-view-row-select-checkbox');
    for (const node of [selectionCell, checkbox]) {
      if (!node?.hasAttribute) continue;
      if (!originalTips.has(node)) {
        originalTips.set(node, node.getAttribute('title'));
        node.setAttribute('data-gm-native-tip', '');
      }
      const title = gmText("Select");
      if (node.getAttribute('title') !== title) node.setAttribute('title', title);
    }
    row.querySelector('.gm-message-drag-handle')?.remove();
    if(selectionCell && !(row.dataset.properties || '').split(' ').includes('dummy')){
      const handle=doc.createElement('span');
      handle.className='gm-message-drag-handle';
      handle.draggable=true;
      handle.title=gmText("Drag conversation");
      selectionCell.append(handle);
    }
    renderPersonalIndicator(row);
    renderRowPriority(win,row,false);
    renderThreadGuide(row);
    stars.render(row);
    row._gmDraftChanged=()=>consecutiveRows.schedule();
    drafts.render(row);
    conversationCounts.render(row);
    // On its first drawing the row did not list its people yet.
    if(participantMessages.get(row) && row.querySelector('.gm-draft-sender-content') && !row.dataset.gmDraftRow)drafts.render(row);
    consecutiveRows.schedule();
    actionTargets.delete(row);
    previewUpdates.delete(row);
    delete row.dataset.gmConversationUnread;delete row.dataset.gmConversationAttachment;
    if ((row.dataset.properties || '').split(' ').includes('dummy')) {
      row._gmMailFeedback?.cancel();
      row.querySelector('.gm-row-actions')?.remove();
      row.querySelector('.gm-message-snippet')?.remove();
      row.querySelector('.subject-line')?.classList?.remove('gm-has-snippet');
      return;
    }
    if (!line) return;
    let header;
    try { header = win.gDBView?.getMsgHdrAt(row.index); } catch (_) { return; }
    if (!header) return;
    // Gmail names messages without a subject "(no subject)" in the list.
    if (String(header.mime2DecodedSubject || header.subject || '').trim()) line.removeAttribute?.('data-gm-no-subject');
    else line.setAttribute?.('data-gm-no-subject', gmText("(no subject)"));
    const identity={key:header.messageKey,folderURI:header.folder?.URI};
    const oldIdentity=row._gmPreviewIdentity;
    if(!oldIdentity || oldIdentity.key!==identity.key || oldIdentity.folderURI!==identity.folderURI){
      row._gmMailFeedback?.cancel();
      row.querySelector('.gm-message-snippet')?.remove();
      line.classList.remove('gm-has-snippet');
    }
    row._gmPreviewIdentity=identity;
    actionTargets.set(row,identity);
    const view = win.gDBView, index = row.index;
    const isCurrent = () => {
      if (closed || row.index !== index || win.gDBView !== view) return false;
      try {
        const current = view.getMsgHdrAt(index);
        return current?.messageKey === header.messageKey && current?.folder?.URI === header.folder?.URI;
      } catch (_) { return false; }
    };
    function showPreview(text) {
      if (!isCurrent()) return;
      let snippet=line.querySelector('.gm-message-snippet');
      if(!text){snippet?.remove();line.classList.remove('gm-has-snippet');return;}
      if(snippet?.textContent === '- ' + text)return;
      snippet ||= doc.createElement('div');
      snippet.className = 'gm-message-snippet';
      snippet.textContent = '- ' + text;
      line.classList.add('gm-has-snippet');
      const actions = line.querySelector('.gm-snooze-returned, .gm-row-actions');
      if (actions) line.insertBefore(snippet, actions);
      else line.append(snippet);
    }
    let previewHeader=null;
    function updatePreview(related){
      if(!isCurrent())return;
      if(related)related=withSavedDraft(row,related);
      const collapsed=inboxRowIsConversation(view,index);
      const next=collapsed ? threadPreviewHeader(view,index,header,related) : header;
      // The only unread sender may be omitted from a shortened participant list.
      const nextIsRead=next.isRead!==false || (collapsed && isSavedDraft(next));
      if(!nextIsRead && collapsed){
        if(!row.dataset.gmConversationUnread)row.dataset.gmConversationUnread='true';
      }else delete row.dataset.gmConversationUnread;
      if(collapsed && conversationHasAttachment(view,index,header,related)){
        if(!row.dataset.gmConversationAttachment){
          row.dataset.gmConversationAttachment='true';
          const mark=row.querySelector('.attachmentcol-column img, .attachment-icon');
          if(mark)try{doc.l10n?.setAttributes(mark,'tree-list-view-row-attach');}catch(_){}
        }
      }else delete row.dataset.gmConversationAttachment;
      try{renderRowPriority(win,row,(collapsed?collapsedRowMessages(view,index,header,related):[header]).some(isHighPriority));}catch(_){/* The view can change meanwhile. */}
      identity.related=related;
      // The preview is the earliest unread, or a read message if none remain.
      // The last reply can change status without changing the preview key.
      renderActions(line,collapsed?nextIsRead:next.isRead);
      if(previewHeader && next.messageKey===previewHeader.messageKey && next.folder?.URI===previewHeader.folder?.URI)return;
      previewHeader=next;
      // A delayed MIME lookup must still own both the row and its snippet. Rows
      // the list has replaced keep their index, but must not take the result.
      const isPreviewCurrent=()=>row.isConnected!==false && isCurrent() && previewUpdates.get(row)===updatePreview && previewHeader===next;
      const preview=previews.get(next,isPreviewCurrent,()=>{
        if(isPreviewCurrent())showPreview(previews.get(next,isPreviewCurrent,()=>{},false,previewSettings));
      },true,previewSettings);
      showPreview(preview);
    }
    previewUpdates.set(row,updatePreview);
    updatePreview();
  }
  function renderActions(line,isRead){
    let actions=line.querySelector('.gm-row-actions');
    const readState=String(!!isRead);
    if(actions?.dataset.gmReadState===readState)return;
    actions ||= doc.createElement('div');
    actions.className = 'gm-row-actions';
    actions.dataset.gmReadState=readState;
    const commands = [
      [gmText("Archive conversation"), 'cmd_archive', 'M4 8h16v13H4z M3 3h18v5H3z M9 12h6'],
      [gmText("Delete conversation"), 'cmd_deleteMessage', 'M5 6h14 M9 6V3h6v3 M7 6l1 15h8l1-15'],
      [isRead ? gmText("Mark conversation as unread") : gmText("Mark conversation as read"),
        isRead ? 'cmd_markAsUnread' : 'cmd_markAsRead',
        isRead ? MATERIAL_MARK_EMAIL_UNREAD : 'M3 9l9-6 9 6v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9z M3 9l9 6 9-6']
    ];
    for (const [index,[label, command, path]] of commands.entries()) {
      let button=actions.children[index];
      if(button?.dataset.gmCommand===command)continue;
      const replacing=button;
      button = doc.createElement('button');
      button.dataset.gmCommand=command;
      button.type = 'button'; gmBindAction(button,'title',label);
      gmBindAction(button,'aria-label',label,true);
      const svg = doc.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('fill','none');
      svg.setAttribute('stroke','currentColor'); svg.setAttribute('stroke-width','1.8');
      if(command==='cmd_markAsUnread'){svg.setAttribute('fill','currentColor');svg.setAttribute('stroke','none');}
      svg.setAttribute('aria-hidden','true');
      const shape = doc.createElementNS(svg.namespaceURI,'path');
      shape.setAttribute('d',path); svg.append(shape); button.append(svg);
      if(replacing)replacing.replaceWith(button);
      else actions.append(button);
    }
    line.append(actions);
  }
  win.customElements.whenDefined('thread-row').then(() => {
    if (closed) return;
    rowClass = win.customElements.get('thread-row');
    originalHeight = rowClass.ROW_HEIGHT;
    if (Number.isFinite(originalHeight)) rowClass.ROW_HEIGHT = originalHeight + densityRowHeightOffset(activeDensity);
    prototype = rowClass.prototype;
    original = prototype.fillRow;
    wrapped = function(...args) {
      // Native fillRow treats the first child of a selection cell as its
      // checkbox. Never let a surviving drag handle stand in for that image.
      this.querySelector('.gm-message-drag-handle')?.remove();
      const result = original.apply(this,args);
      render(this);
      return result;
    };
    prototype.fillRow = wrapped;
    if (Number.isFinite(originalHeight)) tree.reset();
    for (const row of doc.querySelectorAll('#threadTree tr.table-layout')) render(row);
  });
  let clearingSmartSelection=false;
  function clearSmartSelection(event){
    if(!tree._gmSmartActionPending || clearingSmartSelection)return;
    event.stopImmediatePropagation?.();
    if(!tree.selectedIndices?.length){syncRowCheckboxes();return;}
    clearingSmartSelection=true;
    try{if(reader)reader.selectIndices([]);else tree.selectedIndices=[];}
    finally{clearingSmartSelection=false;syncRowCheckboxes();if(win.Event)tree.dispatchEvent?.(new win.Event('gm-selection-cleared'));}
  }
  function resumeSelection(){tree._gmSmartActionPending=false;}
  function resumeHover(event){
    if(event.buttons===0)dragEnded();
    const focused=doc.activeElement;
    const focusedActions=focused?.closest?.('.gm-row-actions');
    const hoveredRow=event.target?.closest?.('tr.table-layout, tr.card-layout');
    if(focusedActions && focusedActions.closest('tr')!==hoveredRow)focused.blur();
    tree.removeAttribute?.('data-gm-smart-action-done');
  }
  function syncRowCheckboxes(){
    if(closed)return;
    const selected=inboxRowSelection(win.gDBView,tree);
    for(const row of doc.querySelectorAll('#threadTree tr.table-layout, #threadTree tr.card-layout'))syncInboxRowCheckbox(row,selected);
  }
  for(const name of ['select','viewchange','rowcountchange','gm-page-changed','gm-selection-cleared'])tree.addEventListener(name,syncRowCheckboxes);
  tree.addEventListener('select',clearSmartSelection,true);
  tree.addEventListener('pointerdown',resumeSelection,true);
  tree.addEventListener('keydown',resumeSelection,true);
  tree.addEventListener('pointermove',resumeHover);
  function dragStarted(event){
    if(event.target?.closest?.('tr.table-layout, tr.card-layout'))tree.setAttribute('data-gm-dragging','');
  }
  function dragEnded(){tree.removeAttribute?.('data-gm-dragging');}
  tree.addEventListener('dragstart',dragStarted);
  const dragReleaseEvents=['pointerup','mouseup','drop','dragend'];
  for(const name of dragReleaseEvents)doc.addEventListener?.(name,dragEnded,true);
  function close() {
    if (closed) return;
    closed = true;
    tree.removeEventListener('mouseover', shortenInboxTitle);
    const subjects = doc.querySelectorAll('#threadTree .subjectcol-column[data-l10n-id]:not([title])');
    if (subjects.length) doc.l10n?.translateElements([...subjects]).catch(console.error);
    for (const node of doc.querySelectorAll('#threadTree [data-gm-native-tip]')) {
      const title = originalTips.get(node);
      if (title == null) node.removeAttribute('title');
      else node.setAttribute('title', title);
      node.removeAttribute('data-gm-native-tip');
    }
    restoreRowPositions();
    restoreRangeUpdates();
    for(const name of ['mousedown','dblclick','click'])tree.removeEventListener(name,rowActionEvent,true);
    edgeBounce.close();
    tree.removeEventListener('dragstart',dragStarted);
    for(const name of dragReleaseEvents)doc.removeEventListener?.(name,dragEnded,true);
    dragEnded();
    for(const name of ['select','viewchange','rowcountchange','gm-page-changed','gm-selection-cleared'])tree.removeEventListener(name,syncRowCheckboxes);
    for(const checkbox of doc.querySelectorAll('[data-gm-selection-checked]'))checkbox.removeAttribute('data-gm-selection-checked');
    tree.removeEventListener('select',clearSmartSelection,true);
    tree.removeEventListener('pointerdown',resumeSelection,true);
    tree.removeEventListener('keydown',resumeSelection,true);
    tree.removeEventListener('pointermove',resumeHover);
    delete tree._gmSmartActionPending;tree.removeAttribute?.('data-gm-smart-action-done');
    if (prototype?.fillRow === wrapped) prototype.fillRow = original;
    for (const node of doc.querySelectorAll('.gm-row-actions, .gm-message-snippet, .gm-message-drag-handle, .gm-participants, .gm-priority-mark')) node.remove();
    for (const node of doc.querySelectorAll('.gm-native-thread-sender')) node.replaceWith(...node.childNodes);
    for (const line of doc.querySelectorAll('.gm-has-snippet')) line.classList.remove('gm-has-snippet');
    for (const row of doc.querySelectorAll('#threadTree tr.table-layout')) {
      delete row.dataset.gmThreadGuide;delete row.dataset.gmConversationUnread;delete row.dataset.gmConversationAttachment;delete row.dataset.gmHighPriority;
    }
    style.remove();
    previews.close();
    reader?.setDraftOpener?.(null);
    setPersonalIndicators(false);
    settingsButton.close();
    folderToggle.close();
    stars.close();
    drafts.close();
    stopReaderUpdates?.();
    consecutiveRows.close();
    preparation.close();conversationCounts.close();
    compose.close();
    responsive.close();
    viewCopy.close();
    newMessage.close();idleActions.close();uniformColumns.close();
    threadToggles.close();
    threadDefaults.close();
    if (rowClass && Number.isFinite(originalHeight) && rowClass.ROW_HEIGHT === originalHeight + densityRowHeightOffset(activeDensity)) {
      rowClass.ROW_HEIGHT = originalHeight;
      tree.reset();
    }
    if (wasVisible !== undefined) filter._showFilterBar(wasVisible);
    win.removeEventListener('unload',close);
  }
  function refreshPreviews() {
    if (!closed) for (const row of doc.querySelectorAll('#threadTree tr.table-layout')) render(row);
  }
  // Native row/property updates handle changed mail. Focus alone changes no
  // preview content and must not rebuild the list when leaving the reader.
  win.addEventListener('unload',close,{once:true});
  return {close,setPersonalIndicators,setInboxDensity,setThreadGuides,setPreviewTrimming(value){previewSettings=previewTextSettings(value);refreshPreviews();},setColoredStars:stars.configure,setThreadExpandArrows:threadToggles.setEnabled};
}
