const checkbox = document.getElementById('hide-today-pane');
const status = document.getElementById('status');
let statusTimer = null;
function reportStatus(message) {
  if (statusTimer !== null) clearTimeout(statusTimer);
  statusTimer = null;
  status.textContent = message;
  status.dataset.kind = message.startsWith(gmText("Unable")) ? 'error' : 'success';
  if (status.dataset.kind === 'success') {
    // Leave explanatory confirmations readable longer than a simple "Saved".
    statusTimer = setTimeout(() => {
      statusTimer = null;
      status.textContent = '';
    }, message.length > 20 ? 6000 : 3000);
  }
}
window.addEventListener('pagehide', () => {
  if (statusTimer !== null) clearTimeout(statusTimer);
  statusTimer = null;
  cacheStatsClosed=true;if(cacheStatsTimer!==null)clearTimeout(cacheStatsTimer);
});
const manifest = browser.runtime.getManifest();
document.getElementById('version').textContent = `v${manifest.version}`;
if (manifest.homepage_url) document.getElementById('repository').href = manifest.homepage_url;
checkbox.disabled = true;
browser.storage.local.get({hideTodayPane:false}).then(settings => {
  checkbox.checked = settings.hideTodayPane === true;
  checkbox.disabled = false;
}).catch(() => { reportStatus(gmText("Unable to load settings.")); });
checkbox.addEventListener('change',async () => {
  checkbox.disabled = true;
  try {
    await browser.storage.local.set({hideTodayPane:checkbox.checked});
    reportStatus(gmText("Saved."));
  } catch (_) {
    checkbox.checked = !checkbox.checked;
    reportStatus(gmText("Unable to save. Please try again."));
  } finally { checkbox.disabled = false; }
});

const autosave = document.getElementById('compose-autosave');
const autosaveTiming=document.getElementById('compose-autosave-timing');
autosave.disabled=autosaveTiming.disabled=true;
let savedAutosave={composeAutosave:true,composeAutosaveMode:'auto',composeAutosaveMinutes:1};
function showAutosave(settings){
  autosave.checked=settings.composeAutosave!==false;
  autosaveTiming.value=settings.composeAutosaveMode==='fixed'?String([1,2,5,10].includes(settings.composeAutosaveMinutes)?settings.composeAutosaveMinutes:1):'auto';
  autosave.disabled=false;autosaveTiming.disabled=!autosave.checked;
}
browser.storage.local.get(savedAutosave).then(settings=>{savedAutosave=settings;showAutosave(settings)}).catch(()=>reportStatus('Unable to load settings.'));
async function saveAutosave(){
  autosave.disabled=autosaveTiming.disabled=true;
  const settings={composeAutosave:autosave.checked,composeAutosaveMode:autosaveTiming.value==='auto'?'auto':'fixed',composeAutosaveMinutes:autosaveTiming.value==='auto'?savedAutosave.composeAutosaveMinutes:Number(autosaveTiming.value)};
  try{await browser.storage.local.set(settings);savedAutosave=settings;reportStatus('Saved. Applies to open and new composers.');}
  catch(_){reportStatus('Unable to save. Please try again.');}
  finally{showAutosave(savedAutosave)}
}
autosave.addEventListener('change',saveAutosave);autosaveTiming.addEventListener('change',saveAutosave);

const inboxDensity = document.getElementById('inbox-density');
if (inboxDensity?.querySelectorAll) {
  const densityRadios = Array.from(inboxDensity.querySelectorAll('input[name="inbox-density"]'));
  const setDisabled = disabled => { for (const r of densityRadios) r.disabled = disabled; };
  const showDensity = value => { for (const r of densityRadios) r.checked = r.value === value; };
  setDisabled(true);
  let savedDensity = 'native';
  browser.storage.local.get({inboxDensity:'native'}).then(settings => {
    savedDensity = ['compact','comfortable'].includes(settings.inboxDensity) ? settings.inboxDensity : 'native';
    showDensity(savedDensity);
    setDisabled(false);
  }).catch(() => reportStatus(gmText("Unable to load settings.")));
  inboxDensity.addEventListener('change', async event => {
    const target = event.target;
    if (!target || target.name !== 'inbox-density') return;
    setDisabled(true);
    try {
      const value = ['compact','comfortable'].includes(target.value) ? target.value : 'native';
      await browser.storage.local.set({inboxDensity:value});
      savedDensity = value;
      reportStatus(gmText("Saved."));
    } catch (_) {
      showDensity(savedDensity);
      reportStatus(gmText("Unable to save. Please try again."));
    } finally {
      setDisabled(false);
    }
  });
}

const pageSize = document.getElementById('messages-per-page');
pageSize.disabled = true;
let savedPageSize = 0;
browser.storage.local.get({messagesPerPage:0}).then(settings => {
  savedPageSize = [25,50,100].includes(settings.messagesPerPage) ? settings.messagesPerPage : 0;
  pageSize.value = String(savedPageSize); pageSize.disabled = false;
}).catch(() => { reportStatus(gmText("Unable to load settings.")); });
pageSize.addEventListener('change', async () => {
  pageSize.disabled = true;
  try {
    const value = Number(pageSize.value);
    await browser.storage.local.set({messagesPerPage:value}); savedPageSize = value;
    reportStatus(gmText("Saved."));
  } catch (_) {
    pageSize.value = String(savedPageSize); reportStatus(gmText("Unable to save. Please try again."));
  } finally { pageSize.disabled = false; }
});

