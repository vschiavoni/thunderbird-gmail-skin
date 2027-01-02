const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const scope=require('./localization-context.cjs').createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/labels.js'),'utf8'),scope);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/stars.js'),'utf8'),scope);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8'),scope);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/independent-reader.js'),'utf8'),scope);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/compose.js'),'utf8'),scope);
test('thread arrows toggle once per activation, including rapid clicks and keyboard-generated clicks',()=>{
  const events={},calls=[];
  let open=false,container=true,outside=false,inside=true;
  const row={index:3,hasAttribute:()=>outside};
  const arrow={closest:selector=>selector==='tr.table-layout, tr.card-layout'?row:null};
  const target={closest:selector=>selector==='.twisty'?arrow:null};
  const tree={contains:()=>inside,toggleAttribute(){},
    addEventListener(name,fn,capture){assert.equal(capture,true);events[name]=fn},
    removeEventListener(name,fn,capture){assert.equal(capture,true);assert.equal(events[name],fn);delete events[name]},
    expandRowAtIndex(index){assert.equal(index,3);open=true;calls.push('expand');return 4},
    collapseRowAtIndex(index){assert.equal(index,3);open=false;calls.push('collapse')},
    scrollExpandedRowIntoView(index,count){assert.equal(index,3);assert.equal(count,4);calls.push('scroll')},
    ensureCorrectFocus(){calls.push('focus')}};
  const win={document:{getElementById:()=>tree},gDBView:{isContainer:()=>container,isContainerOpen:()=>open}};
  const controller=scope.installThreadToggles(win,true);
  function dispatch(type,detail=1,extra={}) {
    const event={button:0,detail,target,prevented:false,stopped:false,
      preventDefault(){this.prevented=true},stopImmediatePropagation(){this.stopped=true},...extra};
    events[type](event);
    // Thunderbird's row handler runs afterward only if propagation continues.
    if(type==='click' && !event.stopped && event.button===0 && detail===1 && container && inside && !outside)
      throw Error('arrow click must not toggle a second time through the native row handler');
    return event;
  }
  for(const [detail,expected] of [[1,true],[2,false],[3,true],[0,false]]) {
    const event=dispatch('click',detail);
    assert.equal(open,expected,`activation with click detail ${detail} is handled`);
    assert.equal(event.prevented,true);assert.equal(event.stopped,true);
  }
  assert.deepEqual(calls,['expand','scroll','focus','collapse','focus','expand','scroll','focus','collapse','focus']);
  const before=calls.length;
  assert.equal(dispatch('dblclick',2).stopped,true,'double-click cannot open a message window');
  assert.equal(calls.length,before,'dblclick adds no extra toggle');
  for(const modifier of ['ctrlKey','metaKey','altKey','shiftKey'])
    assert.equal(dispatch('click',2,{[modifier]:true}).stopped,false,'modified clicks retain native behavior');
  assert.equal(dispatch('click',1,{button:2}).stopped,false);
  container=false;assert.equal(dispatch('click').stopped,false,'recycled non-container rows cannot be toggled');
  container=true;outside=true;assert.equal(dispatch('click').stopped,false,'hidden off-page rows cannot be toggled');
  outside=false;inside=false;assert.equal(dispatch('click').stopped,false,'foreign rows are ignored');
  assert.equal(calls.length,before);
  controller.close();assert.deepEqual(events,{});
});
test('row actions replace unrelated multi-selection before checking and executing commands',()=>{
  let selected=[1,4],index;
  const tree={set selectedIndex(value){index=value;selected=this._gmSmartActionPending?[]:[value]},set selectedIndices(value){selected=value}};
  const calls=[];
  const win={document:{getElementById:()=>tree},gDBView:{getMsgHdrAt:()=>({})},
    commandController:{isCommandEnabled(name){calls.push(['check',name,selected.slice()]);return true},
      doCommand(name){calls.push(['run',name,selected.slice()])}}};
  tree._gmSmartActionPending=true; // A previous action must not block the next command.
  scope.runRowAction(win,{index:2,dataset:{}},'cmd_archive');
  assert.equal(selected.length,0,'smart action clears the temporary selection immediately');
  assert.equal(index,2);assert.deepEqual(calls,[['check','cmd_archive',[2]],['run','cmd_archive',[2]]]);
  scope.runRowAction(win,{index:3,dataset:{properties:'dummy'}},'cmd_deleteMessage');
  assert.equal(calls.length,2,'group headers cannot execute actions');
  win.commandController.isCommandEnabled=()=>false;
  scope.runRowAction(win,{index:3,dataset:{}},'cmd_deleteMessage');
  assert.equal(calls.length,2,'disabled commands are not executed');
  assert.equal(selected.length,0,'disabled actions also leave no selected row');
  win.commandController.isCommandEnabled=()=>true;win.commandController.doCommand=()=>{throw Error('failed')};
  assert.throws(()=>scope.runRowAction(win,{index:3,dataset:{}},'cmd_archive'),/failed/);
  assert.equal(selected.length,0,'failed actions cannot leave the row selected');
  scope.runRowAction(win,{index:3,dataset:{}},'cmd_archive',{key:99,folderURI:'imap://other'});
  assert.equal(calls.length,2,'a stale action must not target a replacement message');
});
test('virtual row recycling updates actions, avoids duplicates, and cleanup restores the native hook and filter visibility',async()=>{
  const nodes=[];
  function element(){
    return {children:[],events:{},dataset:{},style:{},className:'',classList:{add(){},remove(){}},
      setAttribute(k,v){this[k]=v},append(...items){for(const item of items){item.remove?.();item.parent=this;this.children.push(item)}},
      remove(){if(this.parent)this.parent.children=this.parent.children.filter(item=>item!==this)},
      insertBefore(item,before){item.remove?.();item.parent=this;this.children.splice(this.children.indexOf(before),0,item)},
      replaceWith(item){const parent=this.parent,index=parent.children.indexOf(this);parent.children[index]=item;item.parent=parent;this.parent=null},
      addEventListener(name,fn){this.events[name]=fn},
      querySelector(selector){if(selector==='.tree-view-row-select-checkbox')return this.checkbox;if(selector==='.subject-line')return this.line;
        if(selector.startsWith('.gm-'))return (this.line || this).children.find(item=>selector.split(', ').some(value=>item.className===value.slice(1)))}};
  }
  class Row{static ROW_HEIGHT=22;fillRow(){
    assert.equal(this.querySelector('.gm-message-drag-handle'),undefined,
      'native row filling must never encounter a surviving drag handle');
  }}
  let resets=0;
  const row=Object.assign(new Row(),element());row.index=0;row.line=element();row.checkbox=element();
  const native=Row.prototype.fillRow;let read=false,preview='';
  const tree={events:{},selectedIndices:[],querySelectorAll:()=>[row],reset(){resets++},addEventListener(name,fn){this.events[name]=fn},removeEventListener(name){delete this.events[name]}};
  const doc={head:element(),getElementById:()=>tree,createElement:()=>{const e=element();nodes.push(e);return e},
    createElementNS:()=>element(),querySelectorAll:selector=>selector.includes('table-layout')?[row]:selector==='.gm-has-snippet'?[]:row.line.children.slice()};
  const visibility=[];
  const win={document:doc,quickFilterBar:{filterer:{visible:false},_showFilterBar(value){visibility.push(value)}},
    customElements:{whenDefined:async()=>{},get:()=>Row},gViewWrapper:{showThreaded:true,showGroupedBySort:false},gDBView:{rowCount:3,getLevel:index=>index===1?1:0,isContainer:index=>index===0,isContainerOpen:()=>true,getMsgHdrAt:()=>({isRead:read,getStringProperty:()=>preview})},
    addEventListener(){},removeEventListener(){}};
  const originalQueue=scope.createPreviewQueue;
  let delayed;
  scope.createPreviewQueue=win=>{
    const queue=originalQueue(win);
    return {...queue,get(header,current,ready,...args){
      if(header.messageKey===2 && !delayed){delayed={current,ready};return '';}
      return queue.get(header,current,ready,...args);
    }};
  };
  const controller=scope.installInboxControls(win);await Promise.resolve();
  scope.createPreviewQueue=originalQueue;
  assert.equal(Row.ROW_HEIGHT,28,'row geometry includes the added vertical space');
  assert.equal(row.line.children.length,1);
  assert.equal(row.line.children[0].children[2].title,'Mark conversation as read');
  assert.equal(row.dataset.gmThreadGuide,'start');
  const staleHandle=element();staleHandle.className='gm-message-drag-handle';
  row.line.append(staleHandle);
  const actions=row.line.children[0],archive=actions.children[0],deleteButton=actions.children[1];
  row.fillRow();
  assert.equal(row.line.children[0],actions,'unchanged refill retains the action container');
  read=true;row.fillRow();
  assert.equal(actions.children[0],archive,'read changes retain Archive');
  assert.equal(actions.children[1],deleteButton,'read changes retain Delete');
  assert.equal(row.line.children.includes(staleHandle),false);
  assert.equal(row.line.children.length,1,'recycled row has only one action group');
  assert.equal(row.line.children[0].children[2].title,'Mark conversation as unread');
  preview='Text <b>only</b>';row.fillRow();
  assert.equal(row.line.children[0].textContent,'- Text <b>only</b>','preview is literal text, not HTML');
  preview='';row.fillRow();
  assert.equal(row.line.children.length,1,'recycled row clears the preceding message preview');
  const replies=[2,3].map(messageKey=>({messageKey,isRead:false,dateInSeconds:messageKey,getStringProperty:()=> 'reply '+messageKey}));
  win.gDBView.isContainerOpen=()=>false;
  win.gDBView.getThreadContainingIndex=()=>({numChildren:2,getChildHdrAt:i=>replies[i]});
  row.fillRow();
  assert.equal(delayed.current(),true);
  row.isConnected=false;
  assert.equal(delayed.current(),false,'a row removed from the list cannot keep the preview from its replacement');
  row.isConnected=true;
  assert.equal(row.dataset.gmConversationUnread,'true');
  replies[0].isRead=true;
  row.fillRow();
  assert.equal(delayed.current(),false);
  delayed.ready();
  assert.equal(row.line.children[0].textContent,'- reply 3','a late result cannot replace the new first unread on the same row');
  assert.equal(actions.children[2].title,'Mark conversation as read','read root with an unread reply');
  assert.equal(actions.children[2].dataset.gmCommand,'cmd_markAsRead');
  replies[1].isRead=true;
  row.fillRow();
  assert.equal(actions.children[2].dataset.gmCommand,'cmd_markAsUnread','same preview, last reply now read');
  replies[1].isRead=false;
  win.gDBView.isContainerOpen=()=>true;
  row.fillRow();
  assert.equal(actions.children[2].dataset.gmCommand,'cmd_markAsUnread','expanded parent keeps its own action');
  assert.equal(row.dataset.gmConversationUnread,undefined);
  assert.equal(row.line.querySelector('.gm-message-snippet'),undefined,'expanded root has no body of its own');
  delete win.gDBView.getThreadContainingIndex;
  row.index=1;row.fillRow();assert.equal(row.dataset.gmThreadGuide,'end');
  row.index=2;row.fillRow();assert.equal(row.dataset.gmThreadGuide,undefined,'recycling cannot connect an unrelated message');
  row.index=0;row.fillRow();controller.setThreadGuides(false);assert.equal(row.dataset.gmThreadGuide,undefined);
  controller.setThreadGuides(true);assert.equal(row.dataset.gmThreadGuide,'start','setting applies without rebuilding rows');
  win.gViewWrapper.showGroupedBySort=true;row.fillRow();assert.equal(row.dataset.gmThreadGuide,undefined,'sort groups are not conversations');
  win.gViewWrapper.showGroupedBySort=false;row.dataset.properties='dummy';row.fillRow();assert.equal(row.line.children.length,0);
  row.dataset.properties='';row.index=1;row.checkbox.setAttribute('data-gm-selection-checked','true');
  tree._gmSmartActionPending=true;tree.selectedIndices=[1];tree.events.select({stopImmediatePropagation(){}});
  assert.equal(row.checkbox['data-gm-selection-checked'],'false','suppressed native select events still clear the visible checkmark');
  assert.equal(tree.selectedIndices.length,0,'native selection of the next row is suppressed after an action');
  tree.events.pointerdown();tree.selectedIndices=[2];tree.events.select({});
  assert.deepEqual(tree.selectedIndices,[2],'the next deliberate selection is preserved');
  controller.close();assert.equal(Row.ROW_HEIGHT,22);assert.equal(resets,2);assert.equal(Row.prototype.fillRow,native);assert.deepEqual(visibility,[false,false]);
});

test('cached previews collapse whitespace, bound length, and never request missing bodies',()=>{
  assert.equal(scope.cachedMessagePreview({getStringProperty:key=>key==='preview'?'  Hello\n world\t test ':''}),'Hello world test');
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=>''}), '');
  assert.equal(scope.cachedMessagePreview({getStringProperty(){throw Error('unavailable')}}), '');
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=> 'x'.repeat(1000)}).length,240);
});

test('missing previews are extracted only from local streams and streams always close',()=>{
  let closed=0,calls=0;
  const header={charset:'utf-8',getStringProperty:()=>'',folder:{
    getMsgInputStream(){calls++;return {close(){closed++}}},
    getMsgTextFromStream(stream,charset,bytes,length,quotes,strip){
      assert.equal(bytes,16384);assert.equal(length,240);assert.equal(strip,true);
      return ' Local\n body text ';
    }
  }};
  assert.equal(scope.localMessagePreview(header),'Local body text');
  assert.equal(calls,1);assert.equal(closed,1);
  header.getStringProperty=()=> 'cached';
  assert.equal(scope.localMessagePreview(header),'cached');assert.equal(calls,1);
  header.getStringProperty=()=>'';
  header.folder.getMsgTextFromStream=()=>{throw Error('bad MIME')};
  assert.equal(scope.localMessagePreview(header),'');assert.equal(closed,2);
  header.folder.getMsgInputStream=()=>{throw Error('not stored locally')};
  assert.equal(scope.localMessagePreview(header),'');
});

test('preview queue yields between messages, skips stale rows, retries unavailable content and cancels on close',()=>{
  let now=100;scope.Date={now:()=>now};
  const timers=new Map();let sequence=0,reads=0,ready=0,body='';
  const win={setTimeout(fn){timers.set(++sequence,fn);return sequence},clearTimeout(id){timers.delete(id)}};
  const next=()=>{const [id,fn]=timers.entries().next().value;timers.delete(id);fn()};
  const header={messageKey:1,flags:0,getStringProperty:()=>'',folder:{URI:'imap://test/INBOX',
    getMsgInputStream(){reads++;return {close(){}}},getMsgTextFromStream:()=>body}};
  const queue=scope.createPreviewQueue(win);
  queue.get(header,()=>true,()=>ready++);
  assert.equal(reads,0,'rendering must not read body streams');
  next();assert.equal(reads,2);assert.equal(ready,1);
  queue.get(header,()=>true,()=>ready++);assert.equal(timers.size,0,'empty results are throttled');
  now+=30001;body='available after download';
  queue.get(header,()=>true,()=>ready++);next();
  assert.equal(queue.get(header,()=>true,()=>{}),'available after download');
  const stale={...header,messageKey:2};queue.get(stale,()=>false,()=>{throw Error('stale callback')});
  next();assert.equal(reads,3,'stale virtual rows do not start IO');
  const changed={...header,messageKey:3};body='';queue.get(changed,()=>true,()=>{});next();
  changed.flags=128;body='downloaded';queue.get(changed,()=>true,()=>{});next();
  assert.equal(queue.get(changed,()=>true,()=>{}),'downloaded','offline flag changes allow an immediate retry');
  queue.get({...header,messageKey:4},()=>true,()=>{});queue.close();
  assert.equal(timers.size,0,'shutdown cancels scheduled work');
  assert.equal(queue.get(header,()=>true,()=>{}),'');
});

function columnElement(id,type,width){const values=new Map([['width',[`${width}px`,'']]]);return {id,dataset:{type},
    style:{getPropertyValue:n=>values.get(n)?.[0]||'',getPropertyPriority:n=>values.get(n)?.[1]||'',setProperty:(n,v,p='')=>values.set(n,[v,p]),removeProperty:n=>values.delete(n)},
    getBoundingClientRect(){return {width:this.width()}},
    width(){const value=values.get('width')?.[0]||'0';const match=value.match(/^var\(([^)]+)\)$/);return parseFloat(match?values.get(match[1])?.[0]:value)},values};}

test('responsive columns fit the pane on resize, reserve date space and restore saved widths without persistence',()=>{

  const icons=columnElement('selectCol','icon',32),sender=columnElement('senderCol','text',260),subject=columnElement('subjectCol','text',900),date=columnElement('dateCol','text',120);
  const headers=[icons,sender,subject,date],table=columnElement('table','',1400);table.querySelectorAll=()=>headers;
  const events={};
  const tree={table,clientWidth:640,addEventListener:(n,fn)=>events[n]=fn,removeEventListener:n=>delete events[n]};let resized,changed;const frames=[];
  const win={document:{getElementById:()=>tree},getComputedStyle:()=>({display:'table-cell',fontSize:'14px'}),
    ResizeObserver:class{constructor(fn){resized=fn}observe(){}disconnect(){}},
    MutationObserver:class{constructor(fn){changed=(records=[{type:'childList',target:tree}])=>fn(records)}observe(target,options){assert.ok(options.attributeFilter.includes('style'),'watch native column width styles')}disconnect(){}},
    requestAnimationFrame:fn=>{frames.push(fn);return frames.length},cancelAnimationFrame(){}};
  const controller=scope.installResponsiveColumns(win);frames.shift()();
  const size=h=>h.width();
  assert.equal(size(table),640);assert.equal(size(date),112);
  assert.ok(size(sender)+size(subject)+size(date)+32<=640,'date remains inside available width');
  const cell={closest:()=>null};
  for(let i=0;i<200;i++)changed([{type:'childList',target:cell}]);
  changed([{type:'attributes',attributeName:'hidden',target:cell}]);
  assert.equal(frames.length,0,'preview/text/cell changes must not schedule column layout work');
  changed([{type:'childList',target:{closest:selector=>selector==='thead'?{}:null}}]);
  assert.equal(frames.length,1,'native header changes still refit the columns');frames.shift()();
  changed([{type:'attributes',attributeName:'style',target:{closest:selector=>selector==='thead'?{}:null}}]);
  assert.equal(frames.length,1,'native width style restoration must refit the columns');frames.shift()();
  changed([{type:'attributes',attributeName:'style',target:cell}]);
  assert.equal(frames.length,0,'row styles do not trigger column layout');
  tree.clientWidth=420;resized();frames.shift()();
  assert.ok(size(sender)+size(subject)+size(date)+32<=420,'shrinking reallocates text columns');
  tree.clientWidth=1200;resized();frames.shift()();
  assert.equal(size(table),1200);assert.ok(size(subject)>500,'growing the pane gives space back to the subject');
  tree.clientWidth=640;resized();frames.shift()();
  sender.style.setProperty('--senderColSplitter-width','25%');
  date.style.setProperty('--dateColSplitter-width','12.5%');
  changed();frames.shift()();
  assert.equal(size(sender),160,'Thunderbird 161 percentage widths convert to pane pixels');
  assert.equal(size(date),80,'percentage date widths must not collapse to a few pixels');
  sender.style.setProperty('--senderColSplitter-width','160px');
  date.style.setProperty('--dateColSplitter-width','100px');
  changed();frames.shift()();
  const visibleSender=size(sender),visibleSubject=size(subject);
  events.pointerdown({target:{closest:()=>({})}});
  assert.equal(size(sender),visibleSender,'drag starts from the visible sender width');
  assert.equal(size(subject),visibleSubject,'drag must not restore the fullscreen subject width');
  assert.equal(size(table),640,'drag keeps the current pane width');
  sender.style.setProperty('--senderColSplitter-width','160px');
  events['column-resized']({detail:{column:'senderCol',splitter:{width:160}}});
  changed();frames.shift()();assert.equal(size(sender),160,'row updates do not override a manual resize');
  tree.clientWidth=900;resized();frames.shift()();assert.equal(size(sender),160,'window resize preserves chosen sender width when it fits');
  // A last-column drag can request more space than the entire pane.
  events.pointerdown({target:{closest:()=>({})}});
  date.style.setProperty('--dateColSplitter-width','2000px');
  events['column-resized']({detail:{column:'dateCol',splitter:{width:2000}}});
  frames.shift()();
  function fits() {
    assert.ok(headers.every(header=>Number.isFinite(size(header)) && size(header)>=0));
    assert.ok(headers.reduce((sum,header)=>sum+size(header),0)<=tree.clientWidth,'last column stays inside pane');
    assert.equal(size(table),tree.clientWidth);
  }
  fits();assert.ok(size(subject)>=100,'oversized last column leaves room to read subjects');
  changed();frames.shift()();fits();
  tree.clientWidth=160;resized();frames.shift()();fits();
  tree.clientWidth=2400;resized();frames.shift()();fits();
  assert.equal(size(date),2000,'chosen last-column width returns when sufficient space is available');
  events.pointerdown({target:{closest:()=>({})}});
  date.style.setProperty('--dateColSplitter-width','90px');
  events['column-resized']({detail:{column:'dateCol',splitter:{width:90}}});
  frames.shift()();fits();assert.equal(size(date),90);
  tree.clientWidth=500;changed();frames.shift()();fits();
  sender.style.setProperty('--senderColSplitter-width','190px');changed();frames.shift()();
  assert.equal(size(sender),190,'a native restored width overrides the previous folder preference');
  const nextHeaders=[columnElement('selectCol','icon',32),columnElement('senderCol','text',200),columnElement('subjectCol','text',700),columnElement('dateCol','text',100)];
  nextHeaders[1].style.setProperty('--senderColSplitter-width','140px');
  const nextTable=columnElement('next-table','',1032);nextTable.querySelectorAll=()=>nextHeaders;tree.table=nextTable;changed();frames.shift()();
  assert.equal(size(nextHeaders[1]),140,'rebuilding columns uses the destination native widths');
  assert.equal(size(nextTable),500);controller.close();
  assert.equal(size(subject),900);assert.equal(size(table),1400);assert.equal(size(sender),190,'disable preserves the latest native width');
});

