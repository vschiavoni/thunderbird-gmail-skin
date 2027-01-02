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
  vm.runInContext(read('unified-label-writes.js')+'\n'+read('gmail-label-copy.js'),scope);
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
const offline={find:()=>({folder:{}}),online:()=>[],setOnline(){},remote:null};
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

test('colors go both ways, use Gmail’s palette, and the latest choice wins',async()=>{
  const scope=load(),prefs=memoryPrefs(),tags=[tag('a','Mine','#1e88e5'),tag('b','Chosen','#ff0000'),tag('c','Plain','')],sent=[];
  const remote={1:{id:'1',type:'user',name:'Mine'},2:{id:'2',type:'user',name:'chosen',color:{backgroundColor:'#16a766'}},3:{id:'3',type:'user',name:'Plain',color:{backgroundColor:'#a479e2',textColor:'#ffffff'}},
    4:{id:'4',type:'user',name:'Only Gmail',color:{backgroundColor:'#fb4c2f'}},INBOX:{id:'INBOX',type:'system',name:'INBOX'}};
  const service=tagService(tags),sync=scope.createGmailColorSync({...offline,servers:()=>[{key:'server1',prettyName:'Test'}],refresh(){}},{tags:service,prefs,token:async()=>'secret',clock:{setTimeout(){},clearTimeout(){}},
    request:async(token,path,change)=>{const id=path.slice(7);assert.equal(token,'secret');if(!id)return {labels:Object.values(remote).map(({id,name,type})=>({id,name,type}))};
      assert.notEqual(id,'INBOX');if(change){sent.push(id);Object.assign(remote[id],change);}return remote[id];}});
  assert.deepEqual(list(await sync.sync()),[{account:'Test',colored:1,received:2,kept:1}]);
  assert.ok(scope.nearestGmailColor('#1e88e5')===remote[1].color.backgroundColor && /^#(ffffff|000000)$/.test(remote[1].color.textColor));
  assert.deepEqual([remote[2].color.backgroundColor,tags[1].color],['#16a766','#ff0000']);
  assert.equal(tags[2].color,'#a479e2');assert.equal(scope.gmailLabelColor('only gmail',prefs),'#fb4c2f');
  assert.deepEqual(list(await sync.sync()),[{account:'Test',colored:0,received:0,kept:1}],'nothing left to do');
  tags[0].color='#43d692';await sync.sync();assert.equal(remote[1].color.backgroundColor,'#43d692','a later change follows');
  remote[1].color={backgroundColor:'#000000'};await sync.sync();assert.equal(remote[1].color.backgroundColor,'#000000','a choice made in Gmail stays');
  scope.setGmailLabelColor('only gmail','#4a86e8',true,prefs);remote[4].color=undefined;await sync.sync();assert.equal(remote[4].color.backgroundColor,'#4a86e8');
  assert.deepEqual(sent.splice(0),['1','1','4']);
  tags[1].color='#ffad47';scope.setGmailLabelColor('only gmail','#16a766',true,prefs);await sync.sync();
  assert.deepEqual([sent.sort(),remote[2].color.backgroundColor,remote[4].color.backgroundColor],[['2','4'],'#ffad47','#16a766'],'a color changed here replaces the one in Gmail');
  remote[4].color={backgroundColor:'#fb4c2f'};await sync.sync();assert.equal(scope.gmailLabelColor('only gmail',prefs),'#fb4c2f','and the other way round');
  remote[4].name='Renamed';await sync.sync();assert.equal(scope.gmailLabelColor('renamed',prefs),'#fb4c2f','a label renamed in Gmail keeps its color');
  scope.setGmailLabelColor('renamed','',true,prefs);tags[2].color='';await sync.sync();await sync.sync();
  assert.deepEqual([scope.gmailLabelColor('renamed',prefs),tags[2].color],['',''],'a color removed here does not come back');
  assert.equal(new Set(scope.nearestGmailColor?['#123456','#ffffff','nope',''].map(scope.nearestGmailColor):[]).has('#ffffff'),true);
});

test('one account that fails does not stop the others, and says why',async()=>{
  const scope=load(),sync=scope.createGmailColorSync({...offline,servers:()=>[{key:'1',prettyName:'One'},{key:'2',prettyName:'Two'}],refresh(){}},{tags:tagService([]),prefs:memoryPrefs(),clock:{setTimeout(){},clearTimeout(){}},
    token:async server=>{if(server.key==='1')throw new Error('refused');return 't';},request:async()=>({labels:[]})});
  assert.deepEqual(list(await sync.sync()),[{account:'One',error:'refused'},{account:'Two',colored:0,received:0,kept:0}]);
});

test('renaming and moving at once avoids a name in the way, and steps back if the second half fails',async()=>{
  const g=editable();g.make('A');g.make('B');const top=g.make('Top');g.make('Top/x',{},top);
  await g.f.api.writer.rename(g.server,'A','Top/B');
  assert.deepEqual(g.calls.splice(0),['under A > Top','rename Top/A > B'],'B exists at the top, so it moves first');
  const answers=[false,true,false];Object.defineProperty(g.state,'refuseCommands',{get:()=>answers.shift()});
  await assert.rejects(g.f.api.writer.rename(g.server,'B','Top/Z'));
  assert.deepEqual([g.calls,list(g.f.api.labels()).map(label=>label.path)],[['rename B > Z','under Z > Top','rename Z > B'],['B','Top','Top/B','Top/x']]);
});

test('two accounts with different colors for one label do not overwrite each other',async()=>{
  const scope=load(),prefs=memoryPrefs(),remote={a:'#16a766',b:'#fb4c2f'},sent=[];
  const sync=scope.createGmailColorSync({...offline,servers:()=>[{key:'a',prettyName:'A'},{key:'b',prettyName:'B'}],refresh(){}},{tags:tagService([]),prefs,token:async server=>server.key,clock:{setTimeout(){},clearTimeout(){}},
    request:async(account,path,change)=>{const id=path.slice(7);if(!id)return {labels:[{id:'1',type:'user',name:'Trips'}]};if(change){sent.push(account);remote[account]=change.color.backgroundColor;}return {color:{backgroundColor:remote[account]}};}});
  for(let i=0;i<3;i++)await sync.sync();
  assert.deepEqual([scope.gmailLabelColor('trips',prefs),sent],['#16a766',[]]);
  scope.setGmailLabelColor('trips','#4a86e8',true,prefs);await sync.sync();assert.deepEqual(remote,{a:'#4a86e8',b:'#4a86e8'});
});

test('tags that Gmail lacks are found, counted once per message, and copied only when asked',async()=>{
  const tags=[tag('work','Work'),tag('twin','GMAIL-Labels/Work'),tag('new','New/Sub'),tag('gone','Gone'),tag('unused','Unused')],g=editable({tags});
  g.make('Work',{ids:['b']});g.make('Gone');const drafts=g.make('[Gmail]/Drafts',{ids:['d'],flags:FLAGS.Drafts});for(const id of 'cef')g.all.ids.add(id);
  const words={a:'work twin',b:'work new',c:'new',d:'work',e:'gone',f:'work'},stored={e:'Gone',f:'Work'};
  for(const folder of [g.inbox,g.all,drafts]){const plain=folder.header;folder.header=id=>({...plain(id),getStringProperty:name=>name==='keywords'?words[id] || '':name==='X-GM-LABELS'?stored[id] || '':''});}
  const copier=g.scope.createGmailLabelCopier(g.f.api,{tags:g.scope.MailServices.tags,chunk:2,batch:1,clock:{setTimeout:fn=>setImmediate(()=>{g.f.run();fn();})}});
  g.server.key='s';g.server.prettyName='Test';
  assert.deepEqual(list(await copier.scan()),[{id:'s',account:'Test',labels:[{key:'new/sub',name:'New/Sub',count:2,removed:0,isNew:true},{key:'work',name:'Work',count:1,removed:1,isNew:false}]}],
    'not drafts, nor labels taken off in Gmail');
  assert.deepEqual(g.calls,[],'looking changes nothing');
  assert.deepEqual(list(await copier.copy('s','new/sub')),{copied:2});
  assert.deepEqual(g.calls,['create New','create New/Sub','copy b INBOX > New/Sub','copy c [Gmail]/All Mail > New/Sub']);
  assert.deepEqual(list(await copier.scan())[0].labels.map(item=>item.name),['Work'],'what is copied is no longer offered');
  g.state.refuse=()=>true;const refused=list(await copier.copy('s','work'));assert.equal(refused.copied,0);assert.match(refused.error,/did not accept/);
  g.state.refuse=null;assert.deepEqual(list(await copier.scan())[0].labels.map(item=>[item.name,item.count]),[['Work',1]],'a refusal can be tried again');
  assert.deepEqual(list(await copier.copy('other','work')),{copied:0});
});

// Gmail with labels that it hides from IMAP: "Trips" and "Caf\u00e9/One" have no folder.
function hiddenLabels(tags=[]){
  const g=editable({tags}),prefs=memoryPrefs(),sent=[];g.server.key='s';g.server.prettyName='Test';
  const cloud={L1:{id:'L1',type:'user',name:'Shown'},L2:{id:'L2',type:'user',name:'Trips',color:{backgroundColor:'#16a766'}},L3:{id:'L3',type:'user',name:'Café/One'},L4:{id:'L4',type:'user',name:'Trips/Rome'},S:{id:'S',type:'user',name:'Thunder-G Snoozed'}},has={L1:new Set(),L2:new Set(['1a']),L3:new Set(),L4:new Set()};
  g.make('Shown');
  const number={a:'26',b:'27'},stored={b:'Trips'};
  for(const folder of [g.inbox,g.all]){const plain=folder.header;folder.header=id=>({...plain(id),getStringProperty:name=>name==='X-GM-MSGID'?number[id] || '':name==='X-GM-LABELS'?stored[id] || '':''});}
  g.scope.Services={prefs};
  const state={fail:false},sync=g.scope.createGmailColorSync(g.f.api,{tags:tagService(tags),prefs,token:async()=>{if(state.fail)throw new Error('refused');return 't';},clock:{setTimeout(){},clearTimeout(){}},
    request:async(_,path,change,method=change?'PATCH':'GET')=>{
      if(method!=='GET')sent.push([method,path,change]);
      if(path==='labels' && method==='GET'){const labels=Object.values(cloud).map(({id,name,type})=>({id,name,type}));await state.listing?.();return {labels};}
      if(path==='labels'){if(state.taken){cloud.N={id:'N',type:'user',name:change.name};has.N=new Set();throw Object.assign(new Error('taken'),{status:409});}if(/^bad/.test(change.name))throw Object.assign(new Error('HTTP 400'),{status:400});const id='N'+(cloud.N?Object.keys(cloud).length:'');cloud[id]={id,type:'user',name:change.name};has[id]=new Set();return cloud[id];}
      if(path.startsWith('messages?'))return path.includes('pageToken=2')?{messages:[]}:{messages:[...has[path.match(/labelIds=(\w+)/)[1]]].map(id=>({id})),nextPageToken:'2'};
      if(path==='messages/batchModify' && state.assign==='lost')throw new Error('lost');
      if(path==='messages/batchModify'){for(const id of change.ids){for(const label of change.addLabelIds || [])has[label].add(id);for(const label of change.removeLabelIds || [])has[label].delete(id);}if(state.assign==='late')throw new Error('late');return {};}
      const id=path.slice(7);if(method==='DELETE'){delete cloud[id];return {};}
      if(change?.name && state.names==='no')throw Object.assign(new Error('HTTP 400'),{status:400});
      if(change)Object.assign(cloud[id],change);return cloud[id];}});
  return {...g,g,prefs,cloud,has,sent,sync,failing:state,names:()=>Object.values(cloud).map(({name})=>name).filter(name=>!/^Thunder-G/.test(name)).sort(),paths:()=>list(g.f.api.labels()).map(label=>label.path)};
}

test('labels that Gmail hides from mail programs are shown with their color and exact messages',async()=>{
  const h=hiddenLabels();
  assert.deepEqual(h.paths(),['Shown']);assert.deepEqual(h.shown('b'),[],'a stored name alone proves nothing');
  assert.equal((await h.sync.sync())[0].error,undefined);
  assert.deepEqual(h.paths(),['Café/One','Shown','Trips','Trips/Rome']);
  assert.deepEqual([h.shown('a'),h.shown('b')],[['Trips'],[]],'Gmail’s answer wins over the list stored with the message');
  assert.equal(h.scope.gmailLabelColor('trips',h.prefs),'#16a766');
  assert.equal(h.scope.plainLabelName('Caf&AOk- &- &2Dzd6Ng83e0-/One'),'Café & \u{1F1E8}\u{1F1ED}/One');assert.equal(h.scope.plainLabelName('Café R&D'),'Café R&D');
  h.f.hooks.mfn.msgAdded(h.inbox.header('b'));assert.deepEqual(h.shown('b'),['Trips'],'a message that arrives later keeps its list');
  h.sync.close();assert.deepEqual(h.paths(),['Shown']);assert.equal(h.f.api.remote,null);
  const again=h.scope.createGmailColorSync(h.f.api,{tags:tagService([]),prefs:h.prefs,clock:{setTimeout(){},clearTimeout(){}}});
  assert.deepEqual(h.paths(),['Café/One','Shown','Trips','Trips/Rome'],'known at the next start');again.close();
});

test('hidden labels are added, removed, created, renamed and deleted like the others',async()=>{
  const h=hiddenLabels([tag('one','Café/One')]);await h.sync.sync();h.sent.length=0;
  const add=h.edit('b','one',true);assert.equal(add.pending,true);const adding=add.start();assert.deepEqual(h.shown('b'),['Café/One'],'shown at once');await adding;
  assert.deepEqual(h.shown('b'),['Café/One']);assert.deepEqual(list(h.sent.splice(0)),[['POST','messages/batchModify',{ids:['1b'],addLabelIds:['L3']}]]);
  await add.undo();assert.deepEqual([h.shown('b'),[...h.has.L3]],[[],[]]);
  h.failing.fail=true;await assert.rejects(h.edit('b','one',true).start(),/refused/);assert.deepEqual(h.shown('b'),[]);h.failing.fail=false;
  const writer=h.f.api.writer;await writer.change(h.server,new Map([['a',h.inbox]]),'Trips/New',true);
  assert.deepEqual([h.shown('a'),h.calls],[['Trips','Trips/New'],[]],'below a hidden label, nothing goes through IMAP');
  await assert.rejects(writer.erase(h.server,'Trips'),/sublabels/);
  await writer.rename(h.server,'Trips','Travel');assert.deepEqual(h.paths(),['Café/One','Shown','Travel','Travel/New','Travel/Rome']);assert.deepEqual(h.shown('a'),['Travel','Travel/New']);
  await writer.erase(h.server,'Travel/Rome');assert.deepEqual([h.paths().includes('Travel/Rome'),'L4' in h.cloud],[false,false]);
  await writer.erase(h.server,'Shown');await quiet();assert.deepEqual(h.paths(),['Café/One','Travel','Travel/New'],'a deleted label with a folder does not come back');
  assert.deepEqual(h.calls,['delete Shown']);
});

test('text colors travel with label colors, both ways',async()=>{
  const scope=load(),tags=[tag('a','Mine','#fbe983'),tag('b','Same','#b6cff5'),tag('c','Plain','')],text='extensions.thunderg.labelText.',prefs=memoryPrefs({[text+'a']:'#fbe983#594c05'}),sent=[];
  const remote={1:{name:'Mine'},2:{name:'Same',color:{backgroundColor:'#b6cff5',textColor:'#0d3472'}},3:{name:'Plain',color:{backgroundColor:'#fbd3e0',textColor:'#711a36'}},4:{name:'Only Gmail',color:{backgroundColor:'#f691b2',textColor:'#994a64'}}};
  const sync=scope.createGmailColorSync({...offline,servers:()=>[{key:'s',prettyName:'S'}],refresh(){}},{tags:tagService(tags),prefs,token:async()=>'t',clock:{setTimeout(){},clearTimeout(){}},
    request:async(_,path,change)=>{const id=path.slice(7);if(!id)return {labels:Object.entries(remote).map(([id,{name}])=>({id,name,type:'user'}))};if(change){sent.push([id,change.color]);Object.assign(remote[id],change);}return remote[id];}});
  await sync.sync();
  assert.deepEqual(list(sent.splice(0)),[['1',{backgroundColor:'#fbe983',textColor:'#594c05'}]]);
  assert.deepEqual(['b','c','gmail:only gmail'].map(key=>prefs.values.get(text+key)),['#b6cff5#0d3472','#fbd3e0#711a36','#f691b2#994a64']);
  await sync.sync();assert.deepEqual(sent,[],'nothing left to do');
  prefs.setStringPref(text+'b','#b6cff5#ffffff');await sync.sync();assert.deepEqual(list(sent),[['2',{backgroundColor:'#b6cff5',textColor:'#ffffff'}]],'a new text color alone counts too');
});

test('opening a label asks Gmail for its messages, and only real changes count as such',async()=>{
  const h=hiddenLabels(),api=h.f.api,updated=[];await h.sync.sync();
  for(const folder of [h.inbox,h.all,h.g.server.rootFolder.descendants.find(folder=>folder.name==='Shown')])folder.updateFolder=()=>updated.push(folder.name);
  const turn=()=>new Promise(done=>setTimeout(done,5));
  let at=api.revision;await h.sync.sync();assert.equal(api.revision,at,'the same answer changes nothing');
  api.renew('Trips');await turn();assert.deepEqual(updated.splice(0),['All Mail']);assert.equal(api.revision,at);
  h.has.L2.add('1b');api.renew('Trips');await turn();assert.deepEqual(h.shown('b'),['Trips']);assert.ok(api.revision>at);
  updated.length=0;api.renew('Shown');assert.deepEqual(updated.splice(0),['Shown']);
  at=api.revision;h.f.hooks.mfn.msgAdded(h.all.header('a'));assert.ok(api.revision>at,'a message that arrives may have a hidden label');
  h.failing.fail=true;api.renew('Trips');await turn();assert.deepEqual(h.shown('b'),['Trips'],'without Gmail the last answer stays');
});

test('an inbox message without Gmail’s number is recognized through its copy in All Mail',async()=>{
  const h=hiddenLabels(),plain=h.inbox.header;await h.sync.sync();
  h.inbox.header=id=>({...plain(id),getStringProperty:()=>''});
  const inbox=id=>list(h.f.api.labelsFor(h.inbox.header(id))).map(label=>label.path);
  assert.deepEqual([inbox('a'),inbox('b')],[['Trips'],[]]);
  assert.equal(h.f.api.number(h.inbox.header('a')),'1a');assert.equal(h.f.api.repeated(h.inbox.header('a')),false);assert.equal(h.f.api.repeated(h.all.header('a')),true,'listed once, in the inbox');
  h.inbox.ids.add('c');assert.deepEqual(inbox('c'),[],'not downloaded in All Mail yet');
  const known=h.all.header;h.all.header=id=>id==='c'?{...known(id),getStringProperty:name=>name==='X-GM-MSGID'?'28':''}:known(id);h.all.ids.add('c');h.has.L2.add('1c');
  await h.sync.sync();assert.deepEqual(inbox('c'),['Trips'],'found once its copy arrives');
  assert.equal(h.f.api.number(null),'');
});

test('with Gmail connected, labels are created and changed through it, whatever their name',async()=>{
  const name='TA \u{1F468}\u200D\u{1F3EB}/HTSS26',h=hiddenLabels(),writer=h.f.api.writer,change=(path,add=true)=>writer.change(h.server,new Map([['a',h.inbox]]),path,add);
  await h.sync.sync();h.sent.length=0;
  await change(name);assert.deepEqual(h.sent.map(([,path,body])=>[path,body.name || body.ids.join()]),[['labels','TA \u{1F468}\u200D\u{1F3EB}'],['labels',name],['messages/batchModify','1a']]);
  assert.deepEqual([h.shown('a').includes(name),h.calls],[true,[]],'no folder command, which Gmail can refuse for such names');
  // A label with a folder, too; the folder is the way back when Gmail's service refuses.
  h.sent.length=0;await change('Shown');assert.deepEqual([h.shown('a').includes('Shown'),h.calls,[...h.has.L1]],[true,[],['1a']]);
  await change('Shown',false);assert.deepEqual([h.shown('a').includes('Shown'),h.calls,[...h.has.L1]],[false,[],[]]);
  h.failing.fail=true;await change('Shown');assert.deepEqual([h.calls,h.shown('a').includes('Shown')],[['copy a INBOX > Shown'],true]);h.failing.fail=false;
  h.failing.taken=true;await change('Made elsewhere');h.failing.taken=false;assert.ok(h.shown('a').includes('Made elsewhere'),'a label Gmail already has is used');
  await assert.rejects(change('bad'),/did not accept the label name bad/);
});

// Thunderbird's side of a change: what it does in Gmail, and what it says about it.
function answers(h,{transfer=()=>{},rename=()=>{},remove=()=>{}}={}){
  const fire=[],clock={setTimeout:(fn,ms)=>{if(ms>1000)fire.push(fn);else setImmediate(fn);return fn;},clearTimeout(fn){const at=fire.indexOf(fn);if(at>=0)fire.splice(at,1);}};
  const silence=()=>setImmediate(()=>fire.splice(0).forEach(fn=>fn()));
  h.f.api.writer=h.scope.createGmailLabelWriter(h.f.api,{copy:{copyMessages:(source,headers,target,move,listener)=>transfer({source,ids:headers.map(header=>header.messageId),target,move,answer:status=>setImmediate(()=>listener.onStopCopy(status)),silence})},
    imap:{renameLeaf:(folder,name,listener)=>rename({folder,name,answer:status=>setImmediate(()=>listener.OnStopRunningUrl(null,status)),silence}),moveFolder:(folder,target,listener)=>rename({folder,target,answer:status=>setImmediate(()=>listener.OnStopRunningUrl(null,status)),silence}),
      deleteFolder:(folder,listener)=>remove({folder,answer:status=>setImmediate(()=>listener.OnStopRunningUrl(null,status)),silence})},
    subscribable:null,clock,timeout:1200,offline:()=>false,msgWindow:()=>null,imapFolder:null,imapServer:null});
  return h.f.api.writer;
}

test('a label moves below one that Gmail does not have yet at the first try',async()=>{
  const h=hiddenLabels(),writer=h.f.api.writer;await h.sync.sync();h.sent.length=0;
  await writer.rename(h.server,'Shown','Job/Shown');
  assert.deepEqual(h.names(),['Café/One','Job','Job/Shown','Trips','Trips/Rome']);
  await writer.rename(h.server,'Trips','Far/Away/Trips');
  assert.deepEqual(h.names(),['Café/One','Far','Far/Away','Far/Away/Trips','Far/Away/Trips/Rome','Job','Job/Shown'],'every missing parent, also for hidden labels, and sublabels follow');
});

test('Gmail is asked before a change is called refused',async()=>{
  const connected=async()=>{const h=hiddenLabels();await h.sync.sync();h.failing.assign='lost';return h;};
  const change=(h,writer,path,add,id='a')=>writer.change(h.server,new Map([[id,h.inbox]]),path,add);
  // Gmail changed the message, but Thunderbird reports a failure or nothing at all.
  for(const end of ['failure','silence']){
    const h=await connected(),writer=answers(h,{transfer:({answer,silence})=>{h.has.L1.add('1a');end==='failure'?answer(1):silence();}});
    await change(h,writer,'Shown',true);assert.ok(h.shown('a').includes('Shown'),end);
    const shown=h.g.server.rootFolder.descendants.find(folder=>folder.name==='Shown');shown.ids.add('a');
    const back=answers(h,{transfer:({target,answer,silence})=>{assert.equal(target,h.all);h.has.L1.delete('1a');end==='failure'?answer(1):silence();}}),header=shown.header('a');
    await change(h,back,'Shown',false);assert.ok(!h.shown('a').includes('Shown'),end);assert.equal(back.removed([header]),true,'still told apart from archiving');
  }
  const no=await connected(),writer=answers(no,{transfer:({answer})=>answer(1)});
  await assert.rejects(change(no,writer,'Shown',true),/did not accept/);assert.equal(no.shown('a').includes('Shown'),false);
  // No answer from Gmail either: say that it is not known.
  no.failing.fail=true;no.g.server.rootFolder.descendants.find(folder=>folder.name==='Shown').updateFolderWithListener=()=>{};
  await assert.rejects(change(no,answers(no,{transfer:({silence})=>silence()}),'Shown',true),/did not confirm/);
  // A label without a folder: the request was made, but its answer was lost.
  const h=await connected();
  h.failing.assign='late';await change(h,h.f.api.writer,'Trips',true,'b');assert.deepEqual([h.shown('b'),h.has.L2.has('1b')],[['Trips'],true]);
  h.failing.assign='lost';await assert.rejects(change(h,h.f.api.writer,'Trips',false,'b'),/lost/);assert.deepEqual(h.shown('b'),['Trips']);
});

test('without Gmail’s own service, the label folder tells what was done',async()=>{
  const g=editable({tags:[tag('home','home')]}),home=g.make('Home');g.shown('a');g.f.run();
  answers(g,{transfer:({ids,answer})=>{for(const id of ids)home.ids.add(id);answer(1);}});
  await g.edit('a','home',true).start();assert.deepEqual(g.shown('a'),['Home']);
  answers(g,{transfer:({answer})=>answer(1)});await assert.rejects(g.edit('b','home',true).start(),/did not accept/);assert.deepEqual(g.shown('b'),[]);
  home.updateFolderWithListener=(_,listener)=>listener.OnStopRunningUrl(null,1);
  await assert.rejects(g.edit('b','home',true).start(),/did not confirm/,'the folder could not be read either');
  // Thunderbird says done also when Gmail refused the name: list the folders again.
  await assert.rejects(answers(g,{rename:({answer})=>answer(0)}).rename(g.server,'Home','House'),/did not confirm/);
  await assert.rejects(answers(g,{rename:({answer})=>answer(1)}).rename(g.server,'Home','House'),/did not accept/);
  g.server.performExpand=()=>{const all=g.server.rootFolder.descendants;all.splice(all.indexOf(home),1);g.make('House',{ids:['a']});g.f.hooks.mfn.folderAdded(all.at(-1));};
  await answers(g,{rename:({answer})=>answer(0)}).rename(g.server,'Home','House');assert.deepEqual(list(g.f.api.labels()).map(label=>label.path),['House']);
});

test('a rename or removal that Gmail made is never called refused, and a half done one is finished',async()=>{
  const late=({folder,answer},h,name)=>{h.cloud.L1.name=name;answer(0);};
  for(const [to,rename,expected] of [
    ['House',(call,h)=>late(call,h,'House'),'House'],
    ['House',({silence},h)=>{h.cloud.L1.name='House';silence();},'House'],
    ['House',({answer})=>answer(1),'House'],
    ['shown',({answer})=>answer(1),'shown'],
  ]){
    const h=hiddenLabels();await h.sync.sync();await answers(h,{rename:call=>rename(call,h)}).rename(h.server,'Shown',to);
    assert.equal(h.cloud.L1.name,expected);
  }
  // The first of two steps was made but never showed up here.
  const half=hiddenLabels();half.make('Top');half.cloud.T={id:'T',type:'user',name:'Top'};half.has.T=new Set();await half.sync.sync();
  await answers(half,{rename:({answer})=>{half.cloud.L1.name='New';answer(0);}}).rename(half.server,'Shown','Top/New');assert.equal(half.cloud.L1.name,'Top/New');
  const no=hiddenLabels();await no.sync.sync();no.failing.names='no';
  for(const status of [0,1])await assert.rejects(answers(no,{rename:({answer})=>answer(status)}).rename(no.server,'Shown','House'),/did not accept/,'Thunderbird can call a refused name done');
  assert.equal(no.cloud.L1.name,'Shown');
  const gone=hiddenLabels();await gone.sync.sync();
  await answers(gone,{remove:({folder,silence})=>{const all=gone.server.rootFolder.descendants;folder.parent.propagateDelete=()=>{all.splice(all.indexOf(folder),1);gone.f.hooks.mfn.folderDeleted(folder);};delete gone.cloud.L1;silence();}}).erase(gone.server,'Shown');assert.equal(gone.paths().includes('Shown'),false);
  const kept=hiddenLabels();await kept.sync.sync();
  await assert.rejects(answers(kept,{remove:({answer})=>answer(1)}).erase(kept.server,'Shown'),/did not accept/);assert.ok(kept.paths().includes('Shown'));
});

test('a label created while a sync reads the list is not forgotten',async()=>{
  const h=hiddenLabels();await h.sync.sync();
  let making=null;h.failing.listing=async()=>{if(!making){making=h.f.api.writer.change(h.server,new Map([['a',h.inbox]]),'Late',true);await making;}};
  await h.sync.sync();await making;
  assert.ok(h.paths().includes('Late'));assert.deepEqual(h.shown('a'),['Late','Trips']);assert.deepEqual([...h.has.N || []],['1a']);
});

test('until its folder has been read, a label uses the messages Gmail lists',async()=>{
  const h=hiddenLabels();h.cloud.L5={id:'L5',type:'user',name:'Fresh'};h.has.L5=new Set(['1b']);
  const fresh=h.make('Fresh',{ids:['a'],synced:false});h.f.hooks.mfn.folderAdded(fresh);await h.sync.sync();await quiet();
  assert.deepEqual([h.shown('a').includes('Fresh'),h.shown('b')],[false,['Fresh']]);
  fresh.msgDatabase.dBFolderInfo.imapUidValidity=7;h.f.hooks.load.onFolderEvent(fresh,'FolderLoaded');h.f.run();
  assert.deepEqual([h.shown('a').includes('Fresh'),h.shown('b').includes('Fresh')],[true,false],'then the folder decides');
});

test('labels and colors sync on their own when asked, and each says when it last happened',async()=>{
  const h=hiddenLabels(),updated=[];h.has.L1.add('1a');
  for(const folder of [h.all,h.g.server.rootFolder.descendants.find(folder=>folder.name==='Shown')])folder.updateFolder=()=>updated.push(folder.name);
  assert.deepEqual(list(h.sync.state()),[{account:'Test'}]);
  await h.sync.sync({part:'colors'});
  assert.equal(h.scope.gmailLabelColor('trips',h.prefs),'#16a766');assert.deepEqual(h.paths(),['Shown'],'colors alone read no messages');
  assert.deepEqual([h.sync.state()[0].labels,h.sync.state()[0].colors.received],[undefined,1]);
  h.cloud.L2.color={backgroundColor:'#fb4c2f'};await h.sync.sync({part:'labels'});
  assert.deepEqual([h.paths().length,h.shown('a'),h.scope.gmailLabelColor('trips',h.prefs),updated],[4,['Shown','Trips'],'#16a766',[]]);
  assert.equal(h.sync.state()[0].labels.count,4);assert.ok(h.sync.state()[0].labels.time>0);
  h.f.run();await h.sync.sync({part:'labels',interactive:true});assert.deepEqual(updated.sort(),['All Mail','Shown'],'asked by hand, folders already read are updated too');
  await h.sync.sync({part:'colors'});await h.sync.sync({part:'colors'});assert.equal(h.sync.state()[0].colors.received,1,'the pass that follows does not hide what changed');
  h.failing.fail=true;await h.sync.sync({part:'colors'});assert.deepEqual([h.sync.state()[0].colors.error,h.sync.state()[0].labels.count],['refused',4]);
});

test('labels are not called missing before Gmail has answered once',async()=>{
  const h=hiddenLabels();let ready=false,asked=0;h.failing.listing=async()=>{asked++;await quiet();ready=true;};
  h.sync.sync({part:'colors'});await h.sync.settled();
  assert.deepEqual([ready,h.paths().length],[true,4],'a sync of colors alone is not an answer');
  const before=asked;await h.sync.settled();assert.equal(asked,before,'later it does not wait');
  const failing=hiddenLabels();failing.failing.fail=true;await failing.sync.settled();assert.equal(failing.sync.state()[0].labels.error,'refused');
});

test('folders that only repeat labels are told apart from the others',()=>{
  const scope=load(),{server,folder}=gmail(),f=service(scope,[server]);
  folder('INBOX',{flags:FLAGS.Inbox});folder('[Gmail]',{flags:FLAGS.ImapNoselect});folder('[Gmail]/Important');folder('Thunder-G Snoozed');folder('Home');folder('Old',{flags:FLAGS.Archive});
  folder('Only a parent',{flags:FLAGS.ImapNoselect});folder('Only a parent/Trips');folder('Mixed',{flags:FLAGS.ImapNoselect});folder('Mixed/Bin',{flags:FLAGS.Trash});
  assert.deepEqual([...f.api.folderURIs()].map(uri=>uri.slice(12)),['Home','Only a parent','Only a parent/Trips']);
  f.api.close();assert.equal(f.api.folderURIs().size,0);
});

// A stand-in for Thunderbird's list: conversations of headers, open or closed.
function labelView(scope,{conversations=[],tags=[],openKey='gmail:travel'}={}){
  const flags={...FLAGS},calls={renewed:0},matching={value:true};
  function account(key){
    const server={key},folder=(URI,flag)=>({URI:key+'/'+URI,name:URI,server,held:new Map(),isSpecialFolder:mask=>Boolean(flag & mask)});
    return Object.assign(server,{inbox:folder('inbox',FLAGS.Inbox),label:folder('label',0),all:folder('all',FLAGS.AllMail),spam:folder('spam',FLAGS.Junk),synced:1});
  }
  const one=account('one'),two=account('two');
  let key=0;const deliver=(folder,messageId)=>{const header={folder,messageId,messageKey:++key,threadParent:0};folder.held.set(messageId,header);return header;};
  const rows=()=>conversations.flatMap(thread=>thread.open?thread.map((header,at)=>({thread,header,level:at?1:0})):[{thread,header:thread[0],level:0}]);
  const drop=header=>{for(const thread of conversations){const at=thread.indexOf(header);if(at>=0)thread.splice(at,1);}conversations.splice(0,conversations.length,...conversations.filter(thread=>thread.length));};
  // Thunderbird opens a conversation that grows from a single message.
  const hit=header=>{const thread=conversations.find(items=>items[0].folder.server===header.folder.server && items[0].messageId.split('.')[0]===header.messageId.split('.')[0]);if(!thread)conversations.push([header]);else{if(thread.length===1)thread.open=true;thread.push(header);}};
  const view={get rowCount(){return rows().length;},getMsgHdrAt:row=>rows()[row].header,getLevel:row=>rows()[row].level,isContainer:row=>rows()[row].thread.length>1 && !rows()[row].level,isContainerOpen:row=>Boolean(rows()[row].thread.open),
    findIndexOfMsgHdr(header){const at=rows().findIndex(row=>row.header===header);return at<0?0xffffffff:at;},getThreadContainingIndex:row=>{const thread=rows()[row]?.thread || [];return {numChildren:thread.length,getChildHdrAt:at=>thread[at]};},
    QueryInterface(){return this;},onSearchHit:hit,onHdrDeleted:drop};
  const wrapper={searching:false,search:{session:{MatchHdr:()=>matching.value}}};
  const jobs=[],win={gDBView:view,gViewWrapper:wrapper,threadTree:{collapseRowAtIndex(row){rows()[row].thread.open=false;}},setTimeout:fn=>jobs.push(fn),clearTimeout(){jobs.length=0;}};
  const places=server=>[server.inbox,server.label,server.all],gone=new Set();
  Object.assign(scope,{Ci:{nsMsgFolderFlags:flags},testService:{covers:folder=>[one,two].includes(folder?.server),
    find:server=>({synced:server.synced,folder:server.label}),header:(folder,id)=>folder.held.get(id) || null,renew(){calls.renewed++;},
    copies:(server,id)=>places(server).map(folder=>folder.held.get(id)).filter(Boolean),
    repeated:header=>places(header.folder.server).slice(0,places(header.folder.server).indexOf(header.folder)).some(folder=>folder.held.has(header.messageId)),
    labelsFor:header=>!gone.has(header.messageId) && (header.folder.server.label.held.has(header.messageId) || header.labelled)?[{path:'Travel'}]:[]}});
  vm.runInContext(read('inbox.js').match(/function nativeThreadMessages[\s\S]*?\n}\n/)[0]+'thunderGUnifiedLabels=testService',scope);
  const state={key:openKey},keeper=scope.keepArchivedInLabelView(win,{tags:{getAllTags:()=>tags}},()=>state.key);
  return {...one,one,two,scope,deliver,drop,hit,keeper,jobs,win,wrapper,state,calls,matching,gone,conversations,
    leave(headers,target=one.all){headers=[headers].flat();keeper.moved(headers,target);for(const header of headers){header.folder.held.delete(header.messageId);drop(header);}},
    tick(times=1){while(times-- && jobs.length)jobs.shift()();},
    show:()=>conversations.map(thread=>(thread.open?'open ':'')+thread.map(header=>header.folder.URI.replace('one/','')+':'+header.messageId).join('+'))};
}

