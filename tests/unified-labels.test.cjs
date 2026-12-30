const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../thunder-g',name),'utf8');
const FLAGS={SentMail:1,Drafts:2,Trash:4,Junk:8,Queue:16,Inbox:32,Virtual:64,ImapNoselect:128,Archive:256,AllMail:512};
const list=value=>JSON.parse(JSON.stringify(value));
function load(){
  const scope=require('./localization-context.cjs').createContext({atob,console});
  vm.runInContext(read('labels.js')+'\n'+read('label-navigation.js')+'\n'+read('label-menu.js')+'\n'+read('unified-labels.js')+'\n'+read('gmail-label-colors.js'),scope);return scope;
}
const tag=(key,name,color='#112233')=>({key,tag:name,color});

function gmail({type='imap',isGMailServer=true}={}){
  const server={type,isGMailServer},root={isServer:true,server,descendants:[]};server.rootFolder=root;
  const folder=(onlineName,{ids=[],flags=0,synced=true,parent=root}={})=>{
    const item={URI:'imap://test/'+onlineName,onlineName,name:onlineName.split('/').pop(),flags,parent,server,opened:0,writes:0,
      get messages(){item.opened++;return ids.map(id=>({messageId:id,folder:item}));},msgDatabase:{dBFolderInfo:{imapUidValidity:synced?7:0}},
      sync(value){synced=true;item.msgDatabase.dBFolderInfo.imapUidValidity=7;ids=value;}};
    root.descendants.push(item);return item;
  };
  return {server,folder};
}
const header=(folder,messageId,labels='',keywords='')=>({folder,messageId,getStringProperty:name=>name==='X-GM-LABELS'?labels:name==='keywords'?keywords:'',setStringProperty(){throw Error('read-only');}});
function service(scope,allServers=[]){
  const jobs=[],hooks={};
  const mail={accounts:{allServers},mfn:{addListener(l){hooks.mfn=l;},removeListener(){hooks.mfn=null;}},mailSession:{AddFolderListener(l){hooks.load=l;},RemoveFolderListener(){hooks.load=null;}}};
  const api=scope.createUnifiedLabelService(mail,{flags:FLAGS,imapFolder:null,imapServer:null,notifications:{msgAdded:1,msgsDeleted:2,folderAdded:4,folderDeleted:8,folderRenamed:16},folderEvent:1,chunk:2,
    clock:{setTimeout(fn){const job={fn};jobs.push(job);return job;},clearTimeout(job){const at=jobs.indexOf(job);if(at>=0)jobs.splice(at,1);}}});
  return {api,hooks,jobs,run(){let steps=0;while(jobs.length){jobs.shift().fn();assert.ok(++steps<500,'background reading ends');}return steps;},
    names:message=>list(api.labelsFor(message).map(label=>label.path))};
}

test('Gmail label lists are read with quotes, nesting, accents and system markers',()=>{
  const scope=load();
  assert.deepEqual(list(scope.parseGmailLabels('"Caf&AOk- \\"one\\"" Family/Trips "\\\\Inbox" \\Sent "Two words"')),['Caf&AOk- "one"','Family/Trips','Two words']);
  assert.deepEqual(list(scope.parseGmailLabels('')),[]);assert.deepEqual(list(scope.parseGmailLabels(undefined)),[]);
});

test('the same path is one label, whichever side it comes from',()=>{
  const scope=load(),tags=[tag('imported','GMAIL-Labels/Home'),tag('home','home','#ff0000'),tag('nested','Family/Home')],same=scope.labelEquivalents(tags);
  const merge=(assigned,...paths)=>list(scope.mergeMessageLabels(assigned,paths.map(path=>({name:path,path,folder:null})),same)).map(item=>[item.key,item.tag,item.color,item.assigned,!!item.gmail]);
  assert.deepEqual(merge([],'Home'),[['home','home','#ff0000',false,true]],'the user’s own label wins over the imported copy');
  assert.deepEqual(merge([tags[1]],'Home'),[['home','home','#ff0000',true,true]],'both: one chip');
  assert.deepEqual(merge([tags[0]],'Home'),[['imported','GMAIL-Labels/Home','#112233',true,true]],'an imported tag is the same label');
  assert.deepEqual(merge([tags[1]],'Family/Home'),[['home','home','#ff0000',true,false],['nested','Family/Home','#112233',false,true]],'other paths stay apart');
  assert.deepEqual(merge([],'Work','WORK'),[['gmail:work','Work','',false,true]]);
});