const independentReader = document.getElementById('independent-reader');
independentReader.disabled = true;
browser.storage.local.get({independentReader:false}).then(settings => {
  independentReader.checked = settings.independentReader === true;
  independentReader.disabled = false;
}).catch(() => { reportStatus(gmText("Unable to load settings.")); });
independentReader.addEventListener('change', async () => {
  independentReader.disabled = true;
  try {
    await browser.storage.local.set({independentReader:independentReader.checked});
    reportStatus(gmText("Saved. Open a message from the list to use the selected reader."));
  } catch (_) {
    independentReader.checked = !independentReader.checked;
    reportStatus(gmText("Unable to save. Please try again."));
  } finally { independentReader.disabled = false; }
});

const bimi = document.getElementById('bimi-enabled');
bimi.disabled=true;
browser.storage.local.get({bimiEnabled:false}).then(settings=>{bimi.checked=settings.bimiEnabled===true;bimi.disabled=false;}).catch(()=>{reportStatus(gmText("Unable to load settings."));});
bimi.addEventListener('change',async()=>{
  bimi.disabled=true;
  try {await browser.storage.local.set({bimiEnabled:bimi.checked});reportStatus(gmText("Saved."));}
  catch(_){bimi.checked=!bimi.checked;reportStatus(gmText("Unable to save. Please try again."));}
  finally{bimi.disabled=false;}
});

const inlineReply=document.getElementById('inline-reply-enabled');
const gmailInlineReplyHeader=document.getElementById('gmail-inline-reply-header');
if(gmailInlineReplyHeader){
  gmailInlineReplyHeader.disabled=true;
  browser.storage.local.get({gmailInlineReplyHeader:true}).then(settings=>{
    gmailInlineReplyHeader.checked=settings.gmailInlineReplyHeader!==false;
    gmailInlineReplyHeader.disabled=false;
  }).catch(()=>reportStatus(gmText("Unable to load settings.")));
  gmailInlineReplyHeader.addEventListener('change',async ()=>{
    gmailInlineReplyHeader.disabled=true;
    try{await browser.storage.local.set({gmailInlineReplyHeader:gmailInlineReplyHeader.checked});reportStatus(gmText("Saved."));}
    catch(_){gmailInlineReplyHeader.checked=!gmailInlineReplyHeader.checked;reportStatus(gmText("Unable to save. Please try again."));}
    finally{gmailInlineReplyHeader.disabled=false;}
  });
}
inlineReply.disabled=true;
browser.storage.local.get({inlineReplyEnabled:false}).then(settings=>{inlineReply.checked=settings.inlineReplyEnabled===true;inlineReply.disabled=false;}).catch(()=>{reportStatus(gmText("Unable to load settings."));});
inlineReply.addEventListener('change',async()=>{
 inlineReply.disabled=true;
 try{await browser.storage.local.set({inlineReplyEnabled:inlineReply.checked});reportStatus(gmText("Saved. Applies to new replies; an open reply stays available."));}
 catch(_){inlineReply.checked=!inlineReply.checked;reportStatus(gmText("Unable to save. Please try again."));}
 finally{inlineReply.disabled=false;}
});

const inlineNewMessage=document.getElementById('inline-new-message');
inlineNewMessage.disabled=true;
browser.storage.local.get({inlineNewMessageEnabled:false}).then(settings=>{inlineNewMessage.checked=settings.inlineNewMessageEnabled===true;inlineNewMessage.disabled=false;}).catch(()=>{reportStatus(gmText("Unable to load settings."));});
inlineNewMessage.addEventListener('change',async()=>{
 inlineNewMessage.disabled=true;
 try{await browser.storage.local.set({inlineNewMessageEnabled:inlineNewMessage.checked});reportStatus(gmText("Saved. Applies to new messages; an open message stays available."));}
 catch(_){inlineNewMessage.checked=!inlineNewMessage.checked;reportStatus(gmText("Unable to save. Please try again."));}
 finally{inlineNewMessage.disabled=false;}
});

const unreadRowContrast = document.getElementById('unread-row-contrast');
if (unreadRowContrast) {
  unreadRowContrast.disabled = true;
  browser.storage.local.get({unreadRowContrast:false}).then(settings => {
    unreadRowContrast.checked = settings.unreadRowContrast === true;
    unreadRowContrast.disabled = false;
  }).catch(() => reportStatus(gmText("Unable to load settings.")));
  unreadRowContrast.addEventListener('change', async () => {
    unreadRowContrast.disabled = true;
    try {
      await browser.storage.local.set({unreadRowContrast:unreadRowContrast.checked});
      reportStatus(gmText("Saved."));
    } catch (_) {
      unreadRowContrast.checked = !unreadRowContrast.checked;
      reportStatus(gmText("Unable to save. Please try again."));
    } finally {
      unreadRowContrast.disabled = false;
    }
  });
}

