const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../thunder-g');
const catalogs=Object.fromEntries(['en','it','pl'].map(lang=>[lang,JSON.parse(fs.readFileSync(path.join(root,'_locales',lang,'messages.json'),'utf8'))]));
function context(){return require('./localization-context.cjs').createContext({THUNDER_G_CATALOGS:catalogs});}

test('Polish covers every English key and preserves substitution multiplicity and boundary whitespace',()=>{
 assert.deepEqual(Object.keys(catalogs.pl).sort(),Object.keys(catalogs.en).sort());
 // These words are also correct Polish, or are language autonyms.
 const allowedUnchanged=new Set(['English','Italiano','Polski','Status','Hotel','Problem']);
 for(const [key,entry] of Object.entries(catalogs.en)){
  const source=entry.message,target=catalogs.pl[key].message;
  assert.equal(typeof target,'string',key);assert.ok(target.trim(),key);
  assert.deepEqual((target.match(/\$\d+/g)||[]).sort(),(source.match(/\$\d+/g)||[]).sort(),key);
  assert.equal(target.match(/^\s*/)[0],source.match(/^\s*/)[0],key);
  assert.equal(target.match(/\s*$/)[0],source.match(/\s*$/)[0],key);
  assert.ok(target!==source || allowedUnchanged.has(source),'Untranslated entry: '+key);
 }
});

test('Polish counts use grammatically safe wording for all Polish plural categories',()=>{
 const scope=context();scope.gmSetLanguage('pl');
 for(const count of [0,1,2,4,5,12,22,25,101,102,112,122,1.5]){
  assert.equal(scope.gmCount('$1 message','$1 messages',count),`Liczba wiadomości: ${count}`);
  const expected=count===1?`Pokaż wcześniejszą wiadomość (${count})`:`Pokaż wcześniejsze wiadomości (${count})`;
  assert.equal(scope.gmCount('Show $1 earlier message','Show $1 earlier messages',count),expected);
 }
});

test('Polish regional formatting gives a 24-hour clock, Polish months and relative dates without affecting English',()=>{
 const scope=context();vm.runInContext(fs.readFileSync(path.join(root,'dates.js'),'utf8'),scope);
 scope.gmSetLanguage('pl');
 const now=new Date(2026,11,18,23,59);
 for(const [hour,minute,expected] of [[0,5,'00:05'],[7,13,'07:13'],[19,13,'19:13'],[23,59,'23:59']]){
  const formatted=scope.compactMessageDate(new Date(2026,11,18,hour,minute).getTime(),now,scope.gmLocale());
  // Intl may omit the first zero when the caller requests a numeric hour.
  assert.equal(formatted.short.padStart(5,'0'),expected);
  assert.doesNotMatch(formatted.full,/AM|PM/);
 }
 assert.match(scope.compactMessageDate(new Date(2026,11,4).getTime(),now,scope.gmLocale()).short,/4 gru/);
 assert.equal(new Intl.RelativeTimeFormat(scope.gmLocale()).format(-1,'hour'),'1 godzinę temu');
 scope.gmSetLanguage('en');
 assert.match(scope.compactMessageDate(new Date(2026,11,18,19,13).getTime(),now,scope.gmLocale()).short,/PM/);
});

test('Polish actions and Draft badge use the catalog while substituted user content remains unchanged',()=>{
 const scope=context();scope.gmSetLanguage('pl');
 assert.equal(scope.gmText('Compose'),'Utwórz');assert.equal(scope.gmText('Draft'),'Szkic');
 const label='RGB <b>Praca</b> $1';
 assert.equal(scope.gmText('Remove $1 from this message',label),`Usuń etykietę ${label} z tej wiadomości`);
 assert.match(fs.readFileSync(path.join(root,'inbox.js'),'utf8'),/const labelText=gmText\('Draft'\)/);
});

test('Polish is included in experiment catalogs, page loading, settings persistence and the language selector',()=>{
 const project=path.join(__dirname,'..');
 assert.match(fs.readFileSync(path.join(project,'build.py'),'utf8'),/for language in \['en', 'it', 'pl'\]/);
 const localization=fs.readFileSync(path.join(root,'localization.js'),'utf8');
 assert.match(localization,/\['en', 'it', 'pl'\]\.map/);
 const options=fs.readFileSync(path.join(root,'options.js'),'utf8');
 assert.equal((options.match(/\['en','it','pl'\]\.includes/g)||[]).length,2);
 assert.match(fs.readFileSync(path.join(root,'options.html'),'utf8'),/<option value="pl" data-i18n="polski">Polski<\/option>/);
});

