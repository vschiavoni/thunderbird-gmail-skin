const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../thunder-g/independent-reader.js'),'utf8');
function context(extra={}) {const scope=require('./localization-context.cjs').createContext(extra);vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/label-navigation.js'),'utf8'),scope);vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/labels.js'),'utf8').split('function commonLabelKeys')[1].replace(/^/,'function commonLabelKeys'),scope);vm.runInContext(fs.readFileSync('thunder-g/snooze-ui.js','utf8'),scope);vm.runInContext(fs.readFileSync('thunder-g/default-reply.js','utf8'),scope);vm.runInContext(fs.readFileSync('thunder-g/compose.js','utf8'),scope);vm.runInContext(fs.readFileSync('thunder-g/attachment-previews.js','utf8'),scope);vm.runInContext(source,scope);return scope;}
function message(key,id,folder='inbox',date=key){return {messageKey:key,messageId:id,dateInSeconds:date,folder:{URI:folder},mime2DecodedSubject:'Subject',mime2DecodedAuthor:'Sender',getStringProperty(name){return name==='keywords' && this.tagged?'work':''}}}
test('conversation grouping deduplicates physical and logical copies, retains selected copy and sorts by date',()=>{
  const scope=context(),anchor=message(1,'same','inbox',20),sent=message(2,'other','sent',10);
  const result=scope.independentMessages([message(3,'same','allmail',20),sent,anchor],anchor);
  assert.equal(result.length,2);assert.equal(result[0],sent);assert.equal(result[1],anchor);
  const blank1=message(4,''),blank2=message(5,'');
  assert.equal(scope.independentMessages([blank1,blank2],anchor).length,3,'missing message ids must not collapse unrelated mail');
});
test('unavailable index returns real folder thread without matching by subject',async()=>{
  const scope=context(),anchor=message(1,'a'),reply=message(2,'b');
  anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:2,getChildHdrAt:i=>[anchor,reply][i]})};
  const query=scope.independentConversation({},anchor,null),result=await query.promise;
  assert.equal(result.indexed,false);assert.equal(result.messages.length,2);
});
test('index queries include Sent and cancel stale conversations; timeouts preserve fallback',async()=>{
  const scope=context(),anchor=message(1,'a'),sent=message(2,'b','sent');
  let first,second,timer,cleared=false;
  const win={setTimeout(fn){timer=fn;return 1},clearTimeout(){cleared=true}};
  const gloda={getMessageCollectionForHeader(header,listener){assert.equal(header,anchor);first=listener;return {}}};
  let query=scope.independentConversation(win,anchor,gloda);
  first.onQueryCompleted({items:[{conversation:{getMessagesCollection(listener){second=listener;return {}}}}]});
  second.onQueryCompleted({items:[{folderMessage:sent},{folderMessage:anchor},{folderMessage:null}]});
  let result=await query.promise;assert.equal(result.indexed,true);assert.equal(result.messages.length,2);assert.equal(cleared,true);
  query=scope.independentConversation(win,anchor,gloda);query.cancel();
  first.onQueryCompleted({items:[]});result=await query.promise;assert.equal(result.indexed,false);assert.equal(result.messages[0],anchor);
  query=scope.independentConversation(win,anchor,gloda);timer();result=await query.promise;assert.equal(result.messages.length,1);assert.equal(result.indexed,false);
});
function readerFixture({photo=null,tagged=false,verifyIndependentDkim,snooze,permanentSentCards=false}={}) {
  function node(tag='div') {
    const attrs=new Map(),classes=new Set(),css=new Map();
    return {tag,children:[],events:{},style:{
      getPropertyValue:key=>css.get(key)?.value||'',getPropertyPriority:key=>css.get(key)?.priority||'',
      setProperty(key,value,priority=''){css.set(key,{value,priority})},removeProperty:key=>css.delete(key)},hidden:false,classList:{add:key=>classes.add(key),remove:key=>classes.delete(key),contains:key=>classes.has(key)},
      append(...items){for(const item of items){item.parentNode=this;this.children.push(item)}},
      insertBefore(item,before){item.parentNode=this;this.children.splice(this.children.indexOf(before),0,item)},
      replaceChildren(...items){this.children=[];this.append(...items)},remove(){this.removed=true;if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(item=>item!==this)},
      setAttribute:(key,value)=>attrs.set(key,value),getAttribute:key=>attrs.get(key),removeAttribute:key=>attrs.delete(key),
      contains(target){return this===target || this.children.some(child=>child.contains?.(target))},
      focus(){this.focused=true},
      scrollIntoView(options){this.scrolled=options},
      attachShadow(){this.shadow=node('shadow');return this.shadow},
      addEventListener(name,fn){(this.events[name]??=[]).push(fn)},removeEventListener(name,fn){this.events[name]=(this.events[name] || []).filter(item=>item!==fn)},
      click(){this.emit('click',{target:this})},
      emit(name,event={}){for(const fn of this.events[name] || [])fn(event)}};
  }
  const layout=node(),head=node(),browsers=[],loads=[],commands=[],timers=new Map(),animationFrames=new Map(),removals=[];
  const resizes=[],mutations=[];let seq=0,zoomClosed=0,tagListener,removedListener;
  const doc={getElementById:id=>id==='paneLayout'?layout:null,createElement:node,createTextNode:value=>({textContent:value}),head,
    createXULElement(tag){
      const browser=node(tag);browser.clientHeight=500;browser.docShell={allowDNSPrefetch:true};
      const content=node('content');content.bottom=1208;content.quotes=[];
      content.createTreeWalker=()=>{let done=false;return {nextNode(){if(done)return null;done=true;return {textContent:'New answer',parentElement:{closest:()=>null},compareDocumentPosition:()=>4}}}};
      content.querySelectorAll=()=>content.quotes;content.createElement=node;content.documentElement=node();
      content.body={scrollHeight:2000,getBoundingClientRect:()=>({top:8})};
      content.createRange=()=>({selectNodeContents(){},getBoundingClientRect:()=>({bottom:content.bottom})});
      content.defaultView={getComputedStyle:()=>({marginTop:'8px',marginBottom:'8px',paddingBottom:'0px'})};
      const pane={clientHeight:400,contentDocument:content};
      browser.messageMenu=node('menupopup');browser.messageMenu.append(node('native-menuitem'));browser.forwardButton=node('button');
      browser.contentDocument={...node('document'),createXULElement:node,documentURI:'about:message',createElement:node,documentElement:node(),getElementById:id=>id==='messagepane'?pane:id==='hdrReplyToSenderButton'?browser.replyButton:id==='otherActionsPopup'?browser.messageMenu:id==='hdrForwardButton'?browser.forwardButton:null};
      browser.contentWindow={displayMessage:uri=>{loads.push(uri);browser.uri=uri},commandController:{isCommandEnabled:()=>true,doCommand:name=>commands.push([name,browser.uri])}};
      browser.replyButton=node('button');browser.pane=pane;browser.content=content;browsers.push(browser);return browser;
    }};
  const tags=[{key:'work',tag:'Work',color:'#336699'}];
  const scope=context({permanentSentCardsEnabled:permanentSentCards,thunderGSnooze:snooze,verifyIndependentDkim,Services:{prefs:{getBoolPref:()=>false}},Ci:{nsIMsgFolderNotificationService:{msgPropertyChanged:1}},
    MailServices:{headerParser:{parseDecodedHeader:name=>[{name,email:`${name.toLowerCase()}@example.org`}]},
      ab:{cardForEmailAddress:()=>photo?{photoURL:photo}:null},tags:{getAllTags:()=>tags},
      mfn:{addListener(fn){tagListener=fn},removeListener(fn){removedListener=fn}}},
    assignedTags:header=>header.tagged?tags:[],chipColors:()=>({background:'#ddeeff',foreground:'#123456'}),
    applyMessageLabels(headers,key,add){removals.push({headers,key,add});for(const header of headers)header.tagged=add},
    applyConversationLabel(headers,key,add){removals.push({headers,key,add});for(const header of headers)header.tagged=add},
    createPreviewQueue:()=>({get:()=>'<img src=x onerror=bad()>',close(){}}),
    cachedMessagePreview:()=>'<img src=x onerror=bad()>',installMailZoom:()=>({close(){zoomClosed++}}),ChromeUtils:{importESModule:()=>({UIFontSize:{}})}});
  const windowEvents=new Map(),pressureObservers=new Set();
  scope.Services.obs={addObserver(observer){pressureObservers.add(observer)},removeObserver(observer){pressureObservers.delete(observer)}};
  const win={document:doc,addEventListener(name,fn){windowEvents.set(name,fn)},removeEventListener(name){windowEvents.delete(name)},
    ResizeObserver:class{constructor(fn){this.fn=fn;this.disconnected=false;resizes.push(this)}observe(){}disconnect(){this.disconnected=true}},
    MutationObserver:class{constructor(fn){this.fn=fn;this.disconnected=false;mutations.push(this)}observe(){}disconnect(){this.disconnected=true}},
    requestAnimationFrame(fn){animationFrames.set(++seq,fn);return seq},cancelAnimationFrame:id=>animationFrames.delete(id),
    setTimeout(fn){timers.set(++seq,fn);return seq},clearTimeout:id=>timers.delete(id)};
  const reader=scope.installIndependentReader(win,()=>reader.hide(false)),anchor=message(1,'a');anchor.tagged=tagged;
  const prepare=header=>{header.folder.getUriForMsg=h=>`mailbox://${h.folder.URI}/${h.messageKey}`;return header};prepare(anchor);
  const conversation=layout.children[0].shadow.children[1],cards=conversation.children.find(node=>node.className==='cards'),actions=conversation.children.find(node=>node.className==='actions');
  const flush=()=>{const pending=[...animationFrames.values()];animationFrames.clear();for(const fn of pending)fn()};
  function loaded(browser=browsers.at(-1)){browser.emit('load',{target:browser.contentDocument});browser.emit('MsgLoaded');flush()}
  return {scope,win,reader,anchor,prepare,layout,doc,browsers,loads,commands,removals,timers,animationFrames,resizes,mutations,conversation,cards,actions,flush,loaded,windowEvents,pressureObservers,
    get tagListener(){return tagListener},get removedListener(){return removedListener},get zoomClosed(){return zoomClosed}};
}
test('reader keeps one footer after all cards, restores print, and delegates commands to native message',async()=>{
  const f=readerFixture();f.anchor.mime2DecodedSubject='<script>bad()</script>';await f.reader.open(f.anchor);
  assert.equal(f.conversation.children.find(node=>node.tag==='h1').textContent,'<script>bad()</script>');
  assert.equal(f.layout.classList.contains('gm-independent-open'),true);
  assert.equal(f.browsers[0].getAttribute('src'),'about:message');assert.equal(f.browsers[0].getAttribute('disablesecurity'),undefined);
  f.loaded();assert.deepEqual(f.loads,['mailbox://inbox/1']);assert.equal(f.browsers[0].docShell.allowDNSPrefetch,false);assert.equal(f.timers.size,0);
  assert.deepEqual(f.actions.children.map(button=>button.textContent),['Reply all','Reply','Forward']);
  assert.equal(f.conversation.children.at(-1),f.actions,'reply controls follow the entire conversation');
  f.actions.children[1].emit('click');f.reader.print();
  assert.deepEqual(f.commands,[['cmd_replySender','mailbox://inbox/1'],['cmd_print','mailbox://inbox/1']]);
  const envelopeStyle=f.browsers[0].contentDocument.documentElement.children[0].textContent;
  assert.match(envelopeStyle,/#expandedfromRow/);
  assert.doesNotMatch(envelopeStyle,/#messageHeader\s*\{[^}]*display:\s*none/);
  f.reader.close();assert.equal(f.zoomClosed,1);assert.equal(f.browsers[0].removed,true);assert.equal(f.removedListener,f.tagListener);
});
test('short messages shrink independently of viewport, growing images and pane resizing refit without retained blank space',async()=>{
  const f=readerFixture();await f.reader.open(f.anchor);f.loaded();const frame=f.browsers[0];
  assert.equal(frame.style.blockSize,'1316px');
  frame.content.bottom=108;frame.content.body.scrollHeight=2000;f.resizes[0].fn();f.flush();
  assert.equal(frame.style.blockSize,'216px','short content is measured rather than the old 2000px viewport');
  frame.pane.fullZoom=2;f.resizes[0].fn();f.flush();
  assert.equal(frame.style.blockSize,'332px','message height includes content zoom without scaling envelope chrome');
  frame.pane.fullZoom=1;
  frame.content.bottom=1808;frame.content.emit('load');f.flush();assert.equal(frame.style.blockSize,'1916px');
  frame.content.bottom=908;f.mutations[0].fn();f.flush();assert.equal(frame.style.blockSize,'1016px');
  f.resizes[0].fn();assert.equal(f.animationFrames.size,1);f.reader.hide();assert.equal(f.animationFrames.size,0);
  assert.equal(f.resizes[0].disconnected,true);assert.equal(f.mutations[0].disconnected,true);assert.equal(frame.content.events.load.length,0);
});
test('opening a specific conversation message expands and reveals that message while keeping latest-reply actions available',async()=>{
  const f=readerFixture();const middle=f.prepare(message(2,'b','sent',2)),latest=f.prepare(message(3,'c','sent',3));
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:3,getChildHdrAt:i=>[latest,f.anchor,middle][i]})};
  await f.reader.open(f.anchor,{focusMessage:true});f.flush();
  assert.equal(f.cards.children.length,3);assert.equal(f.conversation.children.find(node=>node.className==='status').textContent,'');assert.equal(f.conversation.children.find(node=>node.className==='status').hidden,true);
  assert.equal(f.browsers.length,1,'only the selected message loads before it is sized');
  f.loaded(f.browsers[0]);f.flush();assert.equal(f.browsers.length,2,'latest reply starts after the selected body is ready');
  assert.equal(f.cards.children[0].children[1].hidden,false);assert.equal(f.cards.children[1].children[1].hidden,true);
  assert.equal(f.cards.children[2].children[1].hidden,false);
  assert.equal(f.cards.children[0].scrolled.block,'nearest','the selected message is brought into view');
  assert.equal(f.cards.children[2].scrolled,undefined,'the newest reply must not steal the viewport');
  assert.equal(f.actions.children[1].disabled,true);f.loaded();
  f.actions.children[0].emit('click');assert.deepEqual(f.commands,[['cmd_replyall','mailbox://sent/3']]);
  const toggle=f.cards.children[1].children[0].children[0];toggle.emit('click');assert.equal(f.browsers.length,3);
  f.loaded();toggle.emit('click');assert.notEqual(f.browsers[2].removed,true);assert.equal(f.actions.children[1].disabled,false);
  toggle.emit('click');assert.equal(f.browsers.length,3,'reopening a folded message reuses its native frame');
  const first=f.cards.children[0],firstToggle=first.children[0].children[0];
  first.emit('click',{target:first,detail:1});
  assert.equal(first.children[1].hidden,true,'clicking the header padding folds the first message');
  let prevented=false;
  first.emit('mousedown',{target:first,button:0,detail:2,preventDefault(){prevented=true}});
  assert.equal(prevented,true);
  firstToggle.emit('click',{detail:2});
  assert.equal(first.children[1].hidden,true,'the second click does not reopen the message');
  firstToggle.click();
  assert.equal(first.children[1].hidden,false);
  const latestToggle=f.cards.children[2].children[0].children[0];latestToggle.emit('click');
  assert.equal(latestToggle.getAttribute('aria-disabled'),'true');
  assert.equal(f.cards.children[2].children[1].hidden,false,'the latest message stays open');
  for(const card of f.cards.children)card.querySelector=()=>card.children[0].children[0];
  f.reader.expandAll(false);
  assert.deepEqual(f.cards.children.map(card=>card.children[1].hidden),[true,true,false]);
  f.actions.children[1].emit('click');assert.deepEqual(f.commands.at(-1),['cmd_replySender','mailbox://sent/3']);
  f.reader.close();
});
test('title labels have an accessible X that removes the label across the conversation',async()=>{
  const f=readerFixture({tagged:true});const sent=f.prepare(message(2,'reply','sent',2));sent.tagged=true;
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:2,getChildHdrAt:i=>[f.anchor,sent][i]})};
  await f.reader.open(f.anchor);
  const tags=f.conversation.children.find(node=>node.tag==='h1').children[0],remove=tags.children[0].children.find(node=>node.className==='tag-remove');
  assert.equal(remove.textContent,'×');assert.equal(remove.getAttribute('aria-label'),'Remove Work from this conversation');
  remove.emit('click',{preventDefault(){},stopPropagation(){}});
  assert.equal(f.removals.length,1);assert.equal(f.removals[0].headers.length,2);assert.equal(f.removals[0].key,'work');assert.equal(tags.children.length,0);
  f.anchor.tagged=true;sent.tagged=true;f.tagListener.msgPropertyChanged(f.anchor,'keywords');assert.equal(tags.children.length,1);
  const stale=tags.children[0].children.find(node=>node.className==='tag-remove');f.reader.hide();stale.emit('click',{preventDefault(){},stopPropagation(){}});assert.equal(f.removals.length,1);
  f.reader.close();
});
test('sender uses the existing contact photo and falls back to initials when unavailable',async()=>{
  const f=readerFixture({photo:'file:///profile/Photos/sender.jpg'});await f.reader.open(f.anchor);
  const avatar=f.cards.children[0].children[0].children[0].children[0];assert.equal(avatar.children[0].getAttribute('src'),'file:///profile/Photos/sender.jpg');
  avatar.children[0].emit('error');assert.equal(avatar.children[0].textContent,'S');f.reader.close();
  const empty=readerFixture();await empty.reader.open(empty.anchor);assert.equal(empty.cards.children[0].children[0].children[0].children[0].textContent,'S');empty.reader.close();
});
function references(header,...ids) {header.numReferences=ids.length;header.getStringReference=i=>ids[i];return header}
test('local sent summaries recover own replies without a global index and never group by subject',async()=>{
  const scope=context(),anchor=references(message(1,'inbound','inbox',20),'<root>');
  const parent=message(2,'root','sent',10),outgoing=references(message(3,'my-reply','sent',30),'inbound');
  const second=references(message(4,'my-followup','sent',40),'my-reply');
  const unrelated=message(5,'other','sent',50);unrelated.mime2DecodedSubject=anchor.mime2DecodedSubject;
  const copy=references(message(6,'my-reply','custom-sent',30),'inbound');
  const result=await scope.independentConversation({},anchor,null,[{messages:[second,unrelated,outgoing,parent]},{messages:[copy]},{get messages(){throw Error('unavailable')}}]).promise;
  assert.equal(result.indexed,false);
  assert.deepEqual(Array.from(result.messages,h=>h.messageId),['root','inbound','my-reply','my-followup']);
  assert.equal(result.messages.at(-1),second,'latest sent reply becomes the last message');
});
test('sent replies supplement an incomplete global index rather than disappearing when the index returns first',async()=>{
  const scope=context(),anchor=message(1,'a'),sent=references(message(2,'b','sent',2),'a');
  let lookup,conversation;
  const win={setTimeout:()=>1,clearTimeout(){}};
  const gloda={getMessageCollectionForHeader(header,listener){lookup=listener;return {}}};
  const query=scope.independentConversation(win,anchor,gloda,[{messages:[sent]}]);
  lookup.onQueryCompleted({items:[{conversation:{getMessagesCollection(listener){conversation=listener;return {}}}}]});
  conversation.onQueryCompleted({items:[{folderMessage:anchor}]});
  const result=await query.promise;assert.equal(result.indexed,true);
  assert.deepEqual(Array.from(result.messages,h=>h.messageId),['a','b']);
});
test('local Sent scanning yields and stops when the conversation is left',async()=>{
  const scope=context(),anchor=message(1,'a');let yields=0;
  const win={setTimeout(){yields++;return 1},clearTimeout(){}};
  const sent=Array.from({length:1000},(_,i)=>references(message(i+2,`sent-${i}`,'sent'),'a'));
  const query=scope.independentConversation(win,anchor,null,[{messages:sent}]);
  assert.equal(yields,1,'a large Sent folder does not block the UI');query.cancel();
  const result=await query.promise;assert.equal(result.messages.length,1);
});
test('Sent discovery includes configured custom destinations and folders marked Sent across accounts',()=>{
  const custom={URI:'custom',isSpecialFolder:()=>false},sent={URI:'sent',isSpecialFolder:flag=>flag===512},other={URI:'inbox',isSpecialFolder:()=>false};
  const scope=context({Ci:{nsMsgFolderFlags:{SentMail:512}},MailServices:{accounts:{allIdentities:[{fccFolderURI:'custom'}],allFolders:[other,custom,sent]}}});
  assert.deepEqual(Array.from(scope.independentSentFolders()),[custom,sent]);
});
test('Gmail layout keeps previews with the sender and folds quoted history behind a reversible control',async()=>{
  const f=readerFixture(),old=f.prepare(message(2,'older','inbox',0));
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:2,getChildHdrAt:i=>[old,f.anchor][i]})};
  await f.reader.open(f.anchor);
  const older=f.cards.children[0],sender=older.children[0].children[0].children[1];
  assert.equal(sender.children[2].className,'preview','collapsed preview shares the sender column');
  const frame=f.browsers[0];frame.content.quotes=[{}];f.loaded();
  const body=f.cards.children[1].children[1],quoteButton=body.children[2];
  assert.equal(quoteButton.hidden,false);assert.equal(quoteButton.getAttribute('aria-label'),'Show quoted text');
  assert.equal(frame.content.documentElement.getAttribute('data-gm-fold-quotes'),'');
  quoteButton.emit('click');f.flush();
  assert.equal(frame.content.documentElement.getAttribute('data-gm-fold-quotes'),undefined);
  assert.equal(quoteButton.getAttribute('aria-label'),'Hide quoted text');
  quoteButton.emit('click');f.flush();assert.equal(frame.content.documentElement.getAttribute('data-gm-fold-quotes'),'');
  f.reader.close();
});
test('title aggregates labels across incoming and sent cards and stays synchronized with native changes',async()=>{
  const f=readerFixture({tagged:true}),sent=f.prepare(message(2,'sent','sent',2));
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:2,getChildHdrAt:i=>[f.anchor,sent][i]})};
  await f.reader.open(f.anchor);
  const titleTags=f.conversation.children.find(node=>node.tag==='h1').children[0];
  assert.equal(titleTags.className,'title-tags');assert.equal(titleTags.children.length,0,'message-only label is absent from title');
  const unrelated=message(999,'unrelated','other',3),beforeTags=titleTags.children;
  f.tagListener.msgPropertyChanged(unrelated,'keywords');assert.equal(titleTags.children,beforeTags,'unrelated notifications must not rebuild the visible title');
  assert.equal(f.cards.children[0].children[0].children[1].children.find(node=>node.className==='tags').children.length,1);
  f.anchor.tagged=false;sent.tagged=true;f.tagListener.msgPropertyChanged(sent,'keywords');
  assert.equal(titleTags.children.length,0,'sent-only labels stay on the sent message');
  const sentTags=f.cards.children[1].children[0].children[1].children.find(node=>node.className==='tags');
  assert.equal(sentTags.children.length,1);
  sentTags.children[0].children[1].emit('click',{preventDefault(){},stopPropagation(){}});
  assert.equal(f.removals.at(-1).headers.length,1);assert.ok(f.removals.at(-1).headers.includes(sent));
  assert.equal(sentTags.children.length,0);
  sent.tagged=false;f.tagListener.msgPropertyChanged(sent,'keywords');assert.equal(titleTags.children.length,0);
  f.reader.close();
});
test('numeric shortcuts and native tag menu label only the targeted message',async()=>{
  const f=readerFixture(),sent=f.prepare(message(2,'sent','sent',2)),latest=f.prepare(message(3,'latest','inbox',3));
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:3,getChildHdrAt:i=>[f.anchor,sent,latest][i]})};
  await f.reader.open(f.anchor);f.loaded();
  const active=()=>f.cards.children.filter(card=>card.getAttribute('aria-current')==='true');
  assert.deepEqual(active(),[f.cards.children[2]],'the latest message starts as the visible numeric-tag target');
  assert.equal(f.cards.children[2].getAttribute('data-active-message'),'');
  const toggle=f.cards.children[1].children[0].children[0];toggle.emit('click');f.loaded();
  assert.deepEqual(active(),[f.cards.children[1]],'opening a Sent reply moves the marker to the exact target');
  assert.equal(f.cards.children[2].getAttribute('data-active-message'),undefined);
  const event=()=>({key:'1',target:{closest:()=>null},preventDefault(){this.prevented=true},stopImmediatePropagation(){this.stopped=true}});
  const key=event();assert.equal(f.reader.handleTagKey(key),true);assert.equal(key.prevented,true);
  assert.equal(sent.tagged,true);assert.notEqual(f.anchor.tagged,true);assert.notEqual(latest.tagged,true);
  assert.equal(f.removals[0].headers.length,1);assert.ok(f.removals[0].headers.includes(sent));
  f.reader.handleTagKey(event());assert.equal(sent.tagged,false,'pressing 1 twice removes the label from this reply');
  const frame=f.browsers.at(-1);frame.contentWindow.commandController._toggleMessageTagKey(1);
  assert.equal(f.removals.at(-1).headers.length,1,'native menu targets one message');
  frame.contentWindow.commandController._toggleMessageTag('work',false);assert.equal(sent.tagged,false);
  f.cards.children[2].emit('pointerdown');f.reader.handleTagKey(event());assert.equal(latest.tagged,true);
  assert.deepEqual(active(),[f.cards.children[2]]);
  // Events originating inside another message use that document, even if focus tracking was stale.
  f.reader.handleTagKey({...event(),currentTarget:frame.contentDocument});assert.equal(sent.tagged,true);assert.equal(latest.tagged,true);
  assert.deepEqual(active(),[f.cards.children[1]],'document-based key routing also corrects the visible marker');
  f.cards.children[0].emit('focusin');assert.deepEqual(active(),[f.cards.children[0]],'keyboard focus on a folded card selects only that message');
  assert.notEqual(f.anchor.tagged,true,'moving focus never changes labels');
  frame.content.emit('focusin');assert.deepEqual(active(),[f.cards.children[1]],'focus inside native message content restores its marker');
  f.cards.children[2].emit('pointerdown');frame.contentWindow.commandController._toggleMessageTag('work',false);
  assert.deepEqual(active(),[f.cards.children[1]],'native tag menu and marker agree even after stale focus');
  assert.equal(f.reader.handleTagKey({...event(),ctrlKey:true}),false);
  assert.equal(f.reader.handleTagKey({...event(),target:{closest:()=>({})}}),false);
  assert.equal(f.reader.handleTagKey({...event(),key:'l'}),false,'L remains reserved for the whole-conversation picker');
  f.reader.close();assert.equal(frame.contentWindow.commandController._toggleMessageTagKey,undefined,'native controller is restored on teardown');
});
test('DKIM chips use verifier results with warnings and missing evidence kept distinct from verified success',()=>{
  const scope=context();
  const status=data=>scope.independentDkimStatus({getStringProperty:key=>{assert.equal(key,'dkim_verifier@pl-result');return typeof data==='string'?data:JSON.stringify(data)}});
  assert.equal(status({version:'3.0',dkim:[{result:'SUCCESS',sdid:'example.org'}]}).tone,'success');
  assert.equal(status({version:'3.0',dkim:[{result:'SUCCESS',warnings:[{name:'weak-key'}]}]}).tone,'warning');
  assert.equal(status({version:'2.0',dkim:[{result:'PERMFAIL'}]}).tone,'failure');
  assert.equal(status({version:'3.0',dkim:[{result:'TEMPFAIL'}]}).tone,'warning');
  assert.equal(status({version:'3.0',dkim:[{result:'none'}]}).label,'DKIM unsigned');
  assert.equal(status({version:'1.0',result:'SUCCESS'}).label,'DKIM verified');
  for(const invalid of ['', '{broken', {version:'4.0',dkim:[{result:'SUCCESS'}]}])assert.equal(status(invalid).label,'DKIM not checked');
});
test('each message renders its own DKIM chip and keeps tags beside the sender instead of adding a row',async()=>{
  const f=readerFixture({tagged:true});
  f.anchor.getStringProperty=name=>name==='dkim_verifier@pl-result'?JSON.stringify({version:'3.0',dkim:[{result:'SUCCESS',sdid:'example.org'}]}):'work';
  await f.reader.open(f.anchor);
  const card=f.cards.children[0],sender=card.children[0].children[0].children[1];
  assert.equal(card.children[0].children[1].children.find(node=>node.className==='tags').children.length,0);assert.equal(card.children.filter(node=>node.className!=='gm-sent-attachments').length,2,'no separate tag row occupies body space');
  const dkim=card.children[0].children[1].children[1];assert.equal(dkim.textContent,'DKIM verified');assert.equal(dkim.getAttribute('data-tone'),'success');
  f.anchor.getStringProperty=name=>name==='dkim_verifier@pl-result'?JSON.stringify({version:'3.0',dkim:[{result:'PERMFAIL'}]}):'work';
  f.tagListener.msgPropertyChanged(f.anchor,'dkim_verifier@pl-result');assert.equal(dkim.getAttribute('data-tone'),'failure');
  f.reader.close();
});
test('live verifier results work when saving results is disabled and cannot update a replaced conversation',async()=>{
  const pending=[];
  const f=readerFixture({verifyIndependentDkim:header=>new Promise(resolve=>pending.push({header,resolve}))});
  await f.reader.open(f.anchor);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pending.length,1);
  const chip=f.cards.children[0].children[0].children[1].children[1];
  assert.equal(chip.textContent,'DKIM checking…');
  pending[0].resolve({dkim:[{result:'SUCCESS',sdid:'google.com'}]});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(chip.textContent,'DKIM verified');
  // The pure status decoder accepts the provider result without needing a stored header property.
  const scope=context();
  assert.equal(scope.independentDkimStatus(f.anchor,{version:'2.1',dkim:[{result:'SUCCESS',sdid:'google.com'}]}).label,'DKIM verified');
  f.reader.close();
  for(const item of pending)item.resolve({dkim:[{result:'SUCCESS'}]});
});

