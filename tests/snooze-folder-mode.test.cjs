const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('Snoozed folder mode toggles, remembers visibility, discovers new account folders and cleans up',()=>{
  function element(){return {children:[],attrs:{},events:{},append(child){child.remove?.();child.parentNode=this;this.children.push(child)},insertBefore(child){this.append(child)},replaceChildren(){for(const child of [...this.children])child.remove?.();this.children=[]},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},addEventListener(k,v){this.events[k]=v},removeEventListener(k){delete this.events[k]},remove(){this.removed=true;if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(child=>child!==this);this.parentNode=null}};}
  const menu=element(),tree=element(),head=element(),separator=element();
  const doc={head,createElement:element,createXULElement:element,getElementById:id=>({folderTree:tree,folderModesContextMenuPopup:menu,separatorAfterFolderModes:separator}[id])};
  let active=['all'],saved=true,callback,unsubscribed=false;
  const pane={_modes:{all:{}},get activeModes(){return [...active]},set activeModes(values){active=values;const mode=this._modes.gmSnoozed;if(values.includes('gmSnoozed')){if(!mode.active){mode.containerHeader={querySelector:()=>element()};mode.containerList=element();mode.init();}mode.active=true;}else mode.active=false;},_createFolderRow:(_name,folder,style)=>Object.assign(element(),{uri:folder.URI,modeName:_name,style}),updateContextCheckedFolderMode(){},toggleFolderMode(event){this.activeModes=event.target.enabled?['all','gmSnoozed']:['all']}};
  const folders=[{URI:'imap://a/snoozed'}],mail={accounts:{allServers:[{rootFolder:{containsChildNamed:()=>true,getChildNamed:()=>folders[0]}}]}};
  const prefs={getBoolPref:()=>saved,setBoolPref:(_key,value)=>saved=value};
  const scope=vm.createContext({gmText:text=>text});vm.runInContext(fs.readFileSync('thunder-g/snooze-ui.js','utf8'),scope);
  let jobs=[{messages:[{},{}]},{messages:[{}]},{messages:[{}]}];
  const install=()=>scope.installSnoozedFolderMode({document:doc,folderPane:pane},{unifiedFolder:()=>({URI:'mailbox://smart/Snoozed'}),list:()=>jobs,subscribe(fn){callback=fn;return()=>unsubscribed=true}},mail,prefs);
  let controller=install();assert.deepEqual([...active],['all','gmSnoozed']);assert.equal(pane._modes.gmSnoozed.containerList.children[0].uri,'mailbox://smart/Snoozed');
  const row=pane._modes.gmSnoozed.containerList.children[0];
  assert.equal(row.totalCount,3,'one badge count per conversation, not per message');
  assert.equal(row.unreadCount,0,'Snoozed uses a conversation count, not an unread count');
  jobs=jobs.slice(0,2);callback();assert.equal(row.totalCount,2);
  row.totalCount=4;row.updateTotalMessageCount();assert.equal(row.totalCount,2,'native folder updates retain the conversation count');
  mail.accounts.allServers.push({rootFolder:{containsChildNamed:()=>true,getChildNamed:()=>({URI:'imap://b/snoozed'})}});callback();assert.equal(pane._modes.gmSnoozed.containerList.children.length,1);
  const item=menu.children[0];item.events.command({target:{enabled:false}});assert.equal(saved,false);
  controller.close();assert.equal(unsubscribed,true);assert.equal(pane._modes.gmSnoozed,undefined);assert.deepEqual([...active],['all']);
  controller=install();assert.deepEqual([...active],['all']);controller.close();
});

