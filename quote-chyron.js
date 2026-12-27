// A single triangle. Every fragment becomes one screen-print dot or gap.
function mountDither(root, signal) {
  const canvas = root.querySelector('.grain');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let gl, program, time, focus, shape;
  let raf = 0, last = 0, phase = 0, x = .7, y = .47, u = x, v = y;
  const vertex = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const fragment = `
    precision highp float;
    uniform vec2 size;
    uniform vec2 center;
    uniform float t;
    float bayer(vec2 cell) {
      vec2 bits=mod(floor(cell),2.);
      return mod(bits.x+bits.y,2.)*2.+bits.y;
    }
    void main() {
      vec2 cell = gl_FragCoord.xy;
      vec2 uv = cell / size;
      vec2 p = (uv-center)*vec2(size.x/size.y,1.);
      float bend = .12*sin(uv.x*5.2+t*.49)+.052*sin(uv.x*9.5-t*.42);
      float wind = uv.y-uv.x*.36 + bend + .046*exp(-dot(p,p)*10.);
      float wave = .5+.5*cos(14.*wind+t*.44+sin(5.*wind-t*.26));
      float swell = .5+.5*sin(6.*uv.x-3.*uv.y+t*.44);
      float ink = wave*wave*(.28+.45*swell)+.06*swell;
      float coverage = smoothstep(.0,.5,uv.x+.48*(1.-uv.y)) *
                       (.25+.75*smoothstep(.05,.73,uv.x));
      float amount = ink*coverage;
      float rank = (4.*bayer(cell)+bayer(cell*.5)+.5)/16.;
      float a = smoothstep(rank-.037,rank+.037,amount);
      gl_FragColor = vec4(vec3(a),a);
    }`;
  function shader(kind, source) {
    const s = gl.createShader(kind);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    gl.attachShader(program,s);
    gl.deleteShader(s);
  }
  function init() {
    gl = canvas.getContext('webgl', {alpha:true, antialias:false, depth:false, stencil:false, powerPreference:'low-power'});
    if (!gl) return;
    program = gl.createProgram();
    shader(gl.VERTEX_SHADER,vertex);
    shader(gl.FRAGMENT_SHADER,fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {
      gl.deleteProgram(program); program=null; return;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const attr=gl.getAttribLocation(program,'p');
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0);
    time=gl.getUniformLocation(program,'t');
    shape=gl.getUniformLocation(program,'size');
    focus=gl.getUniformLocation(program,'center');
    resize();
    root.classList.add('printed');
    start();
  }
  function paint(){
    gl.uniform1f(time,phase);
    gl.uniform2f(focus,x,y);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  function resize(){
    if(!program)return;
    const scale=Math.max(2,canvas.clientWidth/580,canvas.clientHeight/420);
    canvas.width=Math.max(1,Math.round(canvas.clientWidth/scale));
    canvas.height=Math.max(1,Math.round(canvas.clientHeight/scale));
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.uniform2f(shape,canvas.width,canvas.height);
    paint();
  }
  function loop(now){
    if(now-last>40){
      if(last)phase+=Math.min(.085,(now-last)*.001);
      last=now;x+=(u-x)*.11;y+=(v-y)*.11;
      paint();
    }
    raf=requestAnimationFrame(loop);
  }
  function start(){
    cancelAnimationFrame(raf);last=0;
    if(document.hidden||motion.matches||signal.aborted)return;
    if(!gl){init();return}
    if(program)raf=requestAnimationFrame(loop);
  }
  const opts={signal};
  root.addEventListener('pointermove',e=>{
    if(motion.matches)return;
    const r=canvas.getBoundingClientRect();
    u=(e.clientX-r.x)/r.width;v=1-(e.clientY-r.y)/r.height;
  },opts);
  root.addEventListener('pointerleave',()=>{u=.7;v=.47},opts);
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();cancelAnimationFrame(raf);program=null;root.classList.remove('printed');
  },opts);
  canvas.addEventListener('webglcontextrestored',init,opts);
  const ro=new ResizeObserver(resize);ro.observe(canvas);
  document.addEventListener('visibilitychange',start,opts);
  motion.addEventListener('change',start,opts);
  signal.addEventListener('abort',()=>{
    ro.disconnect();cancelAnimationFrame(raf);
    if(gl)gl.getExtension('WEBGL_lose_context')?.loseContext();
  },{once:true});
  start();
}