const threadGuides = document.getElementById('thread-guides');
threadGuides.disabled = true;
browser.storage.local.get({threadGuides:true}).then(settings => {
  threadGuides.checked = settings.threadGuides !== false;
  threadGuides.disabled = false;
}).catch(() => { reportStatus(gmText("Unable to load settings.")); });
threadGuides.addEventListener('change', async () => {
  threadGuides.disabled = true;
  try {
    await browser.storage.local.set({threadGuides:threadGuides.checked});
    reportStatus(gmText("Saved."));
  } catch (_) {
    threadGuides.checked = !threadGuides.checked;
    reportStatus(gmText("Unable to save. Please try again."));
  } finally { threadGuides.disabled = false; }
});

const showNewMessageSymbol = document.getElementById('new-message-symbol');
if (showNewMessageSymbol) {
  showNewMessageSymbol.disabled = true;
  browser.storage.local.get({showNewMessageSymbol:false}).then(settings => {
    showNewMessageSymbol.checked = settings.showNewMessageSymbol === true;
    showNewMessageSymbol.disabled = false;
  }).catch(console.error);
  showNewMessageSymbol.addEventListener('change', async () => {
    showNewMessageSymbol.disabled = true;
    try {
      await browser.storage.local.set({showNewMessageSymbol:showNewMessageSymbol.checked});
    } catch (error) {
      showNewMessageSymbol.checked = !showNewMessageSymbol.checked;
      console.error(error);
    } finally {
      showNewMessageSymbol.disabled = false;
    }
  });
}

const unifiedLabels = document.getElementById('unified-labels');
if (unifiedLabels) {
  unifiedLabels.disabled = true;
  browser.storage.local.get({unifiedLabels:false}).then(settings => {
    unifiedLabels.checked = settings.unifiedLabels === true;
    unifiedLabels.disabled = false;
  }).catch(console.error);
  browser.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes.unifiedLabels) unifiedLabels.checked = changes.unifiedLabels.newValue === true;
  });
  unifiedLabels.addEventListener('change', async () => {
    unifiedLabels.disabled = true;
    try {
      await browser.storage.local.set({unifiedLabels:unifiedLabels.checked});
    } catch (error) {
      unifiedLabels.checked = !unifiedLabels.checked;
      console.error(error);
    } finally {
      unifiedLabels.disabled = false;
    }
  });
}

// Two pictures to choose from, saved as an on/off option.
function visualPicker(id, setting, initial = false) {
  const picker = document.getElementById(id);
  if (!picker?.querySelectorAll) return null;
  const choices = [...picker.querySelectorAll('input[type="radio"]')];
  const show = on => { for (const choice of choices) choice.checked = (choice.value === 'on') === on; };
  let saved = false;
  picker.disabled = true;
  browser.storage.local.get({[setting]:initial}).then(settings => { show(saved = settings[setting] === true); }).catch(console.error);
  picker.addEventListener('change', async event => {
    const on = event.target.value === 'on';
    try {
      await browser.storage.local.set({[setting]:on});
      saved = on;
      reportStatus(gmText("Saved."));
    } catch (_) {
      show(saved);
      reportStatus(gmText("Unable to save. Please try again."));
    }
  });
  return picker;
}
const gmailLabelIcons = visualPicker('gmail-label-icons', 'gmailLabelIcons');
if (gmailLabelIcons) gmailLabelIcons.disabled = false;
const inboxLabel = visualPicker('inbox-label', 'inboxLabel', true);
if (inboxLabel) inboxLabel.disabled = false;
const gmailLabelFolders = visualPicker('gmail-label-folders', 'gmailLabelFolders');
if (gmailLabelFolders) {
  // Without Gmail labels, folders are the only way to show them.
  browser.storage.local.get({unifiedLabels:false}).then(settings => { gmailLabelFolders.disabled = settings.unifiedLabels !== true; }).catch(console.error);
  browser.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes.unifiedLabels) gmailLabelFolders.disabled = changes.unifiedLabels.newValue !== true;
  });
}

const gmailFolderIcons = document.getElementById('gmail-folder-icons');
if (gmailFolderIcons) {
  gmailFolderIcons.disabled = true;
  browser.storage.local.get({gmailFolderIcons:true}).then(settings => {
    gmailFolderIcons.checked = settings.gmailFolderIcons !== false;
    gmailFolderIcons.disabled = false;
  }).catch(console.error);
  gmailFolderIcons.addEventListener('change', async () => {
    gmailFolderIcons.disabled = true;
    try {
      await browser.storage.local.set({gmailFolderIcons:gmailFolderIcons.checked});
    } catch (error) {
      gmailFolderIcons.checked = !gmailFolderIcons.checked;
      console.error(error);
    } finally {
      gmailFolderIcons.disabled = false;
    }
  });
}

