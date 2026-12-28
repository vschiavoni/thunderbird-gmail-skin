// When a message arrived. The date its sender wrote can be hours off. Messages
// without a received time, such as sent ones, use it.
function messageArrival(header) {
  let received=0;
  try{received=header.getUint32Property?.('dateReceived') || 0;}catch(_){}
  return received || (header.dateInSeconds ?? (header.date || 0)/1000000);
}
// Gmail lists a conversation by arrival, but never puts a reply before the
// message it answers. Copies of one message are all kept, next to each other
// in time.
function gmailMessageOrder(messages) {
  const normalize=value=>String(value || '').trim().replace(/^<|>$/g,'');
  const items=Array.from(messages || []).filter(Boolean).map(header=>({header,id:normalize(header.messageId),date:messageArrival(header)}))
    .sort((a,b)=>a.date-b.date);
  if(items.length<2)return items.map(item=>item.header);
  const known=new Set(items.map(item=>item.id).filter(Boolean)),placed=new Set(),waiting=new Map(),done=new Set(),result=[];
  function parent(item){
    try{
      for(let i=(item.header.numReferences || 0)-1;i>=0;i--){
        const id=normalize(item.header.getStringReference(i));
        if(id && id!==item.id && known.has(id))return id;
      }
    }catch(_){/* A header can disappear while the list is refreshed. */}
    return '';
  }
  function place(first){
    const pending=[first];
    while(pending.length){
      const item=pending.pop();
      if(done.has(item))continue;
      done.add(item);result.push(item.header);
      if(!item.id || placed.has(item.id))continue;
      placed.add(item.id);
      const replies=waiting.get(item.id);waiting.delete(item.id);
      if(replies)pending.push(...replies.reverse());
    }
  }
  for(const item of items){
    const id=parent(item);
    if(!id || placed.has(id))place(item);
    else if(waiting.has(id))waiting.get(id).push(item);
    else waiting.set(id,[item]);
  }
  // References that go round in circles.
  for(const item of items)place(item);
  return result;
}
