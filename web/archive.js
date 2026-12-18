import { h } from './dom.js';
import { store, cstate, setArchived } from './store.js';
import * as D from './dates.js';
import { computePlan } from './plan.js';
import { meters, deleteCourse } from './widgets.js';

/** The archive: courses that are kept but left out of the dashboard and the plan. */
export function renderArchive(root) {
  const today = D.today();
  const changed = () => dispatchEvent(new Event('crammer:courses'));
  const row = course => {
    const { totals } = computePlan(course, cstate(course.id), store.state, today);
    return h('tr', {},
      h('td', {}, h('a', { href: `#/course/${encodeURIComponent(course.id)}` },
        h('i', { class: 'dot', style: `background:${course.color}` }), course.name)),
      h('td', {}, totals.pages || totals.exercises ? meters(course, totals) : h('span', { class: 'muted' }, 'empty')),
      h('td', { class: 'row-actions' },
        h('button', { onclick: () => setArchived(course, false).then(changed, e => alert(e.message)) }, 'Restore'),
        h('button', { class: 'link', onclick: () => deleteCourse(course).then(gone => gone && changed()) }, 'delete')));
  };
  root.replaceChildren(h('div', {},
    h('div', { class: 'course-head' }, h('h2', {}, 'Archive')),
    h('p', { class: 'muted' },
      'Archived courses are left out of the dashboard, the calendar and the plan. Everything you recorded for them is kept, ',
      'and restoring a course brings it back as it was.'),
    store.archived.length
      ? h('table', { class: 'today' },
          h('thead', {}, h('tr', {}, ['Course', 'Progress', ''].map(t => h('th', {}, t)))),
          h('tbody', {}, store.archived.map(row)))
      : h('p', {}, 'Nothing is archived. Use Archive on the page of a course to put it here.')));
}
