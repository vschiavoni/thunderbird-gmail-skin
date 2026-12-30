// Labels set as Thunderbird tags before Gmail labels could be changed exist only
// here. Find them, and copy the ones the user picks to Gmail.
// Shared: the settings page has an API object of its own.
var thunderGLabelCopier=null;
function createGmailLabelCopier(service,{tags=MailServices.tags,clock={setTimeout},chunk=500,batch=200,patience=10000}={}){
  let found=new Map(),closed=false;
  const pause=ms=>new Promise(resolve=>clock.setTimeout(resolve,ms));
  async function read(server,definitions){
    // Until its folder has been read, a label can look as if it were missing.
    for(let spent=0;!closed && !service.ready(server) && spent<patience;spent+=100)await pause(100);
    const labels=new Map();let seen=0;
    for(const folder of service.folders(server)){
      let messages;try{messages=folder.messages;}catch(_){continue;/* No local summary yet. */}
      for(const header of messages){
        if(++seen%chunk===0)await pause(0);
        if(closed)return labels;
        const assigned=header.messageId?assignedTags(header,definitions):[];
        if(!assigned.length)continue;
        const present=new Set(service.labelsFor(header).map(label=>unifiedLabelKey(label.path)));
        for(const tag of assigned){
          const key=unifiedLabelKey(tag.tag);if(!key || present.has(key))continue;
          if(!labels.has(key))labels.set(key,{path:tag.tag.replace(/^gmail-labels\//i,''),ids:new Map(),gone:new Set()});
          const {ids,gone}=labels.get(key);
          // Gmail had this label on the message: it was removed there since.
          if(service.had(header,key)){gone.add(header.messageId);ids.delete(header.messageId);}
          else if(!ids.has(header.messageId) && !gone.has(header.messageId))ids.set(header.messageId,folder);
        }
      }
    }
    return labels;
  }
  return {
    // Reads local summaries only; nothing is sent.
    async scan(){
      const next=new Map(),result=[],definitions=tags.getAllTags();
      for(const server of service.servers()){
        const labels=await read(server,definitions);next.set(server.key,{server,labels});
        const rows=[...labels].filter(([,{ids}])=>ids.size).map(([key,{path,ids,gone}])=>({key,name:path,count:ids.size,removed:gone.size,
          isNew:!service.find(server,path)}));
        if(rows.length)result.push({id:server.key,account:server.prettyName,labels:rows.sort((a,b)=>a.name.localeCompare(b.name))});
      }
      found=next;return result;
    },
    // Adds one label to the messages of the last scan. Never removes anything.
    async copy(account,key){
      const {server,labels}=found.get(account) || {},label=labels?.get(key),ids=[...label?.ids || []];let copied=0;
      try{
        for(let at=0;at<ids.length && !closed;at+=batch){
          const part=new Map(ids.slice(at,at+batch));
          await service.writer.change(server,part,label.path,true);copied+=part.size;
        }
        return {copied};
      }catch(error){return {copied,error:error.message};}
    },
    close(){closed=true;found.clear();}
  };
}