test('sent metadata scans are shared, expire, invalidate on changes and stay bounded',async()=>{
 const scope=context();let now=0,reads=0,count=1;
 const sent=references(message(2,'reply','sent',2),'a');
 const folder={URI:'sent',getTotalMessages:()=>count,get messages(){reads++;return [sent]}};
 const cache=scope.createSentCandidateCache({},()=>now);
 const first=cache.get([folder]),concurrent=cache.get([folder]);assert.equal(first,concurrent,'concurrent lookups share the scan');
 assert.equal((await first)[0].header,sent);await cache.get([folder]);assert.equal(reads,1);
 now=30001;await cache.get([folder]);assert.equal(reads,2);
 count=2;await cache.get([folder]);assert.equal(reads,3,'new Sent messages invalidate the folder signature');
 cache.invalidate();await cache.get([folder]);assert.equal(reads,4,'native notifications invalidate immediately');
 cache.close();assert.equal((await cache.get([folder])).length,0);
 const bounded=scope.createSentCandidateCache({},()=>now,0);await bounded.get([folder]);await bounded.get([folder]);assert.equal(reads,6,'oversized scans remain complete but are not retained');bounded.close();
});
test('native body starts before index lookup while conversation-wide actions wait for full scope',async()=>{
 const f=readerFixture();let lookup;
 f.scope.Services.prefs.getBoolPref=()=>true;
 f.scope.ChromeUtils.importESModule=url=>url.includes('GlodaPublic')?{Gloda:{getMessageCollectionForHeader(header,listener){lookup=listener;return {}}}}:{UIFontSize:{}};
 const opening=f.reader.open(f.anchor);
 assert.equal(f.browsers.length,1,'native renderer is created before the index completes');
 assert.equal(f.reader.getMessages().length,0,'L cannot label a partial conversation without sent replies');
 f.loaded();assert.equal(f.actions.children[1].disabled,true,'Reply waits for the actual newest message');
 lookup.onQueryCompleted({items:[]});await opening;
 assert.equal(f.browsers.length,1,'identical membership does not reload the native message');
 assert.equal(f.reader.getMessages().length,1);assert.equal(f.actions.children[1].disabled,false);
 f.reader.close();
});

test('unindexed conversations include replies from an identity-configured unflagged Sent folder',async()=>{
  const anchor=message(1,'root');
  anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:1,getChildHdrAt:()=>anchor})};
  const reply=references(message(2,'reply','custom',2),'root');
  const custom={URI:'custom',isSpecialFolder:()=>false,messages:[reply]};
  const scope=context({Ci:{nsMsgFolderFlags:{SentMail:512}},MailServices:{accounts:{allIdentities:[{fccFolderURI:'custom'}],allFolders:[custom]}}});
  const result=await scope.independentConversation({},anchor,null,scope.independentSentFolders()).promise;
  assert.deepEqual(Array.from(result.messages),[anchor,reply]);
  assert.equal(result.indexed,false);
});

test('actual body context menu is routed from the outer inbox to the exact embedded Sent message',async()=>{
  const f=readerFixture(),sent=f.prepare(message(2,'sent','sent',2)),latest=f.prepare(message(3,'latest','inbox',3));
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:3,getChildHdrAt:i=>[f.anchor,sent,latest][i]})};
  await f.reader.open(f.anchor);f.loaded();
  f.cards.children[1].children[0].children[0].emit('click');f.loaded();
  const frame=f.browsers.at(-1),document=frame.contentDocument,win=frame.contentWindow;
  win.document=document;
  const nativeGet=document.getElementById;
  frame.pane.ownerDocument=document;document.defaultView=win;win.devicePixelRatio=2;
  const shown=[],contexts=[];
  const popup={openPopupAtScreen(...args){shown.push(args)}};
  document.getElementById=id=>id==='mailContext'?popup:nativeGet(id);
  win.mailContextMenu={setAsMessagePaneContextMenu(...args){contexts.push(args)}};
  // Keyboard focus may still point to another card. The originating browser wins.
  f.cards.children[2].emit('pointerdown');
  const actorContext={},event={data:{context:{screenXDevPx:200,screenYDevPx:400}},target:{browsingContext:actorContext}};
  assert.equal(f.win.openContextMenu(event,frame.pane),true);
  assert.deepEqual(shown,[[100,200,true]]);assert.equal(contexts[0][0],event.data);assert.equal(contexts[0][1],actorContext);
  assert.equal(f.cards.children[1].getAttribute('aria-current'),'true');
  win.commandController._toggleMessageTag('work',true);
  assert.equal(sent.tagged,true);assert.notEqual(f.anchor.tagged,true);assert.notEqual(latest.tagged,true);
  assert.equal(f.win.openContextMenu(event,{}),false,'unrelated browsers retain the native path');
  delete win.mailContextMenu;
  assert.equal(f.win.openContextMenu(event,frame.pane),true,'an unavailable message menu must not label the inbox selection');
  f.reader.close();assert.equal(f.win.openContextMenu,undefined);
});

test('conversation zoom targets all message bodies, persists for newly expanded replies and leaves the UI alone',async()=>{
  const f=readerFixture(),sent=f.prepare(message(2,'sent','sent',2)),latest=f.prepare(message(3,'latest','inbox',3));
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:3,getChildHdrAt:i=>[f.anchor,sent,latest][i]})};
  const applied=[];
  f.win.top={ZoomManager:{
    getZoomForBrowser:pane=>pane.fullZoom || 1,
    setZoomForBrowser(pane,value){pane.fullZoom=value;applied.push(pane)},
    enlarge(pane){pane.fullZoom=(pane.fullZoom || 1)+.1},
    reduce(pane){pane.fullZoom=(pane.fullZoom || 1)-.1},reset(pane){pane.fullZoom=1}}};
  assert.equal(f.reader.zoom('increaseSize'),false,'a hidden reader does not consume inbox shortcuts');
  await f.reader.open(f.anchor);f.loaded(f.browsers[0]);f.loaded();
  assert.equal(f.reader.zoom('increaseSize'),true);
  assert.equal(f.browsers[0].pane.fullZoom,1.1);
  f.cards.children[1].children[0].children[0].emit('click');f.loaded();
  assert.equal(f.browsers.at(-1).pane.fullZoom,1.1,'newly opened Sent reply inherits conversation zoom');
  f.reader.zoom('increaseSize');
  for(const frame of f.browsers)assert.ok(Math.abs(frame.pane.fullZoom-1.2)<.001);
  f.reader.zoom('reduceSize');
  for(const frame of f.browsers)assert.ok(Math.abs(frame.pane.fullZoom-1.1)<.001);
  f.reader.zoom('resetSize');
  for(const frame of f.browsers)assert.equal(frame.pane.fullZoom,1);
  assert.ok(applied.every(pane=>f.browsers.some(frame=>frame.pane===pane)),'only the inner message browsers receive zoom');
  f.reader.hide();assert.equal(f.reader.zoom('increaseSize'),false);f.reader.close();
});

function sentReplyFixture(f,key=2,id='reply',references=['a'],folder='sent') {
  const header=f.prepare(message(key,id,folder));
  header.numReferences=references.length;header.getStringReference=i=>references[i];
  f.scope.Ci.nsMsgFolderFlags={SentMail:512};
  f.scope.MailServices.accounts={allIdentities:[{fccFolderURI:'sent'}],allFolders:[header.folder]};
  header.folder.isSpecialFolder=()=>false;
  return header;
}
test('a single message stays open on header, sender and collapse-all actions',async()=>{
  const f=readerFixture();await f.reader.open(f.anchor);f.loaded();
  const card=f.cards.children[0],header=card.children[0];
  header.emit('click',{target:header});
  assert.equal(header.children[0].getAttribute('aria-disabled'),'true');
  header.children[0].click();
  f.reader.expandAll(false);
  assert.equal(header.children[0].getAttribute('aria-expanded'),'true');
  assert.equal(card.children[1].hidden,false);
  f.reader.close();
});

test('a folded message opens from its padding without folding on body clicks',async()=>{
  const f=readerFixture(),older=f.prepare(message(2,'older','inbox',0));
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:2,getChildHdrAt:i=>[older,f.anchor][i]})};
  await f.reader.open(f.anchor);f.loaded();
  const [card,latest]=f.cards.children;
  assert.equal(card.children[1].hidden,true);
  card.emit('click',{target:card});
  assert.equal(card.children[1].hidden,false);
  card.emit('click',{target:card.children[1]});
  assert.equal(card.children[1].hidden,false);
  assert.equal(latest.children[1].hidden,false);
  card.children[0].emit('click',{target:card.children[0]});
  assert.equal(card.children[1].hidden,true);
  f.reader.close();
});

test('Sent notification appends and expands a reply in place, preserving existing native viewers',async()=>{
  const f=readerFixture();await f.reader.open(f.anchor);f.loaded();
  const first=f.cards.children[0],frame=f.browsers[0];
  const reply=sentReplyFixture(f);
  f.tagListener.msgAdded(reply);f.loaded();
  assert.equal(f.cards.children.length,2);assert.equal(f.cards.children[0],first);
  assert.equal(frame.removed,undefined,'existing viewer stays alive');
  assert.equal(f.cards.children[1].getAttribute('data-expanded'),'');
  assert.equal(first.getAttribute('data-latest'),undefined);
  assert.equal(first.children[0].children[0].getAttribute('aria-disabled'),undefined);
  assert.equal(f.reader.getMessages()[1],reply);
  f.reader.print();assert.deepEqual(f.commands.at(-1),['cmd_print','mailbox://sent/2']);
  f.tagListener.msgAdded(reply);
  f.tagListener.msgAdded(sentReplyFixture(f,3,'reply'));
  assert.equal(f.cards.children.length,2,'duplicate physical and logical Sent copies are ignored');
  first.children[0].children[0].emit('click');
  assert.equal(first.getAttribute('data-expanded'),undefined,'previous latest can now collapse');
  f.reader.close();
});
test('drafts, unrelated sent messages and notifications after navigation do not alter the conversation',async()=>{
  const f=readerFixture();await f.reader.open(f.anchor);
  const draft=sentReplyFixture(f,2,'draft',['a'],'drafts');
  f.scope.MailServices.accounts.allFolders=[];
  f.tagListener.msgAdded(draft);assert.equal(f.cards.children.length,1);
  f.tagListener.msgAdded(sentReplyFixture(f,3,'unrelated',['other-thread']));
  assert.equal(f.cards.children.length,1);
  f.reader.hide();f.tagListener.msgAdded(sentReplyFixture(f,4,'hidden'));
  assert.equal(f.cards.children.length,0);
  f.reader.close();f.tagListener.msgAdded(sentReplyFixture(f,5,'closed'));
  assert.equal(f.cards.children.length,0);
});
test('a pending initial lookup cannot discard a newly arrived sent reply',async()=>{
  const f=readerFixture();let complete;
  f.scope.Services.prefs.getBoolPref=()=>true;
  f.scope.ChromeUtils.importESModule=()=>({Gloda:{getMessageCollectionForHeader(header,listener){complete=listener;return {}}}});
  const opening=f.reader.open(f.anchor);
  const reply=sentReplyFixture(f);f.tagListener.msgAdded(reply);
  complete.onQueryCompleted({items:[]});await opening;
  assert.equal(f.reader.getMessages().length,2);assert.equal(f.reader.getMessages()[1],reply);
  f.reader.close();
});

test('a delayed Sent copy is inserted in chronological order without replacing loaded cards',async()=>{
  const f=readerFixture();await f.reader.open(f.anchor);f.loaded();
  const original=f.cards.children[0],reply=sentReplyFixture(f);reply.dateInSeconds=0;
  // The open message answers the one that appears late.
  references(reply);references(f.anchor,reply.messageId);
  f.tagListener.msgAdded(reply);
  assert.equal(f.cards.children.length,2);assert.equal(f.cards.children[1],original);
  assert.equal(f.reader.getMessages()[0],reply);
  assert.equal(original.getAttribute('data-latest'),'');
  f.reader.close();
});

test('inline reply snapshot appears immediately, changes to Sent and reconciles with the real message',async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);f.loaded();let placement;
 f.scope.inlineReplyEnabled=true;f.scope.inlineComposeControllers=new WeakMap([[f.win,{float(){},open(header,command,options){placement=options}}]]);
 f.actions.children[0].emit('click');
 const id={},state={id,state:'sending',from:'Me',to:'Other',body:'<script>literal</script>',attachments:['file.pdf']};
 placement.onSendState(state);
 assert.equal(f.cards.children.length,2);
 const pending=f.cards.children[1];assert.equal(pending.children[1].children[1].textContent,'<script>literal</script>');
 assert.equal(pending.children[0].children[1].children[1].textContent,'Sending…');
 placement.onSendState({...state,state:'sent',messageId:'<reply>'});
 assert.equal(pending.children[0].children[1].children[1].textContent,'Sent');
 f.tagListener.msgAdded(sentReplyFixture(f));
 assert.equal(f.cards.children.length,2);assert.equal(f.cards.children[1],pending);assert.equal(pending.removed,undefined);
 assert.equal(f.reader.getMessages().length,2);f.reader.close();
});
test('send failure removes temporary card, and late feedback cannot populate another conversation',async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);f.loaded();let placement;
 f.scope.inlineReplyEnabled=true;f.scope.inlineComposeControllers=new WeakMap([[f.win,{float(){},open(header,command,options){placement=options}}]]);
 f.actions.children[1].emit('click');const state={id:{},state:'sending',body:'Reply'};
 placement.onSendState(state);assert.equal(f.cards.children.length,2);
 placement.onSendState({...state,state:'saving-draft'});assert.equal(f.cards.children.length,1);
 f.reader.hide();placement.onSendState({...state,state:'sent'});assert.equal(f.cards.children.length,0);f.reader.close();
});

test('via uses a distinct Sender domain, never inventing a relay from From or malformed headers',()=>{
 const scope=context(),parser={parseDecodedHeader:value=>value?[{email:value}]:[]};
 assert.equal(scope.independentViaDomain('person@example.org','agent@mailer.example.net',parser),'mailer.example.net');
 assert.equal(scope.independentViaDomain('person@example.org','other@EXAMPLE.ORG',parser),null);
 assert.equal(scope.independentViaDomain('person@example.org','',parser),null);
 assert.equal(scope.independentViaDomain('person@example.org','bad@<script>',parser),null);
 assert.equal(scope.independentViaDomain('person@example.org','multiple',{parseDecodedHeader:()=>[{},{}]}),null);
});
test('selecting sender text does not toggle a conversation card',()=>{
 const scope=context(),inside={},outside={},sender={contains:node=>node===inside};
 assert.equal(scope.independentSenderSelected({isCollapsed:false,anchorNode:inside,focusNode:inside},sender),true);
 assert.equal(!!scope.independentSenderSelected({isCollapsed:true,anchorNode:inside},sender),false);
 assert.equal(!!scope.independentSenderSelected({isCollapsed:false,anchorNode:outside,focusNode:outside},sender),false);
});

for(const copyFirst of [false,true])test(`inline forward appears immediately and reconciles without References (copy first: ${copyFirst})`,async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);f.loaded();let placement,command;
 f.scope.inlineReplyEnabled=true;f.scope.inlineComposeControllers=new WeakMap([[f.win,{float(){},open(header,action,options){command=action;placement=options}}]]);
 f.actions.children[2].emit('click');assert.equal(command,'cmd_forwardInline');
 const state={id:{},state:'sending',from:'Me',to:'Recipient',body:'Forwarded body',attachments:['original.pdf']};
 placement.onSendState(state);assert.equal(f.cards.children.length,2);
 const pending=f.cards.children[1];assert.equal(pending.children[0].children[1].children[1].textContent,'Sending…');
 const forwarded=sentReplyFixture(f,2,'forwarded',[]);
 if(copyFirst){f.tagListener.msgAdded(forwarded);assert.equal(f.reader.getMessages().length,1);}
 placement.onSendState({...state,state:'sent',messageId:'<forwarded>'});
 if(!copyFirst)f.tagListener.msgAdded(forwarded);
 assert.equal(f.cards.children.length,2);assert.equal(f.cards.children[1],pending);assert.equal(pending.removed,undefined);
 assert.equal(f.reader.getMessages()[1],forwarded);
 f.tagListener.msgAdded(forwarded);assert.equal(f.cards.children.length,2);
 f.reader.close();
});


test('wheel handoff scrolls the conversation from native text and HTML viewers without duplicating native scrolling',()=>{
 const scope=context();
 for (const format of ['plain','html']) {
  const handlers=new Map(),host={scrollTop:100,scrollHeight:2000,clientHeight:500};
  const root={nodeType:1,scrollTop:0,scrollHeight:500,clientHeight:500};
  const target={nodeType:1,parentElement:root,scrollTop:0,scrollHeight:100,clientHeight:100};
  const content={body:root,scrollingElement:root,
   defaultView:{getComputedStyle:node=>({overflowY:node===target?'auto':'visible',lineHeight:'20px'})},
   addEventListener(name,fn,options){assert.equal(options.passive,false);handlers.set(name,fn)},
   removeEventListener(name,fn){assert.equal(handlers.get(name),fn);handlers.delete(name)}};
  const close=scope.installIndependentScrollBridge(content,host);
  const emit=(overrides={})=>{let prevented=0;handlers.get('wheel')({target,deltaY:12.5,deltaX:0,deltaMode:0,cancelable:true,preventDefault(){prevented++},...overrides});return prevented};
  assert.equal(emit(),1,format);assert.equal(host.scrollTop,112.5,'fractional trackpad deltas are preserved');
  assert.equal(emit({deltaY:-10}),1);assert.equal(host.scrollTop,102.5);
  for(const overrides of [{ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true},{deltaX:30},{deltaY:0},{cancelable:false},{defaultPrevented:true}]){
   assert.equal(emit(overrides),0);assert.equal(host.scrollTop,102.5);
  }
  target.scrollHeight=300;
  assert.equal(emit(),0,'an internally scrollable HTML block keeps its native wheel gesture');
  target.scrollTop=200;assert.equal(emit(),1,'at the inner boundary scrolling hands off');
  const before=host.scrollTop;root.scrollHeight=502;
  assert.equal(emit(),1,'two pixels of residual root overflow must not trap a trackpad gesture');
  assert.equal(host.scrollTop,before+12.5);
  root.scrollHeight=1000;
  assert.equal(emit(),1,'the auto-sized viewer always hands root scrolling to the conversation');
  root.scrollTop=500;host.scrollTop=100;
  assert.equal(emit({deltaMode:1,deltaY:2}),1);assert.equal(host.scrollTop,140);
  assert.equal(emit({deltaMode:2,deltaY:1}),1);assert.equal(host.scrollTop,640);
  host.scrollTop=1495;emit({deltaY:100});assert.equal(host.scrollTop,1500);
  assert.equal(emit(),0,'the conversation boundary does not consume more scrolling');
  host.scrollTop=0;target.scrollTop=0;root.scrollTop=0;
  assert.equal(emit({deltaY:-10}),0);
  close();assert.equal(handlers.size,0);
 }
});

test('closing a conversation removes its native message wheel handler',async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);f.loaded();
 const content=f.browsers[0].content;
 assert.equal(content.events.wheel.length,1);
 const envelope=f.browsers[0].contentDocument;
 assert.equal(envelope.events.wheel.length,1,'the native message envelope also receives a non-passive wheel handler');
 f.reader.hide();assert.equal(content.events.wheel.length,0);assert.equal(envelope.events.wheel.length,0);
});


test('envelope header gestures scroll the conversation while nested viewers and handled events remain independent',()=>{
 const scope=context(),host={scrollTop:100,scrollHeight:2000,clientHeight:500};
 let wheel,removed=0;
 const content={defaultView:{getComputedStyle:()=>({overflowY:'visible',lineHeight:'20px'})},
  addEventListener(type,fn,options){assert.equal(type,'wheel');assert.equal(options.passive,false);wheel=fn},
  removeEventListener(type,fn){assert.equal(fn,wheel);removed++}};
 const close=scope.installIndependentScrollBridge(content,host,true);
 const header={nodeType:1,closest:()=>null,parentElement:null};
 const event=(extra={})=>({target:header,deltaY:2.5,deltaX:0,deltaMode:0,cancelable:true,preventDefault(){this.defaultPrevented=true},...extra});
 const e=event();wheel(e);assert.equal(host.scrollTop,102.5);assert.equal(e.defaultPrevented,true);
 wheel(e);assert.equal(host.scrollTop,102.5,'a gesture handled by the body or envelope cannot be applied twice');
 wheel(event({target:{closest:()=>({})}}));assert.equal(host.scrollTop,102.5,'embedded native viewer keeps its own scroll handler');
 close();assert.equal(removed,1);
});


