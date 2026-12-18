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

const GM_FOLDER_LABEL_COLORS = ['#4285f4', '#0b8043', '#e67c73', '#f6bf26', '#8e24aa', '#039be5', '#f4511e', '#33b679', '#7986cb', '#d81b60'];

function gmFolderLabelColor(folder, mail = globalThis.MailServices, prefs = globalThis.Services?.prefs) {
  if (!folder) return null;
  const uri = folder.URI;
  try {
    const raw = prefs?.getStringPref?.('extensions.thunderg.folderLabelColors', '');
    if (raw && uri) {
      const saved = JSON.parse(raw);
      if (Object.prototype.hasOwnProperty.call(saved, uri)) return saved[uri] || '#5f6368';
    }
  } catch (_) { /* Ignore malformed color preference JSON. */ }
  const name = (folder.name || '').trim();
  if (!name) return GM_FOLDER_LABEL_COLORS[0];
  const lower = name.toLowerCase();
  for (const tag of mail?.tags?.getAllTags?.() || []) {
    const tagName = (tag.tag || '').trim().toLowerCase();
    const leaf = tagName.includes('/') ? tagName.slice(tagName.lastIndexOf('/') + 1) : tagName;
    if ((tagName === lower || leaf === lower) && /^#[0-9a-f]{6}$/i.test(tag.color || '')) {
      return tag.color;
    }
  }
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = ((hash * 31) + name.charCodeAt(i)) >>> 0;
  return GM_FOLDER_LABEL_COLORS[hash % GM_FOLDER_LABEL_COLORS.length];
}

