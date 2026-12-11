var mouseNavigationHistoryEnabled = false;
const MAX_NAVIGATION_HISTORY = 50;

function normalizeHistoryFilters(filters) {
  if (!filters || typeof filters !== 'object') return null;
  // Quick-filter text and tag selections contain nested, mutable objects.
  return JSON.parse(JSON.stringify(filters));
}

function sameHistoryFilters(a, b) {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  const keysA = Object.keys(a), keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(key => Object.prototype.hasOwnProperty.call(b, key) &&
    (a[key] === b[key] || (a[key] && typeof a[key] === "object" && sameHistoryFilters(a[key], b[key]))));
}

function normalizeHistorySnapshot(snapshot) {
  const message = snapshot?.message?.key != null && snapshot?.message?.folderURI
    ? { key: snapshot.message.key, folderURI: snapshot.message.folderURI }
    : null;
  return {
    folderURI: snapshot?.folderURI || null,
    searchId: snapshot?.searchId ?? null,
    query: snapshot?.query ?? null,
    filters: normalizeHistoryFilters(snapshot?.filters),
    page: Number.isInteger(snapshot?.page) && snapshot.page >= 0 ? snapshot.page : 0,
    scrollTop: Number.isFinite(snapshot?.scrollTop) ? snapshot.scrollTop : 0,
    scrollLeft: Number.isFinite(snapshot?.scrollLeft) ? snapshot.scrollLeft : 0,
    message
  };
}

function sameHistoryState(a, b) {
  if (!a || !b) return false;
  if (a.folderURI !== b.folderURI || a.page !== b.page || a.query !== b.query || (!a.query && a.searchId !== b.searchId)) return false;
  if ((a.message?.key ?? null) !== (b.message?.key ?? null)) return false;
  if ((a.message?.folderURI ?? null) !== (b.message?.folderURI ?? null)) return false;
  return sameHistoryFilters(a.filters, b.filters);
}

function createNavigationHistory({ maxEntries = MAX_NAVIGATION_HISTORY, onRestore } = {}) {
  const limit = Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : MAX_NAVIGATION_HISTORY;
  const entries = [];
  let cursor = -1;
  let restoring = false;

  function push(snapshot) {
    if (restoring) return false;
    const normalized = normalizeHistorySnapshot(snapshot);
    if (!normalized.folderURI && !normalized.searchId && !normalized.query && !normalized.message) return false;
    if (cursor >= 0 && sameHistoryState(entries[cursor], normalized)) {
      entries[cursor].scrollTop = normalized.scrollTop;
      entries[cursor].scrollLeft = normalized.scrollLeft;
      return false;
    }
    entries.length = cursor + 1;
    entries.push(normalized);
    if (entries.length > limit) entries.splice(0, entries.length - limit);
    cursor = entries.length - 1;
    return true;
  }

  function updateCurrent(patch) {
    if (restoring || cursor < 0 || !patch) return;
    if (Number.isFinite(patch.scrollTop)) entries[cursor].scrollTop = patch.scrollTop;
    if (Number.isFinite(patch.scrollLeft)) entries[cursor].scrollLeft = patch.scrollLeft;
  }

  function step(delta) {
    const target = cursor + delta;
    if (restoring || target < 0 || target >= entries.length) return false;
    restoring = true;
    try {
      if (onRestore && onRestore(entries[target]) === false) return false;
      cursor = target;
      return true;
    } finally {
      restoring = false;
    }
  }

  return {
    push,
    updateCurrent,
    canBack: () => cursor > 0,
    canForward: () => cursor >= 0 && cursor < entries.length - 1,
    backToList() {
      const current = entries[cursor];
      if (!current?.message) return false;
      let index = cursor - 1;
      while (index >= 0 && entries[index].message) index--;
      if (index < 0 || !sameHistoryState(entries[index], { ...current, message: null })) return false;
      return step(index - cursor);
    },
    back: () => step(-1),
    forward: () => step(1),
    current: () => cursor >= 0 ? entries[cursor] : null,
    isRestoring: () => restoring,
    size: () => entries.length
  };
}

