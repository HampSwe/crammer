// Filling a course: the instructions shown for an empty one, the material
// upload, and the editor for chapters and exercises.

import { h } from './dom.js';
import { deleteCourse, pagesHelp } from './widgets.js';
import { store, cstate, save, saveCourse, createCourse, unusedColor, uploadMaterial, shortFor } from './store.js';

function newId(course, prefix) {
  const used = new Set(course.chapters.flatMap(ch => [ch.id, ...ch.exercises.map(ex => ex.id)]));
  let id;
  do id = prefix + Math.random().toString(36).slice(2, 8); while (used.has(id));
  return id;
}

/** The label after the chapter's last one: '2.7' -> '2.8'; '3.1' for the first in '3. Matrices'. */
function nextLabel(course, ch) {
  const last = ch.exercises.at(-1)?.label.match(/^(.*?)(\d+)$/);
  if (last) return last[1] + (+last[2] + 1);
  const chapterNumber = ch.title.match(/^\s*(\d+)/)?.[1] ?? course.chapters.indexOf(ch) + 1;
  return `${chapterNumber}.${ch.exercises.length + 1}`;
}

/** The setup page of a new course: its name and colour. The course is created on confirming. */
export function renderNewCourse(root) {
  const name = h('input', { type: 'text', class: 'name', placeholder: 'e.g. Linear Algebra' });
  const color = h('input', { type: 'color', value: unusedColor() });
  const note = h('p', { class: 'problem' });
  const create = h('button', {
    onclick: async () => {
      if (!name.value.trim()) return name.focus();
      create.disabled = true;
      try {
        const id = await createCourse(name.value.trim(), color.value);
        location.hash = `#/course/${encodeURIComponent(id)}`;
      } catch (e) {
        note.textContent = e.message;
        create.disabled = false;
      }
    },
  }, 'Create course');
  name.addEventListener('keydown', e => { if (e.key === 'Enter') create.click(); });
  root.replaceChildren(h('div', { class: 'editor' },
    h('div', { class: 'course-head' }, h('h2', {}, 'New course')),
    h('p', { class: 'fields' }, h('label', {}, 'Name ', name), h('label', {}, 'Colour ', color)),
    h('p', { class: 'muted' }, 'Creating the course makes a folder for it, where its material goes. You add the chapters and exercises after that.'),
    h('p', { class: 'ed-foot' }, create, h('a', { href: '#/', class: 'muted' }, 'cancel')),
    note));
  name.focus();
}

/** Where the course material is, with a button to upload more of it. */
export function materialBox(course) {
  const box = h('div', { class: 'material' });
  const draw = (note, isProblem, busy) => {
    const picker = h('input', {
      type: 'file',
      multiple: true,
      hidden: true,
      onchange: async () => {
        if (!picker.files.length) return;
        try {
          await uploadMaterial(course, picker.files, text => draw(text, false, true));
          draw('Uploaded.');
        } catch (e) {
          draw(e.message, true);
        }
      },
    });
    const n = course.meta.material;
    box.replaceChildren(...[
      h('p', {},
        n ? `${n} ${n === 1 ? 'file is' : 'files are'} in ` : 'Put the files in ',
        h('code', {}, course.meta.materialFolder),
        n ? '. Add more there, or upload them here.' : ', or upload them here.'),
      // On a line of its own: the folder is a long path, and after it the button would
      // land wherever the line happens to break.
      h('p', { class: 'upload' }, h('button', { disabled: busy, onclick: () => picker.click() }, 'Upload files'), picker),
      note && h('p', { class: isProblem ? 'problem' : 'muted' }, note),
    ].filter(Boolean));
  };
  draw();
  return box;
}

