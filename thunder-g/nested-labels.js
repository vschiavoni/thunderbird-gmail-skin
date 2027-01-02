/* Hierarchy is encoded in native tag names. Tag keys and assignments never change. */
function nestedLabelTree(tags) {
  const nodes=tags.map(tag=>({tag,path:tag.tag,parent:null,children:[]}));
  const byPath=new Map(nodes.map(node=>[node.path,node]));
  const roots=[];
  for(const node of nodes) {
    let path=node.path;
    while(path.includes('/')) {
      path=path.slice(0,path.lastIndexOf('/'));
      if(byPath.has(path)){node.parent=byPath.get(path);break;}
    }
    (node.parent?node.parent.children:roots).push(node);
  }
  const compare=new Intl.Collator(undefined,{numeric:true}).compare;
  const sort=items=>{items.sort((a,b)=>compare(a.path,b.path));for(const item of items)sort(item.children)};
  sort(roots);return roots;
}
function nestedLabelRows(tags,query='',collapsed=new Set()) {
  const needle=query.trim().normalize('NFKC').toLocaleLowerCase(),rows=[];
  function visit(nodes,depth=0) {
    for(const node of nodes) {
      const match=!needle || node.path.normalize('NFKC').toLocaleLowerCase().includes(needle);
      if(match)rows.push({...node,depth,name:node.parent?node.path.slice(node.parent.path.length+1):node.path});
      // Search reveals matches even when their ancestors are collapsed.
      if(needle || !collapsed.has(node.path))visit(node.children,depth+1);
    }
  }
  visit(nestedLabelTree(tags));return rows;
}
function nestedLabelName(name,parent,tags,parents=tags) {
  name=name.trim();parent=parent || '';
  if(!name || name.split('/').some(part=>!part.trim()))throw new Error(gmText("Enter a label name without empty path segments."));
  if(parent && !parents.some(tag=>tag.tag===parent))throw new Error(gmText("The parent label no longer exists. Choose another label."));
  const path=parent && !name.startsWith(parent+'/')?`${parent}/${name}`:name;
  if(tags.some(tag=>tag.tag.normalize('NFKC').toLocaleLowerCase()===path.normalize('NFKC').toLocaleLowerCase()))throw new Error(gmText("A label with this name already exists."));
  return path;
}
// Visibility propagates upward so shown children retain their parent path.
// A selected label remains accessible even after its last unread message is read.
function sidebarLabelVisibleKeys(nodes,modes,unread,selectedKey=null) {
  const visible=new Set();
  function visit(node){
    const mode=modes.get(node.tag.key) || 'show';
    let childVisible=false;for(const child of node.children)if(visit(child))childVisible=true;
    const show=node.tag.key===selectedKey || mode==='show' || (mode==='unread' && (unread.get(node.tag.key) || 0)>0) || childVisible;
    if(show)visible.add(node.tag.key);return show;
  }
  for(const node of nodes)visit(node);
  return visible;
}
// Per-folder label/unread facts survive between counts. A read, an arrival or a
// label change then rescans only the folder whose counters or keywords changed,
// instead of every header in every account. Conversations are still joined
// across folders on each count, from the cached reference IDs.
function createLabelCountCache(now=()=>Date.now(),ttl=600000) {
  const folders=new Map();let keysSignature=null;
  const stampOf=folder=>{
    try{return (folder.getTotalMessages?.(false) ?? '?')+'/'+(folder.getNumUnread?.(false) ?? '?');}
    catch(_){return null;}
  };
  return {
    stampOf,
    useKeys(keys){const signature=[...keys].sort().join(' ');if(signature!==keysSignature){keysSignature=signature;folders.clear();}},
    get(folder){
      const entry=folders.get(folder.URI),stamp=stampOf(folder);
      if(!entry || stamp===null || entry.stamp!==stamp || entry.expires<=now())return null;
      return entry;
    },
    set(folder,stamp,facts){if(stamp!==null)folders.set(folder.URI,{...facts,stamp,expires:now()+ttl});},
    invalidate(folder){if(folder?.URI)folders.delete(folder.URI);else folders.clear();},
    // Labels read from Gmail can change without touching a folder counter.
    invalidateExtra(){for(const [uri,facts] of folders)if(facts.extra)folders.delete(uri);},
    retain(uris){for(const uri of folders.keys())if(!uris.has(uri))folders.delete(uri);},
    get size(){return folders.size;},
    clear(){folders.clear();keysSignature=null;},
  };
}
async function countUnreadLabelConversations(folders, keys, pause, isCurrent, cache=null, extra=null) {
  const parents=new Map(), tagged=[], unreadIds=[];
  function root(id) {
    while(parents.has(id)){
      const parent=parents.get(id);
      if(parents.has(parent))parents.set(id,parents.get(parent));
      id=parent;
    }
    return id;
  }
  function join(ids){
    const id=ids[0];
    for(const related of ids){
      const from=root(related),to=root(id);
      if(from!==to)parents.set(from,to);
    }
    return id;
  }
  cache?.useKeys(keys);
  let visited=0,sliceStart=Date.now();
  const needsYield=()=>++visited%50===0 || Date.now()-sliceStart>=4;
  async function checkpoint(){await pause();sliceStart=Date.now();return isCurrent();}
  if(!await checkpoint())return null;
  const seen=new Set();
  for(const folder of folders){
    try {
      if(folder.isServer ||
          folder.isSpecialFolder(Ci.nsMsgFolderFlags.Virtual | Ci.nsMsgFolderFlags.Trash |
            Ci.nsMsgFolderFlags.Junk,false))continue;
      seen.add(folder.URI);
      let facts=cache?.get(folder);
      if(!facts){
        const stamp=cache?cache.stampOf(folder):null,next={tagged:[],unread:[],extra:extra?.covers(folder)===true};
        for(const header of folder.messages){
          if(needsYield() && !await checkpoint())return null;
          const keywords=(header.getStringProperty('keywords') || '').split(/\s+/);
          if(header.label)keywords.push('$label'+header.label);
          if(next.extra)keywords.push(...extra.keysOf(header));
          const labels=[...new Set(keywords)].filter(key=>keys.has(key));
          if(!labels.length && header.isRead!==false)continue;
          const ids=independentReferenceIds(header).filter(Boolean);
          if(!ids.length)ids.push(Symbol());
          if(labels.length)next.tagged.push({ids,labels});
          if(header.isRead===false)next.unread.push(ids);
        }
        facts=next;
        // A folder that changed while it was being read is counted, not cached.
        if(cache && stamp!==null && cache.stampOf(folder)===stamp)cache.set(folder,stamp,facts);
      }
      for(const {ids,labels} of facts.tagged){
        if(needsYield() && !await checkpoint())return null;
        tagged.push({id:join(ids),labels});
      }
      for(const ids of facts.unread){
        if(needsYield() && !await checkpoint())return null;
        unreadIds.push(join(ids));
      }
    }catch(_){/* Some folders have no available local summary. */}
  }
  cache?.retain(seen);
  const unreadRoots=new Set();
  for(const id of unreadIds){if(needsYield() && !await checkpoint())return null;unreadRoots.add(root(id));}
  const conversations=new Map();
  for(const {id,labels} of tagged){
    if(needsYield() && !await checkpoint())return null;
    if(!unreadRoots.has(root(id)))continue;
    for(const key of labels){
      if(!conversations.has(key))conversations.set(key,new Set());
      conversations.get(key).add(root(id));
    }
  }
  return new Map([...conversations].map(([key,ids])=>[key,ids.size]));
}

