const LABEL_TEXT_PREF = 'extensions.thunderg.labelText.';
const labelPresets = [
  ['#e7e7e7','#464646'], ['#b6cff5','#0d3472'], ['#98d7e4','#0d3b44'],
  ['#e3d7ff','#3d188e'], ['#fbd3e0','#711a36'], ['#f2b2a8','#8a1c0a'],
  ['#c2c2c2','#464646'], ['#4986e7','#ffffff'], ['#2da2bb','#0d3b44'],
  ['#b99aff','#ffffff'], ['#f691b2','#994a64'], ['#fb4c2f','#ffffff'],
  ['#ffc8af','#7a2e0b'], ['#ffdeb5','#7a4706'], ['#fbe983','#594c05'],
  ['#fdedc1','#684e07'], ['#b3efd3','#0b4f30'], ['#a2dcc1','#04502e'],
  ['#ff7537','#ffffff'], ['#ffad46','#7a4706'], ['#ebdbde','#662e37'],
  ['#cca6ac','#662e37'], ['#42d692','#094228'], ['#16a765','#ffffff'],
];
const CUSTOM_LABEL_COLORS = 'extensions.thunderg.customLabelColors';
const presetPairs = new Set(labelPresets.map(pair => pair.join('')));

function normalizeLabelHex(input) {
  if (typeof input !== 'string' || input.length > 32) return '';
  const match = /^[ \t]*#?([a-f0-9]{3}|[a-f0-9]{6})[ \t]*$/i.exec(input);
  if (!match) return '';
  let digits = match[1].toLowerCase();
  if (digits.length === 3) digits = digits.replace(/./g, digit => digit + digit);
  return '#' + digits;
}

