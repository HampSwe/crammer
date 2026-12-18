// The data: the courses (data/courses/<id>/course.json) and the state (exams,
// blocked days, study days, progress). Both are written back to the server
// after every change.

// The colours suggested for a course, in the order of the rainbow.
export const SUGGESTED = [
  ['#ff0000', 'red'], ['#a8502c', 'rust'], ['#bd8400', 'gold'], ['#4f9a1c', 'green'], ['#0b9b9c', 'teal'],
  ['#2c6a8c', 'blue'], ['#4263eb', 'indigo'], ['#8f35b8', 'purple'], ['#e0409a', 'pink'],
];
// A new course gets the first of these that no course has yet, then the other suggested ones.
const FIRST = ['#a8502c', '#2c6a8c', '#ff0000'];
// A course whose file names no colour gets one of these by its place among the courses.
// They are what such courses have always had: do not change them.
const COLORS = ['#a8502c', '#2c6a8c', '#5d7a2a', '#7b4a8a', '#a07a16', '#3a7d73'];
const JSON_HEADERS = { 'Content-Type': 'application/json', 'X-Crammer': '1' };

// `courses` are the active ones; `archived` are kept on disk but left out of the plan.
export const store = { courses: [], archived: [], errors: [], state: null, root: '', restart: false, schedules: [] };
let all = [];

function sortCourses() {
  // The order the user gave the tabs; courses it does not name (new ones) come last, oldest first.
  const order = store.state?.courseOrder || [];
  const place = c => (order.includes(c.id) ? order.indexOf(c.id) : Infinity);
  all = all.map((c, i) => [c, i]).sort(([a, i], [b, j]) => (place(a) - place(b)) || i - j).map(([c]) => c);
  store.courses = all.filter(c => !c.archived);
  store.archived = all.filter(c => c.archived);
}

/** Put a course before another one in the order of the tabs, or last with `beforeId` null. */
export function moveCourse(id, beforeId) {
  const ids = all.map(c => c.id).filter(x => x !== id);
  const at = beforeId == null ? -1 : ids.indexOf(beforeId);
  if (at < 0) {
    // Last of the courses that are shown, which is before any archived one.
    const lastShown = store.courses.filter(c => c.id !== id).at(-1);
    ids.splice(lastShown ? ids.indexOf(lastShown.id) + 1 : ids.length, 0, id);
  } else ids.splice(at, 0, id);
  store.state.courseOrder = ids;
  save();
  sortCourses();
}

/** What the reading of a course is counted in: 'slides' when its file says so, else 'pages'. */
export const unit = course => (course?.unit === 'slides' ? 'slides' : 'pages');

/** 'Linear Algebra' -> 'LA' */
export const shortFor = name => name.split(/\s+/).slice(0, 3).map(w => w[0]).join('').toUpperCase();

/** Black or white, whichever reads better on the given '#rrggbb' background. */
export function textOn(color) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#000' : '#fff';
}

const courseUrl = id => `/api/courses/${encodeURIComponent(id)}`;

async function problem(res) {
  try {
    return (await res.json()).error || res.statusText;
  } catch {
    return res.statusText;
  }
}

let onStatus = () => {};
export function watchStatus(fn) { onStatus = fn; }

