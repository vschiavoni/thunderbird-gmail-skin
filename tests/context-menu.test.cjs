const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeNode(tag, attrs = {}) {
  const listeners = new Map();
  const attributes = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
  const children = [];
  const node = {
    tagName: tag.toUpperCase(),
    localName: tag,
    parentNode: null,
    hidden: false,
    textContent: '',
    get id() { return attributes.get('id') || ''; },
    set id(val) { attributes.set('id', String(val)); },
    get children() { return children; },
    classList: {
      contains(cls) {
        return (attributes.get('class') || '').split(/\s+/).filter(Boolean).includes(cls);
      },
      add(cls) {
        const set = new Set((attributes.get('class') || '').split(/\s+/).filter(Boolean));
        set.add(cls);
        attributes.set('class', [...set].join(' '));
      },
    },
    setAttribute(k, v) { attributes.set(k, String(v)); },
    getAttribute(k) { return attributes.has(k) ? attributes.get(k) : null; },
    hasAttribute(k) { return attributes.has(k); },
    removeAttribute(k) { attributes.delete(k); },
    toggleAttribute(k, force) {
      const has = attributes.has(k);
      const next = force === undefined ? !has : !!force;
      if (next) attributes.set(k, '');
      else attributes.delete(k);
      return next;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      event.target ??= node;
      for (const fn of [...(listeners.get(event.type) || [])]) fn(event);
      return true;
    },
    append(...nodes) {
      for (const child of nodes) {
        if (child.parentNode) {
          const idx = child.parentNode.children.indexOf(child);
          if (idx >= 0) child.parentNode.children.splice(idx, 1);
        }
        child.parentNode = node;
        children.push(child);
      }
    },
    remove() {
      if (!node.parentNode) return;
      const idx = node.parentNode.children.indexOf(node);
      if (idx >= 0) node.parentNode.children.splice(idx, 1);
      node.parentNode = null;
    },
    querySelectorAll(sel) {
      if (sel === 'menuitem[type="checkbox"]') {
        return children.filter(c => c.localName === 'menuitem' && c.getAttribute('type') === 'checkbox');
      }
      return [];
    },
    querySelector(sel) {
      if (sel === 'menupopup') return children.find(c => c.localName === 'menupopup') || null;
      return null;
    },
    getBoundingClientRect() {
      return { left: 120, top: 200, right: 360, bottom: 200, width: 240, height: 0 };
    },
  };
  return node;
}

