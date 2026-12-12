const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const scope=require('./localization-context.cjs').createContext({});vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/label-menu.js'),'utf8'),scope);
const tags=[{key:'p',tag:'Work'},{key:'c',tag:'Work/PhD'},{key:'g',tag:'Work/PhD/Project'},{key:'x',tag:'Workshops'},{key:'o',tag:'Other'}];
test('editing a label plans the entire subtree without changing native keys or unrelated prefixes',()=>{
 const plan=scope.labelRenamePlan(tags,'p','Lab');
 assert.deepEqual(Array.from(plan,p=>[p.key,p.after]),[['p','Lab'],['c','Lab/PhD'],['g','Lab/PhD/Project']]);
 assert.throws(()=>scope.labelRenamePlan(tags,'p','Work/Child'),/itself/);
 assert.throws(()=>scope.labelRenamePlan(tags,'p','Other'),/already exists/);
 assert.throws(()=>scope.labelRenamePlan([...tags,{key:'collision',tag:'Lab/PhD'}],'p','Lab'),/already exists/);
 assert.throws(()=>scope.labelRenamePlan(tags,'gone','New'),/no longer exists/);
 assert.throws(()=>scope.labelRenamePlan(tags,'p','Lab//Child'),/empty path/);
});
test('a failed subtree rename restores earlier changes',()=>{
 const names=new Map(tags.map(t=>[t.key,t.tag]));
 assert.throws(()=>scope.renameNativeLabel(tags,'p','Lab',{setTagForKey(key,value){if(key==='c' && value==='Lab/PhD')throw Error('write failed');names.set(key,value);}}),/write failed/);
 assert.deepEqual([...names],tags.map(t=>[t.key,t.tag]));
});
test('message-list visibility stores exact keys and tolerates absent/corrupt preferences',()=>{
 assert.equal(scope.hiddenMessageLabelKeys(null).size,0);
 assert.equal(scope.hiddenMessageLabelKeys({getStringPref:()=>'{bad'}).size,0);
 assert.equal(scope.hiddenMessageLabelKeys({getStringPref:()=>'{}'}).size,0);
 const hidden=scope.hiddenMessageLabelKeys({getStringPref:()=>'["p",42,"c"]'});
 assert.deepEqual([...hidden],['p','c']);assert.equal(hidden.has('g'),false);
});

