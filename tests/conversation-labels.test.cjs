const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function fixture(){
 const folders=[],writes=[],timers=new Map(),listeners=new Set(),definitions=[{key:'project',tag:'Project'},{key:'team',tag:'Team'},{key:'$label1',tag:'Legacy'}];let sequence=0;
 const mail={accounts:{allFolders:folders,allIdentities:[]},tags:{getAllTags:()=>definitions},mfn:{addListener(listener){listeners.add(listener)},removeListener(listener){listeners.delete(listener)}}};
 const clock={setTimeout(fn){timers.set(++sequence,fn);return sequence},clearTimeout(id){timers.delete(id)}};
 const scope=require('./localization-context.cjs').createContext({MailServices:mail,console,Ci:{nsMsgFolderFlags:{Drafts:1,Inbox:2,SentMail:4},nsIMsgFolderNotificationService:{msgAdded:1,msgsClassified:2}}});
 for(const name of ['labels.js','independent-reader.js','reading.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g',name),'utf8'),scope);
 function folder(uri,owner='account',flags=0){
  const headers=[];
  const folder={URI:uri,rootFolder:{URI:owner},headers,isSpecialFolder:flag=>!!(flags&flag),
   msgDatabase:{getMsgHdrForMessageID:id=>headers.find(header=>header.messageId===id),getThreadContainingMsgHdr:header=>{
    const members=header.thread || [header];return {threadKey:members[0].messageKey,numChildren:members.length,getChildHdrAt:i=>members[i]};
   }},addKeywordsToMessages(items,keywords){writes.push({folder,items:[...items],keywords});for(const header of items)for(const key of keywords.split(' '))header.keys.add(key)},
   removeKeywordsFromMessages(items,keywords){for(const header of items)for(const key of keywords.split(' '))header.keys.delete(key)}};
  folders.push(folder);return folder;
 }
 function message(folder,id,refs=[],keys=[]){const header={folder,messageId:id,messageKey:folder.headers.length+1,numReferences:refs.length,getStringReference:i=>refs[i],keys:new Set(keys),getStringProperty:()=>[...header.keys].join(' ')};folder.headers.push(header);return header;}
 function flush(){let count=0;while(timers.size){assert.ok(++count<30,'queue drains without notification loops');const [id,fn]=timers.entries().next().value;timers.delete(id);fn();}}
 return {scope,mail,clock,folders,writes,timers,listeners,folder,message,flush};
}

test('label scope follows references, native threads and physical copies across folders, never matching subjects or other accounts',()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent'),archive=f.folder('archive'),other=f.folder('other','second-account');
 const root=f.message(archive,'root'),reply=f.message(sent,'reply',['root']),incoming=f.message(inbox,'incoming',['root','reply']);
 const sibling=f.message(archive,'sibling',['root']);root.thread=[root,sibling];sibling.thread=root.thread;
 const copy=f.message(inbox,'root');const unrelated=f.message(inbox,'unrelated');const foreign=f.message(other,'root');
 const result=f.scope.conversationLabelScope([incoming]);
 assert.equal(result.length,5);for(const header of [incoming,root,reply,sibling,copy])assert.ok(result.includes(header));
 assert.ok(!result.includes(unrelated));assert.ok(!result.includes(foreign));
 assert.ok(!f.scope.conversationPhysicalMessages([root],[other]).includes(foreign),'physical-copy expansion also respects account boundaries');
});

test('new follow-up inherits its verified parent labels without rewriting historical messages',()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent');
 const root=f.message(inbox,'root',[],['project','$Junk']),reply=f.message(sent,'reply',['root'],['team']);reply.label=1;
 const incoming=f.message(inbox,'incoming',['root','reply'],['existing-undefined']);incoming.isRead=false;
 const controller=f.scope.installConversationLabelInheritance(f.mail,f.clock,f.scope.Ci);
 assert.equal(f.writes.length,0,'installation never rewrites existing mailbox labels');
 const listener=[...f.listeners][0];listener.msgAdded(incoming);listener.msgAdded(incoming);
 assert.equal(f.timers.size,1,'deduplicate arrivals before processing');f.flush();
 assert.ok(incoming.keys.has('team'));
 assert.ok(!incoming.keys.has('project'),'labels from other ancestors are not unioned');
 assert.deepEqual([...root.keys],['project','$Junk']);
 assert.deepEqual([...reply.keys],['team']);
 assert.ok(f.writes.every(write=>write.items.every(header=>header===incoming)),'only the arriving reply is written');
 assert.ok(incoming.keys.has('$label1'));assert.equal(reply.label,1);
 assert.ok(root.keys.has('$Junk'));assert.ok(!incoming.keys.has('$Junk'));
 assert.ok(incoming.keys.has('existing-undefined'));assert.equal(incoming.isRead,false);
 const before=f.writes.length;listener.msgsClassified([incoming]);f.flush();assert.equal(f.writes.length,before,'classification retries do not repeat keyword writes');
 controller.close();assert.equal(f.listeners.size,0);
});