function savedLabelColors(prefs) {
  let saved;
  try {
    saved = JSON.parse(prefs.getStringPref(CUSTOM_LABEL_COLORS, '[]'));
  } catch {
    saved = [];
  }
  const pairs = new Set();
  function include(pair) {
    if (typeof pair !== 'string' || !/^#[a-f0-9]{6}#[a-f0-9]{6}$/i.test(pair)) return;
    const normalized = pair.toLowerCase();
    if (!presetPairs.has(normalized)) pairs.add(normalized);
  }
  if (Array.isArray(saved)) saved.forEach(include);
  if (prefs.getStringPref(CUSTOM_LABEL_COLORS, '')) return [...pairs];
  // Import combinations assigned before the palette had its own history.
  for (const key of prefs.getChildList?.(LABEL_TEXT_PREF) || []) {
    include(prefs.getStringPref(key, ''));
  }
  return [...pairs];
}

const labelPalette = [
  '#000000', '#434343', '#666666', '#999999', '#cccccc', '#efefef', '#f3f3f3', '#ffffff',
  '#fb4c2f', '#ffad47', '#fad165', '#16a766', '#43d692', '#4a86e8', '#a479e2', '#f691b3',
  '#f6c5be', '#ffe6c7', '#fef1d1', '#b9e4d0', '#c6f3de', '#c9daf8', '#e4d7f5', '#fcdee8',
  '#efa093', '#ffd6a2', '#fce8b3', '#89d3b2', '#a0eac9', '#a4c2f4', '#d0bcf1', '#fbc8d9',
  '#e66550', '#ffbc6b', '#fcda83', '#44b984', '#68dfa9', '#6d9eeb', '#b694e8', '#f7a7c0',
  '#cc3a21', '#eaa041', '#f2c960', '#149e60', '#3dc789', '#3c78d8', '#8e63ce', '#e07798',
  '#ac2b16', '#cf8933', '#d5ae49', '#0b804b', '#2a9c68', '#285bac', '#653e9b', '#b65775',
  '#822111', '#a46a21', '#aa8831', '#076239', '#1a764d', '#1c4587', '#41236d', '#83334c',
];

const HIDDEN_MESSAGE_LABELS_PREF='extensions.thunderg.hiddenMessageLabels';
function hiddenMessageLabelKeys(prefs) {
  try {const value=JSON.parse(prefs?.getStringPref(HIDDEN_MESSAGE_LABELS_PREF,'[]') || '[]');return new Set(Array.isArray(value)?value.filter(key=>typeof key==='string'):[]);}catch(_){return new Set();}
}
const SIDEBAR_LABEL_VISIBILITY_PREF='extensions.thunderg.sidebarLabelVisibility';
function sidebarLabelModes(prefs) {
  try{
    const value=JSON.parse(prefs?.getStringPref(SIDEBAR_LABEL_VISIBILITY_PREF,'{}') || '{}');
    if(!value || Array.isArray(value) || typeof value!=='object')return new Map();
    return new Map(Object.entries(value).filter(([key,mode])=>key && ['hide','unread'].includes(mode)));
  }catch(_){return new Map();}
}
function setSidebarLabelMode(prefs,key,mode) {
  if(!['show','hide','unread'].includes(mode))throw new Error(gmText("Unknown label visibility."));
  const modes=sidebarLabelModes(prefs);
  if(mode==='show')modes.delete(key);else modes.set(key,mode);
  prefs.setStringPref(SIDEBAR_LABEL_VISIBILITY_PREF,JSON.stringify(Object.fromEntries(modes)));
}
function labelRenamePlan(tags,key,path) {
  const original=tags.find(tag=>tag.key===key);if(!original)throw new Error(gmText("This label no longer exists."));
  path=path.trim();if(!path || path.split('/').some(part=>!part.trim()))throw new Error(gmText("Enter a name without empty path segments."));
  if(path.startsWith(original.tag+'/'))throw new Error(gmText("A label cannot be nested under itself."));
  const plan=tags.filter(tag=>tag.key===key || tag.tag.startsWith(original.tag+'/')).map(tag=>({key:tag.key,before:tag.tag,after:path+tag.tag.slice(original.tag.length)}));
  const moved=new Set(plan.map(item=>item.key));
  const occupied=new Set(tags.filter(tag=>!moved.has(tag.key)).map(tag=>tag.tag.normalize('NFKC').toLocaleLowerCase()));
  for(const item of plan){const name=item.after.normalize('NFKC').toLocaleLowerCase();if(occupied.has(name))throw new Error(gmText("A label with that path already exists."));occupied.add(name);}
  return plan;
}
function renameNativeLabel(tags,key,path,service) {
  const plan=labelRenamePlan(tags,key,path),done=[];
  try{for(const item of plan){service.setTagForKey(item.key,item.after);done.push(item);}}
  catch(error){for(const item of done.reverse())service.setTagForKey(item.key,item.before);throw error;}
  return plan;
}
// Plan all moves before writing. Selected descendants travel with their selected
// ancestor once; stable tag keys keep every existing message assignment intact.
function bulkLabelMovePlan(tags,keys,parentKey) {
  const selected=new Set(keys),items=tags.filter(tag=>selected.has(tag.key));
  if(!items.length || items.length!==selected.size)throw new Error(gmText("A selected label no longer exists."));
  if(parentKey===undefined)return [];
  const parent=parentKey===null?null:tags.find(tag=>tag.key===parentKey);
  if(parentKey!==null && !parent)throw new Error(gmText("The parent label no longer exists."));
  const roots=items.filter(item=>!items.some(other=>other!==item && item.tag.startsWith(other.tag+'/')));
  if(parent && roots.some(root=>parent.tag===root.tag || parent.tag.startsWith(root.tag+'/')))
    throw new Error(gmText("A label cannot be nested under itself or its descendants."));
  const plan=[];
  for(const root of roots){
    const path=(parent?parent.tag+'/':'')+root.tag.split('/').at(-1);
    for(const tag of tags)if(tag.key===root.key || tag.tag.startsWith(root.tag+'/'))
      plan.push({key:tag.key,before:tag.tag,after:path+tag.tag.slice(root.tag.length)});
  }
  const moved=new Set(plan.map(item=>item.key));
  const names=new Set(tags.filter(tag=>!moved.has(tag.key)).map(tag=>tag.tag.normalize('NFKC').toLocaleLowerCase()));
  for(const item of plan){const name=item.after.normalize('NFKC').toLocaleLowerCase();if(names.has(name))throw new Error(gmText("A label with that path already exists."));names.add(name);}
  return plan.filter(item=>item.before!==item.after);
}
function labelsUsingPair(tags, prefs, pair) {
  return tags.filter(tag => normalizeLabelHex(tag.color || '') === pair.slice(0, 7) &&
    prefs.getStringPref(LABEL_TEXT_PREF + tag.key, '').toLowerCase() === pair);
}
function applyBulkLabelChanges(service,prefs,keys,changes) {
  const tags=service.getAllTags(),selected=new Set(keys),items=tags.filter(tag=>selected.has(tag.key));
  const plan=bulkLabelMovePlan(tags,keys,changes.parentKey);
  const validColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  if (changes.color !== undefined && changes.color !== '' && !validColor(changes.color))
    throw new Error(gmText("Choose a valid label color."));
  if (changes.foreground !== undefined && (!validColor(changes.foreground) || !validColor(changes.color)))
    throw new Error(gmText("Choose a valid label color."));
  if(changes.sidebar!==undefined && !['show','unread','hide'].includes(changes.sidebar))throw new Error(gmText("Unknown label visibility."));
  let colorTargets = items;
  if (changes.replacePair) {
    if (!savedLabelColors(prefs).includes(changes.replacePair) || !changes.foreground)
      throw new Error(gmText("Choose a valid label color."));
    colorTargets = labelsUsingPair(tags, prefs, changes.replacePair);
    if (!colorTargets.some(tag => selected.has(tag.key)) ||
        (changes.expectedKeys && (changes.expectedKeys.size !== colorTargets.length ||
          colorTargets.some(tag => !changes.expectedKeys.has(tag.key)))))
      throw new Error(gmText("Labels changed. Reopen the color picker."));
  }
  const undo=[];
  function write(action,rollback){undo.push(rollback);action();}
  try{
    for(const item of plan)write(()=>service.setTagForKey(item.key,item.after),()=>service.setTagForKey(item.key,item.before));
    if (changes.color !== undefined) {
      const before = prefs.getStringPref(CUSTOM_LABEL_COLORS, '');
      const custom = savedLabelColors(prefs);
      if (changes.color && changes.foreground) {
        const pair = (changes.color + changes.foreground).toLowerCase();
        const index = custom.indexOf(changes.replacePair);
        const add = !presetPairs.has(pair) && !custom.includes(pair);
        if (index >= 0 && changes.replacePair !== pair) {
          if (add) custom[index] = pair;
          else custom.splice(index, 1);
        } else if (add) custom.push(pair);
      }
      const after = JSON.stringify(custom);
      if ((before || '[]') !== after || (!before && changes.replacePair)) write(
        () => prefs.setStringPref(CUSTOM_LABEL_COLORS, after),
        () => !before ? prefs.clearUserPref(CUSTOM_LABEL_COLORS) : prefs.setStringPref(CUSTOM_LABEL_COLORS, before)
      );
    }
    if (changes.color !== undefined) for (const item of colorTargets) {
      const pref = LABEL_TEXT_PREF + item.key;
      const previous = prefs.getStringPref(pref, '');
      const next = changes.color && changes.foreground ? changes.color.toLowerCase() + changes.foreground : '';
      const setText = value => value ? prefs.setStringPref(pref, value) : prefs.clearUserPref(pref);
      if (previous !== next) write(() => setText(next), () => setText(previous));
      const original = item.color || '';
      write(() => service.setColorForKey(item.key, changes.color), () => service.setColorForKey(item.key, original));
    }
    if(changes.sidebar!==undefined){
      const before=prefs.getStringPref(SIDEBAR_LABEL_VISIBILITY_PREF,'{}'),modes=sidebarLabelModes(prefs);
      for(const key of selected){if(changes.sidebar==='show')modes.delete(key);else modes.set(key,changes.sidebar);}
      write(()=>prefs.setStringPref(SIDEBAR_LABEL_VISIBILITY_PREF,JSON.stringify(Object.fromEntries(modes))),()=>prefs.setStringPref(SIDEBAR_LABEL_VISIBILITY_PREF,before));
    }
    if(changes.messageHidden!==undefined){
      const before=prefs.getStringPref(HIDDEN_MESSAGE_LABELS_PREF,'[]'),hidden=hiddenMessageLabelKeys(prefs);
      for(const key of selected){if(changes.messageHidden)hidden.add(key);else hidden.delete(key);}
      write(()=>prefs.setStringPref(HIDDEN_MESSAGE_LABELS_PREF,JSON.stringify([...hidden])),()=>prefs.setStringPref(HIDDEN_MESSAGE_LABELS_PREF,before));
    }
  }catch(error){
    let failed=false;for(const rollback of undo.reverse())try{rollback()}catch(_){failed=true;}
    if(failed)throw new Error(gmText("$1 Some changes could not be restored; check the selected labels.", error.message));
    throw error;
  }
  return plan;
}
function selectedSidebarLabelKeys(tree,row) {
  const selected=Array.from(tree?.selection?.values?.() || []);
  if(!selected.includes(row))return [row.dataset.tagKey];
  return [...new Set(selected.map(item=>item.dataset?.tagKey).filter(Boolean))];
}

function installSidebarLabelMenu(win,service,prefs) {
  const doc=win.document,buttons=new Set();let currentKey=null,currentKeys=[];
  const panel=doc.createXULElement('panel');panel.className='gm-sidebar-label-popup';gmBindAttribute(panel, 'aria-label', () => gmText("Label options"));
  const content = doc.createElement('div');
  content.className = 'gm-sidebar-label-menu';
  const palette = doc.createElement('div');
  palette.className = 'gm-sidebar-label-menu gm-label-palette';
  palette.hidden = true;
  // One transparent native window lets the two surfaces share a stacking context.
  const surface = doc.createElement('div');
  surface.className = 'gm-label-surfaces';
  surface.append(content, palette);
  panel.append(surface);
  doc.documentElement.append(panel);
  const style=doc.createElement('style');style.textContent=`
    [data-tag-key] > .container > .name { min-width:0; }
    [data-tag-key] > .container > .folder-count-badge { flex:0 0 auto; }
    [data-tag-key] > .container .gm-label-more { opacity:0; box-sizing:border-box; flex:0 0 28px !important; min-width:28px !important; max-width:28px !important; min-inline-size:28px !important; max-inline-size:28px !important; margin-block:0; margin-inline:6px 0; padding:0; width:28px; height:28px; border:0; border-radius:50%; color:inherit; background:transparent; font-size:22px; cursor:pointer; }
    [data-tag-key] > .container:hover .gm-label-more,[data-tag-key] > .container:focus-within .gm-label-more,.gm-label-more[aria-expanded=true] { opacity:1; }
    [data-tag-key] > .container .gm-label-more:hover { background:var(--layout-background-2,#e8eaed); }
    .gm-sidebar-label-popup {
      --panel-padding:0;
      --panel-background:transparent;
      --panel-border-color:transparent;
      --panel-shadow:none;
      appearance:none;
      -moz-window-shadow:none;
      background:transparent;
      border:0;
    }
    .gm-sidebar-label-popup::part(content) {
      background:transparent;
      border:0;
      box-shadow:none;
      padding:0;
    }
    .gm-label-surfaces { display:flex; align-items:flex-start; padding:10px 12px 16px; }
    .gm-label-surfaces > .gm-sidebar-label-menu {
      position:relative;
      border-radius:4px;
      box-shadow:0 1px 3px rgb(60 64 67 / 30%),0 4px 12px rgb(60 64 67 / 16%);
    }
    .gm-sidebar-label-menu { font:14px/20px Arial,sans-serif; min-width:206px; max-width:min(440px,80vw); max-height:80vh; overflow:auto; padding:8px 0; color:var(--layout-color-0,#202124); background:var(--layout-background-0,#fff); }
    .gm-sidebar-label-menu > button { display:block; box-sizing:border-box; width:100%; text-align:start; border:0; border-radius:0; position:relative; margin:0; padding:6px 24px 6px 48px; background:transparent; color:inherit; font:inherit; cursor:pointer; }
    .gm-sidebar-label-menu > button:hover,.gm-sidebar-label-menu > button:focus-visible { background:var(--layout-background-2,#f1f3f4); }
    .gm-sidebar-label-menu hr { border:0; border-top:1px solid var(--layout-border-0,#dadce0); margin:8px 0; }
    .gm-sidebar-label-menu p { margin:8px 16px; font-weight:500; color:var(--layout-color-2,#5f6368); overflow-wrap:anywhere; }
    .gm-sidebar-label-menu form { margin:12px 22px; }
    .gm-sidebar-label-menu input[type=text] { box-sizing:border-box; width:100%; margin:10px 0; padding:8px; color:inherit; background:var(--layout-background-0,#fff); border:1px solid var(--layout-border-0,#888); border-radius:4px; font:inherit; }
    dialog.gm-color-editor {
      box-sizing:border-box; width:min(412px, 95vw); max-height:94vh; margin:auto;
      border:0; border-radius:28px; padding:24px; overflow:auto;
      background:var(--layout-background-0,#fff); color:var(--layout-color-0,#202124);
      font:14px/20px Arial,sans-serif;
    }
    .gm-color-editor::backdrop { background:rgb(32 33 36 / 34%); }
    .gm-color-editor h2 { font:400 24px/32px Arial,sans-serif; margin:0 0 16px; }
    .gm-color-preview { display:flex; gap:8px; align-items:center; border-block:1px solid #8886; padding:5px 0; }
    .gm-color-preview span { border-radius:4px; padding:0 5px; font-size:12px; max-width:48%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .gm-color-fields { display:flex; flex-wrap:wrap; justify-content:space-between; gap:14px; margin:10px 0 14px; }
    .gm-color-fields section { width:164px; }
    .gm-custom-grid { display:grid; grid-template-columns:repeat(8,18px); margin:6px 0 10px; }
    .gm-custom-grid button { appearance:none; box-sizing:border-box; min-width:0; min-height:0; width:18px; height:18px; margin:0; padding:0; border:1px solid #0002; border-radius:0; font:14px/16px Arial,sans-serif; }
    .gm-custom-grid button:nth-child(-n+16) { margin-bottom:12px; }
    .gm-custom-grid button:is(:hover,:focus-visible) { outline:2px solid #0b57d0; z-index:1; }
    .gm-custom-grid button[aria-pressed=true]::after { content:"✓"; }
    .gm-color-fields input { width:144px; box-sizing:border-box; font:14px monospace; padding:6px 8px; margin:0; border:1px solid #8889; border-radius:5px; }
    .gm-color-fields input[aria-invalid=true] { border-color:#d93025; }
    .gm-color-actions { display:flex; justify-content:flex-end; gap:8px; padding-top:16px; }
    .gm-color-actions button { margin:0; padding:10px 20px; border:0; border-radius:22px; background:transparent; color:var(--link-color,#0b57d0); font:inherit; cursor:pointer; }
    .gm-color-actions button:last-child { background:#0b57d0; color:white; }
    .gm-color-actions button:disabled { opacity:.45; cursor:default; }
    .gm-color-editor [role=alert] { color:var(--text-color-error,#c5221f); }
    .gm-label-colors { display:grid; grid-template-columns:repeat(6,20px); gap:4px; padding:0 48px 2px; }
    .gm-label-colors button { appearance:none; box-sizing:border-box; width:20px; min-width:20px; max-width:20px; height:20px; min-height:20px; padding:0; margin:0; border:1px solid color-mix(in srgb,currentColor 15%,transparent); border-radius:50%; font:400 14px/18px Arial,sans-serif !important; text-shadow:none; cursor:pointer; }
    .gm-label-colors button:hover,.gm-label-colors button:focus-visible { outline:2px solid var(--layout-color-0,#202124); outline-offset:1px; }
    .gm-label-colors button[aria-pressed=true] { font-size:17px !important; }
    .gm-label-surfaces > .gm-label-palette {
      z-index:1;
      margin-inline-start:-2px;
      min-width:236px;
      padding:4px 0 6px;
      box-shadow:0 2px 5px rgb(60 64 67 / 25%),0 6px 14px rgb(60 64 67 / 20%);
    }
    .gm-sidebar-label-menu > [aria-checked=true]::before { content:"✓"; position:absolute; inset-inline-start:18px; font-size:17px; }
    .gm-sidebar-label-menu > .gm-color-trigger::before { content:"a"; font:400 14px/20px Arial,sans-serif; position:absolute; inset-inline-start:16px; width:20px; text-align:center; border-radius:50%; background:var(--gm-sample-bg); color:var(--gm-sample-fg); }
    .gm-sidebar-label-menu > .gm-color-trigger::after { content:""; position:absolute; inset-inline-end:30px; top:12px; border:4px solid transparent; border-inline-start-color:currentColor; }
    .gm-sidebar-label-menu > .gm-color-trigger[aria-expanded=true] { background:var(--layout-background-2,#eee); }
    .gm-sidebar-label-menu form button { margin-inline-end:8px; padding:6px 12px; font:inherit; }
  `;doc.head.append(style);
  function tag(){const item=service.getAllTags().find(t=>t.key===currentKey);if(!item)throw new Error(gmText("This label no longer exists."));return item;}
  function targets(){
    const all=service.getAllTags(),items=currentKeys.map(key=>all.find(item=>item.key===key));
    if(items.some(item=>!item))throw new Error(gmText("A selected label no longer exists."));
    return items;
  }
  function apply(changes){applyBulkLabelChanges(service,prefs,currentKeys,changes);panel.hidePopup();}
  function text(value){const node=doc.createElement('p');gmBindAction(node,'textContent',value);content.append(node);return node;}
  function failure(error){const node=text(error.message || gmText("The label could not be updated."));node.setAttribute('role','alert');}
  function button(label, action, container = content) {
    const node = doc.createElement('button');
    node.type = 'button';
    gmBindAction(node, 'textContent', label);
    node.addEventListener('click', () => {
      try {
        action();
      } catch (error) {
        failure(error);
      }
    });
    container.append(node);
    return node;
  }
  function separator(){content.append(doc.createElement('hr'));}
  let colorButton;
  function hideColors() {
    palette.hidden = true;
    palette.replaceChildren();
    colorButton?.setAttribute('aria-expanded', 'false');
  }
  content.addEventListener('pointerover', event => {
    if (event.target !== content && event.target !== colorButton) hideColors();
  });
  function home(){
    hideColors();
    const item=tag(),items=targets(),bulk=items.length>1;content.replaceChildren();gmBindAttribute(panel, 'aria-label', () => bulk?gmText("Options for $1 selected labels", items.length):gmText("Options for $1", item.tag));
    if(bulk)text(gmText("$1 selected labels", items.length));
    colorButton = button(gmText("Label color"), () => colors(true));
    colorButton.className = 'gm-color-trigger';
    const sample = item.color ? chipColors(item.color, item.key) : {background:'#eee', foreground:'#202124'};
    colorButton.style.setProperty('--gm-sample-bg', sample.background);
    colorButton.style.setProperty('--gm-sample-fg', sample.foreground);
    colorButton.setAttribute('aria-haspopup', 'true');
    colorButton.setAttribute('aria-expanded', 'false');
    colorButton.addEventListener('pointerenter', () => colors(false));
    colorButton.addEventListener('keydown', event => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        colors(true);
      }
    });
    separator();text(gmText("In label list"));
    const modes=sidebarLabelModes(prefs),mode=items.every(item=>(modes.get(item.key) || 'show')===(modes.get(currentKey) || 'show'))?(modes.get(currentKey) || 'show'):null;
    for(const [title,value] of [[gmText("Show"),'show'],[gmText("Show if unread"),'unread'],[gmText("Hide"),'hide']]){
      const node=button(title,()=>apply({sidebar:value}));
      gmBindAttribute(node, 'aria-label', () => gmText("$1 in label list", title));node.setAttribute('role','menuitemradio');node.setAttribute('aria-checked',String(mode===value));
    }
    separator();text(gmText("In message list"));
    const hiddenKeys=hiddenMessageLabelKeys(prefs),hidden=items.every(item=>hiddenKeys.has(item.key)===hiddenKeys.has(currentKey))?hiddenKeys.has(currentKey):null;
    for(const [title,hide] of [[gmText("Show"),false],[gmText("Hide"),true]]){
      const node=button(title,()=>apply({messageHidden:hide}));
      node.setAttribute('aria-label',title);node.setAttribute('role','menuitemradio');node.setAttribute('aria-checked',String(hidden===hide));
    }
    separator();button(bulk?gmText("Edit selected labels…"):gmText("Edit"),()=>bulk?bulkEditor():editor(false));if(bulk)return;button(gmText("Remove label"),()=>{
      const item=tag();
      if(!Services.prompt.confirm(win.top,gmText("Remove label"),gmText("Remove “$1”? Emails and sublabels will be kept.", item.tag)))return;
      const custom = savedLabelColors(prefs);
      if (custom.length) prefs.setStringPref(CUSTOM_LABEL_COLORS, JSON.stringify(custom));
      service.deleteKey(currentKey);prefs.clearUserPref(LABEL_TEXT_PREF + currentKey);panel.hidePopup();
    });button(gmText("Add sublabel"),()=>editor(true));
  }
  function colors(focus) {
    if (palette.hidden) {
      palette.replaceChildren();
      renderPalette();
      palette.style.marginTop = colorButton.offsetTop + 'px';
      palette.hidden = false;
      colorButton.setAttribute('aria-expanded', 'true');
    }
    if (focus) palette.querySelector('button')?.focus();
  }
  function renderPalette() {
    const items = targets();
    const heading = doc.createElement('p');
    gmBindValue(heading, 'textContent', () => gmText("Label color"));
    palette.append(heading);
    const grid = doc.createElement('div');
    grid.className = 'gm-label-colors';
    palette.append(grid);
    grid.setAttribute('role','group');gmBindAttribute(grid, 'aria-label', () => gmText("Label colors"));
    const custom = savedLabelColors(prefs).map(pair => [pair.slice(0, 7), pair.slice(7)]);
    for (const [color, foreground] of [...labelPresets, ...custom]) {
      const node=doc.createElement('button');node.type='button';
      node.style.backgroundColor=color;node.style.color=foreground;
      gmBindValue(node, "title", () => gmText("Label color $1", color));gmBindAttribute(node, 'aria-label', () => gmText("Set label color $1", color));
      const selected = items.every(item => (item.color || '').toLowerCase() === color &&
        labelForeground(color, item.key) === foreground);
      node.textContent = selected ? '✓' : 'a';
      node.setAttribute('aria-pressed', String(selected));
      node.addEventListener('click',()=>{try{apply({color, foreground});}catch(error){failure(error);}});grid.append(node);
    }
    button(gmText("Add custom color"), customColors, palette);
    button(gmText("Remove color"), () => apply({color: ''}), palette);
  }
  const dialog = doc.createElement('dialog');
  dialog.className = 'gm-color-editor';
  dialog.setAttribute('aria-labelledby', 'gm-color-heading');
  doc.documentElement.append(dialog);
  dialog.addEventListener('keydown', event => event.stopPropagation());
  function customColors() {
    const item = tag();
    const keys = [...currentKeys];
    const color = normalizeLabelHex(item.color || '') || '#e7e7e7';
    const foreground = labelForeground(color, item.key) || (needsWhiteText(labelRGB(color)) ? '#ffffff' : '#000000');
    const pair = (color + foreground).toLowerCase();
    const expectedKeys = new Set(labelsUsingPair(service.getAllTags(), prefs, pair).map(tag => tag.key));
    const choice = {color, foreground};
    panel.hidePopup();
    dialog.replaceChildren();
    const heading = doc.createElement('h2');
    heading.id = 'gm-color-heading';
    heading.textContent = gmText("Add custom color");
    const row = doc.createElement('div');
    row.className = 'gm-color-preview';
    const preview = doc.createElement('span');
    preview.textContent = item.tag;
    preview.title = item.tag;
    row.append(preview, gmText("Preview label color"));
    const fields = doc.createElement('div');
    fields.className = 'gm-color-fields';
    const error = doc.createElement('div');
    error.setAttribute('role', 'alert');
    dialog.append(heading, row, fields);
    const override = doc.createElement('input');
    override.type = 'checkbox';
    if (keys.length === 1 && expectedKeys.has(item.key) && savedLabelColors(prefs).includes(pair)) {
      const label = doc.createElement('label');
      label.append(override, expectedKeys.size === 1
        ? gmText("Replace current custom color (1 label)")
        : gmText("Replace current custom color ($1 labels)", expectedKeys.size));
      dialog.append(label);
    }
    const actions = doc.createElement('div');
    actions.className = 'gm-color-actions';
    dialog.append(error, actions);
    button(gmText("Cancel"), () => dialog.close(), actions);
    const save = button(gmText("Apply"), () => {
      try {
        applyBulkLabelChanges(service, prefs, keys, {...choice, expectedKeys, replacePair: override.checked ? pair : undefined});
        dialog.close();
      } catch (failure) {
        error.textContent = failure.message;
      }
    }, actions);
    function update() {
      save.disabled = !choice.color || !choice.foreground;
      error.textContent = save.disabled ? gmText("Enter a HEX color such as #1a73e8.") : '';
      if (save.disabled) return;
      preview.style.backgroundColor = choice.color;
      preview.style.color = choice.foreground;
    }
    for (const [field, title] of [['color', gmText("Background color")], ['foreground', gmText("Text color")]]) {
      const column = doc.createElement('section');
      const caption = doc.createElement('strong');
      caption.textContent = title;
      const grid = doc.createElement('div');
      grid.className = 'gm-custom-grid';
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', title);
      const input = doc.createElement('input');
      input.type = 'text';
      input.spellcheck = false;
      input.maxLength = 32;
      input.addEventListener('paste', event => {
        // Reject the whole paste before the browser strips line breaks or truncates it.
        const pasted = event.clipboardData?.getData('text/plain') || '';
        if (pasted.length > input.maxLength || /[\r\n]/.test(pasted) ||
            input.value.length - (input.selectionEnd - input.selectionStart) + pasted.length > input.maxLength) {
          event.preventDefault();
          input.value = '';
          sync();
        }
      });
      input.value = choice[field];
      input.setAttribute('aria-label', title + ' HEX');
      column.append(caption, grid, input);
      fields.append(column);
      function sync() {
        choice[field] = normalizeLabelHex(input.value);
        input.setAttribute('aria-invalid', String(!choice[field]));
        for (const swatch of grid.children) {
          swatch.setAttribute('aria-pressed', String(swatch.title === choice[field]));
        }
        update();
      }
      input.addEventListener('input', sync);
      input.addEventListener('blur', () => { if (choice[field]) input.value = choice[field]; });
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) save.click();
      });
      for (const value of labelPalette) {
        const swatch = doc.createElement('button');
        swatch.type = 'button';
        swatch.style.backgroundColor = value;
        swatch.style.color = needsWhiteText(labelRGB(value)) ? '#fff' : '#000';
        swatch.title = value;
        swatch.setAttribute('aria-label', title + ' ' + value);
        swatch.addEventListener('click', () => {
          input.value = value;
          sync();
        });
        grid.append(swatch);
      }
      sync();
    }
    dialog.showModal();
    fields.querySelector('input').focus();
  }
  function bulkEditor(){
    hideColors();
    const tags=service.getAllTags(),items=targets();content.replaceChildren();button(gmText("‹ Back"),home);
    text(gmText("Edit $1 labels", items.length));text(gmText("Unchanged fields keep each label’s current value. Moving a parent also moves its descendants; color and visibility affect only selected labels."));
    const form=doc.createElement('form');content.append(form);
    function select(label,options){
      const wrap=doc.createElement('label');gmBindAction(wrap,'textContent',label);wrap.style.display='block';
      const node=doc.createElement('select');node.setAttribute('aria-label',label);node.style.cssText='display:block;width:100%;margin:6px 0 12px;font:inherit;color:inherit;background:var(--layout-background-0,#fff);';
      for(const [value,title] of options){const option=doc.createElement('option');option.value=value;if(/^\d+$/.test(value))option.textContent=title;else gmBindAction(option,'textContent',title);node.append(option);}
      wrap.append(node);form.append(wrap);return node;
    }
    const parents=tags.filter(parent=>!items.some(item=>parent.key===item.key || parent.tag.startsWith(item.tag+'/')));
    const parent=select(gmText("Parent label"),[['keep',gmText("Keep current parents")],['root',gmText("No parent (top level)")],...parents.map((tag,index)=>[String(index),tag.tag])]);
    const colorMode=select(gmText("Label color"),[['keep',gmText("Keep current colors")],['set',gmText("Set the same color")],['remove',gmText("Remove color")]]);
    const color=doc.createElement('input');color.type='color';color.value=/^#[0-9a-f]{6}$/i.test(items[0].color)?items[0].color:'#5f6368';gmBindAttribute(color, 'aria-label', () => gmText("Bulk label color"));color.hidden=true;form.append(color);
    colorMode.addEventListener('change',()=>{color.hidden=colorMode.value!=='set';});
    const sidebar=select(gmText("In label list"),[['keep',gmText("Keep current visibility")],['show',gmText("Show")],['unread',gmText("Show if unread")],['hide',gmText("Hide")]]);
    const message=select(gmText("In message list"),[['keep',gmText("Keep current visibility")],['show',gmText("Show")],['hide',gmText("Hide")]]);
    const preview=doc.createElement('p');preview.setAttribute('aria-live','polite');form.append(preview);
    const cancel=doc.createElement('button');cancel.type='button';gmBindValue(cancel, "textContent", () => gmText("Cancel"));cancel.addEventListener('click',()=>panel.hidePopup());
    const save=doc.createElement('button');save.type='submit';gmBindValue(save, "textContent", () => gmText("Apply to selected labels"));form.append(cancel,save);
    function changes(){return {
      parentKey:parent.value==='keep'?undefined:parent.value==='root'?null:parents[Number(parent.value)]?.key,
      color:colorMode.value==='keep'?undefined:colorMode.value==='remove'?'':color.value,
      sidebar:sidebar.value==='keep'?undefined:sidebar.value,
      messageHidden:message.value==='keep'?undefined:message.value==='hide'
    };}
    function review(){
      try{
        const plan=bulkLabelMovePlan(service.getAllTags(),currentKeys,changes().parentKey);
        gmBindValue(preview, "textContent", () => plan.length?plan.map(item=>`${item.before} → ${item.after}`).join('\n'):gmText("Label paths will stay unchanged."));
        preview.style.cssText='white-space:pre-wrap;max-height:140px;overflow:auto;margin-inline:0;';save.disabled=Object.values(changes()).every(value=>value===undefined);
      }catch(error){preview.textContent=error.message;save.disabled=true;}
    }
    form.addEventListener('change',review);review();
    form.addEventListener('submit',event=>{event.preventDefault();try{applyBulkLabelChanges(service,prefs,currentKeys,changes());panel.hidePopup();}catch(error){failure(error);}});
    parent.focus();
  }

  function editor(child){
    hideColors();
    const item=tag();content.replaceChildren();button(gmText("‹  Back"),home);text(child?gmText("New sublabel"):gmText("Edit label"));
    text(child?gmText("Nest label under: $1", item.tag):gmText("Changing this path also updates its sublabels."));
    const form=doc.createElement('form'),label=doc.createElement('label'),input=doc.createElement('input');
    gmBindValue(label, "textContent", () => child?gmText("Label name"):gmText("Full label path"));input.type='text';input.value=child?'':item.tag;gmBindAttribute(input, 'aria-label', () => child?gmText("Sublabel name"):gmText("Full label path"));label.append(input);form.append(label);
    if(!child){
      const parentLabel=doc.createElement('label'),parent=doc.createElement('select');
      gmBindValue(parentLabel,'textContent',()=>gmText("Select parent label"));
      const root=doc.createElement('option');root.value='';gmBindValue(root,'textContent',()=>gmText("No parent (top level)"));parent.append(root);
      const parents=service.getAllTags()
        .filter(candidate=>candidate.key!==item.key && !candidate.tag.startsWith(item.tag+'/'))
        .sort((a,b)=>a.tag.localeCompare(b.tag,undefined,{numeric:true}));
      for(const candidate of parents){
        const option=doc.createElement('option');option.value=candidate.tag;option.textContent=candidate.tag;parent.append(option);
      }
      const syncParent=()=>{
        const path=input.value.trim();
        const parentPath=path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';
        const match=parents.find(candidate=>candidate.tag===parentPath);
        parent.value=match?.tag || '';
      };
      syncParent();
      input.addEventListener('input',syncParent);
      parent.addEventListener('change',()=>{
        const name=input.value.trim().split('/').pop();
        input.value=parent.value?`${parent.value}/${name}`:name;
      });
      parentLabel.append(parent);form.append(parentLabel);
    }
    const save=doc.createElement('button');save.type='submit';gmBindValue(save, "textContent", () => child?gmText("Create"):gmText("Save"));const cancel=doc.createElement('button');cancel.type='button';gmBindValue(cancel, "textContent", () => gmText("Cancel"));cancel.addEventListener('click',()=>panel.hidePopup());form.append(cancel,save);content.append(form);
    form.addEventListener('submit',event=>{event.preventDefault();try{
      const current=tag(),tags=service.getAllTags();
      if(child)service.addTag(nestedLabelName(input.value,current.tag,tags),'','');
      else renameNativeLabel(tags,currentKey,input.value,service);
      panel.hidePopup();
    }catch(error){failure(error);}});input.focus();
  }
  panel.addEventListener('keydown', event => {
    if (!palette.hidden && ['ArrowLeft', 'Escape'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      hideColors();
      colorButton.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      panel.hidePopup();
    }
  });
  panel.addEventListener('popuphidden',event=>{if(event.target!==panel)return;hideColors();for(const node of buttons)node.setAttribute('aria-expanded','false');});
  panel.addEventListener('popupshown',event=>{if(event.target===panel)content.querySelector('button')?.focus();});
  return {prune(){for(const node of buttons)if(node.isConnected===false){node.remove();buttons.delete(node);}},decorate(row,item){
    const existing=row.querySelector(':scope > .container > .gm-label-more');if(existing){gmBindAttribute(existing, 'aria-label', () => gmText("Options for $1", item.tag));return;}
    const more=doc.createElement('button');more.type='button';more.className='gm-label-more';more.textContent='⋮';gmBindAttribute(more, 'aria-label', () => gmText("Options for $1", item.tag));more.setAttribute('aria-haspopup','true');more.setAttribute('aria-expanded','false');
    more.addEventListener('mousedown',event=>event.stopPropagation());
    more.addEventListener('keydown',event=>{if(['Enter',' ','ArrowDown'].includes(event.key)){event.preventDefault();event.stopPropagation();more.click();}});
    more.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      currentKey = row.dataset.tagKey;
      currentKeys = selectedSidebarLabelKeys(doc.getElementById('folderTree'), row);
      try {
        home();
        more.setAttribute('aria-expanded', 'true');
        panel.openPopup(more, 'after_start', -12, -10, false, false);
      } catch (error) {
        console.error(error);
      }
    });
    row.querySelector(':scope > .container').append(more);buttons.add(more);
  },close(){dialog.remove();panel.hidePopup();panel.remove();style.remove();for(const more of buttons)more.remove();buttons.clear();}};
}