const gmailContextMenu = document.getElementById('gmail-context-menu');
if (gmailContextMenu) {
  gmailContextMenu.disabled = true;
  browser.storage.local.get({gmailContextMenu:true}).then(settings => {
    gmailContextMenu.checked = settings.gmailContextMenu !== false;
    gmailContextMenu.disabled = false;
  }).catch(console.error);
  gmailContextMenu.addEventListener('change', async () => {
    gmailContextMenu.disabled = true;
    try {
      await browser.storage.local.set({gmailContextMenu:gmailContextMenu.checked});
    } catch (error) {
      gmailContextMenu.checked = !gmailContextMenu.checked;
      console.error(error);
    } finally {
      gmailContextMenu.disabled = false;
    }
  });
}

const personalIndicators = document.getElementById('personal-indicators');
if (personalIndicators) {
  personalIndicators.disabled = true;
  browser.storage.local.get({personalIndicators:false}).then(settings => {
    personalIndicators.checked = settings.personalIndicators === true;
    personalIndicators.disabled = false;
  }).catch(console.error);
  personalIndicators.addEventListener('change', async () => {
    personalIndicators.disabled = true;
    try {
      await browser.storage.local.set({personalIndicators:personalIndicators.checked});
    } catch (error) {
      personalIndicators.checked = !personalIndicators.checked;
      console.error(error);
    } finally {
      personalIndicators.disabled = false;
    }
  });
}

const threadExpandArrows = document.getElementById('thread-expand-arrows');
if(threadExpandArrows){
  threadExpandArrows.disabled=true;
  browser.storage.local.get({threadExpandArrows:false}).then(settings=>{
    threadExpandArrows.checked=settings.threadExpandArrows===true;
    threadExpandArrows.disabled=false;
  }).catch(()=>reportStatus(gmText("Unable to load settings.")));
  threadExpandArrows.addEventListener('change',async ()=>{
    threadExpandArrows.disabled=true;
    try {
      await browser.storage.local.set({threadExpandArrows:threadExpandArrows.checked});
      reportStatus(gmText("Saved."));
    } catch (_) {
      threadExpandArrows.checked=!threadExpandArrows.checked;
      reportStatus(gmText("Unable to save. Please try again."));
    } finally {threadExpandArrows.disabled=false;}
  });
}

const columnHeaders = document.getElementById('show-column-headers');
columnHeaders.disabled = true;
browser.storage.local.get({showColumnHeaders:false}).then(settings => {
  columnHeaders.checked = settings.showColumnHeaders === true;
  columnHeaders.disabled = false;
}).catch(() => reportStatus(gmText("Unable to load settings.")));
columnHeaders.addEventListener('change', async () => {
  columnHeaders.disabled = true;
  try {
    await browser.storage.local.set({showColumnHeaders:columnHeaders.checked});
    reportStatus(gmText("Saved."));
  } catch (_) {
    columnHeaders.checked = !columnHeaders.checked;
    reportStatus(gmText("Unable to save. Please try again."));
  } finally { columnHeaders.disabled = false; }
});

const searchResultsAsList=document.getElementById('search-results-as-list');
searchResultsAsList.disabled=true;
browser.storage.local.get({searchResultsAsList:true}).then(settings=>{
 searchResultsAsList.checked=settings.searchResultsAsList!==false;searchResultsAsList.disabled=false;
}).catch(()=>reportStatus(gmText("Unable to load settings.")));
searchResultsAsList.addEventListener('change',async()=>{
 searchResultsAsList.disabled=true;
 try{await browser.storage.local.set({searchResultsAsList:searchResultsAsList.checked});reportStatus(gmText("Saved. Applies to new searches."));}
 catch(_){searchResultsAsList.checked=!searchResultsAsList.checked;reportStatus(gmText("Unable to save. Please try again."));}
 finally{searchResultsAsList.disabled=false;}
});

const relativeHeaderDates = document.getElementById('relative-header-dates');
if (relativeHeaderDates) {
  relativeHeaderDates.disabled = true;
  browser.storage.local.get({relativeHeaderDates:true}).then(settings => {
    relativeHeaderDates.checked = settings.relativeHeaderDates !== false;
    relativeHeaderDates.disabled = false;
  }).catch(() => reportStatus(gmText("Unable to load settings.")));
  relativeHeaderDates.addEventListener('change', async () => {
    relativeHeaderDates.disabled = true;
    try {
      await browser.storage.local.set({relativeHeaderDates:relativeHeaderDates.checked});
      reportStatus(gmText("Saved."));
    } catch (_) {
      relativeHeaderDates.checked = !relativeHeaderDates.checked;
      reportStatus(gmText("Unable to save. Please try again."));
    } finally {
      relativeHeaderDates.disabled = false;
    }
  });
}

const hideUnavailableDkim = document.getElementById('hide-unavailable-dkim');
if (hideUnavailableDkim) {
  hideUnavailableDkim.disabled = true;
  browser.storage.local.get({hideUnavailableDkim:true}).then(settings => {
    hideUnavailableDkim.checked = settings.hideUnavailableDkim !== false;
    hideUnavailableDkim.disabled = false;
  }).catch(() => reportStatus(gmText("Unable to load settings.")));
  hideUnavailableDkim.addEventListener('change', async () => {
    hideUnavailableDkim.disabled = true;
    try {
      await browser.storage.local.set({hideUnavailableDkim:hideUnavailableDkim.checked});
      reportStatus(gmText("Saved."));
    } catch (_) {
      hideUnavailableDkim.checked = !hideUnavailableDkim.checked;
      reportStatus(gmText("Unable to save. Please try again."));
    } finally {
      hideUnavailableDkim.disabled = false;
    }
  });
}