test('auto-sized message viewport removes residual body scrolling and restores its original style on cleanup',()=>{
 const scope=context(),values=new Map([['overflow-y','auto']]),priorities=new Map(),root={style:{
  getPropertyValue:key=>values.get(key)||'',getPropertyPriority:key=>priorities.get(key)||'',
  setProperty(key,value,priority){values.set(key,value);priorities.set(key,priority)},removeProperty:key=>values.delete(key)}};
 const content={documentElement:root,scrollingElement:{scrollTop:13.3667}};
 const close=scope.lockIndependentViewport(content);
 assert.equal(values.get('overflow-y'),'hidden');assert.equal(priorities.get('overflow-y'),'important');
 assert.equal(content.scrollingElement.scrollTop,0,'an already displaced message body returns to its beginning');
 assert.equal(values.has('overflow-x'),false,'horizontal scrolling stays native');
 close();assert.equal(values.get('overflow-y'),'auto');assert.equal(priorities.get('overflow-y'),'');
});

test('pending replies share the final envelope layout, retain the same card and preserve user scroll during saved-message loading',async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);f.loaded();let placement;
 f.scope.inlineReplyEnabled=true;f.scope.inlineComposeControllers=new WeakMap([[f.win,{float(){},open(_header,_command,options){placement=options}}]]);
 f.actions.children[1].emit('click');
 const state={id:{},state:'sending',from:'Sender',to:'Recipient',body:'Hello\n\nOn Tuesday wrote:\n> old text\n\n--\nMy signature',date:1700000000000};
 placement.onSendState(state);
 const pending=f.cards.children[1],preview=pending.children[1],heading=pending.children[0];
 assert.equal(heading.className,'card-header');assert.equal(heading.children[0].className,'toggle');
 assert.equal(heading.children[0].children[0].className,'avatar');assert.equal(heading.children[0].children[1].className,'sender');
 assert.equal(heading.children[1].children[0].tag,'time');assert.equal(preview.children[0].className,'gm-pending-recipients');
 const host=f.layout.children[0];host.scrollTop=480;
 placement.onSendState({...state,state:'sent',messageId:'reply'});
 f.tagListener.msgAdded(sentReplyFixture(f));
 assert.equal(f.cards.children[1],pending,'article DOM identity remains stable');
 assert.ok(pending.children.includes(preview),'text preview stays until the native viewer is ready');
 assert.equal(host.scrollTop,480);pending.scrolled=null;
 host.scrollTop=620;f.loaded();
 assert.equal(f.cards.children[1],pending);assert.equal(host.scrollTop,620,'a user scroll during loading is respected');
 assert.equal(preview.removed,true);assert.equal(pending.scrolled,null,'Sent-copy hydration does not force scrolling');
 assert.equal(f.browsers.at(-1).removed,undefined);f.reader.close();
});
test('pending reply plaintext folds quoted text and separates signatures without interpreting HTML',()=>{
 const scope=context();
 const result=scope.pendingReplyText('<b>literal</b>\r\n\r\nOn Tuesday wrote:\r\n> earlier\r\n\r\n--\r\nSignature');
 assert.equal(result.body,'<b>literal</b>\n');assert.equal(result.quote,'On Tuesday wrote:\n> earlier\n');assert.equal(result.signature,'--\nSignature');
 assert.equal(scope.pendingReplyText('Simple text').body,'Simple text');
});
test('position preservation compensates layout anchoring without overwriting subsequent user scrolling',()=>{
 const scope=context(),host={scrollTop:300};let top=120;
 const card={getBoundingClientRect:()=>({top})};
 scope.preserveReaderPosition(host,card,()=>{top=80;host.scrollTop=340});assert.equal(host.scrollTop,300);
 host.scrollTop=500;scope.preserveReaderPosition(host,card,()=>{});assert.equal(host.scrollTop,500);
});

test('bottom-posted and interleaved pending replies stay fully visible in their original order',()=>{
 const scope=context();
 for(const body of ['On Tuesday wrote:\n> Question\n\nEven better!','First answer\n> Question one\nInline answer\n> Question two\nSecond answer']){
  const result=scope.pendingReplyText(body+'\n\n--\nSignature');
  assert.equal(result.body,body+'\n');assert.equal(result.quote,'');assert.equal(result.signature,'--\nSignature');
 }
 const top=scope.pendingReplyText('Answer\n\nOn Tuesday wrote:\n> History');assert.equal(top.quote,'On Tuesday wrote:\n> History');
});
test('native quote folding is conservative for bottom replies, interleaved answers and signature-only headers',()=>{
 const scope=context(),quote={};
 function content(parts){return {body:{},createTreeWalker(){let index=0;return {nextNode(){const part=parts[index++];return part?{textContent:part.text || 'text',parentElement:{closest:()=>part.excluded?{}:null},compareDocumentPosition:()=>part.before?4:2}:null}}}};}
 assert.equal(scope.foldableQuotedHistory(content([{before:true},{excluded:true}]),[quote]),true);
 assert.equal(scope.foldableQuotedHistory(content([{before:true},{before:false}]),[quote]),false);
 assert.equal(scope.foldableQuotedHistory(content([{excluded:true},{before:false}]),[quote]),false);
 assert.equal(scope.foldableQuotedHistory(content([{excluded:true}]),[quote]),false);
 assert.equal(scope.foldableQuotedHistory({body:{}},[quote]),false);
});

test('opening a thread without a specific message reveals only the latest message',async()=>{
 const f=readerFixture(),latest=f.prepare(message(2,'latest','sent',2));
 f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:2,getChildHdrAt:i=>[f.anchor,latest][i]})};
 await f.reader.open(f.anchor);f.flush();
 assert.equal(f.browsers.length,1);
 assert.equal(f.cards.children[0].children[1].hidden,true);
 assert.equal(f.cards.children[0].scrolled,undefined);
 assert.equal(f.cards.children[1].children[1].hidden,false);
 assert.equal(f.cards.children[1].scrolled.block,'nearest');
 f.reader.close();
});

test('header Reply uses the same in-window compose setting as the footer on the exact message',async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);f.loaded();const calls=[];
 f.scope.inlineReplyEnabled=true;
 f.scope.inlineComposeControllers=new WeakMap([[f.win,{float(){},open(header,command){calls.push([header,command])}}]]);
 f.browsers[0].replyButton.emit('command',{preventDefault(){},stopImmediatePropagation(){}});
 assert.equal(calls.length,1);assert.equal(calls[0][0],f.anchor);assert.equal(calls[0][1],'cmd_replySender');
 f.scope.inlineReplyEnabled=false;
 f.browsers[0].replyButton.emit('command',{preventDefault(){},stopImmediatePropagation(){}});
 assert.deepEqual(f.commands.at(-1),['cmd_replySender','mailbox://inbox/1']);
 f.reader.close();
});

test('long conversations compact only intermediate cards and expand them without losing message scope',async()=>{
 const f=readerFixture(),messages=[f.anchor,...Array.from({length:5},(_,i)=>f.prepare(message(i+2,`reply-${i}`,'sent',i+2)))];
 f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:messages.length,getChildHdrAt:i=>messages[i]})};
 await f.reader.open(f.anchor);f.flush();
 const gap=f.cards.children.find(card=>card.className==='history-gap');
 assert.ok(gap);assert.equal(gap.children[0].textContent,'3');
 assert.equal(f.reader.getMessages().length,6,'hidden messages remain in conversation-wide actions');
 const cards=f.cards.children.filter(card=>card.tag==='article');
 assert.deepEqual(cards.map(card=>card.hidden),[false,true,true,true,false,false]);
 assert.equal(f.browsers.length,1,'compacting does not load the hidden message bodies');
 gap.children[0].emit('click');assert.equal(gap.removed,true);
 assert.ok(cards.every(card=>!card.hidden));assert.equal(f.browsers.length,1);
 f.reader.close();
});

test('disabling compaction keeps every message card visible in a long conversation',async()=>{
 const f=readerFixture();f.scope.compactConversationsEnabled=false;
 const messages=[f.anchor,...Array.from({length:5},(_,i)=>f.prepare(message(i+2,`reply-${i}`,'sent',i+2)))];
 f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:messages.length,getChildHdrAt:i=>messages[i]})};
 await f.reader.open(f.anchor);f.flush();
 assert.equal(f.cards.children.length,6);assert.ok(f.cards.children.every(card=>!card.hidden));
 assert.equal(f.cards.children.some(card=>card.className==='history-gap'),false);
 f.reader.close();
});

test('unread messages load expanded and are never hidden inside compact conversation history',async()=>{
 const f=readerFixture(),messages=[f.anchor,...Array.from({length:5},(_,i)=>f.prepare(message(i+2,`reply-${i}`,'sent',i+2)))];
 for(const header of messages)header.isRead=true;
 messages[1].isRead=false;messages[3].isRead=false;
 f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:messages.length,getChildHdrAt:i=>messages[i]})};
 await f.reader.open(f.anchor);f.flush();
 const cards=f.cards.children.filter(card=>card.tag==='article');
 for(const index of [1,3]){assert.equal(cards[index].hidden,false);assert.equal(cards[index].getAttribute('data-expanded'),'');}
 assert.equal(cards[2].hidden,true,'read intermediate history still compacts');
 assert.equal(f.browsers.length,1,'the first unread body loads ahead of the latest reply');
 assert.equal(f.cards.children.filter(card=>card.tag==='article')[1].children[1].children.includes(f.browsers[0]),true);
 f.loaded(f.browsers[0]);f.flush();f.loaded(f.browsers[1]);f.flush();f.loaded(f.browsers[2]);
 assert.equal(f.browsers.length,3,'remaining expanded bodies load sequentially after the first unread body');
 assert.equal(messages[1].isRead,false,'rendering does not override native read-marking preferences');
 f.reader.close();
});

test('resumed inline drafts retain conversation label sources after reader navigation',async()=>{
 const f=readerFixture({tagged:true});let placement;
 f.scope.resumeInlineDraft=async(win,draft,options)=>{placement=options};
 const draft=f.prepare(message(9,'draft','drafts'));
 await f.reader.open(f.anchor,{draft});
 assert.equal(placement.labelMessages()[0],f.anchor);assert.equal(typeof placement.onSendState,'function');
 f.reader.hide();assert.equal(placement.labelMessages()[0],f.anchor,'navigation retains the original conversation, not another thread');f.reader.close();
});

test('each message menu forwards its own header, including an earlier message, and cleans up on collapse',async()=>{
 const f=readerFixture(),older=f.prepare(message(2,'older','inbox',0));
 f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:2,getChildHdrAt:i=>[older,f.anchor][i]})};
 await f.reader.open(f.anchor);
 // Expand the earlier card; the footer continues to target the latest message.
 f.cards.children[0].children[0].children[0].emit('click',{});
 const earlier=f.browsers.at(-1);f.loaded(earlier);
 const calls=[];f.scope.inlineReplyEnabled=true;
 f.scope.inlineComposeControllers=new WeakMap([[f.win,{float(){},open(header,command,placement){calls.push({header,command,placement})}}]]);
 const forward=earlier.messageMenu.children.find(node=>node.id==='gm-message-cmd_forwardInline');
 assert.ok(forward);assert.equal(forward.getAttribute('label'),'Forward');
 const event={preventDefault(){},stopImmediatePropagation(){}};
 forward.emit('command',event);
 assert.equal(calls[0].header,older);assert.equal(calls[0].command,'cmd_forwardInline');
 earlier.forwardButton.emit('command',event);assert.equal(calls[1].header,older);
 const readyCount=earlier.messageMenu.children.length;earlier.emit('MsgLoaded');
 assert.equal(earlier.messageMenu.children.length,readyCount,'reload does not duplicate injected menu items');
 f.reader.hide();forward.emit('command',event);
 assert.equal(calls.length,2,'discarded message menus cannot trigger actions');
 assert.equal(earlier.messageMenu.children.length,1,'native menu entries are preserved and injected entries removed');
 f.reader.close();
});


test('unrelated mailbox notifications preserve Sent scans; relevant folders and unknown events invalidate them',async()=>{
 const scope=context();let reads=0;
 const folder={URI:'sent',get messages(){reads++;return [references(message(2,'reply','sent',2),'a')]}};
 const cache=scope.createSentCandidateCache({},()=>0);
 await cache.get([folder]);
 for(let i=0;i<100;i++){cache.invalidateFolders([{URI:'inbox'}]);await cache.get([folder])}
 assert.equal(reads,1,'100 unrelated arrivals must not rescan Sent');
 cache.invalidateFolders([folder]);await cache.get([folder]);assert.equal(reads,2);
 cache.invalidateFolders([{URI:'inbox'},folder]);await cache.get([folder]);assert.equal(reads,3,'moves into or out of Sent invalidate');
 cache.invalidateFolders([undefined]);await cache.get([folder]);assert.equal(reads,4,'unknown notification shapes stay conservative');
 cache.close();
});

test('conversation reference lookups reuse the cached index without rescanning candidates',()=>{
 const scope=context(),anchor=message(1,'root','inbox',1);let indexed=0;
 const candidates=Array.from({length:5000},(_,i)=>({header:message(i+2,'sent-'+i,'sent',i+2),get ids(){indexed++;return i===0?['root','sent-0']:['unrelated-'+i]}}));
 const first=scope.independentRelatedSent([anchor],candidates);
 assert.equal(first.length,2);assert.equal(indexed,5001);
 // The matched candidate's references still participate in transitive matching.
 const before=indexed;
 for(let i=0;i<20;i++)assert.equal(scope.independentRelatedSent([anchor],candidates).length,2);
 assert.equal(indexed-before,20,'only matched references are traversed after the first lookup');
 const replacement=[{header:message(9,'new','sent',9),ids:['root']}];
 assert.equal(scope.independentRelatedSent([anchor],replacement)[1].messageId,'new','a new snapshot gets a fresh index');
});

test('list conversation count includes Sent replies and deduplicates copies of the same message',async()=>{
  const scope=context();const anchor=message(1,'received-1'),incoming=message(2,'received-2');
  const messages=[anchor,incoming,...[3,4,5,6].map(key=>message(key,'sent-'+key,'sent')),message(99,'sent-3','allmail')];
  let finish,lookups=0,updates=0;
  const cache=scope.createConversationCountCache(()=>{lookups++;return {promise:new Promise(resolve=>finish=resolve)}},()=>updates++);
  assert.equal(cache.get(anchor),undefined);assert.equal(cache.get(anchor),undefined);assert.equal(lookups,1);
  finish({messages});await new Promise(setImmediate);
  assert.equal(cache.get(anchor),6);assert.equal(updates,1);assert.equal(lookups,1);
  cache.close();
});
test('count lookups bound concurrency and capacity and ignore stale completions after invalidation or close',async()=>{
  const scope=context();const jobs=[];let changed=0;
  const cache=scope.createConversationCountCache(header=>{
    const job={header,cancelled:false};job.promise=new Promise(resolve=>job.finish=resolve);
    job.cancel=()=>{job.cancelled=true;job.finish({messages:[header]})};jobs.push(job);return job;
  },()=>changed++,()=>0,3);
  for(let key=1;key<=8;key++)cache.get(message(key,String(key)));
  assert.equal(jobs.length,2,'only two lookups start concurrently');
  jobs[0].finish({messages:[jobs[0].header]});await new Promise(setImmediate);
  assert.equal(jobs.length,3,'queue is bounded to cache capacity');
  cache.invalidate();assert.equal(jobs[1].cancelled,true);assert.equal(jobs[2].cancelled,true);
  await new Promise(setImmediate);assert.equal(changed,1,'invalidated jobs cannot repaint rows');
  cache.get(message(9,'new'));cache.close();await new Promise(setImmediate);
  assert.equal(jobs[3].cancelled,true);assert.equal(changed,1);
});
test('expired conversation counts refresh and can decrease after messages are deleted',async()=>{
  const scope=context(),anchor=message(1,'one');let time=0,calls=0;
  const cache=scope.createConversationCountCache(()=>({promise:Promise.resolve({messages:++calls===1?[anchor,message(2,'two','sent')]:[anchor]})}),()=>{},()=>time,5,10);
  cache.get(anchor);await new Promise(setImmediate);assert.equal(cache.get(anchor),2);
  time=11;assert.equal(cache.get(anchor),2);await new Promise(setImmediate);
  assert.equal(cache.get(anchor),1);assert.equal(calls,2);cache.close();
});

test('archiving or adding a reply invalidates only the connected conversation count',async()=>{
  const scope=context(),a=message(1,'thread-a'),b=message(2,'thread-b');
  const reply=references(message(3,'reply-a','sent'),'thread-a');let calls=0;
  const cache=scope.createConversationCountCache(header=>{calls++;return {promise:Promise.resolve({messages:header===a?[a,reply]:[b]})}},()=>{},()=>0);
  cache.get(a);cache.get(b);await new Promise(setImmediate);assert.equal(calls,2);
  cache.invalidateMessages([references(message(9,'archive-copy','archive'),'thread-a')]);
  assert.equal(cache.get(b),1);assert.equal(calls,2,'unrelated thread stays cached');
  cache.get(a);await new Promise(setImmediate);assert.equal(calls,3);
  cache.invalidateMessages([references(message(10,'new-reply','inbox'),'thread-a')]);
  cache.get(a);cache.get(b);await new Promise(setImmediate);assert.equal(calls,4);
  cache.invalidateFolder({URI:'archive-unrelated'});cache.get(a);cache.get(b);assert.equal(calls,4);
  cache.invalidateFolder({URI:'sent'});cache.get(a);cache.get(b);await new Promise(setImmediate);assert.equal(calls,5);
  cache.close();
});
test('pending unrelated counts survive targeted invalidation and stale results cannot overwrite replacements',async()=>{
  const scope=context(),a=message(1,'a'),b=message(2,'b');const jobs=[];let updates=0;
  const cache=scope.createConversationCountCache(header=>{
    const job={header,promise:new Promise(resolve=>jobs.push({header,resolve}))};return job;
  },()=>updates++,()=>0);
  cache.get(a);cache.get(b);cache.invalidateMessages([a]);cache.get(a);
  jobs[0].resolve({messages:[a,message(3,'stale')]});jobs[1].resolve({messages:[b]});await new Promise(setImmediate);
  assert.equal(updates,1);assert.equal(cache.get(b),1);
  jobs[2].resolve({messages:[a]});await new Promise(setImmediate);assert.equal(cache.get(a),1);cache.close();
});
test('mail notifications batch exact changed messages and folders instead of clearing every count',()=>{
  const scope=context();let listener,timer;const changed=[],sent=[];
  scope.createSentCandidateCache=()=>({invalidateFolders:folders=>sent.push(folders),close(){}});
  scope.createConversationCountCache=()=>({invalidateMessages:headers=>{changed.push(headers);return headers;},invalidate(){throw Error('full invalidation')},invalidateFolder(){},close(){}});
  const win={document:{querySelectorAll:()=>[]},setTimeout:fn=>{timer=fn;return 1},clearTimeout(){},requestAnimationFrame:()=>1,cancelAnimationFrame(){}};
  const mail={accounts:{},mfn:{addListener:value=>listener=value,removeListener(){}}};
  const ui=scope.installConversationCounts(win,mail,{nsIMsgFolderNotificationService:{}});
  const header=message(1,'a'),destination={URI:'archive'};
  listener.msgsMoveCopyCompleted(true,[header],destination,[]);listener.msgAdded(header);timer();
  assert.equal(changed.length,1);assert.equal(changed[0].length,1,'duplicate events are coalesced');
  assert.equal(changed[0][0],header);assert.equal(sent[0].length,2);assert.equal(sent[0][1],destination);
  ui.close();
});

test('a row redrawn after its thread grew refreshes names and count without a mail notification',async()=>{
  const scope=context();let shown=null;
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8'),scope);
  const root=message(1,'root'),reply=references(message(2,'reply'),'root'),later=references(message(3,'later'),'root');
  let thread=[root],resolved=[root],lookups=[],drawn=null,fail=false;
  scope.registerInboxRowUpdates=undefined;scope.createSentCandidateCache=()=>({invalidateFolders(){if(fail)throw Error('folder is gone');},close(){}});
  scope.acquireConversationLookups=()=>({get(header,options){lookups.push(!!options?.fresh);const messages=resolved.slice();return {promise:Promise.resolve({messages})};},close(){}});
  scope.renderConversationParticipants=(_win,_row,messages)=>{drawn=messages.map(item=>item.messageId).join();};
  scope.renderThreadCount=(_win,_row,count)=>{shown=count;};
  const row={index:0,dataset:{},querySelector:()=>null};let frame,listener;const timers=[];
  const view={getMsgHdrAt:()=>root,getThreadContainingIndex:()=>({numChildren:thread.length,getChildHdrAt:i=>thread[i]})};
  const win={gDBView:view,CustomEvent:class{},document:{querySelectorAll:selector=>selector.startsWith('#threadTree')?[row]:[],getElementById:()=>null},
    setTimeout:fn=>timers.push(fn),clearTimeout(){},requestAnimationFrame:fn=>{frame=fn;return 1},cancelAnimationFrame(){}};
  const ui=scope.installConversationCounts(win,{accounts:{},mfn:{addListener:value=>listener=value,removeListener(){}}},{nsIMsgFolderNotificationService:{}});
  const settle=async()=>{await new Promise(setImmediate);if(frame){const run=frame;frame=null;run();}};
  ui.render(row);await settle();assert.equal(drawn,'root');assert.equal(shown,1);
  for(let i=0;i<20;i++)ui.render(row);
  assert.deepEqual(lookups,[false],'an unchanged thread is not looked up again');
  thread=[root,reply];resolved=[root,reply];ui.render(row);
  assert.equal(drawn,'root,reply','the new sender shows at once');
  await settle();assert.equal(shown,2);assert.deepEqual(lookups,[false,true],'the shared lookup is refreshed too');
  thread=[root];resolved=[root];ui.render(row);await settle();assert.equal(shown,1,'a removed reply is dropped');
  // One failing notification must not block the following ones.
  fail=true;listener.msgAdded(reply);timers.shift()();await settle();fail=false;
  resolved=[root,later];listener.msgAdded(later);timers.shift()();await settle();await settle();
  assert.equal(drawn,'root,later');ui.close();
});

test('ordinary refreshes retain settled counts after idle time until a relevant message changes',async()=>{
  const scope=context(),anchor=message(1,'one');let time=0,calls=0;
  const cache=scope.createConversationCountCache(()=>{calls++;return {promise:Promise.resolve({messages:[anchor]})}},()=>{},()=>time);
  cache.get(anchor);await new Promise(setImmediate);
  time=86400000;for(let i=0;i<100;i++)assert.equal(cache.get(anchor),1);
  assert.equal(calls,1,'elapsed time and repaint do not rescan a settled conversation');cache.close();
});

test('Inbox system chip uses actual folder membership and opens that account Inbox',()=>{
  const scope=context({});
  const inbox={URI:'account-one/Inbox',isSpecialFolder:flag=>flag===4096};
  const sent={URI:'account-one/Sent',isSpecialFolder:()=>false};
  assert.equal(scope.independentInboxFolder([{folder:sent},{folder:inbox}],{Inbox:4096}),inbox);
  assert.equal(scope.independentInboxFolder([{folder:sent}],{Inbox:4096}),null);
  const calls=[];
  scope.openConversationInbox({
    CustomEvent:class {constructor(type){this.type=type}},
    dispatchEvent:event=>calls.push(event.type),
    quickFilterBar:{filterer:{clear:()=>calls.push('clear')},updateSearch(){},reflectFiltererState(){}},
    displayFolder:uri=>calls.push(uri),
  },inbox);
  assert.deepEqual(calls,['gm-open-label-view','clear','account-one/Inbox']);
});

test('removing Inbox archives only Inbox copies and honors disabled archiving',()=>{
  const scope=context({Ci:{nsMsgFolderFlags:{Inbox:4096}}});
  scope.conversationPhysicalMessages=messages=>messages;
  const inbox={messageKey:1,folder:{URI:'Inbox',isSpecialFolder:flag=>flag===4096}};
  const sent={messageKey:2,folder:{URI:'Sent',isSpecialFolder:()=>false}};
  const calls=[];
  class Archiver {
    static canArchive(messages){assert.deepEqual(Array.from(messages),[inbox]);return true}
    archiveMessages(messages){calls.push([this.msgWindow,Array.from(messages)])}
  }
  scope.archiveConversationInbox({msgWindow:'native-window'},[inbox,sent],Archiver);
  assert.deepEqual(calls,[['native-window',[inbox]]]);
  Archiver.canArchive=()=>false;
  assert.throws(()=>scope.archiveConversationInbox({},[inbox,sent],Archiver),/disabled/);
  assert.equal(calls.length,1);
  const removed=new Set([scope.independentMessageKey(inbox)]);
  assert.equal(scope.independentInboxFolder([inbox,sent],{Inbox:4096},removed),null);
});

