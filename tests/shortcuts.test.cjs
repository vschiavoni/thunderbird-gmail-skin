const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function scope(){const s=vm.createContext({});vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/shortcuts.js'),'utf8'),s);return s}
function event(key,extra={}){return {key,target:{closest:()=>null},preventDefault(){this.prevented=true},stopImmediatePropagation(){this.stopped=true},...extra}}
test('Gmail mail shortcuts are opt-in, respect typing/IME and route only supported keys',()=>{
 const s=scope(),actions=[],router=s.createGmailShortcutRouter(action=>{actions.push(action);return true});
 router.handle(event('e'));assert.equal(actions.length,0);s.gmailShortcutsEnabled=true;
 for(const [key,action] of [['r','reply'],['A','reply-all-window'],['F','forward-window'],['e','archive'],['#','delete'],['j','next'],['k','previous'],['x','toggle-selection'],['/','search'],['I','read'],['U','unread'],['l','labels'],['?','help'],['n','message-next'],[';', 'expand-all']]){const e=event(key);assert.equal(router.handle(e),true);assert.equal(actions.at(-1),action);assert.ok(e.prevented&&e.stopped)}
 const count=actions.length;
 for(const extra of [{repeat:true},{isComposing:true},{ctrlKey:true},{metaKey:true},{altKey:true},{defaultPrevented:true},{target:{isContentEditable:true}},{target:{ownerDocument:{designMode:'on'}}},{target:{closest:()=>({})}},{target:{ownerDocument:{documentURI:'chrome://messenger/content/messengercompose/messengercompose.xhtml'}}}])assert.equal(router.handle(event('e',extra)),false);
 assert.equal(actions.length,count);assert.equal(router.handle(event('q')),false);
});
test('two-key shortcuts expire, reset on typing and disabling, and preserve unhandled actions',()=>{
 const s=scope();s.gmailShortcutsEnabled=true;let time=0;const actions=[],router=s.createGmailShortcutRouter(action=>{actions.push(action);return action!=='undo'},()=>time);
 router.handle(event('g'));router.handle(event('i'));assert.equal(actions.at(-1),'folder-inbox');
 router.handle(event('*'));router.handle(event('u'));assert.equal(actions.at(-1),'select-unread');
 router.handle(event('g'));time=1001;router.handle(event('i'));assert.equal(actions.length,2);
 router.handle(event('*'));router.handle(event('a',{target:{isContentEditable:true}}));router.handle(event('r'));assert.equal(actions.at(-1),'reply');
 router.handle(event('g'));s.gmailShortcutsEnabled=false;router.handle(event('t'));s.gmailShortcutsEnabled=true;router.handle(event('d'));assert.notEqual(actions.at(-1),'folder-drafts');
 const e=event('z');assert.equal(router.handle(e),false);assert.equal(e.prevented,undefined);
});
function composer(platform='MacIntel'){
 const s=scope();s.gmailShortcutsEnabled=true;const commands=[],states=[],events=new Map(),bodyEvents=new Map(),focused=[],clicked=[];
 const body={addEventListener:(k,f)=>bodyEvents.set(k,f),removeEventListener:k=>bodyEvents.delete(k)};
 const native={navigator:{platform},gMsgCompose:{},document:{commandDispatcher:{getControllerForCommand:()=>({isCommandEnabled:()=>true})},getElementById:id=>id==='messageEditor'?{contentDocument:body}:{focus(){focused.push(id)},click(){clicked.push(id)}},addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k)},addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k),goDoCommand:cmd=>commands.push(cmd),doStatefulCommand:(...args)=>states.push(args)};
 const controller=s.installGmailComposeShortcuts(native);
 return {s,native,commands,states,events,bodyEvents,focused,clicked,controller,key:e=>bodyEvents.get('keydown')(e)};
}
test('Cmd+Enter uses the native send button once, with readiness, repeat and platform guards',()=>{
 const f=composer();f.key(event('Enter',{metaKey:true}));assert.deepEqual(f.commands,['cmd_sendButton']);
 for(const extra of [{metaKey:true,repeat:true},{metaKey:true,isComposing:true},{ctrlKey:true},{metaKey:true,shiftKey:true},{metaKey:true,altKey:true}])f.key(event('Enter',extra));assert.equal(f.commands.length,1);
 f.native.gSendOperationInProgress=true;const busy=event('Enter',{metaKey:true});f.key(busy);assert.ok(busy.prevented);assert.equal(f.commands.length,1);f.native.gSendOperationInProgress=false;
 f.s.gmailShortcutsEnabled=false;const off=event('Enter',{metaKey:true});f.key(off);assert.equal(off.prevented,undefined);
 f.controller.close();assert.equal(f.bodyEvents.size,0);assert.equal(f.events.size,0);
 const pc=composer('Win32');pc.key(event('Enter',{ctrlKey:true}));assert.deepEqual(pc.commands,['cmd_sendButton']);pc.controller.close();
});
test('compose mappings use native formatting, Cc/Bcc controls and identity focus',()=>{
 const f=composer();
 f.key(event('&',{code:'Digit7',metaKey:true,shiftKey:true}));f.key(event('*',{code:'Digit8',metaKey:true,shiftKey:true}));assert.deepEqual(f.commands,['cmd_ol','cmd_ul']);
 f.key(event('e',{metaKey:true,shiftKey:true}));assert.deepEqual(f.states,[['cmd_align','center']]);
 f.key(event('c',{metaKey:true,shiftKey:true}));f.key(event('b',{metaKey:true,shiftKey:true}));f.key(event('f',{metaKey:true,shiftKey:true}));
 assert.deepEqual(f.clicked,['addr_ccShowAddressRowButton','addr_bccShowAddressRowButton']);assert.deepEqual(f.focused,['ccAddrInput','bccAddrInput','msgIdentity']);
 f.native.document.commandDispatcher.getControllerForCommand=()=>({isCommandEnabled:()=>false});const e=event('Enter',{metaKey:true});f.key(e);assert.ok(e.prevented);assert.equal(f.commands.length,2);f.controller.close();
});

