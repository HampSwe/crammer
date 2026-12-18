import { h } from './dom.js';
import { store, load, save, watchStatus } from './store.js';
import * as D from './dates.js';
import { renderDashboard } from './dashboard.js';
import { renderCourse, leaveEditor } from './course.js';
import { renderNewCourse } from './editor.js';
import { renderIntro } from './intro.js';
import { renderArchive } from './archive.js';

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

function drawTabs() {
  const course = currentCourse();
  tabs.replaceChildren(
    h('a', { href: '#/', class: course || addingCourse() || about() || archive() ? '' : 'active' }, 'Dashboard'),
    ...store.courses.map(c => h('a', {
      href: `#/course/${encodeURIComponent(c.id)}`,
      class: c === course ? 'active' : '',
    }, h('i', { class: 'dot', style: `background:${c.color}` }), c.name)),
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