test('index enrichment preserves the first card and loaded viewer instead of restarting them',async()=>{
  const f=readerFixture();
  let lookup,conversation;
  f.scope.Services.prefs.getBoolPref=()=>true;
  f.scope.ChromeUtils.importESModule=()=>({UIFontSize:{},Gloda:{
    getMessageCollectionForHeader(_header,listener){lookup=listener;return {}},
  }});
  const opening=f.reader.open(f.anchor);
  f.loaded();
  const originalCard=f.cards.children[0],originalBrowser=f.browsers[0];
  const reply=f.prepare(message(2,'reply','sent'));
  lookup.onQueryCompleted({items:[{conversation:{
    getMessagesCollection(listener){conversation=listener;return {}},
  }}]});
  conversation.onQueryCompleted({items:[{folderMessage:f.anchor},{folderMessage:reply}]});
  await opening;
  assert.equal(f.cards.children[0],originalCard);
  assert.equal(f.browsers[0],originalBrowser);
  assert.notEqual(originalBrowser.removed,true);
  assert.equal(f.browsers.length,2,'only the newly discovered reply creates a viewer');
  assert.equal(f.loads.filter(uri=>uri==='mailbox://inbox/1').length,1);
  assert.equal(f.reader.getMessages().length,2);
  f.reader.close();
});

test('returning to the list paints before viewer disposal and reopening cancels stale cleanup',async()=>{
  const f=readerFixture();
  await f.reader.open(f.anchor);f.loaded();
  const browser=f.browsers[0];
  f.reader.hide(false);
  assert.notEqual(browser.removed,true,'viewer disposal waits for the list repaint');
  f.flush();
  const cleanup=[...f.timers.values()].at(-1);
  assert.equal(typeof cleanup,'function');
  await f.reader.open(f.anchor);
  cleanup();
  assert.equal(f.reader.getMessages().length,1,'old cleanup cannot dispose a newly opened reader');
  assert.notEqual(f.browsers.at(-1).removed,true);
  f.reader.hide(false);f.flush();
  [...f.timers.values()].at(-1)();
  assert.equal(f.cards.children.length,0);
  f.reader.close();
});

test('open conversation shows its snooze deadline and updates after reschedule and unsnooze',async()=>{
  let reminder={state:'sleeping',due:new Date(2026,10,10,9,10).getTime()},changed,unsubscribed=false;
  const snooze={forHeaders:()=>reminder?[reminder]:[],subscribe(fn){changed=fn;return ()=>{unsubscribed=true}}};
  const f=readerFixture({snooze});await f.reader.open(f.anchor);
  const banner=f.conversation.children.find(node=>node.className==='snooze-notice');
  assert.equal(banner.hidden,false);assert.match(banner.textContent,/Snoozed until/);assert.match(banner.textContent,/09:10|9:10/);
  reminder={...reminder,due:new Date(2026,10,11,10,20).getTime()};changed();assert.match(banner.textContent,/10:20/);
  reminder=null;changed();assert.equal(banner.hidden,true);f.reader.close();assert.equal(unsubscribed,true);
});
for(const copyFirst of [false,true])test(`draft-only sent conversation becomes labelable without reopening (copy first: ${copyFirst})`,async()=>{
 const f=readerFixture();let placement;
 const ready=[];f.win.CustomEvent=class{constructor(type){this.type=type}};f.win.dispatchEvent=event=>{if(event.type==='gm-conversation-messages-changed')ready.push(f.reader.getMessages().length)};
 const draft=f.prepare(message(9,'draft-id','drafts')),copy=sentReplyFixture(f,10,'actual-sent-id',[]);
 f.scope.resumeInlineDraft=async(_win,_draft,options)=>{placement=options};
 await f.reader.open(draft,{draft});assert.equal(f.reader.getMessages().length,0);
 const state={id:{},state:'sending',from:'Me',to:'Recipient',body:'Sent draft',messageId:'draft-id'};placement.onSendState(state);
 assert.equal(f.cards.children.length,1);const pending=f.cards.children[0];
 const unrelated=sentReplyFixture(f,11,'unrelated',[]);f.tagListener.msgAdded(unrelated);assert.equal(f.reader.getMessages().length,0);
 if(copyFirst)f.tagListener.msgAdded(copy);
 placement.onSendState({...state,state:'sent',messageId:'<actual-sent-id>'});
 if(!copyFirst)f.tagListener.msgAdded(copy);
 assert.equal(f.reader.getMessages().length,1);assert.equal(f.reader.getMessages()[0],copy);assert.equal(ready.at(-1),1,'an already-open picker is notified only with a real saved scope');
 assert.equal(f.cards.children.length,1);assert.equal(f.cards.children[0],pending,'saved copy hydrates the same card');
 f.tagListener.msgAdded(copy);assert.equal(f.reader.getMessages().length,1,'repeated notifications do not duplicate messages');f.reader.close();
});
test('exact-ID Sent summary lookup recovers a missed copy notification in a draft-only conversation',async()=>{
 const f=readerFixture();let placement;
 const draft=f.prepare(message(9,'draft-id','drafts')),copy=sentReplyFixture(f,10,'actual-sent-id',[]);let lookups=0;
 copy.folder.msgDatabase={getMsgHdrForMessageID(id){lookups++;assert.equal(id,'actual-sent-id');return copy}};
 f.scope.resumeInlineDraft=async(_win,_draft,options)=>{placement=options};await f.reader.open(draft,{draft});
 const state={id:{},state:'sending',body:'Message',messageId:'draft-id'};placement.onSendState(state);
 placement.onSendState({...state,state:'sent',messageId:'<actual-sent-id>'});
 assert.ok(lookups>0);assert.equal(f.reader.getMessages()[0],copy);f.reader.close();
});
test('conversation top-right action follows the default reply choice with a live matching icon and command',async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);f.loaded();const reply=f.browsers[0].replyButton;
 const single=reply.style.getPropertyValue('--gm-default-reply-icon');assert.equal(reply.getAttribute('tooltiptext'),'Reply');
 f.scope.setThunderGDefaultReplyBehavior('reply-all');assert.equal(reply.getAttribute('aria-label'),'Reply all');assert.notEqual(reply.style.getPropertyValue('--gm-default-reply-icon'),single);
 reply.emit('command',{preventDefault(){},stopImmediatePropagation(){}});assert.deepEqual(f.commands.at(-1),['cmd_replyall','mailbox://inbox/1']);
 f.actions.children[1].emit('click');assert.deepEqual(f.commands.at(-1),['cmd_replySender','mailbox://inbox/1'],'explicit footer Reply stays explicit');
 f.scope.setThunderGDefaultReplyBehavior('reply');reply.emit('command',{preventDefault(){},stopImmediatePropagation(){}});assert.equal(f.commands.at(-1)[0],'cmd_replySender');f.reader.close();assert.equal(reply.events.command.length,0);
});
test('default Reply all opens the embedded reply-all composer for the clicked message',async()=>{
 const f=readerFixture();let opened;f.scope.inlineReplyEnabled=true;f.scope.inlineComposeControllers=new WeakMap([[f.win,{float(){},open(header,command){opened={header,command}}}]]);
 await f.reader.open(f.anchor);f.loaded();f.scope.setThunderGDefaultReplyBehavior('reply-all');f.browsers[0].replyButton.emit('command',{preventDefault(){},stopImmediatePropagation(){}});
 assert.equal(opened.header,f.anchor);assert.equal(opened.command,'cmd_replyall');f.reader.close();
});
async function permanentSendFixture(extra={}){
 const f=readerFixture({permanentSentCards:true});await f.reader.open(f.anchor);f.loaded();let placement;
 f.scope.inlineReplyEnabled=true;f.scope.inlineComposeControllers=new WeakMap([[f.win,{float(){},open(_header,_command,options){placement=options}}]]);
 f.actions.children[1].emit('click');
 const state={id:{},state:'sending',from:'Me',to:'Recipient <recipient@example.test>',cc:'Other <other@example.test>',body:'<b>Literal answer</b>\n\nOn Tuesday wrote:\n> old text\n\n--\nSignature',date:1700000000000,...extra};
 placement.onSendState(state);return {...f,placement,state,card:f.cards.children[1],snapshot:f.cards.children[1].children[1]};
}
test('experimental sent card keeps the same visible body, recipients and expanded quotes after native hydration',async()=>{
 const f=await permanentSendFixture(),snapshot=f.snapshot,text=snapshot.children[1],recipients=snapshot.children[0],quote=snapshot.children.find(node=>node.className==='quote-toggle');
 quote.emit('click');assert.equal(quote.getAttribute('aria-expanded'),'true');
 const host=f.layout.children[0];host.scrollTop=550;
 f.placement.onSendState({...f.state,state:'sent',messageId:'reply'});const copy=sentReplyFixture(f);f.tagListener.msgAdded(copy);
 assert.equal(f.cards.children[1],f.card);assert.equal(snapshot.parentNode,f.card);assert.equal(snapshot.removed,undefined);assert.equal(f.card.className,'gm-permanent-sent-card');
 const backend=f.card.children.find(node=>node.className==='body');assert.equal(backend.style.visibility,'hidden');assert.equal(backend.inert,true);assert.equal(backend.style.blockSize,'0');
 f.loaded();f.flush();assert.equal(snapshot.removed,undefined);assert.equal(snapshot.children[1],text);assert.equal(snapshot.children[0],recipients);assert.equal(text.textContent,'<b>Literal answer</b>\n');assert.equal(quote.getAttribute('aria-expanded'),'true');assert.equal(host.scrollTop,550);
 assert.equal(f.reader.getMessages().at(-1),copy,'labels and commands use a real saved header');
 f.reader.close();
});
test('experimental permanent card toggles the saved message inline and retains default reply action',async()=>{
 const f=await permanentSendFixture(),open=f.card.children.find(node=>node.className==='gm-sent-view-controls').children[0];assert.equal(open.disabled,true);
 const copy=sentReplyFixture(f);f.placement.onSendState({...f.state,state:'sent',messageId:'reply'});f.tagListener.msgAdded(copy);assert.equal(open.disabled,true);
 const shown=[],original=f.scope.ChromeUtils.importESModule;f.scope.ChromeUtils.importESModule=uri=>uri.includes('MailUtils')?{MailUtils:{openMessageInNewWindow:header=>shown.push(header)}}:original(uri);
 open.emit('click');assert.equal(f.snapshot.hidden,false);f.loaded();assert.equal(open.disabled,false);
 const backend=f.card.children.find(node=>node.className==='body');
 open.emit('click');assert.equal(shown.length,0);assert.equal(f.snapshot.hidden,true);assert.equal(backend.style.visibility,'');assert.equal(backend.inert,false);assert.equal(open.getAttribute('aria-expanded'),'true');assert.equal(open.textContent,'Back to sent view');
 f.flush();assert.equal(f.snapshot.removed,undefined);open.emit('click');assert.equal(f.snapshot.hidden,false);assert.equal(backend.style.visibility,'hidden');assert.equal(backend.inert,true);assert.equal(open.getAttribute('aria-expanded'),'false');
 const action=f.card.children[0].children[1].children.find(node=>node.className==='message-header-actions').children.find(node=>node.className==='message-header-reply');assert.equal(action.disabled,false);f.scope.setThunderGDefaultReplyBehavior('reply-all');assert.equal(action.getAttribute('aria-label'),'Reply all');
 f.scope.inlineReplyEnabled=false;action.emit('click',{preventDefault(){},stopImmediatePropagation(){}});assert.deepEqual(f.commands.at(-1),['cmd_replyall','mailbox://sent/2']);f.reader.close();assert.equal(action.events.click.length,0);
});
test('native viewport changes and font-size changes do not replace the permanent snapshot',async()=>{
 const f=await permanentSendFixture();const zoom={enlarge:browser=>browser.fullZoom=(browser.fullZoom||1)+.1,reduce:browser=>browser.fullZoom=(browser.fullZoom||1)-.1,reset:browser=>browser.fullZoom=1,getZoomForBrowser:browser=>browser.fullZoom||1,setZoomForBrowser:(browser,value)=>browser.fullZoom=value};f.win.ZoomManager=zoom;
 f.placement.onSendState({...f.state,state:'sent',messageId:'reply'});f.tagListener.msgAdded(sentReplyFixture(f));f.loaded();
 f.reader.zoom('increaseSize');assert.ok(Number(f.snapshot.style.zoom)>1);f.flush();assert.equal(f.snapshot.removed,undefined);
 f.reader.zoom('resetSize');assert.equal(f.snapshot.style.zoom,'1');f.reader.close();
});
test('permanent snapshot stays readable when the hidden native viewer fails and is removed on reader close',async()=>{
 const f=await permanentSendFixture();f.placement.onSendState({...f.state,state:'sent',messageId:'reply'});f.tagListener.msgAdded(sentReplyFixture(f));
 const viewer=f.browsers.at(-1);viewer.contentWindow.displayMessage=()=>{throw Error('native failure')};viewer.emit('load',{target:viewer.contentDocument});
 assert.equal(f.snapshot.removed,undefined);assert.equal(f.snapshot.hidden,false);const open=f.card.children.find(node=>node.className==='gm-sent-view-controls').children[0];assert.equal(open.disabled,false);
 const backend=f.card.children.find(node=>node.className==='body');open.emit('click');assert.equal(f.snapshot.hidden,true);assert.equal(backend.children[0].hidden,false);assert.equal(backend.children[0].children[0].textContent,'Retry saved view');
 backend.children[0].children[0].emit('click');assert.notEqual(f.browsers.at(-1),viewer);f.loaded();open.emit('click');assert.equal(f.snapshot.hidden,false);f.reader.close();assert.equal(f.cards.children.length,0);
});
test('experimental draft-only sent card remains permanent and failed sends still remove their previews',async()=>{
 const f=readerFixture({permanentSentCards:true});let placement;const draft=f.prepare(message(9,'draft-id','drafts')),copy=sentReplyFixture(f,10,'sent-draft',[]);
 f.scope.resumeInlineDraft=async(_win,_draft,options)=>{placement=options};await f.reader.open(draft,{draft});
 const state={id:{},state:'sending',body:'Draft content',messageId:'draft-id'};placement.onSendState(state);const snapshot=f.cards.children[0].children[1];
 f.tagListener.msgAdded(copy);placement.onSendState({...state,state:'sent',messageId:'sent-draft'});f.loaded();assert.equal(f.cards.children.length,1);assert.equal(snapshot.removed,undefined);assert.equal(f.reader.getMessages()[0],copy);f.reader.close();
 const other=await permanentSendFixture();other.placement.onSendState({...other.state,state:'saving-draft'});assert.equal(other.cards.children.length,1);assert.equal(other.card.removed,true);assert.equal(other.reader.getMessages().length,1);other.reader.close();
});

test('conversation zoom updates every permanent sent body and both saved views together',async()=>{
 const f=await permanentSendFixture();
 f.win.ZoomManager={enlarge:p=>p.fullZoom=(p.fullZoom||1)+.1,reduce:p=>p.fullZoom=(p.fullZoom||1)-.1,reset:p=>p.fullZoom=1,getZoomForBrowser:p=>p.fullZoom||1,setZoomForBrowser:(p,v)=>p.fullZoom=v};
 f.placement.onSendState({...f.state,state:'sent',messageId:'reply'});f.tagListener.msgAdded(sentReplyFixture(f));f.loaded();
 const second={...f.state,id:{},body:'Second reply'};f.placement.onSendState(second);
 const next=f.cards.children.at(-1),snapshot=next.children[1];
 f.placement.onSendState({...second,state:'sent',messageId:'reply-two'});f.tagListener.msgAdded(sentReplyFixture(f,3,'reply-two'));f.loaded();
 const controls=next.children.find(n=>n.className==='gm-sent-view-controls');controls.children[0].emit('click');
 f.reader.zoom('increaseSize');
 for(const frame of f.browsers)assert.equal(frame.pane.fullZoom,1.1);
 assert.equal(f.snapshot.style.zoom,'1.1');assert.equal(snapshot.style.zoom,'1.1');
 controls.children[0].emit('click');assert.equal(snapshot.hidden,false);assert.equal(snapshot.style.zoom,'1.1');
 f.reader.zoom('resetSize');for(const frame of f.browsers)assert.equal(frame.pane.fullZoom,1);
 assert.equal(f.snapshot.style.zoom,'1');assert.equal(snapshot.style.zoom,'1');f.reader.close();
});

test('rich sent card retains the same safe formatting nodes through Sent-copy hydration and saved-view toggles',async()=>{
 const f=await permanentSendFixture();
 const state={...f.state,id:{},richBody:{tag:'div',children:[{tag:'strong',children:[{text:'Bold reply'}]},{tag:'img',src:'data:image/png;base64,AAAA',alt:'Inline'}]}};
 f.placement.onSendState(state);const card=f.cards.children.at(-1),body=card.children[1],rich=body.children[1];
 assert.equal(rich.className,'gm-sent-rich-content');assert.equal(rich.children[0].tag,'strong');assert.equal(rich.children[1].getAttribute('src'),'data:image/png;base64,AAAA');
 f.placement.onSendState({...state,state:'sent',messageId:'rich-reply'});f.tagListener.msgAdded(sentReplyFixture(f,4,'rich-reply'));f.loaded();
 assert.equal(body.children[1],rich);assert.equal(rich.removed,undefined);
 const button=card.children.find(n=>n.className==='gm-sent-view-controls').children[0];button.emit('click');button.emit('click');assert.equal(body.hidden,false);assert.equal(body.children[1],rich);f.reader.close();
});

test('rich sent links open externally without navigating the privileged card',async()=>{
 const f=await permanentSendFixture(),opened=[];
 f.scope.Services={io:{newURI:href=>({spec:href})}};f.scope.Cc={'@mozilla.org/uriloader/external-protocol-service;1':{getService:()=>({loadURI:uri=>opened.push(uri.spec)})}};
 const state={...f.state,id:{},richBody:{tag:'div',children:[{tag:'a',href:'https://example.org/',children:[{text:'Link'}]}]}};f.placement.onSendState(state);
 const link=f.cards.children.at(-1).children[1].children[1].children[0];let prevented=false;
 link.emit('click',{preventDefault(){prevented=true},stopPropagation(){}});assert.equal(prevented,true);assert.deepEqual(opened,['https://example.org/']);f.reader.close();
});

async function attachmentSendFixture(attachments){
 const f=await permanentSendFixture({attachments:['same.pdf','same.pdf']});
 const region=f.card.children.find(n=>n.className==='gm-sent-attachments');
 assert.equal(region.children.length,2);for(const row of region.children)assert.equal(row.children[1].disabled,true);
 f.placement.onSendState({...f.state,state:'sent',messageId:'reply'});f.tagListener.msgAdded(sentReplyFixture(f));
 const frame=f.browsers.at(-1);frame.contentWindow.currentAttachments=attachments;frame.contentWindow.gMessageListeners=[];
 f.win.top={browsingContext:{id:'main'}};f.loaded();return {...f,region,frame};
}
test('permanent sent attachments open and save native saved parts, including duplicate filenames',async()=>{
 const calls=[],attachments=[0,1].map(index=>({name:'same.pdf',hasFile:true,isAllowedURL:true,open(context){calls.push(['open',index,context])},save(context){calls.push(['save',index,context])}}));
 const f=await attachmentSendFixture(attachments),rows=f.region.children;
 assert.equal(rows[0].children[0].textContent,'same.pdf');assert.equal(rows[1].children[1].disabled,false);
 rows[1].children[1].emit('click');await Promise.resolve();rows[0].children[2].emit('click');await Promise.resolve();
 assert.deepEqual(calls,[['open',1,f.win.top.browsingContext],['save',0,f.win.top.browsingContext]]);assert.equal(f.snapshot.hidden,false);
 const saved=f.card.children.find(n=>n.className==='gm-sent-view-controls').children[0];saved.emit('click');assert.equal(f.region.hidden,false,'tiles remain available in saved view');saved.emit('click');
 assert.equal(f.frame.contentWindow.gMessageListeners.length,1);f.frame.contentWindow.gMessageListeners[0].onStartHeaders();f.frame.contentWindow.gMessageListeners[0].onEndHeaders();f.reader.close();assert.equal(f.frame.contentWindow.gMessageListeners.length,0);
 rows[0].children[1].emit('click');assert.equal(calls.length,2,'detached controls cannot open attachments after closing');
});
test('unavailable or unsafe attachments remain disabled and filenames are rendered literally',async()=>{
 let calls=0;const attachments=[{name:'<img src=x onerror=bad()>',hasFile:false,isAllowedURL:true},{name:'unsafe',hasFile:true,isAllowedURL:false}].map(a=>({...a,open(){calls++},save(){calls++}}));
 const f=await attachmentSendFixture(attachments);assert.equal(f.region.children[0].children[0].textContent,attachments[0].name);
 for(const row of f.region.children){assert.equal(row.children[1].disabled,true);assert.equal(row.children[2].disabled,true);row.children[1].emit('click');}
 assert.equal(calls,0);f.reader.close();
});
test('attachment errors allow retry, concurrent actions are blocked, and save cancellation is quiet',async()=>{
 let reject,opens=0,saves=0;const attachment={name:'file.pdf',hasFile:true,isAllowedURL:true,open(){opens++;return new Promise((resolve,no)=>{reject=no})},save(){saves++;return null}};
 const f=await attachmentSendFixture([attachment]),row=f.region.children[0],open=row.children[1],save=row.children[2],status=row.children[3];
 open.emit('click');open.emit('click');save.emit('click');assert.equal(opens,1);assert.equal(saves,0);assert.equal(save.disabled,true);
 reject(Error('failed'));await new Promise(resolve=>setImmediate(resolve));assert.match(status.textContent,/Could not open/);assert.equal(open.disabled,false);
 save.emit('click');await Promise.resolve();assert.equal(saves,1);assert.equal(status.textContent,'');assert.equal(save.disabled,false);f.reader.close();
});
test('late attachment parsing refreshes controls and invalidates old attachment rows',async()=>{
 let calls=0;const first={name:'old.pdf',hasFile:true,isAllowedURL:true,open(){calls++},save(){}};
 const f=await attachmentSendFixture([first]),old=f.region.children[0].children[1];
 const replacement={...first,name:'new.pdf'};f.frame.contentWindow.currentAttachments=[replacement];f.frame.contentWindow.gMessageListeners[0].onEndAttachments();
 assert.equal(f.region.children[0].children[0].textContent,'new.pdf');old.emit('click');assert.equal(calls,0);
 f.region.children[0].children[1].emit('click');await Promise.resolve();assert.equal(calls,1);
 f.frame.contentWindow.currentAttachments=[];f.frame.contentWindow.gMessageListeners[0].onEndAttachments();assert.equal(f.region.hidden,true);f.reader.close();
});

test('native messages and saved sent views use the same attachment tiles instead of the native strip',async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);const frame=f.browsers[0];
 frame.contentWindow.currentAttachments=[{name:'document.pdf',hasFile:true,isAllowedURL:true,open(){},save(){}}];frame.contentWindow.gMessageListeners=[];f.loaded();
 const region=f.cards.children[0].children.find(n=>n.className==='gm-sent-attachments');assert.equal(region.hidden,false);assert.equal(region.children[0].getAttribute('data-kind'),'pdf');
 assert.equal(region.children[0].children.at(-1).className,'gm-sent-attachment-preview');
 const style=frame.contentDocument.documentElement.children.find(n=>n.tag==='style');assert.match(style.textContent,/#attachmentView, #attachment-splitter \{ display:none/);f.reader.close();assert.equal(frame.contentWindow.gMessageListeners.length,0);
});
test('late thumbnail completion cannot replace content in a closed conversation',async()=>{
 let resolve;const f=await permanentSendFixture();f.scope.attachmentThumbnail=()=>new Promise(done=>{resolve=done});
 f.placement.onSendState({...f.state,state:'sent',messageId:'reply'});f.tagListener.msgAdded(sentReplyFixture(f));const frame=f.browsers.at(-1);
 frame.contentWindow.currentAttachments=[{name:'photo.gif',hasFile:true,isAllowedURL:true,open(){},save(){}}];f.loaded();
 await Promise.resolve();const region=f.card.children.find(n=>n.className==='gm-sent-attachments'),preview=region.children[0].children.at(-1);
 f.reader.close();resolve('data:image/png;base64,AAAA');await new Promise(done=>setImmediate(done));assert.equal(preview.children[0].tag,'img');assert.match(preview.children[0].getAttribute('src'),/^moz-icon:/);
});

test('conversation date includes the full year outside the current year in each locale',()=>{
 const f=context(),now=new Date(2026,10,16,12);
 for(const locale of ['en-US','it-IT']){
  assert.match(f.conversationDateText(new Date(2024,10,20,12,53),locale,now),/2024/);
  assert.doesNotMatch(f.conversationDateText(new Date(2026,10,20,12,53),locale,now),/2026/);
  assert.match(f.conversationDateText(new Date(2027,0,1,12),locale,now),/2027/);
 }
});
test('opened old message visibly shows its year in the conversation header',async()=>{
 const f=readerFixture();f.anchor.dateInSeconds=new Date(2024,10,20,12,53).getTime()/1000;
 await f.reader.open(f.anchor);const time=f.cards.children[0].children[0].children[1].children[0];assert.match(time.textContent,/2024/);assert.match(time.dateTime,/2024/);f.reader.close();
});

test('attachment group shows a count and Save all targets only this message’s current native parts',async()=>{
 const f=await attachmentSendFixture([{name:'a.docx',hasFile:true,isAllowedURL:true,open(){},save(){}},{name:'b.xlsx',hasFile:true,isAllowedURL:false,open(){},save(){}}]);
 const calls=[];f.frame.contentWindow.HandleMultipleAttachments=(parts,action)=>calls.push({parts,action});f.frame.contentWindow.gMessageListeners[0].onEndAttachments();
 const heading=f.card.children.find(n=>n.className==='gm-attachment-heading');assert.equal(heading.children[0].textContent,'2 attachments');
 const save=heading.children[1];assert.equal(save.getAttribute('aria-label'),'Save all attachments');save.emit('click');assert.equal(calls.length,1);assert.equal(calls[0].action,'save');assert.equal(calls[0].parts.length,1);assert.equal(calls[0].parts[0].name,'a.docx');
 assert.equal(f.region.children[0].getAttribute('data-filetype'),'word');assert.equal(f.region.children[1].getAttribute('data-filetype'),'sheet');
 f.reader.close();save.emit('click');assert.equal(calls.length,1);
});

