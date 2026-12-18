// Filling a course: the instructions shown for an empty one, the material
// upload, and the editor for chapters and exercises.

import { h, select } from './dom.js';
import { deleteCourse, pagesHelp, colorField, promptBox } from './widgets.js';
import { store, cstate, save, saveCourse, createCourse, unusedColor, uploadMaterial, shortFor, unit } from './store.js';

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
  const color = colorField(unusedColor(), () => {});
  const note = h('p', { class: 'problem' });
  const create = h('button', {
    onclick: async () => {
      if (!name.value.trim()) return name.focus();
      create.disabled = true;
      try {
        const id = await createCourse(name.value.trim(), color.input.value);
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
    h('p', { class: 'fields' }, h('label', {}, 'Name ', name), color.field),
    h('p', { class: 'muted' }, 'Creating the course makes a folder for it, where its material goes. You add the chapters and exercises after that.'),
    h('p', { class: 'ed-foot' }, create, h('a', { href: '#/', class: 'muted' }, 'cancel')),
    note));
  name.focus();
}

/** What to type to the agent so that it turns the material into the course. */
const agentPrompt = course => `${course.chapters.length ? 'update' : 'add'} ${course.name}`;

/** After an upload: what to do with the agent now. */
function agentDialog(course, uploaded) {
  const dialog = h('dialog', {});
  dialog.append(h('div', { class: 'dialog-body' },
    h('h2', {}, uploaded),
    h('p', {}, 'Now let a coding agent turn the material into chapters and exercises:'),
    h('ol', {},
      h('li', {}, 'Open the project folder ', h('code', {}, store.root), ' in a coding agent such as Claude Code or Codex.'),
      h('li', {}, 'Enter this prompt:', promptBox(agentPrompt(course))),
      h('li', {}, 'When the agent is done, reload this page.')),
    h('p', { class: 'muted' }, 'Or skip the agent and enter the chapters yourself under Edit course.'),
    h('p', { class: 'dialog-foot' }, h('button', { onclick: () => dialog.close() }, 'OK'))));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

/** Where the course material is, with buttons to upload more of it: files, or a whole folder. */
export function materialBox(course) {
  const box = h('div', { class: 'material' });
  const draw = (note, isProblem, busy) => {
    // A file dialog picks either files or a folder, never both: hence two buttons.
    const picker = folder => {
      const input = h('input', {
        type: 'file',
        multiple: true,
        webkitdirectory: folder,
        hidden: true,
        onchange: async () => {
          if (!input.files.length) return;
          try {
            const { stored, skipped } = await uploadMaterial(course, input.files, text => draw(text, false, true));
            const left = skipped ? ` ${skipped} hidden ${skipped === 1 ? 'file was' : 'files were'} left out.` : '';
            draw(stored ? `Uploaded${stored > 1 ? ` ${stored} files` : ''}.${left}` : `Nothing to upload.${left}`);
            if (stored) agentDialog(course, `Uploaded ${stored === 1 ? '1 file' : `${stored} files`}`);
          } catch (e) {
            draw(e.message, true);
          }
        },
      });
      return input;
    };
    const files = picker(false), folder = picker(true);
    const n = course.meta.material;
    box.replaceChildren(...[
      h('p', {},
        n ? `${n} ${n === 1 ? 'file is' : 'files are'} in ` : 'Put the files in ',
        h('code', {}, course.meta.materialFolder),
        n ? '. Add more there, or upload them here.' : ', or upload them here.'),
      // On a line of its own: the folder is a long path, and after it the button would
      // land wherever the line happens to break.
      h('p', { class: 'upload' },
        h('button', { class: 'main', disabled: busy, onclick: () => files.click() }, 'Upload .zip-file or other files'), // the one filled button
        h('button', { disabled: busy, title: 'A whole folder, with the folders inside it', onclick: () => folder.click() }, 'Upload folder'),
        files, folder),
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
      'Download what your course page offers. For instance, on Moodle, ', h('em', {}, 'Download course content'),
      ' in the course menu gives you everything as one .zip file. Zip files are unpacked for you.'),
    materialBox(course),
    h('p', {},
      'Then open the project folder ', h('code', {}, store.root),
      ' in a coding agent such as Claude Code or Codex and prompt it to'),
    promptBox(agentPrompt(course)),
    h('p', {},
      'It goes through the material, lists the chapters with their exercises, and counts the pages you have to read, ',
      'leaving out blank and nearly empty ones. The file ', h('code', {}, 'AGENTS.md'), ' in that folder tells it how.'),
    h('p', {},
      'When a course is read from slides, each slide is one page, and the course can say slides instead of pages. ', pagesHelp()),
    h('p', { class: 'muted' },
      'Tip: letting an agent work in this folder is worth it in general. It can recount pages, add or correct ',
      'exercises, or estimate how much work each exercise is. Just ask it.'),
    h('p', { class: 'muted' },
      'After the agent has changed a course, reload this page. If it has changed the program itself, Crammer has to be ',
      'restarted: press Ctrl+C in the terminal where it runs and start ', h('code', {}, 'python server.py'), ' again. ',
      'You can also simply ask the agent to start Crammer for you; it then restarts it whenever that is needed.'),
    h('h3', {}, 'Or enter it yourself'),
    h('p', {},
      'Add the chapters with their page counts and exercises by hand. For slides, count the slides and choose slides at the top. ',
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
      text(ex.link || '', { class: 'link', list: filesId, placeholder: 'link (optional)', title: 'Where the exercise is: a file in the material folder, with #page=3 for a page of a PDF, or a web address' }, input => {
        if (input.value.trim()) ex.link = input.value.trim();
        else delete ex.link;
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

  /** A file with exercises of a chapter: its name and where it is. */
  function sheetRow(ch, sheet) {
    return h('div', { class: 'ed-link ed-sheet' },
      h('span', { class: 'muted' }, 'Sheet'),
      text(sheet.title || '', { class: 'title', placeholder: 'name', title: 'Name of the exercise sheet' }, input => {
        if (input.value.trim()) sheet.title = input.value.trim();
        else delete sheet.title;
        commit();
      }),
      text(sheet.link, { class: 'link', list: filesId, placeholder: 'file in the material folder, or a web address' }, input => {
        sheet.link = input.value.trim();
        commit();
      }),
      h('button', {
        class: 'link',
        title: 'Remove this exercise sheet',
        onclick: () => {
          ch.sheets = ch.sheets.filter(x => x !== sheet);
          if (!ch.sheets.length) delete ch.sheets;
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
    const sheets = (Array.isArray(ch.sheets) ? ch.sheets : []).filter(s => s && typeof s.link === 'string');
    const addSheet = () => {
      ch.sheets = [...sheets, { title: `Sheet ${sheets.length + 1}`, link: '' }];
      commit();
      draw();
      [...root.querySelectorAll(`[data-chapter="${ch.id}"] .ed-sheet input.link`)].at(-1).focus();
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
            type: 'number', class: 'pages', min: 0, value: ch.pages, title: `${unit(course) === 'slides' ? 'Slides' : 'Pages'} to read`,
            onchange: e => {
              ch.pages = Math.max(0, Math.round(+e.target.value) || 0);
              e.target.value = ch.pages;
              commit();
            },
          }), ` ${unit(course)}`),
        h('button', { class: 'link', onclick: remove }, 'remove chapter')),
      h('label', { class: 'ed-link' }, h('span', { class: 'muted' }, 'Link'),
        text(ch.link || '', { class: 'link', list: filesId, placeholder: 'file in the material folder, or a web address (optional)' }, input => {
          if (input.value.trim()) ch.link = input.value.trim();
          else delete ch.link;
          commit();
        })),
      sheets.map(sheet => sheetRow(ch, sheet)),
      ch.exercises.map(ex => exerciseRow(ch, ex)),
      h('p', { class: 'ed-add' },
        h('button', { onclick: add }, 'Add'), count,
        h('span', { class: 'muted' }, ch.exercises.length ? 'more exercises, numbered on from the last one' : 'exercises'),
        h('button', { class: 'link push', title: 'Link a file with exercises of this chapter. It is listed above them on the course page.', onclick: addSheet },
          'link an exercise sheet')));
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
    const color = colorField(course.color, picked => { course.color = picked; commit(); });
    root.replaceChildren(
      h('p', { class: 'fields' },
        h('label', {}, 'Name ', text(course.name, { class: 'name' }, input => {
          const name = input.value.trim() || course.name;
          if (course.short === shortFor(course.name)) short.value = course.short = shortFor(name);
          course.name = input.value = name;
          commit();
        })),
        h('label', {}, 'Short ', short),
        color.field,
        h('label', { title: 'What the reading of this course is counted in. It only changes the word.' }, 'Read from ',
          select([['pages', 'pages'], ['slides', 'slides']], unit(course), v => {
            if (v === 'slides') course.unit = 'slides';
            else delete course.unit;
            commit();
            draw();
          }))),
      h('h3', {}, 'Course material'),
      materialBox(course),
      h('p', { class: 'muted' },
        'An agent working in ', h('code', {}, store.root), ' can turn the material into chapters and exercises for you. ',
        'Reload this page after it has changed the course.'),
      h('h3', {}, 'Chapters and exercises'),
      h('p', { class: 'muted' },
        unit(course) === 'slides'
          ? 'Give each chapter the number of slides there are to read. '
          : 'Give each chapter the number of pages there are to read. For a course read from slides, choose slides above. ',
        pagesHelp()),
      h('p', { class: 'muted' },
        'A chapter can link to its material: a file in the material folder, such as ', h('code', {}, 'notes/week1.pdf#page=12'),
        ' to open a PDF at page 12, or a web address. Its name on the course page then opens it. ',
        'Exercise sheets can be linked in the same way: they are listed above the exercises of the chapter. ',
        'An exercise can have a link of its own: its label then opens it. ',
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
