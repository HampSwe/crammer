import { h, select } from './dom.js';
import { store, cstate, save, saveCourse, setArchived, textOn } from './store.js';
import * as D from './dates.js';
import { computePlan, pagesRead, setPagesRead, RATINGS } from './plan.js';
import { monthGrid } from './calendar.js';
import { courseEditor, gettingStarted } from './editor.js';
import { meters, pagesText, chapterHref } from './widgets.js';

let editingId = null; // the course whose editor is open

/** Called when the user navigates: the editor does not stay open in the background. */
export function leaveEditor() {
  editingId = null;
}

export function renderCourse(root, course) {
  const { state } = store;
  const cs = cstate(course.id);
  const today = D.today();
  const exercises = new Map(course.chapters.flatMap(ch => ch.exercises.map(ex => [ex.id, { ex, ch }])));
  const rowEls = new Map();   // exercise id -> row element
  const chapterEls = new Map(); // chapter id -> the elements showing its figures
  const aside = h('aside', {});
  const progress = h('div', {});
  let picking = null;         // { id, kind: 'done' | 'review' }: the row asking "how did it go?"
  let renaming = null;        // the id of the exercise being renamed
  let plan = computePlan(course, cs, state, today);

  const editing = editingId === course.id;
  const titleDot = h('i', { class: 'dot', style: `background:${course.color}` });
  const titleText = h('span', {}, course.name);
  const title = h('h2', {}, titleDot, titleText);
  const edit = on => () => {
    editingId = on ? course.id : null;
    renderCourse(root, course);
  };

  /** Something in the state changed: save it and refresh everything derived from it. */
  function changed() {
    save();
    refresh();
  }

  /** Recompute the plan and redraw what depends on it. */
  function refresh() {
    titleText.textContent = course.name;
    titleDot.style.background = course.color;
    plan = computePlan(course, cs, state, today);
    drawAside();
    drawProgress();
    for (const [id, el] of rowEls) {
      const slot = el.querySelector('.estimate');
      if (slot) slot.replaceWith(estimate(exercises.get(id).ex));
    }
  }

  function drawProgress() {
    const { totals } = plan;
    progress.replaceChildren(...(totals.pages || totals.exercises ? [meters(course, totals)] : []));
  }

  // ---- exercise rows ----

  function estimate(ex) {
    if (!cs.showEstimates || !ex.estimate) return h('span', { class: 'estimate' });
    const minutes = cs.exercises[ex.id]?.done ? null : plan.model.predict(ex);
    return h('span', {
      class: 'estimate muted',
      title: 'Estimated difficulty and amount of computation, 1–10 relative to the other exercises in this course',
    }, `D${ex.estimate.difficulty} C${ex.estimate.computation}`, minutes != null && ` · ~${D.duration(minutes)}`);
  }

  function redrawRow(id) {
    if (!rowEls.has(id)) return;
    const el = row(exercises.get(id).ex);
    rowEls.get(id).replaceWith(el);
    rowEls.set(id, el);
    return el;
  }

  function pick(next) {
    const previous = picking;
    picking = next;
    if (previous && previous.id !== next?.id) redrawRow(previous.id);
    if (next) redrawRow(next.id);
  }

  const choices = onPick => [
    RATINGS.map(([value, label]) => h('button', { class: `rate ${value}`, onclick: () => onPick(value) }, label)),
    h('button', { class: 'link', onclick: () => pick(null) }, 'cancel'),
  ];

  /** The two fields that replace the name of an exercise while it is being renamed. */
  function renameBox(ex) {
    const label = h('input', { type: 'text', class: 'label', value: ex.label, title: 'Label' });
    const description = h('input', { type: 'text', class: 'title', value: ex.title || '', placeholder: 'description (optional)' });
    const finish = keep => {
      if (renaming !== ex.id) return; // already finished; removing the fields fires focusout once more
      renaming = null;
      const newLabel = label.value.trim() || ex.label;
      const newTitle = description.value.trim();
      if (keep && (newLabel !== ex.label || newTitle !== (ex.title || ''))) {
        ex.label = newLabel;
        if (newTitle) ex.title = newTitle;
        else delete ex.title;
        saveCourse(course);
        refresh();
      }
      redrawRow(ex.id);
    };
    return h('span', {
      class: 'name renaming',
      onkeydown: e => {
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      },
      onfocusout: e => { if (!e.currentTarget.contains(e.relatedTarget)) finish(true); },
    }, label, description);
  }

  function startRename(ex) {
    renaming = ex.id;
    const label = redrawRow(ex.id).querySelector('input.label');
    label.focus();
    label.select();
  }

  function row(ex) {
    const st = cs.exercises[ex.id] || {};
    const done = st.done;
    const asking = picking?.id === ex.id ? picking.kind : null;
    const update = () => { changed(); };

    const toggle = e => {
      if (done) {
        const extra = (st.reviews || []).length ? ' and its reviews' : '';
        if (confirm(`Uncheck ${ex.label}? This clears its date, rating and time${extra}.`)) {
          delete cs.exercises[ex.id];
          picking = null;
          changed();
          redrawRow(ex.id);
          updateChapter(exercises.get(ex.id).ch);
        } else e.target.checked = true;
      } else {
        e.target.checked = false;
        pick(asking === 'done' ? null : { id: ex.id, kind: 'done' });
      }
    };
    const finish = rating => {
      cs.exercises[ex.id] = { ...st, done: { date: today, rating, minutes: null } };
      picking = null;
      changed();
      redrawRow(ex.id).querySelector('.minutes')?.focus();
      updateChapter(exercises.get(ex.id).ch);
    };
    const addReview = feel => {
      st.reviews = [...(st.reviews || []), { date: today, feel }];
      picking = null;
      changed();
      redrawRow(ex.id);
    };

    const parts = [
      h('input', { type: 'checkbox', checked: !!done, title: done ? 'Solved' : 'Mark as solved', 'aria-label': `Exercise ${ex.label} solved`, onchange: toggle }),
      renaming === ex.id
        ? renameBox(ex)
        : h('span', { class: 'name' },
            h('button', { class: 'rename', title: 'Click to rename', onclick: () => startRename(ex) },
              h('b', {}, ex.label), ex.title && ` ${ex.title}`),
            estimate(ex)),
    ];
    if (asking === 'done') parts.push(h('span', { class: 'ask' }, h('span', { class: 'muted' }, 'How did it go?'), choices(finish)));
    if (done) {
      parts.push(h('span', { class: 'did' },
        select(RATINGS, done.rating, v => { done.rating = v; update(); redrawRow(ex.id); }, { class: `rating ${done.rating}`, title: 'How it went' }),
        h('input', { type: 'date', value: done.date, max: today, title: 'Date solved',
          onchange: e => { if (e.target.value) { done.date = e.target.value; update(); } else e.target.value = done.date; } }),
        h('input', { type: 'number', class: 'minutes', min: 0, placeholder: 'min', value: done.minutes ?? '', title: 'Minutes spent',
          onchange: e => { const n = parseInt(e.target.value, 10); done.minutes = n > 0 ? n : null; e.target.value = done.minutes ?? ''; update(); } })));
      parts.push(h('span', { class: 'reviews' },
        (st.reviews || []).map(r => h('span', { class: 'review' },
          h('span', { class: 'muted' }, 'reviewed'),
          h('input', { type: 'date', value: r.date, max: today, title: 'Date reviewed',
            onchange: e => { if (e.target.value) { r.date = e.target.value; update(); } else e.target.value = r.date; } }),
          select(RATINGS, r.feel, v => { r.feel = v; update(); redrawRow(ex.id); }, { class: `rating ${r.feel}`, title: 'How the review felt' }),
          h('button', { class: 'link', title: 'Remove this review',
            onclick: () => { st.reviews = st.reviews.filter(x => x !== r); update(); redrawRow(ex.id); } }, '×'))),
        asking === 'review'
          ? h('span', { class: 'ask' }, h('span', { class: 'muted' }, 'How did the review feel?'), choices(addReview))
          : h('button', { class: 'link', onclick: () => pick({ id: ex.id, kind: 'review' }) }, (st.reviews || []).length ? '+ review' : 'review')));
    }
    return h('div', { class: `ex${done ? ` done r-${done.rating}` : ''}` }, parts);
  }

  // ---- chapters: what to read, and which exercises to solve ----

  /** Refresh the figures of a chapter: pages left to read, exercises solved. */
  function updateChapter(ch) {
    const { left, solved } = chapterEls.get(ch.id);
    const unread = ch.pages - pagesRead(cs, ch);
    left.textContent = unread > 0 ? `${unread} left` : 'all read';
    left.className = unread > 0 ? 'muted' : 'met';
    const n = ch.exercises.filter(ex => cs.exercises[ex.id]?.done).length;
    solved.textContent = `${n} / ${ch.exercises.length} solved`;
    solved.className = n === ch.exercises.length ? 'met' : 'muted';
  }

  const chapters = course.chapters.map(ch => {
    chapterEls.set(ch.id, { left: h('span', {}), solved: h('span', {}) });
    const { left, solved } = chapterEls.get(ch.id);
    for (const ex of ch.exercises) rowEls.set(ex.id, row(ex));
    updateChapter(ch);
    return h('section', { class: 'chapter' },
      h('h3', {}, chapterHref(course, ch)
        ? h('a', { href: chapterHref(course, ch), target: '_blank', rel: 'noopener', title: 'Open the material of this chapter' }, ch.title)
        : ch.title),
      ch.pages > 0 && h('div', { class: 'part' },
        h('div', { class: 'part-name' }, 'Read'),
        h('div', { class: 'reading' },
          h('label', {},
            h('input', { type: 'number', class: 'pages', min: 0, max: ch.pages, value: pagesRead(cs, ch), title: 'Pages you have read',
              onchange: e => { e.target.value = setPagesRead(cs, ch, e.target.value, today); changed(); updateChapter(ch); } }),
            ` of ${ch.pages} pages read`),
          left)),
      ch.exercises.length > 0 && h('div', { class: 'part' },
        h('div', { class: 'part-name' }, 'Exercises', solved),
        h('div', { class: 'list' }, ch.exercises.map(ex => rowEls.get(ex.id)))),
      !ch.pages && !ch.exercises.length && h('p', { class: 'muted' }, 'Nothing in this chapter yet.'));
  });

  // ---- sidebar: the plan, the study days, the settings ----

  function planBox() {
    const { exam, today: t, totals, perDay } = plan;
    const items = [];
    const add = (term, ...value) => items.push(h('dt', {}, term), h('dd', {}, value));

    add('Exam', exam
      ? [exam.name && `${exam.name}, `, D.long(exam.date), h('div', { class: 'muted' }, D.inDays(D.diffDays(today, exam.date)))]
      : h('span', { class: 'muted' }, 'not set — click its day on the dashboard calendar'));
    if (exam) {
      add('Study days', plan.days.length
        ? [`${plan.days.length} left`, !t.scheduled && h('div', { class: 'muted' }, `next ${D.long(plan.days[0])}`)]
        : h('span', { class: plan.problem ? 'problem' : 'muted' }, 'none left — pick them below'));
    }
    if (perDay && (perDay.pages || perDay.exercises)) {
      add(t.scheduled ? 'Today' : 'Per day',
        t.scheduled
          ? [perDay.pages > 0 && h('div', { class: t.pagesDone >= perDay.pages ? 'met' : '' }, `${t.pagesDone} / ${perDay.pages} pages`),
             t.reading.length > 0 && h('div', { class: 'muted', title: 'Pages are counted within each chapter' }, pagesText(t.reading)),
             perDay.exercises > 0 && h('div', { class: t.exercisesDone >= perDay.exercises ? 'met' : '' }, `${t.exercisesDone} / ${perDay.exercises} exercises`),
             t.next.length > 0 && h('div', { class: 'muted' }, t.next.map(ex => ex.label).join(', '))]
          : [perDay.pages > 0 && h('div', {}, `${perDay.pages} pages`), perDay.exercises > 0 && h('div', {}, `${perDay.exercises} exercises`)],
        perDay.minutes != null && h('div', { class: 'muted' }, `~${D.duration(perDay.minutes)} of exercises`));
    }
    if (totals.unsolved > 0) add('Not solved', `${totals.unsolved} ${totals.unsolved === 1 ? 'exercise' : 'exercises'}`);
    if (totals.minutesLogged || totals.minutesLeft != null) {
      add('Time',
        totals.minutesLogged > 0 && h('div', {}, `${D.duration(totals.minutesLogged)} logged`),
        totals.minutesLeft != null && h('div', { class: 'muted' }, `~${D.duration(totals.minutesLeft)} of exercises left`));
    }
    return h('dl', {}, items);
  }

  function studyDays() {
    const picked = new Set(cs.studyDays);
    const examDates = new Set(state.exams.filter(e => e.courseId === course.id).map(e => e.date));
    const cell = date => {
      const cls = ['day'];
      const blocked = state.blocked[date];
      if (picked.has(date)) cls.push('is-study');
      if (blocked) cls.push('is-blocked');
      if (examDates.has(date)) cls.push('is-exam');
      if (date === today) cls.push('is-today');
      const title = examDates.has(date) ? 'Exam' : blocked ? `Blocked: ${blocked.note || blocked.type}` : '';
      return h('button', {
        class: cls.join(' '),
        style: picked.has(date) && !blocked ? `background:${course.color};color:${textOn(course.color)}` : '',
        disabled: date < today || !!blocked || examDates.has(date),
        title,
        onclick: () => {
          cs.studyDays = picked.has(date) ? cs.studyDays.filter(d => d !== date) : [...cs.studyDays, date].sort();
          changed();
        },
      }, +date.slice(8));
    };
    // From this month through the month of the exam.
    const last = plan.exam ? plan.exam.date : D.addDays(today, 31);
    const months = [];
    let y = +today.slice(0, 4), m = +today.slice(5, 7) - 1;
    while (D.ymd(y, m, 1) <= last && months.length < 8) {
      months.push(h('div', { class: 'mini' }, h('h4', {}, `${D.monthName(m)} ${y}`), monthGrid(y, m, cell)));
      if (++m > 11) { m = 0; y++; }
    }
    const fill = keep => () => {
      const span = D.range(today, D.addDays(plan.exam.date, -1));
      const inSpan = new Set(span);
      cs.studyDays = [...cs.studyDays.filter(d => !inSpan.has(d)), ...span.filter(d => !state.blocked[d] && keep(d))].sort();
      changed();
    };
    return h('div', { class: 'study-days' },
      h('h3', {}, 'Study days'),
      h('p', { class: 'muted' }, 'Click the days you will work on this course.'),
      plan.exam && h('p', { class: 'fill' }, 'Until the exam: ',
        h('button', { class: 'link', onclick: fill(() => true) }, 'every day'),
        h('button', { class: 'link', onclick: fill(d => D.weekday(d) < 5) }, 'weekdays'),
        h('button', { class: 'link', onclick: fill(() => false) }, 'none')),
      months);
  }

  function settings() {
    if (!exercises.size) return null;
    const any = [...exercises.values()].some(({ ex }) => ex.estimate);
    if (!any) {
      // Nothing to switch on yet: say how to get estimates instead of showing a box that cannot be ticked.
      return h('div', { class: 'settings' },
        h('h3', {}, 'Effort estimates'),
        h('p', { class: 'muted' },
          'This course has none yet. A coding agent working in the project folder can estimate how much work each exercise is; ',
          'the days can then be balanced by expected time instead of by number of exercises. ',
          h('code', {}, 'AGENTS.md'), ' tells it how.'));
    }
    return h('div', { class: 'settings' },
      h('label', {},
        h('input', { type: 'checkbox', checked: cs.showEstimates,
          onchange: e => {
            cs.showEstimates = e.target.checked;
            changed();
            aside.querySelector('.settings input')?.focus(); // the sidebar was redrawn
          } }),
        'Use effort estimates'),
      h('p', { class: 'muted' },
        'Shows the estimated difficulty and computation of each exercise and balances the days by expected time instead of by number of exercises.'));
  }

  function drawAside() {
    aside.replaceChildren(...[planBox(), studyDays(), settings()].filter(Boolean));
  }

  drawAside();
  drawProgress();
  let content;
  if (editing) {
    content = courseEditor(course, {
      changed: () => { refresh(); dispatchEvent(new Event('crammer:tabs')); },
      done: edit(false),
    });
  } else if (chapters.length) content = chapters;
  else content = gettingStarted(course, edit(true));
  root.replaceChildren(h('div', { class: 'course' },
    h('div', { class: 'chapters' },
      h('div', { class: 'course-head' },
        title,
        h('span', { class: 'actions push' },
          editing
            ? h('button', { onclick: edit(false) }, 'Done editing')
            : h('button', { onclick: edit(true) }, 'Edit course'),
          !editing && !course.archived && h('button', {
            title: 'Take this course off the dashboard and out of the plan, and keep it in the archive',
            onclick: () => {
              if (!confirm(`Archive “${course.name}”?\n\nIt is taken off the dashboard and out of the plan. ` +
                  'Everything you recorded is kept, and you can always restore it from the archive (top right).')) return;
              setArchived(course, true);
              location.hash = '#/archive';
            },
          }, 'Archive'))),
      course.archived && h('p', { class: 'archived-note' },
        'This course is archived: it is not on the dashboard and nothing is planned for it. ',
        h('button', { onclick: () => { setArchived(course, false); dispatchEvent(new Event('crammer:courses')); } }, 'Restore')),
      progress,
      content),
    aside));
}
