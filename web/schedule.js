// The schedule of a day: blocks of time, and in the blocks for a course what
// to read, solve and review there. The student lays the day out here; the
// page stores the blocks with the work the plan asks for on that day, and the
// student's agent divides the work over the blocks and makes the PDF
// (tools/schedule.py, described in AGENTS.md).

import { h, select } from './dom.js';
import { store, cstate, unit, save, saveSchedule, removeSchedule, refreshSchedules } from './store.js';
import * as D from './dates.js';
import { computePlan, pagesRead } from './plan.js';
import { promptBox, materialHref } from './widgets.js';
import { monthGrid } from './calendar.js';

const KINDS = [['read', 'Read'], ['exercise', 'Exercise'], ['review', 'Review'], ['lunch', 'Lunch'], ['dinner', 'Dinner'],
  ['break', 'Break'], ['meeting', 'Meeting'], ['other', 'Other']];
// "study" is what a block for a course was before there were blocks for reading
// and for exercises: it takes both. A schedule that has such blocks keeps them,
// but they are not offered for a new block.
const OLD_KINDS = [['study', 'Study']];
const KIND_NAMES = Object.fromEntries([...KINDS, ...OLD_KINDS]);
// A category of the student's own is a block of the kind "other" with the name as its `label`.
// The names are kept in the state (`scheduleKinds`), so that they are offered for the next day too.
const OWN = 'own:', ADD = 'add:';
const ownKinds = () => (Array.isArray(store.state.scheduleKinds) ? store.state.scheduleKinds : []).filter(k => typeof k === 'string' && k.trim());
/** What a block that is not for a course is called: its kind, or the student's own category. */
const kindName = b => (b.kind === 'other' ? (typeof b.label === 'string' ? b.label : '') : KIND_NAMES[b.kind] || '');
const forCourse = kind => kind === 'read' || kind === 'exercise' || kind === 'study' || kind === 'review';
const needsCourse = kind => forCourse(kind) && kind !== 'review'; // a review block may be for all courses
// How much of the work of a course a block of a kind takes.
const TAKES = {
  read: w => w.reading.length,
  exercise: w => w.exercises.length,
  study: w => w.reading.length + w.exercises.length,
  review: w => w.reviews.length,
};
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What to type to the agent so that it fills in the schedule of a day and makes its PDF. */
const agentPrompt = date => `schedule ${date}`;
const minutesOf = clock => +clock.slice(0, 2) * 60 + +clock.slice(3, 5);
const clockOf = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** 'Today', 'Tomorrow', or nothing for any other day. */
const named = (date, today) => (date === today ? 'Today' : date === D.addDays(today, 1) ? 'Tomorrow' : null);
/** The day within a sentence: 'today', 'tomorrow' or its date. */
const said = (date, today) => named(date, today)?.toLowerCase() || D.long(date);

/** 'p. 3–9 (7)' or 'slides 3–9 (7)' of a chapter: the range, and how many pages or slides that is. */
const pagesOf = (r, slides) => `${slides ? (r.from === r.to ? 'slide' : 'slides') : 'p.'} ${r.from}${r.from === r.to ? '' : `–${r.to} (${r.to - r.from + 1})`}`;

/** What the plan asks of every course on `date`, in the shape a schedule keeps it. */
function workOn(date, today) {
  const work = {};
  for (const course of store.courses) {
    const planned = computePlan(course, cstate(course.id), store.state, today).workOn(date);
    if (!planned) continue;
    const chapterOf = new Map(course.chapters.flatMap(ch => ch.exercises.map(ex => [ex.id, ch.title])));
    const exercise = ex => ({ id: ex.id, label: ex.label, title: ex.title || '', chapter: chapterOf.get(ex.id) || '', link: ex.link || '' });
    work[course.id] = {
      name: course.name,
      color: course.color,
      unit: unit(course),
      reading: planned.reading.map(r => ({ chapterId: r.chapter.id, chapter: r.chapter.title, from: r.from, to: r.to, link: r.chapter.link || '' })),
      exercises: planned.exercises.map(exercise),
      reviews: planned.reviews.map(exercise),
    };
  }
  return work;
}

const pagesIn = w => w.reading.reduce((n, r) => n + r.to - r.from + 1, 0);
const pagesCount = w => count(pagesIn(w), w.unit === 'slides' ? 'slide' : 'page');
const amount = w => [
  pagesIn(w) > 0 && pagesCount(w),
  w.exercises.length > 0 && count(w.exercises.length, 'exercise'),
  w.reviews.length > 0 && count(w.reviews.length, 'review'),
].filter(Boolean).join(', ');

// What is hidden on the page, and how wide the notepad is, belongs to this browser, like the dark page.
const remembered = key => { try { return localStorage.getItem(key); } catch { return null; } };
const remember = (key, value) => {
  try {
    if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value);
  } catch { /* not remembered, then */ }
};

// ---- the schedule as it is shown ----