test('conversation label refresh is linear and retains unchanged chips while reflecting live label changes',async()=>{
  const f=readerFixture({tagged:true});
  const headers=[f.anchor,...Array.from({length:39},(_,index)=>f.prepare(message(index+2,`reply-${index}`)))];
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:headers.length,getChildHdrAt:index=>headers[index]})};
  let reads=0,definitions=0;
  const assigned=f.scope.assignedTags,getTags=f.scope.MailServices.tags.getAllTags;
  f.scope.assignedTags=(...args)=>{reads++;return assigned(...args)};
  f.scope.MailServices.tags.getAllTags=()=>{definitions++;return getTags()};
  await f.reader.open(f.anchor);
  const titleTags=f.conversation.children.find(node=>node.tag==='h1').children[0];
  function findTags(node){if(node.className==='tags')return node;for(const child of node.children || []){const found=findTags(child);if(found)return found}}
  const firstTags=findTags(f.cards.children[0]),chip=firstTags.children[0],cards=f.cards.children.slice();
  assert.ok(chip,'a label unique to one message stays on that message');
  reads=0;definitions=0;f.reader.refresh();
  assert.equal(reads,headers.length,'each message assignment is read once, not once per card');
  assert.equal(definitions,1,'tag definitions are read once per refresh');
  assert.equal(firstTags.children[0],chip,'unchanged message chips retain their DOM and handlers');
  assert.equal(f.removals.length,0,'rendering never writes label assignments');
  for(const header of headers)header.tagged=true;
  f.tagListener.msgPropertyChanged(f.anchor,'keywords');
  assert.equal(firstTags.children.length,0,'a newly common label moves out of individual cards');
  assert.equal(titleTags.children.length,1,'the shared label is shown in the conversation title');
  const commonChip=titleTags.children[0];
  f.reader.refresh();assert.equal(titleTags.children[0],commonChip,'unchanged title chips are retained');
  getTags()[0].tag='Renamed Work';f.reader.refresh();
  assert.equal(titleTags.children[0].children[0].textContent,'Renamed Work','definition changes refresh visible chips');
  headers.at(-1).tagged=false;f.reader.refresh();
  assert.equal(titleTags.children.length,0,'a label removed from one message stops being common');
  assert.equal(firstTags.children.length,1,'remaining assignments stay visible on individual cards');
  assert.equal(f.cards.children.length,cards.length);
  assert.ok(cards.every((card,index)=>f.cards.children[index]===card),'label refresh does not rebuild message cards');
  assert.equal(f.removals.length,0,'no existing assignments are modified');
  f.reader.close();
});

test('external-mail warning prefixes do not hide replies while changed subjects stay separate',()=>{
 const scope=context(),root=message(1,'root'),reply=message(2,'reply'),different=message(3,'different');
 root.mime2DecodedSubject='CUSO Winter School on Sustainable Computing, Champéry, January 2027';
 reply.mime2DecodedSubject='Re: [!] '+root.mime2DecodedSubject;
 different.mime2DecodedSubject='Re: [!] ok final?';
 const result=scope.independentMessages([root,reply,different],root);
 assert.ok(result.includes(reply));
 assert.ok(!result.includes(different));
 const reverse=scope.independentMessages([root,reply,different],reply);
 assert.ok(reverse.includes(root),'opening the warning-prefixed reply retains its original conversation');
});

test('conversation rows list people from the resolved conversation, including your own replies from Sent',async()=>{
  const scope=context();vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8'),scope);
  const people={inbox:{name:'Sonia Ben Mokhtar',email:'sonia@example.org'},sent:{name:'Valerio',email:'me@example.org'},later:{name:'Mathis Morais',email:'mathis@example.org'}};
  const anchor={...message(1,'root','inbox',1),isRead:true,author:'inbox',mime2DecodedAuthor:'inbox'};
  const mine={...message(2,'mine','sent',2),isRead:true,author:'sent',mime2DecodedAuthor:'sent'};
  const reply={...message(3,'reply','inbox',3),isRead:false,author:'later',mime2DecodedAuthor:'later'};
  let resolveJob;const cache=scope.createConversationCountCache(()=>({promise:new Promise(resolve=>resolveJob=resolve)}),()=>{},()=>0);
  assert.equal(cache.get(anchor),undefined);assert.equal(cache.messages(anchor),undefined,'nothing until resolved');
  resolveJob({messages:[anchor,mine,reply]});await new Promise(setImmediate);
  assert.equal(cache.get(anchor),3);assert.equal(cache.messages(anchor).length,3);
  const summary=scope.gmailConversationParticipants(cache.messages(anchor),{parser:{parseDecodedHeader:value=>[people[value]]},isMe:email=>email==='me@example.org',meLabel:'me'});
  assert.deepEqual(JSON.parse(JSON.stringify(summary.items.map(item=>[item.label,item.unread]))),[['Sonia',false],['me',false],['Mathis',true]]);
  reply.isRead=true;
  const again=scope.gmailConversationParticipants(cache.messages(anchor),{parser:{parseDecodedHeader:value=>[people[value]]},isMe:email=>email==='me@example.org'});
  assert.equal(again.items.some(item=>item.unread),false,'read state is live, not cached');
  cache.close();
});

test('large conversation enrichment uses linear key lookups and preserves existing viewers',async(t)=>{
  const f=readerFixture();let lookup,conversation,keyCalls=0;
  const key=f.scope.independentMessageKey;
  f.scope.independentMessageKey=header=>{keyCalls++;return key(header)};
  const messages=Array.from({length:200},(_,i)=>i===0?f.anchor:f.prepare(message(i+1,'large-'+i)));
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:messages.length,getChildHdrAt:i=>messages[i]})};
  f.scope.Services.prefs.getBoolPref=()=>true;
  f.scope.ChromeUtils.importESModule=()=>({UIFontSize:{},Gloda:{getMessageCollectionForHeader(_header,listener){lookup=listener;return {}}}});
  const opening=f.reader.open(f.anchor);f.loaded();
  const original=f.cards.children[0],viewer=f.browsers[0];
  lookup.onQueryCompleted({items:[{conversation:{getMessagesCollection(listener){conversation=listener;return {}}}}]});
  keyCalls=0;
  const incoming=[...messages,f.prepare(message(201,'new-indexed-reply'))];
  conversation.onQueryCompleted({items:incoming.map(folderMessage=>({folderMessage}))});
  await opening;
  t.diagnostic(`${messages.length} existing messages plus one reply: ${keyCalls} key lookups`);
  assert.ok(keyCalls<messages.length*20,`expected linear key work, observed ${keyCalls} lookups`);
  assert.equal(f.cards.children[0],original);assert.equal(f.browsers[0],viewer);
  f.reader.close();
});

test('native message loading reuses a cloneable view only when it contains the target message',()=>{
 const scope=context(),header=message(1,'target'),calls=[];
 header.folder.getUriForMsg=()=> 'mailbox://inbox/1';
 let index=0;
 const wrapper={clone(){assert.fail('about:message owns cloning, not the Inbox')},dbView:{findIndexOfMsgHdr(target,expand){assert.equal(target,header);assert.equal(expand,false);return index}}};
 const frame={displayMessage(...args){calls.push(args)}};
 scope.independentDisplayMessage(frame,{gViewWrapper:wrapper},header);
 assert.deepEqual(calls.pop(),['mailbox://inbox/1',wrapper]);
 for(index of [-1,0xffffffff,undefined]){
  scope.independentDisplayMessage(frame,{gViewWrapper:wrapper},header);
  assert.deepEqual(calls.pop(),['mailbox://inbox/1'],'unlisted messages use the native standalone fallback');
 }
 wrapper.dbView.findIndexOfMsgHdr=()=>{throw new Error('view closing')};
 scope.independentDisplayMessage(frame,{gViewWrapper:wrapper},header);assert.equal(calls.pop().length,1);
 scope.independentDisplayMessage(frame,{},header);assert.equal(calls.pop().length,1);
});

test('opening a conversation supplies its existing native view to the embedded message loader',async()=>{
 const f=readerFixture();let supplied;
 f.win.gViewWrapper={clone(){},dbView:{findIndexOfMsgHdr:()=>0}};
 await f.reader.open(f.anchor);
 f.browsers[0].contentWindow.displayMessage=(_uri,wrapper)=>supplied=wrapper;
 f.loaded();assert.equal(supplied,f.win.gViewWrapper);f.reader.close();
});

test('body stays reserved until native styles and its first measured height are ready',async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);
 const frame=f.browsers[0],body=f.cards.children[0].children[1];
 assert.equal(body.getAttribute('data-gm-loading'),'');assert.equal(body.getAttribute('aria-busy'),'true');assert.equal(frame.style.blockSize,'12em');
 frame.emit('load',{target:frame.contentDocument});frame.emit('MsgLoaded');
 assert.ok(frame.contentDocument.documentElement.children.some(node=>node.tag==='style'),'native envelope styling is installed before reveal');
 assert.equal(body.getAttribute('aria-busy'),'true','MsgLoaded alone must not reveal the unmeasured body');
 f.flush();assert.equal(frame.style.blockSize,'1316px');assert.equal(body.getAttribute('data-gm-loading'),undefined);assert.equal(body.getAttribute('aria-busy'),undefined);
 f.reader.print();assert.deepEqual(f.commands.at(-1),['cmd_print','mailbox://inbox/1']);f.reader.close();
});

test('loading reservation is removed when the native message fails or sizing support is unavailable',async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);const frame=f.browsers[0],body=f.cards.children[0].children[1];
 frame.contentWindow.displayMessage=()=>{throw new Error('unavailable message')};frame.emit('load',{target:frame.contentDocument});
 assert.equal(frame.removed,true);assert.equal(body.getAttribute('aria-busy'),undefined);assert.equal(body.getAttribute('data-gm-loading'),undefined);
 assert.equal(body.children[0].hidden,false,'native failure remains actionable instead of leaving a permanent loading placeholder');f.reader.close();
 const fallback=readerFixture();fallback.win.ResizeObserver=null;await fallback.reader.open(fallback.anchor);fallback.loaded();
 assert.equal(fallback.cards.children[0].children[1].getAttribute('aria-busy'),undefined);fallback.reader.close();
});

test('inserting indexed history above a visible message preserves its viewport position',async()=>{
 const f=readerFixture();let lookup,conversation;
 f.scope.Services.prefs.getBoolPref=()=>true;
 f.scope.ChromeUtils.importESModule=()=>({UIFontSize:{},Gloda:{getMessageCollectionForHeader(_header,listener){lookup=listener;return {}}}});
 const opening=f.reader.open(f.anchor);f.loaded();
 const card=f.cards.children[0],host=f.layout.children[0];host.scrollTop=20;
 host.getBoundingClientRect=()=>({top:0,bottom:500});
 card.getBoundingClientRect=()=>({top:f.cards.children.indexOf(card)*40-host.scrollTop,bottom:f.cards.children.indexOf(card)*40-host.scrollTop+100});
 lookup.onQueryCompleted({items:[{conversation:{getMessagesCollection(listener){conversation=listener;return {}}}}]});
 const older=f.prepare(message(9,'older','sent',0));
 conversation.onQueryCompleted({items:[{folderMessage:older},{folderMessage:f.anchor}]});await opening;
 assert.equal(host.scrollTop,60);assert.equal(f.cards.children[1],card);f.reader.close();
});

test('label metadata updates above the current message compensate scroll without rebuilding the viewer',async()=>{
 const f=readerFixture();await f.reader.open(f.anchor);f.loaded();
 const host=f.layout.children[0],card=f.cards.children[0],viewer=f.browsers[0],title=f.conversation.children.find(node=>node.tag==='h1');
 host.scrollTop=100;host.getBoundingClientRect=()=>({top:0,bottom:500});
 card.getBoundingClientRect=()=>({top:100+title.children[0].children.length*30-host.scrollTop,bottom:400+title.children[0].children.length*30-host.scrollTop});
 f.anchor.tagged=true;f.tagListener.msgPropertyChanged(f.anchor,'keywords');
 assert.equal(host.scrollTop,130);assert.equal(f.browsers[0],viewer);assert.notEqual(viewer.removed,true);f.reader.close();
});


test('priority body queue waits for sizing, skips offscreen bodies and cancels stale work',()=>{
 const scope=context(),frames=new Map(),started=[],done=[],observed=new Set();let serial=0,notify,disconnected=false;
 const win={requestAnimationFrame(fn){frames.set(++serial,fn);return serial},cancelAnimationFrame:id=>frames.delete(id),
   IntersectionObserver:class{constructor(fn,options){notify=fn;assert.equal(options.root,host);}observe(card){observed.add(card)}unobserve(card){observed.delete(card)}disconnect(){disconnected=true}}};
 const host={},first={},second={},third={};
 const queue=scope.createReaderBodyQueue(win,host),flush=()=>{const callbacks=[...frames.values()];frames.clear();for(const fn of callbacks)fn()};
 for(const card of [first,second,third])queue.add(card,finish=>{started.push(card);done.push(finish)});
 queue.prioritize(third);assert.deepEqual(started,[third],'target bypasses chronological order and visibility');
 notify([{target:first,isIntersecting:false},{target:second,isIntersecting:true}]);flush();
 assert.deepEqual(started,[third],'other visible bodies wait for the target to finish styling and sizing');
 done[0]();flush();assert.deepEqual(started,[third,second]);
 done[1]();flush();assert.equal(started.length,2,'offscreen expanded history remains unloaded');
 notify([{target:first,isIntersecting:true}]);flush();assert.deepEqual(started,[third,second,first]);
 done[2]();queue.close();flush();assert.equal(disconnected,true);assert.equal(frames.size,0);
});

test('leaving during priority loading cancels queued viewers and failures release the next body',async()=>{
 const f=readerFixture(),reply=f.prepare(message(2,'reply','sent',2));f.anchor.isRead=false;
 f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:2,getChildHdrAt:i=>[f.anchor,reply][i]})};
 await f.reader.open(f.anchor);assert.equal(f.browsers.length,1);
 f.browsers[0].contentWindow.displayMessage=()=>{throw Error('unavailable')};
 f.browsers[0].emit('load',{target:f.browsers[0].contentDocument});f.flush();
 assert.equal(f.browsers.length,2,'native load failure does not strand other visible replies');
 f.reader.hide();f.flush();assert.ok(f.browsers.every(browser=>browser.removed));assert.equal(f.timers.size,0);f.reader.close();
});


test('explicitly selected message wins over unread replies and leaving cancels unopened bodies',async()=>{
 const f=readerFixture(),middle=f.prepare(message(2,'middle','sent',2)),latest=f.prepare(message(3,'latest','sent',3));
 middle.isRead=false;latest.isRead=false;
 f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:3,getChildHdrAt:i=>[f.anchor,middle,latest][i]})};
 await f.reader.open(f.anchor,{focusMessage:true});
 assert.equal(f.browsers.length,1);assert.ok(f.cards.children[0].children[1].children.includes(f.browsers[0]));
 f.loaded(f.browsers[0]);assert.equal(f.browsers.length,1,'secondary start waits for a separate animation frame');
 f.reader.hide();f.flush();assert.equal(f.browsers.length,1,'leaving cancels secondary creation');assert.equal(f.timers.size,0);f.reader.close();
});


test('opening metadata pause ends only after the priority body is styled and sized, or when leaving',async()=>{
 const f=readerFixture();let starts=0,ends=0;
 f.scope.beginMessageOpening=()=>{starts++;return ()=>ends++};
 await f.reader.open(f.anchor);assert.equal(starts,1);assert.equal(ends,0);
 const frame=f.browsers[0];frame.emit('load',{target:frame.contentDocument});frame.emit('MsgLoaded');
 assert.equal(ends,0,'native load alone does not release background processing before layout');
 f.flush();assert.equal(ends,1);f.reader.hide();assert.equal(ends,1);
 await f.reader.open(f.anchor);assert.equal(starts,2);f.reader.hide();assert.equal(ends,2);f.reader.close();
});


test('warm reopening reuses the attached native viewer and reading position without loading again',async()=>{
 const f=readerFixture();f.anchor.isRead=true;f.anchor.messageSize=2000;
 await f.reader.open(f.anchor);f.loaded();const browser=f.browsers[0],card=f.cards.children[0],host=f.layout.children[0];
 let stopped=0;browser.contentWindow.ClearPendingReadTimer=()=>stopped++;
 host.scrollTop=350;f.reader.hide(false);f.reader.hide(false);assert.equal(stopped,1);assert.equal(host.hidden,true);
 assert.equal(f.reader.getMessages().length,0,'cached headers must not become a label target from the inbox');
 const expire=[...f.timers.values()].at(-1);
 await f.reader.open(f.anchor);assert.equal(f.browsers.length,1);assert.equal(f.loads.length,1);assert.equal(f.cards.children[0],card);
 assert.equal(browser.removed,undefined);assert.equal(host.scrollTop,350);assert.equal(host.hidden,false);
 expire();assert.equal(browser.removed,undefined,'cancelled old expiry cannot remove a reused viewer');
 f.reader.hide(false);expire();assert.equal(browser.removed,undefined,'old expiry also cannot evict the next warm period');
 [...f.timers.values()].at(-1)();assert.equal(browser.removed,true,'the bounded retention expires');
 await f.reader.open(f.anchor);assert.equal(f.browsers.length,2);f.reader.close();assert.equal(f.pressureObservers.size,0);assert.equal(f.timers.size,0);
});

test('warm cache is evicted by mailbox notifications, folder changes and memory pressure',async()=>{
 for(const invalidate of [f=>f.tagListener.msgAdded(message(77,'new')),f=>f.tagListener.msgsDeleted([f.anchor]),
   f=>f.tagListener.msgPropertyChanged(f.anchor,'keywords'),f=>f.windowEvents.get('folderURIChanged')(),
   f=>{for(const observer of [...f.pressureObservers])observer.observe()}]){
   const f=readerFixture();f.anchor.isRead=true;await f.reader.open(f.anchor);f.loaded();const old=f.browsers[0];
   f.reader.hide(false);invalidate(f);assert.equal(old.removed,true);assert.equal(f.timers.size,0);
   await f.reader.open(f.anchor);assert.equal(f.browsers.length,2);f.reader.close();
 }
});

test('different conversation, changed metadata and explicit-message navigation bypass the warm view',async()=>{
 for(const change of ['different','metadata','focus']){
   const f=readerFixture();f.anchor.isRead=true;await f.reader.open(f.anchor);f.loaded();f.reader.hide(false);
   let target=f.anchor,options={};
   if(change==='different')target=f.prepare(message(3,'different'));
   if(change==='metadata')f.anchor.messageSize=999;
   if(change==='focus')options={focusMessage:true};
   await f.reader.open(target,options);assert.equal(f.browsers[0].removed,true);assert.equal(f.browsers.length,2);f.reader.close();
 }
});

test('unread, still-loading and oversized conversations keep the normal deferred disposal path',async()=>{
 for(const condition of ['unread','loading','large','many']){
   const f=readerFixture();f.anchor.isRead=condition!=='unread';f.anchor.messageSize=condition==='large'?3*1024*1024:100;
   if(condition==='many'){
     const messages=[f.anchor,...Array.from({length:20},(_,i)=>f.prepare(message(i+2,'old'+i)))];
     f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:messages.length,getChildHdrAt:i=>messages[i]})};
   }
   await f.reader.open(f.anchor);if(condition!=='loading')f.loaded();
   f.reader.hide(false);f.flush();for(const fn of [...f.timers.values()])fn();
   assert.ok(f.browsers.every(browser=>browser.removed));assert.equal(f.cards.children.length,0);f.reader.close();
 }
});


test('four loaded viewers exceed the warm-cache budget and still dispose normally',async()=>{
 const f=readerFixture(),messages=[f.anchor,...Array.from({length:3},(_,i)=>f.prepare(message(i+2,'reply'+i)))];
 for(const header of messages)header.isRead=true;
 f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:4,getChildHdrAt:i=>messages[i]})};
 await f.reader.open(f.anchor);f.loaded();
 for(const card of f.cards.children.slice(0,3)){card.children[0].children[0].emit('click');f.loaded();}
 assert.equal(f.browsers.length,4);f.reader.hide(false);f.flush();[...f.timers.values()].at(-1)();
 assert.ok(f.browsers.every(browser=>browser.removed));f.reader.close();
});

test('count invalidation reports only related row anchors for a newly arrived reply',async()=>{
 const scope=context(),a=message(1,'a'),b=message(2,'b'),reply=message(3,'reply');
 const cache=scope.createConversationCountCache(header=>({promise:Promise.resolve({messages:[header]})}),()=>{});
 cache.get(a);cache.get(b);await new Promise(setImmediate);
 reply.numReferences=1;reply.getStringReference=()=>'<a>';
 const affected=cache.invalidateMessages([reply]);assert.equal(affected.length,1);assert.equal(affected[0],a);
 assert.equal(cache.messages(a),undefined);assert.equal(cache.messages(b)[0],b,'unrelated conversation data stays usable');cache.close();
});

 test('compact message headers disclose addresses safely and keep actions outside the folding button',async()=>{
  const f=readerFixture();f.scope.MailServices.headerParser.parseDecodedHeader=value=>[{name:value,email:value.includes('@')?value:''}];f.anchor.dateInSeconds=new Date(1970,0,15,12).getTime()/1000;f.anchor.mime2DecodedRecipients='recipient@example.org';f.anchor.ccList='copy@example.org';
  await f.reader.open(f.anchor);f.loaded();
  const card=f.cards.children[0],header=card.children[0],details=header.children[2];
  assert.equal(details.className,'recipient-details');assert.match(details.children[0].children[0].textContent,/recipient@example.org/);
  details.open=true;details.emit('toggle');assert.equal(details.children[0].getAttribute('aria-expanded'),'true');
  const fields=details.children[1].children;assert.ok(fields.some(node=>node.textContent==='copy@example.org'));
  assert.ok(fields.some(node=>/1970/.test(node.textContent)),'full year is available in details');
  assert.notEqual(card.getAttribute('data-expanded'),undefined);
  const actions=header.children[1].children.find(node=>node.className==='message-header-actions');
  assert.equal(actions.children.length,3);assert.ok(actions.children.every(node=>!node.disabled));
  const reply=actions.children[1];f.scope.inlineReplyEnabled=false;reply.emit('click',{preventDefault(){},stopImmediatePropagation(){}});
  assert.equal(f.commands.at(-1)[1],'mailbox://inbox/1');
  const opened=[];f.browsers[0].messageMenu.openPopupAtScreen=(...args)=>opened.push(args);
  actions.children[2].getBoundingClientRect=()=>({left:100,bottom:60});actions.children[2].emit('click',{stopPropagation(){}});assert.deepEqual(opened,[[100,60,false]]);
  f.reader.hide();assert.equal(details.open,false);f.reader.close();
 });

 test('plain-text classification rejects HTML alternatives, attachments, cryptography and flowed text',()=>{
 const scope=context(),plain=body=>({contentType:'message/rfc822',parts:[{contentType:'text/plain',body}]});
 assert.equal(scope.independentPlainBody(plain('Hello <script>literal</script>')),'Hello <script>literal</script>');
 for(const value of [
  {contentType:'message/rfc822',parts:[{contentType:'multipart/alternative',parts:[{contentType:'text/plain',body:'hi'},{contentType:'text/html',body:'<b>hi</b>'}]}]},
  {...plain('hi'),allAttachments:[{}]}, {...plain('hi'),isEncrypted:true},
  plain('-----BEGIN PGP SIGNED MESSAGE-----'),
  {contentType:'message/rfc822',parts:[{contentType:'text/plain',headers:{'content-type':['text/plain; format=flowed']},body:'hi'}]},
  plain('x'.repeat(262145))])assert.equal(scope.independentPlainBody(value),null);
 });
