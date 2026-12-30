// Google Material Icons: mark_email_unread (outlined), Apache-2.0.
// See icons/LICENSE-material-icons.txt.
const MATERIAL_MARK_EMAIL_UNREAD = 'M22,8.98V18c0,1.1-0.9,2-2,2H4c-1.1,0-2-0.9-2-2L2.01,6C2.01,4.9,2.9,4,4,4h10.1C14.04,4.32,14,4.66,14,5s0.04,0.68,0.1,1 H4l8,5l3.67-2.29c0.47,0.43,1.02,0.76,1.63,0.98L12,13L4,8v10h16V9.9C20.74,9.75,21.42,9.42,22,8.98z M16,5c0,1.66,1.34,3,3,3 s3-1.34,3-3s-1.34-3-3-3S16,3.34,16,5z';
/* Read-only presentation of existing Thunderbird tags. No message-body reads,
 * writes, network requests, separate tag store, or tab/session modifications.
 */
function assignedTags(header, tags) {
  const keys = new Set((header.getStringProperty("keywords") || "").split(/\s+/));
  if (header.label) keys.add(`$label${header.label}`);
  return tags.filter(tag => keys.has(tag.key));
}

function labelForeground(color, key) {
  if (!key || !color || typeof Services === 'undefined') return '';
  const pair = Services.prefs.getStringPref(LABEL_TEXT_PREF + key, '');
  return /^#[a-f0-9]{6}#[a-f0-9]{6}$/i.test(pair) && pair.startsWith(color.toLowerCase()) ? pair.slice(7) : '';
}

function labelRGB(color) {
  const valid = /^#[0-9a-f]{6}$/i.test(color || "");
  return valid ? [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16)) : [128,134,139];
}

function needsWhiteText(rgb) {
  const luminance=rgb.map(value=>{
    const channel=value/255;
    return channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4;
  }).reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);
  return luminance <= .179;
}

function chipColors(color, key) {
  const rgb = labelRGB(color);
  const background=`rgb(${rgb.join(', ')})`;
  const foreground = labelForeground(color, key) || (needsWhiteText(rgb) ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)');
  return {
    background:`light-dark(${background}, ${background})`,
    foreground:`light-dark(${foreground}, ${foreground})`
  };
}

