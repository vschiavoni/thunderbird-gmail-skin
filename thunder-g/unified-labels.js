// Show the labels of Gmail accounts together with Thunderbird tags. A label with
// the same path in both is one label. This file only reads; see
// unified-label-writes.js for changes.
var thunderGUnifiedLabels=null;

// Gmail sends its labels as an IMAP list: Home "\\Inbox" "Caf&AOk- \"one\"".
// Names starting with a backslash are Gmail's own markers, not user labels.
function parseGmailLabels(value){
  const names=[];
  for(const match of String(value || '').matchAll(/"((?:[^"\\]|\\.)*)"|([^\s"()]+)/g)){
    const name=match[1]===undefined?match[2]:match[1].replace(/\\(.)/g,'$1');
    if(name && !name.startsWith('\\'))names.push(name);
  }
  return names;
}
// Gmail does not allow two labels that differ only in case, so neither do we.
// The optional importer keeps its copies below this parent.
function unifiedLabelKey(path){return String(path || '').normalize('NFKC').toLocaleLowerCase().replace(/^gmail-labels\//,'');}
function labelEquivalents(tags){
  const found=new Map();
  for(const tag of tags){
    const key=unifiedLabelKey(tag.tag);
    if(!found.has(key))found.set(key,[]);
    // Prefer the label the user made over an imported copy of the same name.
    if(tag.tag.normalize('NFKC').toLocaleLowerCase()===key)found.get(key).unshift(tag);else found.get(key).push(tag);
  }
  return found;
}
// Depending on the server, Thunderbird has names as they are or in IMAP's own
// encoding: Caf&AOk-. Compare them as they are.
function plainLabelName(name){
  const digits='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,';
  return String(name).replace(/&([A-Za-z0-9+,]*)-/g,(whole,code)=>{
    if(!code)return '&';
    const bits=[...code].map(digit=>digits.indexOf(digit).toString(2).padStart(6,'0')).join('');
    return (bits.match(/.{16}/g) || []).map(unit=>String.fromCharCode(parseInt(unit,2))).join('') || whole;
  });
}
// Gmail's API writes the same message number in another base.
function gmailMessageId(header){
  try{const id=header.getStringProperty('X-GM-MSGID');return id?BigInt(id).toString(16):'';}catch(_){return '';}
}
// Merge the Gmail labels of one message into its tags. "assigned" says whether
// the message carries the tag itself; "gmail" is the matching Gmail label.
function mergeMessageLabels(tags,gmailLabels,equivalents){
  const result=tags.map(tag=>({key:tag.key,tag:tag.tag,color:tag.color,assigned:true,gmail:null}));
  for(const label of gmailLabels){
    const same=equivalents.get(unifiedLabelKey(label.path)) || [];
    const present=result.find(item=>same.some(tag=>tag.key===item.key) || item.key==='gmail:'+unifiedLabelKey(label.path));
    if(present){present.gmail ||= label;continue;}
    const tag=same[0];
    result.push({key:tag?tag.key:'gmail:'+unifiedLabelKey(label.path),tag:tag?tag.tag:label.path,color:tag?tag.color:gmailLabelColor(unifiedLabelKey(label.path)),assigned:false,gmail:label});
  }
  return result;
}
// What to draw for one message. Writing code keeps using assignedTags().
function displayedLabels(header,tags,equivalents=null){
  const assigned=assignedTags(header,tags),gmail=thunderGUnifiedLabels?.labelsFor(header) || [];
  return gmail.length?mergeMessageLabels(assigned,gmail,equivalents || labelEquivalents(tags)):assigned;
}
// A label that exists only in Gmail has no tag view: list its messages instead.
// The leading slash asks the label search for exactly this path.
function gmailLabelQuery(path){return 'label:"/'+String(path).replace(/["\\]/g,'\\$&')+'"';}
function openGmailLabelView(source,path){
  const {main,pane}=labelViewPane(source);
  if(!thunderGUnifiedLabels?.open?.(main,pane,gmailLabelQuery(path)))throw new Error(gmText("The label view is unavailable."));
  thunderGUnifiedLabels.renew?.(path,main.msgWindow || null);
}
function bindUnifiedLabelNavigation(node,label,win){
  if(!String(label.key).startsWith('gmail:'))return bindLabelNavigation(node,label,win);
  return bindLabelNavigation(node,label,win,()=>openGmailLabelView(win,label.gmail.path));
}
// Tag keys that stand for the Gmail labels of a message, or a key of its own for
// a label without a tag. The sidebar counts and lists messages with these.
function gmailLabelKeysOf(header,equivalents){
  return (thunderGUnifiedLabels?.labelsFor(header) || []).flatMap(label=>{
    const key=unifiedLabelKey(label.path);
    return equivalents.get(key)?.map(tag=>tag.key) || ['gmail:'+key];
  });
}
// Whether a message has this tag or sidebar label in Gmail.
function hasGmailLabel(header,label){
  const key=label.gmail?label.key.slice(6):unifiedLabelKey(label.tag);
  return Boolean(thunderGUnifiedLabels?.labelsFor(header).some(item=>unifiedLabelKey(item.path)===key));
}
// Whether adding this label would change nothing. A tag alone is not enough on a
// Gmail message, because Gmail does not show it.
function labelInPlace(header,label){
  if(hasGmailLabel(header,label))return true;
  if(thunderGUnifiedLabels?.writer && header.messageId && thunderGUnifiedLabels.canEdit(header.folder))return false;
  return assignedTags(header,[label]).length>0;
}
// Tags and the labels that exist only in Gmail, for menus that offer both.
function labelDefinitions(tags=MailServices.tags.getAllTags()){
  const gmail=thunderGUnifiedLabels?gmailSidebarLabels(tags):[];
  return gmail.length?[...tags,...gmail].sort((a,b)=>a.tag.localeCompare(b.tag)):tags;
}
// Labels to add to the sidebar: those no tag stands for already.
function gmailSidebarLabels(tags){
  const equivalents=labelEquivalents(tags);
  // Place a label below the user's own parent, however that one is written.
  const placed=path=>{
    for(let end=path.lastIndexOf('/');end>0;end=path.lastIndexOf('/',end-1)){
      const parent=equivalents.get(unifiedLabelKey(path.slice(0,end)))?.[0];
      if(parent)return parent.tag+path.slice(end);
    }
    return path;
  };
  return (thunderGUnifiedLabels?.labels() || []).filter(label=>!equivalents.has(label.key))
    .map(label=>({key:'gmail:'+label.key,tag:placed(label.path),color:gmailLabelColor(label.key),gmail:label.path}));
}
// Thunderbird's view of a tag searches for that tag alone. Extend the open view,
// in memory only, with the messages that carry the same label in Gmail.
function includeGmailLabelInTagView(win,key,tags,extended){
  const wrapper=win.gViewWrapper,search=wrapper?.search,terms=search?.virtualFolderTerms;
  if(!thunderGUnifiedLabels?.termId || extended.has(wrapper) || terms?.length!==1 || wrapper.displayedFolder?.URI!==win.gFolder?.URI)return false;
  const tag=tags.find(item=>item.key===key),label=tag && unifiedLabelKey(tag.tag);
  if(!tag || !thunderGUnifiedLabels.labels().some(item=>item.key===label))return false;
  extended.add(wrapper);
  const own=search.session.createTerm(),gmail=search.session.createTerm(),[native]=terms;
  Object.assign(own,{attrib:native.attrib,value:native.value,op:native.op,booleanAnd:true,beginsGrouping:true});
  gmail.attrib=Ci.nsMsgSearchAttrib.Custom;gmail.customId=thunderGUnifiedLabels.termId;gmail.op=Ci.nsMsgSearchOp.Is;
  const value=gmail.value;value.attrib=gmail.attrib;value.str=label;gmail.value=value;
  gmail.booleanAnd=false;gmail.endsGrouping=true;
  search.virtualFolderTerms=[own,gmail];
  return true;
}

// An open label lists the inbox copy of a message. Archive takes that copy away
// while the label still has the message: show the copy that is left. Once it is
// back in the inbox, show that copy again, so a message is always one row.
function keepArchivedInLabelView(win,mail,openKey){
  const flags=Ci.nsMsgFolderFlags,waiting=new Map(),asked=new Set(),opened=new Set();
  const chunk=200;
  let timer=null;
  const service=()=>typeof thunderGUnifiedLabels==='undefined'?null:thunderGUnifiedLabels;
  const inbox=folder=>Boolean(folder?.isSpecialFolder?.(flags.Inbox,false) && service()?.covers(folder));
  function openLabel(){
    const key=openKey();
    if(!key || key.startsWith('gmail:'))return key?.slice(6) || null;
    const tag=mail.tags.getAllTags().find(item=>item.key===key);
    return tag?unifiedLabelKey(tag.tag):null;
  }
  const nameOf=header=>header.folder.URI+'\n'+header.messageKey;
  // Everything in the list, also inside closed conversations.
  function listed(view){
    const names=new Set();
    for(let row=0;row<view.rowCount;row++){
      const header=view.getMsgHdrAt(row);if(header)names.add(nameOf(header));
      if(view.isContainer(row) && !view.isContainerOpen(row))for(const child of nativeThreadMessages(view,row))names.add(nameOf(child));
    }
    return names;
  }
  function put(view,header){
    const search=win.gViewWrapper?._syntheticView;
    if(search?.include){search.include(header);return;}
    // The Quick Filter is part of this search, but a message added by hand skips it.
    const session=win.gViewWrapper?.search?.session;
    if(!session || session.MatchHdr(header,header.folder.msgDatabase))view.QueryInterface(Ci.nsIMsgSearchNotify).onSearchHit(header,header.folder);
  }
  function take(view,header){
    win.gViewWrapper?._syntheticView?.forget?.(header);
    view.QueryInterface(Ci.nsIDBChangeListener).onHdrDeleted(header,header.threadParent,0,null);
  }
  function openConversations(view){
    const ids=new Set();
    for(let row=0;row<view.rowCount;row++)if(view.isContainer(row) && view.isContainerOpen(row))
      for(const header of nativeThreadMessages(view,row))ids.add(header.messageId);
    return ids;
  }
  // Thunderbird opens a conversation whose messages come back one by one.
  function closeConversation(view,header){
    let row=view.findIndexOfMsgHdr(header,false);
    if(row<0 || row>=view.rowCount)return;
    while(row>0 && view.getLevel(row)>0)row--;
    if(view.isContainer(row) && view.isContainerOpen(row))win.threadTree?.collapseRowAtIndex?.(row);
  }
  function settle(){
    timer=null;
    const label=openLabel(),view=win.gDBView,changed=[];
    if(!label || !view || !service()){forget();return;}
    // A list that is still loading would add the same messages again.
    if(waiting.size && win.gViewWrapper?.searching){timer=win.setTimeout(settle,50);return;}
    let open=null,names=null,left=chunk;const synced=new Map();
    for(const [key,item] of [...waiting]){
      const {server,id}=item;
      if(item.label!==label || --item.tries<0){waiting.delete(key);continue;}
      if(!synced.has(server))synced.set(server,syncedOf(server,label));
      if('synced' in item && synced.get(server)===item.synced)continue;
      const copies=service().copies(server,id),best=copies.find(header=>!service().repeated(header));
      // Thunderbird reports the move just before the message leaves the inbox.
      if(item.left && inbox(best?.folder))continue;
      // Without its own copy the label stands on another one until Gmail sends it.
      const folder=item.left && !('synced' in item) && service().find(server,label)?.folder;
      if(folder && !service().header(folder,id))asked.add(server);
      waiting.delete(key);
      if(best && labelled(best,label)){
        open ||= new Set([...openConversations(view),...opened]);names ||= listed(view);
        for(const header of copies)if(header!==best && names.has(nameOf(header)))take(view,header);
        if(!names.has(nameOf(best)))put(view,best);
        changed.push(best);
      }
      if(!--left)break;
    }
    for(const server of asked)service().renew(label,null,server);
    asked.clear();
    for(const header of changed)if(!open.has(header.messageId) && !nativeThreadMessages(view,view.findIndexOfMsgHdr(header,false)).some(other=>open.has(other.messageId)))closeConversation(view,header);
    if(waiting.size)timer=win.setTimeout(settle,50);
    else forget();
  }
  function forget(){for(const list of [waiting,asked,opened])list.clear();}
  const labelled=(header,label)=>service().labelsFor(header).some(({path})=>unifiedLabelKey(path)===label);
  const syncedOf=(server,label)=>service().find(server,label)?.synced;
  function follow(headers,left,elsewhere=false){
    const label=openLabel();if(!label)return;
    for(const header of headers)try{
      const server=header.folder?.server,id=header.messageId,key=server?.key+'\n'+id;
      if(!id || !service()?.covers(header.folder) || (left && !(inbox(header.folder) && labelled(header,label))) || (elsewhere && waiting.has(key)))continue;
      const item={server,id,left,label,tries:60};
      if(elsewhere){
        item.synced=syncedOf(server,label);item.tries=600;
        if(item.synced===undefined)continue;
        asked.add(server);
      }
      waiting.set(key,item);
    }catch(_){/* Some headers cannot be read once their message has left. */}
    // A conversation counts as open if it was before its messages left.
    if(left && waiting.size && win.gDBView)for(const id of openConversations(win.gDBView))opened.add(id);
    if(waiting.size && timer===null)timer=win.setTimeout(settle,50);
  }
  return {
    arrived(header){follow([header],false);},
    // What goes to Trash or Spam leaves its labels too.
    moved(headers,target){
      const thrown=target?.isSpecialFolder?.(flags.Trash|flags.Junk,true)?target.server:null;
      follow(Array.from(headers || []).filter(header=>!thrown || header.folder?.server!==thrown),true);
    },
    // Archived or deleted on another device: only Gmail knows which, so ask it.
    removed(headers){follow(Array.from(headers || []),true,true);},
    close(){if(timer!==null)win.clearTimeout(timer);timer=null;forget();}
  };
}

function createUnifiedLabelService(mail=MailServices,{flags=Ci.nsMsgFolderFlags,imapFolder=Ci.nsIMsgImapMailFolder,imapServer=Ci.nsIImapIncomingServer,
  notifications=Ci.nsIMsgFolderNotificationService,folderEvent=Ci.nsIFolderListener?.event,clock={setTimeout,clearTimeout},chunk=500,open=null}={}){
  const accounts=new Map(),servers=new WeakMap(),undecided=new WeakSet(),listeners=new Set();
  let closed=false,timer=null,work=null,sequence=0;
  // Changes on their way to Gmail, shown before it confirms them.
  const expected=new WeakMap();
  // Labels read from Gmail itself, by server key. Needed for those without a
  // folder, which Gmail hides from mail programs: [{id,name,members}].
  const online=new Map();
  // Messages moved to Trash or Spam here, by server. Gmail takes them out of their
  // labels at once, but a label folder keeps its copy until it is read again.
  const discarded=new WeakMap(),discardFlags=flags.Trash|flags.Junk;
  const inDiscards=folder=>folder.isSpecialFolder?folder.isSpecialFolder(discardFlags,true):Boolean(folder.flags & discardFlags);
  const isDiscarded=header=>Boolean(discarded.get(header.folder.server)?.has(header.messageId)) && !inDiscards(header.folder);
  // Counted, not timed: only the order of arrivals and folder updates matters.
  const arrivals=new Map(),arrival=(folder,id)=>folder.URI+'\n'+id;
  const query=(object,type)=>{try{return type?object?.QueryInterface?.(type) || object:object;}catch(_){return null;}};
  function isGmail(server){
    if(!server)return false;
    if(servers.has(server))return true;
    if(server.type!=='imap')return false;
    // Thunderbird learns isGMailServer only once connected. Rows drawn before
    // that rely on Gmail's own host; other hosts are asked again later.
    const gmail=/(?:^|\.)(?:gmail|googlemail)\.com$/i.test(server.hostName || '') || query(server,imapServer)?.isGMailServer===true;
    if(gmail)servers.set(server,true);else undecided.add(server);
    return gmail;
  }
  const systemFlags=flags.SentMail|flags.Drafts|flags.Trash|flags.Junk|flags.Queue|flags.Inbox|flags.Virtual|flags.ImapNoselect;
  const systemName=name=>/^(?:inbox$|\[(?:gmail|google mail)\](?:\/|$)|Thunder-G Snoozed(?:\/|$))/i.test(name);
  function labelFolder(folder){
    if(!folder || folder.isServer || (folder.flags & systemFlags))return null;
    const name=query(folder,imapFolder)?.onlineName;
    if(!name || systemName(name))return null;
    const path=[];
    for(let item=folder,depth=0;item && !item.isServer && depth<32;item=item.parent,depth++)path.unshift(item.name);
    return {name,path:path.join('/'),folder};
  }
  // Add the labels without a folder, instead of those added before.
  function attachOnline(server,entry){
    for(const label of entry.remote)entry.labels.delete(plainLabelName(label.name));
    entry.remote=[];
    const shown=new Map([...entry.labels.values()].map(label=>[unifiedLabelKey(label.path),label]));
    for(const label of shown.values())label.members=null;
    for(const item of online.get(server.key) || []){
      const known=shown.get(unifiedLabelKey(item.name));
      // Used until the folder has been read here.
      if(known){known.members=item.members;continue;}
      const label={name:item.name,path:item.name,folder:null,id:item.id,members:item.members,ready:Boolean(item.members),failed:!item.members,synced:item.synced || 0};
      entry.labels.set(plainLabelName(label.name),label);entry.remote.push(label);
    }
  }
  function account(server){
    let entry=accounts.get(server);
    if(entry)return entry;
    entry={labels:new Map(),byURI:new Map(),messages:new Map(),others:[],remote:[],copies:new Map()};
    for(const folder of server.rootFolder.descendants){
      const label=labelFolder(folder);
      if(!label){
        if(!folder.isServer && !(folder.flags & (flags.Trash|flags.Junk|flags.Queue|flags.Virtual|flags.ImapNoselect)) && !/^Thunder-G Snoozed/i.test(folder.name))entry.others.push({folder,rank:rankOf(folder)});
        continue;
      }
      Object.assign(label,{ready:false,synced:0});
      entry.labels.set(plainLabelName(label.name),label);entry.byURI.set(folder.URI,label);
    }
    entry.others.sort((a,b)=>a.rank-b.rank);
    attachOnline(server,entry);
    accounts.set(server,entry);schedule();
    return entry;
  }
  // Which copy of a message to list first when Gmail shows it in several folders.
  function rankOf(folder){
    const has=(...names)=>names.some(name=>folder.flags & (flags[name] || 0));
    return has('Inbox')?0:has('SentMail','Drafts')?1:has('Archive','AllMail')?3:4;
  }
  function add(entry,label,messageId){
    if(!messageId)return;
    if(!entry.messages.has(messageId))entry.messages.set(messageId,new Set());
    entry.messages.get(messageId).add(label);
  }
  function remove(entry,label,messageId){
    const labels=entry.messages.get(messageId);
    if(labels?.delete(label) && !labels.size)entry.messages.delete(messageId);
  }
  // Read one label folder at a time from the local summaries, in short steps.
  function* read(entry,label){
    // Zero until the folder has been opened or synchronized at least once.
    if(!label.folder.msgDatabase?.dBFolderInfo?.imapUidValidity)return false;
    let count=0;
    for(const header of label.folder.messages){
      add(entry,label,header.messageId);
      if(++count%chunk===0)yield;
    }
    return true;
  }
  function* readAll(){
    for(const entry of accounts.values())for(const label of entry.labels.values()){
      if(!label.folder || label.ready || label.failed)continue;
      try{label.ready=yield* read(entry,label);if(!label.ready)label.failed=true;}
      catch(_){label.failed=true;/* An unavailable summary leaves the message's own data in use. */}
      yield;
    }
  }
  function schedule(){
    if(closed || timer!==null)return;
    timer=clock.setTimeout(()=>{
      timer=null;if(closed)return;
      work ||= readAll();
      if(!work.next().done){schedule();return;}
      work=null;changed();
      // A folder may have arrived after its turn.
      if([...accounts.values()].some(entry=>[...entry.labels.values()].some(label=>!label.ready && !label.failed)))schedule();
    },0);
  }
  // The revision moves only when some message may have gained or lost a label.
  let notice=null,revision=0;
  function changed(labels=true){
    if(labels)revision++;
    if(closed || notice!==null)return;
    notice=clock.setTimeout(()=>{notice=null;if(!closed)for(const listener of [...listeners])listener();},50);
  }
  const labelOf=folder=>{const entry=accounts.get(folder?.server);return entry && {entry,label:entry.byURI.get(folder.URI)};};
  const folderListener={
    msgAdded(header){
      const found=labelOf(header?.folder);if(!found)return;
      if(arrivals.size>5000)arrivals.clear();
      arrivals.set(arrival(header.folder,header.messageId),++sequence);
      found.entry.copies.delete(header.messageId);
      // Back from Trash, with Undo or in Gmail.
      if(isDiscarded(header)){discarded.get(header.folder.server).delete(header.messageId);if(api.labelsFor(header).length)changed();}
      if(found.label){
        const list=expected.get(header.folder.server)?.get(header.messageId),key=unifiedLabelKey(found.label.path);
        if(list?.get(key)?.done)list.delete(key);
        add(found.entry,found.label,header.messageId);changed();}
      else if(found.entry.remote.length)changed();
    },
    msgsDeleted(headers){
      let any=false;
      for(const header of headers){const found=labelOf(header?.folder);if(found?.label){remove(found.entry,found.label,header.messageId);any=true;}}
      if(any)changed();
    },
    msgsMoveCopyCompleted(move,headers,destination){
      const server=destination?.server;
      if(!move || !isGmail(server) || !destination.isSpecialFolder(discardFlags,true))return;
      if(!discarded.has(server))discarded.set(server,new Set());
      const gone=discarded.get(server);let any=false;
      for(const header of headers || []){
        if(!header.messageId || header.folder?.server!==server)continue;
        any ||= api.labelsFor(header).length>0;
        gone.add(header.messageId);
      }
      if(any)changed();
    },
    folderAdded(folder){if(accounts.delete(folder?.server)){changed();api.remote?.changed();}},
    folderDeleted(folder){if(accounts.delete(folder?.server)){changed();api.remote?.changed();}},
    folderRenamed(before,after){if(accounts.delete(after?.server || before?.server)){changed();api.remote?.changed();}},
  };
  const events=notifications?notifications.msgAdded|notifications.msgsDeleted|notifications.folderAdded|notifications.folderDeleted|notifications.folderRenamed|notifications.msgsMoveCopyCompleted:0;
  const loadListener={onFolderEvent(folder,event){
    if(event!=='FolderLoaded')return;
    // A server recognized just now has rows that were drawn without labels.
    if(undecided.has(folder?.server) && isGmail(folder.server)){undecided.delete(folder.server);changed();}
    const found=labelOf(folder);if(!found?.label)return;
    found.label.synced=++sequence;
    if(!found.label.ready){found.label.failed=false;schedule();}else changed();
  }};
  mail.mfn?.addListener?.(folderListener,events);
  if(folderEvent!=null)mail.mailSession?.AddFolderListener?.(loadListener,folderEvent);
  function headerIn(folder,messageId){try{return folder.msgDatabase?.getMsgHdrForMessageID?.(messageId) || null;}catch(_){return null;}}
  const holds=(folder,messageId)=>headerIn(folder,messageId)!==null;
  // Thunderbird does not store Gmail's number and labels with every message it
  // downloads, often not in the inbox. The copy in All Mail has them.
  function stored(header){
    const own={number:gmailMessageId(header),list:header.getStringProperty?.('X-GM-LABELS') || '',folder:header.folder},server=header.folder?.server,id=header.messageId;
    if(own.number || own.list || !id || !server)return own;
    const {copies}=account(server);
    if(copies.has(id))return copies.get(id);
    const folder=api.allMail(server),copy=folder && folder.URI!==header.folder.URI && headerIn(folder,id);
    if(!copy)return own;
    const found={number:gmailMessageId(copy),list:copy.getStringProperty?.('X-GM-LABELS') || '',folder};
    if(found.number)copies.set(id,found);
    return found;
  }
  // Search terms cannot be removed, so each run registers its own.
  let termId=null;
  if(mail.filters?.addCustomTerm && typeof Ci!=='undefined' && Ci.nsMsgSearchOp){
    termId='thunder-g-gmail-label-'+Date.now()+'-'+Math.random().toString(36).slice(2,8);
    mail.filters.addCustomTerm({id:termId,name:'Thunder-G Gmail label',needsBody:false,
      getEnabled:()=>false,getAvailable:()=>false,getAvailableOperators:()=>[Ci.nsMsgSearchOp.Is],
      match:(header,value)=>!closed && api.labelsFor(header).some(label=>unifiedLabelKey(label.path)===value) && !api.repeated(header)});
  }
  const api={
    termId,open,writer:null,
    covers:folder=>isGmail(folder?.server),
    // Gmail handles labels in Trash and Spam differently, and replaces a draft
    // on every save. Those messages keep using tags.
    canEdit:folder=>isGmail(folder?.server) && !folder.isSpecialFolder(flags.Trash|flags.Junk|flags.Queue|flags.Drafts|flags.Virtual,true),
    find(server,path){const key=unifiedLabelKey(path);return [...account(server).labels.values()].find(label=>unifiedLabelKey(label.path)===key) || null;},
    servers:()=>[...mail.accounts.allServers].filter(isGmail),
    refresh:()=>changed(false),
    get revision(){return revision;},
    // Gmail's own labels and who has them, or null to go back to folders only.
    setOnline(server,labels){
      const before=new Map((online.get(server.key) || []).map(item=>[item.id,item]));
      const same=labels?.length===before.size && labels.every(({id,name,members})=>{
        const old=before.get(id);
        return old?.name===name && (old.members===members || (old.members && members && old.members.size===members.size && [...members].every(message=>old.members.has(message))));
      });
      if(labels)online.set(server.key,labels);else online.delete(server.key);
      for(const item of labels || []){
        if(!item.members || item.synced)continue;
        // Just read: from now on this decides, except for messages that arrive later.
        item.synced=++sequence;
        for(const list of expected.get(server)?.values() || [])if(list.get(unifiedLabelKey(item.name))?.done)list.delete(unifiedLabelKey(item.name));
      }
      if(accounts.has(server))attachOnline(server,accounts.get(server));
      changed(!same);
    },
    online:server=>online.get(server.key) || [],
    connected:server=>online.has(server.key),
    remote:null,
    // Every folder whose messages can carry labels, best placed copies first.
    folders:server=>{const entry=account(server);return [...entry.others.map(other=>other.folder),...[...entry.labels.values()].map(label=>label.folder)].filter(folder=>folder && api.canEdit(folder));},
    // Folders that only repeat a label, and parents that hold nothing else. An
    // archive or templates folder is a label too, but has a use of its own.
    folderURIs(){
      const found=new Set();if(closed)return found;
      for(const server of api.servers()){
        const {byURI}=account(server),folders=[...server.rootFolder.descendants];
        for(const folder of folders){
          if(byURI.has(folder.URI)){if(!(folder.flags & ((flags.Archive || 0)|(flags.Templates || 0))))found.add(folder.URI);continue;}
          if(folder.isServer || !(folder.flags & flags.ImapNoselect) || systemName(query(folder,imapFolder)?.onlineName || folder.name))continue;
          const below=folders.filter(item=>item.URI.startsWith(folder.URI+'/'));
          if(below.length && below.every(item=>byURI.has(item.URI) || (item.flags & flags.ImapNoselect)))found.add(folder.URI);
        }
      }
      return found;
    },
    ready:server=>[...account(server).labels.values()].every(label=>label.ready || label.failed),
    // Whether Gmail's list, stored with the message, has a label not shown now.
    had(header,key){const {labels}=account(header.folder.server);return parseGmailLabels(stored(header).list).some(name=>unifiedLabelKey(labels.get(plainLabelName(name))?.path ?? plainLabelName(name))===key);},
    system:systemName,
    // Only Gmail's own All Mail: any folder can be the user's archive folder.
    allMail:server=>account(server).others.find(other=>other.folder.flags & flags.AllMail)?.folder || null,
    header:headerIn,
    number:header=>header?stored(header).number:'',
    // Opening a label asks Gmail for its messages, like opening a folder does.
    renew(path,window=null,only=null){
      for(const server of only?[only]:api.servers()){
        const label=api.find(server,path);if(!label)continue;
        try{(label.folder || api.allMail(server))?.updateFolder?.(window);}catch(_){/* Offline: the local messages are shown. */}
        const id=label.id || api.online(server).find(item=>unifiedLabelKey(item.name)===unifiedLabelKey(path))?.id;
        if(id && !(label.folder && label.ready))api.remote?.renew?.(server,{id});
      }
    },
    // The best placed copy of a message, wherever it is now.
    locate(server,id,preferred){
      const entry=account(server),held=preferred && headerIn(preferred,id);
      if(held)return held;
      for(const folder of [...entry.others.map(other=>other.folder),...[...entry.messages.get(id) || []].map(label=>label.folder)]){
        const found=headerIn(folder,id);if(found)return found;
      }
      return null;
    },
    // Returns the ticket to settle once Gmail answers. A later change of the same
    // label, such as Undo, replaces what is shown but not what has happened.
    expect(server,id,path,present){
      if(!expected.has(server))expected.set(server,new Map());
      const messages=expected.get(server),ticket={server,id,path,present,done:false};
      if(!messages.has(id))messages.set(id,new Map());
      messages.get(id).set(unifiedLabelKey(path),ticket);changed();
      return ticket;
    },
    settle(ticket,accepted){
      if(closed)return;
      const {server,id,path,present}=ticket,entry=account(server),label=api.find(server,path);
      if(accepted && label?.folder){
        if(present)add(entry,label,id);
        else{remove(entry,label,id);label.synced=++sequence;}
      }
      const messages=expected.get(server),list=messages?.get(id),key=unifiedLabelKey(path);
      if(list?.get(key)===ticket){
        // Until the label folder has been read, the stored list would still win.
        if(accepted && label && !label.ready && (!present || !label.folder))ticket.done=true;
        else{list.delete(key);if(!list.size)messages.delete(id);}
      }
      changed();
    },
    // Every label of the connected Gmail accounts, once per path.
    labels(){
      const found=new Map();
      if(closed)return [];
      for(const server of mail.accounts?.allServers || []){
        if(!isGmail(server))continue;
        const entry=account(server);
        for(const {path} of entry.labels.values()){
          const key=unifiedLabelKey(path);if(!found.has(key))found.set(key,{key,path});
        }
      }
      return [...found.values()].sort((a,b)=>a.path.localeCompare(b.path));
    },
    // Every copy of a message that a list may show.
    copies(server,id){
      if(closed || !id || !isGmail(server))return [];
      const entry=account(server),folders=[...entry.others.map(({folder})=>folder),...[...entry.messages.get(id) || []].map(({folder})=>folder)];
      return folders.map(folder=>folder && headerIn(folder,id)).filter(Boolean);
    },
    // Gmail archives by taking a message out of the inbox. Its other copies only
    // stand for labels: moving one of those would take that label away.
    archived(header){
      const folder=header?.folder;
      return isGmail(folder?.server) && !folder.isSpecialFolder(flags.Inbox|flags.Trash|flags.Junk|flags.Queue|flags.Drafts|flags.Virtual,true) && !/^Thunder-G Snoozed/i.test(folder.name);
    },
    // True when a better placed folder already lists the same message.
    repeated(header){
      const server=header?.folder?.server,id=header?.messageId;
      if(closed || !id || !isGmail(server))return false;
      const entry=account(server),own=entry.byURI.get(header.folder.URI),labelled=[...entry.messages.get(id) || []];
      const rank=own?2:entry.others.find(other=>other.folder.URI===header.folder.URI)?.rank ?? 4;
      for(const other of entry.others){
        if(other.folder.URI===header.folder.URI || (own && other.rank>rank))break;
        if(holds(other.folder,id))return true;
      }
      if(!labelled.length || rank<2)return false;
      return own?labelled.sort((a,b)=>a.name.localeCompare(b.name))[0]!==own:true;
    },
    labelsFor(header){
      const server=header?.folder?.server;
      if(closed || !isGmail(server) || isDiscarded(header))return [];
      const entry=account(server),labels=new Map();
      for(const label of entry.messages.get(header.messageId) || [])labels.set(label.name,label);
      const {number:id,list,folder:source}=stored(header);
      if(id)for(const label of entry.labels.values())if((!label.folder || !label.ready) && label.members?.has(id))labels.set(label.name,label);
      // Thunderbird stores Gmail's list once, when it downloads the message.
      // A label folder read since then knows better whether it still applies.
      for(const name of parseGmailLabels(list)){
        if(systemName(name))continue;
        // Unknown: Gmail deleted or renamed the label since then, or hides it from
        // mail programs. The list alone cannot tell, so do not show it.
        const label=entry.labels.get(plainLabelName(name));
        if(!label || labels.has(label.name))continue;
        // Gmail's own answer, where there is one, is newer than the list.
        if((!label.ready && !label.members) || (arrivals.get(arrival(source,header.messageId)) || 0)>label.synced)labels.set(name,label);
      }
      for(const [key,{path,present}] of expected.get(server)?.get(header.messageId) || []){
        const known=[...labels.values()].filter(label=>unifiedLabelKey(label.path)===key);
        if(!present)for(const label of known)labels.delete(label.name);
        else if(!known.length){const label=api.find(server,path) || {name:path,path,folder:null};labels.set(label.name,label);}
      }
      return [...labels.values()].map(({name,path,folder})=>({name,path,folder})).sort((a,b)=>a.path.localeCompare(b.path));
    },
    subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},
    close(){
      closed=true;api.writer?.close();
      if(timer!==null)clock.clearTimeout(timer);if(notice!==null)clock.clearTimeout(notice);
      timer=notice=work=null;
      mail.mfn?.removeListener?.(folderListener);
      if(folderEvent!=null)mail.mailSession?.RemoveFolderListener?.(loadListener);
      listeners.clear();accounts.clear();online.clear();arrivals.clear();
    }
  };
  return api;
}