test('an email archived while its label is open stays in the list, once, also after Undo',()=>{
  for(const options of [{},{openKey:'t',tags:[tag('t','GMAIL-Labels/Travel')]}]){
    const conversations=[],f=labelView(load(),{conversations,...options});
    const first=f.deliver(f.inbox,'a');f.deliver(f.label,'a');f.deliver(f.all,'a');conversations.push([first]);
    f.leave(first);assert.deepEqual(f.show(),[]);f.tick();assert.deepEqual(f.show(),['label:a'],'the copy of the label takes its place');
    // Undo: Thunderbird puts the new inbox copy under the old one, out of sight.
    const again=f.deliver(f.inbox,'a');conversations[0].push(again);f.keeper.arrived(again);f.tick();
    assert.deepEqual(f.show(),['inbox:a']);assert.equal(f.jobs.length,0);
    f.leave(again,f.spam);f.tick();assert.deepEqual(f.show(),[],'spam and trash leave the label');
    // Undo again: the list was told before the message counted as labeled.
    const back=f.deliver(f.inbox,'a');f.keeper.arrived(back);f.tick();assert.deepEqual(f.show(),['inbox:a']);
    f.leave(back,{URI:'local/trash',server:{},isSpecialFolder:()=>true});f.tick();assert.deepEqual(f.show(),['label:a'],'the trash of another account takes no label away');
  }
});

