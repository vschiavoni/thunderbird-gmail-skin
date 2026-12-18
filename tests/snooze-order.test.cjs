const {test}=require('node:test');
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
test('effective Inbox sort follows native threading without modifying message dates and restores native sort on close',()=>{
  const columns=new Map(),events=new Map(),tasks=new Map();let observer;
  const a={dateInSeconds:10,getStringProperty:()=>''},b={dateInSeconds:20,getStringProperty:()=> '100'};
  const thread={numChildren:2,getChildHdrAt:i=>[a,b][i]};for(const header of [a,b])header.folder={URI:'unified-inbox',msgDatabase:{getThreadContainingMsgHdr:()=>thread}};
  const native={getCustomColumns:()=>[...columns].map(([id])=>({id})),addCustomColumn:(id,properties)=>columns.set(id,properties),removeCustomColumn:id=>columns.delete(id)};
  const win={gFolder:{URI:'inbox',flags:1},gDBView:{sortType:18,sortOrder:2,viewFlags:1,rowCount:2,getMsgHdrAt:i=>[a,b][i],getThreadContainingMsgHdr:()=>thread},
    gViewWrapper:{showGroupedBySort:false,sort(id){win.gDBView.curCustomColumn=id==='dateCol'?'':id;win.gDBView.sortType=id==='dateCol'?18:34;}},
    addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name),setInterval:fn=>{tasks.set(1,fn);return 1;},clearInterval:id=>tasks.delete(id)};
  const scope=vm.createContext({ChromeUtils:{importESModule:()=>({ThreadPaneColumns:native})},gmText:s=>s,Ci:{nsMsgFolderFlags:{Inbox:1},nsMsgViewSortType:{byDate:18},nsMsgViewFlagsType:{kThreadedDisplay:1}},thunderGSnooze:{subscribe(fn){observer=fn;return ()=>observer=null;}}});
  vm.runInContext(fs.readFileSync('thunder-g/snooze-order.js','utf8'),scope);
  const order=scope.createSnoozeOrder(),pane=order.attach(win);
  assert.equal(win.gDBView.curCustomColumn,'gmSnoozeThreadOrder');
  assert.equal(columns.get('gmSnoozeThreadOrder').sortCallback(a),100);
  assert.equal(columns.get('gmSnoozeOrder').sortCallback(a),10);
  win.gDBView.viewFlags=0;tasks.get(1)();assert.equal(win.gDBView.curCustomColumn,'gmSnoozeOrder');
  win.gDBView.sortType=19;win.gDBView.curCustomColumn='';observer();assert.equal(win.gDBView.sortType,19,'sender sort stays native');
  win.gDBView.sortType=18;observer();assert.equal(win.gDBView.curCustomColumn,'gmSnoozeOrder');
  pane.close();assert.equal(win.gDBView.curCustomColumn,'');assert.equal(tasks.size,0);assert.equal(events.size,0);assert.equal(observer,null);
  order.close();assert.equal(columns.size,0);assert.equal(a.dateInSeconds,10);assert.equal(b.dateInSeconds,20);
});

