# <sub><img src="web/logo.svg" width="36" alt=""></sub> Crammer

With the help of a coding agent, Crammer goes through your course material and counts the pages you have to read and the exercises you have to solve before an exam. You then enter which days you want to study for the exam, and Crammer generates a personal schedule for what you should study each day. When allocating time for the exercises in a given day, it estimates the difficulty of each exercise to create an optimal schedule. It also calculates when different material should be reviewed.

![The page of a course in Crammer: its chapters with what to read and the exercises to solve, and the plan with the study days beside them](docs/screenshot.png)

An example of a generated schedule:

<img src="docs/schedule.png" width="640" alt="A schedule for one day: blocks for reading, exercises and reviewing per course, with lunch and dinner between them, and in each block what to read and which exercises to do">

Note: the repository does not come with my own courses at EPFL, because I do not want to
share all of that data publicly. If you are a coursemate, reach out to me and
I will send you the course files, which you can then import easily under
*Import/Export*.

## Run it

    git clone https://github.com/HampSwe/crammer.git
    cd crammer
    python server.py

This needs Python 3.9 or newer and nothing else. It opens
http://localhost:8377 in your browser. Everything you enter is saved right
away in the `data/` folder next to `server.py`, so you can close the browser
or stop the server (Ctrl+C) whenever you like. On the first run there is a
Linear Algebra course to try things out with.

Crammer runs locally in the browser. The goal is that this tool should be dynamic: let your agent edit it however you like!

## Open the folder with a coding agent

Crammer works on its own, but it is at its best when you also open this
folder in a coding agent such as Claude Code or Codex:

- **It fills in your courses.** Download the material of a course (on Moodle,
  *Download course content* gives you one .zip), upload it on the page of the
  course (single files, a .zip or a whole folder) and prompt the agent with
  `add <course name>`; the page shows the exact prompt after the upload. The
  agent lists the chapters, counts the pages that really have to be read,
  lists the exercises and links each chapter to its place in the material.
- **It can estimate the exercises.** Ask for effort estimates and Crammer
  spreads the work, not just the number of exercises, evenly over your days (by default, the effort per exercise is hidden to you, to not affect your judgement)
- **It runs Crammer for you.** Ask it to start Crammer and it keeps it
  running, and restarts it when the program changes.

[AGENTS.md](AGENTS.md) tells the agent how to do all of this. You can also
type in the chapters and exercises yourself; see *Courses* below.

## How it works

1. **Add your courses.** Each one gets a name and a colour.
2. **Fill them in.** For every chapter: how many pages there are to read and
   which exercises there are to solve. Let an agent work this out from your
   course material, or type it in yourself.
3. **Put your exams in the calendar** on the dashboard, and block the days
   you cannot study the main material: rest days, mock exam preparation,
   anything else.
4. **Pick your study days** for each course, on the page of the course.
5. **Work through the day.** The dashboard shows which pages and which
   exercises are due today. Note how far you have read, tick an exercise when
   you have done it and say how it went. Later, you can also review the
   exercises. Under the pages read of a chapter, *done today* adds what you
   read today; changing the number of pages read itself is for what you read
   before, and does not count for today.

If you get less done than planned, or more, the rest is divided over the
remaining days again the next morning.

## What is in it

**Dashboard.** Four parts, from top to bottom:

- *Courses*: your courses with their next exam, the study days left before it
  and how far you are. A day that is blocked in part counts for the part that
  is free, so this can read 9.5. *Add course*, or the + in the bar at the top,
  creates a course. Drag the course tabs in the bar to reorder them (or press
  Alt with the left or right arrow key on a tab), and click the coloured dot
  of a course to change its colour.
- *To do today*: a column each for pages, exercises and reviews. Per course
  it shows how many are due today, how many of those are done, and which ones
  are still open. Page numbers are counted within the chapter. Meetings and
  deadlines of today are listed below it.
- *Schedule*: a day hour by hour, for today, tomorrow or any other day you
  pick. *Create schedule* opens a popup where you say when you read and when
  you do exercises for which course, when you review, and what else is in
  the day (lunch, dinner, a break, a meeting, or a category you add
  yourself). Drag a block, or use its arrows, to move it earlier or later; a block
  for a course has the colour of that course. It offers the outline of your
  previous day to start from, and warns when a block is for a course that
  has nothing planned on that day. It gives you a
  prompt, `schedule <date>`, for your coding agent, which then works out what
  to read, solve and review in each block and makes a PDF of it: longer
  blocks get more, and with *Take the difficulty of the assigned work into
  account* ticked a block gets fewer of the hard exercises. The schedule
  shows up here by itself, with *Download PDF*; it never says how hard an
  exercise is. What you have done since is struck out. *Notepad* below the
  schedules is a place for whatever you want to write down: drag its corner
  to make it wider or narrower, and *hide* puts it away.
