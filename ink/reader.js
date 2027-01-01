/* The reading side. The server drew the words (writing/render.js); this brings their pictures to life. */
import { el, reduced } from './ink.js';
import { settle, dress, draw, edges, vector, know } from './media.js';

const zoom = (ctx, fig) => box => { ctx.pics.sort((a, b) => a.fig.compareDocumentPosition(b.fig) & 4 ? -1 : 1); view(ctx.pics, ctx.pics.findIndex(p => p.fig === fig), box) };
/* Brings a piece the server drew to life where it stands. host holds the same markup the editor makes, and each figure says what it is:
   data-ink, the attributes from the Markdown, and data-facts, the facts kept with the file, both as JSON. Nothing is drawn again. */
export function wake(host) {
  const root = host.querySelector('.ink'), ctx = { undo: [], pics: [] };
  for (const fig of root.querySelectorAll(':scope>figure[data-ink]')) {
    const attrs = JSON.parse(fig.dataset.ink), facts = JSON.parse(fig.dataset.facts || 'null'), box = fig.querySelector('.box'), caption = fig.querySelector('figcaption')?.textContent || '', name = attrs.alt || caption; if (facts) know({ [attrs.src.replace('media/', '')]: facts });
    const s = settle(attrs); if (s.kind === 'missing' || !box) continue;
    ctx.undo.push(draw(attrs, s, { box, name, zoom: zoom(ctx, fig) }).destroy);
    if (s.kind === 'image') ctx.pics.push({ fig, box, attrs, s, caption, name });
  }
  host.classList.add('ink-host'); const e = edges(host, root);
  return { el: root, measure: e.measure, destroy() { ctx.undo.forEach(f => f()); e.destroy() } };
}