test('Copy view also copies native columns across accounts and keeps descendant scope',()=>{
 const source={URI:'imap://source.example/Inbox'},target={URI:'imap://destination.example/Inbox'},calls=[];
 const pane={columns:[{id:'dateCol',hidden:false,ordinal:1},{id:'senderCol',hidden:false,ordinal:2},{id:'subjectCol',hidden:false,ordinal:3},{id:'tagsCol',hidden:true,ordinal:4}],
 _applyColumns(folder,children){calls.push(['columns',folder,children]);folder.columns=this.columns.map(column=>({...column}));},
 _applyView(folder,children){calls.push(['view',folder,children]);folder.sort='date-desc';}};
 const original=pane._applyView,win={gFolder:source,threadPane:pane};
 const controller=scope.installCompleteViewCopy(win);
 for(const children of [false,true]){
  pane._applyView(target,children);assert.deepEqual(target.columns,pane.columns);
  assert.equal(target.sort,'date-desc');assert.deepEqual(calls.splice(0),[['columns',target,children],['view',target,children]]);
 }
 pane._applyView(null);assert.equal(calls.length,0);
 win.gFolder=null;pane._applyView(target);assert.equal(calls.length,0);
 controller.close();assert.equal(pane._applyView,original);
});

test('list and conversation preview queues retain bounded successful previews without duplicate local reads',()=>{
 let now=0,sequence=0,reads=0,body='first';scope.Date={now:()=>now};
 const timers=new Map(),win={setTimeout(fn){timers.set(++sequence,fn);return sequence},clearTimeout(id){timers.delete(id)}};
 const flush=()=>{while(timers.size){const [id,fn]=timers.entries().next().value;timers.delete(id);fn()}};
 const header={messageKey:1,messageId:'a',flags:0,getStringProperty:()=>'',folder:{URI:'local://inbox',
  getMsgInputStream(){reads++;return {close(){}}},getMsgTextFromStream:()=>body}};
 const list=scope.createPreviewQueue(win),reader=scope.createPreviewQueue(win);
 list.get(header,()=>true,()=>{});reader.get(header,()=>true,()=>{});flush();assert.equal(reads,1,'simultaneous consumers read a local body once');
 list.close();assert.equal(reader.get(header,()=>true,()=>{}),'first','closing one consumer preserves the shared cache');
 header.messageId='replacement';body='replacement';assert.equal(reader.get(header,()=>true,()=>{}),'');flush();assert.equal(reads,2,'a reused message key cannot return another message\'s text');
 now=3600001;body='fresh';header.flags=1;
 assert.equal(reader.get(header,()=>true,()=>{}),'replacement','time and read-state changes retain the successful preview');
 flush();assert.equal(reads,2,'returning after an hour does not reparse an unchanged body');
 header.messageSize=500;assert.equal(reader.get(header,()=>true,()=>{}),'');flush();
 assert.equal(reads,3,'changed message metadata refreshes the preview');
 assert.equal(reader.get(header,()=>true,()=>{}),'fresh');
 for(let i=2;i<=302;i++) {reader.get({...header,messageKey:i},()=>true,()=>{});flush()}
 assert.equal(reader.get(header,()=>true,()=>{}),'','least recently used previews are evicted');flush();
 reader.close();const reopened=scope.createPreviewQueue(win);assert.equal(reopened.get(header,()=>true,()=>{}),'','last consumer releases all cached text');reopened.close();
});


test('native final-column splitter stays enabled and subject dragging gives space to Date',()=>{
 const sender=columnElement('senderCol','text',180),subject=columnElement('subjectCol','text',600),date=columnElement('dateCol','text',112);
 const headers=[sender,subject,date],table=columnElement('table','',900),persisted=[];
 table.querySelectorAll=()=>headers;table.columns=headers.map(header=>({id:header.id}));
 table.setColumnsWidths=(url,event)=>persisted.push([url,event.detail.column,event.detail.splitter.width]);
 date.resizable=false;
 const events={},mouse={},frames=[];let changed;
 const tree={table,clientWidth:900,addEventListener:(name,fn)=>events[name]=fn,removeEventListener:name=>delete events[name]};
 const win={document:{getElementById:()=>tree},getComputedStyle:()=>({display:'table-cell',fontSize:'14px'}),
 addEventListener:(name,fn)=>mouse[name]=fn,removeEventListener:name=>delete mouse[name],
 ResizeObserver:class{observe(){}disconnect(){}},MutationObserver:class{constructor(fn){changed=(records=[{type:'childList',target:tree}])=>fn(records)}observe(){}disconnect(){}},
 requestAnimationFrame(fn){frames.push(fn);return frames.length},cancelAnimationFrame(){}};
 const controller=scope.installResponsiveColumns(win),flush=()=>{while(frames.length)frames.shift()()};flush();
 assert.equal(date.resizable,true,'native fit-to-pane disabling is overridden');
 assert.equal(date.dataset.gmLastResizable,'true','CSS can expose the native final splitter beside the picker');
 date.resizable=false;changed();flush();assert.equal(date.resizable,true,'native column updates cannot disable the final grip again');
 const initialSubject=subject.width(),initialDate=date.width();
 events.pointerdown({clientX:1000,target:{closest:()=>({resizeElement:subject})}});
 mouse.mousemove({clientX:940});assert.equal(date.style.getPropertyValue('--dateColSplitter-width'),`${initialDate+60}px`,'space is balanced before the native splitter measures the subject');
 subject.style.setProperty('--subjectColSplitter-width',`${initialSubject-60}px`);
 events['column-resized']({detail:{column:'subjectCol',splitter:{width:initialSubject-60}}});flush();
 assert.equal(date.width(),initialDate+60);assert.equal(subject.width(),initialSubject-60,'the subject divider no longer springs back');
 assert.deepEqual(persisted,[['messenger','dateCol',initialDate+60]],'the balancing width uses native persistence');
 changed();flush();assert.equal(date.width(),initialDate+60,'repainting preserves the resized width');
 events.pointerdown({clientX:1000,target:{closest:()=>({resizeElement:subject})}});
 mouse.mousemove({clientX:980});mouse.mouseup();flush();
 assert.equal(date.width(),initialDate+80,'mouse release refits even when the native widget omits column-resized');
 assert.deepEqual(persisted.at(-1),['messenger','dateCol',initialDate+80],'mouse release persists the balancing width');
 controller.close();assert.equal(date.resizable,false);assert.equal(date.dataset.gmLastResizable,undefined);assert.equal(Object.keys(mouse).length,0);
 date.resizable=true;const enabled=scope.installResponsiveColumns(win);flush();assert.equal(date.dataset.gmLastResizable,'true','a natively enabled final splitter is also exposed');enabled.close();assert.equal(date.resizable,true);
 // Explicitly non-resizable columns remain native even when physically last.
 table.columns.at(-1).resizable=false;date.resizable=false;
 const disabled=scope.installResponsiveColumns(win);flush();assert.equal(date.resizable,false);disabled.close();
});


test('thread guides follow native expanded-thread boundaries, nested replies and transient views',()=>{
 const levels=[0,1,2,1,0,0,1,0];let open=true;
 const view={rowCount:levels.length,getLevel:index=>levels[index],getFlagsAt:()=>0,isContainer:index=>index===0 || index===5,isContainerOpen:()=>open};
 assert.deepEqual(levels.map((_,index)=>scope.threadGuidePosition(view,index)),['start','middle','middle','end',null,'start','end',null]);
 open=false;assert.equal(scope.threadGuidePosition(view,0),null,'collapsed threads do not draw a dangling connector');
 view.getFlagsAt=()=>0x20000000;assert.equal(scope.threadGuidePosition(view,1),null,'dummy rows never receive a guide');
 view.getFlagsAt=()=>0;view.getLevel=()=>{throw Error('view changed')};assert.equal(scope.threadGuidePosition(view,1),null);
 assert.equal(scope.threadGuidePosition(view,-1),null);assert.equal(scope.threadGuidePosition(view,99),null);
});

test('threaded views start collapsed, including async searches, and later manual expansion survives updates',()=>{
  scope.Ci={nsMsgViewCommandType:{collapseAll:7}};
  let collapses=0,open=true;
  const view=()=>({doCommand(command){assert.equal(command,7);collapses++;open=false}});
  const listener={allMessagesLoaded:true,
    onCreatedView(){assert.equal(this,listener);open=true;return 'created'},
    onMessagesLoaded(){assert.equal(this,listener);return 'loaded'}};
  const originalCreated=listener.onCreatedView,originalLoaded=listener.onMessagesLoaded;
  const win={gDBView:view(),gViewWrapper:{showThreaded:true,_threadExpandAll:true},dbViewWrapperListener:listener};
  const controller=scope.installCollapsedThreadDefaults(win);
  assert.equal(open,false);assert.equal(win.gViewWrapper._threadExpandAll,false);
  open=true;listener.onMessagesLoaded(true);
  assert.equal(open,true,'live updates preserve threads manually opened after initial loading');
  win.gDBView=view();win.gViewWrapper._threadExpandAll=true;
  assert.equal(listener.onCreatedView(),'created');assert.equal(open,false);
  open=true;assert.equal(listener.onMessagesLoaded(false),'loaded');assert.equal(open,true);
  listener.onMessagesLoaded(true);assert.equal(open,false,'final native search/selection restoration cannot defeat the default');
  open=true;listener.onMessagesLoaded(true);assert.equal(open,true);
  const count=collapses;
  win.gViewWrapper.showGroupedBySort=true;win.gDBView=view();listener.onCreatedView();listener.onMessagesLoaded(true);
  assert.equal(collapses,count,'group headers keep their own native state');
  win.gViewWrapper.showGroupedBySort=false;win.gViewWrapper.showThreaded=false;
  win.gDBView=view();listener.onCreatedView();listener.onMessagesLoaded(true);assert.equal(collapses,count);
  controller.close();assert.equal(listener.onCreatedView,originalCreated);assert.equal(listener.onMessagesLoaded,originalLoaded);
});

test('idle toolbar delegates page selection, refreshes the current account and cleans up',()=>{
 function node(){return {children:[],events:{},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},append(...items){this.children.push(...items)},prepend(item){this.children.unshift(item)},addEventListener(name,fn){this.events[name]=fn},focus(){},openPopup(){this.open=true},hidePopup(){this.open=false},remove(){this.removed=true}}}
 const host=node(),head=node(),tree={selectedIndices:[],hasAttribute:()=>true,_gmPageSelectionBounds:()=>({rowStart:50,rowEnd:53})},selected=[],calls=[],frames=new Map(),timers=new Map(),winEvents={};let id=0,nativeClicks=0;
 const listeners=[];const folder={server:{type:'imap',getNewMessages(folder,window,listener){calls.push(['download',[folder]]);listeners.push(listener)}},clearNewMessages(){},updateFolderWithListener(window,listener){calls.push(['update',window]);listeners.push(listener)}},msgWindow={};
 const main={msgWindow,MsgGetMessage(folders){calls.push(['download',folders])}};
 const nativeSelect={click(){nativeClicks++;tree.selectedIndices=[50,51,52]}};
 const doc={head,documentElement:node(),createXULElement:node,getElementById:key=>({threadPaneHeaderBar:{querySelector:()=>host},threadTree:tree,selectColButton:nativeSelect})[key],createElement:node,createElementNS:node};
 const win={addEventListener(name,fn){winEvents[name]=fn},removeEventListener(name){delete winEvents[name]},setTimeout(fn){timers.set(++id,fn);return id},clearTimeout(key){timers.delete(key)},document:doc,gDBView:{rowCount:100,getFlagsAt:()=>0},gFolder:folder,browsingContext:{topChromeWindow:main},requestAnimationFrame(fn){frames.set(++id,fn);return id},cancelAnimationFrame(key){frames.delete(key)}};
 const controller=scope.installInboxIdleActions(win,{selectIndices(indices){tree.selectedIndices=indices;selected.push(indices)}});
 const bar=host.children[0],[group,refresh,more]=bar.children,[checkbox,dropdown]=group.children;
 tree._gmSmartActionPending=true;
 const notice=doc.documentElement.children[0];assert.equal(notice.hidden,true);assert.equal(notice.role,'status');
 const popup=doc.documentElement.children[1];dropdown.events.click();assert.equal(popup.open,true);
 const choices=popup.children[0].children;assert.deepEqual(choices.map(item=>item.textContent),['All','None','Read','Unread','Starred','Unstarred']);
 choices[1].events.click();assert.equal(tree._gmSmartActionPending,false,'menu selection releases suppression from a previous action');assert.deepEqual(Array.from(selected.pop()),[]);
 checkbox.checked=true;checkbox.events.change();assert.equal(nativeClicks,1);
 const paint=frames.values().next().value;frames.clear();paint();assert.deepEqual(Array.from(selected[0]),[50,51,52],'preserve native current-page selection');assert.equal(checkbox.checked,true);assert.equal(checkbox.indeterminate,false);
 // Native activation clears the indeterminate flag and checks the input
 // before change: actual row selection must still make this a deselect action.
 for(const paginated of [true,false]){
  tree.hasAttribute=()=>paginated;tree.selectedIndices=[51];
  checkbox.checked=true;checkbox.indeterminate=false;checkbox.events.change();
  assert.equal(tree.selectedIndices.length,0,'clicking a partial checkbox clears selection');
  assert.equal(nativeClicks,1,'a partial click never invokes native select-all');
  tree.selectedIndices=paginated?[50,51,52]:Array.from({length:100},(_,i)=>i);
  checkbox.checked=false;checkbox.events.change();assert.equal(tree.selectedIndices.length,0,'a full selection also clears');
 }
 tree.hasAttribute=()=>true;
 refresh.events.click();assert.equal(calls[0][0],'download');assert.equal(calls[0][1][0],folder);assert.equal(calls.length,1,'Inbox download already performs the folder refresh');
 assert.equal(notice.hidden,false);assert.equal(refresh['data-gm-refresh-feedback'],'true');
 refresh.events.click();assert.equal(timers.size,1,'repeat clicks do not start overlapping downloads');assert.equal(listeners.length,1);
 const finish=timers.values().next().value;timers.clear();finish();
 assert.equal(notice.hidden,false,'animation timer must not dismiss ongoing refresh');assert.equal(refresh['data-gm-refresh-feedback'],undefined);
 listeners[0].OnStopRunningUrl(null,0);assert.equal(notice.hidden,true,'native completion dismisses feedback');
 folder.server.getNewMessages=()=>{throw Error('offline')};refresh.events.click();
 assert.equal(notice.hidden,true);assert.equal(timers.size,0);assert.equal(refresh.title,'offline');
 folder.server.getNewMessages=(_folder,_window,listener)=>listeners.push(listener);refresh.events.click();
 winEvents.folderURIChanged();assert.equal(notice.hidden,true,'leaving the folder cancels stale feedback');
 refresh.events.click();assert.equal(notice.hidden,false,'refresh is available again after navigation');
 listeners[1].OnStopRunningUrl(null,0);assert.equal(notice.hidden,false,'an old cancelled URL cannot hide the new notice');
 assert.equal(more.disabled,true);
 checkbox.events.change();controller.close();assert.equal(frames.size,0);
 assert.equal(timers.size,0);assert.equal(notice.removed,true);
 assert.equal(bar.removed,true);assert.equal(head.children[0].removed,true);
});

test('unpaginated Select all scope includes only viewport rows and excludes dummy group headers',()=>{
 const rows=[{index:0,top:-20,bottom:10},{index:1,top:10,bottom:30},{index:2,top:30,bottom:50},{index:3,top:50,bottom:80},{index:4,top:80,bottom:110}].map(row=>({...row,getBoundingClientRect:()=>row}));
 const tree={getBoundingClientRect:()=>({top:0,bottom:80}),querySelector:()=>({getBoundingClientRect:()=>({height:20})}),querySelectorAll:()=>rows};
 assert.deepEqual(Array.from(scope.visibleInboxIndices(tree,{getFlagsAt:index=>index===2?0x20000000:0})),[1,3]);
});

test('all accounts and folder types share Gmail columns and restore their saved layout on disable',()=>{
 const ids=['subjectCol','correspondentCol','dateCol','recipientCol','locationCol','selectCol','senderCol','attachmentCol','flaggedCol','threadCol','junkStatusCol'];
 const make=()=>ids.map((id,index)=>({id,hidden:!['subjectCol','correspondentCol','dateCol','locationCol'].includes(id),ordinal:index+1}));
 const calls=[],first=make(),pane={columns:first,updateColumns(simple){calls.push(simple)}};
 const win={threadPane:pane,gViewWrapper:{isSynthetic:false},document:{getElementById:()=>({reset(){}})}};
 const controller=scope.installUniformColumns(win);
 const expected=['selectCol','flaggedCol','senderCol','subjectCol','attachmentCol','dateCol'];
 for(const account of ['first','second'])for(const type of ['Inbox','Drafts','Sent','Trash','Archive','custom','search']){
  const columns=make();pane.columns=columns;win.gViewWrapper.isSynthetic=type==='search';pane.updateColumns(true);
  assert.deepEqual(columns.filter(column=>!column.hidden).map(column=>column.id),expected,account+' '+type);
  assert.equal(columns.find(column=>column.id==='threadCol').hidden,true,'threaded, watched and ignored status icons remain hidden in every folder');
  assert.equal(calls.at(-1),false,'changed column structure rebuilds the native template');
  pane.updateColumns(true);assert.equal(calls.at(-1),true,'unchanged layouts avoid unnecessary rebuilds');
 }
 const before=make();controller.close();assert.deepEqual(pane.columns,before);
});

test('folder switches reusing native column objects restore the current folder settings when disabled',()=>{
 const columns=[{id:'subjectCol',hidden:false,ordinal:1},{id:'selectCol',hidden:true,ordinal:2},{id:'dateCol',hidden:false,ordinal:3}];
 const calls=[],original=function(){calls.push('update')};
 const restore=function(){for(const column of this.columns){column.hidden=column.id!=='dateCol';column.ordinal=column.id==='dateCol'?1:2;}this.columns.sort((a,b)=>a.ordinal-b.ordinal);calls.push('restore')};
 const pane={columns,updateColumns:original,restoreColumnsState:restore};
 const win={gFolder:{URI:'account2/Sent'},threadPane:pane,document:{getElementById:()=>({reset(){}})}};
 const controller=scope.installUniformColumns(win);
 pane.restoreColumnsState();pane.updateColumns();
 assert.deepEqual(columns.filter(column=>!column.hidden).map(column=>column.id),['selectCol','subjectCol','dateCol']);
 controller.close();assert.equal(pane.updateColumns,original);assert.equal(pane.restoreColumnsState,restore);
 assert.deepEqual(columns.filter(column=>!column.hidden).map(column=>column.id),['dateCol']);
 assert.deepEqual(calls.slice(-2),['restore','update']);
});

