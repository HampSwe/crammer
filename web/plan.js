// Planning logic. Pure functions over a course (content) and its state (what
// the user has entered), so it can be tested without a browser.

import { diffDays } from './dates.js';

// How an exercise went, or how a review of it felt. 'neutral' is for not saying.
export const RATINGS = [['easy', 'easy'], ['medium', 'medium'], ['hard', 'hard'], ['unsolved', 'not solved'], ['neutral', 'neutral']];

const sum = xs => xs.reduce((a, b) => a + b, 0);
const rawRead = (cs, ch) => sum((cs.reading[ch.id] || []).map(e => e.pages));

export function pagesRead(cs, ch) {
  return Math.max(0, Math.min(ch.pages, rawRead(cs, ch)));
}

// The log of a chapter is a list of { date, pages }: so many pages more were read on that day.
// An entry with `earlier: true` holds pages that were read before and only noted on that day:
// it counts for the pages read, but not for that day (its target, the statistics).

/** The pages of a chapter that were read on `date`. */
export function readOn(cs, ch, date) {
  return sum((cs.reading[ch.id] || []).filter(e => e.date === date && !e.earlier).map(e => e.pages));
}

/** Set the number of pages read in a chapter; the difference was read on `date`. */
export function setPagesRead(cs, ch, total, date) {
  const target = Math.max(0, Math.min(ch.pages, Math.round(total) || 0));
  const delta = target - rawRead(cs, ch);
  if (!delta) return target;
  const log = cs.reading[ch.id] || [];
  const entry = log.find(e => e.date === date && !e.earlier);
  if (entry) entry.pages += delta;
  else log.push({ date, pages: delta });
  cs.reading[ch.id] = log.filter(e => e.pages !== 0);
  return target;
}

/**
 * Set the number of pages read in a chapter without saying when the difference was read: it is
 * noted on `date` as read earlier. A lower number takes from what was noted like that first,
 * and only then from what was read on a day, the latest day first.
 */
export function correctPagesRead(cs, ch, total, date) {
  const target = Math.max(0, Math.min(ch.pages, Math.round(total) || 0));
  const delta = target - rawRead(cs, ch);
  if (!delta) return target;
  const log = cs.reading[ch.id] || [];
  if (delta > 0) {
    const entry = log.find(e => e.date === date && e.earlier);
    if (entry) entry.pages += delta;
    else log.push({ date, pages: delta, earlier: true });
  } else {
    const latestFirst = list => [...list].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    let over = -delta;
    for (const e of [...latestFirst(log.filter(e => e.earlier)), ...latestFirst(log.filter(e => !e.earlier))]) {
      const take = Math.min(over, Math.max(0, e.pages));
      e.pages -= take;
      over -= take;
    }
  }
  cs.reading[ch.id] = log.filter(e => e.pages !== 0);
  return target;
}

/** Take back what was read in a chapter on `date`. */
export function unreadOn(cs, ch, date) {
  cs.reading[ch.id] = (cs.reading[ch.id] || []).filter(e => e.date !== date || e.earlier);
}

/**
 * The next `n` unread pages in chapter order: [{ chapter, from, to }], numbered
 * within each chapter. With `skip`, the `n` pages after that many unread ones.
 */
export function nextPages(course, cs, n, skip = 0) {
  const out = [];
  for (const chapter of course.chapters) {
    if (n <= 0) break;
    const read = pagesRead(cs, chapter);
    const unread = Math.max(0, chapter.pages - read);
    const passed = Math.min(skip, unread);
    skip -= passed;
    const take = Math.min(n, unread - passed);
    if (take > 0) out.push({ chapter, from: read + passed + 1, to: read + passed + take });
    n -= Math.max(0, take);
  }
  return out;
}

/**
 * How long exercises take, learnt from the minutes recorded so far.
 *
 * With effort estimates switched off every exercise is treated alike: it
 * weighs 1 and is predicted to take the average recorded time. With them on,
 * time is modelled as a·difficulty + b·computation, fitted to the recorded
 * times (a single shared factor until there are enough of them).
 */