test('late return metadata invalidates native cached keys without changing row count',()=>{
  const columns=new Map(),calls=[],timers=[];let returned='',observer,mailListener,removedListener;
  const tree={dragging:false,inKeyDnD:false,hasAttribute(){return this.dragging},querySelector(){return null}};
  const header={dateInSeconds:10,getStringProperty:()=>returned};
  const viewThread={numChildren:2,getChildHdrAt:i=>i?{dateInSeconds:200,getStringProperty:()=>''}:header};
  header.folder={msgDatabase:{getThreadContainingMsgHdr:()=>({numChildren:1,getChildHdrAt:()=>header})}};
  const service={orderRevision:0,subscribe(fn){observer=fn;return ()=>{}}};
  const view={sortType:18,sortOrder:2,viewFlags:1,rowCount:1,getMsgHdrAt:()=>header,getThreadContainingMsgHdr:()=>viewThread};
  const win={document:{getElementById:()=>tree},gFolder:{URI:'unified-inbox',flags:1},gDBView:view,gViewWrapper:{sort(id){calls.push(id);view.curCustomColumn=id==='dateCol'?'':id;view.sortType=id==='dateCol'?18:34;}},addEventListener(){},removeEventListener(){},setInterval:fn=>{timers.push(fn);return 1},clearInterval(){}};
  const scope=vm.createContext({MailServices:{mfn:{addListener(listener){mailListener=listener;},removeListener(listener){removedListener=listener;}}},ChromeUtils:{importESModule:()=>({ThreadPaneColumns:{getCustomColumns:()=>[],addCustomColumn:(id,column)=>columns.set(id,column),removeCustomColumn(){}}})},gmText:s=>s,Ci:{nsIMsgFolderNotificationService:{msgAdded:1},nsMsgFolderFlags:{Inbox:1},nsMsgViewSortType:{byDate:18},nsMsgViewFlagsType:{kThreadedDisplay:1}},thunderGSnooze:service});
  vm.runInContext(fs.readFileSync('thunder-g/snooze-order.js','utf8'),scope);
  const order=scope.createSnoozeOrder(),pane=order.attach(win);
  returned='100';service.orderRevision++;timers[0]();
  assert.equal(columns.get('gmSnoozeThreadOrder').sortCallback(header),100,'sorting reads stable database threads rather than querying the view while it sorts');
  returned='300';service.orderRevision++;timers[0]();
  assert.deepEqual(calls.slice(-2),['dateCol','gmSnoozeThreadOrder'],'same native column must invalidate cached keys after a late stamp');
  assert.equal(columns.get('gmSnoozeThreadOrder').sortCallback(header),300);
  const count=calls.length;timers[0]();assert.equal(calls.length,count,'unchanged views do not repeatedly sort');
  view.rowCount++;timers[0]();observer();assert.equal(calls.length,count,'expanding a native thread or unchanged journal updates do not sort and collapse it');
  const beforeDrag=calls.length;tree.dragging=true;service.orderRevision++;timers[0]();observer();assert.equal(calls.length,beforeDrag,'mouse dragging keeps native row indices stable');
  tree.dragging=false;tree.inKeyDnD='rethread';timers[0]();assert.equal(calls.length,beforeDrag,'Betterbird keyboard rethreading is not interrupted');
  tree.inKeyDnD=false;timers[0]();assert.ok(calls.length>beforeDrag,'deferred ordering resumes after the native operation');
  const beforeArrival=calls.length;mailListener.msgAdded({folder:{URI:'unified-inbox'}});timers[0]();
  assert.deepEqual(calls.slice(beforeArrival),['dateCol','gmSnoozeThreadOrder'],'a reply re-sorts a collapsed thread even when rowCount is unchanged');
  const afterArrival=calls.length;timers[0]();assert.equal(calls.length,afterArrival,'arrival does not cause repeated sorting');
  pane.close();order.close();assert.equal(removedListener,mailListener);
});

test('closing an older runtime leaves replacement sort handlers and active views intact',()=>{
 const columns=new Map();const native={getCustomColumns:()=>[...columns].map(([id,column])=>({id,handler:{getSortLongForRow:column.sortCallback}})),addCustomColumn:(id,column)=>columns.set(id,column),removeCustomColumn:id=>columns.delete(id)};
 const scope=vm.createContext({ChromeUtils:{importESModule:()=>({ThreadPaneColumns:native})},gmText:s=>s});
 vm.runInContext(fs.readFileSync('thunder-g/snooze-order.js','utf8'),scope);
 const old=scope.createSnoozeOrder(),current=scope.createSnoozeOrder();const handler=columns.get('gmSnoozeThreadOrder');old.close();
 assert.equal(columns.size,2);assert.equal(columns.get('gmSnoozeThreadOrder'),handler);current.close();assert.equal(columns.size,0);
});