test('selection menu predicates distinguish read and starred messages independently',()=>{
 const read={isRead:true,isFlagged:false},starred={isRead:false,isFlagged:true};
 for(const [mode,first,second] of [['all',true,true],['none',false,false],['read',true,false],['unread',false,true],['starred',false,true],['unstarred',true,false]]){
   assert.equal(scope.inboxSelectionMatches(read,mode),first);
   assert.equal(scope.inboxSelectionMatches(starred,mode),second);
 }
});

test('selection menu reuses native all/starred commands and native view flags without filtering',()=>{
 const tree={selectedIndices:[],hasAttribute:()=>false},commands=[],selections=[];
 const headers=[{isRead:true,isFlagged:false},{isRead:false,isFlagged:true},{isRead:false,isFlagged:false}];
 const win={document:{getElementById:()=>tree},gDBView:{rowCount:4,getFlagsAt:i=>i===3?0x20000000:0,getMsgHdrAt:i=>headers[i]},
 commandController:{isCommandEnabled:()=>true,doCommand(command){commands.push(command);tree.selectedIndices=command==='cmd_selectAll'?[0,1,2]:[1]}}};
 const reader={selectIndices(indices){tree.selectedIndices=indices;selections.push(Array.from(indices))}};
 scope.selectInboxMode(win,reader,'all');assert.deepEqual(commands,['cmd_selectAll']);assert.deepEqual(selections.at(-1),[0,1,2]);
 scope.selectInboxMode(win,reader,'starred');assert.deepEqual(commands,['cmd_selectAll','cmd_selectFlagged']);assert.deepEqual(selections.at(-1),[1]);
 for(const [mode,expected] of [['read',[0]],['unread',[1,2]],['unstarred',[0,2]],['none',[]]]){
  tree._gmSmartActionPending=true;scope.selectInboxMode(win,reader,mode);
  assert.equal(tree._gmSmartActionPending,false);assert.deepEqual(selections.at(-1),expected);
 }
 assert.equal(win.gDBView.rowCount,4,'selection does not filter or rebuild the native view');
});

test('toolbar checkbox reflects all, partial, empty and current-page selection',()=>{
 const view={rowCount:5,getFlagsAt:i=>i===2?0x20000000:0};
 const state=(selected,range)=>JSON.parse(JSON.stringify(scope.inboxSelectionState(view,selected,range)));
 assert.deepEqual(state([]),{checked:false,indeterminate:false});
 assert.deepEqual(state([0,1,3,4]),{checked:true,indeterminate:false});
 assert.deepEqual(state([1]),{checked:false,indeterminate:true});
 assert.deepEqual(state([3,4],{rowStart:3,rowEnd:5}),{checked:true,indeterminate:false});
 assert.deepEqual(state([0,3],{rowStart:3,rowEnd:5}),{checked:false,indeterminate:true});
 assert.deepEqual(state([0],{rowStart:3,rowEnd:5}),{checked:false,indeterminate:false});
});

test('draft references match exact message IDs and collapsed thread children, never subjects or unrelated references',()=>{
  const draft={messageId:'<draft>',numReferences:2,getStringReference:i=>['<root>','<reply>'][i]};
  assert.deepEqual([...scope.draftMessageIds(draft)],['draft','root','reply']);
  const ids=new Map([...scope.draftMessageIds(draft)].map(id=>[id,draft])),isDraft=folder=>folder?.draft===true;
  const header={messageId:'other',subject:'Same subject',folder:{}};
  const view={isContainer:()=>true,isContainerOpen:()=>false,getThreadContainingIndex:()=>({numChildren:2,getChildHdrAt:i=>i?{messageId:'reply',folder:{}}:header})};
  assert.equal(!!scope.draftRowTarget(header,view,0,ids,isDraft),true);
  view.isContainerOpen=()=>true;
  assert.equal(!!scope.draftRowTarget(header,view,0,ids,isDraft),false);
  assert.equal(!!scope.draftRowTarget({...header,messageId:'<root>'},view,0,ids,isDraft),true);
  assert.equal(!!scope.draftRowTarget({...header,folder:{draft:true}},view,0,new Map(),isDraft),true);
  assert.equal(!!scope.draftRowTarget({...header,numReferences:1,getStringReference:()=>'<root>'},view,0,ids,isDraft),false);
});

test('sender draft labels follow local save/delete notifications, locale, row recycling and cleanup',async()=>{
  class Node {
    constructor(text=''){this.events={};this.children=[];this.textContent=text;this.className='';this.parent=null;this.dataset={};}
    addEventListener(name,fn){this.events[name]=fn}
    get childNodes(){return this.children.slice()}
    append(...nodes){for(const node of nodes){node.remove();node.parent=this;this.children.push(node)}}
    prepend(...nodes){for(const node of nodes.reverse()){node.remove();node.parent=this;this.children.unshift(node)}}
    remove(){if(this.parent){this.parent.children=this.parent.children.filter(node=>node!==this);this.parent=null}}
    replaceWith(...nodes){const parent=this.parent,index=parent.children.indexOf(this);this.remove();for(const node of nodes)node.remove();parent.children.splice(index,0,...nodes);for(const node of nodes)node.parent=parent}
    querySelector(selector){for(const node of this.children){if(selector==='.'+node.className)return node;const found=node.querySelector(selector);if(found)return found}return null}
  }
  const row=new Node(),cell=new Node(),sender=new Node('Alice');row.index=0;cell.className='sendercol-column';cell.append(sender);row.append(cell);
  const head=new Node(),timers=new Map(),events={};let serial=0,listener,removed=false;const opened=[];
  const draftFolder={URI:'drafts',getUriForMsg:header=>'drafts#'+header.messageId,isSpecialFolder:()=>false,messages:[{messageId:'draft',numReferences:1,getStringReference:()=>'<original>'}]};
  const mail={compose:{OpenComposeWindow(...args){opened.push(args)}},accounts:{allIdentities:[{draftFolder:'drafts'}],allFolders:[draftFolder]},mfn:{addListener(value){listener=value},removeListener(value){assert.equal(value,listener);removed=true}}};
  const interfaces={nsIMsgCompType:{Draft:9},nsIMsgCompFormat:{Default:0},nsMsgFolderFlags:{Drafts:1024},nsIMsgFolderNotificationService:{msgAdded:1,msgsDeleted:2}};
  let header={messageId:'original',folder:{isSpecialFolder:()=>false}};
  const win={document:{head,createElement:()=>new Node(),querySelectorAll:()=>[row]},navigator:{language:'it-IT'},gDBView:{getMsgHdrAt:()=>header},
    setTimeout(fn){timers.set(++serial,fn);return serial},clearTimeout(id){timers.delete(id)},addEventListener(name,fn){events[name]=fn},removeEventListener(name){delete events[name]}};
  const controller=scope.installSenderDraftLabels(win,mail,interfaces);
  async function flush(){for(const header of draftFolder.messages)header.folder=draftFolder;for(const [id,fn] of [...timers]){timers.delete(id);await fn()}}
  await flush();assert.equal(row.querySelector('.gm-sender-draft').textContent,'Bozza');
  const incoming={URI:'inbox',isSpecialFolder:()=>false};
  for(let i=0;i<100;i++)listener.msgAdded({folder:incoming});
  listener.msgsDeleted([{folder:incoming}]);listener.msgsMoveCopyCompleted(true,[{folder:incoming}],incoming);
  assert.equal(timers.size,0,'unrelated mailbox events must not schedule draft scans');
  listener.msgsMoveCopyCompleted(true,[{folder:incoming}],draftFolder);
  assert.equal(timers.size,1,'moving into Drafts must refresh the index');await flush();

  const originalDraft=row.querySelector('.gm-sender-draft');controller.render(row);assert.equal(row.querySelector('.gm-sender-draft'),originalDraft,'unchanged draft marker retains its element');assert.equal(cell.children.length,1,'refresh wraps the sender only once');
  assert.deepEqual(row.querySelector('.gm-sender-draft').events,{},'draft label is plain text');
  const click=()=>controller.openRow(row);
  const resumed=[];scope.resumeInlineDraft=async(_win,draft,placement)=>{resumed.push([draft,placement])};
  assert.equal(click(),true);assert.equal(opened.length,0,'drafts no longer open the classic window');assert.equal(resumed[0][0],draftFolder.messages[0]);assert.equal(resumed[0][1].presentation,'floating','drafts open in the mini composer');
  draftFolder.messages=[{messageId:'replacement',numReferences:1,getStringReference:()=>'<original>'}];listener.msgAdded();await flush();click();assert.equal(resumed[1][0].messageId,'replacement','autosave opens the replacement draft');
  win.navigator.language='en-US';controller.render(row);assert.equal(row.querySelector('.gm-sender-draft').textContent,'Draft');
  header={messageId:'unrelated',folder:{isSpecialFolder:()=>false}};controller.render(row);
  assert.equal(row.querySelector('.gm-sender-draft'),null);assert.equal(cell.children[0],sender);assert.equal(click(),false,'messages without drafts open normally');
  header.messageId='original';controller.render(row);assert.ok(row.querySelector('.gm-sender-draft'));
  draftFolder.messages=[];listener.msgsDeleted();await flush();assert.equal(row.querySelector('.gm-sender-draft'),null);
  draftFolder.messages=[{messageId:'draft',numReferences:1,getStringReference:()=>'<original>'}];listener.msgAdded();await flush();
  assert.ok(row.querySelector('.gm-sender-draft'));
  mail.headerParser={parseDecodedHeader:value=>value.split(',').filter(Boolean).map(part=>({name:part.trim()==='no-reply@x'?'No Reply':'',email:part.trim()}))};
  header={messageId:'reply',numReferences:1,getStringReference:()=>'<original>',recipients:'no-reply@x',folder:draftFolder};controller.render(row);
  assert.equal(row.querySelector('.gm-draft-recipient').textContent,'No Reply','reply drafts show the other party');assert.equal(row.querySelector('.gm-draft-sender-name').hidden,true,'the draft author is hidden');
  header={messageId:'new',numReferences:0,recipients:'a@x,b@x,c@x',folder:draftFolder};controller.render(row);
  assert.equal(row.querySelector('.gm-draft-recipient'),null,'new drafts show only the Draft label');assert.equal(row.querySelector('.gm-draft-sender-name').hidden,true);
  header={messageId:'original',folder:{isSpecialFolder:()=>false}};controller.render(row);assert.equal(row.querySelector('.gm-draft-sender-name').hidden,false,'conversation rows keep the native sender');
  // Where the row lists its people, the draft joins them instead of replacing them.
  const savedRender=scope.renderConversationParticipants,lists=[];
  scope.renderConversationParticipants=(_win,target,messages)=>{assert.equal(target,row);lists.push(scope.withSavedDraft(row,messages).map(item=>item.messageId).join());};
  try{
    const people=[header,{messageId:'second'}];let changes=0;row._gmDraftChanged=()=>changes++;
    scope.participantSettings.set(row,{});scope.participantMessages.set(row,people);
    controller.render(row);assert.equal(row.querySelector('.gm-sender-draft'),null);assert.deepEqual(lists,['original,second,draft']);
    assert.equal(changes,1,'the preview is chosen again');
    controller.render(row);assert.equal(lists.length,1,'an unchanged draft is not drawn again');assert.equal(changes,1);
    assert.equal(scope.withSavedDraft(row,[{messageId:'other'}]).length,1,'a reused row does not inherit the draft');
    const both=scope.withSavedDraft(row,[{messageId:'draft',folder:{URI:'all mail'}},...people]);
    assert.equal(both.length,3,'a draft already listed is not repeated');
    assert.equal(both[0].folder,draftFolder,'the copy in All Mail is recognized as the same draft');
    draftFolder.messages=[];listener.msgsDeleted();await flush();assert.equal(lists.at(-1),'original,second');
    draftFolder.messages=[{messageId:'draft',numReferences:1,getStringReference:()=>'<original>'}];
  }finally{scope.renderConversationParticipants=savedRender;scope.participantSettings.delete(row);scope.participantMessages.delete(row);}
  listener.msgAdded();await flush();assert.ok(row.querySelector('.gm-sender-draft'));
  row.dataset.properties='dummy';controller.render(row);assert.equal(row.querySelector('.gm-sender-draft'),null);
  row.dataset.properties='';controller.render(row);listener.msgAdded();controller.close();
  assert.equal(removed,true);assert.equal(timers.size,0);assert.equal(head.children.length,0);assert.equal(cell.children[0],sender);assert.equal(row.querySelector('.gm-sender-draft'),null);
});

test('thread counts show the total for collapsed threads and clear when rows are reused',()=>{
  let badge,container=true,open=false,count=27;
  const sender={append(node){badge=node}};
  const row={index:4,dataset:{},querySelector(selector){
    return selector==='.gm-thread-count'?badge:sender;
  }};
  const win={
    document:{createElement(){return {remove(){badge=undefined}}}},
    gDBView:{
      isContainer:()=>container,
      isContainerOpen:()=>open,
      getThreadContainingIndex(index){assert.equal(index,row.index);return {numChildren:count}},
    },
  };
  scope.renderThreadCount(win,row);
  assert.equal(badge.className,'gm-thread-count');
  assert.equal(badge.textContent,'27');
  row.index=5;
  container=false;
  scope.renderThreadCount(win,row);
  assert.equal(badge,undefined);
  container=true;
  count=1;
  scope.renderThreadCount(win,row);
  assert.equal(badge,undefined);
  count=10;
  scope.renderThreadCount(win,row);
  assert.equal(badge.textContent,'10');
  open=true;
  scope.renderThreadCount(win,row);
  assert.equal(badge,undefined);
});

test('inline thread expansion is off by default and can be restored live',()=>{
  const events=new Map(),calls=[];
  const tree={
    expandRowAtIndex(){calls.push('expand');return 2},
    collapseRowAtIndex(){},
    toggleAttribute(name,value){assert.equal(name,'data-gm-hide-thread-arrows');this.hidden=value},
    removeAttribute(){this.hidden=false},
    addEventListener(name,fn){events.set(name,fn)},
    removeEventListener(name){events.delete(name)},
  };
  const win={document:{getElementById:()=>tree},commandController:{doCommand:name=>calls.push(name)}};
  const controller=scope.installThreadToggles(win);
  assert.equal(tree.hidden,true);
  assert.equal(tree.expandRowAtIndex(0),0);
  win.commandController.doCommand('cmd_expandAllThreads');
  win.commandController.doCommand('cmd_openMessage');
  assert.deepEqual(calls,['cmd_openMessage']);
  const stopped=[];
  for(const key of ['ArrowRight','Enter']){
    events.get('keydown')({key,target:{},preventDefault(){},stopImmediatePropagation(){stopped.push(key)}});
  }
  assert.deepEqual(stopped,['ArrowRight']);
  controller.setEnabled(true);
  assert.equal(tree.hidden,false);
  assert.equal(tree.expandRowAtIndex(0),2);
  win.commandController.doCommand('cmd_expandAllThreads');
  assert.deepEqual(calls,['cmd_openMessage','expand','cmd_expandAllThreads']);
  controller.close();
  assert.equal(events.size,0);
});

test('hidden thread arrows leave no layout space before inline labels',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8');
  assert.match(source,/#threadTree\[data-gm-hide-thread-arrows\] tr:not\(\[data-properties~="dummy"\]\) \.twisty \{ display: none !important; \}/);
});

test('colored markers cycle in configured order and clear the native flag on a later click',()=>{
  let marker='',now=0;
  const flags=[],events={};
  const message={messageKey:1,isFlagged:false,getStringProperty:()=>marker,setStringProperty(_key,value){marker=value}};
  message.folder={URI:'mailbox://test',markMessagesFlagged([header],value){header.isFlagged=value;flags.push(value)}};
  const properties=new Map(),styleWrites=[];
  const button={dataset:{},style:{removeProperty(key){styleWrites.push(key);properties.delete(key)},setProperty(key,value){styleWrites.push(key);properties.set(key,value)},getPropertyValue(key){return properties.get(key)||''}},removeAttribute(){delete this.dataset.gmStar}};
  const row={index:0,dataset:{},querySelector:()=>button};
  const tree={querySelectorAll:()=>[row],addEventListener(name,fn){events[name]=fn},removeEventListener(){}};
  const win={document:{getElementById:()=>tree},gDBView:{getMsgHdrAt:()=>message}};
  const originalDate=scope.Date;
  scope.Date={now:()=>now};
  try{
    const controller=scope.installColoredStars(win,{enabled:true,order:['blue-star','red-star']});
    styleWrites.length=0;controller.render(row);controller.render(row);
    assert.deepEqual(styleWrites,[],'unchanged row refreshes must not unload the marker image');
    const click=()=>events.click({button:0,target:{closest:()=>({closest:()=>row})},preventDefault(){},stopImmediatePropagation(){}});
    click();assert.equal(marker,'blue-star');assert.equal(message.isFlagged,true);
    now=100;click();assert.equal(marker,'red-star');assert.deepEqual(flags,[true]);
    now=1100;click();assert.equal(marker,'blue-star','a deliberate repeat after one second still cycles');
    let prevented=0;events.dblclick({button:0,target:{closest:()=>button},preventDefault(){prevented++},stopImmediatePropagation(){prevented++}});
    assert.equal(prevented,2,'native double-click must not reopen the message');
    now=3000;click();assert.equal(marker,'');assert.deepEqual(flags,[true,false]);
    controller.configure({enabled:true,order:['red-star','blue-star']});
    click();assert.equal(marker,'red-star');
    controller.configure({enabled:false});assert.equal(button.dataset.gmStar,undefined);
    assert.equal(message.isFlagged,true);
    controller.close();
  }finally{scope.Date=originalDate;}
});

test('star lists can reorder, activate and remove markers while retaining one active marker',()=>{
  const order=['yellow-star','blue-star','red-star'];
  const moved=scope.gmMoveStar(order,'red-star',true,'yellow-star');
  assert.deepEqual(Array.from(moved),['red-star','yellow-star','blue-star']);
  const removed=scope.gmMoveStar(moved,'yellow-star',false);
  assert.deepEqual(Array.from(removed),['red-star','blue-star']);
  assert.deepEqual(Array.from(scope.gmMoveStar(removed,'green-star',true,'blue-star')),['red-star','green-star','blue-star']);
  assert.deepEqual(Array.from(scope.gmMoveStar(['blue-star'],'blue-star',false)),['blue-star']);
});

for(const spacesVisible of [false,true])test(`folder menu respects Spaces visibility (${spacesVisible}) without changing native width`,()=>{
  const attributes=new Map(),events=new Map(),animations=[];
  const button={setAttribute:(key,value)=>attributes.set(key,value),
    addEventListener:(name,fn)=>events.set(name,fn),remove(){this.removed=true}};
  const logo={},wordmark={};
  const brand={append(...nodes){assert.deepEqual(nodes,[logo,wordmark])},remove(){this.removed=true}};
  let spanCount=0,cancelled=0;
  const pane={getBoundingClientRect(){return {left:attributes.get('data-gm-folder-pane-closed')?64:260,top:0,width:640}},animate(frames){animations.push(frames);return {cancel(){cancelled++}}}};
  const body={append(...nodes){assert.deepEqual(nodes,[button,brand])},toggleAttribute:(key,value)=>attributes.set(key,value),
    removeAttribute:key=>attributes.delete(key),
    animate(frames){animations.push(frames);return {cancel(){}}}};
  const splitter={isCollapsed:false,width:260,toggleCollapsed(){this.isCollapsed=!this.isCollapsed}};
  let reduced=false,notify;
  const spaces={hidden:!spacesVisible};
  const win={
    top:{document:{getElementById:id=>id==='spacesToolbar'?spaces:null}},
    document:{body,createElement:tag=>tag==='img'?logo:tag==='span'?(spanCount++===0?brand:wordmark):button,getElementById:id=>id==='folderPaneSplitter'?splitter:id==='threadPane'?pane:{}},
    MutationObserver:class{constructor(callback){notify=callback}observe(){}disconnect(){}},
    getComputedStyle:()=>({gridTemplateColumns:splitter.isCollapsed?'0px 900px':'260px 640px'}),
    matchMedia:()=>({matches:reduced}),
  };
  const controller=scope.installFolderPaneToggle(win);
  assert.equal(attributes.get('aria-expanded'),'true');
  events.get('click')();
  assert.equal(splitter.isCollapsed,false);
  assert.equal(attributes.get('aria-expanded'),'false');
  assert.equal(attributes.get('data-gm-folder-pane-closed'),true);
  assert.equal(attributes.get('data-gm-spaces-visible'),spacesVisible);
  spaces.hidden=!spaces.hidden;notify();
  assert.equal(attributes.get('data-gm-spaces-visible'),!spacesVisible);
  assert.equal(animations.length,1);
  assert.equal(animations[0][0].transform,'translate(196px, 0px)');
  assert.equal(animations[0][1].transform,'translate(0px, 0px)');
  assert.equal(animations[0][0].gridTemplateColumns,undefined,'mail layout is never animated');
  reduced=true;
  events.get('click')();
  assert.equal(splitter.isCollapsed,false);
  assert.equal(splitter.width,260);
  assert.equal(animations.length,1,'reduced motion skips the transition');
  assert.equal(cancelled,1,'a new toggle cancels the previous transition');
  splitter.toggleCollapsed();notify();
  assert.equal(attributes.get('aria-expanded'),'false');
  controller.close();
  assert.equal(button.removed,true);
  assert.equal(logo.alt,'');assert.equal(wordmark.textContent,'Thunder-G');
  assert.equal(brand.removed,true);
});