test('shortcut help traps mail keys and Escape while leaving scrolling available',()=>{
 const s=scope();let hidden=0,resets=0;const panel={state:'open',hidePopup(){hidden++}},router={reset(){resets++}};
 for(const key of [...['c','r','a','f','e','#','!','s','I','U','u','j','k','o','Enter','l','v','b','?'],'g','*',...Array.from({length:10},(_,i)=>String(i))]){
  const e=event(key);assert.equal(s.handleGmailShortcutHelpKey(e,panel,router),true);assert.ok(e.prevented&&e.stopped);
 }
 for(const key of ['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' ']){
  const e=event(key);assert.equal(s.handleGmailShortcutHelpKey(e,panel,router),true);assert.equal(e.prevented,undefined);assert.ok(e.stopped);
 }
 const esc=event('Escape');assert.equal(s.handleGmailShortcutHelpKey(esc,panel,router),true);assert.equal(hidden,1);assert.ok(esc.prevented&&esc.stopped);assert.ok(resets>0);
 panel.state='closed';const after=event('o');assert.equal(s.handleGmailShortcutHelpKey(after,panel,router),false);assert.equal(after.stopped,undefined);
});

test('HTML shortcut overlay consumes Escape and releases routing after close',()=>{
 const s=scope(),panel={open:true,hidePopup(){this.open=false}},e=event('Escape');
 assert.equal(s.handleGmailShortcutHelpKey(e,panel),true);assert.equal(panel.open,false);assert.ok(e.prevented&&e.stopped);
 assert.equal(s.handleGmailShortcutHelpKey(event('o'),panel),false);
});


test('search shortcut focuses Thunderbird 161 shadow input and retains legacy fallback',()=>{
 const s=scope();let focused=0,legacy=0,fallback=0;
 const input={focus(){focused++}};
 const main={document:{querySelector:selector=>selector==='global-search-bar'?{shadowRoot:{querySelector:()=>input}}:null,getElementById(){return null}}};
 assert.equal(s.focusGmailSearch({top:main}),true);assert.equal(focused,1);
 main.document.querySelector=()=>null;main.document.getElementById=()=>({focus(){legacy++}});
 assert.equal(s.focusGmailSearch({top:main}),true);assert.equal(legacy,1);
 main.document.getElementById=()=>null;main.goDoCommand=name=>{assert.equal(name,'cmd_searchAllMessages');fallback++};
 assert.equal(s.focusGmailSearch({top:main}),true);assert.equal(fallback,1);
});


test('recipient Delete and Backspace are handled before outer mail commands even with Gmail shortcuts off',()=>{
 const f=composer();f.s.gmailShortcutsEnabled=false;
 const handled=[],recipients={handleKeyPress(pill,e){handled.push([pill,e.key,e.repeat]);}};
 const pill={isEditing:false,hasAttribute:()=>false,closest:selector=>selector==='mail-address-pill'?pill:recipients};
 for(const key of ['Delete','Backspace']){
  const e=event(key,{target:pill});f.events.get('keydown')(e);
  assert.ok(e.prevented && e.stopped);assert.equal(handled.at(-1)[1],key);
 }
 const shadow=event('Delete',{target:{},composedPath:()=>[pill]});f.events.get('keydown')(shadow);assert.ok(shadow.prevented);
 const count=handled.length;
 for(const extra of [{ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true},{isComposing:true},{defaultPrevented:true}]){
  f.events.get('keydown')(event('Delete',{target:pill,...extra}));
 }
 pill.isEditing=true;const editing=event('Delete',{target:pill});f.events.get('keydown')(editing);assert.equal(editing.prevented,undefined);
 pill.isEditing=false;pill.hasAttribute=()=>true;f.events.get('keydown')(event('Delete',{target:pill}));
 const body=event('Delete');f.key(body);assert.equal(body.prevented,undefined);
 assert.equal(handled.length,count);assert.deepEqual(f.commands,[]);
 f.controller.close();assert.equal(f.events.size,0);
});

test('recipient undo restores adjacent Cc addresses in order and leaves body undo native',()=>{
 const f=composer();f.s.gmailShortcutsEnabled=false;let changed=0,labels=0,focused=null;
 f.native.onRecipientsChanged=()=>changed++;
 f.native.updateAriaLabelsAndTooltipsOfAllAddressRows=()=>labels++;
 const row={isConnected:true,children:[],insertBefore(pill,next){const index=this.children.indexOf(next);this.children.splice(index<0?this.children.length:index,0,pill);pill.parentNode=this;}};
 const area={getAllSelectedPills:()=>row.children.filter(p=>p.selected),deselectAllPills(){for(const p of row.children)p.selected=false;},handleKeyPress(){for(const p of this.getAllSelectedPills()){row.children.splice(row.children.indexOf(p),1);p.parentNode=null;}changed++;}};
 function pill(name){const p={name,selected:true,isEditing:false,parentNode:row,hasAttribute:()=>false,closest:s=>s==='mail-address-pill'?p:area,toggleAttribute(n,v){this.selected=v;},focus(){focused=this;},get isConnected(){return !!this.parentNode;},get nextSibling(){return row.children[row.children.indexOf(this)+1] || null;}};return p;}
 const a=pill('a'),b=pill('b'),c=pill('c');c.selected=false;row.children=[a,b,c];
 const key=e=>f.events.get('keydown')(e);
 key(event('Delete',{target:a}));assert.deepEqual(row.children.map(p=>p.name),['c']);
 const bodyUndo=event('z',{metaKey:true});f.key(bodyUndo);assert.equal(bodyUndo.prevented,undefined);
 const input={closest:()=>area},undo=event('z',{metaKey:true,target:input});key(undo);
 assert.ok(undo.prevented&&undo.stopped);assert.deepEqual(row.children.map(p=>p.name),['a','b','c']);
 assert.equal(focused,a);assert.equal(changed,2);assert.equal(labels,1);assert.equal(c.selected,false);
 const again=event('z',{metaKey:true,target:input});key(again);assert.equal(again.prevented,undefined,'undo is consumed exactly once');
 key(event('Backspace',{target:a}));f.bodyEvents.get('input')({});
 const afterTyping=event('z',{metaKey:true,target:input});key(afterTyping);assert.equal(afterTyping.prevented,undefined,'later typing takes precedence over recipient undo');
 f.controller.close();assert.equal(f.events.size,0);assert.equal(f.bodyEvents.size,0);
});

test('the chip remove button drops only its recipient, keeps the cursor in the row and can be undone',()=>{
 const f=composer();let focused=null;
 const row={isConnected:true,children:[],insertBefore(pill,next){const index=this.children.indexOf(next);this.children.splice(index<0?this.children.length:index,0,pill);pill.parentNode=this;}};
 const area={getAllSelectedPills:()=>row.children.filter(p=>p.selected),deselectAllPills(){for(const p of row.children)p.selected=false;},removeSelectedPills(){for(const p of this.getAllSelectedPills()){row.children.splice(row.children.indexOf(p),1);p.parentNode=null;}}};
 const input={closest:()=>area,focus(){focused=this;}};
 const pill=name=>({name,selected:false,parentNode:row,rowInput:input,closest:()=>area,toggleAttribute(n,v){this.selected=v;},focus(){focused=this;},get isConnected(){return !!this.parentNode;},get nextSibling(){return row.children[row.children.indexOf(this)+1] || null;}});
 const a=pill('a'),b=pill('b'),c=pill('c');a.selected=true;row.children=[a,b,c];
 f.controller.removeRecipient(b);
 assert.deepEqual(row.children.map(p=>p.name),['a','c'],'a selected neighbour must survive');assert.equal(focused,input);
 f.events.get('keydown')(event('z',{metaKey:true,target:input}));
 assert.deepEqual(row.children.map(p=>p.name),['a','b','c']);
});
