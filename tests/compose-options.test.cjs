const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const formats={Auto:0,PlainText:1,HTML:2,Both:3,Unset:4};
function load(){
  const scope=require('./localization-context.cjs').createContext({console});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/compose-options.js'),'utf8'),scope);return scope;
}
function composer({composeHTML=true,deliveryFormat=0}={}){
  const sheets=new Set(),listeners=new Map(),attributes=new Set(),calls=[];
  const range={selectNodeContents(){},setEndBefore(){},intersectsNode:()=>true};
  const doc={body:{children:[],querySelectorAll:()=>[]},createRange:()=>range,getSelection:()=>({rangeCount:0}),
    addEventListener:(name,handler)=>listeners.set(name,handler),removeEventListener:name=>listeners.delete(name),
    defaultView:{windowUtils:{USER_SHEET:1,loadSheetUsingURIString:uri=>sheets.add(uri),removeSheetUsingURIString:uri=>sheets.delete(uri)}}};
  const editor={document:doc,beginTransaction:()=>calls.push('begin'),endTransaction:()=>calls.push('end'),insertText:text=>calls.push(text)};
  const native={gContentChanged:false,gMsgCompose:{composeHTML,compFields:{deliveryFormat}},GetCurrentEditor:()=>editor,setTimeout:run=>run(),
    document:{documentElement:{toggleAttribute:(name,on)=>on?attributes.add(name):attributes.delete(name)}}};
  return {native,doc,sheets,listeners,attributes,calls,get format(){return native.gMsgCompose.compFields.deliveryFormat;}};
}

test('plain text mode uses the native delivery format and restores the previous one',()=>{
  const scope=load();
  for(const before of [formats.Auto,formats.HTML,formats.Both]){
    const c=composer({deliveryFormat:before}),mode=scope.installPlainTextMode(c.native,formats);
    assert.equal(mode.active,false);assert.equal(c.sheets.size,0);
    mode.set(true);assert.equal(c.format,formats.PlainText);assert.ok(c.native.gContentChanged,'the draft must be saved with the new format');
    assert.ok(c.attributes.has('data-gm-plain-text'));assert.equal(c.sheets.size,1);assert.deepEqual(c.calls,['begin','end']);
    mode.set(false);assert.equal(c.format,before);assert.equal(c.sheets.size,0);assert.equal(c.listeners.size,0);
  }
});

test('plain text mode follows the default format and is not offered in plain text composers',()=>{
  const scope=load(),c=composer({deliveryFormat:formats.PlainText}),mode=scope.installPlainTextMode(c.native,formats);
  assert.equal(mode.active,true);assert.equal(c.native.gContentChanged,false,'opening must not mark the message as changed');
  mode.set(false);assert.equal(c.format,formats.Auto);
  const plain=composer({composeHTML:false}),none=scope.installPlainTextMode(plain.native,formats);
  assert.equal(none.available,false);none.set(true);assert.equal(plain.format,formats.Auto);assert.equal(plain.listeners.size,0);
});

test('plain text mode blocks styles, pastes text only and ends when the conversion is undone',()=>{
  const scope=load(),c=composer(),mode=scope.installPlainTextMode(c.native,formats);mode.set(true);c.calls.length=0;
  const send=(inputType,types)=>{
    const event={inputType,prevented:false,preventDefault(){this.prevented=true;},getTargetRanges:()=>[],
      dataTransfer:types && {types,getData:()=>'one\r\ntwo'}};
    c.listeners.get('beforeinput')(event);return event.prevented;
  };
  for(const type of ['formatBold','formatFontColor','insertOrderedList','insertLink'])assert.equal(send(type),true,type);
  for(const type of ['insertText','deleteContentBackward','formatRemove','insertParagraph'])assert.equal(send(type),false,type);
  assert.equal(send('insertFromPaste',['text/plain']),false);assert.deepEqual(c.calls,[]);
  assert.equal(send('insertFromPaste',['text/html','text/plain']),true);assert.deepEqual(c.calls,['one\ntwo']);
  c.listeners.get('input')({inputType:'historyUndo'});assert.equal(mode.active,true,'undoing plain typing keeps the mode');
  c.doc.body.querySelectorAll=()=>[{}];c.listeners.get('input')({inputType:'historyUndo'});
  assert.equal(mode.active,false);assert.equal(c.format,formats.Auto);
});

test('printing targets the message frame and its title never reaches the message',()=>{
  const scope=load(),handlers=new Map();let title=null,printed=null;
  const doc={querySelector:()=>title,get title(){return '';},set title(value){title={value,remove(){title=null;}};}};
  const editor={contentDocument:doc,browsingContext:{}};
  const native={document:{getElementById:id=>id==='messageEditor'?editor:{value:' Plan '}},addEventListener:(name,handler)=>handlers.set(name,handler)};
  scope.printEmbeddedMessage(native,{startPrintWindow:(context,options)=>{printed={context,options};}});
  assert.equal(printed.context,editor.browsingContext);assert.equal(printed.options.printFrameOnly,true);assert.equal(title.value,'Plan');
  handlers.get('compose-send-message')();assert.equal(title,null);
});