test('an Inbox without returned reminders is not rescanned across folder switches until return revision or messages change',()=>{
 const columns=new Map(),timers=[],events=new Map();let notify,reads=0,threads=0;
 const header={getStringProperty(){reads++;return ''}};
 const thread={numChildren:1,getChildHdrAt:()=>header};
 const service={orderRevision:0,subscribe(fn){notify=fn;return ()=>{}}};
 const view={sortType:18,sortOrder:2,viewFlags:1,rowCount:100,numMsgsInView:100,getMsgHdrAt:()=>header,getThreadContainingMsgHdr(){threads++;return thread}};
 const win={gFolder:{URI:'inbox',flags:1},gDBView:view,gViewWrapper:{sort(){assert.fail('no snooze return means native sorting stays intact')}},addEventListener:(name,fn)=>events.set(name,fn),removeEventListener(){},setInterval:fn=>{timers.push(fn);return 1},clearInterval(){}};
 const scope=vm.createContext({ChromeUtils:{importESModule:()=>({ThreadPaneColumns:{getCustomColumns:()=>[],addCustomColumn:(id,column)=>columns.set(id,column),removeCustomColumn(){}}})},gmText:s=>s,Ci:{nsMsgFolderFlags:{Inbox:1},nsMsgViewSortType:{byDate:18},nsMsgViewFlagsType:{kThreadedDisplay:1}},thunderGSnooze:service});
 vm.runInContext(fs.readFileSync('thunder-g/snooze-order.js','utf8'),scope);
 const order=scope.createSnoozeOrder(),pane=order.attach(win);
 assert.equal(threads,100);const initial=reads;
 for(let i=0;i<30;i++)timers[0]();
 assert.equal(reads,initial,'unchanged negative results avoid a full Inbox scan every two seconds');
 view.rowCount++;timers[0]();assert.equal(threads,100,'thread expansion or rowCount change alone does not rescan Inbox');
 win.gFolder={URI:'archive',flags:0};events.get('folderURIChanged')();
 win.gFolder={URI:'inbox',flags:1};win.gDBView={...view};events.get('folderURIChanged')();
 assert.equal(threads,100,'switching away from Inbox and back to a new gDBView does not rescan');
 service.orderRevision++;timers[0]();assert.equal(reads,initial+202,'late returned metadata is checked when orderRevision increments');
 notify();assert.equal(threads,201,'unchanged orderRevision after notify does not rescan');
 pane.close();order.close();
});

test('an Inbox opened empty applies snooze ordering after existing messages load',()=>{
 const normal={getStringProperty:()=>''};
 const returned={getStringProperty:()=>'500'};
 const headers=[normal,returned],sorts=[];
 let poll;
 const view={
  sortType:18,sortOrder:2,viewFlags:1,rowCount:0,numMsgsInView:1,
  getMsgHdrAt:index=>headers[index],
  getThreadContainingMsgHdr:header=>({numChildren:1,getChildHdrAt:()=>header}),
 };
 const win={
  gFolder:{URI:'inbox',flags:1},gDBView:view,gViewWrapper:{sort:id=>sorts.push(id)},
  addEventListener(){},removeEventListener(){},setInterval(fn){poll=fn;return 1;},clearInterval(){},
 };
 const native={getCustomColumns:()=>[],addCustomColumn(){},removeCustomColumn(){}};
 const scope=vm.createContext({
  ChromeUtils:{importESModule:()=>({ThreadPaneColumns:native})},gmText:text=>text,
  Ci:{nsMsgFolderFlags:{Inbox:1},nsMsgViewSortType:{byDate:18},nsMsgViewFlagsType:{kThreadedDisplay:1}},
  thunderGSnooze:{orderRevision:0,subscribe:()=>()=>{}},
 });
 vm.runInContext(fs.readFileSync('thunder-g/snooze-order.js','utf8'),scope);
 const order=scope.createSnoozeOrder(),pane=order.attach(win);
 assert.deepEqual(sorts,[]);
 view.rowCount=1;poll();
 assert.deepEqual(sorts,[],'the first loaded batch has no returns');
 view.rowCount=2;view.numMsgsInView=2;poll();
 assert.deepEqual(sorts,['gmSnoozeThreadOrder'],'later rows are checked even without a new-mail event');
 win.gFolder={URI:'another-inbox',flags:1};
 view.rowCount=0;view.numMsgsInView=1;poll();
 headers[0]=returned;view.rowCount=1;poll();
 assert.equal(sorts.length,2,'an empty view is not cached even if its message count is already known');
 pane.close();order.close();
});

