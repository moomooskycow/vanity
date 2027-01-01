/* /write: the private editor, and the author's own list. */
import { reduced as still, saver } from './ink.js';
import { esc } from './markdown.js';
import * as Media from './media.js';
import './bare.js';                                                            // media.js asks for it with the first picture, which may be added offline
import { editor, roving, STYLES } from './editor.js';
import { Cover, clamp, fitTitle, foot, letters, lid, refresh, say, hush, shut, VH } from './cover.js';
import { mountFace, sprite } from './face.js';
import { artOf, artText, lookOf, nextLook, shot } from './look.js';
import * as Sync from './sync.js';

const app = document.getElementById('app'), html = document.documentElement, $ = (s, r = app) => r.querySelector(s);
const EASE = 'cubic-bezier(.2,.8,.2,1)', CARET = 'writing:caret', NOTE = 'writing:published';
const MORE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.2"/></svg>';
const PIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5.5M4 16l4.6-4.2 7 7M18 3v7M14.500 6.500h7"/></svg>';
const mac = /Mac|iP/.test(navigator.platform), C = mac ? '⌘' : 'Ctrl ';
history.scrollRestoration = 'manual';
let page = null, here = null, next = null;                                      // the open page, what it wants to hear from sync.js, and what the next page says first

/* Where a cover's picture is: in this browser, or on the site. */
const sourceOf = async (hash, print) => await Media.url('media/' + hash, print).catch(() => null) || `/write/api/media/${hash}/${print}`;
/* Gives each picture drawn without an address its own. */
const fill = root => root.querySelectorAll('.shot[data-art]').forEach(async n => { const [hash, print] = n.dataset.art.split(' '); n.style.setProperty('--shot', `url("${await sourceOf(hash, print)}")`) });
/* ================================================= the editor */
const caretIn = id => { try { const c = JSON.parse(localStorage.getItem(CARET)); return c.id === id ? c.at : null } catch { return null } };
function write(id) {
  const piece = Sync.piece(id); document.title = 'Write'; let art = Sync.stateOf(id).art, look = Sync.stateOf(id).look ?? nextLook((Sync.listNow() || []).map(p => p.look || 0));      // a new piece never looks like the last
  page = Cover(app, 'write', `<a class="home" href="/">Home</a><a href="#pieces">Pieces</a><button type="button" class="dots" aria-label="More" aria-expanded="false" aria-controls="more">${MORE}</button><span class="gap"></span>
    <button type="button" class="add" aria-label="Add media: picture or video">${PIC}<span class="word">Add media</span></button><button type="button" class="publish">Publish</button>`,
  `<p class="by"></p><main class="host write" id="write"></main><button type="button" class="turn" aria-label="Cover" title="Change the cover" aria-expanded="false" aria-controls="dress"></button><div class="dress" id="dress" role="toolbar" aria-label="Cover" hidden></div><i class="nib" aria-hidden="true"></i>
    <div class="more" id="more" hidden><button type="button" data-do="blank">New page</button><button type="button" data-do="turn">Change cover</button><a data-do="view">View</a><button type="button" data-do="down">Take down</button><button type="button" data-do="delete">Delete</button>
    <dl><dt>Publish</dt><dd>${C}Enter</dd><dt>Add media</dt><dd>${mac ? '⌥' : 'Alt '}P</dd><dt>Link</dt><dd>${C}K</dd><dt>Highlight</dt><dd>${mac ? '⇧⌘' : 'Ctrl Shift '}H</dd></dl></div>`, '', look);
  const { root, eye } = page, off = new AbortController(), on = (t, e, f, o) => t.addEventListener(e, f, { signal: off.signal, ...o });
  const more = $('.more'), dots = $('.dots'), button = $('.publish'), h1 = () => $('.ink>h1');
  const nib = $('.nib'), host = $('#write'), fine = matchMedia('(hover:hover) and (pointer:fine)').matches;
  const pen = () => {
    const v = ed?.view, sel = v?.state.selection, show = fine && !!v?.hasFocus() && sel.empty && !!sel.$cursor && !v.composing; if (!show) return host.parentNode.classList.remove('nibbed');
    const c = v.coordsAtPos(sel.head), big = sel.$head.parent === v.state.doc.firstChild, fs = big ? parseFloat(getComputedStyle(h1()).fontSize) : 0, h = big ? fs * .665 : Math.max(18, (c.bottom - c.top) * 1.08), w = big ? clamp(fs * .04, 4, 9) : 3, base = root.getBoundingClientRect();
    const o = sel.$head.parentOffset, x = c.left - base.left + (big ? (o ? fs * .035 : -w * 2) : -1.5), y = (c.top + c.bottom) / 2 - base.top - h / 2 + (big ? fs * -.04 : 0);
    nib.className = 'nib' + (big ? ' big' : ''); nib.style.cssText = `width:${w.toFixed(1)}px;height:${h.toFixed(1)}px;transform:translate(${x.toFixed(1)}px,${y.toFixed(1)}px);animation:none`; host.parentNode.classList.add('nibbed'); clearTimeout(pen.t); pen.t = setTimeout(() => nib.style.animation = '', 60);
    if (v.nodeDOM(sel.$head.before(1))?.getAnimations().length) { cancelAnimationFrame(pen.f); pen.f = requestAnimationFrame(pen) }      // a picture landing above slides this line down
  };
  let ed = null, pics = 0, title = null, keyed = 0, landed = -1e4, pressed = 0, quietT = 0, ready = false, slide = 0, quick = false, chosen = null, publishing = false, leaving = false;
  /* The page moves between sentences, not during them, and only when the caret has sunk low. The cover stays for the first few lines, then closes to its band. */
  const halt = () => { cancelAnimationFrame(slide); slide = 0 };
  const glide = (to, ms = 320) => {
    halt(); const from = scrollY; to = clamp(to, 0, html.scrollHeight - innerHeight); if (Math.abs(to - from) < 2) return;
    if (quick || still() || Math.abs(to - from) > innerHeight * 1.6) return scrollTo({ top: to, behavior: 'instant' });
    const t0 = performance.now(), f = n => { const t = clamp((n - t0) / ms, 0, 1); scrollTo({ top: from + (to - from) * (1 - (1 - t) ** 3), behavior: 'instant' }); slide = t < 1 ? requestAnimationFrame(f) : 0 }; slide = requestAnimationFrame(f);
  };
  const follow = v => {
    const s = v.state.selection, $h = s.$head; if (s.node) return false; if (slide || performance.now() - landed < 600) return true;
    const c = v.coordsAtPos(s.head), H = window.visualViewport?.scale < 1.02 ? visualViewport.height : innerHeight, shut = page.H - page.strip;
    if ($h.parent === v.state.doc.firstChild) { if (c.top < 8 || c.bottom > H - 8) glide(0); return true }
    const pause = !$h.parentOffset || /[.!?…]["'”’)]*\s$/.test($h.parent.textBetween(Math.max(0, $h.parentOffset - 4), $h.parentOffset, null, '\n'));
    if (c.bottom > H * .8 || pause && c.bottom > H * (scrollY < shut ? .72 : .64)) { const to = scrollY + c.top - H * .44; glide(scrollY < shut && c.bottom + scrollY - shut < H * .7 ? shut : to, scrollY < shut ? 420 : 320) }
    else if (c.top < page.strip + 12) glide(scrollY + c.top - H * .34);
    return true;
  };
  const refit = () => { if (h1()) fitTitle(page, h1()) };
  const isLive = () => Sync.stateOf(piece.id).state !== 'draft', blank = () => { const d = ed.get(); return !d.title && !d.body };
  const label = () => { button.textContent = publishing ? isLive() ? 'Updating…' : 'Publishing…' : isLive() ? 'Update' : 'Publish'; publishing ? button.setAttribute('aria-disabled', 'true') : button.removeAttribute('aria-disabled') };
  const named = () => { if (!leaving && location.hash !== '#' + piece.id && !blank()) history.replaceState(null, '', '#' + piece.id) };      // a blank page has no address until there is something in it
  ed = window.ed = editor(host, {
    draft: piece, focus: null, label: 'Your piece', placeholder: { title: 'Title', body: 'Write here.' },
    onChange() {
      const t = h1()?.textContent; if (t !== title) { title = t; refit() }
      const now = root.querySelectorAll('.ink>.media').length; if (ready && now > pics) { landed = performance.now(); halt(); requestAnimationFrame(() => requestAnimationFrame(arrived)) } pics = now; if (ready) named();
    },
    onState(s) {
      if (s.typing) { if (!keyed) keyed = performance.now(); else if (performance.now() - keyed > 350) root.classList.add('hush'); clearTimeout(quietT); quietT = setTimeout(wake, 3200) } else keyed = 0;
      if (s.caret && document.activeElement === ed?.view?.dom && s.media == null) page.see(s.caret.left, s.caret.top + s.caret.height / 2);
      pen(); if (s.media != null && s.media !== chosen) requestAnimationFrame(() => { const t = $('.sel .ink-tools>div')?.getBoundingClientRect(); if (t?.height && t.top < page.strip + 4) glide(scrollY + t.top - page.strip - 14, 240) }); chosen = s.media;      // the picture's controls never sit under the band
    },
  });
  const wake = () => { clearTimeout(quietT); root.classList.remove('hush'); keyed = 0 };
  /* A picture lands: the eye finds it, and it settles into the page. */
  function arrived() {
    if (window.ed !== ed) return; const v = ed.view, c = v.coordsAtPos(v.state.selection.head), f = $('.ink>.media.sel') || (() => { const y = c.top; return [...root.querySelectorAll('.ink>.media')].filter(m => m.getBoundingClientRect().top < y).at(-1) })(); if (!f) return;
    const b = f.getBoundingClientRect(); page.see(b.left + b.width / 2, b.top + b.height / 2); setTimeout(() => eye.blink(), 260);
    /* Show the whole picture if the line after it can stay in sight. */
    const reveal = () => { if (!f.isConnected) return; const c = v.coordsAtPos(v.state.selection.head), t = f.getBoundingClientRect().top - page.strip - 26, l = c.bottom - VH + 44; if (t < 0 || l > 0) scrollBy({ top: Math.max(t, l), behavior: 'instant' }) };
    reveal(); const since = pressed; setTimeout(() => window.ed === ed && pressed === since && reveal(), 200);
    if (!still()) f.querySelector('.box')?.animate([{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: EASE });
  }
  ed.view.setProps({ handleScrollToSelection: follow });
  /* Where the caret is, not counting blank lines, which the Markdown does not keep. Saved with the words, because a tab can close without a goodbye. */
  const spot = () => { if (!ed || blank()) return; const { doc, selection } = ed.view.state, at = selection.head; let none = 0; doc.forEach((n, pos, i) => { if (i && pos < at && n.type.name === 'p' && !n.textContent.trim()) none += Math.min(n.nodeSize, at - pos) }); try { localStorage.setItem(CARET, JSON.stringify({ id: piece.id, at: at - none })) } catch {} };
  const keeper = saver(ed, { __proto__: piece, set: d => { const ok = piece.set({ ...d, look, art }); spot(); return ok } }); piece.flush = keeper.flush; piece.busy = ed.busy; piece.onRemoteChange(d => ed.set(d));
  /* A picture takes a moment to be taken in. Publishing or leaving waits for it, so it is never left behind. */
  let due = 0, n = 0; const waits = [], settled = f => {
    if (!ed.busy()) return f(); waits.push(f); n = 0;
    due ||= setInterval(() => { if (ed.busy()) return void (++n === 8 && say('Still adding your picture or video.')); clearInterval(due); due = 0; waits.splice(0).forEach(f => f()) }, 60);
  };
  page.idle = () => { leaving = true; return new Promise(settled) };
  on(document, 'click', e => { const a = e.target.closest?.('a[href]'); if (a && !a.closest('.ink') && !e.ctrlKey && !e.metaKey && !e.shiftKey && ed.busy()) { e.preventDefault(); e.stopImmediatePropagation(); settled(() => a.click()) } }, { capture: true });

  /* ----- publishing: the words and files go up, that exact version goes live, the lid closes and the public page opens ----- */
  const publish = () => {
    menu(false); if (publishing) return;
    if (!ed.get().title.trim()) { glide(0); ed.focus('title'); eye.blink(); return say('Add a title to publish.') }
    publishing = true; label(); hush(); settled(send);
  };
  async function send() {
    const slow = setTimeout(() => Sync.uploading(piece.id) && say(isLive() ? 'Your changes go live when your pictures and videos have uploaded.' : 'This goes live when your pictures and videos have uploaded.'), 1200);
    try {
      const { slug, url, again } = await Sync.publish(piece.id); if (window.ed !== ed) return;
      try { sessionStorage.setItem(NOTE, JSON.stringify({ id: piece.id, slug, again })) } catch {}
      hush(); ed.view.dom.blur(); eye.lid(1, 60); shut(() => { location.href = url }, true);
    } catch (e) {
      if (window.ed !== ed) return; publishing = false; label();
      const yet = isLive() ? 'so your changes aren’t live yet' : 'so this isn’t published yet';
      if (e.unsure) say(`Can’t reach the site, so ${isLive() ? 'your changes may not be live' : 'this may not be published'} yet. Your words are kept in this browser.`);
      else if (e.kind === 'out') signedOut(`Signed out, ${yet}. Your words are kept in this browser.`);
      else say(({
        title: 'Add a title to publish.', missing: `A picture or video couldn’t be uploaded, ${yet}. Remove it or add it again.`, size: `This piece is too long for the site, ${yet}. Your words are kept in this browser.`,
        changed: `This piece was changed somewhere else, ${yet}. Here is the newest version.`, split: 'This piece was also changed somewhere else. Your version is now a separate draft, and isn’t published yet.', gone: 'This piece was deleted somewhere else.',
      })[e.kind] || `Can’t reach the site, ${yet}. Your words are kept in this browser.`);
      if (!e.kind) throw e;
    } finally { clearTimeout(slow) }
  }

  /* ----- the cover: its colours, and a picture in place of the portrait. A blank page keeps them for when there are words to go with them. ----- */
  const mine = page, tools = $('.dress'), face = $('.turn'), keepCover = () => { keeper.flush(); if (!blank()) { const { title, body } = piece.get(); piece.set({ title, body, look, art }); label() } };
  const turn = () => { page.wear(look = lookOf(look + 1).n); keepCover() };
  let asked = 0; const picture = async to => { const n = ++asked, a = artOf(to), src = a && await sourceOf(a.hash, a.print); if (n !== asked || window.ed !== ed) return; art = to; page.picture(art, src); if (!tools.hidden) tool() };
  const wear = async to => { await picture(to); if (art === to && window.ed === ed) keepCover() };
  /* A picture is taken in and its copy made before anything is kept, so a cover is never half there. */
  let taking = 0; const busy = ed.busy; ed.busy = piece.busy = () => taking > 0 || busy();
  const printAs = async (a, print) => {
    taking++; const slow = setTimeout(() => tools.querySelector(`[data-k=${print}]`)?.setAttribute('aria-busy', 'true'), 120);
    try { if (await Media.make('media/' + a.hash, print)) await wear(artText({ ...a, print })); else say('This browser couldn’t apply that style.') } finally { clearTimeout(slow); taking--; tools.querySelector('[aria-busy]')?.removeAttribute('aria-busy') }
  };
  const bring = async files => {
    const file = files[0]; if (!file) return; const was = artOf(art); taking++; const slow = setTimeout(() => say('Adding your picture…', null, null, true), 500);
    try {
      const { ref, facts } = await Media.store(file); clearTimeout(slow); hush(); if (window.ed !== ed) return;
      if (/^video/.test(facts.type) || facts.fixed) return say('A cover needs a still picture, like a JPEG or PNG.');
      await printAs({ hash: ref.slice(6), x: 50, y: 50 }, was?.print || 'dots'); dressing(true);
    } catch (e) { clearTimeout(slow); say(e instanceof Media.Refusal ? e.message : 'That file couldn’t be read, so it wasn’t added.') } finally { taking-- }
  };
  const chooser = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' }); chooser.onchange = () => { bring([...chooser.files]); chooser.value = '' };
  const tool = () => {
    const a = artOf(art), had = tools.contains(document.activeElement) && document.activeElement.dataset.k, rows = a ? [[['clear', 'Original'], ...STYLES], [['colors', 'Change colors'], ['add', 'Replace'], ['none', 'Remove']]] : [[['colors', 'Change cover'], ['add', 'Add picture']]];
    tools.innerHTML = rows.map(r => r.map(([k, name]) => `<button type="button" data-k="${k}" tabindex="-1"${a && r === rows[0] ? ` aria-pressed="${k === a.print}"` : ''}>${name}</button>`).join('')).join('<i></i>');
    const to = tools.querySelector(`[data-k=${had || a?.print || 'colors'}]`) || tools.firstChild; to.tabIndex = 0; if (had) to.focus({ preventScroll: true }); face.classList.toggle('held', !!a); face.title = a ? 'Drag to move the picture' : 'Change the cover';
  };
  const dressing = (v, focus) => {
    if (tools.hidden === !v) return; if (v) { tool(); wake() } const inside = tools.contains(document.activeElement); tools.hidden = !v; face.setAttribute('aria-expanded', v); face.classList.toggle('open', v);
    if (v) { if (!still()) tools.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: EASE }); if (focus) tools.querySelector('[tabindex="0"]').focus({ preventScroll: true }) } else if (inside) face.focus({ preventScroll: true });
  };
  roving(tools, () => dressing(false));
  on(tools, 'click', e => {
    const k = e.target.closest('[data-k]')?.dataset.k, a = artOf(art); if (!k || taking) return;
    if (k === 'colors') turn(); else if (k === 'add') chooser.click(); else if (k === 'none') { const was = art; wear(''); say('Picture removed.', 'Undo', () => window.ed === ed && wear(was)) } else printAs(a, k);
  });
  /* Dragging the picture chooses which part of it shows, and so do the arrow keys. */
  let grip = null, slid = false; const slideTo = (x, y) => { const a = artOf(art); if (!a) return; const to = { ...a, x: Math.round(clamp(x, 0, 100)), y: Math.round(clamp(y, 0, 100)) }, n = $('.art .shot'); art = artText(to); n?.style.setProperty('--x', to.x + '%'); n?.style.setProperty('--y', to.y + '%') };
  on(face, 'pointerdown', e => {
    slid = false; const a = artOf(art), f = a && Media.factsOf('media/' + a.hash), b = $('.art .shot')?.getBoundingClientRect(); if (!f || e.button || e.pointerType === 'touch' && tools.hidden) return;
    const k = Math.max(b.width / f.w, b.height / f.h); grip = { x: e.clientX, y: e.clientY, a, over: [f.w * k - b.width, f.h * k - b.height] }; face.setPointerCapture(e.pointerId);
  });
  on(face, 'pointermove', e => { if (!grip) return; const dx = e.clientX - grip.x, dy = e.clientY - grip.y; if (!slid && Math.hypot(dx, dy) < 5) return; slid = true; const go = (at, d, over) => over > 1 ? at - d / over * 100 : at; slideTo(go(grip.a.x, dx, grip.over[0]), go(grip.a.y, dy, grip.over[1])) });
  for (const k of ['pointerup', 'pointercancel']) on(face, k, () => { if (grip && slid) keepCover(); grip = null });
  on(face, 'keydown', e => { const d = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key], a = artOf(art); if (!d || !a || e.ctrlKey || e.metaKey || e.altKey) return; e.preventDefault(); slideTo(a.x + d[0], a.y + d[1]); keepCover() });
  /* Dropped on the cover, a picture is the cover's. Anywhere else it goes into the words. */
  const over = e => [...(e.dataTransfer?.types || [])].includes('Files') && e.target === face;
  on(window, 'dragover', e => { const v = over(e); face.classList.toggle('drop', v); if (v) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; page.see(e.clientX, e.clientY) } }, { capture: true });
  on(window, 'dragleave', e => { if (!e.relatedTarget) face.classList.remove('drop') }, { capture: true });
  on(window, 'drop', e => { face.classList.remove('drop'); if (over(e)) { e.preventDefault(); e.stopPropagation(); bring([...e.dataTransfer.files]) } }, { capture: true });
  if (art) picture(art);

  /* ----- the three dots ----- */
  const menu = v => {
    if (more.hidden === !v) return; if (v) { const { slug } = Sync.stateOf(piece.id), live = isLive(), a = $('[data-do=view]', more); $('[data-do=blank]', more).hidden = blank(); $('[data-do=down]', more).hidden = a.hidden = !live; if (live) a.href = '/writing/' + encodeURIComponent(slug); $('[data-do=delete]', more).hidden = live || blank() && !Sync.stateOf(piece.id).saved }
    more.hidden = !v; dots.setAttribute('aria-expanded', v); if (v) { if (!still()) more.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 150, easing: EASE }) } else if (more.contains(document.activeElement)) dots.focus();
  };
  let acting = false; const act = async (f, not) => { if (acting || publishing) return; acting = true; try { await f() } catch (e) { failed(e, not) } finally { acting = false } };
  on($('.add'), 'click', () => ed.pick()); on(button, 'click', publish); on(face, 'click', e => { if (slid) return void (slid = false); dressing(tools.hidden, !e.detail) }); on(dots, 'click', () => menu(more.hidden));
  on(more, 'click', e => {
    const k = e.target.closest('[data-do]')?.dataset.do; if (!k) return; menu(false);
    if (k === 'turn') { glide(0); dressing(true, true) }
    if (k === 'blank') settled(() => { location.hash = 'new' });
    if (k === 'down') act(async () => { await Sync.takeDown(piece.id); refresh(); say('Taken down. Only you can see it now.') }, 'it’s still live');
    if (k === 'delete') settled(() => act(async () => { const { id } = piece; bringBack(id, await Sync.remove(id)) }, 'this wasn’t deleted'));
  });
  on(document, 'pointerdown', e => { if (e.pointerType === 'touch' && !e.target.closest('.bar')) wake(); if (!more.hidden && !e.target.closest('.more,.dots')) menu(false); if (!tools.hidden && !e.target.closest('.dress,.turn,.say,.more,.dots')) dressing(false) });
  on(document, 'pointermove', e => { if (e.pointerType === 'touch') return; if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) wake(); if (!ed.state?.typing) page.see(e.clientX, e.clientY) });
  for (const k of ['paste', 'drop']) on(document, k, e => { if ((e.clipboardData || e.dataTransfer)?.files?.length) { landed = performance.now(); halt() } }, { capture: true });
  for (const k of ['wheel', 'touchmove', 'pointerdown']) on(window, k, halt, { passive: true });
  on(document, 'dragover', e => page.see(e.clientX, e.clientY), { capture: true, passive: true });
  on(document, 'keydown', e => {
    pressed++;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); if (!e.repeat) publish() }
    if (e.key === 'Escape') { wake(); menu(false); dressing(false) }
  }, { capture: true });
  const t = setInterval(() => { if (!document.hidden && !ed.state?.typing && scrollY < page.H / 2) eye.blink() }, 7000);
  title = h1()?.textContent; pics = root.querySelectorAll('.ink>.media').length; label(); refit(); ready = true; named(); page.settled = () => ed.measure();
  if (blank()) ed.focus('title');
  else if (fine) page.start = () => { quick = true; ed.focus(clamp(caretIn(id) ?? 1e9, 1, ed.view.state.doc.content.size - 1)); quick = false; page.place(); ed.measure() };
  for (const k of ['beforeunload', 'pagehide']) on(window, k, () => { keeper.flush(); spot() });      // words first: a caret further on than they reach would be wrong
  /* Back from the public page, which the browser may have kept this one behind. */
  on(window, 'pageshow', e => { if (e.persisted) { publishing = false; label(); eye.lid(0, 130) } });
  const ro = new ResizeObserver(() => pen()); ro.observe($('.ink')); on(document, 'selectionchange', () => requestAnimationFrame(pen)); on(document, 'focusin', pen); on(document, 'focusout', () => requestAnimationFrame(pen));
  page.refit = () => { refit(); ed.measure() }; on(window, 'resize', () => requestAnimationFrame(() => ed?.measure()));
  here = {
    refused: ({ hash }) => settled(() => ed.view.state.doc.forEach((n, pos) => { if (Media.real(n.attrs.src) === 'media/' + hash) ed._note(pos + n.nodeSize, 'The site can’t take this file, so it can’t be published. Remove it or try another copy.') })),
    state: () => { label(); const s = Sync.stateOf(piece.id); if (s.look != null && s.look !== look) page.wear(look = s.look); if (s.saved && s.art !== art && !taking && !grip) picture(s.art) }, gone: () => { next = ['This piece was deleted somewhere else.']; location.replace('#pieces') },
    split: d => { named(); label(); if (!publishing) say(d.gone ? 'This piece was deleted somewhere else, so your version is now a new draft.' : 'This piece was also changed somewhere else, so your version is now a separate draft.') },
  };
  page.undo.push(() => { mine.settled = null; spot(); off.abort(); halt(); ro.disconnect(); clearInterval(t); clearInterval(due); clearTimeout(quietT); keeper.destroy(); piece.close(); ed.destroy(); window.ed = null });
}
/* Deleted. Undo lasts as long as the line that offers it. */
function bringBack(id, undo) {
  const back = () => undo().then(() => { location.hash = id }, e => { if (e.kind === 'out') failed(e, 'this is still deleted'); else say('Can’t reach the site, so this is still deleted.', 'Try again', back) });
  next = ['Deleted.', 'Undo', back]; location.hash = 'pieces';
}

