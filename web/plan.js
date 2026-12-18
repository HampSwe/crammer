// Planning logic. Pure functions over a course (content) and its state (what
// the user has entered), so it can be tested without a browser.

export const RATINGS = [['easy', 'easy'], ['medium', 'medium'], ['hard', 'hard'], ['unsolved', 'not solved']];

const sum = xs => xs.reduce((a, b) => a + b, 0);
const rawRead = (cs, ch) => sum((cs.reading[ch.id] || []).map(e => e.pages));

export function pagesRead(cs, ch) {
  return Math.max(0, Math.min(ch.pages, rawRead(cs, ch)));
}

/** Set the number of pages read in a chapter; the change is logged on `date`. */
export function setPagesRead(cs, ch, total, date) {
  const target = Math.max(0, Math.min(ch.pages, Math.round(total) || 0));
  const delta = target - rawRead(cs, ch);
  if (!delta) return target;
  const log = cs.reading[ch.id] || [];
  const entry = log.find(e => e.date === date);
  if (entry) entry.pages += delta;
  else log.push({ date, pages: delta });
  cs.reading[ch.id] = log.filter(e => e.pages !== 0);
  return target;
}

/** The next `n` unread pages in chapter order: [{ chapter, from, to }], numbered within each chapter. */
export function nextPages(course, cs, n) {
  const out = [];
  for (const chapter of course.chapters) {
    if (n <= 0) break;
    const read = pagesRead(cs, chapter);
    const take = Math.min(n, chapter.pages - read);
    if (take > 0) out.push({ chapter, from: read + 1, to: read + take });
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

/**
 * Spread the remaining work of a course over its remaining study days.
 *
 * Study days are the ones picked for the course, from today up to the day
 * before its next exam, minus globally blocked days. Work already done today
 * counts towards today's share instead of shrinking it, so the target for the
 * day stays put while you work through it.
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
    readToday += sum((cs.reading[ch.id] || []).filter(e => e.date === today).map(e => e.pages));
  }
  readToday = Math.max(0, readToday);

  const remaining = [], doneToday = [];
  let total = 0, done = 0, unsolved = 0, minutesLogged = 0;
  for (const ex of course.chapters.flatMap(ch => ch.exercises)) {
    total++;
    const d = cs.exercises[ex.id]?.done;
    if (!d) { remaining.push(ex); continue; }
    done++;
    minutesLogged += d.minutes || 0;
    if (d.rating === 'unsolved') unsolved++;
    if (d.date === today) doneToday.push(ex);
  }
  const predicted = remaining.map(model.predict);
  const minutesLeft = remaining.length && predicted.every(m => m != null) ? sum(predicted) : null;

  const days = exam
    ? [...new Set(cs.studyDays)].filter(d => d >= today && d < exam.date && !state.blocked[d]).sort()
    : [];
  const scheduled = days[0] === today;

  let pagesLeft = pages - read + (scheduled ? readToday : 0);
  const queue = scheduled ? [...doneToday, ...remaining] : remaining;
  const weights = queue.map(model.weight);
  const totalWeight = sum(weights);
  const byDay = {};
  let next = 0, used = 0;
  days.forEach((date, i) => {
    const share = Math.ceil(pagesLeft / (days.length - i));
    pagesLeft -= share;
    // An exercise belongs to the day in which its midpoint falls.
    const limit = totalWeight * (i + 1) / days.length + 1e-9;
    const exercises = [];
    while (next < queue.length && (i === days.length - 1 || used + weights[next] / 2 <= limit)) {
      used += weights[next];
      exercises.push(queue[next++]);
    }
    const minutes = exercises.map(model.predict);
    byDay[date] = {
      pages: share,
      exercises,
      minutes: exercises.length && minutes.every(m => m != null) ? sum(minutes) : null,
    };
  });

  const first = byDay[days[0]];
  const workLeft = pages - read > 0 || remaining.length > 0;
  return {
    exam,
    days,
    byDay,
    model,
    problem: !exam ? 'no-exam' : !days.length && workLeft ? 'no-days' : null,
    perDay: first ? { pages: first.pages, exercises: first.exercises.length, minutes: first.minutes } : null,
    today: {
      scheduled,
      pagesQuota: scheduled ? first.pages : 0,
      pagesDone: readToday,
      exercisesQuota: scheduled ? first.exercises.length : 0,
      exercisesDone: doneToday.length,
      next: scheduled ? first.exercises.filter(ex => !cs.exercises[ex.id]?.done) : [],
      reading: scheduled ? nextPages(course, cs, first.pages - readToday) : [],
    },
    totals: { pages, read, exercises: total, done, unsolved, minutesLogged, minutesLeft },
  };
}

/** What was actually done, per day: { date: { pages, exercises, minutes, reviews } }. */
export function activity(course, cs) {
  const out = {};
  const at = date => out[date] ??= { pages: 0, exercises: 0, minutes: 0, reviews: 0 };
  for (const ch of course.chapters) {
    for (const e of cs.reading[ch.id] || []) at(e.date).pages += e.pages;
    for (const ex of ch.exercises) {
      const st = cs.exercises[ex.id];
      if (st?.done) {
        at(st.done.date).exercises++;
        at(st.done.date).minutes += st.done.minutes || 0;
      }
      for (const r of st?.reviews || []) at(r.date).reviews++;
    }
  }
  return out;
}
