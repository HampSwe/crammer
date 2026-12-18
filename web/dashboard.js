import { h, select } from './dom.js';
import { store, cstate, save, saveCourse, textOn, SUGGESTED, unit } from './store.js';
import * as D from './dates.js';
import { computePlan, activity, blockedShare } from './plan.js';
import { weeksGrid } from './calendar.js';
import { meters, rates, pagesText, daysLeft, exerciseLabels } from './widgets.js';
import { dailyBars } from './chart.js';
import { scheduleSection } from './schedule.js';

const BLOCK_TYPES = [['rest', 'rest'], ['mock', 'mock exam prep'], ['other', 'other']];
// What can be put on a day besides exams and blocks. None of it changes the plan.
const EVENT_KINDS = { meeting: 'Meeting', deadline: 'Deadline', other: 'Other' };
const EVENT_HINTS = { meeting: 'e.g. Study group', deadline: 'e.g. Hand in exercise sheet 5', other: 'What is it?' };

const WEEKS = 5; // rows in the calendar, unless the student chose another number
const MAX_WEEKS = 26;
const CHART_DAYS = 28; // how far back the charts of finished work go
let weekOffset = 0; // the top row of the calendar, in weeks from the current week

const work = (pages, exercises, reviews, slides) =>
  [pages > 0 && `${pages}${slides ? 'sl' : 'p'}`, exercises > 0 && `${exercises}ex`, reviews > 0 && `${reviews}rev`].filter(Boolean).join(' ');
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function renderDashboard(root) {
  const today = D.today();
  const { courses, state } = store;
  const byId = new Map(courses.map(c => [c.id, c]));
  const rows = courses.map(course => {
    const cs = cstate(course.id);
    return { course, plan: computePlan(course, cs, state, today), done: activity(course, cs) };
  });
  const redraw = () => renderDashboard(root);

  // What a block is called: its note or its kind; plainly 'blocked' when neither says more.
  const blockName = b => {
    const kind = b.type === 'mock' ? `mock exam${byId.has(b.courseId) ? ' ' + byId.get(b.courseId).short : ''}`
      : b.type === 'other' ? 'blocked' : b.type;
    return b.note ? (b.type === 'other' ? b.note : `${kind}: ${b.note}`) : kind;
  };
  const blockLabel = b => (blockedShare(b) < 1 ? `${blockName(b)} (${b.percent}%)` : blockName(b));
  const tag = c => h('b', { style: `color:${c.color}` }, c.short);
  // Events of a day: those for the whole day first, then by time.
  const eventsOn = date => state.events.filter(e => e.date === date).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  const eventText = e => (e.kind === 'deadline' ? (e.title ? `Due: ${e.title}` : 'Deadline') : e.title || EVENT_KINDS[e.kind]);
  const eventLine = e => h('span', { class: `line event ${e.kind}` },
    e.time && h('span', { class: 'time' }, e.time, ' '),
    byId.has(e.courseId) && [tag(byId.get(e.courseId)), ' '],
    eventText(e));

  // ---- the courses, and what each of them asks for today ----
  const courseRow = ({ course, plan }) => {
    const { exam, totals } = plan;
    return h('tr', {},
      h('td', {},
        h('input', {
          type: 'color', class: 'swatch', value: course.color, title: 'Change the colour', list: 'suggested-colours',
          onchange: e => { course.color = e.target.value; saveCourse(course); courseListChanged(); },
        }),
        h('a', { href: `#/course/${encodeURIComponent(course.id)}` }, course.name)),
      h('td', {}, exam
        ? [exam.name && `${exam.name}, `, D.short(exam.date), h('div', { class: 'muted' }, D.inDays(D.diffDays(today, exam.date)))]
        : h('span', { class: 'muted' }, 'not set — click its day in the calendar to add it')),
      // The days picked for this course that are still to come before the exam and are not blocked.
      h('td', {}, !exam ? h('span', { class: 'muted' }, '—')
        : plan.days.length ? [daysLeft(plan), plan.days[0] !== today && h('div', { class: 'muted' }, `next ${D.short(plan.days[0])}`)]
        : h('span', { class: plan.problem === 'no-days' ? 'problem' : 'muted' },
            'none left — go to the ', h('a', { href: `#/course/${encodeURIComponent(course.id)}` }, 'course page'),
            ' and choose the days you want to study')),
      h('td', {}, totals.pages || totals.exercises ? meters(course, totals) : h('span', { class: 'muted' }, 'empty')),
      // Beside each bar what a study day asks for: today's share on a study day, else that of the next one.
      h('td', {}, plan.perDay && (totals.pages || totals.exercises) ? rates(totals, plan.perDay) : h('span', { class: 'muted' }, '—')));
  };
  const blockedToday = state.blocked[today];
  const labels = exerciseLabels;
  // One column of today: how much of it is done, and underneath what is still open.
  const figure = (done, quota, ...details) => h('td', {}, quota > 0
    ? [h('span', { class: done >= quota ? 'met' : '' }, `${done} / ${quota}`), details.filter(Boolean).map(d => h('div', { class: 'muted' }, d))]
    : h('span', { class: 'muted' }, '—'));
  const todayRow = ({ course, plan }) => {
    const t = plan.today;
    const name = h('td', {},
      h('span', { class: 'dot', style: `background:${course.color}` }),
      h('a', { href: `#/course/${encodeURIComponent(course.id)}` }, course.name));
    let note = null; // said across the three columns when the course has no figures today
    if (plan.problem === 'no-exam') note = h('span', { class: 'muted' }, 'no exam set — click its day in the calendar');
    else if (plan.problem === 'no-days') note = h('span', { class: 'problem' }, 'no study days left before the exam');
    else if (!t.scheduled) {
      const did = work(t.pagesDone, t.exercisesDone, t.reviewsDone, unit(course) === 'slides');
      note = h('span', { class: 'muted' }, blockedShare(blockedToday) === 1 ? 'blocked' : 'not a study day',
        did && ` (did ${did})`, plan.days[0] && ` · next ${D.short(plan.days[0])}`);
    } else if (!(t.pagesQuota || t.exercisesQuota || t.reviewsQuota)) note = h('span', { class: 'met' }, 'nothing left');
    if (note) return h('tr', {}, name, h('td', { colspan: 3 }, note));
    const minutes = plan.byDay[today]?.minutes;
    return h('tr', {}, name,
      figure(t.pagesDone, t.pagesQuota, pagesText(t.reading, course)), // page numbers are counted within each chapter
      figure(t.exercisesDone, t.exercisesQuota, labels(course, t.next), minutes != null && `~${D.duration(minutes)}`),
      figure(t.reviewsDone, t.reviewsQuota, labels(course, t.review)));
  };
  // A meeting, a deadline or anything else that is in the calendar for today.
  const eventRow = e => h('tr', {},
    h('td', {}, EVENT_KINDS[e.kind] || EVENT_KINDS.other),
    h('td', {}, e.time && h('span', { class: 'time' }, e.time, ' '), byId.has(e.courseId) && [tag(byId.get(e.courseId)), ' '],
      e.title || h('span', { class: 'muted' }, '—')));

  const courseListChanged = () => dispatchEvent(new Event('crammer:courses'));
  const coursesSection = h('section', {},
    h('h2', {}, 'Courses'),
    courses.length
      ? h('table', { class: 'today courses' },
          h('thead', {}, h('tr', {}, ['Course', 'Next exam', 'Study days', 'Progress', 'To do per day'].map(t => h('th', {}, t)))),
          h('tbody', {}, rows.map(courseRow)))
      : h('p', { class: 'muted' }, 'No courses yet.'),
    h('p', { class: 'add-course' }, h('button', { onclick: () => { location.hash = '#/new'; } }, 'Add course')),
    store.errors.map(e => h('p', { class: 'problem' }, `Could not read ${e}`)));
  const eventsToday = eventsOn(today);
  // Everything due today added up, over the courses that have today as a study day.
  const due = rows.filter(r => r.plan.today.scheduled).map(r => ({ ...r.plan.today, minutes: r.plan.byDay[today].minutes }));
  // Rounded to one decimal: shares that are not whole do not add up to a round number.
  const add = key => Math.round(due.reduce((n, t) => n + (t[key] || 0), 0) * 10) / 10;
  const part = what => (add(`${what}Quota`) > 0 ? `${add(`${what}Done`)} / ${add(`${what}Quota`)}` : '');
  const totalRow = due.length > 0 && (part('pages') || part('exercises') || part('reviews')) && h('tr', { class: 'total' },
    h('td', {}, 'Total'), h('td', {}, part('pages')),
    h('td', {}, part('exercises'), add('minutes') > 0 && ` · ~${D.duration(add('minutes'))}`),
    h('td', {}, part('reviews')));
  const todaySection = (courses.length > 0 || eventsToday.length > 0) && h('section', {},
    h('h2', {}, 'To do today', h('span', { class: 'muted when' }, D.long(today),
      blockedToday && ` — ${blockedShare(blockedToday) < 1 ? `${blockedToday.percent}% ` : ''}blocked`,
      blockedToday && blockName(blockedToday) !== 'blocked' && ` (${blockName(blockedToday)})`)),
    courses.length > 0 && h('table', { class: 'today todos' },
      h('thead', {}, h('tr', {}, ['Course', 'Pages/slides', 'Exercises', 'Reviews'].map(t => h('th', {}, t)))),
      h('tbody', {}, rows.map(todayRow), totalRow)),
    eventsToday.length > 0 && h('table', { class: 'today todos also' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Also today'), h('th', {}))),
      h('tbody', {}, eventsToday.map(eventRow))));

  // ---- what was done, per day ----
  const chartDays = D.range(D.addDays(today, 1 - CHART_DAYS), today);
  const chart = (title, unit, key) => dailyBars({
    title, unit, days: chartDays,
    series: rows.map(({ course, done }) => ({ name: course.name, color: course.color, values: chartDays.map(d => Math.max(0, done[d]?.[key] || 0)) })),
  });
  // The reading chart adds up all courses: it is named after what they are read in.
  const units = new Set(courses.map(unit));
  const readTitle = units.size > 1 ? 'Pages and slides read' : units.has('slides') ? 'Slides read' : 'Pages read';
  const reviewing = rows.some(r => r.plan.totals.reviews > 0 || chartDays.some(d => r.done[d]?.reviews));
  const doneSection = courses.length > 0 && h('section', {},
    h('h2', {}, 'Statistics'),
    courses.length > 1 && h('p', { class: 'chart-legend' },
      courses.map(c => h('span', {}, h('i', { class: 'dot', style: `background:${c.color}` }), c.name))),
    h('div', { class: 'charts' },
      chart(readTitle, 'pages', 'pages'),
      chart('Exercises solved', 'exercises', 'exercises'),
      reviewing && chart('Exercises reviewed', 'reviews', 'reviews')));

  // ---- calendar: whole weeks, the current one on top unless moved ----
  const top = D.addDays(today, 7 * weekOffset - D.weekday(today));
  const cell = date => {
    const blocked = state.blocked[date];
    const share = blockedShare(blocked);
    const exams = state.exams.filter(e => e.date === date && byId.has(e.courseId));
    const lines = [];
    for (const { course, plan, done } of rows) {
      if (date < today) {
        const d = done[date];
        const text = d && work(d.pages, d.exercises, d.reviews, unit(course) === 'slides');
        if (text) lines.push(h('span', { class: 'line past' }, tag(course), ' ', text));
      } else {
        const p = plan.byDay[date];
        const text = p && work(p.pages, p.count, p.reviews, unit(course) === 'slides');
        if (text) {
          lines.push(h('span', { class: 'line' }, tag(course), ' ', text,
            p.minutes != null && h('span', { class: 'muted' }, ` ~${D.duration(p.minutes)}`)));
        }
      }
    }
    const cls = ['day', date === today && 'is-today', date < today && 'is-past', share === 1 && 'is-blocked'];
    return h('button', {
      class: cls.filter(Boolean).join(' '),
      // A day blocked in part is shaded for that part, at its end.
      style: share > 0 && share < 1 ? `background:linear-gradient(to right, transparent ${(1 - share) * 100}%, var(--soft) ${(1 - share) * 100}%)` : '',
      onclick: () => openDay(date),
    },
      // The month is named where it starts, and in the first day shown.
      date.endsWith('-01') || date === top
        ? h('span', { class: 'num month-start' }, D.short(date))
        : h('span', { class: 'num' }, +date.slice(8)),
      exams.map(e => {
        const c = byId.get(e.courseId);
        return h('span', { class: 'line exam', style: `background:${c.color};color:${textOn(c.color)}` },
          `Exam ${c.short}${e.name ? ' · ' + e.name : ''}`);
      }),
      eventsOn(date).map(eventLine),
      blocked && h('span', { class: 'line blocked' }, blockLabel(blocked)),
      lines);
  };
  const step = n => () => { weekOffset += n; redraw(); };
  const month = d => `${D.monthName(+d.slice(5, 7) - 1)} ${d.slice(0, 4)}`;
  const weeks = Number.isInteger(state.calendarWeeks) ? Math.min(MAX_WEEKS, Math.max(1, state.calendarWeeks)) : WEEKS;
  const last = D.addDays(top, weeks * 7 - 1);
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
      h('span', { class: 'muted hint' }, 'Click a day to add an exam, a meeting or a deadline, or to block it. Past days show what you did, coming days what is planned.')),
    h('div', { class: 'big' }, weeksGrid(top, weeks, cell)),
    h('label', { class: 'cal-weeks' }, 'How many weeks to display?',
      h('input', { type: 'number', min: 1, max: MAX_WEEKS, step: 1, value: weeks,
        onchange: e => {
          const n = Math.round(Number(e.target.value));
          state.calendarWeeks = n >= 1 ? Math.min(MAX_WEEKS, n) : WEEKS;
          save();
          redraw();
        } })));

  // The colour dot of a course offers these first; the browser adds a way to any other colour.
  const colours = h('datalist', { id: 'suggested-colours' }, SUGGESTED.map(([color]) => h('option', { value: color })));
  // The schedule of today and of tomorrow, hour by hour.
  const schedules = (courses.length > 0 || store.schedules.length > 0) && scheduleSection(today);
  root.replaceChildren(h('div', { class: 'dash' }, coursesSection, todaySection, schedules, calendarSection, doneSection, colours));

  // ---- the dialog for one day: what is on it, then what to add ----
  function openDay(date) {
    const dialog = h('dialog', {});
    const close = () => dialog.close();
    const courseOptions = courses.map(c => [c.id, c.name]);
    let form = null; // the form that is open: 'exam', 'block' or a kind of event; null for the overview
    const go = name => () => { form = name; draw(); };
    const finish = () => { save(); close(); };
    // Enter confirms. Without preventDefault the same key press lands on the day
    // button that regains focus, and reopens the dialog.
    const onEnter = (input, fn) => {
      input.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        fn();
      });
      return input;
    };

    function overview() {
      const exams = state.exams.filter(e => e.date === date && byId.has(e.courseId));
      const blocked = state.blocked[date];
      const remove = fn => h('button', { class: 'link', onclick: () => { fn(); save(); draw(); } }, 'remove');
      const items = [
        exams.map(e => h('p', { class: 'item' },
          h('b', {}, 'Exam'), h('span', {}, byId.get(e.courseId).name, e.name && ` — ${e.name}`),
          remove(() => { state.exams = state.exams.filter(x => x !== e); }))),
        eventsOn(date).map(e => h('p', { class: 'item' },
          h('b', {}, EVENT_KINDS[e.kind]),
          h('span', {}, e.time && `${e.time} `, e.title, byId.has(e.courseId) && h('span', { class: 'muted' }, ` ${byId.get(e.courseId).name}`)),
          remove(() => { state.events = state.events.filter(x => x !== e); }))),
        blocked && h('p', { class: 'item' },
          h('b', {}, 'Blocked'), h('span', {}, blockLabel(blocked)),
          h('button', { class: 'link', onclick: go('block') }, 'change'),
          remove(() => { delete state.blocked[date]; })),
      ].flat().filter(Boolean);
      return [
        items.length ? items : h('p', { class: 'muted' }, 'Nothing on this day yet.'),
        h('h3', {}, 'What do you want to do?'),
        h('p', { class: 'choices' },
          h('button', { onclick: go('exam'), disabled: !courses.length, title: courses.length ? '' : 'Add a course first' }, 'Add exam'),
          h('button', { onclick: go('block') }, blocked ? 'Change block' : 'Block day'),
          h('button', { onclick: go('meeting') }, 'Add meeting'),
          h('button', { onclick: go('deadline') }, 'Add deadline'),
          h('button', { onclick: go('other') }, 'Add other')),
        h('p', { class: 'dialog-foot' }, h('button', { class: 'link', onclick: close }, 'close')),
      ];
    }

    const foot = (label, submit) => h('p', { class: 'dialog-foot' },
      h('button', { class: 'link', onclick: go(null) }, 'back'),
      h('button', { onclick: submit }, label));

    function examForm() {
      const course = select(courseOptions, courses[0]?.id, () => {});
      const add = () => {
        state.exams.push({ id: newId(), courseId: course.value, date, name: name.value.trim() });
        finish();
      };
      const name = onEnter(h('input', { type: 'text', placeholder: 'Note' }), add);
      return [h('h3', {}, 'Add exam'), h('p', { class: 'fields' }, course, name), foot('Add exam', add)];
    }

    function eventForm(kind) {
      const course = select([['', 'no course'], ...courseOptions], '', () => {});
      const time = h('input', { type: 'time' });
      const add = () => {
        const event = { id: newId(), date, kind, title: title.value.trim() };
        if (time.value) event.time = time.value;
        if (course.value) event.courseId = course.value;
        state.events.push(event);
        finish();
      };
      const title = onEnter(h('input', { type: 'text', placeholder: EVENT_HINTS[kind] }), add);
      onEnter(time, add);
      const name = EVENT_KINDS[kind].toLowerCase();
      return [
        h('h3', {}, `Add ${kind === 'other' ? 'something else' : name}`),
        h('p', { class: 'fields' }, title),
        h('p', { class: 'fields' },
          h('label', {}, kind === 'deadline' ? 'due at ' : 'at ', time),
          kind !== 'meeting' && h('span', { class: 'muted' }, '(optional)'),
          courses.length > 0 && h('label', {}, 'for ', course)),
        kind === 'deadline' && h('p', { class: 'muted' }, 'Deadlines are shown in the calendar; they do not change the plan.'),
        foot(kind === 'other' ? 'Add' : `Add ${name}`, add),
      ];
    }

    function blockForm() {
      const blocked = state.blocked[date] || { type: 'rest' };
      const mockCourse = select([['', 'any course'], ...courseOptions], blocked.courseId || '', () => {});
      const mockField = h('label', { hidden: blocked.type !== 'mock' }, 'for ', mockCourse);
      const type = select(BLOCK_TYPES, blocked.type, v => { mockField.hidden = v !== 'mock'; });
      const percent = h('input', { type: 'number', class: 'percent', min: 5, max: 100, step: 5, value: Math.round(blockedShare(blocked) * 100) });
      const through = h('input', { type: 'date', min: date });
      const apply = () => {
        const p = Math.max(1, Math.min(100, Math.round(+percent.value) || 100));
        const end = through.value && through.value >= date ? through.value : date;
        for (const d of D.range(date, end)) {
          state.blocked[d] = { type: type.value };
          if (type.value === 'mock' && mockCourse.value) state.blocked[d].courseId = mockCourse.value;
          if (note.value.trim()) state.blocked[d].note = note.value.trim();
          if (p < 100) state.blocked[d].percent = p;
        }
        finish();
      };
      const note = onEnter(h('input', { type: 'text', placeholder: 'note (optional)', value: blocked.note || '' }), apply);
      onEnter(percent, apply);
      return [
        h('h3', {}, state.blocked[date] ? 'Change block' : 'Block day'),
        h('p', { class: 'fields' }, type, mockField, note),
        h('p', { class: 'fields' }, h('label', {}, 'Block ', percent, ' % of the day')),
        h('p', { class: 'muted' }, 'No coursework is planned on a fully blocked day. A day blocked in part gets a smaller share of the work.'),
        h('p', { class: 'fields' }, h('label', {}, 'through ', through), h('span', { class: 'muted' }, 'to cover several days')),
        foot(state.blocked[date] ? 'Apply' : 'Block', apply),
      ];
    }

    function draw() {
      const body = form === null ? overview() : form === 'exam' ? examForm() : form === 'block' ? blockForm() : eventForm(form);
      dialog.replaceChildren(h('div', { class: 'dialog-body' }, h('h2', {}, D.long(date)), body));
      if (form !== null) dialog.querySelector('input[type="text"]')?.focus();
    }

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
