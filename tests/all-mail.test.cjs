const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FLAGS = {
  Inbox: 0x1000,
  Trash: 0x0100,
  SentMail: 0x0200,
  Drafts: 0x0400,
  Queue: 0x0800,
  Junk: 0x40000000,
  Templates: 0x400000,
  Archive: 0x4000,
  Virtual: 0x0020,
  ImapNoselect: 0x0001,
  AllMail: 0x80000000,
};

function makeFolder(name, uri, flags = 0, parent = null, server = null, children = []) {
  const folder = {
    name,
    localizedName: name,
    URI: uri,
    flags,
    parent,
    server,
    subFolders: children,
    isServer: false,
    isSpecialFolder(mask, checkAncestors = false) {
      if (this.flags & mask) return true;
      if (checkAncestors && this.parent && !this.parent.isServer) {
        return this.parent.isSpecialFolder(mask, true);
      }
      return false;
    },
  };
  for (const child of children) {
    child.parent = folder;
    child.server = server;
  }
  return folder;
}

test('allMailScopeFolders includes Inbox, Archive and custom folders while excluding Sent, Spam, Trash, Drafts, Snoozed and Gmail All Mail', () => {
  const scope = vm.createContext({ console });
  vm.runInContext(fs.readFileSync('thunder-g/all-mail.js', 'utf8'), scope);

  const smartRoot = { URI: 'mailbox://smart', isServer: true, subFolders: [] };
  const imapServer = { type: 'imap', hidden: false, hostName: 'mail.example.com' };
  const imapRoot = { URI: 'imap://user@mail.example.com', isServer: true, server: imapServer, subFolders: [] };
  imapServer.rootFolder = imapRoot;

  const inbox = makeFolder('Inbox', 'imap://user@mail.example.com/INBOX', FLAGS.Inbox, imapRoot, imapServer);
  const inboxSub = makeFolder('Receipts', 'imap://user@mail.example.com/INBOX/Receipts', 0, inbox, imapServer);
  inbox.subFolders = [inboxSub];
  const archive2026 = makeFolder('2026', 'imap://user@mail.example.com/Archive/2026', 0, null, imapServer);
  const archive = makeFolder('Archive', 'imap://user@mail.example.com/Archive', FLAGS.Archive, imapRoot, imapServer, [archive2026]);
  const work = makeFolder('Work', 'imap://user@mail.example.com/Work', 0, imapRoot, imapServer);
  const sent = makeFolder('Sent', 'imap://user@mail.example.com/Sent', FLAGS.SentMail, imapRoot, imapServer);
  const spam = makeFolder('Spam', 'imap://user@mail.example.com/Spam', FLAGS.Junk, imapRoot, imapServer);
  const trashSub = makeFolder('Old', 'imap://user@mail.example.com/Trash/Old', 0, null, imapServer);
  const trash = makeFolder('Trash', 'imap://user@mail.example.com/Trash', FLAGS.Trash, imapRoot, imapServer, [trashSub]);
  const drafts = makeFolder('Drafts', 'imap://user@mail.example.com/Drafts', FLAGS.Drafts, imapRoot, imapServer);
  const templates = makeFolder('Templates', 'imap://user@mail.example.com/Templates', FLAGS.Templates, imapRoot, imapServer);
  const outbox = makeFolder('Outbox', 'imap://user@mail.example.com/Outbox', FLAGS.Queue, imapRoot, imapServer);
  const virtual = makeFolder('Saved', 'imap://user@mail.example.com/Saved', FLAGS.Virtual, imapRoot, imapServer);
  const snoozed = makeFolder('Thunder-G Snoozed', 'imap://user@mail.example.com/Thunder-G%20Snoozed', 0, imapRoot, imapServer);
  imapRoot.subFolders = [inbox, archive, work, sent, spam, trash, drafts, templates, outbox, virtual, snoozed];

  const gmailServer = { type: 'imap', hidden: false, isGMailServer: true, hostName: 'imap.gmail.com' };
  const gmailRoot = { URI: 'imap://user@imap.gmail.com', isServer: true, server: gmailServer, subFolders: [] };
  gmailServer.rootFolder = gmailRoot;
  const gmailInbox = makeFolder('Inbox', 'imap://user@imap.gmail.com/INBOX', FLAGS.Inbox, gmailRoot, gmailServer);
  const gmailAllMail = makeFolder('All Mail', 'imap://user@imap.gmail.com/%5BGmail%5D/All%20Mail', FLAGS.Archive, null, gmailServer);
  const gmailContainer = makeFolder('[Gmail]', 'imap://user@imap.gmail.com/%5BGmail%5D', FLAGS.ImapNoselect, gmailRoot, gmailServer, [gmailAllMail]);
  gmailRoot.subFolders = [gmailInbox, gmailContainer];

  const smartServer = { type: 'none', hidden: true, rootFolder: smartRoot };
  const mail = { accounts: { allServers: [smartServer, imapServer, gmailServer] } };
  const included = [...scope.allMailScopeFolders(mail, { rootFolder: smartRoot }, FLAGS).map(f => f.URI)];

  assert.deepEqual(included, [
    'imap://user@mail.example.com/INBOX',
    'imap://user@mail.example.com/INBOX/Receipts',
    'imap://user@mail.example.com/Archive',
    'imap://user@mail.example.com/Archive/2026',
    'imap://user@mail.example.com/Work',
    'imap://user@imap.gmail.com/INBOX',
  ]);
});

test('createUnifiedAllMailFolder creates All Mail virtual folder and updates scope without closing database', () => {
  let created = 0, saved = 0, scopeURIs = '', closedDB = 0;
  const virtual = { URI: 'mailbox://smart/All%20Mail', flags: FLAGS.Virtual, msgDatabase: { close() { closedDB++; } } };
  const smart = { rootFolder: { containsChildNamed: () => created > 0, getChildNamed: () => virtual } };
  const server = { type: 'imap', hidden: false, rootFolder: { isServer: true, subFolders: [] } };
  server.rootFolder.subFolders = [
    makeFolder('Inbox', 'imap://a/INBOX', FLAGS.Inbox, server.rootFolder, server),
  ];
  const mail = { accounts: { allServers: [server], saveVirtualFolders() { saved++; } } };
  const helper = {
    createNewVirtualFolder(name, parent, folders, terms, online) {
      assert.equal(name, 'All Mail');
      assert.equal(parent, smart.rootFolder);
      assert.equal(terms, 'ALL');
      assert.equal(online, false);
      created++;
      scopeURIs = folders.map(f => f.URI).sort().join('|');
      return { virtualFolder: virtual };
    },
    wrapVirtualFolder() {
      return {
        get searchFolderURIs() { return scopeURIs; },
        set searchFolders(folders) { scopeURIs = folders.map(f => f.URI).sort().join('|'); },
        set onlineSearch(value) { assert.equal(value, false); },
      };
    },
  };
  const vmScope = vm.createContext({ console });
  vm.runInContext(fs.readFileSync('thunder-g/all-mail.js', 'utf8'), vmScope);
  const ensure = vmScope.createUnifiedAllMailFolder(mail, helper, smart, FLAGS);
  assert.equal(ensure(), virtual);
  assert.equal(created, 1);
  assert.equal(saved, 0);

  server.rootFolder.subFolders.push(makeFolder('Work', 'imap://a/Work', 0, server.rootFolder, server));
  ensure();
  assert.equal(scopeURIs.split('|').length, 2);
  assert.equal(saved, 1);
  assert.equal(closedDB, 0);
});