/* ================================================= the author's list */
const WORD = { draft: 'Draft', live: 'Live', edited: 'Edited' }, date = t => new Date(t).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
/* A piece with no title goes by its first words. */
const nameOf = p => { const t = p.title.trim() || p.opening || 'Untitled'; return p.title.trim() || t.length <= 48 ? t : (/^.{1,48}(?=\s)/.exec(t)?.[0] || t.slice(0, 48)) + '…' };
function pieces(got) {
  document.title = 'Pieces'; let shown = '';
  page = Cover(app, 'index', '<a class="home" href="/">Home</a><a aria-current="page" href="#pieces">Pieces</a><span class="gap"></span><a href="#new">New</a>', `<main class="host"><h1 class="vh">Pieces</h1>
    <a class="cover-link"><h2 class="name"></h2></a><p class="by"></p></main>`, sprite() + '<div class="lids"></div>' + foot(), (got || Sync.listNow())?.[0]?.look); mountFace($('.peek'), 'var(--spot)');
  const p = page, link = $('.cover-link'), name = $('.name'), by = $('.by'), list = $('.lids');
  const fillIn = (all = Sync.listNow() || []) => {
    const was = shown; shown = JSON.stringify(all); if (shown === was) return; const [first, ...rest] = all;
    link.href = '#' + (first?.id || 'new'); name.textContent = first ? nameOf(first) : 'Pieces'; by.innerHTML = first ? `<span>${WORD[first.state]}</span><span>${date(first.updatedAt)}</span>` : '<span>Nothing here yet.</span>';
    list.innerHTML = rest.map(p => lid({ href: '#' + p.id, title: esc(nameOf(p)), line: `<span>${WORD[p.state]}</span><span>${date(p.updatedAt)}</span>`, look: p.look, art: shot(p.art, p.look) })).join('');
    html.style.setProperty('--paper', rest.length ? lookOf(rest[0].look).ink.cover : '#14151b'); p.wear(first?.look || 0); p.picture(first?.art || ''); fill(app); p.refit?.();
  };
  page.refit = () => fitTitle(p, name); fillIn(got); page.refit(); page.eye.look(-.35, .1);
  const off = new AbortController(), t = setInterval(() => { if (!document.hidden && scrollY < p.H / 2) p.eye.blink() }, 7000);
  addEventListener('pointermove', e => { if (e.pointerType !== 'touch' && !still()) p.see(e.clientX, e.clientY) }, { signal: off.signal, passive: true });
  const fresh = () => Sync.list().then(all => page === p && fillIn(all), e => page === p && e.kind === 'out' && signedOut()); document.addEventListener('visibilitychange', () => document.hidden || fresh(), { signal: off.signal }); if (!got) fresh();
  here = { fill: fillIn, state: () => fillIn(), split: d => { fillIn(); moved(d) } }; page.undo.push(() => { off.abort(); clearInterval(t); html.style.removeProperty('--paper') });
}

