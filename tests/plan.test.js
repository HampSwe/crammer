import test from 'node:test';
import assert from 'node:assert/strict';
import { computePlan, setPagesRead, pagesRead, timeModel, activity, nextPages } from '../web/plan.js';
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
  const plan = computePlan(course(), cstate(days), state('2026-12-22', { '2026-12-19': { type: 'holiday' } }), TODAY);
  assert.deepEqual(plan.days, ['2026-12-18', '2026-12-20']);
  assert.deepEqual(counts(plan), [[50, 5], [50, 5]]);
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
