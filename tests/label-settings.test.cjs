const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../thunder-g',name),'utf8'),turn=()=>new Promise(setImmediate);

test('everything about labels is in one section, and old links still lead there',()=>{
  const html=read('options.html'),section=html.slice(html.indexOf('<section id="labels"')).split('</section>')[0];
  for(const id of ['unified-labels','gmail-label-folders','gmail-label-icons','inbox-label','gmail-sync','gmail-label-copy','label-backup-section','gmail-labels','import-export'])assert.ok(section.includes(`id="${id}"`),id);
  assert.ok(!html.includes('href="#import-export"'));
  for(const [,id] of html.matchAll(/<use href="#([^"]+)"/g))assert.ok(html.includes(`<symbol id="${id}"`),id);
  const catalog=JSON.parse(read('_locales/it/messages.json'));for(const [,key] of section.matchAll(/data-i18n="([^"]+)"/g))assert.ok(catalog[key],key);
});

test('a picture choice is saved, shown again, and undone when it cannot be saved',async()=>{
  const saved={gmailLabelIcons:true,unifiedLabels:false},pickers={},changes=[];let fail=false;
  for(const id of ['gmail-label-folders','gmail-label-icons','inbox-label']){const inputs=[{value:'off',checked:false},{value:'on',checked:false}];pickers[id]={inputs,disabled:false,querySelectorAll:()=>inputs,addEventListener(type,run){this.change=value=>run({target:{value}});}};}
  const other=()=>({dataset:{},addEventListener(){}});
  const scope=require('./localization-context.cjs').createContext({document:{getElementById:id=>pickers[id] || other(),querySelectorAll:()=>[],documentElement:{toggleAttribute(){}}},window:{addEventListener(){}},setTimeout(){},clearTimeout(){},console:{error(){}},
    browser:{runtime:{getPlatformInfo:async()=>({os:'mac'}),getManifest:()=>({version:'test'})},storage:{onChanged:{addListener:run=>changes.push(run)},local:{get:async defaults=>({...defaults,...saved}),set:async values=>{if(fail)throw Error('full');Object.assign(saved,values);}}}}});
  vm.runInContext(read('options.js'),scope);await turn();
  const chosen=id=>pickers[id].inputs.find(input=>input.checked)?.value,{'gmail-label-icons':icons,'gmail-label-folders':folders}=pickers;
  assert.deepEqual([chosen('gmail-label-icons'),chosen('gmail-label-folders'),icons.disabled,folders.disabled],['on','off',false,true],'folders need Gmail labels');
  for(const run of changes)run({unifiedLabels:{newValue:true}},'local');assert.equal(folders.disabled,false);
  await folders.change('on');assert.equal(saved.gmailLabelFolders,true);
  assert.deepEqual([chosen('inbox-label'),pickers['inbox-label'].disabled],['on',false],'on unless turned off');await pickers['inbox-label'].change('off');assert.equal(saved.inboxLabel,false);
  fail=true;await icons.change('off');assert.deepEqual([saved.gmailLabelIcons,chosen('gmail-label-icons')],[true,'on']);
});