test('installAllMailFolderMode integrates after Drafts in smart mode, suppresses counts, and cleans up', () => {
  function node() {
    return {
      children: [], attrs: {}, events: {}, classList: {
        items: new Set(),
        add(c) { this.items.add(c); },
        contains(c) { return this.items.has(c); },
      },
      get nextElementSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.children.indexOf(this);
        return idx >= 0 ? (this.parentNode.children[idx + 1] || null) : null;
      },
      get lastElementChild() { return this.children.at(-1) || null; },
      append(child) { child.remove?.(); child.parentNode = this; this.children.push(child); },
      insertBefore(child, ref) {
        child.remove?.();
        child.parentNode = this;
        const idx = this.children.indexOf(ref);
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
      },
      setAttribute(k, v) { this.attrs[k] = v; },
      removeAttribute(k) { delete this.attrs[k]; },
      toggleAttribute(k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; },
      addEventListener(k, v) { this.events[k] = v; },
      removeEventListener(k) { delete this.events[k]; },
      remove() {
        if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode = null;
      },
      querySelector() { return node(); },
    };
  }
  const smartList = node();
  const inboxRow = Object.assign(node(), { uri: 'mailbox://smart/Inbox' });
  const draftsRow = Object.assign(node(), { uri: 'mailbox://smart/Drafts' });
  const sentRow = Object.assign(node(), { uri: 'mailbox://smart/Sent' });
  smartList.append(inboxRow);
  smartList.append(draftsRow);
  smartList.append(sentRow);

  const menu = node(), tree = node(), head = node(), separator = node();
  const doc = {
    head,
    createElement: node,
    createXULElement: node,
    getElementById: id => ({ folderTree: tree, folderModesContextMenuPopup: menu, separatorAfterFolderModes: separator }[id]),
  };
  let active = ['smart'], saved = true, unsubscribed = false;
  const pane = {
    _modes: {
      smart: {
        active: true,
        containerList: smartList,
        _folderTypes: [
          { type: 'inbox', folderURI: 'mailbox://smart/Inbox' },
          { type: 'drafts', folderURI: 'mailbox://smart/Drafts' },
        ],
      },
    },
    get activeModes() { return [...active]; },
    set activeModes(values) {
      active = values;
      const mode = this._modes.gmAllMail;
      if (values.includes('gmAllMail')) {
        if (!mode.active) {
          mode.container = node();
          mode.containerHeader = node();
          mode.containerList = node();
          mode.init();
        }
        mode.active = true;
      } else if (mode) {
        mode.active = false;
      }
    },
    _createFolderRow: (modeName, folder) => Object.assign(node(), { uri: folder.URI, modeName }),
    updateContextCheckedFolderMode() {},
    toggleFolderMode(event) {
      this.activeModes = event.target.enabled ? ['smart', 'gmAllMail'] : ['smart'];
    },
  };
  const prefs = { getBoolPref: () => saved, setBoolPref: (_k, value) => { saved = value; } };
  const scope = vm.createContext({ gmText: text => text, console });
  vm.runInContext(fs.readFileSync('thunder-g/all-mail.js', 'utf8'), scope);
  let mutations = 0, observerCallback = null;
  const controller = scope.installAllMailFolderMode(
    {
      document: doc,
      folderPane: pane,
      MutationObserver: class {
        constructor(fn) { observerCallback = fn; }
        observe() {}
        disconnect() {}
      },
    },
    { unifiedFolder: () => ({ URI: 'mailbox://smart/All%20Mail' }), subscribe: () => () => { unsubscribed = true; } },
    {},
    prefs
  );
  assert.deepEqual(smartList.children.map(r => r.uri), [
    'mailbox://smart/Inbox',
    'mailbox://smart/Drafts',
    'mailbox://smart/All%20Mail',
    'mailbox://smart/Sent',
  ]);
  const originalInsertBefore = smartList.insertBefore.bind(smartList);
  smartList.insertBefore = (child, ref) => { mutations++; return originalInsertBefore(child, ref); };
  observerCallback();
  observerCallback();
  assert.equal(mutations, 0, 'MutationObserver callbacks must not re-insert an already placed All Mail row');
  const allMailRow = smartList.children[2];
  assert.equal(allMailRow.unreadCount, 0);
  assert.equal(allMailRow.totalCount, 0);
  allMailRow.unreadCount = 9;
  allMailRow.totalCount = 42;
  allMailRow.updateUnreadMessageCount();
  allMailRow.updateTotalMessageCount();
  assert.equal(allMailRow.unreadCount, 0);
  assert.equal(allMailRow.totalCount, 0);

  menu.children[0].events.command({ target: { enabled: false } });
  assert.equal(saved, false);
  assert.equal(smartList.children.length, 3);
  controller.close();
  assert.equal(unsubscribed, true);
  assert.equal(pane._modes.gmAllMail, undefined);
});

test('installAllMailFolderMode integrates after Drafts inside single-account All Folders mode', () => {
  function node() {
    return {
      children: [], attrs: {}, events: {}, classList: {
        items: new Set(),
        add(c) { this.items.add(c); },
        remove(c) { this.items.delete(c); },
        contains(c) { return this.items.has(c); },
      },
      get nextElementSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.children.indexOf(this);
        return idx >= 0 ? (this.parentNode.children[idx + 1] || null) : null;
      },
      get lastElementChild() { return this.children.at(-1) || null; },
      append(child) { child.remove?.(); child.parentNode = this; this.children.push(child); },
      insertBefore(child, ref) {
        child.remove?.();
        child.parentNode = this;
        const idx = this.children.indexOf(ref);
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
      },
      setAttribute(k, v) { this.attrs[k] = v; },
      removeAttribute(k) { delete this.attrs[k]; },
      toggleAttribute(k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; },
      addEventListener(k, v) { this.events[k] = v; },
      removeEventListener(k) { delete this.events[k]; },
      remove() {
        if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode = null;
      },
      querySelector() { return node(); },
    };
  }
  const accountList = node();
  const inboxRow = Object.assign(node(), { uri: 'imap://user@example.com/INBOX' });
  const draftsRow = Object.assign(node(), { uri: 'imap://user@example.com/Drafts' });
  const sentRow = Object.assign(node(), { uri: 'imap://user@example.com/Sent' });
  accountList.append(inboxRow);
  accountList.append(draftsRow);
  accountList.append(sentRow);

  const accountRow = Object.assign(node(), { uri: 'imap://user@example.com', childList: accountList });
  accountRow.classList.add('collapsed');
  const allList = node();
  allList.append(accountRow);

  const menu = node(), tree = node(), head = node(), separator = node();
  const doc = {
    head,
    createElement: node,
    createXULElement: node,
    getElementById: id => ({ folderTree: tree, folderModesContextMenuPopup: menu, separatorAfterFolderModes: separator }[id]),
  };
  let active = ['all'];
  const pane = {
    _modes: {
      all: { active: true, containerList: allList },
    },
    get activeModes() { return [...active]; },
    set activeModes(values) {
      active = values;
      const mode = this._modes.gmAllMail;
      if (values.includes('gmAllMail')) {
        if (!mode.active) {
          mode.container = node();
          mode.containerHeader = node();
          mode.containerList = node();
          mode.init();
        }
        mode.active = true;
      } else if (mode) {
        mode.active = false;
      }
    },
    _createFolderRow: (modeName, folder) => Object.assign(node(), { uri: folder.URI, modeName }),
    updateContextCheckedFolderMode() {},
    toggleFolderMode() {},
  };
  const prefs = { getBoolPref: () => true, setBoolPref() {} };
  const scope = vm.createContext({ gmText: text => text, console });
  vm.runInContext(fs.readFileSync('thunder-g/all-mail.js', 'utf8'), scope);
  const controller = scope.installAllMailFolderMode(
    { document: doc, folderPane: pane },
    { unifiedFolder: () => ({ URI: 'mailbox://smart/All%20Mail' }), subscribe: () => () => {} },
    {},
    prefs
  );
  assert.equal(accountRow.classList.contains('collapsed'), false);
  assert.deepEqual(accountList.children.map(r => r.uri), [
    'imap://user@example.com/INBOX',
    'imap://user@example.com/Drafts',
    'mailbox://smart/All%20Mail',
    'imap://user@example.com/Sent',
  ]);
  controller.close();
});

