// A small bar chart of something counted per day, stacked by course.

import { h } from './dom.js';
import * as D from './dates.js';

const NS = 'http://www.w3.org/2000/svg';

function s(tag, attrs, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [key, v] of Object.entries(attrs || {})) {
    if (v != null && v !== false) el.setAttribute(key, v);
  }
  el.append(...children.flat().filter(c => c != null && c !== false));
  return el;
}

/** The step between the three lines of the axis (0, step, 2 × step), so that the top one is at least `max`. */
function axisStep(max) {
  for (let power = 1; ; power *= 10) {
    for (const m of power === 1 ? [1, 2, 5] : [1, 2, 2.5, 5]) {
      if (2 * m * power >= max) return m * power;
    }
  }
}

// The drawing is made at this size and scales with the space it gets.
const W = 560, H = 150, LEFT = 30, RIGHT = 6, TOP = 8, BOTTOM = 20;
const GAP = 2;    // between the parts of a stacked bar
const ROUND = 4;  // the top corners of a bar

/**
 * `days`: the dates on the axis, oldest first, the last one being today.
 * `series`: [{ name, color, values }], one value per day; they are stacked in this order.
 * `unit`: what is counted, for the texts ('pages').
 */
export function dailyBars({ title, unit, days, series }) {
  const totals = days.map((_, i) => series.reduce((n, sr) => n + sr.values[i], 0));
  const sum = totals.reduce((a, b) => a + b, 0);
  const step = axisStep(Math.max(1, ...totals));
  const top = 2 * step;
  const plotW = W - LEFT - RIGHT, plotH = H - TOP - BOTTOM;
  const slot = plotW / days.length;
  const barW = Math.max(3, Math.min(14, Math.round(slot - 5)));
  const y = v => TOP + plotH - v / top * plotH;
  const x = i => LEFT + i * slot + (slot - barW) / 2;

  const grid = [0, step, top].map(v => [
    s('line', { class: 'grid', x1: LEFT, x2: W - RIGHT, y1: y(v), y2: y(v) }),
    s('text', { x: LEFT - 7, y: y(v) + 4, 'text-anchor': 'end' }, String(v)),
  ]);
  // Mondays are named; the bar on the far right is today.
  const dates = days.map((d, i) => D.weekday(d) === 0 &&
    s('text', { x: LEFT + i * slot + slot / 2, y: H - 5, 'text-anchor': 'middle' }, D.short(d)));

  const bars = days.map((_, i) => {
    const parts = series.map(sr => ({ sr, v: sr.values[i] })).filter(p => p.v > 0);
    let from = TOP + plotH; // the bottom of the next part
    return parts.map(({ sr, v }, k) => {
      const height = Math.max(1, v / top * plotH - (k > 0 ? GAP : 0));
      const bottom = from - (k > 0 ? GAP : 0), topY = bottom - height;
      from = topY;
      if (k < parts.length - 1) return s('rect', { x: x(i), y: topY, width: barW, height, fill: sr.color });
      // The part on top ends in rounded corners.
      const r = Math.min(ROUND, barW / 2, height);
      return s('path', {
        fill: sr.color,
        d: `M${x(i)},${bottom}V${topY + r}Q${x(i)},${topY} ${x(i) + r},${topY}H${x(i) + barW - r}Q${x(i) + barW},${topY} ${x(i) + barW},${topY + r}V${bottom}Z`,
      });
    });
  });

  // ---- pointing at a day shows its figures ----
  const band = s('rect', { class: 'band', y: TOP, width: slot, height: plotH, visibility: 'hidden' });
  const tip = h('div', { class: 'tip', hidden: true });
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${title}: ${sum} in the last ${days.length} days` });
  const show = i => {
    band.setAttribute('x', LEFT + i * slot);
    band.setAttribute('visibility', 'visible');
    const rows = series.length > 1 ? series.filter(sr => sr.values[i] > 0) : [];
    tip.replaceChildren(
      h('b', {}, i === days.length - 1 ? `Today, ${D.short(days[i])}` : D.long(days[i]).slice(0, -5)),
      ...rows.map(sr => h('div', {}, h('i', { class: 'dot', style: `background:${sr.color}` }), h('span', {}, sr.name), h('span', {}, sr.values[i]))),
      h('div', { class: rows.length ? 'sum' : '' }, h('span', {}, rows.length ? 'Total' : unit), h('span', {}, totals[i])));
    tip.hidden = false;
    // Next to the day, on the side where there is room.
    const scale = svg.getBoundingClientRect().width / W;
    const at = (LEFT + i * slot + slot / 2) * scale;
    const leftHalf = i < days.length / 2;
    tip.style.left = leftHalf ? `${at + slot * scale}px` : '';
    tip.style.right = leftHalf ? '' : `${svg.getBoundingClientRect().width - at + slot * scale}px`;
  };
  const hide = () => {
    band.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  };
  const targets = days.map((_, i) => s('rect', {
    class: 'hit', x: LEFT + i * slot, y: TOP, width: slot, height: plotH + BOTTOM, fill: 'transparent',
  }));
  targets.forEach((t, i) => t.addEventListener('pointerenter', () => show(i)));
  svg.addEventListener('pointerleave', hide);
  const nothing = sum === 0 &&
    s('text', { class: 'none', x: LEFT + plotW / 2, y: TOP + plotH / 2, 'text-anchor': 'middle' }, 'Nothing recorded in these weeks');
  svg.append(...[band, grid, dates, bars, nothing, targets].flat(Infinity).filter(Boolean));

  const todays = totals.at(-1);
  return h('figure', { class: 'chart' },
    h('figcaption', {}, h('b', {}, title),
      h('span', { class: 'muted' }, `${sum} in the last ${days.length / 7} weeks · ${todays} today`)),
    h('div', { class: 'plot' }, svg, tip));
}