test('large cold Inbox scans in async chunks without blocking attach or folder switch',()=>{
 const columns=new Map(),scheduled=[];let reads=0;
 const returned={dateInSeconds:10,getStringProperty:()=>'500'};
 const normal={dateInSeconds:5,getStringProperty(){reads++;return ''}};
 const threadFor=i=>({numChildren:1,getChildHdrAt:()=>i===450?returned:normal});
 const calls=[];
 const view={sortType:18,sortOrder:2,viewFlags:1,rowCount:500,getMsgHdrAt:i=>i===450?returned:normal,getThreadContainingMsgHdr:()=>threadFor(0)};
 const win={gFolder:{URI:'inbox',flags:1},gDBView:view,gViewWrapper:{sort(id){calls.push(id);view.curCustomColumn=id==='dateCol'?'':id;view.sortType=id==='dateCol'?18:34;}},addEventListener(){},removeEventListener(){},setInterval(){return 1},clearInterval(){},setTimeout(fn){const id=scheduled.length+1;scheduled.push(fn);return id;},clearTimeout(){}};
 const scope=vm.createContext({ChromeUtils:{importESModule:()=>({ThreadPaneColumns:{getCustomColumns:()=>[],addCustomColumn:(id,column)=>columns.set(id,column),removeCustomColumn(){}}})},gmText:s=>s,Ci:{nsMsgFolderFlags:{Inbox:1},nsMsgViewSortType:{byDate:18},nsMsgViewFlagsType:{kThreadedDisplay:1}},thunderGSnooze:{orderRevision:0,subscribe:()=>()=>{}}});
 vm.runInContext(fs.readFileSync('thunder-g/snooze-order.js','utf8'),scope);
 const order=scope.createSnoozeOrder(),pane=order.attach(win);
 assert.equal(reads,0,'attach does not synchronously scan a large Inbox');
 assert.equal(scheduled.length,1);
 scheduled.shift()();
 assert.equal(calls.length,0,'first 250-row chunk yields before reaching row 450');
 assert.equal(scheduled.length,1);
 scheduled.shift()();
 assert.deepEqual(calls,['gmSnoozeThreadOrder'],'second chunk finds returned snooze and applies sort');
 pane.close();order.close();
});

test('threadValue caches per threadId across calls and fresh Inbox views skip redundant re-sorts',()=>{
 const columns=new Map(),events=new Map(),calls=[];let threadLookups=0,mailListener,notificationMask,poll;
 const a={dateInSeconds:10,threadId:7,getStringProperty:()=>''};
 const b={dateInSeconds:25,threadId:7,getStringProperty:()=>'200'};
 const children=[a,b];
 const thread={get numChildren(){return children.length;},getChildHdrAt:i=>children[i]};
 const folder={URI:'imap://example.com/INBOX',flags:1,msgDatabase:{getThreadContainingMsgHdr(){threadLookups++;return thread;}}};
 a.folder=folder;b.folder=folder;
 const service={orderRevision:0,subscribe:()=>()=>{}};
 const view1={sortType:34,sortOrder:2,viewFlags:1,curCustomColumn:'gmSnoozeThreadOrder',rowCount:1,getMsgHdrAt:()=>a,getThreadContainingMsgHdr:()=>thread};
 const win={gFolder:folder,gDBView:view1,gViewWrapper:{sort(id){calls.push(id);}},addEventListener:(name,fn)=>events.set(name,fn),removeEventListener(){},setInterval(fn){poll=fn;return 1},clearInterval(){}};
 const scope=vm.createContext({MailServices:{mfn:{addListener(listener,mask){mailListener=listener;notificationMask=mask;},removeListener(){}}},ChromeUtils:{importESModule:()=>({ThreadPaneColumns:{getCustomColumns:()=>[],addCustomColumn:(id,c)=>columns.set(id,c),removeCustomColumn(){}}})},gmText:s=>s,Ci:{nsIMsgFolderNotificationService:{msgAdded:1,msgsDeleted:2,msgsMoveCopyCompleted:4},nsMsgFolderFlags:{Inbox:1},nsMsgViewSortType:{byDate:18},nsMsgViewFlagsType:{kThreadedDisplay:1}},thunderGSnooze:service});
 vm.runInContext(fs.readFileSync('thunder-g/snooze-order.js','utf8'),scope);
 const order=scope.createSnoozeOrder(),pane=order.attach(win);
 assert.equal(calls.length,0,'a fresh view already sorted by gmSnoozeThreadOrder is not re-sorted');
 const cb=columns.get('gmSnoozeThreadOrder').sortCallback;
 assert.equal(cb(a),200);
 assert.equal(cb(b),200);
 assert.equal(cb(a),200);
 assert.equal(threadLookups,1,'repeated calls for the same threadId reuse cached value');
 win.gDBView={...view1};
 events.get('folderURIChanged')();
 assert.equal(calls.length,0,'switching back to a new gDBView already sorted by gmSnoozeThreadOrder skips redundant sort');
 mailListener.msgAdded({folder});
 assert.equal(cb(a),200);
 assert.equal(threadLookups,2,'msgAdded invalidates cached thread values for that folder');

 for(const remove of [
  () => { if(notificationMask&2)mailListener.msgsDeleted([b]); },
  () => { if(notificationMask&4)mailListener.msgsMoveCopyCompleted(true,[b]); },
 ]){
  children.pop();
  remove();
  assert.equal(cb(a),10,'removing the returned child invalidates its cached sort key');
  calls.length=0;poll();
  assert.deepEqual(calls,['dateCol','gmSnoozeThreadOrder'],'the native sort is refreshed at the same visible row count');
  children.push(b);
  mailListener.msgAdded(b);
  assert.equal(cb(a),200);
  poll();
 }
 pane.close();order.close();
});

