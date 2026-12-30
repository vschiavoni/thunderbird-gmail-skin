const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {read,parseSettings,turn}=require('./settings-page.cjs');

function page(language='en'){
  const root=parseSettings();
  const get=id=>[...root.all()].find(item=>item.id===id) || null,location={hash:'#inbox'};let observe,moved;
  get('gmail-sync-on').hidden=false;
  const scope=require('./localization-context.cjs').createContext({location,queueMicrotask,window:{addEventListener(type,run){moved=run;}},MutationObserver:class{constructor(run){observe=run;}observe(){}},
    document:{getElementById:get,querySelector:list=>root.querySelector(list),querySelectorAll:list=>root.querySelectorAll(list)}});
  scope.gmLocale=()=>language;vm.runInContext(read('options-search.js'),scope);
  const shown=item=>!item || !item.classes.has('search-hidden') && shown(item.parent);
  return {get,shown,type(value){get('settings-search').value=value;get('settings-search').events.input();},observe:()=>observe(),go(hash){location.hash=hash;moved();},
    rows:()=>root.querySelectorAll('.setting-row').filter(shown),sections:()=>root.querySelectorAll('main > section').filter(shown).map(item=>item.id)};
}

test('only the settings that match are shown, below their section and group',async()=>{
  const p=page();await turn();assert.deepEqual(p.sections(),['inbox']);
  p.type('tracking URLs');const row=p.get('preview-smart-crop').closest('.setting-row'),group=row.closest('details');
  assert.deepEqual([p.rows(),p.sections(),group.open],[[row],['inbox'],true]);
  assert.ok(p.shown(p.get('inbox-title')));assert.ok(!p.shown(p.get('sidebar-settings')));
  assert.equal(p.get('settings-search-count').textContent,'Settings found: 1');
  p.type('SYNC colors');assert.ok(p.shown(p.get('gmail-sync-colors')));assert.ok(!p.shown(p.get('gmail-label-icons')) && !p.shown(p.get('gmail-labels')));
  p.type('');assert.deepEqual([p.sections(),group.open,p.get('settings-search-count').textContent],[['inbox'],false,'']);
  assert.ok(p.shown(p.get('sidebar-settings')),'everything is back');
});

test('a section title helps but does not bring everything with it',async()=>{
  const p=page();await turn();const all=p.get('writing').querySelectorAll('.setting-row').length;
  p.type('writing shortcuts');assert.deepEqual(p.sections(),['writing']);assert.ok(p.rows().length>0 && p.rows().length<all);
  p.type('zzzz');assert.deepEqual([p.sections(),p.get('settings-no-results').hidden],[[],false]);
});

test('a group closed by the user during a search stays closed',async()=>{
  const p=page();await turn();p.type('tracking URLs');const group=p.get('preview-smart-crop').closest('details');
  group.open=false;p.observe();assert.equal(group.open,false);
  p.type('tracking');assert.equal(group.open,true);
});

test('a group found only by its title is shown closed',async()=>{
  const p=page();await turn();const group=p.get('preview-smart-crop').closest('details');
  group.querySelector('summary').textContent='Zebra';p.type('zebra');assert.deepEqual([p.shown(group),group.open],[true,false]);
});

test('singular and plural are the same word, but other words are not',async()=>{
  const italian=page('it');await turn();const title=italian.get('preview-smart-crop').closest('.setting-row').querySelector('label');
  title.textContent='Pulisci le anteprime';italian.type('anteprima');assert.deepEqual(italian.rows(),[title.closest('.setting-row')]);
  title.textContent='Pulisci tutto';italian.type('anteprima');assert.deepEqual(italian.rows(),[]);
  const english=page();await turn();english.type('shortcut');const one=english.rows();english.type('shortcuts');assert.deepEqual(english.rows(),one);
});

test('settings named after the words come before those that only mention them',async()=>{
  const p=page();await turn();p.type('gmail');
  const order=id=>Number(p.get(id).style.order);
  assert.ok(order('labels')<order('recommended'),'the quick setup only mentions Gmail');
  assert.ok(Number(p.get('unified-labels').closest('.setting-row').style.order)<Number(p.get('gmail-label-icons').style.order));
  p.type('');assert.deepEqual([p.get('labels').style.order,p.get('gmail-label-icons').style.order],['','']);
});

test('tools closed at the bottom open for a search or a link',async()=>{
  const p=page();await turn();const backup=p.get('label-backup-section');assert.equal(backup.matches('details') && backup.open,false);
  p.type('restore');assert.equal(backup.open,true);p.type('');assert.equal(backup.open,false);
  p.go('#label-backup-section');assert.deepEqual([backup.open,p.sections()],[true,['labels']]);
});
