const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const scope=require('./localization-context.cjs').createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/compose.js'),'utf8'),scope);
function preferences(initial={}) {
  const values=new Map(Object.entries(initial));
  const defaults={'mail.compose.autosave':true,'mail.compose.autosaveinterval':5};
  return {values,prefHasUserValue:key=>values.has(key),clearUserPref:key=>values.delete(key),
    getBoolPref:key=>values.has(key)?values.get(key):defaults[key],getIntPref:key=>values.has(key)?values.get(key):defaults[key],
    getStringPref:(key,fallback)=>values.get(key)??fallback,
    setBoolPref:(key,value)=>values.set(key,value),setIntPref:(key,value)=>values.set(key,value),setStringPref:(key,value)=>values.set(key,value)};
}
test('draft autosave uses native preferences and restores original values and user-pref presence',()=>{
  const prefs=preferences({'mail.compose.autosave':false});
  const controller=scope.createComposeAutosave(prefs);
  controller.set(true,1);assert.equal(prefs.getBoolPref('mail.compose.autosave'),true);
  assert.equal(prefs.getIntPref('mail.compose.autosaveinterval'),1);
  controller.set(true,10);controller.close();
  assert.equal(prefs.getBoolPref('mail.compose.autosave'),false);
  assert.equal(prefs.prefHasUserValue('mail.compose.autosaveinterval'),false);
  assert.equal(prefs.getIntPref('mail.compose.autosaveinterval'),5);
});
test('autosave snapshot survives an interrupted session and independent changes are preserved',()=>{
  const prefs=preferences({'mail.compose.autosave':false,'mail.compose.autosaveinterval':10});
  scope.createComposeAutosave(prefs).set(true,1);
  const restarted=scope.createComposeAutosave(prefs);restarted.set(true,2);
  prefs.setIntPref('mail.compose.autosaveinterval',8);restarted.close();
  assert.equal(prefs.getBoolPref('mail.compose.autosave'),false);
  assert.equal(prefs.getIntPref('mail.compose.autosaveinterval'),8);
  assert.equal(prefs.prefHasUserValue('extensions.thunderg.composeAutosaveSnapshot'),false);
});
test('invalid intervals cannot create zero-delay autosave loops and closed controllers do not write',()=>{
  const prefs=preferences(),controller=scope.createComposeAutosave(prefs);
  controller.set(true,0);assert.equal(prefs.getIntPref('mail.compose.autosaveinterval'),1);
  controller.close();controller.set(true,2);assert.equal(prefs.getIntPref('mail.compose.autosaveinterval'),5);
});
test('inline replies pass exact header, native reply type, identity and default account format to native composer',()=>{
 const types={ReplyToSender:1,ReplyAll:2,ForwardInline:3},Ci={nsIMsgCompType:types,nsIMsgCompFormat:{Default:0}};
 const identity={key:'account-signature-and-drafts'};const fields={};
 const Cc={'@mozilla.org/messengercompose/composeparams;1':{createInstance:()=>({})},'@mozilla.org/messengercompose/composefields;1':{createInstance:()=>fields}};
 const header={folder:{getUriForMsg:value=>{assert.equal(value,header);return 'imap-message://Sent#42'}}};
 for(const [command,type] of [['cmd_replySender',1],['cmd_replyall',2],['cmd_forwardInline',3]]){
  const params=scope.inlineReplyParams(header,command,{},Ci,Cc,{getIdentityForHeader(value,kind){assert.equal(value,header);assert.equal(kind,type);return [identity]}});
  assert.equal(params.type,type);assert.equal(params.identity,identity);assert.equal(params.originalMsgURI,'imap-message://Sent#42');assert.equal(params.composeFields,fields);assert.equal(params.format,0);
 }
 assert.throws(()=>scope.inlineReplyParams(header,'cmd_unsupported',{},Ci,Cc,{}));
});
test('inline compose preserves an open reply across navigation and guards dirty window/tab closure with native draft prompts',async()=>{
 let observer,frame,mayClose=false,paramsReceived;const events=new Map(),timers=new Map(),nativeEvents=new Map(),stateListeners=new Set();
 function element(tag){return {tag,style:{},dataset:{},children:[],events:{},getBoundingClientRect:()=>({width:0,height:0}),setAttribute(){},append(...values){for(const value of values){value.parentNode=this;this.children.push(value)}},replaceChildren(...values){this.children=[];this.append(...values)},moveBefore(value){if(value.parentNode)value.parentNode.children=value.parentNode.children.filter(item=>item!==value);this.append(value)},scrollIntoView(){this.revealed=true},isConnected:true,remove(){this.removed=true},focus(){this.focused=true},addEventListener(name,fn){this.events[name]=fn},removeEventListener(name){delete this.events[name]}};}
 const appChrome={XULBrowserWindow:{original:true}},oldChrome=appChrome.XULBrowserWindow;
 const mode={tryCloseTab:()=>true},tab={mode},main={document:{getElementById:()=>({tabInfo:[tab]})},docShell:{treeOwner:{QueryInterface(){return {getInterface:()=>appChrome}}}},addEventListener(name,fn){events.set(name,fn)},removeEventListener(name){events.delete(name)}};
 const native={addEventListener(name,fn){nativeEvents.set(name,fn)},removeEventListener(name){nativeEvents.delete(name)},document:{addEventListener(){},removeEventListener(){}},gMsgCompose:{compFields:{draftId:''},RegisterStateListener(fn){stateListeners.add(fn)},UnregisterStateListener(fn){stateListeners.delete(fn)}},GetCurrentEditor:()=>({}),ComposeCanClose:()=>mayClose,SetMsgBodyFrameFocus(){}};
 const sidebar={getBoundingClientRect:()=>({width:260,right:260,left:0})};
 const doc={getElementById:id=>id==='folderPane'?sidebar:null,documentElement:element('html'),createElement:element,createElementNS:(ns,tag)=>element(tag),createXULElement(){
  frame=element('browser');frame.browsingContext={};native.browsingContext=frame.browsingContext;
  frame.contentWindow=native;frame.contentDocument={getElementById:()=>null,documentURI:'chrome://messenger/content/messengercompose/messengercompose.xhtml',createElement:element,documentElement:element('html')};
  frame.loadURI=()=>{observer.observe(native);paramsReceived=native.arguments[0];nativeEvents.get('compose-window-init')?.();for(const listener of stateListeners)listener.NotifyComposeBodyReady?.();frame.events.load({target:frame.contentDocument})};return frame;
 }};
 const win={document:doc,browsingContext:{topChromeWindow:main},setTimeout(fn){timers.set(1,fn);return 1},clearTimeout(id){timers.delete(id)},addEventListener(name,fn){events.set('pane-'+name,fn)},removeEventListener(name){events.delete('pane-'+name)}};tab.chromeBrowser={contentWindow:win};
 const testScope=require('./localization-context.cjs').createContext({
  Ci:{nsIMsgCompType:{New:0,ReplyToSender:1,ReplyAll:2},nsIMsgCompFormat:{Default:0}},
  Cc:{'@mozilla.org/messengercompose/composeparams;1':{createInstance:()=>({})},'@mozilla.org/messengercompose/composefields;1':{createInstance:()=>({})}},
  MailServices:{},ChromeUtils:{importESModule:()=>({MailUtils:{getIdentityForHeader:()=>[{key:'chosen-account'}]}})},
  Services:{obs:{addObserver(value){observer=value},removeObserver(){}},io:{newURI:value=>value},scriptSecurityManager:{getSystemPrincipal:()=>({})}}
 });vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/compose.js'),'utf8'),testScope);
 let feedback;testScope.installInlineSendStatus=(native,clock,onState)=>{feedback=onState;return {close(){}}};
 const composer=testScope.createInlineCompose(win),header={mime2DecodedSubject:'Original',folder:{getUriForMsg:()=> 'imap-message://Sent#42'}};
 const inline=element('conversation'),scrollHost={hidden:false};
 composer.open(header,'cmd_replyall',{container:inline,scrollHost});assert.equal(composer.presentation,'inline');assert.equal(composer.active,true);assert.equal(paramsReceived.type,2);assert.equal(paramsReceived.identity.key,'chosen-account');assert.equal(appChrome.XULBrowserWindow,oldChrome);
 const controls=inline.children[0].children[0].children;
 assert.equal(controls[1].children[1].textContent,'Save draft');
 assert.equal(controls[2].children[1].textContent,'Detach reply');
 assert.equal(controls[3].children[1].textContent,'Separate window');
 assert.equal(controls[3].children[0].tag,'svg','window action has a window illustration, not a send arrow');
 const originalFrame=frame;
 feedback({state:'sending'});assert.equal(inline.children[0].hidden,false,'sending must never hide/destroy the embedded editor');assert.equal(frame.removed,undefined);
 feedback({state:'draft-error',error:'Connection failed',draftError:'Disk full'});assert.equal(inline.children[0].hidden,false);
 native.gMsgCompose.bodyModified=true;
 composer.float();assert.equal(composer.presentation,'floating');assert.equal(frame,originalFrame);assert.equal(native.gMsgCompose.bodyModified,true);
 assert.equal(controls[2].children.at(-1).textContent,'Return to conversation');
 composer.returnInline();assert.equal(composer.presentation,'inline');assert.equal(frame,originalFrame);
 composer.open({mime2DecodedSubject:'Another conversation'},'cmd_replySender');assert.equal(frame,originalFrame);assert.equal(composer.target,header);assert.equal(composer.command,'cmd_replyall');
 assert.equal(composer.close(),false);assert.equal(frame.removed,undefined,'cancel/save-in-progress must not destroy the editor');
 let prevented=false;events.get('close')({preventDefault(){prevented=true}});assert.equal(prevented,true);
 assert.equal(mode.tryCloseTab(tab),false,'closing a mail tab must honor native cancellation too');
 assert.equal(mode.tryCloseTab({}),true,'other tabs keep native behavior');
 // Native compose closes itself only after send/save has completed; the host then releases it.
 native.close();assert.equal(composer.active,false);assert.equal(originalFrame.removed,true);
 composer.open(null,'cmd_newMessage');assert.equal(paramsReceived.type,0);assert.equal(composer.presentation,'floating');assert.equal(composer.target,null);composer.returnInline();assert.equal(composer.presentation,'full');
 const fullPanel=doc.documentElement.children.at(-1);assert.equal(fullPanel.style.left,'12px','expanded composer uses a modal inset');
 sidebar.getBoundingClientRect=()=>({width:340,right:340,left:0});events.get('pane-resize')();assert.equal(fullPanel.style.left,'12px','expanded composer keeps its modal inset when the sidebar changes');
 composer.float();assert.equal(composer.presentation,'floating');const newFrame=frame;composer.minimize();assert.equal(frame,newFrame);assert.equal(composer.active,true);composer.minimize();assert.equal(frame,newFrame);composer.returnInline();assert.equal(composer.presentation,'full');assert.equal(frame,newFrame);
 composer.open(header,'cmd_replySender');assert.equal(composer.command,'cmd_newMessage','Reply must not replace an open new message');let closeSaves=0;testScope.saveInlineReplyDraft=async()=>{closeSaves++;throw new Error('Draft folder unavailable')};
 testScope.initialComposeText.set(native,'');native.GetCurrentEditor=()=>({outputToString:()=> 'A reply I wrote'});
 const closeControl=doc.documentElement.children.at(-1).children[0].children[4];
 await closeControl.events.click();assert.equal(composer.active,true,'failed close-save preserves reply');
 testScope.saveInlineReplyDraft=async()=>{closeSaves++;return 'draft://confirmed'};
 await closeControl.events.click();assert.equal(closeSaves,2);assert.equal(composer.active,false,'Close waits for saved draft');
 mayClose=true;assert.equal(composer.close(),true);assert.equal(composer.active,false);assert.equal(events.has('close'),false);
});
test('separate-window transfer waits for native draft completion and retains failures',async()=>{
 const draftScope=require('./localization-context.cjs').createContext({Ci:{nsIMsgCompDeliverMode:{SaveAsDraft:4}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/compose.js'),'utf8'),draftScope);
 for(const success of [true,false]){
  let listener,unregistered=false,started=false;
  const compose={compFields:{draftId:''},RegisterStateListener(value){listener=value},UnregisterStateListener(value){assert.equal(value,listener);unregistered=true}};
  const native={gMsgCompose:compose,GenericSendMessage(mode){assert.equal(mode,4);started=true}};
  const pending=draftScope.saveInlineReplyDraft(native,{setTimeout,clearTimeout},1000);
  await Promise.resolve();assert.equal(started,true);assert.equal(unregistered,false);
  compose.compFields.draftId=success?'imap-message://Drafts#123':'';
  listener.ComposeProcessDone(success?0:1);
  if(success)assert.equal(await pending,'imap-message://Drafts#123');else await assert.rejects(pending,/Could not save/);
  assert.equal(unregistered,true);assert.equal(native.gMsgCompose,compose);
 }
 await assert.rejects(draftScope.saveInlineReplyDraft({gSaveOperationInProgress:true},{setTimeout,clearTimeout}),/Wait/);
});

test('new-message parameters preserve folder identity and native format without a reply URI',()=>{
 const custom={key:'custom-signature'},server={key:'server-signature'},Ci={nsIMsgCompType:{New:0},nsIMsgCompFormat:{Default:2}},Cc={
 '@mozilla.org/messengercompose/composeparams;1':{createInstance:()=>({})},
 '@mozilla.org/messengercompose/composefields;1':{createInstance:()=>({})}};
 const utils={getIdentityForServer(value){assert.equal(value,'server');return [server]}};
 for(const [folder,identity] of [[{customIdentity:custom,server:'server'},custom],[{server:'server'},server],[null,null]]){
  const params=scope.inlineNewMessageParams(folder,Ci,Cc,utils);
  assert.equal(params.type,0);assert.equal(params.format,2);assert.equal(params.identity,identity);
  assert.equal(params.originalMsgURI,undefined);assert.deepEqual(Object.keys(params.composeFields),[]);
 }
});
test('Write is opt-in, reuses the existing compose controller, and restores native commands',()=>{
 const native=[],opens=[],folder={server:{type:'imap'}};
 const controller={doCommand(...args){native.push(args);return 'native'}};
 const win={commandController:controller,gFolder:folder},original=controller.doCommand;
 let created=0;const composer={open(...args){opens.push(args)}};
 const hook=scope.installInlineNewMessage(win,()=>{created++;return composer});
 scope.inlineNewMessageEnabled=false;assert.equal(controller.doCommand('cmd_newMessage'),'native');
 scope.inlineNewMessageEnabled=true;controller.doCommand('cmd_newMessage');controller.doCommand('cmd_newMessage');
 assert.equal(created,1);assert.equal(opens.length,2);assert.equal(opens[0][0],null);assert.equal(opens[0][1],'cmd_newMessage');assert.equal(opens[0][2].folder,folder);
 controller.doCommand('cmd_forwardInline');controller.doCommand('cmd_newMessage',{shiftKey:true});
 folder.server.type='nntp';controller.doCommand('cmd_newMessage');assert.equal(native.length,4);
 scope.inlineNewMessageEnabled=false;controller.doCommand('cmd_newMessage');assert.equal(native.length,5);
 hook.close();assert.equal(controller.doCommand,original);
});

test('main-window Write and shortcut route to the active pane without affecting other tabs',()=>{
 const calls=[],opens=[],win={gFolder:{server:{type:'imap'}},commandController:{doCommand(){calls.push('pane-native')}}};
 const original=function(){calls.push('main-native')};
 const tabmail={currentAbout3Pane:win},main={MsgNewMessage:original,document:{getElementById:()=>tabmail}};
 win.browsingContext={topChromeWindow:main};
 const hook=scope.installInlineNewMessage(win,()=>({open(){opens.push('new')}}));
 scope.inlineNewMessageEnabled=true;main.MsgNewMessage({});assert.equal(opens.length,1);assert.equal(calls.length,0);
 tabmail.currentAbout3Pane={};main.MsgNewMessage({});assert.equal(calls.pop(),'main-native');
 tabmail.currentAbout3Pane=win;main.MsgNewMessage({shiftKey:true});assert.equal(calls.pop(),'main-native');
 scope.inlineNewMessageEnabled=false;main.MsgNewMessage({});assert.equal(calls.pop(),'main-native');
 hook.close();assert.equal(main.MsgNewMessage,original);
});

test('embedded attachment picker anchors to the mail window and preserves native file handling',async()=>{
 let resultCallback,initArgs,restored=0,added,files=[{name:'qa.txt'},{name:'qa2.txt'}],last;
 const original=()=>{},native={AttachFile:original,gMsgCompose:{},gAttachmentBucket:{itemCount:1},
  document:{l10n:{async formatValue(){return 'Attach files'}}},toggleAttachmentPane(mode){assert.equal(mode,'show');restored++},
  GetLastAttachDirectory:()=> 'previous-directory',FileToAttachment:file=>({name:file.name}),
  AddAttachments(items){added=items},SetLastAttachDirectory(file){last=file}};
 const picker={files,init(...args){initArgs=args},appendFilters(value){assert.equal(value,7)},open(callback){resultCallback=callback}};
 const classes={'@mozilla.org/filepicker;1':{createInstance:()=>picker}},interfaces={nsIFilePicker:{modeOpenMultiple:2,filterAll:7,returnOK:0}};
 const host={browsingContext:{host:true}},hook=scope.installEmbeddedAttachmentPicker(native,host,classes,interfaces);
 await native.AttachFile();assert.equal(initArgs[0],host.browsingContext);assert.equal(initArgs[1],'Attach files');assert.equal(initArgs[2],2);
 assert.equal(picker.displayDirectory,'previous-directory');assert.equal(restored,1);
 resultCallback(0);assert.equal(added.length,2);assert.equal(added[1].name,'qa2.txt');assert.equal(last,files[1]);
 added=null;await native.AttachFile();resultCallback(1);assert.equal(added,null,'Cancel leaves attachments unchanged');
 await native.AttachFile();hook.close();resultCallback(0);assert.equal(added,null,'late picker results cannot affect a closed compose window');assert.equal(native.AttachFile,original);
});

function composeEventTarget(){
 const listeners=new Map();return {listeners,addEventListener(name,fn){listeners.set(name,fn)},removeEventListener(name){listeners.delete(name)},emit(name,event={}){listeners.get(name)?.({type:name,...event})}};
}
test('draft status waits for native success, clears on edits, handles failure and edits during autosave, and cleans up',()=>{
 const document=composeEventTarget(),body=composeEventTarget(),native=Object.assign(composeEventTarget(),{document,GetCurrentEditor:()=>({document:body})});
 let listener;native.gMsgCompose={compFields:{draftId:'old-draft'},bodyModified:false,RegisterStateListener(value){listener=value},UnregisterStateListener(value){assert.equal(value,listener);listener=null}};
 const timers=new Map();let sequence=0;
 const clock={setTimeout(fn,delay){timers.set(++sequence,{fn,delay});return sequence},clearTimeout(id){timers.delete(id)}};
 const complete=()=>{for(const [id,task] of [...timers])if(task.delay===0){timers.delete(id);task.fn()}};
 const status={dataset:{},style:{}},modes={SaveAsDraft:4,AutoSaveAsDraft:7};
 const hook=scope.installComposeDraftStatus(native,status,clock,modes);
 assert.equal(status.textContent,'Not saved','an old draft URI is not evidence of a new save');
 native.emit('compose-send-message',{detail:{msgType:7}});assert.equal(status.textContent,'Saving…');
 listener.ComposeProcessDone(0);assert.equal(status.textContent,'Saving…','native flags must settle before showing success');complete();
 assert.equal(status.textContent,'✓ Saved');assert.match(status.style.color,/#137333/);
 body.emit('input');assert.equal(status.textContent,'Unsaved changes','body edits clear success immediately');
 native.emit('compose-send-message',{detail:{msgType:4}});listener.ComposeProcessDone(1);complete();assert.equal(status.textContent,'Save failed','a previous draft cannot hide a failure');
 native.emit('compose-send-message',{detail:{msgType:7}});body.emit('input');native.gMsgCompose.bodyModified=true;listener.ComposeProcessDone(0);complete();
 assert.equal(status.textContent,'Unsaved changes','typing during autosave is not reported as saved');
 native.gMsgCompose.bodyModified=false;native.emit('compose-send-message',{detail:{msgType:4}});listener.ComposeProcessDone(0);complete();assert.equal(status.textContent,'✓ Saved');
 document.emit('input',{isTrusted:false});document.emit('change',{isTrusted:true});assert.equal(status.textContent,'✓ Saved','native serialization and clean blur events do not clear success');
 native.gContentChanged=true;document.emit('attachments-added');assert.equal(status.textContent,'Unsaved changes');
 native.emit('compose-send-message',{detail:{msgType:0}});assert.equal(status.textContent,'Unsaved changes','sending is not draft saving');
 hook.close();assert.equal(timers.size,0);assert.equal(listener,null);assert.equal(body.listeners.size,0);assert.equal(document.listeners.size,0);assert.equal(native.listeners.size,0);
});

function floatingFixture(prefs,dir='ltr',testScope=scope) {
 function element(){return Object.assign(composeEventTarget(),{style:{},children:[],setAttribute(){},append(item){this.children.push(item)},remove(){this.removed=true},setPointerCapture(id){this.captured=id},hasPointerCapture(id){return this.captured===id},releasePointerCapture(){this.captured=null}})}
 const panel=element();panel.getBoundingClientRect=()=>({width:parseFloat(panel.style.width)||720,height:parseFloat(panel.style.height)||600});
 const win={document:{documentElement:{dir},createElement:element,createElementNS:element}};
 const hook=testScope.installFloatingComposeResize(win,panel,prefs),[corner,top,side]=panel.children;
 return {panel,hook,corner,top,side};
}
test('floating resize uses pointer capture, clamps to the message area, preserves dimensions and supports keyboard resizing',()=>{
 const {panel,hook,corner,top,side}=floatingFixture();
 const limits={maxWidth:900,maxHeight:700};hook.update(true,limits);assert.equal(panel.style.width,'720px');
 const event=(values={})=>({button:0,pointerId:1,clientX:200,clientY:200,preventDefault(){},stopPropagation(){},...values});
 corner.emit('pointerdown',event());assert.equal(corner.captured,1);
 corner.emit('pointermove',event({clientX:100,clientY:150}));assert.equal(panel.style.width,'820px');assert.equal(panel.style.height,'650px');
 corner.emit('pointermove',event({clientX:-200,clientY:-200}));assert.equal(panel.style.width,'900px');assert.equal(panel.style.height,'700px');
 corner.emit('pointerup');assert.equal(corner.captured,null);
 hook.update(false,limits);assert.equal(corner.hidden,true);
 panel.style.width='1200px';hook.update(true,limits);assert.equal(panel.style.width,'900px','detach/return retains the user choice');
 hook.update(true,{maxWidth:300,maxHeight:250});assert.equal(panel.style.width,'300px');assert.equal(panel.style.height,'250px','small viewports override minimum sizes');
 hook.update(true,limits);assert.equal(panel.style.width,'900px');
 corner.emit('keydown',event({key:'ArrowRight'}));assert.equal(panel.style.width,'884px');
 top.emit('pointerdown',event());top.emit('pointermove',event({clientX:100,clientY:250}));top.emit('pointercancel');assert.equal(panel.style.width,'884px');assert.equal(panel.style.height,'650px','top edge changes height only');
 side.emit('pointerdown',event());side.emit('pointermove',event({clientX:1000,clientY:1000}));side.emit('pointerup');assert.equal(panel.style.width,'420px');assert.equal(panel.style.height,'650px','side edge changes width only');
 hook.close();assert.ok(panel.children.every(handle=>handle.removed));
});

test('floating size survives new composers and restart without saving each drag frame or viewport adjustment',()=>{
 const key='extensions.thunderg.floatingComposeSize',prefs=preferences(),writes=[];
 const set=prefs.setStringPref;prefs.setStringPref=(name,value)=>{writes.push([name,value]);set(name,value)};
 const limits={maxWidth:900,maxHeight:700};
 const event=(values={})=>({button:0,pointerId:1,clientX:200,clientY:200,preventDefault(){},stopPropagation(){},...values});
 let f=floatingFixture(prefs);f.hook.update(true,limits);
 f.corner.emit('pointerdown',event());
 for(let step=1;step<=50;step++)f.corner.emit('pointermove',event({clientX:200-step*2,clientY:200-step}));
 assert.equal(writes.length,0,'pointer movement only changes the panel');
 f.corner.emit('pointerup',event());
 assert.equal(writes.length,1);assert.deepEqual(JSON.parse(prefs.getStringPref(key)),{width:820,height:650});
 f.hook.close();assert.equal(writes.length,1,'closing an unchanged panel does not write again');

 f=floatingFixture(prefs);f.hook.update(true,limits);
 assert.equal(f.panel.style.width,'820px');assert.equal(f.panel.style.height,'650px','a new composer reuses the chosen size');
 f.hook.update(true,{maxWidth:500,maxHeight:350});
 assert.equal(f.panel.style.width,'500px');assert.equal(f.panel.style.height,'350px');
 assert.equal(writes.length,1,'a smaller message area does not replace the preferred size');
 f.hook.update(true,limits);assert.equal(f.panel.style.width,'820px');assert.equal(f.panel.style.height,'650px');
 for(let count=0;count<3;count++)f.corner.emit('keydown',event({key:'ArrowRight'}));
 assert.equal(writes.length,1,'holding a resize key does not repeatedly persist');
 f.corner.emit('keyup',event({key:'ArrowRight'}));assert.equal(writes.length,2);
 assert.deepEqual(JSON.parse(prefs.getStringPref(key)),{width:772,height:650});
 f.corner.emit('keydown',event({key:'ArrowUp'}));f.corner.emit('blur');assert.equal(writes.length,3,'leaving the grip completes a keyboard gesture');
 f.corner.emit('keydown',event({key:'ArrowRight'}));f.hook.close();assert.equal(writes.length,4,'closing before keyup retains the latest choice');

 const restarted=require('./localization-context.cjs').createContext({});vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/compose.js'),'utf8'),restarted);
 f=floatingFixture(prefs,'rtl',restarted);f.hook.update(true,limits);
 assert.equal(f.panel.style.width,'756px');assert.equal(f.panel.style.height,'666px','a fresh extension context restores the stored preference');
 f.corner.emit('keydown',event({key:'ArrowLeft'}));f.corner.emit('keyup',event({key:'ArrowLeft'}));
 assert.equal(f.panel.style.width,'740px','RTL keyboard resizing remains mirrored');
 f.side.emit('pointerdown',event());f.side.emit('pointermove',event({clientX:230}));f.side.emit('pointerup',event());
 assert.deepEqual(JSON.parse(prefs.getStringPref(key)),{width:770,height:666},'RTL side grip follows its visual direction');
 f.hook.close();
});

test('invalid floating size preferences fall back safely and oversized drags save the visible result',()=>{
 const key='extensions.thunderg.floatingComposeSize',limits={maxWidth:900,maxHeight:700};
 for(const saved of ['broken JSON','null','{}','[]','{"width":"800","height":600}','{"width":0,"height":600}','{"width":800,"height":-1}','{"width":1e999,"height":600}']) {
  const prefs=preferences({[key]:saved}),f=floatingFixture(prefs);f.hook.update(true,limits);
  assert.equal(f.panel.style.width,'720px');assert.equal(f.panel.style.height,'600px');
  f.hook.close();assert.equal(prefs.getStringPref(key),saved,'opening a panel does not write over preferences');
 }
 const unavailable=floatingFixture({getStringPref(){throw new Error('unavailable')},setStringPref(){throw new Error('unavailable')}});
 unavailable.hook.update(true,limits);unavailable.corner.emit('keydown',{key:'ArrowRight',preventDefault(){},stopPropagation(){}});unavailable.hook.close();
 const prefs=preferences(),f=floatingFixture(prefs);f.hook.update(true,limits);
 const event=values=>({button:0,pointerId:1,clientX:200,clientY:200,preventDefault(){},stopPropagation(){},...values});
 f.corner.emit('pointerdown',event());f.corner.emit('pointermove',event({clientX:-10000,clientY:-10000}));f.corner.emit('pointerup',event());
 assert.deepEqual(JSON.parse(prefs.getStringPref(key)),{width:900,height:700},'remember the visible size, not how far the pointer overshot');
 f.hook.update(true,{maxWidth:1600,maxHeight:1000});assert.equal(f.panel.style.width,'900px');assert.equal(f.panel.style.height,'700px');f.hook.close();
});

function sendFixture({result='success',draftFails=false,busy=false,spellCheck=false,openSeparateComposer=null}={}) {
 const events=new Map(),states=[],timers=new Map();let sendListener,saved=0,timerId=0;
 const modes={Now:0,Later:1,SaveAsDraft:4,Background:8};
 const compose={compFields:{from:'Me <me@example.org>',to:'You <you@example.org>',subject:'Re: Thread',messageId:''},
  addMsgSendListener(listener){sendListener=listener},removeMsgSendListener(listener){assert.equal(listener,sendListener);sendListener=null}};
 const native={DoSpellCheckBeforeSend:()=>spellCheck,gSendOperationInProgress:busy,gMsgCompose:compose,gAttachmentBucket:{itemChildren:[{attachment:{name:'notes.pdf'}}]},
  GetCurrentEditor:()=>({outputToString:()=>'<literal text> reply'}),
  addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name),
  async GenericSendMessage(mode){
   if(result==='preflight-cancel')return;
   events.get('compose-send-message')?.({detail:{msgType:mode}});
   if(busy)sendListener.onStartSending();
   if(mode!==modes.Now && mode!==modes.Background)return;
   if(result==='success'){
    sendListener.onStopSending('<outgoing-id>',0);compose.compFields.messageId='<outgoing-id>';
    events.get('aftersend')?.();
   }
   if(result==='server-error')sendListener.onStopSending('<failed>',0x80004005,'SMTP server refused the connection');
   if(result==='throw')throw new Error('network failed');
  }};
 const original=native.GenericSendMessage;
 const clock={setTimeout(fn){timers.set(++timerId,fn);return timerId},clearTimeout(id){timers.delete(id)}};
 const status=scope.installInlineSendStatus(native,clock,state=>states.push(state),async()=>{saved++;if(draftFails)throw new Error('disk full');return 'draft://42'},modes,openSeparateComposer);
 return {native,states,status,original,modes,timers,get listener(){return sendListener},start(){events.get('compose-send-message')?.({detail:{msgType:modes.Now}})},afterSend(){events.get('aftersend')?.({type:'aftersend'})},fail(){sendListener.onStopSending('',1,'Send failed')},tick(){const pending=[...timers.values()];timers.clear();for(const fn of pending)fn()},get saved(){return saved}};
}
test('inline send shows an immediate snapshot and reports Sent only after native aftersend',async()=>{
 const f=sendFixture();await f.native.GenericSendMessage(f.modes.Now);
 assert.deepEqual(f.states.map(s=>s.state),['sending','sent']);
 assert.equal(f.states[0].body,'<literal text> reply');assert.equal(f.states[0].attachments[0],'notes.pdf');
 assert.equal(f.states[1].messageId,'<outgoing-id>');assert.equal(f.states[0].id,f.states[1].id);
 assert.equal(f.saved,0);f.status.close();assert.equal(f.native.GenericSendMessage,f.original);
});
test('pending replies decode MIME address display names without changing compose fields',async()=>{
 const f=sendFixture();
 const fields=f.native.gMsgCompose.compFields;
 const encoded='=?UTF-8?Q?Th=C3=A9o_Rollier?= <theo@example.org>';
 const decoded='Théo Rollier <theo@example.org>';
 fields.to=encoded;
 fields.cc='Plain Name <plain@example.org>';
 const previous=scope.MailServices;
 scope.MailServices={mimeConverter:{decodeMimeHeader(value){
  assert.equal(value,encoded);
  return decoded;
 }}};
 try {
  await f.native.GenericSendMessage(f.modes.Now);
  assert.equal(f.states[0].to,decoded);
  assert.equal(f.states[0].cc,fields.cc);
  assert.equal(fields.to,encoded);
 }finally{
  scope.MailServices=previous;
  f.status.close();
 }
});
test('native failure saves the real composer as a draft and exposes draft-save failure honestly',async()=>{
 for(const draftFails of [false,true]){
  const f=sendFixture({result:'failure',draftFails});await f.native.GenericSendMessage(f.modes.Now);
  assert.deepEqual(f.states.map(s=>s.state),['sending','saving-draft',draftFails?'draft-error':'draft-saved']);
  assert.equal(f.saved,1);if(!draftFails)assert.equal(f.states.at(-1).draftURI,'draft://42');f.status.close();
 }
 const f=sendFixture({result:'throw'});await assert.rejects(()=>f.native.GenericSendMessage(f.modes.Now));
 assert.equal(f.states.at(-1).state,'draft-saved');f.status.close();
});
test('preflight cancellation, draft autosave and queued mail do not pretend to send',async()=>{
 const cancelled=sendFixture({result:'preflight-cancel'});await cancelled.native.GenericSendMessage(cancelled.modes.Now);
 assert.equal(cancelled.states.length,0);assert.equal(cancelled.saved,0);cancelled.status.close();
 const f=sendFixture();await f.native.GenericSendMessage(f.modes.SaveAsDraft);await f.native.GenericSendMessage(f.modes.Later);
 assert.equal(f.states.length,0);assert.equal(f.saved,0);f.status.close();
});
test('native progress preference is restored after concurrent embedded sends without overwriting user changes',()=>{
 const prefs=preferences({'mailnews.show_send_progress':true});
 const a=scope.suppressInlineSendProgress(prefs),b=scope.suppressInlineSendProgress(prefs);
 assert.equal(prefs.getBoolPref('mailnews.show_send_progress'),false);a();a();
 assert.equal(prefs.getBoolPref('mailnews.show_send_progress'),false);b();
 assert.equal(prefs.getBoolPref('mailnews.show_send_progress'),true);
 const c=scope.suppressInlineSendProgress(prefs);prefs.setBoolPref('mailnews.show_send_progress',true);c();
 assert.equal(prefs.getBoolPref('mailnews.show_send_progress'),true);
});

test('failed-send recovery waits for native send and save operations to finish',async()=>{
 const f=sendFixture({result:'failure',busy:true});const sending=f.native.GenericSendMessage(f.modes.Now);
 await new Promise(setImmediate);f.native.gSaveOperationInProgress=true;f.fail();f.tick();await new Promise(setImmediate);assert.equal(f.saved,0);assert.equal(f.states.at(-1).state,'saving-draft');
 f.native.gSendOperationInProgress=false;f.native.gSaveOperationInProgress=true;f.tick();await new Promise(setImmediate);assert.equal(f.saved,0);
 f.native.gSaveOperationInProgress=false;f.tick();await sending;await new Promise(setImmediate);
 assert.equal(f.saved,1);assert.equal(f.states.at(-1).state,'draft-saved');f.status.close();
});
test('a later successful manual draft save clears a stale recovery failure notice',async()=>{
 const f=sendFixture({result:'failure',draftFails:true});await f.native.GenericSendMessage(f.modes.Now);
 assert.equal(f.states.at(-1).state,'draft-error');
 f.native.gMsgCompose.compFields.draftId='draft://manual';f.status.draftSaved();
 assert.equal(f.states.at(-1).state,'draft-saved');assert.equal(f.states.at(-1).draftURI,'draft://manual');f.status.close();
});
test('manual save during recovery avoids a duplicate save; closing cancels idle waiting',async()=>{
 const f=sendFixture({result:'failure',busy:true});const sending=f.native.GenericSendMessage(f.modes.Now);await new Promise(setImmediate);f.native.gSaveOperationInProgress=true;f.fail();f.tick();await new Promise(setImmediate);
 f.native.gMsgCompose.compFields.draftId='draft://manual';f.status.draftSaved();f.native.gSendOperationInProgress=false;f.native.gSaveOperationInProgress=false;f.tick();await sending;await new Promise(setImmediate);
 assert.equal(f.saved,0);assert.equal(f.states.at(-1).state,'draft-saved');f.status.close();
 const g=sendFixture({result:'failure',busy:true});const pending=g.native.GenericSendMessage(g.modes.Now);await new Promise(setImmediate);g.native.gSaveOperationInProgress=true;g.fail();g.tick();await new Promise(setImmediate);g.status.close();await pending;
 assert.equal(g.timers.size,0);assert.equal(g.saved,0);
});

test('failed send exposes native server details separately from draft recovery errors',async()=>{
 const f=sendFixture({result:'server-error',draftFails:true});await f.native.GenericSendMessage(f.modes.Now);
 assert.equal(f.states.at(-1).error,'SMTP server refused the connection');
 assert.equal(f.states.at(-1).draftError,'disk full');f.status.close();
 assert.equal(scope.inlineSendFailure(0x80004005),'Thunderbird error 0x80004005');
 assert.equal(scope.inlineSendFailure(undefined),'Thunderbird did not provide a failure reason.');
 assert.equal(scope.inlineSendFailure(1,'server\nrefused'),'server refused');
});

test('an active native transport is not treated as failed when GenericSendMessage returns',async()=>{
 const f=sendFixture({result:'failure',busy:true});await f.native.GenericSendMessage(f.modes.Now);
 assert.deepEqual(f.states.map(s=>s.state),['sending']);assert.equal(f.saved,0);
 assert.equal(f.native.gSendOperationInProgress,true);f.status.close();
});

test('discard moves a saved draft to recoverable Trash and preserves it on failure',async()=>{
 const native={gMsgCompose:{compFields:{draftId:'draft://42'}}};let listener,args;
 const header={folder:{deleteMessages(...values){args=values;listener=values[4]}}};
 const service={messageServiceFromURI:uri=>({messageURIToMsgHdr:value=>{assert.equal(uri,value);return header}})};
 const pending=scope.trashInlineDraft(native,service,{window:true});
 assert.equal(args[2],false,'never permanently delete draft storage');assert.equal(args[3],false);assert.equal(args[5],true,'allow native undo');
 listener.onStopCopy(0);await pending;
 const failed=scope.trashInlineDraft(native,service);listener.onStopCopy(1);await assert.rejects(failed,/Trash/);
 await scope.trashInlineDraft({gMsgCompose:{compFields:{draftId:''}}},{});
 await assert.rejects(scope.trashInlineDraft({...native,gSendOperationInProgress:true},service),/finish/);
});

test('inline composer readiness waits for native signature/body completion and unregisters cleanly',()=>{
 const events=new Map();let listener,removed;
 const native={addEventListener(name,fn){events.set(name,fn)},removeEventListener(name){events.delete(name)},gMsgCompose:{RegisterStateListener(value){listener=value},UnregisterStateListener(value){removed=value}}};
 const watcher=scope.watchInlineComposeBodyReady(native);assert.equal(watcher.ready,false);
 events.get('compose-window-init')();listener.NotifyComposeFieldsReady();assert.equal(watcher.ready,false);
 listener.NotifyComposeBodyReady();assert.equal(watcher.ready,true);watcher.close();assert.equal(removed,listener);assert.equal(events.size,0);
});
test('composer body styling uses a native sheet without editing document content',()=>{
 const calls=[],utils={USER_SHEET:1,loadSheetUsingURIString(...args){calls.push(['load',...args])},removeSheetUsingURIString(...args){calls.push(['remove',...args])}};
 const native={gMsgCompose:{composeHTML:false},document:{getElementById:()=>({contentWindow:{windowUtils:utils}})}};
 const style=scope.styleComposeBody(native,true);
 assert.equal(calls[0][0],'load');assert.equal(calls[0][2],1);
 const inlineCSS=decodeURIComponent(calls[0][1].split(',').slice(1).join(','));
 assert.match(inlineCSS,/body\{margin:12px 20px;/);
 assert.match(inlineCSS,/body>pre,pre\.moz-signature\{font:small\/1\.5 Arial,Helvetica,sans-serif;letter-spacing:normal;/);
 style.close();assert.equal(calls[1][0],'remove');assert.equal(calls[0][1],calls[1][1]);
 native.gMsgCompose.composeHTML=true;
 const classic=scope.styleComposeBody(native);
 const classicCSS=decodeURIComponent(calls[2][1].split(',').slice(1).join(','));
 assert.equal(classicCSS,'body{font:small/1.5 Arial,Helvetica,sans-serif;letter-spacing:normal;}');
 classic.close();assert.equal(calls[3][1],calls[2][1]);
});

test('embedded compose content resolves the native editor window before signature initialization',()=>{
 let editor=null;const native={content:null,document:{getElementById:id=>id==='messageEditor'?editor:null}};
 const previous=Object.getOwnPropertyDescriptor(native,'content');const bridge=scope.installEmbeddedComposeContent(native);
 assert.equal(native.content,null);const editorWindow={};editor={contentWindow:editorWindow};assert.equal(native.content,editorWindow);
 bridge.close();assert.deepEqual(Object.getOwnPropertyDescriptor(native,'content'),previous);
});

test('resuming a draft loads parameters directly without creating a native window',async()=>{
  const context=vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/compose.js'),'utf8'),context);
  let received,focused=false;
  const composer={active:false,open(header,command,placement){received={header,command,placement};this.target=header;this.command=command},restore(){focused=true},returnInline(){focused=true}};
  context.createInlineCompose=()=>composer;
  const win={},header={},container={},params={composeFields:{body:'Saved answer',draftId:'draft://42'}};
  await context.resumeInlineDraft(win,header,{container,isCurrent:()=>true},async()=>params);
  assert.equal(received.header,header);assert.equal(received.command,'cmd_editDraft');assert.equal(received.placement.params,params);assert.equal(received.placement.container,container);
  composer.active=true;
  await context.resumeInlineDraft(win,header,{container},()=>{throw Error('existing editor must not be replaced')});
  assert.equal(focused,true);
  composer.active=false;received=null;
  await context.resumeInlineDraft(win,header,{isCurrent:()=>false},async()=>params);
  assert.equal(received,null,'navigation during parsing cancels the pending editor');
});

test('compose header layout detects native grid while retaining the earlier flex path',()=>{
  const headers={};
  assert.equal(scope.inlineComposeUsesHeaderGrid({document:{getElementById:()=>headers},getComputedStyle:()=>({display:'grid'})}),true);
  assert.equal(scope.inlineComposeUsesHeaderGrid({document:{getElementById:()=>headers},getComputedStyle:()=>({display:'flex'})}),false);
  assert.equal(scope.inlineComposeUsesHeaderGrid({document:{getElementById:()=>null}}),false);
  const css=scope.inlineComposeGridCSS();
  assert.match(css,/grid-template-columns:0 36px minmax\(0,1fr\)/);
  assert.match(css,/#addressRowTo:has\(> #extraAddressRowsArea\)/);
  assert.match(css,/#extraAddressRowsArea \{ grid-column:4!important; grid-row:1!important/);
  assert.match(css,/#msgSubjectContainer \{ grid-column:2 \/ -1/);
});


test('resumed drafts scroll to the composer after layout and do not steal scroll after navigation',()=>{
  const frames=[],positions=[];
  const win={requestAnimationFrame:fn=>frames.push(fn)},panel={scrollIntoView:options=>positions.push(options)};
  let current=true;
  scope.revealInlineDraft(win,panel,()=>current);
  assert.equal(positions.length,0,'wait for the ready editor layout');
  frames.shift()();assert.equal(positions.length,1);assert.equal(positions[0].block,'start');assert.equal(positions[0].behavior,'instant');
  scope.revealInlineDraft(win,panel,()=>current);current=false;frames.shift()();
  assert.equal(positions.length,1,'a superseded draft must not change the new view scroll');
});

test('direct draft parsing restores saved fields, identity, body and attachments',async()=>{
  const identity={key:'account'},added=[],fields={addAttachment:a=>added.push(a)};
  const mime={headers:{'x-identity-key':['account'],from:['Me <me@example.org>'],to:['You <you@example.org>'],cc:['Cc <cc@example.org>'],bcc:['Hidden <hidden@example.org>'],subject:['Saved subject'],references:['<original>']},parts:[{contentType:'text/plain',body:'Saved answer, not a new reply'}],allUserAttachments:[{url:'imap://local?part=1.2',name:'notes.pdf',contentType:'application/pdf',size:42}]};
  const classes={'@mozilla.org/messengercompose/composeparams;1':{createInstance:()=>({})},'@mozilla.org/messengercompose/composefields;1':{createInstance:()=>fields},'@mozilla.org/messengercompose/attachment;1':{createInstance:()=>({})}};
  const interfaces={nsIMsgCompType:{Draft:9},nsIMsgCompFormat:{PlainText:1,HTML:2}};
  const modules={importESModule(){return {MsgHdrToMimeMessage(header,context,callback,download,options){assert.equal(download,true);assert.equal(options.saneBodySize,false);callback(header,mime)}}}};
  const services={accounts:{getIdentity:key=>key==='account'?identity:null}},header={folder:{getUriForMsg:()=> 'draft://42'}};
  const params=await scope.inlineDraftParams(header,services,interfaces,classes,modules);
  assert.equal(params.type,9);assert.equal(params.format,1);assert.equal(params.identity,identity);
  assert.equal(fields.draftId,'draft://42');assert.equal(fields.body,'Saved answer, not a new reply');assert.equal(fields.subject,'Saved subject');assert.equal(fields.bcc,'Hidden <hidden@example.org>');assert.equal(fields.references,'<original>');
  assert.equal(added.length,1);assert.equal(added[0].url,'imap://local?part=1.2');assert.equal(added[0].name,'notes.pdf');
  mime.parts=[{contentType:'text/html',body:'<p>Saved HTML<img src="cid:picture"></p>'},{contentType:'image/png',url:'imap://local?part=1.3',headers:{'content-id':['<picture>']}}];
  const html=await scope.inlineDraftParams(header,services,interfaces,classes,modules);assert.equal(html.format,2);assert.match(fields.body,/src="imap:\/\/local\?part=1.3"/);
  mime.isEncrypted=true;
  await assert.rejects(scope.inlineDraftParams(header,services,interfaces,classes,modules),/encrypted draft/);
});

test('change-driven autosave debounces edits, defers IME and in-flight saves, and cancels on disable',async()=>{
  function target(){const events={};return {events,addEventListener(name,fn){events[name]=fn},removeEventListener(name){delete events[name]},emit(name,extra={}){events[name]?.({type:name,isTrusted:true,...extra})}}}
  const document=target(),body=target(),native=target(),timers=new Map();let sequence=0,listener,saves=0;
  const clock={setTimeout(fn,delay){const id=++sequence;timers.set(id,{fn,delay});return id},clearTimeout(id){timers.delete(id)}};
  Object.assign(native,{document,gAutoSaveInterval:60000,gAutoSaveTimeout:99,clearTimeout(){},setTimeout(){},GetCurrentEditor:()=>({document:body}),gMsgCompose:{bodyModified:false,RegisterStateListener(value){listener=value},UnregisterStateListener(){},compFields:{}},async GenericSendMessage(mode){assert.equal(mode,7);saves++;native.emit('compose-send-message',{detail:{msgType:mode}});native.gMsgCompose.bodyModified=false}});
  const controller=scope.installChangeDrivenAutosave(native,clock,{AutoSaveAsDraft:7,SaveAsDraft:4});
  assert.equal(native.gAutoSaveInterval,0);assert.equal(timers.size,0,'idle editors have no save timer');
  let text='';native.GetCurrentEditor=()=>({document:body,outputToString:()=>text});
  function edit(){text+='x';native.gMsgCompose.bodyModified=true;body.emit('input')}
  async function tick(){const [id,job]=timers.entries().next().value;timers.delete(id);assert.equal(job.delay,1500);await job.fn()}
  edit();const first=[...timers.keys()][0];edit();assert.equal(timers.size,1);assert.equal(timers.has(first),false,'each edit restarts the pause');
  await tick();assert.equal(saves,1);assert.equal(timers.size,0);
  edit();listener.ComposeProcessDone(0);assert.equal(timers.size,1,'edits during save schedule the next save');await tick();assert.equal(saves,2);listener.ComposeProcessDone(0);assert.equal(timers.size,0);
  body.emit('compositionstart');edit();assert.equal(timers.size,0,'do not save partially composed input');body.emit('compositionend');assert.equal(timers.size,1);await tick();listener.ComposeProcessDone(0);
  document.emit('input',{isTrusted:false});assert.equal(timers.size,0,'synthetic native serialization does not start a save');
  native.gContentChanged=true;document.emit('attachments-added');assert.equal(timers.size,1);
  controller.setEnabled(false);assert.equal(timers.size,0);edit();assert.equal(timers.size,0);controller.setEnabled(true);assert.equal(timers.size,1);
  controller.close();assert.equal(timers.size,0);assert.equal(body.events.input,undefined);assert.equal(native.gAutoSaveInterval,60000,'cleanup restores the native interval');
});


test('new drafts require user text beyond initial quotation and signature',()=>{
  const initial='\nOn Monday, Jamie wrote:\n> Original mail\n-- Alex';
  assert.equal(scope.hasWrittenDraftText(initial,initial),false);
  assert.equal(scope.hasWrittenDraftText(initial,'  '+initial),false);
  assert.equal(scope.hasWrittenDraftText(initial,'x'+initial),true);
  assert.equal(scope.hasWrittenDraftText(initial,initial.slice(5)),false,'deleting initial quoted text alone is not a reply');
  assert.equal(scope.shouldSaveDraft({gMsgCompose:{compFields:{draftId:'existing'}},GetCurrentEditor:()=>({outputToString:()=>''})}),true,'clearing an existing draft can still be saved');
});

test('fixed autosave retains its deadline during typing and switching to Auto resets it to the editing pause',()=>{
  const events={},timers=new Map();let sequence=0,text='';
  const document={addEventListener(name,fn){events[name]=fn},removeEventListener(name){delete events[name]}};
  const native={document,gAutoSaveInterval:0,clearTimeout(){},GetCurrentEditor:()=>({document,outputToString:()=>text}),addEventListener(){},removeEventListener(){},gMsgCompose:{compFields:{},RegisterStateListener(){},UnregisterStateListener(){}}};
  const clock={setTimeout(fn,delay){timers.set(++sequence,{fn,delay});return sequence},clearTimeout(id){timers.delete(id)}};
  scope.configureChangeAutosave(true,'fixed',2);
  const controller=scope.installChangeDrivenAutosave(native,clock,{});
  text='a';events.input({type:'input',isTrusted:true});const deadline=[...timers.keys()][0];
  assert.equal(timers.get(deadline).delay,120000);
  text='ab';events.input({type:'input',isTrusted:true});assert.equal([...timers.keys()][0],deadline,'typing does not postpone a fixed interval');
  scope.configureChangeAutosave(true,'auto',2);assert.equal(timers.has(deadline),false);assert.equal([...timers.values()][0].delay,1500);
  const before=[...timers.keys()][0];text='abc';events.input({type:'input',isTrusted:true});assert.equal(timers.has(before),false,'Auto restarts on each edit');
  controller.close();scope.configureChangeAutosave(true,'auto');
});

test('embedded file drops attach once through native conversion from the panel, compose window and editor',()=>{
 const panel=composeEventTarget(),editor=Object.assign(composeEventTarget(),{document:{}}),native=composeEventTarget();
 let source=null,converted=0,hidden=0;const additions=[];
 Object.assign(native,{document:{getElementById:()=>({contentWindow:editor})},gMsgCompose:{},gAttachmentBucket:{},gDragService:{getCurrentSession:()=>({sourceNode:source})},
  envelopeDragObserver:{getValidAttachments(event){converted++;assert.equal(event.dataTransfer.types[0],'application/x-moz-file');return event.attachments},_hideDropOverlay(){hidden++}},
  AddAttachments(items){additions.push(items)}});
 const hook=scope.installEmbeddedAttachmentDrop(native,panel);
 function event(extra={}){return {dataTransfer:{types:['application/x-moz-file'],files:[]},attachments:[{name:'one.txt'},{name:'two.pdf'}],preventDefault(){this.prevented=true},stopImmediatePropagation(){this.stopped=true},...extra}}
 for(const target of [panel,native,editor]){
  const over=event();target.emit('dragover',over);assert.equal(over.dataTransfer.dropEffect,'copy');
  // Event dispatch uses a copy, so test cancellation on the actual callback too.
  const drop=event();target.listeners.get('drop')(drop);assert.equal(drop.prevented,true);assert.equal(drop.stopped,true);
 }
 assert.equal(converted,3);assert.equal(additions.length,3);assert.equal(additions[0].length,2);assert.equal(hidden,3);
 for(const flags of [{gSendOperationInProgress:true},{gSaveOperationInProgress:true}]){
  Object.assign(native,flags);native.listeners.get('drop')(event());Object.assign(native,{gSendOperationInProgress:false,gSaveOperationInProgress:false});
 }
 for(const internal of [{ownerDocument:editor.document},{parentNode:native.gAttachmentBucket}]){source=internal;native.listeners.get('drop')(event());}
 source=null;
 const text=event({dataTransfer:{types:['text/plain'],files:[]}});native.listeners.get('drop')(text);assert.equal(text.prevented,undefined);
 const inline=event({target:{closest:()=>({id:'addInline'})}});native.listeners.get('drop')(inline);assert.equal(inline.prevented,undefined);
 assert.equal(additions.length,3,'sending, saving, internal moves, text and explicit inline targets stay native');
 const directory=event({attachments:[]});native.listeners.get('drop')(directory);assert.equal(directory.prevented,true);assert.equal(additions.length,3);
 const callback=native.listeners.get('drop');hook.close();for(const target of [panel,native,editor])assert.equal(target.listeners.size,0);
 callback(event());assert.equal(additions.length,3,'a closed composer cannot receive attachments');
});

function replyLabelFixture(){
 const s=require('./localization-context.cjs').createContext({Ci:{nsIMsgFolderNotificationService:{msgAdded:1}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/labels.js'),'utf8'),s);
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/compose.js'),'utf8'),s);
 let listener=null,sequence=0;const timers=new Map(),writes=[],definitions=[{key:'visit',tag:'visiting-phd'},{key:'project',tag:'Project'},{key:'$label1',tag:'Important'}];
 const services={tags:{getAllTags:()=>definitions},mfn:{addListener(value){listener=value},removeListener(value){assert.equal(listener,value);listener=null}}};
 const clock={setTimeout(fn,ms){timers.set(++sequence,{fn,ms});return sequence},clearTimeout(id){timers.delete(id)}};
 const folder={URI:'sent',isSpecialFolder:flag=>flag===512,addKeywordsToMessages(headers,keys){writes.push({headers,keys});for(const h of headers)h.keywords=[h.keywords,keys].filter(Boolean).join(' ')}};
 const header=(id,keywords='',where=folder)=>({messageId:id,keywords,folder:where,messageKey:++sequence,getStringProperty(){return this.keywords}});
 const sources=[header('incoming','visit project'),header('older-reply','visit')];sources[0].label=1;
 const native={gCurrentIdentity:{fccFolderURI:'sent'}},flags={SentMail:512,Drafts:1024};
 return {s,services,clock,folder,header,sources,native,flags,writes,definitions,timers,get listener(){return listener},start(){return s.installSentReplyLabels(native,sources,services,clock,flags)}};
}
test('new reply inherits defined conversation labels on its exact Sent copy, before or after transport success',()=>{
 for(const copyFirst of [true,false]){
  const f=replyLabelFixture(),watch=f.start(),copy=f.header('<reply-id>','existing visit');
  watch.update({state:'sending',messageId:''});
  if(copyFirst)f.listener.msgAdded(copy);
  assert.equal(f.writes.length,0,'never label a copy until send succeeds');
  watch.update({state:'sent',messageId:'reply-id'});
  if(!copyFirst)f.listener.msgAdded(copy);
  assert.equal(f.writes.length,1);assert.equal(f.writes[0].keys,'project $label1');assert.equal(f.writes[0].headers[0],copy);
  assert.equal(copy.keywords,'existing visit project $label1','existing labels are preserved');
  f.listener.msgAdded(copy);watch.update({state:'sent',messageId:'<reply-id>'});assert.equal(f.writes.length,1);
  watch.close();assert.equal(f.listener,null);assert.equal(f.timers.size,0);assert.equal(f.s.sentReplyLabelTrackers.size,0);
 }
});
test('reply inheritance excludes drafts, unrelated sends and deleted labels, and survives composer/reader disposal',()=>{
 const f=replyLabelFixture(),watch=f.start();
 f.listener.msgAdded(f.header('reply','',{URI:'drafts',isSpecialFolder:flag=>flag===1024}));
 f.listener.msgAdded(f.header('unrelated'));
 f.definitions.splice(1,1); // Project deleted while the send is in progress.
 watch.update({state:'sent',messageId:'reply'});assert.equal(f.writes.length,0);
 f.native.gCurrentIdentity=null;f.sources.length=0;
 const copy=f.header('reply');f.listener.msgAdded(copy);assert.equal(f.writes.length,1);assert.equal(f.writes[0].keys,'visit $label1');
 for(const task of [...f.timers.values()])task.fn();assert.equal(f.listener,null);assert.equal(f.s.sentReplyLabelTrackers.size,0);
});
test('failed sends and unlabelled conversations leave no inheritance listener behind',()=>{
 for(const state of ['saving-draft','draft-saved','draft-error']){
  const f=replyLabelFixture(),watch=f.start();f.listener.msgAdded(f.header('reply'));watch.update({state,messageId:'reply'});
  assert.equal(f.writes.length,0);assert.equal(f.listener,null);assert.equal(f.timers.size,0);
 }
 const f=replyLabelFixture();f.sources.length=0;const watch=f.start();assert.equal(f.listener,null);assert.equal(f.timers.size,0);watch.close();
});


test('forward MIME preparation includes body and attachments without copying recipients or draft identity',async()=>{
 const identity={key:'sender'},header={mime2DecodedSubject:'Original',folder:{getUriForMsg:()=> 'imap-message://Inbox#42'}};
 let mime={headers:{subject:['Original'],from:['Sender <sender@example.org>'],to:['Me <me@example.org>'],bcc:['private@example.org'],'x-identity-key':['wrong-account']},parts:[{contentType:'text/plain',body:'Original message text'}],allUserAttachments:[{url:'imap://local?part=1.2',name:'document.pdf',contentType:'application/pdf',size:217000}]};
 const interfaces={nsIMsgCompType:{ForwardInline:3},nsIMsgCompFormat:{PlainText:1,HTML:2}};
 const classes={'@mozilla.org/messengercompose/composeparams;1':{createInstance:()=>({})},'@mozilla.org/messengercompose/composefields;1':{createInstance:()=>({attachments:[],addAttachment(a){this.attachments.push(a)}})},'@mozilla.org/messengercompose/attachment;1':{createInstance:()=>({})}};
 const modules={importESModule(name){return name.includes('MimeMessage')?{MsgHdrToMimeMessage(h,c,done,download,options){assert.equal(download,true);assert.equal(options.saneBodySize,false);done(h,mime)}}:{MailUtils:{getIdentityForHeader(h,type){assert.equal(type,3);return [identity]}}}}};
 const load=()=>scope.inlineDraftParams(header,{},interfaces,classes,modules,true);
 let params=await load();let fields=params.composeFields;
 assert.equal(params.type,3);assert.equal(params.identity,identity);assert.equal(params.originalMsgURI,'imap-message://Inbox#42');
 assert.equal(fields.subject,'Fwd: Original');assert.match(fields.body,/Original message text/);assert.match(fields.body,/From: Sender <sender@example.org>/);
 for(const name of ['to','cc','bcc','from','draftId'])assert.equal(fields[name],undefined);
 assert.equal(fields.attachments.length,1);assert.equal(fields.attachments[0].name,'document.pdf');assert.equal(fields.attachments[0].url,'imap://local?part=1.2');
 mime.parts=[{contentType:'text/html',body:'<p>Original HTML<img src="cid:picture"></p>'},{contentType:'image/png',url:'imap://local?part=1.3',headers:{'content-id':['<picture>']}}];
 params=await load();assert.equal(params.format,2);assert.match(params.composeFields.body,/Sender &lt;sender@example.org&gt;/);assert.match(params.composeFields.body,/src="imap:\/\/local\?part=1.3"/);
 mime.isEncrypted=true;await assert.rejects(load(),/encrypted/);
 mime=null;await assert.rejects(load(),/Could not load/);
});

test('pre-send spelling check transfers embedded sends without intercepting draft saves',async()=>{
 let transfers=0;
 const f=sendFixture({spellCheck:true,openSeparateComposer:async()=>{transfers++}});
 await f.native.GenericSendMessage(f.modes.SaveAsDraft);
 assert.equal(transfers,0);
 await f.native.GenericSendMessage(f.modes.Now);
 await f.native.GenericSendMessage(f.modes.Background);
 assert.equal(transfers,2);
 assert.deepEqual(f.states,[]);
 f.status.close();
});

test('resumed draft send feedback uses the native transport ID instead of stale compose fields',async()=>{
 const f=sendFixture();f.native.gMsgCompose.compFields.messageId='<old-draft-id>';
 await f.native.GenericSendMessage(f.modes.Now);
 assert.equal(f.states[0].messageId,'<old-draft-id>');assert.equal(f.states.at(-1).messageId,'<outgoing-id>');assert.equal(f.states.at(-1).state,'sent');f.status.close();
});
test('late transport IDs correct already-sent previews once without reverting to the draft ID',()=>{
 const f=sendFixture();f.native.gMsgCompose.compFields.messageId='<old-draft-id>';f.start();f.afterSend();
 assert.equal(f.states.at(-1).messageId,'<old-draft-id>');
 f.listener.onStopSending('<actual-sent-id>',0);assert.equal(f.states.at(-1).messageId,'<actual-sent-id>');assert.equal(f.states.at(-1).state,'sent');
 const count=f.states.length;f.afterSend();f.listener.onStopSending('<actual-sent-id>',0);assert.equal(f.states.length,count);f.status.close();
});
test('onStartSending provides an authoritative ID even when aftersend fires before transport completion',()=>{
 const f=sendFixture();f.native.gMsgCompose.compFields.messageId='<draft-id>';f.start();f.listener.onStartSending('<real-message-id>');f.afterSend();
 assert.equal(f.states.at(-1).messageId,'<real-message-id>');f.status.close();
});

test('experimental HTML send captures rich content once while ordinary sends keep plaintext feedback',()=>{
 const f=sendFixture();let reads=0;
 f.native.gMsgCompose.composeHTML=true;
 const node={nodeType:1,localName:'strong',childNodes:[{nodeType:3,nodeValue:'Formatted reply'}],style:{getPropertyValue:()=>''}};
 f.native.GetCurrentEditor=()=>{reads++;return {outputToString:()=> 'Formatted reply',document:{body:{childNodes:[node],style:{getPropertyValue:()=>''}}}}};
 scope.permanentSentCardsEnabled=true;
 try{f.start();assert.equal(reads,1);assert.equal(f.states[0].richBody.children[0].tag,'strong');node.childNodes[0].nodeValue='Changed after sending';assert.equal(f.states[0].richBody.children[0].children[0].text,'Formatted reply');}
 finally{delete scope.permanentSentCardsEnabled;f.status.close();}
 const ordinary=sendFixture();ordinary.native.gMsgCompose.composeHTML=true;ordinary.start();assert.equal(ordinary.states[0].richBody,null);ordinary.status.close();
});
test('embedded attachment overlay follows file drags and clears on leave, cancel, drop and disposal',()=>{
 const panel=composeEventTarget(),editor=Object.assign(composeEventTarget(),{document:{}}),native=composeEventTarget(),nodes=[],timers=new Map();let sequence=0,added=0;
 const doc={documentElement:{append:node=>nodes.push(node)},createElementNS:()=>({style:{},setAttribute(){},remove(){this.removed=true}}),
  getElementById:id=>id==='messageEditor'?{contentWindow:editor,getBoundingClientRect:()=>({left:10,top:100,width:600,height:300,bottom:400})}:id==='FormatToolbox'?{getBoundingClientRect:()=>({bottom:440})}:null};
 Object.assign(native,{document:doc,gMsgCompose:{},setTimeout(fn){timers.set(++sequence,fn);return sequence},clearTimeout:id=>timers.delete(id),
  envelopeDragObserver:{getValidAttachments:()=>[{name:'file.pdf'}],_hideDropOverlay(){}},AddAttachments(){added++}});
 const hook=scope.installEmbeddedAttachmentDrop(native,panel);
 const file=()=>({dataTransfer:{types:['application/x-moz-file']},preventDefault(){},stopImmediatePropagation(){}});
 editor.emit('dragenter',file());const overlay=nodes[0];assert.equal(overlay.textContent,'Drop files here');assert.equal(overlay.hidden,false);assert.equal(overlay.style.height,'332px');assert.match(overlay.style.cssText,/pointer-events:none/);assert.match(overlay.style.cssText,/dashed/);
 native.emit('dragleave',{relatedTarget:{ownerDocument:editor.document}});assert.equal(overlay.hidden,false,'crossing embedded documents keeps the hint');
 panel.emit('dragleave');assert.equal(overlay.style.display,'none');assert.equal(timers.size,0);
 native.emit('dragover',file());editor.emit('keydown',{key:'Escape'});assert.equal(overlay.hidden,true);
 native.emit('dragover',file());native.emit('drop',file());assert.equal(added,1);assert.equal(overlay.hidden,true);
 native.emit('dragover',file());[...timers.values()][0]();assert.equal(overlay.hidden,true,'watchdog clears cancelled external drags');
 native.emit('dragover',{dataTransfer:{types:['text/plain']}});assert.equal(overlay.hidden,true);
 editor.emit('dragover',file());hook.close();assert.equal(overlay.removed,true);assert.equal(timers.size,0);
 for(const target of [panel,native,editor])assert.equal(target.listeners.size,0);
});
test('formatInlineReplySummary formats recipient text with fallback for empty recipients',()=>{
 assert.equal(scope.formatInlineReplySummary('amazon.com <account-update@amazon.com>','Recipients'),'amazon.com <account-update@amazon.com>');
 assert.equal(scope.formatInlineReplySummary('   ','Recipients'),'Recipients');
});
test('formatGmailRecipientSummary formats Name <email> as Name (email) with fallback',()=>{
 assert.equal(scope.formatGmailRecipientSummary('Amazon <account-update@amazon.com>','Recipients'),'Amazon (account-update@amazon.com)');
 assert.equal(scope.formatGmailRecipientSummary('"Jane Doe" <jane@example.com>, bob@example.com','Recipients'),'Jane Doe (jane@example.com), bob@example.com');
 assert.equal(scope.formatGmailRecipientSummary('   ','Recipients'),'Recipients');
});

test('LanguageTool trial reports missing, inactive, ready and attached states without reading draft text',async()=>{
  const lookup=addon=>async id=>{assert.equal(id,'languagetool-mailextension@languagetool.org');return addon;};
  assert.match(await scope.embeddedLanguageToolStatus(null,lookup(null)),/not installed/);
  assert.match(await scope.embeddedLanguageToolStatus(null,lookup({isActive:false,version:'8.11.2'})),/inactive/);
  const active=lookup({isActive:true});
  assert.match(await scope.embeddedLanguageToolStatus(null,active),/not ready/);
  const body={};Object.defineProperty(body,'textContent',{get(){assert.fail('must not read draft text')}});
  let attached=false;
  const native={gMsgCompose:{editor:{}},GetCurrentEditorElement:()=>({contentDocument:{body,documentElement:{hasAttribute:name=>attached && name==='data-lt-installed'},querySelector:()=>null}})};
  assert.match(await scope.embeddedLanguageToolStatus(native,active),/no attachment/);
  attached=true;
  assert.match(await scope.embeddedLanguageToolStatus(native,active),/does not yet prove/);
  assert.match(await scope.embeddedLanguageToolStatus(native,async()=>{throw Error('unavailable')}),/Unable to inspect/);
  assert.equal(scope.languageToolTrial,false,'trial is disabled by default');
});

test('manual LanguageTool check sends only the clicked draft body with selected language',async()=>{
 const text='My own text.\nThis is an test.';
 const content={body:{textContent:text}},native={gMsgCompose:{type:9,originalMsgURI:'private-uri',editor:{},compFields:{subject:'private subject',to:'private@example.test'}},GetCurrentEditorElement:()=>({contentDocument:content})};
 for(const language of ['fr','en-US','it']){
  const result=await scope.checkLanguageToolText(native,async(url,options)=>{
   assert.equal(url,'https://api.languagetool.org/v2/check');assert.equal(options.method,'POST');assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
   const params=new URLSearchParams(options.body);assert.deepEqual([...params.keys()],['language','text']);assert.equal(params.get('text'),text);assert.equal(params.get('language'),language);
   return {ok:true,json:async()=>({matches:[null,{offset:0,length:2,replacements:[null,{value:'Our'}]},{offset:-1,length:2},{offset:1000,length:2}]})};
  },undefined,language);
  assert.equal(result.text,text);assert.equal(result.matches.length,1);assert.deepEqual(Array.from(result.matches[0].replacements),['Our']);
 }
 content.body.textContent='';await assert.rejects(scope.checkLanguageToolText(native,()=>assert.fail('empty')),/No text was sent/);

 content.body.textContent=text;
 await assert.rejects(scope.checkLanguageToolText(native,async()=>({ok:false,status:429})),/rate limit/);
 await assert.rejects(scope.checkLanguageToolText(native,async()=>{content.body.textContent='edited';return {ok:true,json:async()=>({matches:[]})}}),/changed/);
 for(const language of ['auto','__proto__'])await assert.rejects(scope.checkLanguageToolText(native,()=>assert.fail('unsupported'),undefined,language),/Choose French/);
});
test('manual LanguageTool preserves rich-text line boundaries and maps suggestions to text nodes',()=>{
 const text=value=>({nodeType:3,textContent:value});const element=(localName,...childNodes)=>({nodeType:1,localName,childNodes});
 const first=text('First'),second=text('This is '),third=text('an test.');
 const content={body:{childNodes:[element('p',first),element('p',second,element('b',third)),element('br'),text('Last')]},createRange:()=>({setStart(node,offset){this.start={node,offset}},setEnd(node,offset){this.end={node,offset}}})};
 assert.equal(scope.languageToolSnapshot(content).text,'First\nThis is an test.\n\nLast');
 const range=scope.languageToolTextRange(content,14,2);assert.equal(range.start.node,third);assert.equal(range.start.offset,0);assert.equal(range.end.offset,2);
});
test('LanguageTool corrections use native undo transactions and reject stale text',()=>{
 const text='My own speling mistake.';const node={textContent:text};const selection={removeAllRanges(){},addRange(range){this.range=range}};let transactions=0;
 const content={body:node,createRange:()=>({setStart(n,p){this.start=p},setEnd(n,p){this.end=p}})};
 const editor={selection,beginTransaction(){transactions++},endTransaction(){transactions--},insertText(value){const r=selection.range;node.textContent=node.textContent.slice(0,r.start)+value+node.textContent.slice(r.end)}};
 const native={gMsgCompose:{editor},GetCurrentEditor:()=>editor,GetCurrentEditorElement:()=>({contentDocument:content,contentWindow:{focus(){}}})};
 const match={offset:7,length:7,replacements:['spelling']},session={content,text,matches:[match]};
 scope.applyLanguageToolCorrection(native,session,match,'spelling');assert.equal(node.textContent,'My own spelling mistake.');assert.equal(session.text,node.textContent);assert.equal(transactions,0);
 node.textContent='edited';assert.throws(()=>scope.applyLanguageToolCorrection(native,session,match,'spelling'),/text changed/);
});
test('manual LanguageTool panel does not read or send on open or language change and aborts on close',async()=>{
 const nodes=[];const doc={defaultView:{setTimeout,clearTimeout},createElement(tag){const node={tag,style:{},listeners:{},children:[],setAttribute(){},append(...children){this.children.push(...children)},replaceChildren(){this.children=[]},addEventListener(type,fn){this.listeners[type]=fn}};nodes.push(node);return node;}};
 const content={body:{textContent:'My own test text'}};let calls=0,reads=0,signal;
 const native={AbortController,gMsgCompose:{editor:{}},GetCurrentEditorElement:()=>({contentDocument:content}),fetch:async(url,options)=>{calls++;signal=options.signal;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(Error('cancelled'),{name:'AbortError'}))))}};
 const panel=scope.createLanguageToolTrial(doc,()=>{reads++;return native});assert.equal(reads,0);assert.equal(calls,0);
 const select=nodes.find(n=>n.tag==='select');select.value='it';select.listeners.change();assert.equal(reads,0);assert.equal(calls,0);
 const button=nodes.find(n=>n.textContent==='Check');const checking=button.listeners.click();await button.listeners.click();await Promise.resolve();await Promise.resolve();assert.equal(calls,1);assert.equal(button.disabled,true);
 panel.close();assert.equal(signal.aborted,true);await checking;assert.equal(button.disabled,false);
 assert.equal(scope.languageToolTrial,false,'experimental setting stays disabled by default');
});
test('writing underline coordinates follow nested frames and scaling',()=>{
 const target={},middle={frameElement:{offsetWidth:200,offsetHeight:100,clientLeft:0,clientTop:0,getBoundingClientRect:()=>({left:30,top:40,width:400,height:200}),ownerDocument:{defaultView:target}}};
 const source={browsingContext:{embedderElement:{offsetWidth:100,offsetHeight:50,clientLeft:1,clientTop:1,getBoundingClientRect:()=>({left:10,top:20,width:100,height:50}),ownerDocument:{defaultView:middle}}}};
 const result=scope.languageToolOuterRect({left:5,top:6,width:20,height:10},source,target);
 assert.equal(result.left,62);assert.equal(result.top,94);assert.equal(result.width,40);assert.equal(result.height,20);
 assert.throws(()=>scope.languageToolOuterRect({left:0,top:0,width:1,height:1},{},target),/unavailable/);
});
test('inline writing suggestions paint outside the body, accept or dismiss on demand, and clean up',()=>{
 const targets=[];function target(extra={}){const value=Object.assign({listeners:new Map(),addEventListener(type,fn){this.listeners.set(type,fn)},removeEventListener(type){this.listeners.delete(type)}},extra);targets.push(value);return value;}
 const win=target({innerWidth:600,innerHeight:400,setTimeout,clearTimeout,requestAnimationFrame:()=>1,cancelAnimationFrame(){}});
 const created=[];const doc=target({defaultView:win,documentElement:{append(...items){created.push(...items)}},createElement(tag){return target({tag,style:{},children:[],hidden:false,setAttribute(){},append(...children){this.children.push(...children)},replaceChildren(){this.children=[]},contains(node){return this.children.includes(node)},getBoundingClientRect:()=>({width:200,height:80}),querySelector(){return this.children.find(n=>n.tag==='button')},focus(){this.focused=true},remove(){this.removed=true}})}});
 const textNode={nodeType:3,textContent:'wron'};const content=target({defaultView:win,body:{childNodes:[textNode]},createRange:()=>({setStart(){},setEnd(){},getClientRects:()=>[{left:10,top:20,right:50,bottom:40,width:40,height:20}]})});
 const native={GetCurrentEditorElement:()=>({contentDocument:content})};const match={offset:0,length:4,message:'Spelling',spelling:true,replacements:['wrong']};let accepted=0,dismissed=0;
 const hook=scope.createInlineLanguageToolSuggestions(doc,native,{content,text:'wron',matches:[match]},{accept(m,r){assert.equal(m,match);assert.equal(r,'wrong');accepted++},dismiss(m){assert.equal(m,match);dismissed++}});
 assert.equal(content.body.childNodes.length,1);assert.equal(created[0].children.length,1);assert.match(created[0].children[0].style.cssText,/%23d93025/);
 const mark=created[0].children[0];
 assert.match(mark.style.cssText,/top:20px;.*height:20px/);
 assert.equal(mark.style.backgroundColor,'rgba(217,48,37,0.075)');
 content.listeners.get('pointermove')({clientX:25,clientY:30});
 assert.equal(mark.style.backgroundColor,'rgba(217,48,37,0.15)');const popup=created[1];assert.equal(popup.hidden,false);
 const buttons=popup.children.filter(n=>n.tag==='button');buttons[0].listeners.get('click')();buttons[1].listeners.get('click')();assert.equal(accepted,1);assert.equal(dismissed,1);
 hook.close();assert.ok(created.every(n=>n.removed));assert.equal(content.listeners.size,0);assert.equal(win.listeners.size,0);assert.equal(doc.listeners.size,0);
});
test('writing-check setting refreshes open composers immediately and defaults to off',()=>{
 let refreshes=0;scope.writingSettingTestRefresh=()=>refreshes++;
 vm.runInContext('languageToolSettingListeners.add(writingSettingTestRefresh)',scope);
 try{scope.setLanguageToolTrialEnabled(true);assert.equal(scope.languageToolTrial,true);scope.setLanguageToolTrialEnabled(false);assert.equal(scope.languageToolTrial,false);assert.equal(refreshes,2);}
 finally{vm.runInContext('languageToolSettingListeners.delete(writingSettingTestRefresh)',scope);delete scope.writingSettingTestRefresh;}
});
test('writing toolbar starts compact and opens options without accessing the draft',()=>{
 const nodes=[];const doc={defaultView:{setTimeout,clearTimeout},createElement(tag){const node={tag,style:{},listeners:{},children:[],setAttribute(){},append(...children){this.children.push(...children)},replaceChildren(){this.children=[]},addEventListener(type,fn){this.listeners[type]=fn}};nodes.push(node);return node;}};
 const panel=scope.createLanguageToolTrial(doc,()=>assert.fail('no draft access on construction'));
 const menu=nodes.find(n=>n.className==='gm-writing-menu'),next=nodes.find(n=>n.textContent==='Next suggestion');
 assert.equal(next.hidden,true);assert.equal(menu.hidden,true);assert.equal(next.disabled,true);
 assert.equal(panel.element.children.some(n=>n.tag==='summary'),false);
 nodes.find(n=>n.className==='gm-options').listeners.click();
 assert.equal(menu.hidden,false);
 assert.deepEqual(menu.children[0].children.map(n=>n.tag),['label','span','p']);
 let prevented=false,stopped=false;next.listeners.click({preventDefault(){prevented=true},stopPropagation(){stopped=true}});assert.equal(prevented,true);assert.equal(stopped,true);
 assert.equal(nodes.some(n=>n.textContent==='Privacy and service'),false);
 const settings=fs.readFileSync(path.join(__dirname,'../thunder-g/options.html'),'utf8');assert.match(settings,/Grammar and spelling check \(experimental\)/);assert.match(settings,/Privacy and service/);assert.match(settings,/Typing never sends requests/);panel.close();
});
test('writing checks exclude native quotes and signatures, retaining authored answers and DOM offsets',()=>{
 const text=value=>({nodeType:3,textContent:value});const element=(tag,classes,...childNodes)=>({nodeType:1,localName:tag,classList:{contains:name=>classes.includes(name)},childNodes});
 const answer=text('My speling answer.');const content={body:{childNodes:[text('Hello\n'),element('div',['moz-cite-prefix'],text('On Friday someone wrote:')),element('blockquote',[],text('PRIVATE HISTORY')),answer,element('pre',['moz-signature'],text('PRIVATE SIGNATURE'))]},createRange:()=>({setStart(node,offset){this.start={node,offset}},setEnd(node,offset){this.end={node,offset}}})};
 const snapshot=scope.languageToolSnapshot(content);assert.equal(snapshot.text,'Hello\nMy speling answer.\n');assert.doesNotMatch(snapshot.text,/PRIVATE|Friday/);
 const range=scope.languageToolTextRange(content,9,7);assert.equal(range.start.node,answer);assert.equal(range.start.offset,3);assert.equal(range.end.offset,10);
});
test('plaintext reply markers and signature separators are not transmitted, and later authored lines map correctly',()=>{
 const node={nodeType:3,textContent:'My reply\nOn Friday, Pat wrote:\n> secret history\nMy speling answer\n-- \nPrivate signature'};
 const content={body:{childNodes:[node]},createRange:()=>({setStart(n,p){this.start=p},setEnd(n,p){this.end=p}})};
 const snapshot=scope.languageToolSnapshot(content);assert.equal(snapshot.text,'My reply\nMy speling answer\n');
 const range=scope.languageToolTextRange(content,12,7);assert.equal(range.start,node.textContent.indexOf('speling'));assert.equal(range.end,range.start+7);
});
test('long writing checks use byte-bounded chunks without splitting Unicode and remap returned offsets',async()=>{
 const text=('é😀 Sentence with words.\n').repeat(1600)+'A speling ending.';
 const chunks=scope.languageToolChunks(text);assert.ok(chunks.length>1);assert.equal(chunks.map(c=>c.text).join(''),text);
 for(const chunk of chunks){assert.ok(Buffer.byteLength(chunk.text,'utf8')<=18000);assert.equal(text.slice(chunk.offset,chunk.offset+chunk.text.length),chunk.text);assert.doesNotMatch(chunk.text,/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);}
 const content={body:{textContent:text}},native={gMsgCompose:{editor:{}},GetCurrentEditorElement:()=>({contentDocument:content})};let requests=0;
 const result=await scope.checkLanguageToolText(native,async(url,options)=>{requests++;const value=new URLSearchParams(options.body).get('text'),offset=value.indexOf('speling');return {ok:true,json:async()=>({matches:offset<0?[]:[{offset,length:7,replacements:[{value:'spelling'}]}]})}},undefined,'en-US',()=>{},async()=>{});
 assert.equal(requests,chunks.length);assert.equal(result.matches[0].offset,text.indexOf('speling'));
});
test('editing during a multipart check stops before the next request',async()=>{
 const content={body:{textContent:'word '.repeat(8000)}},native={gMsgCompose:{editor:{}},GetCurrentEditorElement:()=>({contentDocument:content})};let requests=0;
 await assert.rejects(scope.checkLanguageToolText(native,async()=>{requests++;content.body.textContent='edited';return {ok:true,json:async()=>({matches:[]})}},undefined,'en-US',()=>{},async()=>{}),/changed/);assert.equal(requests,1);
});
test('multipart public API budget waits before exceeding the shared byte allowance and honors cancellation',async()=>{
 let now=100000,waited=0;const isolated=require('./localization-context.cjs').createContext({Date:{now:()=>now},setTimeout(fn,ms){waited+=ms;now+=ms;queueMicrotask(fn);return 1},clearTimeout(){}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/compose.js'),'utf8'),isolated);
 for(let i=0;i<5;i++)await isolated.reserveLanguageToolRequest('x'.repeat(18000));assert.equal(waited,61000);
 const abort=new AbortController();abort.abort();await assert.rejects(isolated.reserveLanguageToolRequest('test',abort.signal),error=>error.name==='AbortError');
});

test('writing POST excludes forwarded headers, Filelink links, hidden nodes and plain signatures',async()=>{
 const text=textContent=>({nodeType:3,textContent});
 const block=props=>({nodeType:1,localName:'div',childNodes:[text('PRIVATE')],...props});
 const body={childNodes:[text('Hello'),block({id:'cloudAttachmentListRoot'}),
   block({classList:{contains:k=>k==='moz-forward-container'}}),block({hidden:true}),
   block({style:{display:'none'}}),block({style:{visibility:'hidden'}}),
   text('Answer\r\n-- \r\nPRIVATE')]};
 const native={GetCurrentEditorElement:()=>({contentDocument:content}),gMsgCompose:{editor:{}}},content={body};
 let sent;
 await scope.checkLanguageToolText(native,async(_,o)=>{
   sent=new URLSearchParams(o.body).get('text');return {ok:true,json:async()=>({matches:[]})};
 },undefined,'it',undefined,async()=>{});
 assert.equal(sent,'Hello\nAnswer\r\n');
});

test('encrypted checks require fresh consent and recheck protection after waiting',async()=>{
 const content={body:{textContent:'Text'}};
 const native={gSendEncrypted:true,gMsgCompose:{editor:{}},GetCurrentEditorElement:()=>({contentDocument:content})};
 let calls=0;
 const check=(consent,reserve=async()=>{})=>scope.checkLanguageToolText(native,async()=>{
   calls++;return {ok:true,json:async()=>({matches:[]})};
 },undefined,'it',undefined,reserve,consent);
 await assert.rejects(check(),/confirmation/);
 await check(()=>true);
 await assert.rejects(check(()=>false),/confirmation/);
 native.gSendEncrypted=false;
 await assert.rejects(check(()=>true,async()=>{native.gSendEncrypted=true}),/confirmation/);
 native.gSendEncrypted=false;native.gIsRelatedToEncryptedOriginal=true;
 await assert.rejects(check(),/confirmation/);
 assert.equal(calls,1);
});

test('writing corrections cannot remove an inline image, link or formatted text run',()=>{
 const text=textContent=>({nodeType:3,textContent});
 for(const tag of ['img','a','strong','br']){
   const left=text('ab'),right=text('cd');
   const middle={nodeType:1,localName:tag,childNodes:tag==='a'||tag==='strong'?[right]:[]};
   const content={body:{childNodes:[left,middle,...(middle.childNodes.length?[]:[right])]},
     createRange(){return {setStart(){},setEnd(){}}}};
   const value=scope.languageToolSnapshot(content).text;
   const match={offset:0,length:value.length,replacements:['fixed']};
   const native={gMsgCompose:{editor:{}},GetCurrentEditorElement:()=>({contentDocument:content}),
     GetCurrentEditor:()=>assert.fail('must reject before touching selection')};
   assert.throws(()=>scope.applyLanguageToolCorrection(native,{content,text:value,matches:[match]},match,'fixed'),/boundary/);
   assert.ok(scope.languageToolTextRange(content,value.length-2,2));
 }
});

test('painting 50 matches takes one scan and does not split emoji',()=>{
 let scans=0;
 const value='😀 '+('word '.repeat(50));
 const text={nodeType:3,get textContent(){scans++;return value}};
 const target={addEventListener(){},removeEventListener(){}};
 const win={...target,innerWidth:600,innerHeight:400};
 const content={...target,defaultView:win,body:{childNodes:[text]},createRange:()=>({
   setStart(){},setEnd(){},getClientRects:()=>[],cloneContents(){},toString:()=> 'word'
 })};
 const doc={...target,defaultView:win,documentElement:{append(){}},
   createElement:()=>({...target,style:{},setAttribute(){},replaceChildren(){},remove(){}})};
 const matches=Array.from({length:50},(_,i)=>({offset:3+i*5,length:4}));
 const hook=scope.createInlineLanguageToolSuggestions(doc,{GetCurrentEditorElement:()=>({contentDocument:content})},{matches,content,text:value},{});
 assert.equal(scans,1);
 hook.close();
 assert.throws(()=>scope.languageToolTextRange(content,0,1),/boundary/);
 assert.throws(()=>scope.languageToolTextRange(content,1,1),/boundary/);
 assert.ok(scope.languageToolTextRange(content,0,2));
});

test('Next visits a wrapped match once and reveals an offscreen suggestion without editing',()=>{
 let y=0,paint;
 const target={addEventListener(){},removeEventListener(){}};
 const win={...target,innerWidth:500,innerHeight:100,requestAnimationFrame(fn){paint=fn;return 1},
   scrollBy(delta){y+=delta.top},clearTimeout(){},cancelAnimationFrame(){}};
 const rect=top=>({top:top-y,bottom:top+10-y,left:10,right:50,width:40,height:10});
 const content={...target,defaultView:win,body:{textContent:'word last'},createRange:()=>({
   setStart(n,i){this.i=i},setEnd(){},getClientRects(){return this.i?[rect(500)]:[rect(0),rect(10)]}
 })};
 const doc={...target,defaultView:win,documentElement:{append(){}},createElement:()=>({...target,style:{},
   setAttribute(){},append(){},replaceChildren(){},getBoundingClientRect:()=>({width:100,height:50}),
   querySelector(){return null},remove(){}})};
 const positions=[],matches=[0,5].map(offset=>({offset,length:4,replacements:[]}));
 const hook=scope.createInlineLanguageToolSuggestions(doc,{GetCurrentEditorElement:()=>({contentDocument:content})},
   {matches,content,text:'word last'},{position:(i,n)=>positions.push([i,n])});
 hook.next();hook.next();assert.ok(y>0);paint();
 assert.deepEqual(positions,[[1,2],[2,2]]);
 assert.equal(content.body.textContent,'word last');
 hook.close();
});

function writingPanelFixture(accepted=true){
 const saved=new Map(),nodes=[],events={};
 const catalogs=Object.fromEntries(['en','it'].map(l=>[l,JSON.parse(fs.readFileSync('thunder-g/_locales/'+l+'/messages.json'))]));
 const ctx=require('./localization-context.cjs').createContext({THUNDER_G_CATALOGS:catalogs,
   Services:{prefs:{getStringPref:(k,d)=>saved.get(k)??d,setStringPref:(k,v)=>saved.set(k,v),
     getBoolPref:(k,d)=>saved.get(k)??accepted,setBoolPref:(k,v)=>saved.set(k,v)}}});
 vm.runInContext(fs.readFileSync('thunder-g/compose.js','utf8'),ctx);
 const doc={defaultView:{setTimeout,clearTimeout,confirm:()=>assert.fail("unexpected native prompt")},createElement(tag){
   const n={tag,style:{},children:[],listeners:{},setAttribute(){},append(...items){this.children.push(...items)},
     addEventListener(k,f){this.listeners[k]=f}};
   nodes.push(n);return n;
 }};
 let sends=0;
 const content={body:{textContent:'Ciao\n> Private'},addEventListener(k,f){events[k]=f},removeEventListener(k){delete events[k]}};
 const native={gMsgCompose:{editor:{}},AbortController,GetCurrentEditorElement:()=>({contentDocument:content}),
   fetch:async()=>{sends++;return {ok:true,json:async()=>({matches:[]})}}};
 return {ctx,nodes,events,doc,content,native,open:()=>ctx.createLanguageToolTrial(doc,()=>native),sends:()=>sends};
}

test('Italian preview is local, rejects stale text and remembers the last language',async()=>{
 const f=writingPanelFixture(false);f.ctx.gmSetLanguage('it');
 const panel=f.open(),find=t=>f.nodes.find(n=>n.textContent===t);
 const language=f.nodes.find(n=>n.tag==='select');
 language.value='it';language.listeners.change();
 await find('Controlla').listeners.click();
 assert.equal(f.nodes.find(n=>n.tag==='pre').textContent,'Ciao\n');
 f.content.body.textContent='new text';
 await find('Invia per il controllo').listeners.click();
 assert.equal(f.sends(),0);
 await find('Controlla').listeners.click();await find('Invia per il controllo').listeners.click();assert.equal(f.sends(),1);
 panel.close();f.open().close();
 assert.equal(f.nodes.filter(n=>n.tag==='select').at(-1).value,'it');
});

test('timeout, explicit cancel and editing abort the active request and unlock the panel',async()=>{
 for(const cause of ['timeout','cancel','edit']){
   const f=writingPanelFixture();let timer,signal;
   f.doc.defaultView.setTimeout=(fn,ms)=>{assert.equal(ms,15000);timer=fn;return 1};
   f.native.fetch=(_,options)=>new Promise((resolve,reject)=>{
     signal=options.signal;
     signal.addEventListener('abort',()=>reject(Object.assign(Error('aborted'),{name:'AbortError'})));
   });
   const panel=f.open(),button=f.nodes.find(n=>n.textContent==='Check');
   const pending=button.listeners.click();await new Promise(setImmediate);
   if(cause==='edit')f.events.input();
   else if(cause==='cancel')f.nodes.find(n=>n.textContent==='Cancel check').listeners.click();
   else timer();
   await pending;
   assert.equal(signal.aborted,true);assert.equal(button.disabled,false);
   assert.match(f.nodes.find(n=>n.tag==='p').textContent,({timeout:/timed out/,cancel:/cancelled/,edit:/text changed/})[cause]);
   panel.close();
 }
});

test('preview and posted chunks agree after filtering quotes, signature and Unicode',async()=>{
 const f=writingPanelFixture(false),panel=f.open(),parts=[];
 const text='Caffè ☕ + & = 😀\r\n'.repeat(1300);
 f.content.body.textContent='> private\r\n'+text+'-- \r\nsignature';
 f.native.fetch=async(_,opts)=>{
   const params=new URLSearchParams(opts.body);
   parts.push(params.get('text'));
   return {ok:true,json:async()=>({matches:[]})};
 };
 await f.nodes.find(n=>n.textContent==='Check').listeners.click();
 const preview=f.nodes.find(n=>n.tag==='pre').textContent;
 assert.equal(preview,text);
 assert.equal(parts.length,0);
 await f.nodes.find(n=>n.className==='gm-approve').listeners.click();
 assert.ok(parts.length>1);
 assert.equal(parts.join(''),preview);
 panel.close();
});

test('S/MIME confirmation is per check and a late encryption change stops later chunks',async()=>{
 const f=writingPanelFixture(),panel=f.open();
 const secure={requireEncryptMessage:true};
 f.native.gMsgCompose.compFields={composeSecure:secure};
 const check=f.nodes.find(n=>n.textContent==='Check').listeners.click;
 const node=name=>f.nodes.find(n=>n.className===name);
 await check();await node('gm-approve').listeners.click();
 await check();assert.equal(node('gm-consent').hidden,false);
 node('gm-decline').listeners.click();
 assert.equal(f.sends(),1);
 secure.requireEncryptMessage=false;
 f.content.body.textContent='hello '.repeat(5000);
 let requests=0;
 await assert.rejects(f.ctx.checkLanguageToolText(f.native,async()=>{
   requests++;
   return {ok:true,json:async()=>({matches:[]})};
 },undefined,'it',undefined,async()=>{if(requests)secure.requireEncryptMessage=true}),/confirmation/);
 assert.equal(requests,1);
 panel.close();
});

test('switching editors with identical text invalidates preview and in-flight results',async()=>{
 const f=writingPanelFixture(false),panel=f.open();
 const swap=()=>{f.native.GetCurrentEditorElement=()=>({contentDocument:{body:{...f.content.body}}})};
 await f.nodes.find(n=>n.textContent==='Check').listeners.click();
 const original=f.native.GetCurrentEditorElement;
 swap();
 await f.nodes.find(n=>n.className==='gm-approve').listeners.click();
 assert.equal(f.sends(),0);
 f.native.GetCurrentEditorElement=original;
 await assert.rejects(f.ctx.checkLanguageToolText(f.native,async()=>{
   swap();return {ok:true,json:async()=>({matches:[]})};
 }),/changed/);
 panel.close();
});

test('corrections drop overlapping suggestions and shift later offsets by UTF-16 length',()=>{
 const body={textContent:'a bad end'};
 const content={body,createRange:()=>({setStart(){},setEnd(){}})};
 let depth=0;
 const editor={selection:{removeAllRanges(){},addRange(){}},beginTransaction(){depth++},endTransaction(){depth--},
   insertText(value){body.textContent=body.textContent.replace('bad',value)}};
 const native={gMsgCompose:{editor},GetCurrentEditor:()=>editor,
   GetCurrentEditorElement:()=>({contentDocument:content,contentWindow:{focus(){}}})};
 const match={offset:2,length:3,replacements:['good😀']},later={offset:6,length:3,replacements:['last']};
 const first={offset:0,length:1};
 const session={content,text:body.textContent,matches:[first,match,{offset:4,length:3},later]};
 scope.applyLanguageToolCorrection(native,session,match,'good😀');
 assert.deepEqual(session.matches,[first,later]);
 assert.equal(later.offset,body.textContent.indexOf('end'));
 assert.equal(depth,0);
 editor.insertText=()=>{};
 assert.throws(()=>scope.applyLanguageToolCorrection(native,session,later,'last'),/editor changed/);
 assert.equal(session.matches.length,0);
 assert.equal(depth,0);
});

test('cancelling a queued check unlocks its panel before another composer gets capacity',async()=>{
 const f=writingPanelFixture(),panel=f.open();
 let now=0,release;
 f.ctx.Date={now:()=>now};
 f.ctx.setTimeout=(fn,ms)=>{release=()=>{now+=ms;fn()};return 1};
 f.ctx.clearTimeout=()=>{};
 const reserve=f.ctx.reserveLanguageToolRequest;
 for(let i=0;i<4;i++)await reserve('x'.repeat(18000));
 const order=[];
 const first=reserve('first').then(()=>order.push('first'));
 await new Promise(setImmediate);
 assert.equal(typeof release,'function');
 const button=f.nodes.find(n=>n.textContent==='Check');
 const pending=button.listeners.click();
 const last=reserve('last').then(()=>order.push('last'));
 assert.equal(button.disabled,true);
 f.nodes.find(n=>n.textContent==='Cancel check').listeners.click();
 await new Promise(setImmediate);
 assert.equal(button.disabled,false,'cancel must unlock before the quota timer fires');
 assert.match(f.nodes.find(n=>n.tag==='p').textContent,/cancelled/);
 assert.equal(now,0);
 assert.deepEqual(order,[]);
 release();
 await Promise.all([first,pending,last]);
 assert.equal(now,61000);
 assert.deepEqual(order,['first','last']);
 assert.equal(f.sends(),0);
 assert.equal(vm.runInContext('languageToolRequestTimes.length',f.ctx),2);
 await button.listeners.click();
 assert.equal(f.sends(),1);
 panel.close();
});

test('first writing check asks before posting, remembers acceptance and keeps encryption separate',async()=>{
 const f=writingPanelFixture(false),panel=f.open();
 const node=name=>f.nodes.find(n=>n.className===name);
 const run=node('gm-check').listeners.click,accept=node('gm-approve').listeners.click;
 await run();
 assert.equal(node('gm-consent-text').textContent,'Ciao\n');
 node('gm-decline').listeners.click();
 await accept();
 assert.equal(node('gm-consent-text').textContent,'');
 assert.equal(f.events.input,undefined);
 assert.equal(f.sends(),0);
 await run();await accept();await run();
 assert.equal(f.sends(),2);
 f.native.gSendEncrypted=true;
 await run();
 assert.equal(node('gm-consent').hidden,false);assert.equal(f.sends(),2);
 panel.close();
});

test('consent cannot transfer to a changed draft or a newly encrypted message',async()=>{
 for(const change of ['edit','silent','encrypt','close']){
   const f=writingPanelFixture(false),panel=f.open();
   const click=name=>f.nodes.find(n=>n.className===name).listeners.click();
   await click('gm-check');
   if(change==='edit')f.events.input();
   if(change==='silent')f.content.body.textContent='Different';
   if(change==='encrypt')f.native.gSendEncrypted=true;
   if(change==='close')panel.close();
   await click('gm-approve');
   assert.equal(f.sends(),0,change);
   panel.close();
 }
});

test('the language menu closes on entering the nested editor and removes its listeners',()=>{
 const f=writingPanelFixture(),listeners=new Map();
 const contentDocument={addEventListener:(k,v)=>listeners.set(k,v),removeEventListener:k=>listeners.delete(k)};
 f.doc.defaultView.GetCurrentEditorElement=()=>({contentDocument});
 const panel=f.open(),menu=f.nodes.find(n=>n.className==='gm-writing-menu');
 const open=f.nodes.find(n=>n.className==='gm-options').listeners.click;
 for(const type of ['pointerdown','keydown','input']){
   open();assert.equal(menu.hidden,false);
   listeners.get(type)();assert.equal(menu.hidden,true);assert.equal(listeners.size,0);
 }
 open();panel.close();assert.equal(listeners.size,0);assert.equal(f.sends(),0);
});
