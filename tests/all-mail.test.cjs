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

  controller.close();
});
