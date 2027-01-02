// Use the native read timer so navigation and message unload cancel it normally.
function nativeReadTiming(prefs, seconds) {
  const root = "mailnews.mark_message_read.";
  if (seconds !== undefined) {
    if (![0, 1, 3, 20, -1].includes(seconds)) throw new Error("Invalid read timing");
    prefs.setBoolPref(root + "auto", seconds !== -1);
    prefs.setBoolPref(root + "delay", seconds > 0);
    if (seconds > 0) prefs.setIntPref(root + "delay.interval", seconds);
  }
  if (!prefs.getBoolPref(root + "auto")) return -1;
  return prefs.getBoolPref(root + "delay") ? prefs.getIntPref(root + "delay.interval") : 0;
}

function cancelNativeReadTimers(windows) {
  const seen = new Set();
  function visit(win) {
    if (!win || seen.has(win)) return;
    seen.add(win);
    win.ClearPendingReadTimer?.();
    for (const frame of win.document?.querySelectorAll("browser, iframe") || []) {
      try { visit(frame.contentWindow); } catch (_) { /* A remote frame has no native mail timer. */ }
    }
  }
  for (const win of windows) visit(win);
}

function openNativePreferences(win, paneID = "paneGeneral", scrollPaneTo = "readingAndDisplayCategory") {
  if (!win) throw new Error("Open a mail window to view Thunderbird Settings.");
  if (typeof win.openPreferencesTab === "function") {
    win.openPreferencesTab(paneID, scrollPaneTo);
    win.focus?.();
    return;
  }
  const tabmail = win.document?.getElementById("tabmail");
  if (typeof tabmail?.openTab === "function") {
    tabmail.openTab("preferencesTab", { paneID, scrollPaneTo });
    win.focus?.();
    return;
  }
  throw new Error("Thunderbird Settings could not be opened.");
}

function readAddressDisplayFormat(prefs) {
  const format = prefs.getIntPref("mail.addressDisplayFormat", 0);
  return [0, 1, 2].includes(format) ? format : 0;
}

function applyNameOnlyAddressDisplay(prefs) {
  if (readAddressDisplayFormat(prefs) === 2) return false;
  prefs.setIntPref("mail.addressDisplayFormat", 2);
  return true;
}

function findFolderSettingsDocument(windows) {
  for (const win of windows) {
    const tabmail = win.document.getElementById("tabmail");
    for (const tab of tabmail?.tabInfo || []) {
      const doc = tab.chromeBrowser?.contentDocument;
      if (doc?.documentURI === "about:3pane" && doc.defaultView?.folderPane) return doc;
    }
  }
  return null;
}

// Expose Thunderbird's native folder controls, including their localized labels.
function nativeFolderSettings(doc, action = "", enabled = false) {
  const pane = doc.defaultView.folderPane;
  const ids = ["folderPaneMoreContextAllFolders", "folderPaneMoreContextUnifiedFolders",
    "folderPaneMoreContextUnreadFolders", "folderPaneMoreContextFavoriteFolders",
    "folderPaneMoreContextRecentFolders", "folderPaneMoreContextTags", "gm-snoozed-folder-mode",
    "folderPaneMoreContextCompactToggle", "folderPaneHeaderToggleGetMessages",
    "folderPaneHeaderToggleNewMessage", "folderPaneHeaderToggleTotalCount",
    "folderPaneHeaderToggleFolderSize", "folderPaneHeaderToggleFullPath",
    "folderPaneHeaderToggleLocalFolders"];
  if (action) {
    if (action === "header") {
      pane.toggleHeader(!enabled);
    } else if (ids.includes(action)) {
      const item = doc.getElementById(action);
      if (!item || item.disabled || item.hasAttribute("disabled")) throw new Error("Option unavailable");
      item.toggleAttribute("checked", enabled);
      item.doCommand();
    } else if (action.startsWith("up:") || action.startsWith("down:")) {
      const [direction, mode] = action.split(":");
      if (!pane.activeModes.includes(mode)) throw new Error("Unknown folder mode");
      const previous = pane.mode;
      try { pane.mode = mode; direction === "up" ? pane.moveFolderModeUp() : pane.moveFolderModeDown(); }
      finally { pane.mode = previous; }
    } else throw new Error("Unknown folder option");
  }
  pane.updateContextMenuCheckedItems();
  pane.updateContextCheckedFolderMode();
  return JSON.stringify({options: [{id: "header", label: "Show folder pane header", checked: !doc.getElementById("folderPaneHeaderBar")?.hidden, disabled: false}, ...ids.flatMap(id => {
    const item = doc.getElementById(id);
    return item ? [{id, label: item.label || item.getAttribute("label") || id,
      checked: item.hasAttribute("checked"), disabled: item.disabled || item.hasAttribute("disabled")}] : [];
  })], modes: [...pane.activeModes]});
}