test('an archived conversation stays open or closed as it was, and other lists are left alone',()=>{
  const conversations=[],f=labelView(load(),{conversations}),thread=['c.1','c.2','c.3'].map(id=>{f.deliver(f.label,id);return f.deliver(f.inbox,id);});
  conversations.push([...thread]);
  // The move is reported while the messages are still in the inbox.
  f.keeper.moved(thread,f.all);f.tick();assert.equal(f.jobs.length,1,'waits for them to leave');
  for(const header of thread){f.inbox.held.delete(header.messageId);f.drop(header);}
  f.tick();assert.deepEqual(f.show(),['label:c.1+label:c.2+label:c.3']);
  conversations[0].open=true;const back=f.deliver(f.inbox,'c.2');conversations[0].push(back);f.keeper.arrived(back);f.tick();
  assert.deepEqual(f.show(),['open label:c.1+label:c.3+inbox:c.2'],'one that was open stays open');
  const other=f.deliver(f.inbox,'x');f.leave(other);f.tick();assert.equal(f.show().length,1,'without the label nothing is added');
  f.state.key=undefined;f.leave(back);assert.equal(f.jobs.length,0,'no label is open');
  f.state.key='gmail:travel';const stuck=f.deliver(f.inbox,'c.1');f.keeper.moved([stuck],f.all);f.tick(200);assert.equal(f.jobs.length,0,'does not wait forever');
  f.keeper.moved([stuck],f.all);f.keeper.close();assert.equal(f.jobs.length,0);
  for(const count of [1,2]){
    const list=[],g=labelView(load(),{conversations:list}),pair=['p.1','p.2'].map(id=>{g.deliver(g.label,id);return g.deliver(g.inbox,id);});
    list.push(Object.assign([...pair],{open:true}));g.leave(pair.slice(0,count));g.tick();
    assert.match(g.show()[0],/^open /,'open before '+count+' of 2 left');assert.equal(list[0].length,2);
  }
});