const compactConversations=document.getElementById('compact-conversations');
compactConversations.disabled=true;
browser.storage.local.get({compactConversations:true}).then(settings=>{
  compactConversations.checked=settings.compactConversations!==false;compactConversations.disabled=false;
}).catch(()=>reportStatus(gmText("Unable to load settings.")));
compactConversations.addEventListener('change',async()=>{
  compactConversations.disabled=true;
  try{await browser.storage.local.set({compactConversations:compactConversations.checked});reportStatus('Saved. Applies when opening a conversation.');}
  catch(_){compactConversations.checked=!compactConversations.checked;reportStatus('Unable to save. Please try again.');}
  finally{compactConversations.disabled=false;}
});

const interfaceLanguage = document.getElementById('interface-language');
interfaceLanguage.disabled = true;
let savedLanguage = 'auto';
browser.storage.local.get({interfaceLanguage:'auto'}).then(settings => {
  savedLanguage = ['en','it'].includes(settings.interfaceLanguage) ? settings.interfaceLanguage : 'auto';
  interfaceLanguage.value = savedLanguage;
  interfaceLanguage.disabled = false;
}).catch(() => reportStatus(gmText('Unable to load settings.')));
interfaceLanguage.addEventListener('change', async () => {
  interfaceLanguage.disabled = true;
  try {
    const value = ['en','it'].includes(interfaceLanguage.value) ? interfaceLanguage.value : 'auto';
    await browser.storage.local.set({interfaceLanguage:value});
    savedLanguage = value;
    ThunderGI18n.setPreference(value);
    gmLocalizeDocument(document);
    reportStatus(gmText('Saved. Thunder-G’s language has been updated.'));
  } catch (_) {
    interfaceLanguage.value = savedLanguage;
    reportStatus(gmText('Unable to save. Please try again.'));
  } finally { interfaceLanguage.disabled = false; }
});


// A single storage write lets the existing onChanged handler apply the preset.
// Leave language, remote-logo consent and Gmail import state untouched.
const THUNDER_G_RECOMMENDED_SETTINGS = Object.freeze({
  showColumnHeaders:false, messagesPerPage:50, hideTodayPane:true,
  threadGuides:true, searchResultsAsList:true, independentReader:true,
  inlineReplyEnabled:true, inlineNewMessageEnabled:true,
  composeAutosave:true, composeAutosaveMode:'auto', composeAutosaveMinutes:1
});
const recommendedButton=document.getElementById('apply-recommended');
const recommendedStatus=document.getElementById('recommended-status');
browser.storage.local.get(THUNDER_G_RECOMMENDED_SETTINGS).then(()=>{
  recommendedButton.disabled=false;
}).catch(()=>{recommendedStatus.textContent=gmText('Unable to load settings.');recommendedStatus.dataset.kind='error';});
recommendedButton.addEventListener('click',async()=>{
  const controls=[checkbox,autosave,autosaveTiming,pageSize,independentReader,bimi,inlineReply,inlineNewMessage,threadGuides,columnHeaders,searchResultsAsList,interfaceLanguage];
  const disabled=controls.map(control=>control.disabled);
  recommendedButton.disabled=true;for(const control of controls)control.disabled=true;
  recommendedButton.textContent=gmText('Applying…');recommendedStatus.textContent='';
  let applied=false;
  try{
    await browser.storage.local.set({...THUNDER_G_RECOMMENDED_SETTINGS});
    await browser.inlineLabels?.setNameOnlyAddressDisplay?.();
    await refreshAddressDisplayFormat?.();
    const switches={hideTodayPane:checkbox,composeAutosave:autosave,independentReader,inlineReplyEnabled:inlineReply,
      inlineNewMessageEnabled:inlineNewMessage,threadGuides,showColumnHeaders:columnHeaders,searchResultsAsList};
    for(const [name,control] of Object.entries(switches))control.checked=THUNDER_G_RECOMMENDED_SETTINGS[name];
    savedPageSize=THUNDER_G_RECOMMENDED_SETTINGS.messagesPerPage;pageSize.value=String(savedPageSize);
    savedAutosave={composeAutosave:true,composeAutosaveMode:'auto',composeAutosaveMinutes:1};showAutosave(savedAutosave);
    applied=true;recommendedStatus.dataset.kind='success';
    recommendedStatus.textContent=gmText('Recommended settings applied. Open a conversation to try them.');
  }catch(_){
    recommendedStatus.dataset.kind='error';recommendedStatus.textContent=gmText('Unable to save. Please try again.');
  }finally{
    controls.forEach((control,index)=>control.disabled=disabled[index]);
    if(applied)autosaveTiming.disabled=false;
    recommendedButton.disabled=false;recommendedButton.textContent=gmText('Apply recommended');
  }
});