test('standalone mail, drafts and shutdown do not produce unintended label assignments',()=>{
 const f=fixture(),inbox=f.folder('inbox'),drafts=f.folder('drafts','account',1);
 const root=f.message(inbox,'root',[],['project']),unrelated=f.message(inbox,'unrelated'),draft=f.message(drafts,'draft',['root']);
 const controller=f.scope.installConversationLabelInheritance(f.mail,f.clock,f.scope.Ci),listener=[...f.listeners][0];
 listener.msgAdded(draft);assert.equal(f.timers.size,0);
 listener.msgAdded(unrelated);f.flush();assert.equal(f.writes.length,0);
 listener.msgAdded(f.message(inbox,'reply',['root']));assert.equal(f.timers.size,1);
 controller.close();assert.equal(f.timers.size,0);listener.msgAdded(root);assert.equal(f.timers.size,0);
});

test('all explicit label operations cover the conversation, clear legacy labels, and preserve other labels',()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent');
 const root=f.message(inbox,'root',[],['project','team']),reply=f.message(sent,'reply',['root'],['team']);root.label=1;reply.label=1;
 f.scope.applyConversationLabel([reply],'project',true);assert.ok(root.keys.has('project'));assert.ok(reply.keys.has('project'));
 f.scope.applyConversationLabel([reply],'project',false);for(const header of [root,reply]){assert.ok(!header.keys.has('project'));assert.ok(header.keys.has('team'));}
 f.scope.applyConversationLabel([reply],'$label1',false);assert.equal(root.label,0);assert.equal(reply.label,0);
});

test('native Tag targets the active Sent card even when the Inbox selection is a different thread member',()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent'),root=f.message(inbox,'root'),reply=f.message(sent,'reply',['root'],['team']);
 const original=()=>assert.fail('unexpected native writer');
 const win={gDBView:{getSelectedMsgHdrs:()=>[root]},commandController:{_toggleMessageTag:original,_removeAllMessageTags:original}};
 const applied=[];f.scope.applyMessageLabels=(messages,key,add)=>applied.push({messages,key,add});
 const controller=f.scope.installConversationLabelCommands(win,()=>reply);
 win.commandController._toggleMessageTag('project',true);
 win.commandController._removeAllMessageTags();
 assert.deepEqual(applied.map(({messages,key,add})=>[messages.length,messages[0]===reply,key,add]),[[1,true,'project',true],[1,true,'team',false]]);
 controller.close();assert.equal(win.commandController._toggleMessageTag,original);assert.equal(win.commandController._removeAllMessageTags,original);
});


test('automatic inheritance rejects unrelated native-thread members and never removes the existing project label',()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent');
 const definitions=f.mail.tags.getAllTags();definitions.push({key:'unine-urbino',tag:'unine-urbino'},{key:'visiting-phd/fernando',tag:'visiting-phd/fernando'},{key:'circula',tag:'fns/circula'});
 // Redacted header-only reproduction: one parent reference, as in the supplied email.
 const rootId='project-announcement@university.test';
 const incoming=f.message(inbox,'project-reply@example.test',[rootId],['circula']);
 const root=f.message(sent,rootId,[],['circula']);
 const unrelated=f.message(inbox,'unrelated-message',[],['unine-urbino','visiting-phd/fernando']);
 incoming.thread=[incoming,unrelated];unrelated.thread=incoming.thread;
 const controller=f.scope.installConversationLabelInheritance(f.mail,f.clock,f.scope.Ci),listener=[...f.listeners][0];
 listener.msgAdded(incoming);f.flush();
 assert.deepEqual([...incoming.keys],['circula']);assert.deepEqual([...root.keys],['circula']);
 assert.deepEqual([...unrelated.keys],['unine-urbino','visiting-phd/fernando']);assert.equal(f.writes.length,0,'native grouping alone cannot cause automatic label writes');
 controller.close();
});

test('strict inheritance retains valid cross-folder ancestors, siblings and descendants with exact reference links',()=>{
 const f=fixture(),inbox=f.folder('inbox'),archive=f.folder('archive'),sent=f.folder('sent');
 const root=f.message(archive,'root',[],['project']),sibling=f.message(archive,'sibling',['root'],['team']);root.thread=[root,sibling];sibling.thread=root.thread;
 const outgoing=f.message(sent,'outgoing',['root']),incoming=f.message(inbox,'incoming',['root','outgoing']);
 const members=f.scope.conversationLabelScope([incoming],null,{requireReferences:true});
 assert.equal(members.length,4);for(const header of [root,sibling,outgoing,incoming])assert.ok(members.includes(header));
 f.scope.inheritConversationLabels(members,f.mail);
 for(const header of members){assert.ok(header.keys.has('project'));assert.ok(header.keys.has('team'));}
});

