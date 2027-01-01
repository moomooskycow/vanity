/* The cover: a lid of colour over a white page, and the portrait that looks over its edge. Importing this touches nothing, so the server can use shell(), lid() and foot(). */
import { esc } from './markdown.js';
import { el, reduced as still, fit } from './ink.js';
import { mountFace, print, screen } from './face.js';
import { grain } from './grain.js';
import { BLACK, dye, lookOf, shot } from './look.js';

const clamp = (n, a, b) => Math.min(b, Math.max(a, n)), mix = (a, b, t) => a + (b - a) * t;

/* ---------- the eye: one gaze, drawn on the cover and again in the band ---------- */
const EX = 121, EY = 91;                                                        // the big eye's centre in the portrait, 227 by 256
function Eye(hosts) {
  const faces = hosts.map(h => { const f = mountFace(h, 'var(--spot)'), p = f.svg.querySelectorAll('g[transform] path'); return { ...f, pupils: [[p[4], 100, 62], [p[13], 38, 34], [p[15], 34, 14]], lidAt: 0 } });
  let x = 0, y = 0, tx = 0, ty = 0, lid = 0, tl = 0, speed = 90, blinkAt = -1e4, raf = 0, last = 0;
  const paint = () => { for (const f of faces) for (const [q, rx, ry] of f.pupils) q.setAttribute('transform', `translate(${(x * rx).toFixed(1)} ${(-y * ry).toFixed(1)})`) };
  const setLid = a => { a = a < .004 ? 0 : +a.toFixed(3); for (const f of faces) if (a !== f.lidAt) f.lid(f.lidAt = a) };
  const tick = now => {
    raf = 0; if (!hosts[0].isConnected) return;
    const dt = clamp(now - last, 0, 50), k = 1 - Math.exp(-dt / 46), j = 1 - Math.exp(-dt / speed); last = now;
    x += (tx - x) * k; y += (ty - y) * k; lid += (tl - lid) * j; paint();
    const b = now - blinkAt, shut = b < 0 || b > 300 ? 0 : b < 95 ? (b / 95) ** 2 : b < 135 ? 1 : ((300 - b) / 165) ** 2;
    setLid(Math.max(lid, shut));
    if (Math.abs(tx - x) + Math.abs(ty - y) > .004 || Math.abs(tl - lid) > .004 || b < 300) raf = requestAnimationFrame(tick); else setLid(lid = tl);
  };
  const go = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick) } };
  return {
    look(u, v) { tx = clamp(u, -1, 1); ty = clamp(v, -1, 1); if (still()) { x = tx; y = ty; paint() } else go() },
    lid(a, ms = 90) { tl = a; speed = ms; if (still()) setLid(lid = a); else go() },
    blink() { if (!still() && performance.now() - blinkAt > 700) { blinkAt = performance.now(); go() } },
  };
}

/* ---------- the cover, on every page but the poster ---------- */
const ARC = 'M0 101V100Q50 -100 100 100V101Z';                                    // the paper's top edge: an open eye's upper lid
let page = null, W = 0, VH = 0;                                                  // the page now open, and the window it was laid out for
const tall = () => W <= 700 || W <= 900 && VH > W * 1.05;                         // the title above, the portrait below
const sagOf = w => clamp(w * .035, 16, 66);
/* A page as HTML, for the server and for pages drawn here. The parts are HTML too, so escape what goes in them. */
const shell = (view, bar, inner, after = '', look = 0, art = '') => `<div class="page ${view}${art && ' pictured'}" data-look="${lookOf(look).n}"><header class="bar">${bar}</header>
    <div class="cover" aria-hidden="true"><div class="blue"></div><div class="art"><div class="peer"></div>${art}</div><div class="hill"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${ARC}"/></svg></div></div>
    <div class="band" aria-hidden="true"><div class="blue"></div><div class="peer"></div></div>${inner}${after}</div>`;
