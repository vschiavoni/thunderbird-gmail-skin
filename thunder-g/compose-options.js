// The "more options" menu of embedded composers, where Thunderbird's own menus
// are hidden.
const COMPOSE_OPTIONS_CSS=`
  #composeToolbar2 > #gm-more-options{order:3!important;display:inline-flex!important;flex:none!important;align-items:center;justify-content:center;box-sizing:border-box;width:28px;min-width:0;height:28px;min-height:0;margin:0;margin-inline-start:4px;padding:0;border:0;border-radius:50%;background:transparent;color:light-dark(#444746,#c4c7c5);cursor:pointer}
  #composeToolbar2 > #gm-more-options:is(:hover,[aria-expanded="true"]){background:light-dark(rgb(68 71 70 / .1),rgb(227 227 227 / .12))}
  #composeToolbar2 > #gm-more-options:focus-visible{outline:2px solid #1a73e8}
`;

function installComposeOptions(native){
  const doc=native.document,toolbar=doc.getElementById('composeToolbar2');
  if(!toolbar || !doc.createXULElement)return {close(){}};
  const button=doc.createElementNS('http://www.w3.org/1999/xhtml','button');
  button.type='button';button.id='gm-more-options';
  button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');
  gmBindValue(button,'title',()=>gmText('More options'));gmBindAttribute(button,'aria-label',()=>gmText('More options'));
  const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
  for(const [name,value] of Object.entries({viewBox:'0 0 24 24',width:20,height:20,fill:'currentColor','aria-hidden':'true'}))svg.setAttribute(name,value);
  for(const y of [6,12,18]){const dot=doc.createElementNS('http://www.w3.org/2000/svg','circle');dot.setAttribute('cx',12);dot.setAttribute('cy',y);dot.setAttribute('r',1.8);svg.append(dot);}
  button.append(svg);toolbar.append(button);
  const popups=doc.createXULElement('popupset'),popup=doc.createXULElement('menupopup');popup.id='gm-more-options-menu';
  // Thunderbird stores the priority in drafts and sends it in the headers that
  // other mail programs read.
  const fields=()=>native.gMsgCompose?.compFields;
  const isHigh=()=>['High','Highest'].includes(fields()?.priority);
  const priority=doc.createXULElement('menuitem');
  gmBindAttribute(priority,'label',()=>gmText('High priority'));
  priority.setAttribute('type','checkbox');priority.setAttribute('autocheck','false');
  priority.addEventListener('command',()=>{
    if(!fields())return;
    fields().priority=isHigh()?'':'High';
    native.updatePriorityToolbarButton?.(fields().priority);
    native.gContentChanged=true;
    doc.getElementById('messageEditor')?.contentWindow?.focus();
  });
  popup.append(priority);popups.append(popup);doc.documentElement.append(popups);
  let openAtPress=false;
  popup.addEventListener('popupshowing',()=>{
    if(isHigh())priority.setAttribute('checked','true');else priority.removeAttribute('checked');
    priority.toggleAttribute('disabled',Boolean(!fields() || native.gWindowLocked || native.gSendOperationInProgress || native.gSaveOperationInProgress));
    button.setAttribute('aria-expanded','true');
  });
  popup.addEventListener('popuphidden',()=>button.setAttribute('aria-expanded','false'));
  // Pressing the button closes an open menu; the click must not open it again.
  button.addEventListener('mousedown',()=>{openAtPress=['open','showing','hiding'].includes(popup.state);});
  button.addEventListener('click',event=>{
    if(event.detail && openAtPress){popup.hidePopup();return;}
    popup.openPopup(button,'before_start',0,0,false,false,event);
  });
  return {close(){popup.hidePopup?.();popups.remove();button.remove();}};
}
