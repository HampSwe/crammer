import { h, select } from './dom.js';
import { store, cstate, save, saveCourse } from './store.js';
import * as D from './dates.js';
import { computePlan, activity } from './plan.js';
import { weeksGrid } from './calendar.js';
import { meters, todoToday } from './widgets.js';

const BLOCK_TYPES = [['', 'not blocked'], ['holiday', 'holiday'], ['mock', 'mock exam prep'], ['other', 'other']];

const WEEKS = 6; // rows in the calendar
let weekOffset = 0; // the top row of the calendar, in weeks from the current week

const work = (pages, exercises) =>
  [pages > 0 && `${pages}p`, exercises > 0 && `${exercises}ex`].filter(Boolean).join(' ');

export function renderDashboard(root) {
  const today = D.today();
  const { courses, state } = store;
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

  // ---- the courses, and what each of them asks for today ----
  const courseRow = ({ course, plan }) => {
    const { exam, totals } = plan;
    return h('tr', {},
      h('td', {},
        h('input', {
          type: 'color', class: 'swatch', value: course.color, title: 'Change the colour',
          onchange: e => { course.color = e.target.value; saveCourse(course); courseListChanged(); },
        }),
        h('a', { href: `#/course/${encodeURIComponent(course.id)}` }, course.name)),
      h('td', {}, exam
        ? [exam.name && `${exam.name}, `, D.short(exam.date), h('div', { class: 'muted' }, D.inDays(D.diffDays(today, exam.date)))]
        : h('span', { class: 'muted' }, '—')),
      // The days picked for this course that are still to come before the exam and are not blocked.
      h('td', {}, !exam ? h('span', { class: 'muted' }, '—')
        : plan.days.length ? [`${plan.days.length} left`, plan.days[0] !== today && h('div', { class: 'muted' }, `next ${D.short(plan.days[0])}`)]
        : h('span', { class: plan.problem === 'no-days' ? 'problem' : 'muted' }, 'none left')),
      h('td', {}, totals.pages || totals.exercises ? meters(course, totals) : h('span', { class: 'muted' }, 'empty')));
  };
  const todayRow = ({ course, plan }) => {
    const t = plan.today;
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
        h('span', { class: 'dot', style: `background:${course.color}` }),
        h('a', { href: `#/course/${encodeURIComponent(course.id)}` }, course.name)),
      h('td', { class: 'now' }, now));
  };

  const courseListChanged = () => dispatchEvent(new Event('crammer:courses'));
  const blockedToday = state.blocked[today];
  const coursesSection = h('section', {},
    h('h2', {}, 'Courses'),
    courses.length
      ? h('table', { class: 'today courses' },
          h('thead', {}, h('tr', {}, ['Course', 'Next exam', 'Study days', 'Progress'].map(t => h('th', {}, t)))),
          h('tbody', {}, rows.map(courseRow)))
      : h('p', { class: 'muted' }, 'No courses yet.'),
    h('p', { class: 'add-course' }, h('button', { onclick: () => { location.hash = '#/new'; } }, 'Add course')),
    store.errors.map(e => h('p', { class: 'problem' }, `Could not read ${e}`)));
  const todaySection = courses.length > 0 && h('section', {},
    h('h2', {}, 'To do today', h('span', { class: 'muted when' }, D.long(today),
      blockedToday && ` — blocked (${blockLabel(blockedToday)})`)),
    h('table', { class: 'today todos' }, h('tbody', {}, rows.map(todayRow))));

  // ---- calendar: whole weeks, the current one on top unless moved ----
  const top = D.addDays(today, 7 * weekOffset - D.weekday(today));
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
      // The month is named where it starts, and in the first day shown.
      date.endsWith('-01') || date === top
        ? h('span', { class: 'num month-start' }, D.short(date))
        : h('span', { class: 'num' }, +date.slice(8)),
      exams.map(e => h('span', { class: 'line exam', style: `color:${byId.get(e.courseId)?.color || 'inherit'}` },
        `Exam ${byId.get(e.courseId)?.short || '?'}${e.name ? ' · ' + e.name : ''}`)),
      blocked && h('span', { class: 'line blocked' }, blockLabel(blocked)),
      lines);
  };
  const step = n => () => { weekOffset += n; redraw(); };
  const month = d => `${D.monthName(+d.slice(5, 7) - 1)} ${d.slice(0, 4)}`;
  const last = D.addDays(top, WEEKS * 7 - 1);
  const months = month(top) === month(last) ? month(top)
    : top.slice(0, 4) === last.slice(0, 4) ? `${D.monthName(+top.slice(5, 7) - 1)} – ${month(last)}`
    : `${month(top)} – ${month(last)}`;
  const calendarSection = h('section', {},
    h('h2', {}, 'Calendar'),
    h('div', { class: 'cal-head' },
      h('h3', {}, months),
      h('button', { onclick: step(-1), title: 'One week earlier' }, '↑'),
      h('button', { onclick: () => { weekOffset = 0; redraw(); }, title: 'Start at this week again' }, 'today'),
      h('button', { onclick: step(1), title: 'One week later' }, '↓'),
      h('span', { class: 'muted hint' }, 'Click a day to add an exam or block it. Past days show what you did, coming days what is planned.')),
    h('div', { class: 'big' }, weeksGrid(top, WEEKS, cell)));

  root.replaceChildren(h('div', { class: 'dash' }, coursesSection, todaySection, calendarSection));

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
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (calendarSection.isConnected) redraw(); // not when another page was opened in the meantime
    });
    document.body.append(dialog);
    dialog.showModal();
  }
}