test('sidebar toggle overrides native minimum sizes and draws three visible bars',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8');
  const rule=source.match(/\.gm-folder-pane-toggle \{([^}]+)\}/)[1];
  for(const axis of ['inline','block'])assert.match(rule,new RegExp('min-'+axis+'-size: 32px !important'));
  assert.match(rule,/border-radius: 50% !important/);
  assert.match(source,/box-shadow: 0 -4px currentColor, 0 4px currentColor/);
});

test('settings gear sits immediately after Quick Filter and opens settings once per click',()=>{
  const events=new Map(),attrs=new Map();
  let inserted,opens=0;
  const button={setAttribute:(key,value)=>attrs.set(key,value),
    addEventListener:(name,fn)=>events.set(name,fn),
    removeEventListener:name=>events.delete(name),remove(){this.removed=true}};
  const filter={after(node){inserted=node}};
  const doc={getElementById:id=>id==='threadPaneQuickFilterButton'?filter:null,createElement:()=>button};
  const control=scope.installInboxSettingsButton(doc,()=>opens++);
  assert.equal(inserted,button);
  assert.equal(attrs.get('aria-label'),'Thunder-G settings');
  events.get('click')();
  assert.equal(opens,1);
  control.close();
  assert.equal(button.removed,true);
  assert.equal(events.size,0);
});

test('thread preview prefers first unread and falls back to latest when all are read',()=>{
  const root={isRead:true,dateInSeconds:10},unread={isRead:false,dateInSeconds:20},latest={isRead:true,dateInSeconds:30};
  const messages=[root,unread,latest];
  const view={getThreadContainingIndex:()=>({numChildren:messages.length,getChildHdrAt:i=>messages[i]})};
  assert.equal(scope.threadPreviewHeader(view,0,root),unread);
  unread.isRead=true;
  assert.equal(scope.threadPreviewHeader(view,0,root),latest);
  root.isRead=false;
  assert.equal(scope.threadPreviewHeader(view,1,unread),root);
});

test('local extraction retries empty text with a fresh bounded larger stream',()=>{
  const sizes=[];let closed=0;
  const header={folder:{getMsgInputStream:()=>({close(){closed++}}),
    getMsgTextFromStream(_stream,_charset,size){sizes.push(size);return size===262144?'Recovered body':''}}};
  assert.equal(scope.localMessagePreview(header),'Recovered body');
  assert.deepEqual(sizes,[16384,262144]);
  assert.equal(closed,2);
});

test('uncached unread inbox preview uses native fetch and ignores a recycled row',()=>{
  let listener,preview='',current=true,ready=0;
  const timers=[];
  const header={isRead:false,messageKey:7,getStringProperty:()=>preview,
    folder:{URI:'imap://inbox',fetchMsgPreviewText(keys,callback){
      assert.equal(keys[0],7);listener=callback;return true;
    }}};
  const queue=scope.createPreviewQueue({setTimeout:fn=>timers.push(fn),clearTimeout(){}});
  assert.equal(queue.get(header,()=>current,()=>ready++,true),'');
  timers.shift()();
  assert.ok(listener);
  current=false;
  let replacement=0;
  queue.get(header,()=>true,()=>replacement++,true);
  preview='Unread reply body';
  listener.OnStopRunningUrl();
  assert.equal(ready,0);
  assert.equal(replacement,1,'refilling the same row retains the in-flight result');
  assert.equal(queue.get(header,()=>true,()=>{},true),'Unread reply body');
  queue.close();
});

test('preview trimming is opt-in, skips lines, and removes only a leading literal banner',()=>{
  const original='Server banner\nSecond line\nActual body';
  assert.equal(scope.trimPreviewText(original,scope.previewTextSettings(null)),original);
  assert.equal(scope.trimPreviewText(original,scope.previewTextSettings({enabled:true,lines:2})),'Actual body');
  const settings=scope.previewTextSettings({enabled:true,text:'E-MAIL EXTERNE ¦ Attention aux liens et pièces jointes'});
  assert.equal(scope.trimPreviewText('E-MAIL EXTERNE ¦ Attention aux liens et pièces jointes Hello',settings),'Hello');
  assert.equal(scope.trimPreviewText('Body mentions E-MAIL EXTERNE',settings),'Body mentions E-MAIL EXTERNE');
  assert.equal(scope.trimPreviewText('First\r\nBanner\nBody',scope.previewTextSettings({enabled:true,lines:1,text:'Banner'})),'Body');
});

test('line trimming reads raw local text before whitespace normalization',()=>{
  const header={getStringProperty:()=> 'Collapsed cached banner body',folder:{
    getMsgInputStream:()=>({close(){}}),
    getMsgTextFromStream:()=> 'Server warning\nMessage body',
  }};
  assert.equal(scope.localMessagePreview(header,scope.previewTextSettings({enabled:true,lines:1})),'Message body');
  assert.equal(scope.localMessagePreview(header),'Collapsed cached banner body');
});

test('resolved cross-folder totals replace folder-local counts, including a single Inbox message',()=>{
  let badge,container=true,level=0;
  const sender={append(node){badge=node}};
  const row={index:0,dataset:{},querySelector:selector=>selector==='.gm-thread-count'?badge:sender};
  const win={document:{createElement:()=>({remove(){badge=undefined}})},gDBView:{
    isContainer:()=>container,isContainerOpen:()=>false,getLevel:()=>level,getThreadContainingIndex:()=>({numChildren:2})}};
  scope.renderThreadCount(win,row,6);assert.equal(badge.textContent,'6');
  container=false;scope.renderThreadCount(win,row,6);assert.equal(badge.textContent,'6');
  scope.renderThreadCount(win,row,1);assert.equal(badge,undefined,'logical duplicates do not inflate the count');
  level=1;scope.renderThreadCount(win,row,6);assert.equal(badge,undefined,'expanded child rows have no conversation badge');
});

test('conversation participants follow Gmail: full name alone, short names, "..", me and per-person bold',()=>{
  const addresses={
    sonia:{name:'Sonia Ben Mokhtar',email:'sonia@example.org'},
    mathis:{name:'Mathis Morais',email:'mathis@example.org'},
    etienne:{name:'Etienne Riviere',email:'etienne@example.org'},
    matthieu:{name:'Matthieu Bettinger',email:'matthieu@example.org'},
    me:{name:'Valerio Schiavoni',email:'Me@Example.org'},
    rabellino:{name:'Rabellino Sergio',email:'rabellino@example.org'},
    christos:{name:'Dimitrakakis, Christos',email:'d@example.org'},
    bare:{name:'',email:'noreply@hotcrp.example'},
  };
  const parser={parseDecodedHeader:value=>[addresses[value]]};
  const options={parser,isMe:email=>email==='me@example.org',meLabel:'me'};
  let time=0;const message=(author,read=true,extra={})=>({author,isRead:read,dateInSeconds:++time,messageId:'m'+time,...extra});
  const view=summary=>summary.items.map(item=>item.gap?'..':(item.unread?item.label.toUpperCase():item.label)).join(' ');
  const summary=messages=>scope.gmailConversationParticipants(messages,options);
  // One person: full display name, bold while anything is unread.
  assert.equal(view(summary([message('bare'),message('bare',false)])),'NOREPLY','without a display name the address is shown without its domain');
  assert.equal(view(summary([message('rabellino'),message('rabellino')])),'Rabellino Sergio');
  // Whoever started the conversation stays first; the others follow by latest message.
  assert.equal(view(summary([message('sonia'),message('mathis',false)])),'Sonia MATHIS');
  assert.equal(view(summary([message('mathis'),message('sonia'),message('mathis')])),'Mathis Sonia');
  assert.equal(view(summary([message('christos'),message('rabellino')])),'Christos Rabellino','surname-first names use the given name after the comma');
  assert.equal(view(summary([message('mathis'),message('sonia'),message('me'),message('mathis',false)])),
    'Mathis .. me MATHIS','a new reply from whoever started the conversation repeats the name in bold');
  // First, "..", then the most recent that fit, including "me".
  const long=[message('sonia'),message('etienne'),message('matthieu'),message('me'),message('mathis',false)];
  const result=summary(long);
  assert.equal(view(result),'Sonia .. me MATHIS');assert.equal(result.count,5);
  assert.equal(result.title,'Sonia Ben Mokhtar, Etienne Riviere, Matthieu Bettinger, me, Mathis Morais');
  const exchange=[message('sonia'),message('matthieu'),message('etienne'),message('sonia',false),message('me')];
  // Gmail still lists later read messages that fit, as in "Anna .. **Hugo** .. Luca".
  assert.equal(view(summary(exchange)),'Sonia .. SONIA me');
  exchange[3].isRead=true;
  assert.equal(view(summary(exchange)),'Sonia .. Etienne me','a read reply does not repeat the opening sender: Gmail shows "Quinto, Piera, me"');
  exchange[0].isRead=false;
  assert.equal(view(summary(exchange)),'SONIA .. Etienne me');
  // A saved draft appears as a trailing "Draft" marker, never as "me", and still counts.
  const draftFolder={isSpecialFolder:()=>true};
  const withDraft=scope.gmailConversationParticipants([message('bare'),message('me',true,{folder:draftFolder})],{...options,isDraft:m=>!!m.folder?.isSpecialFolder(),draftLabel:'Draft'});
  assert.equal(withDraft.items.map(item=>item.label).join(', '),'noreply, Draft');assert.equal(withDraft.items[1].draft,true);assert.equal(withDraft.count,2);
  // Copies of one message in several folders count once; any unread copy counts.
  const copy={...long[1],isRead:false};
  assert.equal(summary([...long,copy]).count,5);
  assert.equal(view(summary([long[0],copy,long[1]])),'Sonia ETIENNE');
  // Order follows dates, not the order the folders returned them.
  assert.equal(view(summary([message('mathis'),{...message('sonia'),dateInSeconds:0}])),'Sonia Mathis');
});

test('lone senders use Gmail\'s 20 character limit and drop the domain of a bare address',()=>{
  for(const [name,label] of [
    ['Ricardo Info','Ricardo Info'],['hello@milicia.dev','hello'],
    ['NO-REPLY-postcardcreator@post.ch','NO-REPLY-postcardcr.'],
    ['Valerio Schiavoni (Google Docs)','Valerio Schiavoni (.'],['Twenty characters ok','Twenty characters ok'],['',''],
    ['a@b','a@b'],['😀'.repeat(11),'😀'.repeat(9)+'.'],
  ])assert.equal(scope.gmailSenderLabel(name),label);
});

test('Thunderbird settings for sender names and plain text reading are respected',()=>{
  const saved=scope.Services,values={};
  const prefs=(name,fallback)=>values[name] ?? fallback;
  const one=[{author:'x',messageId:'a',dateInSeconds:1},{author:'x',messageId:'b',dateInSeconds:2}];
  const name=()=>scope.gmailConversationParticipants(one,{parser:{parseDecodedHeader:()=>[{name:'Valerio Schiavoni (Docs)',email:'v@example.org'}]}}).items[0].label;
  const plain={contentType:'text/plain',body:'Plain body'},html={contentType:'text/html',body:'<p>HTML body</p>'};
  const body=()=>scope.extractMimeBody({contentType:'multipart/alternative',parts:[plain,html]},null).trim();
  try{
    scope.Services={prefs:{getIntPref:prefs,getBoolPref:prefs}};
    for(const format of [0,1]){values['mail.addressDisplayFormat']=format;assert.equal(name(),'Valerio Schiavoni (Docs)');}
    values['mail.addressDisplayFormat']=2;assert.equal(name(),'Valerio Schiavoni (.');
    assert.equal(body(),'HTML body');
    values['mailnews.display.html_as']=3;assert.equal(body(),'HTML body','Simple HTML still reads the HTML version');
    values['mailnews.display.html_as']=1;assert.equal(body(),'Plain body');
    values['mailnews.display.html_as']=0;values['mailnews.display.prefer_plaintext']=true;assert.equal(body(),'Plain body');
    let timers=0;const queue=scope.createPreviewQueue({setTimeout(){return ++timers;},clearTimeout(){}});
    const header={messageKey:1,messageSize:10,getStringProperty:()=>'Plain body',folder:{URI:'imap://x/INBOX'}};
    assert.equal(queue.get(header,()=>true,()=>{},true),'Plain body');assert.equal(timers,0,'no HTML pass for plain text readers');
    values['mailnews.display.prefer_plaintext']=false;queue.get(header,()=>true,()=>{},true);assert.equal(timers,1);queue.close();
  }finally{if(saved===undefined)delete scope.Services;else scope.Services=saved;}
});

test('previews decode accented entities and drop drawn separators',()=>{
  const preview=(text,subject='')=>scope.cachedMessagePreview({subject,getStringProperty:()=>text});
  assert.equal(preview('Dom P&eacute;rignon | Fj&auml;llr&auml;ven | &Eacute;t&eacute; | 5 &euro; &amp; co &bogus;'),
    'Dom Pérignon | Fjällräven | Été | 5 € & co &bogus;');
  assert.equal(preview('Meno di un\'ora alla scadenza ....................... GALAXUS'),'Meno di un\'ora alla scadenza GALAXUS');
  assert.equal(preview('+++ Your online purchase from SBB ++ Section 1: Editorial','Your online purchase from SBB'),'Section 1: Editorial');
  assert.equal(preview('Prezzo ridotto! - - - - - - - GALAXUS'),'Prezzo ridotto! GALAXUS');
  assert.equal(preview('- one - two - three'),'- one - two - three','list markers stay');
  assert.equal(preview('80 m&sup2; e &frac12;'),'80 m² e ½');
  for(const kept of ['Frigorifero classe A+++ in offerta','Notepad ++ tool','Sum: 1 ++ 2'])assert.equal(preview(kept),kept);
  assert.equal(preview('Learn C++ and wait... then 1+1'),'Learn C++ and wait... then 1+1','ordinary dots and plus signs stay');
});

test('previews never end in half a character',()=>{
  const preview=(text,settings)=>scope.cachedMessagePreview({getStringProperty:()=>text},settings);
  assert.equal(preview('Now available. \u034f\u200c \ufffd'),'Now available.');
  assert.equal(preview('Now available. \ufffd',{smartCrop:false}),'Now available.');
  const cropped=preview('a'.repeat(238)+'😀😀 fine');
  assert.equal(cropped,'a'.repeat(238)+'…');
  assert.equal(preview('a'.repeat(239)+'😀😀',{smartCrop:false}),'a'.repeat(239));
  assert.equal(preview('Party 😀'),'Party 😀');
});

test('participants match the lists Gmail showed for the same conversations and read states',()=>{
  const people={A:'Anna Alfa',B:'Bruno Beta',C:'Carla Ciano',D:'Dario Delta',E:'Elena Eco',F:'Fabio Fox',G:'Gina Golf',H:'Hugo Hotel',
    I:'Ivo Test',L:'Luca Test',Q:'Quinto Quarzo',P:'Piera Pino',M:'Massimiliano Test',N:'Bartolomea Test',O:'Alessandro Test',
    a:'Al Test',b:'Bo Test',c:'Cy Test',d:'Di Test',e:'Ed Test',f:'Fi Test',g:'Gu Test',h:'Hu Test',i:'Ix Test',j:'Jo Test',k:'Ko Test',m:'Me Myself'};
  const options={parser:{parseDecodedHeader:value=>[{name:people[value],email:value.charCodeAt(0)+'@example.com'}]},
    isMe:email=>email==='109@example.com',meLabel:'me'};
  // One letter per message, oldest first; unread lists message positions from 1.
  const show=(senders,unread=[])=>{
    const {items}=scope.gmailConversationParticipants([...senders].map((author,i)=>(
      {author,messageId:'m'+i,dateInSeconds:i+1,isRead:!unread.includes(i+1)})),options);
    return items.map((item,i)=>item.gap?' ..':(i?(items[i-1].gap?' ':', '):'')+(item.unread?`*${item.label}*`:item.label)).join('');
  };
  const from=(first,last)=>Array.from({length:last-first+1},(_,i)=>first+i);
  for(const [senders,unread,expected] of [
    ['ABCDEFGH',[],'Anna .. Gina, Hugo'],
    ['ABCDEFGH',from(1,8),'*Anna* .. *Gina*, *Hugo*'],
    ['ABCDEFGH',from(3,8),'Anna .. *Carla* ..'],
    ['ABCDEFGH',from(6,8),'Anna .. *Fabio* ..'],
    ['ABCDEFGH',from(7,8),'Anna .. *Gina*, *Hugo*'],
    ['ABCDEFGH',[8],'Anna .. Gina, *Hugo*'],
    ['ABCDEFGHIL',[8],'Anna .. *Hugo* .. Luca'],
    ['ABCD',from(1,4),'*Anna* .. *Carla*, *Dario*'],
    ['ABCD',from(2,4),'Anna, *Bruno* .. *Dario*'],
    ['ABCADmBE',[],'Anna .. Bruno, Elena'],
    ['QmPmQP',[],'Quinto, me, Piera'],
    ['QmPmQP',from(1,6),'*Quinto*, *me*, *Piera*'],
    ['QmPmQP',from(4,6),'Quin. .. *me* .. *Piera*'],
    ['QmPmQP',from(5,6),'Quinto .. *Quinto* ..'],
    ['QmPmQ',[],'Quinto, Piera, me'],
    ['QmPmQ',from(4,5),'Quinto .. *me*, *Quinto*'],
    ['abcdefgh',[],'Al .. Ed, Fi, Gu, Hu'],
    ['abcdefgh',from(3,8),'Al .. *Cy* .. *Gu*, *Hu*'],
    ['abcdefghijk',from(3,8),'Al .. *Cy* .. Jo, Ko'],
    ['MNO',[],'Massimi. .. Alessan.'],
    ['MmN',[],'Massimi. .. Bartolo.'],
    ['ama',[],'Al, me'],
    ['ama',[3],'Al, me, *Al*'],
    ['abab',[],'Al, Bo'],
    ['abab',[4],'Al, *Bo*'],
    ['abcb',[],'Al, Cy, Bo'],
    ['abcb',[4],'Al, Cy, *Bo*'],
    ['abcb',from(2,4),'Al, *Bo*, *Cy*'],
    ['aab',from(2,3),'Al, *Al*, *Bo*'],
    ['aa',[2],'*Al Test*'],
  ])assert.equal(show(senders,unread),expected,`${senders} with ${unread.join() || 'nothing'} unread`);
});