test('changed-subject reference branches cannot spread labels into another conversation',()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent');
 const root=f.message(inbox,'root',[],['project']);
 const unrelated=f.message(sent,'renamed',['root'],['team']);
 const incoming=f.message(inbox,'new',['root']);
 root.mime2DecodedSubject='Stratégie calcul scientifique';
 incoming.mime2DecodedSubject='RE: Stratégie calcul scientifique';
 unrelated.mime2DecodedSubject='ok final?';
 root.thread=[root,unrelated,incoming];incoming.thread=root.thread;unrelated.thread=root.thread;
 const members=f.scope.conversationLabelScope([incoming],null,{requireReferences:true});
 assert.ok(!members.includes(unrelated));
 f.scope.inheritConversationLabels(members,f.mail);
 assert.ok(incoming.keys.has('project'));
 assert.ok(!incoming.keys.has('team'));
 assert.ok(unrelated.keys.has('team'),'existing assignments survive');
});

test('warning-prefixed replies inherit labels only within the same subject boundary',()=>{
 const f=fixture(),inbox=f.folder('inbox');
 const root=f.message(inbox,'root',[],['project']);
 const reply=f.message(inbox,'reply',['root']);
 const different=f.message(inbox,'different',['root'],['team']);
 root.mime2DecodedSubject='CUSO Winter School';
 reply.mime2DecodedSubject='Re: [!] CUSO Winter School';
 different.mime2DecodedSubject='Re: [!] ok final?';
 root.thread=reply.thread=different.thread=[root,reply,different];
 const members=f.scope.conversationLabelScope([reply],null,{requireReferences:true});
 assert.ok(members.includes(root));assert.ok(!members.includes(different));
 f.scope.inheritConversationLabels(members,f.mail);
 assert.ok(reply.keys.has('project'));assert.ok(!reply.keys.has('team'));
});

test('classification alone never propagates labels across existing mail',()=>{
 const f=fixture(),inbox=f.folder('inbox');
 const old=f.message(inbox,'old',[],['project']),reply=f.message(inbox,'reply',['old'],['team']);
 const controller=f.scope.installConversationLabelInheritance(f.mail,f.clock,f.scope.Ci);
 [...f.listeners][0].msgsClassified([old,reply]);f.flush();
 assert.equal(f.writes.length,0);
 controller.close();
});
test('copy resolution rejects a database result with a different Message-ID',()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent');
 const selected=f.message(inbox,'wanted',[],['project']),unrelated=f.message(sent,'other',[],['team']);
 sent.msgDatabase.getMsgHdrForMessageID=()=>unrelated;
 assert.deepEqual(Array.from(f.scope.conversationPhysicalMessages([selected],[sent])),[selected]);
});

test('Inbox label confirmation reaches Sent-only descendants in the selected account',async()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent'),other=f.folder('foreign','other');
 const root=f.message(inbox,'root'),reply=f.message(sent,'reply',['root']);
 const next=f.message(sent,'next',['reply']),foreign=f.message(other,'foreign',['root']);
 const unrelated=f.message(sent,'unrelated');
 sent.messages=sent.headers;other.messages=other.headers;
 const messages=await f.scope.listLabelMessages([root],[sent,other],f.clock,()=>false);
 f.scope.applyConversationLabel(messages,'team',true);
 for(const header of [root,reply,next])assert.ok(header.keys.has('team'));
 for(const header of [foreign,unrelated])assert.ok(!header.keys.has('team'));
});

