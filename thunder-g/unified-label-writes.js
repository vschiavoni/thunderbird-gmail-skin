// Change the labels of Gmail messages. IMAP has no command for it that
// Thunderbird can send, but Gmail treats a label as a folder: copying a message
// there adds the label, and moving it from there to All Mail removes only that
// label, exactly like Archive does for the Inbox. Nothing is ever deleted.
function createGmailLabelWriter(service,{copy=MailServices.copy,imap=MailServices.imap,subscribable=typeof Ci==='undefined'?null:Ci.nsISubscribableServer,clock={setTimeout,clearTimeout},timeout=20000,
  offline=()=>Services.io.offline,msgWindow=()=>Services.wm.getMostRecentWindow('mail:3pane')?.msgWindow || null,
  imapFolder=typeof Ci==='undefined'?null:Ci.nsIMsgImapMailFolder,imapServer=typeof Ci==='undefined'?null:Ci.nsIImapIncomingServer}={}){
  const queues=new Map(),moved=new Set();let closed=false;
  const identity=header=>header.folder?.URI+'\n'+header.messageKey;
  const pause=ms=>new Promise(resolve=>clock.setTimeout(resolve,ms));
  async function until(test,limit=timeout){
    for(let spent=0;;spent+=100){
      const value=test();if(value)return value;
      if(closed || spent>=limit)return null;
      await pause(100);
    }
  }
  // Thunderbird can merge requests and then never report back: stop as soon as
  // the wanted state is there, or when it answers, or after a while.
  async function update(folder,ready=()=>false){
    let answered=false;
    try{(imapFolder?folder.QueryInterface(imapFolder):folder).updateFolderWithListener(null,{OnStartRunningUrl(){},OnStopRunningUrl(){answered=true;}});}catch(_){return;}
    for(let spent=0;!closed && !answered && !ready() && spent<timeout/2;spent+=100)await pause(100);
  }
  // Without MOVE, Thunderbird copies and then deletes, and what Gmail does with
  // a deleted message depends on the account. Then leave the label alone.
  function moves(server){
    try{return Math.floor((imapServer?server.QueryInterface(imapServer):server).getCapability()/2**30)%2===1;}catch(_){return false;}
  }
  function transfer(source,headers,target,move){
    return new Promise((resolve,reject)=>{
      const ids=move?headers.map(identity):[];for(const id of ids)moved.add(id);
      const fail=()=>{for(const id of ids)moved.delete(id);reject(new Error(gmText("Gmail did not accept the label change.")));};
      const timer=clock.setTimeout(fail,timeout*3);
      const listener={onStartCopy(){},onProgress(){},setMessageKey(){},getMessageId(){return null;},
        onStopCopy(status){clock.clearTimeout(timer);if(status)fail();else resolve();}};
      try{copy.copyMessages(source,headers,target,move,listener,msgWindow(),false);}catch(_){clock.clearTimeout(timer);fail();}
    });
  }
  // Gmail hides some labels from IMAP. Those are changed through its own service.
  const hidden=label=>Boolean(label && !label.folder);
  const parents=path=>{const parts=path.split('/');return parts.slice(1).map((_,index)=>parts.slice(0,index+1).join('/'));};
  const inside=(path,parent)=>unifiedLabelKey(path).startsWith(unifiedLabelKey(parent)+'/');
  function remote(){if(!service.remote)throw new Error(gmText("Gmail did not accept the label change."));return service.remote;}
  async function create(server,path){
    const known=parents(path).some(parent=>hidden(service.find(server,parent)));
    // Gmail's own service takes any name. As folders, Gmail refuses some or does
    // not show them to Thunderbird, such as names with emoji.
    if(known || (service.remote && service.connected(server))){
      for(const name of [...parents(path),path])if(!service.find(server,name))await remote().create(server,name);
      const made=service.find(server,path);
      if(!made)throw new Error(gmText("Gmail did not accept the label change."));
      return made;
    }
    let parent=server.rootFolder,made='',label=null;
    for(const part of path.split('/')){
      made=made?made+'/'+part:part;label=service.find(server,made);
      // Gmail can list a parent that is not a label itself.
      const known=label?.folder || (made!==path && [...parent.subFolders || []].find(folder=>unifiedLabelKey(folder.name)===unifiedLabelKey(part)));
      if(known){parent=known;continue;}
      try{parent.createSubfolder(part,msgWindow());}catch(_){/* Reported below. */}
      label=await until(()=>service.find(server,made),timeout/2);
      if(!label)throw new Error(gmText("Gmail did not create the label $1. If Gmail already has it, turn on Show in IMAP for it: Settings, Labels.",path));
      parent=label.folder;
    }
    return label;
  }
  const waiting=header=>Boolean(header?.getUint32Property?.('pseudoHdr'));
  // Folder commands of Thunderbird's own IMAP service, without its Trash detour.
  function command(send){
    return new Promise((resolve,reject)=>{
      const fail=()=>reject(new Error(gmText("Gmail did not accept the label change.")));
      const timer=clock.setTimeout(fail,timeout);
      try{send({OnStartRunningUrl(){},OnStopRunningUrl(_url,status){clock.clearTimeout(timer);if(status)fail();else resolve();}},msgWindow());}
      catch(_){clock.clearTimeout(timer);fail();}
    });
  }
  // Sublabels on the server, also those Thunderbird does not show.
  function hasSublabels(server,path){
    return new Promise((resolve,reject)=>{
      const target=subscribable?server.QueryInterface(subscribable):server;
      const done=answer=>{clock.clearTimeout(timer);try{target.subscribeListener=null;}catch(_){}answer();};
      const fail=()=>done(()=>reject(new Error(gmText("Gmail did not accept the label change."))));
      const timer=clock.setTimeout(fail,timeout);
      try{
        target.subscribeListener={OnItemDiscovered(){},OnDonePopulating(){done(()=>{try{resolve(target.hasChildren(path));}catch(error){reject(error);}});}};
        target.startPopulating(msgWindow(),true,false);
      }catch(_){fail();}
    });
  }
  const online=()=>{if(offline())throw new Error(gmText("Connect to the internet to change Gmail labels."));};
  function enqueue(server,task){
    const job=(queues.get(server) || Promise.resolve()).then(task);
    queues.set(server,job.catch(()=>{}));
    return job;
  }
  function byFolder(headers){
    const groups=new Map();
    for(const header of headers){
      const uri=header.folder.URI;
      if(!groups.has(uri))groups.set(uri,{folder:header.folder,headers:[]});
      groups.get(uri).headers.push(header);
    }
    return groups.values();
  }
  async function run(server,ids,path,add,settle){
    online();
    let label=service.find(server,path);
    if(!label && !add){for(const id of ids.keys())settle(id,true);return;}
    if(!label){label=await create(server,path);if(typeof thunderGLabelColorSync!=='undefined')thunderGLabelColorSync?.changed();}
    // Through Gmail's own service when connected: one request, whatever the name.
    const listed=service.online(server).find(item=>unifiedLabelKey(item.name)===unifiedLabelKey(label.path));
    if(hidden(label) || (service.remote && listed)){
      const known=new Map();
      for(const [id,folder] of ids){const number=service.number(service.locate(server,id,folder));if(number)known.set(id,number);}
      try{
        if(known.size)await remote().assign(server,listed || label,[...known.values()],add);
        for(const id of known.keys())settle(id,true);
        ids=new Map([...ids].filter(([id])=>!known.has(id)));
        if(known.size && label.folder)void update(label.folder);
      }catch(error){if(hidden(label))throw error;/* Try with the folder below. */}
      if(hidden(label) || !ids.size)return;
    }
    const allMail=add?null:service.allMail(server);
    if(!add && !allMail)throw new Error(gmText("To remove Gmail labels, turn on Show in IMAP for All Mail in Gmail: Settings, Labels."));
    const inLabel=id=>service.header(label.folder,id);
    // The label folder may not have been read yet, or not since the last change.
    const read=()=>[...ids.keys()].every(id=>inLabel(id) && !waiting(inLabel(id)));
    if(!add && !(read() && moves(server)))await update(label.folder,()=>read() && moves(server));
    if(!add && !moves(server))throw new Error(gmText("Gmail did not accept the label change."));
    const headers=[];
    for(const [id,folder] of ids){
      const held=inLabel(id);
      if(add?held:!held){settle(id,true);continue;}
      const header=add?service.locate(server,id,folder):held;
      if(header)headers.push(header);
    }
    for(const group of byFolder(headers)){
      const list=group.headers.map(header=>[header.messageId,header]);
      await transfer(group.folder,list.map(([,header])=>header),add?label.folder:allMail,!add);
      for(const [id] of list)settle(id,true);
    }
    // Read the new copies without holding back the next change.
    if(add)void update(label.folder,()=>true);
  }
  return {
    // One change at a time for each account, so Undo always follows its change.
    change(server,ids,path,add){
      const open=new Map([...ids.keys()].map(id=>[id,service.expect(server,id,path,add)]));
      const settle=(id,done)=>{const ticket=open.get(id);if(open.delete(id))service.settle(ticket,done);};
      return enqueue(server,()=>run(server,ids,path,add,settle).then(()=>{
        if(open.size)throw new Error(gmText("Some messages are no longer available. Check their labels and try again."));
      }).finally(()=>{for(const id of [...open.keys()])settle(id,false);}));
    },
    // Rename or move a label; Gmail takes its sublabels along.
    rename(server,from,to){
      return enqueue(server,async()=>{
        online();
        const label=service.find(server,from);if(!label || label.path===to)return;
        const taken=service.find(server,to);
        if(taken && taken!==label)throw new Error(gmText("A label with that path already exists."));
        const above=parents(to).map(parent=>service.find(server,parent));
        if(hidden(label) || above.some(hidden)){await remote().rename(server,label.path,to);return;}
        const parts=path=>{const at=path.lastIndexOf('/');return [path.slice(0,Math.max(at,0)),path.slice(at+1)];};
        const join=(parent,name)=>parent?parent+'/'+name:name;
        const [oldParent,oldName]=parts(label.path),[parent,name]=parts(to);
        // Thunderbird renames and moves in two steps. Each must show up here.
        async function step(path,next,send){
          const found=service.find(server,path);if(!found)throw new Error(gmText("Gmail did not accept the label change."));
          await command((listener,window)=>send(found.folder,listener,window));
          if(!await until(()=>{const now=service.find(server,next);return now && (now.path===next || now.folder!==found.folder);},timeout/4))throw new Error(gmText("Gmail did not accept the label change."));
        }
        const rename=(path,next)=>step(path,next,(folder,listener,window)=>imap.renameLeaf(folder,parts(next)[1],listener,window));
        const move=async(path,next)=>{
          const above=parts(next)[0],target=above?(service.find(server,above) || await create(server,above)).folder:server.rootFolder;
          await step(path,next,(folder,listener,window)=>imap.moveFolder(folder,target,listener,window));
        };
        const renamed=()=>{if(service.online(server).length)service.setOnline(server,service.online(server).map(item=>
          unifiedLabelKey(item.name)===unifiedLabelKey(from) || inside(item.name,from)?{...item,name:to+item.name.slice(from.length)}:item));};
        if(unifiedLabelKey(oldParent)===unifiedLabelKey(parent)){await rename(label.path,to);renamed();return;}
        if(oldName===name){await move(label.path,to);renamed();return;}
        const between=join(oldParent,name),free=!service.find(server,between);
        const [half,first,second]=free?[between,rename,move]:[join(parent,oldName),move,rename],before=label.path;
        await first(before,half);
        try{await second(half,to);}
        catch(error){await first(half,before).catch(()=>{});throw error;}
        renamed();
      });
    },
    // Delete a label, never its messages. Thunderbird would delete sublabels too.
    erase(server,path){
      return enqueue(server,async()=>{
        online();
        const label=service.find(server,path);if(!label)return;
        if(service.online(server).some(item=>inside(item.name,label.path)))throw new Error(gmText("“$1” has sublabels in Gmail. Move or remove them first.",label.path));
        if(hidden(label)){await remote().erase(server,label);return;}
        const {folder}=label;
        if([...folder.subFolders || []].length || await hasSublabels(server,label.name))throw new Error(gmText("“$1” has sublabels in Gmail. Move or remove them first.",label.path));
        await command((listener,window)=>imap.deleteFolder(folder,listener,window));
        if(service.online(server).length)service.setOnline(server,service.online(server).filter(item=>unifiedLabelKey(item.name)!==unifiedLabelKey(label.path)));
        // The server is done; forget Thunderbird's local copy of the folder.
        if(service.find(server,path))folder.parent?.propagateDelete(folder,true);
      });
    },
    // To Thunderbird, removing a label looks like archiving. This tells them apart.
    removed:messages=>Boolean(messages?.length) && Array.from(messages).every(header=>moved.has(identity(header))),
    close(){closed=true;queues.clear();moved.clear();}
  };
}