test('label folders and Thunderbird’s stored list complete each other',()=>{
  const scope=load(),{folder}=gmail(),f=service(scope);
  const inbox=folder('INBOX',{flags:FLAGS.Inbox});folder('[Gmail]/Important');folder('Trash',{flags:FLAGS.Trash});
  folder('Home',{ids:['a','b','c']});folder('Never opened',{synced:false});
  const message=header(inbox,'a','"Never opened" Home "\\\\Inbox" Trash "Hidden &AOk-"');
  assert.deepEqual(f.names(message),['Home','Never opened'],'before reading, the stored list is used, without folderless names');
  f.run();
  assert.deepEqual(f.names(message),['Home','Never opened']);
  assert.deepEqual(f.names(header(inbox,'b')),['Home'],'the folder knows labels missing from the stored list');
  assert.deepEqual(f.names(header(inbox,'z','Home')),[],'a label removed since the download is gone');
});

test('changes made elsewhere are followed without reading folders again',()=>{
  const scope=load(),{folder}=gmail(),f=service(scope);let redraws=0;f.api.subscribe(()=>redraws++);
  const inbox=folder('INBOX',{flags:FLAGS.Inbox}),home=folder('Home',{ids:['a']}),later=folder('Later',{synced:false});
  f.names(header(inbox,'a'));f.run();const reads=home.opened;redraws=0;
  f.hooks.mfn.msgAdded(header(home,'n'));f.run();assert.deepEqual(f.names(header(inbox,'n')),['Home']);
  f.hooks.mfn.msgsDeleted([header(home,'a')]);f.run();assert.deepEqual(f.names(header(inbox,'a','Home')),[]);
  assert.equal(home.opened,reads);assert.equal(redraws,2);
  f.hooks.mfn.msgAdded(header(inbox,'new'));
  assert.deepEqual(f.names(header(inbox,'new','Home')),['Home'],'a message that arrived after the last folder update keeps its list');
  f.hooks.load.onFolderEvent(home,'FolderLoaded');f.run();assert.deepEqual(f.names(header(inbox,'new','Home')),[]);
  later.sync(['a']);f.hooks.load.onFolderEvent(later,'FolderLoaded');f.run();assert.deepEqual(f.names(header(inbox,'a')),['Later']);
});

test('only Gmail over IMAP is read, and closing stops everything',()=>{
  const scope=load(),f=service(scope);
  for(const options of [{type:'pop3'},{isGMailServer:false}]){const {folder}=gmail(options),inbox=folder('INBOX',{flags:FLAGS.Inbox}),home=folder('Home',{ids:['a']});assert.deepEqual(f.names(header(inbox,'a','Home')),[]);assert.equal(home.opened,0);}
  assert.deepEqual(f.names({}),[]);assert.deepEqual(f.names(null),[]);
  const {folder}=gmail(),inbox=folder('INBOX',{flags:FLAGS.Inbox});folder('Home',{ids:['a','b','c','d','e']});f.names(header(inbox,'a'));
  f.api.close();assert.equal(f.jobs.length,0);assert.equal(f.hooks.mfn,null);assert.equal(f.hooks.load,null);assert.deepEqual(f.names(header(inbox,'a','Home')),[]);
});

