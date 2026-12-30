/* Offer to copy labels that exist only as Thunderbird tags to Gmail. */
(() => {
  const el=id=>document.getElementById('gmail-label-copy'+id),region=el('');
  if(!region || !browser.inlineLabels.missingGmailLabels)return;
  const picked=new Set();let busy=false,again=false;
  const boxes=()=>[...el('-list').querySelectorAll('input')];
  function update(){
    for(const box of [...boxes(),el('-all'),el('-clear')])box.disabled=busy;
    const count=boxes().filter(box=>box.checked).length;
    el('-run').disabled=busy || !count;
    gmBindValue(el('-run'),'textContent',()=>count?gmCount("Copy $1 label to Gmail","Copy $1 labels to Gmail",count):gmText("Copy to Gmail"));
  }
  function pick(on){
    for(const box of boxes()){box.checked=on;picked[on?'add':'delete'](box.dataset.account+'\n'+box.dataset.key);}
    update();
  }
  // Null while the option is off.
  function render(accounts){
    const at=el('-list').scrollTop;
    region.hidden=!accounts;accounts ||= [];
    el('-list').replaceChildren();
    for(const {id,account,labels} of accounts){
      const group=document.createElement('fieldset'),title=document.createElement('legend');
      title.textContent=account;group.append(title);
      for(const {key,name,count,removed,isNew} of labels){
        const row=document.createElement('label'),box=document.createElement('input'),text=document.createElement('span'),note=document.createElement('span');
        box.type='checkbox';box.checked=picked.has(id+'\n'+key);Object.assign(box.dataset,{account:id,key,name});box.addEventListener('change',()=>{picked[box.checked?'add':'delete'](id+'\n'+key);update();});
        text.textContent=name;note.className='section-note';
        note.textContent=[gmText("Emails: $1",count),isNew && gmText("not in Gmail yet, will be created"),removed && gmText("left out, removed in Gmail: $1",removed)].filter(Boolean).join(' · ');
        row.append(box,text,note);group.append(row);
      }
      el('-list').append(group);
    }
    for(const part of ['-help','-list','-actions'])el(part).hidden=!accounts.length;
    el('-list').scrollTop=at;
    el('-none').hidden=accounts.length>0;el('-none').textContent=gmText("Every label on your Gmail emails is also in Gmail.");
  }
  async function scan(){
    if(busy){again=true;return;}
    const {unifiedLabels}=await browser.storage.local.get({unifiedLabels:false});
    if(!unifiedLabels){el('-status').textContent='';render(null);return;}
    busy=true;update();
    if(!boxes().length){region.hidden=false;for(const part of ['-help','-list','-actions'])el(part).hidden=true;el('-none').hidden=false;el('-none').textContent=gmText("Checking your labels…");}
    try{render(JSON.parse(await browser.inlineLabels.missingGmailLabels()));}
    catch(error){console.error(error);}
    finally{busy=false;update();}
    if(again){again=false;await scan();}
  }
  async function copy(){
    const chosen=boxes().filter(box=>box.checked).map(box=>({...box.dataset})),problems=[];let copied=0;
    if(busy || !chosen.length)return;
    busy=true;update();
    try{
      for(const [index,{account,key,name}] of chosen.entries()){
        el('-status').textContent=gmText("Copying $1 ($2 of $3)…",name,index+1,chosen.length);
        const result=JSON.parse(await browser.inlineLabels.copyGmailLabel(account,key));
        copied+=result.copied;if(result.error)problems.push(`${name}: ${result.error}`);
        else picked.delete(account+'\n'+key);
      }
    }catch(error){problems.push(error.message);}
    finally{busy=false;}
    el('-status').textContent=[gmText("Emails labeled in Gmail: $1.",copied),...problems].join('\n');
    await scan();
  }
  el('-run').addEventListener('click',()=>{copy().catch(console.error);});
  el('-all').addEventListener('click',()=>pick(true));el('-clear').addEventListener('click',()=>pick(false));
  browser.storage.onChanged?.addListener((changes,area)=>{
    if(area==='local' && changes.unifiedLabels)scan().catch(console.error);
  });
  // A finished sync knows the labels Gmail has.
  window.addEventListener('gm-gmail-labels-read',()=>{scan().catch(console.error);});
  gmOnLanguageChange(()=>{scan().catch(console.error);});
  scan().catch(console.error);
})();