/* ================================================= what sync.js has to say */
const signedOut = (text = 'Signed out. Your words are kept in this browser.') => say(text, 'Sign in', () => location.reload(), true);      // Cloudflare Access asks for a new sign-in on the way back in
const failed = (e, not) => { if (e.kind === 'out') signedOut(`Signed out, so ${not}. Your words are kept in this browser.`); else if (e.kind === 'live') say('This piece is live. Take it down before you delete it.'); else if (e.kind === 'away') say(`Can’t reach the site, so ${not}.`); else if (!e.kind) throw e };
const moved = d => say(`“${d.title.trim() || 'Untitled'}” was ${d.gone ? 'deleted' : 'also changed'} somewhere else, so this browser’s version is now a separate draft.`);
function tell(what, d = {}) {
  if (what === 'away') say(Sync.atRisk() ? 'Can’t reach the site, and this browser has no room left. Keep this tab open to keep your words.' : 'Can’t reach the site. Your words are kept in this browser.');
  else if (what === 'out') signedOut();
  else if (what === 'files') say(`Your pictures and videos aren’t on the site yet. ${Media.lasting ? 'They’re kept in this browser.' : 'Keep this tab open until they are.'}`);
  else if (what === 'back') say('Saved to the site.');
  else if (what === 'size') say('This piece is too long for the site. Your words are kept in this browser.');
  else if (what === 'split' && !d.open) (here?.fill ? here.split : moved)(d);
  else if (what !== 'gone' || d.open) here?.[what]?.(d);
}

