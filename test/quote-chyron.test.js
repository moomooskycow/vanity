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
 const attrs = new Map([['aria-live','polite'],['aria-atomic','true']]);
 const text={}, author={};
 const box={
  querySelector:s=>s==='span'?text:author,
  classList:{toggle(){}},
  getAttribute:k=>attrs.get(k)??null,
  setAttribute:(k,v)=>attrs.set(k,String(v)),
 };
 const listeners = { pause:null, announce:null, face:null };
 const pauseAttrs = new Map();
 const pauseBtn = {
  textContent:'Pause',
  dataset:{},
  setAttribute:(k,v)=>pauseAttrs.set(k,String(v)),
  getAttribute:k=>pauseAttrs.get(k)??null,
  addEventListener:(ev,cb)=>{if(ev==='click')listeners.pause=cb},
 };
 const announceAttrs = new Map([['aria-pressed','true']]);
 const announceBtn = {
  setAttribute:(k,v)=>announceAttrs.set(k,String(v)),
  getAttribute:k=>announceAttrs.get(k)??null,
  addEventListener:(ev,cb)=>{if(ev==='click')listeners.announce=cb},
 };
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
   if(s==='.quote-announce')return announceBtn;
   if(s==='.face')return face;
   return null;
  },
 };
 return {
  root, box, text, author, attrs, pauseBtn, pauseAttrs, announceBtn, announceAttrs,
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

test('prefers-reduced-motion pauses automatic rotation by default until user resumes',()=>{
 const f=makeFixture({reducedMotion:true});
 const ctrl=new AbortController();
 context.mountOpenEye(f.root,window.QUOTES,ctrl.signal,true);
 assert.equal(f.timer,null);
 assert.equal(f.pauseBtn.textContent,'Resume');
 assert.equal(f.pauseBtn.getAttribute('aria-label'),'Resume rotating quotes');
 assert.equal(f.pauseBtn.dataset.paused,'true');
 // Returning to a visible tab while paused must stay paused.
 f.doc.hidden=false;f.fireVisibility();assert.equal(f.timer,null);
 // Explicit resume opts back into the 20s timer.
 f.listeners.pause();
 assert.ok(f.timer);
 assert.equal(f.pauseBtn.textContent,'Pause');
 assert.equal(f.pauseBtn.getAttribute('aria-label'),'Pause rotating quotes');
 ctrl.abort();
});

test('pause/resume button and polite aria-live announcement toggle stay under user control',()=>{
 const f=makeFixture({reducedMotion:false});
 const ctrl=new AbortController();
 context.mountOpenEye(f.root,window.QUOTES,ctrl.signal,true);
 assert.ok(f.timer);
 assert.equal(f.box.getAttribute('aria-live'),'polite');
 assert.equal(f.box.getAttribute('aria-atomic'),'true');
 assert.equal(f.announceBtn.getAttribute('aria-pressed'),'true');

 // Pause stops rotation and stays paused across visibility changes.
 f.listeners.pause();
 assert.equal(f.timer,null);
 assert.equal(f.pauseBtn.textContent,'Resume');
 f.doc.hidden=true;f.fireVisibility();
 f.doc.hidden=false;f.fireVisibility();
 assert.equal(f.timer,null);

 // Toggling announce switches aria-live between off and polite.
 f.listeners.announce();
 assert.equal(f.box.getAttribute('aria-live'),'off');
 assert.equal(f.announceBtn.getAttribute('aria-pressed'),'false');
 assert.equal(f.announceBtn.textContent,'Announce off');
 f.listeners.announce();
 assert.equal(f.box.getAttribute('aria-live'),'polite');
 assert.equal(f.announceBtn.getAttribute('aria-pressed'),'true');
 assert.equal(f.announceBtn.textContent,'Announce on');

 // Dynamic prefers-reduced-motion change pauses when user has not explicitly overridden.
 const f2=makeFixture({reducedMotion:false});
 const ctrl2=new AbortController();
 context.mountOpenEye(f2.root,window.QUOTES,ctrl2.signal,true);
 assert.ok(f2.timer);
 f2.fireMotionChange(true);
 assert.equal(f2.timer,null);
 assert.equal(f2.pauseBtn.textContent,'Resume');
 ctrl.abort();
 ctrl2.abort();
});
