/* Gmail-style message context menu (#mailContext) for Thunderbird. */

const GM_CONTEXT_MENU_ICONS = {
  reply: "M760-200v-160q0-50-35-85t-85-35H273l144 144-57 56-240-240 240-240 57 56-144 144h367q83 0 141.5 58.5T840-360v160h-80Z",
  reply_all: "M360-240 120-480l240-240 56 58-182 182 182 182-56 58Zm240 0L360-480l240-240 56 58-142 142h146q83 0 141.5 58.5T860-320v120h-80v-120q0-50-35-85t-85-35H514l142 142-56 58Z",
  forward: "M647-440H160v-80h487L423-744l57-56 320 320-320 320-57-56 224-224Z",
  attach_file: "M720-330q0 104-73 177T470-80q-104 0-177-73t-73-177v-370q0-75 52.5-127.5T400-880q75 0 127.5 52.5T580-700v350q0 46-32 78t-78 32q-46 0-78-32t-32-78v-370h80v370q0 13 8.5 21.5T470-320q13 0 21.5-8.5T500-350v-350q-1-42-29.5-71T400-800q-42 0-71 29t-29 71v370q-1 71 49 120.5T470-160q70 0 119-49.5T640-330v-390h80v390Z",
  archive: "m480-240 160-160-56-56-64 64v-168h-80v168l-64-64-56 56 160 160ZM200-640v440h560v-440H200Zm0 520q-33 0-56.5-23.5T120-200v-499q0-14 4.5-27t13.5-24l50-61q11-14 27.5-21.5T250-840h460q18 0 34.5 7.5T772-811l50 61q9 11 13.5 24t4.5 27v499q0 33-23.5 56.5T760-120H200Zm16-600h528l-34-40H250l-34 40Zm264 300Z",
  move_to_inbox: "M200-120q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h560q33 0 56.5 23.5T840-760v560q0 33-23.5 56.5T760-120H200Zm0-80h560v-120H640q-30 38-71.5 59T480-240q-47 0-88.5-21T320-320H200v120Zm280-120q38 0 69-22t43-58h168v-360H200v360h168q12 36 43 58t69 22ZM480-400 320-560l56-58 64 64v-166h80v166l64-64 56 58-160 160Z",
  report: "M330-120 120-330v-300l210-210h300l210 210v300L630-120H330Zm36-80h228l166-166v-228L594-760H366L200-594v228l166 166Zm114-120q17 0 28.5-11.5T520-360q0-17-11.5-28.5T480-400q-17 0-28.5 11.5T440-360q0 17 11.5 28.5T480-320Zm-40-120h80v-200h-80v200Zm40-40Z",
  report_off: "M820-28 692-156l-62 36H330L120-330v-300l36-62L28-820l56-56L876-84l-56 56ZM364-200h230l41-41-435-435-41 41v229l205 206Zm396-130-43-43v-221L551-760H366l-52-52 16-28h300l210 210v300ZM480-320q17 0 28.5-11.5T520-360q0-17-11.5-28.5T480-400q-17 0-28.5 11.5T440-360q0 17 11.5 28.5T480-320Z",
  delete: "M280-120q-33 0-56.5-23.5T200-200v-520h-40v-80h200v-40h240v40h200v80h-40v520q0 33-23.5 56.5T680-120H280Zm400-600H280v520h400v-520ZM360-280h80v-360h-80v360Zm160 0h80v-360h-80v360ZM280-720v520-520Z",
  mark_email_read: "M160-80q-33 0-56.5-23.5T80-160v-440q0-23 11.5-42t31.5-30l357-214 357 214q20 11 31.5 30t11.5 42v440q0 33-23.5 56.5T800-80H160Zm320-260 318-190-318-190-318 190 318 190Zm0 94L160-436v276h640v-276L480-246Zm0 86h320-640 320Z",
  mark_email_unread: "M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h400v80H160v480h640v-280h80v280q0 33-23.5 56.5T800-160H160Zm320-280L160-640v-80l320 200 320-200v80L480-440Zm280-160q-50 0-85-35t-35-85q0-50 35-85t85-35q50 0 85 35t35 85q0 50-35 85t-85 35Z",
  snooze: "m612-292 56-56-148-148v-184h-80v216l172 172ZM480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q133 0 226.5-93.5T800-480q0-133-93.5-226.5T480-800q-133 0-226.5 93.5T160-480q0 133 93.5 226.5T480-160Zm0-320Z",
  move_to: "M480-320 640-480l-56-56-64 64v-168h-80v168l-64-64-56 56 160 160ZM160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h240l80 80h320q33 0 56.5 23.5T880-640v400q0 33-23.5 56.5T800-160H160Zm0-80h640v-400H447l-80-80H160v480Zm0 0v-480 480Z",
  label: "M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h440q19 0 36 8.5t28 23.5l216 288-216 288q-11 15-28 23.5t-36 8.5H160Zm0-80h440l180-240-180-240H160v480Zm220-240Z",
  mute: "M792-56 671-177q-25 16-53 27.5T560-131v-82q14-5 27.5-10t25.5-12L480-368v208L280-360H120v-240h128L56-792l56-56 736 736-56 56Zm-8-232-58-58q17-31 25.5-65t8.5-70q0-94-55-168T560-749v-82q124 28 202 125.5T840-481q0 53-14.5 102T784-288ZM650-422l-90-90v-130q47 22 73.5 66t26.5 96q0 15-2.5 29.5T650-422ZM480-592 376-696l104-104v208Zm-80 238v-94l-72-72H200v80h114l86 86Zm-36-130Z",
  search: "M784-120 532-372q-30 24-69 38t-83 14q-109 0-184.5-75.5T120-580q0-109 75.5-184.5T380-840q109 0 184.5 75.5T640-580q0 44-14 83t-38 69l252 252-56 56ZM380-400q75 0 127.5-52.5T560-580q0-75-52.5-127.5T380-760q-75 0-127.5 52.5T200-580q0 75 52.5 127.5T380-400Z",
  open_in_new: "M200-120q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h280v80H200v560h560v-280h80v280q0 33-23.5 56.5T760-120H200Zm188-212-56-56 372-372H560v-80h280v280h-80v-144L388-332Z",
};

