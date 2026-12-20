import test from 'node:test';
import assert from 'node:assert/strict';
import { computePlan, setPagesRead, correctPagesRead, readOn, unreadOn, pagesRead, timeModel, activity, nextPages, blockedShare, reviewsNeeded } from '../web/plan.js';
import { isoWeek, addDays, diffDays, weekday, range, duration } from '../web/dates.js';

const TODAY = '2026-12-18'; // a Friday

function course(nExercises = 10, pages = 100, estimate) {
  return {
    id: 'c',
    name: 'Course',
    chapters: [{
      id: 'ch1',
      title: 'One',
      pages,
      exercises: Array.from({ length: nExercises }, (_, i) => ({
        id: `e${i + 1}`,
        label: `1.${i + 1}`,
        ...(estimate ? { estimate: estimate(i) } : {}),
      })),
    }],
  };
}
const cstate = (studyDays = []) => ({ studyDays, showEstimates: false, exercises: {}, reading: {} });
const state = (examDate, blocked = {}) => ({
  exams: examDate ? [{ id: 'x', courseId: 'c', date: examDate, name: 'Final' }] : [],
  blocked,
});
const counts = plan => plan.days.map(d => [plan.byDay[d].pages, plan.byDay[d].exercises.length]);

test('dates', () => {
  assert.equal(isoWeek('2026-12-18'), 51);
  assert.equal(isoWeek('2026-01-01'), 1);
  assert.equal(isoWeek('2027-01-01'), 53);
  assert.equal(isoWeek('2024-12-30'), 1);
  assert.equal(weekday('2026-12-18'), 4);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(diffDays('2026-12-18', '2027-01-10'), 23);
  assert.deepEqual(range('2026-02-27', '2026-03-01'), ['2026-02-27', '2026-02-28', '2026-03-01']);
  assert.equal(duration(80), '1h 20m');
  assert.equal(duration(120), '2h');
  assert.equal(duration(45), '45m');
});

test('work is spread evenly over the study days', () => {
  const plan = computePlan(course(), cstate(['2026-12-18', '2026-12-19', '2026-12-20']), state('2026-12-22'), TODAY);
  assert.equal(plan.problem, null);
  assert.deepEqual(counts(plan), [[34, 3], [33, 4], [33, 3]]);
  assert.deepEqual(plan.today, { ...plan.today, scheduled: true, pagesQuota: 34, exercisesQuota: 3 });
  assert.deepEqual(plan.today.next.map(e => e.label), ['1.1', '1.2', '1.3']);
});