test('participant summaries hide Thunderbird\'s bare sender text, keep the count last and restore the cell',()=>{
  // Minimal DOM: Thunderbird's fillRow writes the sender with cell.textContent.
  class Text{constructor(value){this.nodeType=3;this.data=value;this.parentNode=null}get textContent(){return this.data}
    replaceWith(...nodes){this.parentNode.replaceChild(this,nodes)}remove(){this.parentNode?.removeChild(this)}}
  class Element{
    constructor(tag){this.nodeType=1;this.tagName=tag;this.childNodes=[];this.attributes=new Map();this.className='';this.title='';this.parentNode=null}
    get textContent(){return this.childNodes.map(node=>node.textContent).join('')}
    set textContent(value){for(const node of this.childNodes)node.parentNode=null;this.childNodes=[];if(value!=='')this.append(new Text(value))}
    setAttribute(k,v){this.attributes.set(k,v)}
    detach(node){node.parentNode?.removeChild(node)}
    removeChild(node){this.childNodes=this.childNodes.filter(child=>child!==node);node.parentNode=null}
    append(...nodes){for(const node of nodes){const item=typeof node==='string'?new Text(node):node;this.detach(item);item.parentNode=this;this.childNodes.push(item)}}
    insertBefore(node,before){this.detach(node);node.parentNode=this;const i=this.childNodes.indexOf(before);this.childNodes.splice(i<0?this.childNodes.length:i,0,node)}
    replaceChild(old,nodes){const i=this.childNodes.indexOf(old);old.parentNode=null;for(const node of nodes)this.detach(node);this.childNodes.splice(this.childNodes.indexOf(old)<0?i:this.childNodes.indexOf(old),1,...nodes);for(const node of nodes)node.parentNode=this}
    replaceWith(...nodes){this.parentNode.replaceChild(this,nodes)}
    remove(){this.parentNode?.removeChild(this)}
    matches(selector){return selector.split(',').some(part=>part.trim()==='.'+this.className || part.trim().slice(1)===this.className.split(' ').find(c=>'.'+c===part.trim()))}
    querySelectorAll(selector){const found=[];for(const node of this.childNodes){if(node.nodeType!==1)continue;if(node.matches(selector))found.push(node);found.push(...node.querySelectorAll(selector))}return found}
    querySelector(selector){return this.querySelectorAll(selector)[0] || null}
  }
  const doc={createElement:tag=>new Element(tag),createTextNode:value=>new Text(value)};
  const row=new Element('tr');row.dataset={};const cell=new Element('td');cell.className='sendercol-column';row.append(cell);
  cell.textContent='ncrooks@berkeley.edu';
  const count=doc.createElement('span');count.className='gm-thread-count';count.textContent='3';cell.append(count);
  const parser={parseDecodedHeader:value=>[{name:value==='me'?'Valerio':value.includes('@')?'':value+' Crooks',email:value.includes('@')?value:value+'@example.org'}]};
  const messages=[{author:'ncrooks@berkeley.edu',isRead:true,dateInSeconds:1,messageId:'a'},{author:'Natacha',isRead:false,dateInSeconds:2,messageId:'b'},{author:'me',isRead:true,dateInSeconds:3,messageId:'c'}];
  const options={parser,isMe:email=>email==='me@example.org',meLabel:'me'};
  scope.renderConversationParticipants({document:doc},row,messages,options);
  const [wrapper,list,badge]=cell.childNodes;
  assert.equal(wrapper.className,'gm-native-thread-sender','the bare native text is wrapped so CSS can hide it');
  assert.equal(wrapper.textContent,'ncrooks@berkeley.edu');
  assert.equal(list.className,'gm-participants');assert.equal(list.textContent,'ncrooks, Natacha, me','names are separated');
  assert.equal(badge,count,'the message count stays after the names');
  assert.equal(list.childNodes[2].attributes.get('data-gm-unread'),'true');
  // Rendering again (an async conversation update) must not nest or duplicate.
  scope.renderConversationParticipants({document:doc},row,messages,options);
  assert.equal(cell.querySelectorAll('.gm-native-thread-sender').length,1);assert.equal(cell.querySelectorAll('.gm-participants').length,1);
  assert.equal(cell.childNodes[0].textContent,'ncrooks@berkeley.edu');
  assert.equal(cell.querySelector('.gm-participants'),list,'unchanged async updates retain participant nodes');
  let draw;
  row.index=0;row.hasAttribute=()=>false;row.toggleAttribute=()=>{};
  row._gmResolvedConversation=messages;
  const tree={querySelectorAll:()=>[row],addEventListener(){},removeEventListener(){}};
  const win={document:doc,gDBView:{getMsgHdrAt:()=>messages[0]},
    requestAnimationFrame(fn){draw=fn;return 1},MutationObserver:class{observe(){}disconnect(){}}};
  const folded=scope.installConsecutiveInboxRows(win,tree);
  messages[1].isRead=true;
  folded.refreshUnread();draw();
  delete row._gmResolvedConversation;
  assert.notEqual(cell.querySelector('.gm-participants'),list,'read changes update participant emphasis');
  // Six read messages, newest first. Whoever started the conversation stays first.
  const replies=['Pascal','Queyrut','me','Pascal','me','Queyrut'].map((author,i)=>({
    author,messageId:'reply'+i,dateInSeconds:6-i,isRead:true
  }));
  scope.renderConversationParticipants({document:doc},row,replies,options);
  assert.equal(cell.querySelector('.gm-participants').textContent,'Queyrut, me, Pascal');
  assert.equal(cell.querySelector('.gm-participants').title,'me, Queyrut Crooks, Pascal Crooks');
  const boldNames=()=>Array.from(cell.querySelectorAll('.gm-participant'))
    .filter(node=>node.attributes.has('data-gm-unread')).map(node=>node.textContent);
  assert.deepEqual(boldNames(),[]);
  const thread=['Alice','Bob','Alice','Bob'].map((author,i)=>({
    author,messageId:'ab'+i,dateInSeconds:i+1,isRead:i<2
  }));
  const redraw=()=>scope.renderConversationParticipants({document:doc},row,thread,
    {...options,isDraft:message=>message.draft});
  redraw();
  assert.equal(cell.querySelector('.gm-participants').textContent,'Alice, Alice, Bob');
  assert.deepEqual(boldNames(),['Alice','Bob']);
  assert.equal(cell.querySelectorAll('.gm-participant')[0].attributes.has('data-gm-unread'),false,'the read first message stays regular');
  thread[3].isRead=true;
  redraw();
  assert.deepEqual(boldNames(),['Alice'],'the latest sender has no unread messages');
  thread[0].isRead=false;
  thread[2].isRead=true;
  thread.push({author:'me',messageId:'sent',dateInSeconds:5,isRead:true},
    {author:'me',messageId:'draft',dateInSeconds:6,isRead:false,draft:true});
  redraw();
  assert.deepEqual(boldNames(),['Alice'],'an earlier unread message counts and a draft does not');
  assert.equal(cell.querySelectorAll('.gm-participant')[3].attributes.get('data-gm-draft'),'true');
  thread[0].isRead=true;
  thread[4].isRead=false;
  redraw();
  assert.deepEqual(boldNames(),['me']);
  // A recycled row showing a single message shortens the native text like Gmail.
  assert.equal(scope.renderConversationParticipants({document:doc},row,[{...messages[0],isRead:false}],options),null);
  assert.equal(cell.querySelector('.gm-native-thread-sender').textContent,'ncrooks@berkeley.edu');
  assert.equal(cell.querySelector('.gm-participants').textContent,'ncrooks');
  assert.equal(cell.querySelector('.gm-participants').title,'ncrooks@berkeley.edu');
  assert.deepEqual(boldNames(),['ncrooks']);
  // Other address formats keep exactly what Thunderbird shows.
  scope.Services={prefs:{getIntPref:()=>0}};cell.textContent='Natacha Crooks <ncrooks@berkeley.edu>';
  scope.renderConversationParticipants({document:doc},row,[messages[0]],options);
  assert.equal(cell.textContent,'Natacha Crooks <ncrooks@berkeley.edu>');assert.equal(cell.querySelector('.gm-participants'),null);
  delete scope.Services;
  // A name that already fits stays plain native text.
  cell.textContent='Valerio Schiavoni';
  scope.renderConversationParticipants({document:doc},row,[messages[0]],options);
  assert.equal(cell.childNodes[0].nodeType,3);assert.equal(cell.textContent,'Valerio Schiavoni');
  // Mail you sent yourself is from "me", unless the column names its recipient.
  const own=[{author:'me@example.org',isRead:true,dateInSeconds:1,messageId:'own'}],byAddress={...options,isMe:email=>/^me(@|$)/.test(email)};
  cell.textContent='My Full Name';
  scope.renderConversationParticipants({document:doc},row,own,byAddress);
  assert.equal(cell.querySelector('.gm-participants').textContent,'me');
  cell.className='correspondentcol-column';cell.textContent='Recipient';
  scope.renderConversationParticipants({document:doc},row,own,byAddress);
  assert.equal(cell.textContent,'Recipient');
  cell.textContent='Alice Rossi, Bob Bianchi, Carol Verdi';
  scope.renderConversationParticipants({document:doc},row,own,byAddress);
  assert.equal(cell.textContent,'Alice Rossi, Bob Bianchi, Carol Verdi','recipient lists are not shortened');cell.className='sendercol-column';
  assert.equal(cell.querySelector('.gm-participants'),null);
  // Native fillRow replacing the text drops every added node by itself.
  scope.renderConversationParticipants({document:doc},row,messages,options);cell.textContent='Someone else';
  scope.renderConversationParticipants({document:doc},row,[messages[0]],options);assert.equal(cell.textContent,'Someone else');
});

test('empty and colored stars share vector geometry instead of font-dependent glyph sizes',()=>{
  const svg=id=>decodeURIComponent(scope.gmStarImage(id).split(',')[1].slice(0,-2));
  const empty=svg();
  assert.match(empty,/fill="none"/);
  const path=empty.match(/d="([^"]+)"/)[1];
  for(const color of ['yellow','red','orange','blue','purple','green']){
    const filled=svg(`${color}-star`);
    assert.equal(filled.match(/d="([^"]+)"/)[1],path);
    assert.match(filled,/fill="black"/);
    assert.match(filled,/viewBox="0 0 24 24"/);
  }
});

test('personal indicators distinguish sole recipients, shared recipients, and mailing lists',()=>{
  const identities=new Set(['me@example.org']);
  const parser={parseDecodedHeader:value=>value.split(',').filter(Boolean).map(email=>({email:email.trim()}))};
  const level=(recipients,ccList='',listId='')=>scope.personalRecipientLevel({
    recipients,ccList,getStringProperty:key=>key==='list-id'?listId:'',
  },identities,parser);
  assert.equal(level('ME@example.org'),2);
  assert.equal(level('me@example.org','other@example.org'),1);
  assert.equal(level('other@example.org','me@example.org'),1);
  assert.equal(level('other@example.org'),0);
  assert.equal(level('me@example.org','','list.example.org'),0);
  // Gmail ignores dots and +tags; other providers do not.
  const gmail=recipients=>scope.personalRecipientLevel({recipients,ccList:'',getStringProperty:()=>''},new Set(['first.last@gmail.com']),parser);
  assert.equal(gmail('firstlast@gmail.com'),2);
  assert.equal(gmail('f.irst.last+shop@googlemail.com'),2);
  assert.equal(gmail('firstlast@example.org'),0);
  assert.equal(level('m.e@example.org'),0);
});

test('an unread saved draft does not make a read conversation unread',()=>{
  const sent={isRead:true,dateInSeconds:1},draft={isRead:false,dateInSeconds:2,folder:{isSpecialFolder:flag=>flag===0x0400}};
  const view=list=>({getThreadContainingIndex:()=>({numChildren:list.length,getChildHdrAt:i=>list[i]})});
  const reply={isRead:false,dateInSeconds:3,folder:{isSpecialFolder:()=>false}};
  assert.equal(scope.threadPreviewHeader(view([sent,draft,reply]),0,sent),reply);
  // Once all is read, Gmail previews whatever came last, even your own draft.
  const read={...reply,isRead:true},last={...draft,dateInSeconds:4};
  assert.equal(scope.threadPreviewHeader(view([sent,draft,read]),0,sent),read);
  assert.equal(scope.threadPreviewHeader(view([sent,last,read]),0,sent),last);
});