- *Calendar*: five weeks, or as many as you choose, starting with the current
  one; the arrows move it by a week. Coming days show the planned amount per course, past days what
  you did. Click a day to add an exam, to block the day (all of it or a
  percentage, for a range of days if you like), or to add a meeting with a
  time or a deadline. No coursework is planned on a fully blocked day, and a
  day blocked in part gets a smaller share.
- *Statistics*: the pages you read and the exercises you solved and reviewed
  on each of the last 28 days, per course and in total.

**A course.** Pick the days you will work on it in the small calendar on the
right. The remaining pages and exercises are divided over those days, up to
the day before the exam. What you do today counts towards today's share, so
the target does not move while you work.

- Reading: type how many pages of a chapter you have read.
- Exercises: tick one, then say how it went (easy, medium, hard, not solved,
  or neutral). It is dated today; change the date if you are recording it
  afterwards, or click *no date* to leave it out of the statistics. Fill in
  the minutes you spent if you want time estimates. Click the name of an
  exercise to rename it. *mark all as neutral* under the exercises of a
  chapter ticks all that are left at once, dated today or without a date.
- Reviews: *review* on a solved exercise records a review, with its date and
  how it felt. An exercise can be reviewed several times.
- Material: when a chapter has a link, its name opens the material of that
  chapter, a PDF at the right page for instance. An exercise can have a link
  too: its number then opens the exercise sheet at its place, on the page of
  the course, under *To do today* and in the schedule of a day.

**Reviewing.** Say how many times each exercise should be reviewed before the
exam, and the reviews are spread over your study days like the rest of the
work. The number need not be whole: with 1.5, half of the exercises are
reviewed once and half of them twice. Normally the exercises reviewed least come first. *Balance by how it
went* also uses your ratings: easy exercises get one review less, hard and
unsolved ones one more, and each day mixes exercises that have waited long
with a few recent ones. An exercise comes up two days after you solved or
last reviewed it at the earliest.

**Effort estimates** are off by default. A course can carry an estimate for
each exercise: difficulty and amount of computation, each 1–10 relative to
the other exercises of the course. *Use effort estimates* balances the days
by expected time, without showing the estimates, because knowing them
beforehand can change how you approach an exercise. *Show difficulty next to
them* makes them visible as well. The expected time is learnt from the
minutes you record.

**Archive.** *Archive* on the page of a course takes it out of the plan but
keeps everything; *Archive* in the top right corner lists the archived
courses, where you can restore them. *Delete course* is at the bottom of
*Edit course*; a deleted course is moved to `data/trash/`, so nothing is lost
by accident.

**Import/Export.** *Export* saves one course or all of them as a zip file.
Tick *with the material* to put the files of the material folders in, and
*with my progress* for what you recorded: study days, exams, solved exercises
and reviews. With all courses there are three more: *with full calendar* adds
your blocked days, meetings and deadlines, *with my settings* adds what you
chose under *Settings* and for the calendar and the categories you added for
a schedule, and *with the archive* adds the
archived courses, which are left out otherwise. *Import course/courses* adds what is in such a file next to the
courses you have. Nothing is replaced: a course you already have comes in as
a second one, and calendar entries are only added where there is none yet. A
plain `course.json` works too. Use it to give a course to someone else, as a
backup or to move to another computer. Importing is only for files that were
exported from Crammer: the material of a course (lecture notes, exercise
sheets, a zip from Moodle) is uploaded on the page of that course.

An export file says which data format it has. A newer Crammer still reads the
files of an older one. When a file cannot be read by the version you have,
the page says there is a version mismatch: update Crammer, or give the file
to your coding agent and ask it to import it.

**Settings.** The cog in the top right corner opens the settings. *Round the
number of pages and exercises per day* is on by default: every day asks for a
whole number of pages, exercises and reviews. Switch it off to see the exact
share of each day to one decimal, 4.6 pages for instance. The schedule of a
day always has whole pages: a share of 4.1 pages is 4 there, and one of 4.6
is 5. *Warn when I pick a
study day after the exam* is on by default too: such a day gets no work, and
the page says so before it adds the day.

