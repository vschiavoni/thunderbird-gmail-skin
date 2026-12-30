const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {read,element,parseSettings,turn}=require('./settings-page.cjs');

test('nothing is copied unless it was ticked, and the button says how many',async()=>{
  const root=parseSettings(),find=id=>[...root.all()].find(item=>item.id===id) || null,node=id=>find('gmail-label-copy'+id),calls=[],heard={};
  let labels=[{key:'a',name:'Travel',count:3,isNew:true},{key:'b',name:'Bills',count:2,isNew:true},{key:'c',name:'Work',count:1}],fail='';
  const scope=require('./localization-context.cjs').createContext({console:{error(){}},document:{getElementById:find,createElement:element},window:{addEventListener:(type,run)=>{heard[type]=run;}},
    browser:{storage:{local:{get:async()=>({unifiedLabels:true})}},inlineLabels:{missingGmailLabels:async()=>JSON.stringify(labels.length?[{id:'one',account:'Test',labels}]:[]),
      copyGmailLabel:async(account,key)=>{calls.push([account,key]);if(key===fail)return '{"copied":0,"error":"refused"}';labels=labels.filter(item=>item.key!==key);return '{"copied":2}';}}}});
  vm.runInContext(read('gmail-label-copy-options.js'),scope);await turn();
  const boxes=()=>node('-list').querySelectorAll('input'),button=()=>[node('-run').disabled,node('-run').textContent],tick=(index,on)=>{boxes()[index].checked=on;boxes()[index].events.change();};
  assert.deepEqual([boxes().map(box=>box.checked),button()],[[false,false,false],[true,'Copy to Gmail']]);
  await node('-run').click();await turn();assert.deepEqual(calls,[]);
  tick(0,true);assert.deepEqual(button(),[false,'Copy 1 label to Gmail']);tick(2,true);assert.deepEqual(button(),[false,'Copy 2 labels to Gmail']);
  heard['gm-gmail-labels-read']();await turn();assert.deepEqual(boxes().map(box=>box.checked),[true,false,true],'a new scan keeps the choice');
  fail='c';node('-run').click();await turn();
  assert.deepEqual([calls,boxes().map(box=>box.checked),button()],[[['one','a'],['one','c']],[false,true],[false,'Copy 1 label to Gmail']],'only what failed stays ticked');
  assert.match(node('-status').textContent,/Emails labeled in Gmail: 2\.\nWork: refused/);
  node('-all').click();assert.deepEqual(button(),[false,'Copy 2 labels to Gmail']);node('-clear').click();assert.deepEqual(button(),[true,'Copy to Gmail']);
  scope.gmSetCatalogs(Object.fromEntries(['en','it'].map(language=>[language,JSON.parse(read(`_locales/${language}/messages.json`))])));scope.gmSetLanguage('it');await turn();
  assert.deepEqual(button(),[true,'Copia in Gmail']);assert.match(node('-list').querySelectorAll('.section-note')[0].textContent,/^Email: 2/);
});