/** What to do with a course that has no chapters yet. */
export function gettingStarted(course, onEdit) {
  return h('div', { class: 'start' },
    h('p', {}, 'This course is empty. There are two ways to fill it, and you can combine them.'),
    h('h3', {}, 'Hand over your course material'),
    h('p', {},
      'Download what your course page offers. On Moodle, ', h('em', {}, 'Download course content'),
      ' in the course menu gives you everything as one .zip file. Zip files are unpacked for you.'),
    materialBox(course),
    h('p', {},
      'Then open the project folder ', h('code', {}, store.root),
      ` in a coding agent such as Claude Code and ask it to import “${course.name}”. `,
      'It goes through the material, lists the chapters with their exercises, and counts the pages you have to read, ',
      'leaving out blank and nearly empty ones. The file ', h('code', {}, 'AGENTS.md'), ' in that folder tells it how.'),
    h('p', {},
      'Pages and slides are used interchangeably: when a chapter is read from slides, each slide is one page. ', pagesHelp()),
    h('p', { class: 'muted' },
      'Tip: letting an agent work in this folder is worth it in general. It can recount pages, add or correct ',
      'exercises, or estimate how much work each exercise is. Just ask it.'),
    h('p', { class: 'muted' },
      'After the agent has changed a course, reload this page. If it has changed the program itself, Crammer has to be ',
      'restarted: press Ctrl+C in the terminal where it runs and start ', h('code', {}, 'python server.py'), ' again. ',
      'You can also simply ask the agent to start Crammer for you; it then restarts it whenever that is needed.'),
    h('h3', {}, 'Or enter it yourself'),
    h('p', {},
      'Add the chapters with their page counts and exercises by hand. For slides, the page count is the number of slides. ',
      'You can adjust an imported course the same way.'),
    h('p', {}, h('button', { onclick: onEdit }, 'Edit course')));
}

/**
 * The editor for a course: name, colour, material, chapters and exercises.
 * `changed` is called after every edit, `done` when the user leaves the editor.
 */
