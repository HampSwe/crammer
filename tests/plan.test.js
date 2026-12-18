import test from 'node:test';
import assert from 'node:assert/strict';
import { computePlan, setPagesRead, pagesRead, timeModel, activity, nextPages, blockedShare, reviewsNeeded } from '../web/plan.js';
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
