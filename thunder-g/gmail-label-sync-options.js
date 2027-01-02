/* Sync labels or colors with Gmail on request, and say when it last happened. */
(() => {
  const el=id=>document.getElementById('gmail-sync'+id),region=el('');
  if(!region || !browser.inlineLabels.gmailSyncState)return;
  const parts=['labels','colors'];const busy=new Set();let synced=null,shown=false,drawn='';
  // How long ago: "now", "2 minutes ago", "yesterday".
  function ago(time){
    const minutes=Math.max(0,Math.floor((Date.now()-time)/60000)),hours=Math.floor(minutes/60);
    const [value,unit]=!minutes?[0,'second']:!hours?[minutes,'minute']:hours<24?[hours,'hour']:[Math.floor(hours/24),'day'];
    return new Intl.RelativeTimeFormat(gmLocale(),{numeric:'auto'}).format(-value,unit);
  }
  function describe({time,error,count,colored,received,kept}={}){
    if(error)return {kind:'error',mark:'!',text:error};
    if(!time)return {kind:'waiting',mark:'–',text:gmText("Not synced yet")};
    return {kind:'done',mark:'✓',text:ago(time),title:new Date(time).toLocaleString(gmLocale(),{dateStyle:'medium',timeStyle:'short'}),
      note:[count!==undefined && gmText("labels: $1",count),colored && gmText("sent to Gmail: $1",colored),
        received && gmText("received from Gmail: $1",received),kept && gmText("different by your choice in Gmail: $1",kept)].filter(Boolean).join(' · ')};
  }
  function render(state){
    const rows=state.map(item=>[item.account,...parts.map(part=>describe(item[part]))]),now=JSON.stringify(rows);
    if(now===drawn)return;
    drawn=now;el('-accounts').hidden=!rows.length;el('-none').hidden=rows.length>0;
    el('-rows').replaceChildren(...rows.map(([account,...cells])=>{
      const row=document.createElement('tr'),name=document.createElement('th');
      name.scope='row';name.textContent=account;row.append(name);
      for(const {kind,mark,text,title,note} of cells){
        const cell=document.createElement('td'),sign=document.createElement('span'),line=document.createElement('span');
        cell.dataset.kind=kind;sign.className='gmail-sync-mark';sign.setAttribute('aria-hidden','true');sign.textContent=mark;
        line.textContent=text;if(title)line.title=title;cell.append(sign,line);
        if(note){const more=document.createElement('small');more.textContent=note;cell.append(more);}
        row.append(cell);
      }
      return row;
    }));
  }
  // Unchanged text is left alone, so that it is not announced again.
  function write(node,text){if(node.textContent!==text)node.textContent=text;}
  async function refresh(){
    const on=(await browser.storage.local.get({unifiedLabels:false})).unifiedLabels===true;
    el('-off').hidden=on;el('-on').hidden=!on;
    if(!on){synced=null;shown=true;return;}
    const state=JSON.parse(await browser.inlineLabels.gmailSyncState());
    render(state);
    // The list of missing labels depends on what Gmail answered.
    const now=JSON.stringify(state.map(item=>item.labels?.time || 0));
    if(shown && now!==synced)window.dispatchEvent(new Event('gm-gmail-labels-read'));
    synced=now;shown=true;
  }
  async function sync(part){
    const own=part==='all'?parts:[part];
    if(own.some(name=>busy.has(name)))return;
    // Only the button that was pressed changes. The other can be pressed meanwhile:
    // its sync waits for this one.
    for(const name of own){
      busy.add(name);delete el(`-${name}-status`).dataset.error;el(`-${name}`).disabled=true;el(`-${name}`).setAttribute('aria-busy','true');
      write(el(`-${name}-status`),name==='labels'?gmText("Reading labels from Gmail…"):gmText("Comparing colors with Gmail…"));
    }
    let problem='';
    try{await browser.inlineLabels.syncGmailLabelColors(part);}
    catch(error){problem=error.message;console.error(error);}
    finally{for(const name of own){busy.delete(name);el(`-${name}`).disabled=false;el(`-${name}`).removeAttribute('aria-busy');}}
    await refresh();
    for(const name of own)if(!busy.has(name)){write(el(`-${name}-status`),problem);if(problem)el(`-${name}-status`).dataset.error='true';}
  }
  for(const part of parts)el(`-${part}`).addEventListener('click',()=>{sync(part).catch(console.error);});
  el('-enable').addEventListener('click',async()=>{
    el('-enable').disabled=true;
    try{await browser.storage.local.set({unifiedLabels:true});await refresh();await sync('all');}
    catch(error){console.error(error);}
    finally{el('-enable').disabled=false;}
  });
  browser.storage.onChanged?.addListener((changes,area)=>{
    if(area==='local' && changes.unifiedLabels)refresh().catch(console.error);
  });
  // Thunder-G also syncs by itself.
  setInterval(()=>{if(!document.hidden)refresh().catch(console.error);},5000);
  gmOnLanguageChange(()=>{refresh().catch(console.error);});
  refresh().catch(console.error);
})();
