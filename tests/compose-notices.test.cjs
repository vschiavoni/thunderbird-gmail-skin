const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../thunder-g',name),'utf8');
const catalogs=Object.fromEntries(['en','it'].map(locale=>[locale,JSON.parse(read(`_locales/${locale}/messages.json`))]));
const scope=require('./localization-context.cjs').createContext({THUNDER_G_CATALOGS:catalogs});
for(const name of ['addresses.js','compose-notices.js'])vm.runInContext(read(name),scope);
const parser={parseDecodedHeader:value=>value.split(',').map(item=>({email:(item.match(/<([^>]*)>/)?.[1] ?? item).trim()}))};
const identities=[{email:'test.user@example.org'},{email:'test.user@gmail.com'},{email:null}];
const mail=(author,recipients,ccList='')=>({mime2DecodedAuthor:author,mime2DecodedRecipients:recipients,ccList});
const hidden=mail('Alice <alice@example.com>','Bob <bob@example.net>','team@example.org');
function setup(header=hidden,envelope){
  const shown=[];let removed=0;
  const box={PRIORITY_WARNING_LOW:4,getNotificationWithValue:id=>shown.find(item=>item.id===id) || null,
    async appendNotification(id,options){await null;shown.push({id,...options});},removeNotification(item){shown.splice(shown.indexOf(item),1);removed++;}};
  const notice=scope.installHiddenRecipientNotice({gComposeNotification:box},{header,identities,parser,envelope});
  return {shown,notice,get removed(){return removed;}};
}

test('only a hidden copy that others would notice counts',()=>{
  const cases=[[hidden,true],[mail('alice@example.com','Test <Test.User@example.org>, bob@example.net'),false],[mail('alice@example.com','bob@example.net','test.user@example.org'),false],
    [mail('alice@example.com','testuser+news@gmail.com, bob@example.net'),false],[mail('test.user@example.org','bob@example.net'),false],
    [mail('alice@example.com','undisclosed-recipients:;'),false],[mail('alice@example.com',''),false],[mail('alice@example.com','alice@example.com'),false]];
  for(const [header,expected] of cases)assert.equal(scope.wasHiddenRecipient(header,identities,parser),expected,JSON.stringify(header));
  assert.equal(scope.wasHiddenRecipient(hidden,[],parser),false,'without any known address nothing can be told');
});

test('the notice belongs to replies to all and stays closed once dismissed',async()=>{
  const f=setup();
  await f.notice.update('cmd_replySender');assert.equal(f.shown.length,0);
  await f.notice.update('cmd_replyall');await f.notice.update('cmd_replyall');assert.equal(f.shown.length,1);assert.match(f.shown[0].label,/visible recipients/);
  await f.notice.update('cmd_replySender');assert.equal(f.shown.length,0);
  await f.notice.update('cmd_replyall');const [item]=f.shown;item.eventCallback('removed');item.eventCallback('dismissed');f.shown.length=0;
  await f.notice.update('cmd_replySender');await f.notice.update('cmd_replyall');assert.equal(f.shown.length,0);
});

test('mailing lists show no notice, and unreadable headers still do',async()=>{
  const list=setup(hidden,async()=>({mailingList:true}));await list.notice.update('cmd_replyall');assert.equal(list.shown.length,0);
  for(const envelope of [async()=>null,async()=>{throw Error('offline')},undefined]){const f=setup(hidden,envelope);await f.notice.update('cmd_replyall');assert.equal(f.shown.length,1);}
});

test('a slow header never shows the notice in a closed or changed reply',async()=>{
  for(const change of ['close','reply']){
    let answer;const f=setup(hidden,()=>new Promise(resolve=>{answer=resolve;})),pending=f.notice.update('cmd_replyall');
    if(change==='close')f.notice.close();else await f.notice.update('cmd_replySender');
    answer({mailingList:false});await pending;assert.equal(f.shown.length,0,change);
  }
  const f=setup(),pending=f.notice.update('cmd_replyall');await null;await null;await f.notice.update('cmd_forwardInline');await pending;assert.equal(f.shown.length,0,'changed while the bar was created');
});

test('the style leaves the closing animation of the bar alone',()=>{
  const rule=vm.runInContext('COMPOSE_NOTICES_CSS',scope).match(/notification-message\[value="gm-hidden-recipient"\]\{([^}]*)\}/)[1];
  assert.doesNotMatch(rule,/!important/);
});