// The work without a block can be hidden under a schedule. It is hidden for that day only, and a schedule
// that is created (anew) shows it again. Kept as the list of the days where it is hidden.
const LEFT_HIDDEN = 'scheduleLeftHidden';
function leftHidden(date) {
  try {
    const days = JSON.parse(remembered(LEFT_HIDDEN) || '[]');
    return Array.isArray(days) && days.includes(date);
  } catch { return false; } // not a list: nothing is hidden
}
function hideLeft(date, hide) {
  let days = [];
  try { days = JSON.parse(remembered(LEFT_HIDDEN) || '[]'); } catch { /* start anew */ }
  // Days that have no schedule any more are dropped on the way.
  days = (Array.isArray(days) ? days : []).filter(d => d !== date && store.schedules.some(s => s.date === d));
  if (hide) days.push(date);
  remember(LEFT_HIDDEN, days.length ? JSON.stringify(days) : null);
}

/** Whether what a line of the schedule asks for has been done since. */
function isDone(item, date) {
  const course = store.courses.find(c => c.id === item.courseId);
  if (!course) return false;
  const cs = cstate(course.id);
  if (item.type === 'exercise') return !!cs.exercises[item.id]?.done;
  if (item.type === 'review') return (cs.exercises[item.id]?.reviews || []).some(r => r.date === date);
  const chapter = course.chapters.find(ch => ch.id === item.chapterId);
  return !!chapter && pagesRead(cs, chapter) >= item.to;
}

/** The time between the blocks of a day that no block has: [{ start, end, minutes }]. A minute or less is not a gap. */
function gaps(blocks) {
  const timed = blocks.filter(b => CLOCK.test(b.start) && CLOCK.test(b.end)).sort((a, b) => a.start.localeCompare(b.start));
  const out = [];
  let until = null; // where the blocks so far end; they may overlap
  for (const b of timed) {
    if (until !== null && minutesOf(b.start) - until > 1) out.push({ start: clockOf(until), end: b.start, minutes: minutesOf(b.start) - until });
    until = Math.max(until ?? 0, minutesOf(b.end));
  }
  return out;
}

const NOTHING = {
  read: 'Nothing to read for this course on this day.',
  exercise: 'No exercises for this course on this day.',
  study: 'Nothing is planned for this course on this day.',
  review: 'Nothing to review.',
};

/** `printed`: for printing, which has the blocks only, as the PDF has: not the work that has no block. */
function scheduleView(schedule, printed = false) {
  const work = schedule.work || {};
  const nameOf = cid => work[cid]?.name || store.courses.find(c => c.id === cid)?.name || cid;
  const colorOf = cid => (COLOR.test(work[cid]?.color || '') ? work[cid].color : '#888888');
  const courseName = cid => [h('i', { class: 'dot', style: `background:${colorOf(cid)}` }),
    store.courses.some(c => c.id === cid) ? h('a', { href: `#/course/${encodeURIComponent(cid)}` }, nameOf(cid)) : nameOf(cid)];
  // A line opens its place in the material when the schedule knows it: the exercise itself, or the start of the chapter to read.
  const opens = (item, content) => {
    const href = materialHref({ id: item.courseId }, item.link);
    return href ? h('a', { href, target: '_blank', rel: 'noopener', title: 'Open it in the material' }, content) : content;
  };
  // In a block that is for reading, a line does not say "Read" once more.
  const line = (item, bare) => h('li', { class: isDone(item, schedule.date) ? 'done' : '' }, item.type === 'read'
    ? [!bare && 'Read ', opens(item, [item.chapter, item.chapter && ', ', pagesOf(item, work[item.courseId]?.unit === 'slides')])]
    : opens(item, [h('b', {}, item.label), item.title && ` ${item.title}`]));
  const list = (items, bare) => h('ul', {}, items.map(item => line(item, bare)));

  const made = !!schedule.made;
  const content = block => {
    const items = Array.isArray(block.items) ? block.items : [];
    if (!forCourse(block.kind)) {
      return h('div', { class: 'what plain' }, [kindName(block), block.title].filter(Boolean).join(' · ') || 'Other');
    }
    const courses = [...new Set(items.map(it => it.courseId))];
    return [
      block.kind === 'study'
        ? h('div', { class: 'what' }, courseName(block.courseId))
        : h('div', { class: 'what' }, KIND_NAMES[block.kind], block.courseId && h('span', { class: 'of' }, courseName(block.courseId))),
      made && (!items.length ? h('div', { class: 'muted' }, NOTHING[block.kind])
        : block.courseId ? list(items, block.kind === 'read')
        // A review block for all courses: by course.
        : courses.map(cid => [h('div', { class: 'sub' }, courseName(cid)), list(items.filter(it => it.courseId === cid))]))];
  };
  const left = made && !printed && Array.isArray(schedule.left) ? schedule.left : [];
  // What the day asks for that has no block: it can be hidden under this schedule.
  const leftEl = h('div', { class: 'sched-left' });
  const drawLeft = () => {
    const hide = leftHidden(schedule.date);
    leftEl.replaceChildren(
      h('h4', {}, 'Planned for this day, but without a block',
        h('button', { class: 'link', onclick: () => { hideLeft(schedule.date, !hide); drawLeft(); } }, hide ? 'show' : 'hide')),
      ...(hide ? [] : left.flatMap(rest => [h('div', { class: 'sub' }, courseName(rest.courseId)), list([
        ...(rest.reading || []).map(r => ({ type: 'read', courseId: rest.courseId, ...r })),
        ...(rest.exercises || []).map(e => ({ type: 'exercise', courseId: rest.courseId, ...e })),
        ...(rest.reviews || []).map(e => ({ type: 'review', courseId: rest.courseId, ...e, title: [e.title, '(review)'].filter(Boolean).join(' ') })),
      ])])));
  };
  if (left.length) drawLeft();
  // Time between the blocks that is not laid out: said on the page, not on paper.
  const open = printed ? [] : gaps(schedule.blocks);
  return h('div', { class: 'sched-view' },
    h('table', { class: 'today sched' }, h('tbody', {}, schedule.blocks.map(block => h('tr', {},
      h('td', { class: 'time' }, `${block.start}–${block.end}`),
      h('td', {}, content(block)))))),
    left.length > 0 && leftEl,
    open.length > 0 && h('p', { class: 'sched-gaps muted' },
      open.length === 1 ? 'There is a gap between the blocks: ' : 'There are gaps between the blocks: ',
      open.map(g => `${g.start}–${g.end} (${D.duration(g.minutes)})`).join(', '), '.'));
}