function installNestedLabelSidebar(win,mailServices=MailServices,prefs=Services.prefs) {
  const doc=win.document,tree=doc.getElementById('folderTree');
  if(!tree)return {close(){}};
  const visibilityPref='extensions.thunderg.sidebarLabelVisibility';
  const menu=installSidebarLabelMenu(win,typeof createLabelDefinitions==='function'?createLabelDefinitions(mailServices.tags,prefs,error=>showConversationActionNotice(win,error.message,null,'',null,true)):mailServices.tags,prefs);
  const saved=new Map(),rowStates=new Map(),vocabulary=new Map(),createButtons=new Map(),uriKeys=new Map(),unread=new Map();
  let closed=false,timer=null,definitionsDirty=true,rowsDirty=true,hierarchy=[],definitions=[],currentList=null,expanded=false,more=null,moreStyle=null;
  let countRevision=0,countTimer=null,counts=null;
  const countCache=createLabelCountCache();
  // Labels that exist only in Gmail have rows of their own. Thunderbird's tree
  // skips them, because no folder stands behind them.
  const gmailRows=new Map(),extendedViews=new WeakSet();
  let gmailSignature='';
  const unified=()=>typeof thunderGUnifiedLabels==='undefined'?null:thunderGUnifiedLabels;
  function gmailRow(label){
    let row=gmailRows.get(label.key);
    if(row){row.gmailPath=label.gmail;return row;}
    row=doc.createElement('li');row.className='unselectable gm-gmail-label';row.dataset.tagKey=label.key;
    const template=doc.getElementById('folderTemplate');
    row.append(template.content.cloneNode(true));
    const link=row.querySelector('.container'),name=row.querySelector('.name'),badge=row.querySelector('.unread-count');
    row.childList=row.querySelector('ul');
    row.querySelector('.icon').setAttribute('src','chrome://messenger/skin/icons/new/compact/tag.svg');
    link.setAttribute('role','link');link.setAttribute('tabindex','0');name.removeAttribute('tabindex');
    let path=label.tag,count=0;
    row.gmailPath=label.gmail;
    Object.defineProperties(row,{
      name:{get:()=>name.textContent,set(value){name.textContent=value;}},
      fullName:{get:()=>path,set(value){path=value;link.title=value;link.setAttribute('aria-label',value);}},
      unreadCount:{get:()=>count,set(value){count=value;badge.textContent=value || '';badge.hidden=!value;row.classList.toggle('unread',value>0);}},
    });
    row.fullName=path;row.unreadCount=0;
    // Keep the tree from selecting the parent label instead.
    const own=event=>event.target.closest('li')===row;
    row.addEventListener('click',event=>{
      if(!own(event) || event.button!==0)return;
      event.preventDefault();event.stopPropagation();
      try{openGmailLabelView(win,row.gmailPath);}catch(error){console.error(gmText("Open label view:"),error);}
    });
    row.addEventListener('contextmenu',event=>{if(own(event)){event.preventDefault();event.stopPropagation();}});
    link.addEventListener('keydown',event=>{
      if(event.key==='Tab')return;
      event.stopPropagation();
      if(event.key==='Enter' || event.key===' '){event.preventDefault();link.click();}
    });
    gmailRows.set(label.key,row);return row;
  }
  function markOpenLabel(){
    const query=win._gmSearchHistory?.query || null;let open=false;
    for(const row of gmailRows.values()){
      const current=query!==null && query===gmailLabelQuery(row.gmailPath);open ||= current;
      row.classList.toggle('gm-label-open',current);
      const link=row.querySelector('.container');
      if(current)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
    }
    tree.toggleAttribute?.('data-gm-gmail-label-open',open);
  }
  function extendTagView(){
    const key=uriKeys.get(win.gFolder?.URI);
    if(!key || !unified())return;
    try{includeGmailLabelInTagView(win,key,mailServices.tags.getAllTags(),extendedViews);}
    catch(error){console.error(gmText("Open label view:"),error);}
  }
  function gmailLabelsChanged(){
    if(closed)return;
    const signature=(unified()?.labels() || []).map(label=>label.path+'\t'+gmailLabelColor(label.key)).join('\n');
    if(signature!==gmailSignature){gmailSignature=signature;definitionsDirty=true;schedule();}
    countCache.invalidateExtra();scheduleCounts();
  }
  function showCounts(){
    if(!counts)return;
    for(const [key,row] of saved){
      const count=counts.get(key) || 0;
      row.unreadCount=count;
      unread.set(key,count);
    }
  }
  function scheduleCounts(){
    if(closed || !mailServices.accounts)return;
    const revision=++countRevision;
    if(countTimer!==null)win.clearTimeout(countTimer);
    countTimer=win.setTimeout(async()=>{
      countTimer=null;
      if(!saved.size)return;
      const isCurrent=()=>!closed && revision===countRevision;
      try {
        const result=await countUnreadLabelConversations(mailServices.accounts.allFolders,
          new Set(saved.keys()),()=>typeof yieldMessageMetadata==='function'?yieldMessageMetadata(win,isCurrent):new Promise(resolve=>win.setTimeout(resolve,0)),isCurrent,countCache,
          unified()?{covers:unified().covers,keysOf:(same=>header=>gmailLabelKeysOf(header,same))(labelEquivalents(mailServices.tags.getAllTags()))}:null);
        if(result && isCurrent()){counts=result;showCounts();applyVisibility();}
      }catch(_){/* Account setup can briefly make folder summaries unavailable. */}
    },200);
  }
  function rename(node,text,tooltip=false) {
    if(!node)return;
    const attributes=['data-l10n-id','data-l10n-args','title','aria-label','tooltiptext'];
    if(!vocabulary.has(node))vocabulary.set(node,{text:node.textContent,tooltip,attributes:attributes.map(name=>[name,node.getAttribute(name)])});
    node.removeAttribute('data-l10n-id');node.removeAttribute('data-l10n-args');
    if(tooltip){gmBindAction(node,'title',text,true);gmBindAction(node,'tooltiptext',text,true);gmBindAction(node,'aria-label',text,true);}
    else if(node.textContent!==text)gmBindAction(node,'textContent',text);
  }
  function ensureMore(mode){
    if(!more){
      more=doc.createElement('button');more.type='button';more.className='gm-sidebar-more';more.hidden=true;
      more.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();expanded=!expanded;applyVisibility();});
      // Keep native tree keyboard navigation from treating this as a folder.
      more.addEventListener('keydown',event=>event.stopPropagation());
      moreStyle=doc.createElement('style');moreStyle.textContent=`
        #folderTree [data-gm-nested-label] .total-count{display:none!important}
        #folderTree .gm-sidebar-hidden{display:none!important}
        #folderTree .gm-gmail-label > .container{cursor:pointer}
        #folderTree .gm-gmail-label > .container:focus-visible{outline:2px solid var(--focus-outline-color,#1a73e8);outline-offset:-2px}
        .gm-sidebar-more[hidden],[data-mode=tags].collapsed > .gm-sidebar-more{display:none!important}
        .gm-sidebar-more{display:flex;align-items:center;gap:16px;width:100%;padding:6px 18px;border:0;border-radius:20px;background:transparent;color:inherit;text-align:start;font:inherit;cursor:pointer}
        .gm-sidebar-more:hover{background:var(--treeitem-background-hover,#e9eef6)}
        .gm-sidebar-more:focus-visible{outline:2px solid var(--focus-outline-color,#1a73e8);outline-offset:-2px}
      `;doc.head.append(moreStyle);
    }
    if(more.parentNode!==mode.container)mode.container.append(more);
  }
  function applyVisibility(){
    if(closed || !currentList?.isConnected)return;
    const selectedKey=tree.selectedRow?.dataset?.tagKey || uriKeys.get(win.gFolder?.URI);
    const visible=sidebarLabelVisibleKeys(hierarchy,sidebarLabelModes(prefs),unread,selectedKey);
    let hiddenCount=0;
    for(const [key,row] of saved){
      const suppressed=!visible.has(key);if(suppressed)hiddenCount++;
      const hide=suppressed && !expanded;
      if(!rowStates.has(row))rowStates.set(row,{unselectable:row.classList.contains('unselectable'),aria:row.getAttribute('aria-hidden')});
      row.classList.toggle('gm-sidebar-hidden',hide);
      // Thunderbird's keyboard row list explicitly skips unselectable rows.
      row.classList.toggle('unselectable',hide || rowStates.get(row).unselectable);
      if(hide){if(row.getAttribute('aria-hidden')!=='true')row.setAttribute('aria-hidden','true');}
      else {const original=rowStates.get(row).aria;if(original===null)row.removeAttribute('aria-hidden');else row.setAttribute('aria-hidden',original);}
    }
    if(!more)return;
    if(!hiddenCount)expanded=false;
    more.hidden=hiddenCount===0;
    const label=expanded?gmText("Less"):gmText("More");
    const text=`${expanded?'⌃':'⌄'}  ${label}`;
    gmBindValue(more,'textContent',()=>`${expanded?'⌃':'⌄'}  ${gmText(expanded?'Less':'More')}`);
    gmBindAttribute(more, 'aria-label', () => expanded?gmText("Show fewer labels"):gmText("Show more labels"));more.setAttribute('aria-expanded',String(expanded));
  }
  function refresh(){
    timer=null;if(closed)return;
    const mode=win.folderPane?._modes?.tags;
    rename(mode?.containerHeader?.querySelector('.mode-name'),gmText("Labels"));
    const createButton=mode?.container?.querySelector('.mode-button');rename(createButton,gmText("Create new label"),true);
    if(createButton && !createButtons.has(createButton)){
      const createLabel=event=>{const handled=!win.dispatchEvent(new win.CustomEvent('gm-create-sidebar-label',{cancelable:true,detail:{anchor:createButton}}));if(handled){event.preventDefault();event.stopImmediatePropagation();}};
      createButton.addEventListener('click',createLabel,true);createButtons.set(createButton,createLabel);
    }
    for(const [node] of vocabulary)if(node.isConnected===false)vocabulary.delete(node);
    for(const [button,handler] of createButtons)if(button.isConnected===false){button.removeEventListener('click',handler,true);createButtons.delete(button);}
    const list=mode?.containerList;
    if(!list?.isConnected){
      if (currentList && !currentList.isConnected) {
        saved.clear();
        rowStates.clear();
        uriKeys.clear();
        unread.clear();
        currentList = null;
        rowsDirty = true;
        more?.remove();
        menu.prune?.();
      }
      return;
    }
    if(currentList!==list){currentList=list;rowsDirty=true;}
    if(definitionsDirty){definitions=mailServices.tags.getAllTags();if(unified())definitions=[...definitions,...gmailSidebarLabels(definitions)];hierarchy=nestedLabelTree(definitions);definitionsDirty=false;rowsDirty=true;}
    if(rowsDirty){
      const previousKeys=new Set(saved.keys());
      const keys=new Set(definitions.map(tag=>tag.key));
      saved.clear();
      for(const row of list.querySelectorAll('[data-tag-key]'))saved.set(row.dataset.tagKey,row);
      for(const key of gmailRows.keys())saved.delete(key);
      for(const label of definitions)if(label.gmail)saved.set(label.key,gmailRow(label));
      for(const [key,row] of saved)if(!keys.has(key)){saved.delete(key);rowStates.delete(row);unread.delete(key);}
      const currentRows=new Set(saved.values());for(const [row] of rowStates)if(!currentRows.has(row))rowStates.delete(row);
      uriKeys.clear();
      for(const [key,row] of saved){if(row.uri)uriKeys.set(row.uri,key);unread.set(key,Math.max(0,row.unreadCount || 0));}
      observer.disconnect();
      // Native rows find their own depth, but only below other native rows.
      function place(nodes,container,depth=0,belowGmail=false){
        if(depth && belowGmail)container.style?.setProperty('--depth',depth);
        nodes.forEach((node,index)=>{
        const row=saved.get(node.tag.key);if(!row)return;
        if(container.children[index]!==row)container.insertBefore(row,container.children[index] || null);
        const name=node.parent?node.path.slice(node.parent.path.length+1):node.path;
        if(row.name!==name)row.name=name;if(row.fullName!==node.path)row.fullName=node.path;
        if (/^#[0-9a-f]{6}$/i.test(node.tag.color || '')) row.style?.setProperty('--gm-label-color', node.tag.color);
        else row.style?.removeProperty('--gm-label-color');
        // Thunderbird colors the icon of its own rows only.
        if(node.tag.gmail && gmailRows.has(node.tag.key))row.querySelector?.('.icon')?.style?.setProperty('--icon-color',node.tag.color || '#5f6368');
        row.dataset.gmNestedLabel='true';row.dataset.gmUncoloredLabel=String(!/^#[0-9a-f]{6}$/i.test(node.tag.color || ''));menu.decorate(row,node.tag);place(node.children,row.childList,depth+1,belowGmail || Boolean(node.tag.gmail));
      });}
      try{
        place(hierarchy,list);rowsDirty=false;
        for(const [key,row] of gmailRows)if(!keys.has(key)){row.remove();gmailRows.delete(key);}
        markOpenLabel();
      }finally{observer.observe(tree,{childList:true,subtree:true});}
      menu.prune?.();extendTagView();
      if(previousKeys.size!==saved.size || [...saved.keys()].some(key=>!previousKeys.has(key)))scheduleCounts();
    }
    ensureMore(mode);showCounts();applyVisibility();
    for(const [node] of vocabulary)if(node.isConnected===false)vocabulary.delete(node);
    for(const [button,handler] of createButtons)if(button.isConnected===false){button.removeEventListener('click',handler,true);createButtons.delete(button);}
  }
  function schedule(){if(!closed && timer===null)timer=win.setTimeout(refresh,0);}
  const observer=new win.MutationObserver(records=>{
    let relevant=false;
    for(const record of records){
      if(record.target?.closest?.('[data-tag-key]'))rowsDirty=true;
      if(record.target===tree || record.target?.closest?.('[data-mode="tags"]'))relevant=true;
      for(const node of [...(record.addedNodes || []),...(record.removedNodes || [])]){
        if(node.matches?.('[data-tag-key],[data-mode="tags"]') || node.querySelector?.('[data-tag-key]')){rowsDirty=true;relevant=true;}
      }
    }
    if(relevant)schedule();
  });observer.observe(tree,{childList:true,subtree:true});
  const prefObserver={observe(_subject,_topic,name){if(name?.startsWith('mailnews.tags.'))definitionsDirty=true;schedule();}};
  prefs.addObserver('mailnews.tags.',prefObserver);prefs.addObserver(visibilityPref,prefObserver);
  const folderListener={onFolderIntPropertyChanged(folder,property,oldValue,newValue){
    if(oldValue===newValue || !['TotalUnreadMessages','TotalMessages'].includes(property))return;
    scheduleCounts();
    if(property!=='TotalUnreadMessages')return;
    const key=uriKeys.get(folder.URI);if(!key)return;
    unread.set(key,Math.max(0,newValue));schedule();
  }};
  const folderFlag=typeof Ci==='undefined'?null:Ci.nsIFolderListener?.intPropertyChanged;
  if(folderFlag!=null)mailServices.mailSession?.AddFolderListener(folderListener,folderFlag);
  const keywordListener={msgPropertyChanged(header,property){
    if(property!=='keywords' && property!=='label')return;
    // Labels change no folder counter: drop only that folder's cached facts.
    countCache.invalidate(header?.folder);scheduleCounts();
  }};
  const propertyFlag=typeof Ci==='undefined'?null:Ci.nsIMsgFolderNotificationService?.msgPropertyChanged;
  if(propertyFlag!=null)mailServices.mfn?.addListener(keywordListener,propertyFlag);
  tree.addEventListener?.('select',schedule);schedule();
  win.addEventListener?.('gm-labels-written',gmailLabelsChanged);win.addEventListener?.('gm-search-view',markOpenLabel);win.addEventListener?.('folderURIChanged',extendTagView);
  gmailLabelsChanged();
  return {refresh(){definitionsDirty=true;rowsDirty=true;schedule();},close(){
    closed=true;if(countTimer!==null)win.clearTimeout(countTimer);countCache.clear();observer.disconnect();menu.close();prefs.removeObserver('mailnews.tags.',prefObserver);prefs.removeObserver(visibilityPref,prefObserver);
    if(folderFlag!=null)mailServices.mailSession?.RemoveFolderListener(folderListener);
    if(propertyFlag!=null)mailServices.mfn?.removeListener(keywordListener);
    win.removeEventListener?.('gm-labels-written',gmailLabelsChanged);win.removeEventListener?.('gm-search-view',markOpenLabel);win.removeEventListener?.('folderURIChanged',extendTagView);
    tree.toggleAttribute?.('data-gm-gmail-label-open',false);
    tree.removeEventListener?.('select',schedule);if(timer!==null)win.clearTimeout(timer);
    more?.remove();moreStyle?.remove();
    for(const [row,state] of rowStates){row.classList.remove('gm-sidebar-hidden');row.classList.toggle('unselectable',state.unselectable);if(state.aria===null)row.removeAttribute('aria-hidden');else row.setAttribute('aria-hidden',state.aria);}
    const list=win.folderPane?._modes?.tags?.containerList;
    if (list?.isConnected)
      for (const tag of mailServices.tags.getAllTags()) {
        const row = saved.get(tag.key);
        if (!row) continue;
        list.append(row);
        row.name = tag.tag;
        row.fullName = tag.tag;
        delete row.dataset.gmNestedLabel;
        row.style?.removeProperty('--gm-label-color');
        delete row.dataset.gmUncoloredLabel;
        if (counts && row.folder)
          row.unreadCount = row.folder.getNumUnread(row.classList.contains('collapsed'));
      }
    for(const row of gmailRows.values())row.remove();
    gmailRows.clear();
    for(const [node,previous] of vocabulary){if(!previous.tooltip)node.textContent=previous.text;for(const [name,value] of previous.attributes){if(value===null)node.removeAttribute(name);else node.setAttribute(name,value);}}
    for(const [button,handler] of createButtons)button.removeEventListener('click',handler,true);
    createButtons.clear();vocabulary.clear();saved.clear();rowStates.clear();uriKeys.clear();unread.clear();hierarchy=[];definitions=[];
  }};
}
