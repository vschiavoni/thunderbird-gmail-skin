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