test('importance follows the label Gmail stores on the message',()=>{
  const message=(labels,server)=>({getStringProperty:key=>key==='X-GM-LABELS'?labels:'',folder:{server}});
  const gmail={isGMailServer:true},other={isGMailServer:false};
  const stored=String.raw`"\\\\Important" "\\\\Starred"`;
  assert.match(stored,/^"\\\\/,'the value keeps the backslashes Thunderbird stores');
  assert.equal(scope.gmailImportance([message(stored,gmail)]),true);
  assert.equal(scope.gmailImportance([message('',gmail)]),false);
  assert.equal(scope.gmailImportance([message('"Important"',gmail)]),false,'a label the user named Important is not the marker');
  assert.equal(scope.gmailImportance([message('',gmail),message(stored,gmail)]),true,'one important reply marks the conversation');
  assert.equal(scope.gmailImportance([message('',other)]),null);
  assert.equal(scope.gmailImportance([{getStringProperty:()=>''}]),null);
});

test('Inbox rebound starts and settles continuously at the top edge',()=>{
  const events=new Map(), frames=new Map(), styles=new Map();
  let time=0, nextFrame=0;
  const motion={matches:false};
  const tree={scrollTop:0,scrollHeight:900,clientHeight:300,
    addEventListener(name,fn){events.set(name,fn)},removeEventListener(name){events.delete(name)},
    style:{setProperty(name,value){styles.set(name,value)},removeProperty(name){styles.delete(name)}},
  };
  const win={matchMedia:()=>motion,performance:{now:()=>time},
    requestAnimationFrame(fn){frames.set(++nextFrame,fn);return nextFrame},
    cancelAnimationFrame(id){frames.delete(id)},
  };
  const bounce=scope.installInboxEdgeBounce(win,tree);
  const wheel=deltaY=>events.get('wheel')({deltaX:0,deltaY,deltaMode:0});
  const step=()=>{
    time+=1000/60;
    const [id,fn]=frames.entries().next().value;
    frames.delete(id);
    fn(time);
  };
  const offset=()=>parseFloat(styles.get('--gm-inbox-edge-translate')?.split(' ')[1]||0);
  wheel(-80);
  assert.equal(offset(),0,'wheel handlers do not render outside animation frames');
  step();const peak=offset();
  assert.ok(peak>8,'the first frame stretches the list');
  step();assert.ok(offset()>0&&offset()<peak,'the return begins on the next frame without new input');
  for(let i=0;i<14&&frames.size;i++)step();
  assert.ok(offset()<1,'the rebound is within one pixel of rest by 267 ms');
  for(let i=0;i<30&&frames.size;i++)step();
  assert.equal(offset(),0);
  assert.equal(frames.size,0);

  let previous=0;
  for(let i=0;i<8;i++) {
    wheel(-18);wheel(-18);
    assert.equal(frames.size,1,'trackpad events share a frame');
    step();
    assert.ok(offset()>=previous&&offset()<32,'active input moves outward smoothly within the limit');
    previous=offset();
  }
  wheel(-9);wheel(-6);step();
  assert.ok(offset()<previous,'falling wheel deltas trigger the return');
  const returning = offset();
  wheel(-14);step();
  assert.ok(offset()<returning,'a late momentum pulse cannot stretch the list again');
  wheel(-4);step();
  const beforeRenewedPull=offset();
  wheel(-16);step();
  const afterFirstImpulse=offset();
  assert.ok(afterFirstImpulse<beforeRenewedPull,'one renewed impulse is treated as possible momentum');
  wheel(-21);step();
  assert.ok(offset()>afterFirstImpulse,'a fresh pull can rebound during the previous return');
  const beforeReverse=offset();
  wheel(20);
  assert.equal(offset(),beforeReverse,'reversing the scroll does not snap the list');
  step();assert.ok(offset()>0&&offset()<beforeReverse);
  events.get('viewchange')();

  tree._gmPageScrollLimits={min:200,max:400};
  tree.scrollTop=400;wheel(-80);assert.equal(frames.size,0);
  tree.scrollTop=240;wheel(-80);
  assert.equal(offset(),0,'the list has not reached the edge yet');
  tree.scrollTop=200;step();assert.ok(offset()>0,'the unused part of the same gesture produces the rebound');
  events.get('gm-page-changed')();assert.equal(offset(),0);
  tree.scrollTop=400;wheel(80);step();
  assert.ok(offset()<0,'the bottom edge stretches upward without scrolling into the next page');
  assert.equal(tree.scrollTop,400);
  for(let i=0;i<40&&frames.size;i++)step();
  assert.equal(offset(),0,'bottom rebound settles completely');
  events.get('gm-page-changed')();
  motion.matches=true;wheel(-80);assert.equal(frames.size,0);
  bounce.close();assert.equal(events.size,0);
});

test('refresh completion waits for every URL, handles offline cancellation and ignores duplicate stops',()=>{
 const callbacks=[];let finished=0;
 const inbox={clearNewMessages(){},updateFolderWithListener(_window,listener){callbacks.push(listener)}};
 const server={type:'imap',rootMsgFolder:{getFolderWithFlags:()=>inbox},getNewMessages(folder,_window,listener){assert.equal(folder,inbox);callbacks.push(listener)}};
 const root={URI:'sent',server,updateFolderWithListener:inbox.updateFolderWithListener};
 scope.refreshInboxFolder({},root,()=>finished++);
 assert.equal(finished,0);assert.equal(callbacks.length,1,'selected-folder refresh waits for download');callbacks[0].OnStopRunningUrl(null,0);assert.equal(finished,0);assert.equal(callbacks.length,2);
 callbacks[0].OnStopRunningUrl(null,0);assert.equal(finished,0);
 callbacks[1].OnStopRunningUrl(null,0x80004005);assert.equal(finished,1,'failed operations also finish feedback');
 scope.refreshInboxFolder({MailOfflineMgr:{isOnline:()=>false,getNewMail:()=>false}},root,()=>finished++);
 assert.equal(finished,2);assert.equal(callbacks.length,2,'cancelled offline prompt starts no requests');
});

test('recycled checkbox marks follow actual selection and clear after smart actions',()=>{
  const attrs=new Map(),checkbox={setAttribute:(key,value)=>attrs.set(key,value)};
  const row={index:1,dataset:{},querySelector:()=>checkbox};
  scope.syncInboxRowCheckbox(row,new Set([1,2]));assert.equal(attrs.get('data-gm-selection-checked'),'true');
  scope.syncInboxRowCheckbox(row,new Set());assert.equal(attrs.get('data-gm-selection-checked'),'false');
  row.index=2;scope.syncInboxRowCheckbox(row,new Set([1]));assert.equal(attrs.get('data-gm-selection-checked'),'false');
  row.dataset.properties='dummy';scope.syncInboxRowCheckbox(row,new Set([2]));assert.equal(attrs.get('data-gm-selection-checked'),'false');
});

test('refresh on an already-updating IMAP Inbox completes on FolderLoaded when no URL callback arrives',()=>{
 const s=require('./localization-context.cjs').createContext({Ci:{nsMsgFolderFlags:{Inbox:0x1000},nsIFolderListener:{event:16}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8'),s);
 const subscribers=new Set();let finished=0,downloads=0,updates=0,urlListener;
 const inbox={URI:'imap://account/INBOX',clearNewMessages(){},updateFolderWithListener(){updates++;}};
 inbox.server={type:'imap',rootMsgFolder:{getFolderWithFlags:()=>inbox},getNewMessages(folder,_window,listener){assert.equal(folder,inbox);downloads++;urlListener=listener;}};
 const session={AddFolderListener(listener,flags){assert.equal(flags,16);subscribers.add(listener)},RemoveFolderListener(listener){subscribers.delete(listener)}};
 const job=s.refreshInboxFolder({},inbox,()=>finished++,{mailSession:session});
 assert.equal(downloads,1);assert.equal(updates,0,'do not submit a second operation that can overwrite the completion listener');
 assert.equal(finished,0);assert.equal(subscribers.size,1);
 const listener=[...subscribers][0];listener.onFolderEvent({URI:'imap://other/INBOX'},'FolderLoaded');assert.equal(finished,0);
 listener.onFolderEvent(inbox,'OtherEvent');assert.equal(finished,0);
 listener.onFolderEvent({URI:inbox.URI},'FolderLoaded');assert.equal(finished,1);assert.equal(subscribers.size,0);
 urlListener.OnStopRunningUrl(null,0);listener.onFolderEvent(inbox,'FolderLoaded');job.close();assert.equal(finished,1,'late/duplicate completion never dismisses a newer request');
});

test('refresh targets Inbox from Sent and serializes the selected-folder update, including synchronous no-op events',()=>{
 const s=require('./localization-context.cjs').createContext({Ci:{nsMsgFolderFlags:{Inbox:0x1000},nsIFolderListener:{event:16}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8'),s);
 const subscribers=new Set(),urls=[];let finished=0,updates=0;
 const inbox={URI:'inbox',clearNewMessages(){}};
 const server={type:'imap',rootMsgFolder:{getFolderWithFlags:()=>inbox},getNewMessages(folder,_window,listener){assert.equal(folder,inbox);urls.push(listener)}};
 const sent={URI:'sent',server,updateFolderWithListener(){updates++;for(const listener of [...subscribers])listener.onFolderEvent(sent,'FolderLoaded')}};
 const services={mailSession:{AddFolderListener:listener=>subscribers.add(listener),RemoveFolderListener:listener=>subscribers.delete(listener)}};
 s.refreshInboxFolder({},sent,()=>finished++,services);assert.equal(updates,0);assert.equal(finished,0);
 urls[0].OnStopRunningUrl(null,0);assert.equal(updates,1);assert.equal(finished,1);assert.equal(subscribers.size,0);
});

test('closing a refresh removes folder listeners and ignores later native completion',()=>{
 const s=require('./localization-context.cjs').createContext({Ci:{nsMsgFolderFlags:{Inbox:0x1000},nsIFolderListener:{event:16}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8'),s);
 const listeners=new Set();let finished=0,url;
 const folder={URI:'inbox',server:{type:'imap',getNewMessages(_folder,_window,listener){url=listener}},clearNewMessages(){}};
 const job=s.refreshInboxFolder({},folder,()=>finished++,{mailSession:{AddFolderListener:listener=>listeners.add(listener),RemoveFolderListener:listener=>listeners.delete(listener)}});
 assert.equal(listeners.size,1);job.close();assert.equal(listeners.size,0);url.OnStopRunningUrl(null,0);assert.equal(finished,0);
});


test('compact sidebar unread dots follow native folder and label state without altering expanded rows',()=>{
 const css=fs.readFileSync(path.join(__dirname,'../chrome/gmail-inspired.css'),'utf8');
 const rules=[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(rule=>rule[1].includes('.container::after') && rule[1].includes('li.unread'));
 assert.equal(rules.length,1);
 const [,selector,style]=rules[0];
 assert.match(selector,/body\[data-gm-folder-pane-closed\]/,'expanded sidebar cannot draw the dot');
 assert.match(selector,/#folderTree li\.unread > \.container::after/,'use the exact row unread flag for both labels and folders, not an unread ancestor');
 assert.match(style,/background-color:\s*#c5221f/);assert.match(style,/border-radius:\s*50%/);
 assert.match(style,/inline-size:\s*8px/);assert.match(style,/block-size:\s*8px/);
 assert.match(style,/inset-inline-start:/,'placement supports either UI direction');
 assert.match(style,/pointer-events:\s*none/,'the dot cannot intercept folder navigation');
});

test('adjacent Inbox roots share a native accessibility scan only within a stable paint',()=>{
  const levels=[0,1,0,0,0],view={rowCount:5,getLevel:i=>levels[i]};
  let scans=0;
  const native=function(row){
    scans++;
    const level=levels[row.index];
    row.ariaRowIndex=row.index+1;row.ariaLevel=level+1;
    row.ariaSetSize=levels.filter(value=>value===level).length;
    row.ariaPosInSet=levels.slice(0,row.index+1).filter(value=>value===level).length;
  };
  const tree={view,_setRowAriaAttributes:native,invalidateRange(){},invalidateRow(){}};
  const win={document:{timeline:{currentTime:1}},Services:{appinfo:{accessibilityEnabled:true}}};
  const restore=scope.installInboxRowPositions(win,tree);
  function check(index,position,size){
    const row={index};tree._setRowAriaAttributes(row);
    assert.deepEqual([row.ariaRowIndex,row.ariaLevel,row.ariaPosInSet,row.ariaSetSize],[index+1,levels[index]+1,position,size]);
  }
  check(1,1,1);check(2,2,4);check(3,3,4);check(4,4,4);check(3,3,4);
  assert.equal(scans,2);
  levels[1]=0;tree.invalidateRange(0,4);check(4,5,5);
  win.document.timeline.currentTime++;check(3,4,5);
  assert.equal(scans,4);
  restore();assert.equal(tree._setRowAriaAttributes,native);
});

test('Inbox range updates merge notifications and discard replaced views',()=>{
  let next=0;const frames=new Map(),events={},calls=[];
  const native=function(start,end){calls.push([this.view,start,end]);};
  const tree={view:{},invalidateRange:native,
    addEventListener(name,fn){events[name]=fn},removeEventListener(name){delete events[name]}};
  const win={requestAnimationFrame(fn){frames.set(++next,fn);return next},
    cancelAnimationFrame(id){frames.delete(id)}};
  const flush=()=>{const jobs=[...frames.values()];frames.clear();jobs.forEach(fn=>fn());};
  const restore=scope.installInboxRangeUpdates(win,tree),view=tree.view;
  tree.invalidateRange(12,80);tree.invalidateRange(10,90);
  assert.equal(calls.length,0);assert.equal(frames.size,1);
  flush();assert.deepEqual(calls,[[view,10,90]]);
  tree.invalidateRange(0,90);tree.view={};events.viewchange();flush();
  assert.equal(calls.length,1);
  tree.invalidateRange(4,8);restore();
  assert.deepEqual(calls[1],[tree.view,4,8]);
  assert.equal(tree.invalidateRange,native);assert.equal(frames.size,0);
});

test('toolbar checkbox uses the native selection count instead of walking every row',()=>{
 let flagReads=0;
 const view={rowCount:50000,selection:{count:0},getFlagsAt(){flagReads++;return 0}};
 const tree={get selectedIndices(){throw new Error('the full selection must not be copied')}};
 const state=(...args)=>JSON.parse(JSON.stringify(scope.inboxSelectionSummary(...args)));
 assert.deepEqual(state(view,tree),{checked:false,indeterminate:false});
 view.selection.count=1;assert.deepEqual(state(view,tree),{checked:false,indeterminate:true});
 view.selection.count=50000;assert.deepEqual(state(view,tree),{checked:true,indeterminate:false});
 assert.equal(flagReads,0,'an arrow key in a large Inbox reads no row flags');
 // Group headers are not messages, and a page is bounded: both keep the exact scan.
 const grouped={rowCount:5,selection:{count:4},getFlagsAt:i=>i===2?0x20000000:0},exact={selectedIndices:[0,1,3,4]};
 assert.deepEqual(state(grouped,exact,null,true),{checked:true,indeterminate:false});
 assert.deepEqual(state(grouped,{selectedIndices:[3,4]},{rowStart:3,rowEnd:5}),{checked:true,indeterminate:false});
 assert.deepEqual(state({rowCount:3,getFlagsAt:()=>0},{selectedIndices:[1]}),{checked:false,indeterminate:true},'views without a native selection fall back');
});

test('draft labels never rescan on window focus and read only Drafts folders',async()=>{
 const timers=new Map(),events={},observers=new Map();let serial=0,allFoldersRead=0,lookups=[];
 const drafts={URI:'imap://a/Drafts',isServer:false,messages:[{messageId:'d',numReferences:0}]};
 const custom={URI:'mailbox://local/MyDrafts',isServer:false,messages:[]};
 const mail={accounts:{allIdentities:[{draftFolder:custom.URI}],get allFolders(){allFoldersRead++;return []},
   allServers:[{rootFolder:{getFoldersWithFlags(flag){assert.equal(flag,1024);return [drafts]}}}]},
  folderLookup:{getFolderForURL(uri){lookups.push(uri);return uri===custom.URI?custom:null}},mfn:{addListener(){},removeListener(){}}};
 const interfaces={nsMsgFolderFlags:{Drafts:1024},nsIMsgFolderNotificationService:{}};
 const previous=scope.Services;
 scope.Services={prefs:{addObserver(key,value){observers.set(key,value)},removeObserver(key){observers.delete(key)}}};
 try{
  const win={document:{head:{append(){}},createElement:()=>({remove(){}}),querySelectorAll:()=>[]},
   setTimeout(fn){timers.set(++serial,fn);return serial},clearTimeout(id){timers.delete(id)},
   addEventListener(name,fn){events[name]=fn},removeEventListener(name){delete events[name]}};
  const controller=scope.installSenderDraftLabels(win,mail,interfaces);
  for(const [id,fn] of [...timers]){timers.delete(id);await fn()}
  assert.equal(allFoldersRead,0,'Drafts come from flagged folders and identity URIs');
  assert.deepEqual(lookups,[custom.URI]);
  assert.equal(events.focus,undefined,'switching back to Thunderbird schedules no Drafts scan');
  observers.get('mail.identity.').observe(null,'nsPref:changed','mail.identity.id1.fcc_folder');assert.equal(timers.size,0);
  observers.get('mail.identity.').observe(null,'nsPref:changed','mail.identity.id1.draft_folder');assert.equal(timers.size,1,'a new Drafts location rescans');
  controller.close();assert.equal(observers.size,0);assert.equal(timers.size,0);
 }finally{scope.Services=previous}
});

test('row checkboxes ask the native selection per row instead of copying the whole selection',()=>{
 let asked=[];
 const view={selection:{isSelected(index){asked.push(index);return index%2===0}}};
 const tree={get selectedIndices(){throw new Error('a redrawn row must not copy every selected index')}};
 const selected=scope.inboxRowSelection(view,tree);
 const attrs=new Map(),writes=[],checkbox={getAttribute:key=>attrs.get(key)??null,setAttribute(key,value){writes.push(value);attrs.set(key,value)}};
 const row={index:4,dataset:{},querySelector:()=>checkbox};
 scope.syncInboxRowCheckbox(row,selected);assert.equal(attrs.get('data-gm-selection-checked'),'true');
 scope.syncInboxRowCheckbox(row,selected);assert.equal(writes.length,1,'an unchanged mark is not rewritten');
 row.index=5;scope.syncInboxRowCheckbox(row,selected);assert.equal(attrs.get('data-gm-selection-checked'),'false');
 assert.deepEqual(asked,[4,4,5]);
 const fallback=scope.inboxRowSelection({},{selectedIndices:[5]});row.index=5;scope.syncInboxRowCheckbox(row,fallback);
 assert.equal(attrs.get('data-gm-selection-checked'),'true','views without a native selection keep the set');
});

test('participant parsing scales with distinct authors and bounded caches keep read state live',()=>{
  let parses=0;
  const options={addressCache:new Map(),parser:{parseDecodedHeader(value){parses++;return [{name:value,email:value+'@example.org'}]}}};
  const messages=Array.from({length:1000},(_,i)=>({messageId:String(i),author:'Person'+i%4,dateInSeconds:i,isRead:true}));
  scope.gmailConversationParticipants(messages,options);
  assert.equal(parses,4);
  messages[999].isRead=false;
  const summary=scope.gmailConversationParticipants(messages,options);
  assert.equal(parses,4);assert.equal(summary.items.at(-1).unread,true);
  scope.gmailConversationParticipants(Array.from({length:1000},(_,i)=>({messageId:String(i),author:'New'+i})),options);
  assert.ok(options.addressCache.size<=256,'cache cannot grow with mailbox size');
  options.meLabel='myself';options.isMe=()=>true;
  assert.equal(scope.gmailConversationParticipants([messages[0]],options).items[0].label,'myself','cached addresses do not cache identity or localization decisions');
});


test('background metadata pause is window scoped, ends on readiness and expires after a failed opening',async()=>{
 const local=require('./localization-context.cjs').createContext({});let now=0;
 local.Date=class extends Date{static now(){return now}};
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8'),local);
 const timers=new Map();let sequence=0;
 const win={setTimeout(fn){timers.set(++sequence,fn);return sequence}},other={};
 const next=()=>{const [id,fn]=timers.entries().next().value;timers.delete(id);fn()};
 const old=local.beginMessageOpening(win),finish=local.beginMessageOpening(win);old();
 assert.equal(local.metadataOpeningPaused(win),true,'old navigation cannot release the new opening');assert.equal(local.metadataOpeningPaused(other),false);
 let resumed=false;const waiting=local.yieldMessageMetadata(win).then(()=>{resumed=true});next();await Promise.resolve();assert.equal(resumed,false);
 finish();next();await waiting;assert.equal(resumed,true);assert.equal(timers.size,0);
 local.beginMessageOpening(win);now=2001;assert.equal(local.metadataOpeningPaused(win),false,'missing ready events cannot starve background work');
 const end=local.beginMessageOpening(win);let current=true;
 const cancelled=local.yieldMessageMetadata(win,()=>current);current=false;next();await cancelled;assert.equal(timers.size,0);end();
});

test('conversation count jobs resume after the opening pause and closing cancels the wakeup',async()=>{
 const timers=new Map();let serial=0,paused=true;const started=[];
 const background={paused:()=>paused,later(fn){timers.set(++serial,fn);return serial},cancel:id=>timers.delete(id)};
 const cache=scope.createConversationCountCache(header=>{started.push(header);return {promise:Promise.resolve({messages:[header]})}},()=>{},Date.now,500,Infinity,background);
 const header={messageId:'one',folder:{URI:'inbox'}};cache.get(header);assert.equal(started.length,0);assert.equal(timers.size,1);
 paused=false;const next=timers.values().next().value;timers.clear();next();await Promise.resolve();assert.equal(started[0],header);
 paused=true;cache.get({messageId:'two',folder:header.folder});assert.equal(timers.size,1);cache.close();assert.equal(timers.size,0);
});


test('preview work yields while a message opens, resumes afterward and cancels on close',()=>{
 const local=require('./localization-context.cjs').createContext({});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8'),local);
 const timers=new Map();let serial=0,reads=0,ready=0;
 const win={setTimeout(fn){timers.set(++serial,fn);return serial},clearTimeout:id=>timers.delete(id)};
 const next=()=>{const [id,fn]=timers.entries().next().value;timers.delete(id);fn()};
 local.cachedMessagePreview=()=>'';local.localMessagePreview=()=>{reads++;return 'body'};
 const queue=local.createPreviewQueue(win),finish=local.beginMessageOpening(win);
 const header={folder:{URI:'inbox'},messageKey:1};queue.get(header,()=>true,()=>ready++);
 next();assert.equal(reads,0);assert.equal(ready,0);assert.equal(timers.size,1);
 finish();next();assert.equal(reads,1);assert.equal(ready,1);
 const end=local.beginMessageOpening(win);queue.get({...header,messageKey:2},()=>true,()=>ready++);next();queue.close();assert.equal(timers.size,0);end();
});

test('row updates share one discovery pass, coalesce duplicates and skip disconnected rows',()=>{
 const frames=new Map();let seq=0,scans=0;const calls=[];
 const a={index:0},b={index:1},gone={isConnected:false};
 const win={document:{querySelectorAll(){scans++;return [a,b,gone]}},requestAnimationFrame(fn){frames.set(++seq,fn);return seq},cancelAnimationFrame:id=>frames.delete(id)};
 const first=scope.registerInboxRowUpdates(win,row=>calls.push(['one',row.index]));
 const second=scope.registerInboxRowUpdates(win,row=>calls.push(['two',row.index]));
 const filter=row=>row.index===1;
 for(let i=0;i<20;i++){first.where(filter);second.all();}first.row(b);
 assert.equal(frames.size,1);const flush=()=>{const pending=[...frames.values()];frames.clear();for(const fn of pending)fn()};flush();
 assert.equal(scans,1);assert.deepEqual(calls,[['one',1],['two',0],['two',1]]);
 assert.equal(scope.inboxRowUpdateStats(win).handlerCalls,3);assert.equal(scope.inboxRowUpdateStats(win).requests,41);
 calls.length=0;first.row(a);a.index=7;flush();assert.deepEqual(calls,[['one',7]],'queued work reads the row after recycling');assert.equal(scans,1,'explicit row updates need no scan');
 first.all();first.close();second.close();assert.equal(frames.size,0);assert.equal(scope.inboxRowUpdateStats(win),null);
});

test('unchanged thread-count badges cause no element creation or text write after the first render',()=>{
 let badge=null,creates=0,writes=0,count=5;const frames=new Map();
 const sender={append(node){badge=node;node.parentNode=this}},row={dataset:{},index:0,querySelector:selector=>selector==='.gm-thread-count'?badge:sender};
 const win={document:{querySelectorAll:()=>[row],createElement(){creates++;let value='';return {get textContent(){return value},set textContent(next){writes++;value=next},remove(){badge=null}}}},
   requestAnimationFrame(fn){frames.set(1,fn);return 1},cancelAnimationFrame:id=>frames.delete(id),gDBView:{isContainer:()=>true,isContainerOpen:()=>false,getThreadContainingIndex:()=>({numChildren:count})}};
 const updates=scope.registerInboxRowUpdates(win,row=>scope.renderThreadCount(win,row));
 for(let i=0;i<100;i++)scope.renderThreadCount(win,row);
 const original=badge;assert.equal(creates,1);assert.equal(writes,1);
 count=6;scope.renderThreadCount(win,row);assert.equal(badge,original);assert.equal(creates,1);assert.equal(writes,2);
 assert.equal(scope.inboxRowUpdateStats(win).badgeCreates,1);assert.equal(scope.inboxRowUpdateStats(win).badgeWrites,2);
 count=1;scope.renderThreadCount(win,row);assert.equal(badge,null);updates.close();
});

test('asynchronous conversation count results update only matching rows, including another physical copy',()=>{
 const local=require('./localization-context.cjs').createContext({});
 for(const file of ['inbox.js','independent-reader.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/'+file),'utf8'),local);
 const headers=Array.from({length:50},(_,i)=>({messageId:'m'+i,messageKey:i,folder:{URI:'inbox'}}));
 const rows=headers.map((_,index)=>({index,dataset:{}})),frames=new Map(),rendered=[];let seq=0,completed,scans=0;
 local.createSentCandidateCache=()=>({close(){}});
 local.createConversationCountCache=(_resolve,changed)=>{completed=changed;return {get:()=>2,messages:header=>[header],close(){}}};
 local.renderConversationParticipants=(_win,row)=>rendered.push(row.index);local.renderThreadCount=()=>{};
 const win={document:{querySelectorAll(selector){if(selector.startsWith('#threadTree')){scans++;return rows;}return [];}},gDBView:{getMsgHdrAt:index=>headers[index]},
  requestAnimationFrame(fn){frames.set(++seq,fn);return seq},cancelAnimationFrame:id=>frames.delete(id)};
 const ui=local.installConversationCounts(win,{accounts:{},mfn:{addListener(){},removeListener(){}}},{nsIMsgFolderNotificationService:{}});
 for(let i=0;i<20;i++)completed(headers[7]);
 assert.equal(frames.size,1);for(const fn of frames.values())fn();frames.clear();assert.deepEqual(rendered,[7]);assert.equal(scans,1);
 rendered.length=0;completed({...headers[7],folder:{URI:'allmail'}});for(const fn of frames.values())fn();frames.clear();assert.deepEqual(rendered,[7]);
 rendered.length=0;completed(headers[7]);headers[7]={...headers[7],messageId:'replacement',messageKey:100};
 for(const fn of frames.values())fn();frames.clear();assert.deepEqual(rendered,[],'a recycled row is not updated for its previous message');
 ui.close();assert.equal(local.inboxRowUpdateStats(win),null);
});

test('structural changes replace the native buffer once, including stale duplicate row objects',()=>{
 let serial=0;const frames=new Map(),events={},selection={current:1};
 const headers=['a','b','c','d'];let rows=headers.slice(),resets=0,nativeCalls=0;
 const native=function(){nativeCalls++};
 // Match Thunderbird 161: this native override updates selection only.
 const countChanged=function(){assert.equal(this.selection,selection)};
 const tree={selection,view:{rowCount:4},invalidateRange:native,rowCountChanged:countChanged,
 reset(){resets++;rows=headers.slice()},
 addEventListener(n,fn){events[n]=fn},removeEventListener(n){delete events[n]}};
 const win={requestAnimationFrame(fn){frames.set(++serial,fn);return serial},cancelAnimationFrame(id){frames.delete(id)}};
 const flush=()=>{const jobs=[...frames.values()];frames.clear();jobs.forEach(fn=>fn());};
 const close=scope.installInboxRangeUpdates(win,tree);
 tree.invalidateRange(0,2);headers.splice(1,1);tree.view.rowCount=headers.length;
 rows=['a','c','c','d']; // stale objects after deleting b, including an obsolete tail.
 tree.rowCountChanged(1,-1);tree.rowCountChanged(1,0);tree.invalidateRange(0,2);
 assert.equal(frames.size,1,'one rebuild for the whole notification burst');flush();
 assert.deepEqual(rows,headers);assert.equal(resets,1);assert.equal(nativeCalls,0,'no redundant repaint of the discarded buffer');
 assert.equal(tree.selection,selection,'native selection object is preserved');
 headers.splice(1,0,'new');tree.view.rowCount=headers.length;tree.rowCountChanged(1,1);flush();assert.deepEqual(rows,headers);
 tree.rowCountChanged(0,0);tree.view={rowCount:10};events.viewchange();flush();assert.equal(resets,2,'old-view callbacks cannot reset a replacement view');
 close();assert.equal(tree.rowCountChanged,countChanged);assert.equal(tree.invalidateRange,native);assert.equal(frames.size,0);
});

test('asynchronous row decorators wait for native fill after recycling and coalesce retries',()=>{
 let serial=0;const frames=new Map(),seen=[];
 const row={isConnected:true,_animationFrame:42,content:'old'};
 const win={document:{querySelectorAll:()=>[row]},requestAnimationFrame(fn){frames.set(++serial,fn);return serial},cancelAnimationFrame(id){frames.delete(id)}};
 const flush=()=>{const jobs=[...frames.values()];frames.clear();jobs.forEach(fn=>fn());};
 const client=scope.registerInboxRowUpdates(win,r=>seen.push(r.content));
 client.all();client.row(row);flush();
 assert.deepEqual(seen,[],'new metadata cannot be painted onto old native content');assert.equal(frames.size,1);
 row.content='new';row._animationFrame=null;flush();assert.deepEqual(seen,['new']);assert.equal(frames.size,0);
 client.close();
});

test('deleting a collapsed-thread child rebuilds only its current folder after completion',()=>{
 const frames=new Map(),events={};let serial=0,listener,resets=0,removedListener;
 const oldMail=scope.MailServices,oldCi=scope.Ci;
 scope.MailServices={mfn:{addListener(value){listener=value},removeListener(value){removedListener=value}}};
 scope.Ci={nsIMsgFolderNotificationService:{msgsDeleted:1,msgsMoveCopyCompleted:2}};
 try{
  const tree={view:{rowCount:10},invalidateRange(){},rowCountChanged(){},reset(){resets++},addEventListener(n,f){events[n]=f},removeEventListener(){}};
  const win={gFolder:{URI:'inbox'},requestAnimationFrame(fn){frames.set(++serial,fn);return serial},cancelAnimationFrame(id){frames.delete(id)}};
  const close=scope.installInboxRangeUpdates(win,tree);
  listener.msgsDeleted([{folder:{URI:'other'}}]);assert.equal(frames.size,0);
  listener.msgsMoveCopyCompleted(false,[{folder:{URI:'inbox'}}]);assert.equal(frames.size,0,'copy does not remove a row');
  listener.msgsDeleted([{folder:{URI:'inbox'}}]);listener.msgsMoveCopyCompleted(true,[{folder:{URI:'inbox'}}]);
  assert.equal(frames.size,1);const jobs=[...frames.values()];frames.clear();jobs.forEach(fn=>fn());assert.equal(resets,1);
  close();assert.equal(removedListener,listener);
 }finally{scope.MailServices=oldMail;scope.Ci=oldCi;}
});

test('a structural rebuild fills new visible rows in the same frame before paint',()=>{
 let serial=0,painted=0;const frames=new Map();
 const row={_animationFrame:null,fillRow(){frames.delete(this._animationFrame);this._animationFrame=null;painted++}};
 const win={requestAnimationFrame(fn){frames.set(++serial,fn);return serial},cancelAnimationFrame(id){frames.delete(id)}};
 const tree={view:{rowCount:2},table:{body:{children:[row]}},invalidateRange(){},rowCountChanged(){},addEventListener(){},removeEventListener(){},
 reset(){row._animationFrame=win.requestAnimationFrame(()=>row.fillRow())}};
 const close=scope.installInboxRangeUpdates(win,tree);tree.rowCountChanged(0,-1);
 const jobs=[...frames.values()];frames.clear();jobs.forEach(fn=>fn());
 assert.equal(painted,1,'visible row content exists before the rebuild frame paints');assert.equal(frames.size,0,'no second-frame fill is left pending');close();
});

test('HotCRP notifications paint one sender and a count, also with another row between them',()=>{
  let draw;
  const headers=['HotCRP','HotCRP','HotCRP','Someone','HotCRP'].map(author=>({
    author:author+'@example.org',mime2DecodedSubject:'Update #595',folder:{URI:'inbox'}
  }));
  const rows=headers.map((_,index)=>{
    let badge;
    const sender={append(node){badge=node;node.parentNode=sender;}};
    return {index,dataset:{},hasAttribute:()=>false,toggleAttribute(_,value){this.folded=value;},
      querySelector:selector=>selector==='.gm-thread-count'?badge:sender,get badge(){return badge;}};
  });
  const tree={querySelectorAll:()=>rows,addEventListener(){},removeEventListener(){}};
  const win={document:{createElement:()=>({remove(){}})},gDBView:{rowCount:headers.length,getMsgHdrAt:i=>headers[i]},
    requestAnimationFrame(fn){draw=fn;return 1;},MutationObserver:class {observe(){} disconnect(){}}};
  const saved=scope.MailServices;
  scope.MailServices={headerParser:{parseDecodedHeader:email=>[{email}]}};
  try{
    const controller=scope.installConsecutiveInboxRows(win,tree);
    controller.schedule();draw();
    assert.deepEqual(rows.map(r=>r.folded),[false,true,true,false,true]);
    assert.equal(rows[0].badge.textContent,'4');
    headers[0].mime2DecodedSubject='Re: Update #595';
    win.gDBView.getThreadContainingIndex=i=>({numChildren:i===1?2:1,getChildHdrAt:n=>({messageKey:n})});
    controller.schedule();draw();
    assert.deepEqual(rows.map(r=>r.folded),[false,true,true,false,true]);
    assert.equal(rows[0].badge.textContent,'5','folded roots include their native thread children');
    headers[1].mime2DecodedSubject='Different notification';
    controller.schedule();draw();
    assert.deepEqual(rows.map(r=>r.folded),[false,false,true,false,true]);
  }finally{scope.MailServices=saved;}
});

test('the newest row stands for the group, with the emails of rows that are not drawn',()=>{
  let draw;
  const headers=[20,19,15,12,-9].map((hours,i)=>({messageKey:i,messageId:'id'+i,author:(i%2?'news':'shop')+'@example.org',
    mime2DecodedSubject:i%2?'News '+i:'Your receipt',dateInSeconds:1e6+hours*3600,folder:{URI:'inbox'}}));
  const rows=headers.map((_,index)=>{
    let badge;
    const sender={append(node){badge=node;node.parentNode=sender;node.remove=()=>{badge=null;};}};
    return {index,dataset:{},removeAttribute(){},hasAttribute:()=>false,toggleAttribute(_,value){this.folded=value;},
      querySelector:selector=>selector==='.gm-thread-count'?badge:sender,get badge(){return badge;}};
  });
  let drawn=rows.slice();
  const relabelled=[];
  const tree={dispatchEvent:event=>relabelled.push([event.detail.index,...(event.detail._gmRowsInside?.rows || []).map(item=>item.index)].join()),querySelectorAll:()=>drawn,addEventListener(){},removeEventListener(){}};
  const view={rowCount:headers.length,getMsgHdrAt:i=>headers[i]};
  const win={CustomEvent:class{constructor(name,init){this.name=name;this.detail=init?.detail;}},document:{createElement:()=>({})},gDBView:view,requestAnimationFrame(fn){draw=fn;return 1;},MutationObserver:class {observe(){} disconnect(){}}};
  const saved=scope.MailServices;
  scope.MailServices={headerParser:{parseDecodedHeader:email=>[{email}]}};
  try{
    const controller=scope.installConsecutiveInboxRows(win,tree),paint=()=>{controller.schedule();draw();};
    paint();
    assert.deepEqual(rows.map(r=>r.folded),[false,false,true,false,false]);
    assert.equal(rows[0].badge.textContent,'2');
    assert.deepEqual(relabelled,['0,2'],'the visible row also shows the labels of the hidden one');
    drawn=[rows[0]];delete rows[0].dataset.gmRunCount;paint();
    assert.equal(rows[0].badge.textContent,'2','the other row is further down the list');
    drawn=[rows[2],rows[3]];rows[2].folded=false;paint();
    assert.equal(rows[2].folded,true,'its conversation is the row further up');
    headers.reverse();drawn=rows;paint();
    assert.deepEqual(rows.map(r=>r.folded),[false,false,true,false,false],'oldest first: the newest row stays');
    assert.equal(rows[4].badge.textContent,'2');
    win.gViewWrapper={showGroupedBySort:true};paint();
    assert.ok(rows.every(r=>!r.folded));
    assert.equal(relabelled.at(-1),'4','and drops them when the rows are apart again');
    controller.close();
  }finally{scope.MailServices=saved;}
});


function preparationFixture(){
 const local=require('./localization-context.cjs').createContext({});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/inbox.js'),'utf8'),local);
 vm.runInContext('conversationPreparationEnabled=true',local);
 const events=new Map(),windowEvents=new Map(),timers=new Map(),calls=[];let sequence=0,time=0,readerOpen=false,finish;
 const headers=[{folder:{URI:'inbox'},messageKey:1},{folder:{URI:'inbox'},messageKey:2}];
 const view={rowCount:2,getMsgHdrAt:index=>headers[index]};
 const tree={selectedIndex:0,addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name)};
 const win={gDBView:view,document:{getElementById:()=>({classList:{contains:()=>readerOpen}})},
  setTimeout(fn,delay){timers.set(++sequence,{fn,delay});return sequence;},clearTimeout:id=>timers.delete(id),
  addEventListener:(name,fn)=>windowEvents.set(name,fn),removeEventListener:name=>windowEvents.delete(name)};
 const ui=local.installConversationPreparation(win,tree,header=>{calls.push(header);return new Promise(resolve=>finish=resolve)},()=>time);
 const rows=headers.map((_,index)=>({index,isConnected:true}));
 const hover=index=>events.get('pointerover')({target:{closest:selector=>selector.startsWith('tr.')?rows[index]:null}});
 const fire=async()=>{const [id,timer]=timers.entries().next().value;timers.delete(id);timer.fn();await Promise.resolve();};
 return {local,win,tree,events,windowEvents,timers,calls,headers,rows,hover,fire,ui,finish:()=>finish(),time:value=>time=value,readerOpen:value=>readerOpen=value};
}

test('conversation preparation waits for intent and cancels scrolling, leaving and recycled rows',async()=>{
 const f=preparationFixture();f.hover(0);assert.equal(f.calls.length,0);assert.equal([...f.timers.values()][0].delay,200);
 f.hover(1);assert.equal(f.timers.size,1,'new row replaces the previous dwell');f.events.get('pointerleave')();assert.equal(f.timers.size,0);
 f.hover(0);f.events.get('wheel')();assert.equal(f.timers.size,0);f.hover(1);assert.equal(f.timers.size,0,'scroll quiet period suppresses scheduling');
 f.time(300);f.hover(0);f.rows[0].index=1;await f.fire();assert.equal(f.calls.length,0,'recycled rows cannot prepare stale messages');
 f.hover(1);await f.fire();assert.equal(f.calls[0],f.headers[1]);f.finish();await new Promise(setImmediate);f.ui.close();
 assert.equal(f.events.size,0);assert.equal(f.windowEvents.size,0);assert.equal(f.timers.size,0);
});

test('keyboard preparation respects the Gmail cursor and serializes speculative work',async()=>{
 const f=preparationFixture();f.tree._gmKeyboardCursor={view:f.win.gDBView,index:1};
 f.events.get('keyup')({key:'j'});await f.fire();assert.equal(f.calls[0],f.headers[1]);
 f.hover(0);assert.equal(f.timers.size,0,'only one speculative lookup runs at a time');
 f.finish();await new Promise(setImmediate);assert.equal(f.timers.size,1);await f.fire();assert.equal(f.calls[1],f.headers[0]);
 f.ui.close();f.finish();await new Promise(setImmediate);assert.equal(f.timers.size,0,'completion cannot reschedule after shutdown');
});

test('preparation skips editing, disabled cache, reader opening and obsolete views',async()=>{
 const f=preparationFixture();
 f.events.get('keyup')({key:'j',target:{closest:()=>({})}});assert.equal(f.timers.size,0);
 vm.runInContext('var conversationCacheSize=0',f.local);f.hover(0);assert.equal(f.timers.size,0);
 vm.runInContext('conversationCacheSize=200',f.local);f.hover(0);f.readerOpen(true);await f.fire();assert.equal(f.calls.length,0);
 f.readerOpen(false);f.hover(0);f.win.gDBView={...f.win.gDBView};await f.fire();assert.equal(f.calls.length,0);
 f.hover(1);f.events.get('viewchange')();assert.equal(f.timers.size,0);f.ui.close();
});


test('turning preparation off suppresses pending intent without disabling the conversation cache',async()=>{
 const f=preparationFixture();f.hover(0);
 vm.runInContext('conversationPreparationEnabled=false',f.local);await f.fire();assert.equal(f.calls.length,0);
 f.hover(1);assert.equal(f.timers.size,0);
 vm.runInContext('conversationPreparationEnabled=true',f.local);f.hover(1);await f.fire();assert.equal(f.calls.length,1);
 f.finish();f.ui.close();
});

test('densityRowHeightOffset returns larger height for comfortable and tighter for compact',()=>{
  assert.equal(scope.densityRowHeightOffset('compact'),0);
  assert.equal(scope.densityRowHeightOffset('native'),6);
  assert.equal(scope.densityRowHeightOffset('comfortable'),14);
});
test('smartCrop cleans invisible preheader padding, quoted replies, signatures, and crops at word boundaries',()=>{
  const raw='Hello\u200B world --- update\n> quoted line\n-- \nSignature here';
  const hdr={getStringProperty:()=>raw};
  assert.equal(scope.cachedMessagePreview(hdr,{smartCrop:true}),'Hello world update');
  const longText='Word '.repeat(60).trim();
  const cropped=scope.cachedMessagePreview({getStringProperty:()=>longText},{smartCrop:true});
  assert.ok(cropped.endsWith('…'));
  assert.ok(cropped.length<=240);
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=>'Hello\u200B\n> quote'},{smartCrop:false}),'Hello\u200B > quote');
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=>'<p data-pm-slice="1 1 ">Hi Alice,</p> <p><strong>Special Offers</strong></p>'},{smartCrop:true}),'Hi Alice, Special Offers');
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=>'<!-- FALL ACCENTS --> <!DOCTYPE html> <html> <head> <meta charset="UTF-8"> <title>Ad</title> </head> <body>Save 50% today</body></html>'},{smartCrop:true}),'Save 50% today');
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=>'[ View in browser ](https://t.media.example.com/mk/123) [Privacy Policy](https://example.com/p) Flash sale starts now'},{smartCrop:true}),'Flash sale starts now');
  assert.equal(scope.cachedMessagePreview({mime2DecodedSubject:'Final day for Black Friday deals',getStringProperty:()=>'Final day for Black Friday deals - 11:59 p.m. EST This email was sent to you as HTML-only. To view it, please visit: https://uwi.soundestlink.com/ce/v/123'},{smartCrop:true}),'11:59 p.m. EST');
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=>'<!DOCTYPE html><html><head><style>a, a:focus, a:active, img, img:'},{smartCrop:true}),'');
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=>'[ View in browser ](https://t.example.com) ✉️ support@example.com | [Un'},{smartCrop:true}),'');
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=>'TikTok Logo Dear customer, here is your code'},{smartCrop:true}),'Dear customer, here is your code');
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=>'<custom-card><section><font color="red">Sale</font></section><div class="trunc'},{smartCrop:true}),'Sale');
  assert.equal(scope.cachedMessagePreview({getStringProperty:()=>'<!-- Preview Text --><div style="display:none">Will &quot;The Body&quot; return to Netflix?&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div><!--[if mso]><xml><o:OfficeDocumentSettings/></xml><![endif]--><style>.x{color:red}</style>Banner image Check out the latest updates.'},{smartCrop:true}),'Will "The Body" return to Netflix? Banner image Check out the latest updates.');
});
test('extractMimeBody and mimeMessagePreview recover HTML previews when text/plain is empty',()=>{
  const mime={
    contentType:'multipart/alternative',
    parts:[
      {contentType:'text/plain',body:''},
      {contentType:'text/html',body:'<!-- Preview Text --><div>Will &quot;The Body&quot; return to Netflix?&#847;&zwnj;&nbsp;</div>'}
    ],
    coerceBodyToPlaintext(){return '';}
  };
  assert.equal(scope.extractMimeBody(mime,null).trim(),'Will &quot;The Body&quot; return to Netflix?&#847;&zwnj;&nbsp;');
  const savedChrome=scope.ChromeUtils;
  try{
    let seenOpts=null;
    scope.ChromeUtils={importESModule:()=>({MsgHdrToMimeMessage(_hdr,_sink,cb,_dl,opts){seenOpts=opts;cb(_hdr,mime);}})};
    let out1='',out2='';
    assert.equal(scope.mimeMessagePreview({messageSize:135000,folder:{}},{smartCrop:true},t=>{out1=t;}),true);
    assert.equal(out1,'Will "The Body" return to Netflix?');
    assert.equal(seenOpts.saneBodySize,false);
    assert.equal(scope.mimeMessagePreview({messageSize:135000,folder:{}},{smartCrop:false},t=>{out2=t;}),true);
    assert.equal(out2,'Will "The Body" return to Netflix?');
  }finally{scope.ChromeUtils=savedChrome;}
});
test('extractMimeBody skips padding-only text/plain, localMessagePreview bypasses padded native previews, and fetchGuard recovers stalled fetches',()=>{
  const mimeWithPadPlain={
    contentType:'multipart/alternative',
    parts:[
      {contentType:'text/plain',body:'&#8199; &#847; '.repeat(20)},
      {contentType:'text/html',body:'<div>Real order update for you</div>'}
    ],
    coerceBodyToPlaintext(){return '&#8199; &#847; '.repeat(20);}
  };
  assert.equal(scope.extractMimeBody(mimeWithPadPlain,null).trim(),'Real order update for you');

  const paddedPreview='Example Brand '+'\u200E \u3164'.repeat(80);
  const paddedHeader={charset:'utf-8',getStringProperty:()=>paddedPreview,folder:{getMsgInputStream:()=>({close(){}}),getMsgTextFromStream:()=>'Example Brand \u200E\u3164 Full order details are ready for review.'}};
  assert.equal(scope.localMessagePreview(paddedHeader,{smartCrop:true}),'Example Brand Full order details are ready for review.');

  const timers=new Map();let nextId=0;
  const win={setTimeout(fn,ms){const id=++nextId;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}};
  const queue=scope.createPreviewQueue(win);
  let ready1=0,ready2=0;
  const h1={messageKey:10,flags:0,getStringProperty:()=>'',folder:{URI:'imap://x/INBOX',fetchMsgPreviewText:()=>true}};
  const h2={messageKey:11,flags:0,getStringProperty:()=>'',folder:{URI:'imap://x/INBOX',getMsgInputStream:()=>({close(){}}),getMsgTextFromStream:()=>'Second message body'}};
  queue.get(h1,()=>true,()=>ready1++,true,{smartCrop:true});
  queue.get(h2,()=>true,()=>ready2++,true,{smartCrop:true});
  const drainTimer=[...timers.entries()][0];timers.delete(drainTimer[0]);drainTimer[1].fn();
  const guardTimer=[...timers.entries()].find(([,t])=>t.ms===5000);
  assert.ok(guardTimer,'arms fetch guard when native fetch stays pending');
  timers.delete(guardTimer[0]);guardTimer[1].fn();
  const nextDrain=[...timers.entries()][0];timers.delete(nextDrain[0]);nextDrain[1].fn();
  assert.equal(ready2,1,'subsequent preview continues after stalled fetch timeout');
  queue.close();
});

