/* The homepage's printed field, for the covers: one triangle, and each fragment is a dot or a gap. It drifts, leans towards the pointer, and rests when it cannot be seen.
   grain(host, {field, ink}) -> {wear({field, ink}), rest(on), destroy()}. Without WebGL, or with reduced motion, CSS dots stand in for it. */
const FRAGMENT = `
precision highp float;
uniform vec2 size,center;uniform vec3 ink;uniform float t,kind;
float bayer(vec2 c){vec2 b=mod(floor(c),2.);return mod(b.x+b.y,2.)*2.+b.y;}
void main(){
  vec2 cell=gl_FragCoord.xy,uv=cell/size,p=(uv-center)*vec2(size.x/size.y,1.);
  float swell=.5+.5*sin(6.*uv.x-3.*uv.y+t*.44),pull=.046*exp(-dot(p,p)*10.),w;
  if(kind<.5)w=14.*(uv.y-uv.x*.36+.12*sin(uv.x*5.2+t*.49)+.052*sin(uv.x*9.5-t*.42)+pull);                 // wind
  else if(kind<1.5)w=21.*length(p*vec2(.8,1.)+.05*vec2(sin(uv.y*7.+t*.4),cos(uv.x*6.-t*.3)))-t*.5;         // rings
  else if(kind<2.5)w=24.*(uv.y+.05*sin(uv.x*11.+t*.6)+.03*sin(uv.x*23.-t*.5)+pull);                        // tide
  else w=5.*sin(uv.x*7.+t*.23+2.*sin(uv.y*3.))+5.*cos(uv.y*5.-t*.19+1.6*sin(uv.x*5.));                     // smoke
  float wave=.5+.5*cos(w+t*.3),ink1=wave*wave*(.28+.45*swell)+.06*swell;
  float cover=smoothstep(.0,.5,uv.x+.48*(1.-uv.y))*(.25+.75*smoothstep(.05,.73,uv.x));
  float rank=(4.*bayer(cell)+bayer(cell*.5)+.5)/16.,a=smoothstep(rank-.037,rank+.037,ink1*cover);
  gl_FragColor=vec4(ink*a,a);
}`;
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

export function grain(host, look) {
  const canvas = host.appendChild(document.createElement('canvas')), off = new AbortController(), on = (t, e, f) => t.addEventListener(e, f, { signal: off.signal, passive: e !== 'webglcontextlost' });
  const still = matchMedia('(prefers-reduced-motion: reduce)'); let gl, at = {}, raf = 0, last = 0, phase = 0, x = .76, y = .4, u = x, v = y, rests = false;
  const paint = () => { gl.uniform1f(at.t, phase); gl.uniform2f(at.center, x, y); gl.drawArrays(gl.TRIANGLES, 0, 3) };
  const dress = () => { gl.uniform1f(at.kind, look.field); gl.uniform3f(at.ink, ...rgb(look.ink)); paint() };
  const size = () => { if (!at.t) return; const k = Math.max(2, canvas.clientWidth / 620, canvas.clientHeight / 420); canvas.width = Math.max(1, Math.round(canvas.clientWidth / k)); canvas.height = Math.max(1, Math.round(canvas.clientHeight / k)); gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform2f(at.size, canvas.width, canvas.height); paint() };
  function begin() {
    gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' }); if (!gl) return;
    const program = gl.createProgram(), add = (kind, text) => { const s = gl.createShader(kind); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(program, s); gl.deleteShader(s) };
    add(gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'); add(gl.FRAGMENT_SHADER, FRAGMENT); gl.linkProgram(program); if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(program, 'p'); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    at = Object.fromEntries(['t', 'center', 'size', 'kind', 'ink'].map(k => [k, gl.getUniformLocation(program, k)])); dress(); size(); host.classList.add('printed');
  }
  const loop = now => { if (now - last > 40) { if (last) phase += Math.min(.085, (now - last) * .001); last = now; x += (u - x) * .11; y += (v - y) * .11; paint() } raf = requestAnimationFrame(loop) };
  const start = () => { cancelAnimationFrame(raf); last = 0; if (still.matches) return host.classList.remove('printed'); if (document.hidden || rests) return; if (!gl) begin(); if (at.t) { host.classList.add('printed'); raf = requestAnimationFrame(loop) } };
  on(window, 'pointermove', e => { if (e.pointerType === 'touch') return; const r = canvas.getBoundingClientRect(); u = e.clientX / (r.width || 1); v = 1 - (e.clientY - r.top) / (r.height || 1) });
  on(canvas, 'webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(raf); at = {}; host.classList.remove('printed') }); on(canvas, 'webglcontextrestored', () => { begin(); start() });
  on(document, 'visibilitychange', start); on(still, 'change', start); const ro = new ResizeObserver(size); ro.observe(canvas); start();
  return {
    wear(next) { look = next; if (at.t) dress() }, rest(v) { if (v !== rests) { rests = v; start() } },
    destroy() { off.abort(); ro.disconnect(); cancelAnimationFrame(raf); gl?.getExtension('WEBGL_lose_context')?.loseContext(); canvas.remove() },
  };
}