function installNavigationHistory(win, { reader = null, pages = null, maxEntries = MAX_NAVIGATION_HISTORY } = {}) {
  const doc = win.document;
  const tree = doc.getElementById('threadTree');
  const folderTree = doc.getElementById('folderTree');
  const watchedDocuments = new Set();
  let closed = false;

  const searchIds = new WeakMap();
  let nextSearchId = 1;
  let restoreVersion = 0;
  function currentSearchId() {
    const view = win.gViewWrapper?._syntheticView;
    if (!view) return null;
    if (!searchIds.has(view)) searchIds.set(view, nextSearchId++);
    return searchIds.get(view);
  }

  function captureSnapshot() {
    const filterValues = win.quickFilterBar?.filterer?.filterValues;
    const active = reader?.isActive?.() === true;
    return {
      folderURI: win.gFolder?.URI || null,
      searchId: currentSearchId(),
      query: win._gmSearchHistory?.query ?? null,
      filters: filterValues || null,
      page: pages?.getPage?.() ?? 0,
      scrollTop: tree?.scrollTop ?? 0,
      scrollLeft: tree?.scrollLeft ?? 0,
      message: active ? (reader?.getCurrentMessage?.() || null) : null
    };
  }

  function restoreFilters(filters) {
    const bar = win.quickFilterBar, filter = bar?.filterer;
    if (!filter?.clear || !filters) return;
    filter.clear();
    for (const [key, value] of Object.entries(filters)) {
      filter.setFilterValue(key, value);
    }
    bar.updateSearch?.();
    bar.reflectFiltererState?.();
  }

  function restoreSnapshot(target) {
    if (closed || !target) return false;
    const search = win._gmSearchHistory;
    if (target.query) {
      if (search?.query !== target.query && !search?.reopen(target.query)) return false;
    } else if (target.searchId && target.searchId !== currentSearchId()) {
      return false;
    } else if (!target.searchId && search?.query) {
      search.reset();
    }
    const version = ++restoreVersion;
    if (!target.message && reader?.isActive?.()) reader.showList();
    if (target.folderURI && win.gFolder?.URI !== target.folderURI && typeof win.displayFolder === 'function') {
      win.displayFolder(target.folderURI);
    }
    const filters = win.quickFilterBar?.filterer?.filterValues;
    if (!sameHistoryFilters(target.filters, filters || null)) restoreFilters(normalizeHistoryFilters(target.filters || {}));
    if (pages?.setPage && target.page !== pages.getPage?.()) {
      pages.setPage(target.page);
    }
    if (target.message) {
      if (!reader?.openMessage?.(target.message)) {
        reader?.showList?.();
      }
      return true;
    }
    if (tree) {
      tree.scrollTop = target.scrollTop;
      tree.scrollLeft = target.scrollLeft;
      tree.table?.body?.focus?.({ preventScroll: true });
      win.requestAnimationFrame?.(() => {
        if (!closed && version === restoreVersion && !reader?.isActive?.()) {
          tree.scrollTop = target.scrollTop;
          tree.scrollLeft = target.scrollLeft;
        }
      });
    }
    return true;
  }

  const history = createNavigationHistory({ maxEntries, onRestore: restoreSnapshot });
  let openingFolder = false;
  const record = () => {
    if (closed || openingFolder) return;
    const snapshot = captureSnapshot();
    if (history.size() === 0 && snapshot.message) {
      history.push({ ...snapshot, message: null });
    }
    history.push(snapshot);
  };
  win._gmNavigationHistory = {
    record,
    backFromMessage: () => history.backToList(),
    backFromSearch: () => Boolean(history.current()?.query) && history.back()
  };
  const updateScroll = () => {
    if (closed || !tree || reader?.isActive?.()) return;
    history.updateCurrent({ scrollTop: tree.scrollTop, scrollLeft: tree.scrollLeft });
  };

  let lastMouseEvent = null;
  let activeButton = -1;
  let buttonTriggered = false;
  let lastReleasedButton = -1;
  let lastReleasedTime = 0;

  function navigationAvailable() {
    if (!mouseNavigationHistoryEnabled || closed || reader?.isPickerOpen?.()) return false;
    const tabmail = win.top?.document?.getElementById('tabmail');
    return !tabmail || tabmail.currentAbout3Pane === win;
  }

  function navigateDirection(direction, event) {
    if (!navigationAvailable()) return false;
    let handled = direction === 'back' ? history.back() : history.forward();
    if (!handled && direction === 'back' && reader?.isActive?.()) {
      reader.showList();
      handled = true;
    }
    if (!handled) return false;
    event.preventDefault?.();
    event.stopImmediatePropagation?.();
    return true;
  }

  // Gecko negotiates native trackpad swipes before dispatching the committed gesture.
  function swipe(event) {
    if (!event.isTrusted || !navigationAvailable() || event.ctrlKey || event.altKey ||
        event.metaKey || event.shiftKey) return;
    const rtl = win.document.documentElement?.matches(':dir(rtl)');
    const back = rtl ? event.DIRECTION_RIGHT : event.DIRECTION_LEFT;
    const forward = rtl ? event.DIRECTION_LEFT : event.DIRECTION_RIGHT;
    if (event.direction !== back && event.direction !== forward) return;
    if (event.type === 'MozSwipeGestureMayStart') {
      let allowed = 0;
      if (history.canBack() || reader?.isActive?.()) allowed |= back;
      if (history.canForward()) allowed |= forward;
      if (!(allowed & event.direction)) return;
      event.allowedDirections |= allowed;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    navigateDirection(event.direction === back ? 'back' : 'forward', event);
  }
  function mouseDown(event) {
    if (event.button !== 3 && event.button !== 4) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    activeButton = event.button;
    buttonTriggered = false;
  }

  function mouseNavigate(event) {
    if (event === lastMouseEvent) return;
    if (event.button !== 3 && event.button !== 4) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    lastMouseEvent = event;
    const now = Date.now();
    const isTrackedPress = activeButton === event.button;
    const alreadyHandled = (isTrackedPress && buttonTriggered) ||
      (event.type === 'auxclick' && lastReleasedButton === event.button && now - lastReleasedTime < 150);
    if (alreadyHandled) {
      if (event.type === 'mouseup') {
        activeButton = -1;
        lastReleasedButton = event.button;
        lastReleasedTime = now;
      }
      event.preventDefault?.();
      event.stopImmediatePropagation?.();
      return;
    }
    if (navigateDirection(event.button === 3 ? 'back' : 'forward', event)) {
      if (isTrackedPress) buttonTriggered = true;
      lastReleasedButton = event.button;
      lastReleasedTime = now;
    }
    if (event.type === 'mouseup') activeButton = -1;
  }

  function appCommandNavigate(event) {
    if (event === lastMouseEvent) return;
    if (event.command !== 'Back' && event.command !== 'Forward') return;
    lastMouseEvent = event;
    const button = event.command === 'Back' ? 3 : 4;
    const now = Date.now();
    if ((activeButton === button && buttonTriggered) ||
        (lastReleasedButton === button && now - lastReleasedTime < 250)) {
      event.preventDefault?.();
      event.stopImmediatePropagation?.();
      return;
    }
    if (navigateDirection(event.command === 'Back' ? 'back' : 'forward', event)) {
      if (activeButton === button) buttonTriggered = true;
      else {
        lastReleasedButton = button;
        lastReleasedTime = now;
      }
    }
  }

  function watchDocument(document) {
    if (!document || watchedDocuments.has(document)) return;
    watchedDocuments.add(document);
    document.addEventListener('MozSwipeGestureMayStart', swipe, true);
    document.addEventListener('MozSwipeGesture', swipe, true);
    document.addEventListener('mousedown', mouseDown, true);
    document.addEventListener('mouseup', mouseNavigate, true);
    document.addEventListener('auxclick', mouseNavigate, true);
    for (const frame of document.querySelectorAll?.('browser, iframe') || []) {
      try { watchDocument(frame.contentDocument); } catch (_) {}
    }
  }
  function documentLoaded(event) { if (event.target?.nodeType === 9) watchDocument(event.target); }

  if (doc?.addEventListener) {
    watchDocument(doc);
    win.addEventListener?.('load', documentLoaded, true);
  }
  win.addEventListener?.('AppCommand', appCommandNavigate, true);
  if (win.top && win.top !== win) {
    win.top.addEventListener?.('AppCommand', appCommandNavigate, true);
    win.top.addEventListener?.('MozSwipeGestureMayStart', swipe, true);
    win.top.addEventListener?.('MozSwipeGesture', swipe, true);
    win.top.addEventListener?.('mousedown', mouseDown, true);
    win.top.addEventListener?.('mouseup', mouseNavigate, true);
    win.top.addEventListener?.('auxclick', mouseNavigate, true);
  }

  // A synthetic search keeps its source row selected. Clicking it again
  // does not fire Thunderbird's folder selection change.
  function activateSelectedFolder(event) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const row = folderTree.selectedRow;
    if (!row?.uri || !row.contains(event.target) || folderTree.selection?.size > 1 ||
        event.target.closest?.('button, .twisty')) return;
    const search = win._gmSearchHistory;
    if (!search?.query && !reader?.isActive?.()) return;
    openingFolder = true;
    try {
      if (search?.query) search.reset();
      else reader.showList();
    } finally {
      openingFolder = false;
    }
    record();
  }

  // Capture the source while the list is still visible. A quick-filter edit or
  // a synthetic search need not emit a folder or pagination change.
  const unsubBeforeOpen = reader?.onBeforeOpen?.(record);
  const unsubReader = reader?.onStateChange?.(record);
  const unsubPages = pages?.onPageChange?.(record);
  win.addEventListener?.('folderURIChanged', record);
  folderTree?.addEventListener?.('select', record);
  folderTree?.addEventListener?.('click', activateSelectedFolder);
  tree?.addEventListener?.('scroll', updateScroll);

  if (win.gFolder?.URI) record();

  function close() {
    if (closed) return;
    closed = true;
    delete win._gmNavigationHistory;
    unsubBeforeOpen?.();
    unsubReader?.();
    unsubPages?.();
    win.removeEventListener?.('folderURIChanged', record);
    folderTree?.removeEventListener?.('select', record);
    folderTree?.removeEventListener?.('click', activateSelectedFolder);
    tree?.removeEventListener?.('scroll', updateScroll);
    win.removeEventListener?.('load', documentLoaded, true);
    win.removeEventListener?.('AppCommand', appCommandNavigate, true);
    if (win.top && win.top !== win) {
      win.top.removeEventListener?.('AppCommand', appCommandNavigate, true);
      win.top.removeEventListener?.('MozSwipeGestureMayStart', swipe, true);
      win.top.removeEventListener?.('MozSwipeGesture', swipe, true);
      win.top.removeEventListener?.('mousedown', mouseDown, true);
      win.top.removeEventListener?.('mouseup', mouseNavigate, true);
      win.top.removeEventListener?.('auxclick', mouseNavigate, true);
    }
    for (const document of watchedDocuments) {
      document.removeEventListener('MozSwipeGestureMayStart', swipe, true);
      document.removeEventListener('MozSwipeGesture', swipe, true);
      document.removeEventListener('mousedown', mouseDown, true);
      document.removeEventListener('mouseup', mouseNavigate, true);
      document.removeEventListener('auxclick', mouseNavigate, true);
    }
    watchedDocuments.clear();
  }

  win.addEventListener?.('unload', close, { once: true });
  return {
    close,
    record,
    back: () => history.back(),
    forward: () => history.forward(),
    canBack: () => history.canBack(),
    canForward: () => history.canForward()
  };
}