test('unified folder searches all account storage folders and updates its scope without moving messages',()=>{
  let created=0,saved=0,scope='',closed=0;
  const virtual={URI:'mailbox://smart/Snoozed',flags:1,msgDatabase:{close(){closed++}}};
  const smart={rootFolder:{containsChildNamed:()=>created>0,getChildNamed:()=>virtual}};
  const account=id=>({rootFolder:{containsChildNamed:()=>true,getChildNamed:()=>({URI:'imap://'+id+'/Thunder-G Snoozed'})}});
  const mail={accounts:{allServers:[account('a'),account('b')],saveVirtualFolders(){saved++}}};
  const helper={createNewVirtualFolder(name,parent,folders,terms,online){
    assert.equal(name,'Snoozed');assert.equal(parent,smart.rootFolder);assert.equal(terms,'ALL');assert.equal(online,false);
    created++;scope=folders.map(f=>f.URI).join('|');return {virtualFolder:virtual};
  },wrapVirtualFolder(){return {get searchFolderURIs(){return scope},set searchFolders(folders){scope=folders.map(f=>f.URI).join('|')},set onlineSearch(value){assert.equal(value,false)}}}};
  const vmScope=vm.createContext({});vm.runInContext(fs.readFileSync('thunder-g/snooze-ui.js','utf8'),vmScope);
  const ensure=vmScope.createUnifiedSnoozedFolder(mail,helper,smart,{Virtual:1});
  assert.equal(ensure(),virtual);assert.equal(scope.split('|').length,2);ensure();assert.equal(created,1);assert.equal(saved,0);
  mail.accounts.allServers.push(account('c'));ensure();assert.equal(scope.split('|').length,3);assert.equal(saved,1);assert.equal(closed,0,'scope updates must not close a live virtual-folder database');
  mail.accounts.allServers.splice(0,1);ensure();assert.equal(scope.split('|').length,2);assert.equal(saved,2);
  const restart=vmScope.createUnifiedSnoozedFolder(mail,helper,smart,{Virtual:1});assert.equal(restart(),virtual);assert.equal(created,1);assert.equal(saved,2);
});
test('technical rows are hidden in account modes and restored when Snoozed is disabled',()=>{
  function node(){return {children:[],attrs:{},events:{},append(x){x.remove?.();x.parentNode=this;this.children.push(x)},insertBefore(x){this.append(x)},replaceChildren(){for(const child of [...this.children])child.remove?.();this.children=[]},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},toggleAttribute(k,on){if(on)this.attrs[k]='';else delete this.attrs[k]},addEventListener(k,v){this.events[k]=v},removeEventListener(k){delete this.events[k]},remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(child=>child!==this);this.parentNode=null},querySelector(){return node()}}}
  const physical=Object.assign(node(),{uri:'imap://a/Thunder-G Snoozed',modeName:'all'}),ordinary=Object.assign(node(),{uri:'imap://a/Inbox',modeName:'all'});
  const tree=node();tree.querySelectorAll=selector=>selector==='li'?[physical,ordinary]:[physical].filter(row=>'data-gm-snooze-storage' in row.attrs);
  const menu=node(),head=node();const doc={head,createElement:node,createXULElement:node,getElementById:id=>id==='folderTree'?tree:id==='folderModesContextMenuPopup'?menu:null};
  let active=['smart','all'],migrated,mutated;
  const smartList=node();
  const pane={_modes:{smart:{active:true,containerList:smartList}},get activeModes(){return active},set activeModes(v){active=v;const mode=this._modes.gmSnoozed;mode.active=v.includes('gmSnoozed');if(mode.active){mode.container=node();mode.containerHeader=node();mode.containerList=node();mode.init()}},_createFolderRow:(_name,folder)=>Object.assign(node(),{uri:folder.URI,modeName:_name}),updateContextCheckedFolderMode(){},toggleFolderMode(){this.activeModes=['all']}};
  const mail={accounts:{allServers:[{rootFolder:{containsChildNamed:()=>true,getChildNamed:()=>({URI:physical.uri})}}]}};
  const scope=vm.createContext({gmText:x=>x,console});vm.runInContext(fs.readFileSync('thunder-g/snooze-ui.js','utf8'),scope);
  const controller=scope.installSnoozedFolderMode({document:doc,folderPane:pane,gFolder:{URI:physical.uri},displayFolder(uri){migrated=uri},MutationObserver:class{constructor(callback){mutated=callback}observe(){}disconnect(){}}},{unifiedFolder:()=>({URI:'mailbox://smart/Snoozed'}),list:()=>[],subscribe:()=>()=>{}},mail,{getBoolPref:()=>true,setBoolPref(){}});
  assert.equal('data-gm-snooze-storage' in physical.attrs,true);assert.equal('data-gm-snooze-storage' in ordinary.attrs,false);assert.equal(migrated,'mailbox://smart/Snoozed');
  assert.equal(smartList.children.length,1);assert.equal(pane._modes.gmSnoozed.containerList.children.length,0);
  assert.equal('data-gm-snooze-integrated' in pane._modes.gmSnoozed.container.attrs,true);
  pane._modes.smart.active=false;mutated();assert.equal(smartList.children.length,0);assert.equal(pane._modes.gmSnoozed.containerList.children.length,1);
  pane._modes.smart.active=true;mutated();assert.equal(smartList.children.length,1);assert.equal(pane._modes.gmSnoozed.containerList.children.length,0);mutated();assert.equal(smartList.children.length,1);
  menu.children[0].events.command({});assert.equal(smartList.children.length,0);assert.equal('data-gm-snooze-storage' in physical.attrs,false);controller.close();
});