function isGmailNonInboxSystemFolder(folder, flags = {}) {
  if (!folder || folder.isServer) return true;
  if (flags.Virtual && (folder.flags & flags.Virtual)) return true;
  if (flags.ImapNoselect && (folder.flags & flags.ImapNoselect)) return true;
  if (flags.Archive && folder.isSpecialFolder?.(flags.Archive, true)) return true;
  const excludedFlags =
    (flags.SentMail || 0) |
    (flags.Junk || 0) |
    (flags.Trash || 0) |
    (flags.Drafts || 0) |
    (flags.Templates || 0) |
    (flags.Queue || 0);
  if ((excludedFlags && folder.isSpecialFolder?.(excludedFlags, true)) || folder.name === 'Thunder-G Snoozed') {
    return true;
  }
  return Boolean(
    isGmailLabelServer(folder.server) &&
    /^(?:important|importanti|wichtig|importantes|starred|speciali|markiert|destacados|messages suivis)$/i.test(folder.name || '') &&
    (/\/(?:\[Gmail\]|\[Google Mail\]|%5BGmail%5D|%5BGoogle%20Mail%5D)\//i.test(folder.URI || '') || folder.parent?.isServer)
  );
}

function allMailFolderLabel(folder, flags = {}, translate = gmText) {
  if (!folder || folder.isServer) return null;
  if (flags.Inbox && folder.isSpecialFolder?.(flags.Inbox, false)) {
    return { key: 'inbox', label: translate('Inbox'), folder, URI: folder.URI, isInbox: true };
  }
  if (isGmailNonInboxSystemFolder(folder, flags)) return null;
  const root = folder.server?.rootFolder;
  const segments = [];
  let cur = folder, guard = 0;
  while (cur && !cur.isServer && cur !== root && guard++ < 32) {
    segments.unshift({ name: cur.localizedName || cur.name || '', folder: cur });
    cur = cur.parent;
  }
  if (segments.length > 1 && /^(?:\[Gmail\]|\[Google Mail\])$/i.test(segments[0].name)) segments.shift();
  if (segments.length > 1 && flags.Inbox && segments[0].folder?.isSpecialFolder?.(flags.Inbox, false)) segments.shift();
  const label = segments.map(item => item.name).filter(Boolean).join('/');
  if (!label) return null;
  const color = isGmailLabelServer(folder.server) ? gmFolderLabelColor(folder) : null;
  return { key: 'folder:' + folder.URI, label, folder, URI: folder.URI, isInbox: false, color };
}

function isGmailLabelServer(server) {
  if (!server) return false;
  if (server.isGMailServer) return true;
  const host = server.realHostName || server.hostName || '';
  if (/(?:^|\.)(?:gmail|googlemail)\.com$/i.test(host)) return true;
  const identity = `${server.username || ''} ${server.prettyName || ''} ${server.rootFolder?.URI || ''}`;
  return /@(?:gmail|googlemail)\.com\b/i.test(identity);
}

function collectGmailServerFolders(root) {
  if (!root) return [];
  if (root.descendants) return Array.from(root.descendants);
  const out = [], seen = new Set();
  function visit(parent) {
    for (const child of parent.subFolders || []) {
      if (!child || seen.has(child)) continue;
      seen.add(child);
      out.push(child);
      visit(child);
    }
  }
  visit(root);
  return out;
}

function isGmailSystemSubfolder(folder, flags = {}) {
  return Boolean(
    isGmailNonInboxSystemFolder(folder, flags) ||
    (flags.Inbox && folder.isSpecialFolder?.(flags.Inbox, false))
  );
}

function singleGmailLabelServer(headers = []) {
  const servers = new Set();
  for (const h of headers || []) {
    const server = h?.folder?.server;
    if (!server) return null;
    servers.add(server);
  }
  if (servers.size !== 1) return null;
  const [server] = servers;
  return isGmailLabelServer(server) ? server : null;
}

function gmailAccountLabelFolders(server, flags = {}, mail = globalThis.MailServices, prefs = globalThis.Services?.prefs) {
  if (!isGmailLabelServer(server) || !server?.rootFolder) return [];
  const compare = new Intl.Collator(undefined, { numeric: true }).compare;
  const items = [];
  for (const folder of collectGmailServerFolders(server.rootFolder)) {
    if (isGmailSystemSubfolder(folder, flags)) continue;
    const chip = allMailFolderLabel(folder, flags);
    if (!chip || chip.isInbox) continue;
    items.push({
      key: folder.URI,
      tag: chip.label,
      label: chip.label,
      folder,
      URI: folder.URI,
      color: chip.color || gmFolderLabelColor(folder, mail, prefs),
    });
  }
  return items.sort((a, b) => compare(a.label, b.label));
}

const optimisticGmailAdditions = new Map(); // folderURI -> Map<messageId, expiresAt>
const optimisticGmailRemovals = new Map(); // folderURI -> Map<messageId, expiresAt>

function markOptimisticGmailLabel(folderURI, messageId, add) {
  if (!folderURI || !messageId) return;
  invalidateGmailChipCache();
  const expiresAt = Date.now() + 15000;
  const addMap = optimisticGmailAdditions.get(folderURI) || new Map();
  const remMap = optimisticGmailRemovals.get(folderURI) || new Map();
  if (add) {
    addMap.set(messageId, expiresAt);
    optimisticGmailAdditions.set(folderURI, addMap);
    remMap.delete(messageId);
  } else {
    remMap.set(messageId, expiresAt);
    optimisticGmailRemovals.set(folderURI, remMap);
    addMap.delete(messageId);
  }
}

function hasOptimisticGmailLabel(map, folderURI, messageId) {
  const folderMap = map.get(folderURI);
  if (!folderMap || !messageId) return false;
  const expiresAt = folderMap.get(messageId);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    folderMap.delete(messageId);
    return false;
  }
  return true;
}

function gmailFolderHasMessage(folder, header) {
  if (!folder || !header) return false;
  const uri = folder.URI;
  const messageId = header.messageId;
  if (messageId && hasOptimisticGmailLabel(optimisticGmailRemovals, uri, messageId)) return false;
  if (header.folder === folder) return true;
  if (messageId && hasOptimisticGmailLabel(optimisticGmailAdditions, uri, messageId)) return true;
  if (!messageId) return false;
  try {
    return Boolean(folder.msgDatabase?.getMsgHdrForMessageID?.(messageId));
  } catch (_) {
    return false;
  }
}

function gmailFolderLabelState(folder, headers = []) {
  if (!folder || !headers?.length) return { checked: false, mixed: false };
  let count = 0;
  for (const header of headers) {
    if (gmailFolderHasMessage(folder, header)) count++;
  }
  return { checked: count === headers.length, mixed: count > 0 && count < headers.length };
}

function hasOtherGmailCopy(header, excludedFolder, flags = {}) {
  const server = header?.folder?.server;
  const messageId = header?.messageId;
  if (!server?.rootFolder || !messageId) return header?.folder && header.folder !== excludedFolder;
  for (const folder of collectGmailServerFolders(server.rootFolder)) {
    if (!folder || folder === excludedFolder || folder.isServer) continue;
    if (flags.Virtual && (folder.flags & flags.Virtual)) continue;
    if (flags.Trash && folder.isSpecialFolder?.(flags.Trash, true)) continue;
    if (flags.Junk && folder.isSpecialFolder?.(flags.Junk, true)) continue;
    if (gmailFolderHasMessage(folder, header)) return true;
  }
  return false;
}

