/* Effective Inbox dates leave RFC Date intact. Separate native sort handlers
 * preserve individual-message ordering when native threading is disabled. */
function snoozeInboxDate(headers) {
  let latest=0;
  for(const header of headers)latest=Math.max(latest,header.dateInSeconds||header.date/1000000||0,Number(header.getStringProperty?.('thunderGSnoozeReturned'))||0);
  return latest;
}

function createSnoozeOrder() {
  const {ThreadPaneColumns}=ChromeUtils.importESModule('chrome://messenger/content/ThreadPaneColumns.mjs');
  const messageColumn='gmSnoozeOrder',threadColumn='gmSnoozeThreadOrder';
  const columns=[messageColumn,threadColumn],panes=new Set(),callbacks=new Map();
  function owns(id){const column=ThreadPaneColumns.getCustomColumns().find(column=>column.id===id);return !!column&&(!column.handler||column.handler.getSortLongForRow===callbacks.get(id));}
  const value=header=>snoozeInboxDate([header]);
  const threadCache=new Map(),folderMailRevs=new Map();
  function bumpFolderMailRev(folderURI,isInbox=false){
    if(folderURI){
      folderMailRevs.set(folderURI,(folderMailRevs.get(folderURI)||0)+1);
      threadCache.delete(folderURI);
    }
    if(isInbox){
      for(const uri of [...threadCache.keys()])if(uri!==folderURI){
        folderMailRevs.set(uri,(folderMailRevs.get(uri)||0)+1);
        threadCache.delete(uri);
      }
    }
  }
  function computeThreadValue(header,thread){
    let date=value(header),hasReturned=!!header?.getStringProperty?.('thunderGSnoozeReturned');
    try{
      const target=thread || header.folder.msgDatabase.getThreadContainingMsgHdr(header);
      for(let i=0;i<(target?.numChildren||0);i++){
        const child=target.getChildHdrAt(i);
        if(child?.getStringProperty?.('thunderGSnoozeReturned'))hasReturned=true;
        date=Math.max(date,value(child));
      }
    }catch(_){}
    return {score:Math.floor(date),hasReturned};
  }
  function threadCacheEntry(folderURI,rev,mailRev){
    let entry=threadCache.get(folderURI);
    if(!entry||entry.revision!==rev||entry.mailRev!==mailRev){
      entry={revision:rev,mailRev,values:new Map()};
      threadCache.set(folderURI,entry);
    }
    return entry;
  }
  function threadValue(header){
    const folderURI=header?.folder?.URI,threadId=header?.threadId;
    const rev=typeof thunderGSnooze!=='undefined'?(thunderGSnooze.orderRevision||0):0;
    const mailRev=folderURI?(folderMailRevs.get(folderURI)||0):0;
    if(folderURI&&Number.isInteger(threadId)){
      const entry=threadCacheEntry(folderURI,rev,mailRev);
      const cached=entry.values.get(threadId);
      if(cached!==undefined)return cached;
      const result=computeThreadValue(header,null).score;
      entry.values.set(threadId,result);
      return result;
    }
    return computeThreadValue(header,null).score;
  }
  for(const id of columns){
    if(ThreadPaneColumns.getCustomColumns().some(column=>column.id===id))ThreadPaneColumns.removeCustomColumn(id);
    const sortCallback=id===threadColumn?threadValue:header=>Math.floor(value(header));
    callbacks.set(id,sortCallback);
    ThreadPaneColumns.addCustomColumn(id,{
    name:gmText(id===threadColumn?'Inbox thread order':'Inbox order'),hidden:true,sortable:true,
    textCallback:header=>new Date(value(header)*1000).toLocaleString(),
    sortCallback,
    });
  }
  function attach(win){
    let busy=false,lastView=null,lastSignature='',lastRevision=-1,lastFolder=null,mailRevision=0,lastMailRevision=0,pendingScan=null;
    const folderCache=new Map(),sortedFolders=new Map();
    // Expanded threads change rowCount without adding messages to the view.
    const messageCount=view=>view.numMsgsInView??view.rowCount;
    const signature=view=>[win.gFolder?.URI,view.rowCount,messageCount(view),view.viewFlags,view.sortType,view.sortOrder,view.curCustomColumn,thunderGSnooze.orderRevision||0,mailRevision].join('|');
    function cancelScan(){
      if(pendingScan){win.clearTimeout?.(pendingScan.timer);pendingScan=null;}
    }
    function rowHasReturned(view,i,threaded){
      const header=view.getMsgHdrAt(i);if(!header)return false;
      if(header.getStringProperty('thunderGSnoozeReturned'))return true;
      if(!threaded)return false;
      const thread=view.getThreadContainingMsgHdr(header);
      for(let child=0;child<thread.numChildren;child++)if(thread.getChildHdrAt(child).getStringProperty('thunderGSnoozeReturned'))return true;
      return false;
    }
    function startChunkedScan(view,folder,threaded,revision,scanMailRevision){
      const folderURI=folder?.URI;
      const scanSignature=signature(view);
      if(pendingScan?.view===view&&pendingScan.signature===scanSignature)return;
      cancelScan();
      const count=messageCount(view),flags=view.viewFlags;
      let index=0,foundReturned=false;
      const mailRev=folderURI?(folderMailRevs.get(folderURI)||0):0;
      const entry=folderURI?threadCacheEntry(folderURI,revision,mailRev):null;
      const step=()=>{
        pendingScan=null;
        if(win.gDBView!==view||signature(view)!==scanSignature)return;
        const limit=Math.min(index+250,view.rowCount);
        for(;index<limit;index++){
          const header=view.getMsgHdrAt(index);if(!header)continue;
          let thread=null;
          if(threaded)try{thread=view.getThreadContainingMsgHdr(header);}catch(_){}
          const {score,hasReturned}=computeThreadValue(header,thread);
          if(hasReturned)foundReturned=true;
          if(entry&&Number.isInteger(header.threadId)&&!entry.values.has(header.threadId))entry.values.set(header.threadId,score);
        }
        if(index<view.rowCount){
          pendingScan={view,signature:scanSignature,timer:win.setTimeout(step,0)};
          return;
        }
        if(folderURI)folderCache.set(folderURI,{returned:foundReturned,revision,mailRevision:scanMailRevision,count,flags});
        if(foundReturned){refresh(false);return;}
        lastView=view;lastSignature=signature(view);lastRevision=revision;lastFolder=folderURI;
      };
      pendingScan={view,signature:scanSignature,timer:win.setTimeout(step,0)};
    }
    function refresh(force=false){
      if(busy||!win.gDBView||!win.gViewWrapper)return;
      // Native drag/drop and Betterbird keyboard rethreading retain row indices.
      // Do not invalidate those rows until the native operation has finished.
      const tree=win.document?.getElementById?.('threadTree');
      if(tree?.hasAttribute?.('data-gm-dragging')||tree?.inKeyDnD||tree?.querySelector?.('tr.drag-source'))return;
      const view=win.gDBView,folder=win.gFolder;
      const currentSignature=signature(view);
      if(!force&&view===lastView&&currentSignature===lastSignature)return;
      const inbox=!!(folder?.flags&Ci.nsMsgFolderFlags.Inbox);
      if(win.gViewWrapper.showGroupedBySort)return;
      const custom=columns.includes(view.curCustomColumn);
      if(!custom&&(!inbox||view.sortType!==Ci.nsMsgViewSortType.byDate))return;
      const threaded=!!(view.viewFlags&Ci.nsMsgViewFlagsType.kThreadedDisplay);
      const revision=thunderGSnooze.orderRevision||0;
      if(!custom){
        // Existing Inbox messages can load after folderURIChanged without a mail notification.
        if(!view.rowCount){cancelScan();return;}
        const folderURI=folder?.URI;
        const count=messageCount(view),flags=view.viewFlags;
        const cached=folderURI?folderCache.get(folderURI):null;
        let returned=false;
        if(cached&&cached.revision===revision&&cached.mailRevision===mailRevision&&cached.count===count&&cached.flags===flags){
          returned=cached.returned;
        }else if(view.rowCount>400&&typeof win.setTimeout==='function'){
          startChunkedScan(view,folder,threaded,revision,mailRevision);
          return;
        }else{
          for(let i=0;i<view.rowCount&&!returned;i++)returned=rowHasReturned(view,i,threaded);
          if(folderURI)folderCache.set(folderURI,{returned,revision,mailRevision,count,flags});
        }
        if(!returned){
          // A negative result is stable too. Otherwise the two-second poll
          // walks every Inbox thread forever when no reminder has returned.
          lastView=view;lastSignature=currentSignature;
          lastRevision=revision;lastFolder=folderURI;
          return;
        }
      }
      cancelScan();
      busy=true;
      try{
        const column=inbox?(threaded?threadColumn:messageColumn):'dateCol',order=view.sortOrder;
        const folderURI=folder?.URI,folderMailRev=folderURI?(folderMailRevs.get(folderURI)||0):0;
        // Expanding a thread changes rowCount, but not its ordering keys. Keep
        // the native expansion and selection intact for Betterbird rethreading.
        if(custom&&column===view.curCustomColumn&&view===lastView&&folderURI===lastFolder&&revision===lastRevision&&mailRevision===lastMailRevision){lastSignature=currentSignature;return;}
        const sorted=folderURI?sortedFolders.get(folderURI):null;
        if(custom&&inbox&&column===view.curCustomColumn&&(view!==lastView||(sorted&&sorted.column===column&&sorted.revision===revision&&sorted.mailRev===folderMailRev))){
          if(folderURI)sortedFolders.set(folderURI,{column,revision,mailRev:folderMailRev});
          lastView=view;lastSignature=currentSignature;lastRevision=revision;lastMailRevision=mailRevision;lastFolder=folderURI;
          return;
        }
        // Native views cache custom sort keys. Invalidate them when a reminder
        // returns or the asynchronous unified view changes, even at equal size.
        if(custom&&inbox)win.gViewWrapper.sort('dateCol',order);
        win.gViewWrapper.sort(column,order);
        if(folderURI&&inbox)sortedFolders.set(folderURI,{column,revision,mailRev:folderMailRev});
        else if(folderURI)sortedFolders.delete(folderURI);
        lastView=win.gDBView;lastSignature=signature(lastView);lastRevision=revision;lastMailRevision=mailRevision;lastFolder=folderURI;
      }finally{busy=false;}
    }
    const changed=()=>refresh(true);
    // Adding or removing children of a collapsed thread can leave rowCount unchanged.
    // Invalidate custom keys after native processing, using the existing poll.
    function folderMailChanged(folder){
      const uri=folder?.URI;
      if(!uri)return;
      const isInbox=!!(folder.flags&Ci.nsMsgFolderFlags.Inbox);
      if(isInbox){
        folderCache.clear();
        sortedFolders.clear();
      }else{
        folderCache.delete(uri);
        sortedFolders.delete(uri);
      }
      bumpFolderMailRev(uri,isInbox);
      if(uri===win.gFolder?.URI || win.gFolder?.isSpecialFolder?.(Ci.nsMsgFolderFlags.Virtual,false))mailRevision++;
    }
    function messagesRemoved(headers){
      const folders=new Map();
      for(const header of headers||[]){
        const folder=header?.folder;
        if(folder?.URI)folders.set(folder.URI,folder);
      }
      for(const folder of folders.values())folderMailChanged(folder);
    }
    const notifications=typeof MailServices!=='undefined'?MailServices.mfn:null;
    const listener={
      msgAdded(header){folderMailChanged(header?.folder);},
      msgsDeleted:messagesRemoved,
      msgsMoveCopyCompleted(move,headers){if(move)messagesRemoved(headers);},
    };
    const notificationFlags=Ci.nsIMsgFolderNotificationService;
    const mask=(notificationFlags?.msgAdded||0)|(notificationFlags?.msgsDeleted||0)|(notificationFlags?.msgsMoveCopyCompleted||0);
    if(notifications&&mask)notifications.addListener(listener,mask);
    win.addEventListener('folderURIChanged',changed);
    const unsubscribe=thunderGSnooze.subscribe(changed);
    // Some native views complete their asynchronous load after folderURIChanged.
    const timer=win.setInterval(()=>refresh(false),2000);panes.add(win);refresh();
    return {
      close() {
        cancelScan();
        folderCache.clear();sortedFolders.clear();
        if(notifications&&mask)notifications.removeListener(listener);
        unsubscribe();
        win.clearInterval(timer);
        win.removeEventListener('folderURIChanged', changed);
        panes.delete(win);
        if (owns(win.gDBView?.curCustomColumn)) win.gViewWrapper.sort('dateCol', win.gDBView.sortOrder);
      }
    };
  }
  return {
    attach,
    close() {
      for (const win of panes) {
        try {
          if (owns(win.gDBView?.curCustomColumn))
            win.gViewWrapper.sort('dateCol', win.gDBView.sortOrder);
        } catch (_) {
          /* A closed mail tab has no live view to restore. */
        }
      }
      panes.clear();
      threadCache.clear();folderMailRevs.clear();
      for (const id of columns) if (owns(id)) ThreadPaneColumns.removeCustomColumn(id);
    }
  };
}
