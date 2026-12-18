import { h } from './dom.js';

/** The page that explains Crammer: shown on the first visit, and under "about" afterwards. */
export function renderIntro(root, onDone, firstVisit) {
  const step = (title, ...text) => h('li', {}, h('b', {}, title), ' ', text);
  root.replaceChildren(h('div', { class: 'intro' },
    h('h1', {}, firstVisit ? 'Welcome to Crammer' : 'About Crammer'),
    h('p', { class: 'lead' },
      'Before an exam you have a number of pages to read and a number of exercises to solve. ',
      'Crammer divides what is left over the days you have set aside, and tells you what to do each day.'),
    h('p', {},
      'Listing the pages and exercises of a course can be done automatically, if you open this project with a coding agent ',
      'and download all of your course content. For instance, you can get the full course content as a .zip file on Moodle.'),
    h('p', {},
      'If you want, there is also a more advanced option, where we take the difficulty of the exercises into consideration, ',
      'so that the work itself is evenly spread over your study days. This requires that you open your project with a coding agent: ',
      'there is an ', h('code', {}, 'AGENTS.md'), ' file explaining what to do.'),
    h('p', {},
      'When an agent has changed the program itself, Crammer has to be restarted before the change works: press Ctrl+C in the ',
      'terminal where it runs and start ', h('code', {}, 'python server.py'), ' again. Crammer tells you when that is needed. ',
      'You can also simply ask the agent to start Crammer for you; it then keeps track of this itself.'),
    h('h2', {}, 'How it works'),
    h('ol', {},
      step('Add your courses.', 'Each one gets a name and a colour.'),
      step('Fill them in.', 'For every chapter: how many pages there are to read, and which exercises there are to solve. ',
        'Hand your course material to a coding agent and let it work this out, or type it in yourself.'),
      step('Put your exams in the calendar', 'on the dashboard, and block the days you cannot study the main material: rest days, mock exam preparation, anything else.'),
      step('Pick your study days', 'for each course, on the page of the course.'),
      step('Work through the day.', 'The dashboard shows which pages and which exercises are due today. ',
        'Note how far you have read, tick an exercise when you have done it and say how it went. ',
        'Later, you can also review the exercises.')),
    h('p', {},
      'If you get less done than planned, or more, the rest is divided over the remaining days again the next morning. ',
      'Nothing you enter leaves this computer: it is stored in the ', h('code', {}, 'data'), ' folder next to the program.'),
    h('h2', {}, 'Contribution'),
    h('p', {}, 'Created by Hampus Serneke for studies at EPFL (instead of studying).'),
    h('p', {},
      'Please feel free to contribute to the ',
      h('a', { href: 'https://github.com/HampSwe/crammer', target: '_blank', rel: 'noopener' }, 'GitHub repo'), ', or give it a star!'),
    // On the first visit the page is in the way of the dashboard; under About it is left by the logo or a tab.
    firstVisit && h('p', { class: 'intro-done' }, h('button', { onclick: onDone }, 'Get started'))));
}