test('small saved messages use the native reader by default without a MIME probe',async()=>{
 const f=readerFixture();f.anchor.messageSize=200;
 f.scope.Services.prefs.getBoolPref=(_,fallback)=>fallback;
 assert.equal(await f.scope.loadIndependentPlainBody(f.anchor),null);
 await f.reader.open(f.anchor);
 assert.equal(f.browsers.length,1);
 f.reader.close();
});
 function directPlainFixture(){
  const f=readerFixture(),original=f.scope.ChromeUtils.importESModule;f.anchor.messageSize=200;f.scope.Services.prefs.getBoolPref=key=>key==='extensions.thunder-g.experimentalPlainText';let callback;
  f.scope.ChromeUtils.importESModule=uri=>uri.includes('gloda/MimeMessage')?{MsgHdrToMimeMessage(header,context,done,download,options){assert.equal(download,false);assert.equal(options.examineEncryptedParts,false);callback=done;}}:original(uri);
  f.deliver=value=>callback(f.anchor,value);return f;
 }
 test('eligible plain text creates no browser, preserves literal text, zooms and lazily upgrades for native actions',async()=>{
  const f=directPlainFixture();await f.reader.open(f.anchor);assert.equal(f.browsers.length,0);
  f.deliver({contentType:'message/rfc822',parts:[{contentType:'text/plain',body:'Hello <img src=x> https://example.org/path.'}]});await Promise.resolve();
  const body=f.cards.children[0].children[1],plain=body.children[0];assert.equal(plain.tag,'pre');
  assert.equal(plain.children.map(n=>n.textContent).join(''),'Hello <img src=x> https://example.org/path.');
  assert.equal(plain.children.filter(n=>n.tag==='a').length,1);assert.equal(f.browsers.length,0);
  f.reader.zoom('increaseSize');assert.ok(Number(plain.style.zoom)>1);
  f.reader.print();assert.equal(f.browsers.length,1);f.loaded();f.reader.close();
 });
 test('HTML falls back to native and stale MIME results cannot resurrect a closed reader',async()=>{
  const f=directPlainFixture();await f.reader.open(f.anchor);f.deliver({contentType:'message/rfc822',parts:[{contentType:'text/html',body:'<b>Hello</b>'}]});await Promise.resolve();assert.equal(f.browsers.length,1);f.reader.close();
  const other=directPlainFixture();await other.reader.open(other.anchor);other.reader.close();other.deliver({contentType:'message/rfc822',parts:[{contentType:'text/plain',body:'late'}]});await Promise.resolve();assert.equal(other.browsers.length,0);assert.equal(other.cards.children.length,0);
 });

test('direct plain-text read timer honors delay and is cancelled when leaving',async()=>{
 const f=directPlainFixture();f.scope.Services.prefs.getBoolPref=key=>key!=='mailnews.database.global.indexer.enabled';f.scope.Services.prefs.getIntPref=()=>3;
 const scheduled=[];const setTimer=f.win.setTimeout;f.win.setTimeout=(fn,delay)=>{scheduled.push({fn,delay});return setTimer(fn,delay)};
 let reads=0;f.anchor.folder.markMessagesRead=(headers,value)=>{assert.equal(headers[0],f.anchor);assert.equal(value,true);reads++};
 await f.reader.open(f.anchor);f.deliver({contentType:'message/rfc822',parts:[{contentType:'text/plain',body:'Hello'}]});await Promise.resolve();
 const entry=scheduled.find(timer=>timer.delay===3000);assert.ok(entry);f.reader.hide();entry.fn();assert.equal(reads,0);f.reader.close();
});

function htmlMime(body){return {contentType:'message/rfc822',parts:[{contentType:'multipart/alternative',parts:[{contentType:'text/plain',body:'Hello'},{contentType:'text/html',body}]}]}}
function inertHtmlNode(tag,attrs={},children=[]){return {nodeType:1,localName:tag,namespaceURI:'http://www.w3.org/1999/xhtml',getAttribute:name=>attrs[name] ?? null,childNodes:children}}
const htmlText=value=>({nodeType:3,textContent:value});
test('simple HTML classification accepts semantic alternatives but leaves images, CSS and crypto native',()=>{
 const scope=context();assert.equal(scope.independentSimpleHtmlBody(htmlMime('<p>Hello <b>world</b></p>')),'<p>Hello <b>world</b></p>');
 for(const value of [htmlMime('<img src="cid:logo">'),htmlMime('<p style="color:red">Hi</p>'),htmlMime('<style>p{color:red}</style>'),htmlMime('<form>Hi</form>'),htmlMime('<svg>Hi</svg>'),{...htmlMime('<p>Hi</p>'),isEncrypted:true},{...htmlMime('<p>Hi</p>'),allAttachments:[{}]},{contentType:'message/rfc822',parts:[{contentType:'multipart/signed',parts:htmlMime('<p>Hi</p>').parts}]}])assert.equal(scope.independentSimpleHtmlBody(value),null);
 for(const value of ['javascript:alert(1)','data:text/html,test','file:///tmp/test','https://example.org/\npath','//example.org'])assert.equal(scope.independentSafeHtmlLink(value),null);
 assert.equal(scope.independentSafeHtmlLink('https://example.org/'),'https://example.org/');
});
test('HTML DOM is rebuilt without source CSS, IDs, handlers or unsafe links and has bounded depth',()=>{
 const f=readerFixture();f.scope.Ci.nsIParserUtils={SanitizerDropMedia:32,SanitizerDropForms:16,SanitizerDropNonCSSPresentation:8};
 f.doc.createDocumentFragment=()=>f.doc.createElement('fragment');let flags;
 const source=inertHtmlNode('p',{id:'spoof',style:'position:fixed',onclick:'attack()'},[inertHtmlNode('strong',{},[htmlText('Hi')]),inertHtmlNode('a',{href:'javascript:attack()'},[htmlText('unsafe')]),inertHtmlNode('a',{href:'https://example.org/'},[htmlText('safe')])]);
 const parser={parseFragment(_html,value){flags=value;return {childNodes:[source]}}};
 const fragment=f.scope.independentHtmlFragment(f.doc,'<p>Hi</p>',parser);assert.equal(flags,56);
 const p=fragment.children[0];assert.notEqual(p,source);for(const name of ['id','style','onclick'])assert.equal(p.getAttribute(name),undefined);
 assert.equal(p.children[0].tag,'strong');assert.equal(p.children[1].getAttribute('href'),undefined);assert.equal(p.children[2].getAttribute('href'),'https://example.org/');
 parser.parseFragment=()=>({childNodes:[inertHtmlNode('iframe')]});assert.throws(()=>f.scope.independentHtmlFragment(f.doc,'',parser),/Unsupported/);
 let deep=htmlText('nested');for(let i=0;i<42;i++)deep=inertHtmlNode('div',{},[deep]);parser.parseFragment=()=>({childNodes:[deep]});assert.throws(()=>f.scope.independentHtmlFragment(f.doc,'',parser),/limits/);f.reader.close();
});
test('simple HTML renders in an isolated shadow without creating a browser and parser failure falls back',async()=>{
 const f=directPlainFixture();f.scope.Services.prefs.getBoolPref=key=>['extensions.thunder-g.experimentalPlainText','extensions.thunder-g.experimentalSimpleHtml'].includes(key);
 f.scope.Ci.nsIParserUtils={SanitizerDropMedia:32,SanitizerDropForms:16,SanitizerDropNonCSSPresentation:8};
 f.doc.createDocumentFragment=()=>f.doc.createElement('fragment');
 f.scope.Cc={'@mozilla.org/parserutils;1':{getService:()=>({parseFragment:()=>({childNodes:[inertHtmlNode('p',{},[inertHtmlNode('strong',{},[htmlText('Hello')])])]})})}};
 await f.reader.open(f.anchor);f.deliver(htmlMime('<p><strong>Hello</strong></p>'));await Promise.resolve();
 assert.equal(f.browsers.length,0);const direct=f.cards.children[0].children[1].children[0];assert.equal(direct.className,'direct-html-body');assert.equal(direct.shadow.children[1].children[0].children[0].tag,'p');f.reader.close();
 const other=directPlainFixture();other.scope.Services.prefs.getBoolPref=()=>true;await other.reader.open(other.anchor);other.deliver(htmlMime('<p>Hi</p>'));await Promise.resolve();assert.equal(other.browsers.length,1);other.reader.close();
});

test('HTML display preferences retain the native viewer even for simple markup',async()=>{
 const f=directPlainFixture();f.scope.Services.prefs.getBoolPref=()=>true;f.scope.Services.prefs.getIntPref=key=>key==='mailnews.display.html_as'?1:0;
 await f.reader.open(f.anchor);f.deliver(htmlMime('<p>Hi</p>'));await Promise.resolve();assert.equal(f.browsers.length,1);f.reader.close();
});
function cssDeclarations(values){const entries=Object.entries(values);return {length:entries.length,item:i=>entries[i][0],getPropertyValue:key=>values[key] || ''}}
test('rich HTML admits style blocks but keeps media, active content and encrypted MIME native',()=>{
 const scope=context();const html='<style>.note{color:red}</style><p class="note" style="font-weight:bold">Hi</p>';
 assert.equal(scope.independentSimpleHtmlBody(htmlMime(html)),null);assert.equal(scope.independentSimpleHtmlBody(htmlMime(html),true),html);
 for(const text of ['<img src="https://example.org/pixel">','<div background="https://example.org/pixel">Hi</div>','<script>alert(1)</script>','<iframe></iframe>'])assert.equal(scope.independentSimpleHtmlBody(htmlMime(text),true),null);
});
test('email CSS only retains bounded, non-loading presentation declarations',()=>{
 const scope=context();const kept=scope.independentHtmlDeclarations(cssDeclarations({color:'#123456','font-size':'16px','background-color':'rgb(10, 20, 30)',position:'fixed','z-index':'99',background:'url(https://example.org/pixel)','font-family':'var(--secret)',width:'999999px',height:'calc(100vh + 1px)',padding:'2px','text-align':'center'}));
 assert.deepEqual(Array.from(kept,entry=>Array.from(entry)),[['color','#123456'],['font-size','16px'],['background-color','rgb(10, 20, 30)'],['padding','2px'],['text-align','center']]);
 for(const value of ['u\\72l(https://example.org)','image-set("https://example.org")','attr(data-value)','expression(alert(1))'])assert.equal(scope.independentHtmlDeclarations(cssDeclarations({color:value})).length,0);
});
test('stylesheet rules are rebuilt and cannot target the shadow host or import resources',()=>{
 const scope=context();let rules=[{type:1,selectorText:'body, .note',style:cssDeclarations({color:'red',position:'fixed'})},{type:4,conditionText:'screen and (max-width: 600px)',cssRules:[{type:1,selectorText:'td',style:cssDeclarations({padding:'4px'})}]}];
 const doc={defaultView:{CSSStyleSheet:class{replaceSync(){}get cssRules(){return rules}}}},source={querySelectorAll:()=>[{textContent:'.note{color:red}'}]};
 const result=scope.independentHtmlStylesheet(doc,source);assert.equal(result,'.gm-message-content, .note{color:red}@media screen and (max-width: 600px){td{padding:4px}}');
 for(const selector of [':host',':host-context(body)',':not(:host)', '::slotted(*)', ':has(*)']){rules=[{type:1,selectorText:selector,style:cssDeclarations({color:'red'})}];assert.throws(()=>scope.independentHtmlStylesheet(doc,source),/Unsupported/);}
 rules=[{type:3,href:'https://example.org/import.css'}];assert.throws(()=>scope.independentHtmlStylesheet(doc,source),/Unsupported/);
 rules=Array.from({length:201},()=>({type:1,selectorText:'p',style:cssDeclarations({color:'red'})}));assert.throws(()=>scope.independentHtmlStylesheet(doc,source),/Too many/);
});
test('rich HTML rebuild copies filtered inline formatting and keeps classes local',()=>{
 const f=readerFixture();f.scope.Ci.nsIParserUtils={SanitizerDropMedia:32,SanitizerDropForms:16,SanitizerAllowStyle:2};f.doc.createDocumentFragment=()=>f.doc.createElement('fragment');f.doc.defaultView={};
 const source=inertHtmlNode('p',{class:'note',id:'message-note',onclick:'attack()'},[htmlText('Hello')]);source.style=cssDeclarations({color:'red',position:'fixed'});
 const parser={parseFragment:(_html,flags)=>{assert.equal(flags,50);return {querySelectorAll:()=>[],childNodes:[source]}}};
 const fragment=f.scope.independentHtmlFragment(f.doc,'<p>Hello</p>',parser,true),p=fragment.children[1];assert.equal(p.getAttribute('class'),'note');assert.equal(p.getAttribute('id'),'message-note');assert.equal(p.getAttribute('onclick'),undefined);assert.equal(p.style.getPropertyValue('color'),'red');assert.equal(p.style.getPropertyValue('position'),'');f.reader.close();
});

test('direct HTML explicitly enables selection across the host and nested message shadow',()=>{
 assert.match(source,/\.direct-html-body \{[^}]*user-select:text/);
 assert.match(source,/:host\{[^}]*user-select:text/);
 assert.match(source,/\.gm-message-content,\.gm-message-content \*\{user-select:text!important\}/);
});

test('HTML reference formatting retains CSSOM border longhands used by external-mail banners',()=>{
 const scope=context();const values={'border-left-width':'5px','border-left-style':'solid','border-left-color':'darkred','padding-top':'4px','padding-right':'1px','padding-bottom':'4px','padding-left':'10px','background-color':'#fdf2f4'};
 assert.deepEqual(Array.from(scope.independentHtmlDeclarations(cssDeclarations(values)),entry=>Array.from(entry)),Object.entries(values));
});
test('HTML rebuild linkifies visible URLs and email addresses without swallowing punctuation',()=>{
 const f=readerFixture();f.scope.Ci.nsIParserUtils={};f.doc.createDocumentFragment=()=>f.doc.createElement('fragment');
 const parser={parseFragment:()=>({childNodes:[inertHtmlNode('p',{},[htmlText('Homepage: https://example.org/site, contact person@example.org.')])]})};
 const p=f.scope.independentHtmlFragment(f.doc,'reference',parser).children[0];const links=p.children.filter(node=>node.tag==='a');
 assert.deepEqual(links.map(node=>[node.textContent,node.getAttribute('href')]),[['https://example.org/site','https://example.org/site'],['person@example.org','mailto:person@example.org']]);
 assert.equal(p.children.at(-1).textContent,'.');f.reader.close();
});
test('HTML citation markers survive rebuilding for conservative history folding',()=>{
 const f=readerFixture();f.scope.Ci.nsIParserUtils={};f.doc.createDocumentFragment=()=>f.doc.createElement('fragment');
 const parser={parseFragment:()=>({childNodes:[inertHtmlNode('blockquote',{type:'cite'},[htmlText('Old reply')])]})};
 assert.equal(f.scope.independentHtmlFragment(f.doc,'reference',parser).children[0].getAttribute('type'),'cite');f.reader.close();
});
test('recipient summaries include carbon-copy recipients alongside the primary recipient',async()=>{
 const f=readerFixture();f.anchor.mime2DecodedRecipients='primary@example.org';f.anchor.ccList='copy@example.org';
 f.scope.MailServices.headerParser.parseDecodedHeader=value=>value.split(',').map(value=>({name:value.trim(),email:value.trim()}));
 await f.reader.open(f.anchor);const details=f.cards.children[0].children[0].children[2];
 assert.match(details.children[0].children[0].textContent,/primary@example.org, copy@example.org/);f.reader.close();
});
test('conversation timestamp preserves the exported sent time rather than rounding to delivery',()=>{
 const scope=context();const sent=new Date('2025-11-07T20:18:42Z');
 assert.match(scope.conversationDateText(sent,'en-GB'),/18/);
 assert.equal(sent.toISOString(),'2025-11-07T20:18:42.000Z');
});

test('recipient deduplication is case-insensitive and preserves one sender copy and all other recipients',()=>{
 const scope=context();const parser={parseDecodedHeader:()=>[{name:'Sender',email:'me@example.org'},{name:'Me again',email:'ME@example.org'},{name:'Other',email:'other@example.org'}]};
 const result=scope.independentUniqueAddresses('original To',parser);
 assert.deepEqual(Array.from(result,item=>item.email),['me@example.org','other@example.org']);
 assert.equal(scope.independentRecipientSummary('original To',parser),'Sender, Other');
});
test('envelope details distinguish declared signing domains and TLS header evidence without authentication claims',()=>{
 const scope=context();const result=scope.independentEnvelopeSummary({'return-path':['<prvs=123=me@example.org>'],'dkim-signature':['v=1; d=signer.example.org; s=selector','v=1; d=signer.example.org; s=other'],'received':['from relay by receiver with ESMTPS (version=TLS1_2)']});
 assert.equal(result.mailedBy,'example.org');assert.equal(result.signedBy,'signer.example.org');assert.equal(result.tls,true);
 assert.equal('verified' in result,false);
 assert.equal(scope.independentEnvelopeSummary({'received':['from relay with ESMTP'],'dkim-signature':['v=1; d=none']}).tls,false);
 assert.equal(scope.independentEnvelopeSummary().mailedBy,'');
});
test('details popup deduplicates actual address rows and renders envelope summaries as text',async()=>{
 const f=directPlainFixture();f.anchor.mime2DecodedRecipients='me@example.org, ME@example.org, other@example.org';
 f.scope.MailServices.headerParser.parseDecodedHeader=value=>value.split(',').map(email=>({name:email.trim(),email:email.trim()}));
 await f.reader.open(f.anchor);f.deliver({contentType:'message/rfc822',headers:{'return-path':['<me@example.org>'],'dkim-signature':['v=1; d=signer.example.org; s=test'],'received':['from relay with ESMTPS']},parts:[{contentType:'text/plain',body:'Hello'}]});await Promise.resolve();
 const details=f.cards.children[0].children[0].children[2];details.open=true;details.emit('toggle');
 const text=details.children[1].children.map(node=>node.textContent);
 assert.ok(text.includes('me@example.org,\nother@example.org'));assert.ok(text.includes('example.org'));assert.ok(text.includes('signer.example.org'));assert.ok(text.includes('TLS reported in delivery headers'));
 f.reader.close();
});

test('raw envelope parser unfolds signing headers, retains repeated delivery fields and ignores the body',()=>{
 const scope=context();const result=scope.independentRawEnvelope('Return-Path: <sender@example.org>\r\nDKIM-Signature: v=1;\r\n\td=signer.example.org; s=test\r\nReceived: from first with ESMTP\r\nReceived: from second\r\n with ESMTPS (version=TLS1_2)\r\n\r\nReturn-Path: <fake@body.example>');
 assert.equal(result.mailedBy,'example.org');assert.equal(result.signedBy,'signer.example.org');assert.equal(result.tls,true);
});
test('details use the header-only stream, coalesce requests and cache completed envelope data',async()=>{
 const scope=context();let listener,calls=0;
 scope.ChromeUtils={generateQI:()=>()=>{}};scope.MailServices={};
 scope.MailServices.messageServiceFromURI=()=>({streamHeaders(uri,value,_url,localOnly){calls++;assert.equal(uri,'mailbox://inbox/1');assert.equal(localOnly,false);listener=value;}});
 scope.Cc={'@mozilla.org/scriptableinputstream;1':{createInstance:()=>({init(input){this.input=input},read(){return this.input}})}};scope.Ci={nsIScriptableInputStream:{}};
 const header={folder:{getUriForMsg:()=> 'mailbox://inbox/1'}};
 const first=scope.loadIndependentEnvelope(header),second=scope.loadIndependentEnvelope(header);assert.equal(first,second);assert.equal(calls,1);
 const raw='Return-Path: <sender@example.org>\r\nDKIM-Signature: v=1; d=signer.example.org; s=test\r\nReceived: with ESMTPS\r\n\r\n';
 listener.onDataAvailable({},raw,0,raw.length);listener.onStopRequest({},0);
 const value=await first;assert.equal(value.mailedBy,'example.org');assert.equal(value.signedBy,'signer.example.org');assert.equal(value.tls,true);
 await scope.loadIndependentEnvelope(header);assert.equal(calls,1);
});
test('failed and oversized header streams are recoverable and do not become successful cache entries',async()=>{
 const scope=context();let listener,calls=0,canceled=false;
 scope.ChromeUtils={generateQI:()=>()=>{}};scope.MailServices={};
 scope.MailServices.messageServiceFromURI=()=>({streamHeaders(_uri,value){calls++;listener=value;}});
 const header={folder:{getUriForMsg:()=> 'mailbox://inbox/1'}};
 const pending=scope.loadIndependentEnvelope(header);listener.onDataAvailable({cancel(){canceled=true}},null,0,262145);
 assert.equal(await pending,null);assert.equal(canceled,true);
 const retry=scope.loadIndependentEnvelope(header);assert.equal(calls,2);listener.onStopRequest({},1);assert.equal(await retry,null);
});


test('conversation typography uses proportional plain text and removes only notification chrome borders',()=>{
 assert.match(source,/\.direct-plain-body \{[^}]*font:14px\/1\.5 Arial,sans-serif/);
 assert.match(source,/#mail-notification-top \{ border-block-end:0 !important; \}/);
 assert.match(source,/\.moz-text-plain, \.moz-text-plain pre, \.moz-text-flowed \{ font:14px\/1\.5 Arial,sans-serif !important; \}/);
 assert.doesNotMatch(source,/#mail-notification-top \{[^}]*display:none/);
});

test('message actions popup escapes hidden toolbar and restores its original position',()=>{
 const scope=context();
 function node(){return {children:[],events:{},append(child){child.remove?.();this.children.push(child);child.parentNode=this},insertBefore(child,next){child.remove?.();this.children.splice(this.children.indexOf(next),0,child);child.parentNode=this},remove(){if(this.parentNode)this.parentNode.children.splice(this.parentNode.children.indexOf(this),1);this.parentNode=null},addEventListener(name,fn){this.events[name]=fn},removeEventListener(name){delete this.events[name]},setAttribute(){}}}
 const root=node(),hiddenToolbar=node(),popup=node(),next=node();let hidden=0;
 popup.hidePopup=()=>hidden++;hiddenToolbar.append(popup);hiddenToolbar.append(next);popup.nextSibling=next;
 const nativeEntry=node();popup.append(nativeEntry);
 const doc={documentElement:root,createXULElement:node,getElementById:id=>id==='otherActionsPopup'?popup:null};
 const controller=scope.installIndependentMessageActions({contentDocument:doc},{},()=>true,()=>{});
 assert.notEqual(popup.parentNode,hiddenToolbar);
 assert.equal(popup.parentNode.parentNode,root,'popup stays in the native message document outside the hidden toolbar');
 assert.equal(popup.children.length,6,'message actions augment the original native menu');
 controller.close();
 assert.equal(popup.parentNode,hiddenToolbar);assert.deepEqual(hiddenToolbar.children,[popup,next]);
 assert.deepEqual(popup.children,[nativeEntry]);assert.equal(root.children.length,0);assert.equal(hidden,1);
});


test('Sandra reply with repeated external warnings and German reply prefixes remains in the resolved conversation',async()=>{
 const scope=context(),root=message(1,'root'),mine=message(2,'mine','sent',2),sandra=message(3,'sandra','inbox',3),changed=message(4,'changed');
 root.mime2DecodedSubject='DEBS 2027 research track — sigconf font size (9pt vs 10pt)';
 mine.mime2DecodedSubject='Re: [EXTERNE] AW: '+root.mime2DecodedSubject;
 sandra.mime2DecodedSubject='[EXTERNE] AW: [EXTERNE] AW: '+root.mime2DecodedSubject;
 changed.mime2DecodedSubject='[EXTERNE] AW: ok final?';
 root.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:4,getChildHdrAt:i=>[root,mine,sandra,changed][i]})};
 const result=await scope.independentConversation({},root,null).promise;
 assert.deepEqual(Array.from(result.messages,m=>m.messageId),['root','mine','sandra']);
 assert.deepEqual(Array.from(scope.independentMessages([root,mine,changed],sandra),m=>m.messageId),['root','mine','sandra'],'opening the latest reply also retains the earlier messages');
 const unrelated=message(5,'unrelated');unrelated.mime2DecodedSubject=root.mime2DecodedSubject;
 const isolated=await scope.independentConversation({},unrelated,null).promise;
 assert.equal(isolated.messages.length,1,'normalizing prefixes never discovers unrelated messages by subject');
});

test('a headerless Re reply joins adjacent same-sender native thread and retains all children',async()=>{
 const f=readerFixture(),original=f.anchor,mine=f.prepare(message(2,'mine')),reply=f.prepare(message(3,'reply'));
 original.author=reply.author='jolan@example.org';mine.author='me@example.org';
 original.mime2DecodedSubject='Research internship — trusted execution';
 mine.mime2DecodedSubject=reply.mime2DecodedSubject='Re: Research internship — trusted execution';
 f.scope.MailServices.headerParser.parseDecodedHeader=email=>[{email}];
 const rows=[reply,original];
 original.folder.msgDatabase={getThreadContainingMsgHdr:h=>({numChildren:h===original?2:1,getChildHdrAt:i=>h===original?[original,mine][i]:h})};
 f.win.gDBView={rowCount:2,getMsgHdrAt:i=>rows[i],findIndexOfMsgHdr:h=>rows.indexOf(h)};
 await f.reader.open(reply);
 assert.deepEqual(Array.from(f.reader.getMessages(),h=>h.messageKey),[1,2,3]);
 await f.reader.open(original);
 assert.deepEqual(Array.from(f.reader.getMessages(),h=>h.messageKey),[1,2,3]);
 reply.author='other@example.org';
 assert.equal(f.scope.consecutiveConversationRows(f.win.gDBView,original,1,f.scope.MailServices.headerParser).length,0);
 f.reader.close();
});

test('shared conversation lookups coalesce work, isolate results and expire or invalidate membership',async()=>{
 const scope=context(),anchor=message(1,'root');let now=0,calls=0,finish,cancelled=0;
 const cache=scope.createConversationLookupCache(()=>{calls++;return {promise:new Promise(resolve=>finish=resolve),cancel(){cancelled++}}},()=>now,2,30);
 const row=cache.get(anchor,'inbox'),reader=cache.get(anchor,'inbox');
 assert.equal(calls,1);row.cancel();assert.equal(cancelled,0,'closing a row consumer cannot cancel the reader lookup');
 finish({messages:[anchor],indexed:true});const first=await row.promise,second=await reader.promise;
 first.messages.length=0;assert.equal(second.messages.length,1);
 const hit=cache.get(anchor,'inbox');assert.equal(hit.cached.messages.length,1);assert.equal(calls,1);
 hit.cached.messages.length=0;assert.equal((await hit.promise).messages.length,1);
 now=31;cache.get(anchor,'inbox');assert.equal(calls,2,'expired membership is queried again');
 cache.invalidate();cache.get(anchor,'inbox');assert.equal(calls,3,'mailbox changes discard pending membership');
 finish({messages:[anchor],indexed:true});await Promise.resolve();cache.close();
});