test('createUnifiedStarredFolder includes Sent, uses flagged search, and installs after All Mail', () => {
  let createdTerms = null, createdFolders = [];
  const virtual = { URI: 'mailbox://smart/Starred', flags: FLAGS.Virtual };
  const smart = { rootFolder: { containsChildNamed: () => false, getChildNamed: () => virtual } };
  const server = { type: 'imap', hidden: false, rootFolder: { isServer: true, subFolders: [] } };
  server.rootFolder.subFolders = [
    makeFolder('Inbox', 'imap://a/INBOX', FLAGS.Inbox, server.rootFolder, server),
    makeFolder('Sent', 'imap://a/Sent', FLAGS.SentMail, server.rootFolder, server),
    makeFolder('Trash', 'imap://a/Trash', FLAGS.Trash, server.rootFolder, server),
  ];
  const mail = { accounts: { allServers: [server], saveVirtualFolders() {} } };
  const helper = {
    createNewVirtualFolder(name, _parent, folders, terms) {
      assert.equal(name, 'Starred');
      createdFolders = folders.map(f => f.URI);
      createdTerms = terms;
      return { virtualFolder: virtual };
    },
  };
  const scope = vm.createContext({ gmText: text => text, console });
  vm.runInContext(fs.readFileSync('thunder-g/all-mail.js', 'utf8'), scope);
  const ensure = scope.createUnifiedStarredFolder(mail, helper, smart, FLAGS);
  assert.equal(ensure(), virtual);
  assert.equal(createdTerms, 'AND (status,is,flagged)');
  assert.deepEqual([...createdFolders], ['imap://a/INBOX', 'imap://a/Sent']);

  function node() {
    return {
      children: [], attrs: {}, events: {}, classList: {
        items: new Set(), add(c) { this.items.add(c); }, remove(c) { this.items.delete(c); }, contains(c) { return this.items.has(c); },
      },
      get nextElementSibling() { const i = this.parentNode?.children.indexOf(this) ?? -1; return i >= 0 ? (this.parentNode.children[i + 1] || null) : null; },
      get lastElementChild() { return this.children.at(-1) || null; },
      append(child) { child.remove?.(); child.parentNode = this; this.children.push(child); },
      insertBefore(child, ref) { child.remove?.(); child.parentNode = this; const i = this.children.indexOf(ref); if (i >= 0) this.children.splice(i, 0, child); else this.children.push(child); },
      setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
      toggleAttribute(k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; },
      addEventListener(k, v) { this.events[k] = v; }, removeEventListener(k) { delete this.events[k]; },
      remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this); this.parentNode = null; },
      querySelector() { return node(); },
    };
  }
  const smartList = node();
  const allMailRow = Object.assign(node(), { uri: 'mailbox://smart/All%20Mail' });
  allMailRow.classList.add('gm-unified-all-mail-row');
  smartList.append(allMailRow);
  const menu = node(), tree = node(), head = node(), separator = node();
  const doc = { head, createElement: node, createXULElement: node, getElementById: id => ({ folderTree: tree, folderModesContextMenuPopup: menu, separatorAfterFolderModes: separator }[id]) };
  let active = ['smart'];
  const pane = {
    _modes: { smart: { active: true, containerList: smartList } },
    get activeModes() { return [...active]; },
    set activeModes(values) {
      active = values;
      const mode = this._modes.gmStarred;
      if (values.includes('gmStarred')) {
        if (!mode.active) { mode.container = node(); mode.containerHeader = node(); mode.containerList = node(); mode.init(); }
        mode.active = true;
      } else if (mode) mode.active = false;
    },
    _createFolderRow: (modeName, folder) => Object.assign(node(), { uri: folder.URI, modeName }),
    updateContextCheckedFolderMode() {},
    toggleFolderMode() {},
  };
  const ctrl = scope.installStarredFolderMode(
    { document: doc, folderPane: pane },
    { unifiedFolder: () => virtual, subscribe: () => () => {} },
    mail,
    { getBoolPref: () => true, setBoolPref() {} }
  );
  assert.deepEqual(smartList.children.map(r => r.uri), ['mailbox://smart/All%20Mail', 'mailbox://smart/Starred']);
  assert.ok(!menu.children[0].hidden);
  ctrl.close();
});

test('derivedRowFolderChips emits Inbox and custom folder chips, omits Archive, and aggregates collapsed threads', () => {
  const scope = require('./localization-context.cjs').createContext({ console });
  vm.runInContext(fs.readFileSync('thunder-g/labels.js', 'utf8'), scope);

  const server = { rootFolder: { isServer: true } };
  const inbox = makeFolder('Inbox', 'imap://a/INBOX', FLAGS.Inbox, server.rootFolder, server);
  const receipts = makeFolder('Receipts', 'imap://a/INBOX/Receipts', 0, inbox, server);
  const archive = makeFolder('Archive', 'imap://a/Archive', FLAGS.Archive, server.rootFolder, server);
  const archive2026 = makeFolder('2026', 'imap://a/Archive/2026', 0, archive, server);
  const projects = makeFolder('Projects', 'imap://a/Projects', 0, server.rootFolder, server);
  const sub = makeFolder('2026', 'imap://a/Projects/2026', 0, projects, server);

  assert.equal(scope.allMailFolderLabel(inbox, FLAGS).label, 'Inbox');
  assert.equal(scope.allMailFolderLabel(archive, FLAGS), null);
  assert.equal(scope.allMailFolderLabel(archive2026, FLAGS), null);
  assert.equal(scope.allMailFolderLabel(receipts, FLAGS).label, 'Receipts');
  assert.equal(scope.allMailFolderLabel(sub, FLAGS).label, 'Projects/2026');

  const view = {
    isContainer: () => true,
    isContainerOpen: () => false,
    getThreadContainingIndex: () => ({
      numChildren: 4,
      getChildHdrAt: i => [{ folder: archive2026 }, { folder: sub }, { folder: inbox }, { folder: receipts }][i],
    }),
  };
  const chips = scope.derivedRowFolderChips({ index: 0 }, { folder: archive2026 }, view, FLAGS);
  assert.deepEqual([...chips.map(c => c.label)], ['Inbox', 'Projects/2026', 'Receipts']);
});

test('installInlineLabels renders derived folder chips only in All Mail view and updates on folder move', async () => {
  class Element {
    constructor() { this.children = []; this.dataset = {}; this.style = { setProperty() {} }; }
    addEventListener() {}
    removeEventListener() {}
    append(child) { child.parent = this; this.children.push(child); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); }
    setAttribute(key, value) { this[key] = value; }
    getAttribute(key) { return this[key] ?? null; }
    querySelector(selector) {
      if (selector === '.subject-line') return this.line;
      if (selector === '.gm-inline-labels') return this.children.find(x => x.className === 'gm-inline-labels');
    }
  }
  const server = { rootFolder: { isServer: true } };
  const inbox = makeFolder('Inbox', 'imap://a/INBOX', FLAGS.Inbox, server.rootFolder, server);
  const archive = makeFolder('Archive', 'imap://a/Archive', FLAGS.Archive, server.rootFolder, server);
  const work = makeFolder('Work', 'imap://a/Work', 0, server.rootFolder, server);
  const allMailFolder = { URI: 'mailbox://smart/All%20Mail' };

  const row = new Element();
  row.index = 0;
  row.line = new Element();
  row.line.append(new Element());
  class ThreadRow { fillRow() {} }
  Object.setPrototypeOf(row, Object.assign(Object.create(ThreadRow.prototype), Element.prototype));
  row.querySelector = selector => selector === '.subject-line' ? row.line : undefined;

  let currentFolder = inbox;
  let msgFolder = inbox;
  let keywords = 'project';
  const tags = [{ key: 'project', tag: 'Project', color: '#00aa00' }];
  const doc = {
    head: new Element(),
    createElement: () => new Element(),
    querySelectorAll: selector => selector.includes('table-layout') ? [row] : [],
  };
  const win = {
    windowUtils: { loadSheetUsingURIString() {}, removeSheetUsingURIString() {} },
    document: doc,
    customElements: { whenDefined: async () => {}, get: () => ThreadRow },
    get gFolder() { return currentFolder; },
    gDBView: { getMsgHdrAt: () => ({ folder: msgFolder, getStringProperty: () => keywords }) },
    addEventListener() {},
    removeEventListener() {},
  };
  const scope = require('./localization-context.cjs').createContext({
    Ci: { nsIDOMWindowUtils: { USER_SHEET: 1 }, nsMsgFolderFlags: FLAGS },
    window: win,
    MailServices: { tags: { getAllTags: () => tags } },
    console,
  });
  vm.runInContext(
    fs.readFileSync('thunder-g/label-navigation.js', 'utf8') + '\n' +
    fs.readFileSync('thunder-g/label-menu.js', 'utf8') + '\n' +
    fs.readFileSync('thunder-g/labels.js', 'utf8'),
    scope
  );

  const controller = scope.installInlineLabels(win, scope.MailServices, null, {
    isAllMailFolder: folder => folder?.URI === allMailFolder.URI,
    folderFlags: FLAGS,
  });
  await Promise.resolve();
  // In Inbox view, only user tag renders.
  assert.deepEqual(row.line.querySelector('.gm-inline-labels').children.map(c => c.textContent), ['Project']);

  // In All Mail view, Inbox chip precedes user tag.
  currentFolder = allMailFolder;
  row.fillRow();
  assert.deepEqual(row.line.querySelector('.gm-inline-labels').children.map(c => c.textContent), ['Inbox', 'Project']);

  // Archiving the message removes Inbox chip while retaining user tag.
  msgFolder = archive;
  row.fillRow();
  assert.deepEqual(row.line.querySelector('.gm-inline-labels').children.map(c => c.textContent), ['Project']);

  // Custom folder renders its folder chip.
  msgFolder = work;
  row.fillRow();
  assert.deepEqual(row.line.querySelector('.gm-inline-labels').children.map(c => c.textContent), ['Work', 'Project']);

  // In a regular folder view (e.g. Sent), associated other-folder labels still render.
  currentFolder = makeFolder('Sent', 'imap://user@example.com/Sent', FLAGS.SentMail);
  row.fillRow();
  assert.deepEqual(row.line.querySelector('.gm-inline-labels').children.map(c => c.textContent), ['Work', 'Project']);

  controller.close();
});