test('an email archived or deleted on another device waits for what Gmail says about the label',()=>{
  const conversations=[],f=labelView(load(),{conversations});
  const [kept,thrown]=['a','b'].map(id=>{f.deliver(f.label,id);const header=f.deliver(f.inbox,id);conversations.push([header]);return header;});
  for(const header of [kept,thrown]){f.inbox.held.delete(header.messageId);f.drop(header);}
  f.keeper.removed([kept,thrown]);f.tick(3);assert.equal(f.calls.renewed,1,'asks once');
  assert.deepEqual(f.show(),[],'the local copy may be out of date');
  f.label.held.delete('b');f.one.synced++;f.tick();assert.deepEqual(f.show(),['label:a']);assert.equal(f.jobs.length,0);
  f.keeper.removed([{get folder(){throw Error('gone');}}]);assert.equal(f.jobs.length,0);
  f.keeper.removed([f.deliver(f.inbox,'a')]);require('node:vm').runInContext('thunderGUnifiedLabels=null',f.scope);f.tick();assert.equal(f.jobs.length,0,'Gmail labels switched off meanwhile');
});

test('the label’s own copy replaces the one from All Mail when Gmail sends it',()=>{
  const conversations=[],f=labelView(load(),{conversations}),first=Object.assign(f.deliver(f.inbox,'a'),{labelled:true});
  Object.assign(f.deliver(f.all,'a'),{labelled:true});conversations.push([first]);
  f.leave(first);f.tick();assert.deepEqual(f.show(),['all:a']);assert.equal(f.calls.renewed,1);
  f.keeper.arrived(f.deliver(f.label,'a'));f.tick();assert.deepEqual(f.show(),['label:a']);
});