const edge = `<svg class="edge" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${ARC}"/></svg>`;
/* A piece as a lid in its own colours, laid over whatever comes before it. title, line and art are HTML: art is its picture, from shot(). The page needs sprite() once. */
const lid = ({ href, title, line, look, label, art }) => `<a class="lid" href="${href}"${label ? ` aria-label="${label}"` : ''} style="${dye(look)}">${edge}<h2>${title}</h2><p class="by-line">${line}</p>${art ? `<div class="print">${art}</div>` : print(lookOf(look))}</a>`;
/* The end of every page. data-writing: see worker.js. */
const foot = (writing = true) => `<footer class="foot" style="${BLACK}">${edge}<div class="end"><p class="sign"><a href="/">Phaedrus</a></p>
    <nav aria-label="Site"><a ${writing ? '' : 'data-writing hidden '}href="/writing">Writing</a><a href="/changelog">Changelog</a><a href="https://www.mistystep.io/">Misty Step</a><a href="https://github.com/moomooskycow">GitHub</a><a href="mailto:phraznikov@gmail.com">Email</a></nav></div><div class="peek" aria-hidden="true"></div></footer>`;
/* Opens a page in app. Without bar and inner it takes the page the server drew there. Call leave() before opening another. */
function Cover(app, view, bar, inner, after, look) {
  const html = document.documentElement, $ = s => app.querySelector(s); measure(); sayBox();
  html.dataset.view = view; if (bar != null) app.innerHTML = shell(view, bar, inner, after, look);
  const root = $('.page'), cover = $('.cover'), band = $('.band'), hill = $('.hill'), art = $('.art'), [big, small] = app.querySelectorAll('.peer'), eye = Eye([big, small]), first = lookOf(+root.dataset.look), field = grain($('.cover .blue'), { field: first.field, ink: first.ink.on }); root.classList.add('on');
  let worn = first, H, B, s0, s1, x0, x1, c0 = 128, c1 = 109, f0 = EX, fade = 0, sag0, sag1, at = [0, 0], raf = 0, slim = null, fixed = null, fat = 0, foot = 1e5;
  const dress = () => {
    for (const [k, v] of Object.entries(worn.ink)) html.style.setProperty('--' + k, v); document.querySelector('meta[name=theme-color]')?.setAttribute('content', worn.ink.cover);
    root.dataset.look = worn.n; art.querySelector('.shot')?.classList.toggle('flip', worn.flip); screen(big, worn.screen); screen(small, 0, 1); fat = 0; field.wear({ field: worn.field, ink: worn.ink.on });
  }; dress();
  const place = () => {
    if (!H) return;
    raf = 0; const p = clamp(scrollY / (H - B), 0, 1), s = mix(s0, s1, p), x = mix(x0, x1, tall() ? p : p ** 2.2), c = mix(c0, c1, p), fx = mix(f0, EX, p), sag = mix(sag0, sag1, p), t = x / W, y = H - sag * 4 * t * (1 - t);
    if (p < 1) { big.style.transform = `translate(${x - fx * s}px,${y - c * s}px) scale(${s / s0})`; hill.style.transform = `scaleY(${sag / sag0})`; const g = Math.ceil(clamp((p - .4) / .6, 0, 1) * 5); if (g !== fat) screen(big, worn.screen, (fat = g) / 5); art.style.setProperty('--fade', (fade * (1 - p) ** 1.6).toFixed(1) + 'px') }
    field.rest(p >= 1); at = [x + (EX - fx) * s, p < 1 ? y - (c - EY) * s - scrollY : B - sag1 * 4 * t * (1 - t) - (c1 - EY) * s1];
    if (slim !== p >= 1) root.classList.toggle('slim', slim = p >= 1);
    const f = p >= (tall() ? .93 : 1) || !tall() && scrollY + B > foot; if (f !== fixed) root.classList.toggle('fixed', fixed = f);      // the controls come back once the title has gone by
  };
  const lay = () => {
    const narrow = tall(); foot = ($('.by')?.offsetTop || 0) + ($('.by')?.offsetHeight || 0); H = cover.offsetHeight; B = band.offsetHeight; sag0 = sagOf(W); sag1 = W <= 700 ? 9 : 14; html.style.setProperty('--sag', sag0 + 'px');
    s0 = narrow ? Math.min(W * 1.02 / 227, Math.min(H, Math.max(base(), 390)) * .4 / 128) : Math.min(W * .48 / 227, (H - B - sag0 * .7) / 128); const { crop } = worn, base0 = s0; s0 *= crop.k; c0 = crop.c; f0 = crop.x; x0 = W - (crop.r + (narrow ? 2 : 0)) * s0; fade = narrow ? foot > 1 ? foot - 6 : H - sag0 * .6 - 128 * base0 - 6 : parseFloat(getComputedStyle(html).getPropertyValue('--tw')) + parseFloat(getComputedStyle($('.by') || root).left || 0); html.style.setProperty('--clear', Math.max(0, fade).toFixed(1) + 'px'); s1 = W < 350 ? .78 : W <= 700 ? .92 : 1.02; x1 = W * (W > 700 ? .5 : view === 'write' ? W < 350 ? .47 : .455 : .645);
    big.style.width = 227 * s0 + 'px'; small.style.width = 227 * s1 + 'px';
    const y1 = B - sag1 * 4 * (x1 / W) * (1 - x1 / W); small.style.transform = `translate(${x1 - EX * s1}px,${y1 - c1 * s1}px)`;
    band.style.clipPath = `path('M0 0H${W}V${B}Q${W / 2} ${B - 2 * sag1} 0 ${B}Z')`; place();
  };
  const scrolled = () => { if (!raf) raf = requestAnimationFrame(place) }; addEventListener('scroll', scrolled, { passive: true });
  const me = {
    root, eye, lay, place, get H() { return H }, get sag() { return sag0 }, get strip() { return B }, seam: () => Math.max(B, H - scrollY),
    /* where to look, given a point on the screen */
    see(x, y) { eye.look((x - at[0]) / (W * .34), (y - at[1]) / (VH * .5)) },
    set height(h) { html.style.setProperty('--H', h + 'px') },
    get look() { return worn.n },
    /* Change the cover. The eye shuts on one and opens on the other. */
    wear(n) {
      if (n === worn.n) return; const to = () => { worn = lookOf(n); dress(); me.lay() }; if (still()) return to();
      eye.lid(1, 40); art.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, fill: 'forwards' }).finished.then(a => { a.cancel(); to(); art.animate([{ opacity: 0 }, { opacity: 1 }], 220); setTimeout(() => eye.lid(0, 110), 90) }, to);
    },
    /* A picture where the portrait is, or '' for the portrait again. src: its address. */
    picture(text, src) {
      const old = art.querySelector('.shot'), now = shot(text, worn.n, src); if (!old && !now) return; old?.remove(); art.insertAdjacentHTML('beforeend', now); root.classList.toggle('pictured', !!now);
      if (!still() && !(old && now)) art.animate([{ opacity: 0 }, { opacity: 1 }], 260);
    },
    /* the paper comes up and the eye opens */
    rise(from = VH - H + sag0) {
      if (still()) return; const blocks = [...app.querySelectorAll('.ink>:not(h1),.lid,.log')].slice(0, 3).concat($('.foot') || []), o = { duration: 640, easing: 'cubic-bezier(.22,.9,.24,1)' }; cover.classList.add('rising');
      const a = hill.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], o); blocks.forEach(b => b.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], o)); $('.by')?.animate([{ opacity: 0 }, { opacity: 1 }], o);
      const end = () => { cover.classList.remove('rising'); me.settled?.() }; a.finished.then(end, end); eye.lid(1); eye.lid(1, 1); setTimeout(() => eye.lid(0, 130), 200);
    },
    undo: [() => removeEventListener('scroll', scrolled), () => field.destroy()],
    leave() { me.undo.forEach(f => f()); if (page === me) page = null; html.style.removeProperty('--H') },
    refit: null,                                                                // yours to set: called when the window or the letters change
  };
  return page = me;
}
/* Turning the phone or dragging the window re-lays the page; a keyboard or a browser bar sliding in does not. */
let watching = false; const measure = () => {
  W = innerWidth; VH = innerHeight; if (watching) return; watching = true;
  addEventListener('resize', () => { const w = innerWidth, h = innerHeight; if (w === W && h < VH && matchMedia('(pointer:coarse)').matches) return; W = w; VH = h; page?.refit?.() });
  document.fonts?.ready.then(() => page?.refit?.()); document.fonts?.addEventListener?.('loadingdone', () => page?.refit?.());
};
/* Wait for the letters before opening a page, so the title is fitted once and never jumps, but not for ever.
   An editor waits for the load event too: Firefox goes to the top and drops the caret then. */
