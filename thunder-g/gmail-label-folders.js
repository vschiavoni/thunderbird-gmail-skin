// Gmail sends its labels as folders too, but only those with "Show in IMAP".
// They are already under Labels, so the account list can leave them out.
function installGmailLabelFolders(win,shown){
  const doc=win.document,tree=doc.getElementById('folderTree');
  if(!tree || !win.MutationObserver)return {refresh(){},close(){}};
  let hidden=new Set(),timer=null,closed=false;
  function mark(row,hide){
    row.classList.toggle('gm-label-folder-hidden',hide);
    // Thunderbird's keyboard navigation skips unselectable rows.
    row.classList.toggle('unselectable',hide);
  }
  function apply(){
    timer=null;if(closed)return;
    // Without the Labels list, the folders are the only way to these messages.
    const hide=!shown() && thunderGUnifiedLabels && win.folderPane?.activeModes?.includes('tags'),uris=hide?thunderGUnifiedLabels.folderURIs():new Set(),next=new Set();
    if(uris.size)for(const mode of tree.querySelectorAll('[data-mode]')){
      // Favorites are the user's own choice.
      if(['tags','favorite'].includes(mode.dataset.mode))continue;
      // Rows are nested: a parent goes only when nothing below it stays.
      for(const row of [...mode.querySelectorAll('li')].reverse())
        if(uris.has(row.uri) && row!==tree.selectedRow && [...row.querySelectorAll('li')].every(child=>next.has(child)))next.add(row);
    }
    for(const row of hidden)if(!next.has(row))mark(row,false);
    for(const row of next)if(!hidden.has(row))mark(row,true);
    hidden=next;
  }
  // Menus, history and links can open a hidden folder. Thunderbird would select
  // another row instead of one it skips, so show the row first. It stays while open.
  const select=tree.updateSelection;
  function updateSelection(row,event){
    for(let item=row;item;item=item.parentElement?.closest('li'))if(hidden.delete(item))mark(item,false);
    refresh();
    return select.call(tree,row,event);
  }
  if(select)tree.updateSelection=updateSelection;
  function refresh(){if(!closed && timer===null)timer=win.setTimeout(apply,0);}
  const observer=new win.MutationObserver(refresh);observer.observe(tree,{childList:true,subtree:true});
  tree.addEventListener('select',refresh);win.addEventListener('gm-labels-written',refresh);
  apply();
  return {refresh,close(){
    closed=true;if(timer!==null)win.clearTimeout(timer);observer.disconnect();
    tree.removeEventListener('select',refresh);win.removeEventListener('gm-labels-written',refresh);
    if(tree.updateSelection===updateSelection)delete tree.updateSelection;
    for(const row of hidden)mark(row,false);
    hidden.clear();
  }};
}
