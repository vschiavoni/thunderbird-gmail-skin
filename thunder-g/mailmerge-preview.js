// Read-only compatibility experiment. Installed Mail Merge code runs in an
// isolated principal with snapshot APIs only: no send, save, network or files.
function mailMergePreviewSnapshot(native){
  const compose=native.gMsgCompose,fields=compose?.compFields,editor=native.GetCurrentEditor?.();
  if(!fields || !editor)throw new Error('The composer is not ready.');
  native.Recipients2CompFields?.(fields);
  const list=value=>value?[String(value)]:[];
  const attachments=Array.from(native.gAttachmentBucket?.itemChildren || [],(item,index)=>({id:index,name:String(item.attachment?.name || ''),size:Number(item.attachment?.size) || 0}));
  const headers=Array.from(fields.headerNames || []).filter(name=>/^list-/i.test(name)).map(name=>({name,value:String(fields.getHeader(name))}));
  const plain=editor.outputToString('text/plain',0);
  const details={from:String(fields.from || native.gCurrentIdentity?.email || ''),to:list(fields.to),cc:list(fields.cc),bcc:list(fields.bcc),replyTo:list(fields.replyTo),
    subject:String(native.document.getElementById('msgSubject')?.value ?? fields.subject ?? ''),isPlainText:!compose.composeHTML,
    plainTextBody:plain,body:compose.composeHTML?editor.outputToString('text/html',0):plain};
  if(JSON.stringify({details,attachments,headers}).length>524288)throw new Error('This draft is too large for the preview prototype.');
  return {details,attachments,headers};
}
// Bounded RFC-style CSV parsing: quoted separators/newlines and doubled quotes.
function mailMergePreviewCsv(text,delimiter='auto'){
  text=String(text).replace(/^\uFEFF/,'');
  if(text.length>2097152)throw new Error('CSV exceeds the 2 MB prototype limit.');
  function parse(separator,firstOnly=false){
    const records=[];let row=[],cell='',quoted=false,afterQuote=false;
    const field=()=>{row.push(cell);cell='';afterQuote=false;if(!firstOnly && row.length>100)throw new Error('CSV has more than 100 columns.');};
    const record=()=>{field();if(row.some(value=>value.trim()))records.push(row);row=[];if(records.length>10001)throw new Error('CSV has more than 10,000 data rows.');};
    for(let i=0;i<text.length;i++){
      const char=text[i];
      if(quoted){if(char==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;afterQuote=true;}}else cell+=char;continue;}
      if(char===separator){field();continue;}
      if(char==='\r' || char==='\n'){if(char==='\r' && text[i+1]==='\n')i++;record();if(firstOnly && records.length)return records;continue;}
      if(afterQuote){if(char===' ' || char==='\t')continue;throw new Error('Unexpected text after a quoted CSV field.');}
      if(char==='"'){if(cell!=='')throw new Error('Quote inside an unquoted CSV field.');quoted=true;}else cell+=char;
    }
    if(quoted)throw new Error('CSV contains an unclosed quoted field.');
    if(cell || row.length || afterQuote)record();return records;
  }
  if(delimiter==='auto'){
    let best=0;delimiter=',';
    for(const candidate of [',',';','\t']){try{const count=parse(candidate,true)[0]?.length || 0;if(count>best){best=count;delimiter=candidate;}}catch(_){}}
  }
  if(![',',';','\t'].includes(delimiter))throw new Error('Unsupported CSV separator.');
  const records=parse(delimiter),headers=records.shift()?.map(value=>value.trim()) || [];
  if(!headers.length || headers.some(value=>!value))throw new Error('CSV needs a nonempty header for each column.');
  if(new Set(headers).size!==headers.length)throw new Error('CSV column headers must be unique.');
  if(!records.length)throw new Error('CSV contains no data rows.');
  const rows=records.map((values,index)=>{
    if(values.length!==headers.length)throw new Error('CSV row '+(index+2)+' has a different number of columns than the header.');
    const result=Object.create(null);headers.forEach((header,i)=>result[header]=values[i]);
    if(JSON.stringify(result).length>16384)throw new Error('CSV row '+(index+2)+' exceeds the preview size limit.');
    return result;
  });
  return {headers,rows,delimiter};
}
async function pickMailMergePreviewCsv(owner){
  const main=owner.browsingContext.topChromeWindow,picker=Cc['@mozilla.org/filepicker;1'].createInstance(Ci.nsIFilePicker);
  picker.init(main.browsingContext,gmText('Import CSV'),Ci.nsIFilePicker.modeOpen);
  picker.appendFilter(gmText('CSV files'),'*.csv;*.tsv');picker.appendFilters(Ci.nsIFilePicker.filterAll);
  const file=await new Promise(resolve=>picker.open(result=>resolve(result===Ci.nsIFilePicker.returnOK?picker.file:null)));
  if(!file)return null;
  if(file.fileSize>2097152)throw new Error('CSV exceeds the 2 MB prototype limit.');
  const bytes=await (owner.IOUtils || globalThis.IOUtils).read(file.path,{maxBytes:2097153});
  if(bytes.length>2097152)throw new Error('CSV exceeds the 2 MB prototype limit.');
  return {name:file.leafName,bytes};
}
function decodeMailMergePreviewCsv(bytes,encoding='utf-8'){
  if(bytes[0]===255 && bytes[1]===254)encoding='utf-16le';
  else if(bytes[0]===254 && bytes[1]===255)encoding='utf-16be';
  return new TextDecoder(encoding,{fatal:true}).decode(bytes);
}