let gmailCopyChain = Promise.resolve();

function copyMessagesAsync(copyService, srcFolder, list, targetFolder, msgWindow) {
  return new Promise(resolve => {
    if (!copyService?.copyMessages) {
      resolve(false);
      return;
    }
    let settled = false;
    const finish = ok => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const listener = {
      OnStartCopy() {},
      OnProgress() {},
      SetMessageKey() {},
      GetMessageId() {},
      OnStopCopy(status) {
        finish(status === 0 || status == null);
      },
    };
    try {
      copyService.copyMessages(srcFolder, list, targetFolder, false, listener, msgWindow, true);
      // Fallback in case a mock or synchronous implementation does not invoke OnStopCopy.
      if (typeof setTimeout === 'function') setTimeout(() => finish(true), 1500);
    } catch (error) {
      console.error('Thunder-G Gmail label copy failed:', error);
      finish(false);
    }
  });
}

function notifyGmailLabelChange(win, targetFolder, msgWindow, onDone) {
  try { targetFolder.updateFolder?.(msgWindow); } catch (_) { /* Ignore update errors. */ }
  const notify = () => {
    if (win?.dispatchEvent && win.CustomEvent) {
      win.dispatchEvent(new win.CustomEvent('gm-labels-written'));
    }
    onDone?.();
  };
  notify();
  if (typeof setTimeout === 'function') setTimeout(notify, 1000);
}

