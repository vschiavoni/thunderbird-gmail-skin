/* Unified Gmail-style "All Mail" virtual folder and sidebar integration. */
function isGmailAllMailFolder(server, folder, flags = {}) {
  if (!folder) return false;
  if (flags.AllMail && (folder.flags & flags.AllMail)) return true;
  const isGmail = Boolean(
    server?.isGMailServer || /(?:^|\.)(?:gmail|googlemail)\.com$/i.test(server?.hostName || '')
  );
  if (!isGmail) return false;
  const underGmailRoot = /\/(?:\[Gmail\]|\[Google Mail\]|%5BGmail%5D|%5BGoogle%20Mail%5D)\//i.test(folder.URI || '') ||
    /^(?:\[Gmail\]|\[Google Mail\])$/i.test(folder.parent?.name || '');
  if (!underGmailRoot) return false;
  return Boolean(
    folder.isSpecialFolder?.(flags.Archive || 0, false) ||
    /^(?:all mail|tutti i messaggi|alle nachrichten|todos|tous les messages)$/i.test(folder.name || '')
  );
}

function collectFolderDescendants(root) {
  if (!root) return [];
  if (root.descendants) return Array.from(root.descendants);
  const result = [], seen = new Set();
  function visit(parent) {
    for (const child of parent.subFolders || []) {
      if (!child || seen.has(child)) continue;
      seen.add(child);
      result.push(child);
      visit(child);
    }
  }
  visit(root);
  return result;
}

function allMailScopeFolders(mail, smartMailbox, flags = {}, { includeSent = false } = {}) {
  const excludedFlags =
    (includeSent ? 0 : (flags.SentMail || 0)) |
    (flags.Junk || 0) |
    (flags.Trash || 0) |
    (flags.Drafts || 0) |
    (flags.Templates || 0) |
    (flags.Queue || 0);
  const smartRoot = smartMailbox?.rootFolder;
  const folders = [];
  for (const server of mail?.accounts?.allServers || []) {
    if (!server?.rootFolder || server.hidden || server.rootFolder === smartRoot) continue;
    if (server.type && !['imap', 'pop3', 'none'].includes(server.type)) continue;
    for (const folder of collectFolderDescendants(server.rootFolder)) {
      if (!folder || folder.isServer) continue;
      if ((folder.flags || 0) & (flags.Virtual || 0)) continue;
      if (flags.ImapNoselect && ((folder.flags || 0) & flags.ImapNoselect)) continue;
      if (excludedFlags && folder.isSpecialFolder?.(excludedFlags, true)) continue;
      if (folder.name === 'Thunder-G Snoozed') continue;
      if (isGmailAllMailFolder(server, folder, flags)) continue;
      folders.push(folder);
    }
  }
  return folders;
}

function createUnifiedVirtualFolder(name, terms, mail, helper, smartMailbox, flags, scopeOptions = {}) {
  let folder = null, scope = null, updating = false;
  return function ensure() {
    if (updating) return folder;
    updating = true;
    try {
      const folders = allMailScopeFolders(mail, smartMailbox, flags, scopeOptions);
      const uris = folders.map(item => item.URI).sort().join('|');
      if (!folder) {
        const root = smartMailbox.rootFolder;
        if (root.containsChildNamed(name)) {
          folder = root.getChildNamed(name);
          if (!(folder.flags & flags.Virtual)) throw new Error(`The unified ${name} folder name is already in use.`);
        } else {
          folder = helper.createNewVirtualFolder(name, root, folders, terms, false).virtualFolder;
          scope = uris;
        }
      }
      if (scope !== uris) {
        const wrapped = helper.wrapVirtualFolder(folder);
        const current = (wrapped.searchFolderURIs || '').split('|').filter(Boolean).sort().join('|');
        if (current !== uris) {
          wrapped.searchFolders = folders;
          wrapped.onlineSearch = false;
          mail.accounts.saveVirtualFolders();
        }
        scope = uris;
      }
      return folder;
    } finally {
      updating = false;
    }
  };
}

function createUnifiedAllMailFolder(mail, helper, smartMailbox, flags) {
  return createUnifiedVirtualFolder('All Mail', 'ALL', mail, helper, smartMailbox, flags);
}

function createUnifiedStarredFolder(mail, helper, smartMailbox, flags) {
  return createUnifiedVirtualFolder('Starred', 'AND (status,is,flagged)', mail, helper, smartMailbox, flags, { includeSent: true });
}

