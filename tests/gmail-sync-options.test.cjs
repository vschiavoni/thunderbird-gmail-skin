const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {read,element,parseSettings,turn}=require('./settings-page.cjs');
function page({on=true,state=[{account:'Test'}]}={}){
  const root=parseSettings(),find=id=>[...root.all()].find(item=>item.id===id) || null,saved={unifiedLabels:on},calls=[],events=[],listeners={};let change=null,tick=null,release=null;
  const box={state,hold:false,fail:''};
  const scope=require('./localization-context.cjs').createContext({console:{error(){}},Date,Event:class{constructor(type){this.type=type;}},
    document:{hidden:false,getElementById:find,createElement:element},setInterval:run=>{tick=run;},
    window:{addEventListener:(type,run)=>{listeners[type]=run;},dispatchEvent:event=>events.push(event.type)},
    browser:{storage:{local:{get:async()=>({...saved}),set:async values=>{Object.assign(saved,values);change?.({unifiedLabels:{}},'local');}},onChanged:{addListener:run=>{change=run;}}},
      inlineLabels:{gmailSyncState:async()=>JSON.stringify(box.state),syncGmailLabelColors:async part=>{calls.push(part);if(box.hold)await new Promise(resolve=>{release=resolve;});if(box.fail)throw new Error(box.fail);return '[]';}}}});
  if(!scope.gmLocale)scope.gmLocale=()=>'en';
  vm.runInContext(read('gmail-label-sync-options.js'),scope);
  return {box,calls,events,saved,node:id=>find('gmail-sync'+id),rows:()=>find('gmail-sync-rows').children.map(row=>row.children.map(cell=>cell.children.map(part=>part.textContent).join(' ').trim() || cell.textContent)),tick:()=>tick(),release:()=>release()};
}

test('each button syncs its own part, shows progress and cannot be pressed twice',async()=>{
  const p=page();await turn();
  assert.deepEqual([p.node('-off').hidden,p.node('-on').hidden,p.rows()],[true,false,[['Test','– Not synced yet','– Not synced yet']]]);
  p.box.hold=true;p.node('-labels').click();await turn();
  assert.deepEqual([p.node('-labels').disabled,p.node('-colors').disabled,p.node('-labels-status').textContent],[true,false,'Reading labels from Gmail…'],'only the button that was pressed');
  assert.deepEqual([p.node('-labels').attributes['aria-busy'],p.node('-colors').attributes['aria-busy'],p.node('-colors-status').textContent],['true',undefined,'']);
  p.node('-labels').click();await p.tick();await turn();assert.deepEqual([p.calls,p.node('-labels-status').textContent],[['labels'],'Reading labels from Gmail…']);
  p.box.state=[{account:'Test',labels:{time:Date.now(),count:13}},{account:'Other',labels:{error:'refused'}}];p.release();await turn();
  assert.deepEqual([p.node('-labels-status').textContent,p.rows()],['',[['Test','✓ now labels: 13','– Not synced yet'],['Other','! refused','– Not synced yet']]],'one row per account');
  assert.equal(p.node('-rows').children[1].children[1].dataset.kind,'error');
  assert.deepEqual([p.node('-labels').disabled,p.events],[false,['gm-gmail-labels-read']],'the list of missing labels is read again');
  p.box.hold=false;p.box.state[0].colors={time:Date.now(),colored:2,received:0,kept:1};p.node('-colors').click();await turn();
  assert.equal(p.rows()[0][2],'✓ now sent to Gmail: 2 · different by your choice in Gmail: 1');
  p.box.state[0].labels.time-=2*60000+1000;p.box.state[0].colors.time-=26*3600000;await p.tick();await turn();assert.deepEqual(p.rows()[0].slice(1).map(text=>text.slice(0,15)),['✓ 2 minutes ago','✓ yesterday sen']);
  assert.deepEqual([p.calls,p.events.length],[['labels','colors'],2]);
  p.box.fail='No connection';p.node('-colors').click();await turn();assert.deepEqual([p.node('-colors-status').textContent,p.node('-colors-status').dataset.error,p.node('-colors').disabled],['No connection','true',false]);
  p.box.fail='';p.node('-colors').click();await turn();assert.deepEqual([p.node('-colors-status').textContent,p.node('-colors-status').dataset.error],['',undefined]);
});

test('sync that is off is turned on from here, and automatic syncs are noticed',async()=>{
  const p=page({on:false});await turn();assert.deepEqual([p.node('-off').hidden,p.node('-on').hidden,p.calls],[false,true,[]]);
  await p.node('-enable').click();await turn();
  assert.deepEqual([p.saved,p.calls,p.node('-off').hidden,p.node('-enable').disabled],[{unifiedLabels:true},['all'],true,false]);
  const seen=p.events.length;await p.tick();await turn();assert.equal(p.events.length,seen);
  p.box.state=[{account:'Test',labels:{time:5,count:1}}];p.tick();await turn();assert.equal(p.events.length,seen+1);
});

test('the second button can be pressed while the first is at work',async()=>{
  const p=page();await turn();p.box.hold=true;
  p.node('-labels').click();await turn();p.node('-colors').click();await turn();
  assert.deepEqual([p.calls,p.node('-labels').disabled,p.node('-colors').disabled],[['labels','colors'],true,true]);
  p.release();await turn();assert.deepEqual([p.node('-labels').disabled,p.node('-colors').disabled],[true,false],'each ends on its own');
});