test('the same email in two accounts keeps both rows, and filters and loading lists are respected',()=>{
  const conversations=[],f=labelView(load(),{conversations});
  const pair=[f.one,f.two].map(server=>{f.deliver(server.label,'a');const header=f.deliver(server.inbox,'a');conversations.push([header]);return header;});
  f.leave(pair);f.tick();assert.deepEqual(f.show(),['label:a','two/label:a']);
  const hidden=f.deliver(f.inbox,'h');f.deliver(f.label,'h');f.matching.value=false;
  f.leave(hidden);f.tick();assert.equal(f.show().length,2,'the Quick Filter hides it');
  const early=f.deliver(f.inbox,'e');f.deliver(f.label,'e');f.matching.value=true;f.wrapper.searching=true;
  f.leave(early);f.tick(5);assert.equal(f.show().length,2);assert.equal(f.jobs.length,1);
  f.hit(f.label.held.get('e'));f.wrapper.searching=false;f.tick();assert.equal(f.show().length,3,'the list found it: not twice');
});

test('a large archive is followed in steps',()=>{
  const conversations=[],f=labelView(load(),{conversations});
  const many=Array.from({length:450},(_,n)=>{f.deliver(f.label,'m'+n);const header=f.deliver(f.inbox,'m'+n);conversations.push([header]);return header;});
  f.leave(many);f.tick();assert.equal(f.show().length,200);f.tick();f.tick();assert.equal(f.show().length,450);assert.equal(f.jobs.length,0);
});

