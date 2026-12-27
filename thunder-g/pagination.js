/* Page boundaries on the original virtual tree; indices and renderer stay native. */
function nativePageBounds(total, size, page) {
  const pages=Math.max(1,Math.ceil(total/size));
  page=Math.min(Math.max(0,page),pages-1);
  return {page,pages,start:page*size,end:Math.min(total,(page+1)*size)};
}
// Threaded pages count conversations, keeping every expanded descendant on the
// same page as its root. Flat/grouped views count messages; geometry counts rows.
function nativePageRows(view) {
  const spans=[];let total=0;
  const threaded=!!(view?.viewFlags&1) && !(view.viewFlags&0x40);
  let threadSpan=null;
  for(let index=0;index<(view?.rowCount || 0);index++) {
    const dummy=!!(view.getFlagsAt(index)&0x20000000);
    if(threaded && !dummy) {
      if(!threadSpan || view.getLevel(index)===0) {
        threadSpan={start:total,end:total+1};total++;
      }
      spans.push(threadSpan);
      continue;
    }
    let count=dummy?0:1;
    if(view.isContainer?.(index) && !view.isContainerOpen(index)) {
      try {
        const header=view.getMsgHdrAt?.(index);
        const thread=view.getThreadContainingIndex?.(index) || header?.folder.msgDatabase.getThreadContainingMsgHdr(header);
        count=Math.max(count,(thread?.numChildren || 1)-(dummy?1:0));
      }catch(_){/* Keep a transiently unavailable row reachable. */}
    }
    spans.push({start:total,end:total+count});total+=count;
  }
  return {spans,total};
}
function nativeMessagePage(rows,size,page) {
  const range=nativePageBounds(rows.total,size,page),spans=rows.spans;
  let start=0,end=spans.length;
  while(start<end){const mid=(start+end)>>1;if(spans[mid].end<=range.start)start=mid+1;else end=mid;}
  let rowStart=start;
  // Include a native group header when its first message begins this page.
  while(rowStart>0 && spans[rowStart-1].start===range.start && spans[rowStart-1].end===range.start)rowStart--;
  start=rowStart;end=spans.length;
  while(start<end){const mid=(start+end)>>1;if(spans[mid].start<range.end)start=mid+1;else end=mid;}
  return {...range,rowStart,rowEnd:start};
}
function mailZoomViewer(win){
  if(typeof win?.browsingContext?.fullZoom==="number")return win.browsingContext;
  const shell=win?.docShell;
  return shell?.docViewer ?? shell?.contentViewer;
}
const mailWindowZoom=new WeakMap();
// Native compose chrome and its messageEditor can both sit outside window.frames.
const embeddedZoomWindows=new WeakMap();
function applyMailViewerZoom(state,viewer){
  if(!state.viewers.has(viewer)){
    state.viewers.set(viewer,viewer.fullZoom);
    state.viewerRefs.add(new WeakRef(viewer));
  }
  viewer.fullZoom=state.value;
}
function installEmbeddedComposeZoom(main,native){
  const root=main.top || main;
  const targets=[native,native.document.getElementById('messageEditor')?.contentWindow].filter(Boolean);
  const windows=embeddedZoomWindows.get(root) || new Set();
  embeddedZoomWindows.set(root,windows);
  const listeners=targets.map(target=>{
    windows.add(target);
    const state=mailWindowZoom.get(root);
    if(state && mailZoomViewer(target))applyMailViewerZoom(state,mailZoomViewer(target));
    return installMailZoom(target,null,null,root);
  });
  return {close(){
    for(const listener of listeners)listener.close();
    for(const target of targets)windows.delete(target);
  }};
}
function zoomMailInterface(win,action){
  const root=win.top || win;
  const viewer=mailZoomViewer(root);
  if(!viewer)return false;
  let state=mailWindowZoom.get(root);
  if(!state){
    state={base:viewer.fullZoom || 1,value:viewer.fullZoom || 1,viewers:new WeakMap(),viewerRefs:new Set()};
    mailWindowZoom.set(root,state);
    state.onLoad=event=>{
      const child=event.target?.defaultView;
      const childViewer=mailZoomViewer(child);
      if(childViewer){
        applyMailViewerZoom(state,childViewer);
      }
    };
    root.addEventListener('load',state.onLoad,true);
  }
  for(const ref of state.viewerRefs)if(!ref.deref())state.viewerRefs.delete(ref);
  const steps=[...new Set([.5,.67,.75,.8,.9,1,1.1,1.25,1.5,1.75,2,2.5,state.base])].sort((a,b)=>a-b);
  state.value=action==='resetSize'?state.base:action==='increaseSize'
    ? steps.find(n=>n>state.value) ?? state.value
    : steps.reverse().find(n=>n<state.value) ?? state.value;
  function apply(window){
    try{
      const contentViewer=mailZoomViewer(window);
      applyMailViewerZoom(state,contentViewer);
      for(let index=0;index<window.frames.length;index++)apply(window.frames[index]);
    }catch(_){/* A frame may be closing or changing process. */}
  }
  apply(root);
  for(const target of embeddedZoomWindows.get(root) || [])apply(target);
  root.dispatchEvent(new root.Event('resize'));
  return true;
}
function mailZoomAction(event,includeEditing=false) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented || event.isComposing ||
      (!includeEditing && (event.target?.isContentEditable || event.target?.closest?.('input,textarea,select,[contenteditable="true"],[role="textbox"]')))) return null;
  if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') return 'increaseSize';
  if (event.key === '-' || event.code === 'NumpadSubtract') return 'reduceSize';
  if (event.key === '0' || event.code === 'Numpad0') return 'resetSize';
  return null;
}
function zoomNativeMessage(win, browser, action) {
  const manager=win.top?.ZoomManager || win.ZoomManager;
  const method={increaseSize:'enlarge',reduceSize:'reduce',resetSize:'reset'}[action];
  if(!browser || !method || !manager)return false;
  manager[method](browser);
  return true;
}
function installMailZoom(win, fontSize, zoomContent = null, owner = win) {
  function mailActive(event){
    const tab=(owner.top || owner).document?.getElementById?.('tabmail')?.currentTabInfo;
    return !event.defaultPrevented && (!tab || tab.mode?.name==='mail3PaneTab');
  }
  function keydown(event) {
    if(!mailActive(event))return;
    const action=mailZoomAction(event,true);
    if (!action) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (!zoomMailInterface(owner,action) && !zoomContent?.(action)) fontSize?.[action]();
  }
  function conversationCommand(event) {
    if(!mailActive(event))return;
    const action={cmd_fullZoomEnlarge:'increaseSize',cmd_fullZoomReduce:'reduceSize',cmd_fullZoomReset:'resetSize'}[event.target?.id];
    if(action && (zoomMailInterface(owner,action) || zoomContent?.(action))){event.preventDefault();event.stopImmediatePropagation();}
  }
  function scrollZoom(event) {
    if(!mailActive(event))return;
    const action=event.type==='DoZoomEnlarge'?'increaseSize':'reduceSize';
    if(zoomMailInterface(owner,action) || zoomContent?.(action)){event.preventDefault();event.stopImmediatePropagation();}
  }
  const listeners=[['keydown',keydown],['command',conversationCommand],['DoZoomEnlarge',scrollZoom],['DoZoomReduce',scrollZoom]];
  for(const [name,listener] of listeners)win.addEventListener(name,listener,true);
  return {close(){
    for(const [name,listener] of listeners)win.removeEventListener(name,listener,true);
    if(win===owner && win===(win.top || win)){
      const state=mailWindowZoom.get(win);
      if(state){
        win.removeEventListener('load',state.onLoad,true);
        for(const ref of state.viewerRefs){const viewer=ref.deref();if(viewer)try{viewer.fullZoom=state.viewers.get(viewer);}catch(_){}}
        state.viewerRefs.clear();mailWindowZoom.delete(win);
      }
    }
  }};
}
function installNativePagination(win, reader) {
  const doc=win.document, tree=doc.getElementById('threadTree');
  if (!tree?.parentNode) return {setSize(){},close(){}};
  let size=0,page=0,frame=null,closed=false,lastView=null,rowMap=null,shownRange='',scanTask=null;
  function cancelScan(){if(scanTask){win.clearTimeout?.(scanTask.timer);scanTask=null;}}
  const pageListeners=new Set();
  function notifyPage(){for(const listener of pageListeners)try{listener(page);}catch(_){}}
  const bar=doc.createElement('div');bar.className='gm-native-pagination';bar.hidden=true;
  bar.setAttribute('role','navigation');gmBindAttribute(bar, 'aria-label', () => gmText("Message pages"));
  const count=doc.createElement('span');count.setAttribute('aria-live','polite');
  const previous=doc.createElement('button'),next=doc.createElement('button');
  for(const [button,label,path,glyph] of [
    [previous,gmText("Previous page"),'M560-240 320-480l240-240 56 56-184 184 184 184-56 56Z','‹'],
    [next,gmText("Next page"),'M504-480 320-664l56-56 240 240-240 240-56-56 184-184Z','›'],
  ]) {
    button.type='button';button.title=label;button.setAttribute('aria-label',label);
    if (typeof doc.createElementNS === 'function') {
      const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 -960 960 960');svg.setAttribute('width','20');svg.setAttribute('height','20');
      svg.setAttribute('fill','currentColor');svg.setAttribute('aria-hidden','true');
      const shape=doc.createElementNS(svg.namespaceURI,'path');shape.setAttribute('d',path);svg.append(shape);
      button.append(svg);
    } else {
      button.textContent=glyph;
    }
  }
  bar.append(count,previous,next);
  const quickFilter=doc.getElementById('threadPaneQuickFilterButton');
  if(quickFilter) quickFilter.after(bar);
  else tree.before(bar);
  // Extra scroll room allows a short final page to begin beneath the native header.
  const tail=doc.createElement('div');tail.setAttribute('aria-hidden','true');tail.hidden=true;
  tail.style.cssText='position:absolute;inset-inline-start:0;inline-size:1px;pointer-events:none;';tree.append(tail);
  // Keep native global row indices, but expose a scrollbar whose extent is
  // only the current page. The native tree still renders and selects messages.
  const pageScroll=doc.createElement('div');pageScroll.className='gm-page-scroll';pageScroll.hidden=true;
  gmBindAttribute(pageScroll, 'aria-label', () => gmText("Scroll current message page"));
  const pageExtent=doc.createElement('div');pageExtent.style.inlineSize='1px';pageScroll.append(pageExtent);
  doc.documentElement.append(pageScroll);
  const style=doc.createElement('style');style.textContent=`
    .gm-native-pagination[hidden] { display:none !important; }
    .gm-native-pagination { display:inline-flex !important; justify-content:flex-end; align-items:center;
      gap:.25em; padding:0; margin-inline-start:.5em; flex:0 0 auto !important;
      inline-size:auto !important; color:inherit; font:inherit; white-space:nowrap; }
    .gm-native-pagination > span { margin-inline-end:.45em; font-size:12px; }
    .gm-native-pagination > button { appearance:none !important; box-sizing:border-box !important;
      display:inline-flex !important; align-items:center; justify-content:center;
      flex:0 0 32px !important; inline-size:32px !important; min-inline-size:32px !important; max-inline-size:32px !important;
      block-size:32px !important; min-block-size:32px !important; max-block-size:32px !important;
      padding:0 !important; margin:0 !important; font:inherit !important; line-height:1 !important;
      background:transparent; color:inherit; border:0 !important; border-radius:50% !important;
      box-shadow:none !important; cursor:pointer; }
    .gm-native-pagination > button:hover:enabled { background:var(--treeitem-background-hover,#e9eef6); }
    .gm-native-pagination > button:focus-visible { outline:2px solid var(--focus-outline-color,#1a73e8); outline-offset:-2px; }
    .gm-native-pagination > button:disabled { opacity:.35;cursor:default;background:transparent; }
    #threadTree[data-gm-paginated] { scroll-behavior:auto !important; overflow-anchor:none !important; scrollbar-width:none !important; }
    .gm-page-scroll { position:fixed; z-index:2; overflow-y:scroll; overflow-x:hidden;
      scrollbar-width:auto; scrollbar-color:auto; width:16px; }
    .gm-page-scroll[hidden] { display:none !important; }
    /* Native replied/new icons explicitly restore visibility. Hide the whole
       painted subtree while retaining the virtual tree's row geometry. */
    #threadTree tr[data-gm-outside-page] { opacity:0 !important; }
    #threadTree tr[data-gm-outside-page],
    #threadTree tr[data-gm-outside-page] * {
      visibility:hidden !important; pointer-events:none !important;
    }
  `;doc.head.append(style);
  function rows(complete=false){
    const view=win.gDBView;
    const count=view?.rowCount || 0,messages=view?.numMsgsInView,flags=view?.viewFlags;
    if(rowMap && rowMap.view===view && rowMap.count===count && rowMap.messages===messages && rowMap.flags===flags){
      if(rowMap.partial && (complete || page>0)){
        cancelScan();
        rowMap={...nativePageRows(view),view,count,messages,flags};
      }
      return rowMap;
    }
    if(true){
      cancelScan();
      if(!complete && page===0 && size>0 && count>1000 && typeof win.setTimeout==='function'){
        const spans=[];let total=0;
        const threaded=!!(view?.viewFlags&1) && !(view.viewFlags&0x40);
        let threadSpan=null,index=0;
        function stepRow(i){
          const dummy=!!(view.getFlagsAt(i)&0x20000000);
          if(threaded && !dummy){
            if(!threadSpan || view.getLevel(i)===0){
              threadSpan={start:total,end:total+1};total++;
            }
            spans.push(threadSpan);
            return;
          }
          let spanCount=dummy?0:1;
          if(view.isContainer?.(i) && !view.isContainerOpen(i)){
            try{
              const header=view.getMsgHdrAt?.(i);
              const thread=view.getThreadContainingIndex?.(i) || header?.folder.msgDatabase.getThreadContainingMsgHdr(header);
              spanCount=Math.max(spanCount,(thread?.numChildren || 1)-(dummy?1:0));
            }catch(_){}
          }
          spans.push({start:total,end:total+spanCount});total+=spanCount;
        }
        while(index<count && total<=size){stepRow(index);index++;}
        rowMap={spans,total,view,count,messages,flags,partial:index<count};
        if(index<count){
          const chunk=()=>{
            scanTask=null;
            if(closed || win.gDBView!==view || view.rowCount!==count || view.numMsgsInView!==messages || view.viewFlags!==flags)return;
            const limit=Math.min(index+500,count);
            for(;index<limit;index++)stepRow(index);
            if(index<count){
              scanTask={timer:win.setTimeout(chunk,0)};
              return;
            }
            rowMap={spans,total,view,count,messages,flags,partial:false};
            schedule();
          };
          scanTask={timer:win.setTimeout(chunk,0)};
        }
        return rowMap;
      }
      rowMap={...nativePageRows(view),view,count,messages,flags};
    }
    return rowMap;
  }
  function bounds(){return nativeMessagePage(rows(),size,page)}
  tree._gmPageSelectionBounds=()=>size?bounds():null;
  function rowHeight(){return tree._rowElementClass?.ROW_HEIGHT || tree.getRowAtIndex?.(0)?.getBoundingClientRect().height || 0}
  function setStyle(node,name,value){if(node.style[name]!==value)node.style[name]=value}
  function paint(alignStart=false) {
    if (!size || closed) return;
    if (lastView!==win.gDBView) {lastView=win.gDBView;page=0;alignStart=true}
    const range=bounds();page=range.page;
    const total=rows().total;
    const rangeKey=`${range.start},${range.end},${total}`;
    if(shownRange!==rangeKey) {
      shownRange=rangeKey;
      tree.dispatchEvent(new win.CustomEvent('gm-page-changed'));
      gmBindValue(count, "textContent", () => total?gmText("$1–$2 of $3", (range.start+1).toLocaleString(gmLocale()), range.end.toLocaleString(gmLocale()), total.toLocaleString(gmLocale())):gmText("0 of 0"));
    }
    previous.disabled=page===0;next.disabled=page===range.pages-1;
    const height=rowHeight();
    if(height && tree.clientHeight) {
      const header=doc.querySelector('#threadTree thead')?.getBoundingClientRect().height || 0;
      // threadTree is a ROW flex container: a normal child sits beside the
      // table and adds no vertical scroll room. Extend the scroll area below
      // the native table only by the deficit needed to align this page.
      const tableEnd=(win.gDBView?.rowCount || 0)*height+header;
      setStyle(tail,'top',tableEnd+'px');
      setStyle(tail,'height',Math.max(0,range.rowStart*height+tree.clientHeight-tableEnd)+'px');
      const min=range.rowStart*height,max=Math.max(min,range.rowEnd*height+header-tree.clientHeight);
      tree._gmPageScrollLimits={min,max};
      const top=alignStart?min:Math.min(Math.max(tree.scrollTop,min),max);
      const rect=tree.getBoundingClientRect();
      const viewport=Math.max(0,tree.clientHeight-header);
      pageScroll.hidden=max===min || tree.checkVisibility?.()===false;
      setStyle(pageScroll,'top',(rect.top+header)+'px');
      setStyle(pageScroll,'left',(doc.documentElement.dir==='rtl'?rect.left:rect.right-16)+'px');
      setStyle(pageScroll,'height',viewport+'px');
      setStyle(pageExtent,'height',((range.rowEnd-range.rowStart)*height)+'px');
      if(Math.abs((pageScroll.scrollTop || 0)-(top-min))>.5) pageScroll.scrollTop=top-min;
      // A page change is a jump, never a smooth scroll through hidden rows.
      // Compute the short-page tail first, then move once; cancel any native
      // animation that was already running even when the destination matches.
      if(alignStart || Math.abs(tree.scrollTop-top)>.5) tree.scrollTo({top,behavior:'instant'});
    }else{
      pageScroll.hidden=true;
      delete tree._gmPageScrollLimits;
    }
    for(const row of tree.querySelectorAll('tr.table-layout, tr.card-layout')) {
      row.toggleAttribute('data-gm-outside-page',row.index<range.rowStart || row.index>=range.rowEnd);
    }
  }
  function pageWheel(event){
    const limits=tree._gmPageScrollLimits;
    if(!size || closed || !limits || event.defaultPrevented || event.ctrlKey || event.metaKey ||
        Math.abs(event.deltaY)<=Math.abs(event.deltaX))return;
    const unit=event.deltaMode===1?16:event.deltaMode===2?tree.clientHeight:1;
    const proposed=tree.scrollTop+event.deltaY*unit;
    const clamped=Math.min(limits.max,Math.max(limits.min,proposed));
    if(proposed===clamped)return;
    // Stop native momentum entering the following page before paint clamps it
    // back. The edge effect translates content without changing row indices.
    event.preventDefault();
    if(Math.abs(tree.scrollTop-clamped)>.5)tree.scrollTo({top:clamped,behavior:'instant'});
  }
  tree.addEventListener('wheel',pageWheel,{passive:false});
  function scrollPage(){
    if(!size || closed || pageScroll.hidden)return;
    const range=bounds(),height=rowHeight();
    tree.scrollTo({top:range.rowStart*height+pageScroll.scrollTop,behavior:'instant'});
    schedule();
  }
  pageScroll.addEventListener('scroll',scrollPage);
  win.addEventListener('resize',schedule);
  function schedule(){
    if (!size || closed || frame!==null) return;
    frame=win.requestAnimationFrame(()=>{frame=null;paint()});
  }
  function turn(direction) {
    if(!size) return;
    rows(true);
    const range=bounds(),target=page+direction;
    if(target<0 || target>=range.pages) return;
    reader.selectIndices([]);page=target;
    paint(true);
    notifyPage();
  }
  const shortcutPage=event=>turn(event.detail);tree.addEventListener('gm-shortcut-page',shortcutPage);
  previous.addEventListener('click',()=>turn(-1));next.addEventListener('click',()=>turn(1));
  function viewChanged(){lastView=null;rowMap=null;page=0;schedule()}
  function structureChanged(){rowMap=null;schedule()}
  function selectionChanged(){
    if(size) {
      const index=tree.currentIndex;
      // Native keyboard/reader navigation may move to a message on another page.
      if(Number.isInteger(index) && index>=0 && (tree.selectedIndices || []).includes(index)) {
        const range=bounds(),span=rows().spans[index] || (rows().partial?rows(true).spans[index]:null);
        if(span && (index<range.rowStart || index>=range.rowEnd)){page=Math.floor(span.start/size);notifyPage();}
      }
    }
    schedule();
  }
  function selectPage(event){
    if(!size || !(event.type==='gm-select-page' || (event.type==='click'?event.target.closest('#selectColButton'):
      (event.ctrlKey || event.metaKey) && event.key?.toLowerCase()==='a' && !event.target?.closest?.('input,textarea')))) return;
    event.preventDefault();event.stopImmediatePropagation();
    let range=bounds();
    // Selecting a page is an explicit bulk action. Reveal only collapsed rows
    // touching it. Threaded page bounds retain all descendants of those threads;
    // grouped message views still enforce their individual message boundaries.
    for(let i=range.rowEnd-1;i>=range.rowStart;i--) {
      if(win.gDBView.isContainer?.(i) && !win.gDBView.isContainerOpen(i))win.gDBView.toggleOpenState(i);
    }
    rowMap=null;range=bounds();const indices=[];
    for(let i=range.rowStart;i<range.rowEnd;i++) {
      try {if(!(win.gDBView.getFlagsAt(i)&0x20000000)) indices.push(i)}catch(_){}
    }
    const selected=new Set(tree.selectedIndices || []);
    if(event.type==='gm-select-page')reader.selectIndices(indices.filter(index=>inboxSelectionMatches(win.gDBView.getMsgHdrAt(index),event.detail.mode)));
    else reader.selectIndices(indices.every(i=>selected.has(i))?[]:indices);
    schedule();
  }
  const observer=new win.MutationObserver(records=>{
    // Pagination depends on row membership/indices, not changes inside a cell.
    if(records.some(record=>record.type==='attributes' || record.target===tree ||
      record.target===tree.table || record.target===tree.table?.body || record.target.closest?.('thead')))schedule();
  });
  const resize=new win.ResizeObserver(schedule);
  tree.addEventListener('scroll',schedule);tree.addEventListener('viewchange',viewChanged);tree.addEventListener('select',selectionChanged);
  for(const name of ['rowcountchange','expanded','collapsed'])tree.addEventListener(name,structureChanged);
  tree.addEventListener('gm-select-page',selectPage);tree.addEventListener('click',selectPage,true);tree.addEventListener('keydown',selectPage,true);
  function clear(){
    cancelScan();
    observer.disconnect();resize.disconnect();
    if(frame!==null) win.cancelAnimationFrame(frame);frame=null;
    for(const row of tree.querySelectorAll('[data-gm-outside-page]')) row.removeAttribute('data-gm-outside-page');
    delete tree._gmPageScrollLimits;
    pageScroll.hidden=true;tail.hidden=true;tail.style.height='0px';tree.removeAttribute('data-gm-paginated');
  }
  return {
    getPage:()=>page,
    setPage(targetPage){
      if(!size || closed || !Number.isInteger(targetPage))return false;
      rows(true);
      const range=bounds(),clamped=Math.max(0,Math.min(targetPage,Math.max(0,range.pages-1)));
      if(clamped===page)return false;
      reader.selectIndices([]);page=clamped;
      paint(true);
      notifyPage();
      return true;
    },
    onPageChange(listener){
      if(typeof listener!=='function')return ()=>{};
      pageListeners.add(listener);
      return ()=>pageListeners.delete(listener);
    },
    setSize(value){
      clear();size=[25,50,100].includes(value)?value:0;page=0;lastView=null;bar.hidden=!size;
      if(size) {
        tail.hidden=false;tree.setAttribute('data-gm-paginated','');
        observer.observe(tree,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-rowindex']});
        resize.observe(tree);paint(true);
      }
    },
    close(){
      closed=true;tree.removeEventListener('wheel',pageWheel);tree.removeEventListener('gm-shortcut-page',shortcutPage);clear();delete tree._gmPageSelectionBounds;
      tree.removeEventListener('scroll',schedule);tree.removeEventListener('viewchange',viewChanged);tree.removeEventListener('select',selectionChanged);
      for(const name of ['rowcountchange','expanded','collapsed'])tree.removeEventListener(name,structureChanged);
      tree.removeEventListener('gm-select-page',selectPage);tree.removeEventListener('click',selectPage,true);tree.removeEventListener('keydown',selectPage,true);
      win.removeEventListener('resize',schedule);pageScroll.removeEventListener('scroll',scrollPage);
      bar.remove();tail.remove();pageScroll.remove();style.remove();
      pageListeners.clear();
    }
  };
}