test('createAllMailService and createStarredService create per-account virtual folders for multiple accounts', () => {
  const serverA = { key: 'server1', hostName: 'imap.example.com', type: 'imap', prettyName: 'Alice' };
  const serverB = { key: 'server2', hostName: 'imap.example.org', type: 'imap', prettyName: 'Bob' };
  const inboxA = makeFolder('Inbox', 'imap://a/INBOX', FLAGS.Inbox, null, serverA);
  const sentA = makeFolder('Sent', 'imap://a/Sent', FLAGS.SentMail, null, serverA);
  const rootA = makeFolder('Alice', 'imap://a', 0, null, serverA, [inboxA, sentA]);
  rootA.isServer = true;
  serverA.rootFolder = rootA;

  const inboxB = makeFolder('Inbox', 'imap://b/INBOX', FLAGS.Inbox, null, serverB);
  const sentB = makeFolder('Sent', 'imap://b/Sent', FLAGS.SentMail, null, serverB);
  const rootB = makeFolder('Bob', 'imap://b', 0, null, serverB, [inboxB, sentB]);
  rootB.isServer = true;
  serverB.rootFolder = rootB;

  const smartRoot = {
    URI: 'mailbox://smart',
    subFolders: [],
    containsChildNamed(n) { return this.subFolders.some(c => c.name === n); },
    getChildNamed(n) { return this.subFolders.find(c => c.name === n); },
    createSubfolder(n) {
      const child = {
        name: n,
        URI: `${this.URI}/${encodeURIComponent(n)}`,
        subFolders: [],
        containsChildNamed(cn) { return this.subFolders.some(c => c.name === cn); },
        getChildNamed(cn) { return this.subFolders.find(c => c.name === cn); },
        createSubfolder(cn) {
          const grand = {
            name: cn,
            URI: `${this.URI}/${encodeURIComponent(cn)}`,
            subFolders: [],
            containsChildNamed(gn) { return this.subFolders.some(c => c.name === gn); },
            getChildNamed(gn) { return this.subFolders.find(c => c.name === gn); },
          };
          this.subFolders.push(grand);
          return grand;
        },
      };
      this.subFolders.push(child);
      return child;
    },
  };
  const smartMailbox = { rootFolder: smartRoot };
  const created = [];
  const helper = {
    createNewVirtualFolder(name, parent, folders, terms) {
      const virtualFolder = makeFolder(name, `${parent.URI}/${encodeURIComponent(name)}`, FLAGS.Virtual, parent);
      virtualFolder._searchFolders = folders;
      virtualFolder._terms = terms;
      parent.subFolders.push(virtualFolder);
      created.push(virtualFolder);
      return { virtualFolder };
    },
    wrapVirtualFolder(folder) {
      return {
        get searchFolderURIs() { return (folder._searchFolders || []).map(f => f.URI).join('|'); },
        set searchFolders(val) { folder._searchFolders = val; },
      };
    },
  };
  const mail = { accounts: { allServers: [serverA, serverB], saveVirtualFolders() {} } };

  const scope = vm.createContext({ setTimeout, clearTimeout, console });
  vm.runInContext(fs.readFileSync('thunder-g/all-mail.js', 'utf8'), scope);

  const allMailSvc = scope.createAllMailService(mail, helper, smartMailbox, FLAGS);
  const unified = allMailSvc.unifiedFolder();
  const perA = allMailSvc.folderForServer(serverA);
  const perB = allMailSvc.folderForServer(serverB);

  assert.equal(unified.URI, 'mailbox://smart/All%20Mail');
  assert.deepEqual([...unified._searchFolders.map(f => f.URI)], ['imap://a/INBOX', 'imap://b/INBOX']);
  assert.equal(perA.URI, 'mailbox://smart/Thunder-G/server1/All%20Mail');
  assert.deepEqual([...perA._searchFolders.map(f => f.URI)], ['imap://a/INBOX']);
  assert.equal(perB.URI, 'mailbox://smart/Thunder-G/server2/All%20Mail');
  assert.deepEqual([...perB._searchFolders.map(f => f.URI)], ['imap://b/INBOX']);
  assert.equal(allMailSvc.isAllMailFolder(perA), true);
  assert.equal(allMailSvc.isAllMailFolder(perB), true);
  assert.equal(allMailSvc.serverForFolder(perA), serverA);
  assert.equal(allMailSvc.serverForFolder(perB), serverB);

  const starredSvc = scope.createStarredService(mail, helper, smartMailbox, FLAGS);
  const starredA = starredSvc.folderForServer(serverA);
  const starredB = starredSvc.folderForServer(serverB);
  assert.deepEqual([...starredA._searchFolders.map(f => f.URI)], ['imap://a/INBOX', 'imap://a/Sent']);
  assert.deepEqual([...starredB._searchFolders.map(f => f.URI)], ['imap://b/INBOX', 'imap://b/Sent']);
  assert.equal(starredSvc.isStarredFolder(starredA), true);

  allMailSvc.close();
  starredSvc.close();
});

