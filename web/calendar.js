import { h } from './dom.js';
import * as D from './dates.js';

/** One month as a Monday-first grid. `cell(date)` returns the element for a day. */
export function monthGrid(year, month, cell) {
  const first = D.ymd(year, month, 1);
  const lead = D.weekday(first);
  const days = D.daysInMonth(year, month);
  const grid = h('div', { class: 'month' });
  for (const name of D.WEEKDAYS) grid.append(h('span', { class: 'head' }, name[0]));
  for (let k = 0; k < lead + days; k++) {
    grid.append(k >= lead ? cell(D.addDays(first, k - lead)) : h('span', { class: 'outside' }));
  }
  return grid;
}

/**
 * `count` whole weeks from the Monday `first`, running on from one month into
 * the next. Each row starts with its ISO week number.
 */
export function weeksGrid(first, count, cell) {
  const grid = h('div', { class: 'month weeks' });
  grid.append(h('span', { class: 'head' }));
  for (const name of D.WEEKDAYS) grid.append(h('span', { class: 'head' }, name));
  for (let k = 0; k < count * 7; k++) {
    const date = D.addDays(first, k);
    if (k % 7 === 0) grid.append(h('span', { class: 'week' }, D.isoWeek(date)));
    grid.append(cell(date));
  }
  return grid;
}
