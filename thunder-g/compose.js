// Never insert composer HTML into chrome. Copy only passive, bounded content.
const sentRichTags=new Set('div p br span b strong i em u s strike sub sup pre code blockquote ul ol li table tbody thead tfoot tr td th hr a img h1 h2 h3 h4 h5 h6'.split(' '));
function sentRichLink(value) {
  const link=String(value || '').trim();
  return /^(https?:\/\/|mailto:)/i.test(link) && !/[\x00-\x20\x7f]/.test(link)?link:'';
}
function sentRichStyle(style) {
  const result={};
  for(const key of ['color','background-color','font-family','font-size','font-weight','font-style','text-decoration','text-align','white-space']) {
    const value=style?.getPropertyValue?.(key) || '';
    if(value.length<=160 && /^[a-zA-Z0-9 #(),.%"'\-]+$/.test(value) && !/url|var|expression|important/i.test(value))result[key]=value;
  }
  return result;
}
function captureSentRichContent(editor) {
  const root=editor?.document?.body;if(!root)return null;
  let count=0,characters=0,imageBytes=0;
  function copy(node,depth=0) {
    if(++count>10000 || depth>40)throw Error('Snapshot limit');
    if(node.nodeType===3){characters+=node.nodeValue.length;if(characters>1000000)throw Error('Snapshot limit');return {text:node.nodeValue};}
    if(node.nodeType!==1)return null;
    const originalTag=String(node.localName || '').toLowerCase(),tag=originalTag==='font'?'span':originalTag;
    if(!sentRichTags.has(tag))return null;
    if(tag==='img') {
      let src='';
      try {
        const width=node.naturalWidth,height=node.naturalHeight;
        if(!node.complete || !width || !height || width*height>4000000)throw Error('Image unavailable');
        const canvas=node.ownerDocument.createElement('canvas');canvas.width=width;canvas.height=height;
        canvas.getContext('2d').drawImage(node,0,0);src=canvas.toDataURL('image/png');
        if(src.length>2800000 || (imageBytes+=src.length)>8000000)throw Error('Image limit');
      }catch(_){return {text:node.getAttribute('alt') || '[Inline image — see saved view]'};}
      return {tag,src,alt:node.getAttribute('alt') || ''};
    }
    const item={tag,style:sentRichStyle(node.style),children:Array.from(node.childNodes || [],child=>copy(child,depth+1)).filter(Boolean)};
    if(originalTag==='font'){
      const legacy={'color':node.getAttribute('color') || '', 'font-family':node.getAttribute('face') || '', 'font-size':({'1':'10px','2':'13px','3':'16px','4':'18px','5':'24px','6':'32px','7':'48px'})[node.getAttribute('size')] || ''};
      Object.assign(item.style,sentRichStyle({getPropertyValue:key=>legacy[key]}));
    }
    if(tag==='a')item.href=sentRichLink(node.getAttribute('href'));
    return item;
  }
  try{return {tag:'div',style:sentRichStyle(root.style),children:Array.from(root.childNodes,child=>copy(child)).filter(Boolean)}}catch(_){return null;}
}
function renderSentRichContent(doc,snapshot,openLink) {
  let count=0,characters=0,imageBytes=0;
  function render(item,depth=0) {
    if(!item || ++count>10000 || depth>40)throw Error('Snapshot limit');
    if(typeof item.text==='string'){characters+=item.text.length;if(characters>1000000)throw Error('Snapshot limit');return doc.createTextNode(item.text);}
    if(!sentRichTags.has(item.tag))throw Error('Unsupported snapshot tag');
    const node=doc.createElement(item.tag);
    for(const [key,value] of Object.entries(sentRichStyle({getPropertyValue:key=>item.style?.[key]})))node.style.setProperty(key,value);
    if(item.tag==='img'){
      if(typeof item.src!=='string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(item.src) || item.src.length>2800000 || (imageBytes+=item.src.length)>8000000)throw Error('Unsafe image');
      node.setAttribute('src',item.src);node.setAttribute('alt',String(item.alt || ''));node.style.maxWidth='100%';node.style.height='auto';
    }else if(item.tag==='a'){
      const href=sentRichLink(item.href);
      if(href){node.setAttribute('href',href);node.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();openLink(href);});}
    }
    for(const child of item.children || [])node.append(render(child,depth+1));
    return node;
  }
  try {const node=render(snapshot);node.className='gm-sent-rich-content';return node;}catch(_){return null;}
}

/* Use Thunderbird's draft machinery, including account folders and attachments. */
function createComposeAutosave(prefs) {
  const names = ['mail.compose.autosave','mail.compose.autosaveinterval'];
  const snapshotKey = 'extensions.thunderg.composeAutosaveSnapshot';
  const originals = new Map(), applied = new Map();
  const saved = prefs.getStringPref(snapshotKey,'');
  if (saved) {
    const values = JSON.parse(saved);
    if (!Array.isArray(values) || values.length !== 2 || values.some((item,index) =>
      item[0] !== names[index] || typeof item[1]?.user !== 'boolean' ||
      typeof item[1]?.value !== (index === 0 ? 'boolean' : 'number'))) throw new Error(gmText("Invalid autosave snapshot"));
    for (const [name,value] of values) originals.set(name,value);
  }
  let closed = false;
  function read(name) {
    return name === names[0] ? prefs.getBoolPref(name) : prefs.getIntPref(name);
  }
  return {
    set(enabled, minutes) {
      if (closed) return;
      minutes = Number.isInteger(minutes) && minutes >= 1 && minutes <= 30 ? minutes : 1;
      for (const name of names) {
        if (!originals.has(name)) originals.set(name,{user:prefs.prefHasUserValue(name),value:read(name)});
      }
      // Save originals before touching native preferences, also across restarts.
      prefs.setStringPref(snapshotKey,JSON.stringify([...originals]));
      prefs.setBoolPref(names[0],enabled === true);
      prefs.setIntPref(names[1],minutes);
      applied.set(names[0],enabled === true); applied.set(names[1],minutes);
    },
    close() {
      if (closed) return; closed = true;
      for (const [name,previous] of originals) {
        // Preserve preferences changed independently while the extension ran.
        if (read(name) !== applied.get(name)) continue;
        if (!previous.user) prefs.clearUserPref(name);
        else if (name === names[0]) prefs.setBoolPref(name,previous.value);
        else prefs.setIntPref(name,previous.value);
      }
      prefs.clearUserPref(snapshotKey);
    }
  };
}

var changeAutosaveEnabled=true;
var changeAutosaveInterval=0;
var changeAutosaveControllers=new Set();
function configureChangeAutosave(enabled,mode='auto',minutes=1) {
  changeAutosaveInterval=mode==='fixed' && [1,2,5,10].includes(minutes)?minutes*60000:0;
  changeAutosaveEnabled=enabled===true;
  for(const controller of changeAutosaveControllers)controller.setEnabled(changeAutosaveEnabled);
}
var initialComposeText=new WeakMap();
function composePlainText(native) {
  const editor=native.GetCurrentEditor?.();
  return editor?.outputToString?.('text/plain',0) ?? editor?.document?.body?.textContent ?? '';
}
function hasWrittenDraftText(before,after) {
  let start=0,end=0;
  while(start<before.length && start<after.length && before[start]===after[start])start++;
  while(end<before.length-start && end<after.length-start && before[before.length-1-end]===after[after.length-1-end])end++;
  return after.slice(start,after.length-end).trim().length>0;
}
function shouldSaveDraft(native) {
  // Existing drafts must keep accepting deletions, including clearing the body.
  if(native.gMsgCompose?.compFields?.draftId)return true;
  return hasWrittenDraftText(initialComposeText.get(native) ?? composePlainText(native),composePlainText(native));
}
// Changes reset a one-shot idle delay; an untouched editor never schedules saves.
function installChangeDrivenAutosave(native,clock,modes=Ci.nsIMsgCompDeliverMode,delay=1500) {
  const compose=native.gMsgCompose,documents=[...new Set([native.document,native.GetCurrentEditor?.()?.document].filter(Boolean))];
  let timer=null,closed=false,enabled=changeAutosaveEnabled,pending=false,composing=false,revision=0,savedRevision=0;
  initialComposeText.set(native,composePlainText(native));
  let originalInterval=native.gAutoSaveInterval;
  function cancel(){if(timer!==null){clock.clearTimeout(timer);timer=null}}
  function stopPeriodic(){if(native.gAutoSaveTimeout){native.clearTimeout(native.gAutoSaveTimeout);native.gAutoSaveTimeout=null}native.gAutoSaveInterval=0}
  stopPeriodic();
  function startupDone(){if(native.gAutoSaveInterval>0)originalInterval=native.gAutoSaveInterval;stopPeriodic()}
  native.addEventListener('compose-startup-done',startupDone);
  function schedule(){if(!changeAutosaveInterval)cancel();if(timer===null && !closed && enabled && !composing && revision>savedRevision)timer=clock.setTimeout(save,changeAutosaveInterval || delay)}
  async function save(){
    timer=null;
    if(closed || !enabled || composing || revision<=savedRevision)return;
    if(native.gSendOperationInProgress)return;
    if(pending || native.gSaveOperationInProgress || native.gWindowLocked || native.gNumUploadingAttachments){schedule();return}
    if(!native.gContentChanged && !compose.bodyModified){savedRevision=revision;return}
    if(!shouldSaveDraft(native))return;
    pending=true;const version=revision;
    try {await native.GenericSendMessage(modes.AutoSaveAsDraft);native.gAutoSaveKickedIn=true}
    catch(error){pending=false;console.warn('Thunder-G: automatic draft save failed.',error);return}
    // ComposeProcessDone is the authority for completion, not invocation.
    if(closed)return;
    if(!pending && revision>version)schedule();
  }
  let savingRevision=0;
  function sending(event){
    if([modes.SaveAsDraft,modes.AutoSaveAsDraft].includes(event.detail?.msgType)){pending=true;savingRevision=revision;cancel()}
    else cancel();
  }
  const listener={NotifyComposeFieldsReady(){},NotifyComposeBodyReady(){},SaveInFolderDone(){},ComposeProcessDone(result){
    if(closed || !pending)return;pending=false;
    if(result===0){savedRevision=savingRevision;schedule()}
  }};
  function edited(event){
    if(closed || ((event.type==='input' || event.type==='change') && event.isTrusted===false))return;
    revision++;if(event.isComposing)composing=true;schedule();
  }
  function compositionStart(){composing=true;cancel()}
  function compositionEnd(){composing=false;schedule()}
  const changes=['input','change','attachments-added','attachments-removed','attachment-renamed','compose-from-changed'];
  for(const doc of documents){for(const name of changes)doc.addEventListener(name,edited,true);doc.addEventListener('compositionstart',compositionStart,true);doc.addEventListener('compositionend',compositionEnd,true)}
  native.addEventListener('compose-send-message',sending);compose.RegisterStateListener(listener);
  const controller={setEnabled(value){enabled=value===true;cancel();if(enabled)schedule()},close(){
    if(closed)return;closed=true;cancel();changeAutosaveControllers.delete(controller);
    for(const doc of documents){for(const name of changes)doc.removeEventListener(name,edited,true);doc.removeEventListener('compositionstart',compositionStart,true);doc.removeEventListener('compositionend',compositionEnd,true)}
    native.removeEventListener('compose-startup-done',startupDone);native.removeEventListener('compose-send-message',sending);compose.UnregisterStateListener(listener);
    if(!native.closed && originalInterval>0){native.gAutoSaveInterval=originalInterval;native.gAutoSaveTimeout=native.setTimeout(native.AutoSave,originalInterval)}
  }};
  changeAutosaveControllers.add(controller);return controller;
}
function installNativeChangeAutosave(native) {
  const shortcuts=typeof installGmailComposeShortcuts==='function'?installGmailComposeShortcuts(native):null;
  let controller=null,bodySheet=null,closed=false;
  function ready() {
    if (closed || controller || !native.gMsgCompose || !native.GetCurrentEditor?.()) return;
    bodySheet = styleComposeBody(native);
    controller = installChangeDrivenAutosave(native,native);
  }
  native.addEventListener('compose-startup-done',ready);ready();
  return {close(){
    closed=true;
    shortcuts?.close();
    native.removeEventListener('compose-startup-done',ready);
    bodySheet?.close();
    controller?.close();
  }};
}

// Keep the full native compose document alive independently of conversation navigation.
var inlineReplyEnabled=false;
var languageToolTrial=false;
const languageToolSettingListeners=new Set();
function setLanguageToolTrialEnabled(enabled){
  languageToolTrial=enabled===true;
  for(const refresh of languageToolSettingListeners)refresh();
}
const languageToolLanguages=Object.freeze({fr:{name:'French'},'en-US':{name:'English (US)'},it:{name:'Italian'}});
function languageToolLanguage(language){
  if(!Object.prototype.hasOwnProperty.call(languageToolLanguages,language))throw Error(gmText('Choose French, English or Italian from the language list.'));
  return languageToolLanguages[language];
}
// Manual-only: the caller runs this after the user clicks Check.
function languageToolDocument(native){
  const content=native?.GetCurrentEditorElement?.()?.contentDocument;
  if(!content?.body || !native?.gMsgCompose?.editor)throw Error(gmText('The editor is not ready.'));
  return content;
}
function languageToolChunks(text,maxBytes=18000){
  const chunks=[];let start=0;
  while(start<text.length){
    let end=start,bytes=0,boundary=start;
    while(end<text.length){const cp=text.codePointAt(end),size=cp>0xffff?4:cp>0x7ff?3:cp>0x7f?2:1;if(bytes+size>maxBytes)break;bytes+=size;end+=cp>0xffff?2:1;if(/\s/.test(text[end-1]))boundary=end;}
    if(end===start)throw Error(gmText('The text cannot be split into request-sized parts.'));
    if(end<text.length && boundary>start+(end-start)/2)end=boundary;
    chunks.push({offset:start,text:text.slice(start,end)});start=end;
  }
  return chunks;
}
const languageToolRequestTimes=[];
let languageToolRequestQueue=Promise.resolve();
function languageToolWait(ms,signal){
  if(signal?.aborted)return Promise.reject(Object.assign(Error('Cancelled'),{name:'AbortError'}));
  return new Promise((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(Object.assign(Error('Cancelled'),{name:'AbortError'}));};const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},ms);signal?.addEventListener('abort',abort,{once:true});});
}
// One explicit Check may require several requests. Share the public-service budget
// across composers and wait rather than burst past its per-minute limits.
function reserveLanguageToolRequest(text,signal){
  const bytes=encodeURIComponent(text).replace(/%[A-F\d]{2}/gi,'x').length;
  const job=languageToolRequestQueue.then(async()=>{
    for(;;){
      if(signal?.aborted)throw Object.assign(Error('Cancelled'),{name:'AbortError'});
      const now=Date.now();while(languageToolRequestTimes.length && languageToolRequestTimes[0].time<=now-61000)languageToolRequestTimes.shift();
      if(languageToolRequestTimes.length<19 && languageToolRequestTimes.reduce((sum,item)=>sum+item.bytes,0)+bytes<=72000){languageToolRequestTimes.push({time:now,bytes});return;}
      await languageToolWait(Math.max(1,languageToolRequestTimes[0].time+61000-now),signal);
    }
  });
  // Keep the queue ordered even if a waiting composer cancels. Its panel can
  // return immediately. The aborted job will skip quota when it reaches the front.
  languageToolRequestQueue=job.catch(()=>{});
  if(!signal)return job;
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(Object.assign(Error('Cancelled'),{name:'AbortError'}));
    if(signal.aborted){abort();return;}
    signal.addEventListener('abort',abort,{once:true});
    job.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}