const gmailShortcuts=document.getElementById('gmail-shortcuts');
gmailShortcuts.disabled=true;
browser.storage.local.get({gmailShortcuts:false}).then(settings=>{gmailShortcuts.checked=settings.gmailShortcuts===true;gmailShortcuts.disabled=false;}).catch(()=>reportStatus(gmText('Unable to load settings.')));
gmailShortcuts.addEventListener('change',async()=>{
 gmailShortcuts.disabled=true;
 try{await browser.storage.local.set({gmailShortcuts:gmailShortcuts.checked});reportStatus(gmText('Saved.'));}
 catch(_){gmailShortcuts.checked=!gmailShortcuts.checked;reportStatus(gmText('Unable to save. Please try again.'));}
 finally{gmailShortcuts.disabled=false;}
});

const mouseNavigationHistory=document.getElementById('mouse-navigation-history');
mouseNavigationHistory.disabled=true;
browser.storage.local.get({mouseNavigationHistory:false}).then(settings=>{mouseNavigationHistory.checked=settings.mouseNavigationHistory===true;mouseNavigationHistory.disabled=false;}).catch(()=>reportStatus(gmText('Unable to load settings.')));
mouseNavigationHistory.addEventListener('change',async()=>{
 mouseNavigationHistory.disabled=true;
 try{await browser.storage.local.set({mouseNavigationHistory:mouseNavigationHistory.checked});reportStatus(gmText('Saved.'));}
 catch(_){mouseNavigationHistory.checked=!mouseNavigationHistory.checked;reportStatus(gmText('Unable to save. Please try again.'));}
 finally{mouseNavigationHistory.disabled=false;}
});

const googleFonts = document.getElementById('google-fonts');
function renderGoogleFonts(enabled) {
  googleFonts.checked = enabled;
  document.documentElement.toggleAttribute('data-gm-google-fonts', enabled);
}
browser.storage.local.get({googleFontsEnabled:false}).then(settings => {
  renderGoogleFonts(settings.googleFontsEnabled === true);
  googleFonts.disabled = false;
}).catch(() => reportStatus(gmText("Unable to load settings.")));
googleFonts.addEventListener('change', async () => {
  const enabled = googleFonts.checked;
  googleFonts.disabled = true;
  try {
    await browser.storage.local.set({googleFontsEnabled:enabled});
    renderGoogleFonts(enabled);
    reportStatus(gmText("Saved."));
  } catch (_) {
    renderGoogleFonts(!enabled);
    reportStatus(gmText("Unable to save. Please try again."));
  } finally {
    googleFonts.disabled = false;
  }
});
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.googleFontsEnabled) renderGoogleFonts(changes.googleFontsEnabled.newValue === true);
});

const dockIconSwitch=document.getElementById('dock-icon');
const dockIconMode=document.getElementById('dock-icon-mode'),dockIconLight=document.getElementById('dock-icon-light'),dockIconDark=document.getElementById('dock-icon-dark');
let savedDockIcon={enabled:false,preferences:{mode:'auto',light:'light',dark:'dark'}};
function renderDockIcon(){
  dockIconSwitch.checked=savedDockIcon.enabled;
  for(const key of ['mode','light','dark'])for(const radio of document.querySelectorAll(`input[name="dock-icon-${key}"]`))radio.checked=radio.value===savedDockIcon.preferences[key];
  document.getElementById('dock-icon-customization').hidden=!savedDockIcon.enabled;
  document.getElementById('dock-icon-themes').hidden=savedDockIcon.preferences.mode!=='auto';
}
Promise.all([browser.runtime.getPlatformInfo(),browser.storage.local.get({dockIconEnabled:false,dockIconPreferences:{}})]).then(([platform,settings])=>{
  if(platform.os!=='mac')return;
  document.getElementById('dock-icon-setting').hidden=false;
  const preferences=settings.dockIconPreferences||{},valid=value=>['light','dark'].includes(value);
  savedDockIcon={enabled:settings.dockIconEnabled===true,preferences:{mode:valid(preferences.mode)?preferences.mode:'auto',light:valid(preferences.light)?preferences.light:'light',dark:valid(preferences.dark)?preferences.dark:'dark'}};
  renderDockIcon();
}).catch(()=>reportStatus(gmText('Unable to load settings.')));
async function saveDockIcon(next){
  const controls=[dockIconSwitch,dockIconMode,dockIconLight,dockIconDark];controls.forEach(input=>input.disabled=true);
  try{await browser.inlineLabels.setDockIcon(next.enabled,next.preferences);await browser.storage.local.set({dockIconEnabled:next.enabled,dockIconPreferences:next.preferences});savedDockIcon=next;reportStatus(gmText('Saved.'));}
  catch(_){await browser.inlineLabels.setDockIcon(savedDockIcon.enabled,savedDockIcon.preferences).catch(()=>{});reportStatus(gmText('Unable to save. Please try again.'));}
  finally{renderDockIcon();controls.forEach(input=>input.disabled=false);}
}
dockIconSwitch.addEventListener('change',()=>saveDockIcon({...savedDockIcon,enabled:dockIconSwitch.checked}));
for(const key of ['mode','light','dark'])document.getElementById(`dock-icon-${key}`).addEventListener('change',event=>{
  if(event.target.name!==`dock-icon-${key}`||!event.target.checked)return;
  saveDockIcon({...savedDockIcon,preferences:{...savedDockIcon.preferences,[key]:event.target.value}});
});

