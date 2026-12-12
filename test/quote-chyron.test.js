const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const test = require('node:test');
const source = readFileSync(require.resolve('../quote-chyron.js'),'utf8');
const context = {document:{querySelector:()=>null},window:{}};
runInNewContext(source.slice(0,source.lastIndexOf('mountOpenEye(')),context);
global.window={};
require('../quotes.js');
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
 let timer,visibility;
 const text={},author={},box={querySelector:s=>s==='span'?text:author,classList:{toggle(){}}};
 const doc={hidden:false,addEventListener:(_,cb)=>visibility=cb};
 Object.assign(context,{document:doc,matchMedia:()=>({matches:true,addEventListener(){}}),setTimeout:(cb,ms)=>{assert.equal(ms,20000);timer=cb;return 1},clearTimeout:()=>timer=null});
 const ctrl=new AbortController();
 context.mountOpenEye({querySelector:()=>box},window.QUOTES,ctrl.signal,true);
 const initial=text.textContent;
 doc.hidden=true;visibility();assert.equal(timer,null);
 doc.hidden=false;visibility();assert.equal(initial,text.textContent);
 timer();assert.notEqual(initial,text.textContent);
 ctrl.abort();assert.equal(timer,null);
});