// Plan one label change for the Gmail messages among the given ones. The rest
// keep using Thunderbird tags. Null when Gmail labels are not shown.
function gmailLabelEdit(messages,key,add){
  const service=thunderGUnifiedLabels;
  if(!service?.writer)return null;
  const tag=MailServices.tags.getAllTags().find(item=>item.key===key);
  const path=tag?tag.tag.replace(/^gmail-labels\//i,''):service.labels().find(label=>'gmail:'+label.key===key)?.path;
  if(!path)return null;
  const covers=header=>Boolean(header.messageId) && service.canEdit(header.folder);
  const label=unifiedLabelKey(path),mine=messages.filter(covers),servers=new Map();
  for(const header of mine){
    const has=service.labelsFor(header).some(item=>unifiedLabelKey(item.path)===label);
    // A tag set before is no reason to skip: Gmail does not show it.
    if(add===has)continue;
    const server=header.folder.server;
    if(!servers.has(server))servers.set(server,new Map());
    if(!servers.get(server).has(header.messageId))servers.get(server).set(header.messageId,header.folder);
  }
  const run=adding=>Promise.all([...servers].map(([server,ids])=>service.writer.change(server,ids,path,adding)));
  return {path,covers,isTag:Boolean(tag),pending:servers.size>0,start:()=>run(add),undo:()=>run(!add)};
}
// A label known only from Gmail needs a tag before other accounts can use it.
function tagKeyForLabel(path,service=MailServices.tags){
  if(!service.getKeyForTag(path))service.addTag(path,'','');
  return service.getKeyForTag(path);
}

// What the sidebar menu edits: Thunderbird's tags, plus the labels that exist only
// in Gmail. A change to a label that both have applies to both.
function createLabelDefinitions(tags,prefs,report=()=>{}){
  const unified=()=>thunderGUnifiedLabels?.writer?thunderGUnifiedLabels:null;
  const all=()=>{const list=tags.getAllTags();return unified()?[...list,...gmailSidebarLabels(list)]:list;};
  const gmailPath=item=>item.gmail || item.tag.replace(/^gmail-labels\//i,'');
  const holding=path=>unified()?.servers().filter(server=>unified().find(server,path)) || [];
  let renames=new Map(),queued=false;
  function moveKey(from,to){
    if(from===to)return;
    const color=gmailLabelColors(prefs)[from.slice(6)];
    if(color){setGmailLabelColor(from.slice(6),'',true,prefs);setGmailLabelColor(to.slice(6),color.color,color.own,prefs);}
    const text=prefs.getStringPref(LABEL_TEXT_PREF+from,'');
    if(text){prefs.setStringPref(LABEL_TEXT_PREF+to,text);prefs.clearUserPref(LABEL_TEXT_PREF+from);}
    const mode=sidebarLabelModes(prefs).get(from);
    if(mode){setSidebarLabelMode(prefs,from,'show');setSidebarLabelMode(prefs,to,mode);}
    const hidden=hiddenMessageLabelKeys(prefs);
    if(hidden.delete(from))prefs.setStringPref(HIDDEN_MESSAGE_LABELS_PREF,JSON.stringify([...hidden,to]));
  }
  async function rename(){
    const items=[...renames.values()].filter(item=>item.from!==item.to);renames=new Map();queued=false;
    const below=(path,parent)=>unifiedLabelKey(path).startsWith(unifiedLabelKey(parent)+'/');
    try{
      for(const server of unified()?.servers() || []){
        const here=items.filter(item=>unified()?.find(server,item.from));
        // Gmail moves sublabels with their parent.
        for(const item of here)if(!here.some(other=>other!==item && below(item.from,other.from)))await unified().writer.rename(server,item.from,item.to);
      }
      for(const {key,to} of items)if(key.startsWith('gmail:'))moveKey(key,'gmail:'+unifiedLabelKey(to));
    }catch(error){
      for(const {key,before} of items)if(!key.startsWith('gmail:'))tags.setTagForKey(key,before);
      report(error);
    }
    unified()?.refresh();
  }
  return {
    getAllTags:all,
    getKeyForTag:name=>tags.getKeyForTag(name),
    addTag:(name,color,ordinal)=>tags.addTag(name,color,ordinal),
    inGmail:item=>holding(gmailPath(item)).length>0,
    setTagForKey(key,name){
      const item=all().find(tag=>tag.key===key);
      if(!key.startsWith('gmail:'))tags.setTagForKey(key,name);
      if(!item || !unified())return;
      // Collected first: a parent and its sublabels are one change in Gmail, and
      // a failed plan takes its names back before anything is sent.
      const to=name.replace(/^gmail-labels\//i,''),known=renames.get(key);
      if(known)known.to=to;else renames.set(key,{key,before:item.tag,from:gmailPath(item),to});
      if(!queued){queued=true;Promise.resolve().then(rename);}
    },
    setColorForKey(key,color){
      if(!key.startsWith('gmail:')){tags.setColorForKey(key,color);return;}
      setGmailLabelColor(key.slice(6),color,true,prefs);unified()?.refresh();thunderGLabelColorSync?.changed();
    },
    // Gmail first: if it refuses, the label stays everywhere.
    deleteKey(key){
      const item=all().find(tag=>tag.key===key),servers=item?holding(gmailPath(item)):[];
      const finish=()=>{if(!key.startsWith('gmail:'))tags.deleteKey(key);else setGmailLabelColor(key.slice(6),'',true,prefs);unified()?.refresh();};
      if(!servers.length){finish();return Promise.resolve();}
      return Promise.all(servers.map(server=>unified().writer.erase(server,gmailPath(item)))).then(finish,error=>{report(error);unified()?.refresh();});
    }
  };
}
