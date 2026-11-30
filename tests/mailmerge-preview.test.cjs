const {test}=require('node:test');
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync('thunder-g/mailmerge-preview.js','utf8');
function scope(){const value={};vm.createContext(value);vm.runInContext(source,value);return value;}
test('embedded snapshot reads live subject, recipients, both body forms and attachment metadata without saving',()=>{
 const s=scope();let recipients=0;
 const value=s.mailMergePreviewSnapshot({gMsgCompose:{composeHTML:true,compFields:{from:'sender@example.org',to:'{{Email}}',cc:'copy@example.org',subject:'old',headerNames:['List-Id','X-Other'],getHeader:()=> 'test.example.org'}},Recipients2CompFields(){recipients++},GetCurrentEditor:()=>({outputToString:type=>type==='text/html'?'<b>Hello {{Name}}</b>':'Hello {{Name}}'}),document:{getElementById:()=>({value:'Hello {{Name}}'})},gAttachmentBucket:{itemChildren:[{attachment:{name:'report.pdf',size:100}}]}});
 assert.equal(recipients,1);assert.equal(value.details.subject,'Hello {{Name}}');assert.equal(value.details.plainTextBody,'Hello {{Name}}');assert.equal(value.attachments[0].name,'report.pdf');assert.equal(value.headers.length,1);
 assert.throws(()=>s.mailMergePreviewSnapshot({}),/not ready/);
});
test('sample values are serialized as data and snapshot adapter has no send, save, file or network APIs',async()=>{
 const s=scope(),snapshot={details:{subject:'Hello {{Name}}'},attachments:[{name:'file.pdf'}],headers:[]};
 const child=vm.createContext({});vm.runInContext(s.mailMergePreviewProgram(snapshot,{Name:'</script>"; globalThis.executed=true; //'}),child);
 assert.equal(child.executed,undefined);assert.equal(child.messenger.compose.sendMessage,undefined);assert.equal(child.messenger.compose.saveMessage,undefined);assert.equal(child.messenger.compose.getAttachmentFile,undefined);
 assert.equal(child.fetch,undefined);assert.equal(child.Components,undefined);
 const read=await child.messenger.compose.getComposeDetails(1);read.subject='modified';assert.equal(snapshot.details.subject,'Hello {{Name}}');
 await assert.rejects(child.messenger.compose.getComposeDetails(2),/Unknown draft/);
});
test('prototype uses installed engine draft-reader and substitution entry points, not a separate imitation',async()=>{
 const s=scope();const child=vm.createContext({});vm.runInContext(s.mailMergePreviewProgram({details:{from:'me',to:['{{Email}}'],cc:[],bcc:[],replyTo:[],subject:'Hi {{Name}}',plainTextBody:'Hello {{Name}}'},attachments:[],headers:[]},{Email:'test@example.org',Name:'Alex'}),child);
 vm.runInContext(`var reads=0,substitutions=0;var compose={async init(){reads++;this.details=await messenger.compose.getComposeDetails(1);this.details.attachments=await messenger.compose.listAttachments(1);this.extras=await messenger.mailmerge.compose.headers(1)}};var mailmerge={utils:{substitute(value,row){substitutions++;return value.replace(/{{(.*?)}}/g,(_,key)=>row[key] || '')}}};`,child);
 const program=vm.runInContext('MAIL_MERGE_PREVIEW_RESULT',s);
 const result=JSON.parse(await vm.runInContext(program,child));
 assert.equal(child.reads,1);assert.ok(child.substitutions>0);assert.equal(result.subject,'Hi Alex');assert.equal(result.to[0],'test@example.org');assert.equal(result.body,'Hello Alex');
});
test('sample data rejects arrays, nested objects and excessive payloads',()=>{
 const s=scope();for(const row of [null,[],{Name:{}},{Name:'x'.repeat(20000)}])assert.throws(()=>s.mailMergePreviewProgram({},row));
});

