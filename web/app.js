import { h } from './dom.js';
import { store, load, save, watchStatus, moveCourse } from './store.js';
import * as D from './dates.js';
import { renderDashboard } from './dashboard.js';
import { renderCourse, leaveEditor } from './course.js';
import { renderNewCourse } from './editor.js';
import { renderIntro } from './intro.js';
import { renderArchive } from './archive.js';
import { renderTransfer } from './transfer.js';
import { renderSettings } from './settings.js';

const view = document.getElementById('view');
const tabs = document.getElementById('tabs');
const status = document.getElementById('status');
let shownOn = null;

// Light and dark: the button switches, and the choice is remembered in this browser.
const themeButton = document.getElementById('theme');
function showTheme() {
  // The moon and the sun are both in the page; the stylesheet shows the one that fits.
  const label = document.documentElement.dataset.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  themeButton.title = label;
  themeButton.setAttribute('aria-label', label);
}
themeButton.addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('theme', theme); } catch { /* not remembered, then */ }
  showTheme();
});
showTheme();

watchStatus((text, problem) => {
  status.textContent = text;
  status.classList.toggle('problem', !!problem);
});

function currentCourse() {
  const id = decodeURIComponent(location.hash.match(/^#\/course\/(.+)$/)?.[1] || '');
  return [...store.courses, ...store.archived].find(c => c.id === id);
}

const addingCourse = () => location.hash === '#/new';
const about = () => location.hash === '#/about';
const archive = () => location.hash === '#/archive';
const transfer = () => location.hash === '#/transfer';
const settings = () => location.hash === '#/settings';

// The course tabs can be put in another order: by dragging one onto another,
// or with Alt and the left or right arrow key on the tab that has the focus.
let dragged = null; // the id of the course whose tab is being dragged

function reorder(id, beforeId) {
  moveCourse(id, beforeId);
  dispatchEvent(new Event('crammer:courses'));
}

function courseTab(c, course) {
  const ids = () => store.courses.map(x => x.id);
  const clear = () => tabs.querySelectorAll('.drop-before, .drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after'));
  // Dropping on the left half of a tab puts the course before it, on the right half after it.
  const after = (e, el) => { const r = el.getBoundingClientRect(); return e.clientX > r.left + r.width / 2; };
  const tab = h('a', {
    href: `#/course/${encodeURIComponent(c.id)}`,
    class: c === course ? 'active' : '',
    draggable: true,
    title: 'Drag to change the order',
    ondragstart: e => {
      dragged = c.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', c.name);
    },
    ondragend: () => { dragged = null; clear(); },
    ondragover: e => {
      if (!dragged || dragged === c.id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      clear();
      tab.classList.add(after(e, tab) ? 'drop-after' : 'drop-before');
    },
    ondragleave: () => tab.classList.remove('drop-before', 'drop-after'),
    ondrop: e => {
      if (!dragged || dragged === c.id) return;
      e.preventDefault();
      const id = dragged, rest = ids().filter(x => x !== id);
      dragged = null;
      reorder(id, after(e, tab) ? rest[rest.indexOf(c.id) + 1] ?? null : c.id);
    },
    onkeydown: e => {
      if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      const order = ids(), at = order.indexOf(c.id), to = at + (e.key === 'ArrowLeft' ? -1 : 1);
      if (to < 0 || to >= order.length) return;
      order.splice(at, 1);
      order.splice(to, 0, c.id);
      reorder(c.id, order[to + 1] ?? null);
      tabs.querySelector(`a[href="#/course/${encodeURIComponent(c.id)}"]`)?.focus();
    },
  }, h('i', { class: 'dot', style: `background:${c.color}` }), c.name);
  return tab;
}

function drawTabs() {
  const course = currentCourse();
  tabs.replaceChildren(
    h('a', { href: '#/', class: course || addingCourse() || about() || archive() || transfer() || settings() ? '' : 'active' }, 'Dashboard'),
    ...store.courses.map(c => courseTab(c, course)),
    h('a', { href: '#/new', class: addingCourse() ? 'add active' : 'add', title: 'Add a course' }, '+'),
  );
  document.title = course ? `${course.name} · Crammer` : 'Crammer';
}

function route() {
  shownOn = D.today();
  const course = currentCourse();
  drawTabs();
  if (!store.state.introSeen || about()) {
    // The explanation comes first on the very first visit, whatever page was asked for.
    const firstVisit = !store.state.introSeen;
    renderIntro(view, () => {
      if (firstVisit) {
        store.state.introSeen = true;
        save();
      }
      if (about()) location.hash = '#/';
      else route();
    }, firstVisit);
  } else if (course) renderCourse(view, course);
  else if (addingCourse()) renderNewCourse(view);
  else if (archive()) renderArchive(view);
  else if (transfer()) renderTransfer(view);
  else if (settings()) renderSettings(view);
  else renderDashboard(view);
}

addEventListener('hashchange', () => { leaveEditor(); route(); scrollTo(0, 0); });
// Views announce changes that reach beyond themselves: a renamed or recoloured
// course (tabs), or courses added and removed (everything).
addEventListener('crammer:tabs', drawTabs);
addEventListener('crammer:courses', route);
// A tab left open overnight shows the new day when you come back to it.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && shownOn && shownOn !== D.today()) route();
});

/** Tell the user that the running server is older than the program on disk. */
function askForRestart() {
  const dialog = h('dialog', {});
  dialog.append(h('div', { class: 'dialog-body' },
    h('h2', {}, 'Restart Crammer'),
    h('p', {}, 'The program has been updated since it was started, and what is running is still the old version. ',
      'Some things will not work until you restart it:'),
    h('ol', {},
      h('li', {}, 'Go to the terminal window where Crammer is running and press Ctrl+C.'),
      h('li', {}, 'Start it again: ', h('code', {}, 'python server.py')),
      h('li', {}, 'Reload this page.')),
    h('p', { class: 'muted' }, 'If a coding agent started Crammer for you, just ask it to restart the server.'),
    h('p', { class: 'dialog-foot' },
      h('button', { class: 'link', onclick: () => dialog.close() }, 'not now'),
      h('button', { onclick: () => location.reload() }, 'Reload'))));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

load().then(() => {
  route();
  if (store.restart) askForRestart();
}, err => {
  view.replaceChildren(h('p', { class: 'problem' }, `Could not load the data: ${err.message}`));
});