function createVirtualFolderService(createFolder, mail = globalThis.MailServices, helper = null, smartMailbox = null, flags = null) {
  let provider = null, timer = null, closed = false, unifiedURI = null;
  const listeners = new Set();
  function resolveDeps() {
    helper ||= ChromeUtils.importESModule('resource:///modules/VirtualFolderWrapper.sys.mjs').VirtualFolderHelper;
    smartMailbox ||= ChromeUtils.importESModule('resource:///modules/SmartMailboxUtils.sys.mjs').SmartMailboxUtils.getSmartMailbox();
    flags ||= Ci.nsMsgFolderFlags;
  }
  function unifiedFolder() {
    if (closed) return null;
    if (!provider) {
      resolveDeps();
      provider = createFolder(mail, helper, smartMailbox, flags);
    }
    const folder = provider();
    unifiedURI = folder?.URI || unifiedURI;
    return folder;
  }
  function notify() {
    for (const listener of listeners) {
      try { listener(); } catch (error) { console.error('Thunder-G virtual folder listener:', error); }
    }
  }
  function scheduleRefresh() {
    if (closed) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (closed) return;
      try { unifiedFolder(); } catch (error) { console.error('Thunder-G virtual folder refresh:', error); }
      notify();
    }, 250);
  }
  const folderListener = {
    folderAdded: scheduleRefresh,
    folderDeleted: scheduleRefresh,
    folderRenamed: scheduleRefresh,
    folderMoveCopyCompleted: scheduleRefresh,
  };
  const mfnFlags = typeof Ci !== 'undefined' && Ci.nsIMsgFolderNotificationService
    ? (Ci.nsIMsgFolderNotificationService.folderAdded |
       Ci.nsIMsgFolderNotificationService.folderDeleted |
       Ci.nsIMsgFolderNotificationService.folderRenamed |
       Ci.nsIMsgFolderNotificationService.folderMoveCopyCompleted)
    : 0;
  if (mfnFlags && mail?.mfn?.addListener) mail.mfn.addListener(folderListener, mfnFlags);
  return {
    unifiedFolder,
    isTargetFolder(folder) {
      return Boolean(folder && unifiedURI && folder.URI === unifiedURI);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      if (closed) return;
      closed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (mfnFlags && mail?.mfn?.removeListener) mail.mfn.removeListener(folderListener);
      listeners.clear();
    },
  };
}

function createAllMailService(mail = globalThis.MailServices, helper = null, smartMailbox = null, flags = null) {
  const service = createVirtualFolderService(createUnifiedAllMailFolder, mail, helper, smartMailbox, flags);
  service.isAllMailFolder = service.isTargetFolder;
  return service;
}

function createStarredService(mail = globalThis.MailServices, helper = null, smartMailbox = null, flags = null) {
  const service = createVirtualFolderService(createUnifiedStarredFolder, mail, helper, smartMailbox, flags);
  service.isStarredFolder = service.isTargetFolder;
  return service;
}