test('installAllMailFolderMode and installStarredFolderMode place per-account virtual folders in each account and unified in smart mode', () => {
  function node() {
    return {
      children: [],
      attrs: {},
      events: {},
      classList: {
        items: new Set(),
        add(c) { this.items.add(c); },
        remove(c) { this.items.delete(c); },
        contains(c) { return this.items.has(c); },
      },
      get nextElementSibling() {
        const i = this.parentNode?.children.indexOf(this) ?? -1;
        return i >= 0 ? (this.parentNode.children[i + 1] || null) : null;
      },
      get lastElementChild() { return this.children.at(-1) || null; },
      append(child) { child.remove?.(); child.parentNode = this; this.children.push(child); },
      insertBefore(child, ref) {
        child.remove?.();
        child.parentNode = this;
        const i = this.children.indexOf(ref);
        if (i >= 0) this.children.splice(i, 0, child);
        else this.children.push(child);
      },
      setAttribute(k, v) { this.attrs[k] = v; },
      removeAttribute(k) { delete this.attrs[k]; },
      toggleAttribute(k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; },
      addEventListener(k, v) { this.events[k] = v; },
      removeEventListener(k) { delete this.events[k]; },
      remove() {
        if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode = null;
      },
      querySelector() { return node(); },
    };
  }

  const serverA = { key: 'server1', rootFolder: { URI: 'imap://a' } };
  const serverB = { key: 'server2', rootFolder: { URI: 'imap://b' } };
  serverA.rootFolder.server = serverA;
  serverB.rootFolder.server = serverB;

  const smartList = node();
  smartList.append(Object.assign(node(), { uri: 'mailbox://smart/Inbox' }));
  smartList.append(Object.assign(node(), { uri: 'mailbox://smart/Drafts' }));
  smartList.append(Object.assign(node(), { uri: 'mailbox://smart/Sent' }));

  const accountListA = node();
  accountListA.append(Object.assign(node(), { uri: 'imap://a/INBOX' }));
  accountListA.append(Object.assign(node(), { uri: 'imap://a/Drafts' }));
  accountListA.append(Object.assign(node(), { uri: 'imap://a/Sent' }));
  const accountRowA = Object.assign(node(), { uri: 'imap://a', _folder: serverA.rootFolder, childList: accountListA });

  const accountListB = node();
  accountListB.append(Object.assign(node(), { uri: 'imap://b/INBOX' }));
  accountListB.append(Object.assign(node(), { uri: 'imap://b/Drafts' }));
  accountListB.append(Object.assign(node(), { uri: 'imap://b/Sent' }));
  const accountRowB = Object.assign(node(), { uri: 'imap://b', _folder: serverB.rootFolder, childList: accountListB });

  const allList = node();
  allList.append(accountRowA);
  allList.append(accountRowB);

  const menu = node(), tree = node(), head = node(), separator = node();
  const doc = {
    head,
    createElement: node,
    createXULElement: node,
    getElementById: id => ({ folderTree: tree, folderModesContextMenuPopup: menu, separatorAfterFolderModes: separator }[id]),
  };
  let active = ['smart', 'all'];
  const pane = {
    _modes: {
      smart: {
        active: true,
        containerList: smartList,
        _folderTypes: [{ type: 'inbox', folderURI: 'mailbox://smart/Inbox' }, { type: 'drafts', folderURI: 'mailbox://smart/Drafts' }],
      },
      all: {
        active: true,
        containerList: allList,
      },
    },
    get activeModes() { return [...active]; },
    set activeModes(values) {
      active = values;
      for (const name of ['gmAllMail', 'gmStarred']) {
        const mode = this._modes[name];
        if (!mode) continue;
        if (values.includes(name)) {
          if (!mode.active) {
            mode.container = node();
            mode.containerHeader = { querySelector: () => node() };
            mode.containerList = node();
            mode.init();
          }
          mode.active = true;
        } else {
          mode.active = false;
        }
      }
    },
    _createFolderRow(modeName, folder, style) {
      return Object.assign(node(), { uri: folder.URI, modeName, style, childList: node() });
    },
    updateContextCheckedFolderMode() {},
    toggleFolderMode() {},
  };

  const scope = vm.createContext({ gmText: t => t, console });
  vm.runInContext(fs.readFileSync('thunder-g/all-mail.js', 'utf8'), scope);

  const mail = { accounts: { allServers: [serverA, serverB] } };
  const allMailService = {
    unifiedFolder: () => ({ URI: 'mailbox://smart/All%20Mail', name: 'All Mail' }),
    folderForServer: s => ({ URI: `mailbox://smart/Thunder-G/${s.key}/All%20Mail`, name: 'All Mail' }),
    subscribe: () => () => {},
  };
  const starredService = {
    unifiedFolder: () => ({ URI: 'mailbox://smart/Starred', name: 'Starred' }),
    folderForServer: s => ({ URI: `mailbox://smart/Thunder-G/${s.key}/Starred`, name: 'Starred' }),
    subscribe: () => () => {},
  };

  const prefs = { getBoolPref: () => true, setBoolPref() {} };
  const allMailCtrl = scope.installAllMailFolderMode({ document: doc, folderPane: pane }, allMailService, mail, prefs);
  const starredCtrl = scope.installStarredFolderMode({ document: doc, folderPane: pane }, starredService, mail, prefs);

  assert.deepEqual(smartList.children.map(c => c.uri), [
    'mailbox://smart/Inbox',
    'mailbox://smart/Drafts',
    'mailbox://smart/All%20Mail',
    'mailbox://smart/Starred',
    'mailbox://smart/Sent',
  ]);
  assert.deepEqual(accountListA.children.map(c => c.uri), [
    'imap://a/INBOX',
    'imap://a/Drafts',
    'mailbox://smart/Thunder-G/server1/All%20Mail',
    'mailbox://smart/Thunder-G/server1/Starred',
    'imap://a/Sent',
  ]);
  assert.deepEqual(accountListB.children.map(c => c.uri), [
    'imap://b/INBOX',
    'imap://b/Drafts',
    'mailbox://smart/Thunder-G/server2/All%20Mail',
    'mailbox://smart/Thunder-G/server2/Starred',
    'imap://b/Sent',
  ]);

  starredCtrl.close();
  allMailCtrl.close();
  assert.equal(smartList.children.length, 3);
  assert.equal(accountListA.children.length, 3);
  assert.equal(accountListB.children.length, 3);
});

test('smart mode unified All Mail and Starred expand into per-account rows for 2+ accounts and stay flat for 1 account', () => {
  function node() {
    return {
      children: [], attrs: {}, events: {}, classList: {
        items: new Set(), add(c) { this.items.add(c); }, remove(c) { this.items.delete(c); }, contains(c) { return this.items.has(c); },
      },
      get nextElementSibling() { const i = this.parentNode?.children.indexOf(this) ?? -1; return i >= 0 ? (this.parentNode.children[i + 1] || null) : null; },
      get lastElementChild() { return this.children.at(-1) || null; },
      append(child) { child.remove?.(); child.parentNode = this; this.children.push(child); },
      insertBefore(child, ref) { child.remove?.(); child.parentNode = this; const i = this.children.indexOf(ref); if (i >= 0) this.children.splice(i, 0, child); else this.children.push(child); },
      setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
      toggleAttribute(k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; },
      addEventListener(k, v) { this.events[k] = v; }, removeEventListener(k) { delete this.events[k]; },
      remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this); this.parentNode = null; },
      querySelector() { return node(); },
    };
  }

  const serverA = { key: 'server1', prettyName: 'Alice Gmail' };
  const serverB = { key: 'server2', prettyName: 'Bob Work' };
  let accounts = [
    { server: serverA, folder: { URI: 'mailbox://smart/Thunder-G/server1/All%20Mail', name: 'All Mail' } },
    { server: serverB, folder: { URI: 'mailbox://smart/Thunder-G/server2/All%20Mail', name: 'All Mail' } },
  ];
  const smartList = node();
  smartList.append(Object.assign(node(), { uri: 'mailbox://smart/Inbox' }));
  smartList.append(Object.assign(node(), { uri: 'mailbox://smart/Drafts' }));

  const menu = node(), tree = node(), head = node(), separator = node();
  const doc = {
    head, createElement: node, createXULElement: node,
    getElementById: id => ({ folderTree: tree, folderModesContextMenuPopup: menu, separatorAfterFolderModes: separator }[id]),
  };
  let active = ['smart'];
  const pane = {
    _modes: {
      smart: {
        active: true, containerList: smartList,
        _folderTypes: [{ type: 'inbox', folderURI: 'mailbox://smart/Inbox' }, { type: 'drafts', folderURI: 'mailbox://smart/Drafts' }],
      },
    },
    get activeModes() { return [...active]; },
    set activeModes(values) {
      active = values;
      const mode = this._modes.gmAllMail;
      if (mode && values.includes('gmAllMail')) {
        if (!mode.active) {
          mode.container = node(); mode.containerHeader = { querySelector: () => node() };
          mode.containerList = node(); mode.init();
        }
        mode.active = true;
      } else if (mode) mode.active = false;
    },
    _createFolderRow(modeName, folder, style) {
      return Object.assign(node(), { uri: folder.URI, modeName, style, childList: node() });
    },
    updateContextCheckedFolderMode() {},
    toggleFolderMode() {},
  };

  const scope = vm.createContext({ gmText: t => t, console });
  vm.runInContext(fs.readFileSync('thunder-g/all-mail.js', 'utf8'), scope);
  const service = {
    unifiedFolder: () => ({ URI: 'mailbox://smart/All%20Mail', name: 'All Mail' }),
    accountFolders: () => accounts,
    subscribe: () => () => {},
  };
  const ctrl = scope.installAllMailFolderMode({ document: doc, folderPane: pane }, service, { accounts: { allServers: [serverA, serverB] } }, { getBoolPref: () => true, setBoolPref() {} });

  const allMailRow = smartList.children.find(r => r.uri === 'mailbox://smart/All%20Mail');
  assert.equal(allMailRow.classList.contains('collapsed'), true);
  assert.deepEqual(allMailRow.childList.children.map(c => c.name), ['Alice Gmail', 'Bob Work']);
  assert.deepEqual(allMailRow.childList.children.map(c => c.uri), [
    'mailbox://smart/Thunder-G/server1/All%20Mail',
    'mailbox://smart/Thunder-G/server2/All%20Mail',
  ]);

  // Dropping to 1 account removes smart child rows.
  accounts = [accounts[0]];
  ctrl.refresh();
  assert.equal(allMailRow.childList.children.length, 0);
  ctrl.close();
});