export async function load() {
  const res = await fetch('/api/data');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  store.errors = data.errors;
  store.root = data.root;
  // A server from before this check existed does not say; it is too old as well.
  store.restart = data.restart !== false;
  all = data.courses;
  all.forEach((c, i) => {
    if (!/^#[0-9a-f]{6}$/i.test(c.color || '')) c.color = COLORS[i % COLORS.length];
    c.short ??= shortFor(c.name);
  });
  const s = data.state;
  s.rev ??= 0;
  s.exams ??= [];
  s.blocked ??= {};
  // This kind of block was called "holiday" before.
  for (const block of Object.values(s.blocked)) if (block.type === 'holiday') block.type = 'rest';
  s.events ??= [];
  s.courses ??= {};
  store.state = s;
  // The schedules of single days, from yesterday on; a server from before they existed sends none.
  store.schedules = Array.isArray(data.schedules) ? data.schedules : [];
  sortCourses();
}

/** The state of one course, created on first use. */
export function cstate(courseId) {
  const cs = store.state.courses[courseId] ??= {};
  cs.studyDays ??= [];
  cs.showEstimates ??= false;
  cs.exercises ??= {};
  cs.reading ??= {};
  return cs;
}

let dirty = false, saving = false, retry = null;

/** Call after changing store.state. Saves are sent one at a time, newest state last. */
export function save() {
  dirty = true;
  flush();
}

async function flush() {
  if (saving) return;
  saving = true;
  clearTimeout(retry);
  while (dirty) {
    dirty = false;
    onStatus('saving…');
    let res;
    try {
      res = await put(false);
    } catch {
      res = null;
    }
    if (res?.status === 409) {
      alert('The data was changed somewhere else, probably in another tab. Reloading to pick that up.');
      location.reload();
      return;
    }
    if (!res?.ok) {
      dirty = true;
      saving = false;
      onStatus('not saved — is the server still running? Retrying…', true);
      retry = setTimeout(flush, 3000);
      return;
    }
    store.state.rev = (await res.json()).rev;
  }
  saving = false;
  onStatus('saved');
}

function put(keepalive) {
  return fetch('/api/state', {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify(store.state),
    keepalive,
  });
}

// A change made just before the tab is closed still gets written.
addEventListener('pagehide', () => {
  if (dirty && !saving) put(true);
});

// ---- courses ----

/** Resolves once every pending save, of the state and of the courses, has reached the server. */
export async function settled() {
  const busy = () => dirty || saving || [...courseSaves.values()].some(q => q.dirty || q.saving);
  while (busy()) await new Promise(resolve => setTimeout(resolve, 50));
}

/** A colour no course uses yet, as the suggestion for a new one. */
export function unusedColor() {
  const used = new Set(all.map(c => c.color));
  return [...FIRST, ...SUGGESTED.map(([color]) => color)].find(c => !used.has(c)) || COLORS[all.length % COLORS.length];
}

/** Create an empty course (and its folder). Returns its id. */
export async function createCourse(name, color) {
  await settled();
  const res = await fetch('/api/courses', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name, color }) });
  if (!res.ok) throw new Error(await problem(res));
  const { id } = await res.json();
  await load();
  return id;
}

/** Move a course into or out of the archive; the server moves its folder. */
export async function setArchived(course, archived) {
  // Not while something is still on its way to the folder that is about to move.
  await settled();
  const res = await fetch(`${courseUrl(course.id)}/archived`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ archived }) });
  if (!res.ok) throw new Error(await problem(res));
  await load();
}

/** Remove a course; the server moves its folder to data/trash. */
export async function removeCourse(course) {
  await settled();
  const res = await fetch(courseUrl(course.id), { method: 'DELETE', headers: JSON_HEADERS });
  if (!res.ok) throw new Error(await problem(res));
  await load();
}

const courseSaves = new Map(); // course id -> { dirty, saving }

/** Call after changing a course (its name, colour, chapters or exercises). */
export function saveCourse(course) {
  if (!courseSaves.has(course.id)) courseSaves.set(course.id, { dirty: false, saving: false });
  const queue = courseSaves.get(course.id);
  queue.dirty = true;
  flushCourse(course, queue);
}

