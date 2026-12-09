const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const scope = vm.createContext({ Set, Map, Array, Object, Number, Math, console });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../thunder-g/navigation-history.js'), 'utf8'), scope);

test('createNavigationHistory tracks bounded Back/Forward states and deduplicates', () => {
  const restored = [];
  const history = scope.createNavigationHistory({
    maxEntries: 3,
    onRestore: entry => { restored.push(entry); }
  });

  assert.equal(history.canBack(), false);
  assert.equal(history.canForward(), false);

  assert.equal(history.push({ folderURI: 'imap://a/INBOX', page: 0, scrollTop: 0 }), true);
  // Same state with updated scroll updates in-place instead of pushing.
  assert.equal(history.push({ folderURI: 'imap://a/INBOX', page: 0, scrollTop: 120 }), false);
  assert.equal(history.current().scrollTop, 120);

  assert.equal(history.push({ folderURI: 'imap://a/INBOX', page: 1, scrollTop: 0 }), true);
  assert.equal(history.push({ folderURI: 'imap://a/INBOX', page: 1, message: { key: 10, folderURI: 'imap://a/INBOX' } }), true);
  // Pushing a 4th entry with maxEntries=3 evicts the oldest (page 0).
  assert.equal(history.push({ folderURI: 'imap://a/Sent', page: 0 }), true);
  assert.equal(history.size(), 3);

  assert.equal(history.back(), true);
  assert.equal(history.current().message.key, 10);
  assert.equal(history.canForward(), true);

  assert.equal(history.back(), true);
  assert.equal(history.current().page, 1);
  assert.equal(history.current().message, null);
  assert.equal(history.canBack(), false);

  assert.equal(history.forward(), true);
  assert.equal(history.current().message.key, 10);

  // New navigation truncates remaining forward history.
  assert.equal(history.push({ folderURI: 'imap://a/Archive', page: 0 }), true);
  assert.equal(history.canForward(), false);
  assert.equal(restored.length, 3);
});