test('a list row that folds separate messages is labelled as a whole, and only that row',async()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent');sent.messages=sent.headers;
 const notice=(id,subject='Paper 100',author='Notices <notify@example.com>')=>Object.assign(f.message(inbox,id),{subject,mime2DecodedSubject:subject,author});
 const newest=notice('d'),third=notice('c'),second=notice('b'),oldest=notice('a'),other=notice('other','Paper 200'),apart=notice('apart');
 for(const header of [newest,third,second,oldest,other])header.dateInSeconds=1e6;
 apart.dateInSeconds=1e6-13*3600;
 const child=notice('child','Renamed');oldest.thread=[oldest,child];child.thread=oldest.thread;
 f.mail.headerParser={parseEncodedHeader:value=>{const [,name,email]=value.match(/^(.*) <(.*)>$/);return [{name,email}];}};
 f.scope.nativeThreadMessages=(view,index)=>view.rows[index].thread || [view.rows[index]];
 const open=new Set(),rows=[newest,third,second,oldest,other,apart];
 const view={rows,rowCount:rows.length,getMsgHdrAt:i=>rows[i],findIndexOfMsgHdr:h=>rows.includes(h)?rows.indexOf(h):0xffffffff,
  isContainer:i=>!!rows[i].thread,isContainerOpen:i=>open.has(i)},win={gDBView:view};
 const ids=list=>Array.from(list,h=>h.messageId).sort().join(' '),state=list=>{const {checked,mixed}=f.scope.labelAssignmentState({key:'project'},list);return [checked,mixed];};
 newest.keys.add('project');
 const row=f.scope.listRowMessages(win,[newest]);
 assert.equal(ids(row),'a b c child d','the folded messages and the replies under them, never another conversation');
 assert.deepEqual(state([newest]),[true,false]);assert.deepEqual(state(row),[false,true],'one labelled message of several is a dash, not a tick');
 f.scope.applyConversationLabel(await f.scope.listLabelMessages(row,[sent],f.clock,()=>false),'project',true);
 assert.deepEqual(state(row),[true,false]);assert.ok(!other.keys.has('project'));assert.ok(!apart.keys.has('project'));
 assert.equal(ids(f.scope.listRowMessages(win,[newest,third])),'a b c child d','selected members are not counted twice');
 assert.equal(ids(f.scope.listRowMessages(win,[child])),'child','a message without a row of its own stays alone');
 open.add(3);
 assert.equal(ids(f.scope.listRowMessages(win,[newest])),'b c d','an expanded thread is a separate row');
 assert.equal(ids(f.scope.listRowMessages(win,[oldest])),'a');
});

test('native Tag reopens on each of five messages without carrying over a checkmark',()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent');
 const messages=Array.from({length:5},(_,i)=>f.message(i===3?sent:inbox,String(i)));
 messages[0].keys.add('project');
 let active,show,checked;
 const doc={addEventListener(_,fn){show=fn;},removeEventListener(){}};
 const checks=f.scope.installReaderTagChecks(doc,()=>active);
 for(const id of ['hdrTagDropdown','toolbarTagPopup','tagMenu-tagpopup','mailContext-tagpopup']){
  for(const i of [0,1,2,3,4,0]){
   active=messages[i];checked=true; // native tab still selects the first message
   show({target:{id,querySelectorAll:()=>[{getAttribute:()=>'project',toggleAttribute(_,value){checked=value;}}]}});
   assert.equal(checked,i===0);
  }
 }
 checks.close();
});


test('bulk label writes coalesce synchronous refreshes and flush even after failure',()=>{
 const f=fixture(),inbox=f.folder('inbox');
 const messages=Array.from({length:50},(_,i)=>f.message(inbox,String(i)));
 let refreshes=0,notifications=0;
 function refresh(){if(!f.scope.deferLabelRefresh(refresh))refreshes++;}
 const write=inbox.addKeywordsToMessages;
 inbox.addKeywordsToMessages=(headers,keys)=>{
  write(headers,keys);
  for(const header of headers){notifications++;refresh();}
 };
 f.scope.runLabelUpdates(()=>{
  f.scope.applyMessageLabels(messages,'team',true,null,null,true);
  f.scope.applyMessageLabels(messages,'project',true,null,null,true);
  refresh();
 });
 assert.equal(notifications,100);assert.equal(refreshes,1);
 assert.ok(messages.every(header=>header.keys.has('team') && header.keys.has('project')));
 assert.throws(()=>f.scope.runLabelUpdates(()=>{refresh();throw Error('write failed')}),/write failed/);
 assert.equal(refreshes,2,'pending refreshes drain after partial failure');
 refresh();assert.equal(refreshes,3,'future refreshes are not stuck in a transaction');
});

test('label confirmation reuses cached Sent candidates without enumerating Sent again',async()=>{
 const f=fixture(),inbox=f.folder('inbox'),sent=f.folder('sent');
 const root=f.message(inbox,'root'),reply=f.message(sent,'reply',['root']);
 Object.defineProperty(sent,'messages',{get(){throw Error('must use cached summaries')}});
 let requests=0;
 const cache={getSentCandidates(folders){requests++;assert.deepEqual(Array.from(folders),[sent]);return Promise.resolve([{header:reply,ids:['reply','root']}]);}};
 const result=await f.scope.listLabelMessages([root],[sent],f.clock,()=>false,cache);
 assert.equal(requests,1);assert.ok(result.includes(reply));assert.ok(result.includes(root));
 const cancelled=await f.scope.listLabelMessages([root],[sent],f.clock,()=>true,cache);
 assert.ok(!cancelled.includes(reply),'a stale selection cannot consume a completed cache lookup');
});