export function timeModel(course, cs) {
  const exercises = course.chapters.flatMap(ch => ch.exercises);
  const timed = exercises
    .map(ex => ({ ex, minutes: cs.exercises[ex.id]?.done?.minutes }))
    .filter(s => s.minutes > 0);
  const mean = timed.length ? sum(timed.map(s => s.minutes)) / timed.length : null;
  if (!cs.showEstimates) return { samples: timed.length, weight: () => 1, predict: () => mean };

  const score = ex => ex.estimate.difficulty + ex.estimate.computation;
  const estimated = exercises.filter(ex => ex.estimate);
  const meanScore = estimated.length ? sum(estimated.map(score)) / estimated.length : 1;
  const samples = timed.filter(s => s.ex.estimate);
  let a = null, b = null;
  if (samples.length >= 8) {
    let dd = 0, dc = 0, cc = 0, dm = 0, cm = 0;
    for (const { ex, minutes } of samples) {
      const { difficulty: d, computation: c } = ex.estimate;
      dd += d * d; dc += d * c; cc += c * c; dm += d * minutes; cm += c * minutes;
    }
    const det = dd * cc - dc * dc;
    if (det > 1e-9) {
      a = (dm * cc - cm * dc) / det;
      b = (cm * dd - dm * dc) / det;
      if (a < 0 || b < 0) a = b = null; // not enough signal to separate the two
    }
  }
  if (a === null && samples.length) {
    a = b = sum(samples.map(s => s.minutes)) / sum(samples.map(s => score(s.ex)));
  }
  const predict = ex => {
    if (a !== null && ex.estimate) return Math.max(1, a * ex.estimate.difficulty + b * ex.estimate.computation);
    return mean;
  };
  // Without any recorded time there are no minutes yet, only relative effort.
  const weight = ex => (a !== null ? predict(ex) : ex.estimate ? score(ex) : meanScore);
  return { samples: timed.length, weight, predict };
}

// ---- reviewing ----

// How much an exercise asks to be reviewed, by how it went the last time.
const FEEL_WEIGHT = { easy: 1, medium: 2, neutral: 2, hard: 3, unsolved: 4 };
const RECENT_DAYS = 3;
// An exercise is left alone for this many days after it was solved or reviewed,
// so that a review is not a repeat of the day before.
const REVIEW_GAP = 2;

/** How a solved exercise went the last time it was touched: its last review, else when it was solved. */
const lastFeel = st => st.reviews?.at(-1)?.feel ?? st.done.rating;
/** The last day a solved exercise was solved or reviewed; '' when no date was recorded. */
const lastTouched = st => [st.done.date, ...(st.reviews || []).map(r => r.date)].filter(Boolean).sort().at(-1) || '';

/** The number of reviews per exercise set for a course, in tenths: 1.5 is three reviews for every two exercises. */
export const reviewTarget = cs => Math.max(0, Math.round(cs.reviewTarget * 10) / 10 || 0);

/**
 * How often an exercise is to be reviewed before the exam: the number set for
 * the course. With the balanced setting, an exercise that went easily needs
 * one review less (but at least one, or the number set when that is below
 * one), a hard or unsolved one a review more.
 *
 * The number need not be whole. It is then an average: the plan asks for the
 * sum over all exercises, rounded, and reviews no exercise more often than
 * its own number rounded up.
 */
export function reviewsNeeded(cs, st) {
  const base = reviewTarget(cs);
  if (!base || !cs.reviewSmart || !st?.done) return base;
  const feel = lastFeel(st);
  const more = Math.round((base + 1) * 10) / 10, less = Math.round((base - 1) * 10) / 10;
  return feel === 'easy' ? Math.max(Math.min(1, base), less) : feel === 'hard' || feel === 'unsolved' ? more : base;
}

/**
 * Which `k` of the exercises that can be reviewed to take today.
 *
 * Plainly: the ones reviewed least, the longest untouched first. Balanced:
 * about a third are recent ones (touched in the last few days, hardest
 * first), the rest are the ones that have waited longest for how hard they
 * were. `candidates` are { ex, st, n, touched, i }; the result is in course order.
 */