const letters = (load, reads = true) => Promise.race([      // reads: is there a piece on the page? Only that is set in Literata
  Promise.all([load && document.readyState !== 'complete' && new Promise(r => addEventListener('load', () => setTimeout(r), { once: true })), ...['800 90px Tall', '16px Geist', ...(reads ? ['20px Literata'] : [])].map(f => document.fonts.load(f))]).catch(() => {}),
  new Promise(r => setTimeout(r, 1200)),
]);
/* The title fills its part of the cover; a long one makes the cover taller rather than itself tiny. */
const base = () => Math.round(VH * (tall() ? .56 : .54));
function fitTitle(p, h1) {
  const html = document.documentElement, $ = s => p.root.querySelector(s), narrow = tall(), by = Math.max($('.by')?.offsetHeight || 0, 44), pad = ['.bar', '.bar>*'].reduce((n, q) => n + parseFloat(getComputedStyle($(q)).paddingLeft), 0), top = parseFloat(getComputedStyle(html).getPropertyValue('--top')), H = Math.max(base(), narrow ? 390 : 300);
  const width = narrow ? W - 2 * pad : Math.min(W * .475, W - 2 * pad), face = narrow ? Math.min(W * 1.02 / 227 * 128, H * .4) + by + 24 : by + sagOf(W) + 36;
  html.style.setProperty('--tw', width + 'px');
  const f = fit(h1, { width, height: H - top - face, lines: 5, max: narrow ? Math.min(W * .34, 190) : H * .36, min: narrow ? 34 : 44 });
  const foot = top + f.lines * f.size * .86, need = foot + face; html.style.setProperty('--by', foot + (narrow ? 12 : 22) + 'px'); p.height = Math.round(Math.max(H, need)); p.lay();
}