function languageToolSensitive(native){
  return !!(native.gSendEncrypted || native.gIsRelatedToEncryptedOriginal ||
    native.gMsgCompose?.compFields?.composeSecure?.requireEncryptMessage);
}
async function checkLanguageToolText(native,request,signal,language='fr',progress=()=>{},reserve=reserveLanguageToolRequest,consent=null){
  languageToolLanguage(language);
  const content=languageToolDocument(native),text=languageToolSnapshot(content).text;
  if(!text.trim())throw Error(gmText('Write some text before clicking Check. No text was sent.'));
  const approved=languageToolSensitive(native) && consent?.(text)===true;
  const chunks=languageToolChunks(text),matches=[];
  const current=()=>{
    if(signal?.aborted)throw Object.assign(Error('Cancelled'),{name:'AbortError'});
    if(languageToolSensitive(native) && !approved)throw Error(gmText('Check stopped. Sending unencrypted text requires confirmation.'));
    if(languageToolDocument(native)!==content || languageToolSnapshot(content).text!==text)
      throw Error(gmText('The text changed while checking. Results were discarded.'));
  };
  for(let i=0;i<chunks.length;i++){
    const chunk=chunks[i];current();progress(i+1,chunks.length,'waiting');await reserve(chunk.text,signal);current();progress(i+1,chunks.length,'checking');
    const response=await request('https://api.languagetool.org/v2/check',{
      method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal,
      headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'language='+encodeURIComponent(language)+'&text='+encodeURIComponent(chunk.text)
    });
    if(!response.ok)throw Error(response.status===429?gmText('LanguageTool rate limit reached. Try again later.'):gmText('LanguageTool request failed ($1).',response.status));
    const data=await response.json();current();if(!Array.isArray(data.matches))throw Error(gmText('LanguageTool returned an invalid response.'));
    for(const m of data.matches.slice(0,50))if(m && Number.isInteger(m.offset) && Number.isInteger(m.length) && m.offset>=0 && m.length>0 && m.offset+m.length<=chunk.text.length)matches.push({
      offset:chunk.offset+m.offset,length:m.length,message:String(m.message || gmText('Suggestion')).slice(0,1000),spelling:m.rule?.issueType==='misspelling',
      replacements:(Array.isArray(m.replacements)?m.replacements:[]).map(r=>r?.value).filter(v=>typeof v==='string' && v.length<=200).slice(0,6)
    });
  }
  return {content,text,matches};
}
// Thunderbird inserts Filelink download URLs and forwarded headers into the body.
function languageToolExcluded(node,tag){
  if(['script','style','blockquote','template','noscript'].includes(tag) ||
     ['cloudAttachmentListRoot','cloudAttachmentList','cloudAttachmentListHeader'].includes(node.id) ||
     ['moz-signature','moz-cite-prefix','moz-quote-pre','moz-forward-container','moz-email-headers-table','cloudAttachmentItem']
       .some(name=>node.classList?.contains(name)) ||
     node.hidden || node.getAttribute?.('aria-hidden')==='true' || node.getAttribute?.('type')==='cite')return true;
  const style=node.ownerDocument?.defaultView?.getComputedStyle?.(node) || node.style;
  return style?.display==='none' || ['hidden','collapse'].includes(style?.visibility) ||
    style?.contentVisibility==='hidden' || style?.opacity==='0';
}
// Keep line breaks and an offset map back to the rich-text editor.
function languageToolSnapshot(content){
  let text='';const spans=[];
  const newline=()=>{if(text && !text.endsWith('\n'))text+='\n';};
  function visit(node){
    if(node.nodeType===3){const start=text.length;text+=node.textContent;spans.push({node,start,end:text.length});return;}
    if(node.nodeType!==1)return;
    const tag=node.localName?.toLowerCase();
    if(languageToolExcluded(node,tag)){newline();return;}
    if(tag==='br'){text+='\n';return;}
    const block=['div','p','blockquote','li','tr','h1','h2','h3','pre'].includes(tag);
    if(block)newline();for(const child of node.childNodes || [])visit(child);if(block)newline();
  }
  if(content.body.childNodes)for(const child of content.body.childNodes)visit(child);
  else {text=content.body.textContent;spans.push({node:content.body,start:0,end:text.length});}
  // Plain-text replies may lack semantic quote/signature elements.
  const raw=text,rawSpans=spans;let filtered='',spanIndex=0;const kept=[];let stopped=false;
  for(const line of raw.matchAll(/[^\n]*(?:\n|$)/g)){
    if(!line[0])continue;
    const value=line[0].replace(/\r?\n$/,'');
    if(/^\s*--[ \t]*$/.test(value) || /^\s*-{2,}\s*(?:Original Message|Forwarded message|Message d'origine|Messaggio originale|Messaggio inoltrato|Message transféré)/i.test(value)){stopped=true;}
    if(stopped || /^\s*>/.test(value) || /^(?:On .+wrote:|Le .+(?:écrit|ecrit)\s*:|Il .+scritto\s*:|Am .+schrieb.+:)\s*$/i.test(value))continue;
    const start=line.index,end=start+line[0].length,base=filtered.length;filtered+=line[0];
    while(spanIndex<rawSpans.length && rawSpans[spanIndex].end<=start)spanIndex++;
    for(let i=spanIndex;i<rawSpans.length && rawSpans[i].start<end;i++){const span=rawSpans[i],from=Math.max(start,span.start),to=Math.min(end,span.end);if(from<to)kept.push({node:span.node,start:base+from-start,end:base+to-start,nodeOffset:(span.nodeOffset || 0)+from-span.start});}
  }
  return {text:filtered,spans:kept};
}
function languageToolSpanAt(spans,offset){
  let lo=0,hi=spans.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(spans[mid].end<=offset)lo=mid+1;
    else hi=mid;
  }
  const span=spans[lo];
  return span && offset>=span.start ? span : null;
}
function languageToolTextRange(content,offset,length,snapshot=languageToolSnapshot(content)){
  const {spans,text}=snapshot;
  const first=languageToolSpanAt(spans,offset);
  const last=languageToolSpanAt(spans,offset+length-1);
  const splitsPair=i=>i>0 && text.codePointAt(i-1)>0xffff;
  if(!first || !last || splitsPair(offset) || splitsPair(offset+length))
    throw Error(gmText('This suggestion crosses an unsupported text boundary.'));
  // A DOM range spanning separate text runs can include an image, a link,
  // a quote or formatting that Range.toString() silently omits.
  const firstOffset=(first.nodeOffset || 0)+offset-first.start;
  const lastOffset=(last.nodeOffset || 0)+offset+length-last.start;
  if(first.node!==last.node || lastOffset-firstOffset!==length)
    throw Error(gmText('This suggestion crosses a formatting boundary. Edit it manually.'));
  const range=content.createRange();
  range.setStart(first.node,firstOffset);
  range.setEnd(last.node,lastOffset);
  return range;
}
function applyLanguageToolCorrection(native,session,match,replacement){
  const content=languageToolDocument(native);
  const snapshot=languageToolSnapshot(content);
  if(content!==session.content || snapshot.text!==session.text || !session.matches.includes(match) || !match.replacements.includes(replacement))
    throw Error('The text changed. Click Check again before applying suggestions.');
  const range=languageToolTextRange(content,match.offset,match.length,snapshot);
  const editor=native.GetCurrentEditor();
  native.GetCurrentEditorElement().contentWindow.focus();
  editor.selection.removeAllRanges();editor.selection.addRange(range);
  editor.beginTransaction();try{editor.insertText(replacement);}finally{editor.endTransaction();}
  const oldEnd=match.offset+match.length,delta=replacement.length-match.length;
  // Some native editor transactions normalize whitespace or split text runs.
  // Never shift pending suggestions against text we only expected to insert.
  session.text=session.text.slice(0,match.offset)+replacement+session.text.slice(oldEnd);
  if(languageToolSnapshot(content).text!==session.text){
    session.matches=[];
    throw Error(gmText('The editor changed the text. Check again or use Undo in the editor.'));
  }
  session.matches=session.matches.filter(m=>m!==match && (m.offset+m.length<=match.offset || m.offset>=oldEnd));
  for(const m of session.matches)if(m.offset>=oldEnd)m.offset+=delta;
}
// Translate the editor's viewport rectangles through the embedded frame chain.
function languageToolOuterRect(rect,source,target){
  let left=rect.left,top=rect.top,width=rect.width,height=rect.height;
  for(let win=source;win && win!==target;){
    const frame=win.frameElement || win.browsingContext?.embedderElement;if(!frame)throw Error('The editor frame is unavailable.');
    const box=frame.getBoundingClientRect(),sx=box.width/(frame.offsetWidth || box.width),sy=box.height/(frame.offsetHeight || box.height);
    left=box.left+(left+(frame.clientLeft || 0))*sx;top=box.top+(top+(frame.clientTop || 0))*sy;width*=sx;height*=sy;win=frame.ownerDocument.defaultView;
  }
  return {left,top,width,height,right:left+width,bottom:top+height};
}
// Native Thunderbird buttons impose minimum sizes; reset every competing rule.
function languageToolPopupButtonStyle(css){return 'all:unset!important;'+css.split(';').filter(Boolean).map(rule=>rule+'!important;').join('');}
function styleLanguageToolPopupButton(button){
  button.addEventListener('pointerenter',()=>button.style.setProperty('background-color','light-dark(#f1f3f4,#3c4043)','important'));
  button.addEventListener('pointerleave',()=>button.style.setProperty('background-color','transparent','important'));
  button.addEventListener('focus',()=>button.style.setProperty('outline','2px solid #1a73e8','important'));
  button.addEventListener('blur',()=>button.style.setProperty('outline','none','important'));
}
// All decorations live in the surrounding UI, never in the email DOM or undo stack.
function createInlineLanguageToolSuggestions(doc,native,session,actions){
  const content=session.content,editorWin=content.defaultView,win=doc.defaultView;
  const overlay=doc.createElement('div');overlay.className='gm-writing-underlines';overlay.setAttribute('aria-hidden','true');overlay.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483000;overflow:hidden;';
  const popup=doc.createElement('div');popup.className='gm-writing-suggestion';popup.setAttribute('role','dialog');popup.setAttribute('aria-label',gmText('Writing suggestion'));
  popup.style.cssText='position:fixed;z-index:2147483001;width:max-content;max-width:300px;align-items:center;flex-wrap:wrap;gap:4px;padding:5px 9px;box-sizing:border-box;border:1px solid light-dark(#dadce0,#5f6368);border-radius:8px;background:light-dark(white,#303134);color:light-dark(#5f6368,#e8eaed);box-shadow:0 2px 6px #0003;font:13px/20px Arial,sans-serif;';popup.hidden=true;popup.style.display='none';
  doc.documentElement.append(overlay,popup);
  let entries=[],targets=[],active=null,raf=null,hideTimer=null,closed=false,nextIndex=0;
  let pending=null,bridge=null;
  const removers=[];
  const listen=(target,type,fn,options)=>{target.addEventListener(type,fn,options);removers.push(()=>target.removeEventListener(type,fn,options));};
  function cancelHide(){if(hideTimer!==null)win.clearTimeout(hideTimer);hideTimer=null;}
  // The overlay sits above the editor. Keep the underlying glyphs readable.
  const tint='rgba(217,48,37,0.075)',activeTint='rgba(217,48,37,0.15)';
  function highlight(match){
    for(const item of entries)item.line.style.backgroundColor=item.match===match ? activeTint : tint;
  }
  function hide(){
    cancelHide();popup.hidden=true;popup.style.display='none';
    if(active)highlight(null);
    active=null;bridge=null;
  }
  function laterHide(){cancelHide();hideTimer=win.setTimeout(hide,180);}
  function show(entry,keyboard=false){
    cancelHide();if(active===entry && !popup.hidden)return;active=entry;popup.replaceChildren();
    highlight(entry.match);
    const index=targets.findIndex(t=>t.match===entry.match);
    nextIndex=index+1;
    actions.position?.(index+1,targets.length);
    popup.title=entry.match.message;popup.setAttribute('aria-label',gmText('Writing suggestion')+' — '+entry.match.message);
    for(const replacement of entry.match.replacements){
      const accept=doc.createElement('button');accept.type='button';accept.textContent=replacement || gmText('(remove)');accept.setAttribute('aria-label',gmText('Replace')+' '+session.text.slice(entry.match.offset,entry.match.offset+entry.match.length)+' → '+(replacement || gmText('(remove)')));
      accept.style.cssText=languageToolPopupButtonStyle('display:block;flex:0 1 auto;width:auto;min-width:0;max-width:100%;height:auto;min-height:0;margin:0;padding:5px 4px;border:0;border-radius:4px;background:transparent;color:inherit;font:600 13px/20px Arial,sans-serif;white-space:normal;overflow-wrap:anywhere;cursor:pointer;');
      styleLanguageToolPopupButton(accept);
      accept.addEventListener('click',()=>actions.accept(entry.match,replacement));popup.append(accept);
    }
    const dismiss=doc.createElement('button');dismiss.type='button';dismiss.textContent='×';dismiss.title=gmText('Dismiss suggestion');dismiss.setAttribute('aria-label',dismiss.title);dismiss.style.cssText=languageToolPopupButtonStyle('display:inline-flex;flex:0 0 16px;width:16px;min-width:16px;max-width:16px;height:16px;min-height:16px;max-height:16px;box-sizing:border-box;align-items:center;justify-content:center;border:1.5px solid #80868b;border-radius:50%;background:transparent;color:#80868b;font:14px/1 Arial,sans-serif;cursor:pointer;padding:0;margin:0 4px;');styleLanguageToolPopupButton(dismiss);dismiss.addEventListener('click',()=>actions.dismiss(entry.match));popup.append(dismiss);
    popup.hidden=false;popup.style.display='flex';const box=popup.getBoundingClientRect(),r=entry.outer;
    const left=Math.max(4,Math.min(r.left,win.innerWidth-box.width-8));
    const gap=5,above=r.top-box.height-gap,below=r.bottom+gap;
    // Prefer the free side when adjacent lines have suggestions under the popup.
    const overlaps=(top,bottom)=>entries.some(other=>other!==entry &&
      other.outer.left<left+box.width && other.outer.right>left &&
      other.outer.top<bottom && other.outer.bottom>top);
    const up=above>=4 && (below+box.height>win.innerHeight-4 ||
      (overlaps(r.bottom,below+box.height) && !overlaps(above,r.top)));
    const top=Math.max(4,up?above:below);
    popup.style.left=left+'px';popup.style.top=top+'px';
    // Keep hover on the originating word while crossing the gap, even if
    // another underline starts there. Explicit clicks always use the hit word.
    // Convert once when positioning, keeping pointer movement free of layout reads.
    const x=pos=>entry.clipped.left+(pos-r.left)*entry.clipped.width/r.width;
    const y=pos=>entry.clipped.top+(pos-r.top)*entry.clipped.height/r.height;
    bridge={left:x(left),right:x(left+box.width),top:y(up?top+box.height:r.bottom),
      bottom:y(up?r.top:top)};
    if(keyboard)popup.querySelector('button')?.focus();
  }
  function paint(){
    raf=null;if(closed)return;entries=[];targets=[];overlay.replaceChildren();
    if(native.GetCurrentEditorElement()?.contentDocument!==content){hide();return;}
    const snapshot=languageToolSnapshot(content);
    if(snapshot.text!==session.text){hide();return;}
    const viewport={left:0,top:0,right:editorWin.innerWidth,bottom:editorWin.innerHeight};
    for(const match of session.matches){
      let range;try{range=languageToolTextRange(content,match.offset,match.length,snapshot);}catch(_){continue;}
      const rects=Array.from(range.getClientRects()).filter(r=>r.width && r.height);
      if(rects.length)targets.push({match,rect:rects[0]});
      for(const rect of rects){
        if(!rect.width || !rect.height || rect.bottom<viewport.top || rect.top>viewport.bottom)continue;
        const clipped={left:Math.max(0,rect.left),top:Math.max(0,rect.top),width:Math.max(0,Math.min(rect.right,viewport.right)-Math.max(0,rect.left)),height:Math.max(0,Math.min(rect.bottom,viewport.bottom)-Math.max(0,rect.top))};
        if(!clipped.width || !clipped.height)continue;
        let outer;try{outer=languageToolOuterRect(clipped,editorWin,win);}catch(_){continue;}
        const line=doc.createElement('span');
        entries.push({match,rect,outer,clipped,line});
        const color=match.spelling?'%23d93025':'%231a73e8';
        line.style.cssText=`position:absolute;left:${outer.left}px;top:${outer.top}px;width:${outer.width}px;height:${outer.height}px;border-radius:2px;background:repeat-x left bottom / 6px 3px url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='3'%3E%3Cpath d='M0 2 Q1.5 0 3 2 T6 2' fill='none' stroke='${color}'/%3E%3C/svg%3E");`;
        line.style.backgroundColor=tint;overlay.append(line);
      }
    }
    if(pending){
      const entry=entries.find(e=>e.match===pending);
      pending=null;
      if(entry)show(entry,true);
    }
  }
  const schedule=()=>{
    if(active && popup.contains(doc.activeElement))pending=active.match;
    hide();
    if(raf===null)raf=win.requestAnimationFrame(paint);
  };
  function next(){
    if(closed || !targets.length)return;
    const {match,rect}=targets[nextIndex++%targets.length];
    const entry=entries.find(e=>e.match===match);
    if(entry){show(entry,true);return;}
    // Navigate by match, not by visible line fragments. Scrolling an editor
    // window leaves the user's selection and undo history untouched.
    hide();pending=match;
    editorWin.scrollBy({top:rect.top-editorWin.innerHeight/2,
      left:rect.left-editorWin.innerWidth/2,behavior:'instant'});
    schedule();
  }
  function hit(event){
    const {clientX:x,clientY:y}=event;
    // Adjacent line boxes can overlap by a fractional pixel. Prefer a direct
    // hit over the underline tolerance, then the nearer line centre.
    let best=null,distance=Infinity,direct=false;
    for(const entry of entries){
      const r=entry.rect;
      if(x<r.left || x>r.right || y<r.top-2 || y>r.bottom+3)continue;
      const delta=y-(r.top+r.bottom)/2;
      const inside=y>=r.top && y<r.bottom;
      if(direct && !inside)continue;
      const score=Math.abs(delta);
      if((inside && !direct) || score<distance || (score===distance && delta<0)){
        best=entry;distance=score;direct=inside;
      }
    }
    return best;
  }
  listen(content,'pointermove',event=>{
    if(bridge){
      const {clientX:x,clientY:y}=event;
      if(x>=bridge.left && x<=bridge.right && y>=bridge.top-1 && y<=bridge.bottom+1){
        cancelHide();return;
      }
    }
    const entry=hit(event);
    if(entry)show(entry);else laterHide();
  });
  listen(content,'click',event=>{const entry=hit(event);if(entry)show(entry);else hide();});
  listen(content,'pointerleave',laterHide);
  listen(popup,'pointerenter',cancelHide);listen(popup,'pointerleave',laterHide);
  listen(popup,'keydown',event=>{if(event.key==='Escape'){event.preventDefault();hide();editorWin.focus();}});
  listen(content,'keydown',hide,true);
  listen(doc,'pointerdown',event=>{if(!popup.contains(event.target))hide();},true);
  for(let source=editorWin;source;){listen(source,'scroll',schedule,true);listen(source,'resize',schedule);if(source===win)break;source=(source.frameElement || source.browsingContext?.embedderElement)?.ownerDocument.defaultView;}
  const resize=win.ResizeObserver?new win.ResizeObserver(schedule):null;
  if(resize){resize.observe(native.GetCurrentEditorElement());resize.observe(content.body);}
  paint();
  return {next,get count(){return targets.length;},close(){closed=true;hide();if(raf!==null)win.cancelAnimationFrame(raf);resize?.disconnect();for(const remove of removers)remove();overlay.remove();popup.remove();entries=[];}};
}
const writingLanguagePref='extensions.thunder-g.writingLanguage';
const writingConsentPref='extensions.thunder-g.writingConsent';
function createLanguageToolTrial(doc,getNative,overlayDoc=doc){
  const trial=doc.createElement('div');trial.className='gm-languagetool-trial';
  const style=doc.createElement('style');
  style.textContent=`
    .gm-languagetool-trial {
      --ink:light-dark(#444746,#e3e3e3);--accent:light-dark(#0b57d0,#a8c7fa);
      --hover:light-dark(#edf2fa,#363b43);--surface:light-dark(white,#292a2d);
      display:inline-flex!important;align-items:center;position:relative;order:1!important;
      color:var(--ink);font:14px/20px Arial,sans-serif;
    }
    .gm-languagetool-trial [hidden]{display:none!important}
    .gm-languagetool-trial button {
      appearance:none!important;border:none!important;box-shadow:none!important;
      background:transparent!important;color:inherit!important;cursor:pointer;
      padding:0!important;margin:0!important;min-width:0!important;min-height:0!important;
      font:inherit!important;border-radius:16px!important;
    }
    .gm-languagetool-trial button:hover,.gm-languagetool-trial button[aria-expanded=true]{background:var(--hover)!important}
    .gm-languagetool-trial button:focus-visible{outline:2px solid var(--accent)!important;outline-offset:-2px}
    .gm-languagetool-trial > button{width:32px;height:32px;font-size:0!important;position:relative}
    .gm-languagetool-trial .gm-check::before{content:"ABC";font:600 10px/1 Arial;letter-spacing:-.4px;position:absolute;top:6px;left:6px}
    .gm-languagetool-trial .gm-check::after{content:"";position:absolute;top:16px;left:11px;width:10px;height:5px;border:solid currentColor;border-width:0 0 2px 2px;transform:rotate(-45deg)}
    .gm-languagetool-trial .gm-check:hover{color:var(--accent)!important}
    .gm-languagetool-trial .gm-options{width:18px}
    .gm-languagetool-trial .gm-options::after{content:"";display:inline-block;border:4px solid transparent;border-top-color:currentColor;transform:translateY(2px)}
    .gm-languagetool-trial .gm-stop::after{content:"";display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--accent)}
    .gm-languagetool-trial .gm-stop::before{content:"";position:absolute;inset:3px;border:2px solid var(--accent);border-right-color:transparent;border-radius:50%;animation:gm-check-spin 1s linear infinite}
    @keyframes gm-check-spin{to{transform:rotate(360deg)}}
    @media(prefers-reduced-motion:reduce){.gm-languagetool-trial .gm-stop::before{animation:none}}
    .gm-languagetool-trial .gm-next{position:absolute;top:-7px;left:23px;width:auto;min-width:16px!important;height:16px;background:var(--accent)!important;color:var(--surface)!important;z-index:1}
    .gm-languagetool-trial .gm-next::after{content:attr(data-count);font:600 11px/16px Arial;padding:0 3px}
    .gm-writing-menu {
      position:fixed;z-index:2147483001;margin:0;inset:auto;box-sizing:border-box;
      width:min(292px,calc(100vw - 16px));overflow:auto;padding:8px 0;
      border:1px solid light-dark(#e4e7eb,#47494c);border-radius:12px;
      background:var(--surface);color:var(--ink);box-shadow:0 4px 14px #0002,0 1px 3px #0002;
      font:14px/20px Arial,sans-serif;text-align:start;
    }
    .gm-writing-menu label,.gm-writing-menu button{display:flex;align-items:center;width:100%;box-sizing:border-box;padding:9px 16px!important;border-radius:0!important}
    .gm-writing-menu label,.gm-writing-menu button{justify-content:flex-start;gap:12px}
    .gm-writing-menu svg{order:-1;flex:none;width:18px;height:18px}
    .gm-writing-menu select{appearance:none;font:inherit;color:var(--accent);border:none;background:var(--hover);cursor:pointer;border-radius:6px;padding:4px 20px 4px 8px;margin-inline-start:auto}
    .gm-writing-menu:has(.gm-consent[hidden]){width:min(248px,calc(100vw - 16px));padding:2px 0}
    .gm-writing-menu label{position:relative}
    .gm-writing-menu label::after{content:"";position:absolute;right:24px;border:4px solid transparent;border-top-color:var(--accent);transform:translateY(2px);pointer-events:none}
    .gm-writing-menu p,.gm-writing-menu pre{margin:4px 16px 8px;font:13px/18px Arial,sans-serif;white-space:normal}
    .gm-writing-menu pre{background:var(--hover);padding:10px;border-radius:8px}
    .gm-consent{padding:10px 16px 8px;line-height:20px}
    .gm-consent strong{display:block;font-size:15px;margin-bottom:8px}
    .gm-consent summary{cursor:pointer;color:var(--accent);margin:10px 0 14px}
    .gm-consent pre{margin:0 0 12px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:120px;overflow:auto;user-select:text}
    .gm-consent > div:last-child{display:flex;align-items:center;justify-content:flex-end;gap:4px;flex-wrap:wrap}
    .gm-consent button{width:auto;padding:7px 11px!important;border-radius:20px!important;color:var(--accent)!important;font-weight:500!important}
    .gm-consent .gm-approve,.gm-consent .gm-approve:hover{background:var(--accent)!important;color:var(--surface)!important}
    .gm-consent .gm-approve:hover{filter:brightness(.92)}
    .gm-consent .gm-approve:focus-visible{outline-color:var(--surface)!important;outline-offset:-4px}
    .gm-writing-menu p:empty,.gm-writing-menu span:empty{display:none}
    .gm-writing-menu span{display:block;margin:4px 16px;color:var(--accent)}
  `;
  function labelNode(tag,source){
    const node=doc.createElement(tag);
    if(tag==='button')node.type='button';
    gmBindValue(node,'textContent',()=>gmText(source));
    return node;
  }
  const menu=doc.createElement('div');menu.className='gm-writing-menu';menu.hidden=true;
  menu.setAttribute('role','group');
  gmBindAttribute(menu,'aria-label',()=>gmText('Writing options'));
  const options=labelNode('button','Writing options');
  options.setAttribute('aria-expanded','false');
  const label=labelNode('label','Language ');
  const language=doc.createElement('select');
  gmBindAttribute(language,'aria-label',()=>gmText('Writing-check language'));
  for(const [code,sample] of Object.entries(languageToolLanguages)){
    const option=labelNode('option',sample.name);option.value=code;language.append(option);
  }
  const prefs=typeof Services==='undefined'?null:Services.prefs;
  const saved=prefs?.getStringPref?.(writingLanguagePref,'fr');
  language.value=Object.prototype.hasOwnProperty.call(languageToolLanguages,saved)?saved:'fr';
  label.append(language);
  const check=labelNode('button','Check');
  const cancel=labelNode('button','Cancel check');cancel.hidden=true;
  const status=doc.createElement('p');status.setAttribute('role','status');
  const next=labelNode('button','Next suggestion');next.disabled=true;
  const counter=doc.createElement('span');counter.setAttribute('role','status');
  const controls=doc.createElement('div');
  const consent=doc.createElement('div');consent.className='gm-consent';consent.hidden=true;
  consent.setAttribute('role','group');
  gmBindAttribute(consent,'aria-label',()=>gmText('Check with LanguageTool?'));
  const heading=labelNode('strong','Check with LanguageTool?');
  const notice=labelNode('div','LanguageTool receives your text only when you click Check.');
  const warning=labelNode('div','This conversation uses encryption. Send the text in plain form to LanguageTool for this check only?');
  const details=doc.createElement('details'),sample=doc.createElement('pre');sample.className='gm-consent-text';
  details.append(labelNode('summary','Preview text'),sample);
  const actions=doc.createElement('div');
  const decline=labelNode('button','Cancel'),approve=labelNode('button','Send text for checking');
  decline.className='gm-decline';approve.className='gm-approve';
  actions.append(decline,approve);consent.append(heading,notice,warning,details,actions);
  let pendingConsent=null;
  function clearConsent(){
    if(pendingConsent){
      watched?.removeEventListener?.('input',invalidate,true);watched=null;
    }
    pendingConsent=null;sample.textContent='';details.open=false;
    controls.hidden=false;consent.hidden=true;
  }
  decline.addEventListener('click',()=>{showMenu(false);check.focus?.();});
  approve.addEventListener('click',()=>{
    if(pendingConsent)return runCheck(pendingConsent);
  });
  for(const [node,name,source] of [[check,'check','Check'],[cancel,'stop','Cancel check'],
      [options,'options','Writing options'],[next,'next','Next suggestion']]){
    node.className='gm-'+name;
    gmBindAttribute(node,'aria-label',()=>gmText(source));
    gmBindValue(node,'title',()=>gmText(source));
  }
  next.hidden=true;
  // Focus and pointer events inside the embedded editor do not bubble to the toolbar.
  let menuEditor=null;
  function watchMenuEditor(editor){
    for(const type of ['pointerdown','keydown','input']){
      menuEditor?.removeEventListener(type,blur,true);
      editor?.addEventListener(type,blur,true);
    }
    menuEditor=editor;
  }
  function showMenu(visible){
    watchMenuEditor(visible ? doc.defaultView.GetCurrentEditorElement?.()?.contentDocument : null);
    menu.hidden=!visible;options.setAttribute('aria-expanded',String(visible));
    if(!visible){clearConsent();return;}
    const box=trial.getBoundingClientRect?.();
    if(!box)return;
    const win=doc.defaultView;
    const above=box.top>win.innerHeight-box.bottom;
    menu.style.left=Math.max(8,Math.min(box.left,win.innerWidth-menu.offsetWidth-8))+'px';
    menu.style.top=above?'auto':(box.bottom+6)+'px';
    menu.style.bottom=above?(win.innerHeight-box.top+6)+'px':'auto';
    menu.style.maxHeight=Math.max(0,(above?box.top:win.innerHeight-box.bottom)-14)+'px';
  }
  options.addEventListener('click',()=>showMenu(menu.hidden));
  trial.addEventListener('contextmenu',event=>{
    if(!menu.hidden)return;
    event.preventDefault();showMenu(true);
  });
  trial.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !menu.hidden){
      event.preventDefault();event.stopPropagation();showMenu(false);options.focus();
    }
  });
  const outside=event=>{if(!menu.hidden && !trial.contains(event.target))showMenu(false);};
  const blur=()=>showMenu(false);
  doc.addEventListener?.('pointerdown',outside,true);
  doc.addEventListener?.('focusin',outside,true);
  doc.defaultView.addEventListener?.('blur',blur);
  doc.defaultView.addEventListener?.('resize',blur);
  let controller=null,closed=false,session=null,timer=null,watched=null,applying=false,inline=null;
  function clearSuggestions(){
    inline?.close();inline=null;next.hidden=next.disabled=true;counter.textContent='';
  }
  function reset(){
    clearConsent();
    watched?.removeEventListener?.('input',invalidate,true);watched=null;
    clearSuggestions();session=null;
  }
  function watch(content){
    watched=content;
    watched.addEventListener?.('input',invalidate,true);
  }
  function invalidate(){
    if(applying)return;
    controller?.abort();reset();
    status.textContent=gmText('The text changed. Click Check again for fresh suggestions.');
  }
  function render(){
    clearSuggestions();
    if(!session?.matches.length)return;
    inline=createInlineLanguageToolSuggestions(overlayDoc,getNative(),session,{
      position(index,total){counter.textContent=gmText('$1 of $2',index,total);},
      accept(match,replacement){
        try{
          applying=true;
          applyLanguageToolCorrection(getNative(),session,match,replacement);
          status.textContent=gmText('Correction applied. Use Cmd+Z / Ctrl+Z in the editor to undo.');
          render();
        }catch(error){reset();status.textContent=error.message;showMenu(true);}
        finally{applying=false;}
      },
      dismiss(match){
        session.matches=session.matches.filter(m=>m!==match);
        status.textContent=gmText('Suggestion dismissed for this check.');render();
      }
    });
    next.hidden=next.disabled=!inline.count;
    next.setAttribute('data-count',String(inline.count));
  }
  next.addEventListener('click',event=>{event?.preventDefault();event?.stopPropagation();showMenu(false);inline?.next();});
  cancel.addEventListener('click',()=>controller?.abort());
  check.addEventListener('click',()=>runCheck(null));
  async function runCheck(approval){
    if(controller || closed)return;
    const native=getNative();
    if(!native){status.textContent=gmText('The composer is closed.');showMenu(true);return;}
    let timeout=false;
    const progress=(part,total,phase)=>{
      if(timer!==null)doc.defaultView.clearTimeout(timer);
      timer=phase==='checking'?doc.defaultView.setTimeout(()=>{timeout=true;controller?.abort();},15000):null;
      status.textContent=phase==='waiting'?gmText('Waiting for service capacity ($1 of $2)…',part,total):gmText('Checking part $1 of $2…',part,total);
    };
    try{
      const content=languageToolDocument(native);
      const encrypted=languageToolSensitive(native);
      if(approval){
        if(content!==approval.content || encrypted!==approval.encrypted ||
           language.value!==approval.language || languageToolSnapshot(content).text!==approval.text){
          invalidate();showMenu(true);return;
        }
        if(!encrypted)prefs.setBoolPref(writingConsentPref,true);
      }else if(encrypted || (prefs && !prefs.getBoolPref(writingConsentPref,false))){
        const text=languageToolSnapshot(content).text;
        reset();
        if(!text.trim()){
          status.textContent=gmText('Write some text before clicking Check. No text was sent.');
          showMenu(true);return;
        }
        watch(content);
        pendingConsent={content,text,encrypted,language:language.value};
        sample.textContent=text;warning.hidden=!encrypted;notice.hidden=encrypted;
        controls.hidden=true;consent.hidden=false;showMenu(true);
        decline.focus?.();return;
      }
      showMenu(false);reset();watch(content);
      controller=new native.AbortController();
      check.hidden=true;cancel.hidden=false;check.disabled=language.disabled=true;
      session=await checkLanguageToolText(native,native.fetch.bind(native),controller.signal,language.value,progress,undefined,
        ()=>approval?.encrypted===true);
      if(closed || controller.signal.aborted){session=null;return;}
      render();
      status.textContent=!session.matches.length?gmText('No suggestions.'):
        inline.count<session.matches.length?gmText('Suggestions available: $1. Some cross formatting boundaries.',inline.count):
        gmText('Suggestions available: $1. Hover over an underline or use Next suggestion.',inline.count);
      if(!inline?.count)showMenu(true);
    }catch(error){
      const edited=!!controller && !watched;
      reset();
      if(!closed && !edited)status.textContent=timeout?gmText('Check timed out. Try again.'):
        error.name==='AbortError'?gmText('Check cancelled.'):error.message;
      if(!closed && !edited && (timeout || error.name!=='AbortError'))showMenu(true);
    }finally{
      if(timer!==null)doc.defaultView.clearTimeout(timer);
      timer=null;controller=null;check.hidden=false;cancel.hidden=true;check.disabled=language.disabled=false;
    }
  }
  language.addEventListener('change',()=>{
    if(closed || controller || !Object.prototype.hasOwnProperty.call(languageToolLanguages,language.value))return;
    reset();
    status.textContent=gmText('Language changed. Click Check to check your text in this language. No request was sent.');
    try{prefs?.setStringPref?.(writingLanguagePref,language.value);}
    catch(_){status.textContent=gmText('Language changed for this message only.');}
  });
  function addMenuIcon(node,data){
    const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
    const path=doc.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',data);path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');
    path.setAttribute('stroke-width','1.8');path.setAttribute('stroke-linecap','round');
    svg.append(path);node.append(svg);
  }
  if(doc.createElementNS){
    addMenuIcon(label,'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18');
  }
  controls.append(label,counter,status);
  menu.append(controls,consent);
  trial.append(style,check,cancel,next,options,menu);
  return {element:trial,close(){
    closed=true;controller?.abort();reset();watchMenuEditor(null);
    doc.removeEventListener?.('pointerdown',outside,true);
    doc.removeEventListener?.('focusin',outside,true);
    doc.defaultView.removeEventListener?.('blur',blur);
    doc.defaultView.removeEventListener?.('resize',blur);
    if(timer!==null)doc.defaultView.clearTimeout(timer);
  }};
}