test('Gmail is known before the first connection, other hosts once connected',()=>{
  const scope=load(),f=service(scope);let redraws=0;f.api.subscribe(()=>redraws++);
  const early=gmail({isGMailServer:false});early.server.hostName='imap.gmail.com';early.folder('Work',{synced:false});
  assert.deepEqual(f.names(header(early.folder('INBOX',{flags:FLAGS.Inbox}),'a','Work')),['Work'],'rows drawn at startup already show labels');
  const custom=gmail({isGMailServer:false});custom.server.hostName='imap.example.org';custom.folder('Work',{synced:false});const inbox=custom.folder('INBOX',{flags:FLAGS.Inbox});
  assert.deepEqual(f.names(header(inbox,'a','Work')),[]);f.run();redraws=0;
  f.hooks.load.onFolderEvent(inbox,'FolderLoaded');f.run();assert.equal(redraws,0,'still not Gmail');
  custom.server.isGMailServer=true;f.hooks.load.onFolderEvent(inbox,'FolderLoaded');f.run();
  assert.ok(redraws>0);assert.deepEqual(f.names(header(inbox,'a','Work')),['Work']);
  for(const hostName of ['gmail.com.example.org','notgmail.com']){const {server,folder}=gmail({isGMailServer:false});server.hostName=hostName;assert.deepEqual(f.names(header(folder('INBOX',{flags:FLAGS.Inbox}),'a','Work')),[]);}
});

test('labels used for changes never include Gmail’s own',()=>{
  const scope=load(),tags=[tag('home','Home')],message=header({server:{}},'a','Home');
  scope.thunderGUnifiedLabels={labelsFor:()=>[{name:'Home',path:'Home',folder:{URI:'imap://test/Home'}}]};
  assert.deepEqual(list(scope.assignedTags(message,tags)),[]);
  assert.deepEqual(list(scope.displayedLabels(message,tags)).map(item=>[item.key,item.assigned]),[['home',false]]);
  scope.thunderGUnifiedLabels=null;assert.deepEqual(list(scope.displayedLabels(header({},'a','Home','home'),tags)),tags);
});

test('a label Gmail no longer shares is not shown, whatever old messages say',()=>{
  const scope=load(),{server,folder}=gmail(),f=service(scope,[server]);
  const inbox=folder('INBOX',{flags:FLAGS.Inbox}),all=folder('[Gmail]/All Mail',{flags:FLAGS.Archive}),home=folder('Home',{ids:['a','c']}),old=folder('Old',{ids:['a']});
  const paths=()=>list(f.api.labels()).map(label=>label.path);
  paths();f.run();
  assert.deepEqual(paths(),['Home','Old']);assert.deepEqual(f.names(header(inbox,'a','Home Old Deleted')),['Home','Old']);
  // Thunderbird drops the folder when the label is deleted or hidden in Gmail.
  server.rootFolder.descendants.splice(server.rootFolder.descendants.indexOf(old),1);f.hooks.mfn.folderDeleted(old);paths();f.run();
  assert.deepEqual(paths(),['Home']);assert.deepEqual(f.names(header(inbox,'a','Home Old Deleted')),['Home']);
  // A message is listed once, from the best placed of its copies.
  inbox.msgDatabase.getMsgHdrForMessageID=id=>id==='a'?{}:null;all.msgDatabase.getMsgHdrForMessageID=()=>({});
  const shown=id=>[inbox,all,home].filter(where=>!f.api.repeated(header(where,id))).map(where=>where.name);
  assert.deepEqual(shown('a'),['INBOX']);assert.deepEqual(list(shown('c').filter(name=>name!=='INBOX')),['Home']);
});

test('the sidebar adds Gmail labels that no tag stands for, and counts both sides',()=>{
  const scope=load(),{server,folder}=gmail(),f=service(scope,[server]);
  const inbox=folder('INBOX',{flags:FLAGS.Inbox});folder('Home',{ids:['a']});folder('Family/Trips',{ids:['b']});f.api.labels();f.run();
  scope.thunderGUnifiedLabels=f.api;vm.runInContext('thunderGUnifiedLabels=globalThis.thunderGUnifiedLabels',scope);
  const tags=[tag('home','home'),tag('old','GMAIL-Labels/Home')];
  assert.deepEqual(list(scope.gmailSidebarLabels(tags)),[{key:'gmail:trips',tag:'Trips',color:'',gmail:'Trips'}]);
  scope.thunderGUnifiedLabels={labels:()=>[{key:'home/garden',path:'Home/Garden'},{key:'work/a',path:'Work/A'}]};
  assert.deepEqual(list(scope.gmailSidebarLabels(tags)).map(label=>[label.tag,label.gmail]),[['home/Garden','Home/Garden'],['Work/A','Work/A']],'nested below the parent as the user wrote it');
  scope.thunderGUnifiedLabels=f.api;
  const same=scope.labelEquivalents(tags);
  assert.deepEqual(list(scope.gmailLabelKeysOf(header(inbox,'a'),same)),['home','old']);
  assert.deepEqual(list(scope.gmailLabelKeysOf(header(inbox,'b'),same)),['gmail:trips']);
  f.api.close();assert.deepEqual(list(f.api.labels()),[]);
});

