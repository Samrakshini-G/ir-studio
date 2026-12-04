// Minimal DOM stand-in so the real Module 4 view code can be executed under Node (no browser or jsdom dependency).
class Node_ { constructor(tag){ this.tag=tag; this.children=[]; this.attrs={}; this.listeners={}; this.className=''; this.textContent_=''; this.hidden=false; this.disabled=false; this.value=''; this.checked=false; this.style={}; this.dataset={}; this.classList={ toggle:()=>{}, add:()=>{}, remove:()=>{} }; }
  set textContent(v){ this.textContent_=String(v); this.children=[]; } get textContent(){ return this.textContent_ + this.children.map(c=>c.textContent??'').join(''); }
  append(...k){ for(const c of k.flat()) if(c!=null) { this.children.push(typeof c==='object'?c:Object.assign(new Node_('#text'),{textContent_:String(c)})); if(this.tag==='select' && c.tag==='option' && this.value==='') this.value=c.attrs.value; } }
  replaceChildren(...k){ this.children=[]; this.append(...k); }
  setAttribute(k,v){ this.attrs[k]=v; if(k==='value') this.value=v; } removeAttribute(k){ delete this.attrs[k]; }
  addEventListener(t,f){ (this.listeners[t] ||= []).push(f); }
  cloneNode(){ return this; } focus(){}
  querySelector(){ return null; }
  set innerHTML(v){} 
  async click(){ for (const f of this.listeners.click||[]) await f({}); }
  find(pred, out=[]){ if(pred(this)) out.push(this); for(const c of this.children) c.find?.(pred,out); return out; }
}
globalThis.document = { createElement:(t)=>new Node_(t), createElementNS:(n,t)=>new Node_(t), getElementById:()=>null };
export { Node_ };