async function embeddedLanguageToolStatus(native,lookup=null){
  if(!lookup)lookup=id=>ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs').AddonManager.getAddonByID(id);
  let addon;
  try{addon=await lookup('languagetool-mailextension@languagetool.org');}
  catch(_){return 'Unable to inspect LanguageTool installation.';}
  if(!addon)return 'LanguageTool is not installed. Install a compatible Thunderbird add-on first.';
  if(!addon.isActive)return `LanguageTool ${addon.version || ''} is installed but inactive. Check its Thunderbird compatibility in Add-ons Manager.`;
  const editor=native?.GetCurrentEditorElement?.();
  const content=editor?.contentDocument;
  if(!content?.body || !native?.gMsgCompose?.editor)return 'LanguageTool is active. The embedded editor is not ready yet; check again after it loads.';
  const attached=content.documentElement?.hasAttribute('data-lt-installed') || content.querySelector?.('lt-toolbar, lt-highlighter');
  return attached
    ? 'LanguageTool is active and its content script is attached to this editor. This does not yet prove grammar checking or replacements work. Use only disposable text to test underlines, suggestions, replacement and Undo.'
    : 'LanguageTool is active, but no attachment was detected in this embedded editor. Compare with a separate compose window; automatic embedded-compose integration is not confirmed.';
}

var gmailInlineReplyHeader=true;
var inlineNewMessageEnabled=false;
function formatInlineReplySummary(recipients,fallback=''){
  const value=String(recipients || '').trim();
  return value || fallback;
}
function formatGmailRecipientSummary(recipients,fallback=''){
  const value=String(recipients || '').trim();
  if(!value)return fallback;
  return value.split(/\s*,\s*/).filter(Boolean).map(entry=>{
    const match=entry.match(/^"?([^"<]+?)"?\s*<([^>]+)>$/);
    return match?`${match[1].trim()} (${match[2].trim()})`:entry;
  }).join(', ') || fallback;
}
// Thunderbird sends the editor actor's context menu to the active mail tab.
// The embedded compose window owns the popup, selection and spelling commands.
function installComposeContextMenu(win){
  const original=win.openContextMenu;
  function route(message,browser,actor){
    const editor=actor?.manager?.browsingContext?.embedderElement;
    const target=editor?.id==='messageEditor'?editor:browser;
    const doc=target?.ownerDocument;
    if(target?.id==='messageEditor' && doc?.documentURI==='chrome://messenger/content/messengercompose/messengercompose.xhtml' &&
       typeof doc.defaultView.openContextMenu==='function'){
      doc.defaultView.openContextMenu(message,target,actor);
      return true;
    }
    return original?.call(this,message,browser,actor);
  }
  win.openContextMenu=route;
  return {close(){if(win.openContextMenu===route)win.openContextMenu=original;}};
}