function gmContextIconCss() {
  return Object.entries(GM_CONTEXT_MENU_ICONS).map(([name, path]) => {
    const svg = encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 -960 960 960'><path d='${path}'/></svg>`);
    return `#mailContext[data-gm-context-menu] > :is(menuitem, menu).gm-context-item[data-gm-icon="${name}"]::before { mask-image: url("data:image/svg+xml,${svg}") !important; }`;
  }).join('\n');
}

function gmContextMenuCss() {
  return `
#mailContext[data-gm-context-menu] {
  --gm-menu-bg: light-dark(#ffffff, #292a2d);
  --gm-menu-ink: light-dark(#202124, #e8eaed);
  --gm-menu-muted: light-dark(#5f6368, #9aa0a6);
  --gm-menu-hover: light-dark(#f1f3f4, rgba(255, 255, 255, 0.08));
  --gm-menu-border: light-dark(#dadce0, rgba(255, 255, 255, 0.12));
  /* Thunderbird draws the scrollable surface inside the popup. Leave the
     outer window transparent and keep its platform-specific shadow margins. */
  appearance: none !important;
  background: transparent !important;
  border: 0 !important;
  padding: 0 !important;
  box-shadow: none !important;
  color: var(--gm-menu-ink) !important;
  font-family: var(--gm-ui-font, Roboto, Arial, sans-serif) !important;
  font-size: 13px !important;
  min-width: 240px !important;
}
#mailContext[data-gm-context-menu]::part(content) {
  background: var(--gm-menu-bg) !important;
  color: var(--gm-menu-ink) !important;
  border: 1px solid var(--gm-menu-border) !important;
  border-radius: var(--panel-border-radius, 8px) !important;
  padding: 6px 0 !important;
}
#mailContext[data-gm-context-menu] > [data-gm-context-hidden="true"] {
  display: none !important;
}
#mailContext[data-gm-context-menu] > menuitem.gm-context-header {
  appearance: none !important;
  min-height: 26px !important;
  padding: 4px 16px 2px !important;
  margin: 0 !important;
  font-size: 12px !important;
  font-weight: 500 !important;
  color: var(--gm-menu-muted) !important;
  background: transparent !important;
  opacity: 1 !important;
  pointer-events: none !important;
}
#mailContext[data-gm-context-menu] > :is(menuitem, menu).gm-context-item {
  appearance: none !important;
  display: flex !important;
  align-items: center !important;
  min-height: 32px !important;
  padding: 4px 16px !important;
  margin: 0 !important;
  border-radius: 0 !important;
  color: var(--gm-menu-ink) !important;
  background: transparent !important;
}
#mailContext[data-gm-context-menu] > :is(menuitem, menu).gm-context-item:is([_moz-menuactive="true"], :hover):not([disabled="true"]) {
  background: var(--gm-menu-hover) !important;
  color: var(--gm-menu-ink) !important;
}
#mailContext[data-gm-context-menu] > :is(menuitem, menu).gm-context-item[disabled="true"] {
  opacity: 0.45 !important;
}
#mailContext[data-gm-context-menu] > :is(menuitem, menu).gm-context-item::before {
  content: "" !important;
  display: block !important;
  flex: 0 0 18px !important;
  width: 18px !important;
  height: 18px !important;
  margin-inline: 0 14px !important;
  background-color: var(--gm-menu-muted) !important;
  mask-position: center !important;
  mask-size: contain !important;
  mask-repeat: no-repeat !important;
}
#mailContext[data-gm-context-menu] > :is(menuitem, menu).gm-context-item > .menu-iconic-left {
  display: none !important;
}
#mailContext[data-gm-context-menu] > menuseparator.gm-context-separator {
  appearance: none !important;
  border: 0 !important;
  background: var(--gm-menu-border) !important;
  min-height: 0 !important;
  margin: 6px 0 !important;
  padding: 0 !important;
  height: 1px !important;
}
${gmContextIconCss()}
`;
}