const searchNewestFirst=document.getElementById('search-newest-first');
searchNewestFirst.disabled=true;
let savedSearchNewestFirst=true;
browser.storage.local.get({searchNewestFirst:true}).then(settings=>{
 savedSearchNewestFirst=settings.searchNewestFirst!==false;
 searchNewestFirst.checked=savedSearchNewestFirst;searchNewestFirst.disabled=false;
}).catch(()=>reportStatus(gmText('Unable to load settings.')));
searchNewestFirst.addEventListener('change',async()=>{
 searchNewestFirst.disabled=true;
 try{await browser.storage.local.set({searchNewestFirst:searchNewestFirst.checked});savedSearchNewestFirst=searchNewestFirst.checked;reportStatus(gmText('Saved. Applies to new searches.'));}
 catch(_){searchNewestFirst.checked=savedSearchNewestFirst;reportStatus(gmText('Unable to save. Please try again.'));}
 finally{searchNewestFirst.disabled=false;}
});

const conversationCacheInput=document.getElementById('conversation-cache-size');
let savedConversationCacheSize=200;
conversationCacheInput.disabled=true;
browser.storage.local.get({conversationCacheSize:200}).then(settings=>{
 const value=settings.conversationCacheSize;
 savedConversationCacheSize=Number.isInteger(value) && value>=0 && value<=1000?value:200;
 conversationCacheInput.value=String(savedConversationCacheSize);conversationCacheInput.disabled=false;
}).catch(()=>reportStatus(gmText('Unable to load settings.')));
conversationCacheInput.addEventListener('change',async()=>{
 const value=Number(conversationCacheInput.value);
 if(conversationCacheInput.value.trim()==='' || !Number.isInteger(value) || value<0 || value>1000){conversationCacheInput.reportValidity();conversationCacheInput.value=String(savedConversationCacheSize);return;}
 conversationCacheInput.disabled=true;
 try{await browser.storage.local.set({conversationCacheSize:value});savedConversationCacheSize=value;reportStatus(gmText('Saved.'));}
 catch(_){conversationCacheInput.value=String(savedConversationCacheSize);reportStatus(gmText('Unable to save. Please try again.'));}
 finally{conversationCacheInput.disabled=false;}
});

const conversationCacheStatus=document.getElementById('conversation-cache-status');
const clearConversationCacheButton=document.getElementById('clear-conversation-cache');
let cacheStatsTimer=null,cacheStatsClosed=false,cacheStatsBusy=false;
const diagnosticSwitch=document.getElementById('conversation-diagnostics');
const diagnosticOutput=document.getElementById('conversation-metrics');
diagnosticSwitch?.addEventListener('change',async()=>{
 diagnosticSwitch.disabled=true;
 try{
   await browser.inlineLabels.setConversationDiagnostics(diagnosticSwitch.checked);
   showConversationCacheStats(await browser.inlineLabels.getConversationCacheStats());
 }catch(_){diagnosticSwitch.checked=!diagnosticSwitch.checked;reportStatus(gmText('Unable to save. Please try again.'));}
 finally{diagnosticSwitch.disabled=false;}
});
const replyDisk=document.getElementById('reply-disk');
const replyDiskStatus=document.getElementById('reply-disk-status');
let savingReplyDisk=false;
replyDisk?.addEventListener('change',async()=>{
 savingReplyDisk=true;replyDisk.disabled=true;
 try{
   await browser.inlineLabels.setPersistentReplies(replyDisk.checked);
   reportStatus(gmText('Saved.'));
 }catch(_){reportStatus(gmText('Unable to save. Please try again.'));}
 finally{
   savingReplyDisk=false;replyDisk.disabled=false;
   browser.inlineLabels.getConversationCacheStats().then(showConversationCacheStats).catch(()=>{});
 }
});
function showConversationCacheStats(stats){
 if(replyDisk && replyDiskStatus && !savingReplyDisk){
   replyDisk.disabled=false;
   replyDisk.checked=!!stats.persistent;
   replyDiskStatus.hidden=!stats.storageError && !(stats.persistent && stats.diagnostics);
   replyDiskStatus.textContent=stats.storageError?gmText('The saved index is unavailable. Using live folder data.'):
     gmText('Reused $1 saved index entries this session.',stats.reused);
 }
 if(diagnosticSwitch && diagnosticOutput){
   diagnosticSwitch.disabled=false;
   diagnosticSwitch.checked=!!stats.diagnostics;
   diagnosticOutput.hidden=!stats.diagnostics;
   const total=stats.hits+stats.misses;
   diagnosticOutput.textContent=stats.diagnostics ? gmText("Cache hits $1 of $2 ($3%). Folder indexes $4. Last initial render $5 ms. Conversation resolved in $6 ms.",
     stats.hits,total,Math.round(100*stats.hits/(total||1)),stats.indexedFolders,stats.initialMs,stats.completeMs) : '';
 }
 conversationCacheStatus.textContent=gmText('$1 cached conversations; $2 lookups in progress.',String(stats.cached),String(stats.pending));
}
async function refreshConversationCacheStats(){
 if(cacheStatsClosed || cacheStatsBusy || !browser.inlineLabels?.getConversationCacheStats)return;
 cacheStatsBusy=true;
 try{if(!document.hidden){const stats=await browser.inlineLabels.getConversationCacheStats();if(!cacheStatsClosed){showConversationCacheStats(stats);clearConversationCacheButton.disabled=false;}}}
 catch(_){if(!cacheStatsClosed)conversationCacheStatus.textContent=gmText('Unable to load cache statistics.');}
 finally{cacheStatsBusy=false;if(!cacheStatsClosed)cacheStatsTimer=setTimeout(refreshConversationCacheStats,2000);}
}
clearConversationCacheButton.addEventListener('click',async()=>{
 clearConversationCacheButton.disabled=true;
 try{const stats=await browser.inlineLabels.clearConversationCache();if(!cacheStatsClosed){showConversationCacheStats(stats);reportStatus(gmText('Conversation cache cleared.'));}}
 catch(_){reportStatus(gmText('Unable to clear the conversation cache.'));}
 finally{clearConversationCacheButton.disabled=false;}
});
refreshConversationCacheStats();