test('previews use the HTML version like Gmail, without markup, styles or attached messages',()=>{
  const text=html=>scope.previewHtmlText(html).replace(/\s+/g,' ').trim();
  assert.equal(text('<head><title>x</title></head><style>p{}</style><div style="display:none">24 doors</div><p>Hel<b>lo</b>, you</p>'),'24 doors Hello, you');
  assert.equal(text('<a title="a > b" href=x>link</a><!-- <p>no</p> --><br>5 < 6'),'link 5 < 6');
  assert.equal(text('<p>kept</p><style>unclosed'),'kept');
  const plain={contentType:'text/plain',body:'Ricardo https://example.org Ciao'},html={contentType:'text/html',body:'<p>Ciao Anna</p>'};
  const body=(type,...parts)=>scope.extractMimeBody({contentType:'message/rfc822',parts:[{contentType:type,parts}]},null).trim();
  assert.equal(body('multipart/alternative',plain,html),'Ciao Anna');
  assert.equal(body('multipart/alternative',plain,{contentType:'multipart/related',parts:[html]}),'Ciao Anna');
  assert.equal(body('multipart/alternative',plain,{contentType:'text/html',body:'<img src=x>'}),plain.body);
  assert.equal(body('multipart/mixed',plain,{contentType:'message/rfc822',parts:[html]}),plain.body,'a forwarded attachment does not replace the message');
});