// The portrait is drawn in a 2270 × 2560 coordinate system, with positive Y up.
// Keep the dot screen stationary while the pupil and lid pass behind it.
function mountEyes(svg, signal) {
  if (!svg || signal.aborted) return
  const stage = svg.closest('.iris')
  const ink = svg.querySelector('g[transform]')
  if (!stage || !ink) return
  const paths = ink.querySelectorAll('path')
  if (paths.length !== 16) return
  const pupils = [
    [paths[4], 121, 91, 6],
    [paths[13], 24, 34, 3],
    [paths[15], 187, 178, 2]
  ]
  for (const [p] of pupils) p.classList.add('pupil')

  function make(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [name, val] of Object.entries(attrs)) el.setAttribute(name, val)
    return el
  }
  const id = (svg.querySelector('mask')?.id || 'eye') + '-blink-' + Math.random().toString(36).slice(2)
  const clip = make('clipPath', { id, clipPathUnits:'userSpaceOnUse' })
  const cut = make('path', {'clip-rule':'evenodd', 'fill-rule':'evenodd'})
  clip.append(cut)
  // Appending after the original drawing keeps the source paths in their original order.
  const defs = make('defs', {})
  defs.append(clip)
  svg.append(defs)
  const lid = make('path', {transform:ink.getAttribute('transform'), fill:'none',
    stroke:'currentColor', 'stroke-width':30, 'stroke-linecap':'round', display:'none'})
  ink.parentNode.append(lid)

  // On the main eye the eyelid, iris and outside rim share a single compound
  // path. Cut out only the area between the original inside rim and the moving
  // lid. No background-coloured patch is needed, even over a textured ground.
  function closeEye(amount) {
    if (!amount) {
      ink.removeAttribute('clip-path')
      lid.setAttribute('display','none')
      return
    }
    const y = Math.round(1952 - 677 * amount)
    const seam = 'M793 1651 C1018 '+y+' 1382 '+y+' 1626 1644'
    cut.setAttribute('d', 'M-10 -10 H2280 V2570 H-10 Z ' + seam +
      ' L1629 1667 L1615 1726 C1586 1853 1510 1949 1395 2006' +
      ' C1330 2038 1310 2043 1233 2046 C1180 2048 1127 2045 1099 2037' +
      ' C958 1997 834 1866 802 1723 Q795 1692 793 1651 Z')
    lid.setAttribute('d', seam)
    if (!ink.hasAttribute('clip-path')) {
      ink.setAttribute('clip-path', 'url(#'+id+')')
      lid.removeAttribute('display')
    }
  }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let tick = 0, frame = 0, pointerFrame = 0, pointer = null
  const enabled = () => !signal.aborted && !document.hidden && !reduced.matches
  function plan(first) {
    tick = setTimeout(blink, first ? 2700 + Math.random()*900 : 5700 + Math.random()*6200)
  }
  function blink() {
    if (!enabled()) return
    const start = performance.now()
    function animate(now) {
      if (!enabled()) return
      const ms = Math.max(0, now-start)
      if (ms >= 314) {
        closeEye(0)
        plan(false)
        return
      }
      // A quick close, a short hold, then a slower lift.
      const t = Math.min(1, ms / 101)
      closeEye(ms < 101 ? t*t*(3-2*t) : ms < 142 ? 1 : ((314-ms)/172)**2)
      frame = requestAnimationFrame(animate)
    }
    frame = requestAnimationFrame(animate)
  }

  function rest() {
    clearTimeout(tick)
    cancelAnimationFrame(frame)
    cancelAnimationFrame(pointerFrame)
    pointerFrame = 0
    pointer = null
    closeEye(0)
    for (const [p] of pupils) p.removeAttribute('transform')
  }
  function restart() {
    rest()
    if (enabled()) plan(true)
  }
  function gaze() {
    pointerFrame = 0
    if (!enabled()) return
    const b = svg.getBoundingClientRect()
    if (!b.width || !b.height) return
    for (const [p, x, y, reach] of pupils) {
      const dx = pointer ? pointer.clientX - b.left - b.width*x/227 : 0
      const dy = pointer ? pointer.clientY - b.top - b.height*y/256 : 0
      const k = reach * 10 / Math.max(b.width*.28, Math.hypot(dx,dy))
      p.setAttribute('transform','translate('+(k*dx).toFixed(1)+' '+(-k*dy).toFixed(1)+')')
    }
  }
  function look(ev) {
    if (!enabled()) return
    pointer = ev
    if (!pointerFrame) pointerFrame = requestAnimationFrame(gaze)
  }
  stage.addEventListener('pointermove', look, {signal, passive:true})
  for (const type of ['pointerleave','pointercancel']) {
    stage.addEventListener(type, () => look(null), {signal})
  }
  document.addEventListener('visibilitychange', restart, {signal})
  reduced.addEventListener('change', restart, {signal})
  signal.addEventListener('abort', () => {
    rest()
    defs.remove()
    lid.remove()
  }, {once:true})
  restart()
}