function mailMergePreviewProgram(snapshot,row){
  if(!row || Array.isArray(row) || typeof row!=='object' || Object.keys(row).length>100 || Object.values(row).some(value=>!['string','number','boolean'].includes(typeof value)))throw new Error('Sample data must be one JSON object containing text, numbers or booleans.');
  if(JSON.stringify(row).length>16384)throw new Error('Sample data is too large.');
  // All values enter the sandbox as serialized data, never executable source.
  return `var snapshot=${JSON.stringify(snapshot)}, sample=JSON.parse(${JSON.stringify(JSON.stringify(row))});
    var window={location:{href:'preview?1'}};
    var document={addEventListener(){},getElementById(id){if(id==='mailmerge-dialog-source')return {value:'JSON'};throw new Error('Unsupported preview control: '+id)}};
    var messenger={compose:{async getComposeDetails(id){if(id!==1)throw new Error('Unknown draft');return JSON.parse(JSON.stringify(snapshot.details))},async listAttachments(id){if(id!==1)throw new Error('Unknown draft');return JSON.parse(JSON.stringify(snapshot.attachments))}},mailmerge:{compose:{async headers(id){if(id!==1)throw new Error('Unknown draft');return {listHeaders:snapshot.headers}}}}};`;
}
const MAIL_MERGE_PREVIEW_RESULT=`(async()=>{
  if(typeof compose?.init!=='function' || typeof mailmerge?.utils?.substitute!=='function')throw new Error('This Mail Merge version has an unsupported preview interface.');
  await compose.init();
  const details=compose.details,sub=value=>mailmerge.utils.substitute(String(value || ''),sample);
  return JSON.stringify({from:sub(details.from),to:details.to.map(sub),cc:details.cc.map(sub),bcc:details.bcc.map(sub),replyTo:details.replyTo.map(sub),subject:sub(details.subject),body:sub(details.plainTextBody),attachments:details.attachments,listHeaders:compose.extras.listHeaders});
})()`;
function mailMergePreviewProvider(){
  return typeof ExtensionParent!=='undefined'?ExtensionParent.GlobalManager.extensionMap.get('mailmerge@example.net'):null;
}
async function runMailMergePreview(snapshot,row){
  const provider=mailMergePreviewProvider();if(!provider)throw new Error('Enable Mail Merge before opening its preview.');
  const program=mailMergePreviewProgram(snapshot,row);
  const {NetUtil}=ChromeUtils.importESModule('resource://gre/modules/NetUtil.sys.mjs');
  const uri=provider.rootURI.resolve('content/dialog.js');
  const source=await new Promise((resolve,reject)=>NetUtil.asyncFetch({uri,loadUsingSystemPrincipal:true},(stream,status)=>{
    try{if(!Components.isSuccessCode(status))throw new Error('Could not read installed Mail Merge code.');if(stream.available()>1048576)throw new Error('Mail Merge code exceeds prototype limits.');resolve(NetUtil.readInputStreamToString(stream,stream.available(),{charset:'UTF-8'}));}catch(error){reject(error);}finally{stream.close();}
  }));
  const utils=Components.utils;
  const sandbox=utils.Sandbox(Services.scriptSecurityManager.createNullPrincipal({}),{sandboxName:'Thunder-G Mail Merge read-only preview',wantXrays:true});
  try{
    utils.evalInSandbox(program,sandbox);
    utils.evalInSandbox(source,sandbox,'latest',uri,1);
    const result=JSON.parse(await utils.evalInSandbox(MAIL_MERGE_PREVIEW_RESULT,sandbox));
    return {version:provider.version,...result};
  }finally{utils.nukeSandbox(sandbox);}
}
function installMailMergePreview(native,owner){
  const toolbar=native.document.getElementById('composeToolbar2');
  if(!toolbar || !mailMergePreviewProvider())return {close(){}};
  const button=native.document.createElement('button');button.type='button';button.id='gm-mailmerge-preview';
  gmBindValue(button,'textContent',()=>gmText('Mail Merge preview'));gmBindValue(button,'title',()=>gmText('Preview only — no messages are sent'));
  button.style.cssText='appearance:none;font:inherit;color:inherit;border:0;border-radius:16px;padding:6px 10px;background:transparent;cursor:pointer;';
  native.document.getElementById('button-attach')?.after(button);if(!button.parentNode)toolbar.append(button);
  const doc=owner.document;let dialog=null,closed=false,ticket=0,importTicket=0;
  const dismiss=()=>{ticket++;importTicket++;dialog?.remove();dialog=null;button.disabled=false;};
  button.addEventListener('click',()=>{
    if(dialog || closed)return;
    dialog=doc.createElement('dialog');dialog.setAttribute('aria-label',gmText('Mail Merge preview'));
    dialog.style.cssText='width:min(680px,90vw);max-height:85vh;box-sizing:border-box;overflow:auto;border:1px solid #dadce0;border-radius:16px;padding:24px;background:light-dark(#fff,#202124);color:inherit;font:14px/1.5 Arial,sans-serif;';
    const add=(tag,value)=>{const node=doc.createElement(tag);node.textContent=value;dialog.append(node);return node;};
    add('h2',gmText('Mail Merge preview'));add('p',gmText('Preview only — no messages are sent'));
    add('p',gmText('Uses the installed Mail Merge engine. Import a CSV or enter sample data. No messages are sent.'));
    const label=add('label',gmText('Sample data (one JSON object)')),input=doc.createElement('textarea');input.value='{}';input.rows=4;input.style.cssText='display:block;box-sizing:border-box;width:100%;font:13px monospace;';label.append(input);
    let csv=null,csvFile=null,rowIndex=0;
    const controls=add('div','');controls.style.cssText='display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-block:12px;';
    const control=(tag,label)=>{const node=doc.createElement(tag);node.textContent=label;controls.append(node);return node;};
    const importButton=control('button',gmText('Import CSV'));importButton.type='button';
    const separatorLabel=control('label',gmText('Separator')),separator=doc.createElement('select');separatorLabel.append(separator);
    for(const [value,name] of [['auto','Automatic'],[',','Comma'],[';','Semicolon'],['\t','Tab']]){const option=doc.createElement('option');option.value=value;option.textContent=gmText(name);separator.append(option);}
    const encodingLabel=control('label',gmText('Encoding')),encoding=doc.createElement('select');encodingLabel.append(encoding);
    for(const [value,name] of [['utf-8','UTF-8'],['windows-1252','Windows-1252'],['utf-16le','UTF-16 LE'],['utf-16be','UTF-16 BE']]){const option=doc.createElement('option');option.value=value;option.textContent=name;encoding.append(option);}
    const previous=control('button',gmText('Previous row')),rowLabel=control('label',gmText('CSV row')),rowNumber=doc.createElement('input'),next=control('button',gmText('Next row'));
    previous.type=next.type='button';rowNumber.type='number';rowNumber.min='1';rowNumber.value='1';rowNumber.style.width='5em';rowLabel.append(rowNumber);
    const jsonButton=control('button',gmText('Use sample JSON'));jsonButton.type='button';
    const columnsHint=add('p',gmText('The first CSV row supplies variable names. Use {{ColumnName}} in your draft, then select a data row to preview.'));
    const fileStatus=add('p','');fileStatus.setAttribute('role','status');
    function rowControls(){previous.disabled=!csv || rowIndex===0;next.disabled=!csv || rowIndex===csv.rows.length-1;rowNumber.disabled=!csv;rowNumber.max=String(csv?.rows.length || 1);rowNumber.value=String(rowIndex+1);input.readOnly=!!csv;jsonButton.disabled=!csv;}
    function selectRow(index){rowIndex=Math.max(0,Math.min(csv.rows.length-1,index));input.value=JSON.stringify(csv.rows[rowIndex],null,2);rowControls();preview();}
    function readCsv(){
      if(!csvFile)return;
      try{const parsed=mailMergePreviewCsv(decodeMailMergePreviewCsv(csvFile.bytes,encoding.value),separator.value);csv=parsed;fileStatus.textContent=gmText('$1 — $2 rows; columns: $3',csvFile.name,String(csv.rows.length),csv.headers.join(', '));selectRow(0);}
      catch(error){ticket++;csv=null;rowControls();output.textContent='';status.textContent=String(error.message || error);fileStatus.textContent=csvFile.name;}
    }
    previous.addEventListener('click',()=>selectRow(rowIndex-1));next.addEventListener('click',()=>selectRow(rowIndex+1));
    rowNumber.addEventListener('change',()=>{const value=Number(rowNumber.value);if(csv && Number.isInteger(value) && value>=1 && value<=csv.rows.length)selectRow(value-1);else rowControls();});
    jsonButton.addEventListener('click',()=>{importTicket++;csv=null;csvFile=null;fileStatus.textContent='';rowIndex=0;rowControls();preview();});
    for(const node of [separator,encoding])node.addEventListener('change',readCsv);
    importButton.addEventListener('click',async()=>{
      const attempt=++importTicket;importButton.disabled=true;
      try{const file=await pickMailMergePreviewCsv(owner);if(closed || !dialog || attempt!==importTicket || !file)return;csvFile=file;readCsv();}
      catch(error){if(dialog && attempt===importTicket)status.textContent=String(error.message || error);}
      finally{if(dialog && attempt===importTicket)importButton.disabled=false;}
    });
    rowControls();
    const status=add('p','');status.setAttribute('role','status');
    const output=add('pre','');output.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.5 Arial,sans-serif;user-select:text;';
    const refresh=add('button',gmText('Refresh preview')),close=add('button',gmText('Close'));refresh.type=close.type='button';close.addEventListener('click',dismiss);dialog.addEventListener('cancel',event=>{event.preventDefault();dismiss();});
    async function preview(){
      const attempt=++ticket;refresh.disabled=true;status.textContent=gmText('Reading embedded draft…');output.textContent='';
      try{
        const result=await runMailMergePreview(mailMergePreviewSnapshot(native),JSON.parse(input.value));
        if(closed || !dialog || attempt!==ticket)return;
        status.textContent=gmText('Read successfully by Mail Merge $1',result.version);
        output.textContent=[['From',result.from],['To',result.to.join(', ')],['Cc',result.cc.join(', ')],['Bcc',result.bcc.join(', ')],['Reply-To',result.replyTo.join(', ')],['Subject',result.subject],['Attachments',result.attachments.map(item=>`${item.name} (${item.size} bytes)`).join(', ')]].filter(([,value])=>value).map(([key,value])=>gmText(key)+': '+value).join('\n')+'\n\n'+result.body;
      }catch(error){if(!closed && dialog && attempt===ticket)status.textContent=String(error.message || error);}
      finally{if(dialog && attempt===ticket)refresh.disabled=false;}
    }
    refresh.addEventListener('click',preview);doc.documentElement.append(dialog);dialog.showModal();preview();
  });
  return {close(){closed=true;dismiss();button.remove();}};
}