var thunderGSnooze=null;
var thunderGSnoozeOrder=null;
var { setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
var verifyIndependentDkim = null,openIndependentDkimPopup=null;
// Retain the composer snapshot as the visible sent body.
var permanentSentCardsEnabled=true;
var compactConversationsEnabled=true;
var independentBimiEnabled=false,independentBimiListeners=new Set();
var { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
var { ExtensionCommon } = ChromeUtils.importESModule("resource://gre/modules/ExtensionCommon.sys.mjs");
var { ExtensionSupport } = ChromeUtils.importESModule("resource:///modules/ExtensionSupport.sys.mjs");
var { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");

// Apply the native folder-size default once per extension session, not once
// per tab. Keep the native checkbox functional and restore the prior value
// on disable unless the user has chosen a different value in the meantime.
function createFolderSizeDefault(store) {
  const uri='chrome://messenger/content/messenger.xhtml',id='folderPaneFolderSize',attribute='visible';
  const panes=new Set();let applied=false,closed=false,hadValue=false,previous='';
  function refresh(win){try{win.folderPane?.toggleFolderSizes?.();}catch(error){console.warn('Thunder-G folder sizes:',error);}}
  return {
    attach(win){
      if(closed || !store)return {close(){}};
      if(!applied){
        hadValue=store.hasValue(uri,id,attribute);previous=store.getValue(uri,id,attribute);
        store.setValue(uri,id,attribute,'false');applied=true;
      }
      panes.add(win);refresh(win);
      return {close(){panes.delete(win);}};
    },
    close(){
      if(closed)return;closed=true;
      if(applied && store.getValue(uri,id,attribute)==='false'){
        if(hadValue)store.setValue(uri,id,attribute,previous);else store.removeValue(uri,id,attribute);
        for(const win of panes)refresh(win);
      }
      panes.clear();
    }
  };
}

function installGmailFolderIcons(win, mail = globalThis.MailServices, flags = typeof Ci !== 'undefined' ? Ci.nsMsgFolderFlags : null) {
  const doc = win.document, tree = doc.getElementById('folderTree');
  if (!tree || !flags) return { close() {} };
  let closed = false;
  function folderType(row) {
    if (row.classList?.contains('gm-unified-snoozed-row')) return 'snoozed';
    if (row.classList?.contains('gm-unified-all-mail-row')) return 'all-mail';
    const folder = row._folder || mail?.folderLookup?.getFolderForURL?.(row.uri);
    if (!folder || folder.isServer) return null;
    if (folder.isSpecialFolder?.(flags.Inbox, false)) return 'inbox';
    if (folder.isSpecialFolder?.(flags.Drafts, false)) return 'drafts';
    if (folder.isSpecialFolder?.(flags.SentMail, false)) return 'sent';
    if (folder.isSpecialFolder?.(flags.Archive, false)) return 'archive';
    if (folder.isSpecialFolder?.(flags.Junk, false)) return 'junk';
    if (folder.isSpecialFolder?.(flags.Trash, false)) return 'trash';
    if (folder.isSpecialFolder?.(flags.Templates, false)) return 'templates';
    if (folder.isSpecialFolder?.(flags.Queue, false)) return 'outbox';
    return null;
  }
  function updateDraftCount(row, folder) {
    const total = Number(folder?.getTotalMessages?.(false)) || 0;
    if (row.totalCount !== total) row.totalCount = total;
    row.classList?.toggle?.('total', total > 0);
    const badge = row.querySelector?.('.total-count');
    if (badge) {
      const text = total > 0 ? String(total) : '';
      if (badge.textContent !== text) badge.textContent = text;
    }
  }
  function tagRow(row) {
    if (!row || row.dataset?.tagKey || row.dataset?.serverType) return;
    const type = folderType(row);
    if (type) {
      if (row.dataset.gmFolderType !== type) row.dataset.gmFolderType = type;
      if (type === 'drafts') {
        const folder = row._folder || mail?.folderLookup?.getFolderForURL?.(row.uri);
        updateDraftCount(row, folder);
      }
      if (type === 'trash') {
        const trashLabel = typeof gmText === 'function' ? gmText('Trash') : 'Trash';
        if (row.name !== trashLabel) {
          if (row._gmOriginalName === undefined) row._gmOriginalName = row.name;
          row.name = trashLabel;
        }
        if (row.classList && !row.classList.contains('collapsed')) row.classList.add('collapsed');
      }
    } else if (row.dataset?.gmFolderType) {
      delete row.dataset.gmFolderType;
    }
  }
  function scan(root = tree) {
    if (closed) return;
    if (root.localName === 'li') tagRow(root);
    for (const row of root.querySelectorAll?.('li') || []) tagRow(row);
    const allList = win.folderPane?._modes?.all?.containerList;
    if (allList?.children?.length === 1 && allList.children[0].classList?.contains('collapsed')) {
      allList.children[0].classList.remove('collapsed');
    }
  }
  const observer = win.MutationObserver ? new win.MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes || []) {
        if (node.nodeType === 1) scan(node);
      }
    }
  }) : null;
  const folderListener = {
    onFolderIntPropertyChanged(folder, property) {
      if (closed || property !== 'TotalMessages' || !folder?.isSpecialFolder?.(flags.Drafts, false)) return;
      for (const row of tree.querySelectorAll?.('[data-gm-folder-type="drafts"]') || []) {
        if (row.uri === folder.URI || row._folder === folder) updateDraftCount(row, folder);
      }
    },
  };
  const intFlag = typeof Ci !== 'undefined' ? Ci.nsIFolderListener?.intPropertyChanged : null;
  if (intFlag != null) mail?.mailSession?.AddFolderListener?.(folderListener, intFlag);
  observer?.observe(tree, { childList: true, subtree: true });
  scan();
  return {
    close() {
      closed = true;
      if (intFlag != null) mail?.mailSession?.RemoveFolderListener?.(folderListener);
      observer?.disconnect();
      for (const row of tree.querySelectorAll?.('[data-gm-folder-type]') || []) {
        delete row.dataset.gmFolderType;
        if (row._gmOriginalName !== undefined) {
          row.name = row._gmOriginalName;
          delete row._gmOriginalName;
        }
      }
    },
  };
}

function mailPaneReady(doc) {
  const win = doc.defaultView;
  return doc.readyState === 'complete' && !!win?.threadPane &&
    ['paneLayout','threadTree','folderTree'].every(id => doc.getElementById(id));
}
function waitForMailPane(doc, onReady, onClose = () => {}) {
  const win = doc.defaultView;
  let timer = null, stopped = false, attempts = 0;
  function close() {
    if (stopped) return;
    stopped = true;
    if (timer !== null) win.clearTimeout(timer);
    win.removeEventListener('unload',close);
    onClose();
  }
  function check() {
    timer = null;
    if (stopped || win.closed) { close(); return; }
    if (mailPaneReady(doc)) { close(); onReady(); return; }
    if (++attempts < 100) timer = win.setTimeout(check,100);
    else { close(); console.warn('Thunder-G: mail pane is not ready; waiting for a later load event.'); }
  }
  win.addEventListener('unload',close,{once:true});
  timer = win.setTimeout(check,0);
  return {close};
}

// New synthetic search tabs do not reliably bubble their document load through
// the main window. Watch each chrome browser as well as native tab lifecycle.
function watchMailTabs(win,scan) {
  const tabmail=win.document.getElementById('tabmail'),tabs=new Map();
  if(!tabmail?.registerTabMonitor)return {close(){}};
  function watch(tab){
    const root=tab?.chromeBrowser || tab?.iframe || tab?.browser;if(!root)return;
    if(!tabs.has(tab))tabs.set(tab,new Map());
    const browsers=tabs.get(tab);
    function visit(browser){
      if(!browsers.has(browser)){
        const load=()=>visit(browser);
        browser.addEventListener('load',load,true);browsers.set(browser,load);
      }
      try{
        const doc=browser.contentDocument;if(!doc)return;
        scan(doc);
        // The global search uses an HTML iframe wrapper containing a chrome
        // browser. Its load event targets the element, not a Document.
        for(const child of doc.querySelectorAll?.('browser, iframe') || [])visit(child);
      }catch(error){console.error('Thunder-G: could not inspect mail tab.',error);}
    }
    visit(root);
  }
  function forget(tab){const browsers=tabs.get(tab);if(!browsers)return;for(const [browser,load]of browsers)browser.removeEventListener('load',load,true);tabs.delete(tab);}
  const monitor={onTabOpened:watch,onTabRestored:watch,onTabSwitched:watch,onTabClosing:forget,onTabTitleChanged(){},onTabPersist(){return null}};
  tabmail.registerTabMonitor(monitor);for(const tab of tabmail.tabInfo || [])watch(tab);
  return {close(){tabmail.unregisterTabMonitor(monitor);for(const tab of [...tabs.keys()])forget(tab);}};
}

