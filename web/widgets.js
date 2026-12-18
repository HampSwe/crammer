// Small pieces shared by the dashboard and the course page.

import { h } from './dom.js';
import * as D from './dates.js';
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
    totals.exercises > 0 && meter('Exercises', totals.done, totals.exercises, course.color));
}

/** '1. Vectors p. 13–22; 2. Systems p. 1–2' for the page ranges of a plan. */
export function pagesText(segments) {
  return segments
    .map(s => `${s.chapter.title.trim()} p. ${s.from === s.to ? s.from : `${s.from}–${s.to}`}`)
    .join('; ');
}

/**
 * What is due today in a course that has today as a study day: how much, and
 * which pages and exercises are still open. Returns a list of lines.
 */
export function todoToday(plan, today) {
  const t = plan.today;
  const minutes = plan.byDay[today]?.minutes;
  const line = (done, quota, unit, rest) => quota > 0 && h('div', { class: 'todo' },
    h('span', { class: done >= quota ? 'met' : '' }, `${done} / ${quota} ${unit}`),
    rest && h('span', { class: 'muted', title: unit === 'pages' ? 'Pages are counted within each chapter' : '' }, rest));
  const lines = [
    line(t.pagesDone, t.pagesQuota, 'pages', pagesText(t.reading)),
    line(t.exercisesDone, t.exercisesQuota, 'exercises', t.next.map(ex => ex.label).join(', ')),
    minutes != null && h('div', { class: 'todo muted' }, `~${D.duration(minutes)} of exercises`),
  ].filter(Boolean);
  return lines.length ? lines : [h('div', { class: 'todo met' }, 'nothing left')];
}
