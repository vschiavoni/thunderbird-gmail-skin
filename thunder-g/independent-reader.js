var relativeHeaderDatesEnabled=true;
function conversationRelativeAge(date,now=new Date(),locale) {
  const diffMs=now.getTime()-date.getTime();
  if(!Number.isFinite(diffMs) || diffMs<0)return '';
  const diffMinutes=Math.floor(diffMs/60000);
  if(diffMinutes<60){
    const value=-diffMinutes;
    try{return new Intl.RelativeTimeFormat(locale,{numeric:'always'}).format(value,'minute');}
    catch(_){return diffMinutes===1?'1 minute ago':`${diffMinutes} minutes ago`;}
  }
  const diffHours=Math.floor(diffMinutes/60);
  if(diffHours<24){
    const value=-diffHours;
    try{return new Intl.RelativeTimeFormat(locale,{numeric:'always'}).format(value,'hour');}
    catch(_){return diffHours===1?'1 hour ago':`${diffHours} hours ago`;}
  }
  const nowDay=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  const dateDay=new Date(date.getFullYear(),date.getMonth(),date.getDate());
  const diffDays=Math.round((nowDay.getTime()-dateDay.getTime())/86400000);
  if(diffDays>=1 && diffDays<=14){
    try{return new Intl.RelativeTimeFormat(locale,{numeric:'always'}).format(-diffDays,'day');}
    catch(_){return diffDays===1?'1 day ago':`${diffDays} days ago`;}
  }
  return '';
}
function conversationDateText(date,locale,now=new Date()) {
  const options={weekday:'short',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'};
  if(date.getFullYear()!==now.getFullYear())options.year='numeric';
  const base=date.toLocaleString(locale,options);
  if(!relativeHeaderDatesEnabled)return base;
  const age=conversationRelativeAge(date,now,locale);
  return age?`${base} (${age})`:base;
}

function independentAddressList(value,parser,emailsOnly=false){
  if(!value)return [];
  try{
    const parsed=parser.parseEncodedHeader?parser.parseEncodedHeader(String(value)):parser.parseDecodedHeader(String(value));
    // The index only needs mailboxes. Avoid copying native arrays, allocating
    // display names and mapping the same list a second time for each header.
    if(emailsOnly && parsed.length===1 && parsed[0])return [(parsed[0].email || '').toLowerCase()];
    const items=Array.isArray(parsed) ? parsed : Array.from(parsed);
    const addresses=[];
    for(const item of items){
      const email=item.email || '';
      addresses.push(emailsOnly ? email.toLowerCase() : {name:item.name || email,email});
    }
    return addresses;
  }catch(_){return emailsOnly ? [''] : [{name:String(value),email:''}];}
}
function independentUniqueAddresses(value,parser){
  const seen=new Set();
  return independentAddressList(value,parser).filter(item=>{
    const key=(item.email || item.name).trim().toLowerCase();
    if(!key || seen.has(key))return false;seen.add(key);return true;
  });
}
function independentRecipientSummary(value,parser,{isMe=()=>false,meLabel='me'}={}){
  return independentUniqueAddresses(value,parser).map(item=>{
    const email=String(item.email || '').trim().toLowerCase();
    if(email && isMe(email))return meLabel;
    return item.name || item.email;
  }).join(', ');
}

// Small, weakly held summaries only; never retain complete MIME trees or bodies.
const independentEnvelopeDetails=new WeakMap();
function independentEnvelopeSummary(headers={}){
  const values=key=>{const value=headers[key];return (Array.isArray(value)?value:[value]).filter(Boolean).map(value=>String(value).slice(0,16384));};
  const domain=value=>value?.match(/@([a-z0-9.-]+\.[a-z]{2,})/i)?.[1]?.toLowerCase() || '';
  const signed=[...new Set(values('dkim-signature').map(value=>value.match(/(?:^|;)\s*d=([a-z0-9.-]+)/i)?.[1]?.toLowerCase()).filter(Boolean))].join(', ');
  return {mailedBy:domain(values('return-path')[0]),signedBy:signed,
    tls:values('received').some(value=>/\b(?:ESMTPS|TLS(?:v?1[._][0-3])?)\b/i.test(value))};
}
const independentEnvelopeRequests=new WeakMap();
function independentRawEnvelope(raw){
  const headers={};let name='';
  // Retain only the envelope fields, never body content or unrelated headers.
  for(const line of raw.split(/\r?\n/)){
    if(!line)break;
    if(/^[ \t]/.test(line)){if(name)headers[name][headers[name].length-1]+=' '+line.trim();continue;}
    const match=line.match(/^([^:]+):\s*(.*)$/);name='';
    if(!match)continue;
    const key=match[1].toLowerCase();
    if(!['return-path','dkim-signature','received'].includes(key))continue;
    name=key;(headers[name] ||= []).push(match[2]);
  }
  return independentEnvelopeSummary(headers);
}
function loadIndependentEnvelope(header){
  const cached=independentEnvelopeDetails.get(header);
  if(cached?.rawComplete)return Promise.resolve(cached);
  if(independentEnvelopeRequests.has(header))return independentEnvelopeRequests.get(header);
  // The MIME body converter can omit transport headers. Read the envelope
  // directly using Thunderbird's header-only service when details are opened.
  const pending=new Promise(resolve=>{let raw='',finished=false;
    const finish=result=>{if(finished)return;finished=true;raw='';if(result)independentEnvelopeDetails.set(header,{...result,rawComplete:true});resolve(result || cached || null);};
    try{
      const uri=header.folder?header.folder.getUriForMsg(header):header.getStringProperty('dummyMsgUrl');
      const service=MailServices.messageServiceFromURI(uri);
      const listener={QueryInterface:ChromeUtils.generateQI(['nsIStreamListener','nsIRequestObserver']),
        onStartRequest(){},
        onDataAvailable(request,input,_offset,count){
          if(finished)return;
          if(raw.length+count>262144){request.cancel(0x80004005);finish(null);return;}
          try{const stream=Cc['@mozilla.org/scriptableinputstream;1'].createInstance(Ci.nsIScriptableInputStream);stream.init(input);raw+=stream.read(count);}
          catch(_){request.cancel(0x80004005);finish(null);}
        },
        onStopRequest(_request,status){finish(status===0?independentRawEnvelope(raw):null);}
      };
      service.streamHeaders(uri,listener,null,false);
    }catch(_){finish(null);}
  });
  independentEnvelopeRequests.set(header,pending);
  pending.then(()=>independentEnvelopeRequests.delete(header));return pending;
}

// Deliberately strict: a plain alternative of HTML is not a plain-text message.
function independentPlainBody(message){
  let result=null,count=0,invalid=false;
  function visit(part,root=false){
    if(!part || ++count>100){invalid=true;return;}
    const type=String(part.contentType || '').toLowerCase();
    const contentType=String(part.headers?.['content-type'] || '');
    if(part.isEncrypted || part.isSigned || /format\s*=\s*"?flowed/i.test(contentType)){invalid=true;return;}
    if((root && type==='message/rfc822') || type==='multipart/mixed'){
      if(!part.parts?.length){invalid=true;return;}
      for(const child of part.parts)visit(child);return;
    }
    if(type!=='text/plain' || typeof part.body!=='string' || result!==null || part.parts?.length){invalid=true;return;}
    result=part.body;
  }
  if(!message || message.allAttachments?.length)return null;
  visit(message,true);
  if(invalid || result===null || result.length>262144 || /-----BEGIN PGP (?:MESSAGE|SIGNED MESSAGE|SIGNATURE)-----/.test(result))return null;
  return result;
}
// Only simple HTML enters the shared conversation document. Complex mail keeps
// the native viewer, including all remote-image and cryptographic UI.
function independentSimpleHtmlBody(message,rich=false){
  let html=null,plainCount=0,count=0,invalid=false;
  function visit(part,root=false){
    if(!part || ++count>100 || part.isEncrypted || part.isSigned){invalid=true;return;}
    const type=String(part.contentType || '').toLowerCase();
    if((root && type==='message/rfc822') || type==='multipart/mixed' || type==='multipart/alternative'){
      if(!part.parts?.length){invalid=true;return;}
      for(const child of part.parts)visit(child);return;
    }
    if(part.parts?.length || typeof part.body!=='string'){invalid=true;return;}
    if(type==='text/html' && html===null)html=part.body;
    else if(type==='text/plain' && ++plainCount===1){}
    else invalid=true;
  }
  if(!message || message.allAttachments?.length)return null;
  visit(message,true);
  if(invalid || !html || html.length>262144 || /-----BEGIN PGP /.test(html))return null;
  // This preflight preserves native presentation of unsupported mail; it is not
  // the security boundary. Sanitization and a fresh allowlisted DOM follow.
  if(/<\s*(?:img|picture|video|audio|source|svg|math|iframe|object|embed|script|link|form|input|button|textarea|select|base|marquee)\b|\b(?:background|src|srcset)\s*=/i.test(html))return null;
  if(!rich && /<\s*(?:style|font|center)\b|\bstyle\s*=/i.test(html))return null;
  return html;
}
function independentSafeHtmlLink(value){
  const url=String(value || '').trim();
  return /^(?:https?:\/\/|mailto:)/i.test(url) && !/[\x00-\x20\x7f]/.test(url)?url:null;
}
// CSS is parsed by Gecko but only bounded, non-loading presentation survives.
// No email-supplied stylesheet is ever adopted or inserted directly.
const GM_READER_HTML_CSS_PROPERTIES=new Set(('color background-color font-family font-size font-weight font-style font-variant line-height letter-spacing word-spacing text-align text-decoration text-transform text-indent white-space word-break overflow-wrap vertical-align display width height min-width max-width min-height max-height margin margin-top margin-right margin-bottom margin-left padding padding-top padding-right padding-bottom padding-left border border-top border-right border-bottom border-left border-top-width border-right-width border-bottom-width border-left-width border-top-style border-right-style border-bottom-style border-left-style border-top-color border-right-color border-bottom-color border-left-color border-width border-color border-style border-collapse border-spacing border-radius list-style-type list-style-position table-layout direction').split(' '));
function independentHtmlDeclarations(style){
  const result=[];
  for(let i=0;i<Math.min(style?.length || 0,100);i++){
    const name=style.item(i).toLowerCase(),value=style.getPropertyValue(name).trim();
    if(!GM_READER_HTML_CSS_PROPERTIES.has(name) || !value || value.length>256 || /[\\@{}<>]|url\s*\(|expression\s*\(|(?:var|attr|env|image|image-set|paint|element)\s*\(/i.test(value))continue;
    // Disallow exotic functions and pathological layout values.
    if([...value.matchAll(/([a-z-]+)\s*\(/gi)].some(match=>!['rgb','rgba','hsl','hsla'].includes(match[1].toLowerCase())))continue;
    if([...value.replace(/#[\da-f]{3,8}\b/gi,'').matchAll(/-?(?:\d*\.)?\d+/g)].some(match=>Math.abs(Number(match[0]))>2000))continue;
    result.push([name,value]);
  }
  return result;
}
function independentHtmlStylesheet(doc,source){
  let rules=0,result='';
  const CSSSheet=doc.defaultView.CSSStyleSheet;
  for(const element of source.querySelectorAll('style')){
    if(element.textContent.length>65536)throw new Error('Stylesheet exceeds shared-renderer limits');
    const sheet=new CSSSheet();sheet.replaceSync(element.textContent);
    function visit(list){for(const rule of list){
      if(++rules>200)throw new Error('Too many HTML style rules');
      if(rule.type===1){
        let selector=rule.selectorText;
        if(selector.length>512 || /[\\{}<>]|::|:(?!first-child\b|last-child\b|nth-child\b|root\b)/i.test(selector))throw new Error('Unsupported email selector');
        selector=selector.replace(/(?<![\w#.-])(?:html|body)\b|:root\b/gi,'.gm-message-content');
        const declarations=independentHtmlDeclarations(rule.style).map(([key,value])=>key+':'+value).join(';');
        if(declarations)result+=selector+'{'+declarations+'}';
      }else if(rule.type===4){
        const before=result;result='';visit(rule.cssRules);const nested=result;
        result=before+'@media '+rule.conditionText+'{'+nested+'}';
      }else throw new Error('Unsupported email stylesheet rule');
    }}
    visit(sheet.cssRules);
  }
  return result;
}
// HTML mail can specify ink without a matching background (common in Outlook
// replies). Keep text, link and surface colors paired in the dark reader.
function messageContrastStyles(scope,ink,link){
  return `@media screen and (prefers-color-scheme:dark) and (forced-colors:none) {
    ${scope} :where(*) { color:${ink} !important; background-color:transparent !important; }
    ${scope} :is(a[href],a[href] *) { color:${link} !important; }
  }`;
}

function independentHtmlFragment(doc,html,parser,rich=false){
  const flags=Ci.nsIParserUtils.SanitizerDropMedia | Ci.nsIParserUtils.SanitizerDropForms | (rich?Ci.nsIParserUtils.SanitizerAllowStyle:Ci.nsIParserUtils.SanitizerDropNonCSSPresentation);
  const source=parser.parseFragment(html,flags,false,null,doc.createElement('div'));
  const result=doc.createDocumentFragment(),allowed=new Set('div p span br hr b strong i em u s strike del small sub sup pre code blockquote ul ol li dl dt dd table caption thead tbody tfoot tr th td h1 h2 h3 h4 h5 h6 a'.split(' '));
  let count=0;
  function copy(node,parent,depth){
    if(++count>4000 || depth>40)throw new Error('HTML exceeds shared-renderer limits');
    if(node.nodeType===3){
      if(parent.closest?.('a, pre, code, style')){parent.append(doc.createTextNode(node.textContent));return;}
      let cursor=0;
      for(const match of node.textContent.matchAll(/https?:\/\/[^\s<>"]+|[A-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}/gi)){
        const label=match[0].replace(/[.,;!?:)\]]+$/,'');
        parent.append(doc.createTextNode(node.textContent.slice(cursor,match.index)));
        const link=doc.createElement('a');link.textContent=label;link.setAttribute('href',label.includes('://')?label:'mailto:'+label);link.setAttribute('rel','noreferrer noopener');parent.append(link);cursor=match.index+label.length;
      }
      parent.append(doc.createTextNode(node.textContent.slice(cursor)));return;
    }
    if(node.nodeType!==1)return;
    const tag=node.localName?.toLowerCase();
    if(rich && tag==='style')return;
    if(node.namespaceURI!=='http://www.w3.org/1999/xhtml' || (!allowed.has(tag) && !(rich && ['font','center'].includes(tag))))throw new Error('Unsupported HTML element');
    const target=doc.createElement(tag==='font'?'span':tag==='center'?'div':tag);
    if(tag==='blockquote' && node.getAttribute('type')==='cite')target.setAttribute('type','cite');
    if(rich){
      for(const name of ['id','class']){const value=node.getAttribute(name);if(value && value.length<=1024)target.setAttribute(name,value);}
      for(const [name,value] of independentHtmlDeclarations(node.style))target.style.setProperty(name,value);
      if(tag==='center')target.style.setProperty('text-align','center');
      if(tag==='font'){const size=Number(node.getAttribute('size'));if(size>=1 && size<=7 && Number.isInteger(size))target.style.setProperty('font-size',[10,13,16,18,24,32,48][size-1]+'px');}
      for(const [attr,property] of [['align','text-align'],['bgcolor','background-color'],['color','color'],['face','font-family'],['width','width'],['height','height']]){
        let value=node.getAttribute(attr);if(!value)continue;
        if(['width','height'].includes(attr) && /^\d+$/.test(value))value+='px';
        const declaration=doc.createElement('span').style;declaration.setProperty(property,value);
        for(const [key,safe] of independentHtmlDeclarations(declaration))if(!target.style.getPropertyValue(key))target.style.setProperty(key,safe);
      }
    }
    // Never adopt source nodes, handlers or loading attributes. Rich-mode IDs
    // and classes remain local to the closed message shadow root.
    if(tag==='a'){
      const url=independentSafeHtmlLink(node.getAttribute('href'));
      if(url){target.setAttribute('href',url);target.setAttribute('rel','noreferrer noopener');}
    }
    if(['td','th'].includes(tag))for(const attr of ['colspan','rowspan']){
      const n=Number(node.getAttribute(attr));if(Number.isInteger(n) && n>0 && n<=100)target.setAttribute(attr,String(n));
    }
    if(['div','p','span','blockquote','table','td','th'].includes(tag)){
      const dir=node.getAttribute('dir');if(['ltr','rtl','auto'].includes(dir))target.setAttribute('dir',dir);
    }
    parent.append(target);for(const child of node.childNodes)copy(child,target,depth+1);
  }
  if(rich){const css=doc.createElement('style');css.textContent=independentHtmlStylesheet(doc,source);result.append(css);}
  for(const child of source.childNodes)copy(child,result,0);
  return result;
}

function loadIndependentPlainBody(header){
  // Probe only locally available, bounded messages. Native loading handles the rest.
  if(!header.messageSize || header.messageSize>262144)return Promise.resolve(null);
  try{
    if(!Services.prefs.getBoolPref('extensions.thunder-g.experimentalPlainText',false))return Promise.resolve(null);
    const {MsgHdrToMimeMessage}=ChromeUtils.importESModule('resource:///modules/gloda/MimeMessage.sys.mjs');
    return new Promise(resolve=>{
      try{MsgHdrToMimeMessage(header,null,(_header,message)=>{
        try{
          if(!independentEnvelopeDetails.get(header)?.rawComplete)independentEnvelopeDetails.set(header,independentEnvelopeSummary(message?.headers));
          const plain=independentPlainBody(message);
          if(plain!==null){resolve(plain);return;}
          const allowHtml=Services.prefs.getBoolPref('extensions.thunder-g.experimentalSimpleHtml',true) && !(Services.prefs.getIntPref?.('mailnews.display.html_as',0) || 0);
          const rich=Services.prefs.getBoolPref('extensions.thunder-g.experimentalRichHtml',true);
          const html=allowHtml?independentSimpleHtmlBody(message,rich):null;
          resolve(html===null?null:{kind:'html',body:html,rich});
        }catch(_){resolve(null);}
      },false,{saneBodySize:false,examineEncryptedParts:false});}catch(_){resolve(null);}
    });
  }catch(_){return Promise.resolve(null);}
}

function stopConversationReadTimers(frames) {
  for (const frame of frames.values()) {
    try { frame.contentWindow?.ClearPendingReadTimer?.(); }
    catch (error) { console.warn('Thunder-G: could not cancel message read timer', error); }
  }
}

/* Independent conversation chrome. Native MIME parsing is shared by both paths;
 * complex messages and remote content stay in Thunderbird's about:message. */
function independentMessageKey(message) {
  return JSON.stringify([message.folder?.URI,message.messageKey]);
}
// row: the messages one list row stands for, when known. Archive and Delete act on
// all of them, so none may be missing from the conversation.
function conversationMembers(messages, anchor, row=[]) {
  const subject=header=>String(header?.mime2DecodedSubject ?? header?.subject ?? '')
    .replace(/^\s*(?:(?:(?:re|aw|fw|fwd|wg)\s*:|\[(?:!|externe|external)\])\s*)+/gi,'').normalize('NFC').trim().toLocaleLowerCase();
  const anchorSubject=subject(anchor);
  const candidates=[anchor,...messages];
  const normalizeId=value=>String(value || '').trim().replace(/^<|>$/g,'');
  const byId=new Map(),edges=new Map(),accepted=new Set();
  for(const message of candidates){
    const id=normalizeId(message.messageId);
    if(id)byId.set(id,message);
    if(subject(message)===anchorSubject)accepted.add(message);
  }
  // A changed subject does not break an explicit reply. Use only the immediate
  // parent, not a shared distant ancestor that can join unrelated branches.
  for(const message of candidates){
    let parent='';
    try{if(message.numReferences)parent=normalizeId(message.getStringReference(message.numReferences-1));}catch(_){}
    const other=byId.get(parent);if(!other)continue;
    for(const [a,b] of [[message,other],[other,message]]){
      if(!edges.has(a))edges.set(a,[]);edges.get(a).push(b);
    }
  }
  const pending=[...accepted];
  function follow(){
    for(let message;(message=pending.pop());)for(const next of edges.get(message) || []){
      if(!accepted.has(next)){accepted.add(next);pending.push(next);}
    }
  }
  follow();
  // Thunderbird's own thread is one row even when the subject changed and the
  // message in between is not in this folder.
  const others=row.length?candidates.filter(message=>!accepted.has(message)):[];
  if(others.length){
    const together=new Set(row.map(independentMessageKey));
    for(const message of others)if(together.has(independentMessageKey(message))){accepted.add(message);pending.push(message);}
    follow();
  }
  return accepted;
}
function independentMessages(messages, anchor, row=[]) {
  const physical=new Map();
  for(const message of conversationMembers(messages,anchor,row)) {
    if(message?.folder?.URI && message.messageKey !== undefined) physical.set(independentMessageKey(message),message);
  }
  const logical=new Map();
  // Keep the selected physical copy if a message is also in Sent/All Mail.
  for(const message of [anchor,...physical.values()]) {
    const key=message.messageId || independentMessageKey(message);
    if(!logical.has(key)) logical.set(key,message);
  }
  return gmailMessageOrder([...logical.values()]);
}
// about:message clones a supplied view into its own command context. Without
// one it opens and threads the entire folder again before loading this message.
function independentDisplayMessage(frame,win,header) {
  const uri=header.folder.getUriForMsg(header),wrapper=win.gViewWrapper;
  let source=null;
  try{
    if(typeof wrapper?.clone==='function' && wrapper.dbView){
      const index=wrapper.dbView.findIndexOfMsgHdr(header,false);
      if(Number.isInteger(index) && index>=0 && index!==0xffffffff)source=wrapper;
    }
  }catch(_){/* Missing/deleted or cross-folder messages use the native fallback. */}
  if(source)frame.displayMessage(uri,source);
  else frame.displayMessage(uri);
}

// Gmail joins emails that are not replies when sender and subject are the same and
// each follows an earlier one soon. Its help page says within one week
// (https://support.google.com/mail/answer/5900), but Gmail itself stops at about
// twelve hours. A conversation holds at most 100 emails.
const repeatedMailSeconds=12*60*60,repeatedMailLimit=100;
function consecutiveConversationKey(header,parser){
  if(!header?.folder?.URI)return null;
  const subject=String(header.mime2DecodedSubject ?? header.subject ?? '')
    .replace(/^\s*(?:(?:re|aw)\s*:\s*)+/gi,'').normalize('NFC').trim().toLocaleLowerCase();
  const sender=independentAddressesForRun(header,parser);
  return subject && sender ? JSON.stringify([header.folder.URI,sender,subject]) : null;
}
// The visible native thread may already contain the outgoing copy before
// either the folder index or Sent lookup finishes.
function adjacentReplyChain(view,i,j,parser){
  try{
    const a=view.getMsgHdrAt(i),b=view.getMsgHdrAt(j);
    if(!a || !b || a.folder?.URI!==b.folder?.URI || replySubject(a)!==replySubject(b))return [];
    const rootIndex=a.dateInSeconds<b.dateInSeconds?i:j;
    const thread=view.getThreadContainingIndex?.(rootIndex);
    if(!thread || thread.numChildren<2 || thread.numChildren>200)return [];
    const known=Array.from({length:thread.numChildren},(_,n)=>thread.getChildHdrAt(n));
    return alternateReplyChain(a,[b],[],parser,known);
  }catch(_){return [];}
}
// What one list row brings to the rule. An expanded conversation stays on its own.
function repeatedMailRow(view,index,parser,seen){
  if(seen.has(index))return seen.get(index);
  let row=null;
  if(!((view.getFlagsAt?.(index) || 0)&0x20000000)){
    const header=view.getMsgHdrAt(index),child=view.getLevel?.(index)>0;
    const thread=!child && view.isContainer?.(index)?view.getThreadContainingIndex?.(index):null;
    const date=Number(header?.dateInSeconds) || 0;
    if(header)row={index,header,date,thread,
      // Where the row stands in a list sorted by date; the messages of an expanded conversation do not count.
      position:child?null:Math.max(date,Number(thread?.newestMsgDate) || 0),
      key:child || (thread && view.isContainerOpen?.(index))?null:consecutiveConversationKey(header,parser)};
  }
  seen.set(index,row);
  return row;
}
function repeatedMailJoins(a,b){
  const [earlier,later]=a.date<b.date || (a.date===b.date && a.index>b.index)?[a,b]:[b,a];
  const messages=earlier.thread?Array.from({length:earlier.thread.numChildren},(_,i)=>earlier.thread.getChildHdrAt(i)):[earlier.header];
  const soon=h=>{const gap=later.date-(Number(h.dateInSeconds) || 0);return gap>=0 && gap<=repeatedMailSeconds;};
  if(!messages.some(soon))return false;
  if(!later.header.numReferences)return true;
  const known=new Set(messages.flatMap(independentReferenceIds));
  return independentReferenceIds(later.header).some(id=>known.has(id));
}
// The rows of the current list that Gmail shows as one, newest first. Every row of
// a group must find the same group, or an email would be hidden and never shown.
function consecutiveConversationGroup(view,index,parser,seen=new Map()){
  const start=repeatedMailRow(view,index,parser,seen);
  if(!start?.key)return start?[start]:[];
  if(start.group)return start.group;
  // A draft opens from its own row: none may be hidden.
  const flags=typeof Ci==='undefined'?null:Ci.nsMsgFolderFlags;
  if(start.header.folder.isSpecialFolder?.((flags?.Drafts ?? 0x400)|(flags?.Templates ?? 0x400000),true))return start.group=[start];
  function candidates(first,last){
    const found=[start];
    for(const step of [-1,1]){
      let low=start.position,high=low,distance=0;
      for(let i=index+step;i>=first && i<=last && found.length<=repeatedMailLimit && ++distance<=200;i+=step){
        const row=repeatedMailRow(view,i,parser,seen);
        if(!row)break;
        if(row.position===null)continue;
        low=Math.min(low,row.position);high=Math.max(high,row.position);
        if(high-low>repeatedMailSeconds)break;
        if(row.key===start.key){found.push(row);low=high=row.position;distance=0;}
      }
    }
    return found;
  }
  let found=candidates(0,view.rowCount-1);
  if(found.length>repeatedMailLimit){
    // Fixed blocks, counted from the end of the list so that new emails do not move them.
    const last=view.rowCount-1-Math.floor((view.rowCount-1-index)/repeatedMailLimit)*repeatedMailLimit;
    found=candidates(Math.max(0,last-repeatedMailLimit+1),last);
  }
  const group=new Set([start]);
  for(const row of group)for(const other of found)if(!group.has(other) && repeatedMailJoins(row,other))group.add(other);
  const rows=[...group].sort((a,b)=>b.position-a.position || a.index-b.index);
  for(const row of rows)row.group=rows;
  return rows;
}
// Rows that stand inside another row of the list.
function isRepeatedMailInside(view,index,parser,seen){
  try{return (consecutiveConversationGroup(view,index,parser,seen)[0]?.index ?? index)!==index;}catch(_){return false;}
}
// Deleting, moving or reporting a row also covers the rows inside it, as in Gmail.
// In Trash, where it cannot be undone, only what the user selected is deleted.
function selectRowsInside(win,tree){
  const view=win.gDBView,selected=Array.from(tree.selectedIndices || []),all=new Set(selected),seen=new Map();
  if(!view || win.gViewWrapper?.showGroupedBySort || win.gFolder?.isSpecialFolder?.(Ci.nsMsgFolderFlags.Trash,true))return;
  for(const index of selected)for(const row of consecutiveConversationGroup(view,index,MailServices.headerParser,seen))all.add(row.index);
  if(all.size<=selected.length)return;
  // The list clears selections that follow an action. This one is the action's own.
  const pending=tree._gmSmartActionPending;
  tree._gmSmartActionPending=false;
  try{tree.selectedIndices=[...all].sort((a,b)=>a-b);}
  finally{tree._gmSmartActionPending=pending;}
}
function consecutiveConversationRows(view,anchor,index,parser,seen=new Map()){
  if(!view || index<0 || index>=view.rowCount || !anchor.folder?.URI)return [];
  try{
    const current=repeatedMailRow(view,index,parser,seen);
    if(!current || current.position===null || independentMessageKey(current.header)!==independentMessageKey(anchor))return [];
    const group=consecutiveConversationGroup(view,index,parser,seen),result=group.filter(row=>row!==current).map(row=>row.header);
    if(group.length>1 || !current.key)return result;
    for(const i of [index-1,index+1]){
      const next=i>=0 && i<view.rowCount?repeatedMailRow(view,i,parser,seen):null;
      if(!next?.key || consecutiveConversationGroup(view,i,parser,seen).length>1)continue;
      result.push(...adjacentReplyChain(view,index,i,parser).filter(h=>independentMessageKey(h)!==independentMessageKey(anchor)));
    }
    return result;
  }catch(_){return [];}
}
function independentSingleMailbox(value,parser){
  const addresses=independentAddressList(value,parser,true);
  return addresses.length===1 && addresses[0].includes('@') ? addresses[0] : '';
}
function independentAddressesForRun(header,parser){
  return independentSingleMailbox(header.author || header.mime2DecodedAuthor,parser);
}

function independentFolderThread(header) {
  const messages=[];
  try {
    const thread=header.folder.msgDatabase.getThreadContainingMsgHdr(header);
    for(let i=0;i<thread.numChildren;i++) messages.push(thread.getChildHdrAt(i));
  } catch (_) { /* An unindexed/deleted folder still allows the selected message. */ }
  return independentMessages(messages,header);
}
// A row of a list across folders can hold more than its folder's own thread.
// Rows grouped by date or sender are not conversations.
function independentRowMessages(win,headers) {
  const view=win.gDBView;
  if(win.gViewWrapper?.showGroupedBySort || typeof nativeThreadMessages!=='function')return [];
  return headers.flatMap(header=>{
    const index=view?.findIndexOfMsgHdr?.(header,false) ?? -1;
    return index>=0 && index<view.rowCount?nativeThreadMessages(view,index):[];
  });
}
function independentInboxFolder(headers, flags=Ci.nsMsgFolderFlags, removed=new Set()) {
  return headers.find(header=>!removed.has(independentMessageKey(header)) &&
    header.folder?.isSpecialFolder?.(flags.Inbox,false))?.folder || null;
}
// Capture selected rows and folded neighbors before the caller clears selection.
async function resolveSelectedConversations(win,selected,anchor=null){
  const lookup=acquireConversationLookups(win);
  try{
    const view=win.gDBView;
    const roots=[];
    if(!anchor && view?.selection?.getRangeCount){
      for(let r=0;r<view.selection.getRangeCount();r++){
        const first={},last={};view.selection.getRangeAt(r,first,last);
        for(let i=first.value;i<=last.value;i++){const h=view.getMsgHdrAt(i);if(h)roots.push(h);}
      }
    }
    const seeds=anchor?[anchor]:roots.length?roots:selected,seen=new Map();
    const results=await Promise.all(seeds.map(async h=>{
      const index=view?.findIndexOfMsgHdr?.(h,false) ?? -1;
      const neighbors=consecutiveConversationRows(view,h,index,MailServices.headerParser,seen);
      const result=await lookup.get(h,{requireComplete:true}).promise;
      const row=independentRowMessages(win,[h,...neighbors]);
      return independentMessages([...result.messages,...row,...[h,...neighbors].flatMap(independentFolderThread)],h,row);
    })),messages=new Map();
    for(const result of results)for(const h of result)messages.set(independentMessageKey(h),h);
    return [...messages.values()];
  }finally{lookup.close();}
}

function archiveConversationInbox(win, headers, Archiver=null) {
  const messages=conversationPhysicalMessages(headers).filter(header=>
    header.folder?.isSpecialFolder?.(Ci.nsMsgFolderFlags.Inbox,false));
  return archiveHeaders(win,messages,Archiver);
}
function archiveHeaders(win,messages,Archiver=null){
  if(!messages.length)return;
  Archiver ||= ChromeUtils.importESModule('resource:///modules/MessageArchiver.sys.mjs').MessageArchiver;
  if(!Archiver.canArchive(messages,false))throw new Error(gmText("Archiving is disabled for this account."));
  const archiver=new Archiver();
  archiver.msgWindow=win.msgWindow;
  archiver.archiveMessages(messages);
}

function openConversationInbox(win, folder) {
  win.dispatchEvent(new win.CustomEvent('gm-open-label-view'));
  const bar=win.quickFilterBar;
  if(bar?.filterer?.clear){
    bar.filterer.clear();
    bar.updateSearch();
    bar.reflectFiltererState();
  }
  win.displayFolder(folder.URI);
}

function independentReferenceIds(header) {
  const normalize=value=>String(value || '').trim().replace(/^<|>$/g,'');
  const ids=new Set();
  if(header.messageId)ids.add(normalize(header.messageId));
  for(let i=0;i<(header.numReferences || 0);i++) {
    const id=normalize(header.getStringReference(i));if(id)ids.add(id);
  }
  return [...ids];
}
function independentSentFolders() {
  try {
    const configured=new Set(Array.from(MailServices.accounts.allIdentities,identity=>identity.fccFolderURI));
    return Array.from(MailServices.accounts.allFolders).filter(folder=>!folder.isServer &&
      (folder.isSpecialFolder(Ci.nsMsgFolderFlags.SentMail,false) || configured.has(folder.URI)));
  }catch(_){return []}
}
async function independentSentCandidates(win,folders,cancelled,background=false) {
  const candidates=[];let visited=0,sliceStart=Date.now();
  for(const folder of folders) {
    if(background && typeof metadataOpeningPaused==='function' && metadataOpeningPaused(win))await yieldMessageMetadata(win,()=>!cancelled());
    if(cancelled())break;
    try {
      // Local summary headers only: no message-body or server searches.
      for(const header of folder.messages) {
        if(cancelled())return candidates;
        candidates.push({header,ids:independentReferenceIds(header)});
        if(++visited%50===0 || Date.now()-sliceStart>=4){
          if(background && typeof yieldMessageMetadata==='function')await yieldMessageMetadata(win,()=>!cancelled());
          else await new Promise(resolve=>win.setTimeout(resolve,0));
          sliceStart=Date.now();
        }
      }
    }catch(_){/* An unavailable summary must not prevent reading the conversation. */}
  }
  return candidates;
}
// Only local summary metadata is retained; message bodies remain native.
function createSentCandidateCache(win,now=()=>Date.now(),limit=10000,ttl=30000,background=false) {
  let entry=null,pending=null,generation=0,closed=false,folderURIs=new Set();
  function invalidate(){generation++;entry=null;pending=null;}
  return {
    get(folders){
      if(closed)return Promise.resolve([]);
      folderURIs=new Set(folders.map(folder=>folder.URI));
      const key=JSON.stringify(folders.map(folder=>{
        let count=null;try{count=folder.getTotalMessages?.(false) ?? null}catch(_){}
        return [folder.URI,count];
      }));
      if(entry?.key===key && entry.expires>now())return Promise.resolve(entry.items);
      if(pending?.key===key)return pending.promise;
      const revision=generation,job={key};
      job.promise=independentSentCandidates(win,folders,()=>closed || revision!==generation,background).then(items=>{
        if(!closed && revision===generation && items.length<=limit)entry={key,items,expires:now()+ttl};
        return items;
      }).finally(()=>{if(pending===job)pending=null});
      pending=job;return job.promise;
    },
    invalidate,
    invalidateFolders(folders){
      if(!folders || folders.some(folder=>!folder?.URI || folderURIs.has(folder.URI)))invalidate();
    },
    close(){closed=true;invalidate();folderURIs.clear();}
  };
}
// Candidate arrays are immutable snapshots. Reuse their reference index while
// the bounded Sent cache owns the snapshot; weak keys release expired indexes.
var relatedSentIndexes=new WeakMap();
function independentRelatedSent(messages,candidates) {
  let byId=relatedSentIndexes.get(candidates);
  if(!byId){
    byId=new Map();
    for(const candidate of candidates)for(const id of candidate.ids) {
      if(!byId.has(id))byId.set(id,[]);byId.get(id).push(candidate);
    }
    relatedSentIndexes.set(candidates,byId);
  }
  const seen=new Set(),result=[...messages];
  const pending=messages.flatMap(independentReferenceIds),visited=new Set();
  for(let i=0;i<pending.length;i++) {
    const id=pending[i];if(visited.has(id))continue;visited.add(id);
    for(const candidate of byId.get(id) || []) {
      if(seen.has(candidate))continue;seen.add(candidate);
      result.push(candidate.header);pending.push(...candidate.ids);
    }
  }
  return result;
}
function headerlessSentBridges(header,candidates,folders,parser){
  const subject=h=>String(h.mime2DecodedSubject ?? h.subject ?? '').replace(/^\s*(?:(?:re|aw)\s*:\s*)+/gi,'').normalize('NFC').trim().toLowerCase();
  const people=h=>[...new Set(independentAddressList([h.author || h.mime2DecodedAuthor,h.recipients,h.ccList].filter(Boolean).join(','),parser).map(a=>a.email.toLowerCase()).filter(a=>a.includes('@')))].sort().join(',');
  const owner=h=>h.folder?.rootFolder?.URI || h.folder?.server?.key;
  const wanted=people(header),result=[];
  if(!wanted || !owner(header))return result;
  for(const item of candidates){
    const candidate=item.header;
    if(!candidate.numReferences || owner(candidate)!==owner(header) || subject(candidate)!==subject(header) || people(candidate)!==wanted ||
      !Number.isFinite(header.dateInSeconds) || !Number.isFinite(candidate.dateInSeconds) || Math.abs(header.dateInSeconds-candidate.dateInSeconds)>30*86400)continue;
    result.push(candidate);
    for(const id of independentReferenceIds(candidate))for(const folder of folders){
      if(folder.isServer || (folder.rootFolder?.URI || folder.server?.key)!==owner(header))continue;
      try{const parent=folder.msgDatabase?.getMsgHdrForMessageID(id);if(parent)result.push(...independentFolderThread(parent));}catch(_){}
    }
  }
  return result;
}

// A forwarded copy can get a new Exchange ID. A reversed first.last mailbox
// is only a candidate, never evidence enough to merge two physical threads.
function replyMailboxBucket(address){
  const local=address.split('@')[0];
  return /^\p{L}{2,}\.\p{L}{2,}$/u.test(local) ? local.split('.').sort().join('.') : address;
}
function replySubject(h){
  return String(h.mime2DecodedSubject ?? h.subject ?? '').replace(/^\s*(?:(?:re|aw)\s*:\s*)+/gi,'').normalize('NFC').trim().toLowerCase();
}
function alternateReplyChain(anchor,group,sent,parser,known){
  const owner=h=>h.folder?.rootFolder?.URI || h.folder?.server?.key;
  const subject=replySubject(anchor);
  if(!owner(anchor) || !subject || group.length>20)return [];
  const mailbox=value=>{
    const list=independentAddressList(value,parser);
    return list.length===1 ? list[0].email.toLowerCase() : '';
  };
  const name=h=>{
    const from=independentAddressList(h.author || h.mime2DecodedAuthor,parser);
    if(from.length!==1)return '';
    const words=from[0].name.toLowerCase().trim().split(/[ ,]+/).sort().join('.');
    return words===replyMailboxBucket(from[0].email.toLowerCase()) ? words : '';
  };
  const recipient=mailbox(anchor.recipients),identity=name(anchor);
  if(!recipient || !identity)return [];
  const matches=new Map();
  for(const other of group){
    if(other.folder?.URI!==anchor.folder?.URI || replySubject(other)!==subject || mailbox(other.recipients)!==recipient)continue;
    const [root,last]=anchor.dateInSeconds<other.dateInSeconds?[anchor,other]:[other,anchor];
    if(root.numReferences || last.numReferences!==1 || root.ccList || last.ccList ||
       !(last.dateInSeconds-root.dateInSeconds<=7*86400) || name(other)!==identity)continue;
    const first=independentAddressesForRun(root,parser),second=independentAddressesForRun(last,parser);
    if(first===second || first.split('@')[1]===second.split('@')[1] ||
       first.split('@')[0].split('.').reverse().join('.')!==second.split('@')[0])continue;
    const parent=String(last.getStringReference(0)).replace(/^<|>$/g,'');
    if(!/@[^@]+\.outlook\.com$/i.test(parent) || known.some(h=>h.messageId===parent) ||
       last.folder.msgDatabase?.getMsgHdrForMessageID?.(parent))continue;
    // An outgoing reply may be filed under the original in Inbox, including
    // when Sent is unavailable. Prefer the native copy for the same Message-ID.
    const replies=[...independentFolderThread(root),...known];
    if(sent.length)replies.push(...independentRelatedSent([root],sent).slice(1));
    for(const reply of replies){
      if(owner(reply)!==owner(root) || !reply.numReferences || reply.ccList ||
         replySubject(reply)!==subject || !(root.dateInSeconds<reply.dateInSeconds &&
         reply.dateInSeconds<last.dateInSeconds && last.dateInSeconds-reply.dateInSeconds<=86400) ||
         String(reply.getStringReference(reply.numReferences-1)).replace(/^<|>$/g,'')!==root.messageId ||
         mailbox(reply.author || reply.mime2DecodedAuthor)!==recipient || mailbox(reply.recipients)!==first)continue;
      const key=JSON.stringify([root.messageId,reply.messageId || independentMessageKey(reply),last.messageId]);
      if(!matches.has(key))matches.set(key,[root,reply,last]);
    }
  }
  return matches.size===1 ? matches.values().next().value : [];
}

// This is a lookup accelerator, never an authority for conversation membership.
// Persist only numeric keys and fingerprints. Always check the live grouping
// key before accepting a candidate, including after key reuse or a collision.
const replyIndexPreference='extensions.thunder-g.persistReplyIndex';
function persistentRepliesEnabled(){
  try{return Services.prefs.getBoolPref(replyIndexPreference,false)===true;}catch(_){return false;}
}
function replyFingerprint(text){
  let hash=2166136261;
  for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
  return hash>>>0;
}
function createReplyDiskStore(io,path){
  let queue=Promise.resolve(),revision=0;
  const records=new Map();
  let loaded=false;
  function serial(fn){
    const task=queue.then(fn);
    queue=task.catch(()=>{});
    return task;
  }
  async function load(){
    if(loaded)return;
    loaded=true;
    try{
      if((await io.stat(path)).size>4000000)return;
      const data=await io.readJSON(path);
      if(data.version!==1 || !Array.isArray(data.folders))return;
      for(const item of data.folders.slice(-4)){
        if(!Number.isInteger(item?.folder) || !Array.isArray(item.rows) || item.rows.length>150000 ||
           item.rows.length%3 || Date.now()-item.saved>7*86400000 || !Number.isFinite(item.saved))continue;
        records.set(item.folder,item);
      }
    }catch(_){/* Missing or unreadable snapshots are rebuilt from live headers. */}
  }
  return {
    async read(uri){
      const folder=replyFingerprint(uri);
      return serial(async()=>{
        await load();
        const rows=records.get(folder)?.rows || [],entries=new Map();
        for(let i=0;i<rows.length;i+=3){
          if(Number.isInteger(rows[i]) && Number.isInteger(rows[i+1]) && Number.isInteger(rows[i+2]))
            entries.set(rows[i],[rows[i+1],rows[i+2]]);
        }
        return entries;
      });
    },
    write(uri,rows){
      const folder=replyFingerprint(uri),ticket=revision;
      return serial(async()=>{
        await load();
        if(ticket!==revision || rows.length>150000)return;
        records.delete(folder);
        records.set(folder,{folder,rows,saved:Date.now()});
        while(records.size>4)records.delete(records.keys().next().value);
        let count=0;
        for(const record of [...records.values()].reverse()){
          count+=record.rows.length;
          if(count>300000)records.delete(record.folder);
        }
        await io.writeJSON(path,{version:1,folders:[...records.values()]},{tmpPath:path+'.tmp'});
      });
    },
    clear(){
      revision++;
      return serial(async()=>{
        records.clear();loaded=true;
        await io.remove(path,{ignoreAbsent:true});
        await io.remove(path+'.tmp',{ignoreAbsent:true});
      });
    }
  };
}
var replyDiskStore=null,replyIndexHits=0,replyIndexError=false;
function getReplyDiskStore(){
  if(!replyDiskStore){
    const io=typeof IOUtils!=='undefined'?IOUtils:Services.wm.getMostRecentWindow('mail:3pane')?.IOUtils;
    if(!io?.readJSON || !io.writeJSON)throw new Error('Profile storage unavailable');
    const file=Services.dirsvc.get('ProfD',Ci.nsIFile);
    file.append('thunder-g-replies-v1.json');
    replyDiskStore=createReplyDiskStore(io,file.path);
  }
  return replyDiskStore;
}
async function configurePersistentReplies(enabled){
  const store=getReplyDiskStore();
  Services.prefs.setBoolPref(replyIndexPreference,enabled);
  clearConversationLookupCaches();
  replyIndexHits=0;replyIndexError=false;
  if(!enabled){
    try{await store.clear();}catch(error){replyIndexError=true;throw error;}
  }
}
async function clearAllConversationCaches(){
  clearConversationLookupCaches();
  replyIndexHits=0;
  if(replyDiskStore || persistentRepliesEnabled())await getReplyDiskStore().clear();
  replyIndexError=false;
}

// One yielding summary index per folder, shared by visible-row and reader lookups.
// Missing References must not force a mailbox scan for every visible message.
function createHeaderlessReplyIndex(win,parser,diskProvider=()=>persistentRepliesEnabled() && conversationCacheSize>0 ? getReplyDiskStore() : null){
  let folders=new Map(),generation=0;
  // Reuse parsed addresses only within a scan. Live lookups always recheck
  // current headers, and a folder with unique senders cannot grow this memo.
  function key(header,memo){
    const from=header.author || header.mime2DecodedAuthor;
    let bucket=memo?.senders.get(from);
    if(bucket===undefined){
      const sender=independentSingleMailbox(from,parser);
      if(!sender)return null;
      bucket=replyMailboxBucket(sender);
      if(memo && memo.senders.size<256)memo.senders.set(from,bucket);
    }
    const to=header.recipients || '';
    let recipients=memo?.recipients.get(to);
    if(!recipients){
      recipients=independentAddressList(to,parser,true);
      if(recipients.length>1)recipients.sort();
      if(!recipients.length)return null;
      if(memo && memo.recipients.size<256)memo.recipients.set(to,recipients);
    }
    return JSON.stringify([bucket,recipients,replySubject(header)]);
  }
  // Keep numeric keys in native folders. Resolve only matching rows on demand.
  function update(state,header,remove=false,memo=null){
    const id=header.messageKey;
    if(id==null)throw new Error('Missing message key');
    const old=state.keys.get(id);
    if(old!==undefined){
      const group=old.members;
      if(Array.isArray(group))group.splice(group.indexOf(id),1);
      else group.delete(id);
      if((group.length ?? group.size)===0)state.groups.delete(old.name);
      state.keys.delete(id);
    }
    state.signatures?.delete(id);
    if(remove)return;
    let name;
    if(state.disk){
      const signature=replyFingerprint([header.messageId,header.author || header.mime2DecodedAuthor,
        header.recipients,header.mime2DecodedSubject ?? header.subject].join('\0'));
      const hit=state.saved?.get(id);
      if(hit && hit[0]===signature){
        name=hit[1];replyIndexHits++;
      }else{
        const live=key(header,memo);
        if(!live)return;
        name=replyFingerprint(live);
        state.dirty=true;
      }
      state.signatures.set(id,signature);
    }else{
      name=key(header,memo);
      if(!name)return;
    }
    // Small native groups need only a few keys. Promote larger groups to
    // keep deletions bounded even for a mailbox full of identical subjects.
    let group=state.groups.get(name);
    if(!group){
      group={name,members:state.lookup ? [id] : new Map().set(id,header)};
      state.groups.set(name,group);
    }else if(Array.isArray(group.members)){
      // Allocate a pair directly, without spare capacity for future pushes.
      group.members=group.members.length===1 ? [group.members[0],id] : new Set([...group.members,id]);
    }else if(state.lookup)group.members.add(id);
    else group.members.set(id,header);
    state.keys.set(id,group);
  }
  function persist(uri,state){
    if(!state.disk || state.timer!=null || state.keys.size>50000)return;
    state.timer=win.setTimeout(async()=>{
      state.timer=null;
      const rows=[],version=state.version;
      try{
        for(const [id,bucket] of state.keys){
          if(folders.get(uri)!==state || version!==state.version)return;
          rows.push(id,state.signatures.get(id),bucket.name);
          if(rows.length%6000===0)await new Promise(resolve=>win.setTimeout(resolve,0));
        }
        if(folders.get(uri)===state && version===state.version)await state.disk.write(uri,rows);
      }catch(_){replyIndexError=true;}
    },1200);
  }
  async function build(folder,state){
    let visited=0,sliceStart=Date.now();
    try{
      if(state.lookup){
        try{
          state.disk=diskProvider();
          if(state.disk){
            state.signatures=new Map();
            state.saved=await state.disk.read(folder.URI);
          }
        }catch(_){state.disk=null;replyIndexError=true;}
      }
      if(folders.get(folder.URI)!==state)return;
      // Warm rows only need a fingerprint check. Keep a time budget even
      // when a folder or machine is slower than expected.
      const memo={senders:new Map(),recipients:new Map()};
      const batch=state.saved?.size ? 500 : 100;
      sliceStart=Date.now();
      for(const candidate of folder.messages){
        if(state.generation!==generation || folders.get(folder.URI)!==state)return;
        update(state,candidate,false,memo);
        if(++visited%batch===0 || Date.now()-sliceStart>=4){
          await new Promise(resolve=>win.setTimeout(resolve,0));
          sliceStart=Date.now();
        }
      }
      // Replay changes that raced the enumerator, including deletes of unseen rows.
      for(const [header,remove] of state.changes)update(state,header,remove);
      if(state.disk && (state.dirty || state.changes.length || state.saved.size!==state.keys.size))persist(folder.URI,state);
    }catch(_){
      if(folders.get(folder.URI)===state)folders.delete(folder.URI);
    }finally{state.changes=null;state.saved=null;}
  }
  return {
    change(header,remove=false){
      const state=folders.get(header.folder.URI);
      if(!state)return;
      if(state.changes)state.changes.push([header,remove]);
      else {update(state,header,remove);state.version++;persist(header.folder.URI,state);}
    },
    size(){return folders.size;},
    drop(uri){folders.delete(uri);},
    async get(header,onAlternates){
      const wanted=key(header);if(!wanted || !header.folder?.URI)return [];
      const folder=header.folder;
      let state=folders.get(folder.URI);
      if(!state){
        let lookup=(folder.getMsgHdr || folder.GetMessageHeader)?.bind(folder);
        if(!lookup){
          try{
            const db=folder.msgDatabase;
            if(db?.getMsgHdrForKey || db?.GetMsgHdrForKey)lookup=id=>{
              const current=folder.msgDatabase;
              return (current.getMsgHdrForKey || current.GetMsgHdrForKey).call(current,id);
            };
          }catch(_){/* Folders without a summary use live headers. */}
        }
        state={generation,version:0,groups:new Map(),keys:new Map(),changes:[],lookup};
        folders.set(folder.URI,state);
        state.ready=build(folder,state);
      }
      await state.ready;
      if(folders.get(folder.URI)!==state)return [];
      const group=[],alternates=[],date=header.dateInSeconds;
      const sender=independentAddressesForRun(header,parser);
      for(const value of state.groups.get(state.disk?replyFingerprint(wanted):wanted)?.members.values() || []){
        try{
          const candidate=state.lookup ? state.lookup(value) : value;
          if(!candidate || (state.lookup && (candidate.messageKey!==value || key(candidate)!==wanted)))continue;
          if(independentAddressesForRun(candidate,parser)===sender)group.push(candidate);
          else alternates.push(candidate);
        }catch(_){ /* Removed between notification and lookup. */ }
      }
      if(alternates.length)onAlternates?.((sent,known)=>alternateReplyChain(header,alternates,sent,parser,known));
      // Only repair reply-like exchanges within a month, never all same-subject mail.
      if(!group.some(h=>h.numReferences || (h.flags&0x10) || /^\s*(?:re|aw)\s*:/i.test(h.mime2DecodedSubject || h.subject || '')))return [];
      return group.filter(candidate=>Number.isFinite(date) && Number.isFinite(candidate.dateInSeconds) &&
        Math.abs(candidate.dateInSeconds-date)<=30*86400)
        .flatMap(independentFolderThread);
    },
    invalidate(){generation++;folders.clear();},
    close(){this.invalidate();}
  };
}

function independentConversation(win, header, gloda, sentFolders=[],sentCache=null,replyIndex=null) {
  const fallback=independentFolderThread(header);
  let finish,timer,settled=false,sentDone=!sentFolders.length,repliesDone=!replyIndex,indexDone=!gloda,indexed=false;
  let sent=[],indexedMessages=[],revision=0,alternateChain=null;
  const collections=[],subscribers=new Set();
  function snapshot(){
    const messages=independentRelatedSent([...fallback,...indexedMessages],sent);
    return {messages:independentMessages(messages,header),indexed};
  }
  const promise=new Promise(resolve=>{
    finish=()=>{
      if(settled)return;
      settled=true;if(timer!==undefined)win.clearTimeout(timer);
      collections.length=0;
      subscribers.clear();
      if(alternateChain && sentDone && repliesDone && indexDone){
        try{fallback.push(...alternateChain(sent,[...fallback,...indexedMessages]));}catch(_){/* Missing local metadata. */}
      }
      resolve(snapshot());
    };
    function complete(){
      if(settled)return;
      if(sentDone && repliesDone && indexDone){finish();return;}
      revision++;
      // Background row lookups never pay for intermediate snapshots.
      for(const notify of subscribers)notify();
    }
    if(!sentDone){
      const candidates=sentCache?sentCache.get(sentFolders):independentSentCandidates(win,sentFolders,()=>settled);
      Promise.resolve(candidates).then(items=>{
        if(settled)return;
        sent=items;
        fallback.push(...(replyIndex?.bridges?.(header,items) || []));
      }).catch(()=>{}).then(()=>{sentDone=true;complete();});
    }
    if(!repliesDone){
      Promise.resolve(replyIndex.get(header,match=>{alternateChain=match;})).then(related=>{
        if(!settled)fallback.push(...related);
      }).catch(()=>{}).then(()=>{repliesDone=true;complete();});
    }
    if(!gloda){complete();return}
    const finishIndex=(messages=[],available=false)=>{
      if(settled || indexDone)return;
      if(timer!==undefined)win.clearTimeout(timer);
      indexedMessages=messages;indexed=available;indexDone=true;complete();
    };
    timer=win.setTimeout(()=>finishIndex(),2500);
    const listener=completeQuery=>({onItemsAdded(){},onItemsModified(){},onItemsRemoved(){},
      onQueryCompleted(collection){if(!settled && !indexDone) {try{completeQuery(collection)}catch(_){finishIndex()}}}});
    try {
      collections.push(gloda.getMessageCollectionForHeader(header,listener(collection=>{
        const conversation=collection.items[0]?.conversation;
        if(!conversation) {finishIndex();return}
        collections.push(conversation.getMessagesCollection(listener(result=>{
          finishIndex(result.items.map(item=>item.folderMessage).filter(Boolean),true);
        })));
      })));
    }catch(_){finishIndex()}
  });
  return {
    // Eviction must not turn a live reader's partial results into final scope.
    promise,cancel(){if(!subscribers.size)finish()},
    subscribe(listener){
      if(settled)return ()=>{};
      const notify=()=>{
        try{listener(snapshot());}catch(error){console.error('Thunder-G conversation preview',error);}
      };
      subscribers.add(notify);
      if(revision)notify();
      return ()=>subscribers.delete(notify);
    }
  };
}
// Share metadata only, never message bodies or native viewer contexts.
var conversationDiagnostics=null;
function setConversationDiagnostics(enabled){
  conversationDiagnostics=enabled ? {hits:0,misses:0,initialMs:0,completeMs:0} : null;
}
function conversationDependencies(messages){
  const tokens=new Set();
  for(const header of messages){
    tokens.add('key:'+independentMessageKey(header));
    for(const id of independentReferenceIds(header))tokens.add('id:'+id);
    // Headerless replies and Sent bridges can cross folders without a common ID.
    const subject=String(header.mime2DecodedSubject || header.subject || '')
      .replace(/^\s*(?:(?:(?:re|aw|fw|fwd|wg)\s*:|\[(?:!|externe|external)\])\s*)+/gi,'')
      .normalize('NFC').trim().toLocaleLowerCase();
    tokens.add('subject:'+subject);
  }
  return tokens;
}
// Folder keys can be reassigned while a cached header still describes the old mail.
function cachedMessageIdentity(header){
  return JSON.stringify([independentMessageKey(header),header.messageId,
    header.mime2DecodedSubject ?? header.subject,header.dateInSeconds]);
}
function validCachedConversation(anchor,messages,identities,row=[]){
  try{
    if(!identities || !messages.length || messages.length!==identities.length)return false;
    const anchorId=cachedMessageIdentity(anchor);
    if(!identities.includes(anchorId))return false;
    const live=[];
    for(const [index,header] of messages.entries()){
      if(cachedMessageIdentity(header)!==identities[index])return false;
      const folder=header.folder;
      const lookup=folder.getMsgHdr || folder.GetMessageHeader;
      const current=lookup ? lookup.call(folder,header.messageKey) : header;
      if(!current || cachedMessageIdentity(current)!==identities[index])return false;
      live.push(current);
    }
    const accepted=conversationMembers(live,anchor,row);
    return live.every(header=>accepted.has(header));
  }catch(_){
    // A folder may be closing or a message may have just moved.
    return false;
  }
}
function createConversationLookupCache(resolve,now=()=>Date.now(),limit=200,ttl=300000){
  const entries=new Map();let closed=false;
  // Evicting an archive lookup must not resolve it with a partial thread.
  function cancelUnused(entry){if(!entry.requireComplete)entry.job.cancel?.();}
  function clear(){for(const entry of entries.values())cancelUnused(entry);entries.clear();}
  return {
    get(header,context,{requireComplete=false}={}){
      const key=JSON.stringify([independentMessageKey(header),context]);
      let entry=entries.get(key);
      if(entry && (entry.expires<=now() || entry.anchorId!==cachedMessageIdentity(header) ||
          (entry.result && !validCachedConversation(header,entry.result.messages,entry.identities)))){
        entries.delete(key);
        entry=null;
      }
      if(conversationDiagnostics)conversationDiagnostics[entry?.result?'hits':'misses']++;
      if(entry){
        entries.delete(key);
        entries.set(key,entry);
        if(entry.result)entry.expires=now()+ttl;
      }
      if(!entry){
        if(limit===0 && !closed)return {...resolve(header),cached:null};
        if(closed)return {promise:Promise.resolve({messages:[header],indexed:false}),cancel(){}};
        if(entries.size>=limit){const [id,victim]=entries.entries().next().value;entries.delete(id);cancelUnused(victim);}
        const job=resolve(header),item={job,result:null,expires:Infinity,anchorId:cachedMessageIdentity(header)};entry=item;entries.set(key,item);
        item.promise=job.promise.then(result=>{
          if(entries.get(key)===item && result.messages.length<=200){
            item.result={...result,messages:result.messages.slice()};
            item.expires=now()+ttl;
            try{
              item.identities=result.messages.map(cachedMessageIdentity);
              item.dependencies=conversationDependencies(result.messages);
            }catch(_){entries.delete(key);}
          }else if(entries.get(key)===item)entries.delete(key);
          return result;
        },error=>{if(entries.get(key)===item)entries.delete(key);throw error;});
      }
      if(requireComplete)entry.requireComplete=true;
      // Results are caller-owned: the reader enriches its array after resolving.
      const copy=result=>({...result,messages:result.messages.slice()});
      return {cached:entry.result?copy(entry.result):null,promise:entry.promise.then(copy),
        subscribe:entry.job.subscribe?.bind(entry.job),cancel(){}};
    },
    stats(){
      let cached=0,pending=0;
      for(const [key,entry] of entries){
        if(entry.expires<=now()){entries.delete(key);continue;}
        if(entry.result)cached++;else pending++;
      }
      return {cached,pending};
    },
    invalidateMessages(headers){
      const changed=conversationDependencies(headers);
      for(const [key,entry] of entries){
        // Pending jobs have incomplete dependencies. Let current readers finish,
        // but never cache a potentially stale result.
        if(!entry.dependencies){entries.delete(key);continue;}
        for(const token of changed)if(entry.dependencies.has(token)){entries.delete(key);break;}
      }
    },
    invalidate:clear,
    setLimit(value){limit=value;clear();},
    close(){closed=true;clear();}
  };
}
var sharedConversationLookups=new WeakMap();
var conversationCacheSize=200,activeConversationCaches=new Set();
function setConversationCacheSize(value){
  const previous=conversationCacheSize;
  conversationCacheSize=Number.isInteger(value) && value>=0 && value<=1000?value:200;
  for(const cache of activeConversationCaches){
    cache.setLimit(conversationCacheSize);
    // Rebuild with the current disk policy, discarding queued snapshots.
    if((previous===0)!==(conversationCacheSize===0))cache.resetReplyIndex?.();
  }
}
function conversationCacheStats(){
  let cached=0,pending=0;
  for(const cache of activeConversationCaches){const stats=cache.stats();cached+=stats.cached;pending+=stats.pending;}
  let indexedFolders=0;
  if(conversationDiagnostics)for(const cache of activeConversationCaches)indexedFolders+=cache.indexSize?.() || 0;
  return {cached,pending,windows:activeConversationCaches.size,limit:conversationCacheSize,
    persistent:persistentRepliesEnabled(),reused:replyIndexHits,storageError:replyIndexError,
    diagnostics:!!conversationDiagnostics,indexedFolders,hits:0,misses:0,initialMs:0,completeMs:0,...conversationDiagnostics};
}
function clearConversationLookupCaches(){for(const cache of activeConversationCaches)(cache.clearAll || cache.invalidate)();}
function acquireConversationLookups(win,mail=globalThis.MailServices,interfaces=typeof Ci==='undefined'?null:Ci){
  let state=sharedConversationLookups.get(win);
  if(!state){
    const sent=createSentCandidateCache(win);
    const replies=createHeaderlessReplyIndex(win,mail?.headerParser);
    replies.bridges=(header,items)=>headerlessSentBridges(header,items,Array.from(mail?.accounts?.allFolders || []),mail?.headerParser);
    const cache=createConversationLookupCache(header=>{
      let gloda=null;
      try{if(Services.prefs.getBoolPref('mailnews.database.global.indexer.enabled',true))gloda=ChromeUtils.importESModule('resource:///modules/gloda/GlodaPublic.sys.mjs').Gloda}catch(_){}
      return independentConversation(win,header,gloda,independentSentFolders(),sent,replies);
    });
    cache.setLimit(conversationCacheSize);activeConversationCaches.add(cache);
    const invalidate=()=>{cache.invalidate();sent.invalidate?.();replies.invalidate();};
    cache.clearAll=invalidate;
    cache.indexSize=()=>replies.size();
    cache.resetReplyIndex=()=>replies.invalidate();
    function changed(removed=[],added=[],destination=null){
      try{
        const gone=Array.from(removed),incoming=Array.from(added),all=[...gone,...incoming];
        if(!all.length || all.length>250 || all.some(h=>!h?.folder?.URI || h.messageKey==null))return invalidate();
        if(destination && (!destination.URI || !incoming.length))return invalidate();
        cache.invalidateMessages(all);
        sent.invalidateFolders?.(all.map(h=>h.folder));
        for(const h of gone)replies.change(h,true);
        for(const h of incoming)replies.change(h);
      }catch(_){invalidate();}
    }
    const listener={
      msgAdded:header=>changed([],[header]),
      msgsDeleted:headers=>changed(headers),
      msgsMoveCopyCompleted(move,headers,destination,copies){
        if(!destination?.URI || (move && !headers))return invalidate();
        const incoming=Array.from(copies || []);
        const source=Array.from(headers || []);
        if(incoming.length && (!source.length || incoming.length===source.length)){
          changed(move?source:[],incoming,destination);
          return;
        }
        // IMAP can report a destination before assigning the new message keys.
        // Only its folder index needs rebuilding. Never invent destination keys.
        if(!source.length)return invalidate();
        replies.drop(destination.URI);
        sent.invalidateFolders?.([destination]);
        if(move)changed(source);
        else {
          try{cache.invalidateMessages(source);}catch(_){invalidate();}
        }
      },
      msgKeyChanged(oldKey,header){
        if(oldKey==null || !header?.folder)return invalidate();
        changed([{folder:header.folder,messageKey:oldKey}],[header]);
      },
      folderDeleted:invalidate,folderRenamed:invalidate
    };
    let flags=0;
    for(const name of Object.keys(listener))flags|=interfaces?.nsIMsgFolderNotificationService?.[name] || 0;
    mail?.mfn?.addListener(listener,flags);
    const pressure={observe:invalidate};try{Services.obs?.addObserver(pressure,'memory-pressure')}catch(_){}
    state = {
      users: 0,
      cache,
      sent,
      close() {
        mail?.mfn?.removeListener(listener);
        try {
          Services.obs?.removeObserver(pressure, 'memory-pressure');
        } catch (_) {}
        activeConversationCaches.delete(cache);
        cache.close();
        sent.close();replies.close();
      }
    };
    sharedConversationLookups.set(win,state);
  }
  state.users++;let released=false;
  return {
    getSentCandidates(folders) {
      return state.sent.get(folders);
    },
    get(header,options) {
      // The caller saw the thread change: drop results from before that.
      if (options?.fresh) state.cache.invalidateMessages([header]);
      return state.cache.get(header, win.gFolder?.URI || '',options);
    },
    close() {
      if (released) return;
      released = true;
      if (--state.users === 0) {
        state.close();
        sharedConversationLookups.delete(win);
      }
    }
  };
}
// Measure the contents, not body.scrollHeight: the latter includes the current
// viewport and leaves an artificial blank area when a short message is loaded.
function independentContentHeight(content) {
  if(!content?.body)return null;
  const range=content.createRange();
  range.selectNodeContents(content.body);
  const bounds=range.getBoundingClientRect(),body=content.body.getBoundingClientRect();
  const css=content.defaultView.getComputedStyle(content.body);
  return Math.max(48,Math.ceil(bounds.bottom-body.top+
    (parseFloat(css.marginTop)||0)+(parseFloat(css.marginBottom)||0)+(parseFloat(css.paddingBottom)||0)));
}
// Each card grows to fit its message. A second root scrollport can retain a
// small margin overflow and trap trackpad momentum inside the message viewer.
function lockIndependentViewport(content) {
  const root=content.documentElement,style=root.style;
  const value=style.getPropertyValue('overflow-y'),priority=style.getPropertyPriority('overflow-y');
  style.setProperty('overflow-y','hidden','important');
  if(content.scrollingElement)content.scrollingElement.scrollTop=0;
  return ()=>{
    try {
      if(value)style.setProperty('overflow-y',value,priority);
      else style.removeProperty('overflow-y');
    }catch(_){ /* The native message document may already have been destroyed. */ }
  };
}
// Native message viewers are separate browsing contexts. Hand off vertical wheel
// gestures explicitly when their content cannot consume them (notably macOS
// trackpad gestures over auto-sized plain-text messages).
function installIndependentScrollBridge(content, host, ignoreBrowsers = false) {
  const wheel = event => {
    if (event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey ||
        event.altKey || event.shiftKey || !event.deltaY ||
        Math.abs(event.deltaX || 0) > Math.abs(event.deltaY)) return;
    // The envelope must not steal gestures from an embedded native viewer.
    if (ignoreBrowsers && event.target?.closest?.('browser,iframe')) return;
    const view = content.defaultView;
    // The viewer is sized to its content: the conversation owns root scrolling.
    // Ignore residual body/root overflow from margins and rounding, but preserve
    // intentionally scrollable elements inside an HTML message.
    for (let node = event.target?.nodeType === 3 ? event.target.parentElement : event.target;
         node; node = node.parentElement) {
      if (node.nodeType !== 1) continue;
      if (node === content.scrollingElement || node === content.documentElement || node === content.body) continue;
      if (!['auto','scroll'].includes(view.getComputedStyle(node).overflowY)) continue;
      const max = node.scrollHeight - node.clientHeight;
      if (max > 1 && (event.deltaY > 0 ? node.scrollTop < max - 1 : node.scrollTop > 1)) return;
    }
    const max = Math.max(0, host.scrollHeight - host.clientHeight);
    if (event.deltaY > 0 ? host.scrollTop >= max : host.scrollTop <= 0) return;
    const unit = event.deltaMode === 1
      ? parseFloat(view.getComputedStyle(content.body).lineHeight) || 16
      : event.deltaMode === 2 ? host.clientHeight : 1;
    event.preventDefault();
    host.scrollTop = Math.max(0, Math.min(max, host.scrollTop + event.deltaY * unit));
  };
  content.addEventListener('wheel', wheel, {passive:false});
  return () => {
    try { content.removeEventListener('wheel', wheel); } catch (_) { /* Viewer already destroyed. */ }
  };
}
// RFC 5322 Sender describes an agent sending on behalf of From. It is
// header metadata, not a verified identity or a guess from relay hostnames.
function independentViaDomain(from,sender,parser) {
  try {
    const addresses=parser.parseDecodedHeader(sender || '');
    if(addresses.length!==1)return null;
    const domain=addresses[0].email?.split('@').at(-1)?.toLowerCase();
    const fromDomain=from.split('@').at(-1)?.toLowerCase();
    return domain && /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(domain) && domain.includes('.') && domain!==fromDomain?domain:null;
  }catch(_){return null;}
}
function independentSenderSelected(selection,sender) {
  return !!selection && !selection.isCollapsed &&
    (sender.contains?.(selection.anchorNode) || sender.contains?.(selection.focusNode));
}
function independentAvatar(address) {
  try { return MailServices.ab.cardForEmailAddress(address)?.photoURL || null; }
  catch (_) { return null; }
}
function independentTagKey(event) {
  if(typeof gmailComposerTypingTarget==='function' && gmailComposerTypingTarget(event))return null;
  const target=event.composedPath?.()[0] || event.target;
  if(event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
    target?.isContentEditable || target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))return null;
  return /^[0-9]$/.test(event.key || '')?Number(event.key):null;
}
var hideUnavailableDkimEnabled=true;
var independentDkimListeners=new Set();
function shouldHideDkimStatus(dkimUnavailable,hideEnabled=hideUnavailableDkimEnabled){
  return Boolean(dkimUnavailable && hideEnabled);
}
function independentDkimStatus(header, live) {
  let data=live;
  if(!data)try {data=JSON.parse(header.getStringProperty('dkim_verifier@pl-result') || 'null')}catch(_){}
  const version=String(data?.version || '').split('.')[0];
  const result=version==='1'?data:['2','3'].includes(version)?data?.dkim?.[0]:null;
  const domain=result?.sdid || result?.SDID || '';
  if(result?.result==='SUCCESS') {
    const warning=Array.isArray(result.warnings) && result.warnings.length>0;
    return {tone:warning?'warning':'success',label:warning?gmText("DKIM verified · warning"):gmText("DKIM verified"),detail:domain};
  }
  if(result?.result==='PERMFAIL')return {tone:'failure',label:gmText("DKIM failed"),detail:result.errorType || ''};
  if(result?.result==='TEMPFAIL')return {tone:'warning',label:gmText("DKIM temporary error"),detail:result.errorType || ''};
  if(result?.result==='none' || result?.result==='NOSIG')return {tone:'warning',label:gmText("DKIM unsigned"),detail:''};
  return {tone:'warning',label:gmText("DKIM not checked"),detail:gmText("No saved DKIM Verifier result is available for this message")};
}
function independentBimiDomain(address,result,baseDomain) {
  const from=address.split('@').at(-1)?.toLowerCase();
  if(!from || !result?.dkim?.some(signature=>signature.result==='SUCCESS' && signature.sdid && baseDomain(signature.sdid.toLowerCase())===baseDomain(from)))return null;
  return from;
}
// Keep native message-menu actions and add compose actions scoped to this card.
// The header is captured here: expanding another card must never redirect Forward.
function installIndependentMessageActions(frame,header,isCurrent,runCommand){
  const doc=frame.contentDocument,popup=doc.getElementById('otherActionsPopup');
  const removers=[],items=[];
  // The compact envelope hides the native toolbar. XUL popups cannot open
  // beneath a display:none ancestor, even when opened at screen coordinates.
  // Keep the menu in its own visible popupset in the same message document so
  // Thunderbird's popup initialization and message command handlers still work.
  const originalParent=popup?.parentNode,originalNext=popup?.nextSibling;
  let popupset=null;
  if(popup && originalParent && doc.createXULElement && doc.documentElement){
    popupset=doc.createXULElement('popupset');
    doc.documentElement.append(popupset);popupset.append(popup);
  }
  function bind(node,command){
    const handler=event=>{
      if(!isCurrent())return;
      event.preventDefault();event.stopImmediatePropagation();
      popup?.hidePopup?.();runCommand(command,header);
    };
    node.addEventListener('command',handler,true);
    removers.push(()=>node.removeEventListener('command',handler,true));
  }
  if(popup && doc.createXULElement){
    const before=popup.firstChild;
    for(const [label,command] of [['Reply','cmd_replySender'],['Reply all','cmd_replyall'],['Forward','cmd_forwardInline'],
      ['Mark as unread from here','markUnreadFromHere']]){
      const item=doc.createXULElement('menuitem');
      item.id='gm-message-'+command;gmBindAction(item,'label',gmText(label),true);
      bind(item,command);popup.insertBefore(item,before);items.push(item);
    }
    const separator=doc.createXULElement('menuseparator');popup.insertBefore(separator,before);items.push(separator);
  }
  // Also honor an exposed native Forward button, independent of the global
  // forwarding preference (our conversation action always forwards inline).
  const forward=doc.getElementById('hdrForwardButton');if(forward)bind(forward,'cmd_forwardInline');
  return {close(){
    popup?.hidePopup?.();
    for(const remove of removers)remove();for(const item of items)item.remove();
    if(popupset){
      if(originalNext?.parentNode===originalParent)originalParent.insertBefore(popup,originalNext);
      else originalParent.append(popup);
      popupset.remove();popupset=null;
    }
  }};
}
// ContextMenuParent routes message-body events to about:3pane, even for our
// embedded readers. Use the originating message's menu and command controller.
function installIndependentContextMenu(win, resolve) {
  const original=win.openContextMenu;
  function openContextMenu(message,browser,...args) {
    const target=resolve(browser);
    if(!target)return original?.call(this,message,browser,...args) ?? false;
    const {window:messageWindow,activate}=target;
    const menu=messageWindow.mailContextMenu;
    const popup=messageWindow.document.getElementById('mailContext');
    // Never fall back to the inbox selection for one of our own messages.
    if(!menu || !popup)return true;
    activate();
    menu.setAsMessagePaneContextMenu(message.data,message.target.browsingContext);
    const ratio=messageWindow.devicePixelRatio || win.devicePixelRatio || 1;
    popup.openPopupAtScreen(message.data.context.screenXDevPx/ratio,
      message.data.context.screenYDevPx/ratio,true);
    return true;
  }
  win.openContextMenu=openContextMenu;
  return {close(){if(win.openContextMenu===openContextMenu)win.openContextMenu=original;}};
}

// Keep the conversation viewport stable across a local card update. Measure at
// update time, so scrolling performed while a Sent copy loads is respected.
function preserveReaderPosition(host,card,update) {
  const scroll=host.scrollTop || 0,top=card.getBoundingClientRect?.().top;
  update();
  const after=card.getBoundingClientRect?.().top;
  host.scrollTop=Number.isFinite(top) && Number.isFinite(after)?(host.scrollTop || 0)+after-top:scroll;
}
function pendingReplyText(value) {
  const text=String(value || '').replace(/\r\n/g,'\n');
  const signature=text.search(/\n-- ?\n/);
  const main=signature<0?text:text.slice(0,signature),sig=signature<0?'':text.slice(signature+1);
  const quote=main.search(/(?:^|\n)(?:On [^\n]+wrote:\n(?=>)|>)/);
  if(quote>=0){
    const quoted=main.slice(quote).trimStart().split('\n');
    if(/^On .+wrote:$/.test(quoted[0]))quoted.shift();
    // A bottom-posted or interleaved answer must never disappear with history.
    if(quoted.some(line=>line.trim() && !/^\s*>/.test(line)))return {body:main,quote:'',signature:sig};
    if(!main.slice(0,quote).trim())return {body:main,quote:'',signature:sig};
  }
  return {body:quote<0?main:main.slice(0,quote),quote:quote<0?'':main.slice(quote).trimStart(),signature:sig};
}

// Fold only unambiguous top-posted history. Keep bottom/inline replies and
// uncertain layouts expanded; signature text is not evidence of a new answer.
function foldableQuotedHistory(content,quotes) {
  if(!quotes.length || !content.createTreeWalker || !content.body)return false;
  const walker=content.createTreeWalker(content.body,4);let before=false,node;
  while((node=walker.nextNode())){
    if(!node.textContent?.trim() || node.parentElement?.closest('blockquote[type="cite"], .gmail_quote, .moz-cite-prefix, .moz-signature, script, style'))continue;
    if(node.compareDocumentPosition(quotes[0]) & 4)before=true;
    else return false;
  }
  return before;
}

// Start the reading target first; other expanded bodies wait until near the viewport.
// This schedules creation only: native viewers keep their existing lifetime and read behavior.
function createReaderBodyQueue(win,host,onPriorityReady=()=>{}){
  const pending=new Map();let active=null,scheduled=null,closed=false;
  const observer=typeof win.IntersectionObserver==='function'?new win.IntersectionObserver(entries=>{
    for(const entry of entries){const job=pending.get(entry.target);if(job)job.visible=entry.isIntersecting;}
    schedule();
  },{root:host,rootMargin:'400px 0px'}):null;
  function schedule(){
    if(closed || active || scheduled!==null)return;
    scheduled=win.requestAnimationFrame(()=>{scheduled=null;const jobs=[...pending.values()],job=jobs.find(job=>job.priority) || jobs.find(job=>job.visible);if(job)start(job);});
  }
  function start(job){
    if(closed || active || !pending.has(job.card))return;
    pending.delete(job.card);observer?.unobserve(job.card);active=job;
    let finished=false;
    const done = () => {
      if (finished) return;
      finished = true;
      if (active === job) active = null;
      if (!closed && job.priority) onPriorityReady();
      schedule();
    };
    try{job.start(done);}catch(error){done();throw error;}
  }
  return {
    add(card,startBody){const job={card,start:startBody,visible:!observer};pending.set(card,job);observer?.observe(card);},
    prioritize(card){const job=pending.get(card);if(job){job.priority=true;start(job);}schedule();},
    remove(card){pending.delete(card);observer?.unobserve(card);},
    close(){closed=true;pending.clear();observer?.disconnect();if(scheduled!==null)win.cancelAnimationFrame(scheduled);scheduled=null;}
  };
}
// Observe the footer's natural bottom edge, which stays in the document
// flow even when sticky positioning moves the buttons into the viewport.
function observeReaderFooter(win, host, conversation, actions) {
  if (!win.IntersectionObserver) return null;
  const end = win.document.createElement('span');
  end.className = 'actions-end';
  end.setAttribute('aria-hidden', 'true');
  conversation.append(end);
  const observer = new win.IntersectionObserver(entries => {
    const entry = entries.at(-1);
    actions.toggleAttribute('data-stuck', !!entry.rootBounds &&
      entry.boundingClientRect.bottom > entry.rootBounds.bottom);
  }, {root:host, threshold:1});
  observer.observe(end);
  return observer;
}

function installIndependentReader(win, returnToList) {
  const doc=win.document,layout=doc.getElementById('paneLayout');
  let stopProgress=null;
  let closed=false,ticket=0,query=null,revealFrame=null,resolving=false;
  let warm=null,warmTimer=null,openedKey=null,openedFocus=false,openedRun=null;
  const host=doc.createElement('section');host.className='gm-independent-reader';host.hidden=true;
  gmBindAttribute(host, 'aria-label', () => gmText("Thunder-G conversation"));layout.append(host);
  const root=host.attachShadow({mode:'open'});
  const previews=createPreviewQueue(win);
  const sentCache=createSentCandidateCache(win);
  const lookups=acquireConversationLookups(win);
  const style=doc.createElement('style');style.textContent=`
    :host { grid-area:message; display:block; min-width:0; min-height:0; overflow:auto;
      color:var(--layout-color-0,#202124); background:var(--layout-background-0,white);
      font:inherit; border-radius:0 0 1em 1em; }
    :host([hidden]) { display:none !important; }
    .conversation { position:relative; --message-inset:56px; --reader-gutter:16px; --reader-bottom:20px; padding:14px var(--reader-gutter) var(--reader-bottom); color-scheme:light dark; }
    h1 { margin:0 0 8px var(--message-inset); font-size:1.6em; line-height:1.4; font-weight:400; overflow-wrap:anywhere; user-select:text; cursor:text; }
    .snooze-notice{margin:-14px -16px 20px;padding:18px 16px 18px 72px;background:var(--layout-background-1,#f5f5f5);color:var(--layout-color-1,#5f6368);font-size:.95em;}
    .snooze-notice[hidden]{display:none}
    .status { min-block-size:1.4em; }
    .conversation > .status[hidden] { display:none; }
    .scope,.status { font-size:.85em; opacity:.75; margin:0 0 8px var(--message-inset); }
    .title-personal { align-self:center; margin-inline-end:6px; color:light-dark(#80868b,#bdc1c6); font-size:.85em;
      block-size:.9em; aspect-ratio:1; flex:none; background:currentColor;
      mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M5 0.6 11 8 5 15.4' fill='none' stroke='black' stroke-width='1.8'/%3E%3C/svg%3E") center / contain no-repeat; }
    .title-personal.double {
      mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M2 0.6 8 8 2 15.4 M8 0.6 14 8 8 15.4' fill='none' stroke='black' stroke-width='1.8'/%3E%3C/svg%3E"); }
    .title-tags { display:inline-flex; flex-wrap:wrap; gap:4px; margin-inline-start:10px; vertical-align:middle; font-size:.6em; font-weight:400; }
    .cards { display:flex; flex-direction:column; }
    article { position:relative; border-block-end:1px solid var(--layout-border-0,#eceff1); padding:10px 0; }
    article[data-active-message]::before { content:''; position:absolute; inset-inline-start:-8px;
      inset-block-start:10px; block-size:40px; inline-size:3px; border-radius:3px;
      background:var(--focus-outline-color,#1a73e8); pointer-events:none; }
    @media(forced-colors:active) { article[data-active-message]::before { background:Highlight; forced-color-adjust:none; } }
    article[data-expanded] { padding:10px 0 0; }
    article:last-child { border-block-end:0; }
    .card-header { position:relative; display:flex; align-items:flex-start; gap:16px; min-block-size:40px; }
    article:not([data-expanded]) :is(.address,.recipient-details,.message-header-actions) { display:none; }
    article[data-expanded] .card-header { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 16px; min-block-size:3em; margin-block-end:6px; }
    article[data-expanded] .sender > .address { display:block; grid-column:2; grid-row:1; align-self:center; margin-inline-start:.4em; }
    article[data-expanded] .sender { grid-template-columns:minmax(0,auto) minmax(0,1fr); }
    article[data-expanded] .sender > .tags { grid-column:1 / -1; grid-row:3; }
    article[data-expanded] .toggle { align-items:flex-start; }
    article[data-expanded] .message-meta { max-inline-size:100%; }
    .card-header:has(> .recipient-details) > .toggle { grid-column:1; grid-row:1; }
    article[data-expanded] .card-header:has(> .recipient-details) {
      min-block-size:40px; align-content:start;
    }
    article[data-expanded] .card-header:has(> .recipient-details) > .toggle {
      padding-inline-start:var(--message-inset);
    }
    article[data-expanded] .card-header:has(> .recipient-details) .avatar {
      position:absolute; inset-block-start:0; inset-inline-start:0;
    }
    article[data-expanded] .card-header:has(> .recipient-details) > .message-meta {
      grid-column:2; grid-row:1 / 3;
    }
    .recipient-details { position:relative; grid-column:1; grid-row:2; margin-inline-start:var(--message-inset); justify-self:start;
      max-inline-size:calc(100% - var(--message-inset)); font-size:.85em; color:var(--layout-color-1,#5f6368); z-index:5; }
    .recipient-details[open] { z-index:20; }
    .recipient-summary { display:flex; align-items:center; gap:.4em; max-inline-size:min(36em,100%);
      cursor:pointer; list-style:none; user-select:none; }
    .recipient-summary::-webkit-details-marker { display:none; }
    .recipient-summary::after { content:''; flex:none; border-inline:.3em solid transparent; border-block-start:.35em solid currentColor; }
    .recipient-summary > span { user-select:text; cursor:text; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    .recipient-summary:focus-visible { outline:2px solid var(--focus-outline-color,#1a73e8); outline-offset:2px; }
    .recipient-popup { position:absolute; inset-inline-start:0; inset-block-start:100%; margin:4px 0 0;
      box-sizing:border-box; inline-size:min(36em,calc(100vw - 100px)); max-block-size:60vh; overflow:auto;
      display:grid; grid-template-columns:max-content minmax(0,1fr); gap:8px 12px; padding:16px 20px;
      border:1px solid var(--layout-border-0,#dadce0); border-radius:4px; box-shadow:0 4px 12px #0003;
      color:var(--layout-color-0,#202124); background:var(--layout-background-0,#fff); font-size:1em; line-height:1.5; }
    .recipient-popup dt { text-align:end; color:var(--layout-color-1,#5f6368); }
    .recipient-popup dd { margin:0; white-space:pre-line; overflow-wrap:anywhere; user-select:text; }
    .message-header-actions { display:flex; align-items:center; flex:none; gap:4px; }
    .message-header-actions button { appearance:none; display:inline-flex; align-items:center; justify-content:center;
      inline-size:32px; block-size:32px; padding:6px; border:0; border-radius:50%; background:transparent; color:inherit; cursor:pointer; }
    .message-header-actions button:hover { background:light-dark(#20212414,#ffffff20); }
    .message-header-actions button:disabled { opacity:.4; cursor:default; }
    .message-header-actions button > span { display:block; inline-size:20px; block-size:20px; background:currentColor; }
    .message-header-reply > span { mask:var(--gm-default-reply-icon) center/contain no-repeat; }
    .message-header-star > span { mask:var(--gm-header-star) center/contain no-repeat; }
    .message-header-star[aria-pressed="true"] { color:#e8a317; }
    .direct-html-body { font:14px/1.5 Arial,sans-serif; padding:8px; overflow-wrap:anywhere; min-inline-size:0; user-select:text; cursor:text; }
    .direct-plain-body { margin:0; padding:8px; white-space:pre-wrap; overflow-wrap:anywhere; font:14px/1.5 Arial,sans-serif; user-select:text; }
    .message-header-more { font-size:24px; line-height:1; }
    .gm-permanent-sent-card .gm-pending-recipients { display:none; }

    .toggle { display:flex; align-items:center; gap:16px; flex:1; min-width:0;
      text-align:start; font:inherit; color:inherit; background:transparent; border:0; cursor:pointer; padding:0; line-height:1.4; }
    article:not([data-expanded]):has(> .card-header > .toggle),
    .card-header:has(> .toggle:not([aria-disabled])) { cursor:pointer; }
    .toggle[aria-disabled] { cursor:default; }
    button:focus-visible { outline:2px solid var(--focus-outline-color,#1a73e8); outline-offset:2px; }
    .avatar { display:flex; align-items:center; justify-content:center; flex:0 0 40px;
      inline-size:40px; block-size:40px; border-radius:50%; background:#d3e3fd; color:#174ea6; font-weight:600; }
    .sender { display:grid; grid-template-columns:minmax(0,auto) minmax(0,1fr); flex:1; min-width:0; overflow:hidden; padding-block-start:1px; }
    .sender > .name { grid-column:1; grid-row:1; }
    .sender > :is(.address,.preview) { grid-column:1 / -1; grid-row:2; }
    .sender > .tags { grid-column:2; grid-row:1; align-self:center; margin:0 0 0 8px; }
    .message-meta > .attachment-mark { order:-1; inline-size:16px; block-size:16px; rotate:90deg; opacity:.7;
      background:var(--icon-attachment-sm,url("chrome://messenger/skin/icons/new/attachment-sm.svg")) center / contain no-repeat;
      -moz-context-properties:fill,stroke,fill-opacity; fill:transparent; stroke:currentColor; }
    .message-meta > .tags { order:-2; justify-content:flex-end; margin:0; max-inline-size:100%; }
    .message-meta { display:flex; flex-wrap:wrap; justify-content:flex-end; align-items:center; gap:6px 10px; max-inline-size:45%; }
    .dkim-status { display:inline-flex; align-items:center; font-size:.8em; line-height:1.5; padding:1px 7px; border-radius:4px; white-space:nowrap; }
    .dkim-status[data-tone="success"] { background:light-dark(#ceead6,#183e29); color:light-dark(#137333,#a8dab5); }
    .dkim-status[data-tone="warning"] { background:light-dark(#feefc3,#493617); color:light-dark(#8a4b00,#fdd663); }
    .dkim-status[data-tone="failure"] { background:light-dark(#fce8e6,#4c2524); color:light-dark(#b3261e,#f6aea9); }
    .avatar img { inline-size:100%; block-size:100%; border-radius:inherit; object-fit:cover; }
    .sender > :is(.name,.address) { place-self:center start; min-inline-size:0; }
    .name,.address,.via { user-select:text; cursor:text; }
    .via { font-weight:400; margin-inline-start:.35em; }
    .name { display:block; font-weight:600; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    .address { display:block; font-size:.85em; opacity:.75; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    time { font-size:.85em; white-space:nowrap; opacity:.8; padding-block-start:2px; }
    .tags { display:flex; flex-wrap:wrap; gap:.35em; margin:4px 0 4px var(--message-inset); }
    .tags:empty { display:none; }
    .tag { display:inline-flex; align-items:center; gap:4px; max-inline-size:100%;
      box-sizing:border-box; font:400 .85em/1.25 var(--gm-ui-font, Arial,sans-serif);
      border-radius:.35em; padding:2px 6px; }
    .tag-label { display:inline-flex; align-items:center; min-block-size:1.25em; overflow-wrap:anywhere;
      padding:2px 4px 2px 6px; margin:-2px -4px -2px -6px; border-radius:.35em 0 0 .35em; }
    .tag-label:hover,.tag:focus-visible > .tag-label {
      background:color-mix(in srgb,var(--gm-chip-fg,#444746) 85%,var(--gm-chip-bg,#e0e3e1));
      color:var(--gm-chip-bg,#e0e3e1); }
    .tag-remove { appearance:none; display:inline-flex; align-items:center; justify-content:center; flex:none;
      box-sizing:border-box; inline-size:1.25em; block-size:1.25em;
      min-inline-size:0; min-block-size:0; margin:0; padding:0; border:0; border-radius:50%;
      font:inherit; line-height:1.25; background:transparent; color:inherit; cursor:pointer; }
    .tag-remove:hover { background:light-dark(#0002,#fff2); }
    .preview { display:block; margin:2px 0 0; font-size:.9em; font-weight:400; opacity:.75; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    .actions { position:sticky; bottom:0; z-index:10; display:flex; flex-wrap:wrap; gap:.5em; margin:16px 0 0; padding:10px 0 8px var(--message-inset); background:var(--layout-background-0,#fff); }
    .actions-end { position:absolute; bottom:var(--reader-bottom); inline-size:1px; block-size:1px; pointer-events:none; }
    .actions[data-stuck]::before {
      content:''; position:absolute; pointer-events:none;
      inset-inline:calc(-1 * var(--reader-gutter)); inset-block-end:100%; block-size:3px;
      background:linear-gradient(to top, light-dark(#3c40431a, #0005), transparent);
    }
    :has(> .gm-inline-compose[data-presentation="inline"]:not([hidden])) > .actions { display:none; }
    .actions button,.fallback { display:inline-flex; align-items:center; justify-content:center; gap:9px; min-block-size:36px; min-inline-size:104px; font:inherit;color:inherit; background:transparent; border:1px solid var(--layout-border-0,#dadce0); border-radius:1.5em; padding:6px 18px; cursor:pointer; }
    .gm-pending-recipients { background:var(--layout-background-1,#f8f9fa); border-bottom:1px solid var(--layout-border-0,#dadce0); padding:12px 10px; margin-bottom:12px; font-size:.9em; }
    .gm-permanent-sent-card .gm-permanent-reply{appearance:none;border:0;border-radius:50%;background:transparent;color:inherit;inline-size:32px;block-size:32px;padding:6px;cursor:pointer}
    .gm-permanent-reply > span{display:block;inline-size:20px;block-size:20px;background:currentColor;mask:var(--gm-default-reply-icon) center/contain no-repeat}
    .gm-permanent-sent-card .gm-permanent-reply:disabled{opacity:.4;cursor:default}
    .gm-sent-view-controls{display:flex;gap:8px;margin:8px 0 8px var(--message-inset)}
    .gm-open-saved-message{display:inline-flex;inline-size:auto!important;max-inline-size:max-content;min-inline-size:0;appearance:none;background:transparent;color:var(--layout-color-1,inherit);border:0;border-radius:4px;padding:4px 8px;font:inherit;font-size:.85em;line-height:1.4;cursor:pointer;text-align:start}
    .gm-open-saved-message:hover{background:light-dark(#20212414,#ffffff20)}
    .gm-sent-attachments{display:flex;flex-wrap:wrap;gap:12px;max-inline-size:548px;margin:8px 0 12px var(--message-inset);font-size:.9em}
    .gm-sent-attachments[hidden]{display:none}
    .gm-sent-attachment{position:relative;display:grid;grid-template-columns:1fr 1fr;inline-size:100px;max-inline-size:100%;border:1px solid var(--layout-border-0,#dadce0);border-radius:3px;overflow:hidden;background:var(--layout-background-0,#fff)}
    .gm-sent-attachment .gm-sent-attachment-preview{border:0;border-radius:0;margin:0;padding:0;inline-size:100%;grid-column:1 / -1;order:-1;display:flex;align-items:center;justify-content:center;block-size:60px;background:light-dark(#f8f9fa,#24262a);overflow:hidden}
    .gm-sent-attachment-preview img{inline-size:100%;block-size:100%;object-fit:contain;background:white}
    .gm-sent-attachment-preview .gm-sent-attachment-filetype{inline-size:32px;block-size:32px;object-fit:contain;background:transparent}
    .gm-sent-attachment-name img{inline-size:16px;block-size:16px;vertical-align:middle;margin-inline-end:5px}
    .gm-sent-attachment[data-kind="pdf"] .gm-sent-attachment-filetype{color:#d93025}
    .gm-attachment-heading{display:flex;align-items:center;gap:12px;margin:18px 0 8px var(--message-inset);border-top:1px solid var(--layout-border-0,#dadce0);padding-top:12px;font-size:.9em;font-weight:600}
    .gm-attachment-heading[hidden]{display:none}
    .gm-attachment-heading button{appearance:none;background:transparent;color:inherit;border:0;border-radius:50%;padding:4px 8px;font-size:18px;cursor:pointer}
    .gm-sent-attachment[data-filetype="word"]{--gm-file-color:#185abc}
    .gm-sent-attachment[data-filetype="sheet"]{--gm-file-color:#188038}
    .gm-sent-attachment[data-filetype="slides"]{--gm-file-color:#e8710a}
    .gm-sent-attachment[data-filetype="pdf"]{--gm-file-color:#d93025}

    .gm-sent-attachment .gm-sent-attachment-filetype{color:var(--gm-file-color,#697386)}
    .gm-sent-attachment-name{grid-column:1 / -1;display:block;padding:4px 6px;font-size:.85em;background:light-dark(#f5f5f5,#303134);font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .gm-sent-attachment button{min-inline-size:0;font:inherit;font-size:.75em;color:inherit;background:transparent;border:1px solid var(--layout-border-0,#dadce0);border-radius:16px;padding:3px 4px;margin:3px 2px;cursor:pointer}
    .gm-sent-attachment button:disabled{opacity:.45;cursor:default}
    .gm-sent-attachment-status{grid-column:1 / -1;display:block;font-size:.85em;margin:0 8px 5px;overflow-wrap:anywhere}
    .gm-sent-attachment-status:empty{display:none}
    .gm-sent-rich-content { margin:0 10px 12px; overflow-wrap:anywhere; line-height:1.35; }
    .gm-sent-rich-content pre { white-space:pre-wrap; }
    .gm-sent-rich-content table { max-width:100%; }
    .gm-sent-rich-content blockquote { border-inline-start:2px solid #dadce0; padding-inline-start:1em; margin-inline-start:1em; }
    .gm-pending-text { margin:0 10px 12px; white-space:pre-wrap; overflow-wrap:anywhere; font:1em/1.35 var(--gm-code-font, monospace); }
    .gm-pending-signature { opacity:.65; }
    article { position:relative; }

    .body { display:flex; min-height:0; flex-direction:column; margin-inline-start:var(--message-inset); }
    /* Keep the native browser laid out while its first styled size is measured. */
    .body[data-gm-loading] { position:relative; min-block-size:12em; }
    .body[data-gm-loading] > browser { opacity:0; pointer-events:none; }
    .body[data-gm-loading]::before { content:''; position:absolute; inset:1em 1em auto 0;
      block-size:4.5em; max-inline-size:36em; opacity:.12; pointer-events:none;
      background:repeating-linear-gradient(to bottom,currentColor 0,currentColor .5em,transparent .5em,transparent 1.5em); }
    .quote-toggle { align-self:flex-start; min-inline-size:22px; block-size:16px;
      padding:0 5px; margin:4px 0 8px; border:0; border-radius:3px;
      background:var(--treeitem-background-hover,#e8eaed); color:inherit; font:bold 14px/12px var(--gm-ui-font, sans-serif); cursor:pointer; }
    .history-gap { position:relative; display:flex; align-items:center; min-block-size:48px; margin:8px 0; }
    .history-gap::before { content:''; position:absolute; inset-inline:0; inset-block-start:50%; border-block-start:1px solid var(--layout-border-0,#e8eaed); }
    .history-expand { position:relative; display:inline-flex; align-items:center; justify-content:center;
      inline-size:40px; block-size:40px; margin:0; padding:0; border:1px solid var(--layout-border-0,#dadce0);
      border-radius:50%; background:var(--layout-background-0,#fff); color:inherit; font:600 .9em/1 var(--gm-ui-font, Arial,sans-serif); cursor:pointer; }
    .history-expand:hover { background:var(--treeitem-background-hover,#e9eef6); }
    .history-expand:focus-visible { outline:2px solid Highlight; outline-offset:2px; }
    .action-icon { display:inline-block; inline-size:20px; block-size:20px; background:currentColor; flex:none; }
    .action-icon.reply { mask:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%3E%3Cpath%20d%3D%22M9%205%203%2011l6%206%20M3%2011h9a7%207%200%200%201%207%207%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linejoin%3D%22round%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E") center/contain no-repeat; }
    .action-icon.reply-all { mask:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%3E%3Cpath%20d%3D%22M7%205%201%2011l6%206%20M12%205l-6%206%206%206%20M6%2011h8a7%207%200%200%201%207%207%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linejoin%3D%22round%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E") center/contain no-repeat; }
    .action-icon.forward { mask:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%3E%3Cpath%20d%3D%22M15%205l6%206-6%206%20M21%2011h-9a7%207%200%200%200-7%207%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linejoin%3D%22round%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E") center/contain no-repeat; }

    browser { display:block; flex:none; inline-size:100%; block-size:24em; min-block-size:0; border:0; }
    [hidden] { display:none !important; }
    @media(max-width:650px) { .conversation { --message-inset:48px; --reader-gutter:12px; --reader-bottom:12px; padding:12px; } .toggle {gap:8px;} time {font-size:.75em;} h1 {font-size:1.4em;} .card-header {gap:8px;} }
  `;
  const layoutStyle=doc.createElement('style');layoutStyle.textContent=`
    #paneLayout.gm-independent-open > #messagePane { display:none !important; }
    #paneLayout > .gm-independent-reader { grid-area:message; min-width:0; min-height:0; }
    #paneLayout > .gm-independent-reader[hidden] { display:none !important; }
  `;doc.head.append(layoutStyle);
  const conversation=doc.createElement('div');conversation.className='conversation';
  const title=doc.createElement('h1'),scope=doc.createElement('p'),status=doc.createElement('p'),cards=doc.createElement('div');
  scope.className='scope';scope.hidden=true;
  status.className='status';status.setAttribute('role','status');cards.className='cards';
  const snoozeNotice=doc.createElement('div');snoozeNotice.className='snooze-notice';snoozeNotice.hidden=true;snoozeNotice.setAttribute('role','status');
  conversation.append(snoozeNotice,title,scope,status,cards);root.append(style,conversation);
  let activeHeaderDetails=null;
  function closeHeaderDetails(event){
    if(!activeHeaderDetails)return;
    if(event?.type==='keydown' && event.key!=='Escape')return;
    if(event?.type==='click' && activeHeaderDetails.contains(event.target))return;
    const details=activeHeaderDetails;activeHeaderDetails=null;details.open=false;
    if(event?.key==='Escape'){event.preventDefault();details.firstElementChild?.focus();}
  }
  root.addEventListener('click',closeHeaderDetails);root.addEventListener('keydown',closeHeaderDetails);
  const removedInboxMessages=new Set();
  const titleTags=doc.createElement('span');titleTags.className='title-tags';gmBindAttribute(titleTags, 'aria-label', () => gmText("Labels in this conversation"));
  const cleanups=new Set(),tagRenderers=new Set(),securityRenderers=new Set(),frames=new Map(),messageDocs=new Map(),messageCards=new Map();let currentHeaders=[],actionHeader=null,activeHeader=null,activeCard=null,historyExpanded=false;
  function preserveVisibleMessage(update){
    if(host.hidden)return update();
    let anchor=activeCard;
    const viewport=host.getBoundingClientRect?.();
    if(viewport)for(const header of currentHeaders){
      const card=messageCards.get(header),bounds=!card?.hidden && card?.getBoundingClientRect?.();
      if(bounds && bounds.bottom>viewport.top && bounds.top<viewport.bottom){anchor=card;break;}
    }
    return anchor?preserveReaderPosition(host,anchor,update):update();
  }
  const snoozeService=typeof thunderGSnooze!=='undefined'?thunderGSnooze:null;
  function refreshSnooze(){
    const reminder=typeof snoozeDisplayReminder==='function'?snoozeDisplayReminder(snoozeService,currentHeaders):null;
    snoozeNotice.hidden=!reminder;
    snoozeNotice.textContent=reminder?snoozeReminderText(reminder,gmDateLocale()):'';
  }
  const stopSnooze=snoozeService?.subscribe(refreshSnooze);
  const zoomResizers=new Map(),permanentBodies=new Set();let savedViewSequence=0;
  let messageZoom=null,thumbnailQueue=Promise.resolve();
  function zoomConversation(action) {
    if(closed || host.hidden)return false;
    const manager=win.top?.ZoomManager || win.ZoomManager;
    const method={increaseSize:'enlarge',reduceSize:'reduce',resetSize:'reset'}[action];
    const panes=[...frames.values()].map(frame=>frame.contentDocument.getElementById('messagepane')).filter(Boolean);
    if(manager && method && panes.length){
      manager[method](panes[0]);messageZoom=manager.getZoomForBrowser(panes[0]);
      for(const pane of panes)manager.setZoomForBrowser(pane,messageZoom);
      for(const body of permanentBodies)body.style.zoom=String(messageZoom);
      for(const resize of zoomResizers.values())resize();
    }
    if(method && !panes.length && permanentBodies.size){
      messageZoom=action==='resetSize'?1:Math.max(.3,Math.min(5,(messageZoom||1)*(action==='increaseSize'?1.1:1/1.1)));
      for(const body of permanentBodies)body.style.zoom=String(messageZoom);
    }
    return true;
  }
  function activateMessage(header) {
    const card=messageCards.get(header);
    if(closed || !card || activeCard===card)return;
    activeCard?.removeAttribute('data-active-message');activeCard?.removeAttribute('aria-current');
    activeHeader=header;activeCard=card;
    card.setAttribute('data-active-message','');card.setAttribute('aria-current','true');
  }
  const contextMenu=installIndependentContextMenu(win,browser=>{
    const header=messageDocs.get(browser?.ownerDocument);
    if(!header || browser.ownerDocument.getElementById('messagepane')!==browser)return null;
    return {window:browser.ownerDocument.defaultView,activate:()=>activateMessage(header)};
  });
  const actions=doc.createElement('div');actions.className='actions';actions.setAttribute('role','group');gmBindAttribute(actions, 'aria-label', () => gmText("Reply to conversation"));
  const buttons=[],pendingReplies=new Map(),pendingSentCopies=new Map();
  const normalizeSendId=value=>String(value || '').trim().replace(/^<|>$/g,'');
  function notifyLabelScope(){if(win.CustomEvent)win.dispatchEvent(new win.CustomEvent('gm-conversation-messages-changed'));}
  function reconcilePendingReplies() {
    for(const [id,entry] of pendingReplies) {
      if(entry.messageId && currentHeaders.some(header=>normalizeSendId(header.messageId)===normalizeSendId(entry.messageId))) {
        permanentBodies.delete(entry.body);entry.card.remove();pendingReplies.delete(id);
      }
    }
  }
  function sendFeedback(state,token) {
    if(closed || host.hidden || token!==ticket)return;
    if(['saving-draft','draft-saved','draft-error'].includes(state.state)) {
      permanentBodies.delete(pendingReplies.get(state.id)?.body);pendingReplies.get(state.id)?.card.remove();pendingReplies.delete(state.id);if(!pendingReplies.size)pendingSentCopies.clear();return;
    }
    let entry=pendingReplies.get(state.id);
    if(!entry) {
      const card=doc.createElement('article');card.className='gm-pending-reply';card.setAttribute('data-expanded','');
      let name=state.from || gmText("Me"),address='';
      try{const from=MailServices.headerParser.parseDecodedHeader(name)[0];name=from?.name || from?.email || name;address=from?.email || '';}catch(_){}
      const heading=text('div','card-header',''),toggle=text('div','toggle','');
      const initials=name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toLocaleUpperCase();
      const avatar=text('span','avatar',initials),sender=text('span','sender',''),photo=independentAvatar(address);
      if(photo){const image=doc.createElement('img');image.alt='';image.setAttribute('src',photo);image.addEventListener('error',()=>avatar.replaceChildren(doc.createTextNode(initials)),{once:true});avatar.replaceChildren(image);}
      sender.append(text('span','name',name),text('span','address',address));toggle.append(avatar,sender);
      const meta=text('div','message-meta',''),date=new Date(state.date || Date.now());
      const time=text('time','',conversationDateText(date,gmDateLocale()));
      time.dateTime=date.toISOString();time.title=date.toLocaleString(gmDateLocale());
      const notice=text('span','dkim-status','');notice.setAttribute('role','status');meta.append(time,notice);heading.append(toggle,meta);
      const body=text('div','body gm-pending-body',''),recipients=text('div','gm-pending-recipients','');
      recipients.append(gmBindValue(text('strong', '', ''), 'textContent', () => gmText("To ")),text('span','',state.to || ''));
      if(state.cc)recipients.append(gmBindValue(text('span', '', ''), 'textContent', () => gmText(" · Cc $1", state.cc)));
      const rich=typeof permanentSentCardsEnabled!=='undefined' && permanentSentCardsEnabled && state.richBody?renderSentRichContent(doc,state.richBody,href=>{
        Cc['@mozilla.org/uriloader/external-protocol-service;1'].getService(Ci.nsIExternalProtocolService).loadURI(Services.io.newURI(href));
      }):null;
      const parts=pendingReplyText(state.body),message=text('pre','gm-pending-text',parts.body),signature=text('pre','gm-pending-text gm-pending-signature',parts.signature);
      body.append(recipients);if(rich)body.append(rich);else {body.append(message);if(parts.signature)body.append(signature);}
      if(!rich && parts.quote){
        const quoted=text('pre','gm-pending-text',parts.quote);quoted.hidden=true;
        const reveal=text('button','quote-toggle','…');reveal.type='button';gmBindAttribute(reveal, 'aria-label', () => gmText("Show quoted text"));reveal.setAttribute('aria-expanded','false');
        reveal.addEventListener('click',()=>{quoted.hidden=!quoted.hidden;entry.quoteExpanded=!quoted.hidden;reveal.setAttribute('aria-expanded',String(!quoted.hidden));gmBindAttribute(reveal, 'aria-label', () => quoted.hidden?gmText("Show quoted text"):gmText("Hide quoted text"));});
        body.append(quoted,reveal);
      }
      let attachmentControls=null;
      if(typeof permanentSentCardsEnabled!=='undefined' && permanentSentCardsEnabled){
        attachmentControls=text('div','gm-sent-attachments','');attachmentControls.hidden=!state.attachments?.length;
        for(const name of state.attachments || []){const row=text('div','gm-sent-attachment',''),filename=text('span','gm-sent-attachment-name',name);filename.insertBefore(nativeAttachmentIcon(doc,{name},16),filename.firstChild || null);row.append(filename);
          for(const label of ['Open','Save']){const button=text('button','',label);button.type='button';button.disabled=true;row.append(button);}
          row.append(text('span','gm-sent-attachment-status','Available when the saved message finishes loading.'));
          const placeholder=text('button','gm-sent-attachment-preview',''),icon=nativeAttachmentIcon(doc,{name},32);placeholder.type='button';placeholder.disabled=true;icon.className='gm-sent-attachment-filetype';placeholder.append(icon);row.append(placeholder);attachmentControls.append(row);}

      }else if(state.attachments?.length)body.append(text('div','address',state.attachments.join(' · ')));
      let savedButton=null,viewControls=null;
      if(typeof permanentSentCardsEnabled!=='undefined' && permanentSentCardsEnabled){
        permanentBodies.add(body);body.style.zoom=String(messageZoom || 1);
        viewControls=text('div','gm-sent-view-controls','');
        savedButton=text('button','gm-open-saved-message','Show saved formatting / attachments');savedButton.type='button';savedButton.disabled=true;
        savedButton.setAttribute('aria-expanded','false');savedButton.title='Show the saved message inside this card. No separate window opens.';
        savedButton.addEventListener('click',()=>{if(!closed && token===ticket && !savedButton.disabled)entry?.showSaved?.();});viewControls.append(savedButton);
      }
      card.append(heading,body);if(viewControls)card.append(viewControls);if(attachmentControls)card.append(attachmentControls);cards.append(card);entry={card,notice,body,savedButton,viewControls,attachmentControls};pendingReplies.set(state.id,entry);
      card.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    entry.messageId=state.messageId;gmBindValue(entry.notice, "textContent", () => state.state==='sent'?gmText("Sent"):gmText("Sending…"));
    // A forward may have no References header. Match only the exact Message-ID
    // from this composer, including when the Sent copy arrived before feedback.
    for(const header of [...pendingSentCopies.values()])tagListener.msgAdded(header);
    if(state.state==='sent' && entry.messageId){
      // Recover even if the native notification arrived before this preview or
      // during a reader refresh. Exact-ID summary lookup only, never a scan.
      for(const folder of independentSentFolders())try{
        const header=folder.msgDatabase?.getMsgHdrForMessageID(normalizeSendId(entry.messageId));
        if(header && normalizeSendId(header.messageId)===normalizeSendId(entry.messageId))tagListener.msgAdded(header);
      }catch(_){/* A later copy notification may still hydrate the preview. */}
    }
    reconcilePendingReplies();
    if(!currentHeaders.length && pendingReplies.size){
      status.textContent='';status.hidden=true;
      gmBindValue(status,'title',()=>gmText('Waiting for the saved Sent copy before applying labels.'));
    }
  }
  async function markUnreadFromHere(target) {
    const token=ticket;
    try {
      // The local cards can be interactive before Sent and related roots arrive.
      if(resolving){
        stopConversationReadTimers(frames);
        await query.promise;
      }
      if(closed || token!==ticket || host.hidden)return;
      const key=independentMessageKey(target);
      const start=currentHeaders.findIndex(header=>independentMessageKey(header)===key);
      if(start<0)return;
      // currentHeaders is chronological and includes collapsed cards without frames.
      stopConversationReadTimers(frames);
      runConversationContextAction(win,'cmd_markAsUnread',currentHeaders.slice(start));
      returnToList();
    } catch(error) {
      if(closed || token!==ticket || host.hidden)return;
      console.error(error);
      status.hidden=false;
      gmBindValue(status,'textContent',()=>gmText('Could not mark messages as unread. Try again.'));
    }
  }
  function runCommand(command,target=actionHeader) {
    if(command==='markUnreadFromHere')return markUnreadFromHere(target);
    if(typeof inlineReplyEnabled!=='undefined' && inlineReplyEnabled && ['cmd_replySender','cmd_replyall','cmd_forwardInline'].includes(command)) {
      let composer=inlineComposeControllers.get(win);
      if(!composer){composer=createInlineComposeDeck(win);inlineComposeControllers.set(win,composer);}
      const token=ticket,labelHeaders=currentHeaders.slice();
      composer.open(target,command,{container:conversation,scrollHost:host,isCurrent:()=>token===ticket,
        labelMessages:()=>token===ticket?currentHeaders:labelHeaders,onSendState:state=>sendFeedback(state,token)});return;
    }
    const frame=frames.get(independentMessageKey(target || {}));
    const controller=frame?.contentWindow?.commandController;
    if(controller?.isCommandEnabled(command))controller.doCommand(command);
  }
  for(const [label,command,glyph] of [['Reply all','cmd_replyall','reply-all'],['Reply','cmd_replySender','reply'],['Forward','cmd_forwardInline','forward']]) {
    const button=text('button','',label);
    const icon=text('span','action-icon '+glyph,'');icon.setAttribute('aria-hidden','true');
    button.replaceChildren(icon,gmBindAction(text('span','',''),'textContent',label));button.type='button';button.disabled=true;buttons.push(button);
    button.addEventListener('click',()=>runCommand(command));actions.append(button);
  }
  const footerObserver = observeReaderFooter(win, host, conversation, actions);
  conversation.append(actions);
  function updateActions(){for(const button of buttons)button.disabled=resolving || !frames.has(independentMessageKey(actionHeader || {}))}
  let titleTagSignature=null;
  const tagSignature=tags=>tags.map(tag=>[tag.key,tag.tag,tag.color || '',chipColors(tag.color, tag.key).foreground,tag.assigned,tag.gmail?.folder?.URI]);
  const linkLabel=(node,tag)=>tag.assigned===false?bindUnifiedLabelNavigation(node,tag,win):bindLabelNavigation(node,tag,win);
  function refreshTags(){
    if(typeof deferLabelRefresh==='function' && deferLabelRefresh(refreshTags))return;
    return preserveVisibleMessage(drawTags);
  }
  function drawTags(){
    refreshSnooze();
    for(const render of securityRenderers)render();
    // Snapshot label metadata once for this refresh, never cache assignments
    // across notifications. Each message renderer shares the same intersection.
    const definitions=typeof assignedTags==='function'?MailServices.tags.getAllTags():[];
    const unified=typeof thunderGUnifiedLabels!=='undefined' && thunderGUnifiedLabels,equivalents=unified?labelEquivalents(definitions):null;
    const groups=currentHeaders.map(header=>typeof assignedTags!=='function'?[]:unified?displayedLabels(header,definitions,equivalents):assignedTags(header,definitions));
    const byHeader=new Map(currentHeaders.map((header,index)=>[header,groups[index]]));
    const common=commonLabelKeys(groups),tags=new Map();
    for(const group of groups)for(const tag of group){
      const known=tags.get(tag.key);
      tags.set(tag.key,known && (known.gmail || tag.gmail)?{...known,assigned:known.assigned!==false || tag.assigned!==false,gmail:known.gmail || tag.gmail}:tag);
    }
    for(const render of tagRenderers)render(byHeader,common);
    const inbox=independentInboxFolder(currentHeaders,Ci.nsMsgFolderFlags,removedInboxMessages);
    let level=0;
    if(actionHeader && doc.getElementById?.('threadTree')?.hasAttribute?.('data-gm-personal-indicators')){
      try {
        const identities=new Set(Array.from(MailServices.accounts.allIdentities, id=>id.email?.toLowerCase()).filter(Boolean));
        level=personalRecipientLevel(actionHeader,identities,MailServices.headerParser);
      } catch (_) { /* Missing or malformed recipients. */ }
    }
    const signature=JSON.stringify([level,inbox?.URI || null,gmText("Inbox"),tagSignature([...tags.values()].filter(tag=>common.has(tag.key)))]);
    if(signature===titleTagSignature)return;
    titleTagSignature=signature;
    titleTags.replaceChildren();
    if(level){
      const indicator=text('span',level===2?'title-personal double':'title-personal','');
      indicator.title=level===2?gmText("Sent only to me"):gmText("Sent to me and others");
      indicator.setAttribute('role','img');
      indicator.setAttribute('aria-label',indicator.title);
      titleTags.append(indicator);
    }
    if(inbox){
      const chip=text('span','tag gm-inbox-chip','');chip.append(text('span','tag-label',gmText("Inbox")));
      chip.style.backgroundColor='light-dark(#e0e3e1,#444746)';
      chip.style.color='inherit';
      chip.style.setProperty('--gm-chip-bg','light-dark(#e0e3e1,#444746)');
      chip.style.setProperty('--gm-chip-fg','light-dark(#444746,#e0e3e1)');
      chip.setAttribute('role','link');
      chip.setAttribute('tabindex','0');
      chip.title=gmText("Open Inbox");
      chip.style.cursor='pointer';
      function navigate(event){
        if(event.target?.closest?.('button'))return;
        event.preventDefault();
        event.stopPropagation();
        openConversationInbox(win,inbox);
      }
      chip.addEventListener('click',navigate);
      chip.addEventListener('keydown',event=>{
        if(['Enter',' '].includes(event.key))navigate(event);
      });
      const remove=text('button','tag-remove','×');
      remove.type='button';
      remove.title=gmText("Remove label Inbox from this conversation");
      remove.setAttribute('aria-label',remove.title);
      remove.addEventListener('click',event=>{
        event.preventDefault();
        event.stopPropagation();
        try {
          archiveConversationInbox(win,currentHeaders.filter(header=>
            !removedInboxMessages.has(independentMessageKey(header))));
        }catch(error){
          status.hidden=false;
          status.textContent=error.message || gmText("Could not archive this conversation.");
        }
      });
      chip.append(remove);
      titleTags.append(chip);
    }
    if(typeof assignedTags!=='function')return;
    for(const tag of tags.values()) {
      if(!common.has(tag.key))continue;
      const chip=text('span','tag',''),colors=chipColors(tag.color, tag.key);chip.append(text('span','tag-label',tag.tag));
      chip.style.backgroundColor=colors.background;chip.style.color=colors.foreground;
      chip.style.setProperty('--gm-chip-bg',colors.background);chip.style.setProperty('--gm-chip-fg',colors.foreground);
      chip.title=tag.tag;linkLabel(chip,tag);
      if(tag.gmail && !currentHeaders.some(header=>thunderGUnifiedLabels?.canEdit(header.folder))){titleTags.append(chip);continue;}
      const remove=text('button','tag-remove','×');remove.type='button';
      remove.title=`Remove ${tag.tag} from this conversation`;remove.setAttribute('aria-label',remove.title);
      remove.addEventListener('click',event=>{
        event.preventDefault();event.stopPropagation();
        if(closed || chip.isConnected===false || !currentHeaders.length)return;
        try {
          applyConversationLabel(currentHeaders,tag.key,false,win,refreshTags);
          refreshTags();
        }catch(_){status.hidden=false;status.textContent='Could not remove the label from every message. Try again.';refreshTags();}
      });
      chip.append(remove);titleTags.append(chip);
    }
  }
  const tagListener={msgPropertyChanged(header,property){
    if(warm){dropWarm();return;}
    // Keyword and verification notifications are global. Other conversations
    // cannot change these cards; avoid rebuilding every chip and security badge.
    if(header && !currentHeaders.some(message=>independentMessageKey(message)===independentMessageKey(header) ||
      (message.messageId && message.messageId===header.messageId)))return;
    if(['keywords','label'].includes(property))refreshTags();
    if(['dkim_verifier@pl-result','flagged','flags'].includes(property))for(const render of securityRenderers)render();
  }};
  let notifications=Ci.nsIMsgFolderNotificationService.msgPropertyChanged;
  for(const name of ['msgAdded','msgsDeleted','msgsMoveCopyCompleted','folderDeleted','folderRenamed','msgKeyChanged']){
    tagListener[name]=()=>{dropWarm();sentCache.invalidate();};notifications|=Ci.nsIMsgFolderNotificationService[name] || 0;
  }
  tagListener.msgsDeleted=headers=>{dropWarm();sentCache.invalidateFolders(headers?Array.from(headers,header=>header.folder):null);};
  tagListener.msgsMoveCopyCompleted=(move,headers,destination)=>{
    dropWarm();
    sentCache.invalidateFolders(headers?[...Array.from(headers,header=>header.folder),destination]:null);
    if(!move || !headers || destination?.isSpecialFolder?.(Ci.nsMsgFolderFlags.Inbox,false))return;
    for(const header of headers){
      if(header.folder?.isSpecialFolder?.(Ci.nsMsgFolderFlags.Inbox,false))
        removedInboxMessages.add(independentMessageKey(header));
    }
    if(!closed && currentHeaders.length)refreshTags();
  };
  tagListener.msgKeyChanged=(_oldKey,header)=>{dropWarm();sentCache.invalidateFolders([header?.folder]);};
  tagListener.msgAdded=header=>{
    dropWarm();
    sentCache.invalidateFolders([header?.folder]);
    if(closed || host.hidden || (!currentHeaders.length && !pendingReplies.size) || !header?.folder)return;
    // Draft saves also emit msgAdded. Only actual Sent copies can become a
    // sent message. Replies match References; forwards match this composer’s ID.
    if(!independentSentFolders().some(folder=>folder.URI===header.folder.URI))return;
    const sentId=normalizeSendId(header.messageId);
    const pendingMatch=sentId && [...pendingReplies].find(([,entry])=>normalizeSendId(entry.messageId)===sentId);
    const ownSend=!!pendingMatch;
    if(!currentHeaders.length && !ownSend){
      // A draft-only conversation has no native members until its Sent copy
      // arrives. Retain candidates but accept only this composer’s exact ID.
      if(sentId){if(pendingSentCopies.size>=20)pendingSentCopies.delete(pendingSentCopies.keys().next().value);pendingSentCopies.set(sentId,header);}
      return;
    }
    // Copy notifications can precede the transport callback supplying the ID.
    // Keep the preview until an exact match is possible instead of drawing twice.
    if(sentId && pendingReplies.size && !ownSend && [...pendingReplies.values()].some(entry=>!entry.messageId)){
      if(pendingSentCopies.size>=20)pendingSentCopies.delete(pendingSentCopies.keys().next().value);
      pendingSentCopies.set(sentId,header);return;
    }
    const related=ownSend?[...currentHeaders,header]:independentRelatedSent(currentHeaders,[{header,ids:independentReferenceIds(header)}]);
    if(!related.includes(header) && pendingReplies.size && sentId){
      if(pendingSentCopies.size>=20)pendingSentCopies.delete(pendingSentCopies.keys().next().value);
      pendingSentCopies.set(sentId,header);
    }else pendingSentCopies.delete(sentId);
    const next=independentMessages(related,currentHeaders[0] || header,currentHeaders);
    if(!next.includes(header) || next.length!==currentHeaders.length+1){reconcilePendingReplies();return;}
    // Insert only the new card: existing viewers, scroll state and any other
    // unsent composer remain alive, even if the server reports an older date.
    const previous=messageCards.get(actionHeader);
    const toggle=previous?.children[0]?.children[0];
    if(next.at(-1)!==actionHeader) {
      toggle?.removeAttribute('aria-disabled');
      previous?.removeAttribute('data-latest');
      if(toggle)toggle.title='';
    }
    currentHeaders=next;actionHeader=next.at(-1);
    const following=messageCards.get(next[next.indexOf(header)+1]);
    const hydration=pendingMatch?.[1];
    if(pendingMatch)pendingReplies.delete(pendingMatch[0]);
    let card;
    if(hydration)preserveReaderPosition(host,hydration.card,()=>{card=buildCard(header,true,ticket,following,hydration)});
    else card=buildCard(header,true,ticket,following);
    updateActions();refreshTags();reconcilePendingReplies();
    status.textContent='';status.hidden=true;
    gmBindValue(status,'title',()=>gmText('Conversation includes the saved Sent message.'));notifyLabelScope();
    if(revealFrame!==null)win.cancelAnimationFrame(revealFrame);
    if(hydration)return;
    const token=ticket;
    revealFrame=win.requestAnimationFrame(()=>{
      revealFrame=null;
      if(!closed && !host.hidden && token===ticket)card.scrollIntoView({block:'nearest',inline:'nearest'});
    });
  };
  if(MailServices.mfn)MailServices.mfn.addListener(tagListener,notifications);
  const stopLanguageRefresh=gmOnLanguageChange(refreshTags);
  win.addEventListener?.('focus',refreshTags);
  let hideCleanupFrame=null,hideCleanupTimer=null;
  function cancelHideCleanup(){
    if(hideCleanupFrame!==null)win.cancelAnimationFrame(hideCleanupFrame);
    if(hideCleanupTimer!==null)win.clearTimeout(hideCleanupTimer);
    hideCleanupFrame=null;
    hideCleanupTimer=null;
  }
  let finishOpening=null;
  const newBodyQueue=()=>createReaderBodyQueue(win,host,()=>{finishOpening?.();finishOpening=null;});
  let bodyQueue=newBodyQueue();
  function cancelWarmTimer(){if(warmTimer!==null)win.clearTimeout(warmTimer);warmTimer=null;}
  function warmSignature(){
    try{return JSON.stringify(currentHeaders.map(header=>[independentMessageKey(header),header.messageId,
      header.mime2DecodedSubject,header.mime2DecodedAuthor,header.dateInSeconds,header.messageSize,
      header.flags,header.isRead,header.label,header.getStringProperty?.('keywords')]));}catch(_){return null;}
  }
  function canKeepWarm(){
    if(typeof inlineComposeControllers!=='undefined' && inlineComposeControllers.get(win)?.active)return false;
    if(resolving || !frames.size || frames.size>3 || currentHeaders.length>20 || pendingReplies.size || pendingSentCopies.size)return false;
    let bytes=0;
    try{for(const header of currentHeaders){
      if(header.isRead!==true)return false;
      bytes+=Math.max(0,Number(header.messageSize)||0);
      if(bytes>2*1024*1024)return false;
      const card=messageCards.get(header),body=card?.children[1];
      if(body?.getAttribute('data-gm-loading')==='')return false;
      // A completed read can leave earlier cards expanded. Reusing that layout
      // would reopen them even though only the newest reply should be open.
      if(card?.getAttribute('data-expanded')!=null &&
         (header!==actionHeader || !frames.has(independentMessageKey(header))))return false;
    }
    return warmSignature()!==null;}catch(_){return false;}
  }
  function dropWarm(){
    if(!warm)return;
    warm=null;cancelWarmTimer();++ticket;clearCards();
  }
  const pressureObserver={observe:dropWarm};
  try{Services.obs?.addObserver(pressureObserver,'memory-pressure');}catch(_){}
  win.addEventListener?.('folderURIChanged',dropWarm);
  function clearCards() {
    closeHeaderDetails();
    warm = null;
    cancelWarmTimer();
    bodyQueue.close();
    bodyQueue = newBodyQueue();
    titleTagSignature = null;
    cancelHideCleanup();
    removedInboxMessages.clear();
    pendingSentCopies.clear();
    pendingReplies.clear();
    permanentBodies.clear();
    if (revealFrame !== null) win.cancelAnimationFrame(revealFrame);
    revealFrame = null;
    for (const cleanup of cleanups) cleanup();
    cleanups.clear();
    cards.replaceChildren();
    tagRenderers.clear();
    securityRenderers.clear();
    messageDocs.clear();
    messageCards.clear();
    titleTags.replaceChildren();
    frames.clear();
    currentHeaders = [];
    actionHeader = null;
    activeHeader = null;
    activeCard = null;
    updateActions();
  }
  function text(tag,className,value){const node=doc.createElement(tag);node.className=className;node.textContent=value;return node}
  function buildCard(header,expand,token,before=null,hydration=null,deferBody=false) {
    const permanent=!!hydration && typeof permanentSentCardsEnabled!=='undefined' && permanentSentCardsEnabled;
    const article=hydration?.card || doc.createElement('article');
    if(hydration){
      if(permanent){for(const child of [...article.children])if(child!==hydration.body && child!==hydration.viewControls && child!==hydration.attachmentControls)child.remove();}
      else article.replaceChildren();
      article.className=permanent?'gm-permanent-sent-card':'';
      hydration.header=header;if(hydration.savedButton)hydration.savedButton.disabled=true;
    }
    messageCards.set(header,article);
    const cardHeader=doc.createElement('div');cardHeader.className='card-header';
    const latest=header===actionHeader;
    const toggle=doc.createElement('button');toggle.type='button';toggle.className='toggle';toggle.setAttribute('aria-expanded','false');
    if(latest)toggle.setAttribute('aria-disabled','true');
    gmBindAttribute(toggle, 'aria-description', () => gmText("Number keys label this message. L labels the entire conversation."));
    if(latest) {article.setAttribute('data-latest','');gmBindValue(toggle, "title", () => gmText("Most recent message"))}
    let name=header.mime2DecodedAuthor || header.author || gmText("Unknown sender"),address='';
    try {const from=MailServices.headerParser.parseDecodedHeader(name)[0];name=from?.name || from?.email || name;address=from?.email || ''}catch(_){}
    const initials=name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toLocaleUpperCase();
    const preview=text('span','preview','');
    const isCurrent=()=>!closed && token===ticket;
    const updatePreview=()=>{preview.textContent=previews.get(header,isCurrent,()=>{})};
    preview.textContent=previews.get(header,isCurrent,updatePreview);
    const sender=text('span','sender',''),senderAddress=text('span','address',address),via=text('span','via','');
    via.hidden=true;senderAddress.append(via);sender.append(text('span','name',name),senderAddress,preview);
    const avatar=text('span','avatar',initials),photo=independentAvatar(address);
    if(photo) {
      const image=doc.createElement('img');image.alt='';image.setAttribute('src',photo);
      image.addEventListener('error',()=>avatar.replaceChildren(doc.createTextNode(initials)),{once:true});
      avatar.replaceChildren(image);
    }
    toggle.append(avatar,sender);
    const date=new Date((header.dateInSeconds || 0)*1000);
    const time=text('time','',conversationDateText(date,gmDateLocale()));time.dateTime=date.toISOString();time.title=date.toLocaleString(gmDateLocale());
    const meta=doc.createElement('div');meta.className='message-meta';
    const dkim=text('span','dkim-status','');dkim.setAttribute('role','status');
    let bimiTicket=0;
    async function refreshBimi(){
      const attempt=++bimiTicket;
      if(!photo)avatar.replaceChildren(doc.createTextNode(initials));
      if(photo || typeof independentBimiEnabled==='undefined' || !independentBimiEnabled || !liveDkim)return;
      let domain;try{domain=independentBimiDomain(address,liveDkim,host=>Services.eTLD.getBaseDomainFromHost(host));}catch(_){return;}
      if(!domain)return;
      try {const result=await verifyIndependentDkim(domain);
        if(!isCurrent() || attempt!==bimiTicket || !independentBimiEnabled || !result?.logo?.startsWith('data:image/svg+xml;base64,'))return;
        const image=doc.createElement('img');image.alt='';gmBindValue(image, "title", () => gmText("DNS-published BIMI logo"));image.setAttribute('src',result.logo);
        image.addEventListener('error',()=>{if(attempt===bimiTicket)avatar.replaceChildren(doc.createTextNode(initials));},{once:true});avatar.replaceChildren(image);
      }catch(_){}
    }
    if(typeof independentBimiListeners!=='undefined'){independentBimiListeners.add(refreshBimi);cleanups.add(()=>{bimiTicket++;independentBimiListeners.delete(refreshBimi);});}
    let liveDkim=null,dkimPending=typeof verifyIndependentDkim==='function',dkimUnavailable=false;
    function renderDkim(){const value=dkimPending?{label:gmText("DKIM checking…"),tone:'warning'}:dkimUnavailable?{label:gmText("DKIM unavailable"),tone:'warning',detail:gmText("DKIM Verifier integration unavailable")}:independentDkimStatus(header,liveDkim);dkim.textContent=value.label;dkim.setAttribute('data-tone',value.tone);dkim.title=[value.label,value.detail].filter(Boolean).join(' — ');dkim.hidden=shouldHideDkimStatus(dkimUnavailable,hideUnavailableDkimEnabled);}
    independentDkimListeners.add(renderDkim);cleanups.add(()=>{independentDkimListeners.delete(renderDkim);});
    securityRenderers.add(renderDkim);renderDkim();meta.append(time,dkim);
    if(header.flags&0x10000000){const mark=text('span','attachment-mark','');mark.setAttribute('role','img');mark.setAttribute('aria-label',gmText('Has attachment'));meta.append(mark);}
    const recipientDetails=doc.createElement('details');recipientDetails.className='recipient-details';
    const recipientSummary=doc.createElement('summary');recipientSummary.className='recipient-summary';
    gmBindAttribute(recipientSummary,'aria-label',()=>gmText('Show message details'));recipientSummary.setAttribute('aria-expanded','false');
    const recipientLabel=text('span','','');recipientSummary.append(recipientLabel);
    const recipientPopup=doc.createElement('dl');recipientPopup.className='recipient-popup';
    recipientDetails.append(recipientSummary,recipientPopup);
    function headerField(key,fallback=''){return browser?.contentWindow?.currentHeaderData?.[key]?.headerValue || fallback || '';}
    function renderRecipientDetails(){
      const to=headerField('to',header.mime2DecodedRecipients || header.recipients),cc=headerField('cc',header.ccList),bcc=headerField('bcc',header.bccList);
      const myEmails=new Set(Array.from(MailServices.accounts?.allIdentities || [],id=>personalMailbox(id.email)).filter(Boolean));
      const recipients=independentRecipientSummary([to,cc,bcc].filter(Boolean).join(', '),MailServices.headerParser,{isMe:email=>myEmails.has(personalMailbox(email)),meLabel:gmText('me')});
      recipientLabel.textContent=gmText('to $1',recipients || gmText('undisclosed recipients'));
      if(!recipientDetails.open)return;
      recipientPopup.replaceChildren();
      const addresses=value=>independentUniqueAddresses(value,MailServices.headerParser).map(item=>item.email && item.name!==item.email?`${item.name} <${item.email}>`:item.name).join(',\n');
      for(const [label,value] of [['From',addresses(headerField('from',header.mime2DecodedAuthor || header.author))],
        ['To',addresses(to)],['Cc',addresses(cc)],['Bcc',addresses(bcc)],['Reply-To',addresses(headerField('reply-to',header.replyTo))],
        ['Date',date.toLocaleString(gmDateLocale(),{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})],
        ['Subject',headerField('subject',header.mime2DecodedSubject || header.subject)],
        ['Mailed-by',independentEnvelopeDetails.get(header)?.mailedBy],
        ['Signed-by (header)',independentEnvelopeDetails.get(header)?.signedBy],
        ['Security',independentEnvelopeDetails.get(header)?.tls?gmText('TLS reported in delivery headers'):''],['Authentication',dkim.title || dkim.textContent]]){
        if(!value)continue;recipientPopup.append(text('dt','',gmText(label)+':'),text('dd','',value));
      }
    }
    recipientDetails.addEventListener('toggle',()=>{
      recipientSummary.setAttribute('aria-expanded',String(recipientDetails.open));
      if (recipientDetails.open) {
        if (activeHeaderDetails && activeHeaderDetails !== recipientDetails)
          activeHeaderDetails.open = false;
        activeHeaderDetails = recipientDetails;
        renderRecipientDetails();
        loadIndependentEnvelope(header).then(() => {
          if (isCurrent() && recipientDetails.open) renderRecipientDetails();
        });
      } else if (activeHeaderDetails === recipientDetails) activeHeaderDetails = null;
    });
    recipientSummary.addEventListener('click',event=>{
      event.stopPropagation();
      if(event.detail && independentSenderSelected(win.getSelection?.(),recipientLabel))event.preventDefault();
    });
    const headerActions=text('div','message-header-actions','');headerActions.setAttribute('role','group');
    gmBindAttribute(headerActions,'aria-label',()=>gmText('Message actions'));
    const headerStar=text('button','message-header-star',''),headerReply=text('button','message-header-reply',''),headerMore=text('button','message-header-more','⋮');
    for(const button of [headerStar,headerReply,headerMore]){button.type='button';button.disabled=true;headerActions.append(button);}
    headerStar.append(text('span','',''));headerReply.append(text('span','',''));
    headerMore.setAttribute('aria-haspopup','menu');gmBindAttribute(headerMore,'aria-label',()=>gmText('More actions'));gmBindValue(headerMore,'title',()=>gmText('More actions'));
    function renderHeaderStar(){
      const flagged=!!header.isFlagged;headerStar.setAttribute('aria-pressed',String(flagged));
      const label=flagged?gmText('Unstar message'):gmText('Star message');headerStar.title=label.replace(/\s+message$/i,'');headerStar.setAttribute('aria-label',label);
      const path='M12 2 14.81 8.63 22 9.24 16.54 13.97 18.18 21 12 17.27 5.82 21 7.46 13.97 2 9.24 9.19 8.63Z';
      const icon=typeof gmStarImage==='function'?gmStarImage(flagged?'yellow-star':null):`url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${path}" fill="${flagged?'black':'none'}" stroke="black" stroke-width="2"/></svg>`)}")`;
      headerStar.style.setProperty('--gm-header-star',icon);
    }
    securityRenderers.add(renderHeaderStar);renderHeaderStar();
    headerStar.addEventListener('click',event=>{event.stopPropagation();if(!isCurrent() || !ready)return;activateMessage(header);
      const native=browser?.contentDocument.getElementById('starMessageButton');
      if(native?.click)native.click();else header.folder?.markMessagesFlagged?.([header],!header.isFlagged);renderHeaderStar();
    });
    const compactReply=installDefaultReplyControl(headerReply,command=>runCommand(command,header),()=>isCurrent() && ready,'click');
    headerMore.addEventListener('click',event=>{event.stopPropagation();if(!isCurrent() || !ready)return;activateMessage(header);
      if(directBody){upgradePlain(()=>headerMore.click());return;}
      const popup=browser.contentDocument.getElementById('otherActionsPopup'),rect=headerMore.getBoundingClientRect();
      popup?.openPopupAtScreen?.((win.mozInnerScreenX || 0)+rect.left,(win.mozInnerScreenY || 0)+rect.bottom,false);
    });
    meta.append(headerActions);
    // Added after the main toggle, outside its button, so disclosure and card folding are independent.
    cleanups.add(()=>{compactReply.close();if(activeHeaderDetails===recipientDetails)closeHeaderDetails();});

    if(typeof verifyIndependentDkim==='function') {
      gmBindValue(dkim, "textContent", () => gmText("DKIM checking…"));
      Promise.resolve().then(()=>verifyIndependentDkim(header)).then(result=>{
        if(!isCurrent())return;dkimPending=false;liveDkim={...result,version:'2.1'};renderDkim();refreshBimi();
      },()=>{if(isCurrent()){dkimPending=false;dkimUnavailable=true;renderDkim();}});
    }
    cardHeader.append(toggle,meta,recipientDetails);if(permanent)article.insertBefore(cardHeader,hydration.body);else article.append(cardHeader);
    const messageTags=doc.createElement('div');messageTags.className='tags';messageTags.setAttribute('aria-label','Labels on this message');
    meta.append(messageTags);
    let messageTagSignature=null;
    const renderMessageTags=(byHeader,common)=>{
      const tags=(byHeader.get(header) || []).filter(tag=>!common.has(tag.key));
      const signature=JSON.stringify(tagSignature(tags));
      if(signature===messageTagSignature)return;
      messageTagSignature=signature;
      messageTags.replaceChildren();
      for(const tag of tags){
        const chip=text('span','tag',''),label=text('span','tag-label',tag.tag),colors=chipColors(tag.color, tag.key);
        chip.style.backgroundColor=colors.background;chip.style.color=colors.foreground;
      chip.style.setProperty('--gm-chip-bg',colors.background);chip.style.setProperty('--gm-chip-fg',colors.foreground);linkLabel(label,tag);
        if(tag.gmail && !thunderGUnifiedLabels?.canEdit(header.folder)){chip.append(label);messageTags.append(chip);continue;}
        const remove=text('button','tag-remove','×');remove.type='button';remove.setAttribute('aria-label',`Remove ${tag.tag} from this message`);
        remove.addEventListener('click',event=>{
          event.preventDefault();event.stopPropagation();if(closed || token!==ticket)return;
          try{setMessageTag(header,tag.key,false);}
          catch(_){remove.title='Could not remove label. Try again.';}
        });
        chip.append(label,remove);messageTags.append(chip);
      }
    };
    tagRenderers.add(renderMessageTags);
    const body=doc.createElement('div');body.className='body';body.hidden=true;article.append(body);
    let pendingBody=hydration?.body || null,savedView=false;
    const attachmentRegion=permanent?hydration.attachmentControls:text('div','gm-sent-attachments','');
    if(!permanent){attachmentRegion.hidden=true;article.append(attachmentRegion);}
    if(pendingBody){if(!permanent)article.append(pendingBody);body.style.position='absolute';body.style.visibility='hidden';body.style.inlineSize='100%';
      if(permanent){body.inert=true;body.style.blockSize='0';body.style.overflow='hidden';}}
    function revealSavedBody() {
      if (!pendingBody || permanent) return;
      preserveReaderPosition(host, article, () => {
        pendingBody.remove();
        pendingBody = null;
        body.style.position = '';
        body.style.visibility = '';
        body.style.inlineSize = '';
      });
    }
    let attachmentHeading=null;
    let browser=null,timeout=null,zoom=null,bodyResize=null,contentChanges=null,contentLoad=null,resizeFrame=null,ready=false,toggleQuotes=null,restoreCommands=null,focusCleanup=null,scrollCleanup=null,messageActions=null,defaultReplyControl=null,attachmentListenerCleanup=null;
    if(permanent){
      body.id='gm-saved-sent-body-'+(++savedViewSequence);
      hydration.savedButton?.setAttribute('aria-controls',body.id);
      hydration.showSaved=()=>{
        if(!isCurrent())return;
        preserveReaderPosition(host,article,()=>{
          savedView=!savedView;pendingBody.hidden=savedView;
          body.style.position=savedView?'':'absolute';body.style.visibility=savedView?'':'hidden';body.style.blockSize=savedView?'':'0';body.style.overflow=savedView?'':'hidden';body.inert=!savedView;
          hydration.savedButton.textContent=savedView?'Back to sent view':'Show saved formatting / attachments';hydration.savedButton.setAttribute('aria-expanded',String(savedView));
        });
        if(browser)zoomResizers.get(browser)?.();
      };
    }
    const quoteButton=text('button','quote-toggle','…');quoteButton.type='button';quoteButton.hidden=true;
    gmBindAttribute(quoteButton, 'aria-label', () => gmText("Show quoted text"));quoteButton.setAttribute('aria-expanded','false');
    quoteButton.addEventListener('click',()=>toggleQuotes?.());
    const error=gmBindValue(text('div', 'status', ''), 'textContent', () => gmText("Unable to display this message. Close and reopen it to retry. "));error.hidden=true;
    const fallback=gmBindValue(text('button', 'fallback', ''), 'textContent', () => permanent?gmText("Retry saved view"):gmText("Open in Thunderbird window"));fallback.type='button';
    fallback.addEventListener('click',()=>{
      if(permanent){if(isCurrent() && !browser)expandCard();return;}
      ChromeUtils.importESModule('resource:///modules/MailUtils.sys.mjs').MailUtils.openMessageInNewWindow(header);
    });error.append(fallback);
    function renderAttachments(){
      if(!attachmentRegion || !ready || !browser || !isCurrent())return;
      preserveVisibleMessage(drawAttachments);
    }
    function drawAttachments(){
      const frame=browser,native=frame.contentWindow,attachments=Array.from(native.currentAttachments || []),region=attachmentRegion;
      region.replaceChildren();region.hidden=!attachments.length;
      if(!attachmentHeading){attachmentHeading=text('div','gm-attachment-heading','');article.insertBefore(attachmentHeading,region);}
      attachmentHeading.hidden=!attachments.length;attachmentHeading.replaceChildren(text('span','',attachments.length+' '+(attachments.length===1?'attachment':'attachments')));
      const saveAll=text('button','','↓');saveAll.type='button';saveAll.title='Save all attachments';saveAll.setAttribute('aria-label','Save all attachments');
      saveAll.disabled=!attachments.some(a=>a.hasFile && a.isAllowedURL) || typeof native.HandleMultipleAttachments!=='function';
      saveAll.addEventListener('click',()=>{if(saveAll.parentNode!==attachmentHeading || !isCurrent() || !ready || browser!==frame || saveAll.disabled)return;
        const current=Array.from(native.currentAttachments || []).filter(a=>attachments.includes(a) && a.hasFile && a.isAllowedURL);
        if(current.length)native.HandleMultipleAttachments(current,'save');});attachmentHeading.append(saveAll);

      for(const attachment of attachments){
        const row=text('div','gm-sent-attachment',''),name=String(attachment.name || 'Attachment');region.append(row);
        const filename=text('span','gm-sent-attachment-name',name);filename.title=name;filename.insertBefore(nativeAttachmentIcon(doc,attachment,16),filename.firstChild || null);row.append(filename);
        const kind=attachmentPreviewKind(attachment),fileType=attachmentFileType(attachment);row.setAttribute('data-kind',kind);row.setAttribute('data-filetype',fileType.kind);filename.setAttribute('data-badge',fileType.label);
        const previewBox=text('button','gm-sent-attachment-preview',''),filetype=nativeAttachmentIcon(doc,attachment,32);filetype.className='gm-sent-attachment-filetype';previewBox.type='button';previewBox.setAttribute('aria-label','Open '+name);previewBox.append(filetype);
        const status=text('span','gm-sent-attachment-status','');status.setAttribute('role','status');
        const buttons=[];
        function available(){return row.parentNode===region && isCurrent() && ready && browser===frame && Array.from(native.currentAttachments || []).includes(attachment) && attachment.hasFile && attachment.isAllowedURL;}
        for(const [label,method] of [['Open','open'],['Save','save']]){
          const button=text('button','',label);button.type='button';button.setAttribute('aria-label',label+' '+name);buttons.push(button);
          button.disabled=!available() || typeof attachment[method]!=='function';
          button.addEventListener('click',async()=>{
            if(button.disabled || !available())return;
            for(const control of buttons)control.disabled=true;status.textContent='';
            try{await attachment[method](win.top?.browsingContext || win.browsingContext);}
            catch(_){if(isCurrent() && browser===frame)status.textContent='Could not '+label.toLowerCase()+' this attachment. Try again or use the saved view.';}
            finally{for(const control of buttons)control.disabled=!available() || typeof attachment[control===buttons[0]?'open':'save']!=='function';}
          });row.append(button);
        }
        previewBox.disabled=!available() || typeof attachment.open!=='function';previewBox.addEventListener('click',()=>buttons[0].click());
        if(!available())status.textContent='Attachment unavailable.';row.append(status,previewBox);
        if(attachments.indexOf(attachment)<12)thumbnailQueue=thumbnailQueue.then(async()=>{
          try {
            const thumbnail = await attachmentThumbnail(doc, attachment, available);
            if (thumbnail && available()) {
              const image = doc.createElement('img');
              image.alt = 'Preview of ' + name;
              image.setAttribute('src', thumbnail);
              previewBox.replaceChildren(image);
            }
          } catch (error) {
            if (available())
              previewBox.title = 'Preview unavailable: ' + String(error?.message || error);
          }
        });
      }
    }
    let directBody=null,plainProbe=0,plainReadTimer=null,plainFallbackTimer=null,afterNative=null;
    function clearPlainRead(){if(plainReadTimer!==null)win.clearTimeout(plainReadTimer);plainReadTimer=null;}
    function upgradePlain(callback){
      afterNative=callback;release();expandCard(null,true);
    }
    let directMarkup = null, nativeMarkup = null;
    function renderPlain(value){
      if(value?.kind==='html'){
        // Native sanitization first; only rebuilt semantic HTML reaches this shadow.
        let fragment;
        try{fragment=independentHtmlFragment(doc,value.body,Cc['@mozilla.org/parserutils;1'].getService(Ci.nsIParserUtils),value.rich);}
        catch(_){expandCard(finishBodyLoad,true);return;}
        directBody=text('div','direct-html-body','');
        const shadow=directBody.attachShadow({mode:'closed'}),content=text('div','gm-message-content','');content.append(fragment);
        const css=text('style','',':host{display:block;font:inherit;color:inherit;contain:layout paint;isolation:isolate;user-select:text} .gm-message-content,.gm-message-content *{user-select:text!important} .gm-message-content{max-width:100%!important;overflow-wrap:anywhere} a{color:light-dark(#1a73e8,#8ab4f8);text-decoration:underline} pre{white-space:pre-wrap;overflow-wrap:anywhere} table{border-collapse:collapse;max-width:100%} td,th{padding:0} blockquote{margin:0 0 0 2.5em;border:0;padding:0} [data-gm-quote-hidden]{display:none!important}');
        css.textContent+=messageContrastStyles('.gm-message-content','inherit','LinkText');
        shadow.append(css,content);
        const quotes=content.querySelectorAll?.('blockquote[type="cite"], .gmail_quote') || [];
        if(quotes.length){
          // Use the same conservative top-posted-history test as native viewers.
          const foldable=foldableQuotedHistory({body:content,createTreeWalker:(...args)=>doc.createTreeWalker(...args)},quotes);
          let folded=foldable;
          const renderQuotes=()=>{for(const quote of quotes){if(folded)quote.setAttribute('data-gm-quote-hidden','');else quote.removeAttribute('data-gm-quote-hidden');}
            quoteButton.setAttribute('aria-expanded',String(!folded));gmBindAttribute(quoteButton,'aria-label',()=>folded?gmText('Show quoted text'):gmText('Hide quoted text'));};
          quoteButton.hidden=false;renderQuotes();toggleQuotes=()=>{preserveVisibleMessage(()=>{folded=!folded;renderQuotes();});};
        }

        content.addEventListener('click',event=>{
          const link=event.target.closest?.('a');if(!link)return;event.preventDefault();event.stopPropagation();
          const url=independentSafeHtmlLink(link.getAttribute('href'));
          if(url && isCurrent())ChromeUtils.importESModule('resource:///modules/LinkHelper.sys.mjs').openLinkExternally(url);
        });
      }else{
      directBody=text('pre','direct-plain-body','');
      // Build text nodes and explicit HTTP(S) links; email text never becomes HTML.
      let cursor=0;
      for(const match of value.matchAll(/https?:\/\/[^\s<>"]+/g)){
        const url=match[0].replace(/[.,;!?)]*$/,'');
        directBody.append(doc.createTextNode(value.slice(cursor,match.index)));
        const link=text('a','',url);link.setAttribute('href',url);
        link.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();if(isCurrent())ChromeUtils.importESModule('resource:///modules/LinkHelper.sys.mjs').openLinkExternally(url);});
        directBody.append(link);cursor=match.index+url.length;
      }
      directBody.append(doc.createTextNode(value.slice(cursor)));
      }
      directBody.style.zoom=String(messageZoom || 1);permanentBodies.add(directBody);
      // A context-free frame descriptor keeps commands and warm-cache accounting
      // shared with native cards. Native-only commands upgrade this one card lazily.
      const descriptor={contentDocument:{getElementById:()=>null},contentWindow:{ClearPendingReadTimer:clearPlainRead,
        commandController:{isCommandEnabled:()=>true,doCommand:command=>upgradePlain(()=>runCommand(command,header))}}};
      frames.set(independentMessageKey(header),descriptor);ready=true;
      body.replaceChildren(directBody,quoteButton);
      if (value?.kind === 'html' && typeof gmWatchEmailMarkup === 'function') {
        directMarkup = gmWatchEmailMarkup(directBody, () => gmParseEmailMarkup(doc, value.body),
          isCurrent, preserveVisibleMessage);
      }
      body.removeAttribute('data-gm-loading');body.removeAttribute('aria-busy');
      for(const button of [headerStar,headerReply,headerMore])button.disabled=false;
      renderRecipientDetails();updateActions();revealSavedBody();finishBodyLoad?.();finishBodyLoad=null;
      armPlainRead();
    }
    function armPlainRead(){
      clearPlainRead();
      if(directBody && !header.isRead && Services.prefs.getBoolPref('mailnews.mark_message_read.auto',true)){
        const delay=Services.prefs.getBoolPref('mailnews.mark_message_read.delay',false)?Services.prefs.getIntPref('mailnews.mark_message_read.delay.interval',5)*1000:0;
        plainReadTimer=win.setTimeout(()=>{plainReadTimer=null;if(isCurrent() && !host.hidden && !body.hidden)header.folder?.markMessagesRead?.([header],true);},delay);
      }
    }
    let finishBodyLoad=null;
    function release(){
      directMarkup?.close();directMarkup=null;
      nativeMarkup?.close();nativeMarkup=null;
      plainProbe++;if(plainFallbackTimer!==null)win.clearTimeout(plainFallbackTimer);plainFallbackTimer=null;clearPlainRead();if(directBody){permanentBodies.delete(directBody);directBody=null;}
      for(const button of [headerStar,headerReply,headerMore])button.disabled=true;
      finishBodyLoad?.();finishBodyLoad=null;
      attachmentListenerCleanup?.();attachmentListenerCleanup=null;
      if(attachmentRegion)for(const row of attachmentRegion.children)for(const child of row.children)if(child.tagName==='BUTTON' || child.tag==='button')child.disabled=true;
      if(permanent && hydration.savedButton)hydration.savedButton.disabled=false;
      try { browser?.contentWindow?.ClearPendingReadTimer?.(); } catch (_) {}
      if(timeout!==null)win.clearTimeout(timeout);timeout=null;
      bodyResize?.disconnect();bodyResize=null;
      contentChanges?.disconnect();contentChanges=null;
      contentLoad?.();contentLoad=null;toggleQuotes=null;
      if(resizeFrame!==null)win.cancelAnimationFrame(resizeFrame);resizeFrame=null;
      defaultReplyControl?.close();defaultReplyControl=null;
      messageActions?.close();messageActions=null;
      restoreCommands?.();restoreCommands=null;focusCleanup?.();focusCleanup=null;
      scrollCleanup?.();scrollCleanup=null;
      for(const [document,message] of messageDocs)if(message===header)messageDocs.delete(document);
      frames.delete(independentMessageKey(header));updateActions();
      zoom?.close();zoom=null;
      zoomResizers.delete(browser);
      browser?.remove();browser=null;ready=false;
      body.removeAttribute('data-gm-loading');body.removeAttribute('aria-busy');
    }
    function showExpanded(){
      body.hidden = false;
      if (permanent && pendingBody) {
        pendingBody.hidden = savedView;
        if (hydration.viewControls) hydration.viewControls.hidden = false;
      }
      attachmentRegion.hidden = !attachmentRegion.children.length;
      if (attachmentHeading) attachmentHeading.hidden = attachmentRegion.hidden;
      preview.hidden = true;
      article.setAttribute('data-expanded', '');
      toggle.setAttribute('aria-expanded', 'true');
      error.hidden = true;
    }
    function expandCard(done=null,nativeOnly=false){
      bodyQueue.remove(article);finishBodyLoad=done;showExpanded();
      if(!nativeOnly && !permanent && header.messageSize>0 && header.messageSize<=262144){
        const probe=++plainProbe;body.setAttribute('data-gm-loading','');body.setAttribute('aria-busy','true');
        let settled=false;
        plainFallbackTimer=win.setTimeout(()=>{if(!settled && isCurrent() && probe===plainProbe){settled=true;expandCard(done,true);}},1500);
        loadIndependentPlainBody(header).then(value=>{
          if(settled || !isCurrent() || probe!==plainProbe)return;settled=true;win.clearTimeout(plainFallbackTimer);plainFallbackTimer=null;
          if(value===null)expandCard(done,true);else renderPlain(value);
        });return;
      }
      browser=doc.createXULElement('browser');
      const frame=browser;
      frame.setAttribute('data-gm-markup-owned', '');
      if(!permanent){body.setAttribute('data-gm-loading','');body.setAttribute('aria-busy','true');frame.style.blockSize='12em';}
      const revealBody=()=>{
        if(closed || token!==ticket || browser!==frame)return;
        body.removeAttribute('data-gm-loading');body.removeAttribute('aria-busy');
        finishBodyLoad?.();finishBodyLoad=null;
      };
      browser.addEventListener('load',event=>{
        if(closed || token!==ticket || browser!==frame || event.target!==browser.contentDocument || browser.contentDocument.documentURI!=='about:message')return;
        try {
          messageDocs.set(browser.contentDocument,header);
          const controller=browser.contentWindow.commandController;
          if(controller) {
            const originals=new Map();
            for(const [name,replacement] of [
              ['_toggleMessageTagKey',number=>toggleTagNumber(header,number)],
              ['_toggleMessageTag',(key,add)=>setMessageTag(header,key,add)],
              ['_removeAllMessageTags',()=>toggleTagNumber(header,0)]]) {
              originals.set(name,controller[name]);controller[name]=(...args)=>{
                if(typeof gmailComposerHasFocus==='function' && gmailComposerHasFocus(win))return;
                return replacement(...args);
              };
            }
            restoreCommands=()=>{for(const [name,value] of originals)controller[name]=value};
          }
          browser.docShell.allowDNSPrefetch=false;
          zoom=installMailZoom(browser.contentWindow,ChromeUtils.importESModule('resource:///modules/UIFontSize.sys.mjs').UIFontSize,zoomConversation);
          if(Array.isArray(browser.contentWindow.gMessageListeners)){
            const listeners=browser.contentWindow.gMessageListeners,listener={onStartHeaders(){},onEndHeaders(){},onEndAttachments:renderAttachments};listeners.push(listener);
            attachmentListenerCleanup=()=>{const index=listeners.indexOf(listener);if(index>=0)listeners.splice(index,1);};
          }
          independentDisplayMessage(browser.contentWindow,win,header);
        }catch(_){release();revealSavedBody();error.hidden=false}
      },true);
      browser.addEventListener('MsgLoaded',()=>{
        if(closed || token!==ticket || browser!==frame)return;
        if (!nativeMarkup && typeof gmWatchEmailMarkup === 'function') {
          nativeMarkup = gmWatchEmailMarkup(frame, () => gmLoadEmailMarkup(doc, header),
            () => isCurrent() && browser === frame, preserveVisibleMessage);
        }
        if(timeout!==null)win.clearTimeout(timeout);timeout=null;ready=true;error.hidden=true;if(permanent && hydration.savedButton)hydration.savedButton.disabled=false;
        frames.set(independentMessageKey(header), frame);
        if (afterNative) {
          const callback = afterNative;
          afterNative = null;
          win.setTimeout(() => {
            if (isCurrent() && ready) callback();
          }, 0);
        }
        for (const button of [headerStar, headerReply, headerMore]) button.disabled = false;
        renderRecipientDetails();
        updateActions();
        renderAttachments();
        // Keep visual and keyboard order aligned, retaining native star behavior.
        const star=frame.contentDocument.getElementById('starMessageButton');
        const replyControl=frame.contentDocument.getElementById('hdrReplyToSenderButton');
        if(star && replyControl && star.parentNode===replyControl.parentNode)star.parentNode.insertBefore(star,replyControl);
        messageActions?.close();messageActions=installIndependentMessageActions(frame,header,isCurrent,runCommand);
        const replyButton=frame.contentDocument.getElementById('hdrReplyToSenderButton');
        defaultReplyControl?.close();defaultReplyControl=null;
        if(replyButton)defaultReplyControl=installDefaultReplyControl(replyButton,command=>runCommand(command,header),()=>!closed && token===ticket);
        const senderHeader=frame.contentWindow.currentHeaderData?.sender?.headerValue;
        const viaDomain=independentViaDomain(address,senderHeader,MailServices.headerParser);
        via.hidden=!viaDomain;via.textContent=viaDomain?`via ${viaDomain}`:'';
        gmBindValue(via, "title", () => viaDomain?gmText("Sending agent from the message’s Sender header (not an authentication result)"):'');
        // Style only the native envelope chrome. Remote-content and encryption
        // notifications and attachments remain present and functional.
        const frameStyle=browser.contentDocument.createElement('style');
        frameStyle.textContent=`
          #attachmentView, #attachment-splitter { display:none !important; }
          /* Retain real notices, but remove the native envelope separator. */
          #mail-notification-top { border-block-end:0 !important; }
          #messageHeader { display:flex !important; flex-wrap:wrap; align-items:center;
            border:0; background:transparent; padding:0; gap:0 8px; }
          #headerSenderToolbarContainer { order:2; flex:0 0 auto; margin-inline-start:auto; }
          #expandedtoRow { order:1; flex:1 1 auto; }
          #headerSubjectSecurityContainer { order:3; }
          #messageHeader > .message-header-row { min-block-size:0; margin-block:0; padding-block:0; }
          #header-view-toolbox, #header-view-toolbar { min-block-size:24px; padding:0; margin:0; }
          #expandedBoxSpacer { display:none !important; }
          #headerSenderToolbarContainer, #header-view-toolbox,
          #expandedtoRow, #expandedccRow, #expandedbccRow, #expandedreply-toRow,
          #expandedorganizationRow, #expandedsenderRow, #expandeddateRow,
          #expandedmessage-idRow, #expandedin-reply-toRow, #expandedreferencesRow,
          #expandedcontent-baseRow, #expandeduser-agentRow { display:none !important; }
          #messageHeader, #headerSubjectSecurityContainer, #expandedButtonsBox, #buttonsBox {
            min-block-size:0 !important; margin:0 !important; padding:0 !important; border:0 !important; background:transparent !important;
          }


          #dkim_verifier_pl-messageDisplayAction-toolbarbutton { display:none !important; }
          /* The conversation already supplies sender, date, subject and actions.
             Keep security indicators and message notices. */
          #expandedfromRow, #expandedsubjectRow, #expandedtagsRow, #dateLabel, #dateLabelSubject,
          #hdrSmartReplyButton, #hdrReplyButton,
          #hdrReplyAllButton, #hdrReplyListButton, #hdrFollowupButton,
          #hdrForwardButton, #hdrArchiveButton, #hdrJunkButton, #hdrTrashButton {
            display:none !important;
          }
          #hdrReplyToSenderButton {
            display:inline-flex !important; min-inline-size:36px; min-block-size:36px;
            padding:8px !important; border:0 !important; border-radius:50% !important;
            background:transparent !important;
          }
          #hdrReplyToSenderButton > .toolbarbutton-icon {
            list-style-image:var(--gm-default-reply-icon,url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%3E%3Cpath%20d%3D%22M9%205%203%2011l6%206%20M3%2011h9a7%207%200%200%201%207%207%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linejoin%3D%22round%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E")) !important; width:20px; height:20px;
          }
          #hdrReplyToSenderButton > .toolbarbutton-text { display:none !important; }
          #hdrReplyToSenderButton:hover { background:light-dark(#20212414,#ffffff20) !important; }
          #messagepaneboxwrapper, #messagepanebox { min-block-size:0; }
          #messagepane { min-block-size:0; flex:1; }
          .message-header-view-button { border-radius:16px !important; }
          #header-view-toolbar { column-gap:0 !important; align-items:center; }
          #starMessageButton { inline-size:36px !important; block-size:36px !important; min-inline-size:36px !important; padding:8px !important; margin:0 !important; border-radius:50% !important; }
          #starMessageButton img { inline-size:20px !important; block-size:20px !important; }
#otherActionsButton {
  min-inline-size:36px !important; max-inline-size:36px !important;
  min-block-size:36px !important; padding:8px !important;
  margin-inline:0 !important; border:0 !important;
  border-radius:50% !important; background:transparent !important;
  justify-content:center !important;
}
#otherActionsButton > .toolbarbutton-text,
#otherActionsButton > .toolbarbutton-menu-dropmarker { display:none !important; }
#otherActionsButton > .toolbarbutton-icon {
  margin:0 !important; width:16px !important; height:16px !important;
}
@media (prefers-reduced-motion:no-preference) {
  #hdrReplyToSenderButton, #otherActionsButton {
    transition:background-color 150ms cubic-bezier(.2,0,0,1) !important;
  }
}
#otherActionsButton:hover { background:light-dark(#20212414,#ffffff20) !important; }

    :is(#hdrReplyToSenderButton,#otherActionsButton) { position:relative; isolation:isolate; background:transparent !important; }
    :is(#hdrReplyToSenderButton,#otherActionsButton):is(:hover,:focus-visible) { background:transparent !important; }
    :is(#hdrReplyToSenderButton,#otherActionsButton)::before {
      content:''; position:absolute; inset:0; border-radius:inherit; z-index:-1;
      pointer-events:none; background:light-dark(#20212414,#ffffff20); opacity:0; transform:scale(.65);
    }
    :is(#hdrReplyToSenderButton,#otherActionsButton):is(:hover,:focus-visible):not(:disabled):is(:hover,:focus-visible) { background:transparent !important; }
    :is(#hdrReplyToSenderButton,#otherActionsButton):is(:hover,:focus-visible):not(:disabled)::before { opacity:1; transform:scale(1); }
    @media (prefers-reduced-motion:no-preference) {
      :is(#hdrReplyToSenderButton,#otherActionsButton):is(:hover,:focus-visible) { background:transparent !important; }
    :is(#hdrReplyToSenderButton,#otherActionsButton)::before { transition:transform 180ms cubic-bezier(.2,0,0,1), opacity 120ms ease-out; }
    }
#otherActionsButton:focus-visible { outline:2px solid Highlight !important; outline-offset:2px; }

        `;
        browser.contentDocument.documentElement.append(frameStyle);
        // Size the envelope to the rendered message; the conversation owns the
        // scrollbar. Read layout only: MIME content and its security stay native.
        const pane=browser.contentDocument.getElementById('messagepane');
        if(pane && messageZoom!==null)(win.top?.ZoomManager || win.ZoomManager)?.setZoomForBrowser(pane,messageZoom);
        const content=pane?.contentDocument;
        scrollCleanup?.();
        const envelopeScroll=installIndependentScrollBridge(browser.contentDocument,host,true);
        const bodyScroll=content ? installIndependentScrollBridge(content,host) : () => {};
        const unlockViewport=content ? lockIndependentViewport(content) : () => {};
        scrollCleanup=()=>{envelopeScroll();bodyScroll();unlockViewport();};
        if(content) {
          // Only native-generated plain-text wrappers use our reading default;
          // authored HTML fonts, code blocks and security notices stay intact.
          const plainTypography=content.createElement('style');
          plainTypography.textContent='.moz-text-plain, .moz-text-plain pre, .moz-text-flowed { font:14px/1.5 Arial,sans-serif !important; }';
          content.documentElement.append(plainTypography);
          messageDocs.set(content,header);
          const activate=()=>activateMessage(header);
          content.addEventListener('pointerdown',activate,true);content.addEventListener('focusin',activate,true);
          focusCleanup=()=>{content.removeEventListener('pointerdown',activate,true);content.removeEventListener('focusin',activate,true)};
        }
        if(content?.body && win.ResizeObserver) {
          const resizeBody=()=>{
            resizeFrame=null;
            if(browser!==frame || closed || token!==ticket || body.hidden || (permanent && !savedView))return;
            const chrome=Math.max(0,frame.clientHeight-pane.clientHeight);
            const contentHeight=independentContentHeight(content);
            // Both documents scale with interface zoom. Convert only the
            // difference between message and outer reader CSS pixels.
            const outerZoom=win.browsingContext?.fullZoom || win.docShell?.contentViewer?.fullZoom || 1;
            const height=Math.ceil(contentHeight*(pane.fullZoom || 1)/outerZoom+chrome);
            preserveVisibleMessage(()=>{
              if(pendingBody && !permanent){frame.style.blockSize=height+'px';revealSavedBody();}
              else if(Math.abs(frame.clientHeight-height)>1)frame.style.blockSize=height+'px';
              revealBody();
            });
          };
          const scheduleResize=()=>{if(!host.hidden && resizeFrame===null)resizeFrame=win.requestAnimationFrame(resizeBody)};
          zoomResizers.set(frame,scheduleResize);
          // Presentation only, in the disposable native viewer. Stored MIME and
          // message text are untouched, and the user can reveal every quote.
          const quotes=content.querySelectorAll('blockquote[type="cite"], .gmail_quote');
          if(currentHeaders.length>1 && quotes.length) {
            const quoteStyle=content.createElement('style');
            quoteStyle.textContent='@media screen { :root[data-gm-fold-quotes] :is(blockquote[type="cite"], .gmail_quote, .moz-cite-prefix) { display:none !important; } }';
            content.documentElement.append(quoteStyle);
            const folded=foldableQuotedHistory(content,quotes);
            if(folded)content.documentElement.setAttribute('data-gm-fold-quotes','');
            else {quoteButton.setAttribute('aria-expanded','true');gmBindAttribute(quoteButton,'aria-label',()=>gmText('Hide quoted text'));}
            quoteButton.hidden=false;
            toggleQuotes=()=>{
              const folded=quoteButton.getAttribute('aria-expanded')!=='true';
              if(folded)content.documentElement.removeAttribute('data-gm-fold-quotes');
              else content.documentElement.setAttribute('data-gm-fold-quotes','');
              quoteButton.setAttribute('aria-expanded',String(folded));
              gmBindAttribute(quoteButton, 'aria-label', () => folded?gmText("Hide quoted text"):gmText("Show quoted text"));
              gmBindValue(quoteButton, "title", () => folded?gmText("Hide quoted text"):gmText("Show quoted text"));scheduleResize();
            };
          }
          if(hydration?.quoteExpanded && toggleQuotes && quoteButton.getAttribute('aria-expanded')!=='true')toggleQuotes();
          bodyResize?.disconnect();
          bodyResize=new win.ResizeObserver(scheduleResize);
          bodyResize.observe(content.body);bodyResize.observe(pane);
          contentChanges=new win.MutationObserver(scheduleResize);
          contentChanges.observe(content.body,{childList:true,subtree:true,characterData:true,attributes:true});
          content.addEventListener('load',scheduleResize,true);
          contentLoad=()=>content.removeEventListener('load',scheduleResize,true);
          scheduleResize();
        }else {revealSavedBody();revealBody();}
      },true);
      browser.setAttribute('src','about:message');
      body.replaceChildren(error,browser,quoteButton);
      timeout=win.setTimeout(()=>{if(!ready){release();revealSavedBody();error.hidden=false}},15000);
    }
    article.addEventListener('pointerdown',()=>activateMessage(header));
    article.addEventListener('focusin',()=>activateMessage(header));
    // Keep drag-to-copy, but prevent a second press from selecting a word.
    article.addEventListener('mousedown',event=>{
      if(event.button!==0 || event.detail<2)return;
      if(event.target===article || (cardHeader.contains(event.target) &&
          !event.target.closest?.('details, a, .tag, button:not(.toggle)')))event.preventDefault();
    });
    // The vertical padding belongs to the article, outside the header.
    article.addEventListener('click',event=>{
      if(event.target===article && !(event.detail>1))toggle.click();
    });
    cardHeader.addEventListener('click',event=>{
      // Let buttons, tags and the recipient disclosure handle their own clicks.
      if(event.target.closest?.('button, a, details, .tag, [role="button"], [role="link"]'))return;
      if(event.detail>1)return;
      toggle.click();
    });
    toggle.addEventListener('click',event=>{
      if(header===actionHeader && !body.hidden)return;
      if(event.detail>1 || (event.detail && independentSenderSelected(win.getSelection?.(),sender)))return;
      activateMessage(header);
      if(body.hidden) {
        if (browser || directBody) {
          body.hidden = false;
          if (permanent && pendingBody) {
            pendingBody.hidden = savedView;
            if (hydration.viewControls) hydration.viewControls.hidden = false;
          }
          attachmentRegion.hidden = !attachmentRegion.children.length;
          if (attachmentHeading) attachmentHeading.hidden = attachmentRegion.hidden;
          preview.hidden = true;
          article.setAttribute('data-expanded', '');
          toggle.setAttribute('aria-expanded', 'true');
          if (directBody) armPlainRead();
          zoomResizers.get(browser)?.();
        } else expandCard();
      } else {
        // Retain the loaded frame so reopening an earlier message is immediate.
        bodyQueue.remove(article);
        finishBodyLoad?.();
        finishBodyLoad = null;
        clearPlainRead();
        body.hidden = true;
        attachmentRegion.hidden = true;
        if (attachmentHeading) attachmentHeading.hidden = true;
        if (permanent && pendingBody) {
          pendingBody.hidden = true;
          if (hydration.viewControls) hydration.viewControls.hidden = true;
        }
        preview.hidden = false;
        article.removeAttribute('data-expanded');
        toggle.setAttribute('aria-expanded', 'false');
      }
    });
    cleanups.add(() => {
      bodyQueue.remove(article);
      if (permanent) {
        permanentBodies.delete(pendingBody);
        hydration.showSaved = null;
      }
      release();
    });
    if (!hydration) {
      if (before) cards.insertBefore(article, before);
      else cards.append(article);
    }
    if (expand) {
      if (deferBody) {
        showExpanded();
        body.setAttribute('data-gm-loading', '');
        body.setAttribute('aria-busy', 'true');
        bodyQueue.add(article, (done) => {
          if (!closed && token === ticket && !body.hidden) expandCard(done);
          else done();
        });
      } else expandCard();
    }
    renderRecipientDetails();
    return article;
  }
  function render(headers,anchor,token,focusMessage=false){
    const pending=[...pendingReplies],savedCopies=[...pendingSentCopies];
    clearCards();currentHeaders=headers;refreshSnooze();
    actionHeader=headers.at(-1) || anchor;
    const selected=(focusMessage && headers.find(header=>independentMessageKey(header)===independentMessageKey(anchor))) || headers.find(header=>header.isRead===false) || actionHeader;
    let selectedCard;
    for(const header of headers) {
      const card=buildCard(header,header===selected || header===actionHeader || header.isRead===false,token,null,null,true);
      if(header===selected)selectedCard=card;
    }
    if((typeof compactConversationsEnabled==='undefined' || compactConversationsEnabled) && headers.length>=6 && !historyExpanded){
      const hidden=headers.slice(1,-2).filter(header=>header!==selected && header.isRead!==false).map(header=>messageCards.get(header)).filter(Boolean);
      if(hidden.length){
        const gap=text('div','history-gap',''),expand=text('button','history-expand',String(hidden.length));
        expand.type='button';expand.setAttribute('aria-label',`Show ${hidden.length} earlier messages`);expand.title=`Show ${hidden.length} earlier messages`;
        expand.setAttribute('aria-expanded','false');
        for(const card of hidden)card.hidden=true;
        gap.append(expand);cards.insertBefore(gap,hidden[0]);
        expand.addEventListener('click',()=>{
          if(closed || token!==ticket)return;
          historyExpanded=true;
          const scroll=host.scrollTop;
          for(const card of hidden)card.hidden=false;
          expand.setAttribute('aria-expanded','true');gap.remove();host.scrollTop=scroll;
          hidden[0].querySelector?.('.toggle')?.focus();
        });
      }
    }
    bodyQueue.prioritize(selectedCard);
    activateMessage(selected);
    for(const [id,entry] of pending){cards.append(entry.card);pendingReplies.set(id,entry);if(typeof permanentSentCardsEnabled!=='undefined' && permanentSentCardsEnabled)permanentBodies.add(entry.body);}
    for(const [id,header] of savedCopies)pendingSentCopies.set(id,header);
    updateActions();refreshTags();reconcilePendingReplies();
    revealFrame=win.requestAnimationFrame(()=>{
      revealFrame=null;
      if(!closed && token===ticket)selectedCard?.scrollIntoView({block:'nearest',inline:'nearest'});
    });
  }
  function enrichConversation(headers,anchor,token,focusMessage) {
    const existing=new Map(currentHeaders.map(header=>[independentMessageKey(header),header]));
    const incoming=new Set(headers.map(independentMessageKey));
    if(!currentHeaders.every(header=>incoming.has(independentMessageKey(header)))){
      render(headers,anchor,token,focusMessage);
      return;
    }
    preserveVisibleMessage(()=>{
    // Keep the headers captured by existing viewers and their event handlers.
    currentHeaders=headers.map(header=>existing.get(independentMessageKey(header)) || header);
    const previous=messageCards.get(actionHeader);
    previous?.removeAttribute('data-latest');
    const previousToggle=previous?.children[0]?.children[0];
    previousToggle?.removeAttribute('aria-disabled');
    if(previousToggle)previousToggle.title='';
    actionHeader=currentHeaders.at(-1) || anchor;
    const selected=(focusMessage && currentHeaders.find(header=>
      independentMessageKey(header)===independentMessageKey(anchor))) || currentHeaders.find(header=>header.isRead===false) || actionHeader;
    for(let index=currentHeaders.length-1;index>=0;index--){
      const header=currentHeaders[index];
      let card=messageCards.get(header);
      if(!card)card=buildCard(header,header===selected || header===actionHeader || header.isRead===false,
        token,messageCards.get(currentHeaders[index+1]),null,true);
      if(header===actionHeader){
        card.setAttribute('data-latest','');
        const toggle=card.children[0]?.children[0];
        toggle?.setAttribute('aria-disabled','true');
        if(card!==previous && card.getAttribute('data-expanded')===null)toggle?.click();
      }
    }
    bodyQueue.prioritize(messageCards.get(selected));
    updateActions();
    refreshTags();
    reconcilePendingReplies();
    });
  }
  function setMessageTag(header,key,add) {
    if(closed || !currentHeaders.includes(header))return;
    activateMessage(header);
    applyMessageLabels([header],key,add,win,refreshTags);
    if(!add && header.label && key===`$label${header.label}`)header.label=0;
    refreshTags();
  }
  function toggleTagNumber(header,number) {
    if(!header || !currentHeaders.includes(header))return;
    activateMessage(header);
    const tags=MailServices.tags.getAllTags();
    if(number===0) {
      for(const tag of tags)if(assignedTags(header,[tag]).length)setMessageTag(header,tag.key,false);
      return;
    }
    const tag=tags[number-1];if(!tag)return;
    const keys=(header.getStringProperty('keywords') || '').split(/\s+/);
    setMessageTag(header,tag.key,!(keys.includes(tag.key) || tag.key===`$label${header.label}` ||
      (typeof hasGmailLabel==='function' && hasGmailLabel(header,tag))));
  }
  return {
    zoom: zoomConversation,
    handleTagKey(event) {
      const number = independentTagKey(event);
      if (number === null || host.hidden || closed) return false;
      const header =
        messageDocs.get(event.currentTarget) ||
        messageDocs.get(event.target?.ownerDocument) ||
        activeHeader;
      event.preventDefault();
      event.stopImmediatePropagation();
      try {
        toggleTagNumber(header, number);
      } catch (_) {
        status.hidden = false;
        gmBindValue(status, 'textContent', () =>
          gmText('Could not update the label on this message. Try again.')
        );
      }
      return true;
    },
    async open(header, options = {}) {
      const metrics=conversationDiagnostics;
      const start=metrics && Date.now();
      function recordStage(complete){
        if(!metrics || metrics!==conversationDiagnostics)return;
        const elapsed=Math.max(0,Date.now()-start);
        if(complete)metrics.completeMs=elapsed;
        else {metrics.initialMs=elapsed;metrics.completeMs=0;}
      }
      const { focusMessage = false } = options || {},
        draft = options?.folder ? options : options?.draft || null;
      if (closed) return;
      const view = win.gDBView;
      let neighbors = [];
      if (view?.findIndexOfMsgHdr && !draft) {
        const index = view.findIndexOfMsgHdr(header, false);
        neighbors = consecutiveConversationRows(view, header, index, MailServices.headerParser);
      }
      const row = independentRowMessages(win, [header, ...neighbors]);
      const runSignature = JSON.stringify(neighbors.map(independentMessageKey));
      if (warm) {
        const reuse =
          warm.runSignature === runSignature &&
          !draft &&
          warm.key === independentMessageKey(header) &&
          warm.focus === focusMessage &&
          warm.folder === win.gFolder?.URI &&
          warm.expires > Date.now() &&
          warm.signature === warmSignature() &&
          validCachedConversation(header,currentHeaders,warm.identities,row);
        const scroll = warm.scroll;
        if (reuse) {
          if (typeof inlineComposeControllers !== 'undefined') {
            const composer = inlineComposeControllers.get(win);
            if (composer?.park) composer.park();
            else composer?.float();
          }
          warm = null;
          cancelWarmTimer();
          cancelHideCleanup();
          host.hidden = false;
          layout.classList.add('gm-independent-open');
          host.scrollTop = scroll;
          refreshTags();
          updateActions();
          notifyLabelScope();
          for (const resize of zoomResizers.values()) resize();
          recordStage(false);
          recordStage(true);
          return;
        }
        dropWarm();
      }
      openedRun = runSignature;
      openedKey = independentMessageKey(header);
      openedFocus = focusMessage;
      if (typeof inlineComposeControllers !== 'undefined') {
        const composer = inlineComposeControllers.get(win);
        if (composer?.park) composer.park();
        else composer?.float();
      }
      const token = ++ticket;
      stopProgress?.();stopProgress=null;
      query?.cancel();
      finishOpening?.();
      finishOpening = typeof beginMessageOpening === 'function' ? beginMessageOpening(win) : null;
      historyExpanded = false;
      resolving = true;
      host.hidden = false;
      layout.classList.add('gm-independent-open');
      host.scrollTop = 0;
      gmBindValue(title, 'textContent', () => header.mime2DecodedSubject || gmText('(No subject)'));
      title.append(titleTags);
      status.hidden = false;
      gmBindValue(status, 'textContent', () => gmText('Loading conversation…'));
      query = lookups.get(header);
      // Cached membership avoids first rendering an incomplete folder-only list.
      const initial = [
        ...(query.cached?.messages || []),
        ...row,
        ...[header, ...neighbors].flatMap(independentFolderThread)
      ];
      render(
        independentMessages(initial, header, row).filter(
          (message) => !draft || message.folder?.URI !== draft.folder?.URI
        ),
        header,
        token,
        focusMessage
      );
      recordStage(false);
      stopProgress=query.subscribe?.(partial=>{
        if(closed || token!==ticket || !resolving)return;
        const headers=independentMessages([...currentHeaders,...partial.messages],header,currentHeaders)
          .filter(message=>!draft || message.folder?.URI!==draft.folder?.URI);
        // Only add cards. Existing viewers, selections and scroll anchors survive.
        if(headers.length<=currentHeaders.length)return;
        const incoming=new Set(headers.map(independentMessageKey));
        if(currentHeaders.every(h=>incoming.has(independentMessageKey(h))))
          enrichConversation(headers,header,token,focusMessage);
      });
      const result = await query.promise;
      if (closed || token !== ticket) return;
      stopProgress?.();stopProgress=null;
      resolving = false;
      // A Sent notification can arrive while the initial index query is still
      // running. Keep that confirmed message when the older query finishes.
      result.messages = independentMessages([...result.messages, ...currentHeaders], header, currentHeaders).filter(
        (message) => !draft || message.folder?.URI !== draft.folder?.URI
      );
      const same =
        currentHeaders.length === result.messages.length &&
        currentHeaders.every(
          (message, index) =>
            independentMessageKey(message) === independentMessageKey(result.messages[index])
        );
      if (!same) enrichConversation(result.messages, header, token, focusMessage);
      else updateActions();
      recordStage(true);
      status.textContent = '';
      status.hidden = true;
      gmBindValue(status, 'title', () =>
        result.indexed
          ? ''
          : gmText('Conversation assembled from this folder and locally available sent messages')
      );
      notifyLabelScope();
      if (draft && typeof resumeInlineDraft === 'function') {
        const labelHeaders = currentHeaders.slice();
        await resumeInlineDraft(win, draft, {
          container: conversation,
          scrollHost: host,
          isCurrent: () => !closed && token === ticket && !host.hidden,
          labelMessages: () => (token === ticket ? currentHeaders : labelHeaders),
          onSendState: (state) => sendFeedback(state, token)
        }).catch((error) => {
          if (!closed && token === ticket) {
            status.hidden = false;
            status.textContent = error.message || 'Could not resume the saved draft.';
          }
        });
      }
    },
    hide(immediate = true) {
      closeHeaderDetails();
      for (const frame of frames.values())
        frame.contentDocument?.getElementById('otherActionsPopup')?.hidePopup?.();
      if (!immediate && host.hidden && warm) return;
      if (typeof inlineComposeControllers !== 'undefined') {
        // Gmail saves and closes an inline reply when leaving its conversation;
        // only standalone (already floating) composers stay open.
        const composer = inlineComposeControllers.get(win);
        if (composer?.leaveConversation) composer.leaveConversation();
        else composer?.float();
      }
      finishOpening?.();
      finishOpening = null;
      const keep = !immediate && !host.hidden && canKeepWarm();
      if (!keep) ++ticket;
      stopProgress?.();stopProgress=null;
      query?.cancel();
      query = null;
      resolving = false;
      stopConversationReadTimers(frames);
      host.hidden = true;
      layout.classList.remove('gm-independent-open');
      cancelHideCleanup();
      if (immediate) {
        clearCards();
        return;
      }
      if (keep) {
        warm = {
          runSignature: openedRun,
          key: openedKey,
          focus: openedFocus,
          folder: win.gFolder?.URI,
          signature: warmSignature(),
          identities: currentHeaders.map(cachedMessageIdentity),
          scroll: host.scrollTop,
          expires: Date.now() + 8000
        };
        const retained = warm;
        warmTimer = win.setTimeout(() => {
          if (warm === retained) dropWarm();
        }, 8000);
        return;
      }
      // Paint the inbox before unloading potentially many native message viewers.
      hideCleanupFrame = win.requestAnimationFrame(() => {
        hideCleanupFrame = null;
        hideCleanupTimer = win.setTimeout(() => {
          hideCleanupTimer = null;
          if (host.hidden && !closed) clearCards();
        }, 0);
      });
    },
    close() {
      this.hide(true);
      bodyQueue.close();
      closed = true;
      win.removeEventListener?.('folderURIChanged', dropWarm);
      try {
        Services.obs?.removeObserver(pressureObserver, 'memory-pressure');
      } catch (_) {}
      stopSnooze?.();
      contextMenu.close();
      lookups.close();
      sentCache.close();
      previews.close();
      win.removeEventListener?.('focus', refreshTags);
      MailServices.mfn?.removeListener(tagListener);
      stopLanguageRefresh();
      footerObserver?.disconnect();
      host.remove();
      layoutStyle.remove();
    },
    refresh: refreshTags,
    navigateMessage(direction) {
      if (resolving || !currentHeaders.length) return;
      const index = currentHeaders.indexOf(activeHeader || actionHeader),
        target = currentHeaders[index + direction];
      if (!target) return;
      const card = messageCards.get(target),
        toggle = card?.querySelector('.toggle');
      if (card) card.hidden = false;
      if (toggle?.getAttribute('aria-expanded') !== 'true') toggle?.click();
      activateMessage(target);
      toggle?.focus();
      card?.scrollIntoView({ block: 'nearest' });
    },
    expandAll(expand) {
      if (resolving || currentHeaders.length < 2) return;
      historyExpanded = true;
      cards.querySelector?.('.history-gap')?.remove();
      for (const [header,card] of messageCards) {
        card.hidden = false;
        if (header===actionHeader) continue;
        const toggle = card.querySelector('.toggle');
        if ((toggle?.getAttribute('aria-expanded') === 'true') !== expand) toggle?.click();
      }
    },
    compose(command, separate = false) {
      const target = activeHeader || actionHeader;
      if (!target || resolving) return;
      if (separate) {
        const controller = frames.get(independentMessageKey(target))?.contentWindow?.commandController;
        if (controller?.isCommandEnabled(command)) controller.doCommand(command);
      } else runCommand(command, target);
    },
    print() {
      runCommand('cmd_print');
    },
    isResolving(){return resolving;},
    getActiveMessage() {
      return host.hidden ? null : activeHeader;
    },
    getMessages() {
      return resolving || host.hidden ? [] : currentHeaders.slice();
    }
  };
}

// Resolve only visible list rows. Bound lookups and cached counts independently
// of mailbox size; reuse the reader's Sent metadata index and grouping rules.
function createConversationCountCache(resolve,changed,now=()=>Date.now(),limit=500,ttl=Infinity,background=null){
  const entries=new Map(),queue=[];let running=0,generation=0,closed=false,wake=null;
  const key=header=>header.messageId || JSON.stringify([header.folder?.URI,header.messageKey]);
  // An alternate-address reply does not share a reference ID with the
  // existing row. Refresh its count when the other address arrives.
  function aliasKey(h){
    const address=String(h.author || h.mime2DecodedAuthor || '').match(/(?:^|<)([\p{L}]+\.[\p{L}]+@[^>\s]+)>?$/u)?.[1];
    if(!address)return null;
    return JSON.stringify([h.folder?.URI,replyMailboxBucket(address.toLowerCase()),replySubject(h)]);
  }
  function discard(id,entry){entry.stale=true;entries.delete(id);entry.cancel?.()}
  function pump(){
    if(closed)return;
    if(background?.paused()){
      if(wake===null)wake=background.later(()=>{wake=null;pump();});
      return;
    }
    while(!closed && running<2 && queue.length){
      const entry=queue.shift();if(entry.stale || entry.generation!==generation)continue;
      running++;entry.active=true;
      let job;
      try{job=resolve(entry.header,entry.fresh);entry.cancel=()=>job.cancel?.()}
      catch(_){job={promise:Promise.reject(_)}}
      Promise.resolve(job.promise).then(result=>{
        if(closed || entry.stale || entry.generation!==generation)return;
        const messages=independentMessages(result.messages || [],entry.header);
        entry.count=messages.length;entry.messages=messages;
        entry.ids=new Set(messages.flatMap(independentReferenceIds));
        entry.folders=new Set(messages.map(message=>message.folder?.URI));
        entry.expires=now()+ttl;
      },()=>{if(!entry.stale && entry.generation===generation)entry.expires=now()+60000}).finally(()=>{
        running--;entry.active=false;entry.cancel=null;entry.pending=false;
        if(!closed && !entry.stale && entry.generation===generation)changed(entry.header);
        pump();
      });
    }
  }
  return {
    // size: messages in the native thread now, when known. Not every change is
    // notified (copies into IMAP folders, for example), so a thread whose size
    // changed since it was requested is looked up again.
    get(header,size=null){
      if(closed || !header?.folder)return undefined;
      const id=key(header),folder=header.folder.URI;let entry=entries.get(id),fresh=false;
      if(entry && size!==null){
        const known=entry.sizes.get(folder);
        if(known!==undefined && known!==size){discard(id,entry);entry=null;fresh=true;}
        else entry.sizes.set(folder,size);
      }
      if(!entry || (!entry.pending && entry.expires<=now())){
        if(!entry){
          // Evict settled entries first; never retain an unbounded scroll queue.
          if(entries.size>=limit){
            const victim=[...entries].find(([,item])=>!item.pending);
            if(victim)discard(...victim);else return undefined;
          }
          entry={header,alias:aliasKey(header),count:undefined,ids:new Set(independentReferenceIds(header)),folders:new Set([folder]),
            fresh,sizes:new Map(size===null?[]:[[folder,size]])};entries.set(id,entry);
        }
        entry.pending=true;entry.generation=generation;queue.push(entry);pump();
      }
      return entry.count;
    },
    // The resolved conversation, including your own replies from Sent. Read
    // state is taken from these headers when a row is drawn, so it stays live.
    messages(header){
      if(closed || !header?.folder)return undefined;
      const entry=entries.get(key(header));
      return entry && entry.count!==undefined?entry.messages:undefined;
    },
    invalidateMessages(headers){
      if(!headers){this.invalidate();return}
      const changed=Array.from(headers),ids=new Set(changed.flatMap(independentReferenceIds));
      const physical=new Set(changed.map(key)),affected=[];
      const aliases=new Set(changed.map(aliasKey).filter(Boolean));
      for(const [id,entry] of entries)if(physical.has(id) || aliases.has(entry.alias) || [...entry.ids].some(value=>ids.has(value))){affected.push(entry.header);discard(id,entry);}
      return affected;
    },
    invalidateFolder(folder){
      if(!folder?.URI){this.invalidate();return}
      const affected=[];for(const [id,entry] of entries)if(entry.folders.has(folder.URI)){affected.push(entry.header);discard(id,entry);}
      return affected;
    },
    invalidate(){generation++;queue.length=0;for(const [id,entry] of entries)discard(id,entry)},
    close(){closed=true;if(wake!==null)background.cancel(wake);wake=null;this.invalidate()},
  };
}
function installConversationCounts(win,mail=globalThis.MailServices,interfaces=typeof Ci==='undefined'?null:Ci){
  const parser=mail?.headerParser;
  let myAddresses=null,myAddressesAt=0;
  function isMe(email){
    if(!myAddresses || Date.now()-myAddressesAt>60000){
      myAddresses=new Set();myAddressesAt=Date.now();
      try{for(const identity of mail?.accounts?.allIdentities || [])if(identity?.email)myAddresses.add(personalMailbox(identity.email));}catch(_){}
    }
    return myAddresses.has(personalMailbox(email));
  }
  const draftsFlag=interfaces?.nsMsgFolderFlags?.Drafts ?? 0x0400;
  const participantOptions={parser,isMe,addressCache:new Map(),get meLabel(){return gmText("me");},
    isDraft:message=>!!message?.folder?.isSpecialFolder?.(draftsFlag,true),get draftLabel(){return gmText("Draft");}};
  // Collapsed conversation rows only: an open thread lists each message itself.
  function conversationRow(view,row){
    return !(row.dataset.properties || '').split(' ').includes('dummy') &&
      !(view?.getLevel?.(row.index)>0) &&
      !(view?.isContainer?.(row.index) && view.isContainerOpen(row.index));
  }
  if(!mail?.accounts || !interfaces)return {render(row){
    const view=win.gDBView;
    if(conversationRow(view,row))renderConversationParticipants(win,row,nativeThreadMessages(view,row.index),participantOptions);
    else clearConversationParticipants(row);
    renderThreadCount(win,row);
  },close(){}};
  let gloda=null,closed=false,frame=null,invalidation=null;
  const dirtyHeaders=new Set(),dirtyIds=new Set();
  const rowUpdates=typeof registerInboxRowUpdates==='function'?registerInboxRowUpdates(win,render,()=>{dirtyHeaders.clear();dirtyIds.clear();}):null;
  const dirtyRow=row=>{try{const header=win.gDBView?.getMsgHdrAt(row.index);return !!header && (dirtyHeaders.has(independentMessageKey(header)) || (!!header.messageId && dirtyIds.has(header.messageId)));}catch(_){return false;}};
  try{if(Services.prefs.getBoolPref('mailnews.database.global.indexer.enabled',true))
    gloda=ChromeUtils.importESModule('resource:///modules/gloda/GlodaPublic.sys.mjs').Gloda}catch(_){}
  const sentCache=createSentCandidateCache(win,Date.now,10000,30000,true);
  const lookups=acquireConversationLookups(win,mail,interfaces);
  const cache=createConversationCountCache((header,fresh)=>lookups.get(header,{fresh}),schedule,Date.now,500,Infinity,{paused:()=>typeof metadataOpeningPaused==='function' && metadataOpeningPaused(win),later:fn=>win.setTimeout(fn,50),cancel:id=>win.clearTimeout(id)});
  // Complete each lookup once, not every time its row is drawn.
  const wholeRows=new WeakMap();
  function render(row){
    let count,messages=null;
    row._gmResolvedConversation=null;
    try{
      const view=win.gDBView;
      if(conversationRow(view,row)){
        const header=view?.getMsgHdrAt(row.index);
        let size=null;try{size=view.getThreadContainingIndex?.(row.index)?.numChildren ?? null;}catch(_){}
        count=cache.get(header,size);
        // Until the whole conversation resolves, show the native thread's people.
        const found=cache.messages(header);
        let resolved=found?wholeRows.get(found):null;
        if(!resolved){
          const native=nativeThreadMessages(view,row.index);
          if(found){
            resolved=native.length>1?independentMessages([...found,...native],header,native):found;
            wholeRows.set(found,resolved);
          }else messages=native;
        }
        if(resolved){messages=resolved;count=resolved.length;}
        row._gmResolvedConversation=resolved || null;
        if(row._gmResolvedConversation)win.document.getElementById?.('threadTree')?.dispatchEvent(new win.CustomEvent('gm-conversation-resolved'));
      }
    }catch(_){/* Row may have been recycled while the folder changed. */}
    try{
      if(messages)renderConversationParticipants(win,row,messages,participantOptions);
      else clearConversationParticipants(row);
    }catch(_){clearConversationParticipants(row);}
    renderThreadCount(win,row,count);
  }
  function schedule(header){
    if(closed)return;
    if(rowUpdates){
      if(header){dirtyHeaders.add(independentMessageKey(header));if(header.messageId)dirtyIds.add(header.messageId);rowUpdates.where(dirtyRow);}
      else rowUpdates.all();
      return;
    }
    if(frame!==null)return;
    frame=win.requestAnimationFrame(()=>{
      frame=null;if(closed)return;
      for(const row of win.document.querySelectorAll('#threadTree tr.table-layout, #threadTree tr.card-layout'))render(row);
    });
  }
  const changedMessages=new Set(),changedFolders=new Set(),deletedFolders=new Set();let unknown=false;
  function invalidate(headers,folders=[],deletedFolder=null){
    if(closed)return;
    if(!headers)unknown=true;else for(const header of headers)changedMessages.add(header);
    for(const folder of folders)changedFolders.add(folder);
    if(deletedFolder)deletedFolders.add(deletedFolder);
    if(invalidation!==null)return;
    invalidation=win.setTimeout(()=>{
      invalidation=null;if(closed)return;
      const messages=[...changedMessages],folders=[...changedFolders],deleted=[...deletedFolders],all=unknown;
      // Start clean first: a header that can no longer be read must not make
      // every later update fail.
      changedMessages.clear();changedFolders.clear();deletedFolders.clear();unknown=false;
      try{
        sentCache.invalidateFolders(all?null:folders);
        let affected=null;
        if(all)cache.invalidate();else affected=cache.invalidateMessages(messages);
        for(const folder of deleted){const entries=cache.invalidateFolder(folder);if(!entries)affected=null;else if(affected)affected.push(...entries);}
        if(affected){for(const header of [...affected,...messages])schedule(header);}else schedule();
      }catch(_){cache.invalidate();schedule();}
    },200);
  }
  const listener={
    msgAdded:header=>invalidate(header?[header]:null,[header?.folder]),
    msgsDeleted:headers=>{const items=headers?Array.from(headers):null;invalidate(items,items?.map(header=>header.folder))},
    msgsMoveCopyCompleted:(_move,headers,destination,destinationHeaders)=>{
      const items=headers?Array.from(headers):null;
      invalidate(items?[...items,...Array.from(destinationHeaders || [])]:null,[...(items?.map(header=>header.folder) || []),destination]);
    },
    msgKeyChanged:(_oldKey,header)=>invalidate(header?[header]:null,[header?.folder]),
    folderDeleted:folder=>invalidate([], [folder],folder),
  };
  let flags=0;
  for(const name of Object.keys(listener))flags|=interfaces.nsIMsgFolderNotificationService[name] || 0;
  mail.mfn?.addListener(listener,flags);
  return {render,prepare(header){return lookups.get(header).promise;},close(){
    closed=true;rowUpdates?.close();dirtyHeaders.clear();dirtyIds.clear();mail.mfn?.removeListener(listener);
    if(frame!==null)win.cancelAnimationFrame(frame);
    if(invalidation!==null)win.clearTimeout(invalidation);
    cache.close();lookups.close();sentCache.close();
    for(const node of win.document.querySelectorAll('.gm-thread-count, .gm-participants'))node.remove();
    for(const node of win.document.querySelectorAll('.gm-native-thread-sender'))node.replaceWith(...node.childNodes);
  }};
}