var inlineComposeControllers=new WeakMap();
// Keep each native editor alive while switching between minimized drafts.
function sameInlineDraft(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.folder?.URI && left.folder.URI === right.folder?.URI &&
    left.messageKey !== undefined && left.messageKey === right.messageKey;
}
function createInlineComposeDeck(win, create = createInlineCompose) {
  const sessions = new Set();
  let current = null, dock = null, closed = false;
  function renderDock() {
    if (closed || !win.document?.createElement) return;
    const parked = [...sessions].filter(session => session.active && session.minimized);
    if (!parked.length) { dock?.remove(); dock = null; return; }
    if (!dock) {
      dock = win.document.createElement('div'); dock.className = 'gm-compose-dock';
      dock.setAttribute('aria-label', gmText("Minimized drafts"));
      dock.style.cssText = 'position:fixed;z-index:1001;inset:auto 16px 12px 16px;display:flex;justify-content:flex-end;gap:8px;overflow-x:auto;pointer-events:none;padding:6px;';
      win.document.documentElement.append(dock);
    }
    dock.hidden = !!(current?.active && !current.minimized && current.presentation === 'full');
    dock.style.display = dock.hidden ? 'none' : 'flex';
    dock.style.right = `${current?.active && !current.minimized && current.presentation === 'floating' ? (current.width || 600) + 32 : 16}px`;
    dock.replaceChildren();
    for (const session of parked) {
      session.setDocked?.();
      const pill = win.document.createElement('div');
      pill.style.cssText = 'display:flex;align-items:center;flex:0 0 280px;min-width:0;border-radius:20px;background:light-dark(#f2f6fc,#292a2d);color:light-dark(#16345c,#e8eaed);box-shadow:0 2px 10px #0003;pointer-events:auto;overflow:hidden;';
      const restore = win.document.createElement('button');restore.type='button';restore.textContent=session.title || gmText("New Message");restore.title=restore.textContent;
      restore.style.cssText='flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:0;background:transparent;color:inherit;text-align:start;padding:12px;cursor:pointer;font:500 13px var(--gm-ui-font, sans-serif);';
      restore.addEventListener('click',()=>activate(session));
      const close=win.document.createElement('button');close.type='button';close.textContent='×';close.setAttribute('aria-label',gmText("Close message"));
      close.style.cssText='border:0;background:transparent;color:inherit;padding:10px;cursor:pointer;font:20px var(--gm-ui-font, sans-serif);';
      close.addEventListener('click',()=>session.saveAndClose?.());pill.append(restore,close);dock.append(pill);
    }
  }
  function parkOthers(session) {
    for (const other of sessions) if (other !== session && other.active && !other.minimized) other.minimize();
  }
  function activate(session) {
    if (!sessions.has(session) || !session.active) return;
    parkOthers(session);current=session;session.restore?.();renderDock();
  }
  function findDraft(header) {
    return [...sessions].find(session => session.active && ((session.command === 'cmd_editDraft' && sameInlineDraft(session.target,header)) || (session.draftURI && session.draftURI === header?.folder?.getUriForMsg?.(header))));
  }
  function unload(){closed=true;dock?.remove();dock=null;sessions.clear();}
  win.addEventListener?.('unload',unload,{once:true});
  return {
    open(header, command, placement = {}) {
      const matching = command === 'cmd_editDraft' ? findDraft(header) :
        command === 'cmd_newMessage' ? null : [...sessions].find(session => session.active && session.command === command && sameInlineDraft(session.target,header));
      if (matching) { activate(matching); return; }
      parkOthers(null);
      let session;
      session=create(win,{
        changed(){renderDock();},
        opened(){if(current!==session && session.active && !session.minimized)session.minimize();renderDock();},
        restoring(){parkOthers(session);current=session;},
        disposed(){sessions.delete(session);if(current===session)current=null;session.close();renderDock();}
      });
      sessions.add(session);current=session;
      try {session.open(header,command,placement);} catch(error) {sessions.delete(session);current=null;session.close();renderDock();throw error;}
      renderDock();
    },
    findDraft,
    park(){if(current?.active && !current.minimized)current.minimize();renderDock();},
    restoreDraft(header){const session=findDraft(header);if(!session)return false;activate(session);return true;},
    float(){if(current?.active && !current.minimized)current.float();},
    returnInline(){if(current){activate(current);current.returnInline();}},
    minimize(){current?.minimize();renderDock();},
    close(){for(const session of [...sessions])if(!session.close())return false;unload();win.removeEventListener?.('unload',unload);return true;},
    get active(){return [...sessions].some(session=>session.active);},
    get target(){return current?.target;},get command(){return current?.command;}
  };
}
function inlineReplyParams(header,command,services=MailServices,interfaces=Ci,classes=Cc,utils=null) {
  const types={cmd_replySender:interfaces.nsIMsgCompType.ReplyToSender,cmd_replyall:interfaces.nsIMsgCompType.ReplyAll,cmd_forwardInline:interfaces.nsIMsgCompType.ForwardInline};
  if(!(command in types))throw new Error(gmText("Unsupported inline compose action"));
  utils ||= ChromeUtils.importESModule('resource:///modules/MailUtils.sys.mjs').MailUtils;
  const params=classes['@mozilla.org/messengercompose/composeparams;1'].createInstance(interfaces.nsIMsgComposeParams);
  params.type=types[command];params.format=interfaces.nsIMsgCompFormat.Default;
  params.originalMsgURI=header.folder.getUriForMsg(header);
  [params.identity]=utils.getIdentityForHeader(header,params.type);
  params.composeFields=classes['@mozilla.org/messengercompose/composefields;1'].createInstance(interfaces.nsIMsgCompFields);
  return params;
}
function inlineNewMessageParams(folder,interfaces=Ci,classes=Cc,utils=null) {
  utils ||= ChromeUtils.importESModule('resource:///modules/MailUtils.sys.mjs').MailUtils;
  const params=classes['@mozilla.org/messengercompose/composeparams;1'].createInstance(interfaces.nsIMsgComposeParams);
  params.type=interfaces.nsIMsgCompType.New;params.format=interfaces.nsIMsgCompFormat.Default;
  params.identity=folder?.customIdentity || (folder?.server?utils.getIdentityForServer(folder.server)[0]:null);
  params.composeFields=classes['@mozilla.org/messengercompose/composefields;1'].createInstance(interfaces.nsIMsgCompFields);
  return params;
}
function installInlineNewMessage(win,create=createInlineComposeDeck) {
  const controller=win.commandController,original=controller?.doCommand;
  if(typeof original!=='function')return {close(){}};
  function doCommand(command,...args){
    if(command!=='cmd_newMessage' || !inlineNewMessageEnabled || args[0]?.shiftKey || win.gFolder?.server?.type==='nntp')return original.call(this,command,...args);
    let composer=inlineComposeControllers.get(win);
    if(!composer){composer=create(win);inlineComposeControllers.set(win,composer);}
    composer.open(null,command,{folder:win.gFolder});
  }
  controller.doCommand=doCommand;
  // Thunderbird's Write button and main-window shortcut bypass the pane controller.
  const main=win.browsingContext?.topChromeWindow,previousNew=main?.MsgNewMessage;
  let closed=false;
  function newMessage(event){
    const pane=main.document.getElementById('tabmail')?.currentAbout3Pane;
    if(!closed && pane===win && inlineNewMessageEnabled && !event?.shiftKey && win.gFolder?.server?.type!=='nntp')return doCommand('cmd_newMessage',event);
    return previousNew.apply(this,arguments);
  }
  if(typeof previousNew==='function')main.MsgNewMessage=newMessage;
  return {close(){closed=true;if(controller.doCommand===doCommand)controller.doCommand=original;if(main?.MsgNewMessage===newMessage)main.MsgNewMessage=previousNew;}};
}
function saveInlineReplyDraft(native,clock,timeoutMs=60000) {
  return new Promise((resolve,reject)=>{
    if(native.gSaveOperationInProgress || native.gSendOperationInProgress){reject(new Error(gmText("Wait for the current save or send to finish.")));return;}
    const compose=native.gMsgCompose;let finished=false;
    const finish=(error)=>{
      if(finished)return;finished=true;clock.clearTimeout(timer);compose.UnregisterStateListener(listener);
      const uri=compose.compFields.draftId;
      if(error || !uri)reject(error || new Error(gmText("Draft was not saved.")));else resolve(uri);
    };
    const listener={NotifyComposeFieldsReady(){},NotifyComposeBodyReady(){},SaveInFolderDone(){},
      ComposeProcessDone(result){clock.setTimeout(()=>finish(result===0?null:new Error(gmText("Could not save the draft."))),0);}};
    const timer=clock.setTimeout(()=>finish(new Error(gmText("Draft saving timed out; your reply remains open."))),timeoutMs);
    compose.RegisterStateListener(listener);
    Promise.resolve().then(()=>native.GenericSendMessage(Ci.nsIMsgCompDeliverMode.SaveAsDraft)).catch(error=>finish(error));
  });
}

// Observe native saves; never report success merely because a timer fired or
// an older draft URI exists. Thunderbird keeps ownership of autosave and MIME.
function installComposeDraftStatus(native,status,clock,modes=Ci.nsIMsgCompDeliverMode,onState=()=>{}) {
  const compose=native.gMsgCompose;
  let closed=false,pending=false,started=0,timer=null,completion=null,state='';
  function show(next) {
    if(closed || state===next)return;
    state=next;status.dataset.state=next;
    gmBindValue(status, "textContent", () => ({saved:gmText("✓ Saved"),saving:gmText("Saving…"),dirty:gmText("Unsaved changes"),error:gmText("Save failed"),initial:gmText("Not saved")}[next]));
    gmBindValue(status, "title", () => ({saved:gmText("Saved to Drafts"),saving:gmText("Saving to Drafts"),dirty:gmText("Changes have not been saved yet"),error:gmText("Could not save to Drafts. Use Save draft to retry."),initial:gmText("Draft has not been saved yet")}[next]));
    status.style.color=next==='saved'?'light-dark(#137333,#81c995)':next==='error'?'light-dark(#b3261e,#f2b8b5)':'light-dark(#5f6368,#bdc1c6)';
    onState(next);
  }
  const dirty=()=>!!(native.gContentChanged || compose.bodyModified);
  function edited(event) {
    // Native draft serialization also dispatches field updates. Only genuine
    // typing should clear confirmation before Thunderbird updates dirty flags.
    if((event?.type==='input' || event?.type==='change') && event.isTrusted===false)return;
    if(!pending && (event?.type==='input' || dirty()))show('dirty');
  }
  function saving(event) {
    if(event.detail?.msgType!==modes.SaveAsDraft && event.detail?.msgType!==modes.AutoSaveAsDraft)return;
    pending=true;started=Date.now();show('saving');
  }
  const listener={NotifyComposeFieldsReady(){},NotifyComposeBodyReady(){},SaveInFolderDone(){},ComposeProcessDone(result){
    if(!pending || closed)return;
    if(completion!==null)clock.clearTimeout(completion);
    // Native listeners may clear modified flags and set draftId in this turn.
    completion=clock.setTimeout(()=>{
      completion=null;if(closed)return;pending=false;
      if(result!==0 || !compose.compFields.draftId)show('error');
      // Native autosave clears flags at its start and preserves subsequent
      // edits; manual save locks the editor until completion.
      else show(dirty()?'dirty':'saved');
    },0);
  }};
  const editorDocument=native.GetCurrentEditor?.()?.document;
  const documents=[...new Set([native.document,editorDocument].filter(Boolean))];
  const changes=['input','change','attachments-added','attachments-removed','attachment-renamed','compose-from-changed'];
  for(const doc of documents)for(const name of changes)doc.addEventListener(name,edited,true);
  native.addEventListener('compose-send-message',saving);
  compose.RegisterStateListener(listener);
  function check() {
    if(closed)return;
    if(pending && completion===null && !native.gSaveOperationInProgress && Date.now()-started>2000) {
      pending=false;show('error');
    }else if(!pending && dirty() && state!=='error')show('dirty');
    timer=clock.setTimeout(check,500);
  }
  show('initial');check();
  return {close(){
    if(closed)return;closed=true;clock.clearTimeout(timer);if(completion!==null)clock.clearTimeout(completion);
    for(const doc of documents)for(const name of changes)doc.removeEventListener(name,edited,true);
    native.removeEventListener('compose-send-message',saving);compose.UnregisterStateListener(listener);
  }};
}

// The native progress dialog is controlled by a shared preference. Lease it
// only during embedded sends and restore it after the last concurrent send.
var inlineSendProgressLease=null;
function suppressInlineSendProgress(prefs=typeof Services==='undefined'?null:Services.prefs) {
  if(!prefs)return ()=>{};
  const key='mailnews.show_send_progress';
  if(!inlineSendProgressLease) {
    inlineSendProgressLease={users:0,user:prefs.prefHasUserValue(key),value:prefs.getBoolPref(key,true)};
    prefs.setBoolPref(key,false);
  }
  const lease=inlineSendProgressLease;lease.users++;let released=false;
  return ()=>{
    if(released)return;released=true;
    if(--lease.users)return;
    inlineSendProgressLease=null;
    if(prefs.getBoolPref(key,true)!==false)return;
    if(lease.user)prefs.setBoolPref(key,lease.value);else prefs.clearUserPref(key);
  };
}

// Observe the native async operation, not a button click or a guessed timeout.
// GenericSendMessage catches native failures itself, so a completed call without
// aftersend is a failure/cancellation only if compose-send-message actually ran.
function inlineSendFailure(status,message) {
  const detail=typeof message==='string'?message.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,240):'';
  if(detail)return detail;
  if(typeof status==='number' && status!==0) {
    const name=typeof Components==='undefined'?null:Object.keys(Components.results).find(key=>Components.results[key]===status);
    return name || gmText("Thunderbird error 0x$1", (status>>>0).toString(16).padStart(8,'0'));
  }
  return gmText("Thunderbird did not provide a failure reason.");
}
function installInlineSendStatus(native,clock,onState,saveDraft=()=>saveInlineReplyDraft(native,clock),modes=Ci.nsIMsgCompDeliverMode,openSeparateComposer=null) {
  const original=native.GenericSendMessage,compose=native.gMsgCompose;
  if(typeof original!=='function')return {close(){}};
  let closed=false,job=null,sequence=0,idleTimer=null,idleCancel=null;
  function waitForIdle() {
    return new Promise((resolve,reject)=>{
      let checks=0;
      const finish=error=>{if(idleTimer!==null)clock.clearTimeout(idleTimer);idleTimer=null;idleCancel=null;error?reject(error):resolve()};
      idleCancel=()=>finish(new Error(gmText("Composer closed.")));
      const check=()=>{
        if(closed)return finish(new Error(gmText("Composer closed.")));
        if(!native.gSendOperationInProgress && !native.gSaveOperationInProgress)return finish();
        if(++checks>=300)return finish(new Error(gmText("Composer is still busy; reply remains open.")));
        idleTimer=clock.setTimeout(check,100);
      };check();
    });
  }
  function draftSaved() {
    if(closed || !job || !job.done || job.delivered)return;
    job.recovered=true;job.draftURI=compose.compFields.draftId;emit('draft-saved');
  }
  function displayAddress(value) {
    if(!value || !value.includes('=?'))return value || '';
    try {
      return globalThis.MailServices?.mimeConverter?.decodeMimeHeader(value,null,false,true) || value;
    }catch(_){return value;}
  }
  function snapshot() {
    const fields=compose.compFields;
    let body='',richBody=null;try{const editor=native.GetCurrentEditor();body=editor.outputToString('text/plain',0);if(typeof permanentSentCardsEnabled!=='undefined' && permanentSentCardsEnabled && compose.composeHTML)richBody=captureSentRichContent(editor)}catch(_){}
    ++sequence;return {id:{},from:displayAddress(fields.from || native.gCurrentIdentity?.email),to:displayAddress(fields.to),
      subject:fields.subject || '',date:Date.now(),cc:displayAddress(fields.cc),body,richBody,messageId:fields.messageId || '',attachments:Array.from(native.gAttachmentBucket?.itemChildren || [],item=>item.attachment?.name || '').filter(Boolean)};
  }
  function emit(state){if(!closed && job)onState({...job,state})}
  function starting(event) {
    if(event.defaultPrevented || ![modes.Now,modes.Background].includes(event.detail?.msgType))return;
    job=snapshot();emit('sending');
  }
  function sent(id){
    if(!job)return;
    const messageId=(typeof id==='string' && id) || job.transportMessageId || compose.compFields.messageId || job.messageId;
    if(job.done){
      // aftersend can precede the callback that supplies the definitive ID.
      if(job.delivered && messageId && messageId!==job.messageId){job.messageId=messageId;emit('sent');}
      return;
    }
    job.messageId=messageId;job.done=true;job.delivered=true;emit('sent');
  }
  function recoverLater(){clock.setTimeout(()=>{if(!closed && job?.error && !job.done)recover();},0)}
  async function recover(){
    if(closed || !job || job.done)return;
    job.done=true;job.error ||= inlineSendFailure();emit('saving-draft');
    if((!job.transportStarted || job.transportStopped) && native.gSendOperationInProgress){native.gSendOperationInProgress=false;native.ToggleWindowLock?.(false);}
    const failedJob=job;
    try{
      await waitForIdle();
      if(closed || job!==failedJob || job.delivered || job.recovered)return;
      job.draftURI=await saveDraft();job.recovered=true;emit('draft-saved');
    }catch(error){if(!closed && job===failedJob && !job.recovered){job.draftError=inlineSendFailure(error?.result,error?.message);emit('draft-error')}}
  }
  const stateListener={NotifyComposeFieldsReady(){},NotifyComposeBodyReady(){},SaveInFolderDone(){},ComposeProcessDone(result){if(result!==0 && job && !job.done){job.transportStopped=true;job.error=inlineSendFailure(result);recoverLater()}}};
  const listener={onStartSending(id){if(job){job.transportStarted=true;if(id)job.transportMessageId=id;}},onSendProgress(){},onStatus(){},onGetDraftFolderURI(){},
    onSendNotPerformed(id,status){if(job){job.transportStopped=true;job.error=inlineSendFailure(status);recoverLater()}},
    onStopSending(id,status,message){if(job)job.transportStopped=true;if(job && id)job.transportMessageId=id;if(status===0)sent(id);else if(job){job.error=inlineSendFailure(status,message);recoverLater()}},
    onTransportSecurityError(id,status){if(job)job.error=inlineSendFailure(status,gmText("Connection security error. Check Thunderbird’s security prompt."))}};
  async function send(mode,...args) {
    const sending=[modes.Now,modes.Background].includes(mode),before=sequence;
    // The native spell-check dialog requires a standalone compose window.
    // Transfer the draft and let the user send from that window.
    if(sending && openSeparateComposer && native.DoSpellCheckBeforeSend?.()){
      await openSeparateComposer();
      return;
    }
    const restoreProgress=sending?suppressInlineSendProgress():()=>{};
    try{return await original.call(this,mode,...args)}
    catch(error){if(job)job.error=inlineSendFailure(error?.result,error?.message);throw error}
    finally {
      restoreProgress();
      // The native call may resolve while transport is still active. That is
      // not a failure: wait for a native terminal callback instead.
      if(sending && !closed && sequence!==before && job && !job.done &&
        (job.error || !native.gSendOperationInProgress))await recover();
    }
  }
  native.GenericSendMessage=send;
  native.addEventListener('compose-send-message',starting);
  native.addEventListener('aftersend',sent);
  compose.addMsgSendListener?.(listener);compose.RegisterStateListener?.(stateListener);
  return {draftSaved,close(){
    if(closed)return;closed=true;idleCancel?.();
    if(native.GenericSendMessage===send)native.GenericSendMessage=original;
    native.removeEventListener('compose-send-message',starting);native.removeEventListener('aftersend',sent);
    compose.removeMsgSendListener?.(listener);compose.UnregisterStateListener?.(stateListener);
  }};
}

