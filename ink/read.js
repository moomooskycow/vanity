/* Brings a page the server drew to life where it stands: the cover, the eye and the fitted title, and in a piece its pictures, loops and players. */
import { Cover, fitTitle, letters, refresh, say } from './cover.js';
import { mountFace } from './face.js';
import { reduced } from './ink.js';
import * as Media from './media.js';
import { wake } from './reader.js';

const app = document.querySelector('#app'), view = app.dataset.view, $ = s => app.querySelector(s), title = $('.ink>h1,.name');
Media.elsewhere((hash, part) => `/writing/media/${hash}/${part}`, true);
for (const t of app.querySelectorAll('time[datetime*=T]')) t.textContent = new Date(t.dateTime).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

await letters(false, view === 'read');
const open = getComputedStyle($('.hill')).opacity === '1';                      // the page did not wait for its script: leave what is being read where it is
const page = Cover(app, view), piece = view === 'read' ? wake($('.host')) : null;
page.refit = () => { fitTitle(page, title); piece?.measure() }; page.settled = () => piece?.measure();
page.refit(); page.eye.look(-.35, piece ? .5 : .1);
const last = $('.peek') && mountFace($('.peek'), 'var(--spot)');
if (!open && scrollY < 1) page.rise();

/* A browser that has been used to write gets a way back in. What it holds already says which piece this is. */
try {
  const door = $('[data-author]'), held = k => JSON.parse(localStorage.getItem(k)), slug = decodeURIComponent(location.pathname).split('/').at(-1);
  const KEY = 'writing:piece:', mine = [...held('writing:list') || [], ...Object.keys(localStorage).filter(k => k.startsWith(KEY)).map(k => ({ id: k.slice(KEY.length), slug: held(k).slug }))], p = piece && mine.find(p => p.slug === slug);
  if (mine.length && door) { door.hidden = false; if (p) { door.textContent = 'Edit'; door.href = '/write#' + p.id } }
} catch {}

/* The author has just published this, in this tab. */
if (piece) try {
  const note = JSON.parse(sessionStorage.getItem('writing:published')); sessionStorage.removeItem('writing:published');
  if (note?.slug === decodeURIComponent(location.pathname).split('/').at(-1)) refresh(), setTimeout(() => say(note.again ? 'Updated.' : 'Published.', 'Edit', () => { location.href = '/write#' + note.id }), 900);
} catch {}

addEventListener('pointermove', e => { if (e.pointerType === 'touch' || reduced()) return; page.see(e.clientX, e.clientY); last?.look(e.clientX, e.clientY) }, { passive: true });
setInterval(() => { if (!document.hidden && scrollY < page.H / 2) page.eye.blink() }, 7000);
