const fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../thunder-g',name),'utf8');

// Just enough of a page to run the scripts of the settings on the real page.
class Text{constructor(data){this.nodeType=3;this.data=data;}}
class Element{
  constructor(tag,attributes,parent){Object.assign(this,{nodeType:1,tag,attributes,parent,childNodes:[],events:{},open:false,value:''});this.classes=new Set((attributes.class || '').split(' '));this.hidden='hidden' in attributes;this.disabled='disabled' in attributes;this.style={get order(){return attributes.style || '';},set order(value){attributes.style=value;}};this.dataset={};
    this.classList={toggle:(name,on)=>on?this.classes.add(name):this.classes.delete(name)};}
  set className(value){this.classes=new Set(value.split(' '));}
  append(...nodes){for(const node of nodes)node.parent=this;this.childNodes.push(...nodes);} replaceChildren(...nodes){this.childNodes=[];this.append(...nodes);}
  click(){return this.events.click?.({target:this});}
  get id(){return this.attributes.id || '';}
  get hash(){return this.attributes.href;}
  get children(){return this.childNodes.filter(node=>node.nodeType===1);}
  get textContent(){return this.childNodes.map(node=>node.data ?? node.textContent).join('');}
  set textContent(value){this.childNodes=value===''?[]:[new Text(value)];}
  matches(list){return list.split(',').some(one=>{
    const steps=one.trim().split(/\s*>\s*/),last=steps.pop();if(steps.length && !this.parent?.matches(steps.join('>')))return false;
    return [...last.matchAll(/:not\((.+?)\)|\[(\w[\w-]*)(?:="(.*?)")?\]|([.#]?)([\w-]+)/g)].every(([,not,name,value,kind,word])=>not?!this.matches(not):name?name in this.attributes && (value===undefined || this.attributes[name]===value):kind==='#'?this.id===word:kind==='.'?this.classes.has(word):this.tag===word);
  });}
  *all(){for(const child of this.children){yield child;yield* child.all();}}
  querySelectorAll(list){return [...this.all()].filter(node=>node.matches(list));}
  querySelector(list){return this.querySelectorAll(list)[0] || null;}
  closest(list){return this.matches(list)?this:this.parent?.closest(list) || null;}
  setAttribute(name,value){this.attributes[name]=value;} removeAttribute(name){delete this.attributes[name];}
  addEventListener(type,run){this.events[type]=run;}
}
function parseSettings(){
  const root=new Element('root',{});let node=root;
  for(const [,close,tag,attributes,self,text] of read('options.html').matchAll(/<(\/?)([a-z][a-z0-9]*)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)|<!/gi)){
    if(text!==undefined)node.childNodes.push(new Text(text));
    else if(close){while(node.tag!==tag)node=node.parent;node=node.parent;}
    else if(tag){const child=new Element(tag,Object.fromEntries([...attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(m=>[m[1],m[2] ?? ''])),node);node.childNodes.push(child);if(!self && !/^(area|base|br|col|hr|img|input|link|meta|source|wbr)$/.test(tag))node=child;}
  }
  return root;
}
const element=tag=>new Element(tag,{});
module.exports={read,element,parseSettings,turn:()=>new Promise(resolve=>setTimeout(resolve,5))};