// Keep only label keys and bounded Sent-header candidates after the composer
// closes. Exact Message-ID matching avoids labeling unrelated simultaneous sends.
var sentReplyLabelTrackers=new Set();
function installSentReplyLabels(native,headers,services=MailServices,clock={setTimeout,clearTimeout},flags=Ci.nsMsgFolderFlags) {
  const definitions=services.tags.getAllTags(),keys=new Set();
  const sources=typeof conversationPhysicalMessages==='function'?conversationPhysicalMessages(headers):headers;
  for(const header of sources)for(const tag of assignedTags(header,definitions))keys.add(tag.key);
  if(!keys.size || !services.mfn)return {update(){},close(){}};
  const folders=new Set([native.gCurrentIdentity?.fccFolderURI,native.gCurrentIdentity?.fccFolderURI2].filter(Boolean));
  let closed=false,delivered=false,messageId='',timer=null;
  const candidates=new Map(),normalize=id=>String(id || '').trim().replace(/^<|>$/g,'');
  function apply(header) {
    if(!delivered || !messageId || normalize(header.messageId)!==messageId)return;
    const existing=new Set((header.getStringProperty('keywords') || '').split(/\s+/));
    if(header.label)existing.add(`$label${header.label}`);
    const defined=new Set(services.tags.getAllTags().map(tag=>tag.key));
    const missing=[...keys].filter(key=>defined.has(key) && !existing.has(key));
    if(!missing.length)return;
    try{header.folder.addKeywordsToMessages([header],missing.join(' '));}
    catch(error){console.error('Thunder-G: could not inherit conversation labels on the Sent copy.',error);}
  }
  const listener={msgAdded(header){
    if(closed || !header?.folder || header.folder.isSpecialFolder?.(flags.Drafts,false))return;
    if(!folders.has(header.folder.URI) && !header.folder.isSpecialFolder?.(flags.SentMail,false))return;
    const id=normalize(header.messageId);if(!id)return;
    if(messageId && id!==messageId)return;
    const key=JSON.stringify([header.folder.URI,header.messageKey]);
    if(candidates.size>=20)candidates.delete(candidates.keys().next().value);
    candidates.set(key,header);apply(header);
  }};
  function close(){
    if(closed)return;closed=true;if(timer!==null)clock.clearTimeout(timer);
    services.mfn.removeListener(listener);candidates.clear();sentReplyLabelTrackers.delete(controller);
  }
  const controller={close,update(state){
    if(closed)return;
    if(['saving-draft','draft-saved','draft-error'].includes(state.state)){close();return;}
    messageId=normalize(state.messageId) || messageId;
    if(state.state==='sent'){delivered=true;clock.clearTimeout(timer);timer=clock.setTimeout(close,120000);}
    for(const header of candidates.values())apply(header);
  }};
  services.mfn.addListener(listener,Ci.nsIMsgFolderNotificationService.msgAdded);
  // Native Sent filing can finish after transport success or reader navigation.
  // Notifications do the work; this timer only bounds listener lifetime.
  timer=clock.setTimeout(close,900000);sentReplyLabelTrackers.add(controller);
  return controller;
}