function pickReviews(candidates, k, smart, today) {
  if (k <= 0) return [];
  const age = c => (c.touched ? diffDays(c.touched, today) : 60); // undated ones count as old
  let picked;
  if (!smart) {
    picked = [...candidates].sort((a, b) => a.n - b.n || a.touched.localeCompare(b.touched) || a.i - b.i).slice(0, k);
  } else {
    const weight = c => FEEL_WEIGHT[lastFeel(c.st)] ?? 2;
    const recent = candidates.filter(c => age(c) <= RECENT_DAYS)
      .sort((a, b) => weight(b) - weight(a) || age(a) - age(b) || a.i - b.i);
    const chosen = new Set(recent.slice(0, Math.floor(k / 3)));
    const waiting = candidates.filter(c => !chosen.has(c))
      .sort((a, b) => weight(b) * (age(b) + 1) - weight(a) * (age(a) + 1) || a.n - b.n || a.i - b.i);
    for (const c of waiting) {
      if (chosen.size >= k) break;
      chosen.add(c);
    }
    picked = [...chosen];
  }
  return picked.sort((a, b) => a.i - b.i).map(c => c.ex);
}

/** How much of a day a block takes, 0 to 1. A block without `percent` takes the whole day. */
export function blockedShare(block) {
  if (!block) return 0;
  const p = Number(block.percent);
  return p > 0 && p < 100 ? p / 100 : 1;
}

/** A share of the work to one decimal, as it is shown; what is left of it is never shown as nothing. */
export const tenth = x => (x > 0 ? Math.max(0.1, Math.round(x * 10) / 10) : 0);

/**
 * Spread the remaining work of a course over its remaining study days.
 *
 * Study days are the ones picked for the course, from today up to the day
 * before its next exam, minus globally blocked days. A day that is blocked
 * in part gets a share of the work in proportion to what is left of it. Work
 * already done today counts towards today's share instead of shrinking it, so
 * the target for the day stays put while you work through it. When more is
 * done today than today asks for, the days after it share what is really
 * left: all of them get a little less, and not the next day alone.
 *
 * Reviews (when the course asks for them) are spread the same way, but a day
 * never asks for more of them than there are solved exercises to review.
 *
 * A day asks for whole pages, exercises and reviews, unless the setting
 * `roundPerDay` of the state is off: then every day gets exactly its share,
 * to one decimal (4.6 pages), and `count` of a day, the number of its
 * exercises, need not be whole either. The exercises of such a day are the
 * ones it reaches into, so the one it ends in is also the first of the next.
 */
