const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const en=JSON.parse(fs.readFileSync(path.join(__dirname,'../thunder-g/_locales/en/messages.json'),'utf8'));
const it=JSON.parse(fs.readFileSync(path.join(__dirname,'../thunder-g/_locales/it/messages.json'),'utf8'));
class Node {
  constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.events={};this.className='';this.classes=new Set();this.classList={contains:name=>this.classes.has(name)};}
  setAttribute(key,value){this.attributes[key]=String(value);}
  getAttribute(key){return this.attributes[key] ?? null;}
  hasAttribute(key){return key in this.attributes;}
  append(...nodes){this.children.push(...nodes);}
  prepend(...nodes){this.children.unshift(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  getContext(){return {drawImage:(...values)=>{this.drawn=values;}};}
  addEventListener(type,handler){this.events[type]=handler;}
  querySelector(selector){
    for(const child of this.children){if(child.className.split(' ').includes(selector.slice(1)))return child;const found=child.querySelector(selector);if(found)return found;}
    return null;
  }
}
function pill(name,email){
  const node=new Node('mail-address-pill'),label=new Node('label');label.className='pill-label';node.append(label);
  return Object.assign(node,{displayName:name,emailAddress:email,fullAddress:name?`${name} <${email}>`:email});
}
function setup(pills,hooks={}){
  const scope=require('./localization-context.cjs').createContext({THUNDER_G_CATALOGS:{en,it}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/recipient-chips.js'),'utf8'),scope);
  const area={querySelectorAll:()=>pills};let update,stopped=false;
  const flags=new Set(),listeners=new Map();
  const native={addEventListener:(type,handler)=>listeners.set(type,handler),removeEventListener:(type,handler)=>{if(listeners.get(type)===handler)listeners.delete(type);},
    document:{documentElement:{toggleAttribute:(name,on)=>on?flags.add(name):flags.delete(name)},getElementById:id=>id==='recipientsContainer'?area:null,createElementNS:(_,tag)=>new Node(tag)},
    MutationObserver:class{constructor(callback){update=callback;}observe(){}disconnect(){stopped=true;}}};
  const chips=scope.installRecipientChips(native,hooks);
  return {chips,flags,listeners,update:()=>update(),get stopped(){return stopped;}};
}
const press=(extra={})=>({button:0,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra});

test('chips show the contact name or bare address and reveal the full address on hover',()=>{
  const named=pill('Alice Carter','alice@example.com'),bare=pill('','team@example.org');setup([named,bare]);
  assert.equal(named.querySelector('.pill-label').getAttribute('value'),'Alice Carter');
  assert.equal(named.getAttribute('tooltiptext'),'Alice Carter <alice@example.com>');
  assert.equal(bare.querySelector('.pill-label').getAttribute('value'),'team@example.org');
  assert.equal(named.querySelector('.gm-pill-remove').getAttribute('aria-label'),'Remove Alice Carter <alice@example.com>');
});

test('later changes refresh a chip without duplicating its controls',()=>{
  const list=[pill('Alice Carter','alice@example.com')];let changes=0;const f=setup(list,{changed:()=>changes++});
  Object.assign(list[0],{displayName:'',emailAddress:'new@example.com',fullAddress:'new@example.com'});list.push(pill('Bob Miller','bob@example.net'));f.update();
  assert.equal(list[0].children.length,3);assert.equal(list[0].querySelector('.pill-label').getAttribute('value'),'new@example.com');
  assert.ok(list[1].querySelector('.gm-pill-remove'));assert.equal(changes,2);
  f.chips.close();assert.equal(f.stopped,true);
});

test('Thunderbird warnings about an address keep their own tooltip',()=>{
  const invalid=pill('','not-an-address');invalid.classes.add('invalid-address');invalid.setAttribute('tooltiptext','Not a valid address');setup([invalid]);
  assert.equal(invalid.getAttribute('tooltiptext'),'Not a valid address');
});

test('the remove button does not select the chip and is inert while sending',()=>{
  const removed=[],target=pill('Alice Carter','alice@example.com');setup([target],{remove:item=>removed.push(item)});
  const button=target.querySelector('.gm-pill-remove'),down=press(),click=press();
  button.events.mousedown(down);assert.ok(down.prevented && down.stopped);
  button.events.click(click);assert.ok(click.stopped);assert.deepEqual(removed,[target]);
  target.setAttribute('disabled','true');button.events.click(press());assert.equal(removed.length,1);
});

test('chips draw an available picture, look it up once per address and otherwise keep the generic avatar',()=>{
  const target=pill('Alice Carter','alice@example.com'),lookups=[],images=[];let source=null,refresh,watching=true;
  const imageDocument={createElementNS(_,tag){const image=new Node(tag);image.naturalWidth=200;image.naturalHeight=100;images.push(image);return image;}};
  const f=setup([target],{imageDocument,picture:address=>{lookups.push(address);return source;},watchPictures:callback=>{refresh=callback;return ()=>{watching=false;};}});
  const shown=()=>target.querySelector('.gm-pill-avatar').children[0];
  assert.equal(shown().tag,'svg');f.update();assert.deepEqual(lookups,['alice@example.com'],'unrelated changes must not repeat the lookup');
  source='data:image/svg+xml;base64,AA==';refresh();
  assert.equal(shown().tag,'svg','the generic avatar stays until the picture has loaded');assert.match(decodeURIComponent(images[0].getAttribute('src')),/width="72" height="72"><image href="data:image\/svg\+xml;base64,AA=="/);
  images[0].events.load();assert.equal(shown().tag,'canvas');
  assert.deepEqual(shown().drawn.slice(1),[-36,0,144,72],'wide pictures are cropped to the center');
  const canvas=shown();refresh();assert.equal(shown(),canvas,'an unchanged picture must not flicker');
  source='file:///photo.png';refresh();assert.equal(images[1].getAttribute('src'),source,'photos load directly');source=null;refresh();images[1].events.load();assert.equal(shown().tag,'svg','a late picture must not replace a newer state');
  f.chips.close();assert.equal(watching,false);
});

test('chips follow the native picture setting, also when it changes while writing',()=>{
  const target=pill('Alice Carter','alice@example.com'),lookups=[],images=[];let enabled=false;
  const imageDocument={createElementNS:(_,tag)=>{const image=new Node(tag);images.push(image);return image;}};
  const f=setup([target],{imageDocument,picturesEnabled:()=>enabled,picture:address=>{lookups.push(address);return 'file:///photo.png';}});
  assert.ok(f.flags.has('data-gm-no-pictures'));assert.deepEqual(lookups,[],'no address book lookup while pictures are off');assert.equal(images.length,0);
  enabled=true;f.listeners.get('focus')();
  assert.equal(f.flags.size,0);assert.deepEqual(lookups,['alice@example.com']);assert.equal(images.length,1);
  f.listeners.get('focus')();assert.equal(lookups.length,1,'an unchanged setting costs nothing');
  enabled=false;f.listeners.get('focus')();images[0].naturalWidth=images[0].naturalHeight=72;images[0].events.load();
  assert.ok(f.flags.has('data-gm-no-pictures'));assert.equal(target.querySelector('.gm-pill-avatar').children[0].tag,'svg','a late picture must not appear');
  f.chips.close();assert.equal(f.listeners.size,0);
});

test('the native picture setting is read like Thunderbird reads it',()=>{
  const scope=require('./localization-context.cjs').createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/independent-reader.js'),'utf8'),scope);
  const store=value=>({hasValue:(url,id,key)=>url==='chrome://messenger/content/messenger.xhtml' && id==='messageHeader' && key==='layout' && value!==null,getValue:()=>value});
  for(const [value,expected] of [[null,true],['{}',true],['{"showAvatar":true}',true],['{"showAvatar":false}',false],['{"hideLabels":true}',false],['broken',true]])
    assert.equal(scope.contactPicturesEnabled(store(value)),expected,String(value));
  for(const [value,expected] of [[null,false],['{}',false],['{"showAvatar":true}',false],['{"showAvatar":true,"showBigAvatar":true}',true],['{"showAvatar":false,"showBigAvatar":true}',false],['broken',false]])
    assert.equal(scope.contactPictureSettings(store(value)).large,expected,'large '+value);
});

test('recipient pictures reuse verified logos only while BIMI is on, after contact photos',()=>{
  const photos={'photo@brand.example':'file:///photo.png'};let refreshed=0;
  const scope=require('./localization-context.cjs').createContext({independentBimiEnabled:true,independentBimiListeners:new Set(),
    MailServices:{ab:{cardForEmailAddress:address=>photos[address]?{photoURL:photos[address]}:null}}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/independent-reader.js'),'utf8'),scope);
  const close=scope.watchRecipientPictures(()=>refreshed++);
  assert.equal(scope.recipientPicture('news@brand.example'),null);
  scope.rememberSenderLogo('brand.example','logo');assert.equal(refreshed,1);
  assert.equal(scope.recipientPicture('news@Brand.example'),'logo');assert.equal(scope.recipientPicture('photo@brand.example'),'file:///photo.png');
  assert.equal(scope.recipientPicture('news@other.example'),null);
  scope.independentBimiEnabled=false;assert.equal(scope.recipientPicture('news@brand.example'),null);
  scope.independentBimiEnabled=true;for(let i=0;i<64;i++)scope.rememberSenderLogo(`d${i}.example`,'x');
  assert.equal(scope.recipientPicture('news@brand.example'),null,'the logo store stays bounded');
  close();assert.equal(scope.independentBimiListeners.size,0);
});

test('Cc and Bcc lines have no remove button of their own, in replies and in new messages',()=>{
  const scope=require('./localization-context.cjs').createContext({THUNDER_G_CATALOGS:{en,it}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/recipient-chips.js'),'utf8'),scope);
  const rule=scope.RECIPIENT_CHIP_CSS.match(/^(.*)\.remove-field-button\{display:none!important\}$/m);
  assert.equal(rule?.[1].trim(),':is(#addressRowCc,#addressRowBcc)','Reply-To and newsgroup lines keep theirs, and no composer is left out');
});