test('re-entering an already open unified folder never closes its active database',()=>{
  const folder={URI:'mailbox://smart/Snoozed',flags:1,get msgDatabase(){throw Error('active view database must not be closed')}};
  const mail={accounts:{allServers:[{rootFolder:{containsChildNamed:()=>true,getChildNamed:()=>({URI:'imap://a/Thunder-G Snoozed'})}}],saveVirtualFolders(){}}};
  let wraps=0;const helper={wrapVirtualFolder(){wraps++;return {searchFolderURIs:'imap://a/Thunder-G Snoozed'}}};
  const scope=vm.createContext({});vm.runInContext(fs.readFileSync('thunder-g/snooze-ui.js','utf8'),scope);
  for(let i=0;i<20;i++){
    const ensure=scope.createUnifiedSnoozedFolder(mail,helper,{rootFolder:{containsChildNamed:()=>true,getChildNamed:()=>folder}},{Virtual:1});
    assert.equal(ensure(),folder);assert.equal(ensure(),folder);
  }
  assert.equal(wraps,20);
});

test('Snoozed integrates into each account in All Folders mode and expands in Unified Folders for 2+ accounts',()=>{
  function node(){
    return {
      children:[],attrs:{},events:{},classList:{items:new Set(),add(c){this.items.add(c);},remove(c){this.items.delete(c);},contains(c){return this.items.has(c);}},
      get nextElementSibling(){const i=this.parentNode?.children.indexOf(this)??-1;return i>=0?(this.parentNode.children[i+1]||null):null;},
      get lastElementChild(){return this.children.at(-1)||null;},
      append(x){x.remove?.();x.parentNode=this;this.children.push(x);},
      insertBefore(x,ref){x.remove?.();x.parentNode=this;const i=this.children.indexOf(ref);if(i>=0)this.children.splice(i,0,x);else this.children.push(x);},
      setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},
      toggleAttribute(k,on){if(on)this.attrs[k]='';else delete this.attrs[k];},
      addEventListener(k,v){this.events[k]=v;},removeEventListener(k){delete this.events[k];},
      remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(c=>c!==this);this.parentNode=null;},
      querySelector(){return node();}
    };
  }
  const serverA={key:'s1',prettyName:'Alice',rootFolder:{URI:'imap://a',containsChildNamed:n=>n==='Thunder-G Snoozed',getChildNamed:()=>({URI:'imap://a/Thunder-G Snoozed'})}};
  const serverB={key:'s2',prettyName:'Bob',rootFolder:{URI:'imap://b',containsChildNamed:n=>n==='Thunder-G Snoozed',getChildNamed:()=>({URI:'imap://b/Thunder-G Snoozed'})}};
  const listA=node();listA.append(Object.assign(node(),{uri:'imap://a/INBOX'}));listA.append(Object.assign(node(),{uri:'imap://a/Drafts'}));
  const rawA=Object.assign(node(),{uri:'imap://a/Thunder-G Snoozed',modeName:'all'});listA.append(rawA);
  const listB=node();listB.append(Object.assign(node(),{uri:'imap://b/INBOX'}));listB.append(Object.assign(node(),{uri:'imap://b/Drafts'}));
  const rawB=Object.assign(node(),{uri:'imap://b/Thunder-G Snoozed',modeName:'all'});listB.append(rawB);
  const allList=node();
  allList.append(Object.assign(node(),{uri:'imap://a',_folder:{server:serverA},childList:listA}));
  allList.append(Object.assign(node(),{uri:'imap://b',_folder:{server:serverB},childList:listB}));
  const smartList=node();smartList.append(Object.assign(node(),{uri:'mailbox://smart/Inbox'}));smartList.append(Object.assign(node(),{uri:'mailbox://smart/Drafts'}));

  const menu=node(),tree=node(),head=node(),separator=node();
  tree.querySelectorAll=()=>[...smartList.children,...listA.children,...listB.children];
  const doc={head,createElement:node,createXULElement:node,getElementById:id=>({folderTree:tree,folderModesContextMenuPopup:menu,separatorAfterFolderModes:separator}[id])};
  let active=['smart','all'];
  const pane={
    _modes:{
      smart:{active:true,containerList:smartList,_folderTypes:[{type:'inbox',folderURI:'mailbox://smart/Inbox'}]},
      all:{active:true,containerList:allList},
    },
    get activeModes(){return [...active];},
    set activeModes(values){
      active=values;const mode=this._modes.gmSnoozed;
      if(values.includes('gmSnoozed')){if(!mode.active){mode.container=node();mode.containerHeader={querySelector:()=>node()};mode.containerList=node();mode.init();}mode.active=true;}
      else mode.active=false;
    },
    _createFolderRow:(modeName,folder,style)=>Object.assign(node(),{uri:folder.URI,modeName,style,childList:node()}),
    updateContextCheckedFolderMode(){},
  };
  const scope=vm.createContext({gmText:t=>t,console});
  vm.runInContext(fs.readFileSync('thunder-g/snooze-ui.js','utf8'),scope);
  const jobs=[{server:serverA},{server:serverA},{server:serverB}];
  const ctrl=scope.installSnoozedFolderMode({document:doc,folderPane:pane},
    {unifiedFolder:()=>({URI:'mailbox://smart/Snoozed'}),list:()=>jobs,subscribe:()=>()=>{}},
    {accounts:{allServers:[serverA,serverB]}},
    {getBoolPref:()=>true,setBoolPref(){}}
  );

  // Each account in All Folders gets its own Snoozed row after Inbox with per-account count.
  assert.deepEqual(listA.children.map(c=>c.uri),['imap://a/INBOX','imap://a/Thunder-G Snoozed','imap://a/Drafts','imap://a/Thunder-G Snoozed']);
  const snoozedA=listA.children[1];
  assert.equal(snoozedA.classList.contains('gm-unified-snoozed-row'),true);
  assert.equal(snoozedA.totalCount,2);
  assert.equal('data-gm-snooze-storage' in snoozedA.attrs,false);
  assert.equal('data-gm-snooze-storage' in rawA.attrs,true);

  const snoozedB=listB.children[1];
  assert.equal(snoozedB.totalCount,1);
  assert.equal('data-gm-snooze-storage' in rawB.attrs,true);

  // Unified Snoozed in smart mode has total count 3 and expands to Alice (2) and Bob (1).
  const smartSnoozed=smartList.children[1];
  assert.equal(smartSnoozed.uri,'mailbox://smart/Snoozed');
  assert.equal(smartSnoozed.totalCount,3);
  assert.equal(smartSnoozed.classList.contains('collapsed'),true);
  assert.deepEqual(smartSnoozed.childList.children.map(c=>[c.name,c.totalCount]),[['Alice',2],['Bob',1]]);
  ctrl.close();
});
