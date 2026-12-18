// Small pieces shared by the dashboard and the course page.

import { h } from './dom.js';
import { removeCourse } from './store.js';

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

/**
 * Where the link of a chapter leads: a web address as it is, anything else as
 * a file in the material folder of the course ('notes/week1.pdf#page=12').
 */
export function chapterHref(course, ch) {
  const link = (ch.link || '').trim();
  if (!link) return null;
  if (/^https?:\/\//i.test(link)) return link;
  const [path, ...fragment] = link.replaceAll('\\', '/').split('#');
  const file = path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `/material/${encodeURIComponent(course.id)}/${file}${fragment.length ? '#' + fragment.join('#') : ''}`;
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
    totals.pages > 0 && meter('Pages', totals.read, totals.pages, course.color),
    totals.exercises > 0 && meter('Exercises', totals.done, totals.exercises, course.color),
    totals.reviews > 0 && meter('Reviews', totals.reviewed, totals.reviews, course.color));
}

/** '1. Vectors p. 13–22; 2. Systems p. 1–2' for the page ranges of a plan. */
export function pagesText(segments) {
  return segments
    .map(s => `${s.chapter.title.trim()} p. ${s.from === s.to ? s.from : `${s.from}–${s.to}`}`)
    .join('; ');
}

