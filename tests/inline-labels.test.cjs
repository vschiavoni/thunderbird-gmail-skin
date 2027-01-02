const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const menuCode=fs.readFileSync(require('node:path').join(__dirname,'../thunder-g/label-menu.js'),'utf8');
const code = fs.readFileSync(require('node:path').join(__dirname, '../thunder-g/labels.js'), 'utf8');

function fixture() {
  class Element {
    constructor() { this.children = []; this.dataset = {}; this.style = { setProperty() {} }; }
    addEventListener() {}
    removeEventListener() {}
    append(child) { child.parent = this; this.children.push(child); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); }
    setAttribute(key, value) { this[key] = value; }
    querySelector(selector) {
      if (selector === '.subject-line') return this.line;
      if (selector === '.gm-inline-labels') return this.children.find(x => x.className === 'gm-inline-labels');
    }
  }
  const nativeSubject = new Element();
  const row = new Element(); row.index = 0; row.line = new Element(); row.line.append(nativeSubject);
  class ThreadRow { fillRow() { this.nativeCalls = (this.nativeCalls || 0) + 1; } }
  Object.setPrototypeOf(row, Object.assign(Object.create(ThreadRow.prototype), Element.prototype));
  row.querySelector = selector => selector === '.subject-line' ? row.line : undefined;
  let keywords = 'project institution';
  const tags = [{key:'project', tag:'Project <A>', color:'#00aa00'}, {key:'institution', tag:'University', color:'#0000ff'}];
  const doc = {head:new Element(), createElement:() => new Element(), querySelectorAll: selector => selector.includes('table-layout') ? [row] : row.line.children.filter(x => x.className === 'gm-inline-labels')};
  const sheets=[];
  const win = {windowUtils:{loadSheetUsingURIString(uri,type){sheets.push([uri,type]);},
    removeSheetUsingURIString(uri,type){assert.deepEqual(sheets.pop(),[uri,type]);}},document:doc, customElements:{whenDefined:async()=>{},get:()=>ThreadRow}, gDBView:{getMsgHdrAt:()=>({getStringProperty:()=>keywords})}, addEventListener(){},removeEventListener(){}};
  const scope = require('./localization-context.cjs').createContext({Ci:{nsIDOMWindowUtils:{USER_SHEET:1}},window:win,MailServices:{tags:{getAllTags:()=>tags}},console});
  vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../thunder-g/label-navigation.js'),'utf8')+'\n'+menuCode+'\n'+code, scope);
  return { scope, row, nativeSubject, tags, sheets, win, setKeywords(value){keywords=value;} };
}