test('installGmailFolderIcons orders both smart and multi-account all folder lists consistently', () => {
  function row(uri, flags = 0, extraClasses = []) {
    return {
      localName: 'li',
      uri,
      dataset: {},
      classList: { contains: c => extraClasses.includes(c), add() {}, remove() {} },
      _folder: {
        URI: uri,
        isSpecialFolder: mask => Boolean(flags & mask),
      },
      setAttribute(k, v) { if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v; },
      removeAttribute(k) { if (k.startsWith('data-')) delete this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())]; },
      querySelectorAll: () => [],
    };
  }
  function list(items) {
    return {
      children: [...items],
      insertBefore(el, ref) {
        this.children = this.children.filter(c => c !== el);
        const i = this.children.indexOf(ref);
        if (i >= 0) this.children.splice(i, 0, el);
        else this.children.push(el);
      },
    };
  }
  const smartRows = [
    row('mailbox://smart/Trash', FLAGS.Trash),
    row('mailbox://smart/Starred', 0, ['gm-unified-starred-row']),
    row('mailbox://smart/Sent', FLAGS.SentMail),
    row('mailbox://smart/All%20Mail', 0, ['gm-unified-all-mail-row']),
    row('mailbox://smart/Drafts', FLAGS.Drafts),
    row('mailbox://smart/Snoozed', 0, ['gm-unified-snoozed-row']),
    row('mailbox://smart/Inbox', FLAGS.Inbox),
  ];
  const smartList = list(smartRows);
  const accARows = [
    row('imap://a/Sent', FLAGS.SentMail),
    row('imap://a/All%20Mail', 0, ['gm-unified-all-mail-row']),
    row('imap://a/INBOX', FLAGS.Inbox),
    row('imap://a/Drafts', FLAGS.Drafts),
  ];
  const accBRows = [
    row('imap://b/Drafts', FLAGS.Drafts),
    row('imap://b/Starred', 0, ['gm-unified-starred-row']),
    row('imap://b/INBOX', FLAGS.Inbox),
  ];
  const accListA = list(accARows);
  const accListB = list(accBRows);
  const tree = { querySelectorAll: () => [...smartList.children, ...accListA.children, ...accListB.children] };
  const fullApi = fs.readFileSync('thunder-g/experiments/api.js', 'utf8');
  const start = fullApi.indexOf('function installGmailFolderIcons');
  const end = fullApi.indexOf('function mailPaneReady');
  const source = fullApi.slice(start, end);
  const scope = vm.createContext({ gmText: t => t, Ci: { nsMsgFolderFlags: FLAGS } });
  vm.runInContext(source, scope);
  const ctrl = scope.installGmailFolderIcons({
    document: { getElementById: id => id === 'folderTree' ? tree : null },
    folderPane: {
      _modes: {
        smart: { containerList: smartList },
        all: { containerList: { children: [{ childList: accListA }, { childList: accListB }] } },
      },
    },
  }, {});
  assert.deepEqual(smartList.children.map(r => r.uri), [
    'mailbox://smart/Inbox',
    'mailbox://smart/Snoozed',
    'mailbox://smart/Drafts',
    'mailbox://smart/All%20Mail',
    'mailbox://smart/Starred',
    'mailbox://smart/Sent',
    'mailbox://smart/Trash',
  ]);
  assert.deepEqual(accListA.children.map(r => r.uri), [
    'imap://a/INBOX',
    'imap://a/Drafts',
    'imap://a/All%20Mail',
    'imap://a/Sent',
  ]);
  assert.deepEqual(accListB.children.map(r => r.uri), [
    'imap://b/INBOX',
    'imap://b/Drafts',
    'imap://b/Starred',
  ]);
  ctrl.close();
});

test('installAllMailFolderMode and installStarredFolderMode hide duplicate Gmail All Mail and Starred rows and restore on close', () => {
  function node() {
    return {
      children: [], attrs: {}, events: {}, classList: {
        items: new Set(), add(c) { this.items.add(c); }, remove(c) { this.items.delete(c); }, contains(c) { return this.items.has(c); },
      },
      get nextElementSibling() { const i = this.parentNode?.children.indexOf(this) ?? -1; return i >= 0 ? (this.parentNode.children[i + 1] || null) : null; },
      get lastElementChild() { return this.children.at(-1) || null; },
      append(child) { child.remove?.(); child.parentNode = this; this.children.push(child); },
      insertBefore(child, ref) { child.remove?.(); child.parentNode = this; const i = this.children.indexOf(ref); if (i >= 0) this.children.splice(i, 0, child); else this.children.push(child); },
      setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
      toggleAttribute(k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; },
      addEventListener(k, v) { this.events[k] = v; }, removeEventListener(k) { delete this.events[k]; },
      remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this); this.parentNode = null; },
      querySelector() { return node(); },
    };
  }
  const gmailServer = { key: 'g1', hostName: 'imap.gmail.com', isGMailServer: true };
  const gmailRoot = { URI: 'imap://g', isServer: true, server: gmailServer };
  gmailServer.rootFolder = gmailRoot;
  const dupAllMailFolder = makeFolder('All Mail', 'imap://g/%5BGmail%5D/All%20Mail', FLAGS.Archive, { name: '[Gmail]', isServer: false }, gmailServer);
  const dupImportantFolder = makeFolder('Important', 'imap://g/Important', 0, gmailRoot, gmailServer);
  const dupStarredFolder = makeFolder('Starred', 'imap://g/Starred', 0, gmailRoot, gmailServer);
  const customFolder = makeFolder('ABQ', 'imap://g/ABQ', 0, gmailRoot, gmailServer);
  const userImportantFolder = makeFolder('important!', 'imap://g/important!', 0, gmailRoot, gmailServer);

  const accList = node();
  accList.append(Object.assign(node(), { uri: 'imap://g/INBOX' }));
  const dupAllMailRow = Object.assign(node(), { uri: dupAllMailFolder.URI, _folder: dupAllMailFolder, modeName: 'all' });
  const dupImportantRow = Object.assign(node(), { uri: dupImportantFolder.URI, _folder: dupImportantFolder, modeName: 'all' });
  const dupStarredRow = Object.assign(node(), { uri: dupStarredFolder.URI, _folder: dupStarredFolder, modeName: 'all' });
  const customRow = Object.assign(node(), { uri: customFolder.URI, _folder: customFolder, modeName: 'all' });
  const userImportantRow = Object.assign(node(), { uri: userImportantFolder.URI, _folder: userImportantFolder, modeName: 'all' });
  accList.append(dupAllMailRow);
  accList.append(dupImportantRow);
  accList.append(dupStarredRow);
  accList.append(customRow);
  accList.append(userImportantRow);

  const allList = node();
  allList.append(Object.assign(node(), { uri: 'imap://g', _folder: gmailRoot, childList: accList }));

  const menu = node(), tree = node(), head = node(), separator = node();
  tree.querySelectorAll = () => [...accList.children];
  const doc = {
    head, createElement: node, createXULElement: node,
    getElementById: id => ({ folderTree: tree, folderModesContextMenuPopup: menu, separatorAfterFolderModes: separator }[id]),
  };
  let active = ['all'];
  const pane = {
    _modes: { all: { active: true, containerList: allList } },
    get activeModes() { return [...active]; },
    set activeModes(values) {
      active = values;
      for (const name of ['gmAllMail', 'gmStarred']) {
        const mode = this._modes[name];
        if (!mode) continue;
        if (values.includes(name)) {
          if (!mode.active) {
            mode.container = node(); mode.containerHeader = { querySelector: () => node() };
            mode.containerList = node(); mode.init();
          }
          mode.active = true;
        } else mode.active = false;
      }
    },
    _createFolderRow(modeName, folder, style) {
      return Object.assign(node(), { uri: folder.URI, modeName, style, childList: node() });
    },
    updateContextCheckedFolderMode() {},
  };

  const scope = vm.createContext({ gmText: t => t, Ci: { nsMsgFolderFlags: FLAGS }, console });
  vm.runInContext(fs.readFileSync('thunder-g/all-mail.js', 'utf8'), scope);
  const mail = { accounts: { allServers: [gmailServer] } };
  const allMailCtrl = scope.installAllMailFolderMode({ document: doc, folderPane: pane }, {
    unifiedFolder: () => ({ URI: 'mailbox://smart/All%20Mail', name: 'All Mail' }),
    folderForServer: () => ({ URI: 'mailbox://smart/Thunder-G/g1/All%20Mail', name: 'All Mail' }),
    subscribe: () => () => {},
  }, mail, { getBoolPref: () => true, setBoolPref() {} });
  const starredCtrl = scope.installStarredFolderMode({ document: doc, folderPane: pane }, {
    unifiedFolder: () => ({ URI: 'mailbox://smart/Starred', name: 'Starred' }),
    folderForServer: () => ({ URI: 'mailbox://smart/Thunder-G/g1/Starred', name: 'Starred' }),
    subscribe: () => () => {},
  }, mail, { getBoolPref: () => true, setBoolPref() {} });

  assert.equal('data-gm-all-mail-duplicate' in dupAllMailRow.attrs, true);
  assert.equal('data-gm-all-mail-duplicate' in dupImportantRow.attrs, true);
  assert.equal('data-gm-starred-duplicate' in dupStarredRow.attrs, true);
  assert.equal('data-gm-all-mail-duplicate' in customRow.attrs, false);
  assert.equal('data-gm-all-mail-duplicate' in userImportantRow.attrs, false);
  assert.equal('data-gm-starred-duplicate' in customRow.attrs, false);

  starredCtrl.close();
  allMailCtrl.close();
  assert.equal('data-gm-all-mail-duplicate' in dupAllMailRow.attrs, false);
  assert.equal('data-gm-all-mail-duplicate' in dupImportantRow.attrs, false);
  assert.equal('data-gm-starred-duplicate' in dupStarredRow.attrs, false);
});