function parseContextSender(header, mail = globalThis.MailServices) {
  const raw = header?.mime2DecodedAuthor || header?.author || '';
  if (!raw) return null;
  try {
    // mime2DecodedAuthor is already Unicode; decoding it as header bytes again
    // corrupts accented names such as João and Sécurité.
    const parser = mail?.headerParser;
    const parsed = header?.mime2DecodedAuthor
      ? parser?.parseDecodedHeader?.(raw)
      : parser?.parseEncodedHeader?.(raw, header?.Charset || null, false);
    if (parsed?.length) {
      const first = parsed[0];
      const email = (first.email || '').trim();
      const name = (first.name || '').trim();
      if (email || name) return { displayName: name || email, email: email || name };
    }
  } catch (_) { /* Fallback to regex parser below. */ }
  const angle = raw.match(/^(.*?)\s*<([^>]+)>\s*$/);
  if (angle) {
    const name = angle[1].trim().replace(/^"(.*)"$/, '$1').trim();
    const email = angle[2].trim();
    return { displayName: name || email, email: email || name };
  }
  const trimmed = raw.trim();
  return trimmed ? { displayName: trimmed, email: trimmed } : null;
}

function triggerSenderSearch(win, email) {
  if (!win || !email) return false;
  const query = `from:${email}`;
  const main = win.top || win;
  const doc = main.document;
  const bar = doc?.querySelector?.('global-search-bar');
  if (bar) {
    const input = bar.shadowRoot?.querySelector?.('input');
    if (input) input.value = query;
    const EventCtor = main.CustomEvent || CustomEvent;
    bar.dispatchEvent(new EventCtor('search', { detail: query, bubbles: true, cancelable: true }));
    return true;
  }
  if (win.quickFilterBar?.setFilterValue) {
    win.quickFilterBar.setFilterValue('text', email);
    return true;
  }
  return false;
}

// Gmail discards drafts instead of trashing them: a selection made only of
// Drafts-folder messages is removed permanently, without a Trash copy.
function gmAllDrafts(headers) {
  const flag = (typeof Ci !== 'undefined' ? Ci.nsMsgFolderFlags?.Drafts : null) ?? 0x0400;
  return !!headers?.length && headers.every(h => h?.folder?.isSpecialFolder?.(flag, true));
}
// IMAP only flags deleted messages; Gmail keeps showing a draft until the
// folder is expunged. Compacting an IMAP folder expunges it.
function gmExpungeDraftFolder(folder, msgWindow) {
  try { if (folder?.server?.type === 'imap') folder.compact?.(null, msgWindow); }
  catch (error) { console.warn('Thunder-G: could not expunge the Drafts folder.', error); }
}
function gmDiscardDrafts(win, headers) {
  if (!gmAllDrafts(headers)) return false;
  const batches = new Map();
  for (const h of headers) {
    if (!batches.has(h.folder)) batches.set(h.folder, []);
    batches.get(h.folder).push(h);
  }
  // deleteStorage=true skips Trash; no undo, matching Gmail's Discard drafts.
  for (const [folder, messages] of batches) {
    folder.deleteMessages(messages, win.msgWindow, true, false, null, false);
    gmExpungeDraftFolder(folder, win.msgWindow);
  }
  return true;
}

