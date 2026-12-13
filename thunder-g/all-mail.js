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

function isGmailStarredFolder(server, folder, flags = {}) {
  if (!folder) return false;
  if (flags.Starred && (folder.flags & flags.Starred)) return true;
  const isGmail = Boolean(
    server?.isGMailServer || /(?:^|\.)(?:gmail|googlemail)\.com$/i.test(server?.hostName || '')
  );
  if (!isGmail) return false;
  const underGmailRoot = /\/(?:\[Gmail\]|\[Google Mail\]|%5BGmail%5D|%5BGoogle%20Mail%5D)\//i.test(folder.URI || '') ||
    /^(?:\[Gmail\]|\[Google Mail\])$/i.test(folder.parent?.name || '');
  return /^(?:starred|speciali|markiert|destacados|messages suivis)$/i.test(folder.name || '') &&
    (underGmailRoot || folder.parent?.isServer);
}

function isGmailImportantFolder(server, folder, flags = {}) {
  if (!folder) return false;
  if (flags.Important && (folder.flags & flags.Important)) return true;
  const isGmail = Boolean(
    server?.isGMailServer || /(?:^|\.)(?:gmail|googlemail)\.com$/i.test(server?.hostName || '')
  );
  if (!isGmail) return false;
  const underGmailRoot = /\/(?:\[Gmail\]|\[Google Mail\]|%5BGmail%5D|%5BGoogle%20Mail%5D)\//i.test(folder.URI || '') ||
    /^(?:\[Gmail\]|\[Google Mail\])$/i.test(folder.parent?.name || '');
  return /^(?:important|importanti|wichtig|importantes)$/i.test(folder.name || '') &&
    (underGmailRoot || folder.parent?.isServer);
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

function serverScopeFolders(server, flags = {}, { includeSent = false } = {}) {
  const excludedFlags =
    (includeSent ? 0 : (flags.SentMail || 0)) |
    (flags.Junk || 0) |
    (flags.Trash || 0) |
    (flags.Drafts || 0) |
    (flags.Templates || 0) |
    (flags.Queue || 0);
  const folders = [];
  if (!server?.rootFolder || server.hidden) return folders;
  if (server.type && !['imap', 'pop3', 'none'].includes(server.type)) return folders;
  for (const folder of collectFolderDescendants(server.rootFolder)) {
    if (!folder || folder.isServer) continue;
    if ((folder.flags || 0) & (flags.Virtual || 0)) continue;
    if (flags.ImapNoselect && ((folder.flags || 0) & flags.ImapNoselect)) continue;
    if (excludedFlags && folder.isSpecialFolder?.(excludedFlags, true)) continue;
    if (folder.name === 'Thunder-G Snoozed') continue;
    if (isGmailAllMailFolder(server, folder, flags)) continue;
    if (isGmailStarredFolder(server, folder, flags)) continue;
    if (isGmailImportantFolder(server, folder, flags)) continue;
    folders.push(folder);
  }
  return folders;
}

function eligibleAccountServers(mail, smartMailbox, flags = {}, scopeOptions = {}) {
  const smartRoot = smartMailbox?.rootFolder;
  const servers = [];
  for (const server of mail?.accounts?.allServers || []) {
    if (!server?.rootFolder || server.hidden || server.rootFolder === smartRoot) continue;
    if (server.type && !['imap', 'pop3', 'none'].includes(server.type)) continue;
    if (server.type === 'none' && !serverScopeFolders(server, flags, scopeOptions).length) continue;
    servers.push(server);
  }
  return servers;
}

function allMailScopeFolders(mail, smartMailbox, flags = {}, scopeOptions = {}) {
  const folders = [];
  for (const server of eligibleAccountServers(mail, smartMailbox, flags, scopeOptions)) {
    folders.push(...serverScopeFolders(server, flags, scopeOptions));
  }
  return folders;
}

function ensureVirtualFolderAt(parent, name, folders, terms, mail, helper, flags, state) {
  const uris = folders.map(item => item.URI).sort().join('|');
  if (!state.folder) {
    if (parent.containsChildNamed(name)) {
      state.folder = parent.getChildNamed(name);
      if (!(state.folder.flags & flags.Virtual)) throw new Error(`The unified ${name} folder name is already in use.`);
    } else {
      state.folder = helper.createNewVirtualFolder(name, parent, folders, terms, false).virtualFolder;
      state.scope = uris;
    }
  }
  if (state.scope !== uris) {
    const wrapped = helper.wrapVirtualFolder(state.folder);
    const current = (wrapped.searchFolderURIs || '').split('|').filter(Boolean).sort().join('|');
    if (current !== uris) {
      wrapped.searchFolders = folders;
      wrapped.onlineSearch = false;
      mail.accounts.saveVirtualFolders();
    }
    state.scope = uris;
  }
  return state.folder;
}

function ensureChildContainer(parent, name, mail) {
  if (parent.containsChildNamed(name)) return parent.getChildNamed(name);
  if (typeof parent.createSubfolder === 'function') {
    parent.createSubfolder(name, null);
    if (parent.containsChildNamed(name)) return parent.getChildNamed(name);
  }
  return parent;
}

function createUnifiedVirtualFolder(name, terms, mail, helper, smartMailbox, flags, scopeOptions = {}) {
  const unifiedState = { folder: null, scope: null };
  const serverStates = new Map();
  let updating = false;
  function ensure() {
    if (updating) return unifiedState.folder;
    updating = true;
    try {
      const folders = allMailScopeFolders(mail, smartMailbox, flags, scopeOptions);
      return ensureVirtualFolderAt(smartMailbox.rootFolder, name, folders, terms, mail, helper, flags, unifiedState);
    } finally {
      updating = false;
    }
  }
  ensure.forServer = server => {
    if (!server?.rootFolder || server.hidden || server.rootFolder === smartMailbox?.rootFolder) return null;
    if (server.type && !['imap', 'pop3', 'none'].includes(server.type)) return null;
    const folders = serverScopeFolders(server, flags, scopeOptions);
    if (server.type === 'none' && !folders.length) return null;
    const serverId = server.key || server.serverURI || server.rootFolder.URI || server.hostName || 'account';
    let state = serverStates.get(serverId);
    if (!state) {
      state = { folder: null, scope: null };
      serverStates.set(serverId, state);
    }
    const containerRoot = ensureChildContainer(smartMailbox.rootFolder, 'Thunder-G', mail);
    const serverContainer = containerRoot === smartMailbox.rootFolder
      ? smartMailbox.rootFolder
      : ensureChildContainer(containerRoot, serverId, mail);
    const folderName = serverContainer === smartMailbox.rootFolder ? `${name} (${serverId})` : name;
    return ensureVirtualFolderAt(serverContainer, folderName, folders, terms, mail, helper, flags, state);
  };
  ensure.allServerFolders = () => {
    const result = [];
    for (const server of eligibleAccountServers(mail, smartMailbox, flags, scopeOptions)) {
      const folder = ensure.forServer(server);
      if (folder) result.push({ server, folder });
    }
    return result;
  };
  return ensure;
}

function createUnifiedAllMailFolder(mail, helper, smartMailbox, flags) {
  return createUnifiedVirtualFolder('All Mail', 'ALL', mail, helper, smartMailbox, flags);
}

function createUnifiedStarredFolder(mail, helper, smartMailbox, flags) {
  return createUnifiedVirtualFolder('Starred', 'AND (status,is,flagged)', mail, helper, smartMailbox, flags, { includeSent: true });
}

function createVirtualFolderService(createFolder, mail = globalThis.MailServices, helper = null, smartMailbox = null, flags = null) {
  let provider = null, timer = null, closed = false, unifiedURI = null;
  const accountURIs = new Map();
  const listeners = new Set();
  function resolveDeps() {
    helper ||= ChromeUtils.importESModule('resource:///modules/VirtualFolderWrapper.sys.mjs').VirtualFolderHelper;
    smartMailbox ||= ChromeUtils.importESModule('resource:///modules/SmartMailboxUtils.sys.mjs').SmartMailboxUtils.getSmartMailbox();
    flags ||= Ci.nsMsgFolderFlags;
  }
  function ensureProvider() {
    if (!provider) {
      resolveDeps();
      provider = createFolder(mail, helper, smartMailbox, flags);
    }
    return provider;
  }
  function unifiedFolder() {
    if (closed) return null;
    const folder = ensureProvider()();
    unifiedURI = folder?.URI || unifiedURI;
    return folder;
  }
  function folderForServer(server) {
    if (closed || !server) return null;
    const p = ensureProvider();
    const folder = typeof p.forServer === 'function' ? p.forServer(server) : null;
    if (folder?.URI) accountURIs.set(folder.URI, server);
    return folder;
  }
  function accountFolders() {
    if (closed) return [];
    const p = ensureProvider();
    const list = typeof p.allServerFolders === 'function' ? p.allServerFolders() : [];
    for (const { server, folder } of list) {
      if (folder?.URI) accountURIs.set(folder.URI, server);
    }
    return list;
  }
  function serverForFolder(folder) {
    if (!folder) return null;
    if (folder.URI && accountURIs.has(folder.URI)) return accountURIs.get(folder.URI);
    return folder.server || null;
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
      try {
        unifiedFolder();
        accountFolders();
      } catch (error) { console.error('Thunder-G virtual folder refresh:', error); }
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
    folderForServer,
    accountFolders,
    serverForFolder,
    isTargetFolder(folder) {
      return Boolean(folder?.URI && (folder.URI === unifiedURI || accountURIs.has(folder.URI)));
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
  const { name, pref, menuId, rowClass, integratedAttr, duplicateAttr, isDuplicateFolder, label, iconSVG, afterAllMail = false } = config;
  let closed = false, updating = false, unified = null, unifiedRow = null;
  const accountRows = new Map();
  const smartChildRows = new Map();

  function hideDuplicateRows() {
    if (closed || !duplicateAttr || typeof isDuplicateFolder !== 'function') return;
    const flags = typeof Ci !== 'undefined' ? Ci.nsMsgFolderFlags || {} : {};
    for (const row of tree.querySelectorAll?.('li') || []) {
      if (row.classList?.contains(rowClass) || row.modeName === name) {
        row.removeAttribute?.(duplicateAttr);
        continue;
      }
      const folder = row._folder || mail?.folderLookup?.getFolderForURL?.(row.uri);
      const hide = Boolean(mode.active && folder && !folder.isServer && isDuplicateFolder(folder.server, folder, flags));
      row.toggleAttribute?.(duplicateAttr, hide);
    }
  }

  function accountListForRow(accountRow) {
    return accountRow?.childList || accountRow?.querySelector?.('ul') || null;
  }

  function serverForAccountRow(accountRow) {
    if (!accountRow) return null;
    const rootFolder = accountRow._folder || mail?.folderLookup?.getFolderForURL?.(accountRow.uri);
    if (rootFolder?.server) return rootFolder.server;
    for (const server of mail?.accounts?.allServers || []) {
      if (server?.rootFolder?.URI && server.rootFolder.URI === accountRow.uri) return server;
    }
    return null;
  }

  function ensurePlacedRow(existingRow, target, destinationMode, folder, anchorNext) {
    let row = existingRow;
    if (!row || row.parentNode !== target || row.modeName !== destinationMode || row.uri !== folder.URI) {
      row?.remove();
      row = pane._createFolderRow(destinationMode, folder, 'folder');
      row.name = gmText(label);
      row.classList?.add(rowClass);
      target.append(row);
      row.updateUnreadMessageCount = () => { if (row.unreadCount !== 0) row.unreadCount = 0; };
      row.updateTotalMessageCount = () => { if (row.totalCount !== 0) row.totalCount = 0; };
    }
    if (row.unreadCount !== 0) row.unreadCount = 0;
    if (row.totalCount !== 0) row.totalCount = 0;
    if (anchorNext !== undefined && anchorNext !== row) {
      if (anchorNext && row.nextElementSibling !== anchorNext) target.insertBefore(row, anchorNext);
      else if (!anchorNext && target.lastElementChild !== row) target.append(row);
    }
    return row;
  }

  function clearAccountRows() {
    for (const row of accountRows.values()) row?.remove();
    accountRows.clear();
  }

  function clearSmartChildren() {
    for (const row of smartChildRows.values()) row?.remove();
    smartChildRows.clear();
  }

  function syncSmartChildren(parentRow) {
    const childList = parentRow?.childList || parentRow?.querySelector?.('ul') || null;
    if (!childList) return;
    const accounts = typeof service.accountFolders === 'function' ? service.accountFolders() : [];
    if (accounts.length <= 1) {
      clearSmartChildren();
      return;
    }
    const hadChildren = childList.children.length > 0;
    const activeURIs = new Set();
    accounts.forEach(({ server, folder }, index) => {
      if (!folder?.URI) return;
      activeURIs.add(folder.URI);
      const displayName = server?.prettyName || server?.hostName || folder.name || gmText(label);
      const row = ensurePlacedRow(
        smartChildRows.get(folder.URI),
        childList,
        'smart',
        folder,
        childList.children[index] || null
      );
      if (row.name !== displayName) row.name = displayName;
      smartChildRows.set(folder.URI, row);
    });
    for (const [uri, row] of smartChildRows.entries()) {
      if (!activeURIs.has(uri)) {
        row?.remove();
        smartChildRows.delete(uri);
      }
    }
    if (!hadChildren && smartChildRows.size > 0) {
      parentRow.classList?.add?.('collapsed');
    }
    parentRow.classList?.toggle?.('children', smartChildRows.size > 0);
  }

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

  function placeRows() {
    if (closed) return;
    const smart = pane._modes.smart;
    const all = pane._modes.all;
    const smartActive = !!(mode.active && smart?.active && smart.containerList);
    const allChildren = [...(all?.containerList?.children || [])];
    const allActive = !!(mode.active && all?.active && all.containerList && allChildren.length);
    const integrated = smartActive || allActive;
    mode.container?.toggleAttribute(integratedAttr, integrated);
    if (!mode.active) {
      unifiedRow?.remove();
      unifiedRow = null;
      clearSmartChildren();
      clearAccountRows();
      return;
    }

    if (allActive) {
      const activeLists = new Set();
      const singleAccount = allChildren.length === 1;
      for (const accountRow of allChildren) {
        const accountList = accountListForRow(accountRow);
        if (!accountList) continue;
        if (singleAccount && accountRow.classList?.contains('collapsed')) {
          accountRow.classList.remove('collapsed');
        }
        const server = serverForAccountRow(accountRow);
        const folder = server && typeof service.folderForServer === 'function'
          ? service.folderForServer(server)
          : (singleAccount ? unified : null);
        if (!folder) continue;
        activeLists.add(accountList);
        const next = anchorAfterAllNode(accountList, mail);
        const row = ensurePlacedRow(accountRows.get(accountList), accountList, 'all', folder, next);
        accountRows.set(accountList, row);
      }
      for (const [accountList, row] of accountRows.entries()) {
        if (!activeLists.has(accountList)) {
          row?.remove();
          accountRows.delete(accountList);
        }
      }
    } else {
      clearAccountRows();
    }

    if (smartActive && unified) {
      unifiedRow = ensurePlacedRow(unifiedRow, smart.containerList, 'smart', unified, anchorAfterNode(smart.containerList, smart));
      syncSmartChildren(unifiedRow);
    } else if (!integrated && unified && mode.containerList) {
      clearSmartChildren();
      unifiedRow = ensurePlacedRow(unifiedRow, mode.containerList, name, unified, undefined);
    } else {
      clearSmartChildren();
      unifiedRow?.remove();
      unifiedRow = null;
    }
    if (mode.containerHeader) mode.containerHeader.hidden = true;
    hideDuplicateRows();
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
    ${duplicateAttr ? `#folderTree [${duplicateAttr}],` : ''}#folderTree > [data-mode="${name}"][${integratedAttr}],#folderTree [data-mode="${name}"] > .mode-container{display:none!important}
    #folderTree [data-mode="${name}"],#folderTree .${rowClass}{--gm-vf-icon-color:var(--layout-color,CanvasText);--gm-vf-icon:url("${iconSVG}")}
    #folderTree [data-mode="${name}"] .mode-name::before{content:"";display:inline-block;width:16px;height:16px;margin-inline-end:8px;vertical-align:-3px;background:var(--gm-vf-icon-color);mask:var(--gm-vf-icon) center/contain no-repeat}
    #folderTree [data-mode="${name}"] .icon,#folderTree .${rowClass} .icon{content:none!important;fill:var(--gm-vf-icon-color)!important;stroke:var(--gm-vf-icon-color)!important;--icon-color:var(--gm-vf-icon-color)!important;color:var(--gm-vf-icon-color)!important;background:var(--gm-vf-icon-color)!important;mask:var(--gm-vf-icon) center/contain no-repeat!important}
  `;
  doc.head.append(style);

  function refresh() {
    if (closed || updating) return;
    updating = true;
    try {
      if (mode.active) {
        unified = service.unifiedFolder();
        service.accountFolders?.();
      }
      placeRows();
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
    const allAccountLists = new Set(
      [...(allList?.children || [])].map(row => accountListForRow(row)).filter(Boolean)
    );
    const smartChildList = unifiedRow?.childList || unifiedRow?.querySelector?.('ul') || null;
    if (!records?.length || records.some(record =>
      record.target === tree || record.target === smartList || record.target === allList ||
      record.target === smartChildList ||
      allAccountLists.has(record.target) || record.target === mode.containerList)) {
      placeRows();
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
      clearSmartChildren();
      clearAccountRows();
      if (duplicateAttr) {
        for (const row of tree.querySelectorAll?.(`[${duplicateAttr}]`) || []) row.removeAttribute?.(duplicateAttr);
      }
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
    duplicateAttr: 'data-gm-all-mail-duplicate',
    isDuplicateFolder: (server, folder, flags) =>
      isGmailAllMailFolder(server, folder, flags) || isGmailImportantFolder(server, folder, flags),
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
    duplicateAttr: 'data-gm-starred-duplicate',
    isDuplicateFolder: isGmailStarredFolder,
    label: 'Starred',
    iconSVG: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 -960 960 960'%3E%3Cpath d='m354-287 126-76 126 77-33-144 111-96-146-13-58-136-58 135-146 13 111 97-33 143ZM233-120l65-281L80-590l288-25 112-265 112 265 288 25-218 189 65 281-247-149-247 149Zm247-350Z'/%3E%3C/svg%3E",
    afterAllMail: true,
  }, mail, prefs);
}
