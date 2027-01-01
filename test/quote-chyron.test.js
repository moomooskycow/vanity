const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const test = require('node:test');
const source = readFileSync(require.resolve('../quote-chyron.js'),'utf8');
const context = {document:{querySelector:()=>null},window:{}};
runInNewContext(source.slice(0,source.lastIndexOf('mountOpenEye(')),context);
global.window={};
require('../quotes.js');

function makeFixture({reducedMotion=false}={}) {
 let timer=null, visibility=null, motionChange=null;
 const attrs = new Map([['aria-live','off'],['aria-atomic','true']]);
 const text={}, author={};
 const box={
  querySelector:s=>s==='span'?text:author,
  classList:{toggle(){}},
  getAttribute:k=>attrs.get(k)??null,
  setAttribute:(k,v)=>attrs.set(k,String(v)),
 };
 const listeners = { pause:null, face:null }, shelf = {};
 box.parentElement={addEventListener:(ev,cb)=>{shelf[ev]=cb}};
 const pauseBtn = { textContent:'', addEventListener:(ev,cb)=>{if(ev==='click')listeners.pause=cb} };
 const face = {
  addEventListener:(ev,cb)=>{if(ev==='click')listeners.face=cb},
 };
 const doc={hidden:false,addEventListener:(ev,cb)=>{if(ev==='visibilitychange')visibility=cb}};
 const media={matches:reducedMotion,addEventListener:(ev,cb)=>{if(ev==='change')motionChange=cb}};
 Object.assign(context,{
  document:doc,
  matchMedia:()=>media,
  setTimeout:(cb,ms)=>{assert.equal(ms,20000);timer=cb;return 1},
  clearTimeout:()=>{timer=null},
 });
 const root={
  dataset:{},
  querySelector:s=>{
   if(s==='blockquote')return box;
   if(s==='.quote-pause')return pauseBtn;
   if(s==='.face')return face;
   return null;
  },
 };
 return {
  root, box, text, author, attrs, pauseBtn, shelf,
  doc, media, listeners,
  get timer(){return timer},
  fireVisibility(){visibility()},
  fireMotionChange(next){media.matches=next;motionChange()},
 };
}

test('all quotes shuffle once per deck with no repetition at boundaries',()=>{
 const pool=window.QUOTES;
 for(const random of [Math.random,()=>0,()=>.99999]){
  const draw=context.quoteDeck(pool,random);
  let last;
  for(let round=0;round<5;round++){
   const seen=new Set();
   for(const _ of pool){
    const next=draw();
    assert.notEqual(next,last);
    last=next;seen.add(next);
   }
   assert.deepEqual(seen,new Set(pool));
  }
 }
});

test('visibility restarts the full interval and cleanup cancels it',()=>{
 const f=makeFixture({reducedMotion:false});
 const ctrl=new AbortController();
 context.mountOpenEye(f.root,window.QUOTES,ctrl.signal,true);
 const initial=f.text.textContent;
 assert.ok(f.timer);
 f.doc.hidden=true;f.fireVisibility();assert.equal(f.timer,null);
 f.doc.hidden=false;f.fireVisibility();assert.equal(initial,f.text.textContent);
 assert.ok(f.timer);
 f.timer();assert.notEqual(initial,f.text.textContent);
 ctrl.abort();assert.equal(f.timer,null);
});

test('reduced motion holds the quotation until the keyboard button resumes it',()=>{
 const f=makeFixture({reducedMotion:true}),ctrl=new AbortController();
 context.mountOpenEye(f.root,window.QUOTES,ctrl.signal,true);
 assert.equal(f.timer,null);assert.equal(f.pauseBtn.textContent,'Resume quotations');
 f.fireVisibility();assert.equal(f.timer,null);
 f.listeners.pause();assert.ok(f.timer);assert.equal(f.pauseBtn.textContent,'Pause quotations');
 f.listeners.pause();assert.equal(f.timer,null);
 f.doc.hidden=true;f.fireVisibility();f.doc.hidden=false;f.fireVisibility();assert.equal(f.timer,null);
 ctrl.abort();
 const g=makeFixture(),other=new AbortController();
 context.mountOpenEye(g.root,window.QUOTES,other.signal,true);assert.ok(g.timer);
 g.fireMotionChange(true);assert.equal(g.timer,null);other.abort();
});

test('pointing at the quotation or reaching it with the keyboard holds it',()=>{
 const f=makeFixture(),ctrl=new AbortController();
 context.mountOpenEye(f.root,window.QUOTES,ctrl.signal,true);
 for(const [hold,go] of [['pointerenter','pointerleave'],['focusin','focusout']]){
  const line=f.text.textContent;assert.ok(f.timer);
  f.shelf[hold]();assert.equal(f.timer,null);assert.equal(f.text.textContent,line);
  f.shelf[go]();assert.ok(f.timer);assert.equal(f.text.textContent,line);
 }
 ctrl.abort();
});

test('a quotation that turns by itself is not read out',()=>{
 const f=makeFixture(),ctrl=new AbortController();
 context.mountOpenEye(f.root,window.QUOTES,ctrl.signal,true);
 f.timer();assert.equal(f.box.getAttribute('aria-live'),'off');
 ctrl.abort();
});