test('sidebar passes the native tags service rather than its MailServices container',()=>{
 let received;const tagsService={getAllTags:()=>[]};
 const local=require('./localization-context.cjs').createContext({installSidebarLabelMenu(_win,service){received=service;return {close(){}}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../thunder-g/nested-labels.js'),'utf8'),local);
 const prefs={addObserver(){},removeObserver(){}};
 const win={document:{getElementById:()=>({})},MutationObserver:class{observe(){} disconnect(){}},setTimeout(){return 1},clearTimeout(){}};
 const controller=local.installNestedLabelSidebar(win,{tags:tagsService},prefs);
 assert.equal(received,tagsService);controller.close();
});

test('sidebar visibility persists exact stable keys independently of message chip visibility',()=>{
 const values=new Map([['extensions.thunderg.hiddenMessageLabels','["p"]']]);
 const prefs={getStringPref:(key,fallback)=>values.get(key)??fallback,setStringPref:(key,value)=>values.set(key,value)};
 scope.setSidebarLabelMode(prefs,'p','hide');scope.setSidebarLabelMode(prefs,'c','unread');
 assert.deepEqual(Array.from(scope.sidebarLabelModes(prefs),entry=>Array.from(entry)),[['p','hide'],['c','unread']]);
 scope.setSidebarLabelMode(prefs,'p','show');assert.deepEqual(Array.from(scope.sidebarLabelModes(prefs),entry=>Array.from(entry)),[['c','unread']]);
 assert.equal(values.get('extensions.thunderg.hiddenMessageLabels'),'["p"]');
 assert.throws(()=>scope.setSidebarLabelMode(prefs,'p','invalid'),/visibility/);
 assert.equal(scope.sidebarLabelModes({getStringPref:()=>'{bad'}).size,0);
 assert.equal(scope.sidebarLabelModes({getStringPref:()=>'[]'}).size,0);
 assert.deepEqual(Array.from(scope.sidebarLabelModes({getStringPref:()=>'\u007b"a":"hide","b":"unread","c":"bad"\u007d'}),entry=>Array.from(entry)),[['a','hide'],['b','unread']]);
});

test('bulk move retains selected subtrees once, preserving keys and unrelated labels',()=>{
 const plan=scope.bulkLabelMovePlan(tags,['p','c','x'],'o');
 assert.deepEqual(Array.from(plan,item=>[item.key,item.after]),[['p','Other/Work'],['c','Other/Work/PhD'],['g','Other/Work/PhD/Project'],['x','Other/Workshops']]);
 assert.deepEqual(Array.from(scope.bulkLabelMovePlan(tags,['c'],null),item=>item.after),['PhD','PhD/Project']);
 assert.equal(scope.bulkLabelMovePlan(tags,['p'],undefined).length,0);
 assert.throws(()=>scope.bulkLabelMovePlan(tags,['p'],'g'),/itself/);
 assert.throws(()=>scope.bulkLabelMovePlan(tags,['p','missing'],null),/no longer exists/);
 assert.throws(()=>scope.bulkLabelMovePlan(tags,['p'],'missing'),/no longer exists/);
 assert.throws(()=>scope.bulkLabelMovePlan([...tags,{key:'z',tag:'Other/work'}],['p'],'o'),/already exists/);
 assert.throws(()=>scope.bulkLabelMovePlan([{key:'a',tag:'A/X'},{key:'b',tag:'B/X'}],['a','b'],null),/already exists/);
});
function bulkFixture(fail=()=>false){
 const values=new Map([['extensions.thunderg.hiddenMessageLabels','["o"]']]);
 const names=new Map(tags.map(tag=>[tag.key,tag.tag])),colors=new Map(tags.map(tag=>[tag.key,'#123456']));
 const prefs={getStringPref:(key,fallback)=>values.get(key)??fallback,setStringPref(key,value){if(fail('pref',key,value))throw Error('write failed');values.set(key,value)}};
 const service={getAllTags:()=>tags.map(tag=>({...tag,tag:names.get(tag.key),color:colors.get(tag.key)})),setTagForKey(key,value){if(fail('name',key,value))throw Error('write failed');names.set(key,value)},setColorForKey(key,value){if(fail('color',key,value))throw Error('write failed');colors.set(key,value)}};
 return {values,names,colors,prefs,service};
}
test('bulk changes only selected colors/visibility and keep message keys while moving descendants',()=>{
 const f=bulkFixture();scope.applyBulkLabelChanges(f.service,f.prefs,['p','x'],{parentKey:'o',color:'#aabbcc',sidebar:'unread',messageHidden:true});
 assert.equal(f.names.get('g'),'Other/Work/PhD/Project');
 assert.equal(f.colors.get('p'),'#aabbcc');assert.equal(f.colors.get('x'),'#aabbcc');assert.equal(f.colors.get('g'),'#123456');
 assert.deepEqual(JSON.parse(f.values.get('extensions.thunderg.hiddenMessageLabels')),['o','p','x']);
 assert.deepEqual(JSON.parse(f.values.get('extensions.thunderg.sidebarLabelVisibility')),{p:'unread',x:'unread'});
 scope.applyBulkLabelChanges(f.service,f.prefs,['p','x'],{sidebar:'show',messageHidden:false});
 assert.equal(f.values.get('extensions.thunderg.sidebarLabelVisibility'),'{}');
 assert.deepEqual(JSON.parse(f.values.get('extensions.thunderg.hiddenMessageLabels')),['o']);
});
test('bulk validates every path before writing and rolls back names, colors and preferences on failure',()=>{
 for(const failure of ['name','color','pref']){
  let failed=false;
  const f=bulkFixture((kind,key,value)=>{if(!failed && kind===failure && (failure==='pref'?key==='extensions.thunderg.hiddenMessageLabels':key==='x')){failed=true;return true}return false});
  assert.throws(()=>scope.applyBulkLabelChanges(f.service,f.prefs,['p','x'],{parentKey:'o',color:'#abcdef',sidebar:'hide',messageHidden:true}),/write failed/);
  assert.deepEqual([...f.names],tags.map(tag=>[tag.key,tag.tag]));
  assert.ok([...f.colors.values()].every(value=>value==='#123456'));
  assert.deepEqual(JSON.parse(f.prefs.getStringPref('extensions.thunderg.sidebarLabelVisibility','{}')),{});
  assert.equal(f.values.get('extensions.thunderg.hiddenMessageLabels'),'["o"]');
 }
 const f=bulkFixture();assert.throws(()=>scope.applyBulkLabelChanges(f.service,f.prefs,['p'],{parentKey:'g',color:'#abcdef'}),/itself/);
 assert.deepEqual([...f.names],tags.map(tag=>[tag.key,tag.tag]));
});
test('bulk selection uses native selected label rows only, and unselected menus remain single-label',()=>{
 const a={dataset:{tagKey:'p'}},b={dataset:{tagKey:'x'}},folder={dataset:{}};
 const tree={selection:new Set([a,b,folder])};
 assert.deepEqual(Array.from(scope.selectedSidebarLabelKeys(tree,a)),['p','x']);
 assert.deepEqual(Array.from(scope.selectedSidebarLabelKeys(tree,{dataset:{tagKey:'o'}})),['o']);
});

test('custom text follows its label and background, including text-only edits and reset', () => {
  const {prefs, service, values} = bulkFixture();
  prefs.clearUserPref = key => values.delete(key);
  const context = require('./localization-context.cjs').createContext({Services: {prefs}});
  for (const file of ['label-menu.js', 'labels.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../thunder-g', file), 'utf8'), context);
  }
  const set = changes => context.applyBulkLabelChanges(service, prefs, ['p'], changes);
  set({color: '#abcdef', foreground: '#434343'});
  assert.equal(context.labelForeground('#ABCDEF', 'p'), '#434343');
  assert.equal(context.labelForeground('#abcdef', 'x'), '');
  assert.equal(context.labelForeground('#ff0000', 'p'), '');
  set({color: '#abcdef', foreground: '#000000'});
  assert.match(context.chipColors('#abcdef', 'p').foreground, /#000000/);
  set({color: ''});
  assert.equal(context.labelForeground('#abcdef', 'p'), '');
});

test('failed native color update restores the previous text choice', () => {
  const {prefs, service, values} = bulkFixture((kind, key, value) => kind === 'color' && value === '#abcdef');
  prefs.clearUserPref = key => values.delete(key);
  const original = new Map(values);
  assert.throws(() => scope.applyBulkLabelChanges(service, prefs, ['p'], {
    color: '#abcdef', foreground: '#ffffff'
  }), /write failed/);
  assert.deepEqual(values, original);
});

test('24 built-ins plus reusable custom pairs survive reassignment, reset and reload', () => {
  const {prefs, service, values} = bulkFixture();
  prefs.clearUserPref = key => values.delete(key);
  prefs.getChildList = prefix => [...values.keys()].filter(key => key.startsWith(prefix));
  assert.equal(vm.runInContext('presetPairs.size', scope), 24);
  values.set('extensions.thunderg.labelText.p', '#123456#ffffff');
  const set = (color, foreground) => scope.applyBulkLabelChanges(service, prefs, ['p'], {color, foreground});
  set('#ABCDEF', '#000000');
  set('#abcdef', '#000000');
  set('#abcdef', '#ffffff');
  set('#e7e7e7', '#464646');
  set('');
  const reloaded = require('./localization-context.cjs').createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../thunder-g/label-menu.js'), 'utf8'), reloaded);
  assert.deepEqual([...reloaded.savedLabelColors(prefs)], ['#123456#ffffff', '#abcdef#000000', '#abcdef#ffffff']);
});

test('HEX input accepts short and long colors and rejects incomplete values', () => {
  assert.equal(scope.normalizeLabelHex(' #AbC '), '#aabbcc');
  assert.equal(scope.normalizeLabelHex('ABCDEF'), '#abcdef');
  for (const value of ['#abcd', '12345', 'red', '##fff', '#gggggg']) {
    assert.equal(scope.normalizeLabelHex(value), '');
  }
});

test('replacing a saved combination updates all exact matches and deduplicates presets', () => {
  const {prefs, service, values, colors} = bulkFixture();
  prefs.clearUserPref = key => values.delete(key);
  prefs.getChildList = prefix => [...values.keys()].filter(key => key.startsWith(prefix));
  scope.applyBulkLabelChanges(service, prefs, ['p', 'x'], {color:'#123456', foreground:'#ffffff'});
  scope.applyBulkLabelChanges(service, prefs, ['p'], {color:'#abcdef', foreground:'#000000', replacePair:'#123456#ffffff'});
  assert.deepEqual([...scope.savedLabelColors(prefs)], ['#abcdef#000000']);
  assert.equal(colors.get('x'), '#abcdef');
  assert.equal(values.get('extensions.thunderg.labelText.x'), '#abcdef#000000');
  assert.equal(colors.get('g'), '#123456');
  scope.applyBulkLabelChanges(service, prefs, ['p'], {color:'#e7e7e7', foreground:'#464646', replacePair:'#abcdef#000000'});
  assert.deepEqual([...scope.savedLabelColors(prefs)], []);
});

test('HEX fields reject non-color data before preview and before any write', () => {
  for (const value of [null, false, 123456, ['#abcdef'], '#abcdef;', '<b>', 'var(--color)',
    '#abc\n', '#ab\u0000c', '#abc\u200b', 'ＡＢＣ', '#abcdef' + ' '.repeat(10000)]) {
    assert.equal(scope.normalizeLabelHex(value), '');
    for (const field of ['foreground', 'color']) {
      let writes = 0;
      const {service, prefs} = bulkFixture(() => { writes++; return false; });
      const changes = {parentKey:'o', color:'#abcdef', foreground:'#123456', [field]:value};
      assert.throws(() => scope.applyBulkLabelChanges(service, prefs, ['p'], changes), /valid label color/);
      assert.equal(writes, 0);
    }
  }
});

test('only valid HEX pairs from saved preferences reach the palette', () => {
  const {prefs, values} = bulkFixture();
  values.set('extensions.thunderg.customLabelColors', JSON.stringify([
    null, '#abcdef#123456', '#abc#def', '#ffffff;#000000', ['#abcdef#ffffff']
  ]));
  assert.deepEqual([...scope.savedLabelColors(prefs)], ['#abcdef#123456']);
});

test('override counts exact pairs and rejects changed membership before writing', () => {
  const {service, prefs, colors} = bulkFixture();
  const pair = '#123456#ffffff';
  scope.applyBulkLabelChanges(service, prefs, ['p','x'], {color:'#123456', foreground:'#ffffff'});
  scope.applyBulkLabelChanges(service, prefs, ['g'], {color:'#123456', foreground:'#000000'});
  const expectedKeys = new Set(scope.labelsUsingPair(service.getAllTags(), prefs, pair).map(t => t.key));
  assert.deepEqual(expectedKeys, new Set(['p','x']));
  scope.applyBulkLabelChanges(service, prefs, ['x'], {color:'#abcdef', foreground:'#ffffff'});
  assert.equal(colors.get('p'), '#123456');
  assert.throws(() => scope.applyBulkLabelChanges(service, prefs, ['p'], {
    color:'#112233', foreground:'#ffffff', replacePair:pair, expectedKeys
  }), /Labels changed/);
  assert.equal(colors.get('p'), '#123456');
  assert.equal(colors.get('x'), '#abcdef');
});