test('conversation lookup capacity bounds retained metadata and does not retain oversized results',async()=>{
 const scope=context();let calls=0,cancels=0;
 const cache=scope.createConversationLookupCache(header=>{calls++;return {promise:Promise.resolve({messages:Array(header.messageKey===9?201:1).fill(header),indexed:true}),cancel(){cancels++}}},()=>0,2);
 const a=message(1,'a'),b=message(2,'b'),c=message(3,'c'),large=message(9,'large');
 await cache.get(a,'').promise;await cache.get(b,'').promise;await cache.get(c,'').promise;
 await cache.get(a,'').promise;assert.equal(calls,4,'oldest entry was evicted');assert.ok(cancels>0);
 await cache.get(large,'').promise;await cache.get(large,'').promise;assert.equal(calls,6,'large conversations are usable without retaining their metadata');cache.close();
});


test('Inbox and reader leases share one lookup service and release notification listeners together',async()=>{
 const scope=context(),listeners=new Set(),pressure=new Set(),anchor=message(1,'a');let calls=0,closed=0;
 scope.Services={obs:{addObserver:value=>pressure.add(value),removeObserver:value=>pressure.delete(value)}};
 scope.createSentCandidateCache=()=>({invalidate(){},close(){closed++}});
 scope.independentConversation=()=>{calls++;return {promise:Promise.resolve({messages:[anchor],indexed:true}),cancel(){}}};
 const mail={mfn:{addListener:value=>listeners.add(value),removeListener:value=>listeners.delete(value)}};
 const win={gFolder:{URI:'inbox'}},types={nsIMsgFolderNotificationService:{}};
 const inbox=scope.acquireConversationLookups(win,mail,types),reader=scope.acquireConversationLookups(win,mail,types);
 await inbox.get(anchor).promise;assert.equal(reader.get(anchor).cached.messages.length,1);assert.equal(calls,1);assert.equal(listeners.size,1);
 [...listeners][0].msgAdded(anchor);await reader.get(anchor).promise;assert.equal(calls,2,'membership invalidates synchronously on new mail');
 inbox.close();assert.equal(listeners.size,1);assert.equal(closed,0,'reader still owns the service');
 reader.close();reader.close();assert.equal(listeners.size,0);assert.equal(pressure.size,0);assert.equal(closed,1);
});


test('cache size changes resize active services and zero disables metadata retention',async()=>{
 const scope=context(),win={},anchor=message(1,'a');let calls=0;
 scope.createSentCandidateCache=()=>({invalidate(){},close(){}});
 scope.independentConversation=()=>{calls++;return {promise:Promise.resolve({messages:[anchor],indexed:true}),cancel(){}}};
 const lease=scope.acquireConversationLookups(win);
 await lease.get(anchor).promise;assert.ok(lease.get(anchor).cached);
 scope.setConversationCacheSize(0);await lease.get(anchor).promise;await lease.get(anchor).promise;assert.equal(calls,3);
 scope.setConversationCacheSize(50);await lease.get(anchor).promise;assert.ok(lease.get(anchor).cached);assert.equal(calls,4);
 scope.setConversationCacheSize(-1);assert.equal(vm.runInContext('conversationCacheSize',scope),200);
 lease.close();assert.equal(vm.runInContext('activeConversationCaches.size',scope),0);
});


test('cache occupancy excludes expired entries and manual eviction forces a fresh lookup',async()=>{
 const scope=context(),anchor=message(1,'a');let now=0,finish,calls=0;
 const cache=scope.createConversationLookupCache(()=>{calls++;return {promise:new Promise(resolve=>finish=resolve),cancel(){}}},()=>now,10,30);
 const pending=cache.get(anchor,'');assert.equal(cache.stats().pending,1);assert.equal(cache.stats().cached,0);
 finish({messages:[anchor],indexed:true});await pending.promise;assert.equal(cache.stats().cached,1);assert.equal(cache.stats().pending,0);
 now=31;assert.equal(cache.stats().cached,0,'expired entries are evicted when inspected');
 const next=cache.get(anchor,'');finish({messages:[anchor],indexed:true});await next.promise;
 vm.runInContext('activeConversationCaches.add(globalThis.statsTestCache)',Object.assign(scope,{statsTestCache:cache}));
 assert.equal(scope.conversationCacheStats().cached,1);scope.clearConversationLookupCaches();assert.equal(scope.conversationCacheStats().cached,0);
 cache.get(anchor,'');assert.equal(calls,3,'manual clearing forces a new lookup');cache.close();
});
test('conversationDateText appends relative days ago for recent dates and independentRecipientSummary substitutes me',()=>{
 const scope=context();
 const now=new Date(2026,11,6,12,0);
 const tenDaysAgo=new Date(2026,10,26,22,37);
 assert.match(scope.conversationDateText(tenDaysAgo,'en-US',now),/\(10 days ago\)$/);
 const parser={parseDecodedHeader:v=>v.split(',').map(part=>({name:part.trim().split(' <')[0],email:part.includes('<')?part.split('<')[1].replace('>',''):part.trim()}))};
 assert.equal(scope.independentRecipientSummary('Alice Example <alice@example.com>, Bob <bob@example.com>',parser,{isMe:e=>e==='alice@example.com',meLabel:'me'}),'me, Bob');
});


test('changed-subject replies retain their explicit parent chain without joining distant-reference branches',()=>{
 const scope=context(),root=message(1,'forward'),mine=references(message(2,'mine','sent'),'forward');
 root.mime2DecodedSubject=mine.mime2DecodedSubject='Fwd: [!] CUSO Winter School on Sustainable Computing, Champéry, January 2027';
 const reply=references(message(3,'latest'),'forward','mine');reply.mime2DecodedSubject='CUSO winter school';
 const unrelated=references(message(4,'unrelated'),'forward','missing-parent');unrelated.mime2DecodedSubject='Another discussion';
 assert.deepEqual(Array.from(scope.independentMessages([root,mine,reply,unrelated],root),m=>m.messageId),['forward','mine','latest']);
 assert.deepEqual(Array.from(scope.independentMessages([root,mine,reply,unrelated],reply),m=>m.messageId),['forward','mine','latest']);
});

test('headerless replies resolve across intervening rows using shared folder summaries',async()=>{
 const scope=context(),original=message(1,'original'),mine=message(2,'mine','sent'),latest=message(3,'latest'),other=message(4,'other');
 const parser={parseDecodedHeader:value=>value?[{email:value}]:[]};
 for(const h of [original,latest,other]){h.author='jolan@example.org';h.recipients='me@example.org';h.mime2DecodedSubject='Research internship';}
 latest.mime2DecodedSubject='Re: Research internship';other.recipients='someone@example.org';
 let scans=0;
 const folder={URI:'inbox',get messages(){scans++;return [latest,other,original]},msgDatabase:{getThreadContainingMsgHdr:h=>({numChildren:h===original?2:1,getChildHdrAt:i=>h===original?[original,mine][i]:h})}};
 original.folder=latest.folder=other.folder=folder;mine.mime2DecodedSubject=original.mime2DecodedSubject;
 const index=scope.createHeaderlessReplyIndex({setTimeout},parser);
 const win={setTimeout,clearTimeout};
 const result=await scope.independentConversation(win,latest,null,[],null,index).promise;
 assert.deepEqual(Array.from(result.messages,h=>h.messageId),['original','mine','latest']);
 assert.deepEqual(Array.from(await index.get(original),h=>h.messageId),['latest','original','mine']);
 assert.equal(scans,1,'one folder scan is shared by all lookups');
 latest.dateInSeconds=original.dateInSeconds+31*86400;
 assert.equal((await index.get(original)).some(h=>h===latest),false,'old same-subject exchanges remain separate');
 index.invalidate();await index.get(original);assert.equal(scans,2);
});

test('headerless Inbox reply bridges through Sent references to an archived original',async()=>{
 const scope=context(),original=message(1,'original','archive'),sent=message(2,'sent','sent'),latest=message(3,'latest');
 const parser={parseDecodedHeader:value=>value.split(',').map(email=>({email}))};
 for(const h of [original,latest]){h.author='jolan@example.org';h.recipients='me@example.org';}
 sent.author='me@example.org';sent.recipients='jolan@example.org';sent.numReferences=1;sent.getStringReference=()=>original.messageId;
 latest.mime2DecodedSubject=sent.mime2DecodedSubject='Re: Subject';
 for(const h of [original,sent,latest])h.folder.rootFolder={URI:'account'};
 original.folder.msgDatabase={getMsgHdrForMessageID:id=>id==='original'?original:null};
 const candidates=[{header:sent,ids:['sent','original']}];
 const bridges=scope.headerlessSentBridges(latest,candidates,[original.folder],parser);
 assert.deepEqual(Array.from(bridges,h=>h.messageId),['sent','original']);
 const index={get:async()=>[],bridges:()=>bridges};
 const result=await scope.independentConversation({setTimeout,clearTimeout},latest,null,[sent.folder],{get:async()=>candidates},index).promise;
 assert.deepEqual(Array.from(result.messages,h=>h.messageId),['original','sent','latest']);
 sent.recipients='other@example.org';
 assert.equal(scope.headerlessSentBridges(latest,candidates,[original.folder],parser).length,0);
});

test('shouldHideDkimStatus hides unavailable DKIM badge only when enabled and integration is unavailable',()=>{
 const scope=context();
 assert.equal(scope.shouldHideDkimStatus(true,true),true);
 assert.equal(scope.shouldHideDkimStatus(true,false),false);
 assert.equal(scope.shouldHideDkimStatus(false,true),false);
 assert.equal(scope.shouldHideDkimStatus(false,false),false);
});

test('reply footer shadow appears only while its natural bottom is below the viewport',()=>{
  const scope=context(), host={}, end={setAttribute(){}};
  let notify,stuck;
  const win={document:{createElement:()=>end},IntersectionObserver:class{
    constructor(fn,options){notify=fn;assert.equal(options.root,host);assert.equal(options.threshold,1);}
    observe(node){assert.equal(node,end);}
  }};
  scope.observeReaderFooter(win,host,{append(){}},{toggleAttribute(name,value){
    assert.equal(name,'data-stuck');stuck=value;
  }});
  for(const bottom of [250,600,601,1200,600,590]){
    notify([{rootBounds:{bottom:600},boundingClientRect:{bottom}}]);
    assert.equal(stuck,bottom>600);
  }
});

test('recent hits refresh expiry and eviction order, with opt-in session diagnostics',async()=>{
 const s=context(),a=message(1,'one'),b=message(2,'two'),c=message(3,'three');
 let now=0;
 const cache=s.createConversationLookupCache(h=>({promise:Promise.resolve({messages:[h]})}),()=>now,2);
 assert.equal(s.conversationCacheStats().diagnostics,false);
 s.setConversationDiagnostics(true);
 await cache.get(a).promise;await cache.get(b).promise;
 now=299999;assert.ok(cache.get(a).cached);
 await cache.get(c).promise;
 now=300001;assert.ok(cache.get(a).cached);
 assert.equal(cache.get(b).cached,null);
 const stats=s.conversationCacheStats();
 assert.equal(stats.hits,2);assert.equal(stats.misses,4);
 s.setConversationDiagnostics(false);
 assert.equal(s.conversationCacheStats().hits,0);
 cache.close();
});

test('mail events preserve unrelated threads and invalidate physical, reference and subject matches',async()=>{
 const s=context();let events;
 const a=message(1,'one'),b=message(2,'two'),reply=message(3,'three','sent');
 a.mime2DecodedSubject='Alpha';b.mime2DecodedSubject='Beta';reply.mime2DecodedSubject='Different';
 reply.numReferences=1;reply.getStringReference=()=>'<one>';
 s.independentConversation=(_,h)=>({promise:Promise.resolve({messages:[h]})});
 const lease=s.acquireConversationLookups({}, {mfn:{addListener(l){events=l},removeListener(){}}});
 await lease.get(a).promise;await lease.get(b).promise;
 events.msgAdded(reply);
 assert.ok(lease.get(b).cached);assert.equal(lease.get(a).cached,null);
 await lease.get(a).promise;
 reply.numReferences=0;reply.mime2DecodedSubject='Re: Alpha';
 events.msgAdded(reply);
 assert.equal(lease.get(a).cached,null);assert.ok(lease.get(b).cached);
 await lease.get(a).promise;
 events.msgsMoveCopyCompleted(true,[a],{URI:'archive'},[{...a,folder:{URI:'archive'}}]);
 assert.equal(lease.get(a).cached,null);assert.ok(lease.get(b).cached);
 events.msgsDeleted([b]);assert.equal(lease.get(b).cached,null);
 lease.close();
});

test('incremental summary updates survive a cold scan, key changes, moves and explicit clear',async()=>{
 const s=context();let scans=0,events;
 const rows=new Map();
 const folder={URI:'inbox',get messages(){scans++;return [...rows.values()]},getMsgHdr:k=>rows.get(k)};
 function add(k){
   const h={...message(k,String(k)),folder,author:'a@test',recipients:'b@test',mime2DecodedSubject:'Re: Topic'};
   rows.set(k,h);return h;
 }
 for(let k=1;k<=101;k++)add(k);
 const parser={parseDecodedHeader:email=>[{email}]};
 s.independentConversation=(_,h,g,f,c,index)=>({promise:index.get(h).then(messages=>({messages}))});
 const lease=s.acquireConversationLookups({setTimeout},{headerParser:parser,mfn:{addListener(l){events=l},removeListener(){}}});
 const anchor=rows.get(1);
 const ids=async()=>Array.from((await lease.get(anchor).promise).messages,h=>h.messageKey);
 const cold=ids();
 events.msgsDeleted([rows.get(101)]);
 events.msgAdded(add(102));
 const initial=await cold;
 assert.ok(initial.includes(102));assert.ok(!initial.includes(101));
 events.msgKeyChanged(102,add(103));
 const changed=await ids();
 assert.ok(changed.includes(103));assert.ok(!changed.includes(102));
 events.msgsMoveCopyCompleted(true,[rows.get(103)],{URI:'archive'},[{...rows.get(103),folder:{URI:'archive'}}]);
 assert.ok(!(await ids()).includes(103));assert.equal(scans,1);
 s.clearConversationLookupCaches();await ids();assert.equal(scans,2);
 lease.close();
});

test('shared conversation reports each source progressively without exposing partial cache hits',async()=>{
 const s=context(),root=message(1,'a'),sent=message(2,'b','sent'),local=message(3,'c'),indexed=message(4,'d');
 let finishSent,finishLocal,first,second;
 const gloda={getMessageCollectionForHeader(_,l){first=l;}};
 const query=s.independentConversation({setTimeout,clearTimeout},root,gloda,[{}],
   {get:()=>new Promise(resolve=>finishSent=resolve)},{get:()=>new Promise(resolve=>finishLocal=resolve)});
 const cache=s.createConversationLookupCache(()=>query);
 const reader=cache.get(root),counts=[];
 const stop=reader.subscribe(result=>{counts.push(result.messages.length);result.messages.length=0;});
 finishSent([{header:sent,ids:['a','b']}]);await new Promise(setImmediate);
 assert.deepEqual(counts,[2]);assert.equal(cache.get(root).cached,null);
 const late=[];
 const unsubscribe=cache.get(root).subscribe(r=>late.push(r.messages.length));
 unsubscribe();
 cache.invalidate();
 first.onQueryCompleted({items:[{conversation:{getMessagesCollection(l){second=l;}}}]});
 second.onQueryCompleted({items:[{folderMessage:indexed}]});
 assert.deepEqual(counts,[2,3]);assert.deepEqual(late,[2]);
 stop();finishLocal([local]);
 assert.deepEqual(Array.from((await reader.promise).messages,m=>m.messageId),['a','b','c','d']);
 assert.equal(cache.stats().cached,0);
});
test('failed reply recovery leaves Sent results available',async()=>{
 const s=context(),a=message(1,'a'),b=message(2,'b','sent');
 const query=s.independentConversation({},a,null,[{}],{get:async()=>[{header:b,ids:['a']}]},
   {get:async()=>{throw Error('offline')}});
 assert.equal((await query.promise).messages.length,2);
});

test('progressive cards retain the anchor viewer and keep conversation actions gated until final lookup',async()=>{
 const f=readerFixture();
 let resolve,progress;
 f.scope.independentConversation=()=>({
   promise:new Promise(done=>resolve=done),
   subscribe(fn){progress=fn;return ()=>{progress=null;}}
 });
 const opening=f.reader.open(f.anchor);f.loaded();
 const original=f.browsers[0],reply=f.prepare(message(2,'reply','sent'));
 progress({messages:[f.anchor,reply]});
 assert.equal(f.cards.children.length,2);
 assert.equal(f.reader.isResolving(),true);
 assert.equal(f.reader.getMessages().length,0);
 assert.ok(f.actions.children.every(button=>button.disabled));
 const last=f.prepare(message(3,'latest'));
 resolve({messages:[f.anchor,reply,last],indexed:true});
 await opening;
 assert.equal(progress,null);
 assert.equal(f.reader.getMessages().length,3);
 assert.equal(f.browsers[0],original);assert.equal(f.loads.filter(uri=>uri==='mailbox://inbox/1').length,1);
 assert.equal(f.reader.isResolving(),false);f.reader.close();
});

test('forwarded Outlook reply from a reversed mailbox joins only a corroborated Sent exchange',async()=>{
 const s=context(),original=message(1,'original','inbox',1),sent=message(2,'sent','sent',250000),last=message(3,'last','inbox',268000);
 const parser={parseEncodedHeader:value=>value.split(',').map(address=>{
   const [,name,email]=address.trim().match(/^(.*) <(.*)>$/);
   return {name,email};
 })};
 const folder={URI:'inbox',rootFolder:{URI:'account'},messages:[original,last],msgDatabase:{}};
 original.folder=last.folder=folder;sent.folder.rootFolder=folder.rootFolder;
 original.author='Smith Alex <alex.smith@work.example>';
 original.recipients=last.recipients=sent.author='Casey Jones <casey@example.org>';
 sent.recipients=original.author;
 last.author='Alex Smith <smith.alex@personal.example>';
 original.mime2DecodedSubject='Retour';sent.mime2DecodedSubject=last.mime2DecodedSubject='Re: Retour';
 sent.numReferences=last.numReferences=1;
 sent.getStringReference=()=>original.messageId;
 last.getStringReference=()=>'forwarded@server.prod.outlook.com';
 const lookup=async(anchor=last,items=[sent])=>{
   const index=s.createHeaderlessReplyIndex({setTimeout},parser);
   const result=await s.independentConversation({setTimeout,clearTimeout},anchor,null,[sent.folder],
     {get:async()=>items.map(header=>({header,ids:s.independentReferenceIds(header)}))},index).promise;
   return Array.from(result.messages,h=>h.messageId);
 };
 assert.deepEqual(await lookup(),['original','sent','last']);
 assert.deepEqual(await lookup(original),['original','sent','last']);
 assert.deepEqual(await lookup(last,[]),['last']);
 assert.deepEqual(await lookup(last,[sent,{...sent,messageId:'another',messageKey:4}]),['last']);
 folder.msgDatabase.getMsgHdrForMessageID=()=>({messageId:'real-parent'});
 assert.deepEqual(await lookup(),['last']);delete folder.msgDatabase.getMsgHdrForMessageID;
 for(const patch of [{author:'Different Name <smith.alex@personal.example>'},{recipients:'Someone Else <other@example.org>'},
   {dateInSeconds:400000},{ccList:'Another <other@example.org>'},{getStringReference:()=>'unrelated@example.org'}]){
   const saved={...last};Object.assign(last,patch);
   assert.deepEqual(await lookup(),['last']);delete last.ccList;Object.assign(last,saved);
 }
 const counts=s.createConversationCountCache(()=>({promise:Promise.resolve({messages:[original,sent]})}),()=>{});
 counts.get(original);await new Promise(setImmediate);
 assert.equal(counts.invalidateMessages([last])[0],original);
 counts.close();
});

test('alternate reply joins a native Inbox pair even without Sent and deduplicates the Sent copy',async()=>{
 const s=context(),root=message(303564,'root','inbox',100),mine=message(304423,'reply','inbox',256000),latest=message(304415,'latest','inbox',275000);
 const parser={parseEncodedHeader:value=>{const [,name,email]=value.match(/^(.*) <(.*)>$/);return [{name,email}]}};
 const folder={URI:'inbox',server:{key:'account'},messages:[root,latest,mine],
   getMsgHdr(k){return this.messages.find(h=>h.messageKey===k)},
   msgDatabase:{getThreadContainingMsgHdr(h){
     const children=h===latest?[latest]:[root,mine];
     return {numChildren:children.length,getChildHdrAt:i=>children[i]};
   }}};
 for(const h of folder.messages){h.folder=folder;h.mime2DecodedSubject='Retour';}
 root.author=mine.recipients='Smith Alex <alex.smith@work.example>';
 mine.author=root.recipients=latest.recipients='Casey Jones <casey@example.org>';
 latest.author='Alex Smith <smith.alex@personal.example>';
 mine.numReferences=latest.numReferences=1;
 mine.getStringReference=()=>root.messageId;
 latest.getStringReference=()=>'forwarded@server.prod.outlook.com';
 const copy={...mine,folder:{URI:'sent',server:folder.server}};
 for(const sent of [[],[copy]]){
   const index=s.createHeaderlessReplyIndex({setTimeout},parser);
   for(const anchor of [latest,root]){
     const result=await s.independentConversation({setTimeout,clearTimeout},anchor,null,
       sent.length?[copy.folder]:[],{get:async()=>sent.map(header=>({header,ids:s.independentReferenceIds(header)}))},index).promise;
     assert.deepEqual(Array.from(result.messages,h=>h.messageId),['root','reply','latest']);
   }
 }
});

test('persistent reply hints skip parsing unchanged headers but verify changed and deleted messages',async()=>{
 const s=context(),files=new Map(),timers=[];
 const io={stat:async()=>({size:10}),readJSON:async path=>files.get(path),
   writeJSON:async(path,data)=>files.set(path,structuredClone(data)),remove:async path=>files.delete(path)};
 const win={setTimeout(fn,ms){if(ms===0)return setImmediate(fn);timers.push(fn);return 1;}};
 let parses=0;
 const parser={parseDecodedHeader:email=>{parses++;return [{email}]}};
 const folder={URI:'secret-inbox',messages:[],getMsgHdr(i){return this.messages.find(h=>h.messageKey===i)}};
 for(let i=0;i<1000;i++){
   const h=message(i,'secret-id'+i);h.folder=folder;h.author='user'+(i<3?0:i)+'@example.org';h.recipients='me'+(i<3?0:i)+'@example.org';
   h.mime2DecodedSubject='Re: secret '+(i<2?0:i);folder.messages.push(h);
 }
 const anchor=folder.messages[0];
 const make=store=>s.createHeaderlessReplyIndex(win,parser,()=>store);
 let store=s.createReplyDiskStore(io,'cache'),index=make(store);
 assert.equal((await index.get(anchor)).length,2);
 assert.ok(parses>=1996,'cold scan parses distinct addresses');await timers.shift()();index.close();
 assert.doesNotMatch(JSON.stringify(files.get('cache')),/secret|example/);
 store=s.createReplyDiskStore(io,'cache');index=make(store);parses=0;
 folder.messages[2].mime2DecodedSubject=anchor.mime2DecodedSubject;
 folder.messages.splice(1,1);
 assert.deepEqual(Array.from(await index.get(anchor),h=>h.messageKey),[0,2]);
 assert.ok(parses<20,'unchanged messages skip parsing');
 assert.equal(s.conversationCacheStats().reused,998);
 index.invalidate();await store.clear();await timers.shift()();
 assert.equal(files.size,0,'clear cannot be reversed by pending writes');
});
test('disk store ignores malformed or expired files and bounds folder retention',async()=>{
 const s=context();let value={version:1,folders:[{folder:1,rows:null}]};
 const io={stat:async()=>({size:50}),readJSON:async()=>value,writeJSON:async(_,data)=>{value=data}};
 const store=s.createReplyDiskStore(io,'cache');
 assert.equal((await store.read('missing')).size,0);
 for(let i=0;i<6;i++)await store.write('folder'+i,[i,1,2]);
 assert.equal(value.folders.length,4);assert.equal((await store.read('folder0')).size,0);
 value.folders.at(-1).saved=0;
 assert.equal((await s.createReplyDiskStore(io,'cache').read('folder5')).size,0);
});
test('interface zoom does not inflate message heights twice',async()=>{
 const f=readerFixture();f.win.docShell={contentViewer:{fullZoom:2}};
 await f.reader.open(f.anchor);
 const frame=f.browsers[0];frame.pane.fullZoom=2;f.loaded(frame);
 assert.equal(frame.style.blockSize,'1316px');f.reader.close();
});