function quoteDeck(pool, random=Math.random) {
  let bag=[], last=-1;
  return function draw(){
    if(!bag.length){
      bag=pool.map((_,i)=>i);
      for(let i=bag.length-1;i>0;i--){
        const j=Math.floor(random()*(i+1));
        [bag[i],bag[j]]=[bag[j],bag[i]];
      }
      const end=bag.length-1;
      if(end>0 && bag[end]===last){
        const swap=Math.floor(random()*end);
        [bag[end],bag[swap]]=[bag[swap],bag[end]];
      }
    }
    last=bag.pop();
    return pool[last];
  };
}
function mountOpenEye(root,pool,signal,small=false) {
  const box=root.querySelector('blockquote');
  const text=box.querySelector('span'),author=box.querySelector('cite');
  const face=root.querySelector('.face');
  const pauseBtn=root.querySelector('.quote-pause');
  const announceBtn=root.querySelector('.quote-announce');
  const deck=quoteDeck(pool);
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let timer,ink=0,fade,old;
  let userPaused=null;
  let paused=Boolean(motion.matches);
  let announce=box.getAttribute?.('aria-live')!=='off';

  function syncPause(){
    if(!pauseBtn)return;
    pauseBtn.textContent=paused?'Resume':'Pause';
    pauseBtn.setAttribute?.('aria-label',paused?'Resume rotating quotes':'Pause rotating quotes');
    pauseBtn.dataset&&(pauseBtn.dataset.paused=String(paused));
  }
  function syncAnnounce(){
    box.setAttribute?.('aria-live',announce?'polite':'off');
    box.setAttribute?.('aria-atomic','true');
    if(!announceBtn)return;
    announceBtn.textContent=announce?'Announce on':'Announce off';
    announceBtn.setAttribute?.('aria-pressed',String(announce));
  }
  function schedule(){
    clearTimeout(timer);
    if(paused||document.hidden||signal.aborted)return;
    timer=setTimeout(()=>{if(!paused&&!document.hidden)advance()},20000);
  }
  function advance(initial=false){
    if(!pool.length)return;
    if(fade)fade.cancel();
    old?.remove();
    if(!initial&&!motion.matches&&box.animate){
      const outgoing=box.cloneNode(true);
      outgoing.setAttribute('aria-hidden','true');
      outgoing.removeAttribute('aria-live');
      outgoing.removeAttribute('aria-atomic');
      outgoing.style.cssText='position:absolute;left:0;pointer-events:none;width:100%;top:'+box.offsetTop+'px';
      box.after(outgoing);
      old=outgoing;
      const out=old.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-5px)'}],
                            {duration:145,easing:'ease-in',fill:'forwards'});
      out.onfinish=()=>outgoing.remove();
    }
    const [line,credit]=deck();
    text.textContent=line;author.textContent=credit;
    box.classList.toggle('long',line.length>105||line.includes('\n'));
    if(!initial&&!motion.matches&&box.animate){
      fade=box.animate([
        {opacity:0,transform:'translateY(7px)',clipPath:'inset(0 0 100% 0)'},
        {opacity:1,transform:'translateY(0)',clipPath:'inset(0 0 0 0)'}
      ],{duration:510,delay:140,fill:'backwards',easing:'cubic-bezier(.19,.76,.28,1)'});
    }
    schedule();
  }
  function setPaused(next,explicit=true){
    if(explicit)userPaused=next;
    paused=next;
    syncPause();
    schedule();
  }
  function stop(){clearTimeout(timer);fade?.cancel();old?.remove()}
  signal.addEventListener('abort',stop,{once:true});
  document.addEventListener('visibilitychange',schedule,{signal});
  motion.addEventListener('change',()=>{
    fade?.cancel();old?.remove();
    if(userPaused===null)setPaused(Boolean(motion.matches),false);
  },{signal});
  pauseBtn?.addEventListener('click',()=>setPaused(!paused,true),{signal});
  announceBtn?.addEventListener('click',()=>{
    announce=!announce;
    syncAnnounce();
  },{signal});
  syncPause();
  syncAnnounce();
  advance(true);
  if(small)return;
  face.addEventListener('click',()=>{
    ink=(ink+1)%3;root.dataset.ink=ink;
    advance();
  },{signal});
  mountEyes(face.querySelector('svg'),signal);
  mountDither(root,signal);
}

mountOpenEye(document.querySelector('.iris'),window.QUOTES,new AbortController().signal);
