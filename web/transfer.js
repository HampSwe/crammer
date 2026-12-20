import { h, select } from './dom.js';
import { store, settled, exportUrl, importFile } from './store.js';

// What was chosen for an export stays as it is while the page is drawn again.
// `course` is the id of a course, '' for all courses, or null before anything was chosen.
const choice = { course: null, material: true, progress: false, calendar: false, archive: false, settings: false };

/** Start the download of an export file, once everything on its way to the server is there. */
async function download(url) {
  await settled();
  const link = h('a', { href: url, download: '' });
  document.body.append(link);
  link.click();
  link.remove();
}

/** What an import added, as the note to show: the courses by name, each a link to its page. */
function imported(result) {
  const { courses, progress, calendar, settings, skipped } = result;
  const one = courses.length === 1;
  const links = courses.map((c, i) => [i > 0 && ', ', h('a', { href: `#/course/${encodeURIComponent(c.id)}` }, c.name), c.archived && ' (archived)']);
  return [
    one ? 'Imported ' : `Imported ${courses.length} courses: `, links,
    progress && (one ? ', with its progress' : ', with their progress'), '.',
    calendar > 0 && ` ${calendar} ${calendar === 1 ? 'entry was' : 'entries were'} added to the calendar.`,
    settings && ' The settings were taken over from the file.',
    skipped > 0 && ` ${skipped} ${skipped === 1 ? 'file was' : 'files were'} left out because of ${skipped === 1 ? 'its name' : 'their names'}.`,
  ];
}

/** Import and export: one course or all of them, as a zip file. */
export function renderTransfer(root, note = null) {
  const courses = [...store.courses, ...store.archived];
  // A course to start with, not all of them.
  if (choice.course !== '' && !courses.some(c => c.id === choice.course)) choice.course = courses[0]?.id ?? '';
  const draw = next => renderTransfer(root, next);
  const check = (key, text) => h('label', {},
    h('input', { type: 'checkbox', checked: choice[key], onchange: e => { choice[key] = e.target.checked; } }), text);

  const picker = h('input', {
    type: 'file',
    accept: '.zip,.json',
    hidden: true,
    onchange: async () => {
      const file = picker.files[0];
      picker.value = ''; // so that the same file can be chosen again
      if (!file) return;
      draw({ busy: true, content: `Importing ${file.name}…` });
      try {
        const result = await importFile(file);
        dispatchEvent(new Event('crammer:tabs')); // the new courses get their tabs
        draw({ content: imported(result) });
      } catch (e) {
        draw({ problem: true, content: e.message });
      }
    },
  });

  root.replaceChildren(h('div', { class: 'transfer' },
    h('div', { class: 'course-head' }, h('h2', {}, 'Import/Export')),

    h('h3', {}, 'Export'),
    courses.length
      ? h('p', { class: 'fields' },
          select([['', 'All courses'], ...courses.map(c => [c.id, c.archived ? `${c.name} (archived)` : c.name])],
            choice.course, v => { choice.course = v; draw(note); }, { 'aria-label': 'What to export' }),
          check('material', 'with the material'),
          check('progress', 'with my progress'),
          // With all courses: the calendar and the settings as well, and the archived courses, which are left out otherwise.
          choice.course === '' && check('calendar', 'with full calendar'),
          choice.course === '' && check('settings', 'with my settings'),
          choice.course === '' && check('archive', 'with the archive'),
          h('button', { onclick: () => download(exportUrl(choice.course, choice.material, choice.progress, choice.calendar, choice.archive, choice.settings)) }, 'Export'))
      : h('p', {}, 'There is no course to export yet.'),
    h('p', { class: 'muted' },
      'Saves one course, or all of them, as a zip file with the chapters and exercises. All courses leaves out the archived ones unless you tick the archive. ',
      'Tick what else goes in: the files in the material folders, and your progress, which is your study days, exams, ',
      'solved exercises and reviews. With all courses, the full calendar adds your blocked days, meetings and deadlines, ',
      'and your settings are what you chose under the cog and for the calendar, and the categories you added for a schedule; on import they replace the ones there. ',
      'Use it to give courses to someone else, as a backup, or to move to another computer.'),

    h('h3', {}, 'Import'),
    h('p', {}, h('button', { disabled: note?.busy, onclick: () => picker.click() }, 'Import course/courses…'), picker),
    note && h('p', { class: note.problem ? 'problem' : 'muted' }, note.content),
    h('p', { class: 'muted' },
      'This is for a file that was exported from Crammer: the .zip file that Export above makes, of one course or of all courses. ',
      'It adds the course or courses from that file next to the ones you have. Nothing is replaced: ',
      'a course you already have comes in as a second one. A plain course.json works as well.'),
    h('p', { class: 'muted' },
      'To upload the material of a course yourself, such as lecture notes, exercise sheets or a .zip file from Moodle, ',
      'go to the page of that course instead: an empty course asks for it there, and a course that has chapters has it under Edit course.')));
}