// Dispatch against explicit headers, never the current folder's partial selection.
function runConversationContextAction(win,name,headers,arg,mail=MailServices){
  const batches=new Map();
  for(const h of conversationPhysicalMessages(headers)){
    if(!batches.has(h.folder))batches.set(h.folder,[]);batches.get(h.folder).push(h);
  }
  if(name==='cmd_archive'){
    const {MessageArchiver}=ChromeUtils.importESModule('resource:///modules/MessageArchiver.sys.mjs');
    const archiver=new MessageArchiver();archiver.interactive=true;archiver.archiveMessages([...batches.values()].flat());return true;
  }
  if(name==='cmd_deleteMessage' && [...batches.keys()].some(folder=>folder.isSpecialFolder(Ci.nsMsgFolderFlags.Trash,false)) &&
    !win.confirm(gmText('Delete forever')+'?'))return false;
  for(const [folder,messages] of batches){
    if(name==='cmd_markAsRead' || name==='cmd_markAsUnread')folder.markMessagesRead(messages,name==='cmd_markAsRead');
    else if(name==='cmd_deleteMessage'){
      // Use Trash for every folder; retain Thunderbird's confirmation for permanent deletion.
      folder.deleteMessages(messages,win.msgWindow,false,false,null,true);
    }else if(name==='cmd_moveMessage'){
      if(folder.URI!==arg.URI)mail.copy.copyMessages(folder,messages,arg,true,null,win.msgWindow,true);
    }else if(name==='cmd_markAsJunk' || name==='cmd_markAsNotJunk'){
      const junk=name==='cmd_markAsJunk';folder.setJunkScoreForMessages(messages,junk?'100':'0');
      for(const h of messages)folder.msgDatabase.setStringProperty(h.messageKey,'junkscoreorigin','user');
      const destination=(folder.rootFolder || folder.server?.rootFolder)?.getFolderWithFlags(junk?Ci.nsMsgFolderFlags.Junk:Ci.nsMsgFolderFlags.Inbox);
      if(destination && destination.URI!==folder.URI)mail.copy.copyMessages(folder,messages,destination,true,null,win.msgWindow,true);
    }else if(name==='cmd_killThread'){
      for(const h of messages){const thread=folder.msgDatabase.getThreadContainingMsgHdr(h);folder.msgDatabase.markThreadIgnored(thread.threadKey,!!arg,null);}
    }else return false;
  }
  return true;
}