test('Polish startup passes the real API language schema and reaches the skin startup',async()=>{
 const schema=JSON.parse(fs.readFileSync(path.join(root,'experiments/schema.json'),'utf8'));
 const languageParameter=schema.flatMap(namespace=>namespace.functions||[])
  .find(method=>method.name==='setLanguage').parameters.find(parameter=>parameter.name==='language');
 const calls=[],errors=[];
 const inlineLabels={
  onDkimRequest:{addListener(){}},
  async setLanguage(language){
   // Thunderbird enforces this schema before calling the experiment implementation.
   if(!languageParameter.enum.includes(language))throw Error('Language rejected by API schema: '+language);
   calls.push('language:'+language);
  },
  async setHideTodayPane(){},async setComposeAutosave(){},async setMessagesPerPage(){},
  async setCompactConversations(){},async setIndependentReader(){},
  async start(){calls.push('start');},
 };
 const scope=require('./localization-context.cjs').createContext({
  console:{error(error){errors.push(String(error));}},
  browser:{
   i18n:{getUILanguage:()=> 'pl-PL'},runtime:{getURL:url=>'extension/'+url},inlineLabels,
   storage:{local:{async get(defaults){return {...defaults};}},onChanged:{addListener(){}}},
  },
  fetch:async url=>({ok:true,json:async()=>catalogs[url.match(/_locales\/(\w+)\//)[1]]}),
 });
 await scope.ThunderGI18n.ready;
 await vm.runInContext(fs.readFileSync(path.join(root,'background.js'),'utf8'),scope);
 assert.deepEqual(errors,[],'Polish must not abort startup before styles are installed');
 assert.deepEqual(calls,['language:pl','start']);
});

test('Polish snooze dates round-trip and accept day-first dates and inflected month names',()=>{
 const scope=context();vm.runInContext(fs.readFileSync(path.join(root,'snooze-ui.js'),'utf8'),scope);
 for(const locale of ['pl','pl-PL']){
  for(let month=0;month<12;month++){
   const date=new Date(2028,month,3);
   for(const text of [scope.snoozeFormatDate(date,locale),new Intl.DateTimeFormat(locale,{day:'numeric',month:'long',year:'numeric'}).format(date)]){
    const parsed=scope.snoozeParseDate(text,locale);
    assert.ok(parsed,text);assert.equal(parsed.getFullYear(),2028);assert.equal(parsed.getMonth(),month);assert.equal(parsed.getDate(),3);
   }
  }
  for(const text of ['03.11.2026','3.11.2026','03/11/2026','03-11-2026','3 listopada 2026','3 listopad 2026','3 lis 2026','2026-11-03']){
   const parsed=scope.snoozeParseDate(text,locale);assert.ok(parsed,text);assert.equal(parsed.getMonth(),10,text);assert.equal(parsed.getDate(),3,text);
  }
  assert.equal(scope.snoozeParseDate('31.02.2026',locale),null);
  assert.equal(scope.snoozeParseDate('29.02.2026',locale),null);
  assert.equal(scope.snoozeParseDate('29.02.2028',locale).getDate(),29);
 }
 // Preserve US English and Italian numeric-date conventions.
 assert.equal(scope.snoozeParseDate('03/11/2026','en').getMonth(),2);
 assert.equal(scope.snoozeParseDate('03/11/2026','it').getMonth(),10);
});

test('Polish snooze calendar starts on Monday while English retains Sunday',()=>{
 for(const [language,weekday] of [['pl',1],['it',1],['en',0]]){
  const scope=context();scope.gmSetLanguage(language);
  vm.runInContext(fs.readFileSync(path.join(root,'snooze-ui.js'),'utf8'),scope);
  const fixture=require('./snooze-ui-fixture.cjs')();
  const ui=scope.installSnoozeUI(fixture.win,{list:()=>[],subscribe:()=>()=>{}});
  ui.choose([{}]);fixture.doc.querySelector('.gm-snooze-custom').click();
  const first=fixture.doc.querySelector('.gm-snooze-weekday');
  assert.equal(first.textContent,new Intl.DateTimeFormat(language,{weekday:'narrow'}).format(new Date(2026,10,1+weekday)));
  ui.close();
 }
});

test('settings translation keys exist and duplicate English sources agree in Polish',()=>{
 const html=fs.readFileSync(path.join(root,'options.html'),'utf8');
 for(const [,key] of html.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)){
  assert.ok(catalogs.en[key],key);assert.ok(catalogs.pl[key],key);
 }
 const bySource=new Map();
 for(const [key,entry] of Object.entries(catalogs.en)){
  if(bySource.has(entry.message))assert.equal(catalogs.pl[key].message,bySource.get(entry.message),entry.message);
  else bySource.set(entry.message,catalogs.pl[key].message);
 }
 const scope=context();scope.gmSetLanguage('pl');
 for(const text of ['Marked as read','Moved to Trash','Mark as unread from here','Display density','Show saved formatting / attachments'])assert.notEqual(scope.gmText(text),text);
});

test('Polish snooze parsing coexists with upstream British date settings and English month aliases',()=>{
 const scope=context();vm.runInContext(fs.readFileSync(path.join(root,'snooze-ui.js'),'utf8'),scope);
 const locale='en-GB-u-hc-h23';
 assert.equal(scope.snoozeParseDate('03/11/2026',locale).getMonth(),10);
 for(const text of ['3 Sep 2026','3 Sept 2026','3 September 2026'])assert.equal(scope.snoozeParseDate(text,locale).getMonth(),8,text);
 assert.equal(scope.snoozeParseDate('3 listopada 2026','pl').getMonth(),10);
 scope.gmSetLanguage('en');scope.gmDateLocale=()=>locale;
 const fixture=require('./snooze-ui-fixture.cjs')();
 const ui=scope.installSnoozeUI(fixture.win,{list:()=>[],subscribe:()=>()=>{}});
 ui.choose([{}]);fixture.doc.querySelector('.gm-snooze-custom').click();
 assert.equal(fixture.doc.querySelector('.gm-snooze-weekday').textContent,'M');
 ui.close();
});