/* ---------- one line that goes away ---------- */
let sayT = 0, said = null;
const sayBox = () => { if (said) return said; said = document.querySelector('.say') || document.body.appendChild(el('div', 'say off', { role: 'status' })); said.addEventListener('click', hush); return said };
/* say(text), or say(text, 'Undo', f) with one thing to do about it. stay: until it is answered. */
function say(text, act, f, stay) {
  const box = sayBox(); clearTimeout(sayT); box.innerHTML = `<span>${esc(text)}</span>${act ? `<button type="button">${esc(act)}</button>` : ''}`; box.classList.remove('off');
  if (act) box.querySelector('button').onclick = e => { e.stopPropagation(); hush(); f() }; if (!stay) sayT = setTimeout(hush, act ? 9000 : 6000);
}
const hush = () => { clearTimeout(sayT); said?.classList.add('off') };

/* ---------- the lid comes down over the page ----------
   Then then() runs. The lid lifts at once to show what then() drew, unless it stays, for leaving to another address. */
function shut(then, stay) {
  if (still() || !page) return then();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'shut'); svg.setAttribute('aria-hidden', 'true'); svg.innerHTML = '<path/>'; document.body.append(svg);
  const path = svg.firstChild, from = page.seam(), to = VH + sagOf(W) * 1.6, T = 430, t0 = performance.now();
  const f = now => { const t = clamp((now - t0) / T, 0, 1), k = t * t * (3 - 2 * t), y = mix(from, to, k), sag = mix(page.sag, -page.sag * 1.5, Math.min(1, t * 1.7)); path.setAttribute('d', `M0 0H${W}V${y}Q${W / 2} ${y - 2 * sag} 0 ${y}Z`); if (t < 1) return requestAnimationFrame(f); setTimeout(() => { then(); if (!stay) return svg.remove(); addEventListener('pageshow', () => svg.remove(), { once: true }) }, 120) };
  requestAnimationFrame(f);
}

/* This browser may hold copies of the two pages whose links depend on there being something to read. */
const refresh = () => { for (const path of ['/', '/changelog']) fetch(path, { cache: 'reload' }).catch(() => {}) };

export { Cover, shell, lid, foot, refresh, fitTitle, letters, say, hush, shut, clamp, VH };