test('the HTML preview replaces the plain one in the background from local mail only',()=>{
  const timers=new Map();let nextId=0,calls=[],pending=null;
  const win={setTimeout(fn,ms){timers.set(++nextId,{fn,ms});return nextId;},clearTimeout(id){timers.delete(id);}};
  const run=()=>{const [id,timer]=[...timers].find(([,t])=>t.ms<100)||[];if(!id)return false;timers.delete(id);timer.fn();return true;};
  const mime=text=>({contentType:'message/rfc822',parts:[{contentType:'text/html',body:`<p>${text}</p>`}]});
  const header=(messageKey,extra={})=>({messageKey,messageSize:5000,getStringProperty:()=>'Plain text',folder:{URI:'imap://x/INBOX'},...extra});
  const saved=scope.ChromeUtils,savedDate=require('node:vm').runInContext('Date',scope);
  try{
    scope.ChromeUtils={importESModule:()=>({MsgHdrToMimeMessage(h,_s,cb,download){calls.push([h.messageKey,download]);pending=text=>cb(h,mime(text));}})};
    const queue=scope.createPreviewQueue(win),settings={smartCrop:true};let ready=0;
    const first=header(1);
    assert.equal(queue.get(first,()=>true,()=>ready++,true,settings),'Plain text','the row is never blank while waiting');
    queue.get(first,()=>true,()=>{throw Error('a later refresh must not replace the waiting row');},false,settings);
    let secondCurrent=true;queue.get(header(2),()=>secondCurrent,()=>ready++,true,settings);
    run();assert.deepEqual(calls,[[1,false]],'never downloads, one message at a time');assert.equal(run(),false);
    pending('From HTML');assert.equal(ready,1);
    assert.equal(queue.get(first,()=>true,()=>{},true,settings),'From HTML');
    secondCurrent=false;run();assert.equal(calls.length,1,'rows scrolled away are skipped');
    for(const [h,options] of [[header(3,{messageSize:5e6}),settings],[header(4),{smartCrop:false}],[header(5,{folder:{URI:'imap://x/INBOX',getMsgInputStream:()=>({close(){}}),getMsgTextFromStream:()=>'Banner\nLocal text'}}),scope.previewTextSettings({enabled:true,lines:1})]])
      queue.get(h,()=>true,()=>{},true,options);
    for(let i=0;i<10 && run();i++);
    assert.equal(calls.length,1,'large messages, raw previews and skipped lines keep the plain preview');
    const banner=scope.previewTextSettings({enabled:true,text:'External sender: be careful'}),trimmed=header(8);
    queue.get(trimmed,()=>true,()=>ready++,true,banner);run();pending('External&nbsp;sender:</p><p>be careful</p><p>Real text');
    assert.equal(queue.get(trimmed,()=>true,()=>{},true,banner),'Real text','a banner chosen in the settings is removed from HTML too');ready=1;
    // Failed reads are repeated a few times, then given up for a while.
    const failing=header(6),dateNow=Date.now;let clock=dateNow(),reads=0,visible=true;
    const later=()=>{const [id,timer]=[...timers].find(([,t])=>t.ms>=2000 && t.ms!==5000)||[];if(!id)return 0;timers.delete(id);clock+=timer.ms;timer.fn();return timer.ms;};
    scope.Date=class extends Date{static now(){return clock;}};
    scope.ChromeUtils={importESModule:()=>({MsgHdrToMimeMessage(h,_s,cb){if(++reads===3)cb(h,mime('Third time lucky'));else if(reads===1)cb(h,null);else throw Error('folder is busy');}})};
    queue.get(failing,()=>visible,()=>ready++,true,settings);run();
    assert.equal(queue.get(failing,()=>visible,()=>{},true,settings),'Plain text');assert.equal(run(),false,'no immediate retry');assert.equal(ready,1);
    assert.equal(later(),2050);run();assert.equal(later(),8050);run();
    assert.equal(reads,3);assert.equal(ready,2,'the row is repainted by the original callback');
    assert.equal(queue.get(failing,()=>visible,()=>{},true,settings),'Third time lucky');
    reads=3;queue.get(header(9),()=>visible,()=>ready++,true,settings);run();visible=false;later();
    assert.equal(run(),false,'rows no longer shown are not retried');assert.equal(reads,4);
    visible=true;queue.get(header(10),()=>true,()=>ready++,true,settings);run();
    while(later())run();
    assert.equal(reads,8,'one read and three retries at most');
    // A row redrawn while it waits hands the retry over to its new contents.
    let oldRow=true,repainted=0;const redrawn=header(11);reads=1;
    queue.get(redrawn,()=>oldRow,()=>{throw Error('the replaced row must not be repainted');},true,settings);run();
    oldRow=false;assert.equal(queue.get(redrawn,()=>true,()=>repainted++,true,settings),'Plain text');
    assert.equal(run(),false,'the pause is respected');later();run();
    assert.equal(repainted,1);assert.equal(queue.get(redrawn,()=>true,()=>{},true,settings),'Third time lucky');
    queue.get(header(7),()=>true,()=>{},true,settings);queue.close();assert.equal(timers.size,0);
  }finally{scope.ChromeUtils=saved;scope.Date=savedDate;}
});

test('native checkbox and star titles are shortened independently of indicators', () => {
  const checkbox = {title:'Select the current row'};
  scope.shortenInboxTitle({target:{closest: selector => selector === '.tree-view-row-select-checkbox' ? checkbox : null}});
  assert.equal(checkbox.title, 'Select');
  for (const [title, expected] of [['Message starred', 'Starred'], ['Message not starred', 'Not starred'], ['Segnato', 'Segnato']]) {
    const button = {title};
    scope.shortenInboxTitle({target:{closest: selector => selector === '.flaggedcol-column button' ? button : null}});
    assert.equal(button.title, expected);
  }
  const indicator = {title:'Sent only to me', closest: () => null};
  scope.shortenInboxTitle({target:indicator});
  assert.equal(indicator.title, 'Sent only to me');
});

test('subject hover removes the native cell title even after row recycling', () => {
  const attrs = new Map([['aria-label','Subject']]);
  const cell = {hasAttribute: key => attrs.has(key), removeAttribute: key => attrs.delete(key)};
  const target = {title:'Archive conversation', closest: selector => selector === '.subjectcol-column' ? cell : null};
  for (const title of ['First subject', 'Next subject']) {
    attrs.set('title', title);
    scope.shortenInboxTitle({target});
    assert.equal(attrs.has('title'), false);
    assert.equal(attrs.get('aria-label'), 'Subject');
    assert.equal(target.title, 'Archive conversation');
  }
});

test('two folded notifications keep their count after individual lookups and selection redraws',()=>{
  let draw;
  const headers=[1,2].map(messageKey=>({messageKey,messageId:'id'+messageKey,author:'sbb@example.org',
    mime2DecodedSubject:'Your online purchase',folder:{URI:'inbox'}}));
  const rows=headers.map((_,index)=>{
    let badge;
    const sender={append(node){badge=node;node.parentNode=sender;node.remove=()=>{badge=null;};}};
    return {index,dataset:{},hasAttribute:()=>false,toggleAttribute(_,value){this.folded=value;},
      querySelector:selector=>selector==='.gm-thread-count'?badge:sender,get badge(){return badge;}};
  });
  const tree={querySelectorAll:()=>rows,addEventListener(){},removeEventListener(){}};
  const win={document:{createElement:()=>({})},gDBView:{rowCount:2,getMsgHdrAt:i=>headers[i]},
    requestAnimationFrame(fn){draw=fn;return 1;},MutationObserver:class {observe(){} disconnect(){}}};
  const saved=scope.MailServices;
  scope.MailServices={headerParser:{parseDecodedHeader:email=>[{email}]}};
  try {
    let preview;
    headers[0].isRead=true;
    headers[1].isRead=false;
    const controller=scope.installConsecutiveInboxRows(win,tree,(row,related)=>{
      if(row===rows[0])preview=scope.threadPreviewHeader(win.gDBView,row.index,headers[0],related);
    });
    controller.schedule();draw();
    assert.equal(rows[0].badge.textContent,'2');
    assert.equal(preview,headers[1],'the visible snippet comes from the hidden unread root');
    headers[1].isRead=true;
    rows.forEach((row,i)=>{row._gmResolvedConversation=[headers[i]];});
    controller.schedule();draw();
    assert.equal(rows[1].folded,true);
    assert.equal(preview,headers[0],'all-read restores the original row preview');
    assert.equal(rows[0].badge?.textContent,'2');
    scope.renderThreadCount(win,rows[0],1);
    assert.equal(rows[0].badge?.textContent,'2');
    rows[0]._gmResolvedConversation=headers;
    controller.schedule();draw();
    assert.equal(rows[0].badge?.textContent,'2');
  } finally {scope.MailServices=saved;}
});

test('alternate mailbox reply and older Inbox pair fold immediately before asynchronous lookup',()=>{
 const folder={URI:'inbox',server:{key:'account'}};
 const header=(messageKey,author,recipients,parent)=>({messageKey,author,recipients,folder,dateInSeconds:messageKey*100,
   messageId:'id'+messageKey,mime2DecodedSubject:'Retour',numReferences:parent?1:0,getStringReference:()=>parent});
 const me='Casey Jones <casey@example.org>',peer='Smith Alex <alex.smith@work.example>';
 const root=header(1,peer,me),mine=header(2,me,peer,'id1'),last=header(3,'Alex Smith <smith.alex@personal.example>',me,'missing@server.outlook.com');
 const view={rowCount:2,getMsgHdrAt:i=>[last,root][i],getThreadContainingIndex:i=>({numChildren:i?2:1,getChildHdrAt:n=>i?[root,mine][n]:last})};
 const rows=[last,root].map((h,index)=>({index,dataset:{},_gmResolvedConversation:[h],removeAttribute(){},hasAttribute:()=>false,toggleAttribute(_,v){this.folded=v;},querySelector:()=>null}));
 let draw;
 const win={gDBView:view,requestAnimationFrame(fn){draw=fn;return 1;},MutationObserver:class{observe(){}disconnect(){}}};
 const tree={querySelectorAll:()=>rows,addEventListener(){},removeEventListener(){}};
 const saved=scope.MailServices;
 const parser={parseEncodedHeader:v=>{const [,name,email]=v.match(/^(.*) <(.*)>$/);return [{name,email}]}};
 scope.MailServices={headerParser:parser};
 try{
   const controller=scope.installConsecutiveInboxRows(win,tree);
   controller.schedule();draw();
   assert.equal(rows[0].dataset.gmRunCount,'3');assert.equal(rows[1].folded,true);
   assert.deepEqual(Array.from(scope.consecutiveConversationRows(view,last,0,parser),h=>h.messageKey),[1,2]);
   mine.recipients='Another Person <other@example.org>';controller.schedule();draw();
   assert.equal(rows[1].folded,false);
   controller.close();
 }finally{scope.MailServices=saved;}
});


test('archive the entire folded Inbox pair and alternate reply from list, hover and reader',async()=>{
 const ctx=require('./localization-context.cjs').createContext({});
 for(const file of ['inbox','independent-reader','reading']){
   vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/'+file+'.js'),'utf8'),ctx);
 }
 const folder={URI:'inbox',server:{key:'account'}};
 const header=(messageKey,author,recipients,parent)=>({messageKey,author,recipients,folder,dateInSeconds:messageKey*100,
   messageId:'id'+messageKey,mime2DecodedSubject:'Retour',numReferences:parent?1:0,getStringReference:()=>parent});
 const me='Casey Jones <casey@example.org>',peer='Smith Alex <alex.smith@work.example>';
 const root=header(1,peer,me),mine=header(2,me,peer,'id1'),last=header(3,'Alex Smith <smith.alex@personal.example>',me,'missing@server.outlook.com');
 const view={rowCount:2,getMsgHdrAt:i=>[last,root][i],getThreadContainingIndex:i=>({numChildren:i?2:1,getChildHdrAt:n=>i?[root,mine][n]:last})};
 folder.isSpecialFolder=flag=>flag===1;
 view.findIndexOfMsgHdr=h=>h===last?0:1;
 const calls=[];
 ctx.Ci={nsMsgFolderFlags:{Inbox:1}};
 ctx.MailServices={headerParser:{parseEncodedHeader:v=>{
   const [,name,email]=v.match(/^(.*) <(.*)>$/);return [{name,email}];
 }}};
 ctx.acquireConversationLookups=()=>({get:h=>({promise:Promise.resolve({messages:[h]})}),close(){}});
 ctx.ChromeUtils={importESModule:()=>({MessageArchiver:class{
   static canArchive(){return true;}
   archiveMessages(messages){calls.push(Array.from(messages,h=>h.messageKey).sort());}
 }})};
 const win={gDBView:view};
 const sent={...mine,messageKey:4,folder:{URI:'sent'}};
 await ctx.archiveInboxSelection(win,[last]);
 await ctx.archiveInboxSelection(win,[last],null,last);
 await ctx.archiveInboxSelection(win,[last],[root,mine,sent,last]);
 assert.deepEqual(calls,[[1,2,3],[1,2,3],[1,2,3]]);
 assert.equal(ctx.archiveInboxSelection(win,[sent]),false);
});

test('a read conversation previews your own reply from Sent when it is the last message',()=>{
  const root={isRead:true,dateInSeconds:1},reply={isRead:true,dateInSeconds:2},mine={isRead:true,dateInSeconds:3,folder:{URI:'sent'}};
  const native=[root,reply],view={getThreadContainingIndex:()=>({numChildren:native.length,getChildHdrAt:i=>native[i]})};
  assert.equal(scope.threadPreviewHeader(view,0,root,[root,mine,reply]),mine);
  reply.isRead=false;
  assert.equal(scope.threadPreviewHeader(view,0,root,[root,mine,reply]),reply);
  assert.equal(scope.threadPreviewHeader({getThreadContainingIndex:()=>({numChildren:1})},0,root,[root,mine]),mine,'a single received message');
  const deleted={isRead:false,dateInSeconds:9,folder:{isSpecialFolder:flag=>!!(flag&0x100)}};
  assert.equal(scope.threadPreviewHeader(view,0,root,[root,mine,{...reply,isRead:true},deleted]),reply,'a deleted reply never returns');
});

test('a conversation has an attachment when any of its messages does',()=>{
  const file=0x10000000,root={flags:1},reply={flags:file|1},mine={flags:file,folder:{URI:'sent'}},native=[root,reply];
  const view={getThreadContainingIndex:()=>({numChildren:native.length,getChildHdrAt:i=>native[i]})};
  assert.equal(scope.conversationHasAttachment(view,0,root),true,'Thunderbird itself looks at the first message only');
  reply.flags=1;assert.equal(scope.conversationHasAttachment(view,0,root),false);
  assert.equal(scope.conversationHasAttachment(view,0,root,[mine]),true,'a file you sent counts');
  mine.folder.isSpecialFolder=flag=>!!(flag&0x100);
  assert.equal(scope.conversationHasAttachment(view,0,root,[mine]),false,'a deleted one does not');
  assert.equal(scope.conversationHasAttachment({getThreadContainingIndex(){throw Error('changed');}},0,reply),false);
});

test('a mail with only pictures has no preview, like in Gmail',()=>{
  const timers=[],win={setTimeout:fn=>timers.push(fn),clearTimeout(){}},saved=scope.ChromeUtils;
  const mime=body=>({contentType:'message/rfc822',parts:[{contentType:'text/html',body}],coerceBodyToPlaintext:()=>'Red light photo'});
  const picture='<p><img src="https://example.com/a.png" alt="Red light photo"></p>';
  assert.equal(scope.extractMimeBody(mime(picture),{}),null);
  assert.equal(scope.extractMimeBody(mime(picture+'<p>Hello</p>'),{}).trim(),'Hello');
  assert.equal(scope.extractMimeBody(mime('<p></p>'),{}),'Red light photo','other unreadable mails keep the fallback');
  try{
    scope.ChromeUtils={importESModule:()=>({MsgHdrToMimeMessage:(h,_s,cb)=>cb(h,mime(picture))})};
    const queue=scope.createPreviewQueue(win),header={messageKey:1,messageSize:500,folder:{URI:'imap://x/INBOX'},getStringProperty:()=>'Red light photo'};let ready=0;
    queue.get(header,()=>true,()=>ready++,true,{smartCrop:true});timers.shift()();
    assert.equal(ready,1,'the row drops the text shown while waiting');assert.equal(queue.get(header,()=>true,()=>{},true,{smartCrop:true}),'');
    queue.close();
  }finally{scope.ChromeUtils=saved;}
});

test('messages follow the order they arrived in, not the dates their senders wrote',()=>{
  const at=(name,date,received,isRead=true)=>({messageId:name,author:name,isRead,dateInSeconds:date,getUint32Property:key=>key==='dateReceived'?received:0});
  const list=[at('Cal',10,100),at('Deb',90,200),at('Eli',20,300),at('Fay',50,400)];
  const view={getThreadContainingIndex:()=>({numChildren:4,getChildHdrAt:i=>list[i]})};
  assert.equal(scope.threadPreviewHeader(view,0,list[0]),list[3]);
  list[1].isRead=list[2].isRead=false;
  assert.equal(scope.threadPreviewHeader(view,0,list[0]),list[1]);
  assert.equal(scope.messageArrival({dateInSeconds:7,getUint32Property:()=>0}),7,'no received time');
  assert.equal(scope.messageArrival({date:8000000,getUint32Property(){throw Error('gone')}}),8);
  const parser={parseDecodedHeader:name=>[{name,email:name.toLowerCase()+'@example.com'}]};
  const people=scope.gmailConversationParticipants([list[3],list[1],list[0],list[2]].map(item=>({...item,isRead:true})),{parser});
  assert.match(JSON.stringify(people),/Cal.*Deb.*Eli.*Fay/);
});

test('folded preview follows the earliest unread across roots and the last message once all are read',()=>{
  const messages=[1,2,3,4].map(dateInSeconds=>({dateInSeconds,isRead:dateInSeconds===1}));
  const [root,second,third,last]=messages;
  const native=[root,last,third];
  const view={getThreadContainingIndex:()=>({numChildren:native.length,getChildHdrAt:i=>native[i]})};
  const newest={dateInSeconds:5,isRead:true};
  const preview=()=>scope.threadPreviewHeader(view,0,root,[second,newest]);
  assert.equal(preview(),second);
  second.isRead=true;
  assert.equal(preview(),third);
  third.isRead=last.isRead=true;
  assert.equal(preview(),newest);
});

test('inbox envelope marks every native and folded reply read without touching another selection',()=>{
  const local=require('./localization-context.cjs').createContext({MailServices:{}});
  for(const file of ['reading','context-menu','inbox']){
    vm.runInContext(fs.readFileSync('thunder-g/'+file+'.js','utf8'),local);
  }
  const writes=[];
  const folder=URI=>({URI,markMessagesRead(batch,read){
    assert.equal(read,true);
    for(const h of batch){assert.equal(h.folder,this);writes.push(h.messageKey);h.isRead=read;}
  }});
  const inbox=folder('inbox'),sent=folder('sent');
  const [root,reply,otherRoot,last,unrelated]=[1,2,3,4,5].map(messageKey=>({
    messageKey,isRead:messageKey===1,folder:messageKey===3?sent:inbox
  }));
  const tree={selectedIndices:[4]};
  const view={getMsgHdrAt:()=>root,getThreadContainingIndex:()=>({numChildren:3,getChildHdrAt:i=>[root,reply,last][i]})};
  const win={document:{getElementById:()=>tree},gDBView:view};
  local.runRowAction(win,{index:0,dataset:{}},'cmd_markAsRead',{key:1,folderURI:'inbox',related:[root,otherRoot,last]});
  assert.deepEqual(writes.sort(),[1,2,3,4]);
  assert.ok([root,reply,otherRoot,last].every(h=>h.isRead));
  assert.equal(unrelated.isRead,false);
  assert.equal(tree.selectedIndices.length,0);
});