test('existing tag keys select exact assignments; legacy labels work', () => {
  const {scope} = fixture();
  const result = scope.assignedTags({getStringProperty:()=> 'project-long project',label:2}, [{key:'project',tag:'A'}, {key:'project-longer',tag:'B'}, {key:'$label2',tag:'Legacy'}]);
  assert.equal(result.map(x=>x.tag).join(','), 'A,Legacy');
});
test('multiple chips use real names, refresh on reuse, preserve native subject, cleanly disable', async () => {
  const f = fixture();
  const original = Object.getPrototypeOf(Object.getPrototypeOf(f.row)).fillRow;
  const controller = f.scope.installInlineLabels();
  assert.equal(f.sheets.length,1);
  assert.equal(f.sheets[0][1],1,'header override must use the userChrome stylesheet origin');
  assert.match(decodeURIComponent(f.sheets[0][0]),/font-size: inherit !important/);
  await Promise.resolve();
  let chips = f.row.line.querySelector('.gm-inline-labels');
  assert.equal(chips.children.length, 2);
  assert.equal(chips.children[0].textContent, 'Project <A>');
  assert.equal(f.row.line.children[0], f.nativeSubject);
  f.row.fillRow();
  assert.equal(f.row.line.querySelector('.gm-inline-labels'),chips,'unchanged assignments preserve existing chip nodes');
  assert.equal(f.row.line.children[0],f.nativeSubject);
  f.setKeywords('institution');
  f.row.fillRow();
  assert.equal(f.row.nativeCalls, 2);
  chips = f.row.line.querySelector('.gm-inline-labels');
  assert.equal(chips.children.length, 1);
  assert.equal(chips.children[0].textContent, 'University');
  f.tags[1].tag = 'Renamed'; controller.refresh();
  assert.equal(f.row.line.querySelector('.gm-inline-labels').children[0].textContent, 'Renamed');
  const originalHeader=f.scope.window.gDBView.getMsgHdrAt;
  f.scope.window.gDBView.getMsgHdrAt=()=>null;f.row.fillRow();
  assert.equal(f.row.line.querySelector('.gm-inline-labels'),undefined,'a temporarily missing header cannot retain another message’s chips');
  f.scope.window.gDBView.getMsgHdrAt=originalHeader;f.row.fillRow();
  assert.equal(f.row.line.querySelector('.gm-inline-labels').children[0].textContent,'Renamed');
  f.setKeywords(''); f.row.fillRow();
  assert.equal(f.row.line.querySelector('.gm-inline-labels'), undefined);
  controller.close();
  assert.equal(f.sheets.length,0);
  assert.equal(f.row.fillRow, original);
});
test('chips preserve the selected background in both themes and provide readable text', () => {
  const {scope} = fixture();
  assert.equal(scope.chipColors('#ff0000').background, 'light-dark(rgb(255, 0, 0), rgb(255, 0, 0))');
  assert.equal(scope.chipColors('#ff0000').foreground, 'light-dark(rgb(0, 0, 0), rgb(0, 0, 0))');
  assert.equal(scope.chipColors('url(evil)').background, scope.chipColors('#80868b').background);
  const luminance = rgb => rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  for (const color of ['#000000','#ffffff','#ff0000','#00ff00','#0000ff','#ffff00','#ff00ff','#00ffff']) {
    const colors=scope.chipColors(color);
    const parse = value => [...value.matchAll(/rgb\(([^)]+)\)/g)].map(m=>m[1].split(',').map(Number));
    const backgrounds=parse(colors.background), foregrounds=parse(colors.foreground);
    for(let i=0;i<2;i++) {
      const values=[luminance(backgrounds[i]),luminance(foregrounds[i])].sort((a,b)=>b-a);
      assert.ok((values[0]+.05)/(values[1]+.05)>=4.5,`${color} theme ${i} text contrast`);
    }
  }
});

test('Inbox refills avoid scanning all label definitions and observe preference changes on refresh',async()=>{
  const f=fixture();let reads=0,hidden='[]',visits=0;
  const prefs={getStringPref(){reads++;return hidden}};
  for(let i=0;i<2000;i++)f.tags.push({get key(){visits++;return `unused-${i}`},tag:'Unused',color:'#00aa00'});
  f.setKeywords('institution project project unknown');
  const controller=f.scope.installInlineLabels(f.win,f.scope.MailServices,prefs);
  await Promise.resolve();
  const chips=f.row.line.querySelector('.gm-inline-labels');
  assert.deepEqual(chips.children.map(chip=>chip.textContent),['Project <A>','University'],'definition order and duplicate keys are preserved');
  const before=visits;
  for(let i=0;i<100;i++)f.row.fillRow();
  assert.equal(visits,before,'refilling rows does not walk unrelated label definitions');
  assert.equal(reads,1,'hidden-label preferences are read once per definition refresh');
  controller.refresh();
  assert.equal(f.row.line.querySelector('.gm-inline-labels'),chips,'unrelated preference notifications preserve unchanged chip nodes');
  f.tags.at(-1).color='#ff0000';controller.refresh();
  assert.equal(f.row.line.querySelector('.gm-inline-labels'),chips,'changing an unrelated label does not rebuild this row');
  hidden='["project"]';controller.refresh();
  assert.deepEqual(f.row.line.querySelector('.gm-inline-labels').children.map(chip=>chip.textContent),['University']);
  f.win.gDBView.getMsgHdrAt=()=>({label:2,getStringProperty:()=>''});
  f.tags.push({key:'$label2',tag:'Legacy',color:'#ff0000'});controller.refresh();
  assert.equal(f.row.line.querySelector('.gm-inline-labels').children[0].textContent,'Legacy');
  controller.close();
});

