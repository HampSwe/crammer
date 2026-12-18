import { h } from './dom.js';
import * as D from './dates.js';

/**
 * One month as a Monday-first grid. `cell(date)` returns the element for a day.
 * With `weeks`, each row starts with its ISO week number.
 */
export function monthGrid(year, month, cell, { weeks = false } = {}) {
  const first = D.ymd(year, month, 1);
  const lead = D.weekday(first);
  const days = D.daysInMonth(year, month);
  const grid = h('div', { class: weeks ? 'month weeks' : 'month' });
  if (weeks) grid.append(h('span', { class: 'head' }));
  for (const name of D.WEEKDAYS) grid.append(h('span', { class: 'head' }, weeks ? name : name[0]));
  for (let k = 0; k < lead + days || k % 7; k++) {
    const date = D.addDays(first, k - lead);
    if (weeks && k % 7 === 0) grid.append(h('span', { class: 'week' }, D.isoWeek(date)));
    grid.append(k >= lead && k < lead + days ? cell(date) : h('span', { class: 'outside' }));
  }
  return grid;
}