// Reuse Thunderbird's own Show results as list action after its full query has
// completed. No second search, copied result limit, or permanent native pref.
function installSearchListDefault(win,isEnabled,isNewestFirst=()=>true) {
  let context=null,original=null,closed=false,opened=false,timer=null,attempts=0;
  function refresh(){
    if(closed || opened)return;
    if(!context){
      const candidate=win.FacetContext;
      if(typeof candidate?.initialBuild!=='function'){
        if(timer===null && ++attempts<=100)timer=win.setTimeout(()=>{timer=null;refresh();},100);
        return;
      }
      context=candidate;original=context.initialBuild;context.initialBuild=initialBuild;
    }
    if(!isEnabled() || !Array.isArray(context.activeSet) || !context.tab)return;
    const tabmail=context.rootWin?.document.getElementById('tabmail');
    if(!tabmail || tabmail.currentTabInfo!==context.tab)return;
    try{
      // Set the sort on this search's synthetic view before Thunderbird opens
      // it, rather than changing a global mail-list preference or saved folder.
      const openTab=tabmail.openTab;
      if(typeof openTab==='function')tabmail.openTab=function(type,options,...args){
        if(options?.syntheticView)options.syntheticView.defaultSort=[[
          Ci.nsMsgViewSortType.byDate,isNewestFirst()?Ci.nsMsgViewSortOrder.descending:Ci.nsMsgViewSortOrder.ascending]];
        return openTab.call(this,type,options,...args);
      };
      try{context.showActiveSetInTab();}finally{if(typeof openTab==='function')tabmail.openTab=openTab;}
      opened=true;
      // Only close the faceted tab after the native list was opened.
      tabmail.closeTab(context.tab);
    }catch(error){console.error('Thunder-G: could not open search results as a list.',error);}
  }
  function initialBuild(...args){const result=original.apply(this,args);refresh();return result;}
  function close(){
    if(closed)return;closed=true;if(timer!==null)win.clearTimeout(timer);timer=null;
    if(context?.initialBuild===initialBuild)context.initialBuild=original;
    win.removeEventListener('unload',close);
  }
  win.addEventListener('unload',close,{once:true});
  return {refresh,close};
}

