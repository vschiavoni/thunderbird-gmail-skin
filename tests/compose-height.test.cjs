'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../thunder-g/compose.js'),'utf8');
const VIEW=700,ABOVE=250,PADDING=20,CHROME=100;

// A small layout model: a conversation of VIEW pixels with ABOVE pixels of
// messages, the sticky panel, the element standing for hidden text and padding.
function fixture({inline=true}={}) {
  const observers=[];
  class ResizeObserver {constructor(fn){this.fn=fn;observers.push(this)}observe(){}disconnect(){this.closed=true}}
  const target=()=>{const events={};return {events,addEventListener(t,f){(events[t]??=[]).push(f)},removeEventListener(t,f){events[t]=events[t].filter(x=>x!==f)}}};
  const fire=(t,name,event={})=>(t.events[name] || []).forEach(f=>f(event));
  const attrs=()=>{const set=new Set();return {set,toggleAttribute(n,on){on?set.add(n):set.delete(n)}}};
  const state={inline,text:20,bridges:[],sheets:new Set(),caret:null,scroll:0,textScroll:0};
  const room={height:0,previousSibling:null,setAttribute(){},style:{set height(v){room.height=parseFloat(v)}},remove(){room.previousSibling=null;room.height=0;}};
  const max=()=>Math.max(0,ABOVE+panel.height+room.height+PADDING-VIEW);
  const host={...target(),clientHeight:VIEW,get scrollHeight(){return Math.max(VIEW,ABOVE+panel.height+room.height+PADDING)},
    get scrollTop(){return state.scroll=Math.min(state.scroll,max())},set scrollTop(v){state.scroll=Math.max(0,Math.min(max(),v))},
    getBoundingClientRect:()=>({top:0,bottom:VIEW})};
  const panelTop=()=>{const natural=ABOVE-host.scrollTop;return natural>=0?natural:Math.min(0,natural+room.height)};
  const panel={...attrs(),height:219,style:{set height(v){panel.height=parseFloat(v)}},get offsetHeight(){return panel.height},
    getBoundingClientRect:()=>({top:panelTop(),bottom:panelTop()+panel.height}),after(node){node.previousSibling=panel},parentNode:{getBoundingClientRect:()=>({bottom:room.getBoundingClientRect().bottom+PADDING})},ownerDocument:{createElement:()=>room}};
  room.getBoundingClientRect=()=>{const top=ABOVE-host.scrollTop+panel.height;return {top,bottom:top+room.height}};
  const area={get clientHeight(){return panel.height-CHROME},getBoundingClientRect:()=>({top:0})};
  const browser={clientWidth:800,get clientHeight(){return panel.height-40},getBoundingClientRect:()=>({top:panelTop()+40})};
  const view={...target(),ResizeObserver,get innerHeight(){return area.clientHeight},scrollX:0,
    get scrollMaxY(){return Math.max(0,state.text-area.clientHeight)},
    get scrollY(){return state.textScroll=Math.min(state.textScroll,view.scrollMaxY)},scrollTo(x,y){state.textScroll=Math.max(0,Math.min(view.scrollMaxY,y))},
    windowUtils:{USER_SHEET:1,loadSheetUsingURIString:u=>state.sheets.add(u),removeSheetUsingURIString:u=>state.sheets.delete(u)}};
  const content={...target(),defaultView:view,documentElement:{getBoundingClientRect:()=>({height:state.text})},scrollingElement:{get clientHeight(){return area.clientHeight}},
    getSelection:()=>state.caret===null?{rangeCount:0}:{rangeCount:1,getRangeAt:()=>({cloneRange:()=>({collapse(){},getBoundingClientRect:()=>({height:20,top:state.caret-view.scrollY,bottom:state.caret+20-view.scrollY})})})}};
  const root=attrs();
  const native={...target(),ResizeObserver,innerWidth:800,get innerHeight(){return browser.clientHeight},GetCurrentEditor:()=>({document:content}),
    document:{documentElement:root,getElementById:id=>id==='messageEditor'?area:null}};
  const focus={focusedWindow:view},win={ResizeObserver,innerHeight:800,requestAnimationFrame:f=>f()};
  const scope=vm.createContext({module:{exports:{}},console,Services:{focus},
    installIndependentScrollBridge(doc,h,ignore,keep){const b={doc,h,ignore,keep,closed:false};state.bridges.push(b);return()=>{b.closed=true}}});
  vm.runInContext(`${source}\n;this.install=installComposeAutoHeight;`,scope);
  const control=scope.install(win,panel,browser,native,host,()=>state.inline);
  return {state,panel,room,view,content,native,root,host,focus,observers,control,panelTop,
    write(text,caret=null){state.text=text;state.caret=caret;fire(content,'input')},
    scrollHost(y){host.scrollTop=y;fire(host,'scroll')},
    scrollText(y){view.scrollTo(0,y);fire(content,'scroll')},
    key(key){fire(content,'keydown',{key})}};
}