function createFixture({
  folderFlags = 0x1000, // Inbox
  isRead = false,
  junkscore = '',
  isIgnored = false,
  isSnoozed = false,
  author = 'Example Sender <sender@example.com>',
  enabled = true,
  hideMessageItems = false,
  showCopyItem = false,
  messageCount = 1,
  scopedOptions = {},
} = {}) {
  const head = makeNode('head');
  const popup = makeNode('menupopup', { id: 'mailContext' });
  const nav = makeNode('hbox', { id: 'mailContext-navigation' });
  const replySender = makeNode('menuitem', { id: 'mailContext-replySender', label: 'Reply' });
  const moveMenu = makeNode('menu', { id: 'mailContext-moveMenu', label: 'Move To', accesskey: 'M', 'data-l10n-id': 'mail-context-move-to' });
  const tagsMenu = makeNode('menu', { id: 'mailContext-tags', label: 'Tag', accesskey: 'g' });
  const tagPopup = makeNode('menupopup', { id: 'mailContext-tagpopup' });
  const tagWork = makeNode('menuitem', { type: 'checkbox', value: 'work', label: 'Work' });
  const tagPersonal = makeNode('menuitem', { type: 'checkbox', value: 'personal', label: 'Personal' });
  tagPopup.append(tagWork, tagPersonal);
  tagsMenu.append(tagPopup);
  const deleteItem = makeNode('menuitem', { id: 'mailContext-delete', label: 'Delete' });
  const openWinCalls = [];
  const openWinItem = makeNode('menuitem', { id: 'mailContext-openNewWindow', label: 'Open in New Window' });
  openWinItem.disabled = false;
  openWinItem.doCommand = () => openWinCalls.push('openNewWindow');
  const ignoreItem = makeNode('menuitem', { id: 'mailContext-ignoreThread', label: 'Ignore Thread' });
  if (isIgnored) ignoreItem.setAttribute('checked', 'true');
  const copyItem = makeNode('menuitem', { id: 'mailContext-copy', label: 'Copy' });
  copyItem.hidden = !showCopyItem;
  if (hideMessageItems) {
    replySender.hidden = true;
    moveMenu.hidden = true;
    deleteItem.hidden = true;
    openWinItem.hidden = true;
  }
  popup.append(nav, replySender, moveMenu, tagsMenu, deleteItem, openWinItem, ignoreItem, copyItem);

  const byId = new Map([
    ['mailContext', popup],
    ['mailContext-navigation', nav],
    ['mailContext-replySender', replySender],
    ['mailContext-moveMenu', moveMenu],
    ['mailContext-tags', tagsMenu],
    ['mailContext-delete', deleteItem],
    ['mailContext-openNewWindow', openWinItem],
    ['mailContext-ignoreThread', ignoreItem],
    ['mailContext-copy', copyItem],
  ]);

  const searchEvents = [];
  const searchInput = { value: '' };
  const searchBar = {
    shadowRoot: { querySelector: sel => sel === 'input' ? searchInput : null },
    dispatchEvent(evt) { searchEvents.push(evt); return true; },
  };

  const inboxFolder = { URI: 'imap://example.com/INBOX', isSpecialFolder: flag => (flag & 0x1000) !== 0 };
  const folder = {
    URI: 'imap://example.com/Current',
    isSpecialFolder: flag => (folderFlags & flag) !== 0,
    msgDatabase: { isIgnored: () => isIgnored },
    server: { rootFolder: { getFolderWithFlags: flag => (flag & 0x1000) ? inboxFolder : null } },
  };
  const header = {
    messageKey: 42,
    isRead,
    mime2DecodedAuthor: author,
    folder,
    getStringProperty: key => key === 'junkscore' ? junkscore : '',
  };
  const headers = Array.from({ length: messageCount }, (_, idx) => idx === 0 ? header : { ...header, messageKey: 42 + idx });

  const commands = [];
  const snoozeCalls = [];
  const doc = {
    head,
    documentElement: head,
    createElement: tag => makeNode(tag),
    createXULElement: tag => makeNode(tag),
    getElementById: id => byId.get(id) || null,
    querySelector: sel => sel === 'global-search-bar' ? searchBar : null,
  };
  const win = {
    document: doc,
    gFolder: folder,
    gDBView: { getSelectedMsgHdrs: () => headers },
    commandController: {
      isCommandEnabled: cmd => cmd !== 'cmd_openNewWindow',
      doCommand: (cmd, arg) => commands.push([cmd, arg]),
    },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
  };
  win.top = win;

  const scope = require('./localization-context.cjs').createContext({
    console,
    Ci: { nsMsgFolderFlags: { Inbox: 0x1000, Archive: 0x4000, Junk: 0x40000000, Trash: 0x0100 } },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../thunder-g/context-menu.js'), 'utf8'), scope);
  let currentEnabled = enabled;
  const controller = scope.installGmailContextMenu(win, {
    isEnabled: () => currentEnabled,
    isSnoozed: () => isSnoozed,
    onSnooze: anchor => snoozeCalls.push(anchor),
    ...scopedOptions,
  });

  return {
    popup,
    win,
    scope,
    headers,
    head,
    moveMenu,
    tagsMenu,
    tagPopup,
    tagWork,
    tagPersonal,
    commands,
    openWinCalls,
    snoozeCalls,
    searchEvents,
    searchInput,
    inboxFolder,
    controller,
    setEnabled(val) { currentEnabled = val; },
    show() { popup.dispatchEvent({ type: 'popupshowing', target: popup }); },
    hide() { popup.dispatchEvent({ type: 'popuphiding', target: popup }); },
  };
}

test('Gmail context menu groups actions with Material icons and restores on hide', () => {
  const f = createFixture();
  f.show();

  assert.equal(f.popup.getAttribute('data-gm-context-menu'), 'true');
  assert.ok(f.head.children.some(n => n.id === 'gm-context-menu-style'));

  const visible = f.popup.children.filter(n => n.getAttribute('data-gm-context-hidden') !== 'true');
  const labels = visible.map(n => n.localName === 'menuseparator' ? '---' : n.getAttribute('label'));
  assert.deepEqual(labels, [
    'Reply',
    'Reply all',
    'Forward',
    'Forward as attachment',
    '---',
    'Archive',
    'Move to spam',
    'Delete',
    'Mark as read',
    'Snooze',
    '---',
    'Move to',
    'Label as',
    'Mute',
    '---',
    'Find emails from Example Sender',
    '---',
    'Open in new window',
  ]);

  assert.equal(f.moveMenu.getAttribute('data-gm-icon'), 'move_to');
  assert.equal(f.tagsMenu.getAttribute('data-gm-icon'), 'label');
  assert.equal(f.moveMenu.hasAttribute('accesskey'), false);
  assert.equal(f.moveMenu.hasAttribute('data-l10n-id'), false);

  const openWinBtn = visible.find(n => n.id === 'gm-context-open-window');
  assert.equal(openWinBtn.hasAttribute('disabled'), false);
  openWinBtn.dispatchEvent({ type: 'command' });
  assert.deepEqual(f.openWinCalls, ['openNewWindow']);

  // Test Find emails from sender
  const findItem = visible.find(n => n.id === 'gm-context-find-sender');
  findItem.dispatchEvent({ type: 'command' });
  assert.equal(f.searchInput.value, 'from:sender@example.com');
  assert.equal(f.searchEvents.length, 1);
  assert.equal(f.searchEvents[0].detail, 'from:sender@example.com');

  // Test Snooze
  const snoozeItem = visible.find(n => n.id === 'gm-context-snooze');
  snoozeItem.dispatchEvent({ type: 'command' });
  assert.equal(f.snoozeCalls.length, 1);
  assert.equal(f.snoozeCalls[0].getBoundingClientRect().left, 120);

  // Label as submenu items stay open for multi-label selection
  f.popup.dispatchEvent({ type: 'popupshowing', target: f.tagPopup });
  assert.equal(f.tagWork.getAttribute('closemenu'), 'none');
  assert.equal(f.tagPersonal.getAttribute('closemenu'), 'none');

  // Restore on hide
  f.hide();
  assert.equal(f.popup.hasAttribute('data-gm-context-menu'), false);
  assert.equal(f.moveMenu.getAttribute('label'), 'Move To');
  assert.equal(f.moveMenu.getAttribute('accesskey'), 'M');
  assert.equal(f.moveMenu.getAttribute('data-l10n-id'), 'mail-context-move-to');
  assert.equal(f.tagsMenu.getAttribute('label'), 'Tag');
  assert.equal(f.popup.children.some(n => n.classList.contains('gm-context-custom')), false);

  f.controller.close();
  assert.equal(f.head.children.some(n => n.id === 'gm-context-menu-style'), false);
});

test('Gmail context menu adapts labels for Junk, Trash, read, snoozed, and ignored messages', () => {
  const junkFixture = createFixture({
    folderFlags: 0x40000000,
    isRead: true,
    isIgnored: true,
    isSnoozed: true,
    author: 'alerts@example.com',
  });
  junkFixture.show();
  const junkLabels = junkFixture.popup.children
    .filter(n => n.getAttribute('data-gm-context-hidden') !== 'true' && n.localName !== 'menuseparator')
    .map(n => n.getAttribute('label'));
  assert.ok(junkLabels.includes('Move to inbox'));
  assert.ok(junkLabels.includes('Not spam'));
  assert.ok(junkLabels.includes('Mark as unread'));
  assert.ok(junkLabels.includes('Unsnooze'));
  assert.ok(junkLabels.includes('Unmute'));
  assert.ok(junkLabels.includes('Find emails from alerts@example.com'));

  const moveInboxItem = junkFixture.popup.children.find(n => n.id === 'gm-context-move-inbox');
  moveInboxItem.dispatchEvent({ type: 'command' });
  assert.deepEqual(junkFixture.commands, [['cmd_moveMessage', junkFixture.inboxFolder]]);

  const trashFixture = createFixture({ folderFlags: 0x0100 });
  trashFixture.show();
  const trashLabels = trashFixture.popup.children
    .filter(n => n.getAttribute('data-gm-context-hidden') !== 'true' && n.localName !== 'menuseparator')
    .map(n => n.getAttribute('label'));
  assert.ok(trashLabels.includes('Move to inbox'));
  assert.ok(trashLabels.includes('Delete forever'));
});

test('Non-message context menu (link/selection) and disabled preference leave native menu untouched', () => {
  const selectionFixture = createFixture({ hideMessageItems: true, showCopyItem: true });
  selectionFixture.show();
  assert.equal(selectionFixture.popup.hasAttribute('data-gm-context-menu'), false);
  assert.equal(selectionFixture.popup.children.some(n => n.classList.contains('gm-context-custom')), false);

  const disabledFixture = createFixture({ enabled: false });
  disabledFixture.show();
  assert.equal(disabledFixture.popup.hasAttribute('data-gm-context-menu'), false);
});

test('Multi-selection shows unselectable count header and hides single-message items', () => {
  const multi = createFixture({ messageCount: 3 });
  multi.show();
  const visible = multi.popup.children.filter(n => n.getAttribute('data-gm-context-hidden') !== 'true');
  assert.equal(visible[0].id, 'gm-context-selection-header');
  assert.equal(visible[0].getAttribute('label'), '3 emails selected');
  assert.equal(visible[0].getAttribute('disabled'), 'true');
  assert.equal(visible[1].localName, 'menuseparator');
  assert.equal(visible.some(n => n.id === 'gm-context-find-sender'), false);
  assert.equal(visible.some(n => n.id === 'gm-context-open-window'), false);
});

test('menu resolves seven native messages to ten logical messages and actions use that snapshot',async()=>{
 let finish;const calls=[];
 const f=createFixture({messageCount:7,scopedOptions:{
   resolveConversationHeaders:()=>new Promise(resolve=>finish=resolve),
   runConversationAction:(...args)=>calls.push(args)
 }});
 f.show();
 const item=id=>f.popup.children.find(n=>n.id===id);
 assert.equal(item('gm-context-selection-header').getAttribute('label'),'Loading conversation…');
 assert.equal(item('gm-context-delete').getAttribute('disabled'),'true');
 const ten=[...f.headers,...[101,102,103].map(messageKey=>({...f.headers[0],messageKey,folder:{URI:'sent'}}))];
 finish(ten);await new Promise(setImmediate);
 assert.equal(item('gm-context-selection-header').getAttribute('label'),'10 emails selected');
 item('gm-context-mark-read').dispatchEvent({type:'command'});
 assert.equal(calls[0][0],'cmd_markAsRead');assert.equal(calls[0][1].length,10);
 f.hide();f.controller.close();
});

test('closed menu ignores a late conversation resolution',async()=>{
 let finish;
 const f=createFixture({scopedOptions:{resolveConversationHeaders:()=>new Promise(resolve=>finish=resolve),runConversationAction(){throw Error('must not run')}}});
 f.show();f.hide();finish(f.headers);await new Promise(setImmediate);
 assert.equal(f.popup.hasAttribute('data-gm-context-menu'),false);f.controller.close();
});

test('conversation actions batch Inbox, Sent and Archives explicitly without using native selection',()=>{
 const f=createFixture(),calls=[];
 f.scope.conversationPhysicalMessages=messages=>messages;
 const folders=['inbox','sent','archive'].map(URI=>({URI,isSpecialFolder:()=>false,
   markMessagesRead:(headers,read)=>calls.push(['read',URI,headers.length,read]),
   deleteMessages:(headers,...args)=>calls.push(['delete',URI,headers.length,...args])}));
 const headers=Array.from({length:10},(_,i)=>({folder:folders[i%3],messageKey:i}));
 f.scope.runConversationContextAction(f.win,'cmd_markAsRead',headers,null,{});
 assert.deepEqual(calls.map(c=>c.slice(0,4)),[['read','inbox',4,true],['read','sent',3,true],['read','archive',3,true]]);
 calls.length=0;
 f.scope.runConversationContextAction(f.win,'cmd_deleteMessage',headers,null,{});
 assert.deepEqual(calls.map(c=>c.slice(0,3)),[['delete','inbox',4],['delete','sent',3],['delete','archive',3]]);
 calls.length=0;
 const mail={copy:{copyMessages:(folder,items,dest,move,listener,msgWindow,undo)=>calls.push([folder.URI,items.length,dest.URI,move,undo])}};
 f.scope.runConversationContextAction(f.win,'cmd_moveMessage',headers,{URI:'target'},mail);
 assert.deepEqual(calls,[['inbox',4,'target',true,true],['sent',3,'target',true,true],['archive',3,'target',true,true]]);
 f.controller.close();
});

test('only the popup content paints the Gmail menu surface', () => {
  const f = createFixture();
  f.show();
  const css = f.head.children.find(n => n.id === 'gm-context-menu-style').textContent;
  const root = '#mailContext[data-gm-context-menu]';
  const rule = selector => css.split(selector + ' {')[1].split('}')[0];
  assert.match(rule(root), /background: transparent !important/);
  assert.match(rule(root), /border: 0 !important/);
  assert.match(rule(root), /padding: 0 !important/);
  assert.match(rule(root), /box-shadow: none !important/);
  const content = rule(root + '::part(content)');
  assert.ok(content.includes('background: var(--gm-menu-bg)'));
  assert.match(content, /border: 1px solid/);
  assert.match(content, /padding: 6px 0/);
  f.hide();
  assert.equal(f.popup.hasAttribute('data-gm-context-menu'), false);
});

 test('sender search preserves decoded Unicode and decodes raw MIME headers only once', () => {
  const {scope}=createFixture();
  for(const name of ['João R. Campos','José Orlando Pereira','Secrétariat Rectorat']) {
    const raw=`${name} <sender@example.com>`;
    const mail={headerParser:{parseDecodedHeader(value){assert.equal(value,raw);return [{name,email:'sender@example.com'}]},parseEncodedHeader(){throw new Error('Unicode must not be decoded as bytes')}}};
    assert.equal(scope.parseContextSender({mime2DecodedAuthor:raw},mail).displayName,name);
  }
  const raw='=?UTF-8?Q?Jo=C3=A3o?= <sender@example.com>';
  const mail={headerParser:{parseEncodedHeader(value){assert.equal(value,raw);return [{name:'João',email:'sender@example.com'}]}}};
  assert.equal(scope.parseContextSender({author:raw},mail).displayName,'João');
 });

test('sender search stays visible for one row after resolving a multi-message conversation', async()=>{
 const f=createFixture({scopedOptions:{resolveConversationHeaders:headers=>Promise.resolve([headers[0],{...headers[0],messageKey:99}])}});
 f.show();await new Promise(resolve=>setImmediate(resolve));
 const item=f.popup.children.find(n=>n.id==='gm-context-find-sender');
 assert.ok(item,'whole-conversation scope must not hide the row sender search');
 assert.equal(item.getAttribute('label'),'Find emails from Example Sender');
});
