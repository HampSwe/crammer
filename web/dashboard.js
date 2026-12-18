import { h, select } from './dom.js';
import { store, cstate, save, saveCourse } from './store.js';
import * as D from './dates.js';
import { computePlan, activity } from './plan.js';
import { monthGrid } from './calendar.js';
import { meters, todoToday } from './widgets.js';

const BLOCK_TYPES = [['', 'not blocked'], ['holiday', 'holiday'], ['mock', 'mock exam prep'], ['other', 'other']];

let shown = null; // the month in the calendar: { y, m }

const work = (pages, exercises) =>
  [pages > 0 && `${pages}p`, exercises > 0 && `${exercises}ex`].filter(Boolean).join(' ');

export function renderDashboard(root) {
  const today = D.today();
  const { courses, state } = store;
  shown ??= { y: +today.slice(0, 4), m: +today.slice(5, 7) - 1 };
  const byId = new Map(courses.map(c => [c.id, c]));
  const rows = courses.map(course => {
    const cs = cstate(course.id);
    return { course, plan: computePlan(course, cs, state, today), done: activity(course, cs) };
  });
  const redraw = () => renderDashboard(root);

  const blockLabel = b => {
    const kind = b.type === 'mock' ? `mock exam${byId.has(b.courseId) ? ' ' + byId.get(b.courseId).short : ''}` : b.type;
    return b.note ? (b.type === 'other' ? b.note : `${kind}: ${b.note}`) : kind;
  };
  const tag = c => h('b', { style: `color:${c.color}` }, c.short);

  // ---- today ----
  const todayRow = ({ course, plan }) => {
    const { exam, today: t, totals } = plan;
    let now;
    if (plan.problem === 'no-exam') now = h('span', { class: 'muted' }, 'no exam set — click its day in the calendar');
    else if (plan.problem === 'no-days') now = h('span', { class: 'problem' }, 'no study days left before the exam');
    else if (!t.scheduled) {
      const did = work(t.pagesDone, t.exercisesDone);
      now = h('span', { class: 'muted' }, state.blocked[today] ? 'blocked' : 'not a study day',
        did && ` (did ${did})`, plan.days[0] && ` · next ${D.short(plan.days[0])}`);
    } else now = todoToday(plan, today);
    return h('tr', {},
      h('td', {},
        h('input', {
          type: 'color', class: 'swatch', value: course.color, title: 'Change the colour',
          onchange: e => { course.color = e.target.value; saveCourse(course); courseListChanged(); },
        }),
        h('a', { href: `#/course/${encodeURIComponent(course.id)}` }, course.name)),
      h('td', { class: 'now' }, now),
      h('td', {}, exam
        ? [exam.name && `${exam.name}, `, D.short(exam.date), h('div', { class: 'muted' }, D.inDays(D.diffDays(today, exam.date)))]
        : h('span', { class: 'muted' }, '—')),
      h('td', {}, totals.pages || totals.exercises ? meters(course, totals) : h('span', { class: 'muted' }, 'empty')),
    );
  };

  // ---- adding and removing courses ----
  const courseListChanged = () => dispatchEvent(new Event('crammer:courses'));
  const blockedToday = state.blocked[today];
  const todaySection = h('section', {},
    h('h2', {}, `Today, ${D.long(today)}`,
      blockedToday && h('span', { class: 'muted' }, ` — blocked (${blockLabel(blockedToday)})`)),
    courses.length
      ? h('table', { class: 'today' },
          h('thead', {}, h('tr', {}, ['Course', 'To do today', 'Next exam', 'Progress'].map(t => h('th', {}, t)))),
          h('tbody', {}, rows.map(todayRow)))
      : h('p', { class: 'muted' }, 'No courses yet.'),
    h('p', { class: 'add-course' }, h('button', { onclick: () => { location.hash = '#/new'; } }, 'Add course')),
    store.errors.map(e => h('p', { class: 'problem' }, `Could not read ${e}`)));

  // ---- calendar ----
  const cell = date => {
    const blocked = state.blocked[date];
    const exams = state.exams.filter(e => e.date === date && byId.has(e.courseId));
    const lines = [];
    for (const { course, plan, done } of rows) {
      if (date < today) {
        const d = done[date];
        const text = d && work(d.pages, d.exercises);
        if (text) lines.push(h('span', { class: 'line past' }, tag(course), ' ', text));
      } else {
        const p = plan.byDay[date];
        const text = p && work(p.pages, p.exercises.length);
        if (text) {
          lines.push(h('span', { class: 'line' }, tag(course), ' ', text,
            p.minutes != null && h('span', { class: 'muted' }, ` ~${D.duration(p.minutes)}`)));
        }
      }
    }
    const cls = ['day', date === today && 'is-today', date < today && 'is-past', blocked && 'is-blocked'];
    return h('button', { class: cls.filter(Boolean).join(' '), onclick: () => openDay(date) },
      h('span', { class: 'num' }, +date.slice(8)),
      exams.map(e => h('span', { class: 'line exam', style: `color:${byId.get(e.courseId)?.color || 'inherit'}` },
        `Exam ${byId.get(e.courseId)?.short || '?'}${e.name ? ' · ' + e.name : ''}`)),
      blocked && h('span', { class: 'line blocked' }, blockLabel(blocked)),
      lines);
  };
  const step = n => () => {
    const d = new Date(Date.UTC(shown.y, shown.m + n, 1));
    shown = { y: d.getUTCFullYear(), m: d.getUTCMonth() };
    redraw();
  };
  const calendarSection = h('section', {},
    h('div', { class: 'cal-head' },
      h('h2', {}, `${D.monthName(shown.m)} ${shown.y}`),
      h('button', { onclick: step(-1), title: 'Previous month' }, '←'),
      h('button', { onclick: () => { shown = null; redraw(); } }, 'today'),
      h('button', { onclick: step(1), title: 'Next month' }, '→'),
      h('span', { class: 'muted hint' }, 'Click a day to add an exam or block it. Past days show what you did, coming days what is planned.')),
    h('div', { class: 'big' }, monthGrid(shown.y, shown.m, cell, { weeks: true })));

  root.replaceChildren(todaySection, calendarSection);

  // ---- the dialog for one day ----
  function openDay(date) {
    const dialog = h('dialog', {});
    const close = () => dialog.close();
    const courseOptions = courses.map(c => [c.id, c.name]);

    const draw = () => {
      const exams = state.exams.filter(e => e.date === date && byId.has(e.courseId));
      const blocked = state.blocked[date] || { type: '', courseId: '', note: '' };
      const examCourse = select(courseOptions, courses[0]?.id, () => {});
      const examName = h('input', { type: 'text', placeholder: 'Note' });
      const addExam = () => {
        state.exams.push({
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          courseId: examCourse.value,
          date,
          name: examName.value.trim(),
        });
        save();
        close();
      };
      examName.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        // Otherwise the same key press lands on the day button that regains focus and reopens the dialog.
        e.preventDefault();
        addExam();
      });

      const mockCourse = select([['', 'any course'], ...courseOptions], blocked.courseId || '', () => {});
      const mockField = h('label', { hidden: blocked.type !== 'mock' }, 'for ', mockCourse);
      const type = select(BLOCK_TYPES, blocked.type, v => { mockField.hidden = v !== 'mock'; });
      const note = h('input', { type: 'text', placeholder: 'note (optional)', value: blocked.note || '' });
      const through = h('input', { type: 'date', min: date });
      const apply = () => {
        const last = through.value && through.value >= date ? through.value : date;
        for (const d of D.range(date, last)) {
          if (!type.value) delete state.blocked[d];
          else {
            state.blocked[d] = { type: type.value };
            if (type.value === 'mock' && mockCourse.value) state.blocked[d].courseId = mockCourse.value;
            if (note.value.trim()) state.blocked[d].note = note.value.trim();
          }
        }
        save();
        close();
      };

      dialog.replaceChildren(h('div', { class: 'dialog-body' },
        h('h2', {}, D.long(date)),
        h('h3', {}, 'Exams'),
        exams.map(e => h('p', {},
          byId.get(e.courseId).name, e.name && ` — ${e.name}`, ' ',
          h('button', { class: 'link', onclick: () => { state.exams = state.exams.filter(x => x !== e); save(); draw(); } }, 'remove'))),
        courses.length
          ? h('p', { class: 'fields' }, examCourse, examName, h('button', { onclick: addExam }, 'Add exam'))
          : h('p', { class: 'muted' }, 'Add a course first.'),
        h('h3', {}, 'Blocked'),
        h('p', { class: 'muted' }, 'No coursework is planned on blocked days.'),
        h('p', { class: 'fields' }, type, mockField, note),
        h('p', { class: 'fields' }, h('label', {}, 'through ', through), h('span', { class: 'muted' }, 'to cover several days'),
          h('button', { onclick: apply }, 'Apply')),
        h('p', { class: 'dialog-foot' }, h('button', { class: 'link', onclick: close }, 'close'))));
    };

    draw();
    dialog.addEventListener('click', e => { if (e.target === dialog) close(); });
    dialog.addEventListener('close', () => { dialog.remove(); redraw(); });
    document.body.append(dialog);
    dialog.showModal();
  }
}