const emailMarkupInput = document.getElementById('email-markup');
if (emailMarkupInput) {
  browser.storage.local.get({emailMarkupEnabled:false}).then(settings => {
    emailMarkupInput.checked = settings.emailMarkupEnabled === true;
    emailMarkupInput.disabled = false;
  }).catch(() => reportStatus(gmText('Unable to load settings.')));
  emailMarkupInput.addEventListener('change', async () => {
    emailMarkupInput.disabled = true;
    const enabled = emailMarkupInput.checked;
    try {
      await browser.storage.local.set({emailMarkupEnabled:enabled});
      reportStatus(gmText('Saved.'));
    } catch (_) {
      emailMarkupInput.checked = !enabled;
      reportStatus(gmText('Unable to save. Please try again.'));
    } finally {
      emailMarkupInput.disabled = false;
    }
  });
}

const conversationPreparationInput=document.getElementById('conversation-preparation');
let savedConversationPreparation=false;
conversationPreparationInput.disabled=true;
browser.storage.local.get({conversationPreparation:false}).then(settings=>{
 savedConversationPreparation=settings.conversationPreparation===true;
 conversationPreparationInput.checked=savedConversationPreparation;conversationPreparationInput.disabled=false;
}).catch(()=>reportStatus(gmText('Unable to load settings.')));
conversationPreparationInput.addEventListener('change',async()=>{
 conversationPreparationInput.disabled=true;
 try{await browser.storage.local.set({conversationPreparation:conversationPreparationInput.checked});savedConversationPreparation=conversationPreparationInput.checked;reportStatus(gmText('Saved.'));}
 catch(_){conversationPreparationInput.checked=savedConversationPreparation;reportStatus(gmText('Unable to save. Please try again.'));}
 finally{conversationPreparationInput.disabled=false;}
});

const openAddressDisplayButton = document.getElementById('open-address-display-settings');
const addressDisplayCurrent = document.getElementById('address-display-current');
const addressDisplayStatus = document.getElementById('address-display-status');
const ADDRESS_DISPLAY_LABELS = ['Full name and email address', 'Email only', 'Name only'];
function showAddressDisplayFormat(format) {
  if (!addressDisplayCurrent) return;
  const label = ADDRESS_DISPLAY_LABELS[format];
  addressDisplayCurrent.textContent = '';
  if (!label) return;
  if (typeof addressDisplayCurrent.append === 'function' && typeof document.createElement === 'function') {
    const strong = document.createElement('strong');
    strong.textContent = label;
    addressDisplayCurrent.append('Current Thunderbird setting: ', strong);
  } else {
    addressDisplayCurrent.textContent = `Current Thunderbird setting: ${label}`;
  }
}
async function refreshAddressDisplayFormat() {
  if (!browser.inlineLabels?.getAddressDisplayFormat) return;
  try { showAddressDisplayFormat(await browser.inlineLabels.getAddressDisplayFormat()); }
  catch (_) {}
}
refreshAddressDisplayFormat();
browser.inlineLabels?.onAddressDisplayFormatChanged?.addListener?.(showAddressDisplayFormat);
window.addEventListener('focus', refreshAddressDisplayFormat);
document.addEventListener?.('visibilitychange', () => { if (!document.hidden) refreshAddressDisplayFormat(); });
openAddressDisplayButton?.addEventListener('click', async () => {
  openAddressDisplayButton.disabled = true;
  if (addressDisplayStatus) addressDisplayStatus.textContent = '';
  try {
    await browser.inlineLabels.openAddressDisplaySettings();
  } catch (error) {
    if (addressDisplayStatus) addressDisplayStatus.textContent = error?.message || gmText('Unable to open Thunderbird Settings.');
  } finally {
    openAddressDisplayButton.disabled = false;
  }
});