/** How much the day asks for, as the PDF has it first: per course what to read, and how many exercises and reviews. */
function overview(schedule) {
  const rows = Object.values(schedule.work || {}).filter(w => amount(w));
  const cell = (n, text) => h('td', { class: n ? '' : 'muted' }, n ? text : '–');
  return rows.length > 0 && [
    h('h4', {}, 'Overview'),
    h('table', { class: 'today sched-overview' },
      h('thead', {}, h('tr', {}, ['Course', 'Read', 'Exercises', 'Reviews'].map(t => h('th', {}, t)))),
      h('tbody', {}, rows.map(w => h('tr', {},
        h('td', {}, h('i', { class: 'dot', style: `background:${COLOR.test(w.color || '') ? w.color : '#888888'}` }), w.name),
        cell(pagesIn(w), pagesCount(w)), cell(w.exercises.length, String(w.exercises.length)), cell(w.reviews.length, String(w.reviews.length)))))),
    h('h4', {}, 'Timetable'),
  ];
}

/** Print one schedule: a copy of it is the only thing on the page while it is printed. */
function printSchedule(schedule, title) {
  const head = h('div', { class: 'print-head' }, h('h1', {}, 'Schedule'), h('div', { class: 'muted' }, title));
  const copy = h('div', { id: 'print' }, head, overview(schedule), scheduleView(schedule, true));
  const done = () => {
    document.documentElement.classList.remove('printing');
    copy.remove();
    removeEventListener('afterprint', done);
  };
  addEventListener('afterprint', done);
  document.body.append(copy);
  document.documentElement.classList.add('printing');
  print();
}

// ---- the dashboard section: the schedule of today, of tomorrow, and of any other day ----

let current = null; // the section that is shown, to bring it up to date when the agent has made a schedule

async function lookAgain() {
  if (!current?.el.isConnected || document.hidden || !current.pending()) return;
  if (await refreshSchedules()) current.draw();
}
// The agent works outside the page: look for its result when the student comes back, and now and then.
addEventListener('focus', lookAgain);
document.addEventListener('visibilitychange', lookAgain);
setInterval(lookAgain, 5000);

// ---- the notepad under the schedules: whatever the student wants to write down ----

let notepadOpen = false; // it stays open when the dashboard is drawn anew

function notepad() {
  const el = h('div', { class: 'notepad' });
  let later = null;
  const keep = () => { clearTimeout(later); later = null; save(); };
  let width = parseInt(remembered('notepadWidth'), 10) || null; // as the student dragged it; else the width of the style sheet
  let hidden = remembered('notepadHidden') === '1';
  let watch = null;
  /** Give the note, or the field it is typed in, the width it was dragged to, and keep the width it is dragged to next. */
  const sized = (node, after) => {
    if (width) node.style.width = `${width}px`;
    watch?.disconnect();
    // Dragging the corner writes the new width into the style of the element.
    watch = new ResizeObserver(() => {
      const dragged = parseInt(node.style.width, 10);
      if (!dragged || dragged === width) return;
      width = dragged;
      remember('notepadWidth', String(width));
      after?.();
    });
    watch.observe(node);
    return node;
  };
  function draw(focus) {
    const text = typeof store.state.notes === 'string' ? store.state.notes : '';
    const show = to => { hidden = to; remember('notepadHidden', hidden ? '1' : null); };
    const button = h('button', {
      'aria-expanded': String(notepadOpen),
      onclick: () => {
        notepadOpen = !notepadOpen;
        if (notepadOpen) show(false); // writing in it brings it back
        if (later) keep();
        draw(notepadOpen);
      },
    }, 'Notepad');
    if (!notepadOpen) {
      const has = !!text.trim();
      watch?.disconnect();
      el.replaceChildren(
        h('div', { class: 'notepad-head' }, button,
          has && h('button', { class: 'link', title: hidden ? 'Show what is on the notepad' : 'Hide what is on the notepad', onclick: () => { show(!hidden); draw(); } }, hidden ? 'show' : 'hide')),
        ...(has && !hidden ? [sized(h('div', { class: 'notepad-text', title: 'Drag the corner to change the width' }, text))] : []));
      return;
    }
    const fit = () => { area.style.height = 'auto'; area.style.height = `${area.scrollHeight + 2}px`; };
    const area = h('textarea', {
      rows: 5, 'aria-label': 'Notepad', placeholder: 'Write whatever you want to keep at hand.',
      // What is typed is stored as it is typed, a moment after the last key.
      oninput: () => {
        if (area.value) store.state.notes = area.value; else delete store.state.notes;
        clearTimeout(later);
        later = setTimeout(keep, 600);
        fit();
      },
      onblur: () => { if (later) keep(); },
    });
    area.value = text;
    el.replaceChildren(h('div', { class: 'notepad-head' }, button), sized(area, fit), h('p', { class: 'notepad-foot' },
      h('button', { onclick: () => { notepadOpen = false; if (later) keep(); draw(); } }, 'Done'),
      h('span', { class: 'muted' }, 'Saved as you type. Drag the corner to change the width.')));
    requestAnimationFrame(fit);
    if (focus) area.focus();
  }
  draw();
  return el;
}