function installVirtualFolderMode(win, service, config, mail = globalThis.MailServices, prefs = globalThis.Services?.prefs) {
  const doc = win.document, pane = win.folderPane, tree = doc.getElementById('folderTree');
  const menu = doc.getElementById('folderModesContextMenuPopup');
  if (win.gViewWrapper?.isSynthetic || !pane?._modes || !tree || !menu) return { refresh() {}, close() {} };
  const { name, pref, menuId, rowClass, integratedAttr, label, iconSVG, afterAllMail = false } = config;
  let closed = false, updating = false, unified = null, unifiedRow = null;

  function anchorAfterNode(target, smart) {
    const children = [...target.children];
    if (afterAllMail) {
      const allMailIdx = children.findIndex(row => row.classList?.contains('gm-unified-all-mail-row'));
      if (allMailIdx >= 0) return children[allMailIdx + 1] || null;
    }
    const draftsURI = smart._folderTypes?.find(type => type.type === 'drafts')?.folderURI;
    if (draftsURI) {
      const idx = children.findIndex(row => row.uri === draftsURI);
      if (idx >= 0) return children[idx + 1] || null;
    }
    const snoozedIdx = children.findIndex(row => row.classList?.contains('gm-unified-snoozed-row'));
    if (snoozedIdx >= 0) return children[snoozedIdx + 1] || null;
    const inboxURI = smart._folderTypes?.find(type => type.type === 'inbox')?.folderURI;
    if (inboxURI) {
      const idx = children.findIndex(row => row.uri === inboxURI);
      if (idx >= 0) return children[idx + 1] || null;
    }
    return undefined;
  }

  function anchorAfterAllNode(target, mailServices) {
    const children = [...target.children];
    if (afterAllMail) {
      const allMailIdx = children.findIndex(row => row.classList?.contains('gm-unified-all-mail-row'));
      if (allMailIdx >= 0) return children[allMailIdx + 1] || null;
    }
    const draftsIdx = children.findIndex(row => {
      const folder = row._folder || mailServices?.folderLookup?.getFolderForURL?.(row.uri);
      return Boolean(folder?.isSpecialFolder?.(typeof Ci !== 'undefined' ? Ci.nsMsgFolderFlags?.Drafts || 0x0400 : 0x0400, false)) ||
        /\/drafts$/i.test(row.uri || '');
    });
    if (draftsIdx >= 0) return children[draftsIdx + 1] || null;
    const inboxIdx = children.findIndex(row => {
      const folder = row._folder || mailServices?.folderLookup?.getFolderForURL?.(row.uri);
      return Boolean(folder?.isSpecialFolder?.(typeof Ci !== 'undefined' ? Ci.nsMsgFolderFlags?.Inbox || 0x1000 : 0x1000, false)) ||
        /\/inbox$/i.test(row.uri || '');
    });
    if (inboxIdx >= 0) return children[inboxIdx + 1] || null;
    return undefined;
  }

  function placeUnifiedRow() {
    if (closed) return;
    const smart = pane._modes.smart;
    const all = pane._modes.all;
    const smartIntegrated = !!(mode.active && smart?.active && smart.containerList);
    const singleAccountRow = !smartIntegrated && mode.active && all?.active && all.containerList?.children?.length === 1
      ? all.containerList.children[0]
      : null;
    const allAccountList = singleAccountRow?.childList || singleAccountRow?.querySelector?.('ul') || null;
    const allIntegrated = !!(singleAccountRow && allAccountList);
    const integrated = smartIntegrated || allIntegrated;
    mode.container?.toggleAttribute(integratedAttr, integrated);
    if (!mode.active || !unified) {
      unifiedRow?.remove();
      unifiedRow = null;
      return;
    }
    if (allIntegrated && singleAccountRow.classList?.contains('collapsed')) {
      singleAccountRow.classList.remove('collapsed');
    }
    const target = smartIntegrated ? smart.containerList : allIntegrated ? allAccountList : mode.containerList;
    const destinationMode = smartIntegrated ? 'smart' : allIntegrated ? 'all' : name;
    if (!unifiedRow || unifiedRow.parentNode !== target || unifiedRow.modeName !== destinationMode || unifiedRow.uri !== unified.URI) {
      unifiedRow?.remove();
      unifiedRow = pane._createFolderRow(destinationMode, unified, 'folder');
      unifiedRow.name = gmText(label);
      unifiedRow.classList?.add(rowClass);
      target.append(unifiedRow);
      unifiedRow.updateUnreadMessageCount = () => { if (unifiedRow.unreadCount !== 0) unifiedRow.unreadCount = 0; };
      unifiedRow.updateTotalMessageCount = () => { if (unifiedRow.totalCount !== 0) unifiedRow.totalCount = 0; };
    }
    if (unifiedRow.unreadCount !== 0) unifiedRow.unreadCount = 0;
    if (unifiedRow.totalCount !== 0) unifiedRow.totalCount = 0;
    if (integrated) {
      const next = smartIntegrated ? anchorAfterNode(target, smart) : anchorAfterAllNode(target, mail);
      if (next !== undefined && next !== unifiedRow) {
        if (next && unifiedRow.nextElementSibling !== next) target.insertBefore(unifiedRow, next);
        else if (!next && target.lastElementChild !== unifiedRow) target.append(unifiedRow);
      }
    }
    if (mode.containerHeader) mode.containerHeader.hidden = true;
  }

  const mode = {
    name,
    active: false,
    canBeCompact: false,
    init() {
      const heading = this.containerHeader.querySelector('.mode-name');
      heading.removeAttribute('data-l10n-id');
      heading.removeAttribute('data-l10n-args');
      heading.textContent = gmText(label);
      this.containerHeader.hidden = true;
      unified = service.unifiedFolder();
    },
    addFolder() { refresh(); },
    removeFolder() { refresh(); },
    changeAccountOrder() { refresh(); },
  };
  pane._modes[name] = mode;

  const item = doc.createXULElement('menuitem');
  item.id = menuId;
  for (const [key, value] of Object.entries({
    class: 'folder-pane-mode',
    value: name,
    type: 'checkbox',
    closemenu: 'none',
    label: gmText(label),
  })) item.setAttribute(key, value);
  menu.insertBefore(item, doc.getElementById('separatorAfterFolderModes'));

  const style = doc.createElement('style');
  style.textContent = `
    #folderTree > [data-mode="${name}"][${integratedAttr}],#folderTree [data-mode="${name}"] > .mode-container{display:none!important}
    #folderTree [data-mode="${name}"],#folderTree .${rowClass}{--gm-vf-icon-color:var(--layout-color,CanvasText);--gm-vf-icon:url("${iconSVG}")}
    #folderTree [data-mode="${name}"] .mode-name::before{content:"";display:inline-block;width:16px;height:16px;margin-inline-end:8px;vertical-align:-3px;background:var(--gm-vf-icon-color);mask:var(--gm-vf-icon) center/contain no-repeat}
    #folderTree [data-mode="${name}"] .icon,#folderTree .${rowClass} .icon{content:none!important;fill:var(--gm-vf-icon-color)!important;stroke:var(--gm-vf-icon-color)!important;--icon-color:var(--gm-vf-icon-color)!important;color:var(--gm-vf-icon-color)!important;background:var(--gm-vf-icon-color)!important;mask:var(--gm-vf-icon) center/contain no-repeat!important}
  `;
  doc.head.append(style);

  function refresh() {
    if (closed || updating) return;
    updating = true;
    try {
      if (mode.active) unified = service.unifiedFolder();
      placeUnifiedRow();
      pane.updateContextCheckedFolderMode?.();
    } catch (error) {
      console.error(`Thunder-G unified ${label}:`, error);
    } finally {
      updating = false;
    }
  }

  function command(event) {
    pane.toggleFolderMode(event);
    prefs?.setBoolPref(pref, pane.activeModes.includes(name));
    pane.updateContextCheckedFolderMode();
    refresh();
  }

  item.addEventListener('command', command);
  const unsubscribe = service.subscribe(refresh);
  const observer = win.MutationObserver ? new win.MutationObserver(records => {
    const smartList = pane._modes.smart?.containerList;
    const allList = pane._modes.all?.containerList;
    const allAccountList = allList?.children?.length === 1
      ? (allList.children[0]?.childList || allList.children[0]?.querySelector?.('ul'))
      : null;
    if (!records?.length || records.some(record =>
      record.target === tree || record.target === smartList || record.target === allList ||
      record.target === allAccountList || record.target === mode.containerList)) {
      placeUnifiedRow();
    }
  }) : null;
  observer?.observe(tree, { childList: true, subtree: true });
  if (prefs?.getBoolPref(pref, true) !== false && !pane.activeModes.includes(name)) {
    pane.activeModes = [name, ...pane.activeModes];
  }
  pane.updateContextCheckedFolderMode();
  refresh();

  return {
    refresh,
    close() {
      closed = true;
      observer?.disconnect();
      unifiedRow?.remove();
      unifiedRow = null;
      unsubscribe();
      item.removeEventListener('command', command);
      item.remove();
      style.remove();
      if (mode.active) pane.activeModes = pane.activeModes.filter(value => value !== name);
      delete pane._modes[name];
    },
  };
}