test('an open tag view also finds the Gmail label, only once and only in memory',()=>{
  const scope=load(),{server,folder}=gmail(),f=service(scope,[server]);folder('Home',{ids:['a']});folder('INBOX',{flags:FLAGS.Inbox});f.api.labels();f.run();
  vm.runInContext('var Ci={nsMsgSearchAttrib:{Custom:-2},nsMsgSearchOp:{Is:3}}',scope);
  scope.thunderGUnifiedLabels={...f.api,termId:'term'};
  let applied=0;const native={attrib:9,value:{str:'home'},op:0},search={session:{createTerm:()=>({value:{}})},terms:[native],get virtualFolderTerms(){return this.terms;},set virtualFolderTerms(value){applied++;this.terms=value;}};
  const win={gFolder:{URI:'tag'},gViewWrapper:{displayedFolder:{URI:'tag'},search}},seen=new WeakSet(),tags=[tag('home','home'),tag('only','Only here')];
  assert.equal(scope.includeGmailLabelInTagView(win,'only',tags,seen),false,'a label that is not in Gmail keeps the native view');
  assert.equal(scope.includeGmailLabelInTagView(win,'home',tags,seen),true);assert.equal(scope.includeGmailLabelInTagView(win,'home',tags,seen),false);
  assert.equal(applied,1);assert.deepEqual(list(search.terms.map(term=>[term.attrib,term.booleanAnd,!!term.beginsGrouping,!!term.endsGrouping,term.customId || ''])),[[9,true,true,false,''],[-2,false,false,true,'term']]);
  assert.deepEqual(native,{attrib:9,value:{str:'home'},op:0},'the stored definition is not changed');
});

