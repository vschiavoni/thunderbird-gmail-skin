const normalizeConversationCacheSize=value=>Number.isInteger(value) && value>=0 && value<=1000?value:200;
browser.inlineLabels.onOpenSettings?.addListener(()=>browser.runtime.openOptionsPage().catch(console.error));
// The provider authenticates our extension ID; no sender or result is synthesized.
browser.inlineLabels.onDkimRequest.addListener(async(request,messageId,domain,baseDomain,details,popupContext)=>{
  let result;
  try {result=await browser.runtime.sendMessage('dkim_verifier@pl',domain?{module:'ThunderG',method:'bimi',domain,baseDomain}:{module:'ThunderG',method:popupContext?'release':details?'details':'verify',messageId,contextId:popupContext});if(!(domain?result && 'logo' in result:popupContext?result?.released:details?Number.isInteger(result?.contextId):result?.dkim))throw new Error('DKIM bridge unavailable');}
  catch(_){result={error:'DKIM Verifier integration unavailable'};}
  await browser.inlineLabels.resolveDkim(request,JSON.stringify(result));
});
async function startThunderG() {
  await ThunderGI18n.ready;
  await browser.inlineLabels.setLanguage?.(ThunderGI18n.language);
  // Optional settings must never prevent the companion from starting.
  let emailMarkupEnabled=false;
  let previewTrimming=null,inPlaceSearch=false,searchNewestFirst=true,conversationCacheSize=200,conversationPreparation=false;
  let coloredStars=null,dockIconEnabled=false,dockIconPreferences={};
  let googleFontsEnabled = false;
  let defaultReplyBehavior='reply',gmailShortcuts=false, mouseNavigationHistory=false, compactConversations=true, searchResultsAsList=true, showColumnHeaders = false, unreadRowContrast = false, inboxDensity = 'native', threadGuides = true, threadExpandArrows=false, personalIndicators=false, gmailLabelIcons=false, unifiedLabels=false, gmailLabelFolders=false, inboxLabel=true, gmailFolderIcons=true, gmailContextMenu=true, showNewMessageSymbol=false, independentReader = false, hideTodayPane = false, messagesPerPage = 0, composeAutosave = true, composeAutosaveMinutes = 1, composeAutosaveMode = 'auto', bimiEnabled = false, hideUnavailableDkim = true, relativeHeaderDates = true, inlineReplyEnabled = false, gmailInlineReplyHeader = true, inlineNewMessageEnabled = false;
  try {
    const settings = await browser.storage.local.get({googleFontsEnabled:false,defaultReplyBehavior:'reply',inPlaceSearch:false,searchNewestFirst:true,conversationCacheSize:200,conversationPreparation:false,emailMarkupEnabled:false,previewTrimming:null,dockIconPreferences:{},dockIconEnabled:false,coloredStars:null,gmailShortcuts:false,mouseNavigationHistory:false,compactConversations:true,searchResultsAsList:true,showColumnHeaders:false,unreadRowContrast:false,inboxDensity:'native',threadGuides:true,threadExpandArrows:false,personalIndicators:false,gmailLabelIcons:false,unifiedLabels:false,gmailLabelFolders:false,inboxLabel:true,gmailFolderIcons:true,gmailContextMenu:true,showNewMessageSymbol:false,independentReader:false,hideTodayPane:false,messagesPerPage:0,composeAutosave:true,composeAutosaveMinutes:1,composeAutosaveMode:'auto',bimiEnabled:false,hideUnavailableDkim:true,relativeHeaderDates:true,inlineReplyEnabled:false,gmailInlineReplyHeader:true,inlineNewMessageEnabled:false});
    searchResultsAsList=settings.searchResultsAsList!==false;
    inPlaceSearch=settings.inPlaceSearch===true;
    searchNewestFirst=settings.searchNewestFirst!==false;
    conversationCacheSize=normalizeConversationCacheSize(settings.conversationCacheSize);
    emailMarkupEnabled=settings.emailMarkupEnabled===true;
    conversationPreparation=settings.conversationPreparation===true;
    coloredStars=settings.coloredStars;
    previewTrimming=settings.previewTrimming;
    dockIconEnabled=settings.dockIconEnabled===true;
    dockIconPreferences=settings.dockIconPreferences;
    threadExpandArrows=settings.threadExpandArrows===true;
    personalIndicators=settings.personalIndicators===true;
    gmailLabelIcons=settings.gmailLabelIcons===true;
    unifiedLabels=settings.unifiedLabels===true;
    gmailLabelFolders=settings.gmailLabelFolders===true;
    inboxLabel=settings.inboxLabel!==false;
    gmailFolderIcons=settings.gmailFolderIcons!==false;
    gmailContextMenu=settings.gmailContextMenu!==false;
    showNewMessageSymbol=settings.showNewMessageSymbol===true;
    showColumnHeaders = settings.showColumnHeaders === true;
    unreadRowContrast = settings.unreadRowContrast === true;
    inboxDensity = ['compact','comfortable'].includes(settings.inboxDensity) ? settings.inboxDensity : 'native';
    googleFontsEnabled = settings.googleFontsEnabled === true;
    threadGuides = settings.threadGuides !== false;
    bimiEnabled = settings.bimiEnabled === true;
    relativeHeaderDates = settings.relativeHeaderDates !== false;
    hideUnavailableDkim = settings.hideUnavailableDkim !== false;
    gmailShortcuts=settings.gmailShortcuts===true;
    mouseNavigationHistory=settings.mouseNavigationHistory===true;
    defaultReplyBehavior=settings.defaultReplyBehavior==='reply-all'?'reply-all':'reply';
    inlineReplyEnabled = settings.inlineReplyEnabled === true;
    gmailInlineReplyHeader = settings.gmailInlineReplyHeader !== false;
    inlineNewMessageEnabled = settings.inlineNewMessageEnabled === true;
    hideTodayPane = settings.hideTodayPane === true;
    independentReader = settings.independentReader === true;
    compactConversations = settings.compactConversations !== false;
    messagesPerPage = settings.messagesPerPage;
    composeAutosave = settings.composeAutosave !== false;
    composeAutosaveMinutes = settings.composeAutosaveMinutes;
    composeAutosaveMode=settings.composeAutosaveMode==='fixed'?'fixed':'auto';
  } catch (error) { console.warn('Thunder-G: using default settings.',error); }
  await browser.inlineLabels.setInPlaceSearch?.(inPlaceSearch);
  await browser.inlineLabels.setSearchNewestFirst?.(searchNewestFirst);
  await browser.inlineLabels.setConversationCacheSize?.(conversationCacheSize);
  await browser.inlineLabels.setEmailMarkupEnabled?.(emailMarkupEnabled);
  await browser.inlineLabels.setConversationPreparation?.(conversationPreparation);
  await browser.inlineLabels.setSearchResultsAsList?.(searchResultsAsList);
  await browser.inlineLabels.setShowColumnHeaders?.(showColumnHeaders);
  await browser.inlineLabels.setInboxDensity?.(inboxDensity);
  await browser.inlineLabels.setPreviewTrimming?.(previewTrimming);
  await browser.inlineLabels.setColoredStars?.(coloredStars);
  try{await browser.inlineLabels.setDockIcon?.(dockIconEnabled,dockIconPreferences);}catch(error){console.error('Thunder-G Dock icon:',error);}
  await browser.inlineLabels.setThreadExpandArrows?.(threadExpandArrows);
  await browser.inlineLabels.setPersonalIndicators?.(personalIndicators);
  await browser.inlineLabels.setGmailLabelIcons?.(gmailLabelIcons);
  await browser.inlineLabels.setUnifiedLabels?.(unifiedLabels);
  await browser.inlineLabels.setGmailLabelFolders?.(gmailLabelFolders);
  await browser.inlineLabels.setInboxLabel?.(inboxLabel);
  await browser.inlineLabels.setGmailFolderIcons?.(gmailFolderIcons);
  await browser.inlineLabels.setGmailContextMenu?.(gmailContextMenu);
  await browser.inlineLabels.setShowNewMessageSymbol?.(showNewMessageSymbol);
  await browser.inlineLabels.setGoogleFontsEnabled?.(googleFontsEnabled);
  await browser.inlineLabels.setThreadGuides?.(threadGuides);
  await browser.inlineLabels.setUnreadRowContrast?.(unreadRowContrast);
  await browser.inlineLabels.setHideTodayPane(hideTodayPane);
  await browser.inlineLabels.setComposeAutosave(composeAutosave,composeAutosaveMinutes || 1,composeAutosaveMode);
  await browser.inlineLabels.setMessagesPerPage(messagesPerPage || 0);
  await browser.inlineLabels.setCompactConversations(compactConversations);
  await browser.inlineLabels.setIndependentReader(independentReader);
  await browser.inlineLabels.setBimiEnabled?.(bimiEnabled);
  await browser.inlineLabels.setRelativeHeaderDates?.(relativeHeaderDates);
  await browser.inlineLabels.setHideUnavailableDkim?.(hideUnavailableDkim);
  await browser.inlineLabels.setDefaultReplyBehavior?.(defaultReplyBehavior);
  await browser.inlineLabels.setInlineReplyEnabled?.(inlineReplyEnabled);
  await browser.inlineLabels.setGmailInlineReplyHeader?.(gmailInlineReplyHeader);
  await browser.inlineLabels.setInlineNewMessageEnabled?.(inlineNewMessageEnabled);
  await browser.inlineLabels.setGmailShortcuts?.(gmailShortcuts);
  await browser.inlineLabels.setMouseNavigationHistory?.(mouseNavigationHistory);
  await browser.inlineLabels.start();
  browser.storage.onChanged.addListener((changes, area) => {
    if(area==='local' && changes.defaultReplyBehavior)browser.inlineLabels.setDefaultReplyBehavior?.(changes.defaultReplyBehavior.newValue==='reply-all'?'reply-all':'reply')?.catch(console.error);
    if(area==='local' && changes.emailMarkupEnabled)browser.inlineLabels.setEmailMarkupEnabled?.(changes.emailMarkupEnabled.newValue===true)?.catch(console.error);
    if(area==='local' && changes.conversationPreparation)browser.inlineLabels.setConversationPreparation?.(changes.conversationPreparation.newValue===true)?.catch(console.error);
    if(area==='local' && changes.conversationCacheSize)browser.inlineLabels.setConversationCacheSize?.(normalizeConversationCacheSize(changes.conversationCacheSize.newValue))?.catch(console.error);
    if(area==='local' && changes.searchNewestFirst)browser.inlineLabels.setSearchNewestFirst?.(changes.searchNewestFirst.newValue!==false)?.catch(console.error);
    if(area==='local' && changes.inPlaceSearch)browser.inlineLabels.setInPlaceSearch?.(changes.inPlaceSearch.newValue===true)?.catch(console.error);
    if(area==='local' && (changes.dockIconEnabled||changes.dockIconPreferences))browser.storage.local.get({dockIconEnabled:false,dockIconPreferences:{}}).then(settings=>browser.inlineLabels.setDockIcon(settings.dockIconEnabled===true,settings.dockIconPreferences)).catch(console.error);
    if(area==='local' && changes.gmailShortcuts)browser.inlineLabels.setGmailShortcuts(changes.gmailShortcuts.newValue===true).catch(console.error);
    if(area==='local' && changes.mouseNavigationHistory)browser.inlineLabels.setMouseNavigationHistory?.(changes.mouseNavigationHistory.newValue===true)?.catch(console.error);
    if(area==='local' && changes.interfaceLanguage){ThunderGI18n.setPreference(changes.interfaceLanguage.newValue);browser.inlineLabels.setLanguage(ThunderGI18n.language).catch(console.error);}
    if(area==='local' && changes.searchResultsAsList)browser.inlineLabels.setSearchResultsAsList(changes.searchResultsAsList.newValue!==false).catch(console.error);
    if(area==='local' && changes.showColumnHeaders)browser.inlineLabels.setShowColumnHeaders(changes.showColumnHeaders.newValue===true).catch(console.error);
    if(area==='local' && changes.inboxDensity)browser.inlineLabels.setInboxDensity?.(['compact','comfortable'].includes(changes.inboxDensity.newValue)?changes.inboxDensity.newValue:'native')?.catch(console.error);
    if(area==='local' && changes.previewTrimming)browser.inlineLabels.setPreviewTrimming?.(changes.previewTrimming.newValue ?? null)?.catch(console.error);
    if(area==='local' && changes.coloredStars)browser.inlineLabels.setColoredStars?.(changes.coloredStars.newValue ?? null)?.catch(console.error);
    if(area==='local' && changes.unifiedLabels)browser.inlineLabels.setUnifiedLabels?.(changes.unifiedLabels.newValue===true)?.catch(console.error);
    if(area==='local' && changes.gmailLabelFolders)browser.inlineLabels.setGmailLabelFolders?.(changes.gmailLabelFolders.newValue===true)?.catch(console.error);
    if(area==='local' && changes.inboxLabel)browser.inlineLabels.setInboxLabel?.(changes.inboxLabel.newValue!==false)?.catch(console.error);
    if(area==='local' && changes.gmailLabelIcons)browser.inlineLabels.setGmailLabelIcons?.(changes.gmailLabelIcons.newValue===true)?.catch(console.error);
    if(area==='local' && changes.gmailFolderIcons)browser.inlineLabels.setGmailFolderIcons?.(changes.gmailFolderIcons.newValue!==false)?.catch(console.error);
    if(area==='local' && changes.gmailContextMenu)browser.inlineLabels.setGmailContextMenu?.(changes.gmailContextMenu.newValue!==false)?.catch(console.error);
    if(area==='local' && changes.showNewMessageSymbol)browser.inlineLabels.setShowNewMessageSymbol?.(changes.showNewMessageSymbol.newValue===true)?.catch(console.error);
    if(area==='local' && changes.personalIndicators)browser.inlineLabels.setPersonalIndicators?.(changes.personalIndicators.newValue===true)?.catch(console.error);
    if(area==='local' && changes.threadExpandArrows)browser.inlineLabels.setThreadExpandArrows?.(changes.threadExpandArrows.newValue===true)?.catch(console.error);
    if(area==='local' && changes.googleFontsEnabled)browser.inlineLabels.setGoogleFontsEnabled(changes.googleFontsEnabled.newValue===true).catch(console.error);
    if(area==='local' && changes.threadGuides)browser.inlineLabels.setThreadGuides(changes.threadGuides.newValue!==false).catch(console.error);
    if(area==='local' && changes.unreadRowContrast)browser.inlineLabels.setUnreadRowContrast?.(changes.unreadRowContrast.newValue===true)?.catch(console.error);
    if (area === 'local' && (changes.composeAutosave || changes.composeAutosaveMinutes || changes.composeAutosaveMode)) {
      if(changes.composeAutosaveMode)composeAutosaveMode=changes.composeAutosaveMode.newValue==='fixed'?'fixed':'auto';
      if (changes.composeAutosave) composeAutosave = changes.composeAutosave.newValue !== false;
      if (changes.composeAutosaveMinutes) composeAutosaveMinutes = changes.composeAutosaveMinutes.newValue || 1;
      browser.inlineLabels.setComposeAutosave(composeAutosave,composeAutosaveMinutes || 1,composeAutosaveMode).catch(console.error);
    }
    if (area === 'local' && changes.messagesPerPage) {
      browser.inlineLabels.setMessagesPerPage(changes.messagesPerPage.newValue || 0).catch(console.error);
    }
    if(area==='local' && changes.compactConversations)browser.inlineLabels.setCompactConversations(changes.compactConversations.newValue!==false).catch(console.error);
    if (area === 'local' && changes.independentReader) {
      browser.inlineLabels.setIndependentReader(changes.independentReader.newValue === true).catch(console.error);
    }
    if(area==='local' && changes.inlineNewMessageEnabled)browser.inlineLabels.setInlineNewMessageEnabled(changes.inlineNewMessageEnabled.newValue===true).catch(console.error);
    if(area==='local' && changes.inlineReplyEnabled)browser.inlineLabels.setInlineReplyEnabled(changes.inlineReplyEnabled.newValue===true).catch(console.error);
    if(area==='local' && changes.gmailInlineReplyHeader)browser.inlineLabels.setGmailInlineReplyHeader?.(changes.gmailInlineReplyHeader.newValue!==false)?.catch(console.error);
    if(area==='local' && changes.bimiEnabled)browser.inlineLabels.setBimiEnabled(changes.bimiEnabled.newValue===true).catch(console.error);
    if(area==='local' && changes.relativeHeaderDates)browser.inlineLabels.setRelativeHeaderDates?.(changes.relativeHeaderDates.newValue!==false)?.catch(console.error);
    if(area==='local' && changes.hideUnavailableDkim)browser.inlineLabels.setHideUnavailableDkim?.(changes.hideUnavailableDkim.newValue!==false)?.catch(console.error);
    if (area === 'local' && changes.hideTodayPane) {
      browser.inlineLabels.setHideTodayPane(changes.hideTodayPane.newValue === true).catch(console.error);
    }
  });
}
startThunderG().catch(console.error);