var inlineLabels = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    const dkimRequests = new Map();let dkimSequence=0,dkimFire=null;
    verifyIndependentDkim = (header,details=false,popupContext=0) => new Promise((resolve,reject) => {
      const provider=ExtensionParent.GlobalManager.extensionMap.get('dkim_verifier@pl');
      if(!provider || !dkimFire){reject(new Error(gmText("DKIM Verifier integration unavailable")));return;}
      const message=typeof header==='string'?{id:0}:provider.messageManager.convert(header),request=++dkimSequence;
      const timer=setTimeout(()=>{dkimRequests.delete(request);reject(new Error(gmText("DKIM verification timed out")));},60000);
      dkimRequests.set(request,{resolve,reject,timer});
      dkimFire.async(request,message.id,typeof header==='string'?header:'',typeof header==='string'?Services.eTLD.getBaseDomainFromHost(header):'',details,popupContext).catch(()=>{clearTimeout(timer);dkimRequests.delete(request);reject(new Error(gmText("DKIM bridge unavailable")));});
    });
    const dkimPopups=new Set();
    openIndependentDkimPopup=async(header,button)=>{
      for(const close of [...dkimPopups])close();
      const result=await verifyIndependentDkim(header,true);
      const provider=ExtensionParent.GlobalManager.extensionMap.get('dkim_verifier@pl');
      if(!provider || !Number.isInteger(result.contextId) || result.contextId>=-1000)throw new Error(gmText("DKIM popup integration unavailable"));
      if(!button.isConnected){await verifyIndependentDkim(header,false,result.contextId);return;}
      const {ViewPopup}=ChromeUtils.importESModule('resource:///modules/ExtensionPopups.sys.mjs');
      const url=provider.baseURI.resolve('content/displayAction.html')+'?thunderGContext='+result.contextId;
      const popup=new ViewPopup(provider,button.ownerDocument.defaultView.browsingContext.topChromeWindow,url,false,false,false);
      let disposed=false;
      const close=()=>{
        if(disposed)return;disposed=true;dkimPopups.delete(close);
        popup.viewNode.removeEventListener('popuphidden',close);
        verifyIndependentDkim?.(header,false,result.contextId).catch(()=>{});
        popup.destroy();
      };
      dkimPopups.add(close);popup.viewNode.addEventListener('popuphidden',close);
      try {await popup.browserLoaded;await popup.contentReadyAndResized.promise;if(!disposed && button.isConnected)popup.viewNode.openPopup(button,'bottomleft topleft',0,0);else close();}
      catch(error){close();throw error;}
    };
    let gmailImporter = null,labelBackupController=null,conversationLabelInheritance=null;
    const labelCommandDocuments=new Map();
    let snoozeRuntime=null,snoozeOrdering=null;
    const folderSizes=createFolderSizeDefault(typeof Services==='undefined'?null:Services.xulStore);
    const documents = new Map();
    const messageMarkupDocuments = new Map();
    const pendingDocuments = new Map();
    const windows = new Map(),tabWatchers=new Map(),startupWindows=new Map();
    const conversationDocuments = new Map();
    const id = context.extension.id;
    let dockIcon=null;
    let settingsFire;
    const skinWindows = new Map(),gmailSearchWindows=new Map();
    const typographyWindows = new Map();
    let googleFontsEnabled = false;
    const typographyDocuments = new Set([
      "about:3pane", "about:message", "about:addressbook", "about:preferences",
      "about:accountsettings", "about:addons",
      "chrome://messenger/content/messenger.xhtml",
      "chrome://messenger/content/messageWindow.xhtml",
      "chrome://messenger/content/messengercompose/messengercompose.xhtml",
      "chrome://messenger/content/multimessageview.xhtml",
      "chrome://messenger/content/glodaFacetView.xhtml",
      "chrome://conversations/content/experiment-api/stub.html",
    ]);
    let hideTodayPane = false, showColumnHeaders = false, unreadRowContrast = false, inboxDensity = 'native', searchResultsAsList=true,inPlaceSearch=false,searchNewestFirst=true;
    function applyDensityPreset(preset) {
      inboxDensity = (preset === 'compact' || preset === 'comfortable') ? preset : 'native';
      for (const win of skinWindows.keys()) {
        if (inboxDensity === 'native') win.document?.documentElement?.removeAttribute('data-gm-density');
        else win.document?.documentElement?.setAttribute('data-gm-density', inboxDensity);
      }
    }
    const searchViews=new Map();
    let messagesPerPage = 0, independentReader = false, threadGuides = true, threadExpandArrows=false, personalIndicators=false, gmailLabelIcons=false, unifiedLabelRuntime=null, gmailLabelFolders=false, inboxLabel=true, labelColorRuntime=null, gmailFolderIcons=true, gmailContextMenu=true, showNewMessageSymbol=false, coloredStars=null,previewTrimming=null;
    const tagDefinitionObserver={observe(){labelColorRuntime?.changed();}};
    function closeLabelColors(){
      if(!labelColorRuntime)return;
      Services.prefs.removeObserver('mailnews.tags.',tagDefinitionObserver);
      labelColorRuntime.close();if(thunderGLabelColorSync===labelColorRuntime)thunderGLabelColorSync=null;labelColorRuntime=null;
    }
    function startLabelColors(){
      closeLabelColors();
      if(!unifiedLabelRuntime)return;
      thunderGLabelColorSync=labelColorRuntime=createGmailColorSync(unifiedLabelRuntime);
      Services.prefs.addObserver('mailnews.tags.',tagDefinitionObserver);labelColorRuntime.changed();
    }
    const contextMenus = new Map(), labelFolders = new Set();
    const readers = new Map();
    const tagMenus=new Map();
    const pagedDocuments = new Map(), zoomWindows = new Map();
    const fontSize = ChromeUtils.importESModule("resource:///modules/UIFontSize.sys.mjs").UIFontSize;
    const todayWindows = new Set();
    const todayURI = 'data:text/css;charset=utf-8,' + encodeURIComponent(
      '#today-pane-panel, #today-splitter, #calendar-show-todaypane-panel { display:none !important; }');
    function loadWindowSheet(win,cssURI){
      try{win.windowUtils.loadSheetUsingURIString(cssURI, Ci.nsIDOMWindowUtils.USER_SHEET);}
      catch(error){
        if(error.result!==0x80070057)throw error;
        // Recover our identical sheet after an interrupted extension upgrade.
        win.windowUtils.removeSheetUsingURIString(cssURI,Ci.nsIDOMWindowUtils.USER_SHEET);
        win.windowUtils.loadSheetUsingURIString(cssURI,Ci.nsIDOMWindowUtils.USER_SHEET);
      }
    }
    const typographyURI = 'data:text/css;charset=utf-8,' + encodeURIComponent(GMAIL_TYPOGRAPHY_CSS);
    function unloadTypography(win) {
      const onUnload = typographyWindows.get(win);
      if (!typographyWindows.delete(win)) return;
      win.removeEventListener("unload", onUnload);
      win.document?.documentElement?.removeAttribute("data-gm-google-fonts");
      try { win.windowUtils.removeSheetUsingURIString(typographyURI, Ci.nsIDOMWindowUtils.USER_SHEET); }
      catch (_) { /* Closed windows already discarded the sheet. */ }
    }
    function loadTypography(doc) {
      const win = doc?.defaultView;
      if (!win || !typographyDocuments.has(doc.documentURI) || typographyWindows.has(win)) return;
      loadWindowSheet(win, typographyURI);
      doc.documentElement?.toggleAttribute("data-gm-google-fonts", googleFontsEnabled);
      const onUnload = () => unloadTypography(win);
      win.addEventListener("unload", onUnload, {once:true});
      typographyWindows.set(win, onUnload);
    }
    function applyTodayPane(win) {
      if (hideTodayPane && !todayWindows.has(win)) {
        loadWindowSheet(win,todayURI);
        todayWindows.add(win);
      } else if (!hideTodayPane) removeTodayPaneStyle(win);
    }
    function removeTodayPaneStyle(win) {
      if (!todayWindows.delete(win)) return;
      try { win.windowUtils.removeSheetUsingURIString(todayURI, Ci.nsIDOMWindowUtils.USER_SHEET); }
      catch (_) { /* Closed windows already discarded the sheet. */ }
    }
    const skinURI = 'data:text/css;charset=utf-8,' + encodeURIComponent(GMAIL_SKIN_CSS);
    const tooltipWindows = new WeakMap();
    function installTooltipStyle(win) {
      // Gecko creates the default tooltip as an anonymous child of the root.
      // Keep its native trigger, delay, positioning and localized content.
      const contrast = win.matchMedia('(prefers-contrast)');
      const original = new Map();
      const baseStyles = {appearance:'none', 'background-color':'rgba(60, 64, 67, 0.88)', color:'#fff',
        'border-radius':'4px', padding:'4px 8px'};
      function restore() {
        for (const [tip, values] of original) {
          for (const [name, value, priority] of values) tip.style.setProperty(name, value, priority);
        }
        original.clear();
      }
      function refresh() {
        if (contrast.matches) return restore();
        const doc = win.document;
        const children = win.InspectorUtils?.getChildrenForNode(doc.documentElement, true, false);
        const tips = Array.from(children || []).filter(node => node.localName === 'tooltip' && !node.id);
        tips.push(...doc.querySelectorAll('#aHTMLTooltip, #remoteBrowserTooltip'));
        for (const tip of tips) {
          if (original.has(tip)) continue;
          const styles = {...baseStyles, 'font-size': `calc(${win.getComputedStyle(tip).fontSize} + 1px)`};
          original.set(tip, Object.keys(styles).map(name =>
            [name, tip.style.getPropertyValue(name), tip.style.getPropertyPriority(name)]));
          for (const [name, value] of Object.entries(styles)) tip.style.setProperty(name, value, 'important');
        }
      }
      const frame = win.requestAnimationFrame(refresh);
      contrast.addEventListener('change', refresh);
      tooltipWindows.set(win, () => {
        win.cancelAnimationFrame(frame);
        contrast.removeEventListener('change', refresh);
        restore();
      });
    }
    function loadSkin(win, cssURI = skinURI) {
      if (skinWindows.has(win)) return;
      loadWindowSheet(win,cssURI);
      if (['chrome://messenger/content/messenger.xhtml', 'about:3pane'].includes(win.document?.documentURI)) {
        try {
          installTooltipStyle(win);
        } catch (error) { console.error(error); }
      }
      win.document?.documentElement?.toggleAttribute("data-gm-unread-contrast", unreadRowContrast);
      if (inboxDensity !== 'native') win.document?.documentElement?.setAttribute('data-gm-density', inboxDensity);
      skinWindows.set(win, cssURI);
    }
    function unloadSkin(win) {
      win.document?.documentElement?.removeAttribute("data-gm-hide-column-headers");
      win.document?.documentElement?.removeAttribute("data-gm-unread-contrast");
      win.document?.documentElement?.removeAttribute("data-gm-density");
      const cssURI = skinWindows.get(win);
      if (!skinWindows.delete(win)) return;
      const removeTooltipStyle = tooltipWindows.get(win);
      if (tooltipWindows.delete(win)) {
        try { removeTooltipStyle(); }
        catch (_) { /* Window destroyed. */ }
      }
      try { win.windowUtils.removeSheetUsingURIString(cssURI, Ci.nsIDOMWindowUtils.USER_SHEET); }
      catch (_) { /* A destroyed window already discarded its sheets. */ }
    }
    let composeAutosave = true, composeAutosaveMinutes = 1, autosaveController = null;
    let started = false;
    let closed = false;
    const attachMarkup = doc => {
      if (!closed && doc?.documentURI === 'about:message' && typeof installNativeEmailMarkup === 'function') {
        if (messageMarkupDocuments.has(doc)) return;
        const win = doc.defaultView;
        if (!win || win.browsingContext?.embedderElement?.hasAttribute('data-gm-markup-owned')) return;
        const controller = installNativeEmailMarkup(win);
        if (!controller) return;
        function detach() {
          win.removeEventListener('unload', detach);
          controller.close();
          messageMarkupDocuments.delete(doc);
        }
        messageMarkupDocuments.set(doc, detach);
        win.addEventListener('unload', detach, { once: true });
      }
    };
    const attach = doc => {
      attachMarkup(doc);
      if (!closed) loadTypography(doc);
      if(!closed && ['about:3pane','about:message','chrome://messenger/content/messenger.xhtml'].includes(doc?.documentURI) && !tagMenus.has(doc)){
        const checks=installReaderTagChecks(doc,()=>{
          if(doc.documentURI==='about:message')return doc.defaultView.gMessage;
          const pane=doc.getElementById('tabmail')?.currentAbout3Pane;
          return readers.get(pane?.document || doc)?.getActiveMessage?.();
        });
        tagMenus.set(doc,checks);
        doc.defaultView.addEventListener('unload',event=>{
          if(event.target===doc){checks.close();tagMenus.delete(doc);}
        });
      }
      if(!closed && ['about:3pane','about:message'].includes(doc?.documentURI) && doc.defaultView?.commandController && !labelCommandDocuments.has(doc)){
        const controller=installConversationLabelCommands(doc.defaultView,()=>readers.get(doc)?.getActiveMessage?.());labelCommandDocuments.set(doc,controller);
        doc.defaultView.addEventListener('unload',()=>{controller.close();labelCommandDocuments.delete(doc);},{once:true});
      }
      if (!closed && doc?.documentURI === "chrome://messenger/content/multimessageview.xhtml") {
        if (!conversationDocuments.has(doc)) conversationDocuments.set(doc,installNativeSummaryStyle(doc.defaultView,MailServices));
        return;
      }
      if(!closed && doc?.documentURI==='chrome://messenger/content/glodaFacetView.xhtml'){
        if(!searchViews.has(doc)){
          const controller=installSearchListDefault(doc.defaultView,()=>searchResultsAsList,()=>searchNewestFirst);
          searchViews.set(doc,controller);
          doc.defaultView.addEventListener('unload',()=>{controller.close();searchViews.delete(doc);},{once:true});
          controller.refresh();
        }else searchViews.get(doc).refresh();
        return;
      }
      if (!closed && doc?.documentURI === 'chrome://conversations/content/experiment-api/stub.html') {
        loadSkin(doc.defaultView, 'data:text/css;charset=utf-8,' + encodeURIComponent(GMAIL_CONVERSATIONS_CSS));
        if (!conversationDocuments.has(doc)) conversationDocuments.set(doc, installConversationStyle(doc.defaultView, GMAIL_CONVERSATIONS_CSS, messageId => {
          // IDs belong to Conversations, not to this extension's message manager.
          const extension = ExtensionParent.GlobalManager.extensionMap.get("gconversation@xulforum.org");
          const header = extension?.messageManager?.get(messageId);
          if (!header) return null;
          return assignedTags(header, MailServices.tags.getAllTags()).map(tag =>
            ({key:tag.key,name:tag.tag,color:tag.color}));
        }, (ids,key) => {
          const extension=ExtensionParent.GlobalManager.extensionMap.get("gconversation@xulforum.org");
          const headers=ids.map(id=>Number.isSafeInteger(id) && id>0 ? extension?.messageManager?.get(id) : null);
          if(!headers.length || headers.some(header=>!header?.folder))throw new Error('Conversation is still loading');
          applyConversationLabel(headers,key,false,doc.defaultView);
        }));
        return;
      }
      if (closed || !doc || doc.documentURI !== "about:3pane" || documents.has(doc)) return;
      if (!mailPaneReady(doc)) {
        if (!pendingDocuments.has(doc)) pendingDocuments.set(doc,waitForMailPane(doc,() => {
          pendingDocuments.delete(doc);
          attach(doc);
        }, () => pendingDocuments.delete(doc)));
        return;
      }
      pendingDocuments.get(doc)?.close(); pendingDocuments.delete(doc);
      const folderSize=folderSizes.attach(doc.defaultView);
      loadSkin(doc.defaultView);
      doc.documentElement.toggleAttribute("data-gm-hide-column-headers", !showColumnHeaders);
      const labels = installInlineLabels(doc.defaultView, MailServices, Services.prefs, () => inboxLabel);
      const folderIcons = installGmailFolderIcons(doc.defaultView, MailServices);
      const nestedLabels = installNestedLabelSidebar(doc.defaultView);
      const hiddenFolders = installGmailLabelFolders(doc.defaultView,()=>gmailLabelFolders);labelFolders.add(hiddenFolders);
      doc.documentElement.toggleAttribute("data-gm-label-icons",gmailLabelIcons);
      doc.documentElement.toggleAttribute("data-gm-folder-icons",gmailFolderIcons);
      doc.documentElement.toggleAttribute("data-gm-new-message-symbol",showNewMessageSymbol);
      const composeMenu=installComposeContextMenu(doc.defaultView);
      const reader = installReadingMode(doc.defaultView);
      const snoozeOrder=thunderGSnoozeOrder?.attach(doc.defaultView);
      readers.set(doc,reader); reader.setIndependent(independentReader);
      const pages = installNativePagination(doc.defaultView,reader);
      pagedDocuments.set(doc,pages); pages.setSize(messagesPerPage);
      const history = installNavigationHistory(doc.defaultView, { reader, pages });
      const zoom = installMailZoom(doc.defaultView,fontSize,action=>reader.zoom(action));
      const dates = installCompactDates(doc.defaultView);
      const inbox = installInboxControls(doc.defaultView,{threadGuides,threadExpandArrows,personalIndicators,inboxDensity,coloredStars,previewTrimming,reader,openSettings:()=>settingsFire?.async().catch(console.error)});
      const searchStatus=installGmailSearchStatus(doc.defaultView);
      const contextMenu = installGmailContextMenu(doc.defaultView, {
        isEnabled: () => gmailContextMenu,
        getActiveMessage: () => readers.get(doc)?.getActiveMessage?.(),
        resolveConversationHeaders: selected => resolveSelectedConversations(doc.defaultView,selected),
        runConversationAction: (name,headers,arg)=>runConversationContextAction(doc.defaultView,name,headers,arg),
        isSnoozed: header => !!(thunderGSnooze?.forHeaders?.([header])?.length),
        onSnooze: (anchor,headers) => reader.openSnooze?.(anchor,headers),
        onUnsnooze: async headers => {
          const jobs = thunderGSnooze?.forHeaders?.(headers) || [];
          if (!jobs.length) return;
          if (thunderGSnooze.cancelMany) await thunderGSnooze.cancelMany(jobs.map(job => job.id));
          else for (const job of jobs) await thunderGSnooze.cancel?.(job.id);
        },
      });
      contextMenus.set(doc, contextMenu);
      const conversationBrowser = watchConversationBrowser(doc.defaultView, attach);
      const detach=event=>{if(event.target!==doc)return;const controller=documents.get(doc);documents.delete(doc);controller?.close();};
      doc.defaultView.addEventListener('unload',detach,{once:true});
      documents.set(doc, { setPreviewTrimming:inbox.setPreviewTrimming, setColoredStars:inbox.setColoredStars, setPersonalIndicators:inbox.setPersonalIndicators, setInboxDensity:inbox.setInboxDensity, setThreadExpandArrows:inbox.setThreadExpandArrows, setThreadGuides(enabled){inbox.setThreadGuides(enabled);}, refresh() { labels.refresh(); dates.refresh(); }, close() {
        doc.defaultView.removeEventListener('unload',detach);
        searchStatus.close();folderSize.close();
        contextMenus.delete(doc); contextMenu.close();
        readers.delete(doc);
        snoozeOrder?.close();
        pages.close(); pagedDocuments.delete(doc); history.close(); zoom.close();
        doc.documentElement.removeAttribute("data-gm-label-icons");
        doc.documentElement.removeAttribute("data-gm-folder-icons");
        doc.documentElement.removeAttribute("data-gm-new-message-symbol");
        labelFolders.delete(hiddenFolders);hiddenFolders.close();nestedLabels.close(); folderIcons.close(); conversationBrowser.close(); inbox.close(); dates.close(); reader.close(); composeMenu.close(); labels.close();
      }});
    };
    const scan = doc => {
      attach(doc);
      for (const browser of doc.querySelectorAll("browser")) {
        try { if (browser.contentDocument) scan(browser.contentDocument); }
        catch (error) { console.error("Inline labels document attachment:", error); }
      }
    };
    const nativeComposeAutosaves=new Map();
    const loadWindow = win => {
      if (closed || win.closed) return;
      if (windows.has(win)) { scan(win.document); return; }
      loadTypography(win.document);
      if (win.document.documentURI === "chrome://messenger/content/messageWindow.xhtml") {
        const onLoad = event => {
          if (!closed && event.target?.nodeType === 9) {
            loadTypography(event.target);
            attach(event.target);
          }
        };
        win.addEventListener("load", onLoad, true);
        windows.set(win, {listener:onLoad});
        for (const browser of win.document.querySelectorAll("browser")) {
          loadTypography(browser.contentDocument);
          attach(browser.contentDocument);
        }
        return;
      }
      if(win.document.documentURI==='chrome://messenger/content/messengercompose/messengercompose.xhtml'){
        nativeComposeAutosaves.set(win,installNativeChangeAutosave(win));return;
      }
      loadSkin(win);
      if(win.document.documentURI==='chrome://messenger/content/messenger.xhtml')attach(win.document);
      if(win.document.documentURI==='chrome://messenger/content/messenger.xhtml' && !gmailSearchWindows.has(win))
        gmailSearchWindows.set(win,installGmailSearch(win,MailServices,undefined,undefined,undefined,{enabled:()=>inPlaceSearch,newestFirst:()=>searchNewestFirst,beforeSearch:pane=>readers.get(pane.document)?.showList()}));
      if(win.document.documentURI==='chrome://messenger/content/messenger.xhtml' && !startupWindows.has(win)) {
        let activityManager=null;
        try {activityManager=Cc['@mozilla.org/activity-manager;1'].getService(Ci.nsIActivityManager);}catch(_){/* Native dialogs still report connection errors. */}
        startupWindows.set(win,installStartupSplash(win,{
          logoURI:context.extension.baseURI.resolve('icons/thunder-g.svg'),
          isStyled:doc=>documents.has(doc),activityManager,
        }));
      }
      if (!zoomWindows.has(win)) zoomWindows.set(win,installMailZoom(win,fontSize,action=>{
        const tabmail=win.document.getElementById('tabmail');
        if(!tabmail)return zoomNativeMessage(win,
          win.document.getElementById('messageBrowser')?.contentWindow?.getMessagePaneBrowser?.(),action);
        const pane=tabmail.currentAbout3Pane;
        return readers.get(pane?.document)?.zoom(action) || false;
      }));
      // Today Pane visibility belongs to the user. Do not persist calendar UI
      // changes when a skin attaches, restarts, or is disabled.
      const listener = event => { if (event.target?.nodeType === 9) attach(event.target); };
      win.addEventListener("load", listener, true);
      const activate = () => {
        if (closed || win.closed) return;
        scan(win.document);
        if (!tabWatchers.has(win)) tabWatchers.set(win,watchMailTabs(win,scan));
      };
      win.addEventListener("activate", activate);
      windows.set(win, {listener, activate});
      applyTodayPane(win);
      scan(win.document);
      if(!tabWatchers.has(win))tabWatchers.set(win,watchMailTabs(win,scan));
      startupWindows.get(win)?.refresh();
    };
    const refresh = () => {
      for (const [doc, controller] of documents) {
        if (doc.defaultView?.closed) { controller.close(); documents.delete(doc); }
        else controller.refresh();
      }
    };
    const observer = { observe() {
      refresh();
      for (const reader of readers.values()) reader.refreshLabels?.();
      for (const controller of conversationDocuments.values()) controller.refresh();
    } };
    const tagChanges = {
      msgPropertyChanged(header, property) {
        if (closed || !["keywords", "label"].includes(property)) return;
        for (const controller of conversationDocuments.values()) controller.refresh();
      }
    };
    context.callOnClose({ close() {
      if (closed) return;
      closed = true;
      dockIcon?.close();dockIcon=null;folderSizes.close();
      // Close only this context's runtime. Settings contexts own none, and an
      // old background may shut down after its replacement has already started.
      snoozeRuntime?.close();
      if (thunderGSnooze === snoozeRuntime) thunderGSnooze=null;
      closeLabelColors();
      if(unifiedLabelRuntime){thunderGLabelCopier?.close();thunderGLabelCopier=null;unifiedLabelRuntime.close();if(thunderGUnifiedLabels===unifiedLabelRuntime)thunderGUnifiedLabels=null;unifiedLabelRuntime=null;}
      gmailImporter?.close(); gmailImporter=null;
      labelBackupController?.close();labelBackupController=null;
      conversationLabelInheritance?.close();conversationLabelInheritance=null;
      for(const checks of tagMenus.values())checks.close();tagMenus.clear();
      for(const controller of labelCommandDocuments.values())controller.close();labelCommandDocuments.clear();
      for(const close of [...dkimPopups])close();openIndependentDkimPopup=null;
      verifyIndependentDkim=null;
      for(const pending of dkimRequests.values()){clearTimeout(pending.timer);pending.reject(new Error(gmText("Reader closed")));}dkimRequests.clear();
      for(const controller of nativeComposeAutosaves.values())controller.close();nativeComposeAutosaves.clear();
      for(const controller of [...sentReplyLabelTrackers])controller.close();
      try { autosaveController?.close(); } catch (_) { console.warn('Thunder-G: could not restore draft autosave settings.'); }
      for (const detach of messageMarkupDocuments.values()) detach();
      if (!started) return;
      ExtensionSupport.unregisterWindowListener(id);
      Services.prefs.removeObserver("mailnews.tags.", observer);
      Services.prefs.removeObserver(HIDDEN_MESSAGE_LABELS_PREF, observer);
      Services.prefs.removeObserver(LABEL_TEXT_PREF, observer);
      MailServices.mfn.removeListener(tagChanges);
      for (const [win, handlers] of windows) {
        win.removeEventListener("load", handlers.listener, true);
        if (handlers.activate) win.removeEventListener("activate", handlers.activate);
      }
      for (const controller of startupWindows.values()) controller.close(); startupWindows.clear();
      for (const controller of pendingDocuments.values()) controller.close();
      pendingDocuments.clear();
      for (const controller of documents.values()){try{controller.close();}catch(error){console.warn('Thunder-G closed mail pane:',error);}}
      snoozeOrdering?.close();
      if (thunderGSnoozeOrder === snoozeOrdering) thunderGSnoozeOrder=null;
      for (const controller of conversationDocuments.values()) controller.close();
      conversationDocuments.clear();
      for (const zoom of zoomWindows.values()) zoom.close(); zoomWindows.clear();
      for(const search of gmailSearchWindows.values())search.close();gmailSearchWindows.clear();
      for (const win of skinWindows.keys()) unloadSkin(win);
      applyDensityPreset('native');
      for (const win of typographyWindows.keys()) unloadTypography(win);
      for (const win of todayWindows) removeTodayPaneStyle(win);
      for(const watcher of tabWatchers.values())watcher.close();tabWatchers.clear();
      for(const controller of searchViews.values())controller.close();searchViews.clear();
      documents.clear(); windows.clear();
    }});
    return { inlineLabels: {
      async getAddressDisplayFormat() {
        return readAddressDisplayFormat(Services.prefs);
      },
      async openAddressDisplaySettings() {
        openNativePreferences(Services.wm.getMostRecentWindow("mail:3pane"));
      },
      async setNameOnlyAddressDisplay() {
        if (!applyNameOnlyAddressDisplay(Services.prefs)) return false;
        for (const doc of documents.keys()) doc.getElementById("threadTree")?.invalidate?.();
        return true;
      },
      async readTiming(seconds) {
        // Optional experiment arguments arrive as null when omitted.
        if (seconds === null) seconds = undefined;
        const result = nativeReadTiming(Services.prefs, seconds);
        if (seconds !== undefined) cancelNativeReadTimers(Services.wm.getEnumerator(null));
        return result;
      },
      async folderPaneSettings(action = "", enabled = false) {
        const doc = findFolderSettingsDocument(Services.wm.getEnumerator("mail:3pane"));
        if (!doc) throw new Error("Open a mail tab to configure the sidebar.");
        return nativeFolderSettings(doc, action, enabled);
      },
      async labelBackup(action,data){
        try{
          if(closed)throw new Error(gmText('Extension has closed.'));
          if(typeof data!=='string' || data.length>24*1024*1024)throw new Error(gmText('Invalid label backup request.'));
          let payload;try{payload=JSON.parse(data || '{}');}catch(_){throw new Error(gmText('Invalid label backup request.'));}
          if(!payload || typeof payload!=='object' || Array.isArray(payload))throw new Error(gmText('Invalid label backup request.'));
          labelBackupController ||= createNativeLabelBackup();
          return JSON.stringify({ok:true,result:await labelBackupController.run(action,payload)});
        }catch(_){
          return JSON.stringify({ok:false,error:_.message || gmText('The label backup operation failed.')});
        }
      },
      async gmailLabelImport(action, data) {
        try {
          if (closed) throw new Error(gmText("Extension has closed."));
          let payload;
          try { payload=JSON.parse(data || '{}'); } catch (_) { throw new Error(gmText("Invalid importer request.")); }
          if (!payload || typeof payload!=='object' || Array.isArray(payload)) throw new Error(gmText("Invalid importer request."));
          gmailImporter ||= createNativeGmailImporter(MailServices.tags);
          return JSON.stringify({ok:true,result:await gmailImporter.run(action,payload)});
        } catch (error) {
          // Privileged exceptions otherwise become an unhelpful generic error at
          // the extension boundary. Return only the controlled user-facing text.
          return JSON.stringify({ok:false,error:error.message || gmText("The Gmail import operation failed.")});
        }
      },
      async setDockIcon(enabled,options={}){if(enabled)dockIcon ||= createNativeDockIcon(context.extension);await dockIcon?.setEnabled(enabled===true,options);},
      async setInPlaceSearch(enabled){inPlaceSearch=enabled===true;for(const search of gmailSearchWindows.values())search.settingsChanged?.();},
      async setSearchResultsAsList(enabled){searchResultsAsList=enabled!==false;},
      async setPersistentReplies(enabled){await configurePersistentReplies(enabled);},
      async setConversationDiagnostics(enabled){setConversationDiagnostics(enabled);},
      async getConversationCacheStats(){return conversationCacheStats();},
      async clearConversationCache(){await clearAllConversationCaches();return conversationCacheStats();},
      async setEmailMarkupEnabled(enabled){ gmSetEmailMarkupEnabled(enabled); },
      async setConversationPreparation(enabled){conversationPreparationEnabled=enabled===true;},
      async setConversationCacheSize(value){setConversationCacheSize(value);},
      async setSearchNewestFirst(enabled){searchNewestFirst=enabled!==false;},
      async setShowColumnHeaders(enabled) {
        showColumnHeaders = enabled === true;
        for (const doc of documents.keys()) doc.documentElement.toggleAttribute('data-gm-hide-column-headers', !showColumnHeaders);
      },
      async setInboxDensity(preset) {
        applyDensityPreset(preset);
        for (const controller of documents.values()) controller.setInboxDensity?.(inboxDensity);
      },
      async setPreviewTrimming(value){previewTrimming=value;for(const controller of documents.values())controller.setPreviewTrimming?.(value);},
      async setColoredStars(value){coloredStars=value;for(const controller of documents.values())controller.setColoredStars?.(value);},
      async setUnifiedLabels(enabled){
        if(closed || (enabled===true)===Boolean(unifiedLabelRuntime))return;
        unifiedLabelRuntime?.close();
        unifiedLabelRuntime=enabled===true?createUnifiedLabelService(MailServices,{open:(main,pane,query)=>gmailSearchWindows.get(main)?.openLabel(query,pane)===true}):null;
        if(unifiedLabelRuntime)unifiedLabelRuntime.writer=createGmailLabelWriter(unifiedLabelRuntime);
        thunderGLabelCopier?.close();thunderGLabelCopier=unifiedLabelRuntime?createGmailLabelCopier(unifiedLabelRuntime):null;
        thunderGUnifiedLabels=unifiedLabelRuntime;
        const redraw=()=>{
          for(const doc of documents.keys())doc.defaultView?.dispatchEvent(new doc.defaultView.CustomEvent('gm-labels-written'));
          for(const reader of readers.values())reader.refreshLabels?.();
        };
        unifiedLabelRuntime?.subscribe(redraw);redraw();
        startLabelColors();
      },
      async setGmailLabelFolders(enabled){gmailLabelFolders=enabled===true;for(const folders of labelFolders)folders.refresh();},
      // Labels that exist only as Thunderbird tags on Gmail messages.
      async missingGmailLabels(){
        for(let wait=0;!thunderGLabelCopier && wait<30;wait++)await new Promise(resolve=>setTimeout(resolve,100));
        await thunderGLabelColorSync?.settled();// Before Gmail has answered, labels can look missing.
        return JSON.stringify(thunderGLabelCopier?await thunderGLabelCopier.scan():[]);
      },
      async copyGmailLabel(account,label){
        if(!thunderGLabelCopier)throw new Error(gmText("Gmail did not accept the label change."));
        return JSON.stringify(await thunderGLabelCopier.copy(account,label));
      },
      async gmailSyncState(){return JSON.stringify(thunderGLabelColorSync?.state() || []);},
      // Part: labels, colors or all.
      async syncGmailLabelColors(part='all'){
        // The background may still be applying the option that was just turned on.
        for(let wait=0;!thunderGLabelColorSync && wait<30;wait++)await new Promise(resolve=>setTimeout(resolve,100));
        return JSON.stringify(thunderGLabelColorSync?await thunderGLabelColorSync.sync({interactive:true,part}):[]);
      },
      async setInboxLabel(enabled){
        inboxLabel=enabled!==false;
        for(const doc of documents.keys())doc.defaultView?.dispatchEvent(new doc.defaultView.CustomEvent('gm-labels-written'));
      },
      async setGmailLabelIcons(enabled){gmailLabelIcons=enabled===true;for(const doc of documents.keys())doc.documentElement.toggleAttribute("data-gm-label-icons",gmailLabelIcons);},
      async setGmailFolderIcons(enabled){gmailFolderIcons=enabled!==false;for(const doc of documents.keys())doc.documentElement.toggleAttribute("data-gm-folder-icons",gmailFolderIcons);},
      async setGmailContextMenu(enabled){gmailContextMenu=enabled!==false;for(const menu of contextMenus.values())menu.refresh?.();},
      async setShowNewMessageSymbol(enabled){showNewMessageSymbol=enabled===true;for(const doc of documents.keys())doc.documentElement.toggleAttribute("data-gm-new-message-symbol",showNewMessageSymbol);},
      async setPersonalIndicators(enabled){personalIndicators=enabled===true;for(const controller of documents.values())controller.setPersonalIndicators(personalIndicators);},
      async setThreadExpandArrows(enabled){threadExpandArrows=enabled===true;for(const controller of documents.values())controller.setThreadExpandArrows?.(threadExpandArrows);},
      async setGoogleFontsEnabled(enabled) {
        googleFontsEnabled = enabled === true;
        for (const win of typographyWindows.keys()) {
          win.document?.documentElement?.toggleAttribute("data-gm-google-fonts", googleFontsEnabled);
        }
      },
      async setThreadGuides(enabled){threadGuides=enabled===true;for(const controller of documents.values())controller.setThreadGuides(threadGuides);},
      async setUnreadRowContrast(enabled){
        unreadRowContrast=enabled===true;
        for(const win of skinWindows.keys())win.document?.documentElement?.toggleAttribute("data-gm-unread-contrast",unreadRowContrast);
      },
      async setGmailShortcuts(enabled){gmailShortcutsEnabled=enabled===true;},
      async setMouseNavigationHistory(enabled){mouseNavigationHistoryEnabled=enabled===true;},
      async setDefaultReplyBehavior(value){setThunderGDefaultReplyBehavior(value);},
      async setInlineReplyEnabled(enabled){inlineReplyEnabled=enabled===true;},
      async setGmailInlineReplyHeader(enabled){gmailInlineReplyHeader=enabled!==false;},
      async setInlineNewMessageEnabled(enabled){inlineNewMessageEnabled=enabled===true;},
      async setBimiEnabled(enabled){independentBimiEnabled=enabled===true;for(const refresh of independentBimiListeners)refresh();},
      onAddressDisplayFormatChanged: new ExtensionCommon.EventManager({context,name:'inlineLabels.onAddressDisplayFormatChanged',register(fire){
        const observer=()=>{fire.async(readAddressDisplayFormat(Services.prefs));};
        Services.prefs.addObserver('mail.addressDisplayFormat',observer);
        return()=>{Services.prefs.removeObserver('mail.addressDisplayFormat',observer);};
      }}).api(),
      async setRelativeHeaderDates(enabled){relativeHeaderDatesEnabled=enabled!==false;},
      async setHideUnavailableDkim(enabled){hideUnavailableDkimEnabled=enabled!==false;for(const refresh of independentDkimListeners)refresh();},
      onOpenSettings: new ExtensionCommon.EventManager({context,name:'inlineLabels.onOpenSettings',register(fire){
        settingsFire=fire;return()=>{settingsFire=null;};
      }}).api(),
      onDkimRequest: new ExtensionCommon.EventManager({context,name:'inlineLabels.onDkimRequest',register(fire){dkimFire=fire;return()=>{dkimFire=null;};}}).api(),
      async resolveDkim(request,payload) {
        const pending=dkimRequests.get(request);if(!pending)return;
        clearTimeout(pending.timer);dkimRequests.delete(request);
        try {const value=JSON.parse(payload);if(value.error)pending.reject(new Error(value.error));else pending.resolve(value);}catch(error){pending.reject(error);}
      },
      async setCompactConversations(enabled){compactConversationsEnabled=enabled!==false;},
      async setLanguage(language){gmSetLanguage(language);for(const controller of documents.values())controller.refresh();},
      async setIndependentReader(enabled) {
        independentReader = enabled === true;
        for (const reader of readers.values()) reader.setIndependent(independentReader);
      },
      async setMessagesPerPage(value) {
        messagesPerPage = [25,50,100].includes(value) ? value : 0;
        for (const pages of pagedDocuments.values()) pages.setSize(messagesPerPage);
      },
      async setComposeAutosave(enabled, minutes, mode='auto') {
        composeAutosave = enabled === true;
        if(typeof configureChangeAutosave==='function')configureChangeAutosave(composeAutosave,mode,minutes);
        composeAutosaveMinutes = Number.isInteger(minutes) && minutes >= 1 && minutes <= 30 ? minutes : 1;
        autosaveController?.set(composeAutosave,composeAutosaveMinutes);
      },
      async setHideTodayPane(hidden) {
        if (closed) return;
        hideTodayPane = hidden;
        for (const win of windows.keys()) applyTodayPane(win);
      },
      async start() {
      if (started) return;
      try {
        autosaveController = createComposeAutosave(Services.prefs);
        autosaveController.set(composeAutosave,composeAutosaveMinutes);
      } catch (_) { console.warn('Thunder-G: could not configure draft autosave settings.'); }
      try{snoozeRuntime=createNativeSnooze();thunderGSnooze=snoozeRuntime;snoozeOrdering=createSnoozeOrder();thunderGSnoozeOrder=snoozeOrdering;}
      catch(error){console.error('Thunder-G snooze initialization:',error);}
      conversationLabelInheritance=installConversationLabelInheritance();
      started = true;
      Services.prefs.addObserver("mailnews.tags.", observer);
      Services.prefs.addObserver(HIDDEN_MESSAGE_LABELS_PREF, observer);
        Services.prefs.addObserver(LABEL_TEXT_PREF, observer);
      MailServices.mfn.addListener(tagChanges, Ci.nsIMsgFolderNotificationService.msgPropertyChanged);
      ExtensionSupport.registerWindowListener(id, {
        chromeURLs: ["chrome://messenger/content/messenger.xhtml","chrome://messenger/content/messageWindow.xhtml","chrome://messenger/content/messengercompose/messengercompose.xhtml"],
        onLoadWindow: loadWindow,
        onUnloadWindow(win) {
          gmailSearchWindows.get(win)?.close();gmailSearchWindows.delete(win);
          startupWindows.get(win)?.close();startupWindows.delete(win);
          nativeComposeAutosaves.get(win)?.close();nativeComposeAutosaves.delete(win);
          tabWatchers.get(win)?.close();tabWatchers.delete(win);
          zoomWindows.get(win)?.close(); zoomWindows.delete(win);
          removeTodayPaneStyle(win);
          unloadSkin(win);
          unloadTypography(win);
          const handlers = windows.get(win);
          if (handlers) {
            win.removeEventListener("load", handlers.listener, true);
            if (handlers.activate) win.removeEventListener("activate", handlers.activate);
          }
          for (const [doc, pending] of pendingDocuments) {
            if (doc.defaultView?.top === win || doc.defaultView?.closed) pending.close();
          }
          windows.delete(win);
          for (const [doc, controller] of conversationDocuments) {
            if (doc.defaultView?.top === win || doc.defaultView?.closed) {
              controller.close(); unloadSkin(doc.defaultView); conversationDocuments.delete(doc);
            }
          }
          for (const [doc, controller] of documents) {
            if (doc.defaultView?.top === win || doc.defaultView?.closed) {
              controller.close(); unloadSkin(doc.defaultView); documents.delete(doc);
            }
          }
        }
      });
    }}};
  }
};
