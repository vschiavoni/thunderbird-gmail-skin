// Label colors shared with Gmail. IMAP has none, so this uses Gmail's REST API
// with the Google sign-in Thunderbird already has for the account. Only label
// names and colors are exchanged, only with gmail.googleapis.com, and only while
// the user keeps the option on.
var thunderGLabelColorSync=null;
const GMAIL_LABEL_COLORS_PREF='extensions.thunderg.gmailLabelColors';
// Gmail refuses any other value, for text and background alike.
const GMAIL_COLORS=('000000 434343 666666 999999 cccccc efefef f3f3f3 ffffff fb4c2f ffad47 fad165 16a766 43d692 4a86e8 a479e2 f691b3 '+
  'f6c5be ffe6c7 fef1d1 b9e4d0 c6f3de c9daf8 e4d7f5 fcdee8 efa093 ffd6a2 fce8b3 89d3b2 a0eac9 a4c2f4 d0bcf1 fbc8d9 e66550 ffbc6b fcda83 '+
  '44b984 68dfa9 6d9eeb b694e8 f7a7c0 cc3a21 eaa041 f2c960 149e60 3dc789 3c78d8 8e63ce e07798 ac2b16 cf8933 d5ae49 0b804b 2a9c68 285bac '+
  '653e9b b65775 822111 a46a21 aa8831 076239 1a764d 1c4587 41236d 83334c 464646 e7e7e7 0d3472 b6cff5 0d3b44 98d7e4 3d188e e3d7ff 711a36 '+
  'fbd3e0 8a1c0a f2b2a8 7a2e0b ffc8af 7a4706 ffdeb5 594c05 fbe983 684e07 fdedc1 0b4f30 b3efd3 04502e a2dcc1 c2c2c2 4986e7 2da2bb b99aff '+
  '994a64 f691b2 ff7537 ffad46 662e37 ebdbde cca6ac 094228 42d692 16a765').split(' ').map(color=>'#'+color);
// Oklab, where equal distances look equally different.
function perceivedColor(hex){
  const [r,g,b]=[1,3,5].map(at=>{const value=parseInt(hex.slice(at,at+2),16)/255;return value<=.04045?value/12.92:((value+.055)/1.055)**2.4;});
  const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b),m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b),s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
  return [.2104542553*l+.793617785*m-.0040720468*s,1.9779984951*l-2.428592205*m+.4505937099*s,.0259040371*l+.7827717662*m-.8086757660*s];
}
function nearestGmailColor(hex){
  const color=normalizeLabelHex(hex || '');if(!color)return '';
  if(GMAIL_COLORS.includes(color))return color;
  const wanted=perceivedColor(color),distance=value=>perceivedColor(value).reduce((sum,part,index)=>sum+(part-wanted[index])**2,0);
  return GMAIL_COLORS.reduce((best,value)=>distance(value)<distance(best)?value:best);
}
// Colors of the labels that no tag stands for: chosen here ("own") or read from Gmail.
function gmailLabelColors(prefs=globalThis.Services?.prefs){
  try{const value=JSON.parse(prefs.getStringPref(GMAIL_LABEL_COLORS_PREF,'{}'));return value && typeof value==='object' && !Array.isArray(value)?value:{};}catch(_){return {};}
}
// Asked for every row drawn, so the list is parsed only when it changes.
var gmailLabelColorCache={text:'',colors:{}};
function gmailLabelColor(key,prefs=globalThis.Services?.prefs){
  let text='{}';try{text=prefs.getStringPref(GMAIL_LABEL_COLORS_PREF,'{}');}catch(_){}
  if(gmailLabelColorCache.text!==text)gmailLabelColorCache={text,colors:gmailLabelColors(prefs)};
  return normalizeLabelHex(gmailLabelColorCache.colors[key]?.color || '');
}
function setGmailLabelColor(key,color,own=true,prefs=globalThis.Services?.prefs){
  const colors=gmailLabelColors(prefs);
  if(color)colors[key]={color:color.toLowerCase(),own};else delete colors[key];
  prefs.setStringPref(GMAIL_LABEL_COLORS_PREF,JSON.stringify(colors));
}