test('CSV imports BOM headers, quoted separators, doubled quotes and multiline fields',()=>{
 const s=scope();const csv=s.mailMergePreviewCsv('\uFEFFEmail,FirstName,Note\r\nalex@example.org,Alex,"Hello, ""Alex""\r\nsecond line"\r\nsam@example.org,Sam,Plain\r\n');
 assert.deepEqual(Array.from(csv.headers),['Email','FirstName','Note']);assert.equal(csv.rows.length,2);
 assert.equal(csv.rows[0].Note,'Hello, "Alex"\r\nsecond line');assert.equal(csv.rows[1].Email,'sam@example.org');assert.equal(csv.delimiter,',');
});
test('CSV automatically detects semicolon and tab separators and accepts explicit choice',()=>{
 const s=scope();for(const separator of [';','\t']){
  const csv=s.mailMergePreviewCsv(['Email','FirstName'].join(separator)+'\n'+['alex@example.org','Alex'].join(separator));
  assert.equal(csv.delimiter,separator);assert.equal(csv.rows[0].FirstName,'Alex');
 }
 assert.equal(s.mailMergePreviewCsv('Email;Note\nx@example.org;"a,b"',';').rows[0].Note,'a,b');
});
test('CSV handles blank lines and trailing empty fields without losing rows',()=>{
 const csv=scope().mailMergePreviewCsv('\nEmail,Name\n\nx@example.org,\n\ny@example.org,Sam\n');
 assert.equal(csv.rows.length,2);assert.equal(csv.rows[0].Name,'');assert.equal(csv.rows[1].Name,'Sam');
});
test('CSV rejects ambiguous headers, malformed quoting, mismatched rows and oversized input',()=>{
 const s=scope();for(const value of ['Email,Email\nx,y','Email,\nx,y','Email,Name\nx','Email,Name\nx,"unclosed','Email,Name\nx,"quoted"junk','Email,Name\nx,ab"cd','Email,Name\n'])assert.throws(()=>s.mailMergePreviewCsv(value,','));
 assert.throws(()=>s.mailMergePreviewCsv('x'.repeat(2097153)),/2 MB/);
 assert.throws(()=>s.mailMergePreviewCsv('Name\n'+ 'x'.repeat(16385)),/size limit/);
 assert.throws(()=>s.mailMergePreviewCsv('Name\n'+'x\n'.repeat(10001)),/10,000/);
 assert.throws(()=>s.mailMergePreviewCsv(Array.from({length:101},(_,i)=>'C'+i).join(',')),/100 columns/);
});
test('CSV column names remain data even when they match object prototype keys',()=>{
 const s=scope(),csv=s.mailMergePreviewCsv('__proto__,constructor,Name\nvalue,other,Alex');
 assert.equal(csv.rows[0].__proto__,'value');assert.equal(csv.rows[0].constructor,'other');
 const child=vm.createContext({});vm.runInContext(s.mailMergePreviewProgram({details:{},attachments:[],headers:[]},csv.rows[0]),child);
 assert.equal(child.sample.__proto__,'value');assert.equal(Object.prototype.hasOwnProperty.call(child.sample,'__proto__'),true);
});
test('CSV decoding honors UTF BOMs and selected legacy encoding',()=>{
 const s=scope();s.TextDecoder=TextDecoder;
 assert.equal(s.decodeMailMergePreviewCsv(Uint8Array.from([0xef,0xbb,0xbf,65,44,66])),'A,B');
 assert.equal(s.decodeMailMergePreviewCsv(Uint8Array.from([0xff,0xfe,65,0,44,0,66,0])),'A,B');
 assert.equal(s.decodeMailMergePreviewCsv(Uint8Array.from([0xfe,0xff,0,65,0,44,0,66])),'A,B');
 assert.equal(s.decodeMailMergePreviewCsv(Uint8Array.from([0x63,0x61,0x66,0xe9]),'windows-1252'),'café');
 assert.throws(()=>s.decodeMailMergePreviewCsv(Uint8Array.from([0xff])));
});