function installInlineLabels(window = globalThis.window, MailServices = globalThis.MailServices, labelPrefs = null) {
  const doc = window.document;
  let disposed = false;
  let prototype, original, wrapped;
  let definitions=new Map(),revision=0,definitionSignature='',hiddenLabels=new Set(),equivalents=null;
  function readDefinitions(){
    const hidden=hiddenMessageLabelKeys(labelPrefs);
    const all=MailServices.tags.getAllTags(),visible=all.filter(tag=>!hidden.has(tag.key));
    const signature=JSON.stringify(visible.map(tag=>[tag.key,tag.tag,tag.color,labelForeground(tag.color,tag.key)]));
    if(signature===definitionSignature)return;
    definitionSignature=signature;hiddenLabels=hidden;equivalents=null;
    definitions=new Map(visible.map((tag,index)=>[tag.key,{tag,index}]));
    revision++;
  }
  const folderTree = doc.getElementById?.("folderTree");
  const rendered = new WeakMap();
  const style = doc.createElement("style");
  style.textContent = `
    #threadTree .subject-line {
      display: flex !important; align-items: center; min-width: 0;
      flex: 1 1 auto; overflow: hidden; column-gap: 0 !important;
      padding-inline-start: 0 !important;
      margin-inline-start: 0 !important;
      /* Betterbird draws native connectors as background images at the native
         indent. Our compact layout owns this gutter and its optional guides. */
      background-image: none !important;
    }
    /* The parent already has a twisty. Reserve one compact gutter only on
       child rows; native thread depth must not add another indent per level. */
    #threadTree tr:is([data-gm-thread-guide="middle"],[data-gm-thread-guide="end"]) .subject-line {
      padding-inline-start:22px !important;
    }
    #threadTree .subject-line > span:not(.gm-inline-labels) {
      flex: 1 1 0; overflow: hidden; text-overflow: ellipsis;
      white-space: nowrap; min-width: 32px;
      /* Own the spacing instead of inheriting Thunderbird's subject inset. */
      margin-inline: 0 !important; padding-inline: 0 !important;
    }
    #threadTree .subject-line > img { flex: 0 0 auto; }
    #threadTree .gm-inline-labels {
      /* Hover actions must truncate subject/preview, not move their origin
         by shrinking the preceding labels. Keep the existing width cap. */
      display: inline-flex; flex: 0 0 auto; max-width: 48%; gap: 4px;
      overflow: hidden; margin-inline: 0 !important; padding: 0 !important; align-items: center;
      font-weight: 400; vertical-align: middle;
    }
    #threadTree .gm-inline-label:last-child { margin-inline-end:6px !important; }
    /* Native state icons reserve space even when visibility:hidden. */
    #threadTree tr:not([data-properties~="new"]):not([data-properties~="replied"]):not([data-properties~="forwarded"]):not([data-properties~="redirected"]) .subject-line > img {
      display:none !important;
    }
    #threadTree .gm-inline-labels:empty { display:none !important; margin-inline:0 !important; }
    #threadTree .gm-inline-label {
      display: inline-block; flex: 0 0 auto; overflow: hidden;
      text-overflow: ellipsis; white-space: nowrap; max-width: 160px;
      font: 12px/16px var(--gm-ui-font, Arial, sans-serif); border-radius: 4px; padding: 1px 5px;
      box-sizing: border-box; text-align: center; text-indent: 0; vertical-align: middle;
      background: var(--gm-chip-bg); color: var(--gm-chip-fg);
    }
    @media (prefers-contrast) {
      #threadTree .gm-inline-label { background: Canvas; color: CanvasText; border: 1px solid CanvasText; }
    }
  `;
  doc.head.append(style);
  // userChrome.css is a USER sheet: its !important rules beat document styles.
  // Match that origin so the companion and installed column styles agree.
  const headerSheet = 'data:text/css;charset=utf-8,' + encodeURIComponent(`
    @-moz-document url("about:3pane") {
      :root #threadTree :is(#senderColButton, #subjectColButton) {
        font-size: inherit !important;
        text-shadow: none !important;
      }
    }
  `);
  const sheetUtils = window.windowUtils;
  if (sheetUtils) sheetUtils.loadSheetUsingURIString(headerSheet, Ci.nsIDOMWindowUtils.USER_SHEET);
  // Like Gmail, a closed conversation shows the labels of all its messages.
  function gmailRowLabels(header,index){
    const service=typeof thunderGUnifiedLabels==='undefined'?null:thunderGUnifiedLabels;
    if(!service)return [];
    const view=window.gDBView,closedThread=view.isContainer?.(index) && !view.isContainerOpen?.(index);
    const found=new Map();
    for(const message of closedThread?[header,...nativeThreadMessages(view,index)]:[header])
      for(const label of service.labelsFor(message))found.set(label.name,label);
    return [...found.values()];
  }
  function render(row) {
    const line = row.querySelector(".subject-line");
    if (!line) return;
    const existing=line.querySelector('.gm-inline-labels');
    if ((row.dataset.properties || "").split(" ").includes("dummy")) {existing?.remove();return;}
    let labels;
    try {
      const header = window.gDBView?.getMsgHdrAt(row.index);
      if (!header) {existing?.remove();return;}
      const keywords=header.getStringProperty('keywords') || '',legacy=header.label || 0;
      const activeKey=folderTree?.selectedRow?.dataset?.tagKey;
      const previous=rendered.get(row);
      const gmail=gmailRowLabels(header,row.index),gmailSignature=gmail.length?JSON.stringify([window.gFolder?.URI,gmail.map(label=>[label.name,label.folder?.URI,gmailLabelColor(unifiedLabelKey(label.path)),labelForeground(gmailLabelColor(unifiedLabelKey(label.path)),'gmail:'+unifiedLabelKey(label.path))])]):'';
      if(existing && previous?.revision===revision && previous.activeKey===activeKey && previous.keywords===keywords && previous.legacy===legacy && previous.gmailSignature===gmailSignature)return;
      const keys=new Set(keywords.split(/\s+/));
      if(legacy)keys.add(`$label${legacy}`);
      if(activeKey)keys.delete(activeKey);
      // Look up only assigned keys, retaining Thunderbird's label order.
      labels=[...keys].map(key=>definitions.get(key)).filter(Boolean)
        .sort((a,b)=>a.index-b.index).map(item=>item.tag);
      if(gmail.length){
        // Match hidden and open labels too, so their Gmail twins stay out.
        const tags=MailServices.tags.getAllTags();
        labels=mergeMessageLabels(labels,gmail,equivalents ||= labelEquivalents(tags))
          .filter(label=>label.key!==activeKey && !hiddenLabels.has(label.key) && label.gmail?.folder?.URI!==(window.gFolder?.URI || ''));
      }
      const signature=JSON.stringify(labels.map(tag=>[tag.key,tag.tag,tag.color,labelForeground(tag.color,tag.key),tag.assigned,tag.gmail?.folder?.URI]));
      rendered.set(row,{revision,activeKey,keywords,legacy,gmailSignature,signature});
      if(existing && previous?.signature===signature)return;
    } catch (_) {existing?.remove();return;}
    if (!labels.length) {existing?.remove();return;}
    existing?.remove();
    const container = doc.createElement("span");
    container.className = "gm-inline-labels";
    gmBindAttribute(container, "aria-label", () => gmText("Labels: $1", labels.map(tag => tag.tag).join(", ")));
    container.title = labels.map(tag => tag.tag).join(", ");
    for (const tag of labels) {
      const chip = doc.createElement("span");
      chip.className = "gm-inline-label";
      chip.textContent = tag.tag;
      chip.title = tag.tag;
      if(tag.assigned===false)bindUnifiedLabelNavigation(chip,tag,window);else bindLabelNavigation(chip,tag,window);
      const colors = chipColors(tag.color, tag.key);
      chip.style.setProperty("--gm-chip-bg", colors.background);
      chip.style.setProperty("--gm-chip-fg", colors.foreground);
      container.append(chip);
    }
    // Keep the native subject span first for Thunderbird's fillRow querySelector.
    // Visually order chips before the native subject without replacing it.
    container.style.order = "-1";
    line.append(container);
  }
  const refresh = () => {
    readDefinitions();
    for (const row of doc.querySelectorAll("#threadTree tr.table-layout")) render(row);
  };
  window.addEventListener("folderURIChanged",refresh);
  window.addEventListener("gm-labels-written",refresh);
  window.customElements.whenDefined("thread-row").then(() => {
    if (disposed) return;
    prototype = window.customElements.get("thread-row").prototype;
    original = prototype.fillRow;
    wrapped = function (...args) {
      const result = original.apply(this, args);
      try { render(this); } catch (error) { console.error(gmText("Inline labels:"), error); }
      return result;
    };
    prototype.fillRow = wrapped;
    refresh();
  });
  function close() {
    if (disposed) return;
    disposed = true;
    if (prototype?.fillRow === wrapped) prototype.fillRow = original;
    style.remove();
    if (sheetUtils) sheetUtils.removeSheetUsingURIString(headerSheet, Ci.nsIDOMWindowUtils.USER_SHEET);
    for (const node of doc.querySelectorAll(".gm-inline-labels")) node.remove();
    window.removeEventListener("folderURIChanged",refresh);
    window.removeEventListener("gm-labels-written",refresh);
    window.removeEventListener("unload", close);
  }
  window.addEventListener("unload", close, { once: true });
  return { refresh, close };
}

function commonLabelKeys(groups) {
  if(!groups.length)return new Set();
  const keys=new Set(groups[0].map(tag=>tag.key));
  for(const group of groups.slice(1)){
    const present=new Set(group.map(tag=>tag.key));
    for(const key of keys)if(!present.has(key))keys.delete(key);
  }
  return keys;
}