function installGmailContextMenu(win, options = {}) {
  const doc = win?.document;
  const popup = doc?.getElementById?.('mailContext');
  if (!popup) return { close() {} };

  const isEnabled = () => (options.isEnabled ? options.isEnabled() : true);
  const mail = options.mail || globalThis.MailServices;
  const flags = options.flags || (typeof Ci !== 'undefined' ? Ci.nsMsgFolderFlags : null);
  let closed = false;
  let styleEl = null;
  let activeSnapshot = null;
  let resolvedSelection=null,resolution=0;
  const signature=items=>JSON.stringify(items.map(h=>[h.folder?.URI,h.messageKey]));

  function ensureStyle() {
    if (styleEl || !doc.createElement) return;
    styleEl = doc.createElement('style');
    styleEl.id = 'gm-context-menu-style';
    styleEl.textContent = gmContextMenuCss();
    (doc.head || doc.documentElement)?.append?.(styleEl);
  }

  function rawSelectedHeaders() {
    const viewHeaders = win.gDBView?.getSelectedMsgHdrs?.();
    if (viewHeaders?.length) return Array.from(viewHeaders);
    const active = options.getActiveMessage?.();
    if (active) return [active];
    return win.gMessage ? [win.gMessage] : [];
  }

  function selectedHeaders(){
    const raw=rawSelectedHeaders();
    return resolvedSelection?.key===signature(raw)?resolvedSelection.headers:raw;
  }

  function commandEnabled(name) {
    try { return !!win.commandController?.isCommandEnabled?.(name); }
    catch (_) { return false; }
  }

  function isNativeDisabled(nativeId, cmd) {
    if (cmd && commandEnabled(cmd)) return false;
    const el = nativeId ? doc.getElementById(nativeId) : null;
    if (el) return !!el.disabled;
    return true;
  }

  function triggerNativeAction(nativeId, cmd, arg) {
    if (cmd && commandEnabled(cmd)) return runNativeCommand(cmd, arg);
    const el = nativeId ? doc.getElementById(nativeId) : null;
    if (el && !el.disabled) {
      if (typeof el.doCommand === 'function') { el.doCommand(); return true; }
      if (typeof el.click === 'function') { el.click(); return true; }
    }
    return false;
  }

  function runNativeCommand(name, arg) {
    if (!win.commandController?.doCommand) return false;
    const tree = doc.getElementById('threadTree');
    const removesRows = ['cmd_archive', 'cmd_deleteMessage', 'cmd_markAsJunk', 'cmd_markAsNotJunk', 'cmd_moveMessage'].includes(name);
    const pendingSelection = tree?._gmSmartActionPending;
    if (removesRows && tree) tree._gmSmartActionPending = true;
    try {
      // Discard only the selected drafts, before the selection widens to the conversation.
      if(name==='cmd_deleteMessage' && gmDiscardDrafts(win,rawSelectedHeaders()))return true;
      const scoped=['cmd_archive','cmd_deleteMessage','cmd_markAsJunk','cmd_markAsNotJunk','cmd_moveMessage','cmd_markAsRead','cmd_markAsUnread','cmd_killThread'];
      if(options.runConversationAction && scoped.includes(name)){
        const raw=rawSelectedHeaders();
        if(resolvedSelection?.key!==signature(raw))return false;
        const headers=resolvedSelection.headers;
        const dispatch=()=>options.runConversationAction(name,headers,arg);
        return typeof runWithMailFeedback==='function'?runWithMailFeedback(win,name,headers,dispatch):dispatch();
      }
      win.commandController.doCommand(name, arg);
      return true;
    } catch (error) {
      if (tree) tree._gmSmartActionPending = pendingSelection;
      throw error;
    }
  }

  function isMessageContext(headers) {
    if (headers.length > 0) {
      const msgIds = ['mailContext-replySender', 'mailContext-openNewWindow', 'mailContext-delete', 'mailContext-moveMenu', 'mailContext-markAsRead', 'mailContext-markAsUnread'];
      const hasVisibleMsgItem = msgIds.some(id => {
        const el = doc.getElementById(id);
        return el && !el.hidden;
      });
      const copyEl = doc.getElementById('mailContext-copy');
      const linkEl = doc.getElementById('mailContext-openLinkInBrowser');
      if (!hasVisibleMsgItem && ((copyEl && !copyEl.hidden) || (linkEl && !linkEl.hidden))) return false;
      return true;
    }
    return false;
  }

  function createMenuItem(spec) {
    const item = doc.createXULElement ? doc.createXULElement('menuitem') : doc.createElement('menuitem');
    item.setAttribute('class', 'menuitem-iconic gm-context-item gm-context-custom');
    item.setAttribute('label', spec.label);
    item.setAttribute('data-gm-icon', spec.icon);
    if (spec.id) item.id = spec.id;
    if (spec.disabled) item.setAttribute('disabled', 'true');
    item.addEventListener('command', () => {
      if (!spec.disabled) spec.onCommand?.();
    });
    return item;
  }

  function createSeparator() {
    const sep = doc.createXULElement ? doc.createXULElement('menuseparator') : doc.createElement('menuseparator');
    sep.setAttribute('class', 'gm-context-separator gm-context-custom');
    return sep;
  }

  function restoreMenu() {
    if (!activeSnapshot) return;
    const { originalNodes, modifiedMenus } = activeSnapshot;
    activeSnapshot = null;
    popup.removeAttribute('data-gm-context-menu');
    for (const node of [...popup.children]) {
      if (node.classList?.contains('gm-context-custom')) node.remove();
      else node.removeAttribute('data-gm-context-hidden');
    }
    for (const { element, label, className, icon, accesskey, l10nId } of modifiedMenus) {
      if (label === null) element.removeAttribute('label');
      else element.setAttribute('label', label);
      if (className === null) element.removeAttribute('class');
      else element.setAttribute('class', className);
      if (icon === null) element.removeAttribute('data-gm-icon');
      else element.setAttribute('data-gm-icon', icon);
      if (accesskey !== null) element.setAttribute('accesskey', accesskey);
      if (l10nId !== null) element.setAttribute('data-l10n-id', l10nId);
    }
    for (const node of originalNodes) {
      if (node && !node.classList?.contains('gm-context-custom')) popup.append(node);
    }
  }

  function createGmailLabelSubmenu(gmailServer, headers) {
    if (!gmailServer || typeof gmailAccountLabelFolders !== 'function') return null;
    const menu = doc.createXULElement ? doc.createXULElement('menu') : doc.createElement('menu');
    menu.setAttribute('id', 'gm-context-gmail-labels');
    menu.setAttribute('class', 'menu-iconic gm-context-item gm-context-custom');
    menu.setAttribute('label', gmText('Label as'));
    menu.setAttribute('data-gm-icon', 'label');
    const subPopup = doc.createXULElement ? doc.createXULElement('menupopup') : doc.createElement('menupopup');
    let populated = false;
    function populate() {
      if (populated) return;
      populated = true;
      subPopup.replaceChildren?.();
      const items = gmailAccountLabelFolders(gmailServer, flags, mail);
      if (!items.length) {
        const emptyItem = doc.createXULElement ? doc.createXULElement('menuitem') : doc.createElement('menuitem');
        emptyItem.setAttribute('label', gmText('No matching labels'));
        emptyItem.setAttribute('disabled', 'true');
        subPopup.append(emptyItem);
        return;
      }
      for (const entry of items) {
        const item = doc.createXULElement ? doc.createXULElement('menuitem') : doc.createElement('menuitem');
        item.setAttribute('type', 'checkbox');
        item.setAttribute('closemenu', 'none');
        item.setAttribute('label', entry.label);
        item.setAttribute('data-gm-folder-uri', entry.URI);
        const state = typeof gmailFolderLabelState === 'function' ? gmailFolderLabelState(entry.folder, headers) : { checked: false, mixed: false };
        let isChecked = Boolean(state.checked || state.mixed);
        if (isChecked) item.setAttribute('checked', 'true');
        item.addEventListener('command', () => {
          isChecked = !isChecked;
          if (isChecked) item.setAttribute('checked', 'true');
          else item.removeAttribute('checked');
          if (typeof applyGmailFolderLabel === 'function') {
            applyGmailFolderLabel(headers, entry.folder, isChecked, mail, flags, win);
          }
        });
        subPopup.append(item);
      }
    }
    subPopup.addEventListener?.('popupshowing', populate);
    menu.append(subPopup);
    return menu;
  }

  function adaptNativeSubmenu(id, label, iconName, modifiedMenus) {
    const el = doc.getElementById(id);
    if (!el || el.hidden) return null;
    modifiedMenus.push({
      element: el,
      label: el.hasAttribute('label') ? el.getAttribute('label') : null,
      className: el.hasAttribute('class') ? el.getAttribute('class') : null,
      icon: el.hasAttribute('data-gm-icon') ? el.getAttribute('data-gm-icon') : null,
      accesskey: el.hasAttribute('accesskey') ? el.getAttribute('accesskey') : null,
      l10nId: el.hasAttribute('data-l10n-id') ? el.getAttribute('data-l10n-id') : null,
    });
    el.removeAttribute('data-gm-context-hidden');
    el.removeAttribute('accesskey');
    el.removeAttribute('data-l10n-id');
    el.setAttribute('label', label);
    el.setAttribute('data-gm-icon', iconName);
    const existingClass = el.getAttribute('class') || '';
    const classes = new Set(existingClass.split(/\s+/).filter(Boolean));
    classes.add('menu-iconic');
    classes.add('gm-context-item');
    el.setAttribute('class', [...classes].join(' '));
    return el;
  }

  function keepTagMenuOpen(tagPopup) {
    if (closed || !isEnabled() || !popup.hasAttribute('data-gm-context-menu')) return;
    for (const item of tagPopup.querySelectorAll?.('menuitem[type="checkbox"]') || []) {
      item.setAttribute('closemenu', 'none');
    }
  }

  function onPopupShowing(event) {
    if (closed || !isEnabled()) return;
    const tagsMenuEl = doc.getElementById('mailContext-tags');
    if (event.target !== popup) {
      if (popup.hasAttribute('data-gm-context-menu') &&
          (event.target?.id === 'mailContext-tagpopup' || event.target === tagsMenuEl?.querySelector?.('menupopup'))) {
        keepTagMenuOpen(event.target);
        (win.queueMicrotask || globalThis.queueMicrotask)?.(() => keepTagMenuOpen(event.target));
      }
      return;
    }
    restoreMenu();
    const raw=rawSelectedHeaders(),key=signature(raw);
    const ready=!options.resolveConversationHeaders || resolvedSelection?.key===key;
    if(!ready && raw.length){
      const ticket=++resolution;
      Promise.resolve(options.resolveConversationHeaders(raw)).then(headers=>{
        if(closed || !isEnabled() || ticket!==resolution || signature(rawSelectedHeaders())!==key || !activeSnapshot)return;
        resolvedSelection={key,headers};onPopupShowing({target:popup});
      },error=>{
        console.error('Thunder-G: conversation menu lookup failed',error);
        if(ticket===resolution && activeSnapshot){
          const item=[...popup.children].find(n=>n.id==='gm-context-selection-header');
          item?.setAttribute('label',gmText('Could not load conversation. Close this menu and try again.'));
        }
      });
    }
    const headers = selectedHeaders();
    if (!isMessageContext(headers)) return;

    ensureStyle();
    const originalNodes = [...popup.children];
    const modifiedMenus = [];
    activeSnapshot = { originalNodes, modifiedMenus };

    for (const child of originalNodes) child.setAttribute('data-gm-context-hidden', 'true');
    popup.setAttribute('data-gm-context-menu', 'true');

    const folder = win.gFolder || headers[0]?.folder || null;
    const inboxFlag = flags?.Inbox ?? 0x1000;
    const archiveFlag = flags?.Archive ?? 0x4000;
    const junkFlag = flags?.Junk ?? 0x40000000;
    const trashFlag = flags?.Trash ?? 0x0100;

    const inInbox = !!folder?.isSpecialFolder?.(inboxFlag, false);
    const inJunk = !!folder?.isSpecialFolder?.(junkFlag, false);
    const inTrash = !!folder?.isSpecialFolder?.(trashFlag, false);
    const inArchive = !!folder?.isSpecialFolder?.(archiveFlag, false);
    const inAllMail = !!win.folderPane?.activeModes?.includes?.('gmAllMail');
    const inboxFolder = !inInbox && (inArchive || inJunk || inTrash || inAllMail)
      ? (headers[0]?.folder || folder)?.server?.rootFolder?.getFolderWithFlags?.(inboxFlag) || null
      : null;

    const popupBounds = popup.getBoundingClientRect?.() || { left: 100, top: 100, right: 340, bottom: 100, width: 240, height: 0 };
    const snoozeAnchor = { getBoundingClientRect: () => popupBounds };

    const group1 = [
      { id: 'gm-context-reply', label: gmText('Reply'), icon: 'reply', disabled: !commandEnabled('cmd_replySender'), onCommand: () => runNativeCommand('cmd_replySender') },
      { id: 'gm-context-reply-all', label: gmText('Reply all'), icon: 'reply_all', disabled: !commandEnabled('cmd_replyall'), onCommand: () => runNativeCommand('cmd_replyall') },
      { id: 'gm-context-forward', label: gmText('Forward'), icon: 'forward', disabled: !commandEnabled('cmd_forward'), onCommand: () => runNativeCommand('cmd_forward') },
      { id: 'gm-context-forward-attachment', label: gmText('Forward as attachment'), icon: 'attach_file', disabled: !commandEnabled('cmd_forwardAttachment'), onCommand: () => runNativeCommand('cmd_forwardAttachment') },
    ];

    const anyUnread = headers.some(h => !h.isRead);
    const anyJunk = inJunk || headers.some(h => h.getStringProperty?.('junkscore') === '100');
    const anySnoozed = typeof options.isSnoozed === 'function' && headers.some(h => options.isSnoozed(h));
    const isIgnored = !!(headers[0]?.folder?.msgDatabase?.isIgnored?.(headers[0].messageKey) || doc.getElementById('mailContext-ignoreThread')?.getAttribute('checked') === 'true');

    const group2 = [
      inboxFolder
        ? { id: 'gm-context-move-inbox', label: gmText('Move to inbox'), icon: 'move_to_inbox', disabled: !commandEnabled('cmd_moveMessage'), onCommand: () => runNativeCommand('cmd_moveMessage', inboxFolder) }
        : { id: 'gm-context-archive', label: gmText('Archive'), icon: 'archive', disabled: !commandEnabled('cmd_archive'), onCommand: () => runNativeCommand('cmd_archive') },
      anyJunk
        ? { id: 'gm-context-not-spam', label: gmText('Not spam'), icon: 'report_off', disabled: isNativeDisabled('mailContext-markAsNotJunk', 'cmd_markAsNotJunk'), onCommand: () => triggerNativeAction('mailContext-markAsNotJunk', 'cmd_markAsNotJunk') }
        : { id: 'gm-context-spam', label: gmText('Move to spam'), icon: 'report', disabled: isNativeDisabled('mailContext-markAsJunk', 'cmd_markAsJunk'), onCommand: () => triggerNativeAction('mailContext-markAsJunk', 'cmd_markAsJunk') },
      gmAllDrafts(rawSelectedHeaders())
        ? { id: 'gm-context-delete', label: gmText('Discard drafts'), icon: 'delete', disabled: !commandEnabled('cmd_deleteMessage'), onCommand: () => runNativeCommand('cmd_deleteMessage') }
        : { id: 'gm-context-delete', label: inTrash ? gmText('Delete forever') : gmText('Delete'), icon: 'delete', disabled: !commandEnabled('cmd_deleteMessage'), onCommand: () => runNativeCommand('cmd_deleteMessage') },
      anyUnread
        ? { id: 'gm-context-mark-read', label: gmText('Mark as read'), icon: 'mark_email_read', disabled: !commandEnabled('cmd_markAsRead'), onCommand: () => runNativeCommand('cmd_markAsRead') }
        : { id: 'gm-context-mark-unread', label: gmText('Mark as unread'), icon: 'mark_email_unread', disabled: !commandEnabled('cmd_markAsUnread'), onCommand: () => runNativeCommand('cmd_markAsUnread') },
    ];
    if (typeof options.onSnooze === 'function') {
      group2.push({
        id: 'gm-context-snooze',
        label: anySnoozed ? gmText('Unsnooze') : gmText('Snooze'),
        icon: 'snooze',
        onCommand: () => {
          if (anySnoozed && typeof options.onUnsnooze === 'function') options.onUnsnooze(headers);
          else options.onSnooze(snoozeAnchor,headers);
        },
      });
    }

    const moveMenu = ready ? adaptNativeSubmenu('mailContext-moveMenu', gmText('Move to'), 'move_to', modifiedMenus) : null;
    const gmailServer = ready && typeof singleGmailLabelServer === 'function' ? singleGmailLabelServer(headers) : null;
    const tagMenu = ready
      ? (gmailServer ? createGmailLabelSubmenu(gmailServer, headers) : adaptNativeSubmenu('mailContext-tags', gmText('Label as'), 'label', modifiedMenus))
      : null;
    const muteItem = createMenuItem({
      id: 'gm-context-mute',
      label: isIgnored ? gmText('Unmute') : gmText('Mute'),
      icon: 'mute',
      disabled: isNativeDisabled('mailContext-ignoreThread', 'cmd_killThread'),
      onCommand: () => runNativeCommand('cmd_killThread', !isIgnored),
    });

    const singleMessage = headers.length === 1;
    // Sender search belongs to the clicked row, not the expanded action scope.
    // A single collapsed conversation may resolve to many physical messages.
    const rawHeaders = rawSelectedHeaders();
    const selectedRows = win.gDBView?.selection?.count ?? rawHeaders.length;
    const sender = selectedRows === 1 ? parseContextSender(rawHeaders[0], mail) : null;
    const findItem = sender
      ? createMenuItem({
          id: 'gm-context-find-sender',
          label: gmText('Find emails from $1', sender.displayName),
          icon: 'search',
          onCommand: () => triggerSenderSearch(win, sender.email),
        })
      : null;

    const openWindowItem = singleMessage
      ? createMenuItem({
          id: 'gm-context-open-window',
          label: gmText('Open in new window'),
          icon: 'open_in_new',
          disabled: isNativeDisabled('mailContext-openNewWindow', 'cmd_openNewWindow') &&
            typeof win.MsgOpenNewWindowForMessage !== 'function' &&
            typeof win.top?.MsgOpenNewWindowForMessage !== 'function',
          onCommand: () => {
            if (!triggerNativeAction('mailContext-openNewWindow', 'cmd_openNewWindow')) {
              (win.MsgOpenNewWindowForMessage || win.top?.MsgOpenNewWindowForMessage)?.(headers[0]);
            }
          },
        })
      : null;

    const fragment = [];
    if (!ready || headers.length > 1) {
      const headerItem = doc.createXULElement ? doc.createXULElement('menuitem') : doc.createElement('menuitem');
      headerItem.id = 'gm-context-selection-header';
      headerItem.setAttribute('class', 'gm-context-header gm-context-custom');
      headerItem.setAttribute('disabled', 'true');
      headerItem.setAttribute('label', ready?gmText('$1 emails selected', headers.length):gmText('Loading conversation…'));
      fragment.push(headerItem, createSeparator());
    }
    for (const spec of group1) fragment.push(createMenuItem(spec));
    fragment.push(createSeparator());
    for (const spec of group2) fragment.push(createMenuItem(spec));
    fragment.push(createSeparator());
    if (moveMenu) fragment.push(moveMenu);
    if (tagMenu) fragment.push(tagMenu);
    fragment.push(muteItem);
    if (findItem) {
      fragment.push(createSeparator());
      fragment.push(findItem);
    }
    if (openWindowItem) {
      fragment.push(createSeparator());
      fragment.push(openWindowItem);
    }

    for (const node of fragment) {
      if(!ready && node.localName!=='menuseparator')node.setAttribute('disabled','true');
      popup.append(node);
    }
  }

  function onPopupHiding(event) {
    if (event.target === popup) {resolution++;resolvedSelection=null;restoreMenu();}
  }

  function scopedSubmenuCommand(event){
    if(!options.runConversationAction || !activeSnapshot)return;
    const target=event.target,headers=selectedHeaders();
    if(resolvedSelection?.key!==signature(rawSelectedHeaders()))return;
    if(target._folder){event.preventDefault();event.stopImmediatePropagation();runNativeCommand('cmd_moveMessage',target._folder);}
    else if(target.getAttribute?.('type')==='checkbox' && target.getAttribute('value')){
      event.preventDefault();event.stopImmediatePropagation();
      const key=target.getAttribute('value');
      const add=!headers.every(h=>assignedTags(h,[{key}]).length);
      applyMessageLabels(headers,key,add,win);target.setAttribute('checked',String(add));
    }
  }
  popup.addEventListener('command',scopedSubmenuCommand,true);
  popup.addEventListener('popupshowing', onPopupShowing);
  popup.addEventListener('popuphiding', onPopupHiding);

  return {
    refresh() {
      if (!isEnabled()) restoreMenu();
    },
    close() {
      closed = true;resolution++;resolvedSelection=null;
      popup.removeEventListener('command',scopedSubmenuCommand,true);
      popup.removeEventListener('popupshowing', onPopupShowing);
      popup.removeEventListener('popuphiding', onPopupHiding);
      restoreMenu();
      styleEl?.remove?.();
      styleEl = null;
    },
  };
}