// Floating panels are anchored beside the sidebar. Resize from their top/left
// edges so the grip can move naturally without pushing the footer off screen.
function installFloatingComposeResize(win,panel,prefs=typeof Services==='undefined'?null:Services.prefs) {
  const doc=win.document,handles=[];
  const preference='extensions.thunderg.floatingComposeSize';
  let floating=false,bounds={maxWidth:720,maxHeight:620},preferred=null,drag=null,pendingSave=false,savedSize='';
  try {
    const value=JSON.parse(prefs?.getStringPref(preference,'') || 'null');
    if(value && [value.width,value.height].every(size=>Number.isFinite(size) && size>0)) {
      preferred={width:value.width,height:value.height};savedSize=JSON.stringify(preferred);
    }
  }catch(_){} // An absent or invalid layout preference must never block composition.
  function clamp(width,height) {
    return {width:Math.max(Math.min(420,bounds.maxWidth),Math.min(width,bounds.maxWidth)),
      height:Math.max(Math.min(320,bounds.maxHeight),Math.min(height,bounds.maxHeight))};
  }
  function current() {const rect=panel.getBoundingClientRect();return {width:rect.width || 720,height:rect.height || Math.min(620,(win.innerHeight || 768)*.75)};}
  function apply(size,remember=false) {
    const fit=clamp(size.width,size.height);
    if(remember){preferred=fit;pendingSave=true;}
    panel.style.width=`${fit.width}px`;panel.style.height=`${fit.height}px`;
    panel.style.minWidth=`${Math.min(420,bounds.maxWidth)}px`;panel.style.minHeight=`${Math.min(320,bounds.maxHeight)}px`;
    panel.style.maxHeight=`${bounds.maxHeight}px`;
  }
  function saveSize() {
    if(!pendingSave)return;
    pendingSave=false;
    const value=JSON.stringify(preferred);
    if(value===savedSize)return;
    // Persist one completed gesture, never individual pointer moves or automatic
    // viewport/sidebar adjustments. Keep the in-memory choice if storage fails.
    try {prefs?.setStringPref(preference,value);savedSize=value;}catch(_){}
  }
  function stop(event) {
    if(event?.pointerId!=null && drag && event.pointerId!==drag.pointerId)return;
    const previous=drag;drag=null;
    if(previous?.handle.hasPointerCapture?.(previous.pointerId))previous.handle.releasePointerCapture(previous.pointerId);
    saveSize();
  }
  function move(event) {
    if(!drag || event.pointerId!==drag.pointerId)return;
    const dx=(event.clientX-drag.x)*(drag.rtl?-1:1),dy=event.clientY-drag.y;
    apply({width:drag.width-(drag.kind==='top'?0:dx),height:drag.height-(drag.kind==='side'?0:dy)},true);
    event.preventDefault();
  }
  for(const kind of ['corner','top','side']) {
    const handle=doc.createElement('button');handle.type='button';handle.className=`gm-compose-resize gm-compose-resize-${kind}`;
    gmBindAttribute(handle, 'aria-label', () => gmText("Resize compose panel"));gmBindValue(handle, "title", () => gmText("Drag to resize; arrow keys resize, Shift makes larger steps"));
    const rtl=doc.documentElement.dir==='rtl',side=rtl?'right':'left';
    handle.style.cssText=`position:absolute;z-index:2;box-sizing:border-box;min-width:0;min-height:0;min-inline-size:0;min-block-size:0;padding:0;margin:0;border:0;background:transparent;color:light-dark(#80868b,#9aa0a6);touch-action:none;${kind==='top'?'top:0;left:18px;right:0;height:6px;cursor:ns-resize;':kind==='side'?`${side}:0;top:18px;bottom:0;width:6px;cursor:ew-resize;`:`top:0;${side}:0;width:18px;height:18px;cursor:${rtl?'nesw':'nwse'}-resize;font-size:16px;line-height:18px;`}`;
    handle.tabIndex=kind==='corner'?0:-1;
    if(kind==='corner') {
      const icon=doc.createElementNS('http://www.w3.org/2000/svg','svg');icon.setAttribute('viewBox','0 0 18 18');icon.setAttribute('width','18');icon.setAttribute('height','18');icon.setAttribute('aria-hidden','true');
      if(rtl)icon.style.transform='scaleX(-1)';
      const lines=doc.createElementNS('http://www.w3.org/2000/svg','path');lines.setAttribute('d','M3 12 12 3 M3 8 8 3 M3 4 4 3');lines.setAttribute('stroke','currentColor');lines.setAttribute('fill','none');icon.append(lines);handle.append(icon);
    }
    handle.addEventListener('pointerdown',event=>{
      if(!floating || event.button!==0)return;
      event.preventDefault();event.stopPropagation();const size=current();
      drag={...size,x:event.clientX,y:event.clientY,kind,handle,pointerId:event.pointerId,rtl};handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('keydown',event=>{
      if(!floating || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
      event.preventDefault();event.stopPropagation();const size=current(),step=event.shiftKey?40:16;
      apply({width:size.width+(['ArrowLeft','ArrowRight'].includes(event.key)?((event.key==='ArrowLeft')!==rtl?step:-step):0),
        height:size.height+(event.key==='ArrowUp'?step:event.key==='ArrowDown'?-step:0)},true);
    });
    handle.addEventListener('keyup',event=>{
      if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))saveSize();
    });
    handle.addEventListener('blur',saveSize);
    handle.addEventListener('pointermove',move);
    handle.addEventListener('pointerup',stop);handle.addEventListener('pointercancel',stop);handle.addEventListener('lostpointercapture',stop);
    panel.append(handle);handles.push(handle);
  }
  return {update(enabled,limits){
    floating=enabled;bounds={maxWidth:Math.max(0,limits.maxWidth),maxHeight:Math.max(0,limits.maxHeight)};
    for(const handle of handles)handle.hidden=!enabled;
    if(!enabled){stop();return;}
    apply(preferred || current());
  },close(){stop();for(const handle of handles)handle.remove();}};
}
// macOS cannot show a file picker anchored to an embedded compose browsing
// context. Keep native attachment conversion/handling, but anchor to its host.
function installEmbeddedAttachmentPicker(native,main,classes=Cc,interfaces=Ci) {
  const original=native.AttachFile;
  if(typeof original!=='function')return {close(){}};
  let closed=false,busy=false;
  async function attach(){
    if(closed || busy)return;
    busy=true;
    try {
      const title=await native.document.l10n.formatValue('compose-attach-file-picker-title');
      if(closed)return;
      if(native.gAttachmentBucket.itemCount)native.toggleAttachmentPane('show');
      const picker=classes['@mozilla.org/filepicker;1'].createInstance(interfaces.nsIFilePicker);
      picker.init(main.browsingContext,title,interfaces.nsIFilePicker.modeOpenMultiple);
      const directory=native.GetLastAttachDirectory();if(directory)picker.displayDirectory=directory;
      picker.appendFilters(interfaces.nsIFilePicker.filterAll);
      picker.open(result=>{
        busy=false;
        if(closed || result!==interfaces.nsIFilePicker.returnOK || !picker.files || !native.gMsgCompose)return;
        const files=[...picker.files];
        native.AddAttachments(files.map(file=>native.FileToAttachment(file)));
        if(files.length)native.SetLastAttachDirectory(files.at(-1));
      });
    }catch(error){busy=false;console.error(gmText("Thunder-G: could not open the attachment picker."),error);}
  }
  native.AttachFile=attach;
  return {close(){closed=true;if(native.AttachFile===attach)native.AttachFile=original;}};
}
// Floating new-message panels do not share the conversation's drop target.
// Accept operating-system files over the entire embedded composer, including
// its editor subdocument, and leave text, links and attachment reordering native.
function installEmbeddedAttachmentDrop(native,panel) {
  let closed=false,overlay=null,expiry=null;
  const editor=native.document.getElementById?.('messageEditor')?.contentWindow;
  const targets=[panel,native,editor].filter(Boolean);
  function accepts(event) {
    if(closed || !native.gMsgCompose || native.gSendOperationInProgress || native.gSaveOperationInProgress)return false;
    const dt=event.dataTransfer;
    if(!dt || !(Array.from(dt.types || []).includes('application/x-moz-file') || dt.files?.length))return false;
    const source=native.gDragService?.getCurrentSession()?.sourceNode;
    if(source && (source.ownerDocument===editor?.document || source.parentNode===native.gAttachmentBucket))return false;
    // Keep Thunderbird's explicit insert-inline image target available.
    return !event.target?.closest?.('#addInline');
  }
  function hide(){
    if(expiry!==null)native.clearTimeout?.(expiry);expiry=null;
    if(overlay){overlay.hidden=true;overlay.style.display='none';}
  }
  function show(){
    const doc=native.document,body=doc.getElementById?.('messageEditor'),bounds=body?.getBoundingClientRect?.();
    if(!bounds || bounds.width<=0 || bounds.height<=0)return;
    if(!overlay){
      overlay=doc.createElementNS('http://www.w3.org/1999/xhtml','div');
      overlay.className='gm-attachment-drop-hint';overlay.setAttribute('aria-hidden','true');
      gmBindValue(overlay,'textContent',()=>gmText('Drop files here'));
      overlay.style.cssText='position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;display:flex;align-items:center;justify-content:center;border:3px dashed light-dark(#dadce0,#80868b);background:light-dark(rgb(255 255 255 / .9),rgb(32 33 36 / .9));color:light-dark(#9aa0a6,#bdc1c6);font:400 2em/1.3 Arial,sans-serif;text-align:center;padding:16px;';
      doc.documentElement.append(overlay);
    }
    const format=doc.getElementById?.('FormatToolbox')?.getBoundingClientRect?.();
    overlay.style.left=`${bounds.left+8}px`;overlay.style.top=`${bounds.top+4}px`;
    overlay.style.width=`${Math.max(0,bounds.width-16)}px`;
    overlay.style.height=`${Math.max(0,Math.max(bounds.bottom,format?.bottom || 0)-bounds.top-8)}px`;
    overlay.hidden=false;overlay.style.display='flex';
    if(expiry!==null)native.clearTimeout?.(expiry);
    // Also recover from cancelled external drags that omit dragleave/dragend.
    expiry=native.setTimeout?.(hide,700) ?? null;
  }
  function leave(event){
    const next=event.relatedTarget;
    if(next && (panel.contains?.(next) || next.ownerDocument===native.document || next.ownerDocument===editor?.document))return;
    hide();
  }
  function key(event){if(event.key==='Escape')hide();}
  function dragover(event) {
    if(!accepts(event)){hide();return;}
    show();event.preventDefault();event.stopImmediatePropagation();event.dataTransfer.dropEffect='copy';
  }
  function drop(event) {
    hide();if(!accepts(event))return;
    const attachments=native.envelopeDragObserver.getValidAttachments(event);
    // Unsupported files (such as directories) must not navigate the editor.
    event.preventDefault();event.stopImmediatePropagation();
    native.envelopeDragObserver._hideDropOverlay();
    if(attachments.length)native.AddAttachments(attachments);
  }
  const handlers={dragenter:dragover,dragover,drop,dragleave:leave,dragend:hide,keydown:key};
  for(const target of targets)for(const [name,handler] of Object.entries(handlers))target.addEventListener(name,handler,true);
  return {close(){closed=true;hide();overlay?.remove();overlay=null;for(const target of targets)for(const [name,handler] of Object.entries(handlers))target.removeEventListener(name,handler,true);}};
}
// A saved draft is discarded through Thunderbird's recoverable Trash path.
// Never use RemoveDraft(), which can permanently delete/expunge the copy.
function trashInlineDraft(native,services=MailServices,msgWindow=null) {
  if(native.gSendOperationInProgress || native.gSaveOperationInProgress)return Promise.reject(new Error(gmText("Wait for the current send or save to finish.")));
  const uri=native.gMsgCompose?.compFields.draftId;
  if(!uri)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    try {
      const header=services.messageServiceFromURI(uri).messageURIToMsgHdr(uri);
      if(!header?.folder)throw new Error(gmText("The saved draft could not be found."));
      header.folder.deleteMessages([header],msgWindow,false,false,{
        onStartCopy(){},onProgress(){},setMessageKey(){},getMessageId(){return null;},
        onStopCopy(status){if(status===0)resolve();else reject(new Error(gmText("Could not move the draft to Trash.")));}
      },true);
    }catch(error){reject(error)}
  });
}
// Native compose assumes window.content resolves its primary editor. In an
// embedded chrome window that legacy lookup can be null during startup.
function installEmbeddedComposeContent(native) {
  const previous=Object.getOwnPropertyDescriptor(native,'content');
  const get=()=>native.document.getElementById('messageEditor')?.contentWindow || null;
  Object.defineProperty(native,'content',{configurable:true,enumerable:previous?.enumerable ?? true,get});
  return {close(){
    try{
      if(Object.getOwnPropertyDescriptor(native,'content')?.get!==get)return;
      if(previous)Object.defineProperty(native,'content',previous);else delete native.content;
    }catch(_){/* The disposable compose window may already have been destroyed. */}
  }};
}
// An editor object can exist before native body/signature initialization ends.
// Observe the native completion event before exposing an editable composer.
function watchInlineComposeBodyReady(native) {
  let ready=false,compose=null,closed=false;
  const listener={NotifyComposeFieldsReady(){},ComposeProcessDone(){},SaveInFolderDone(){},NotifyComposeBodyReady(){if(!closed)ready=true}};
  function init(){
    if(closed || compose)return;
    compose=native.gMsgCompose;compose?.RegisterStateListener(listener);
  }
  native.addEventListener('compose-window-init',init,true);
  return {get ready(){return ready},close(){if(closed)return;closed=true;native.removeEventListener('compose-window-init',init,true);compose?.UnregisterStateListener(listener);}};
}
function styleComposeBody(native, inline = false) {
  const utils=native.document.getElementById?.('messageEditor')?.contentWindow?.windowUtils;
  if(!utils)return {close(){}};
  const typography = 'font:small/1.5 Arial,Helvetica,sans-serif;letter-spacing:normal;';
  const css = (inline ? 'body{margin:12px 20px;}' : '') + 'body{' + typography + '}' +
    (native.gMsgCompose.composeHTML ? '' : 'body>pre,pre.moz-signature{' + typography + '}');
  const uri='data:text/css;charset=utf-8,'+encodeURIComponent(css);
  // Sheet loading is presentation-only. Inserting <style> into an editable
  // document marks it modified and can interfere with native startup/autosave.
  utils.loadSheetUsingURIString(uri,utils.USER_SHEET);
  return {close(){try{utils.removeSheetUsingURIString(uri,utils.USER_SHEET)}catch(_){}}};
}
// Parse the saved MIME directly: opening a native window merely to obtain its
// arguments causes a visible flash and creates two editors for the same draft.
async function inlineDraftParams(header,services=MailServices,interfaces=Ci,classes=Cc,modules=ChromeUtils,forward=false) {
  const {MsgHdrToMimeMessage}=modules.importESModule('resource:///modules/gloda/MimeMessage.sys.mjs');
  const mime=await new Promise((resolve,reject)=>{
    try {MsgHdrToMimeMessage(header,null,(_header,message)=>message?resolve(message):reject(new Error('Could not load the saved draft.')),true,{saneBodySize:false,examineEncryptedParts:true})}
    catch(error){reject(error)}
  });
  const value=name=>(mime.headers?.[name] || []).join(', ');
  const params=classes['@mozilla.org/messengercompose/composeparams;1'].createInstance(interfaces.nsIMsgComposeParams);
  const fields=classes['@mozilla.org/messengercompose/composefields;1'].createInstance(interfaces.nsIMsgCompFields);
  const uri=header.folder.getUriForMsg(header);
  const bodies=[];
  function visit(part,root=false) {
    if(part.isEncrypted)throw new Error('This encrypted draft cannot be resumed inline. Open it from Drafts in the classic composer.');
    if(!root && (part.url || part.contentType==='message/rfc822'))return;
    if(['text/plain','text/html','text/enriched'].includes(part.contentType) && typeof part.body==='string')bodies.push(part);
    for(const child of part.parts || [])visit(child);
  }
  visit(mime,true);
  const body=bodies.find(part=>part.contentType==='text/html' || part.contentType==='text/enriched') || bodies[0] || (forward?{contentType:'text/plain',body:''}:null);
  if(!body)throw new Error('The message has no readable body. Open it in the classic composer.');
  params.type=forward?interfaces.nsIMsgCompType.ForwardInline:interfaces.nsIMsgCompType.Draft;
  params.format=body.contentType==='text/plain'?interfaces.nsIMsgCompFormat.PlainText:interfaces.nsIMsgCompFormat.HTML;
  params.originalMsgURI=uri;params.origMsgHdr=header;
  const identityKey=forward?'':value('x-identity-key');
  params.identity=identityKey?services.accounts.getIdentity(identityKey):null;
  if(!params.identity){const {MailUtils}=modules.importESModule('resource:///modules/MailUtils.sys.mjs');[params.identity]=MailUtils.getIdentityForHeader(header,params.type)}
  if(!params.identity)throw new Error('The draft account identity is unavailable.');
  for(const [name,property] of Object.entries({'from':'from','to':'to','cc':'cc','bcc':'bcc','reply-to':'replyTo','subject':'subject','references':'references','newsgroups':'newsgroups','followup-to':'followupTo','organization':'organization','priority':'priority','fcc':'fcc','x-mozilla-fcc2':'fcc2'})) {
    if(forward && !['subject'].includes(property))continue;
    const raw=value(name);if(raw)fields[property]=services.mimeConverter?.decodeMimeHeader(raw,null,false,true) || raw;
  }
  if(!forward)fields.draftId=uri;fields.body=body.body;
  const info=value('x-mozilla-draft-info');
  fields.attachVCard=/\bvcard=1\b/.test(info);fields.returnReceipt=/\breceipt=1\b/.test(info);
  fields.DSN=/\bDSN=1\b/i.test(info);
  const attachments=mime.allUserAttachments || [],seen=new Set();
  for(const part of attachments) {
    if(!part.url || seen.has(part.url))continue;seen.add(part.url);
    const attachment=classes['@mozilla.org/messengercompose/attachment;1'].createInstance(interfaces.nsIMsgAttachment);
    attachment.url=part.url;attachment.name=part.name || '';attachment.contentType=part.contentType;
    if(Number.isFinite(part.size))attachment.size=part.size;
    fields.addAttachment(attachment);
  }
  // Use local MIME-part URLs for embedded images; the native editor packages
  // them on save/send, instead of requesting remote image content.
  function inlineImages(part) {
    const cid=part.headers?.['content-id']?.[0]?.replace(/^<|>$/g,'');
    if(cid && part.url && body.contentType!=='text/plain')fields.body=fields.body.split('cid:'+cid).join(part.url.replaceAll('&','&amp;'));
    for(const child of part.parts || [])inlineImages(child);
  }
  inlineImages(mime);
  if(forward){
    // Unlike replies, native ForwardInline initialization expects MIME content
    // already in compFields. Never copy the original recipients or draft flags.
    const decode=raw=>services.mimeConverter?.decodeMimeHeader(raw,null,false,true) || raw;
    const envelope=['-------- Forwarded Message --------',...['subject','date','from','to','cc'].filter(name=>value(name)).map(name=>`${name[0].toUpperCase()+name.slice(1)}: ${decode(value(name))}`)].join('\n');
    const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
    fields.body=body.contentType==='text/plain'?`\n\n${envelope}\n\n${fields.body}`:`<br><br><div class="moz-forward-container"><pre>${escape(envelope)}</pre>${fields.body}</div>`;
    fields.subject='Fwd: '+decode(value('subject') || header.mime2DecodedSubject || '');
    fields.attachVCard=false;fields.returnReceipt=false;fields.DSN=false;
  }
  params.composeFields=fields;return params;
}
var pendingInlineDrafts=new WeakMap();
async function resumeInlineDraft(win,header,placement,load=inlineDraftParams) {
  const existing=inlineComposeControllers.get(win);
  if(existing?.restoreDraft?.(header))return;
  if(existing?.active && !existing.restoreDraft){existing.returnInline();return;}
  const token={};pendingInlineDrafts.set(win,token);
  try {
    const params=await load(header);
    if(pendingInlineDrafts.get(win)!==token || (placement.isCurrent && !placement.isCurrent()))return;
    // Another reply may have been started while the draft was loading.
    const current=inlineComposeControllers.get(win);
    if(current?.restoreDraft?.(header))return;
    if(current?.active && !current.restoreDraft){current.returnInline();return;}
    const composer=current || createInlineComposeDeck(win);inlineComposeControllers.set(win,composer);
    composer.open(header,'cmd_editDraft',{...placement,params});
  }finally{if(pendingInlineDrafts.get(win)===token)pendingInlineDrafts.delete(win)}
}
// Thunderbird 159 uses a subgrid for addressing; earlier releases use flex.
// Keep native grid children in their slots instead of reparenting controls.
function inlineComposeUsesHeaderGrid(native) {
  const headers=native.document.getElementById?.('MsgHeadersToolbar');
  return !!headers && native.getComputedStyle?.(headers).display==='grid';
}
function inlineComposeGridCSS() {
  return `
    #MsgHeadersToolbar { grid-template-columns:0 36px minmax(0,1fr)!important; }
    #top-gradient-box,#recipientsContainer,.address-row,#subject-box { grid-column:1 / -1!important; grid-template-columns:subgrid!important; }
    #identityLabel-box,.address-label-container { grid-column:2!important; justify-content:flex-start!important; }
    #identity-container,.address-container,#msgSubjectContainer { grid-column:3!important; min-width:0!important; }
    #identity-container { display:flex!important; align-items:center!important; }
    #msgIdentity { flex:1 1 0!important; min-width:0!important; max-width:none!important; }
    #addressRowTo:has(> #extraAddressRowsArea) { grid-template-columns:0 36px minmax(0,1fr) auto!important; }
    #extraAddressRowsArea { grid-column:4!important; grid-row:1!important; flex:0 0 auto!important; margin-inline-start:8px!important; }
    #subject-box > .aw-firstColBox { grid-column:1!important; }
    #msgSubjectContainer { grid-column:2 / -1!important; }
    #msgSubjectBox,#msgSubject { width:100%!important; min-width:0!important; }
  `;
}
// Wait for the embedded editor's final layout before positioning its header.
function revealInlineDraft(win,panel,isCurrent) {
  let stopped=false,observer=null,timer=null;
  const stop=()=>{if(stopped)return;stopped=true;observer?.disconnect();if(timer!==null)win.clearTimeout(timer);for(const type of ['wheel','pointerdown','keydown'])win.removeEventListener?.(type,stop,true)};
  const reveal=()=>{if(stopped)return;if(!isCurrent()){stop();return}panel.scrollIntoView?.({block:'start',inline:'nearest',behavior:'instant'})};
  const schedule=()=>{if(win.requestAnimationFrame)win.requestAnimationFrame(reveal);else reveal()};
  // Native message frames above the draft can finish sizing after the editor.
  // Follow that layout briefly, but yield immediately to intentional user input.
  if(win.ResizeObserver && panel.parentNode){
    observer=new win.ResizeObserver(schedule);observer.observe(panel.parentNode);
    for(const type of ['wheel','pointerdown','keydown'])win.addEventListener?.(type,stop,true);
    timer=win.setTimeout(stop,3000);
  }
  schedule();
}
function createInlineCompose(win,hooks={}) {
  let api;
  const doc=win.document;let browser=null,panel=null,originalHeader=null,originalCommand=null,ready=false,observer=null;
  let restoreChrome=null,loadingTimer=null,inlineContainer=null,scrollHost=null,presentation='inline',bar=null,title=null,floatButton=null,windowButton=null,transferBusy=false,attachmentPicker=null,draftStatus=null,floatingResize=null,sendStatus=null;
  let sendNotice=null,noticeTimer=null,scrim=null,minimized=false,minimizeButton=null,bodyReadyWatcher=null,bodySheet=null,composeContentBridge=null;
  let grammarTrial=null,writingCheckRefresh=null;
  let changeAutosave=null,attachmentDrop=null,pendingForward=null,composeShortcuts=null,syncInlineReplyChrome=null;
  const main=win.browsingContext.topChromeWindow;
  function stopObserver(){if(observer){Services.obs.removeObserver(observer,'chrome-document-global-created');observer=null;}}
  function dispose(){
    pendingForward=null;
    if(writingCheckRefresh)languageToolSettingListeners.delete(writingCheckRefresh);writingCheckRefresh=null;
    grammarTrial?.close();grammarTrial=null;
    bodyReadyWatcher?.close();bodyReadyWatcher=null;bodySheet?.close();bodySheet=null;
    composeShortcuts?.close();composeShortcuts=null;syncInlineReplyChrome=null;
    changeAutosave?.close();changeAutosave=null;
    sendStatus?.close();sendStatus=null;
    draftStatus?.close();draftStatus=null;floatingResize?.close();floatingResize=null;
    attachmentDrop?.close();attachmentDrop=null;
    attachmentPicker?.close();attachmentPicker=null;
    stopObserver();if(loadingTimer!==null)win.clearTimeout(loadingTimer);loadingTimer=null;
    restoreChrome?.();restoreChrome=null;
    browser?.remove();composeContentBridge?.close();composeContentBridge=null;panel?.remove();scrim?.remove();scrim=null;minimized=false;browser=panel=originalHeader=originalCommand=null;ready=false;
    hooks.disposed?.();
  }
  function requestClose(){
    if(!browser)return true;
    if(transferBusy)return false;
    const native=browser.contentWindow;
    if(!native.gMsgCompose){dispose();return true;}
    if(native.ComposeCanClose()){dispose();return true;}
    return false;
  }
  async function saveAndClose(){
    if(!browser || transferBusy)return;
    const native=browser.contentWindow;
    if(!native.gMsgCompose){dispose();return;}
    if(native.gSendOperationInProgress || native.gSaveOperationInProgress){gmBindValue(title, "textContent", () => gmText("Wait for the current send or save to finish."));return;}
    transferBusy=true;
    try{
      if(shouldSaveDraft(native) && (native.gContentChanged || native.gMsgCompose.bodyModified || !native.gMsgCompose.compFields.draftId))await saveInlineReplyDraft(native,win);
      dispose();
    }catch(error){gmBindValue(title, "textContent", () => error.message || gmText("Could not save the draft. Your reply remains open."));}
    finally{transferBusy=false;}
  }
  async function discard(){
    if(!ready || transferBusy || !browser)return;
    const native=browser.contentWindow;
    if(native.gSendOperationInProgress || native.gSaveOperationInProgress){gmBindValue(title, "textContent", () => gmText("Wait for the current send or save to finish."));return;}
    transferBusy=true;
    // Pause autosave while the saved copy is moved; restore it if Trash fails.
    if(native.gAutoSaveTimeout)native.clearTimeout(native.gAutoSaveTimeout);
    try{await trashInlineDraft(native,MailServices,main.msgWindow);hideSendNotice();dispose();}
    catch(error){gmBindValue(title, "textContent", () => error.message || gmText("Could not discard. Your message remains open."));
      if(native.gAutoSaveInterval)native.gAutoSaveTimeout=native.setTimeout(native.AutoSave,native.gAutoSaveInterval);
    }finally{transferBusy=false;}
  }
  function minimize(){
    if(!panel)return;
    if(minimized){hooks.restoring?.();minimized=false;panel.style.transform='';labelControl(minimizeButton,'minimize',gmText("Minimize"));browser?.focus();hooks.changed?.();return;}
    float();minimized=true;
    // Translate the intact panel below the viewport, retaining editor layout,
    // signature, undo history and attachment state. Never display:none it.
    panel.style.transform='translateY(calc(100% - 40px))';
    labelControl(minimizeButton,'maximize',gmText("Restore composer"));
    hooks.changed?.();
  }
  function parentClose(event){if(browser && !requestClose())event.preventDefault();}
  main.addEventListener('close',parentClose,true);
  const tabmail=main.document.getElementById('tabmail');
  const tab=tabmail?.tabInfo.find(item=>item.chromeBrowser?.contentWindow===win);
  const mode=tab?.mode,previousTryClose=mode?.tryCloseTab;
  function tryCloseTab(candidate){
    if(candidate===tab && browser && !requestClose())return false;
    return previousTryClose?previousTryClose.apply(this,arguments):true;
  }
  if(mode)mode.tryCloseTab=tryCloseTab;
  function detach(){
    sidebarResize?.disconnect();win.removeEventListener('resize',fitComposeToContent);win.removeEventListener('scroll',positionSendNotice,true);
    main.removeEventListener('close',parentClose,true);
    if(mode?.tryCloseTab===tryCloseTab)mode.tryCloseTab=previousTryClose;
    win.removeEventListener('unload',unload);
  }
  function unload(){detach();dispose();sendNotice?.remove();if(noticeTimer!==null)win.clearTimeout(noticeTimer);}
  win.addEventListener('unload',unload,{once:true});
  function hideSendNotice(){if(sendNotice){sendNotice.hidden=true;sendNotice.style.display='none';}}
  function positionSendNotice(){
    if(!sendNotice)return;
    const footer=browser?.contentDocument?.getElementById('compose-toolbox');
    const frameTop=browser?.getBoundingClientRect?.().top;
    const footerTop=footer?.getBoundingClientRect?.().top;
    const bottom=panel && !panel.hidden && Number.isFinite(frameTop) && Number.isFinite(footerTop)?Math.max(88,win.innerHeight-frameTop-footerTop+8):24;
    sendNotice.style.bottom=`${bottom}px`;
  }
  function fitComposeToContent(){
    positionSendNotice();
    if(!panel)return;
    const sidebar=doc.getElementById('folderPane')?.getBoundingClientRect?.();
    const viewport=doc.documentElement.getBoundingClientRect?.();
    const rtl=doc.documentElement.dir==='rtl';
    const splitter=doc.getElementById('folderPaneSplitter')?.getBoundingClientRect?.();
    const edge=rtl?Math.min(sidebar?.left ?? 0,splitter?.left ?? sidebar?.left ?? 0):Math.max(sidebar?.right || 0,splitter?.right || 0);
    const boundary=sidebar?.width>0?Math.max(0,rtl?(viewport?.right || win.innerWidth)-edge:edge-(viewport?.left || 0)):0;
    if(presentation==='full'){
      panel.style.left='12px';panel.style.right='12px';
    }
    panel.style.maxWidth=`max(0px,calc(100vw - ${presentation==='full'?24:boundary+(presentation==='floating'?32:0)}px))`;
    floatingResize?.update(presentation==='floating',{maxWidth:(viewport?.width || win.innerWidth || 1024)-boundary-32,maxHeight:(viewport?.height || win.innerHeight || 768)-24});
  }
  const sidebarResize=win.ResizeObserver?new win.ResizeObserver(fitComposeToContent):null;
  const sidebar=doc.getElementById('folderPane');if(sidebar)sidebarResize?.observe(sidebar);
  win.addEventListener('resize',fitComposeToContent);win.addEventListener('scroll',positionSendNotice,true);
  function setPresentation(next){
    if(!panel)return;
    presentation=next;minimized=false;panel.setAttribute('data-presentation',next);if(scrim)scrim.hidden=next!=='full';
    const common='display:flex;flex-direction:column;min-height:320px;box-sizing:border-box;isolation:isolate;background:light-dark(#ffffff,#18181b);border:1px solid var(--layout-border-0,#dadce0);border-radius:12px;overflow:hidden;';
    panel.style.cssText=common+(next==='inline'?'position:relative;height:460px;margin:16px 0 20px 56px;box-shadow:0 1px 3px #0002;':next==='full'?'position:fixed;z-index:1000;inset:12px;width:auto;height:calc(100% - 24px);min-height:0;border:0;border-radius:12px;box-shadow:0 8px 32px #0004;':'position:fixed;z-index:1000;inset:auto 16px 12px auto;width:min(600px,calc(100vw - 32px));height:min(640px,80vh);box-shadow:0 4px 22px #0003;');
    if(typeof syncInlineReplyChrome==='function')syncInlineReplyChrome(next);
    if(originalCommand==='cmd_newMessage') {
      labelControl(floatButton,next==='full'?'detach':'window',next==='full'?gmText("Detach message"):gmText("Expand in this window"));
      floatButton.hidden=false;
    }else{
      const label=next==='inline'?gmText("Detach reply into a floating panel"):gmText("Return reply below the message");
      labelControl(floatButton,next==='inline'?'detach':'inline',next==='inline'?gmText("Detach reply"):gmText("Return to conversation"),label);
      floatButton.hidden=next!=='inline' && (!inlineContainer?.isConnected || scrollHost?.hidden);
    }
    windowButton.hidden=next==='inline' || originalCommand==='cmd_newMessage';
    windowButton.style.display=windowButton.hidden?'none':'inline-flex';
    floatButton.style.display=floatButton.hidden?'none':'inline-flex';
    if(minimizeButton){labelControl(minimizeButton,'minimize',gmText("Minimize"));minimizeButton.style.order='-1';}
    fitComposeToContent();
    hooks.changed?.();
  }
  function float(){
    if(!panel)return;
    // An atomic move keeps the browser/editor and its undo/attachments alive.
    if(panel.parentNode!==doc.documentElement){
      if(typeof doc.documentElement.moveBefore!=='function')throw new Error(gmText("State-preserving panel moves are unavailable."));
      doc.documentElement.moveBefore(panel,null);
    }
    setPresentation('floating');
  }
  function returnInline(){
    if(originalCommand==='cmd_newMessage'){setPresentation('full');return;}
    if(!inlineContainer?.isConnected || scrollHost?.hidden)return;
    inlineContainer.moveBefore(panel,null);setPresentation('inline');panel.scrollIntoView({block:originalCommand==='cmd_editDraft'?'start':'nearest',behavior:'instant'});
  }
  async function separateWindow(){
    if(!ready || transferBusy)return;
    transferBusy=true;windowButton.disabled=true;floatButton.disabled=true;
    const native=browser.contentWindow;
    try {
      gmBindValue(title, "textContent", () => gmText("Saving draft before opening a separate window…"));
      const subject=native.document.getElementById('msgSubject').value;
      const uri=await saveInlineReplyDraft(native,win);
      // Drafts must go through the compose service so their MIME body and attachments
      // are loaded; opening messengercompose.xhtml with empty fields loses that step.
      const newWindow=await new Promise((resolve,reject)=>{
        let timer;
        const opened={observe(subject,topic){if(topic!=='domwindowopened')return;
          Services.ww.unregisterNotification(opened);win.clearTimeout(timer);resolve(subject);}};
        Services.ww.registerNotification(opened);
        timer=win.setTimeout(()=>{Services.ww.unregisterNotification(opened);reject(new Error(gmText("Could not open a separate window; the draft remains here.")));},15000);
        try {
          const draftHeader=MailServices.messageServiceFromURI(uri).messageURIToMsgHdr(uri);
          MailServices.compose.OpenComposeWindow(null,draftHeader,uri,Ci.nsIMsgCompType.Draft,
            Ci.nsIMsgCompFormat.Default,native.gCurrentIdentity,null,main.msgWindow);
        }catch(error){Services.ww.unregisterNotification(opened);win.clearTimeout(timer);reject(error);}
      });
      await new Promise((resolve,reject)=>{
        let listener=null,compose=null;
        const cleanup=()=>{win.clearTimeout(timer);newWindow.removeEventListener('compose-window-init',init,true);if(listener)compose.UnregisterStateListener(listener);};
        const timer=win.setTimeout(()=>{cleanup();reject(new Error(gmText("The new window did not finish loading; the saved reply remains here.")));},30000);
        function init(){
          compose=newWindow.gMsgCompose;
          listener={NotifyComposeFieldsReady(){},ComposeProcessDone(){},SaveInFolderDone(){},NotifyComposeBodyReady(){
            newWindow.gMsgCompose.compFields.subject=subject;
            newWindow.document.getElementById('msgSubject').value=subject;
            newWindow.SetComposeWindowTitle();cleanup();resolve();}};
          compose.RegisterStateListener(listener);
        }
        newWindow.addEventListener('compose-window-init',init,true);
      });
      // Release the old editor only after the native draft has loaded in its successor.
      dispose();newWindow.focus();
    }catch(error){gmBindValue(title, "textContent", () => error.message || gmText("Could not detach; your reply remains open."));}
    finally{transferBusy=false;if(windowButton)windowButton.disabled=!ready;if(floatButton)floatButton.disabled=false;}
  }
  function labelControl(control,kind,label,description=label){
    const paths={
      detach:'M3 5h18v14H3z M3 9h18 M13 12h6v5h-6z',
      inline:'M3 5h18v14H3z M3 9h18 M6 12h6 M6 15h10',
      window:'M8 3h13v13 M3 8h13v13H3z',
      save:'M4 3h14l3 3v15H3V3z M7 3v6h10V3 M7 21v-8h10v8',
      close:'M6 6l12 12 M18 6L6 18',minimize:'M5 17h14',maximize:'M5 9V5h4 M15 5h4v4 M19 15v4h-4 M9 19H5v-4'
    };
    control.textContent='';
    const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','18');svg.setAttribute('height','18');svg.setAttribute('aria-hidden','true');
    const path=doc.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',paths[kind]);path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.6');path.setAttribute('stroke-linejoin','round');svg.append(path);
    const text=doc.createElement('span');gmBindAction(text,'textContent',label);control.append(svg,text);
    gmBindAction(control,'title',description);gmBindAction(control,'aria-label',description,true);
    text.style.display='none';
    control.style.cssText='display:inline-flex;align-items:center;justify-content:center;flex:0 0 28px;box-sizing:border-box;min-width:0;min-height:0;min-inline-size:0;min-block-size:0;margin:0;width:28px;height:28px;border:0;border-radius:4px;background:transparent;color:inherit;padding:5px;cursor:pointer;';
  }
  function button(label,handler){const node=doc.createElement('button');node.type='button';gmBindAction(node,'textContent',label);node.addEventListener('click',handler);return node;}
  return api = {
    open(header,command,placement={}){
      if(browser){
        if(minimized)minimize();
        panel.hidden=false;browser.focus();return;
      }
      if(command==='cmd_forwardInline' && !placement.params){
        if(pendingForward)return;
        const token={};pendingForward=token;
        inlineDraftParams(header,MailServices,Ci,Cc,ChromeUtils,true).then(params=>{
          if(pendingForward!==token)return;
          pendingForward=null;
          if(placement.isCurrent && !placement.isCurrent())return;
          this.open(header,command,{...placement,params});
        }).catch(error=>{
          if(pendingForward!==token)return;
          pendingForward=null;
          Services.prompt.alert(main,'Thunder-G',`Could not load the forwarded message. ${error.message || error}`);
        });
        return;
      }
      let replyLabels=null;
      const onSendState=state=>{
        if(state.state==='sending' && placement.labelMessages && ['cmd_replySender','cmd_replyall','cmd_editDraft'].includes(command)){
          replyLabels?.close();
          try{replyLabels=installSentReplyLabels(browser.contentWindow,placement.labelMessages());}
          catch(error){console.error('Thunder-G: could not start reply label inheritance.',error);}
        }
        replyLabels?.update(state);
        if(!sendNotice){
          sendNotice=doc.createElement('div');sendNotice.className='gm-send-notice';sendNotice.setAttribute('role','status');sendNotice.setAttribute('aria-live','polite');
          sendNotice.style.cssText='position:fixed;z-index:10000;bottom:24px;left:24px;max-width:min(440px,calc(100vw - 48px));box-sizing:border-box;padding:8px 10px;border-radius:4px;background:#202124;color:#fff;font:12px/1.35 var(--gm-ui-font, sans-serif);display:flex;align-items:flex-start;gap:12px;box-shadow:0 4px 16px #0004;';
          doc.documentElement.append(sendNotice);
        }
        if(noticeTimer!==null)win.clearTimeout(noticeTimer);noticeTimer=null;sendNotice.hidden=false;sendNotice.style.display='flex';
        const labels={sending:gmText("Sending…"),sent:gmText("Sent"), 'saving-draft':gmText("Sending failed. Saving draft…"),'draft-saved':gmText("Not sent. Saved to Drafts."),'draft-error':gmText("Not sent. Draft could not be saved. Your reply is still open.")};
        const message=doc.createElement('span');gmBindAction(message,'textContent',labels[state.state]);
        if(state.error && !['sending','sent'].includes(state.state))message.textContent+=` ${state.error}`;
        if(state.state==='draft-error' && state.draftError)message.textContent+=gmText(" Draft: $1", state.draftError);
        const dismiss=button('×',hideSendNotice);gmBindAttribute(dismiss, 'aria-label', () => gmText("Dismiss notification"));gmBindValue(dismiss, "title", () => gmText("Dismiss"));
        dismiss.style.cssText='flex:none;border:0;padding:0 2px;background:transparent;color:#fff;font:18px/1 var(--gm-ui-font, sans-serif);cursor:pointer;';
        sendNotice.replaceChildren(message,dismiss);
        // display:none destroys the embedded editor. Thunderbird serializes
        // that editor AFTER compose-send-message, so keep its layout alive.
        if(panel){panel.hidden=false;panel.style.opacity=state.state==='sending'?'.65':'';}
        try{placement.onSendState?.(state)}catch(error){console.error(gmText("Thunder-G: could not update send feedback."),error)}
        positionSendNotice();
        if(['sent','draft-saved','draft-error'].includes(state.state))noticeTimer=win.setTimeout(()=>{noticeTimer=null;hideSendNotice();},state.state==='sent'?6000:12000);
      };
      const isNew=command==='cmd_newMessage';
      const compactReplyMode=!isNew && gmailInlineReplyHeader && (command!=='cmd_editDraft' || !!placement.container);
      const initialPlacement=placement;
      let headersExpanded=!compactReplyMode,replyMenu=null,floatingRecipients=null,floatingRecipientsText=null;
      function closeReplyMenu(){replyMenu?.remove();replyMenu=null;}
      function updateReplyModeIcon(cmd){
        const pathEl=replyModeBtn?.querySelector?.('path');
        if(!pathEl)return;
        const iconPaths={
          cmd_replyall:'M7 8V5l-7 7 7 7v-3l-4-4 4-4zm6 1V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z',
          cmd_forwardInline:'M14 9V5l7 7-7 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11z'
        };
        pathEl.setAttribute('d',iconPaths[cmd] || 'M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z');
      }
      function updatePanelTitle(cmd){
        if(!title)return;
        gmBindValue(title, "textContent", () => cmd==='cmd_editDraft'?`Draft · ${header.mime2DecodedSubject || gmText("(No subject)")}`:isNew?gmText("New Message"):`${cmd==='cmd_forwardInline'?gmText("Forward"):cmd==='cmd_replyall'?gmText("Reply all"):gmText("Reply")} · ${header.mime2DecodedSubject || gmText("(No subject)")}`);
      }
      function resolveReplySourceHeader(){
        const isDraft=originalCommand==='cmd_editDraft' || !!(originalHeader?.flags & Ci?.nsMsgMessageFlags?.Draft);
        if(!isDraft)return originalHeader;
        const thread=placement.labelMessages?.() || [];
        const refs=String(params?.composeFields?.references || originalHeader?.getStringProperty?.('references') || '').trim().split(/\s+/).map(s=>s.replace(/^<|>$/g,'')).filter(Boolean);
        if(refs.length){
          const parentId=refs[refs.length-1];
          const match=thread.find(h=>h?.messageId?.replace(/^<|>$/g,'')===parentId);
          if(match)return match;
        }
        const nonDrafts=thread.filter(h=>h && !(h.flags & Ci?.nsMsgMessageFlags?.Draft));
        return nonDrafts[nonDrafts.length-1] || originalHeader;
      }
      function switchReplyModeInPlace(nextCommand){
        const native=browser?.contentWindow,cDoc=browser?.contentDocument;
        const sourceHeader=resolveReplySourceHeader();
        if(!native?.gMsgCompose || !cDoc || !sourceHeader)return false;
        const parse=(raw)=>{try{return MailServices.headerParser.parseDecodedHeader(raw || '');}catch(_){return [];}};
        const format=(list)=>list.map(a=>a.fullAddress || (a.name?`${a.name} <${a.email}>`:a.email)).filter(Boolean).join(', ');
        const myEmail=(native.gCurrentIdentity?.email || '').toLowerCase();
        if(nextCommand==='cmd_replySender' || nextCommand==='cmd_replyall'){
          let toList=parse(sourceHeader.replyTo || sourceHeader.mime2DecodedAuthor || sourceHeader.author);
          if(toList.length && toList.every(a=>a.email?.toLowerCase()===myEmail)){
            const recips=parse(sourceHeader.mime2DecodedTo || sourceHeader.recipients);
            if(recips.length)toList=recips;
          }
          const seen=new Set(toList.map(a=>a.email?.toLowerCase()).filter(Boolean));
          if(myEmail)seen.add(myEmail);
          const ccList=[];
          if(nextCommand==='cmd_replyall'){
            for(const addr of [...parse(sourceHeader.mime2DecodedTo || sourceHeader.recipients),...parse(sourceHeader.ccList)]){
              const email=addr.email?.toLowerCase();
              if(!email || seen.has(email))continue;
              seen.add(email);ccList.push(addr);
            }
          }
          cDoc.querySelectorAll?.('#addressRowTo mail-address-pill, #addressRowCc mail-address-pill').forEach(p=>p.remove());
          native.gMsgCompose.compFields.to=format(toList);
          native.gMsgCompose.compFields.cc=format(ccList);
          native.CompFields2Recipients?.(native.gMsgCompose.compFields);
          const ccRow=cDoc.getElementById('addressRowCc');
          if(ccRow)ccRow.classList.toggle('hidden',ccList.length===0);
        }else if(nextCommand==='cmd_forwardInline'){
          cDoc.querySelectorAll?.('#addressRowTo mail-address-pill, #addressRowCc mail-address-pill, #addressRowBcc mail-address-pill').forEach(p=>p.remove());
          native.gMsgCompose.compFields.to='';
          native.gMsgCompose.compFields.cc='';
          native.gMsgCompose.compFields.bcc='';
          setHeadersExpanded(true,'toAddrInput');
        }else{return false;}
        originalCommand=nextCommand;command=nextCommand;
        updateReplyModeIcon(nextCommand);updatePanelTitle(nextCommand);updateRecipientChip();
        return true;
      }
      function switchReplyMode(nextCommand){
        if(nextCommand===originalCommand || !originalHeader || transferBusy)return;
        const native=browser?.contentWindow;
        if(nextCommand==='cmd_forwardInline' && (!native?.gMsgCompose || !shouldSaveDraft(native))){
          const targetHeader=originalHeader,targetPlacement={...initialPlacement,params:undefined,presentation:presentation==='floating'?'floating':undefined};
          dispose();
          const deck=inlineComposeControllers.get(win);
          if(deck)deck.open(targetHeader,nextCommand,targetPlacement);
          else api.open(targetHeader,nextCommand,targetPlacement);
          return;
        }
        if(switchReplyModeInPlace(nextCommand))return;
        const targetHeader=originalHeader,targetPlacement={...initialPlacement,params:undefined,presentation:presentation==='floating'?'floating':undefined};
        if(!requestClose())return;
        const deck=inlineComposeControllers.get(win);
        if(deck)deck.open(targetHeader,nextCommand,targetPlacement);
        else api.open(targetHeader,nextCommand,targetPlacement);
      }
      function syncHeaderChrome(){
        const collapsed=compactReplyMode && !headersExpanded;
        const cDoc=browser?.contentDocument;
        cDoc?.documentElement?.toggleAttribute?.('data-gm-collapsed-headers',collapsed);
        cDoc?.documentElement?.toggleAttribute?.('data-gm-inline-reply',presentation==='inline' && compactReplyMode);
        if(floatingRecipients){
          const showFloatingChip=presentation==='floating' && collapsed;
          floatingRecipients.hidden=!showFloatingChip;
          floatingRecipients.style.display=showFloatingChip?'flex':'none';
        }
        const showInlineChip=presentation==='inline' && compactReplyMode && !headersExpanded;
        if(recipientChip){
          recipientChip.hidden=!showInlineChip;
          recipientChip.style.display=showInlineChip?'inline-block':'none';
        }
        if(bar && presentation==='inline' && compactReplyMode){
          bar.style.borderBottom=headersExpanded?'1px solid light-dark(#e8eaed,#3c4043)':'0';
        }
      }
      function setHeadersExpanded(expanded,focusId=null,select=false){
        headersExpanded=!!expanded;
        if(!headersExpanded)updateRecipientChip();
        syncHeaderChrome();
        if(expanded && focusId){
          const target=browser?.contentDocument?.getElementById(focusId);
          target?.focus?.();
          if(select)target?.select?.();
        }
      }
      function readInlineRecipients(){
        const cDoc=browser?.contentDocument,cWin=browser?.contentWindow;
        if(cDoc){
          const pills=[...(cDoc.querySelectorAll?.('#addressRowTo mail-address-pill') || [])];
          const fromPills=pills.map(p=>(p.fullAddress || p.getAttribute('aria-label') || p.querySelector('.pill-label')?.textContent || p.textContent || '').trim()).filter(Boolean);
          const typed=cDoc.getElementById?.('toAddrInput')?.value?.trim();
          if(typed)fromPills.push(typed);
          if(fromPills.length)return fromPills.join(', ');
        }
        const compTo=cWin?.gMsgCompose?.compFields?.to || params?.composeFields?.to || '';
        if(compTo.trim())return compTo;
        if(command==='cmd_replySender')return originalHeader?.mime2DecodedAuthor || originalHeader?.author || '';
        return '';
      }
      function updateRecipientChip(){
        const raw=readInlineRecipients();
        const fallback=gmText("Recipients");
        const summary=formatGmailRecipientSummary(raw,fallback);
        if(recipientChip){
          recipientChip.textContent=summary;
          recipientChip.title=gmText("Click to edit recipients");
          recipientChip.style.color=raw.trim()?'light-dark(#202124,#e8eaed)':'light-dark(#5f6368,#9aa0a6)';
        }
        if(floatingRecipientsText)floatingRecipientsText.textContent=summary;
      }
      function syncInlineReplyChromeImpl(next){
        const isInlineCompact=next==='inline' && compactReplyMode;
        const showReplyModeBtn=compactReplyMode && (next==='inline' || next==='floating');
        if(bar){
          bar.style.background=isInlineCompact?'light-dark(#ffffff,#18181b)':'light-dark(#f2f6fc,#292a2d)';
          bar.style.borderBottom=isInlineCompact && headersExpanded?'1px solid light-dark(#e8eaed,#3c4043)':'0';
        }
        if(title)title.hidden=isInlineCompact;
        if(replyModeBtn)replyModeBtn.style.display=showReplyModeBtn?'inline-flex':'none';
        if(minimizeButton)minimizeButton.style.display=isInlineCompact?'none':'inline-flex';
        if(save)save.style.display=isInlineCompact?'none':'inline-flex';
        if(!showReplyModeBtn)closeReplyMenu();
        syncHeaderChrome();
      }
      syncInlineReplyChrome=syncInlineReplyChromeImpl;
      const params=placement.params || (isNew?inlineNewMessageParams(placement.folder):inlineReplyParams(header,command));originalHeader=header;originalCommand=command;
      inlineContainer=placement.container || doc.documentElement;scrollHost=placement.scrollHost || null;
      scrim=doc.createElement('div');scrim.className='gm-compose-scrim';scrim.hidden=true;scrim.style.cssText='position:fixed;inset:0;background:#0005;z-index:999;';doc.documentElement.append(scrim);
      panel=doc.createElement('section');panel.className='gm-inline-compose';gmBindAttribute(panel, 'aria-label', () => isNew?gmText("New message in this window"):gmText("Reply in this window"));
      bar=doc.createElement('div');bar.style.cssText='display:flex;align-items:center;gap:4px;padding:6px 12px;min-height:40px;box-sizing:border-box;flex:none;border-radius:11px 11px 0 0;background:light-dark(#f2f6fc,#292a2d);color:light-dark(#16345c,#e8eaed);position:relative;z-index:20;';
      const replyModeBtn=doc.createElement('button');replyModeBtn.type='button';replyModeBtn.className='gm-inline-reply-mode';
      replyModeBtn.style.cssText='display:none;align-items:center;gap:4px;height:28px;padding:0 6px;border:0;border-radius:6px;background:transparent;color:light-dark(#444746,#bdc1c6);cursor:pointer;font-size:13px;flex:none;';
      replyModeBtn.setAttribute('aria-haspopup','menu');
      gmBindAttribute(replyModeBtn,'aria-label',()=>gmText("Reply options"));
      {
        const iconPaths={
          cmd_replyall:'M7 8V5l-7 7 7 7v-3l-4-4 4-4zm6 1V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z',
          cmd_forwardInline:'M14 9V5l7 7-7 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11z'
        };
        const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
        svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','16');svg.setAttribute('height','16');svg.setAttribute('aria-hidden','true');
        const path=doc.createElementNS('http://www.w3.org/2000/svg','path');
        path.setAttribute('d',iconPaths[command] || 'M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z');
        path.setAttribute('fill','currentColor');
        svg.append(path);
        const caret=doc.createElement('span');caret.textContent='▾';caret.style.cssText='font-size:10px;line-height:1;';
        replyModeBtn.append(svg,caret);
      }
      replyModeBtn.addEventListener('click',event=>{
        event.stopPropagation();
        if(replyMenu){closeReplyMenu();return;}
        replyMenu=doc.createElement('div');replyMenu.setAttribute('role','menu');
        replyMenu.style.cssText='position:absolute;top:100%;left:8px;z-index:1001;min-width:170px;padding:6px 0;border-radius:8px;background:light-dark(#ffffff,#292a2d);color:light-dark(#202124,#e8eaed);border:1px solid light-dark(#dadce0,#3c4043);box-shadow:0 4px 16px #0003;font:13px/1.4 var(--gm-ui-font,sans-serif);';
        const addItem=(label,onClick,active=false)=>{
          const item=doc.createElement('button');item.type='button';item.setAttribute('role','menuitem');
          item.textContent=(active?'✓ ':'\u00A0\u00A0\u00A0')+label;
          item.style.cssText='display:block;width:100%;text-align:start;padding:7px 14px;border:0;background:transparent;color:inherit;cursor:pointer;font:inherit;';
          item.addEventListener('mouseenter',()=>{item.style.background='light-dark(#f1f3f4,#3c4043)';});
          item.addEventListener('mouseleave',()=>{item.style.background='transparent';});
          item.addEventListener('mousedown',event=>{event.stopPropagation();});
          item.addEventListener('click',event=>{event.stopPropagation();closeReplyMenu();onClick();});
          replyMenu.append(item);
        };
        const activeMode=originalCommand!=='cmd_editDraft'?originalCommand:(browser?.contentDocument?.querySelectorAll?.('#addressRowCc mail-address-pill')?.length?'cmd_replyall':browser?.contentDocument?.querySelectorAll?.('#addressRowTo mail-address-pill')?.length?'cmd_replySender':'cmd_forwardInline');
        addItem(gmText("Reply"),()=>switchReplyMode('cmd_replySender'),activeMode==='cmd_replySender');
        addItem(gmText("Reply all"),()=>switchReplyMode('cmd_replyall'),activeMode==='cmd_replyall');
        addItem(gmText("Forward"),()=>switchReplyMode('cmd_forwardInline'),activeMode==='cmd_forwardInline');
        const divider=doc.createElement('div');divider.style.cssText='height:1px;margin:4px 0;background:light-dark(#e8eaed,#3c4043);';
        replyMenu.append(divider);
        addItem(gmText("Edit subject"),()=>{if(presentation==='inline')float();setHeadersExpanded(true,'msgSubject',true);});
        if(presentation==='inline')addItem(gmText("Pop out reply"),()=>float());
        else if(inlineContainer?.isConnected && !scrollHost?.hidden)addItem(gmText("Return to conversation"),()=>returnInline());
        bar.append(replyMenu);
        const dismiss=e=>{const path=e.composedPath?.();if(!(path?path.includes(replyMenu)||path.includes(replyModeBtn):replyMenu?.contains(e.target)||e.target===replyModeBtn)){closeReplyMenu();doc.removeEventListener('mousedown',dismiss,true);}};
        doc.addEventListener('mousedown',dismiss,true);
      });
      const recipientChip=doc.createElement('button');recipientChip.type='button';recipientChip.className='gm-inline-recipient-chip';
      recipientChip.style.cssText='display:none;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:start;padding:4px 6px;border:0;border-radius:4px;background:transparent;color:light-dark(#444746,#bdc1c6);cursor:pointer;font:13px/1.3 var(--gm-ui-font,sans-serif);';
      recipientChip.addEventListener('click',()=>setHeadersExpanded(true,'toAddrInput'));
      updateRecipientChip();
      title=doc.createElement('strong');title.style.cssText='flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.9em;font-weight:500;';
      updatePanelTitle(command);
      const titleGroup=doc.createElement('div');titleGroup.style.cssText='display:flex;align-items:center;gap:10px;flex:1;min-width:100px;overflow:hidden;';
      const savedStatus=doc.createElement('span');savedStatus.className='gm-compose-draft-status';savedStatus.setAttribute('role','status');savedStatus.setAttribute('aria-live','polite');savedStatus.style.cssText='flex:none;font-size:12px;white-space:nowrap;';
      titleGroup.append(replyModeBtn,recipientChip,title,savedStatus);
      const save=button('',()=>browser?.contentWindow.goDoCommand('cmd_saveAsDraft'));save.disabled=true;labelControl(save,'save',gmText("Save draft"));
      floatButton=button('',()=>{if(presentation!=='floating')float();else returnInline();});
      windowButton=button('',separateWindow);labelControl(windowButton,'window',gmText("Separate window"),isNew?gmText("Open message in a separate window"):gmText("Open reply in a separate window"));windowButton.disabled=true;
      const close=button('',saveAndClose);labelControl(close,'close',gmText("Close"),isNew?gmText("Close message"):gmText("Close reply"));
      minimizeButton=button('',minimize);labelControl(minimizeButton,'minimize',gmText("Minimize"));
      bar.append(titleGroup,save,floatButton,windowButton,close,minimizeButton);
      minimizeButton.style.order='-1';titleGroup.style.order='-2';close.style.order='2';panel.append(bar);
      writingCheckRefresh=()=>{
        grammarTrial?.close();grammarTrial?.element.remove();grammarTrial=null;
        const nativeDoc=browser?.contentDocument;
        const footer=nativeDoc?.getElementById('composeToolbar2');
        if(!languageToolTrial || !footer)return;
        grammarTrial=createLanguageToolTrial(nativeDoc,()=>browser?.contentWindow,doc);
        const attach=nativeDoc.getElementById('button-attach');
        if(attach?.parentNode===footer)attach.after(grammarTrial.element);
        else footer.append(grammarTrial.element);
      };
      languageToolSettingListeners.add(writingCheckRefresh);
      if(compactReplyMode){
        floatingRecipients=doc.createElement('button');floatingRecipients.type='button';floatingRecipients.className='gm-floating-recipients';
        floatingRecipients.hidden=true;
        floatingRecipients.style.cssText='display:none;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:8px 16px;border:0;border-bottom:1px solid light-dark(#e8eaed,#3c4043);background:light-dark(#ffffff,#18181b);color:light-dark(#5f6368,#9aa0a6);font:13px/1.3 var(--gm-ui-font,sans-serif);text-align:start;cursor:pointer;flex:none;';
        const toLabel=doc.createElement('span');toLabel.textContent='To';toLabel.style.cssText='flex:none;color:light-dark(#5f6368,#9aa0a6);';
        floatingRecipientsText=doc.createElement('span');floatingRecipientsText.style.cssText='flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:light-dark(#202124,#e8eaed);';
        floatingRecipients.append(toLabel,floatingRecipientsText);
        floatingRecipients.addEventListener('click',()=>setHeadersExpanded(true,'toAddrInput'));
        panel.append(floatingRecipients);
        updateRecipientChip();
      }
      floatingResize=installFloatingComposeResize(win,panel);setPresentation(placement.presentation || (placement.container?'inline':'floating'));
      browser=doc.createXULElement('browser');browser.setAttribute('type','content');browser.setAttribute('maychangeremoteness','false');browser.setAttribute('disablehistory','true');browser.setAttribute('flex','1');browser.style.cssText='display:block;flex:1 1 0;min-height:0;min-width:0;width:100%;height:0;border:0;border-radius:0 0 12px 12px;overflow:hidden;background:light-dark(#ffffff,#18181b);';
      const frame=browser;
      observer={observe(subject){
        if(subject.browsingContext!==frame.browsingContext)return;
        subject.arguments=[params];
        composeContentBridge?.close();composeContentBridge=installEmbeddedComposeContent(subject);
        bodyReadyWatcher?.close();bodyReadyWatcher=watchInlineComposeBodyReady(subject);
        subject.close=()=>{if(browser===frame)dispose();};
      }};
      Services.obs.addObserver(observer,'chrome-document-global-created');
      frame.addEventListener('load',event=>{
        if(browser!==frame || event.target!==frame.contentDocument || !frame.contentDocument.documentURI.includes('messengercompose.xhtml'))return;
        const native=frame.contentWindow;stopObserver();
        attachmentPicker=installEmbeddedAttachmentPicker(native,main);
        // Restore the application's browser chrome after compose's native startup hook.
        restoreChrome?.();restoreChrome=null;
        const headerGrid=inlineComposeUsesHeaderGrid(native);
        const style=frame.contentDocument.createElement('style');style.textContent=`
          #compose-toolbar-menubar2,#titlebar,#status-bar{display:none!important}
          html,body{box-sizing:border-box!important;min-width:0!important;min-height:0!important;width:100%!important;height:100%!important;margin:0!important;overflow:hidden!important;border-radius:0 0 12px 12px!important;background:light-dark(#ffffff,#18181b)!important}
          :root[data-gm-collapsed-headers] #MsgHeadersToolbar{height:0!important;min-height:0!important;max-height:0!important;padding-top:0!important;padding-bottom:0!important;margin:0!important;border:0!important;overflow:hidden!important;visibility:hidden!important;pointer-events:none!important}
          :root[data-gm-collapsed-headers] #headersSplitter{display:none!important}
          :root[data-gm-inline-reply] #subject-box{display:none!important;height:0!important;min-height:0!important;max-height:0!important;margin:0!important;padding:0!important;border:0!important;overflow:hidden!important}
          body{display:flex!important;flex-direction:column!important}
          #compose-toolbox{order:3!important;flex:none!important;border-top:1px solid var(--layout-border-0,#dadce0)}
          #composeContentBox{order:1!important;flex:1 1 0!important;min-height:0!important;overflow:hidden!important}
          #appcontent,#messageArea,#content-frame{min-height:0!important}
          #compose-toolbox,#composeToolbar2{background:light-dark(#ffffff,#18181b)!important;background-image:none!important;opacity:1!important;backdrop-filter:none!important}
          /* macOS native titlebar overlap must not follow the toolbar into the footer. */
          #composeToolbar2{margin:0!important;padding:6px!important;overflow:visible!important}
          #compose-toolbox::before,#compose-toolbox::after{display:none!important}
          #button-attach .toolbarbutton-icon{rotate:90deg!important}
          #composeToolbar2 .toolbarbutton-text{display:none!important}
          #button-send .toolbarbutton-text{display:initial!important}
          #button-send{border-radius:20px!important;background:#0b57d0!important;color:white!important;padding:6px 18px!important}
          #composeContentBox{box-shadow:none!important;grid-template-areas:"contacts contacts-splitter headers" "contacts contacts-splitter headers-splitter" "contacts contacts-splitter message" "contacts contacts-splitter attachment-splitter" "contacts contacts-splitter attachment-area" "contacts contacts-splitter format-toolbar"!important;grid-template-rows:min-content min-content minmax(0,1fr) min-content min-content min-content!important}
          #headersSplitter{visibility:hidden!important;height:0!important}
          #MsgHeadersToolbar{background:light-dark(#fff,#18181b)!important;padding:4px 16px!important}
          #top-gradient-box,.address-row,#subject-box{min-height:34px!important;align-items:center!important}
          .aw-firstColBox{width:0!important;min-width:0!important}
          #identityLabel-box,.address-label-container{width:36px!important;min-width:36px!important;max-width:36px!important;margin:0!important;padding:0!important;justify-content:flex-start!important}
          #MsgHeadersToolbar .input-container{border:0!important;outline:0!important;box-shadow:none!important}
          #MsgHeadersToolbar .address-input{border:0!important;outline:0!important;box-shadow:none!important}
          #recipientsContainer .address-row:focus-within{border-bottom-color:#1a73e8!important}
          #identityLabel,.address-label-container label{margin:0!important;font-size:13px!important}
          #msgIdentity{max-width:calc(100% - 60px)!important;flex:1!important;background:transparent!important;border:0!important;box-shadow:none!important}
          .address-container,#msgSubjectContainer{background:transparent!important;border:0!important;border-radius:0!important;box-shadow:none!important}
          #recipientsContainer .address-row,#subject-box{border-bottom:1px solid light-dark(#e8eaed,#3c4043)!important}
          #subjectLabel-box{display:none!important}
          #msgSubject{padding:8px 0!important;border:0!important;background:transparent!important;box-shadow:none!important;font-size:14px!important}
          #FormatToolbox{background:transparent!important;border:0!important;padding:4px 16px!important}
          #FormatToolbar{background:light-dark(#f2f6fc,#303134)!important;border:0!important;border-radius:20px!important;padding:4px 8px!important;margin:0!important;min-height:32px!important}
          #composeToolbar2{display:flex!important;align-items:center!important;gap:2px!important;padding:8px 16px!important;min-height:48px!important}
          #composeToolbar2 > *{flex:0 0 auto!important}
          #composeToolbar2 > :is(spacer,toolbarspring){flex:1 1 auto!important;order:90!important}
          #composeToolbar2 > :is(toolbarseparator,#button-save,#button-contacts,#button-address){display:none!important}
          #button-send{order:0!important;min-height:36px!important;padding:6px 16px!important;margin-inline-end:8px!important}
          #button-attach{order:1!important}
          #composeToolbar2 > :not(#button-send):not(#button-attach){order:2}
          #composeToolbar2 > #gm-discard-draft{order:99!important;margin-inline-start:auto!important;display:inline-flex!important;align-items:center;justify-content:center;width:30px;height:30px;border:0;border-radius:4px;background:transparent;color:light-dark(#5f6368,#bdc1c6);cursor:pointer}
          #addressRowReply[data-gm-redundant]{display:none!important}
          #extraAddressRowsArea{flex:0 0 auto!important;margin-inline-start:auto!important}
          #gm-discard-draft:hover{background:light-dark(#e8eaed,#3c4043)!important}
          #MsgHeadersToolbar{border:0!important;padding:4px 8px!important}
        `;if(headerGrid)style.textContent+=inlineComposeGridCSS();frame.contentDocument.documentElement.append(style);
        const cDoc=frame.contentDocument;
        const headersToolbar=cDoc.getElementById('MsgHeadersToolbar');
        cDoc.addEventListener?.('mousedown',event=>{
          if(!compactReplyMode || !headersExpanded)return;
          const target=event.target;
          if(headersToolbar?.contains(target))return;
          if(target?.closest?.('menupopup,panel,[role="listbox"],[role="menu"]'))return;
          setHeadersExpanded(false);
        },true);
        bar.addEventListener?.('mousedown',event=>{
          if(!compactReplyMode || !headersExpanded)return;
          if(recipientChip?.contains(event.target) || replyModeBtn?.contains(event.target) || replyMenu?.contains(event.target))return;
          setHeadersExpanded(false);
        });
        const subjectInput=frame.contentDocument.getElementById('msgSubject');if(subjectInput)subjectInput.placeholder=gmText("Subject");
        const extra=frame.contentDocument.getElementById('extraAddressRowsArea'),toRow=frame.contentDocument.getElementById('addressRowTo');
        if(extra && toRow)toRow.append(extra);
        writingCheckRefresh();
        const footer=frame.contentDocument.getElementById('composeToolbar2');
        if(footer){
          const trash=frame.contentDocument.createElement('button');trash.id='gm-discard-draft';trash.type='button';gmBindValue(trash, "title", () => gmText("Discard draft"));gmBindAttribute(trash, 'aria-label', () => gmText("Discard draft"));
          const icon=frame.contentDocument.createElementNS('http://www.w3.org/2000/svg','svg');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('width','18');icon.setAttribute('height','18');icon.setAttribute('aria-hidden','true');
          const path=frame.contentDocument.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M4 7h16 M9 7V4h6v3 M6 7l1 14h10l1-14 M10 10v8 M14 10v8');path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.6');icon.append(path);trash.append(icon);trash.addEventListener('click',discard);footer.append(trash);
        }
        const started=Date.now();
        const check=()=>{
          if(browser!==frame)return;
          if(bodyReadyWatcher?.ready && native.gMsgCompose && native.GetCurrentEditor?.()) {
            bodyReadyWatcher.close();bodyReadyWatcher=null;
            bodySheet=styleComposeBody(native, true);
            attachmentDrop=installEmbeddedAttachmentDrop(native,panel);
            const replyTo=native.gMsgCompose.compFields.replyTo || '',identity=native.gCurrentIdentity?.email;
            const replyRow=frame.contentDocument.getElementById('addressRowReply');
            if(replyRow && identity){
              try{const addresses=MailServices.headerParser.parseDecodedHeader(replyTo);replyRow.toggleAttribute('data-gm-redundant',addresses.length>0 && addresses.every(item=>item.email?.toLowerCase()===identity.toLowerCase()));}catch(_){}
            }
            composeShortcuts=typeof installGmailComposeShortcuts==='function'?installGmailComposeShortcuts(native):null;
            const editorDoc=native.GetCurrentEditor?.()?.document;
            editorDoc?.addEventListener?.('mousedown',()=>{if(compactReplyMode && headersExpanded)setHeadersExpanded(false);},true);
            updateRecipientChip();setHeadersExpanded(headersExpanded);
            ready=true;save.disabled=false;windowButton.disabled=false;changeAutosave=installChangeDrivenAutosave(native,win);draftStatus=installComposeDraftStatus(native,savedStatus,win,Ci.nsIMsgCompDeliverMode,state=>{if(state==='saved')sendStatus?.draftSaved()});sendStatus=installInlineSendStatus(native,win,onSendState,undefined,undefined,separateWindow);if(loadingTimer!==null)win.clearTimeout(loadingTimer);loadingTimer=null;native.SetMsgBodyFrameFocus?.();placement.onReady?.();if(command==='cmd_editDraft')revealInlineDraft(win,panel,()=>browser===frame && presentation==='inline' && (!placement.isCurrent || placement.isCurrent()));return;}
          if(Date.now()-started>20000){
            gmBindValue(title, "textContent", () => gmText("Editor could not finish starting. Close and use a classic reply."));restoreChrome?.();restoreChrome=null;return;
          }
          loadingTimer=win.setTimeout(check,100);
        };check();
      },true);
      const chrome=main.docShell.treeOwner.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIAppWindow);
      const previous=chrome.XULBrowserWindow;restoreChrome=()=>{chrome.XULBrowserWindow=previous;};
      const mountTarget=placement.presentation==='floating'?doc.documentElement:inlineContainer;
      panel.append(frame);mountTarget.append(panel);
      if(placement.container && placement.presentation!=='floating')panel.scrollIntoView?.({block:'nearest',behavior:'instant'});
      frame.loadURI(Services.io.newURI('chrome://messenger/content/messengercompose/messengercompose.xhtml'),{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
      hooks.opened?.();
    },
    float,returnInline,separateWindow,minimize,discard,saveAndClose,
    restore(){if(minimized)minimize();else browser?.focus();},
    setDocked(){if(minimized && panel)panel.style.transform='translateY(calc(100% + 32px))';},
    get width(){return panel?.getBoundingClientRect?.().width || 600;},
    get minimized(){return minimized;},
    get draftURI(){return browser?.contentWindow?.gMsgCompose?.compFields?.draftId || '';},
    get title(){return browser?.contentDocument?.getElementById('msgSubject')?.value || title?.textContent || '';},
    get presentation(){return presentation;},
    close(){
      if(!requestClose())return false;
      detach();return true;
    },
    get active(){return !!browser;},get target(){return originalHeader;},get command(){return originalCommand;}
  };
}
