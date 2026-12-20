import { h } from './dom.js';
import { store, save } from './store.js';

/** The settings that hold for all courses. What belongs to one course is set on its page. */
export function renderSettings(root) {
  const { state } = store;
  root.replaceChildren(h('div', { class: 'settings' },
    h('div', { class: 'course-head' }, h('h2', {}, 'Settings')),
    h('label', {},
      h('input', {
        type: 'checkbox',
        checked: state.roundPerDay !== false,
        onchange: e => {
          // Rounding is what the plan does when nothing is said, so only switching it off is stored.
          if (e.target.checked) delete state.roundPerDay;
          else state.roundPerDay = false;
          save();
        },
      }),
      'Round the number of pages and exercises per day'),
    h('p', { class: 'muted' },
      'With this on, every day asks for a whole number of pages, exercises and reviews. ',
      'Switch it off to see the exact share of each day, to one decimal: 4.6 pages today, say, where it would otherwise be 5. ',
      'The schedule of a day always has whole pages: a share of 4.1 pages is 4 there, and one of 4.6 is 5.'),
    h('label', {},
      h('input', {
        type: 'checkbox',
        checked: state.warnAfterExam !== false,
        onchange: e => {
          // As with rounding: only switching it off is stored.
          if (e.target.checked) delete state.warnAfterExam;
          else state.warnAfterExam = false;
          save();
        },
      }),
      'Warn when I pick a study day after the exam'),
    h('p', { class: 'muted' },
      'Such a day gets no work, because the plan divides the work over the study days before the exam. ',
      'The warning is also switched off by “Don’t show this again” in the warning itself.')));
}
