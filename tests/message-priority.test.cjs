const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const scope=require('./localization-context.cjs').createContext({});
for(const file of ['message-priority.js','inbox.js','compose-options.js'])
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/'+file),'utf8'),scope);

// A small DOM with only what the priority code touches.
class Node {
  constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.dataset={};this.style={};this.events={};this.className='';this.parent=null;}
  append(...nodes){for(const node of nodes){node.remove();node.parent=this;this.children.push(node);}}
  after(node){node.remove();node.parent=this.parent;this.parent.children.splice(this.parent.children.indexOf(this)+1,0,node);}
  remove(){if(!this.parent)return;this.parent.children=this.parent.children.filter(child=>child!==this);this.parent=null;}
  get previousSibling(){return this.parent?.children[this.parent.children.indexOf(this)-1] ?? null;}
  setAttribute(name,value){this.attributes[name]=String(value);}
  getAttribute(name){return this.attributes[name] ?? null;}
  removeAttribute(name){delete this.attributes[name];}
  toggleAttribute(name,on){if(on)this.attributes[name]='';else delete this.attributes[name];}
  addEventListener(name,handler){(this.events[name] ||= []).push(handler);}
  removeEventListener(name,handler){this.events[name]=(this.events[name] || []).filter(item=>item!==handler);}
  emit(name,event={}){for(const handler of this.events[name] || [])handler(event);}
  querySelector(selector){for(const child of this.children){if(child.className===selector.slice(1))return child;const found=child.querySelector(selector);if(found)return found;}return null;}
}
function makeDocument(ids={}) {
  const create=tag=>new Node(tag);
  return {createElement:create,createElementNS:(_,tag)=>create(tag),createXULElement:create,documentElement:create('html'),getElementById:id=>ids[id] ?? null};
}

test('only high and highest count as a high priority',()=>{
  // nsMsgPriority: not set, none, lowest, low, normal, high, highest.
  assert.deepEqual([0,1,2,3,4,5,6].map(priority=>scope.isHighPriority({priority})),[false,false,false,false,false,true,true]);
  assert.equal(scope.isHighPriority({}),false);
  assert.equal(scope.isHighPriority(null),false);
});

test('a list row gets one marker in the star column and loses it when recycled',()=>{
  const win={document:makeDocument()},row=new Node('tr'),cell=new Node('td');cell.className='flaggedcol-column';row.append(cell);
  scope.renderRowPriority(win,row,true);scope.renderRowPriority(win,row,true);
  assert.equal(cell.children.length,1,'repeated updates reuse the marker');
  assert.equal(cell.children[0].className,'gm-priority-mark');
  assert.equal(cell.children[0].title,'High priority');
  assert.equal(cell.children[0].getAttribute('aria-label'),'High priority');
  assert.equal(row.dataset.gmHighPriority,'true');
  scope.renderRowPriority(win,row,false);
  assert.equal(cell.children.length,0);assert.equal('gmHighPriority' in row.dataset,false);
  const indicator=new Node('span');indicator.className='gm-personal-indicator';indicator.title='Sent only to me';cell.append(indicator);
  scope.renderRowPriority(win,row,true);
  assert.equal(cell.children[1].title,'High priority · Sent only to me');
  const hidden=new Node('tr');scope.renderRowPriority(win,hidden,true);
  assert.equal('gmHighPriority' in hidden.dataset,false,'no room is made without the star column');
});

test('the message title follows the priority of the message on screen',()=>{
  const header=new Node('div'),subject=new Node('div');header.append(subject);
  const win=new Node('window');win.document=makeDocument({expandedsubjectBox:subject});win.gMessage={priority:6};
  const controller=scope.installMessagePriority(win),mark=header.children[1];
  assert.equal(mark.title,'High priority');
  win.emit('MsgLoaded');assert.equal(header.children[1],mark,'an unchanged marker is kept');
  win.gMessage={priority:4};win.emit('MsgLoaded');assert.equal(header.children.length,1);
  win.gMessage={priority:5};win.emit('MsgLoaded');assert.equal(header.children.length,2);
  controller.close();assert.equal(header.children.length,1);
  win.emit('MsgLoaded');assert.equal(header.children.length,1);
});

test('a conversation summary shows the marker, several selected conversations do not',()=>{
  const heading=new Node('h1'),title=new Node('span');heading.append(title);
  const folder={URI:'imap://test/INBOX'};let selected=[{folder,threadId:4,priority:1},{folder,threadId:4,priority:5}];
  const list={gDBView:{getSelectedMsgHdrs:()=>selected}};
  const win={document:makeDocument({summaryTitle:title}),browsingContext:{embedderElement:{ownerDocument:{defaultView:list}}}};
  const controller=scope.installSummaryPriority(win);
  controller.refresh();assert.equal(heading.children.length,2);
  selected=[...selected,{folder,threadId:9,priority:5}];controller.refresh();assert.equal(heading.children.length,1);
  selected=[{folder,threadId:9,priority:5}];controller.refresh();assert.equal(heading.children.length,2);
  list.gDBView=null;controller.refresh();assert.equal(heading.children.length,1,'a closed list is not an error');
});

function composer(priority='') {
  const toolbar=new Node('toolbar'),doc=makeDocument({composeToolbar2:toolbar});
  const native={document:doc,gMsgCompose:{compFields:{priority}},gContentChanged:false};
  const controller=scope.installComposeOptions(native),popup=doc.documentElement.children[0].children[0];
  popup.openPopup=()=>{popup.state='open';popup.emit('popupshowing');};
  popup.hidePopup=()=>{popup.state='closed';popup.emit('popuphidden');};
  return {native,controller,toolbar,doc,popup,button:toolbar.children[0],item:popup.children[0]};
}
test('the composer menu switches the native priority between normal and high',()=>{
  const {native,button,item,popup}=composer();
  button.emit('click',{detail:1});
  assert.equal(button.getAttribute('aria-expanded'),'true');
  assert.equal(item.getAttribute('label'),'High priority');
  assert.equal(item.getAttribute('checked'),null,'a new message starts at normal');
  assert.equal(native.gContentChanged,false,'opening the menu changes nothing');
  item.emit('command');
  assert.equal(native.gMsgCompose.compFields.priority,'High');
  assert.equal(native.gContentChanged,true,'the draft needs saving');
  popup.hidePopup();assert.equal(button.getAttribute('aria-expanded'),'false');
  popup.openPopup();assert.equal(item.getAttribute('checked'),'true');
  item.emit('command');assert.equal(native.gMsgCompose.compFields.priority,'');
});
test('a reopened draft shows its priority, and sending blocks the command',()=>{
  const {native,controller,toolbar,doc,popup,item}=composer('Highest');
  popup.openPopup();assert.equal(item.getAttribute('checked'),'true');
  native.gSendOperationInProgress=true;popup.openPopup();assert.notEqual(item.getAttribute('disabled'),null);
  native.gSendOperationInProgress=false;popup.openPopup();assert.equal(item.getAttribute('disabled'),null);
  controller.close();assert.equal(toolbar.children.length,0);assert.equal(doc.documentElement.children.length,0);
});
test('pressing the button while the menu is open closes it',()=>{
  const {button,popup}=composer();
  button.emit('click',{detail:1});assert.equal(popup.state,'open');
  button.emit('mousedown');button.emit('click',{detail:1});assert.equal(popup.state,'closed');
});
