const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../thunder-g/gmail-label-folders.js'),'utf8'),turn=()=>new Promise(resolve=>setTimeout(resolve,2));
function row(uri,...children){
  const classes=new Set();
  const self={uri,children,dataset:{},parentElement:null,closest:()=>self,classList:{toggle(name,on){classes[on?'add':'delete'](name);}},gone:()=>classes.has('gm-label-folder-hidden') && classes.has('unselectable'),
    querySelectorAll(){return children.flatMap(child=>[child,...child.querySelectorAll()]);}};
  for(const child of children)child.parentElement=self;
  return self;
}
function pane(modes,{uris,shown=false,active=['all','tags']}){
  const state={shown},listeners={};let changed=null;
  class Tree{updateSelection(row){state.selected=row.gone()?'another row':row.uri;this.selectedRow=row;listeners.select();}}
  const tree=Object.assign(new Tree(),{selectedRow:null,querySelectorAll:()=>Object.entries(modes).map(([mode,rows])=>Object.assign(row('',...rows),{dataset:{mode}})),addEventListener:(type,run)=>{listeners[type]=run;},removeEventListener(){}});
  const scope=vm.createContext({thunderGUnifiedLabels:uris && {folderURIs:()=>new Set(uris)}});vm.runInContext(code,scope);
  const win={document:{getElementById:()=>tree},folderPane:{activeModes:active},setTimeout,clearTimeout,addEventListener:(type,run)=>{listeners[type]=run;},removeEventListener(){},MutationObserver:class{constructor(run){changed=run;}observe(){}disconnect(){}}};
  return {tree,state,scope,win,listeners,changed:()=>changed(),control:scope.installGmailLabelFolders(win,()=>state.shown)};
}

test('label folders are left out of the account list, and come back with the option',async()=>{
  const bills=row('bills'),home=row('home',bills),inbox=row('inbox'),account=row('account',inbox,home),favorite=row('bills'),label=row('home');
  const p=pane({all:[account],favorite:[favorite],tags:[label]},{uris:['home','bills']});
  const gone=()=>[account,inbox,home,bills].map(item=>item.gone());
  assert.deepEqual(gone(),[false,false,true,true]);assert.deepEqual([favorite.gone(),label.gone()],[false,false],'favorites and labels stay');
  p.tree.selectedRow=bills;p.listeners.select();await turn();assert.deepEqual(gone(),[false,false,false,false],'the open folder stays, and its parents');
  p.tree.selectedRow=inbox;p.listeners.select();await turn();assert.deepEqual(gone(),[false,false,true,true]);
  p.tree.updateSelection(bills);assert.equal(p.state.selected,'bills','opening a hidden folder from elsewhere opens that one');await turn();assert.deepEqual(gone(),[false,false,false,false]);
  p.tree.updateSelection(inbox);await turn();assert.deepEqual(gone(),[false,false,true,true]);
  const late=row('late');account.children.push(late);p.scope.thunderGUnifiedLabels.folderURIs=()=>new Set(['home','bills','late']);p.changed();await turn();assert.equal(late.gone(),true,'also a folder that appears later');
  p.state.shown=true;p.control.refresh();await turn();assert.deepEqual([...gone(),late.gone()],[false,false,false,false,false]);
  p.state.shown=false;p.control.refresh();await turn();p.control.close();assert.deepEqual(gone(),[false,false,false,false],'closing restores the list');assert.equal(Object.hasOwn(p.tree,'updateSelection'),false);
});

test('folders stay when nothing else leads to the labels',()=>{
  const without=row('home');pane({all:[without]},{uris:['home'],active:['all']});assert.equal(without.gone(),false,'the Labels list is off');
  const off=row('home');pane({all:[off]},{uris:null});assert.equal(off.gone(),false,'Gmail labels are off');
  const other=row('other'),parent=row('home',other);pane({all:[parent]},{uris:['home']});assert.equal(parent.gone(),false,'a parent of another folder');
});