/* ---------- getting about: #pieces, #new, or a piece's id; nothing means the piece last worked on, else the newest draft, else a blank page ---------- */
let turns = 0;
async function go() {
  const turn = ++turns, hash = location.hash.slice(1); let id = Sync.isId(hash) ? hash : null, got, lost = '';
  if (hash === 'pieces') { got = Sync.listNow(); if (!got) got = await Sync.list().catch(e => { lost = e.kind; return [] }); else got = undefined }
  else {
    if (!id && hash !== 'new') { id = Sync.last(); if (!id) id = (Sync.listNow() || await Sync.list().catch(e => { lost = e.kind; return [] })).find(p => p.state === 'draft')?.id }
    if (id && !Sync.has(id)) {
      const there = await Sync.fetchPiece(id).catch(e => { lost = e.kind; return null });
      if (turn !== turns) return; if (there === false) { if (!hash) return go(); next = ['This piece was deleted.']; return location.replace('#pieces') } if (!there) id = null;
    } else if (id) setTimeout(() => Sync.round(true));                          // shown at once from this browser, then checked against the site
  }
  if (hash !== 'pieces' && !id) await Promise.race([Sync.list().catch(() => {}), new Promise(ok => setTimeout(ok, 500))]);      // which covers are taken, if the site says so soon enough
  if (page?.idle) await page.idle();                                            // a picture on its way in is never left behind
  if (turn !== turns) return; hush(); page?.leave(); page = here = null;
  hash === 'pieces' ? pieces(got) : write(id || Sync.newId());
  scrollTo({ top: 0, behavior: 'instant' }); page.place(); page.start ? page.start() : page.rise();
  if (next) { say(...next); next = null }
  if (lost === 'out' || Sync.signedOut()) signedOut(); else if (lost) say(hash === 'pieces' ? 'Can’t reach the site, so your pieces can’t be listed.' : id || !hash ? 'Can’t reach the site. You can write here, and it will be saved when the site is back.' : 'Can’t reach the site, so this piece can’t be opened. This is a new page.');
}

Media.elsewhere((hash, part) => `/write/api/media/${hash}/${part}`); Media.onStored(Sync.takeFile);
const started = Sync.start({ tell, stored: Media.stored, know: Media.know });
addEventListener('hashchange', go); addEventListener('beforeunload', e => { if (Sync.atRisk() || window.ed?.busy() || !Media.lasting && Sync.uploading()) e.preventDefault() });
Promise.all([letters(true), started]).then(go);