// A small Gmail: folders are labels, moving to All Mail only drops the label.
function editable({move=true,refuse=null,createFails=false,allMail=true,tags=[]}={}){
  const scope=load(),calls=[],timers=[],state={offline:false,refuse};
  vm.runInContext(read('unified-label-writes.js'),scope);
  const {server,folder}=gmail(),make=(name,options={},parent=server.rootFolder)=>{
    const ids=new Set(options.ids || []),item=folder(name,{...options,parent});item.ids=ids;item.subFolders=[];parent.subFolders?.push(item);
    Object.defineProperty(item,'messages',{get:()=>[...ids].map(id=>item.header(id))});
    item.isSpecialFolder=flags=>Boolean(item.flags & flags);
    item.header=id=>({folder:item,messageId:id,getStringProperty:()=>'',getUint32Property:()=>0});
    item.msgDatabase.getMsgHdrForMessageID=id=>ids.has(id)?item.header(id):null;
    item.updateFolderWithListener=(_,listener)=>listener.OnStopRunningUrl();
    item.createSubfolder=name=>create(item,item.onlineName+'/'+name);
    return item;
  };
  const create=(parent,path)=>{calls.push('create '+path);if(!createFails)f.hooks.mfn?.folderAdded(make(path,{},parent));};
  server.rootFolder.subFolders=[];server.rootFolder.createSubfolder=name=>create(server.rootFolder,name);
  server.getCapability=()=>move?2**30:0;
  const inbox=make('INBOX',{ids:['a','b'],flags:FLAGS.Inbox}),all=allMail && make('[Gmail]/All Mail',{ids:['a','b'],flags:512});
  const f=service(scope,[server]),clock={setTimeout(fn){timers.push(fn);setImmediate(()=>{const at=timers.indexOf(fn);if(at>=0){timers.splice(at,1);fn();}});return fn;},clearTimeout(fn){const at=timers.indexOf(fn);if(at>=0)timers.splice(at,1);}};
  const slow={setTimeout:(fn,ms)=>ms>1000?fn:clock.setTimeout(fn),clearTimeout:clock.clearTimeout};
  const copy={copyMessages(source,headers,target,isMove,listener){
    calls.push(`${isMove?'move':'copy'} ${headers.map(h=>h.messageId)} ${source.onlineName} > ${target.onlineName}`);
    if(state.refuse?.(target)){setImmediate(()=>listener.onStopCopy(1));return;}
    for(const h of headers){target.ids.add(h.messageId);if(isMove)source.ids.delete(h.messageId);}
    setImmediate(()=>listener.onStopCopy(0));
  }};
  const settle=(listener,run)=>{if(state.refuseCommands){setImmediate(()=>listener.OnStopRunningUrl(null,1));return;}run();setImmediate(()=>listener.OnStopRunningUrl(null,0));};
  const replace=(old,path,parent)=>{const at=server.rootFolder.descendants;at.splice(at.indexOf(old),1);old.parent.subFolders.splice(old.parent.subFolders.indexOf(old),1);
    const next=make(path,{ids:[...old.ids]},parent);for(const child of [...old.subFolders])replace(child,path+'/'+child.name,next);f.hooks.mfn?.folderRenamed(old,next);return next;};
  const imap={renameLeaf(folder,name,listener){const up=folder.onlineName.split('/').slice(0,-1);calls.push(`rename ${folder.onlineName} > ${name}`);settle(listener,()=>replace(folder,[...up,name].join('/'),folder.parent));},
    moveFolder(folder,target,listener){calls.push(`under ${folder.onlineName} > ${target.onlineName || '(top)'}`);settle(listener,()=>replace(folder,(target.onlineName?target.onlineName+'/':'')+folder.name,target));},
    deleteFolder(folder,listener){calls.push('delete '+folder.onlineName);settle(listener,()=>{folder.parent.propagateDelete=gone=>{const at=server.rootFolder.descendants;at.splice(at.indexOf(gone),1);f.hooks.mfn?.folderDeleted(gone);};});}};
  server.startPopulating=()=>setImmediate(()=>server.subscribeListener.OnDonePopulating());server.hasChildren=path=>(state.hiddenChildren || []).some(name=>name.startsWith(path+'/'));
  f.api.writer=scope.createGmailLabelWriter(f.api,{copy,imap,subscribable:null,clock:slow,timeout:1200,offline:()=>state.offline,msgWindow:()=>null,imapFolder:null,imapServer:null});
  scope.MailServices={tags:{getAllTags:()=>tags}};
  scope.testLabels=f.api;vm.runInContext('thunderGUnifiedLabels=testLabels;',scope);
  return {server,scope,f,calls,state,make,inbox,all,edit:(id,key,add,from=inbox)=>scope.gmailLabelEdit([from.header(id)],key,add),shown:(id,from=inbox)=>f.names(from.header(id))};
}

test('a label is added by copying and removed by moving to All Mail, and Undo reverses both',async()=>{
  const g=editable({tags:[tag('home','home')]}),home=g.make('Home',{ids:['b']});g.shown('a');g.f.run();
  const add=g.edit('a','home',true),adding=add.start();
  assert.deepEqual(g.shown('a'),['Home'],'shown before Gmail answers');
  await adding;assert.deepEqual(g.shown('a'),['Home']);await add.undo();
  assert.deepEqual(g.shown('a'),[]);
  const remove=g.edit('b','home',false),gone=home.header('b');await remove.start();
  assert.deepEqual([g.f.api.writer.removed([gone]),g.f.api.writer.removed([g.inbox.header('b')])],[true,false],'told apart from archiving');
  assert.deepEqual(g.shown('b'),[]);
  assert.ok(g.all.ids.has('b') && g.inbox.ids.has('b'),'the message itself stays');
  await remove.undo();assert.deepEqual([g.shown('b'),home.ids.has('b')],[['Home'],true]);
  assert.deepEqual(g.calls,['copy a INBOX > Home','move a Home > [Gmail]/All Mail','move b Home > [Gmail]/All Mail','copy b INBOX > Home']);
  assert.equal(g.edit('b','home',true).pending,false,'a label already there needs no change');
});

