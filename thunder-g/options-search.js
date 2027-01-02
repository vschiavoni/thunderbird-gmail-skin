/* Search only local settings text; no account data or network requests. While
 * there is a search, only the settings that match are shown, below the name of
 * their section and group. */
(()=>{
  const input=document.getElementById('settings-search');
  const sections=[...document.querySelectorAll('main > section')];
  const normalize=value=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase();
  // Singular and plural count as the same word: "etichetta" and "etichette".
  const stem=word=>{
    if(word.length<4)return word;
    const base=word.replace(/([^s])s$/,'$1');
    return gmLocale()==='it'?base.replace(/[aeio]+$/,''):base;
  };
  // Where a word of the search is in a text, as [start, end] pairs.
  function places(text,term){
    const found=[];
    for(let at=text.indexOf(term);at>=0;at=text.indexOf(term,at+term.length))found.push([at,at+term.length]);
    if(!found.length)for(const word of text.matchAll(/[\p{L}\p{N}]+/gu))if(stem(word[0])===stem(term))found.push([word.index,word.index+word[0].length]);
    return found;
  }
  const has=(text,term)=>places(text,term).length>0;
  const opened=new Map();
  let query='',changed=true,led=null;
  const nav=document.querySelector('nav');
  const category=id=>id==='language'?'recommended':id;
  // Settings that make sense only as a whole, and the boxes that hold several.
  const ITEM='.setting-row,fieldset,details:not(.settings-group),#dock-icon-setting,#gmail-sync-off,#gmail-label-copy,#label-backup-section,#gmail-labels';
  const BOX='details.settings-group,#gmail-sync,#gmail-sync-on,#import-export';
  // Pictures, results and lists of the user's own labels are not settings.
  const SKIPPED='[aria-hidden="true"],[role="status"],.gmail-label-list,table,script';
  function* textNodes(node){
    if(node.nodeType===3){yield node;return;}
    if(node.nodeType===1 && !node.matches(SKIPPED))for(const child of node.childNodes)yield* textNodes(child);
  }
  const textOf=nodes=>normalize(nodes.map(node=>[...textNodes(node)].map(text=>text.data).join(' ')).join(' '));
  const show=(node,visible)=>node.classList.toggle('search-hidden',!visible);
  // Settings with the words in their name come before those that only mention them.
  const place=(node,rank)=>{node.style.order=rank?String(rank):'';};
  const nameOf=node=>{const name=node.matches('summary,label')?node:node.querySelector('label,legend,summary,h3,strong');return name?textOf([name]):'';};
  // The settings directly inside a box, each with the notes that follow it.
  function parts(box){
    const heading=[],items=[],boxes=[];let last=null;
    for(const node of box.children){
      if(node.matches(BOX)){boxes.push(node);last=null;}
      else if(node.matches(ITEM))items.push(last=[node]);
      else if(last)last.push(node);
      else heading.push(node);
    }
    return {heading,items,boxes};
  }
  const titleOf=heading=>textOf(heading.flatMap(node=>node.matches('summary')?[node]:[...node.querySelectorAll('h2,h3')]));
  function setOpen(detail,open){
    if(!opened.has(detail))opened.set(detail,detail.open);
    // What the user opens or closes meanwhile stays as it is.
    if(changed && detail.open!==open)detail.open=open;
  }
  const best=results=>results.length?Math.min(...results.map(({rank})=>rank)):0;
  // Returns the settings found, after hiding the others.
  function search(box,terms,context=''){
    if(box.hidden)return [];
    const {heading,items,boxes}=parts(box),title=context+' '+titleOf(heading),found=[];
    for(const nodes of items){
      const text=nodes[0].hidden?'':textOf(nodes);
      // The section can supply some of the words, as in "inbox density".
      const match=terms.some(term=>has(text,term)) && terms.every(term=>has(text,term) || has(title,term));
      for(const node of nodes)show(node,match);
      if(!match)continue;
      const name=nameOf(nodes[0]),rank=terms.some(term=>has(name,term)) && terms.every(term=>has(name,term) || has(title,term))?1:2;
      for(const node of nodes)place(node,rank);
      found.push({nodes,rank});
      if(nodes[0].matches('details'))setOpen(nodes[0],terms.some(term=>has(textOf([...nodes[0].children].slice(1)),term)));
    }
    for(const inner of boxes){const results=search(inner,terms,title);show(inner,results.length>0);place(inner,best(results));found.push(...results);}
    // Nothing inside, but this group itself is what was asked for.
    const own=items.length || boxes.length?titleOf(heading):textOf([box]);
    const inside=found.length>0;
    if(!inside && terms.every(term=>has(own,term))){reset(box);found.push({nodes:[box],rank:terms.every(term=>has(titleOf(heading),term))?1:2});}
    // A group found only by its title stays closed: its settings do not match.
    if(box.matches('details'))setOpen(box,inside);
    return found;
  }
  function reset(section){
    for(const node of section.querySelectorAll('.search-hidden'))show(node,true);
    for(const node of section.querySelectorAll('[style]'))place(node,0);
    for(const detail of section.querySelectorAll('details'))if(opened.has(detail)){detail.open=opened.get(detail);opened.delete(detail);}
  }
  function highlight(found,terms){
    if(typeof Highlight!=='function' || !globalThis.CSS?.highlights)return;
    CSS.highlights.delete('settings-search');
    const ranges=[];
    for(const {nodes} of found)for(const node of nodes)for(const text of textNodes(node)){
      // Accents can take more than one character: remember where each came from.
      let plain='';const from=[];let at=0;
      for(const letter of text.data){for(const _ of normalize(letter)){from.push([at,at+letter.length]);}plain+=normalize(letter);at+=letter.length;}
      for(const term of terms)for(const [start,end] of places(plain,term)){
        const range=document.createRange();range.setStart(text,from[start][0]);range.setEnd(text,from[end-1][1]);ranges.push(range);
      }
    }
    if(ranges.length)CSS.highlights.set('settings-search',new Highlight(...ranges));
  }
  function filter(){
    const target=document.getElementById(location.hash.slice(1));
    if(target?.matches('details') && target!==led){led=target;target.open=true;}
    const active=category(target?.closest('main > section')?.id || 'recommended');
    const terms=normalize(input.value).trim().split(/\s+/).filter(Boolean),all=[];
    changed=query!==terms.join(' ');query=terms.join(' ');
    for(const section of sections){
      // Platform availability is independent of the temporary search filter.
      const unavailable=section.id==='appearance'&&document.getElementById('appearance-nav').hidden;
      if(!terms.length){reset(section);place(section,0);show(section,!unavailable && category(section.id)===active);continue;}
      if(unavailable){show(section,false);continue;}
      const found=search(section,terms);
      show(section,found.length>0);place(section,best(found));all.push(...found);
    }
    document.querySelector('main').classList.toggle('searching',terms.length>0);
    highlight(all,terms);
    for(const link of nav.querySelectorAll('a')){
      if(!terms.length && link.hash===`#${active}`)link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    const none=document.getElementById('settings-no-results'),count=document.getElementById('settings-search-count');
    const text=all.length?gmText("Settings found: $1",all.length):'';
    // The observer below watches these too: change them only when needed.
    if(none.hidden!==(!terms.length || all.length>0))none.hidden=!none.hidden;
    if(count.textContent!==text)count.textContent=text;
  }
  nav.addEventListener('click',event=>{
    if(event.target.closest('a')){input.value='';filter();}
  });
  window.addEventListener('hashchange',filter);
  filter();
  input.addEventListener('input',filter);
  input.addEventListener('keydown',event=>{if(event.key==='Escape'){input.value='';filter();}});
  // Re-evaluate translated text and settings that load or appear later.
  const observer=new MutationObserver(filter);
  observer.observe(document.querySelector('main'),{subtree:true,characterData:true,childList:true,attributes:true,attributeFilter:['hidden']});
  document.getElementById('interface-language').addEventListener('change',()=>queueMicrotask(filter));
})();