function installAllMailFolderMode(win, service, mail = globalThis.MailServices, prefs = globalThis.Services?.prefs) {
  return installVirtualFolderMode(win, service, {
    name: 'gmAllMail',
    pref: 'extensions.thunderg.allMail.folderMode',
    menuId: 'gm-all-mail-folder-mode',
    rowClass: 'gm-unified-all-mail-row',
    integratedAttr: 'data-gm-all-mail-integrated',
    label: 'All Mail',
    iconSVG: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 -960 960 960'%3E%3Cpath d='M240-80q-33 0-56.5-23.5T160-160v-440q0-33 23.5-56.5T240-680h560q33 0 56.5 23.5T880-600v440q0 33-23.5 56.5T800-80H240Zm0-80h560v-440H240v440Zm280-160 280-180v-80L520-400 240-580v80l280 180ZM80-280v-480q0-33 23.5-56.5T160-840h600v80H160v480H80Zm160 120v-440 440Z'/%3E%3C/svg%3E",
  }, mail, prefs);
}

function installStarredFolderMode(win, service, mail = globalThis.MailServices, prefs = globalThis.Services?.prefs) {
  return installVirtualFolderMode(win, service, {
    name: 'gmStarred',
    pref: 'extensions.thunderg.starred.folderMode',
    menuId: 'gm-starred-folder-mode',
    rowClass: 'gm-unified-starred-row',
    integratedAttr: 'data-gm-starred-integrated',
    label: 'Starred',
    iconSVG: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 -960 960 960'%3E%3Cpath d='m354-287 126-76 126 77-33-144 111-96-146-13-58-136-58 135-146 13 111 97-33 143ZM233-120l65-281L80-590l288-25 112-265 112 265 288 25-218 189 65 281-247-149-247 149Zm247-350Z'/%3E%3C/svg%3E",
    afterAllMail: true,
  }, mail, prefs);
}