function createGmailColorSync(service,{tags=MailServices.tags,prefs=Services.prefs,token=gmailLoginToken,request=gmailLabelRequest,
  clock={setTimeout,clearTimeout},delay=1500,every=15*60000}={}){
  // The colors seen at the last sync, by Gmail's label id: [here, in Gmail, label].
  // They tell which side changed since, so the latest choice wins.
  const syncedPref=GMAIL_LABEL_COLORS_PREF+'.synced',running=new Map();
  let closed=false,timer=null,edits=0,pass=null;
  // When each account was last synced, by server key.
  const states=new Map();
  const read=()=>{try{return JSON.parse(prefs.getStringPref(syncedPref,'{}')) || {};}catch(_){return {};}};
  function pairedText(color,key){const pair=prefs.getStringPref(LABEL_TEXT_PREF+key,'').toLowerCase();return color && /^(?:#[a-f0-9]{6}){2}$/.test(pair) && pair.startsWith(color)?pair.slice(7):'';}
  function setPairedText(color,text,key){
    if(color && normalizeLabelHex(text || ''))prefs.setStringPref(LABEL_TEXT_PREF+key,(color+text).toLowerCase());
    else if(prefs.getStringPref(LABEL_TEXT_PREF+key,''))prefs.clearUserPref(LABEL_TEXT_PREF+key);
  }
  // Kept between sessions: names are shown from the start, before Gmail answers.
  const namesPref='extensions.thunderg.gmailLabelNames';
  const names=()=>{try{return JSON.parse(prefs.getStringPref(namesPref,'{}')) || {};}catch(_){return {};}};
  function publish(server,labels){
    prefs.setStringPref(namesPref,JSON.stringify({...names(),[server.key]:labels.map(({id,name})=>[id,name])}));
    service.setOnline(server,labels);
  }
  const update=(server,change)=>publish(server,service.online(server).map(item=>({...item})).flatMap(change));
  async function readMembers(server,login,id){
    let members,page='',seen;
    do{
      // Start again if a label changed meanwhile.
      if(!page || seen!==edits){seen=edits;members=new Set();page='';}
      const part=await request(login,`messages?labelIds=${id}&maxResults=500&fields=nextPageToken,messages/id${page && '&pageToken='+page}`);
      for(const message of part.messages || [])members.add(message.id);
      page=encodeURIComponent(part.nextPageToken || '');
    }while((page || seen!==edits) && !closed);
    if(!closed)service.setOnline(server,service.online(server).map(item=>item.id===id?{...item,members,synced:0}:item));
  }
  // A label made or removed meanwhile would be missing from this list: ask again.
  async function listLabels(login){
    let listed,seen;do{seen=edits;listed=await request(login,'labels');}while(seen!==edits && !closed);
    return (listed.labels || []).filter(label=>label.type==='user' && typeof label.name==='string' && !service.system?.(label.name));
  }
  function publishNames(server,labels){
    const before=new Map(service.online(server).map(item=>[item.id,item]));
    publish(server,labels.map(({id,name})=>({id,name,members:before.get(id)?.members || null,synced:before.get(id)?.synced || 0})));
  }
  // Changes of labels without a folder. The writer keeps them in order.
  const remote={
    changed:()=>api.changed(),
    // What Gmail has now, for a change that got no clear answer.
    async list(server){const labels=await listLabels(await token(server,false));if(!closed)publishNames(server,labels);},
    async members(server,label){
      await readMembers(server,await token(server,false),label.id);
      return service.online(server).find(item=>item.id===label.id)?.members || new Set();
    },
    async renew(server,label){
      try{await readMembers(server,await token(server,false),label.id);}
      catch(error){console.warn('Thunder-G labels:',error.message);}
    },
    async create(server,name){
      const login=await token(server,false),same=label=>unifiedLabelKey(label.name)===unifiedLabelKey(name);let made;
      try{made=await request(login,'labels',{name,labelListVisibility:'labelShow',messageListVisibility:'show'},'POST');}
      catch(error){
        // Perhaps Gmail has it already.
        made=(await request(login,'labels')).labels?.find(same);
        if(!made)throw error.status===400?new Error(gmText("Gmail did not accept the label name $1.",name)):error;
      }
      edits++;
      const members=service.online(server).find(item=>item.id===made.id)?.members || new Set();
      publish(server,[...service.online(server).filter(item=>item.id!==made.id),{id:made.id,name:made.name || name,members}]);
    },
    async assign(server,label,ids,add){
      const login=await token(server,false);
      for(let at=0;at<ids.length;at+=1000)await request(login,'messages/batchModify',{ids:ids.slice(at,at+1000),[add?'addLabelIds':'removeLabelIds']:[label.id]},'POST');
      edits++;
      const item=service.online(server).find(item=>item.id===label.id);
      if(item?.members)for(const id of ids)item.members[add?'add':'delete'](id);
    },
    // Gmail's service renames one label at a time; its sublabels follow here.
    async rename(server,from,to){
      const login=await token(server,false),key=unifiedLabelKey(from);
      for(const {id,name} of service.online(server)){
        if(unifiedLabelKey(name)!==key && !unifiedLabelKey(name).startsWith(key+'/'))continue;
        const next=to+name.slice(from.length);
        await request(login,'labels/'+id,{name:next});edits++;
        update(server,item=>item.id===id?{...item,name:next}:item);
      }
      try{server.performExpand?.(null);}catch(_){/* Folders follow at the next connection. */}
    },
    async erase(server,label){
      await request(await token(server,false),'labels/'+label.id,null,'DELETE');edits++;
      update(server,item=>item.id===label.id?[]:item);
    }
  };
  // Asked for by the user: also fetch what is new in the folders already read.
  function pull(server){
    const folders=[service.allMail?.(server),...service.online(server).map(item=>service.find(server,item.name)).filter(label=>label?.ready).map(label=>label.folder)];
    try{server.performExpand?.(null);}catch(_){/* Offline. */}
    for(const folder of new Set(folders))try{folder?.updateFolder?.(null);}catch(_){/* Offline: the local messages are shown. */}
  }
  async function readLabels(server,login,labels){
    publishNames(server,labels);
    for(const {id,name} of labels){const label=service.find(server,name);if(!label?.folder || label.ready===false)await readMembers(server,login,id);}
  }
  async function run(server,interactive,part){
    const result={colored:0,received:0,kept:0},login=await token(server,interactive),same=labelEquivalents(tags.getAllTags());
    const labels=await listLabels(login);
    // Gmail shares only labels with "Show in IMAP" as folders; ask for the rest.
    if(closed)return result;
    if(part!=='colors')await readLabels(server,login,labels);
    if(part==='labels'){if(interactive && !closed)pull(server);return {count:labels.length};}
    const count=labels.length,known=read(),ids=new Set(labels.map(label=>label.id));
    if(known[server.key]){known[server.key]=Object.fromEntries(Object.entries(known[server.key]).filter(([id])=>ids.has(id)));prefs.setStringPref(syncedPref,JSON.stringify(known));}
    let next=0,failure=null;
    async function worker(){
      while(!closed && !failure && next<labels.length){
        const {id,name}=labels[next++],key=unifiedLabelKey(name),tag=same.get(key)?.[0];
        try{
          const {backgroundColor='',textColor=''}=(await request(login,'labels/'+id)).color || {},shade=normalizeLabelHex(backgroundColor);
          const current=shade && shade+(normalizeLabelHex(textColor) || ''),before=read()[server.key]?.[id],textKey=tag?.key || 'gmail:'+key;
          const saved=gmailLabelColors(prefs)[key],color=normalizeLabelHex((tag?tag.color:saved?.own?saved.color:'') || ''),text=pairedText(color,textKey);
          // Label colors come in pairs, background and text.
          const pair=(back,front)=>back+(nearestGmailColor(front) || (needsWhiteText(labelRGB(back))?'#ffffff':'#000000'));
          const mine=color && pair(nearestGmailColor(color),text);
          const now=[mine,current,key];
          const receive=()=>{
            if(tag)tags.setColorForKey(tag.key,shade);else setGmailLabelColor(key,shade,false,prefs);
            setPairedText(shade,textColor,textKey);if(shade)result.received++;
          };
          const changedHere=mine && (before?mine!==before[0]:!tag || !current),changedThere=!before || current!==before[1] || key!==before[2];
          if(mine && mine===current);
          // Same label color, and no text color chosen here: use Gmail's.
          else if(mine && !text && nearestGmailColor(color)===shade && textColor){setPairedText(color,textColor,textKey);now[0]=current;}
          else if(changedHere){
            await request(login,'labels/'+id,{color:{backgroundColor:mine.slice(0,7),textColor:mine.slice(7)}});
            now[1]=mine;result.colored++;
          }else if(tag && mine)result.kept++;
          else if(changedThere && tag){if(current){receive();now[0]=pair(nearestGmailColor(shade),textColor);}}
          // Another account may already have given this label its color.
          else if(changedThere && (before || !saved)){now[0]='';if(current || saved)receive();}
          if(String(now)!==String(before)){const all=read();(all[server.key] ||= {})[id]=now;prefs.setStringPref(syncedPref,JSON.stringify(all));}
        }catch(error){failure=error;}
      }
    }
    await Promise.all([worker(),worker(),worker(),worker()]);
    if(failure)throw failure;
    return part==='colors'?result:{...result,count};
  }
  // Also from time to time, for what changes in Gmail meanwhile.
  function again(ms){
    if(timer!==null)clock.clearTimeout(timer);
    timer=clock.setTimeout(()=>{timer=null;api.sync().then(results=>{for(const item of results)if(item.error)console.warn('Thunder-G label colors:',item.error);});},ms);
  }
  // One pass at a time for each account; a later request waits and runs again.
  async function syncAll(interactive,part){
    const results=[];
    for(const server of service.servers()){
      if(closed)break;
      const job=(running.get(server) || Promise.resolve()).then(()=>run(server,interactive,part));
      running.set(server,job.catch(()=>{}));
      const note=(labels,colors)=>states.set(server.key,{...states.get(server.key),...part!=='colors' && {labels},...part!=='labels' && {colors}});
      try{
        const {count,...result}=await job,time=Date.now(),last=states.get(server.key)?.colors;
        // A change made by one pass starts another, which finds nothing to do.
        const moved=result.colored || result.received?{moved:time,colored:result.colored,received:result.received}:time-last?.moved<60000?{moved:last.moved,colored:last.colored,received:last.received}:{};
        note({time,count},{time,kept:result.kept,...moved});results.push({account:server.prettyName,...result});
      }catch(error){note({error:error.message},{error:error.message});results.push({account:server.prettyName,error:error.message});}
    }
    if(!closed){service.refresh();if(timer===null)again(every);}
    return results;
  }
  const api={
    // Labels, their colors, or all of it.
    sync({interactive=false,part='all'}={}){return pass=syncAll(interactive,part);},
    state:()=>service.servers().map(server=>({account:server.prettyName,...states.get(server.key)})),
    // Resolves once every account has answered, or failed to, for the first time.
    async settled(){
      const waiting=()=>!closed && service.servers().some(server=>!states.get(server.key)?.labels);
      if(waiting())await pass;
      if(waiting())await api.sync();
    },
    // Changes come in bursts: a rename or a bulk color touches many labels.
    changed(){if(!closed)again(delay);},
    close(){
      closed=true;if(timer!==null)clock.clearTimeout(timer);timer=null;
      if(service.remote===remote)service.remote=null;
      for(const server of service.servers())service.setOnline(server,null);
    }
  };
  service.remote=remote;
  for(const server of service.servers())if(Array.isArray(names()[server.key]))service.setOnline(server,names()[server.key].map(([id,name])=>({id,name,members:null})));
  return api;
}

// The access token of the account's own Google sign-in. Never stored or logged.
async function gmailLoginToken(server,interactive){
  if(server.authMethod!==Ci.nsMsgAuthMethod.OAuth2)throw new Error(gmText("This account does not use Google sign-in (OAuth2)."));
  const {OAuth2Module}=ChromeUtils.importESModule('resource:///modules/OAuth2Module.sys.mjs'),module=new OAuth2Module();
  if(!module.initFromMail(server))throw new Error(gmText("This account does not use Google sign-in (OAuth2)."));
  // Never open a sign-in window in the background.
  if(!interactive && !await module.getRefreshToken())throw new Error(gmText("Google authorization expired. Connect again."));
  return new Promise((resolve,reject)=>module.getAccessToken({onSuccess:resolve,onFailure:()=>reject(new Error(gmText("Google authorization expired. Connect again.")))}));
}
async function gmailLabelRequest(token,path,change=null,method=change?'PATCH':'GET'){
  const network=Services.wm.getMostRecentWindow('mail:3pane');
  if(!network?.fetch || !network?.AbortController)throw new Error(gmText("Open a Thunderbird mail window before connecting to Gmail."));
  const url='https://gmail.googleapis.com/gmail/v1/users/me/'+path;
  for(let attempt=0;;attempt++){
    const abort=new network.AbortController(),timer=setTimeout(()=>abort.abort(),30000);
    let response,body;
    try{
      response=await network.fetch(url,{method,headers:{Authorization:'Bearer '+token,...change && {'Content-Type':'application/json'}},
        ...change && {body:JSON.stringify(change)},credentials:'omit',redirect:'error',signal:abort.signal});
      body=await response.json().catch(()=>({}));
    }catch(_){throw new Error(gmText("Could not reach Gmail. Check the connection and try again."));}
    finally{clearTimeout(timer);}
    if(response.ok)return body;
    const reasons=JSON.stringify(body.error || {});
    if(attempt<3 && (response.status===429 || response.status>=500 || /rateLimitExceeded/i.test(reasons))){await new Promise(resolve=>setTimeout(resolve,1000*2**attempt));continue;}
    if(/SERVICE_DISABLED|accessNotConfigured/.test(reasons))throw new Error(gmText("Google does not allow label changes with Thunderbird’s sign-in."));
    throw Object.assign(new Error(response.status===401?gmText("Google authorization expired. Connect again."):gmText("Google could not fetch account or label information (HTTP $1).",response.status)),{status:response.status});
  }
}
