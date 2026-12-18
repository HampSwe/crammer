// Small pieces shared by the dashboard and the course page.

import { h } from './dom.js';
import { removeCourse, SUGGESTED, unit } from './store.js';

/**
 * The colour of a course: a colour field with the suggested colours next to it,
 * as dots to click. `onpick(colour)` is called after a choice by either.
 * Returns { input, field }: the field goes into the page, the input has the value.
 */
export function colorField(value, onpick) {
  const input = h('input', { type: 'color', value, title: 'Any other colour', onchange: () => pick(input.value) });
  const buttons = SUGGESTED.map(([color, name]) => h('button', {
    type: 'button', class: 'dot', style: `background:${color}`, title: name, 'aria-label': name, onclick: () => pick(color),
  }));
  const mark = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(SUGGESTED[i][0] === input.value.toLowerCase())));
  function pick(color) {
    input.value = color;
    mark();
    onpick(color);
  }
  mark();
  // One piece, so that the dots stay with their field where the line breaks.
  return { input, field: h('span', { class: 'colour' },
    h('label', {}, 'Colour ', input),
    h('span', { class: 'dots', role: 'group', 'aria-label': 'Suggested colours' }, buttons)) };
}

/** Delete a course after asking. Resolves to true if it is gone. */
export async function deleteCourse(course) {
  if (!confirm(`Delete “${course.name}”?\n\nIts exams and your progress are taken out of the plan. ` +
      'The course folder, with the uploaded material, is moved to data/trash.')) return false;
  try {
    await removeCourse(course);
    return true;
  } catch (e) {
    alert(e.message);
    return false;
  }
}

/** The small "?" that explains what counts as a page. */
export function pagesHelp() {
  const ask = 'What counts as a page?';
  return h('button', { class: 'help', type: 'button', title: ask, 'aria-label': ask, onclick: () => {
    const dialog = h('dialog', {});
    dialog.append(h('div', { class: 'dialog-body' },
      h('h2', {}, ask),
      h('p', {}, 'The pages of a chapter are what there is to read in it. That is often less than the number of pages in the file:'),
      h('ul', {},
        h('li', {}, 'In a text, such as lecture notes or a book, empty pages are not counted, and neither are pages with only ',
          'about three sentences or less: a title page, for instance, or the last lines of a chapter.'),
        h('li', {}, 'Pages with only problems on them, such as the exercises at the end of a chapter, are not counted either, ',
          'unless you asked for that: the exercises are listed on their own.'),
        h('li', {}, 'In slides, every single slide is counted, also an empty one.')),
      h('p', {}, 'A course that is read from slides can say slides instead of pages: choose that under Edit course. ',
        'Elsewhere a slide is one page.'),
      h('p', { class: 'muted' },
        'Page numbers are counted within the chapter: page 1 is the first page of the chapter that counts. ',
        'If the number of a chapter is not right, change it under Edit course, or ask your agent to count again.'),
      h('p', { class: 'dialog-foot' }, h('button', { onclick: () => dialog.close() }, 'Close'))));
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  } }, '?');
}

/** A prompt for the agent, set like a command, with a way to copy it. */
export function promptBox(text) {
  const copy = h('button', { class: 'link', type: 'button', onclick: async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = 'copied';
    } catch {
      copy.textContent = 'select it to copy';
    }
  } }, 'copy');
  return h('div', { class: 'prompt' }, h('code', {}, text), copy);
}

/**
 * Where the link of a chapter leads: a web address as it is, anything else as
 * a file in the material folder of the course ('notes/week1.pdf#page=12').
 */
export function chapterHref(course, ch) {
  return materialHref(course, ch.link);
}