test('blocked days, past days and the exam day are not study days', () => {
  const days = ['2026-12-10', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-22', '2026-12-23'];
  const plan = computePlan(course(), cstate(days), state('2026-12-22', { '2026-12-19': { type: 'rest' } }), TODAY);
  assert.deepEqual(plan.days, ['2026-12-18', '2026-12-20']);
  assert.deepEqual(counts(plan), [[50, 5], [50, 5]]);
});

test('a day that is blocked in part gets a smaller share', () => {
  assert.equal(blockedShare(undefined), 0);
  assert.equal(blockedShare({ type: 'rest' }), 1);
  assert.equal(blockedShare({ type: 'other', percent: 50 }), 0.5);
  assert.equal(blockedShare({ type: 'other', percent: 100 }), 1);
  const days = ['2026-12-18', '2026-12-19', '2026-12-20'];
  const half = computePlan(course(), cstate(days), state('2026-12-22', { '2026-12-19': { type: 'other', percent: 50 } }), TODAY);
  assert.equal(half.days.length, 3);
  assert.equal(half.daysFree, 2.5);
  assert.deepEqual(half.days, days);
  assert.deepEqual(counts(half), [[40, 4], [20, 2], [40, 4]]);
  // Everything still gets planned when the last day is the short one.
  const lastShort = computePlan(course(7, 31), cstate(days), state('2026-12-22', { '2026-12-20': { type: 'other', percent: 70 } }), TODAY);
  assert.equal(counts(lastShort).reduce((n, [p]) => n + p, 0), 31);
  assert.equal(counts(lastShort).reduce((n, [, e]) => n + e, 0), 7);
  assert.ok(lastShort.byDay['2026-12-20'].pages < lastShort.byDay['2026-12-18'].pages);
});

test('work done today counts towards today instead of shrinking the target', () => {
  const c = course();
  const cs = cstate(['2026-12-18', '2026-12-19']);
  setPagesRead(cs, c.chapters[0], 20, TODAY);
  cs.exercises.e7 = { done: { date: TODAY, rating: 'easy', minutes: null } };
  cs.exercises.e1 = { done: { date: '2026-12-17', rating: 'hard', minutes: 30 } };
  const plan = computePlan(c, cs, state('2026-12-22'), TODAY);
  // 100 pages and 9 exercises were open this morning.
  assert.equal(plan.today.pagesQuota, 50);
  assert.equal(plan.today.pagesDone, 20);
  assert.equal(plan.today.exercisesDone, 1);
  assert.equal(plan.today.exercisesQuota + plan.byDay['2026-12-19'].exercises.length, 9);
  assert.ok(!plan.today.next.some(e => e.id === 'e7' || e.id === 'e1'));
  assert.equal(plan.totals.done, 2);
  assert.equal(plan.totals.read, 20);
});

test('today lists which pages are still to be read', () => {
  const c = {
    id: 'c', name: 'Course',
    chapters: [
      { id: 'a', title: 'A', pages: 10, exercises: [] },
      { id: 'b', title: 'B', pages: 0, exercises: [] },
      { id: 'd', title: 'D', pages: 30, exercises: [] },
    ],
  };
  const cs = cstate(['2026-12-18', '2026-12-19']);
  setPagesRead(cs, c.chapters[0], 6, '2026-12-17');
  const ranges = plan => plan.today.reading.map(s => [s.chapter.id, s.from, s.to]);
  // 34 pages left over two days: 17 today, the last 4 of A and the first 13 of D.
  assert.deepEqual(ranges(computePlan(c, cs, state('2026-12-22'), TODAY)), [['a', 7, 10], ['d', 1, 13]]);
  // After reading 5 pages today the target stays 17, and 12 of them are left.
  setPagesRead(cs, c.chapters[0], 10, TODAY);
  setPagesRead(cs, c.chapters[2], 1, TODAY);
  assert.deepEqual(ranges(computePlan(c, cs, state('2026-12-22'), TODAY)), [['d', 2, 13]]);
  // Target met: nothing left for today.
  setPagesRead(cs, c.chapters[2], 20, TODAY);
  assert.deepEqual(ranges(computePlan(c, cs, state('2026-12-22'), TODAY)), []);
  assert.deepEqual(nextPages(c, cs, 100).map(s => [s.chapter.id, s.from, s.to]), [['d', 21, 30]]);
});

test('an unscheduled today leaves everything for the coming days', () => {
  const c = course();
  const cs = cstate(['2026-12-19', '2026-12-20']);
  setPagesRead(cs, c.chapters[0], 10, TODAY);
  const plan = computePlan(c, cs, state('2026-12-22'), TODAY);
  assert.equal(plan.today.scheduled, false);
  assert.equal(plan.today.pagesQuota, 0);
  assert.deepEqual(counts(plan), [[45, 5], [45, 5]]);
});

test('problems are reported', () => {
  assert.equal(computePlan(course(), cstate(['2026-12-19']), state(null), TODAY).problem, 'no-exam');
  assert.equal(computePlan(course(), cstate([]), state('2026-12-22'), TODAY).problem, 'no-days');
  // An exam in the past does not count.
  assert.equal(computePlan(course(), cstate(['2026-12-19']), state('2026-12-01'), TODAY).problem, 'no-exam');
  // Nothing left to do: no study days needed.
  assert.equal(computePlan(course(0, 0), cstate([]), state('2026-12-22'), TODAY).problem, null);
});

test('pages noted as read earlier count for the total, not for the day', () => {
  const c = course(0, 100);
  const ch = c.chapters[0];
  const cs = cstate([TODAY, '2026-12-19']);
  const st = state('2026-12-20');
  assert.equal(computePlan(c, cs, st, TODAY).today.pagesQuota, 50);
  // 20 pages were read before today: 80 are left for the two days, and none of them is done.
  assert.equal(correctPagesRead(cs, ch, 20, TODAY), 20);
  assert.deepEqual(cs.reading.ch1, [{ date: TODAY, pages: 20, earlier: true }]);
  let t = computePlan(c, cs, st, TODAY).today;
  assert.deepEqual([t.pagesDone, t.pagesQuota], [0, 40]);
  assert.deepEqual(activity(c, cs), {});
  // 10 read today: they count for today, and the target stays.
  setPagesRead(cs, ch, pagesRead(cs, ch) + 10, TODAY);
  t = computePlan(c, cs, st, TODAY).today;
  assert.deepEqual([t.pagesDone, t.pagesQuota, readOn(cs, ch, TODAY), pagesRead(cs, ch)], [10, 40, 10, 30]);
  assert.deepEqual(activity(c, cs), { [TODAY]: { pages: 10, exercises: 0, minutes: 0, reviews: 0 } });
  // A lower total takes from what was noted as read earlier first, then from the days.
  correctPagesRead(cs, ch, 25, TODAY);
  assert.deepEqual(cs.reading.ch1, [{ date: TODAY, pages: 15, earlier: true }, { date: TODAY, pages: 10 }]);
  correctPagesRead(cs, ch, 4, TODAY);
  assert.deepEqual(cs.reading.ch1, [{ date: TODAY, pages: 4 }]);
  correctPagesRead(cs, ch, 30, TODAY);
  unreadOn(cs, ch, TODAY);
  assert.deepEqual(cs.reading.ch1, [{ date: TODAY, pages: 26, earlier: true }]);
  assert.equal(computePlan(c, cs, st, TODAY).today.pagesDone, 0);
});

test('reading log', () => {
  const c = course();
  const ch = c.chapters[0];
  const cs = cstate();
  setPagesRead(cs, ch, 30, '2026-12-16');
  setPagesRead(cs, ch, 45, '2026-12-17');
  setPagesRead(cs, ch, 40, '2026-12-17'); // correction on the same day
  assert.equal(pagesRead(cs, ch), 40);
  assert.deepEqual(cs.reading.ch1, [{ date: '2026-12-16', pages: 30 }, { date: '2026-12-17', pages: 10 }]);
  assert.equal(setPagesRead(cs, ch, 999, '2026-12-18'), 100);
  assert.equal(setPagesRead(cs, ch, -5, '2026-12-18'), 0);
  assert.equal(pagesRead(cs, ch), 0);
  assert.deepEqual(activity(c, cs), {
    '2026-12-16': { pages: 30, exercises: 0, minutes: 0, reviews: 0 },
    '2026-12-17': { pages: 10, exercises: 0, minutes: 0, reviews: 0 },
    '2026-12-18': { pages: -40, exercises: 0, minutes: 0, reviews: 0 },
  });
});

test('without estimates every exercise takes the average recorded time', () => {
  const c = course(10, 0, i => ({ difficulty: i + 1, computation: 1 }));
  const cs = cstate();
  cs.exercises.e1 = { done: { date: '2026-12-17', rating: 'easy', minutes: 10 } };
  cs.exercises.e2 = { done: { date: '2026-12-17', rating: 'easy', minutes: 30 } };
  const model = timeModel(c, cs);
  assert.equal(model.predict(c.chapters[0].exercises[9]), 20);
  assert.equal(model.weight(c.chapters[0].exercises[9]), 1);
  assert.equal(timeModel(c, cstate()).predict(c.chapters[0].exercises[0]), null);
});

test('with estimates, time scales with the estimated effort', () => {
  const c = course(10, 0, i => ({ difficulty: i + 1, computation: 1 }));
  const ex = c.chapters[0].exercises;
  const cs = { ...cstate(), showEstimates: true };
  // No recorded times yet: relative effort only.
  assert.equal(timeModel(c, cs).predict(ex[9]), null);
  assert.equal(timeModel(c, cs).weight(ex[9]), 11);
  // e1 has effort 2 and took 10 minutes: 5 minutes per point.
  cs.exercises.e1 = { done: { date: '2026-12-17', rating: 'easy', minutes: 10 } };
  assert.equal(timeModel(c, cs).predict(ex[9]), 55);
});

test('with enough recorded times, difficulty and computation are fitted separately', () => {
  const c = course(12, 0, i => ({ difficulty: 1 + (i % 4), computation: 1 + (i % 3) }));
  const ex = c.chapters[0].exercises;
  const cs = { ...cstate(), showEstimates: true };
  for (const e of ex.slice(0, 9)) {
    cs.exercises[e.id] = { done: { date: '2026-12-17', rating: 'easy', minutes: 3 * e.estimate.difficulty + 7 * e.estimate.computation } };
  }
  const predicted = timeModel(c, cs).predict({ estimate: { difficulty: 10, computation: 2 } });
  assert.ok(Math.abs(predicted - 44) < 1e-6, String(predicted));
});

test('with estimates, days are balanced by time rather than by count', () => {
  // Effort 2, 2, 2, 2, 8, 8: half of the work is in the last two exercises.
  const c = course(6, 0, i => ({ difficulty: i < 4 ? 1 : 7, computation: 1 }));
  const days = ['2026-12-18', '2026-12-19', '2026-12-20'];
  const on = computePlan(c, { ...cstate(days), showEstimates: true }, state('2026-12-22'), TODAY);
  assert.deepEqual(counts(on).map(x => x[1]), [4, 1, 1]);
  const off = computePlan(c, cstate(days), state('2026-12-22'), TODAY);
  assert.deepEqual(counts(off).map(x => x[1]), [2, 2, 2]);
});

test('an exercise can be solved without a date, and rated neutral', () => {
  const cs = cstate(['2026-12-18', '2026-12-19']);
  cs.exercises.e1 = { done: { date: null, rating: 'neutral', minutes: null }, reviews: [{ date: null, feel: 'neutral' }] };
  cs.exercises.e2 = { done: { date: '2026-12-17', rating: 'easy', minutes: 10 } };
  const plan = computePlan(course(), cs, state('2026-12-22'), TODAY);
  assert.equal(plan.totals.done, 2);
  assert.deepEqual(counts(plan), [[50, 4], [50, 4]]);
  assert.deepEqual(activity(course(), cs), { '2026-12-17': { pages: 0, exercises: 1, minutes: 10, reviews: 0 } });
});

const solved = (cs, n, rating = 'medium', date = i => `2026-12-${10 + i}`) => {
  for (let i = 1; i <= n; i++) cs.exercises[`e${i}`] = { done: { date: date(i), rating, minutes: null } };
};
const labels = plan => plan.today.review.map(e => e.label);

test('no reviews are planned unless the course asks for them', () => {
  const cs = cstate(['2026-12-18', '2026-12-19']);
  solved(cs, 4);
  const plan = computePlan(course(), cs, state('2026-12-22'), TODAY);
  assert.equal(plan.totals.reviews, 0);
  assert.equal(plan.today.reviewsQuota, 0);
  assert.deepEqual(plan.today.review, []);
  assert.equal(plan.byDay['2026-12-19'].reviews, 0);
});

test('reviews are spread over the study days, and today asks only for what has been solved', () => {
  const cs = cstate(['2026-12-18', '2026-12-19', '2026-12-20']);
  cs.reviewTarget = 2;
  solved(cs, 3);
  let plan = computePlan(course(), cs, state('2026-12-22'), TODAY);
  assert.equal(plan.totals.reviews, 20);      // 10 exercises, twice each
  assert.equal(plan.totals.reviewed, 0);
  assert.equal(plan.today.reviewsQuota, 3);   // a third of 20 would be 7, but only 3 are solved
  assert.deepEqual(labels(plan), ['1.1', '1.2', '1.3']);
  assert.equal(plan.byDay['2026-12-19'].reviews + plan.byDay['2026-12-20'].reviews, 17);

  // A review done today counts towards today, and that exercise is not asked for again today.
  cs.exercises.e2.reviews = [{ date: TODAY, feel: 'easy' }];
  plan = computePlan(course(), cs, state('2026-12-22'), TODAY);
  assert.equal(plan.totals.reviewed, 1);
  assert.equal(plan.today.reviewsQuota, 3);
  assert.equal(plan.today.reviewsDone, 1);
  assert.deepEqual(labels(plan), ['1.1', '1.3']);
});

test('the least reviewed exercises come first, the longest untouched before the others', () => {
  const cs = cstate(['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']);
  cs.reviewTarget = 1;
  solved(cs, 8);                                           // solved on the 11th to the 18th: 1.8 today
  cs.exercises.e1.reviews = [{ date: '2026-12-12', feel: 'medium' }]; // has had its review
  const plan = computePlan(course(), cs, state('2026-12-22'), TODAY);
  assert.equal(plan.totals.reviews, 10);
  assert.equal(plan.totals.reviewed, 1);
  assert.equal(plan.today.reviewsQuota, 3);                // 9 left over 4 days
  assert.deepEqual(labels(plan), ['1.2', '1.3', '1.4']);   // not 1.1 (reviewed), not 1.8 (solved today)
});

test('an exercise is not reviewed the day after, however close the exam is', () => {
  const cs = cstate(['2026-12-18', '2026-12-19', '2026-12-20']);
  cs.reviewTarget = 1;
  solved(cs, 8);                                           // solved on the 11th to the 18th
  const far = computePlan(course(), cs, state('2027-01-15'), TODAY);
  assert.deepEqual(labels(far), ['1.1', '1.2', '1.3', '1.4']);       // 10 over 3 days; 1.7 (yesterday) would not be asked for
  cs.reviewTarget = 3;
  assert.equal(computePlan(course(), cs, state('2027-01-15'), TODAY).today.reviewsQuota, 6);  // 1.1 to 1.6: solved two days ago or longer
  assert.equal(computePlan(course(), cs, state('2026-12-22'), TODAY).today.reviewsQuota, 6);  // the same with the exam close
});

test('a number of reviews that is not whole is an average over the exercises', () => {
  const cs = cstate(['2026-12-18', '2026-12-19', '2026-12-20']);
  cs.reviewTarget = 1.5;
  solved(cs, 6);                                           // on the 11th to the 16th: all can be reviewed today
  let plan = computePlan(course(), cs, state('2026-12-22'), TODAY);
  assert.equal(plan.totals.reviews, 15);                   // 10 exercises, 1.5 times each
  assert.equal(plan.today.reviewsQuota, 5);                // 15 over 3 days

  // No exercise more than twice, and what is beyond the total does not count.
  for (const id of ['e1', 'e2', 'e3']) cs.exercises[id].reviews = Array.from({ length: 3 }, () => ({ date: '2026-12-14', feel: 'medium' }));
  plan = computePlan(course(), cs, state('2026-12-22'), TODAY);
  assert.equal(plan.totals.reviewed, 6);
  assert.deepEqual(labels(plan), ['1.4', '1.5', '1.6']);   // 9 left over 3 days; the first three have had theirs

  // Once the total is reached, nothing more is asked for, whoever got the reviews.
  for (const id of ['e4', 'e5', 'e6']) cs.exercises[id].reviews = Array.from({ length: 2 }, () => ({ date: '2026-12-14', feel: 'medium' }));
  cs.exercises.e7 = { done: { date: '2026-12-01', rating: 'medium', minutes: null }, reviews: Array.from({ length: 2 }, () => ({ date: '2026-12-14', feel: 'medium' })) };
  cs.exercises.e8 = { done: { date: '2026-12-01', rating: 'medium', minutes: null }, reviews: [{ date: '2026-12-14', feel: 'medium' }] };
  plan = computePlan(course(), cs, state('2026-12-22'), TODAY);
  assert.equal(plan.totals.reviewed, 15);
  assert.equal(plan.today.reviewsQuota, 0);

  // Below one: only some of the exercises are reviewed at all. Sums stay exact.
  const few = cstate(['2026-12-18', '2026-12-19', '2026-12-20']);
  few.reviewTarget = 0.3;
  assert.equal(computePlan(course(), few, state('2026-12-22'), TODAY).totals.reviews, 3);
  few.reviewTarget = 0.1;
  assert.equal(computePlan(course(30), few, state('2026-12-22'), TODAY).totals.reviews, 3);

  // Balanced, the step up or down is still a whole review.
  const smart = { reviewTarget: 1.5, reviewSmart: true };
  assert.equal(reviewsNeeded(smart, { done: { rating: 'easy' } }), 1);
  assert.equal(reviewsNeeded(smart, { done: { rating: 'hard' } }), 2.5);
  assert.equal(reviewsNeeded({ reviewTarget: 2.4, reviewSmart: true }, { done: { rating: 'easy' } }), 1.4);
  assert.equal(reviewsNeeded({ reviewTarget: 0.5, reviewSmart: true }, { done: { rating: 'easy' } }), 0.5);
  assert.equal(reviewsNeeded({ reviewTarget: 0.5, reviewSmart: true }, { done: { rating: 'hard' } }), 1.5);
  assert.equal(reviewsNeeded({ reviewTarget: 2 }, undefined), 2);
  assert.equal(reviewsNeeded({ reviewTarget: 1.26 }, undefined), 1.3);
});

test('balanced reviewing: hard ones more often, and a mix of old and recent', () => {
  const cs = cstate(['2026-12-18', '2026-12-19', '2026-12-20']);
  cs.reviewTarget = 2;
  cs.reviewSmart = true;
  assert.equal(reviewsNeeded(cs, { done: { rating: 'easy' } }), 1);
  assert.equal(reviewsNeeded(cs, { done: { rating: 'neutral' } }), 2);
  assert.equal(reviewsNeeded(cs, { done: { rating: 'hard' } }), 3);
  assert.equal(reviewsNeeded(cs, { done: { rating: 'hard' }, reviews: [{ date: '2026-12-01', feel: 'easy' }] }), 1);
  assert.equal(reviewsNeeded(cs, undefined), 2);
  assert.equal(reviewsNeeded({ reviewTarget: 1, reviewSmart: true }, { done: { rating: 'easy' } }), 1);

  // Old easy ones, one old hard one, and two from two days ago of which one was hard.
  const at = (id, date, rating) => { cs.exercises[id] = { done: { date, rating, minutes: null } }; };
  at('e1', '2026-12-01', 'easy');
  at('e2', '2026-12-01', 'easy');
  at('e3', '2026-12-02', 'hard');
  at('e4', '2026-12-03', 'easy');
  at('e5', '2026-12-16', 'medium');
  at('e6', '2026-12-16', 'hard');
  const big = { ...course(30), id: 'c' };
  const plan = computePlan(big, cs, state('2026-12-22'), TODAY);
  assert.equal(plan.today.reviewsQuota, 6);
  cs.reviewTarget = 1; // fewer are asked for: now it has to choose
  const three = computePlan(course(6, 0), cs, state('2026-12-22'), TODAY);
  assert.equal(three.today.reviewsQuota, 3);   // 7 needed (hard ones twice) over 3 days
  // One recent one, the hardest of them (1.6); then the hard old one (1.3) and the oldest easy one.
  assert.deepEqual(labels(three), ['1.1', '1.3', '1.6']);
});

test('without rounding, every day gets exactly its share, to one decimal', () => {
  const days = ['2026-12-18', '2026-12-19', '2026-12-20'];
  const exact = (c, cs, blocked) => computePlan(c, cs, { ...state('2026-12-22', blocked), roundPerDay: false }, TODAY);
  const shares = plan => plan.days.map(d => [plan.byDay[d].pages, plan.byDay[d].count]);
  // Rounding is what happens when the setting is not there, or is on.
  for (const s of [state('2026-12-22'), { ...state('2026-12-22'), roundPerDay: true }]) {
    const whole = computePlan(course(), cstate(days), s, TODAY);
    assert.deepEqual(shares(whole), [[34, 3], [33, 4], [33, 3]]);
  }

  const plan = exact(course(), cstate(days));
  assert.deepEqual(shares(plan), [[33.3, 3.3], [33.3, 3.3], [33.3, 3.3]]);
  assert.deepEqual(plan.perDay, { pages: 33.3, exercises: 3.3, reviews: 0, minutes: null });
  assert.equal(plan.today.pagesQuota, 33.3);
  assert.equal(plan.today.exercisesQuota, 3.3);
  // What is listed is what meets the share: the page and the exercise it ends in are part of it.
  assert.deepEqual(plan.today.next.map(e => e.label), ['1.1', '1.2', '1.3', '1.4']);
  assert.deepEqual(plan.today.reading.map(s => [s.from, s.to]), [[1, 34]]);
  // The exercise a day ends in is the first of the next day.
  assert.deepEqual(plan.byDay['2026-12-19'].exercises.map(e => e.label), ['1.4', '1.5', '1.6', '1.7']);
  assert.deepEqual(plan.byDay['2026-12-20'].exercises.map(e => e.label), ['1.7', '1.8', '1.9', '1.10']);

  // A share that is whole stays whole, and a day blocked in part gets less.
  const half = exact(course(), cstate(days), { '2026-12-19': { type: 'other', percent: 50 } });
  assert.deepEqual(shares(half), [[40, 4], [20, 2], [40, 4]]);
  assert.deepEqual(half.today.next.map(e => e.label), ['1.1', '1.2', '1.3', '1.4']);
  const third = exact(course(7, 31), cstate(days), { '2026-12-20': { type: 'other', percent: 70 } });
  assert.deepEqual(shares(third), [[13.5, 3], [13.5, 3], [4, 0.9]]);

  // Work done today counts towards today, as with rounding.
  const c = course();
  const cs = cstate(days);
  setPagesRead(cs, c.chapters[0], 10, TODAY);
  cs.exercises.e1 = { done: { date: TODAY, rating: 'easy', minutes: 30 } };
  const begun = exact(c, cs);
  assert.equal(begun.today.pagesQuota, 33.3);
  assert.equal(begun.today.exercisesQuota, 3.3);
  assert.deepEqual(begun.today.next.map(e => e.label), ['1.2', '1.3', '1.4']);
  assert.deepEqual(begun.today.reading.map(s => [s.from, s.to]), [[11, 34]]);
  // The time is that of the share: a third of ten exercises of half an hour.
  assert.equal(Math.round(begun.byDay[TODAY].minutes), 100);
  // Once the share is met there is nothing left to list.
  setPagesRead(cs, c.chapters[0], 34, TODAY);
  for (const id of ['e2', 'e3', 'e4']) cs.exercises[id] = { done: { date: TODAY, rating: 'easy', minutes: null } };
  const met = exact(c, cs);
  assert.ok(met.today.pagesDone >= met.today.pagesQuota && met.today.exercisesDone >= met.today.exercisesQuota);
  assert.deepEqual(met.today.next, []);
  assert.deepEqual(met.today.reading, []);

  // A little work over many days is not shown as none.
  const many = Array.from({ length: 30 }, (_, i) => addDays(TODAY, i));
  const little = computePlan(course(1, 1), cstate(many), { ...state(addDays(TODAY, 30)), roundPerDay: false }, TODAY);
  assert.deepEqual([little.today.pagesQuota, little.today.exercisesQuota], [0.1, 0.1]);
  assert.deepEqual(little.today.next.map(e => e.label), ['1.1']);
});

test('without rounding, estimates and reviews are shared out exactly as well', () => {
  const days = ['2026-12-18', '2026-12-19', '2026-12-20'];
  // Effort 2, 2, 2, 2, 8, 8: a third of the work is the first four exercises.
  const c = course(6, 0, i => ({ difficulty: i < 4 ? 1 : 7, computation: 1 }));
  const plan = computePlan(c, { ...cstate(days), showEstimates: true }, { ...state('2026-12-22'), roundPerDay: false }, TODAY);
  assert.deepEqual(plan.days.map(d => plan.byDay[d].count), [4, 1, 1]);
  const even = computePlan(c, cstate(days), { ...state('2026-12-22'), roundPerDay: false }, TODAY);
  assert.deepEqual(even.days.map(d => even.byDay[d].count), [2, 2, 2]);
  // Effort 2, 2, 2, 2, 2, 8: a third is six points, which is three of the first five.
  const c2 = course(6, 0, i => ({ difficulty: i < 5 ? 1 : 7, computation: 1 }));
  const uneven = computePlan(c2, { ...cstate(days), showEstimates: true }, { ...state('2026-12-22'), roundPerDay: false }, TODAY);
  assert.deepEqual(uneven.days.map(d => uneven.byDay[d].count), [3, 2.3, 0.8]);

  // Four solved exercises, each to be reviewed once, over three days.
  const r = course(4, 0);
  const cs = { ...cstate(days), reviewTarget: 1 };
  for (const e of r.chapters[0].exercises) cs.exercises[e.id] = { done: { date: '2026-12-10', rating: 'medium', minutes: null } };
  const reviews = computePlan(r, cs, { ...state('2026-12-22'), roundPerDay: false }, TODAY);
  assert.deepEqual(reviews.days.map(d => reviews.byDay[d].reviews), [1.3, 1.3, 1.3]);
  assert.equal(reviews.today.reviewsQuota, 1.3);
  assert.equal(reviews.today.review.length, 2);
});

test('the work of a day by name: today what is open, a coming day what follows it', () => {
  const c = {
    id: 'c', name: 'Course',
    chapters: [
      { id: 'a', title: 'A', pages: 10, exercises: [1, 2, 3].map(i => ({ id: `a${i}`, label: `A.${i}` })) },
      { id: 'b', title: 'B', pages: 20, exercises: [1, 2, 3].map(i => ({ id: `b${i}`, label: `B.${i}` })) },
    ],
  };
  const days = ['2026-12-18', '2026-12-19', '2026-12-20'];
  const names = w => ({ reading: w.reading.map(s => [s.chapter.id, s.from, s.to]), exercises: w.exercises.map(e => e.label), reviews: w.reviews.map(e => e.label) });
  const cs = cstate(days);
  const plan = computePlan(c, cs, state('2026-12-22'), TODAY);
  // 30 pages and 6 exercises over three days.
  assert.deepEqual(names(plan.workOn('2026-12-18')), { reading: [['a', 1, 10]], exercises: ['A.1', 'A.2'], reviews: [] });
  assert.deepEqual(names(plan.workOn('2026-12-19')), { reading: [['b', 1, 10]], exercises: ['A.3', 'B.1'], reviews: [] });
  assert.deepEqual(names(plan.workOn('2026-12-20')), { reading: [['b', 11, 20]], exercises: ['B.2', 'B.3'], reviews: [] });
  assert.equal(plan.workOn('2026-12-21'), null); // not a study day
  assert.equal(plan.workOn('2026-12-22'), null); // the exam

  // Part of today done: today lists the rest, tomorrow is the same as before.
  setPagesRead(cs, c.chapters[0], 4, TODAY);
  cs.exercises.a1 = { done: { date: TODAY, rating: 'easy', minutes: null } };
  const begun = computePlan(c, cs, state('2026-12-22'), TODAY);
  assert.deepEqual(names(begun.workOn('2026-12-18')), { reading: [['a', 5, 10]], exercises: ['A.2'], reviews: [] });
  assert.deepEqual(names(begun.workOn('2026-12-19')), { reading: [['b', 1, 10]], exercises: ['A.3', 'B.1'], reviews: [] });
  // More done today than today asks for: the coming days share what is left, none of it is asked for again.
  setPagesRead(cs, c.chapters[0], 10, TODAY);
  setPagesRead(cs, c.chapters[1], 3, TODAY);
  for (const id of ['a2', 'a3']) cs.exercises[id] = { done: { date: TODAY, rating: 'easy', minutes: null } };
  const ahead = computePlan(c, cs, state('2026-12-22'), TODAY);
  assert.deepEqual(names(ahead.workOn('2026-12-18')), { reading: [], exercises: [], reviews: [] });
  assert.deepEqual(names(ahead.workOn('2026-12-19')), { reading: [['b', 4, 12]], exercises: ['B.1', 'B.2'], reviews: [] });
  assert.deepEqual(names(ahead.workOn('2026-12-20')), { reading: [['b', 13, 20]], exercises: ['B.3'], reviews: [] });

  // When today is not a study day, the first study day starts where the reading stands.
  const later = computePlan(c, cstate(['2026-12-19', '2026-12-20']), state('2026-12-22'), TODAY);
  assert.equal(later.workOn(TODAY), null);
  assert.deepEqual(names(later.workOn('2026-12-19')), { reading: [['a', 1, 10], ['b', 1, 5]], exercises: ['A.1', 'A.2', 'A.3'], reviews: [] });

  // Without rounding, the exercise a day ends in is in the next day as well. The pages are rounded: 33.3 a day ends at 33, then at 67.
  const exact = computePlan(course(10, 100), cstate(days), { ...state('2026-12-22'), roundPerDay: false }, TODAY);
  assert.deepEqual(names(exact.workOn('2026-12-19')), { reading: [['ch1', 34, 67]], exercises: ['1.4', '1.5', '1.6', '1.7'], reviews: [] });
});

test('more done today than today asks for lowers every coming day, not the next one alone', () => {
  const days = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'];
  const c = course(10, 100);
  const cs = cstate(days);
  cs.reviewTarget = 1;
  // Ten solved before today, so that there is something to review; ten more are open.
  c.chapters[0].exercises.push(...Array.from({ length: 10 }, (_, i) => ({ id: `d${i + 1}`, label: `0.${i + 1}` })));
  for (let i = 1; i <= 10; i++) cs.exercises[`d${i}`] = { done: { date: '2026-12-10', rating: 'medium', minutes: null } };
  const fresh = computePlan(c, cs, state('2026-12-23'), TODAY);
  // 100 pages, 10 exercises and 20 reviews over five days.
  assert.deepEqual(days.map(d => [fresh.byDay[d].pages, fresh.byDay[d].count, fresh.byDay[d].reviews]), Array(5).fill([20, 2, 4]));

  // Today: 40 pages read instead of 20, six exercises solved instead of two, eight reviews instead of four.
  setPagesRead(cs, c.chapters[0], 40, TODAY);
  for (let i = 1; i <= 6; i++) cs.exercises[`e${i}`] = { done: { date: TODAY, rating: 'easy', minutes: null } };
  for (let i = 1; i <= 8; i++) cs.exercises[`d${i}`].reviews = [{ date: TODAY, feel: 'easy' }];
  const plan = computePlan(c, cs, state('2026-12-23'), TODAY);
  // Today's target stays what it was.
  assert.deepEqual([plan.today.pagesQuota, plan.today.exercisesQuota, plan.today.reviewsQuota], [20, 2, 4]);
  assert.deepEqual([plan.today.pagesDone, plan.today.exercisesDone, plan.today.reviewsDone], [40, 6, 8]);
  // The 60 pages, 4 exercises and 12 reviews that are left are spread over the four days after it.
  // (Of the 20 reviews, 16 are for exercises that are solved; the six of today are reviewed later.)
  assert.deepEqual(days.slice(1).map(d => plan.byDay[d].pages), [15, 15, 15, 15]);
  assert.deepEqual(days.slice(1).map(d => plan.byDay[d].count), [1, 1, 1, 1]);
  assert.deepEqual(days.slice(1).map(d => plan.byDay[d].reviews), [3, 3, 3, 3]);
  // Tomorrow goes on where the reading stands, with a full share of its own.
  const tomorrow = plan.workOn('2026-12-19');
  assert.deepEqual(tomorrow.reading.map(r => [r.from, r.to]), [[41, 55]]);
  assert.deepEqual(tomorrow.exercises.map(e => e.id), ['e7']);
  assert.deepEqual(plan.workOn('2026-12-22').reading.map(r => [r.from, r.to]), [[86, 100]]);
  assert.deepEqual(plan.workOn('2026-12-22').exercises.map(e => e.id), ['e10']);

  // The same without rounding: 27 of 153 pages read on the first of 17 days leaves 126 for 16 days.
  const many = Array.from({ length: 17 }, (_, i) => addDays(TODAY, i));
  const notes = course(8, 153);
  const reader = cstate(many);
  setPagesRead(reader, notes.chapters[0], 27, TODAY);
  for (const id of ['e1', 'e2', 'e3']) reader.exercises[id] = { done: { date: TODAY, rating: 'easy', minutes: null } };
  const exact = computePlan(notes, reader, { ...state(addDays(TODAY, 17)), roundPerDay: false }, TODAY);
  assert.equal(exact.today.pagesQuota, 9);
  assert.ok(many.slice(1).every(d => exact.byDay[d].pages === 7.9));
  assert.deepEqual(exact.workOn(many[1]).reading.map(r => [r.from, r.to]), [[28, 35]]);
  assert.deepEqual(exact.workOn(many[2]).reading.map(r => [r.from, r.to]), [[36, 43]]);
  // Five exercises are left for sixteen days: 0.3 a day, the first of them tomorrow.
  assert.ok(many.slice(1).every(d => exact.byDay[d].count === 0.3));
  assert.deepEqual(exact.workOn(many[1]).exercises.map(e => e.id), ['e4']);
  assert.deepEqual(exact.workOn(many[16]).exercises.map(e => e.id), ['e8']);
});

test('the reviews of a coming day leave out what is reviewed today or was solved just before', () => {
  const c = course(6, 0);
  const days = ['2026-12-18', '2026-12-19', '2026-12-20'];
  const cs = { ...cstate(days), reviewTarget: 1 };
  // Five solved long ago, one solved today.
  for (const i of [1, 2, 3, 4, 5]) cs.exercises[`e${i}`] = { done: { date: `2026-12-0${i}`, rating: 'medium', minutes: null } };
  cs.exercises.e6 = { done: { date: TODAY, rating: 'medium', minutes: null } };
  const plan = computePlan(c, cs, state('2026-12-22'), TODAY);
  const labels = w => w.reviews.map(e => e.label);
  // Six reviews over three days, two a day: the longest untouched first.
  assert.deepEqual(labels(plan.workOn(TODAY)), ['1.1', '1.2']);
  assert.deepEqual(labels(plan.workOn('2026-12-19')), ['1.3', '1.4']);
  // The one solved today can be reviewed again from the day after tomorrow.
  assert.ok(!labels(plan.workOn('2026-12-19')).includes('1.6'));
  assert.ok(labels(plan.workOn('2026-12-20')).length === 2);
});

test('the work of a day, for its schedule, has whole pages, also when the plan shows the exact share', () => {
  const days = Array.from({ length: 16 }, (_, i) => addDays(TODAY, i));
  const plan = computePlan(course(0, 66), cstate(days), { ...state(addDays(TODAY, 16)), roundPerDay: false }, TODAY);
  // The plan keeps the exact share: 66 pages over 16 days.
  assert.equal(plan.perDay.pages, 4.1);
  assert.equal(plan.today.pagesQuota, 4.1);
  // The schedule of a day rounds it: 4.1 pages is 4, not 5.
  const ranges = days.map(d => plan.workOn(d).reading.map(r => [r.from, r.to]));
  assert.deepEqual(ranges[0], [[1, 4]]);
  assert.deepEqual(ranges[1], [[5, 8]]);
  // One day starts where the day before it ends, and together they are all the pages.
  const flat = ranges.map(r => r[0]);
  flat.forEach(([from, to], i) => {
    assert.equal(from, i ? flat[i - 1][1] + 1 : 1);
    assert.ok([4, 5].includes(to - from + 1));
  });
  assert.equal(flat.at(-1)[1], 66);
  // With two of today's pages read, two are left for today's schedule.
  const cs = cstate(days);
  setPagesRead(cs, course(0, 66).chapters[0], 2, TODAY);
  const begun = computePlan(course(0, 66), cs, { ...state(addDays(TODAY, 16)), roundPerDay: false }, TODAY);
  assert.deepEqual(begun.workOn(TODAY).reading.map(r => [r.from, r.to]), [[3, 4]]);
  assert.deepEqual(begun.workOn(days[1]).reading.map(r => [r.from, r.to]), [[5, 8]]);
});