test('an email moved to Trash or Spam leaves its labels at once, until it comes back',()=>{
  const scope=load(),{server,folder}=gmail(),f=service(scope),{server:elsewhere,folder:other}=gmail();
  const inbox=folder('INBOX',{ids:['a','plain'],flags:FLAGS.Inbox}),home=folder('Home',{ids:['a']}),trash=folder('Trash',{flags:FLAGS.Trash}),foreign=other('Trash',{flags:FLAGS.Trash});
  for(const where of [inbox,home,trash,foreign])where.isSpecialFolder=mask=>Boolean(where.flags & mask);
  f.api.labelsFor(header(inbox,'a'));f.run();
  const names=(where,id='a')=>f.names(header(where,id)),before=f.api.revision;
  f.hooks.mfn.msgsMoveCopyCompleted(false,[header(inbox,'a')],trash);f.hooks.mfn.msgsMoveCopyCompleted(true,[header(inbox,'a')],inbox);
  f.hooks.mfn.msgsMoveCopyCompleted(true,[header(inbox,'a')],foreign);assert.deepEqual(names(home),['Home'],'copies, other folders and other accounts change nothing');
  f.hooks.mfn.msgsMoveCopyCompleted(true,[header(inbox,'plain')],trash);assert.equal(f.api.revision,before,'nothing to count again');
  f.hooks.mfn.msgsMoveCopyCompleted(true,[header(inbox,'a')],trash);
  assert.deepEqual(names(home),[],'the label folder still has its copy');assert.deepEqual(names(trash),['Home'],'in Trash the label stays visible');assert.ok(f.api.revision>before);
  f.hooks.mfn.msgAdded(header(trash,'a'));assert.deepEqual(names(home),[]);
  f.hooks.mfn.msgAdded(header(inbox,'a'));assert.deepEqual(names(home),['Home'],'Undo');
  assert.equal(elsewhere.type,'imap');
});