function applyGmailFolderLabel(
  headers = [],
  targetFolder,
  add,
  mail = globalThis.MailServices,
  flags = typeof Ci !== 'undefined' ? Ci.nsMsgFolderFlags || {} : {},
  win = globalThis.window,
  onDone = null
) {
  if (!targetFolder || !headers?.length) return false;
  const msgWindow = win?.msgWindow || null;
  if (add) {
    const bySource = new Map();
    const seenIds = new Set();
    for (const header of headers) {
      if (!header?.folder || header.folder === targetFolder) continue;
      if (header.messageId) {
        if (seenIds.has(header.messageId)) continue;
        seenIds.add(header.messageId);
        if (!hasOptimisticGmailLabel(optimisticGmailRemovals, targetFolder.URI, header.messageId)) {
          try {
            if (targetFolder.msgDatabase?.getMsgHdrForMessageID?.(header.messageId)) continue;
          } catch (_) { /* Copy if database check is unavailable. */ }
        }
      }
      if (!bySource.has(header.folder)) bySource.set(header.folder, []);
      bySource.get(header.folder).push(header);
    }
    if (!bySource.size) return false;
    const batches = [...bySource.entries()];
    gmailCopyChain = gmailCopyChain.then(async () => {
      let copiedAny = false;
      for (const [srcFolder, list] of batches) {
        if (!list.length) continue;
        const ok = await copyMessagesAsync(mail?.copy, srcFolder, list, targetFolder, msgWindow);
        if (ok) copiedAny = true;
      }
      if (copiedAny) {
        for (const [, list] of batches) {
          for (const h of list) markOptimisticGmailLabel(targetFolder.URI, h.messageId, true);
        }
        notifyGmailLabelChange(win, targetFolder, msgWindow, onDone);
      }
    });
    return true;
  }
  const toDelete = [];
  const seenKeys = new Set();
  for (const header of headers) {
    if (!header) continue;
    let targetHdr = header.folder === targetFolder ? header : null;
    if (!targetHdr && header.messageId) {
      try {
        targetHdr = targetFolder.msgDatabase?.getMsgHdrForMessageID?.(header.messageId) || null;
      } catch (_) {
        targetHdr = null;
      }
    }
    if (!targetHdr) continue;
    if (!hasOtherGmailCopy(targetHdr, targetFolder, flags)) continue;
    const dedupKey = `${targetHdr.messageKey}:${targetHdr.messageId || ''}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    toDelete.push(targetHdr);
  }
  if (!toDelete.length) return false;
  for (const h of toDelete) markOptimisticGmailLabel(targetFolder.URI, h.messageId, false);
  targetFolder.deleteMessages?.(toDelete, msgWindow, true, false, null, false);
  notifyGmailLabelChange(win, targetFolder, msgWindow, onDone);
  return true;
}

const gmailChipCache = new Map(); // serverKey|messageId -> { at, chips }
const GMAIL_CHIP_CACHE_TTL_MS = 3000;

function invalidateGmailChipCache() {
  gmailChipCache.clear();
}

function gmailAssociatedLabelChips(header, flags = {}, translate = gmText) {
  const messageId = header?.messageId;
  const server = header?.folder?.server;
  if (!messageId || !isGmailLabelServer(server) || !server?.rootFolder) return [];
  const cacheKey = `${server.key || server.rootFolder.URI}|${header.folder.URI}|${messageId}`;
  const cached = gmailChipCache.get(cacheKey);
  if (cached && (Date.now() - cached.at) < GMAIL_CHIP_CACHE_TTL_MS) return cached.chips;
  const chips = [];
  const seen = new Set();
  for (const folder of collectGmailServerFolders(server.rootFolder)) {
    if (!folder || folder.isServer) continue;
    if (flags.Virtual && (folder.flags & flags.Virtual)) continue;
    if (flags.ImapNoselect && (folder.flags & flags.ImapNoselect)) continue;
    const chip = allMailFolderLabel(folder, flags, translate);
    if (!chip) continue;
    if (/^(?:important|importanti|wichtig|importantes|starred|speciali|markiert|destacados|messages suivis)$/i.test(folder.name || '') &&
        (/\/(?:\[Gmail\]|\[Google Mail\]|%5BGmail%5D|%5BGoogle%20Mail%5D)\//i.test(folder.URI || '') || folder.parent?.isServer)) {
      continue;
    }
    if (folder !== header.folder && !gmailFolderHasMessage(folder, header)) continue;
    const key = chip.URI || chip.label;
    if (!seen.has(key)) {
      seen.add(key);
      chips.push(chip);
    }
  }
  if (gmailChipCache.size > 500) gmailChipCache.clear();
  gmailChipCache.set(cacheKey, { at: Date.now(), chips });
  return chips;
}

function derivedRowFolderChips(row, header, view, flags = {}, translate = gmText) {
  const messages = [];
  try {
    if (view?.isContainer?.(row?.index) && !view.isContainerOpen?.(row.index)) {
      const thread = view.getThreadContainingIndex?.(row.index);
      for (let i = 0; i < (thread?.numChildren || 0); i++) messages.push(thread.getChildHdrAt(i));
    }
  } catch (_) { /* Unavailable thread summary falls back to the row header. */ }
  if (!messages.length && header) messages.push(header);
  let inboxChip = null;
  const custom = new Map();
  for (const msg of messages) {
    const candidates = [
      allMailFolderLabel(msg?.folder, flags, translate),
      ...gmailAssociatedLabelChips(msg, flags, translate),
    ];
    for (const chip of candidates) {
      if (!chip) continue;
      if (chip.isInbox) inboxChip ||= chip;
      else if (!custom.has(chip.URI || chip.label)) custom.set(chip.URI || chip.label, chip);
    }
  }
  const compare = new Intl.Collator(undefined, { numeric: true }).compare;
  return [
    ...(inboxChip ? [inboxChip] : []),
    ...[...custom.values()].sort((a, b) => compare(a.label, b.label)),
  ];
}

function installInlineLabels(window = globalThis.window, MailServices = globalThis.MailServices, labelPrefs = null, options = {}) {
  const doc = window.document;
  const isAllMailFolder = options.isAllMailFolder || (() => false);
  const folderFlags = options.folderFlags || (typeof Ci !== 'undefined' && Ci.nsMsgFolderFlags) || {};
  let disposed = false, refreshFrame = null;
  let prototype, original, wrapped;
  let definitions=new Map(),revision=0,definitionSignature='';
  function readDefinitions(){
    const hidden=hiddenMessageLabelKeys(labelPrefs);
    const visible=MailServices.tags.getAllTags().filter(tag=>!hidden.has(tag.key));
    const signature=JSON.stringify(visible.map(tag=>[tag.key,tag.tag,tag.color,labelForeground(tag.color,tag.key)]));
    if(signature===definitionSignature)return;
    definitionSignature=signature;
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
  function render(row) {
    const line = row.querySelector(".subject-line");
    if (!line) return;
    const existing=line.querySelector('.gm-inline-labels');
    if ((row.dataset.properties || "").split(" ").includes("dummy")) {existing?.remove();return;}
    let labels, folderChips = [];
    try {
      const header = window.gDBView?.getMsgHdrAt(row.index);
      if (!header) {existing?.remove();return;}
      const keywords=header.getStringProperty('keywords') || '',legacy=header.label || 0;
      const activeKey=folderTree?.selectedRow?.dataset?.tagKey;
      const folderURI = header.folder?.URI || '';
      const currentURI = window.gFolder?.URI || '';
      const isVirtualView = Boolean(
        isAllMailFolder(window.gFolder) ||
        (folderFlags.Virtual && (window.gFolder?.flags & folderFlags.Virtual))
      );
      const collapsedThread = Boolean(window.gDBView?.isContainer?.(row.index) && !window.gDBView?.isContainerOpen?.(row.index));
      const previous=rendered.get(row);
      if(existing && !collapsedThread && previous?.revision===revision && previous.activeKey===activeKey && previous.keywords===keywords && previous.legacy===legacy && previous.currentURI===currentURI && previous.folderURI===folderURI)return;
      if (isVirtualView || currentURI) {
        folderChips = derivedRowFolderChips(row, header, window.gDBView, folderFlags)
          .filter(chip => isVirtualView || chip.URI !== currentURI);
      }
      const keys=new Set(keywords.split(/\s+/));
      if(legacy)keys.add(`$label${legacy}`);
      if(activeKey)keys.delete(activeKey);
      // Look up only assigned keys, retaining Thunderbird's label order.
      labels=[...keys].map(key=>definitions.get(key)).filter(Boolean)
        .sort((a,b)=>a.index-b.index).map(item=>item.tag);
      const signature=JSON.stringify([
        folderChips.map(chip=>[chip.key,chip.label,chip.color || null]),
        labels.map(tag=>[tag.key,tag.tag,tag.color,labelForeground(tag.color,tag.key)])
      ]);
      rendered.set(row,{revision,activeKey,keywords,legacy,currentURI,folderURI,signature});
      if(existing && previous?.signature===signature)return;
    } catch (_) {existing?.remove();return;}
    if (!folderChips.length && !labels.length) {existing?.remove();return;}
    existing?.remove();
    const container = doc.createElement("span");
    container.className = "gm-inline-labels";
    const names = [...folderChips.map(chip => chip.label), ...labels.map(tag => tag.tag)];
    gmBindAttribute(container, "aria-label", () => gmText("Labels: $1", names.join(", ")));
    container.title = names.join(", ");
    for (const folderChip of folderChips) {
      const chip = doc.createElement("span");
      chip.className = folderChip.isInbox ? "gm-inline-label gm-folder-chip gm-inbox-chip" : "gm-inline-label gm-folder-chip";
      chip.textContent = folderChip.label;
      chip.title = folderChip.label;
      if (typeof bindFolderNavigation === 'function') bindFolderNavigation(chip, folderChip, window);
      if (folderChip.color && !folderChip.isInbox) {
        const colors = chipColors(folderChip.color);
        chip.style.setProperty("--gm-chip-bg", colors.background);
        chip.style.setProperty("--gm-chip-fg", colors.foreground);
      } else {
        chip.style.setProperty("--gm-chip-bg", "light-dark(#e0e3e1, #444746)");
        chip.style.setProperty("--gm-chip-fg", "light-dark(#444746, #e0e3e1)");
      }
      container.append(chip);
    }
    for (const tag of labels) {
      const chip = doc.createElement("span");
      chip.className = "gm-inline-label";
      chip.textContent = tag.tag;
      chip.title = tag.tag;
      bindLabelNavigation(chip,tag,window);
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
    revision++;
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
  const mfnFlags = typeof Ci !== 'undefined' && Ci.nsIMsgFolderNotificationService
    ? (Ci.nsIMsgFolderNotificationService.msgsMoveCopyCompleted | Ci.nsIMsgFolderNotificationService.folderRenamed)
    : 0;
  const folderListener = {
    msgsMoveCopyCompleted() { scheduleRefresh(); },
    folderRenamed() { scheduleRefresh(); },
  };
  function scheduleRefresh() {
    if (disposed || !isAllMailFolder(window.gFolder)) return;
    if (typeof window.requestAnimationFrame !== 'function') { refresh(); return; }
    if (refreshFrame !== null) return;
    refreshFrame = window.requestAnimationFrame(() => {
      refreshFrame = null;
      if (!disposed) refresh();
    });
  }
  if (mfnFlags && MailServices?.mfn?.addListener) MailServices.mfn.addListener(folderListener, mfnFlags);
  function close() {
    if (disposed) return;
    disposed = true;
    if (refreshFrame !== null && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(refreshFrame);
    refreshFrame = null;
    if (mfnFlags && MailServices?.mfn?.removeListener) MailServices.mfn.removeListener(folderListener);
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