export function scheduleSection(today) {
  const el = h('section', { class: 'schedules' });
  const notes = notepad(); // made once: drawing the schedules anew leaves what is being typed alone
  const tomorrow = D.addDays(today, 1);
  const get = date => store.schedules.find(s => s.date === date);
  // Today and tomorrow are always listed; a later day when it has a schedule.
  const dates = () => [today, tomorrow, ...store.schedules.map(s => s.date).filter(date => date > tomorrow).sort()];

  function day(date) {
    const schedule = get(date);
    const name = named(date, today);
    const open = () => openSchedule(date, today, draw);
    const remove = schedule && h('button', {
      class: 'link',
      onclick: async () => {
        if (!confirm(`Remove the schedule of ${said(date, today)}?`)) return;
        try { await removeSchedule(date); } catch (e) { alert(e.message); }
        draw();
      },
    }, 'remove');
    const head = h('div', { class: 'sched-head' },
      h('h3', {}, name ? [name, h('span', { class: 'muted when' }, D.long(date))] : D.long(date)),
      schedule?.made && schedule.pdf && h('a', { class: 'button', href: `/schedule/${date}.pdf`, download: `schedule-${date}.pdf` }, 'Download PDF'),
      schedule?.made && h('button', { class: 'link', title: 'Print it from here, or save it as a PDF in the print dialog', onclick: () => printSchedule(schedule, D.long(date)) }, 'print'),
      schedule ? [h('button', { class: 'link', onclick: open }, 'edit'), remove] : h('button', { onclick: open }, 'Create schedule'));
    if (!schedule) return h('div', { class: 'sched-day' }, head, h('p', { class: 'muted' }, `No schedule for ${said(date, today)} yet.`));
    return h('div', { class: 'sched-day' }, head,
      !schedule.made && h('div', { class: 'sched-wait' },
        h('p', {}, 'The blocks are saved. To fill them in and get the PDF, open the project folder ', h('code', {}, store.root),
          ' in a coding agent such as Claude Code or Codex and enter this prompt:'),
        promptBox(agentPrompt(date)),
        h('p', { class: 'muted' }, 'The schedule appears here when the agent is done.')),
      scheduleView(schedule));
  }

  // Any other day: the button asks which one, and it is then laid out in the same popup.
  const anotherDay = () => h('div', { class: 'sched-other' }, h('h3', {}, 'Another day'),
    h('button', { onclick: () => pickDay(today, draw) }, 'Create schedule'));

  function draw() {
    el.replaceChildren(h('h2', {}, 'Schedule'), ...dates().map(day), anotherDay(), notes);
  }

  current = { el, draw, pending: () => dates().some(date => get(date) && !get(date).made) };
  draw();
  return el;
}

// ---- the popup that asks which other day to lay out ----