test('installNavigationHistory handles mouse Back/Forward across messages, subpages, folders, and nested frames', () => {
  assert.equal(scope.mouseNavigationHistoryEnabled,false,'mouse navigation is opt-in');
  scope.mouseNavigationHistoryEnabled=true;
  const docListeners = new Map();
  const frameListeners = new Map();
  const winListeners = new Map();
  const treeListeners = new Map();
  const folderListeners = new Map();
  const readerListeners = new Set();
  const beforeOpenListeners = new Set();
  const pageListeners = new Set();

  let currentFolder = 'imap://a/INBOX';
  let currentPage = 0;
  let activeMessage = null;
  let pickerOpen = false;
  let filterValues = { unread: false };

  const tree = {
    scrollTop: 0,
    scrollLeft: 0,
    table: { body: { focusCalls: 0, focus() { this.focusCalls++; } } },
    addEventListener(name, fn) { (treeListeners.get(name) || treeListeners.set(name, new Set()).get(name)).add(fn); },
    removeEventListener(name, fn) { treeListeners.get(name)?.delete(fn); }
  };
  const folderTree = {
    addEventListener(name, fn) { (folderListeners.get(name) || folderListeners.set(name, new Set()).get(name)).add(fn); },
    removeEventListener(name, fn) { folderListeners.get(name)?.delete(fn); }
  };
  const frameDoc = {
    nodeType: 9,
    addEventListener(name, fn, capture) { (frameListeners.get(name) || frameListeners.set(name, new Set()).get(name)).add({ fn, capture }); },
    removeEventListener(name, fn) {
      const set = frameListeners.get(name);
      if (set) for (const item of set) if (item.fn === fn) set.delete(item);
    },
    querySelectorAll() { return []; }
  };
  const doc = {
    getElementById(id) { return { threadTree: tree, folderTree }[id] || null; },
    addEventListener(name, fn, capture) { (docListeners.get(name) || docListeners.set(name, new Set()).get(name)).add({ fn, capture }); },
    removeEventListener(name, fn) {
      const set = docListeners.get(name);
      if (set) for (const item of set) if (item.fn === fn) set.delete(item);
    },
    querySelectorAll() { return []; }
  };

  const win = {
    document: doc,
    get gFolder() { return currentFolder ? { URI: currentFolder } : null; },
    quickFilterBar: {
      filterer: {
        get filterValues() { return filterValues; },
        clear() { filterValues = {}; },
        setFilterValue(k, v) { filterValues[k] = v; }
      },
      updateSearch() {},
      reflectFiltererState() {}
    },
    displayFolder(uri) {
      currentFolder = uri;
      for (const fn of winListeners.get('folderURIChanged') || []) fn();
    },
    requestAnimationFrame(fn) { fn(); },
    addEventListener(name, fn) { (winListeners.get(name) || winListeners.set(name, new Set()).get(name)).add(fn); },
    removeEventListener(name, fn) { winListeners.get(name)?.delete(fn); }
  };
  win.top = { document: { getElementById: () => ({ currentAbout3Pane: win }) } };

  const reader = {
    isActive: () => activeMessage !== null,
    isPickerOpen: () => pickerOpen,
    getCurrentMessage: () => activeMessage,
    showList() {
      if (activeMessage === null) return;
      activeMessage = null;
      for (const fn of readerListeners) fn();
    },
    onBeforeOpen(fn) { beforeOpenListeners.add(fn); return () => beforeOpenListeners.delete(fn); },
    openMessage(identity) {
      if (!activeMessage) for (const fn of beforeOpenListeners) fn();
      activeMessage = identity;
      for (const fn of readerListeners) fn();
      return true;
    },
    onStateChange(fn) { readerListeners.add(fn); return () => readerListeners.delete(fn); }
  };

  const pages = {
    getPage: () => currentPage,
    setPage(p) {
      currentPage = p;
      for (const fn of pageListeners) fn(p);
      return true;
    },
    onPageChange(fn) { pageListeners.add(fn); return () => pageListeners.delete(fn); }
  };

  const controller = scope.installNavigationHistory(win, { reader, pages });

  // Simulate dynamically loaded message body frame.
  for (const fn of winListeners.get('load') || []) fn({ target: frameDoc });

  // Navigate: Inbox page 0 -> page 1 -> open message -> Sent folder
  pages.setPage(1);
  tree.scrollTop = 240;
  for (const fn of treeListeners.get('scroll') || []) fn();
  reader.openMessage({ key: 77, folderURI: 'imap://a/INBOX' });
  win.displayFolder('imap://a/Sent');

  function fireMouse(listeners, button, extra = {}) {
    let prevented = false, stopped = false;
    const event = {
      type:'mouseup', button,
      ...extra,
      preventDefault() { prevented = true; },
      stopImmediatePropagation() { stopped = true; }
    };
    for (const { fn } of listeners.get('mouseup') || []) fn(event);
    return { prevented, stopped };
  }

  // Ignored when picker is open or modifier keys are held.
  pickerOpen = true;
  assert.equal(fireMouse(docListeners, 3).prevented, false);
  pickerOpen = false;
  assert.equal(fireMouse(docListeners, 3, { ctrlKey: true }).prevented, false);
  assert.equal(fireMouse(docListeners, 0).prevented, false);

  // Back from Sent -> Inbox message 77 (from nested frame document).
  assert.equal(fireMouse(frameListeners, 3).prevented, true);
  assert.equal(currentFolder, 'imap://a/INBOX');
  assert.equal(activeMessage?.key, 77);

  // Back from message 77 -> Inbox page 1 (with restored scrollTop).
  assert.equal(fireMouse(docListeners, 3).prevented, true);
  assert.equal(activeMessage, null);
  assert.equal(currentPage, 1);
  assert.equal(tree.scrollTop, 240);

  // Back from Inbox page 1 -> Inbox page 0.
  assert.equal(fireMouse(docListeners, 3).prevented, true);
  assert.equal(currentPage, 0);

  // No more Back history.
  assert.equal(fireMouse(docListeners, 3).prevented, false);

  // Forward -> Inbox page 1 -> message 77.
  assert.equal(fireMouse(docListeners, 4).prevented, true);
  assert.equal(currentPage, 1);
  assert.equal(fireMouse(docListeners, 4).prevented, true);
  assert.equal(activeMessage?.key, 77);

  // Setting disabled ignores mouse Back/Forward.
  vm.runInContext('mouseNavigationHistoryEnabled = false', scope);
  assert.equal(fireMouse(docListeners, 3).prevented, false);
  vm.runInContext('mouseNavigationHistoryEnabled = true', scope);

  // auxclick immediately after mouseup for the same button does not double-step.
  let auxPrevented = false;
  const auxEvent = { type: 'auxclick', button: 3, preventDefault() { auxPrevented = true; }, stopImmediatePropagation() {} };
  // First trigger mouseup to go Back from message 77 -> page 1.
  assert.equal(fireMouse(docListeners, 3).prevented, true);
  assert.equal(activeMessage, null);
  assert.equal(currentPage, 1);
  // Immediately firing auxclick for button 3 is suppressed without stepping to page 0.
  for (const { fn } of docListeners.get('auxclick') || []) fn(auxEvent);
  assert.equal(auxPrevented, true);
  assert.equal(currentPage, 1);

  // AppCommand Forward/Back also navigates.
  let appPrevented = false;
  for (const fn of winListeners.get('AppCommand') || []) fn({ command: 'Forward', preventDefault() { appPrevented = true; }, stopImmediatePropagation() {} });
  assert.equal(appPrevented, true);
  assert.equal(activeMessage?.key, 77);

  // Holding button 3 down (mousedown -> AppCommand -> repeated AppCommand -> mouseup -> auxclick) triggers only once.
  for (const { fn } of docListeners.get('mousedown') || []) fn({ button: 3 });
  for (const fn of winListeners.get('AppCommand') || []) fn({ command: 'Back', preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(activeMessage, null);
  assert.equal(currentPage, 1);
  // Repeated AppCommand while held does not step again.
  for (const fn of winListeners.get('AppCommand') || []) fn({ command: 'Back', preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(currentPage, 1);
  // Releasing (mouseup + auxclick) does not step again.
  assert.equal(fireMouse(docListeners, 3).prevented, true);
  assert.equal(currentPage, 1);
  for (const { fn } of docListeners.get('auxclick') || []) fn({ type: 'auxclick', button: 3, preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(currentPage, 1);

  // Negotiating a swipe does not navigate. A committed gesture shares mouse history.
  function fireSwipe(type, direction) {
    const event = {type, direction, isTrusted:true, DIRECTION_LEFT:4, DIRECTION_RIGHT:8,
      allowedDirections:0, preventDefault() {}, stopImmediatePropagation() {}};
    for (const {fn} of frameListeners.get(type) || []) fn(event);
    return event;
  }
  assert.equal(fireSwipe('MozSwipeGestureMayStart', 4).allowedDirections, 12);
  assert.equal(currentPage, 1);
  fireSwipe('MozSwipeGesture', 4);
  assert.equal(currentPage, 0);
  fireSwipe('MozSwipeGesture', 8);
  assert.equal(currentPage, 1);
  assert.equal(fireMouse(docListeners, 4).prevented, true);
  assert.equal(activeMessage?.key, 77);

  for (const synthetic of [false, true]) {
    for (const back of [() => fireMouse(frameListeners, 3), () => fireSwipe('MozSwipeGesture', 4)]) {
      reader.showList();
      currentFolder = synthetic ? null : 'imap://a/INBOX';
      const search = {query:'fattura'};
      win.gViewWrapper = synthetic ? {_syntheticView:search} : {};
      filterValues = {text:{text:'fattura', states:{subject:true}}, unread:true};
      tree.scrollTop = 935;
      tree.scrollLeft = 19;
      reader.openMessage({key:77,folderURI:'imap://a/Archive'});
      tree.scrollTop = tree.scrollLeft = 0;
      filterValues.text.text = 'changed';
      back();
      assert.equal(activeMessage, null);
      assert.equal(currentFolder, synthetic ? null : 'imap://a/INBOX');
      if (synthetic) assert.equal(win.gViewWrapper._syntheticView, search);
      assert.equal(filterValues.text.text, 'fattura');
      assert.equal(filterValues.unread, true);
      assert.equal(tree.scrollTop, 935);
      assert.equal(tree.scrollLeft, 19);
      assert.equal(fireMouse(docListeners, 4).prevented, true);
      assert.deepEqual({...activeMessage}, {key:77,folderURI:'imap://a/Archive'});
    }
  }

  // Cleanup removes listeners.
  controller.close();
  assert.equal((docListeners.get('mousedown') || new Set()).size, 0);
  assert.equal((docListeners.get('mouseup') || new Set()).size, 0);
  assert.equal((docListeners.get('auxclick') || new Set()).size, 0);
  assert.equal((frameListeners.get('mouseup') || new Set()).size, 0);
  assert.equal((winListeners.get('AppCommand') || new Set()).size, 0);
});
