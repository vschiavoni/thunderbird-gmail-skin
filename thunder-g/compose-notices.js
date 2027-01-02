// Like Gmail, warn that a reply to all reveals a hidden copy (Bcc) recipient.
// It uses the composer's own notification bar, shown between text and buttons.
// The bar slides away by animating its margin, so never force that.
const COMPOSE_NOTICES_CSS=`
  #compose-notification-bottom{order:2!important;flex:none!important}
  notification-message[value="gm-hidden-recipient"]{margin:0;border-radius:0;overflow:hidden;font-size:14px;background:light-dark(#fff0ab,#4d3d00);--message-bar-background-color:light-dark(#fff0ab,#4d3d00);--message-bar-text-color:light-dark(#623301,#ffe08a);--message-bar-icon-url:var(--icon-info)}
  @media (prefers-contrast){notification-message[value="gm-hidden-recipient"]{background:none;--message-bar-background-color:Canvas;--message-bar-text-color:CanvasText}}
`;
// Other people see that a reply to all comes from someone they did not know had
// the message. Our own messages and replies that reach only the sender are fine.
function wasHiddenRecipient(header,identities,parser){
  const emails=value=>Array.from(parser.parseDecodedHeader(value || ''),item=>personalMailbox(item.email)).filter(email=>email.includes('@'));
  const mine=new Set(Array.from(identities,identity=>personalMailbox(identity.email)).filter(Boolean));
  const from=emails(header.mime2DecodedAuthor || header.author),visible=[...emails(header.mime2DecodedRecipients || header.recipients),...emails(header.ccList)];
  return mine.size>0 && ![...from,...visible].some(email=>mine.has(email)) && visible.some(email=>!from.includes(email));
}
// "envelope" reads the headers of the message that Thunderbird does not index.
function installHiddenRecipientNotice(native,{header,identities,parser,envelope}){
  const id='gm-hidden-recipient',box=native.gComposeNotification;
  let wanted=false,dismissed=false,closed=false,relevant=null,adding=false;
  const current=()=>box?.getNotificationWithValue(id);
  async function isRelevant(){
    if(!header || !wasHiddenRecipient(header,identities,parser))return false;
    // Members of a mailing list are never among its visible recipients.
    try{return !(await envelope?.(header))?.mailingList;}catch(_){return true;}
  }
  async function update(command){
    wanted=command==='cmd_replyall';
    if(!wanted){const shown=current();if(shown)box.removeNotification(shown,true);return;}
    if(!box || dismissed || !await (relevant??=isRelevant()))return;
    if(closed || !wanted || dismissed || adding || current())return;
    adding=true;
    try{
      await box.appendNotification(id,{label:gmText("You weren't among the visible recipients. Replying to all lets everyone know that you received this message."),
        priority:box.PRIORITY_WARNING_LOW,eventCallback:event=>{if(event==='dismissed')dismissed=true;}});
    }finally{adding=false;}
    // The command may have changed while the bar was being created.
    if(!closed && !wanted)update(null);
  }
  return {update,close(){closed=true;}};
}