test('bulk archive waits for evicted lookups and preserves matching IDs across accounts',async()=>{
 const s=context({MailServices:{headerParser:null}});
 s.setConversationCacheSize(1);
 const selected=[message(1,'a','account-a'),message(2,'b','account-b')];
 const replies=selected.map(h=>message(3,'shared',h.folder.URI));
 const finish=[];
 s.independentConversation=(win,h)=>{
   let resolve;
   const promise=new Promise(done=>resolve=done);
   finish.push(()=>resolve({messages:[h,replies[selected.indexOf(h)]]}));
   return {promise,cancel:()=>resolve({messages:[h]})};
 };
 const pending=s.resolveSelectedConversations({},selected);
 finish.forEach(done=>done());
 const messages=await pending;
 assert.deepEqual(Array.from(messages,h=>h.folder.URI+'#'+h.messageKey).sort(),
   ['account-a#1','account-a#3','account-b#2','account-b#3']);
});

test('zero cache size stops writes from already built reply indexes',async()=>{
 const s=context({MailServices:{headerParser:{parseDecodedHeader:email=>[{email}]}}});
 const timers=[],writes=[];
 s.persistentRepliesEnabled=()=>true;
 s.getReplyDiskStore=()=>({read:async()=>new Map(),write:async uri=>writes.push(uri)});
 const h=message(1,'one');h.author='a@example.org';h.recipients='b@example.org';
 h.folder.messages=[h];h.folder.getMsgHdr=()=>h;
 const lookup=s.acquireConversationLookups({setTimeout(fn,ms){if(ms===0)return setImmediate(fn);timers.push(fn)}});
 await lookup.get(h).promise;
 assert.equal(timers.length,1);
 s.setConversationCacheSize(0);
 await timers.shift()();
 assert.deepEqual(writes,[]);
 lookup.close();
});

test('reply index reuses repeated addresses during a scan but validates live headers',async()=>{
 const s=context(),rows=[],folder={URI:'inbox',messages:rows,getMsgHdr:k=>rows[k]};
 let parses=0;
 const parser={parseDecodedHeader:email=>{parses++;return [{email}]}};
 for(let i=0;i<1000;i++)rows.push({...message(i,String(i)),folder,author:'a@test',recipients:'b@test',
   mime2DecodedSubject:'Re: topic '+Math.floor(i/2)});
 const index=s.createHeaderlessReplyIndex({setTimeout:setImmediate},parser);
 const ids=async()=>Array.from(await index.get(rows[0]),h=>h.messageKey);
 assert.deepEqual(await ids(),[0,1]);
 assert.ok(parses<20,'the scan should reuse both sender and recipient parsing');
 rows[1].recipients='other@test';
 assert.deepEqual(await ids(),[0],'a reused key must be checked against its current recipients');
 index.close();
});

test('reply index keeps order through group growth, deletion, key reuse and empty groups',async()=>{
 for(const native of [true,false]){
   const s=context(),rows=[],folder={URI:'inbox',messages:rows};
   if(native)folder.getMsgHdr=k=>rows[k];
   const index=s.createHeaderlessReplyIndex({setTimeout},{parseDecodedHeader:email=>[{email}]});
   const make=i=>({...message(i,String(i)),folder,author:'a@test',recipients:'b@test',mime2DecodedSubject:'Re: A'});
   const ids=async()=>Array.from(await index.get(rows[0]),h=>h.messageKey);
   rows.push(make(0));
   assert.deepEqual(await ids(),[0]);
   for(let i=1;i<=2;i++){rows[i]=make(i);index.change(rows[i]);}
   assert.deepEqual(await ids(),[0,1,2]);
   rows[1].mime2DecodedSubject='Re: B';index.change(rows[1]);
   assert.deepEqual(await ids(),[0,2]);
   for(const row of rows)index.change(row,true);
   assert.deepEqual(await ids(),[]);
   index.change(rows[2]);index.change(rows[0]);
   assert.deepEqual(await ids(),[2,0]);
   index.change(rows[2],true);
   assert.deepEqual(await ids(),[0]);
   index.close();
 }
});

test('address-only parsing handles native lists, multiple recipients and invalid senders',async()=>{
 const s=context(),parser={parseEncodedHeader(value){
   if(value==='invalid')throw Error('bad header');
   return new Set(value.split(',').map(email=>({name:'Display',email})));
 }};
 const rows=[],folder={URI:'inbox',messages:rows,getMsgHdr:k=>rows[k]};
 for(const [author,recipients] of [['A@test','B@test,C@test'],['a@test','c@test,b@test'],
   ['a@test','b@test'],['invalid','b@test,c@test'],['a@test,d@test','b@test,c@test']]){
   const i=rows.length;
   rows.push({...message(i,String(i)),folder,author,recipients,mime2DecodedSubject:'Re: A'});
 }
 const index=s.createHeaderlessReplyIndex({setTimeout},parser);
 assert.deepEqual(Array.from(await index.get(rows[0]),h=>h.messageKey),[0,1]);
 assert.equal(s.independentAddressList('A@test',parser)[0].name,'Display');
 assert.equal(s.independentAddressList('invalid',parser)[0].name,'invalid');
 index.close();
});

test('mark unread from a card persists the chronological suffix across folders and leaves the reader',async()=>{
  for(const [start,prior] of [[4,[]],[2,[]],[1,[]],[4,[2]]]){
    const f=readerFixture();
    for(const file of ['reading','context-menu','inbox']){
      vm.runInContext(fs.readFileSync('thunder-g/'+file+'.js','utf8'),f.scope);
    }
    const messages=[f.anchor,...[2,3,4].map(i=>f.prepare(message(i,'id'+i,i===3?'sent':'inbox')))];
    const writes=[];
    for(const header of messages){
      header.isRead=!prior.includes(header.messageKey);
      header.folder.markMessagesRead=(batch,read)=>{
        for(const item of batch){
          assert.equal(item.folder,header.folder);
          writes.push(item.messageKey);
          item.isRead=read;
        }
      };
    }
    const reverse=messages.slice().reverse();
    const thread={numChildren:4,getChildHdrAt:i=>reverse[i]};
    f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>thread};
    await f.reader.open(f.anchor);
    const card=f.cards.children[start-1];
    if(prior.length){f.loaded();f.flush();}
    if(start!==4)card.children[0].children[0].emit('click',{});
    const browser=f.browsers.at(-1);
    f.loaded(browser);
    let cancelled=false;
    browser.contentWindow.ClearPendingReadTimer=()=>{cancelled=true};
    const item=browser.messageMenu.children.find(node=>node.id==='gm-message-markUnreadFromHere');
    assert.equal(item.getAttribute('label'),'Mark as unread from here');
    item.emit('command',{preventDefault(){},stopImmediatePropagation(){}});
    assert.deepEqual(writes,[1,2,3,4].slice(start-1));
    assert.ok(cancelled);
    assert.equal(f.layout.classList.contains('gm-independent-open'),false);
    assert.deepEqual(messages.filter(h=>!h.isRead).map(h=>h.messageKey),[...prior,...writes]);
    const view={getThreadContainingIndex:()=>thread};
    assert.equal(f.scope.threadPreviewHeader(view,0,f.anchor),messages[(prior[0] || start)-1]);
    f.reader.close();
  }
});

test('immediate reopen after reading the last two replies shows only the newest card',async()=>{
  const f=readerFixture();
  const messages=[f.anchor,f.prepare(message(2,'penultimate')),f.prepare(message(3,'latest'))];
  messages.forEach((header,i)=>header.isRead=i===0);
  f.anchor.folder.msgDatabase={getThreadContainingMsgHdr:()=>({numChildren:3,getChildHdrAt:i=>messages[i]})};
  const expanded=()=>f.cards.children.map(card=>!card.children[1].hidden);
  await f.reader.open(f.anchor);
  assert.deepEqual(expanded(),[false,true,true]);
  assert.equal(f.reader.getActiveMessage(),messages[1]);
  for(const header of messages.slice(1)){
    f.loaded();f.flush();
    assert.equal(f.loads.at(-1),'mailbox://inbox/'+header.messageKey);
    header.isRead=true; // Thunderbird marks each displayed message read.
  }
  f.reader.hide(false);
  await f.reader.open(f.anchor); // Before deferred cleanup or cache expiry.
  assert.deepEqual(expanded(),[false,false,true]);
  assert.equal(f.reader.getActiveMessage(),messages[2]);
  f.reader.close();
});

test('mark unread pauses automatic reads during lookup and ignores a dismissed conversation',async()=>{
  for(const dismiss of [false,true]){
    const f=readerFixture();
    let lookup,collection,cancelled=false;
    f.scope.Services.prefs.getBoolPref=()=>true;
    f.scope.ChromeUtils.importESModule=()=>({Gloda:{getMessageCollectionForHeader(header,listener){lookup=listener;return {}}}});
    const writes=[];
    f.scope.runConversationContextAction=(_,command,headers)=>{
      assert.equal(command,'cmd_markAsUnread');
      writes.push(...headers);
    };
    const sent=f.prepare(message(2,'sent-reply','sent'));
    const opening=f.reader.open(f.anchor);
    f.loaded();
    const browser=f.browsers[0];
    browser.contentWindow.ClearPendingReadTimer=()=>{cancelled=true};
    const item=browser.messageMenu.children.find(node=>node.id==='gm-message-markUnreadFromHere');
    item.emit('command',{preventDefault(){},stopImmediatePropagation(){}});
    assert.ok(cancelled,'do not allow read timers to fire while waiting for Sent');
    assert.deepEqual(writes,[]);
    lookup.onQueryCompleted({items:[{conversation:{getMessagesCollection(listener){collection=listener;return {}}}}]});
    if(dismiss)f.reader.hide(false);
    collection.onQueryCompleted({items:[{folderMessage:sent},{folderMessage:f.anchor}]});
    await opening;
    assert.deepEqual(writes,dismiss ? [] : [f.anchor,sent]);
    f.reader.close();
  }
});

// Four notifications about a renamed pull request, all replying to a message
// that is not in the mailbox: one native thread, two subjects.
function renamedThread(prepare=item=>item){
 const items=[1,2,3,4].map(i=>prepare(references(message(i,'note-'+i),'missing')));
 items[0].mime2DecodedSubject='Re: Add tests for 37 styles';
 for(const item of items.slice(1))item.mime2DecodedSubject='Re: Add tests for styles';
 return items;
}
function threadedView(threads){
 const rows=threads.map(thread=>thread[0]);
 return {rowCount:rows.length,getMsgHdrAt:i=>rows[i],findIndexOfMsgHdr:h=>threads.findIndex(thread=>thread.includes(h)),
  getThreadContainingIndex:i=>({numChildren:threads[i].length,getChildHdrAt:n=>threads[i][n]})};
}
const loadInbox=scope=>vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8'),scope);

test('a conversation includes every message of its list row, and subjects still separate messages outside it',()=>{
 const scope=context(),items=renamedThread(),outside=references(message(9,'outside'),'missing');
 outside.mime2DecodedSubject='Another discussion';
 const ids=list=>Array.from(list,h=>h.messageId);
 assert.deepEqual(ids(scope.independentMessages([...items,outside],items[0],items)),['note-1','note-2','note-3','note-4']);
 assert.deepEqual(ids(scope.independentMessages([...items,outside],items[3],items)),['note-1','note-2','note-3','note-4']);
 const answer=references(message(5,'answer','sent'),'missing','note-1');answer.mime2DecodedSubject='Thanks';
 assert.deepEqual(ids(scope.independentMessages([...items,answer],items[3],items)),['note-1','note-2','note-3','note-4','answer'],'a reply to a message of the row follows it');
 assert.deepEqual(ids(scope.independentMessages([...items,outside],items[3])),['note-2','note-3','note-4'],'without a row the subject still decides');
});

test('opening a row shows all the messages it stands for, whichever one is opened',async()=>{
 for(const opened of [0,3]){
  const f=readerFixture();loadInbox(f.scope);
  const items=renamedThread(f.prepare),other=f.prepare(message(8,'other'));
  other.mime2DecodedSubject='Something else';
  f.win.gDBView=threadedView([items,[other]]);
  await f.reader.open(items[opened]);
  assert.deepEqual(Array.from(f.reader.getMessages(),h=>h.messageKey),[1,2,3,4]);
  f.reader.close();
 }
});

test('rows shown as one bring all the messages of each',async()=>{
 const f=readerFixture();loadInbox(f.scope);
 f.scope.MailServices.headerParser.parseDecodedHeader=email=>[{email}];
 const items=renamedThread(f.prepare),next=f.prepare(message(9,'next'));
 next.mime2DecodedSubject=items[0].mime2DecodedSubject;
 for(const item of [...items,next])item.author='bot@example.org';
 f.win.gDBView=threadedView([[next],items]);
 await f.reader.open(next);
 assert.deepEqual(Array.from(f.reader.getMessages(),h=>h.messageKey).sort(),[1,2,3,4,9]);
 f.reader.close();
});

test('rows grouped by date or sender are not opened as one conversation',async()=>{
 const f=readerFixture();loadInbox(f.scope);
 const items=renamedThread(f.prepare);
 f.win.gDBView=threadedView([items]);f.win.gViewWrapper={showGroupedBySort:true};
 await f.reader.open(items[0]);
 assert.deepEqual(Array.from(f.reader.getMessages(),h=>h.messageKey),[1]);
 f.reader.close();
});

test('the count and the names of a row cover the whole native thread after it resolves',async()=>{
 const scope=context();loadInbox(scope);
 const items=renamedThread();let shown=null,drawn=null,frame;
 scope.registerInboxRowUpdates=undefined;scope.createSentCandidateCache=()=>({invalidateFolders(){},close(){}});
 scope.acquireConversationLookups=()=>({get:()=>({promise:Promise.resolve({messages:[items[0]]})}),close(){}});
 scope.renderConversationParticipants=(_win,_row,messages)=>{drawn=Array.from(messages,h=>h.messageId);};
 scope.renderThreadCount=(_win,_row,count)=>{shown=count;};
 const row={index:0,dataset:{},querySelector:()=>null};
 const win={gDBView:threadedView([items]),CustomEvent:class{},document:{querySelectorAll:selector=>selector.startsWith('#threadTree')?[row]:[],getElementById:()=>null},
  setTimeout(){},clearTimeout(){},requestAnimationFrame:fn=>{frame=fn;return 1},cancelAnimationFrame(){}};
 const ui=scope.installConversationCounts(win,{accounts:{},mfn:{addListener(){},removeListener(){}}},{nsIMsgFolderNotificationService:{}});
 ui.render(row);await new Promise(setImmediate);frame();
 assert.equal(shown,4);assert.deepEqual(drawn,['note-1','note-2','note-3','note-4']);
 assert.equal(row._gmResolvedConversation.length,4);
 ui.close();
});

test('actions on a selected row reach every message it stands for',async()=>{
 const scope=context();loadInbox(scope);
 scope.MailServices={headerParser:{parseDecodedHeader:email=>[{email}]}};
 const items=renamedThread();
 scope.acquireConversationLookups=()=>({get:h=>({promise:Promise.resolve({messages:[h]})}),close(){}});
 const result=await scope.resolveSelectedConversations({gDBView:threadedView([items])},[items[3]]);
 assert.deepEqual(Array.from(result,h=>h.messageKey).sort(),[1,2,3,4]);
});

test('cached thread rejects reused keys and unrelated mail but retains a retitled direct reply',async()=>{
  const s=context(),root=message(1,'meeting'),reply=message(2,'reply');
  reply.mime2DecodedSubject='Updated agenda';
  reply.numReferences=1;
  reply.getStringReference=()=>root.messageId;
  let live=reply;
  reply.folder.getMsgHdr=()=>live;
  let calls=0;
  const cache=s.createConversationLookupCache(()=>{
    calls++;
    return {promise:Promise.resolve({messages:calls===1?[root,reply]:[root]})};
  });
  await cache.get(root).promise;
  assert.equal(cache.get(root).cached.messages.length,2);
  live=message(2,'notification');
  live.mime2DecodedSubject='Citation notification';
  const refreshed=cache.get(root);
  assert.equal(refreshed.cached,null);
  assert.deepEqual(Array.from((await refreshed.promise).messages),[root]);
  assert.equal(calls,2);
  const mixed=[root,live];
  assert.equal(s.validCachedConversation(root,mixed,mixed.map(s.cachedMessageIdentity)),false);
  cache.close();
});

test('a reopened row keeps its retitled messages, unless one of them is no longer the same email',async()=>{
 for(const change of [null,'reused key','left the row']){
  const f=readerFixture();loadInbox(f.scope);
  const items=renamedThread(f.prepare),row=items.slice();
  for(const item of items){item.isRead=true;item.messageSize=2000;}
  let live=key=>items.find(item=>item.messageKey===key);
  for(const item of items)item.folder.getMsgHdr=key=>live(key);
  f.win.gDBView=threadedView([row]);
  await f.reader.open(items[3]);f.loaded();const shown=f.browsers.length;
  const keys=()=>Array.from(f.reader.getMessages(),h=>h.messageKey);
  assert.deepEqual(keys(),[1,2,3,4]);f.reader.hide(false);
  if(change==='reused key'){
   const other=f.prepare(message(1,'unrelated'));other.mime2DecodedSubject='Citation notification';other.folder=items[0].folder;
   live=key=>key===1?other:items.find(item=>item.messageKey===key);row.shift();
  }else if(change==='left the row')row.shift();
  await f.reader.open(items[3]);
  assert.equal(f.browsers.length===shown,change===null,change || 'the same viewers are used again');
  assert.deepEqual(keys(),change?[2,3,4]:[1,2,3,4],change || 'unchanged');
  f.reader.close();
 }
});

// Hours since a fixed time, newest row first, as the list shows them.
function repeatedView(rows){
 const folder={URI:'inbox'},hour=3600;
 const header=(name,hours,extra={})=>({messageKey:name,messageId:name,folder,author:'shop@example.org',mime2DecodedSubject:'Your receipt',
  dateInSeconds:1e6+hours*hour,numReferences:extra.refs?.length || 0,getStringReference:i=>extra.refs[i],...extra});
 const threads=rows.map(row=>(Array.isArray(row[0])?row:[row]).map(item=>header(...item)));
 return {rowCount:threads.length,threads,getMsgHdrAt:i=>threads[i][0],getFlagsAt:()=>0,getLevel:()=>0,
  isContainer:i=>threads[i].length>1,isContainerOpen:()=>false,findIndexOfMsgHdr:h=>threads.findIndex(thread=>thread.includes(h)),
  getThreadContainingIndex:i=>({numChildren:threads[i].length,getChildHdrAt:n=>threads[i][n],newestMsgDate:Math.max(...threads[i].map(h=>h.dateInSeconds))})};
}
const addressParser={parseDecodedHeader:email=>[{email}],parseEncodedHeader:email=>[{email}]};
function repeatedGroups(scope,view){
 return Array.from({length:view.rowCount},(_,i)=>[view.getMsgHdrAt(i).messageKey,
  ...Array.from(scope.consecutiveConversationRows(view,view.getMsgHdrAt(i),i,addressParser),h=>h.messageKey)].sort().join('+'));
}

test('separate emails with the same sender and subject are one conversation within half a day, whatever stands between them',()=>{
 const scope=context(),other={author:'news@example.org',mime2DecodedSubject:'News'};
 const view=repeatedView([['d',60],['n1',57,other],['c',50.8],['n2',50,other],['n3',48,other],['b',28],['a',5],['a0',0]]);
 assert.deepEqual(repeatedGroups(scope,view),['c+d','n1+n2+n3','c+d','n1+n2+n3','n1+n2+n3','b','a+a0','a+a0'],'22 hours apart is another conversation');
 // Each email counts from the one before it, as in Gmail.
 assert.deepEqual(repeatedGroups(scope,repeatedView([['d',30],['c',20],['b',10],['a',0]])),Array(4).fill('a+b+c+d'));
 assert.deepEqual(repeatedGroups(scope,repeatedView([['b',12.5],['a',0]])),['b','a'],'neighbours too far apart in time');
 for(const extra of [{author:'else@example.org'},{mime2DecodedSubject:'Your invoice'},{folder:{URI:'archive'}}])
  assert.deepEqual(repeatedGroups(scope,repeatedView([['b',1,extra],['a',0]])),['b','a'],JSON.stringify(extra));
 assert.deepEqual(repeatedGroups(scope,repeatedView([['a',0],['n',1,other],['b',2]])),['a+b','n','a+b'],'oldest first');
});

test('an email that replies to something else stays apart, and one that replies here joins',()=>{
 const scope=context();
 assert.deepEqual(repeatedGroups(scope,repeatedView([['b',1,{refs:['elsewhere']}],['a',0]])),['b','a']);
 assert.deepEqual(repeatedGroups(scope,repeatedView([['b',1],['a',0,{refs:['elsewhere']}]])),['a+b','a+b'],'only the later email has to belong');
 assert.deepEqual(repeatedGroups(scope,repeatedView([['b',1,{refs:['a']}],['a',0]])),['a+b','a+b']);
 // A later answer in the first conversation does not make room for an email sent long before it.
 const view=repeatedView([[['a',0],['answer',40,{author:'me@example.org'}]],['b',30]]);
 assert.deepEqual(repeatedGroups(scope,view),['a','b']);
 assert.deepEqual(repeatedGroups(scope,repeatedView([['b',45],[['a',0],['answer',40,{author:'me@example.org'}]]])),['a+b','a+b'],'soon after the last email of the conversation');
});

test('every row of a group finds the same group, also in long runs and when the list is not in date order',()=>{
 const scope=context();let seed=7;const random=n=>(seed=(seed*1103515245+12345)%2147483648)%n;
 const check=(view,label)=>{
  const groups=repeatedGroups(scope,view),names=Array.from({length:view.rowCount},(_,i)=>view.getMsgHdrAt(i).messageKey);
  groups.forEach((group,i)=>{
   assert.ok(group.split('+').includes(names[i]));
   for(const name of group.split('+'))assert.equal(groups[names.indexOf(name)],group,label+' '+name);
  });
  return groups;
 };
 const long=check(repeatedView(Array.from({length:450},(_,i)=>['m'+String(i).padStart(3,'0'),450-i])),'hourly alerts');
 assert.ok(long.every(group=>group.split('+').length<=100),'at most 100 emails, as in Gmail');
 for(let round=0;round<60;round++){
  const rows=Array.from({length:40},(_,i)=>['r'+i,random(200)/2,{...(random(3)?{}:{mime2DecodedSubject:'Other'}),...(random(6)?{}:{refs:['x'+random(3)]})}]);
  if(round%2)rows.sort((a,b)=>b[1]-a[1]);
  check(repeatedView(rows),'round '+round);
 }
});

test('opening one of two separated rows shows both emails, and labels and archive reach both',async()=>{
 const f=readerFixture(),hour=3600,rows=[3,2,1].map(key=>f.prepare(message(key,'id'+key)));
 rows[0].dateInSeconds=1e6+9*hour;rows[1].dateInSeconds=1e6+5*hour;rows[2].dateInSeconds=1e6;
 for(const row of rows){row.author='shop@example.org';row.mime2DecodedSubject='Your receipt';}
 rows[1].author='news@example.org';rows[1].mime2DecodedSubject='News';
 f.scope.MailServices.headerParser.parseDecodedHeader=email=>[{email}];
 f.win.gDBView={rowCount:3,getMsgHdrAt:i=>rows[i],findIndexOfMsgHdr:h=>rows.indexOf(h)};
 const keys=list=>Array.from(list,h=>h.messageKey).sort();
 for(const opened of [0,2]){await f.reader.open(rows[opened]);assert.deepEqual(keys(f.reader.getMessages()),[1,3]);}
 await f.reader.open(rows[1]);assert.deepEqual(keys(f.reader.getMessages()),[2]);
 f.scope.acquireConversationLookups=()=>({get:h=>({promise:Promise.resolve({messages:[h]})}),close(){}});
 assert.deepEqual(keys(await f.scope.resolveSelectedConversations(f.win,[rows[0]])),[1,3]);
 f.reader.close();
});

test('deleting or moving a row covers the rows inside it, but never in Trash, and drafts are never hidden',()=>{
 const scope=context(),other={author:'news@example.org',mime2DecodedSubject:'News'};
 scope.Ci={nsMsgFolderFlags:{Drafts:0x400,Templates:0x400000,Trash:0x100}};scope.MailServices={headerParser:addressParser};
 const view=repeatedView([['d',30],['n',29,other],['c',25],['b',3]]),win={gDBView:view};
 const select=(indices,flag=0)=>{
  // Like the list, drop a selection made while an action is running.
  const tree={_gmSmartActionPending:true,chosen:indices,get selectedIndices(){return this.chosen;},set selectedIndices(value){this.chosen=this._gmSmartActionPending?[]:value;}};win.gFolder={isSpecialFolder:value=>!!(value&flag)};scope.selectRowsInside(win,tree);assert.equal(tree._gmSmartActionPending,true);return Array.from(tree.selectedIndices);};
 assert.deepEqual(select([0]),[0,2]);assert.deepEqual(select([3,1]),[3,1],'nothing to add');assert.deepEqual(select([]),[]);
 assert.deepEqual(select([1,2]),[0,1,2]);assert.deepEqual(select([0],0x100),[0],'permanent deletion');
 win.gViewWrapper={showGroupedBySort:true};assert.deepEqual(select([0]),[0]);
 view.threads[0][0].folder.isSpecialFolder=flag=>!!(flag&0x400);
 assert.deepEqual(repeatedGroups(scope,view),['d','n','c','b']);
});