test('chunked cold Inbox scan pre-warms threadCache so the initial sort skips msgDatabase lookups',()=>{
 const columns=new Map(),scheduled=[];let dbLookups=0;
 const folder={URI:'imap://example.com/INBOX-cold',flags:1,msgDatabase:{getThreadContainingMsgHdr(){dbLookups++;return {numChildren:1,getChildHdrAt:()=>null};}}};
 const rows=Array.from({length:450},(_,i)=>({
  dateInSeconds:100+i,threadId:1000+i,folder,
  getStringProperty:key=>key==='thunderGSnoozeReturned'&&i===10?'999':''
 }));
 const calls=[];
 const view={sortType:18,sortOrder:2,viewFlags:1,rowCount:rows.length,
  getMsgHdrAt:i=>rows[i],
  getThreadContainingMsgHdr:hdr=>({numChildren:1,getChildHdrAt:()=>hdr})};
 const win={gFolder:folder,gDBView:view,gViewWrapper:{sort(id){
  calls.push(id);
  const cb=columns.get(id)?.sortCallback;
  if(cb)for(const hdr of rows)cb(hdr);
  view.curCustomColumn=id;view.sortType=34;
 }},addEventListener(){},removeEventListener(){},setInterval(){return 1},clearInterval(){},setTimeout(fn){scheduled.push(fn);return scheduled.length;},clearTimeout(){}};
 const scope=vm.createContext({ChromeUtils:{importESModule:()=>({ThreadPaneColumns:{getCustomColumns:()=>[],addCustomColumn:(id,c)=>columns.set(id,c),removeCustomColumn(){}}})},gmText:s=>s,Ci:{nsMsgFolderFlags:{Inbox:1},nsMsgViewSortType:{byDate:18},nsMsgViewFlagsType:{kThreadedDisplay:1}},thunderGSnooze:{orderRevision:0,subscribe:()=>()=>{}}});
 vm.runInContext(fs.readFileSync('thunder-g/snooze-order.js','utf8'),scope);
 const order=scope.createSnoozeOrder(),pane=order.attach(win);
 while(scheduled.length)scheduled.shift()();
 assert.deepEqual(calls,['gmSnoozeThreadOrder']);
 assert.equal(dbLookups,0,'pre-warmed threadCache avoids synchronous msgDatabase lookups during initial sort');
 pane.close();order.close();
});