test('CSV picker is anchored to the main window, reads only the selected file and handles cancellation',async()=>{
 const s=scope();let anchor,path;const main={browsingContext:{id:'main'}};
 const picker={init(value){anchor=value},appendFilter(){},appendFilters(){},file:{path:'/selected/list.csv',leafName:'list.csv',fileSize:12},open(callback){callback(0)}};
 s.Cc={'@mozilla.org/filepicker;1':{createInstance:()=>picker}};s.Ci={nsIFilePicker:{modeOpen:0,filterAll:1,returnOK:0}};s.gmText=text=>text;
 const owner={browsingContext:{topChromeWindow:main},IOUtils:{async read(value){path=value;return Uint8Array.from([65,10,66])}}};
 const file=await s.pickMailMergePreviewCsv(owner);assert.equal(anchor,main.browsingContext);assert.equal(path,'/selected/list.csv');assert.equal(file.name,'list.csv');
 picker.open=callback=>callback(1);assert.equal(await s.pickMailMergePreviewCsv(owner),null);
 picker.open=callback=>callback(0);picker.file.fileSize=2097153;await assert.rejects(s.pickMailMergePreviewCsv(owner),/2 MB/);
});
test('CSV controls preview each selected data row and preserve read-only sending boundary',async()=>{
 const s=scope(),nodes=[],calls=[];
 function element(tag){const n={tag,children:[],style:{},events:{},value:'',append(...children){for(const child of children){child.parentNode=this;this.children.push(child);if(this.tag==='select' && this.children.length===1)this.value=child.value}},setAttribute(){},addEventListener(type,fn){this.events[type]=fn},remove(){this.removed=true},showModal(){this.open=true},after(child){this.parentNode.append(child)}};nodes.push(n);return n;}
 const root=element('root'),toolbar=element('toolbar'),attach=element('attach');toolbar.append(attach);
 const doc={createElement:element,documentElement:root,getElementById:id=>id==='composeToolbar2'?toolbar:id==='button-attach'?attach:null};
 const native={document:doc},owner={document:doc};s.TextDecoder=TextDecoder;s.gmText=(text,...args)=>text.replace(/\$(\d+)/g,(_,i)=>args[Number(i)-1]);s.gmBindValue=(node,key,get)=>node[key]=get();
 s.mailMergePreviewProvider=()=>({version:'test'});s.mailMergePreviewSnapshot=()=>({});
 s.pickMailMergePreviewCsv=async()=>({name:'contacts.csv',bytes:new TextEncoder().encode('Email,FirstName\nalex@example.org,Alex\nsam@example.org,Sam')});
 s.runMailMergePreview=async(_snapshot,row)=>{calls.push({...row});return {version:'test',from:'me',to:[row.Email || ''],cc:[],bcc:[],replyTo:[],subject:row.FirstName || '',body:row.FirstName || '',attachments:[]}};
 const controller=s.installMailMergePreview(native,owner);nodes.find(n=>n.id==='gm-mailmerge-preview').events.click();await new Promise(setImmediate);
 await nodes.find(n=>n.tag==='button' && n.textContent==='Import CSV').events.click();await new Promise(setImmediate);
 assert.equal(calls.at(-1).FirstName,'Alex');
 nodes.find(n=>n.textContent==='Next row').events.click();await new Promise(setImmediate);assert.equal(calls.at(-1).FirstName,'Sam');assert.equal(nodes.find(n=>n.textContent==='Next row').disabled,true);
 nodes.find(n=>n.textContent==='Previous row').events.click();await new Promise(setImmediate);assert.equal(calls.at(-1).FirstName,'Alex');
 assert.equal(nodes.find(n=>n.tag==='textarea').readOnly,true);
 assert.ok(!nodes.some(n=>n.tag==='button' && /^Send/.test(n.textContent || '')));
 controller.close();assert.equal(nodes.find(n=>n.tag==='dialog').removed,true);
});