test('successful label writes update Inbox chips without waiting for native row fill',async()=>{
  const f=fixture(),events=new Map();
  f.win.addEventListener=(name,callback)=>events.set(name,callback);
  f.win.removeEventListener=(name,callback)=>{if(events.get(name)===callback)events.delete(name)};
  const controller=f.scope.installInlineLabels();await Promise.resolve();
  f.setKeywords('institution');
  events.get('gm-labels-written')();
  assert.equal(f.row.nativeCalls,undefined,'feedback does not require a native row rebuild');
  assert.equal(f.row.line.querySelector('.gm-inline-labels').children.length,1);
  assert.equal(f.row.line.querySelector('.gm-inline-labels').children[0].textContent,'University');
  controller.close();assert.equal(events.has('gm-labels-written'),false);
});

test('label views omit only the active chip and restore it in Inbox on reused rows', async () => {
  const f = fixture();
  const tree = {selectedRow:{dataset:{tagKey:'project'}}};
  f.win.document.getElementById = id => id === 'folderTree' ? tree : null;
  const controller = f.scope.installInlineLabels();
  await Promise.resolve();
  const chips = () => f.row.line.querySelector('.gm-inline-labels');
  assert.equal(chips().title, 'University');
  tree.selectedRow.dataset.tagKey = 'institution';
  f.row.fillRow();
  assert.equal(chips().title, 'Project <A>');
  f.setKeywords('institution');
  f.row.fillRow();
  assert.equal(chips(), undefined);
  tree.selectedRow = {dataset:{}};
  f.row.fillRow();
  assert.equal(chips().title, 'University');
  controller.close();
});

test('rows outside the inbox say what is still in the inbox, and follow archiving',async()=>{
  const f=fixture(),INBOX=0x1000,opened=[],events=new Map();let listener=null,shown=true,copies=new Set(['kept']);
  const Flags={nsIDOMWindowUtils:{USER_SHEET:1},nsMsgFolderFlags:{Inbox:INBOX},nsIMsgFolderNotificationService:{msgAdded:1,msgsDeleted:2,msgsMoveCopyCompleted:4}};
  const folder=(URI,flags,server)=>({URI,server,isSpecialFolder:flag=>Boolean(flags & flag),msgDatabase:{getMsgHdrForMessageID:id=>copies.has(id)?{}:null}});
  const server={isGMailServer:true},inbox=folder('inbox',INBOX,server),all=folder('all',0,server);server.rootFolder={getFolderWithFlags:flag=>flag===INBOX?inbox:null};
  const other=folder('elsewhere',0,{isGMailServer:false,rootFolder:server.rootFolder});
  let header={folder:all,messageId:'kept',getStringProperty:()=>'project'};
  Object.assign(f.scope,{Ci:Flags,openConversationInbox:(_,target)=>opened.push(target.URI),nativeThreadMessages:()=>f.thread});
  f.scope.MailServices.mfn={addListener(value){listener=value;},removeListener(){listener=null;}};
  f.win.addEventListener=(name,run)=>events.set(name,run);const waiting=[],later=()=>{for(const run of waiting.splice(0))run();};f.win.setTimeout=run=>waiting.push(run);f.win.clearTimeout=()=>{};
  f.win.gFolder=all;f.win.gDBView={getMsgHdrAt:()=>header};
  const controller=f.scope.installInlineLabels(f.win,f.scope.MailServices,null,()=>shown);await Promise.resolve();
  const names=()=>(f.row.line.querySelector('.gm-inline-labels')?.children || []).map(chip=>chip.textContent);
  assert.deepEqual(names(),['Inbox','Project <A>'],'before the other labels');
  assert.equal(f.row.line.querySelector('.gm-inline-labels').title,'Inbox, Project <A>');
  copies.clear();listener.msgsDeleted([{folder:inbox}]);listener.msgsDeleted([{folder:inbox}]);assert.equal(waiting.length,1);later();assert.deepEqual(names(),['Project <A>'],'archived meanwhile');
  copies.add('kept');listener.msgAdded({folder:all});assert.equal(waiting.length,0);assert.deepEqual(names(),['Project <A>'],'other folders do not matter');
  listener.msgsMoveCopyCompleted(true,[{folder:all}],inbox);later();assert.deepEqual(names(),['Inbox','Project <A>'],'moved back');
  shown=false;events.get('gm-labels-written')();assert.deepEqual(names(),['Project <A>'],'turned off');
  shown=true;f.win.gFolder=inbox;controller.refresh();assert.deepEqual(names(),['Project <A>'],'never in the inbox itself');
  f.win.gFolder=null;header={folder:other,messageId:'kept',getStringProperty:()=>''};controller.refresh();assert.deepEqual(names(),[],'elsewhere, a copy is another message');
  header={folder:inbox,getStringProperty:()=>''};controller.refresh();assert.deepEqual(names(),['Inbox']);
  // A closed conversation counts as a whole.
  header={folder:all,messageId:'archived',getStringProperty:()=>''};f.thread=[header,{folder:all,messageId:'kept'}];
  let open=true;Object.assign(f.win.gDBView,{isContainer:()=>true,isContainerOpen:()=>open});controller.refresh();assert.deepEqual(names(),[]);
  open=false;controller.refresh();assert.deepEqual(names(),['Inbox']);
  controller.close();assert.equal(listener,null);
});