/** The address of a link of a course: a web address as it is, a file in material/ through the server. */
export function materialHref(course, given) {
  const link = typeof given === 'string' ? given.trim() : '';
  if (!link) return null;
  if (/^https?:\/\//i.test(link)) return link;
  const [path, ...fragment] = link.replaceAll('\\', '/').split('#');
  const file = path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `/material/${encodeURIComponent(course.id)}/${file}${fragment.length ? '#' + fragment.join('#') : ''}`;
}

/** Exercises by label, with commas between; one that knows its place in the material opens it. */
export function exerciseLabels(course, exercises) {
  return exercises.length > 0 && exercises.map((ex, i) => {
    const href = materialHref(course, ex.link);
    return [i > 0 && ', ', href
      ? h('a', { class: 'ex-open', href, target: '_blank', rel: 'noopener', title: ex.title || 'Open this exercise in the material' }, ex.label)
      : ex.label];
  });
}

/**
 * '9.5 left' for the study days still to come: a day that is blocked in part
 * counts for the part that is free.
 */
export function daysLeft(plan) {
  const free = Math.round(plan.daysFree * 10) / 10;
  return h('span', {
    title: free !== plan.days.length ? `${plan.days.length} days, some of them blocked in part` : '',
  }, `${free} left`);
}

/**
 * A box for a number that need not be whole. It is not an input of the type "number": a browser
 * shows that one as its own language writes numbers (0,5 in Swedish), whatever the language of
 * the page, and here it is 0.5 everywhere. A comma that is typed is read as the point. The arrow
 * keys and the two small arrows in the box go one `step` up or down. `onchange` gets the number.
 */
export function decimalBox({ value, min, max, step, onchange, ...attrs }) {
  const digits = (String(step).split('.')[1] || '').length;
  const clean = n => Math.max(min, Math.min(max, +(Math.round(n / step) * step).toFixed(digits)));
  const read = () => {
    const n = parseFloat(input.value.trim().replace(',', '.'));
    return Number.isFinite(n) ? n : value; // not a number: what it was
  };
  const set = n => {
    const next = clean(n);
    input.value = String(next);
    input.setAttribute('aria-valuenow', next);
    if (next === value) return;
    value = next;
    onchange(next);
  };
  const go = dir => set(read() + dir * step);
  const input = h('input', {
    type: 'text', inputmode: 'decimal', autocomplete: 'off', role: 'spinbutton', ...attrs,
    'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuenow': value, value: String(value),
    onchange: () => set(read()),
    onkeydown: e => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      go(e.key === 'ArrowUp' ? 1 : -1);
    },
  });
  // Not in the order of the tab key: the arrow keys do the same. The focus stays where it is.
  const arrow = (dir, label) => h('button', { type: 'button', class: dir > 0 ? 'up' : 'down', tabindex: -1, 'aria-label': label,
    onmousedown: e => e.preventDefault(), onclick: () => go(dir) });
  return h('span', { class: 'stepper' }, input, arrow(1, `${step} more`), arrow(-1, `${step} less`));
}

/** One row of progress: a name, a bar in the course colour and the figure. */
function meter(name, done, total, color) {
  const share = total ? Math.min(1, done / total) : 0;
  const percent = Math.round(share * 100);
  return [
    h('span', { class: 'muted' }, name),
    h('span', {
      class: 'bar',
      role: 'progressbar',
      style: `--c:${color}`,
      title: `${done} of ${total} ${name.toLowerCase()} (${percent}%)`,
      'aria-label': name,
      'aria-valuemin': 0,
      'aria-valuemax': total,
      'aria-valuenow': done,
    }, h('i', { style: `width:${share * 100}%` })),
    h('span', {}, `${done} / ${total}`),
  ];
}

/** Progress of a course in pages and exercises, from the totals of its plan. */
export function meters(course, totals) {
  return h('div', { class: 'meters' },
    totals.pages > 0 && meter(unit(course) === 'slides' ? 'Slides' : 'Pages', totals.read, totals.pages, course.color),
    totals.exercises > 0 && meter('Exercises', totals.done, totals.exercises, course.color),
    totals.reviews > 0 && meter('Reviews', totals.reviewed, totals.reviews, course.color));
}

/**
 * What a study day asks for, from `perDay` of a plan: one line for each row that `meters`
 * shows, so that the two stand side by side. A line is empty when nothing of it is left.
 */
export function rates(totals, perDay) {
  const line = what => h('span', {}, perDay[what] > 0 ? String(perDay[what]) : '\u00a0');
  return h('div', { class: 'rates' },
    totals.pages > 0 && line('pages'), totals.exercises > 0 && line('exercises'), totals.reviews > 0 && line('reviews'));
}

/** '1. Vectors p. 13–22; 2. Systems p. 1–2' for the page ranges of a plan. */
export function pagesText(segments, course) {
  const slides = unit(course) === 'slides';
  return segments
    .map(s => `${s.chapter.title.trim()} ${s.from === s.to ? `${slides ? 'slide' : 'p.'} ${s.from}` : `${slides ? 'slides' : 'p.'} ${s.from}–${s.to}`}`)
    .join('; ');
}