test('a reply starts small, grows with its text and leaves all scrolling to the conversation',()=>{
  const f=fixture();
  assert.equal(f.panel.height,204,'minimum text area plus the recipients and buttons');
  assert.equal(f.state.sheets.size,1,'the text never shows a scroll bar of its own');
  f.write(300);
  assert.equal(f.panel.height,401);assert.equal(f.room.height,0);assert.equal(f.root.set.has('data-gm-body-scrolls'),false);
  f.write(5000);
  assert.equal(f.panel.height,680,'the panel fits the conversation');
  assert.equal(f.room.height,4420,'the conversation gains the rest of the text');
  assert.equal(f.root.set.has('data-gm-body-scrolls'),true);
  f.write(10);
  assert.equal(f.panel.height,204);assert.equal(f.room.height,0);assert.equal(f.root.set.has('data-gm-body-scrolls'),false);
});

test('scrolling first brings the reply to the top, where it sticks while its text scrolls',()=>{
  const f=fixture();f.write(5000);
  f.scrollHost(100);assert.equal(f.panelTop(),150);assert.equal(f.view.scrollY,0);
  f.scrollHost(250);assert.equal(f.panelTop(),0);assert.equal(f.view.scrollY,0);
  f.scrollHost(1250);assert.equal(f.panelTop(),0);assert.equal(f.view.scrollY,1000);
  f.scrollHost(1e6);assert.equal(f.panelTop(),0,'recipients still visible at the end');assert.equal(f.view.scrollY,f.view.scrollMaxY);
  f.scrollHost(0);assert.equal(f.panelTop(),250);assert.equal(f.view.scrollY,0);
});

test('the conversation follows text scrolled by the editor',()=>{
  const f=fixture();f.write(5000);
  f.scrollText(800);assert.equal(f.host.scrollTop,1050);assert.equal(f.panelTop(),0);assert.equal(f.view.scrollY,800);
  f.scrollText(300);assert.equal(f.host.scrollTop,550);assert.equal(f.view.scrollY,300);
});

test('writing brings a caret below the visible conversation into view',()=>{
  const f=fixture();f.write(560);f.scrollHost(0);
  f.write(561,540);
  const caret=f.panelTop()+40+540+20-f.view.scrollY;
  assert.ok(caret<=VIEW,`caret at ${caret}`);
});

test('growth without focus does not move the conversation',()=>{
  const f=fixture();f.focus.focusedWindow={};
  f.write(5000,4900);assert.equal(f.host.scrollTop,0);
});

test('a floating reply keeps its size and its own scroll bar',()=>{
  const f=fixture();f.write(5000);f.state.inline=false;f.control.update();
  assert.equal(f.state.sheets.size,0);assert.equal(f.room.previousSibling,null);assert.equal(f.room.height,0);
  f.panel.height=500;f.write(6000);assert.equal(f.panel.height,500);
  assert.equal(f.state.bridges[0].keep({}),true);assert.equal(f.state.bridges[1].keep({}),true);
  f.scrollText(700);f.state.inline=true;f.control.update();
  assert.equal(f.state.sheets.size,1);assert.equal(f.view.scrollY,700,'returning keeps the place in the text');
});

test('the wheel over an inline reply moves the conversation, except in menus',()=>{
  const [text,header]=fixture().state.bridges;
  assert.equal(text.keep({}),false);assert.equal(header.ignore,true);
  assert.equal(header.keep({target:{closest:()=>null}}),false);assert.equal(header.keep({target:{closest:()=>({})}}),true);
});

test('closing the reply removes every observer, listener and helper element',()=>{
  const f=fixture();f.write(5000);assert.equal(f.panel.set.has('data-gm-focused'),true);
  f.control.close();
  assert.ok(f.observers.every(o=>o.closed));assert.ok(f.state.bridges.every(b=>b.closed));assert.equal(f.room.previousSibling,null);
  for(const events of [f.host.events,f.content.events,f.view.events,f.native.events])for(const list of Object.values(events))assert.equal(list.length,0);
  const height=f.panel.height;f.state.text=900;f.control.update();assert.equal(f.panel.height,height);
});