test('Undo of an archive does not bring back a label that was removed',()=>{
  const scope=load(),{folder}=gmail(),f=service(scope);
  const inbox=folder('INBOX',{ids:['a'],flags:FLAGS.Inbox}),all=folder('[Gmail]/All Mail',{ids:['a'],flags:FLAGS.AllMail}),home=folder('Home');
  // Only the copy in All Mail has Gmail's data, from before the label was removed.
  const stored={...header(all,'a','Home'),getStringProperty:name=>({'X-GM-LABELS':'Home','X-GM-MSGID':'1'})[name] || ''};
  all.msgDatabase.getMsgHdrForMessageID=id=>id==='a'?stored:null;
  f.api.labelsFor(header(inbox,'a'));f.run();f.hooks.load.onFolderEvent(home,'FolderLoaded');f.run();
  assert.deepEqual(f.names(header(inbox,'a')),[]);
  f.hooks.mfn.msgAdded(header(inbox,'a'));assert.deepEqual(f.names(header(inbox,'a')),[],'the inbox copy says nothing new about the label');
  f.hooks.mfn.msgAdded(stored);assert.deepEqual(f.names(header(inbox,'a')),['Home'],'a new list from Gmail does');
});

test('the copies of a message are those a list may show',()=>{
  const scope=load(),{server,folder}=gmail(),f=service(scope);
  const inbox=folder('INBOX',{ids:['a'],flags:FLAGS.Inbox}),all=folder('[Gmail]/All Mail',{ids:['a'],flags:FLAGS.AllMail}),home=folder('Home',{ids:['a']}),trash=folder('Trash',{ids:['a'],flags:FLAGS.Trash});
  for(const where of [inbox,all,home,trash])where.msgDatabase.getMsgHdrForMessageID=id=>id==='a'?header(where,id):null;
  f.api.labelsFor(header(inbox,'a'));f.run();
  assert.deepEqual(list(f.api.copies(server,'a').map(copy=>copy.folder.name)),['INBOX','All Mail','Home']);
  assert.deepEqual(list(f.api.copies(server,'b')),[]);assert.deepEqual(list(f.api.copies({},'a')),[]);
  f.api.close();assert.deepEqual(list(f.api.copies(server,'a')),[]);
});

test('only copies outside the inbox count as archived, and only in Gmail',()=>{
  const scope=load(),{folder}=gmail(),f=service(scope),plain=gmail({isGMailServer:false});
  const at=(name,flag=0,make=folder)=>{const where=make(name,{flags:flag});where.isSpecialFolder=mask=>Boolean(flag & mask);return f.api.archived(header(where,'a'));};
  assert.equal(at('INBOX',FLAGS.Inbox),false);assert.equal(at('Home'),true);assert.equal(at('[Gmail]/All Mail',FLAGS.AllMail),true);
  for(const [name,flag] of [['Trash',FLAGS.Trash],['Spam',FLAGS.Junk],['Drafts',FLAGS.Drafts],['Thunder-G Snoozed',0]])assert.equal(at(name,flag),false,name);
  assert.equal(at('Home',0,plain.folder),false);assert.equal(f.api.archived(null),false);
});