test('an open Gmail label is not repeated on every row, and a search shows every label',async()=>{
  const f=fixture(),events=new Map();f.setKeywords('project');
  vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../thunder-g/unified-labels.js'),'utf8'),f.scope);
  Object.assign(f.scope,{gmailLabelColor:()=>'',testLabels:{labelsFor:()=>[{name:'Trips "one"',path:'Trips "one"'},{name:'Bills',path:'Bills'}]}});vm.runInContext('thunderGUnifiedLabels=testLabels',f.scope);
  f.win.addEventListener=(name,run)=>events.set(name,run);
  f.win.document.getElementById=id=>id==='folderTree'?{selectedRow:{dataset:{tagKey:'project'}}}:null;
  const controller=f.scope.installInlineLabels();await Promise.resolve();
  const names=()=>f.row.line.querySelector('.gm-inline-labels').children.map(chip=>chip.textContent);
  assert.deepEqual(names(),['Trips "one"','Bills']);
  f.win._gmSearchHistory={query:f.scope.gmailLabelQuery('Trips "one"')};events.get('gm-search-view')();
  assert.deepEqual(names(),['Project <A>','Bills'],'the label behind it is no longer the open one');
  f.win._gmSearchHistory.query='tickets';controller.refresh();assert.deepEqual(names(),['Project <A>','Trips "one"','Bills']);
  controller.close();
});

test('a row that stands for hidden rows shows their labels too, and never those of another message',async()=>{
  const f=fixture(),events=new Map();
  const tree={addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name)};
  f.win.document.getElementById=id=>id==='threadTree'?tree:null;
  const of=(messageKey,keywords,label=0)=>({messageKey,label,getStringProperty:()=>keywords});
  f.win.gDBView.getMsgHdrAt=()=>of(7,'project');
  const controller=f.scope.installInlineLabels();await Promise.resolve();
  const names=()=>(f.row.line.querySelector('.gm-inline-labels')?.children || []).map(chip=>chip.textContent).join();
  const changed=value=>{f.row._gmRowsInside=value;events.get('gm-rows-inside-changed')({detail:f.row});};
  assert.equal(names(),'Project <A>');
  changed({messageKey:7,rows:[{index:5,header:of(5,'project institution')}]});
  assert.equal(names(),'Project <A>,University','each label once');
  f.row.fillRow();assert.equal(names(),'Project <A>,University');
  changed({messageKey:7,rows:[{index:5,header:of(5,'')}]});assert.equal(names(),'Project <A>','a label removed from the hidden message');
  changed({messageKey:8,rows:[{index:5,header:of(5,'institution')}]});assert.equal(names(),'Project <A>','left over from another message');
  changed(null);assert.equal(names(),'Project <A>');
  controller.close();assert.equal(events.size,0);
});