test('a tag set before is copied to Gmail, and only then counts as done',async()=>{
  const wealth=tag('wealth','Bank/Wealth'),g=editable({tags:[wealth]});g.shown('a');g.f.run();
  const old={folder:g.inbox,messageId:'a',getUint32Property:()=>0,getStringProperty:name=>name==='keywords'?'wealth':''};
  assert.equal(g.scope.labelInPlace(old,wealth),false,'Gmail does not have it');
  const plan=g.scope.gmailLabelEdit([old],'wealth',true);assert.equal(plan.pending,true);await plan.start();
  assert.deepEqual([g.scope.labelInPlace(old,wealth),g.calls.at(-1)],[true,'copy a INBOX > Bank/Wealth']);
  const elsewhere={...old,folder:{server:{type:'imap',isGMailServer:false}}};
  assert.equal(g.scope.labelInPlace(elsewhere,wealth),true,'other accounts keep the tag');
});

test('a missing label is created with its parents, and only once',async()=>{
  const g=editable({tags:[tag('trip','Family/Trips')]});
  await Promise.all([g.edit('a','trip',true).start(),g.edit('b','trip',true).start()]);
  assert.deepEqual(g.calls,['create Family','create Family/Trips','copy a INBOX > Family/Trips','copy b INBOX > Family/Trips']);
  assert.deepEqual([g.shown('a'),g.shown('b')],[['Family/Trips'],['Family/Trips']]);
});

test('a refused change is taken back and reported, never counted as done',async()=>{
  for(const [options,prepare] of [[{refuse:folder=>folder.onlineName==='Home'},()=>{}],[{},g=>{g.state.offline=true;}]]){
    const g=editable({tags:[tag('home','home')],...options});g.make('Home');prepare(g);
    await assert.rejects(g.edit('a','home',true).start());assert.deepEqual(g.shown('a'),[]);
  }
  const g=editable({tags:[tag('new','New')],createFails:true});
  await assert.rejects(g.edit('a','new',true).start(),/New/);assert.deepEqual([g.shown('a'),g.calls],[[],['create New']]);
});

test('a label is never removed in a way that could delete the message',async()=>{
  const g=editable({tags:[tag('home','home')],move:false}),home=g.make('Home',{ids:['a']});g.shown('a');g.f.run();
  await assert.rejects(g.edit('a','home',false).start());assert.deepEqual([g.calls,home.ids.has('a'),g.shown('a')],[[],true,['Home']]);
  const hidden=editable({tags:[tag('home','home')],allMail:false});hidden.make('Home',{ids:['a']});hidden.shown('a');hidden.f.run();
  hidden.make('Old mail',{flags:FLAGS.Archive});
  await assert.rejects(hidden.edit('a','home',false).start(),/All Mail/);assert.deepEqual(hidden.calls,[]);
});

test('other accounts, drafts, Spam and Trash keep using tags',()=>{
  const g=editable({tags:[tag('home','home')]});g.make('Home');
  for(const flags of [FLAGS.Drafts,FLAGS.Trash,FLAGS.Junk]){const box=g.make('Box'+flags,{ids:['a'],flags});assert.equal(g.edit('a','home',true,box).pending,false);}
  const other={type:'imap',isGMailServer:false},header={messageId:'x',folder:{server:other},getStringProperty:()=>''};
  const plan=g.scope.gmailLabelEdit([header],'home',true);assert.equal(plan.pending,false);assert.equal(plan.covers(header),false);
});

function memoryPrefs(start={}){
  const values=new Map(Object.entries(start));
  return {values,getStringPref:(name,fallback='')=>values.has(name)?values.get(name):fallback,setStringPref:(name,value)=>values.set(name,value),clearUserPref:name=>values.delete(name)};
}
function tagService(tags){return {getAllTags:()=>tags.map(item=>({...item})),setTagForKey(key,name){tags.find(item=>item.key===key).tag=name;},setColorForKey(key,color){tags.find(item=>item.key===key).color=color;},
  deleteKey(key){tags.splice(tags.findIndex(item=>item.key===key),1);},addTag(){},getKeyForTag(){}};}
const quiet=()=>new Promise(resolve=>setTimeout(resolve,60));