/* The large view. It takes the page's own ground, so a drawing stays in the page's ink. */
const line = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
function groundOf(n) { for (; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (c && !/^(transparent|rgba\(.*, 0\)|.*\/ 0\))$/.test(c)) return c } return '#fff' }
function view(pics, at, from) {
  if (at < 0) return; const d = el('dialog', 'ink-view'), told = el('div', 'told', { role: 'status' }), ground = el('div', 'ground'), stage = el('div', 'stage'), slow = !reduced(), back = document.activeElement;
  const host = pics[at].fig.closest('.ink-host'), cs = getComputedStyle(pics[at].fig); d.style.color = cs.color; d.style.fontFamily = cs.fontFamily; d.style.setProperty('--view-ground', groundOf(pics[at].fig)); d.style.setProperty('--ink-spot', getComputedStyle(host).getPropertyValue('--ink-spot') || 'currentColor');
  const x = el('button', 'x', { type: 'button', 'aria-label': 'Close' }), prev = el('button', 'prev', { type: 'button', 'aria-label': 'Previous picture' }), next = el('button', 'next', { type: 'button', 'aria-label': 'Next picture' });
  x.innerHTML = line('M5 5l14 14M19 5 5 19'); prev.innerHTML = line('M15 4l-8 8 8 8'); next.innerHTML = line('M9 4l8 8-8 8');
  d.append(ground, stage, told, x); if (pics.length > 1) d.append(prev, next);
  let shown, fig, closing = false; const ease = 'cubic-bezier(.2,.8,.2,1)';
  const fit = () => {
    const p = pics[at], f = p.s.facts, cap = stage.querySelector('.cap')?.offsetHeight || 0, m = innerWidth < 760 ? 10 : 34, top = innerWidth < 760 ? 54 : m; const W = innerWidth - (innerWidth < 760 ? 2 * m : 128), H = innerHeight - top - (cap || m) - (innerWidth < 760 && pics.length > 1 && !cap ? 50 : 6), pad = p.s.tone === 'plate' ? Math.min(40, W * .032) : 0;
    const w = Math.min(W, (H - 2 * pad) * p.s.r + 2 * pad, vector(f) ? 1e5 : f.w * 1.5 + 2 * pad); fig.style.width = w + 'px'; fig.style.setProperty('--p', pad + 'px');
  };
  const put = n => {
    shown?.destroy(); at = n; const p = pics[at]; d.setAttribute('aria-label', p.name || 'Picture'); fig = el('div'); dress(fig, p.s); fig.style.setProperty('--cap', '1e5px'); if (fig.dataset.size === 'full') fig.dataset.size = 'wide'; shown = draw(p.attrs, p.s, { still: true }); fig.append(shown.box);
    stage.replaceChildren(fig); if (p.caption) { const c = el('div', 'cap'); c.textContent = p.caption; stage.append(c) } fit();
  };
  const fly = (box, back) => {
    const a = box.getBoundingClientRect(), b = fig.getBoundingClientRect(); if (!a.width || a.bottom < 0 || a.top > innerHeight) return fig.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, direction: back ? 'reverse' : 'normal', fill: 'both' });
    return fig.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width})` }, { transform: 'none' }], { duration: back ? 190 : 260, easing: ease, direction: back ? 'reverse' : 'normal', fill: 'both' });
  };
  const hide = v => { pics[at].box.style.visibility = v ? 'hidden' : '' };
  const close = () => {
    if (closing) return; closing = true; removeEventListener('resize', turn); removeEventListener('scroll', scrolled);
    const end = () => { hide(false); shown.destroy(); d.close(); d.remove(); (at === first && document.contains(back) ? back : pics[at].box.querySelector('.ink-zoom'))?.focus({ preventScroll: true }) };
    if (!slow) return end(); ground.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 190, fill: 'both' }); d.querySelectorAll('.cap,button').forEach(n => n.style.opacity = 0); const a = fly(pics[at].box, true); a.finished.then(end, end);
  };
  const follow = () => { const b = pics[at].fig.getBoundingClientRect(); if (b.bottom < 0 || b.top > innerHeight) { removeEventListener('scroll', scrolled); pics[at].fig.scrollIntoView({ block: 'center' }); requestAnimationFrame(() => requestAnimationFrame(() => !closing && listen())) } };      // the page behind keeps up
  const step = n => { if (pics.length < 2) return; hide(false); put((at + n + pics.length) % pics.length); told.textContent = `${pics[at].name ? pics[at].name + '. ' : ''}Picture ${at + 1} of ${pics.length}`; if (slow) fig.animate([{ opacity: 0, transform: `translateX(${n * 18}px)` }, { opacity: 1, transform: 'none' }], { duration: 180, easing: ease }); follow() };
  /* A page that reflows because the screen was turned has not been scrolled by anybody. */
  let y = scrollY, turned = -1e9, W0 = innerWidth, H0 = innerHeight, settle = 0; const first = at;
  const turn = () => { turned = performance.now(); W0 = innerWidth; H0 = innerHeight; fit(); clearTimeout(settle); settle = setTimeout(() => { if (closing) return; y = scrollY; follow() }, 420) };
  const scrolled = () => { if (innerWidth !== W0 || innerHeight !== H0) turn(); if (performance.now() - turned < 500) { y = scrollY; return } if (Math.abs(scrollY - y) > 40) close() }, listen = () => { y = scrollY; addEventListener('scroll', scrolled, { passive: true }) };
  d.addEventListener('cancel', e => { e.preventDefault(); close() });
  d.addEventListener('click', e => { if (e.target.closest('.prev')) return step(-1); if (e.target.closest('.next')) return step(1); if ((window.visualViewport?.scale || 1) > 1.05 && !e.target.closest('.x')) return; close() });
  d.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowDown') step(1); else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') step(-1); else return; e.preventDefault() });
  d.addEventListener('wheel', e => { if (!e.ctrlKey && Math.abs(e.deltaY) > 4) close() }, { passive: true });
  document.body.append(d); d.showModal(); d.tabIndex = -1; d.focus({ preventScroll: true }); put(at); addEventListener('resize', turn); listen();
  if (slow) { fly(from); hide(true); setTimeout(() => !closing && hide(false), 270); ground.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' }) }
}
