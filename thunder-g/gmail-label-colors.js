const GMAIL_LABEL_COLORS_PREF='extensions.thunderg.gmailLabelColors';
// Colors of the labels that no tag stands for, chosen here ("own").
function gmailLabelColors(prefs=globalThis.Services?.prefs){
  try{const value=JSON.parse(prefs.getStringPref(GMAIL_LABEL_COLORS_PREF,'{}'));return value && typeof value==='object' && !Array.isArray(value)?value:{};}catch(_){return {};}
}
// Asked for every row drawn, so the list is parsed only when it changes.
var gmailLabelColorCache={text:'',colors:{}};
function gmailLabelColor(key,prefs=globalThis.Services?.prefs){
  let text='{}';try{text=prefs.getStringPref(GMAIL_LABEL_COLORS_PREF,'{}');}catch(_){}
  if(gmailLabelColorCache.text!==text)gmailLabelColorCache={text,colors:gmailLabelColors(prefs)};
  return normalizeLabelHex(gmailLabelColorCache.colors[key]?.color || '');
}
function setGmailLabelColor(key,color,own=true,prefs=globalThis.Services?.prefs){
  const colors=gmailLabelColors(prefs);
  if(color)colors[key]={color:color.toLowerCase(),own};else delete colors[key];
  prefs.setStringPref(GMAIL_LABEL_COLORS_PREF,JSON.stringify(colors));
}
