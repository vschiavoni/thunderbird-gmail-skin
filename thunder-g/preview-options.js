{
  const smartCrop=document.getElementById('preview-smart-crop');
  const toggle=document.getElementById('preview-trimming');
  const lines=document.getElementById('preview-skip-lines');
  const text=document.getElementById('preview-skip-text');
  const status=document.getElementById('preview-trimming-status');
  const tr=s=>typeof gmText==='function'?gmText(s):s;
  function update(){lines.disabled=text.disabled=!toggle.checked;}
  async function save(){
    update();
    if(!lines.checkValidity())return;
    try{
      await browser.storage.local.set({previewTrimming:{
        smartCrop:smartCrop?smartCrop.checked:true,
        enabled:toggle.checked,lines:Number(lines.value)||0,text:text.value
      }});
      status.textContent=tr('Saved.');
    }catch(_){status.textContent=tr('Unable to save. Please try again.');}
  }
  for(const control of [smartCrop,toggle,lines,text].filter(Boolean))control.addEventListener('change',save);
  browser.storage.local.get('previewTrimming').then(({previewTrimming})=>{
    if(smartCrop){smartCrop.checked=previewTrimming?.smartCrop!==false;smartCrop.disabled=false;}
    toggle.checked=previewTrimming?.enabled===true;
    lines.value=String(previewTrimming?.lines || 0);
    text.value=previewTrimming?.text || '';
    toggle.disabled=false;update();
  }).catch(()=>{status.textContent=tr('Unable to load settings.');});
}