function pickDay(today, changed) {
  const dialog = h('dialog', { class: 'pick-day' });
  const has = date => store.schedules.some(s => s.date === date);
  let date = D.addDays(today, 2); // the day chosen: to begin with, the first that has no row of its own on the dashboard
  let y = +date.slice(0, 4), m = +date.slice(5, 7) - 1; // the month shown
  const calendar = h('div', { class: 'mini' }), chosen = h('p', {});
  const go = h('button', { onclick: () => { dialog.close(); openSchedule(date, today, changed); } }, 'Continue');
  const step = n => () => {
    m += n;
    if (m > 11) { m = 0; y++; }
    if (m < 0) { m = 11; y--; }
    draw();
  };
  function draw(focus) {
    const cell = d => h('button', {
      class: ['day', d === date && 'is-picked', d === today && 'is-today', has(d) && 'has-schedule'].filter(Boolean).join(' '),
      disabled: d < today, 'aria-pressed': String(d === date), title: has(d) ? 'Has a schedule' : '',
      onclick: () => { date = d; draw(true); },
    }, +d.slice(8));
    calendar.replaceChildren(
      h('div', { class: 'pick-head' },
        h('button', { title: 'One month earlier', disabled: D.ymd(y, m, 1) <= today, onclick: step(-1) }, '←'),
        h('h4', {}, `${D.monthName(m)} ${y}`),
        h('button', { title: 'One month later', onclick: step(1) }, '→')),
      monthGrid(y, m, cell));
    chosen.replaceChildren(D.long(date), ...(has(date) ? [h('span', { class: 'muted' }, ' · has a schedule, which you can edit')] : []));
    if (focus) calendar.querySelector('.is-picked')?.focus();
  }
  draw();
  dialog.append(h('div', { class: 'dialog-body' },
    h('h2', {}, 'Schedule for another day'),
    h('p', { class: 'muted' }, 'Click the day.'),
    calendar,
    chosen,
    h('p', { class: 'dialog-foot' }, h('button', { class: 'link', onclick: () => dialog.close() }, 'cancel'), go)));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

// ---- the popup in which a day is laid out ----

function openSchedule(date, today, changed) {
  const dialog = h('dialog', { class: 'sched-dialog' });
  const courses = store.courses;
  const work = workOn(date, today);
  const existing = store.schedules.find(s => s.date === date);
  // A day mostly looks like the one before: the last schedule before this day, or else the next one after it.
  const previous = existing ? null : store.schedules.filter(s => s.date < date).at(-1) || store.schedules.find(s => s.date > date);
  // The blocks of a schedule to start from. Of another day, the meetings are left out; a block of a course that is gone as well.
  const outlineOf = (schedule, own) => (schedule?.blocks || [])
    .filter(b => CLOCK.test(b.start) && CLOCK.test(b.end) && KIND_NAMES[b.kind])
    .filter(b => (own || b.kind !== 'meeting') && (!forCourse(b.kind) || !b.courseId || courses.some(c => c.id === b.courseId)))
    .map(b => ({ start: b.start, end: b.end, kind: b.kind, courseId: b.courseId || '', title: b.title || '', label: kindName(b) && b.kind === 'other' ? kindName(b) : '' }));
  const meetings = store.state.events
    .filter(e => e.date === date && CLOCK.test(e.time || '') && e.kind !== 'deadline')
    .map(e => ({ start: e.time, end: clockOf(Math.min(minutesOf(e.time) + 60, 23 * 60 + 59)), kind: 'meeting', title: e.title || '' }));
  const offered = outlineOf(previous, false);
  let blocks = outlineOf(existing, true);
  let difficulty = (existing || previous) ? (existing || previous).difficulty !== false : true;
  // First the question whether the day starts from the outline of the previous one, when there is one.
  let step = !existing && offered.length ? 'ask' : 'layout';

  const courseName = cid => courses.find(c => c.id === cid)?.name || '';
  // The course a new block is for: one that has that kind of work on this day, if any.
  const firstCourse = kind => (courses.find(c => work[c.id] && TAKES[kind]?.(work[c.id]))
    || courses.find(c => work[c.id] && amount(work[c.id])) || courses[0])?.id || '';
  const newBlock = () => {
    const last = blocks.at(-1);
    // Two hours, from where the last block ends; late in the evening, as much as is left of the day.
    const start = last && CLOCK.test(last.end) ? Math.min(minutesOf(last.end), 22 * 60) : 8 * 60;
    // It is for work of the day that has no block yet; else for any work of the day.
    const open = courses.flatMap(c => ['read', 'exercise', 'review'].filter(kind => work[c.id] && TAKES[kind](work[c.id])).map(kind => [kind, c.id]));
    const covered = ([kind, cid]) => blocks.some(b => (b.kind === kind || (b.kind === 'study' && kind !== 'review'))
      && (b.courseId === cid || (kind === 'review' && !b.courseId)));
    const [kind, courseId] = open.find(pair => !covered(pair)) || open[0] || [courses.length ? 'read' : 'other', courses[0]?.id || ''];
    return { start: clockOf(start), end: clockOf(Math.min(start + 120, 23 * 60 + 59)), kind, courseId, title: '' };
  };
  /** Start laying out: from the given blocks, with the meetings the calendar has for this day. */
  function begin(from) {
    blocks = [...from, ...meetings].sort((a, b) => a.start.localeCompare(b.start));
    if (!blocks.length) blocks.push(newBlock());
    step = 'layout';
  }
  if (step === 'layout' && !existing) begin([]);
  if (!blocks.length) blocks.push(newBlock());
  const valid = b => CLOCK.test(b.start) && CLOCK.test(b.end) && b.end > b.start && (!needsCourse(b.kind) || !!b.courseId);

  /** What to say about a block that can still be created: it is for a course, but the plan of the day has nothing for it. */
  function warning(b) {
    if (!forCourse(b.kind)) return null;
    if (!b.courseId) {
      return b.kind === 'review' && !courses.some(c => work[c.id]?.reviews.length)
        ? 'No reviews are planned on this day.' : null;
    }
    const name = courseName(b.courseId), w = work[b.courseId];
    if (!name) return null;
    if (!w || !amount(w)) return `${name} is not in the plan of this day.`;
    if (TAKES[b.kind](w)) return null;
    return `${{ read: 'Nothing to read is', exercise: 'No exercises are', study: 'Nothing to read or solve is', review: 'No reviews are' }[b.kind]} planned for ${name} on this day.`;
  }

  // What the layout leaves out, said while it is made.
  function notes() {
    const out = [];
    for (const course of courses) {
      const w = work[course.id];
      if (!w) continue;
      const has = (...kinds) => blocks.some(b => kinds.includes(b.kind) && (b.courseId === course.id || (b.kind === 'review' && !b.courseId)));
      if (w.reading.length && !has('read', 'study')) out.push(`${course.name} has ${pagesCount(w)} to read but no Read block.`);
      if (w.exercises.length && !has('exercise', 'study')) out.push(`${course.name} has ${count(w.exercises.length, 'exercise')} planned but no Exercise block.`);
      if (w.reviews.length && !has('review')) out.push(`${course.name} has ${count(w.reviews.length, 'review')} planned but there is no Review block for it.`);
    }
    return out;
  }

  // The parts of the popup that change while the day is laid out. Only they are
  // redrawn: a field that is being typed in stays as it is.
  const rowsEl = h('div', {}), notesEl = h('div', {}), ownEl = h('div', {}), problemEl = h('p', { class: 'problem', hidden: true });
  const createButton = h('button', { onclick: create }, 'Create schedule');
  const update = () => {
    notesEl.replaceChildren(...notes().map(text => h('p', { class: 'muted note' }, text)));
    createButton.disabled = !blocks.length || !blocks.every(valid);
  };
  const drawRows = () => { rowsEl.replaceChildren(...blocks.map(blockRow)); drawOwn(); update(); };
  // The student's own categories, each with a way to take it off the list. A block that has it keeps it.
  function drawOwn() {
    const own = ownKinds();
    ownEl.replaceChildren(...(own.length ? [h('p', { class: 'muted note sched-own' }, 'Your own categories: ',
      own.map((name, i) => [i > 0 && ', ', name, ' ', h('button', {
        class: 'link', title: `Take “${name}” off the list`, 'aria-label': `Take ${name} off the list`,
        onclick: () => {
          const rest = ownKinds().filter(k => k !== name);
          if (rest.length) store.state.scheduleKinds = rest; else delete store.state.scheduleKinds;
          save();
          drawRows();
        },
      }, '×')]))] : []));
  }

  /**
   * Move a block one place up (-1) or down (1). The two blocks change places in the
   * day as well: the one that goes up starts where the other one started, the other
   * follows it, each as long as it was, with the same pause between them.
   */
  function shift(b, by) {
    const at = blocks.indexOf(b), to = at + by;
    if (at < 0 || to < 0 || to >= blocks.length) return false;
    const [upper, lower] = by < 0 ? [blocks[to], b] : [b, blocks[to]];
    const timed = x => CLOCK.test(x.start) && CLOCK.test(x.end) && x.end > x.start;
    // Blocks without proper times, or not in the order of the day, only change places in the list.
    if (timed(upper) && timed(lower) && upper.start <= lower.start) {
      const END = 23 * 60 + 59, clamp = m => clockOf(Math.min(m, END));
      const start = minutesOf(upper.start), pause = Math.max(0, minutesOf(lower.start) - minutesOf(upper.end));
      const long = x => minutesOf(x.end) - minutesOf(x.start), [first, second] = [long(lower), long(upper)];
      lower.start = clockOf(start);
      lower.end = clamp(start + first);
      upper.start = clamp(Math.min(start + first + pause, END - 1));
      upper.end = clamp(start + first + pause + second);
    }
    blocks[at] = blocks[to];
    blocks[to] = b;
    return true;
  }
  /** With an arrow: one place. */
  function move(b, by) {
    if (!shift(b, by)) return;
    drawRows();
    // The same arrow of the block again, to move it further with the keyboard; at an end of the list, the other one.
    const arrows = rowsEl.children[blocks.indexOf(b)].querySelectorAll('.move button');
    (arrows[by < 0 ? 0 : 1].disabled ? arrows[by < 0 ? 1 : 0] : arrows[by < 0 ? 0 : 1]).focus();
  }
  /** By dragging: to the place `to` of the list, past the blocks between one after the other. */
  function place(b, to) {
    for (let at = blocks.indexOf(b); at !== to; at += Math.sign(to - at)) shift(b, Math.sign(to - at));
    drawRows();
  }
  /** A block is dragged by its row, wherever that is not a field: a line shows where it would go. */
  function drag(b, e) {
    e.preventDefault(); // no text is selected on the way
    const els = [...rowsEl.children], from = blocks.indexOf(b);
    let to = from;
    const mark = () => els.forEach((el, i) => {
      el.classList.toggle('drop-before', i === to && to < from);
      el.classList.toggle('drop-after', i === to && to > from);
    });
    const over = ev => {
      // Its place: before the first block whose middle is below the pointer.
      const slot = els.filter(el => { const r = el.getBoundingClientRect(); return ev.clientY >= r.top + r.height / 2; }).length;
      to = slot > from ? slot - 1 : slot;
      mark();
    };
    const end = ev => {
      removeEventListener('pointermove', over);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      dialog.classList.remove('is-dragging');
      els.forEach(el => el.classList.remove('dragging', 'drop-before', 'drop-after'));
      if (ev.type === 'pointerup' && to !== from) place(b, to);
    };
    els[from].classList.add('dragging');
    dialog.classList.add('is-dragging');
    addEventListener('pointermove', over);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  }

  function blockRow(b) {
    const row = h('div', {
      class: 'sched-row',
      onpointerdown: e => { if (e.button === 0 && !e.target.closest('input, select, button')) drag(b, e); },
    });
    const warn = h('p', { class: 'sched-warn', hidden: true });
    const grip = () => h('span', { class: 'grip', title: 'Drag to move this block', 'aria-hidden': 'true' }, '⋮⋮');
    // After any change of the block: whether it can be created, and whether it would stay empty.
    const check = () => {
      row.classList.toggle('invalid', !valid(b));
      // A block for a course has the colour of that course.
      const color = forCourse(b.kind) && courses.find(c => c.id === b.courseId)?.color;
      if (color && COLOR.test(color)) row.style.setProperty('--course', color); else row.style.removeProperty('--course');
      const text = warning(b);
      warn.textContent = text || '';
      warn.hidden = !text;
      update();
    };
    const time = key => h('input', { type: 'time', value: b[key], 'aria-label': key === 'start' ? 'From' : 'To',
      oninput: e => { b[key] = e.target.value; check(); } });
    // After a block has become another kind, the field after it is another one.
    const fill = () => {
      const kinds = [...KINDS.filter(([k]) => courses.length || !forCourse(k)), ...OLD_KINDS.filter(([k]) => k === b.kind)];
      if (b.naming) return name(kinds);
      const mine = b.kind === 'other' && b.label ? b.label : '';
      // The student's own categories, with the one this block has, should it be off the list.
      const own = [...new Set([...ownKinds(), ...(mine ? [mine] : [])])];
      const kind = select([...kinds, ...own.map(k => [OWN + k, k]), [ADD, 'Add your own…']], mine ? OWN + mine : b.kind, v => {
        if (v === ADD) {
          b.naming = true;
          fill();
          row.querySelector('input[type="text"]').focus();
          return;
        }
        if (v.startsWith(OWN)) [b.kind, b.label] = ['other', v.slice(OWN.length)];
        else [b.kind, b.label] = [v, ''];
        if (needsCourse(b.kind) && !b.courseId) b.courseId = firstCourse(b.kind);
        fill();
        row.querySelector('select').focus();
        check();
      }, { 'aria-label': 'What' });
      row.replaceChildren(
        grip(), time('start'), h('span', { class: 'muted' }, '–'), time('end'), kind,
        forCourse(b.kind)
          ? select([...(b.kind === 'review' ? [['', 'All courses']] : []), ...courses.map(c => [c.id, c.name])],
              b.kind === 'review' || courses.some(c => c.id === b.courseId) ? b.courseId : '',
              v => { b.courseId = v; check(); }, { class: 'wide', 'aria-label': 'Course' })
          : h('input', { type: 'text', class: 'wide', value: b.title, placeholder: b.kind === 'meeting' ? 'with whom, or about what' : 'note (optional)',
              oninput: e => { b.title = e.target.value.trim(); } }),
        h('span', { class: 'move' },
          h('button', { class: 'link', title: 'Move this block earlier', 'aria-label': 'Move this block earlier', disabled: blocks[0] === b, onclick: () => move(b, -1) }, '↑'),
          h('button', { class: 'link', title: 'Move this block later', 'aria-label': 'Move this block later', disabled: blocks.at(-1) === b, onclick: () => move(b, 1) }, '↓')),
        h('button', { class: 'link', title: 'Remove this block', onclick: () => { blocks = blocks.filter(x => x !== b); drawRows(); } }, '×'));
    };
    // In place of the list of categories: the field that asks for the name of a new one.
    function name(kinds) {
      let over = false;
      const end = text => {
        if (over) return; // leaving the field ends it too: only once
        over = true;
        b.naming = false;
        const given = (text || '').trim().replace(/\s+/g, ' ').slice(0, 40);
        const same = x => x.toLowerCase() === given.toLowerCase();
        const known = kinds.find(([, label]) => same(label));
        if (known) [b.kind, b.label] = [known[0], ''];
        else if (given) {
          const have = ownKinds().find(same);
          if (!have) {
            store.state.scheduleKinds = [...ownKinds(), given];
            save();
          }
          [b.kind, b.label] = ['other', have || given];
        }
        if (needsCourse(b.kind) && !b.courseId) b.courseId = firstCourse(b.kind);
        const at = blocks.indexOf(b);
        drawRows(); // the other blocks are offered the new category as well
        rowsEl.children[at]?.querySelector('select')?.focus();
      };
      const field = h('input', {
        type: 'text', class: 'wide', maxlength: 40, placeholder: 'name of your category', 'aria-label': 'Name of your category',
        onkeydown: e => {
          if (e.key === 'Enter') { e.preventDefault(); end(field.value); }
          if (e.key === 'Escape') { e.preventDefault(); end(''); } // not the whole popup
        },
        onblur: () => end(field.value),
      });
      row.replaceChildren(
        grip(), time('start'), h('span', { class: 'muted' }, '–'), time('end'), field,
        h('button', { onclick: () => end(field.value) }, 'Add'),
        h('button', { class: 'link', onmousedown: e => e.preventDefault(), onclick: () => end('') }, 'cancel'));
    }
    fill();
    check();
    return h('div', { class: 'sched-block' }, row, warn);
  }

  async function create() {
    problemEl.hidden = true;
    createButton.disabled = true;
    try {
      await saveSchedule(date, {
        difficulty,
        blocks: blocks.map(b => (forCourse(b.kind) ? { start: b.start, end: b.end, kind: b.kind, courseId: b.courseId }
          : { start: b.start, end: b.end, kind: b.kind, title: b.title, ...(b.kind === 'other' && b.label ? { label: b.label } : {}) })),
        work,
      });
      hideLeft(date, false); // a schedule that is created shows all of it
      step = 'saved';
      changed(); // the dashboard behind the popup shows it at once
      draw();
    } catch (e) {
      problemEl.textContent = e.message;
      problemEl.hidden = false;
      update();
    }
  }

  const title = () => h('h2', {}, `Schedule for ${said(date, today)}`, named(date, today) && h('span', { class: 'muted when' }, D.long(date)));
  const cancel = () => h('button', { class: 'link', onclick: () => dialog.close() }, 'cancel');

  function draw() {
    if (step === 'saved') {
      dialog.replaceChildren(h('div', { class: 'dialog-body' },
        h('h2', {}, `Schedule for ${said(date, today)}`),
        h('p', {}, 'The blocks are saved. Now let a coding agent work out what to do in each block and make the PDF:'),
        h('ol', {},
          h('li', {}, 'Open the project folder ', h('code', {}, store.root), ' in a coding agent such as Claude Code or Codex.'),
          h('li', {}, 'Enter this prompt:', promptBox(agentPrompt(date))),
          h('li', {}, 'When the agent is done, the schedule is on the dashboard, with a button to download it as a PDF.')),
        h('p', { class: 'dialog-foot' }, h('button', { onclick: () => dialog.close() }, 'OK'))));
      return;
    }
    if (step === 'ask') {
      const what = b => [forCourse(b.kind) ? KIND_NAMES[b.kind] : kindName(b), forCourse(b.kind) ? courseName(b.courseId) || (b.kind === 'review' && 'All courses') : b.title]
        .filter(Boolean).join(' · ') || 'Other';
      dialog.replaceChildren(h('div', { class: 'dialog-body' },
        title(),
        h('p', {}, 'Do you want to use the same outline as ',
          previous.date < date ? `on your previous day, ${D.long(previous.date)}?` : `on ${D.long(previous.date)}?`),
        h('table', { class: 'sched-outline' }, h('tbody', {}, offered.map(b => h('tr', {},
          h('td', { class: 'muted' }, `${b.start}–${b.end}`), h('td', {}, what(b)))))),
        h('p', { class: 'muted' }, 'You can change the blocks afterwards. What to do in them is worked out anew from the plan of this day.'),
        h('p', { class: 'dialog-foot' },
          cancel(),
          h('button', { onclick: () => { begin([]); draw(); } }, 'Start from scratch'),
          h('button', { onclick: () => { begin(offered); draw(); } }, 'Use the same outline'))));
      return;
    }
    const planned = courses.filter(c => work[c.id] && amount(work[c.id]));
    drawRows();
    dialog.replaceChildren(h('div', { class: 'dialog-body' },
      title(),
      h('p', { class: 'muted' },
        'Say when you read and when you do exercises for which course, when you review, and what else is in the day. Drag a block, or use its arrows, to move it earlier or later in the day; the last entry in the list of categories adds one of your own. What to read, solve and review in each block is worked out from the plan of that day.'),
      h('h3', {}, 'The plan of that day'),
      planned.length
        ? h('ul', { class: 'sched-plan' }, planned.map(c => h('li', {}, h('i', { class: 'dot', style: `background:${c.color}` }), c.name, h('span', { class: 'muted' }, ` ${amount(work[c.id])}`))))
        : h('p', { class: 'muted' }, 'Nothing is planned on this day: no course has it as a study day, or all the work is done.'),
      h('h3', {}, 'Blocks'),
      rowsEl,
      h('p', { class: 'sched-add' }, h('button', { onclick: () => { blocks.push(newBlock()); drawRows(); rowsEl.lastChild.querySelector('input').focus(); } }, 'Add block')),
      ownEl,
      notesEl,
      h('label', { class: 'sched-check' },
        h('input', { type: 'checkbox', checked: difficulty, onchange: e => { difficulty = e.target.checked; } }),
        'Take the difficulty of the assigned work into account'),
      h('p', { class: 'muted' },
        'A block then gets fewer of the hard exercises and more of the easy ones. Your agent estimates the assigned exercises that have no estimate yet. ',
        'The schedule itself never shows how hard an exercise is.'),
      existing?.made && h('p', { class: 'muted' }, 'Creating it again replaces the schedule you have for this day: your agent then fills it in anew.'),
      problemEl,
      h('p', { class: 'dialog-foot' }, cancel(), createButton)));
  }

  draw();
  dialog.addEventListener('close', () => { dialog.remove(); changed(); });
  document.body.append(dialog);
  dialog.showModal();
}
