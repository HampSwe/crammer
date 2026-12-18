# crammer
A tool which helps you structure your exam preparation

Per course you have a number of pages to read and exercises to solve, per
chapter. Crammer spreads what is left over the days you have set aside before
the exam and shows what that means for today.

## Running it

    python server.py

This needs Python 3.9 or newer and nothing else. It opens
http://localhost:8377 in your browser. Everything you enter is written
to the `data/` folder next to `server.py` right away, so you can close the
browser or stop the server (Ctrl+C) whenever you like.

## Using it

The first time you open it, a page explains how Crammer works; *About* in the
top right corner brings it back. The moon next to it switches between a
light and a dark page.

**Dashboard.** It has three parts. *Courses* lists your courses with their
next exam, the study days left before it and how far you are. *Add course*
below it, or the + in the bar at the top, asks for a name and a colour and
creates the course. Click the coloured dot of a course to change its colour.
On the first run there is an example course to try things out with.

*To do today* shows for each course how many pages and exercises are due
today, and which ones. Page numbers there are counted within the chapter
(page 1 is the first page of the chapter that counts).

The *calendar* shows six weeks, starting with the current one; the arrows
move it a week earlier or later. Click a day to add an exam or to block the
day (holiday, mock exam prep, anything else); a block can cover a range of
days. No coursework is planned on blocked days. Coming days show the planned
amount per course, past days what you actually did.

**Archive and delete.** *Archive* on the page of a course takes it off the
dashboard and out of the plan but keeps everything; *Archive* in the top right
corner lists the archived courses, where you can restore them. To delete a
course for good, use *Delete course* at the bottom of *edit course* (its
folder is moved to `data/trash/`, so nothing is lost by accident).

**A course.** Pick the days you will work on the course in the small calendar
on the right (or use *every day* / *weekdays*). The remaining pages and
exercises are divided over those days, up to the day before the exam.

- Reading: type how many pages of a chapter you have read.
- Exercises: tick one, then say how it went (easy, medium, hard, not solved).
  Click the name of an exercise to rename it.
  It is dated today; change the date if you are recording it afterwards, and
  fill in the minutes you spent if you want time estimates.
- Reviews: *review* on a solved exercise records a review, with its date and
  how it felt. An exercise can be reviewed several times.
- Material: when a chapter has a link, its name opens the material of that
  chapter in a new tab. You set the link in *Edit course*, or the agent that
  imports the course does.

What you do today counts towards today's share, so the target does not move
while you work. Whatever is left over is spread over the remaining days
again tomorrow.

**Effort estimates** are off by default, per course. A course file can carry an
estimate for each exercise: difficulty and amount of computation, each 1–10
relative to the other exercises of that course. Switching *Use effort
estimates* on shows them and balances the days by expected time rather than
by number of exercises. The expected time is learnt from the minutes you
record. With the setting off, nothing about the estimates is shown or used.

## Courses

Adding a course on the dashboard creates the folder `data/courses/<id>/` with

- `course.json`: the chapters with their page counts and exercises
- `material/`: your course material, such as lecture notes and exercise sheets

A new course is empty. There are two ways to fill it, and they can be combined:

**Let an agent do it.** Download the material from your course page (on Moodle,
*Download course content* in the course menu gives you one .zip) and upload it
on the course page, or copy it into `material/` yourself. Then open this
project folder in a coding agent such as Claude Code and ask it to import the
course. `AGENTS.md` tells it how: which pages count, how to keep your progress
when a course is imported again, and so on. An agent in this folder is useful
afterwards too, for recounting pages or adding exercises.

After the agent has changed a course, reload the page. If it has changed the
program itself, Crammer has to be restarted: press Ctrl+C in the terminal
where it runs and start `python server.py` again. The page tells you when
that is needed. You can also ask the agent to start Crammer for you; it then
restarts it whenever needed.

**Do it by hand.** *Edit course* on the course page lets you add, rename and
remove chapters and exercises and set the page counts. This works on an
imported course as well.

`course.json` looks like this:

```json
{
  "name": "Linear Algebra",
  "short": "LA",
  "color": "#ff0000",
  "chapters": [
    {
      "id": "ch1",
      "title": "1. Vectors",
      "pages": 22,
      "link": "lecture-notes.pdf#page=5",
      "exercises": [
        { "id": "ch1-1", "label": "1.1", "title": "optional description",
          "estimate": { "difficulty": 3, "computation": 5 } }
      ]
    }
  ]
}
```

`short`, `color`, `link` on a chapter, and `title` and `estimate` on an
exercise are optional. A `link` is a file in `material/` (with `#page=` to
open a PDF at a page) or a web address. PDFs, images and text files open in
the browser; other files are downloaded. The
folder name is the id of the course. Progress is stored under the `id`s of
chapters and exercises, so keep those stable when you change a course.

`tools/count_pages.py` counts the pages of a PDF that have to be read, leaving
out blank pages and pages with only a few sentences (needs `pip install pypdf`).

## Data

- `data/courses/<id>/` — one folder per course: `course.json` and `material/`
- `data/state.json` — exams, blocked days, study days and your progress
- `data/backups/` — a copy of the state from each of the last 14 days you
  started the server
- `data/trash/` — removed courses, with the exams and progress they had

`data/` is listed in `.gitignore`.

## Development

    npm test    # tests for the planning logic (Node 20+, no packages)

The server is `server.py` (standard library only); the page in `web/` is plain
JavaScript modules without a build step. The planning lives in `web/plan.js`.