export function courseEditor(course, { changed, done }) {
  const cs = cstate(course.id);
  const root = h('div', { class: 'editor' });
  const commit = () => {
    saveCourse(course);
    changed();
  };
  const filesId = `files-${course.id}`; // the files to suggest for the link of a chapter
  const hasProgress = ex => !!(cs.exercises[ex.id]?.done || cs.exercises[ex.id]?.reviews?.length);
  const text = (value, attrs, onchange) => h('input', { type: 'text', value, ...attrs, onchange: e => onchange(e.target) });

  function exerciseRow(ch, ex) {
    return h('div', { class: 'ed-ex' },
      text(ex.label, { class: 'label', title: 'Label' }, input => {
        ex.label = input.value.trim() || ex.label;
        input.value = ex.label;
        commit();
      }),
      text(ex.title || '', { class: 'title', placeholder: 'description (optional)' }, input => {
        if (input.value.trim()) ex.title = input.value.trim();
        else delete ex.title;
        commit();
      }),
      h('button', {
        class: 'link',
        title: `Remove exercise ${ex.label}`,
        onclick: () => {
          if (hasProgress(ex) && !confirm(`Remove ${ex.label}? What you recorded for it is removed too.`)) return;
          ch.exercises = ch.exercises.filter(x => x !== ex);
          delete cs.exercises[ex.id];
          save();
          commit();
          draw();
        },
      }, '×'));
  }

  function chapter(ch) {
    const count = h('input', { type: 'number', class: 'count', min: 1, max: 99, value: 1, title: 'How many to add' });
    const add = () => {
      const n = Math.max(1, Math.min(99, parseInt(count.value, 10) || 1));
      for (let i = 0; i < n; i++) ch.exercises.push({ id: newId(course, 'e'), label: nextLabel(course, ch) });
      commit();
      draw();
    };
    const remove = () => {
      const touched = ch.exercises.some(hasProgress) || (cs.reading[ch.id] || []).length > 0;
      const n = ch.exercises.length;
      const what = n ? ` with its ${n === 1 ? 'exercise' : `${n} exercises`}` : '';
      if ((ch.exercises.length || ch.pages) &&
          !confirm(`Remove “${ch.title.trim()}”${what}?${touched ? ' What you recorded for it is removed too.' : ''}`)) return;
      course.chapters = course.chapters.filter(x => x !== ch);
      for (const ex of ch.exercises) delete cs.exercises[ex.id];
      delete cs.reading[ch.id];
      save();
      commit();
      draw();
    };
    return h('section', { class: 'chapter', 'data-chapter': ch.id },
      h('header', {},
        text(ch.title, { class: 'title', placeholder: 'Chapter title' }, input => {
          ch.title = input.value.trim() || ch.title;
          input.value = ch.title;
          commit();
        }),
        h('label', {},
          h('input', {
            type: 'number', class: 'pages', min: 0, value: ch.pages, title: 'Pages to read',
            onchange: e => {
              ch.pages = Math.max(0, Math.round(+e.target.value) || 0);
              e.target.value = ch.pages;
              commit();
            },
          }), ' pages'),
        h('button', { class: 'link', onclick: remove }, 'remove chapter')),
      h('label', { class: 'ed-link' }, h('span', { class: 'muted' }, 'Link'),
        text(ch.link || '', { class: 'link', list: filesId, placeholder: 'file in the material folder, or a web address (optional)' }, input => {
          if (input.value.trim()) ch.link = input.value.trim();
          else delete ch.link;
          commit();
        })),
      ch.exercises.map(ex => exerciseRow(ch, ex)),
      h('p', { class: 'ed-add' },
        h('button', { onclick: add }, 'Add'), count,
        h('span', { class: 'muted' }, ch.exercises.length ? 'more exercises, numbered on from the last one' : 'exercises')));
  }

  function addChapter() {
    const ch = { id: newId(course, 'c'), title: `${course.chapters.length + 1}. `, pages: 0, exercises: [] };
    course.chapters.push(ch);
    commit();
    draw();
    const title = root.querySelector(`[data-chapter="${ch.id}"] input.title`);
    title.focus();
    title.setSelectionRange(title.value.length, title.value.length);
  }

  function draw() {
    const short = text(course.short, { class: 'short', maxLength: 4, title: 'Used in the calendar' }, input => {
      course.short = input.value.trim() || shortFor(course.name);
      input.value = course.short;
      commit();
    });
    root.replaceChildren(
      h('p', { class: 'fields' },
        h('label', {}, 'Name ', text(course.name, { class: 'name' }, input => {
          const name = input.value.trim() || course.name;
          if (course.short === shortFor(course.name)) short.value = course.short = shortFor(name);
          course.name = input.value = name;
          commit();
        })),
        h('label', {}, 'Short ', short),
        h('label', {}, 'Colour ', h('input', {
          type: 'color', value: course.color,
          onchange: e => { course.color = e.target.value; commit(); },
        }))),
      h('h3', {}, 'Course material'),
      materialBox(course),
      h('p', { class: 'muted' },
        'An agent working in ', h('code', {}, store.root), ' can turn the material into chapters and exercises for you. ',
        'Reload this page after it has changed the course.'),
      h('h3', {}, 'Chapters and exercises'),
      h('p', { class: 'muted' },
        'Give each chapter the number of pages there are to read. Pages and slides are used interchangeably: ',
        'for slides, that is the number of slides. ', pagesHelp()),
      h('p', { class: 'muted' },
        'A chapter can link to its material: a file in the material folder, such as ', h('code', {}, 'notes/week1.pdf#page=12'),
        ' to open a PDF at page 12, or a web address. Its name on the course page then opens it. ',
        'This is easiest left to the agent that imports the course.'),
      h('datalist', { id: filesId }, (course.meta.files || []).map(f => h('option', { value: f }))),
      ...course.chapters.map(chapter),
      h('p', { class: 'ed-foot' },
        h('button', { onclick: addChapter }, 'Add chapter'),
        h('button', { onclick: done }, 'Done editing'),
        h('button', {
          class: 'push danger',
          onclick: () => deleteCourse(course).then(gone => { if (gone) location.hash = '#/'; }),
        }, 'Delete course')));
  }

  draw();
  return root;
}
