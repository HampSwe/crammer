import { h, select } from './dom.js';
import { store, cstate, save, saveCourse, setArchived, textOn, unit } from './store.js';
import * as D from './dates.js';
import { computePlan, pagesRead, setPagesRead, correctPagesRead, readOn, unreadOn, blockedShare, reviewTarget, RATINGS } from './plan.js';
import { monthGrid } from './calendar.js';
import { courseEditor, gettingStarted } from './editor.js';
import { meters, pagesText, chapterHref, materialHref, exerciseLabels, daysLeft, pagesHelp, decimalBox } from './widgets.js';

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
  let marking = null;         // the id of the chapter asking whether to mark all its exercises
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
    for (const ch of course.chapters) drawReadToday(ch);
    legend.hidden = !estimatesShown();
    for (const [id, el] of rowEls) {
      const { ex } = exercises.get(id);
      el.querySelector('.estimate')?.replaceWith(estimate(ex));
    }
  }

  function drawProgress() {
    const { totals } = plan;
    progress.replaceChildren(...(totals.pages || totals.exercises ? [meters(course, totals)] : []));
  }

  // ---- exercise rows ----

  // The estimates can be used for the plan without being shown: seeing them
  // beforehand can change how one approaches an exercise.
  const estimatesShown = () => cs.showEstimates && cs.estimatesVisible;
  const legend = h('p', { class: 'legend muted', hidden: !estimatesShown() },
    h('b', {}, 'D'), ' = Difficulty, ', h('b', {}, 'C'), ' = Computation: the estimated difficulty and amount of computation ',
    'of an exercise, each from 1 to 10 relative to the other exercises of this course.');

  function estimate(ex) {
    if (!estimatesShown() || !ex.estimate) return h('span', { class: 'estimate' });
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

    // The date of a solved exercise or of a review. It can be left out; what has no
    // date is not in the statistics per day.
    // Without a date, the words stand where the date would: an unseen date field
    // under them keeps its width, so that what follows stays in line with the rows above.
    const dateField = (entry, what) => (entry.date
      ? [h('input', { type: 'date', value: entry.date, max: today, title: `Date ${what}`,
          onchange: e => { entry.date = e.target.value || null; update(); if (!entry.date) redrawRow(ex.id); } }),
        h('button', { class: 'link nodate', title: 'Leave the date out. It is then not counted in the statistics per day.',
          onclick: () => { entry.date = null; update(); redrawRow(ex.id); } }, 'no date')]
      : [h('span', { class: 'undated' },
          h('input', { type: 'date', value: today, max: today, disabled: true, tabIndex: -1, 'aria-hidden': 'true' }),
          h('span', { class: 'muted', title: 'Not counted in the statistics per day' }, 'no date')),
        h('button', { class: 'link nodate', title: 'Give it a date: today, which you can change',
          onclick: () => { entry.date = today; update(); redrawRow(ex.id); } }, 'add date')]);

    const parts = [
      h('input', { type: 'checkbox', checked: !!done, title: done ? 'Solved' : 'Mark as solved', 'aria-label': `Exercise ${ex.label} solved`, onchange: toggle }),
      renaming === ex.id
        ? renameBox(ex)
        : h('span', { class: 'name' },
            // The name opens the exercise in the material when it knows its place there; "edit" renames it.
            materialHref(course, ex.link)
              ? h('a', { class: 'open', href: materialHref(course, ex.link), target: '_blank', rel: 'noopener', title: 'Open this exercise in the material' },
                  h('b', {}, ex.label), ex.title)
              : h('span', { class: 'text' }, h('b', {}, ex.label), ex.title),
            h('button', { class: 'link edit', title: 'Rename this exercise', onclick: () => startRename(ex) }, 'edit'),
            estimate(ex)),
    ];
    if (asking === 'done') parts.push(h('span', { class: 'ask' }, h('span', { class: 'muted' }, 'How did it go?'), choices(finish)));
    if (done) {
      parts.push(h('span', { class: 'did' },
        select(RATINGS, done.rating, v => { done.rating = v; update(); redrawRow(ex.id); }, { class: `rating ${done.rating}`, title: 'How it went' }),
        dateField(done, 'solved'),
        h('input', { type: 'number', class: 'minutes', min: 0, placeholder: 'min', value: done.minutes ?? '', title: 'Minutes spent',
          onchange: e => { const n = parseInt(e.target.value, 10); done.minutes = n > 0 ? n : null; e.target.value = done.minutes ?? ''; update(); } })));
      parts.push(h('span', { class: 'reviews' },
        (st.reviews || []).map(r => h('span', { class: 'review' },
          h('span', { class: 'muted' }, 'reviewed'),
          dateField(r, 'reviewed'),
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
    const { left, solved, pages, readAll } = chapterEls.get(ch.id);
    const unread = ch.pages - pagesRead(cs, ch);
    pages.value = pagesRead(cs, ch);
    readAll.classList.toggle('none', unread <= 0);
    drawReadToday(ch);
    left.textContent = unread > 0 ? `${unread} left` : ''; // nothing when all is read: the numbers say so
    left.hidden = unread <= 0;
    left.className = unread > 0 ? 'muted' : 'met';
    const n = ch.exercises.filter(ex => cs.exercises[ex.id]?.done).length;
    solved.textContent = ch.exercises.length ? `${n} / ${ch.exercises.length} solved` : '';
    solved.className = n === ch.exercises.length ? 'met' : 'muted';
    drawMarkAll(ch);
  }

  // Under the pages read of a chapter: what was read today. The number in the line above is all
  // that was read, and a change of it is not put down as read today, since it may have been read
  // before; "done today" adds the number of this line to it as read today. The box starts with
  // what the plan asks for in this chapter today, until something is typed in it.
  function drawReadToday(ch) {
    const { readToday: line } = chapterEls.get(ch.id) || {};
    if (!line) return;
    const what = unit(course), unread = ch.pages - pagesRead(cs, ch), did = readOn(cs, ch, today);
    const before = line.querySelector('input');
    const asked = plan.today.reading.find(s => s.chapter.id === ch.id);
    const box = h('input', {
      type: 'number', class: 'pages', min: 1, max: unread, 'aria-label': `${what === 'slides' ? 'Slides' : 'Pages'} read today`,
      value: before?.dataset.typed ? before.value : asked ? asked.to - asked.from + 1 : '',
      title: `How many ${what} of this chapter you read today${asked ? '. It starts with what the plan asks for today' : ''}`,
      oninput: () => { box.dataset.typed = '1'; },
      onkeydown: e => { if (e.key === 'Enter') add(); },
    });
    if (before?.dataset.typed) box.dataset.typed = '1';
    const after = () => { changed(); updateChapter(ch); };
    const add = () => {
      const n = Math.round(+box.value);
      if (!(n > 0)) return box.focus();
      setPagesRead(cs, ch, pagesRead(cs, ch) + n, today);
      delete box.dataset.typed;
      after();
    };
    const undo = () => { unreadOn(cs, ch, today); after(); };
    line.replaceChildren(...[
      h('span', { class: 'read-all none', 'aria-hidden': 'true' }, 'read all'), // as wide as the button above: the boxes stand in one column
      unread > 0 && h('label', {}, box, ' read today'),
      unread > 0 && h('button', { title: `Add them to the ${what} read, as read today`, onclick: add }, 'done today'),
      did > 0 && h('span', { class: 'muted note' }, `${did} recorded today `,
        h('button', { class: 'link', title: `Take back the ${did} ${what} that were put down as read today`, onclick: undo }, 'undo')),
    ].filter(Boolean));
    line.hidden = unread <= 0 && did <= 0;
  }

  // "read all" asks when the rest of the chapter was read, since the page cannot tell: today, and
  // it counts for today as "done today" does, or before, and it is only added to the pages read.
  function askWhenRead(ch) {
    const what = unit(course), unread = ch.pages - pagesRead(cs, ch);
    const dialog = h('dialog', {});
    const mark = set => () => {
      set(cs, ch, ch.pages, today);
      dialog.close();
      changed();
      updateChapter(ch);
    };
    dialog.append(h('div', { class: 'dialog-body' },
      h('h2', {}, 'Did you read all this today, or before?'),
      h('p', {}, `The ${unread === 1 ? `last ${what === 'slides' ? 'slide' : 'page'}` : `${unread} ${what} that are left`} of “${ch.title}” `,
        `${unread === 1 ? 'is' : 'are'} marked as read.`),
      h('ul', {},
        h('li', {}, h('b', {}, 'Today'), `: they count as read today. They go towards what today asks for, and into the statistics of today.`),
        h('li', {}, h('b', {}, 'Before'), `: they only count as read. What is left for the coming days gets smaller, `,
          'and the statistics show nothing for them, since the page does not know on which day you read them.')),
      h('p', { class: 'dialog-foot' },
        h('button', { class: 'link', onclick: () => dialog.close() }, 'cancel'),
        h('button', { onclick: mark(correctPagesRead) }, 'Before'),
        h('button', { onclick: mark(setPagesRead) }, 'Today'))));
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  // Under the exercises of a chapter: those that are not solved yet can be marked
  // as solved in one go, as neutral, which is for not saying how they went. Meant
  // for what was solved before it was recorded here, so the date can be left out.
  function drawMarkAll(ch) {
    const { markAll } = chapterEls.get(ch.id);
    const open = ch.exercises.filter(ex => !cs.exercises[ex.id]?.done);
    const ask = on => () => { marking = on ? ch.id : null; drawMarkAll(ch); };
    const mark = date => () => {
      for (const ex of open) cs.exercises[ex.id] = { ...cs.exercises[ex.id], done: { date, rating: 'neutral', minutes: null } };
      marking = null;
      if (picking && exercises.get(picking.id)?.ch === ch) picking = null;
      changed();
      for (const ex of open) redrawRow(ex.id);
      updateChapter(ch);
    };
    markAll.hidden = !open.length;
    if (!open.length) return markAll.replaceChildren();
    const all = open.length === ch.exercises.length;
    markAll.replaceChildren(...(marking === ch.id
      ? [h('span', { class: 'muted' }, `Mark ${open.length === 1 ? '1 exercise' : `${open.length} exercises`} as solved, neutral:`),
         h('button', { title: 'Solved today. The date of each can be changed afterwards.', onclick: mark(today) }, 'dated today'),
         h('button', { title: 'Solved earlier. They are then not counted in the statistics per day.', onclick: mark(null) }, 'without a date'),
         h('button', { class: 'link', onclick: ask(false) }, 'cancel')]
      : [h('button', { class: 'link', title: `Mark ${all ? 'all exercises of this chapter' : 'the exercises of this chapter that are not solved yet'} as solved, without saying how they went`,
           onclick: ask(true) }, all ? 'mark all as neutral' : 'mark the rest as neutral')]));
  }

  // Files listed by name, each opening in a new tab: the files of a chapter that is
  // read from several, under its name, and its exercise sheets, above its exercises.
  const fileList = (list, cls, unnamed) => {
    const links = (Array.isArray(list) ? list : [])
      .map(l => ({ href: materialHref(course, l?.link), title: l?.title })).filter(l => l.href);
    return links.length > 0 && h('p', { class: cls }, links.map((l, i) =>
      h('a', { href: l.href, target: '_blank', rel: 'noopener' }, l.title || `${unnamed} ${i + 1}`)));
  };

  const chapters = course.chapters.map(ch => {
    // The pages read in all, and a shortcut for the whole chapter that is there while something is unread.
    // A change of the number does not say that it was read today: the line under it is for that. The shortcut asks.
    const pages = h('input', { type: 'number', class: 'pages', min: 0, max: ch.pages, value: pagesRead(cs, ch),
      title: `${unit(course) === 'slides' ? 'Slides' : 'Pages'} you have read in all. A change here is not counted as read today: use the line below for that` });
    const readAll = h('button', { class: 'link read-all', title: `Mark all ${ch.pages} ${unit(course)} of this chapter as read` }, 'read all');
    chapterEls.set(ch.id, { left: h('span', {}), solved: h('span', {}), markAll: h('div', { class: 'mark-all' }),
      pages, readAll, readToday: h('div', { class: 'reading read-today' }) });
    const { left, solved, markAll, readToday } = chapterEls.get(ch.id);
    for (const ex of ch.exercises) rowEls.set(ex.id, row(ex));
    updateChapter(ch);
    const sheets = fileList(ch.sheets, 'files sheets', 'Sheet');
    const read = n => {
      correctPagesRead(cs, ch, n, today);
      changed();
      updateChapter(ch);
    };
    pages.onchange = () => read(pages.value);
    readAll.onclick = () => askWhenRead(ch);
    return h('section', { class: 'chapter' },
      h('h3', {}, chapterHref(course, ch)
        ? h('a', { href: chapterHref(course, ch), target: '_blank', rel: 'noopener', title: 'Open the material of this chapter' }, ch.title)
        : ch.title),
      fileList(ch.links, 'files', 'File'),
      ch.pages > 0 && h('div', { class: 'part' },
        h('div', { class: 'part-name' }, 'Read'),
        h('div', {},
          h('div', { class: 'reading' },
            readAll,
            h('label', {}, pages, ` of ${ch.pages} ${unit(course)} read`),
            left,
            pagesHelp()),
          readToday)),
      (ch.exercises.length > 0 || sheets) && h('div', { class: 'part' },
        h('div', { class: 'part-name' }, 'Exercises', solved),
        h('div', { class: 'list' }, sheets, ch.exercises.map(ex => rowEls.get(ex.id)), markAll)),
      !ch.pages && !ch.exercises.length && !sheets && h('p', { class: 'muted' }, 'Nothing in this chapter yet.'));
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
        ? [daysLeft(plan), !t.scheduled && h('div', { class: 'muted' }, `next ${D.long(plan.days[0])}`)]
        : h('span', { class: plan.problem ? 'problem' : 'muted' }, 'none left — pick them below'));
    }
    if (perDay && (perDay.pages || perDay.exercises || perDay.reviews)) {
      add(t.scheduled ? 'Today' : 'Per day',
        t.scheduled
          ? [perDay.pages > 0 && h('div', { class: t.pagesDone >= perDay.pages ? 'met' : '' }, `${t.pagesDone} / ${perDay.pages} ${unit(course)}`),
             t.reading.length > 0 && h('div', { class: 'muted', title: `${unit(course) === 'slides' ? 'Slides' : 'Pages'} are counted within each chapter` }, pagesText(t.reading, course)),
             perDay.exercises > 0 && h('div', { class: t.exercisesDone >= perDay.exercises ? 'met' : '' }, `${t.exercisesDone} / ${perDay.exercises} exercises`),
             t.next.length > 0 && h('div', { class: 'muted' }, exerciseLabels(course, t.next)),
             perDay.reviews > 0 && h('div', { class: t.reviewsDone >= perDay.reviews ? 'met' : '' }, `${t.reviewsDone} / ${perDay.reviews} reviews`),
             t.review.length > 0 && h('div', { class: 'muted' }, exerciseLabels(course, t.review))]
          : [perDay.pages > 0 && h('div', {}, `${perDay.pages} ${unit(course)}`), perDay.exercises > 0 && h('div', {}, `${perDay.exercises} exercises`),
             perDay.reviews > 0 && h('div', {}, `${perDay.reviews} reviews`)],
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

  // Asked when a day after the exam is picked as a study day. It can be switched off, here and in the settings.
  function afterExam(date, exam, add) {
    const dialog = h('dialog', {});
    const quiet = h('input', { type: 'checkbox' });
    dialog.append(h('div', { class: 'dialog-body' },
      h('h2', {}, 'That day is after the exam'),
      h('p', {}, `${D.long(date)} comes after the exam of ${course.name}, on ${D.long(exam)}. `,
        'The plan divides the work over the study days before the exam, so nothing is planned on this day.'),
      h('label', { class: 'dialog-check' }, quiet, 'Don’t show this again'),
      h('p', { class: 'dialog-foot' },
        h('button', { class: 'link', onclick: () => dialog.close() }, 'cancel'),
        h('button', { onclick: () => {
          if (quiet.checked) state.warnAfterExam = false; // saved with the day that is added
          dialog.close();
          add();
        } }, 'Add it anyway'))));
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  function studyDays() {
    const picked = new Set(cs.studyDays);
    const examDates = new Set(state.exams.filter(e => e.courseId === course.id).map(e => e.date));
    const lastExam = [...examDates].sort().at(-1);
    const what = block => (block.note ? `: ${block.note}` : block.type === 'other' ? '' : `: ${block.type}`);
    const cell = date => {
      const cls = ['day'];
      const block = state.blocked[date];
      const share = blockedShare(block);
      const blocked = share === 1; // a day blocked in part can still be a study day
      if (picked.has(date)) cls.push('is-study');
      if (blocked) cls.push('is-blocked');
      else if (share > 0) cls.push('is-partly');
      if (examDates.has(date)) cls.push('is-exam');
      if (date === today) cls.push('is-today');
      const title = examDates.has(date) ? 'Exam'
        : blocked ? `Blocked${what(block)}`
        : share > 0 ? `${block.percent}% blocked${what(block)}` : '';
      // A day blocked in part is shaded for that part, at its end, as in the calendar on the
      // dashboard; the part before it has the colour of the course when it is a study day.
      const on = textOn(course.color), cut = `${(1 - share) * 100}%`;
      const split = share > 0 && !blocked;
      const fill = picked.has(date) ? course.color : 'transparent';
      return h('button', {
        class: cls.join(' '),
        style: blocked ? ''
          : split ? `background:linear-gradient(to right, ${fill} ${cut}, var(--soft) ${cut}) border-box;color:${picked.has(date) ? on : 'inherit'}`
          : picked.has(date) ? `background:${course.color};color:${on}` : '',
        disabled: date < today || blocked || examDates.has(date),
        title,
        onclick: () => {
          const toggle = () => {
            cs.studyDays = picked.has(date) ? cs.studyDays.filter(d => d !== date) : [...cs.studyDays, date].sort();
            changed();
          };
          // A day after the last exam of the course gets no work: say so before it is added.
          if (!picked.has(date) && lastExam && date > lastExam && state.warnAfterExam !== false) afterExam(date, lastExam, toggle);
          else toggle();
        },
      }, split && picked.has(date)
        // The number changes colour where the shading ends, so that it reads on both parts.
        ? h('span', { class: 'split', style: `background-image:linear-gradient(to right, ${on} ${cut}, var(--fg) ${cut})` }, +date.slice(8))
        : +date.slice(8));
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
      cs.studyDays = [...cs.studyDays.filter(d => !inSpan.has(d)), ...span.filter(d => blockedShare(state.blocked[d]) < 1 && keep(d))].sort();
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
    // The sidebar is redrawn after every change: put the focus back where it was.
    const refocus = key => aside.querySelector(`[data-key="${key}"]`)?.focus();
    const check = (key, label) => h('label', {},
      h('input', { type: 'checkbox', 'data-key': key, checked: !!cs[key],
        onchange: e => { cs[key] = e.target.checked; changed(); refocus(key); } }),
      label);

    const target = Math.min(9, reviewTarget(cs));
    const whole = Math.floor(target), times = n => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
    const reviewing = h('div', { class: 'settings' },
      h('h3', {}, 'Reviewing'),
      h('p', {}, 'How many times should each exercise be reviewed before the exam?'),
      h('label', {},
        decimalBox({ class: 'count', 'data-key': 'reviewTarget', min: 0, max: 9, step: 0.1, value: target, 'aria-label': 'Reviews per exercise',
          title: 'Need not be a whole number: 1.5 reviews half of the exercises once and half of them twice',
          onchange: n => {
            cs.reviewTarget = n;
            changed();
            refocus('reviewTarget');
          } }),
        target === 1 ? 'time' : 'times'),
      target === 0 && h('p', { class: 'muted' }, 'With 0, no reviews are planned. You can still record them.'),
      target > whole && h('p', { class: 'muted' }, cs.reviewSmart
        ? `${target} is an average: some exercises are reviewed more often than others.`
        : [`${target} is an average: about ${Math.round((target - whole) * 100)}% of the exercises are reviewed ${times(whole + 1)}, `,
          `the others ${whole ? times(whole) : 'not at all'}.`]),
      target > 0 && check('reviewSmart', 'Balance by how it went'),
      target > 0 && h('p', { class: 'muted' }, cs.reviewSmart
        ? 'Exercises that went easily get one review less, hard and unsolved ones one more. Each day mixes exercises that have waited long with a few recent ones, the hardest first.'
        : 'Each day asks for the exercises reviewed least so far, the longest untouched first. Selecting Balancing instead looks at how each one went.'),
      target > 0 && h('p', { class: 'muted' },
        'An exercise comes up two days after you solved or last reviewed it at the earliest.'));

    const any = [...exercises.values()].some(({ ex }) => ex.estimate);
    const estimates = h('div', { class: 'settings' },
      h('h3', {}, 'Effort estimates'),
      // Nothing to switch on yet: say how to get estimates instead of showing a box that cannot be ticked.
      !any && h('p', { class: 'muted' },
        'This course has none yet. A coding agent working in the project folder can estimate how much work each exercise is; ',
        'the days can then be balanced by expected time instead of by number of exercises. ',
        h('code', {}, 'AGENTS.md'), ' tells it how.'),
      any && check('showEstimates', 'Use effort estimates'),
      any && h('p', { class: 'muted' },
        'Balances the days by expected time instead of by number of exercises. The estimates themselves stay out of sight.'),
      any && cs.showEstimates && check('estimatesVisible', 'Show difficulty next to them'),
      any && cs.showEstimates && h('p', { class: 'muted' },
        'Knowing beforehand how hard an exercise is supposed to be can change how you approach it.'));
    return [reviewing, estimates];
  }

  function drawAside() {
    aside.replaceChildren(...[planBox(), studyDays(), settings()].flat().filter(Boolean));
  }

  drawAside();
  drawProgress();
  let content;
  if (editing) {
    content = courseEditor(course, {
      changed: () => { refresh(); dispatchEvent(new Event('crammer:tabs')); },
      done: edit(false),
    });
  } else if (chapters.length) content = [legend, ...chapters];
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
              setArchived(course, true).then(() => { location.hash = '#/archive'; }, e => alert(e.message));
            },
          }, 'Archive'))),
      course.archived && h('p', { class: 'archived-note' },
        'This course is archived: it is not on the dashboard and nothing is planned for it. ',
        h('button', { onclick: () => setArchived(course, false).then(() => dispatchEvent(new Event('crammer:courses')), e => alert(e.message)) }, 'Restore')),
      progress,
      content),
    aside));
}