async function flushCourse(course, queue) {
  if (queue.saving) return;
  queue.saving = true;
  while (queue.dirty) {
    queue.dirty = false;
    onStatus('saving…');
    const { meta, ...content } = course;
    let res = null;
    try {
      res = await fetch(courseUrl(course.id), {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ rev: meta.rev, course: content }),
      });
    } catch { /* the server is not reachable; handled below */ }
    if (res?.status === 409) {
      alert('This course was changed on disk since the page loaded, probably by your agent. Reloading to pick that up.');
      location.reload();
      return;
    }
    if (res && !res.ok) {
      queue.saving = false;
      onStatus(`course not saved: ${await problem(res)}`, true);
      return;
    }
    if (!res) {
      queue.dirty = true;
      queue.saving = false;
      onStatus('not saved — is the server still running? Retrying…', true);
      setTimeout(() => flushCourse(course, queue), 3000);
      return;
    }
    meta.rev = (await res.json()).rev;
  }
  queue.saving = false;
  onStatus('saved');
}

/**
 * Put files into the material folder of a course, one after the other. Zip
 * files are unpacked. Files out of a picked folder keep their place in it.
 * Hidden files and folders (their names start with a dot) are left out.
 * Returns how many files were stored and how many were left out.
 */
export async function uploadMaterial(course, files, progress) {
  const all = [...files].map(file => ({ file, path: file.webkitRelativePath || file.name }));
  const wanted = all.filter(({ path }) => !path.split('/').some(part => part.startsWith('.')));
  for (const [i, { file, path }] of wanted.entries()) {
    progress(`Uploading ${path}${wanted.length > 1 ? ` (${i + 1} of ${wanted.length})` : ''}…`);
    const res = await fetch(`${courseUrl(course.id)}/material?name=${encodeURIComponent(path)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Crammer': '1' },
      body: file,
    });
    if (!res.ok) throw new Error(await problem(res));
    Object.assign(course.meta, await res.json()); // the number of files, and their names
  }
  return { stored: wanted.length, skipped: all.length - wanted.length };
}

// ---- schedules ----

/** Store the layout of a day (its blocks, and the work planned for it). What the agent made of an earlier one goes. */
export async function saveSchedule(date, schedule) {
  const res = await fetch(`/api/schedules/${date}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(schedule) });
  if (!res.ok) throw new Error(await problem(res));
  const saved = await res.json();
  store.schedules = [...store.schedules.filter(s => s.date !== date), saved].sort((a, b) => a.date.localeCompare(b.date));
  return saved;
}

export async function removeSchedule(date) {
  const res = await fetch(`/api/schedules/${date}`, { method: 'DELETE', headers: JSON_HEADERS });
  if (!res.ok) throw new Error(await problem(res));
  store.schedules = store.schedules.filter(s => s.date !== date);
}

/** Read the schedules again: the agent fills them in outside the page. Resolves to whether anything changed. */
export async function refreshSchedules() {
  try {
    const res = await fetch('/api/schedules');
    if (!res.ok) return false;
    const { schedules } = await res.json();
    if (!Array.isArray(schedules) || JSON.stringify(schedules) === JSON.stringify(store.schedules)) return false;
    store.schedules = schedules;
    return true;
  } catch {
    return false;
  }
}

// ---- export and import ----

/**
 * Where an export file is downloaded from: of the course with this id, or of
 * all courses without one, and then with the calendar and the archived courses
 * if `calendar` and `archive` say so.
 */
export const exportUrl = (courseId, material, progress, calendar, archive, settings) =>
  `${courseId ? `${courseUrl(courseId)}/export` : '/api/export'}?material=${material ? 1 : 0}&progress=${progress ? 1 : 0}` +
  (courseId ? '' : `&calendar=${calendar ? 1 : 0}&archive=${archive ? 1 : 0}&settings=${settings ? 1 : 0}`);

/**
 * Hand an export file to the server, which adds the course or courses in it.
 * Resolves to what the server says it added, with the new data loaded.
 */
export async function importFile(file) {
  await settled();
  const res = await fetch('/api/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Crammer': '1' },
    body: file,
  });
  if (!res.ok) throw new Error(await problem(res));
  const result = await res.json();
  await load();
  return result;
}
