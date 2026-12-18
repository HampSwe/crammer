// The data: the courses (data/courses/<id>/course.json) and the state (exams,
// blocked days, study days, progress). Both are written back to the server
// after every change.

const COLORS = ['#a8502c', '#2c6a8c', '#5d7a2a', '#7b4a8a', '#a07a16', '#3a7d73'];
const JSON_HEADERS = { 'Content-Type': 'application/json', 'X-Crammer': '1' };

// `courses` are the active ones; `archived` are kept on disk but left out of the plan.
export const store = { courses: [], archived: [], errors: [], state: null, root: '', restart: false };
let all = [];

function sortCourses() {
  store.courses = all.filter(c => !c.archived);
  store.archived = all.filter(c => c.archived);
}

/** 'Linear Algebra (example)' -> 'LA' */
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
  sortCourses();
  all.forEach((c, i) => {
    if (!/^#[0-9a-f]{6}$/i.test(c.color || '')) c.color = COLORS[i % COLORS.length];
    c.short ??= shortFor(c.name);
  });
  const s = data.state;
  s.rev ??= 0;
  s.exams ??= [];
  s.blocked ??= {};
  s.courses ??= {};
  store.state = s;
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

/** Resolves once every pending state save has reached the server. */
async function settled() {
  while (dirty || saving) await new Promise(resolve => setTimeout(resolve, 50));
}

/** A colour no course uses yet, as the suggestion for a new one. */
export function unusedColor() {
  const used = new Set(all.map(c => c.color));
  return COLORS.find(c => !used.has(c)) || COLORS[all.length % COLORS.length];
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

/** Move a course into or out of the archive. */
export function setArchived(course, archived) {
  if (archived) course.archived = true;
  else delete course.archived;
  saveCourse(course);
  sortCourses();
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

/** Put files into the material folder of a course, one after the other. Zip files are unpacked. */
export async function uploadMaterial(course, files, progress) {
  for (const [i, file] of [...files].entries()) {
    progress(`Uploading ${file.name}${files.length > 1 ? ` (${i + 1} of ${files.length})` : ''}…`);
    const res = await fetch(`${courseUrl(course.id)}/material?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Crammer': '1' },
      body: file,
    });
    if (!res.ok) throw new Error(await problem(res));
    Object.assign(course.meta, await res.json()); // the number of files, and their names
  }
}