test('installGmailFolderIcons groups custom folders into collapsible Labels only for Gmail accounts (including nested labels) in smart and all modes', () => {
  function domNode(tag = 'div') {
    const el = {
      localName: tag,
      children: [],
      attrs: {},
      events: {},
      dataset: {},
      style: {
        _props: new Map(),
        getPropertyValue(k) { return this._props.get(k) || ''; },
        setProperty(k, v) { this._props.set(k, String(v)); },
        removeProperty(k) { this._props.delete(k); },
      },
      _className: '',
      get className() { return this._className; },
      set className(val) {
        this._className = val;
        this.classList._items = new Set(String(val).split(/\s+/).filter(Boolean));
      },
      classList: {
        _items: new Set(),
        add(...cs) { for (const c of cs) this._items.add(c); },
        remove(...cs) { for (const c of cs) this._items.delete(c); },
        contains(c) { return this._items.has(c); },
        toggle(c, force) {
          const on = force === undefined ? !this._items.has(c) : Boolean(force);
          if (on) this._items.add(c); else this._items.delete(c);
          return on;
        },
      },
      append(...nodes) {
        for (const n of nodes) {
          n.remove?.();
          n.parentNode = this;
          this.children.push(n);
        }
      },
      insertBefore(n, ref) {
        n.remove?.();
        n.parentNode = this;
        const i = this.children.indexOf(ref);
        if (i >= 0) this.children.splice(i, 0, n);
        else this.children.push(n);
      },
      remove() {
        if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode = null;
      },
      setAttribute(k, v) { this.attrs[k] = v; },
      removeAttribute(k) { delete this.attrs[k]; },
      hasAttribute(k) { return k in this.attrs; },
      addEventListener(k, fn) { this.events[k] = fn; },
      querySelector(sel) {
        if (sel === 'ul') return this.children.find(c => c.localName === 'ul') || null;
        if (sel === '.container') return this.children.find(c => c.classList?.contains('container')) || null;
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const match = c => sel.split(',').map(s => s.trim()).some(part => {
          if (part === 'li') return c.localName === 'li';
          if (part.startsWith('.')) return c.classList?.contains(part.slice(1));
          return false;
        });
        const walk = node => {
          for (const c of node.children || []) {
            if (match(c)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  }
  const icloudServer = { hostName: 'imap.mail.me.com', isGMailServer: false };
  const gmailServer = { hostName: 'imap.gmail.com', isGMailServer: true };
  function folderRow(uri, flags = 0, depth = 1, server = null, name = '') {
    const r = domNode('li');
    r.uri = uri;
    r.style.setProperty('--depth', depth);
    r._folder = { URI: uri, server, name, isSpecialFolder: mask => Boolean(flags & mask) };
    return r;
  }

  const smartGmailList = domNode('ul');
  smartGmailList.append(folderRow('imap://b/ABQ', 0, 1, gmailServer, 'ABQ'));
  const smartServerRow = domNode('li');
  smartServerRow.dataset.serverType = 'imap';
  smartServerRow._folder = { server: gmailServer, isServer: true };
  smartServerRow.childList = smartGmailList;
  smartServerRow.append(smartGmailList);

  const smartList = domNode('ul');
  smartList.append(folderRow('mailbox://smart/Inbox', FLAGS.Inbox, 0));
  smartList.append(smartServerRow);

  // Non-Gmail account (iCloud+): Later must remain a normal folder without a Labels wrapper.
  const accListA = domNode('ul');
  accListA.append(folderRow('imap://a/INBOX', FLAGS.Inbox, 1, icloudServer, 'Inbox'));
  const laterRowA = folderRow('imap://a/Later', 0, 1, icloudServer, 'Later');
  accListA.append(laterRowA);

  // Gmail account: custom labels + nested label children are grouped under collapsible Labels.
  const accListB = domNode('ul');
  accListB.append(folderRow('imap://b/INBOX', FLAGS.Inbox, 1, gmailServer, 'Inbox'));
  const abqRow = folderRow('imap://b/ABQ', 0, 1, gmailServer, 'ABQ');
  const securityRow = folderRow('imap://b/security', 0, 1, gmailServer, 'security');
  const nestedList = domNode('ul');
  const frontDoorRow = folderRow('imap://b/security/front%20door', 0, 2, gmailServer, 'front door');
  nestedList.append(frontDoorRow);
  securityRow.childList = nestedList;
  securityRow.append(nestedList);
  accListB.append(abqRow, securityRow);

  const allList = domNode('ul');
  const accRowA = domNode('li'); accRowA._folder = { server: icloudServer, isServer: true }; accRowA.childList = accListA; accRowA.append(accListA);
  const accRowB = domNode('li'); accRowB._folder = { server: gmailServer, isServer: true }; accRowB.childList = accListB; accRowB.append(accListB);
  allList.append(accRowA, accRowB);

  const tree = domNode('div');
  tree.append(smartList, allList);

  const fullApi = fs.readFileSync('thunder-g/experiments/api.js', 'utf8');
  const start = fullApi.indexOf('function installGmailFolderIcons');
  const end = fullApi.indexOf('function mailPaneReady');
  const scope = vm.createContext({ gmText: t => t, Ci: { nsMsgFolderFlags: FLAGS } });
  vm.runInContext(fullApi.slice(start, end), scope);

  const ctrl = scope.installGmailFolderIcons({
    document: {
      getElementById: id => id === 'folderTree' ? tree : null,
      createElement: tag => domNode(tag),
    },
    folderPane: {
      _modes: {
        smart: { containerList: smartList },
        all: { containerList: allList },
      },
    },
  }, { tags: { getAllTags: () => [{ tag: 'ABQ', color: '#ff5500' }] } });

  // Smart mode Gmail account sub-list has collapsed Labels + hidden ABQ row.
  const smartGroup = smartGmailList.children.find(r => r.classList.contains('gm-labels-group-row'));
  const smartAbq = smartGmailList.children.find(r => r.uri === 'imap://b/ABQ');
  assert.ok(smartGroup);
  assert.equal(smartGroup.classList.contains('collapsed'), true);
  assert.equal(smartAbq.classList.contains('gm-labels-hidden'), true);
  smartGroup.querySelector('.container').events.click({});
  assert.equal(smartGroup.classList.contains('collapsed'), false);
  assert.equal(smartAbq.classList.contains('gm-labels-hidden'), false);

  // Non-Gmail account (iCloud+) does NOT wrap Later in Labels.
  assert.deepEqual(accListA.children.map(r => r.uri), ['imap://a/INBOX', 'imap://a/Later']);
  assert.equal(laterRowA.classList.contains('gm-label-item'), false);
  assert.equal(laterRowA.classList.contains('gm-labels-hidden'), false);

  // Gmail account groups ABQ + security under Labels, and styles nested front door with a color.
  assert.deepEqual(accListB.children.map(r => r.uri || 'LABELS'), ['imap://b/INBOX', 'LABELS', 'imap://b/ABQ', 'imap://b/security']);
  assert.equal(abqRow.classList.contains('gm-labels-hidden'), true);
  assert.equal(abqRow.style.getPropertyValue('--gm-label-color'), '#ff5500');
  assert.equal(frontDoorRow.classList.contains('gm-nested-label-item'), true);
  assert.equal(frontDoorRow.classList.contains('gm-labels-hidden'), false);
  assert.match(frontDoorRow.style.getPropertyValue('--gm-label-color'), /^#[0-9a-f]{6}$/i);

  // Expanding Gmail Labels reveals ABQ and security.
  accListB.children[1].querySelector('.container').events.click({});
  assert.equal(abqRow.classList.contains('gm-labels-hidden'), false);
  assert.equal(securityRow.classList.contains('gm-labels-hidden'), false);

  // Closing removes Labels rows and restores custom folder rows.
  ctrl.close();
  assert.deepEqual(accListB.children.map(r => r.uri), ['imap://b/INBOX', 'imap://b/ABQ', 'imap://b/security']);
  assert.equal(abqRow.classList.contains('gm-labels-hidden'), false);
  assert.equal(abqRow.style.getPropertyValue('--gm-label-color'), '');
  assert.equal(frontDoorRow.classList.contains('gm-nested-label-item'), false);
  assert.equal(frontDoorRow.style.getPropertyValue('--gm-label-color'), '');
});

test('derivedRowFolderChips discovers all other Gmail label folders sharing the same Message-ID', () => {
  const gmailServer = { hostName: 'imap.gmail.com', isGMailServer: true };
  const root = makeFolder('Gmail', 'imap://g', 0, null, gmailServer);
  root.isServer = true;
  gmailServer.rootFolder = root;

  const inbox = makeFolder('Inbox', 'imap://g/INBOX', FLAGS.Inbox, root, gmailServer);
  const abq = makeFolder('ABQ', 'imap://g/ABQ', 0, root, gmailServer);
  const badminton = makeFolder('badminton', 'imap://g/badminton', 0, root, gmailServer);
  const important = makeFolder('Important', 'imap://g/Important', 0, root, gmailServer);
  const archive = makeFolder('All Mail', 'imap://g/%5BGmail%5D/All%20Mail', FLAGS.Archive, root, gmailServer);
  root.subFolders = [inbox, abq, badminton, important, archive];

  const msgId = 'msg-123@example.com';
  inbox.msgDatabase = { getMsgHdrForMessageID: id => (id === msgId ? { messageId: msgId } : null) };
  abq.msgDatabase = { getMsgHdrForMessageID: id => (id === msgId ? { messageId: msgId } : null) };
  badminton.msgDatabase = { getMsgHdrForMessageID: () => null };
  important.msgDatabase = { getMsgHdrForMessageID: id => (id === msgId ? { messageId: msgId } : null) };
  archive.msgDatabase = { getMsgHdrForMessageID: id => (id === msgId ? { messageId: msgId } : null) };

  const scope = vm.createContext({ gmText: t => t });
  vm.runInContext(fs.readFileSync('thunder-g/labels.js', 'utf8'), scope);

  const chips = scope.derivedRowFolderChips({ index: 0 }, { messageId: msgId, folder: abq }, null, FLAGS, t => t);
  assert.deepEqual([...chips.map(c => c.label)], ['Inbox', 'ABQ']);
});

test('singleGmailLabelServer, gmailAccountLabelFolders, and applyGmailFolderLabel manage Gmail labels safely', async () => {
  const gmailServer = { hostName: 'imap.gmail.com', isGMailServer: true };
  const icloudServer = { hostName: 'imap.mail.me.com', isGMailServer: false };
  const gRoot = makeFolder('Gmail', 'imap://g', 0, null, gmailServer);
  gRoot.isServer = true;
  gmailServer.rootFolder = gRoot;
  const gInbox = makeFolder('Inbox', 'imap://g/INBOX', FLAGS.Inbox, gRoot, gmailServer);
  const gAbq = makeFolder('ABQ', 'imap://g/ABQ', 0, gRoot, gmailServer);
  const gBadminton = makeFolder('badminton', 'imap://g/badminton', 0, gRoot, gmailServer);
  const gSent = makeFolder('Sent', 'imap://g/Sent', FLAGS.SentMail, gRoot, gmailServer);
  gRoot.subFolders = [gInbox, gAbq, gBadminton, gSent];

  const iRoot = makeFolder('iCloud', 'imap://i', 0, null, icloudServer);
  iRoot.isServer = true;
  icloudServer.rootFolder = iRoot;
  const iInbox = makeFolder('Inbox', 'imap://i/INBOX', FLAGS.Inbox, iRoot, icloudServer);
  iRoot.subFolders = [iInbox];

  const msgId = 'msg-abc@example.com';
  const inboxHdr = { messageId: msgId, messageKey: 1, folder: gInbox };
  const abqHdr = { messageId: msgId, messageKey: 2, folder: gAbq };
  gInbox.msgDatabase = { getMsgHdrForMessageID: id => (id === msgId ? inboxHdr : null) };
  gAbq.msgDatabase = { getMsgHdrForMessageID: id => (id === msgId ? abqHdr : null) };
  gBadminton.msgDatabase = { getMsgHdrForMessageID: () => null };

  const copied = [];
  const deleted = [];
  gAbq.deleteMessages = msgs => deleted.push(...msgs);
  gBadminton.deleteMessages = msgs => deleted.push(...msgs);
  const mail = {
    copy: {
      copyMessages(src, list, dst, _isMove, listener) {
        copied.push({ src: src.URI, dst: dst.URI, count: list.length });
        listener?.OnStopCopy?.(0);
      },
    },
    tags: { getAllTags: () => [] },
  };

  const scope = vm.createContext({ gmText: t => t, setTimeout, console });
  vm.runInContext(fs.readFileSync('thunder-g/labels.js', 'utf8'), scope);

  assert.equal(scope.singleGmailLabelServer([inboxHdr]), gmailServer);
  assert.equal(scope.singleGmailLabelServer([{ folder: iInbox }]), null);
  assert.equal(scope.singleGmailLabelServer([inboxHdr, { folder: iInbox }]), null);

  const labels = scope.gmailAccountLabelFolders(gmailServer, FLAGS, mail);
  assert.deepEqual([...labels.map(l => l.label)], ['ABQ', 'badminton']);
  assert.deepEqual({ ...scope.gmailFolderLabelState(gAbq, [inboxHdr]) }, { checked: true, mixed: false });
  assert.deepEqual({ ...scope.gmailFolderLabelState(gBadminton, [inboxHdr]) }, { checked: false, mixed: false });

  // Adding badminton copies the message into badminton.
  assert.equal(scope.applyGmailFolderLabel([inboxHdr], gBadminton, true, mail, FLAGS), true);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(copied, [{ src: 'imap://g/INBOX', dst: 'imap://g/badminton', count: 1 }]);

  // Removing ABQ deletes the ABQ copy because Inbox copy still exists.
  assert.equal(scope.applyGmailFolderLabel([inboxHdr], gAbq, false, mail, FLAGS), true);
  assert.deepEqual(deleted, [abqHdr]);

  // Removing ABQ when it is the ONLY remaining copy is blocked for safety.
  const lonelyHdr = { messageId: 'lonely@example.com', messageKey: 99, folder: gAbq };
  deleted.length = 0;
  assert.equal(scope.applyGmailFolderLabel([lonelyHdr], gAbq, false, mail, FLAGS), false);
  assert.equal(deleted.length, 0);
});