test('labels that come from Gmail are renamed, moved, colored and removed like the user’s own',async()=>{
  const tags=[tag('work','Work')],g=editable({tags}),prefs=memoryPrefs(),errors=[];
  g.make('Work');const home=g.make('Home',{ids:['a']});g.make('Home/Bills',{},home);
  g.scope.Services={prefs};const menu=g.scope.createLabelDefinitions(tagService(tags),prefs,error=>errors.push(error.message));
  const names=()=>list(menu.getAllTags().map(item=>item.tag)).sort();
  assert.deepEqual(names(),['Home','Home/Bills','Work']);
  menu.setColorForKey('gmail:home','#ff0000');assert.equal(menu.getAllTags().find(item=>item.tag==='Home').color,'#ff0000');
  g.scope.renameNativeLabel(menu.getAllTags(),'gmail:home','Family/House',menu);await quiet();
  assert.deepEqual(g.calls,['rename Home > House','create Family','under House > Family'],'sublabels travel with their parent');
  assert.deepEqual(names(),['Family','Family/House','Family/House/Bills','Work']);
  assert.equal(menu.getAllTags().find(item=>item.tag==='Family/House').color,'#ff0000','the color follows');
  assert.equal(g.f.api.find(g.server,'Family/House').folder.ids.has('a'),true);
  g.scope.renameNativeLabel(menu.getAllTags(),'work','Job',menu);await quiet();
  assert.deepEqual([tags[0].tag,g.calls.at(-1)],['Job','rename Work > Job'],'a shared label changes on both sides');
  await menu.deleteKey('gmail:family/house/bills');await quiet();assert.equal(g.calls.at(-1),'delete Family/House/Bills');
  assert.deepEqual([names(),errors],[['Family','Family/House','Job'],[]]);
});

test('a refused rename gives names back, and a label with sublabels is not removed',async()=>{
  const tags=[tag('work','Work')],g=editable({tags}),prefs=memoryPrefs(),errors=[];g.make('Work');
  g.scope.Services={prefs};const menu=g.scope.createLabelDefinitions(tagService(tags),prefs,error=>errors.push(error.message));
  g.state.refuseCommands=true;g.scope.renameNativeLabel(menu.getAllTags(),'work','Job',menu);assert.equal(tags[0].tag,'Job');await quiet();
  assert.deepEqual([tags[0].tag,errors.length],['Work',1]);
  await menu.deleteKey('work');assert.deepEqual([tags.length,errors.length],[1,2],'nothing is removed here either');
  g.state.refuseCommands=false;g.state.hiddenChildren=['Work/Not shown here'];const sent=g.calls.length;
  await menu.deleteKey('work');assert.deepEqual([tags.length,g.calls.length],[1,sent]);assert.match(errors[2],/sublabels/);
});

test('renaming and moving at once avoids a name in the way, and steps back if the second half fails',async()=>{
  const g=editable();g.make('A');g.make('B');const top=g.make('Top');g.make('Top/x',{},top);
  await g.f.api.writer.rename(g.server,'A','Top/B');
  assert.deepEqual(g.calls.splice(0),['under A > Top','rename Top/A > B'],'B exists at the top, so it moves first');
  const answers=[false,true,false];Object.defineProperty(g.state,'refuseCommands',{get:()=>answers.shift()});
  await assert.rejects(g.f.api.writer.rename(g.server,'B','Top/Z'));
  assert.deepEqual([g.calls,list(g.f.api.labels()).map(label=>label.path)],[['rename B > Z','under Z > Top','rename Z > B'],['B','Top','Top/B','Top/x']]);
});

test('folders that only repeat labels are told apart from the others',()=>{
  const scope=load(),{server,folder}=gmail(),f=service(scope,[server]);
  folder('INBOX',{flags:FLAGS.Inbox});folder('[Gmail]',{flags:FLAGS.ImapNoselect});folder('[Gmail]/Important');folder('Thunder-G Snoozed');folder('Home');folder('Old',{flags:FLAGS.Archive});
  folder('Only a parent',{flags:FLAGS.ImapNoselect});folder('Only a parent/Trips');folder('Mixed',{flags:FLAGS.ImapNoselect});folder('Mixed/Bin',{flags:FLAGS.Trash});
  assert.deepEqual([...f.api.folderURIs()].map(uri=>uri.slice(12)),['Home','Only a parent','Only a parent/Trips']);
  f.api.close();assert.equal(f.api.folderURIs().size,0);
});
