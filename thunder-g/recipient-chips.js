// Gmail-style recipient chips for the embedded composer. The native pill keeps
// its selection, editing, drag and keyboard behavior; this adds the avatar, the
// remove button and the short name around it.
var RECIPIENT_CHIP_CSS=`
  .address-container{gap:6px!important}
  mail-address-pill{position:relative!important;box-sizing:border-box!important;max-width:100%!important;height:28px!important;margin:0!important;padding:0 1px!important;border:1px solid light-dark(#747775,#8e918f)!important;border-radius:14px!important;background:light-dark(#fff,#18181b)!important;color:light-dark(#1f1f1f,#e3e3e3)!important;box-shadow:none!important;text-shadow:none!important}
  mail-address-pill:not(.editing){min-width:0!important}
  mail-address-pill:not(.editing):hover{background:light-dark(#f2f2f2,#2d2e30)!important}
  mail-address-pill:not(.editing):focus{outline:2px solid light-dark(#0b57d0,#a8c7fa)!important;outline-offset:1px!important}
  mail-address-pill[selected]:not(.editing){border-color:transparent!important;background:light-dark(#c2e7ff,#004a77)!important;color:light-dark(#001d35,#c2e7ff)!important}
  mail-address-pill:is(.invalid-address,.key-issue):not(.editing){background-image:none!important}
  mail-address-pill.invalid-address:not(.editing){border-color:light-dark(#b3261e,#f2b8b5)!important;color:light-dark(#b3261e,#f2b8b5)!important}
  mail-address-pill.key-issue:not(.editing){border-color:light-dark(#8a5000,#ffb95c)!important;color:light-dark(#8a5000,#ffb95c)!important}
  mail-address-pill::before{position:absolute!important;inset-inline-start:-5px!important;margin:0!important}
  mail-address-pill.editing{flex:0 1 auto!important;min-width:min(100%,280px)!important;padding:0 11px!important;border-color:light-dark(#0b57d0,#a8c7fa)!important}
  mail-address-pill.editing .gm-pill-control{display:none!important}
  mail-address-pill > hbox{min-width:0!important}
  mail-address-pill .pill-label{min-width:0!important;margin:0 4px 0 8px!important;font-size:14px!important;font-weight:500!important}
  mail-address-pill .pill-indicator{display:none!important}
  .gm-pill-avatar{flex:none;width:24px;height:24px;pointer-events:none}
  .gm-pill-avatar :is(svg,canvas){display:block;width:24px;height:24px;border-radius:50%}
  mail-address-pill:is(.invalid-address,.key-issue) .gm-pill-avatar{background:url("chrome://global/skin/icons/warning.svg") center/16px no-repeat;-moz-context-properties:fill;fill:currentColor}
  mail-address-pill:is(.invalid-address,.key-issue) .gm-pill-avatar > *{display:none}
  :root[data-gm-no-pictures] mail-address-pill:not(.invalid-address,.key-issue) .gm-pill-avatar{display:none}
  .gm-pill-remove{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;min-width:0;min-height:0;margin:0;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;cursor:pointer}
  .gm-pill-remove:hover{background:light-dark(#1f1f1f1f,#e3e3e333)}
  mail-address-pill[disabled] .gm-pill-remove{visibility:hidden}
  /* Only chips have a remove button in Gmail; hideEmptyCopyRows drops the line. */
  :is(#addressRowCc,#addressRowBcc) .remove-field-button{display:none!important}
`;
function recipientChipName(pill){
  return pill.displayName?.trim() || pill.emailAddress || pill.fullAddress || pill.label || '';
}
// Logos often declare no size, and canvas then distorts them. Frame them in a
// square of a known size; the frame can only load embedded data, not files.
function recipientPictureSource(source){
  if(!source.startsWith('data:image/svg+xml'))return source;
  const href=source.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
  return 'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><image href="${href}" width="72" height="72" preserveAspectRatio="xMidYMid slice"/></svg>`);
}
function installRecipientChips(native,{remove,changed,picture,picturesEnabled,watchPictures,imageDocument}={}){
  const doc=native.document,area=doc.getElementById('recipientsContainer');
  if(!area || !native.MutationObserver)return {close(){}};
  const svgNS='http://www.w3.org/2000/svg',htmlNS='http://www.w3.org/1999/xhtml';
  function shape(svg,tag,attributes){
    const node=doc.createElementNS(svgNS,tag);
    for(const [key,value] of Object.entries(attributes))node.setAttribute(key,value);
    svg.append(node);
  }
  function icon(size){
    const svg=doc.createElementNS(svgNS,'svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width',size);svg.setAttribute('height',size);svg.setAttribute('aria-hidden','true');
    return svg;
  }
  function person(){
    const person=icon(24);
    shape(person,'rect',{width:24,height:24,fill:'#a0c3ff'});
    shape(person,'circle',{cx:12,cy:9.5,r:4.5,fill:'#4374e0'});
    shape(person,'ellipse',{cx:12,cy:22,rx:9,ry:7,fill:'#4374e0'});
    return person;
  }
  // Address book lookups are synchronous, so repeat them only for a new address
  // or when a picture may have become available.
  const shown=new WeakMap();
  let pictures=true;
  function refreshPicture(pill,force){
    const address=pill.emailAddress || '',previous=shown.get(pill);
    if(previous && previous.address===address && !force)return;
    const source=(pictures && address && picture?.(address)) || null;
    shown.set(pill,{address,source});
    if(previous && previous.source===source)return;
    const avatar=pill.querySelector('.gm-pill-avatar');
    avatar.replaceChildren(person());
    if(!source || !imageDocument)return;
    // The compose window's content policy only admits Thunderbird's own images.
    // Load the picture in the mail window, as the reader does, and draw it here.
    const image=imageDocument.createElementNS(htmlNS,'img');
    image.addEventListener('load',()=>{
      if(shown.get(pill)?.source!==source)return;
      const canvas=doc.createElementNS(htmlNS,'canvas'),size=72;canvas.width=canvas.height=size;
      const width=image.naturalWidth || size,height=image.naturalHeight || size,scale=size/Math.min(width,height);
      canvas.getContext('2d').drawImage(image,(size-width*scale)/2,(size-height*scale)/2,width*scale,height*scale);
      avatar.replaceChildren(canvas);
    },{once:true});
    image.setAttribute('src',recipientPictureSource(source));
  }
  function decorate(pill){
    const avatar=doc.createElementNS(htmlNS,'span');avatar.className='gm-pill-control gm-pill-avatar';
    const button=doc.createElementNS(htmlNS,'button');button.type='button';button.tabIndex=-1;button.className='gm-pill-control gm-pill-remove';
    const cross=icon(16);
    shape(cross,'path',{d:'M5 5l14 14 M19 5L5 19',fill:'none',stroke:'currentColor','stroke-width':2});
    button.append(cross);
    // Keep the press from selecting, dragging or focusing the chip.
    button.addEventListener('mousedown',event=>{event.preventDefault();event.stopPropagation();});
    button.addEventListener('click',event=>{
      event.preventDefault();event.stopPropagation();
      if(event.button===0 && !pill.hasAttribute('disabled'))remove?.(pill);
    });
    pill.prepend(avatar);pill.append(button);
    return button;
  }
  function refresh(pill,force){
    const label=pill.querySelector('.pill-label');
    if(!label)return;
    const button=pill.querySelector('.gm-pill-remove') || decorate(pill);
    refreshPicture(pill,force);
    const name=recipientChipName(pill),address=pill.fullAddress || name;
    if(label.getAttribute('value')!==name)label.setAttribute('value',name);
    const description=gmText("Remove $1",address);
    if(button.getAttribute('aria-label')!==description)button.setAttribute('aria-label',description);
    // The chip shows only the name, so hovering must reveal the real address.
    // Thunderbird's own warnings about the address stay in place.
    if(!pill.classList.contains('invalid-address') && !pill.classList.contains('key-issue') && pill.getAttribute('tooltiptext')!==address)
      pill.setAttribute('tooltiptext',address);
  }
  // Follow the mail window's picture setting, also when it changes meanwhile.
  function readSetting(){
    const next=picturesEnabled?.()!==false,different=next!==pictures;
    pictures=next;doc.documentElement.toggleAttribute('data-gm-no-pictures',!next);
    return different;
  }
  const onFocus=()=>{if(readSetting())refreshAll(true);};
  function refreshAll(force){for(const pill of area.querySelectorAll('mail-address-pill'))refresh(pill,force);}
  function update(){refreshAll(false);changed?.();}
  const observer=new native.MutationObserver(update);
  observer.observe(area,{childList:true,subtree:true,attributes:true,attributeFilter:['label','fullAddress','displayName','tooltiptext']});
  readSetting();update();
  native.addEventListener('focus',onFocus,true);
  const unwatch=watchPictures?.(()=>{readSetting();refreshAll(true);});
  return {close(){observer.disconnect();native.removeEventListener('focus',onFocus,true);unwatch?.();}};
}