*About* in the top right corner explains Crammer again, and the moon
switches between a light and a dark page.

## Courses

Adding a course creates the folder `data/courses/<id>/` with

- `course.json`: the chapters with their page counts and exercises
- `material/`: your course material, such as lecture notes and exercise sheets

Besides letting an agent fill it, you can do it by hand: *Edit course* on the
page of a course lets you add, rename and remove chapters and exercises, set
the page counts and link a chapter or an exercise to a file. This works on an imported
course as well.

`course.json` looks like this:

```json
{
  "name": "Linear Algebra",
  "short": "LA",
  "color": "#ff0000",
  "unit": "pages",
  "chapters": [
    {
      "id": "ch1",
      "title": "1. Vectors",
      "pages": 22,
      "link": "lecture-notes.pdf#page=5",
      "links": [
        { "title": "1a Vectors", "link": "slides/01a.pdf" },
        { "title": "1b Norms", "link": "slides/01b.pdf" }
      ],
      "sheets": [
        { "title": "Sheet 1", "link": "exercises/sheet1.pdf" },
        { "title": "Solutions 1", "link": "exercises/solutions1.pdf" }
      ],
      "exercises": [
        { "id": "ch1-1", "label": "1.1", "title": "optional description",
          "link": "exercises/sheet1.pdf#page=2",
          "estimate": { "difficulty": 3, "computation": 5 } }
      ]
    }
  ]
}
```

`short`, `color` and `unit` on the course, `link`, `links` and `sheets` on a chapter,
and `title`, `link` and `estimate` on an exercise are optional. A `link` is a file in `material/` (with `#page=`
to open a PDF at a page) or a web address; the name of the chapter opens it,
and the number of an exercise opens the link of that exercise.
`links` are for a chapter that is read from several files: they are listed
under its name. `sheets` are the files with its exercises, exercise sheets
and their solutions, say: they are listed above its exercises, and can also
be added under *Edit course*. PDFs, images and text files open in
the browser; other files are downloaded. The folder name is the id of the
course. Progress is stored under the `id`s of chapters and exercises, so keep
those the same when you change a course.

`tools/count_pages.py` counts the pages of a PDF that have to be read, leaving
out blank pages and pages with only a few sentences (needs `pip install pypdf`).
Pages of lecture notes with only problems on them are left out as well unless
you want them counted; the agent asks when it meets such pages.
In slides, every single slide counts as one page, also an empty one. A course
with `"unit": "slides"` (*Read from* under *Edit course*) says slides wherever
it would say pages. The "?" next to the pages of a chapter explains what
counts.

`tools/schedule.py <date>` is what the agent runs for the prompt
`schedule <date>`: it divides the work of that day over the blocks you laid
out and prints the schedule to a PDF with Edge, Chrome or another
Chromium-based browser on your computer. In the PDF, an exercise or a
reading that is linked to the material can be clicked; the link opens the
file through Crammer, so it works while Crammer is running.

After an agent has changed a course, reload the page. If it has changed the
program itself, Crammer has to be restarted: press Ctrl+C in the terminal
where it runs and start `python server.py` again. The page tells you when
that is needed.

## Your data

Everything is in `data/`, which is listed in `.gitignore`:

- `data/courses/<id>/`: one folder per course, with `course.json` and `material/`
- `data/archive/<id>/`: the folders of archived courses
- `data/state.json`: exams, blocked days, meetings and deadlines, study days,
  the order of the courses and your progress
- `data/backups/`: a copy of `state.json` as it was when the server was first
  started on a day, for the last 14 such days. To go back to one, stop the
  server and copy that file over `data/state.json`. Courses are not part of
  these copies.
- `data/schedules/`: the schedule of a day as `<date>.json`, and `<date>.pdf`
  once your agent has made it
- `data/trash/`: removed courses, with the exams and progress they had

## Development

    npm test    # tests for the planning logic (Node 20+, no packages)

The server is `server.py`, which uses only Python's standard library. The
page in `web/` is plain JavaScript modules without a framework or a build
step. The planning lives in `web/plan.js`.

## Contribution

Created by Hampus Serneke for studies at EPFL (instead of studying).

Please feel free to contribute, or give the repo a star!