export function computePlan(course, cs, state, today) {
  const exam = state.exams
    .filter(e => e.courseId === course.id && e.date >= today)
    .sort((x, y) => x.date.localeCompare(y.date))[0] || null;
  const model = timeModel(course, cs);

  let pages = 0, read = 0, readToday = 0;
  for (const ch of course.chapters) {
    pages += ch.pages;
    read += pagesRead(cs, ch);
    readToday += readOn(cs, ch, today);
  }
  readToday = Math.max(0, readToday);

  const remaining = [], doneToday = [], reviewable = [], underReviewed = [];
  let total = 0, done = 0, unsolved = 0, minutesLogged = 0;
  let tenths = 0, reviewed = 0, reviewedToday = 0; // tenths: the reviews asked for, summed in tenths to stay exact
  for (const ex of course.chapters.flatMap(ch => ch.exercises)) {
    const st = cs.exercises[ex.id];
    const d = st?.done;
    const wanted = Math.round(reviewsNeeded(cs, st) * 10);
    const need = Math.ceil(wanted / 10); // the most this exercise is reviewed
    const n = d ? (st.reviews || []).length : 0;
    tenths += wanted;
    reviewed += Math.min(n, need);
    total++;
    if (!d) { remaining.push(ex); continue; }
    done++;
    minutesLogged += d.minutes || 0;
    if (d.rating === 'unsolved') unsolved++;
    if (d.date === today) doneToday.push(ex);
    if (need) reviewedToday += (st.reviews || []).filter(r => r.date === today).length;
    // Not what was solved or reviewed today, or only just before.
    const touched = lastTouched(st);
    if (n < need) {
      const candidate = { ex, st, n, touched, i: total };
      underReviewed.push(candidate);
      if (!touched || diffDays(touched, today) >= REVIEW_GAP) reviewable.push(candidate);
    }
  }
  const reviews = Math.round(tenths / 10);
  reviewed = Math.min(reviewed, reviews);
  const predicted = remaining.map(model.predict);
  const minutesLeft = remaining.length && predicted.every(m => m != null) ? sum(predicted) : null;

  const days = exam
    ? [...new Set(cs.studyDays)].filter(d => d >= today && d < exam.date && blockedShare(state.blocked[d]) < 1).sort()
    : [];
  const scheduled = days[0] === today;
  const whole = state.roundPerDay !== false;
  const room = days.map(d => 1 - blockedShare(state.blocked[d])); // how much of each day is free
  const totalRoom = sum(room);

  let pagesLeft = pages - read + (scheduled ? readToday : 0);
  const queue = scheduled ? [...doneToday, ...remaining] : remaining;
  const weights = queue.map(model.weight);
  const totalWeight = sum(weights);
  const byDay = {};
  let reviewsLeft = reviews - reviewed + (scheduled ? reviewedToday : 0);
  let next = 0, used = 0, roomLeft = totalRoom, roomUsed = 0;
  // The exercises are shared out by weight over the room of the days. After a today on which more
  // was solved than it asks for, the rest is shared out anew from there: from this weight and room on.
  let base = 0, baseRoom = 0;
  const limitNow = () => base + (totalWeight - base) * (roomUsed - baseRoom) / (totalRoom - baseRoom);
  // Without rounding: how far into the queue a given weight reaches. 2.5 is half-way through the third exercise.
  let reached = 0, weighed = 0; // the exercises that lie wholly before the point asked for last, and their weight
  const reach = weight => {
    while (reached < queue.length && weighed + weights[reached] <= weight + 1e-9) weighed += weights[reached++];
    return reached < queue.length ? reached + Math.max(0, weight - weighed) / weights[reached] : queue.length;
  };
  let from = 0;
  days.forEach((date, i) => {
    const last = i === days.length - 1;
    const part = n => (last ? n
      : whole ? Math.max(0, Math.min(n, Math.ceil(n * room[i] / roomLeft - 1e-9)))
      : Math.max(0, n * room[i] / roomLeft));
    const isToday = i === 0 && scheduled;
    const share = part(pagesLeft);
    pagesLeft -= share;
    // Today there is no more to review than what has been solved before today.
    const reviewShare = isToday ? Math.min(part(reviewsLeft), reviewable.length + reviewedToday) : part(reviewsLeft);
    reviewsLeft -= reviewShare;
    if (isToday) { // no more is left for the coming days than is really left
      pagesLeft = Math.min(pagesLeft, pages - read);
      reviewsLeft = Math.min(reviewsLeft, reviews - reviewed);
    }
    roomLeft -= room[i];
    roomUsed += room[i];
    if (!whole) {
      const to = last ? queue.length : reach(limitNow());
      const exercises = queue.slice(Math.floor(from + 1e-9), Math.ceil(to - 1e-9));
      // The time of an exercise counts for the part of it that lies in this day.
      const minutes = exercises.map((ex, k) => {
        const at = Math.floor(from + 1e-9) + k, m = model.predict(ex);
        return m == null ? null : m * (Math.min(at + 1, to) - Math.max(at, from));
      });
      byDay[date] = {
        pages: tenth(share),
        reviews: tenth(reviewShare),
        exercises,
        count: tenth(to - from),
        minutes: to - from > 1e-9 && minutes.every(m => m != null) ? sum(minutes) : null,
      };
      from = to;
      if (isToday && to < doneToday.length) {
        from = doneToday.length;
        base = sum(weights.slice(0, from));
        baseRoom = roomUsed;
      }
      return;
    }
    // An exercise belongs to the day in which its midpoint falls.
    const limit = limitNow() + 1e-9;
    const exercises = [];
    while (next < queue.length && (last || used + weights[next] / 2 <= limit)) {
      used += weights[next];
      exercises.push(queue[next++]);
    }
    const minutes = exercises.map(model.predict);
    byDay[date] = {
      pages: share,
      reviews: reviewShare,
      exercises,
      count: exercises.length,
      minutes: exercises.length && minutes.every(m => m != null) ? sum(minutes) : null,
    };
    if (isToday && next < doneToday.length) {
      next = doneToday.length;
      used = base = sum(weights.slice(0, next));
      baseRoom = roomUsed;
    }
  });

  const first = byDay[days[0]];
  const workLeft = pages - read > 0 || remaining.length > 0 || reviews - reviewed > 0;
  const reviewsQuota = scheduled ? first.reviews : 0;
  const todo = {
    next: scheduled ? first.exercises.filter(ex => !cs.exercises[ex.id]?.done) : [],
    // A share that is not whole is met by the page, exercise or review it ends in.
    reading: scheduled ? nextPages(course, cs, Math.ceil(first.pages - readToday)) : [],
    review: pickReviews(reviewable, Math.ceil(reviewsQuota - reviewedToday), cs.reviewSmart, today),
  };

  /**
   * What the plan asks for on `date`, by name: { reading, exercises, reviews },
   * or null when it is not a study day. For today it is what is still open; for
   * a coming day it supposes that the days before it go as planned.
   * This is what the schedule of a day is made of, and there the pages are whole
   * and plainly rounded: a share of 4.1 pages is 4 and one of 4.6 is 5, also when
   * the plan shows the exact share. A day starts at the page the day before it ends at.
   */
  const workOn = date => {
    if (date === today) {
      return scheduled ? { reading: nextPages(course, cs, Math.round(first.pages - readToday)), exercises: todo.next, reviews: todo.review } : null;
    }
    const at = days.indexOf(date);
    if (at < 0) return null;
    const day = byDay[date];
    // The unread pages that the days before it take: what is still open today, and the shares of the days between.
    const before = scheduled
      ? Math.max(0, first.pages - readToday) + sum(days.slice(1, at).map(d => byDay[d].pages))
      : sum(days.slice(0, at).map(d => byDay[d].pages));
    const skip = Math.round(before);
    // What is reviewed today, or was solved or reviewed too shortly before that day, is left alone.
    const taken = new Set(todo.review.map(ex => ex.id));
    const candidates = underReviewed.filter(c => !taken.has(c.ex.id) && (!c.touched || diffDays(c.touched, date) >= REVIEW_GAP));
    return {
      reading: nextPages(course, cs, Math.round(before + day.pages) - skip, skip),
      exercises: day.exercises.filter(ex => !cs.exercises[ex.id]?.done),
      reviews: pickReviews(candidates, Math.ceil(day.reviews - 1e-9), cs.reviewSmart, date),
    };
  };

  return {
    exam,
    days,
    // The study days counted by how much of each is free: 9.5 when one of ten is blocked for half.
    daysFree: totalRoom,
    byDay,
    model,
    workOn,
    problem: !exam ? 'no-exam' : !days.length && workLeft ? 'no-days' : null,
    perDay: first ? { pages: first.pages, exercises: first.count, reviews: first.reviews, minutes: first.minutes } : null,
    today: {
      scheduled,
      pagesQuota: scheduled ? first.pages : 0,
      pagesDone: readToday,
      exercisesQuota: scheduled ? first.count : 0,
      exercisesDone: doneToday.length,
      next: todo.next,
      reading: todo.reading,
      reviewsQuota,
      reviewsDone: reviewedToday,
      review: todo.review,
    },
    totals: { pages, read, exercises: total, done, unsolved, minutesLogged, minutesLeft, reviews, reviewed },
  };
}

/** What was actually done, per day: { date: { pages, exercises, minutes, reviews } }. Work without a date is left out. */
export function activity(course, cs) {
  const out = {};
  const at = date => out[date] ??= { pages: 0, exercises: 0, minutes: 0, reviews: 0 };
  for (const ch of course.chapters) {
    for (const e of cs.reading[ch.id] || []) if (!e.earlier) at(e.date).pages += e.pages; // not what was read earlier
    for (const ex of ch.exercises) {
      const st = cs.exercises[ex.id];
      if (st?.done?.date) {
        at(st.done.date).exercises++;
        at(st.done.date).minutes += st.done.minutes || 0;
      }
      for (const r of st?.reviews || []) if (r.date) at(r.date).reviews++;
    }
  }
  return out;
}
