"""
Fill in the schedule of a day and make its PDF.

    python tools/schedule.py 2026-12-19            # divide the work, write the PDF
    python tools/schedule.py 2026-12-19 --check    # only say which exercises have no effort estimate

The student lays a day out on the dashboard: blocks of time for reading and
for the exercises of a course, for reviewing, for lunch and so on. The page
stores that in
data/schedules/<date>.json, together with the work the plan asks for on that
day ("work"). This tool divides that work over the blocks and writes the
result back into the file, where the page shows it:

- the reading of a course goes to its "read" blocks, its exercises to its
  "exercise" blocks, the reviews to the review blocks (of that course, or of
  all courses); a "study" block, which older schedules have, takes both the
  reading and the exercises;
- every block gets its share by its length; a block of two hours gets twice
  the work of a block of one;
- with "difficulty" on, an exercise counts for its effort estimate in the
  course file (difficulty + computation) and not for one, so that a block
  with hard exercises gets fewer of them. The estimates themselves are never
  written into the schedule.

It then prints the schedule to data/schedules/<date>.pdf with a Chromium-based
browser (Edge, Chrome, Chromium, Brave) if it finds one; set CRAMMER_BROWSER
to the path of one to choose. Without such a browser the schedule is still
made, and the student can print it from the page.

In the PDF, an exercise or a reading that knows its place in the material is a
link to it. A file in material/ is opened through the server (at "base" of the
schedule, the address the page used; http://localhost:8377 without it), so
such a link works while Crammer is running.

Only the standard library is used.
"""

import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import date, datetime
from pathlib import Path
from urllib.parse import quote

DATA = Path(__file__).resolve().parent.parent / "data"
KINDS = {"read": "Read", "exercise": "Exercise", "study": "Study", "review": "Review", "lunch": "Lunch", "dinner": "Dinner", "break": "Break",
         "meeting": "Meeting", "other": ""}
NOTHING = {"read": "Nothing to read for this course on this day.", "exercise": "No exercises for this course on this day.",
           "study": "Nothing is planned for this course on this day.", "review": "Nothing to review."}
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]


def minutes(block):
    """The length of a block in minutes."""
    clock = lambda text: int(text[:2]) * 60 + int(text[3:5])
    return max(0, clock(block["end"]) - clock(block["start"]))


def share_out(weights, rooms):
    """
    Divide items that cannot be cut over blocks, in order: [[index, ...] per block].
    A block gets the items whose middle falls within its share of the total weight.
    """
    out, total, room, used, nxt, room_used = [[] for _ in rooms], sum(weights), sum(rooms), 0, 0, 0
    for i, r in enumerate(rooms):
        room_used += r
        limit = total * room_used / room + 1e-9 if room else 0
        while nxt < len(weights) and (i == len(rooms) - 1 or used + weights[nxt] / 2 <= limit):
            used += weights[nxt]
            out[i].append(nxt)
            nxt += 1
    return out


def share_pages(reading, rooms):
    """Divide page ranges over blocks, cutting a range where a block ends: [[range, ...] per block]."""
    out, pages, room = [[] for _ in rooms], sum(r["to"] - r["from"] + 1 for r in reading), sum(rooms)
    ranges, at, room_used, cut = [dict(r) for r in reading], 0, 0, 0
    for i, r in enumerate(rooms):
        room_used += r
        end = pages if i == len(rooms) - 1 else round(pages * room_used / room) if room else 0
        take = end - cut
        cut = end
        while take > 0 and at < len(ranges):
            cur = ranges[at]
            n = min(take, cur["to"] - cur["from"] + 1)
            out[i].append({**cur, "to": cur["from"] + n - 1})
            cur["from"] += n
            take -= n
            if cur["from"] > cur["to"]:
                at += 1
    return out


def named(data, cid):
    """The name and the colour of a course, for a block of a course that has no work on the day: {} when it cannot be read."""
    courses = (data / "courses").resolve()
    folder = (courses / cid).resolve()
    if folder.parent != courses:  # the id is a folder name, nothing else
        return {}
    try:
        course = json.loads((folder / "course.json").read_text(encoding="utf-8-sig"))
        return {key: course[key] for key in ("name", "color") if isinstance(course.get(key), str)}
    except (OSError, ValueError, AttributeError, KeyError, TypeError):
        return {}


def estimates(data, cid):
    """The effort of the exercises of a course that have an estimate: {exercise id: difficulty + computation}."""
    courses = (data / "courses").resolve()
    folder = (courses / cid).resolve()
    if folder.parent != courses:  # the id is a folder name, nothing else
        return {}
    try:
        course = json.loads((folder / "course.json").read_text(encoding="utf-8-sig"))
        out = {}
        for ch in course.get("chapters", []):
            for ex in ch.get("exercises", []):
                e = ex.get("estimate")
                if isinstance(e, dict) and all(isinstance(e.get(k), (int, float)) for k in ("difficulty", "computation")):
                    out[ex["id"]] = max(1, e["difficulty"] + e["computation"])
        return out
    except (OSError, ValueError, AttributeError, KeyError, TypeError):
        return {}


def weights(exercises, known, use):
    """What each exercise counts for: its estimate, the average of the others without one, or 1 for all."""
    if not use:
        return [1] * len(exercises)
    have = [known[e["id"]] for e in exercises if e["id"] in known]
    mean = sum(have) / len(have) if have else 1
    return [known.get(e["id"], mean) for e in exercises]


def fill(schedule, data):
    """Divide the work of the schedule over its blocks. Returns the exercises that had no estimate."""
    blocks, work = schedule["blocks"], schedule.get("work") or {}
    use = schedule.get("difficulty") is not False
    for block in blocks:
        block["items"] = []
    left, missing = [], []
    for cid, w in work.items():
        known = estimates(data, cid) if use else {}
        missing += [(w.get("name", cid), e) for e in [*w.get("exercises", []), *w.get("reviews", [])] if use and e["id"] not in known]
        item = lambda kind, e: {"type": kind, "courseId": cid, "id": e["id"], "label": e["label"], "title": e.get("title", ""),
                                "link": e.get("link", "")}
        rest = {}

        of_course = lambda *kinds: [b for b in blocks if b["kind"] in kinds and b.get("courseId") == cid and minutes(b) > 0]
        reading, exercises = w.get("reading", []), w.get("exercises", [])
        read = of_course("read", "study")
        if read:
            for block, pages in zip(read, share_pages(reading, [minutes(b) for b in read])):
                block["items"] += [{"type": "read", "courseId": cid, "chapterId": r.get("chapterId", ""), "chapter": r.get("chapter", ""),
                                    "from": r["from"], "to": r["to"], "link": r.get("link", "")}
                                   for r in pages]
        elif reading:
            rest["reading"] = reading
        solve = of_course("exercise", "study")
        if solve:
            for block, picked in zip(solve, share_out(weights(exercises, known, use), [minutes(b) for b in solve])):
                block["items"] += [item("exercise", exercises[i]) for i in picked]
        elif exercises:
            rest["exercises"] = exercises

        reviews = w.get("reviews", [])
        review = [b for b in blocks if b["kind"] == "review" and b.get("courseId", "") in ("", cid) and minutes(b) > 0]
        if review:
            for block, picked in zip(review, share_out(weights(reviews, known, use), [minutes(b) for b in review])):
                block["items"] += [item("review", reviews[i]) for i in picked]
        elif reviews:
            rest["reviews"] = reviews
        if rest:
            left.append({"courseId": cid, **rest})
    schedule["left"] = left
    schedule["made"] = datetime.now().isoformat(timespec="seconds")
    return missing


# ---- the page to print ----

def material_href(base, cid, link):
    """The address of a link of a course, as the page makes it: a web address as it is, a file in material/ through the server."""
    link = link.strip() if isinstance(link, str) else ""
    if not link:
        return None
    if re.match(r"https?://", link, re.I):
        return link
    path, _, fragment = link.replace("\\", "/").partition("#")
    file = "/".join(quote(part, safe="") for part in path.split("/") if part)
    return f"{base}/material/{quote(str(cid), safe='')}/{file}" + (f"#{fragment}" if fragment else "")


def long_date(day):
    d = date.fromisoformat(day)
    return f"{WEEKDAYS[d.weekday()]} {d.day} {MONTHS[d.month - 1]} {d.year}"


def pages_text(r, unit):
    one = r["from"] == r["to"]
    word = ("slide" if one else "slides") if unit == "slides" else "p."
    chapter = r.get("chapter", "").strip()
    # after a range, how many pages or slides it is: "slides 21–44 (24)"
    pages = str(r["from"]) if one else "{}–{} ({})".format(r["from"], r["to"], r["to"] - r["from"] + 1)
    return f'{chapter}{", " if chapter else ""}{word} {pages}'


def render(schedule, known=None):
    """The schedule as a page of its own, to be printed. Everything that comes from the file is escaped."""
    esc = html.escape
    work = schedule.get("work") or {}
    # A course without work on this day is not in `work`: `known` has its name and colour.
    about = lambda cid: work.get(cid) or (known or {}).get(cid) or {}
    name = lambda cid: about(cid).get("name", cid)

    def color(cid):
        given = str(about(cid).get("color", ""))
        return given if re.fullmatch(r"#[0-9a-fA-F]{6}", given) else "#888888"

    course = lambda cid: f'<span class="dot" style="background:{color(cid)}"></span>{esc(name(cid))}'
    box = '<span class="box"></span>'
    base = str(schedule.get("base", ""))
    if not re.fullmatch(r"http://(localhost|127\.0\.0\.1)(:\d{1,5})?", base):
        base = "http://localhost:8377"

    def opens(it, content):
        """The line as a link to its place in the material, when the schedule knows it."""
        href = material_href(base, it.get("courseId", ""), it.get("link"))
        return f'<a href="{esc(href)}">{content}</a>' if href else content

    def line(it, bare=False):  # in a block that is for reading, a line does not say "Read" once more
        if it["type"] == "read":
            pages = f'<span>{esc(pages_text(it, work.get(it["courseId"], {}).get("unit")))}</span>'
            return f'<li>{box}{"" if bare else "Read "}{opens(it, pages)}</li>'
        title = f' {esc(it["title"])}' if it.get("title") else ""
        name = f'<b>{esc(it["label"])}</b>{title}'
        return f'<li>{box}{opens(it, name)}</li>'

    def items(block):
        got = block.get("items") or []
        if not got:
            return f'<div class="none">{NOTHING.get(block["kind"], "")}</div>'
        if block.get("courseId"):
            return f'<ul>{"".join(line(it, block["kind"] == "read") for it in got)}</ul>'
        out = []  # a review block for all courses: by course
        for cid in dict.fromkeys(it["courseId"] for it in got):
            out.append(f'<div class="sub">{course(cid)}</div><ul>{"".join(line(it) for it in got if it["courseId"] == cid)}</ul>')
        return "".join(out)

    rows = []
    for block in schedule["blocks"]:
        kind = block["kind"]
        if kind == "study":
            what = f'<div class="what">{course(block["courseId"])}</div>{items(block)}'
        elif kind in ("read", "exercise", "review"):
            of = f' <span class="of">{course(block["courseId"])}</span>' if block.get("courseId") else ""
            what = f'<div class="what">{KINDS[kind]}{of}</div>{items(block)}'
        else:
            title = esc(block.get("title", ""))
            own = block.get("label") if kind == "other" else ""  # a category of the student's own
            label = esc(own) if isinstance(own, str) and own else KINDS.get(kind, "")
            what = f'<div class="what plain">{label}{" · " if label and title else ""}{title or ("" if label else "Other")}</div>'
        rows.append(f'<tr><td class="time">{esc(block["start"])}–{esc(block["end"])}</td><td>{what}</td></tr>')

    left = []
    for rest in schedule.get("left") or []:
        cid = rest["courseId"]
        unit = work.get(cid, {}).get("unit")
        lines = [line({"type": "read", "courseId": cid, **r}) for r in rest.get("reading", [])]
        lines += [line({"type": "exercise", "courseId": cid, **e}) for e in rest.get("exercises", [])]
        lines += [line({"type": "review", "courseId": cid, **e, "title": (e.get("title") or "") + " (review)"}) for e in rest.get("reviews", [])]
        left.append(f'<div class="sub">{course(cid)}</div><ul>{"".join(lines)}</ul>')
    left_html = f'<div class="left"><h2>Planned for this day, but without a block</h2>{"".join(left)}</div>' if left else ""

    # First of all, how much the day asks for: per course what to read, and how many exercises and reviews.
    totals = []
    for cid, w in work.items():
        pages = sum(r["to"] - r["from"] + 1 for r in w.get("reading", []))
        amounts = [pages, len(w.get("exercises", [])), len(w.get("reviews", []))]
        if not any(amounts):
            continue
        unit = "slide" if w.get("unit") == "slides" else "page"
        texts = ["{} {}{}".format(pages, unit, "" if pages == 1 else "s"), str(amounts[1]), str(amounts[2])]
        cells = "".join(f"<td>{text}</td>" if n else '<td class="no">–</td>' for n, text in zip(amounts, texts))
        totals.append(f"<tr><td>{course(cid)}</td>{cells}</tr>")
    overview = ('<h2>Overview</h2><table class="overview"><tr><th>Course</th><th>Read</th><th>Exercises</th><th>Reviews</th></tr>'
                + "".join(totals) + "</table><h2>Timetable</h2>") if totals else ""

    day = schedule["date"]
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Schedule {esc(day)}</title>
<style>
@page {{ size: A4; margin: 18mm 17mm; }}
* {{ box-sizing: border-box; }}
body {{ margin: 0; font: 10.5pt/1.45 system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color: #111; }}
h1 {{ margin: 0; font-size: 17pt; letter-spacing: -0.01em; }}
.head {{ display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6mm; }}
.date {{ color: #555; }}
h2 {{ margin: 8mm 0 1mm; font-size: 10.5pt; break-after: avoid; }}
.head + h2 {{ margin-top: 0; }}
table.overview th {{ padding: 1mm 0 1.6mm; text-align: left; font-size: 9pt; font-weight: 400; color: #555; }}
table.overview td {{ padding: 1.8mm 0; width: 19%; }}
table.overview td:first-child {{ width: 43%; }}
table.overview .no {{ color: #999; }}
.left {{ break-inside: avoid; }}
table {{ width: 100%; border-collapse: collapse; border-bottom: 0.2mm solid #bbb; }}
td {{ padding: 2.6mm 0; border-top: 0.2mm solid #bbb; vertical-align: top; }}
td.time {{ width: 31mm; white-space: nowrap; font-variant-numeric: tabular-nums; color: #333; }}
.what {{ font-weight: 600; }}
.what.plain, .of {{ font-weight: 400; }}
.what.plain {{ color: #555; }}
.sub {{ margin-top: 1.6mm; }}
.dot {{ display: inline-block; width: 2.4mm; height: 2.4mm; margin-right: 2mm; border-radius: 50%; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
ul {{ list-style: none; margin: 1.2mm 0 0; padding: 0; }}
li {{ margin: 0.9mm 0; padding-left: 5.6mm; text-indent: -5.6mm; break-inside: avoid; }}
li b {{ margin-right: 1mm; }}
li span {{ color: #111; }}
a {{ color: inherit; text-decoration: none; }}
.box {{ display: inline-block; width: 3.1mm; height: 3.1mm; margin-right: 2.5mm; border: 0.25mm solid #555; border-radius: 0.4mm; vertical-align: -0.4mm; text-indent: 0; }}
.none {{ margin-top: 1mm; color: #777; }}
</style></head><body>
<div class="head"><h1>Schedule</h1><div class="date">{esc(long_date(day))}</div></div>
{overview}
<table>{"".join(rows)}</table>
{left_html}
</body></html>
"""


def find_browser():
    """A Chromium-based browser that can print a page to a PDF without a window, or None."""
    given = os.environ.get("CRAMMER_BROWSER")
    if given:
        return given if Path(given).is_file() else shutil.which(given)
    if sys.platform == "win32":
        roots = [os.environ.get(k) for k in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA")]
        tails = ["Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe",
                 "Chromium/Application/chrome.exe", "BraveSoftware/Brave-Browser/Application/brave.exe"]
        found = [Path(root) / tail for tail in tails for root in roots if root]
    elif sys.platform == "darwin":
        apps = ["Google Chrome", "Microsoft Edge", "Chromium", "Brave Browser"]
        found = [Path(base) / f"{app}.app/Contents/MacOS/{app}" for app in apps for base in ("/Applications", Path.home() / "Applications")]
    else:
        names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"]
        found = [Path(p) for p in map(shutil.which, names) if p]
    return next((str(p) for p in found if p.is_file()), None)


def print_pdf(page, target):
    """Print the page (HTML text) to `target`. Returns None when it worked, else why it did not."""
    browser = find_browser()
    if not browser:
        return "no Chromium-based browser (Edge, Chrome, Chromium, Brave) was found"
    work = Path(tempfile.mkdtemp(prefix="crammer-schedule-"))
    try:
        source, out = work / "schedule.html", work / "schedule.pdf"
        source.write_text(page, encoding="utf-8")
        # A profile of its own: with the student's, a browser that is already open would take the page over.
        command = [browser, "--headless", "--disable-gpu", "--no-first-run", "--disable-extensions",
                   "--no-pdf-header-footer", "--print-to-pdf-no-header", f"--user-data-dir={work / 'profile'}",
                   f"--print-to-pdf={out}", source.as_uri()]
        try:
            subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90, check=False)
        except (OSError, subprocess.TimeoutExpired) as e:
            return f"{Path(browser).name} could not be run: {e}"
        if not out.is_file() or out.read_bytes()[:5] != b"%PDF-":
            return f"{Path(browser).name} did not write a PDF"
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(out, target.with_suffix(".pdf.tmp"))
        os.replace(target.with_suffix(".pdf.tmp"), target)
        return None
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser(description="Fill in the schedule of a day and make its PDF.")
    parser.add_argument("date", help="the day, as 2026-12-19")
    parser.add_argument("--data", type=Path, default=DATA, help="the data folder (default: data/ next to tools/)")
    parser.add_argument("--check", action="store_true", help="only list the exercises without an effort estimate")
    parser.add_argument("--no-pdf", action="store_true", help="do not make the PDF")
    args = parser.parse_args()
    for stream in (sys.stdout, sys.stderr):  # titles may hold characters the console's own encoding lacks
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", args.date):
        sys.exit("The day has to be given as a date, like 2026-12-19.")
    target = args.data / "schedules" / f"{args.date}.json"
    try:
        schedule = json.loads(target.read_text(encoding="utf-8-sig"))
        if not isinstance(schedule, dict) or not isinstance(schedule.get("blocks"), list):
            raise ValueError("it is not a schedule")
    except OSError:
        sys.exit(f"There is no schedule for {args.date}: {target} does not exist. The student lays the day out on the dashboard first.")
    except ValueError as e:
        sys.exit(f"{target} cannot be read: {e}")
    schedule["date"] = args.date

    missing = fill(schedule, args.data)
    if missing:
        print("Without an effort estimate (they count for the average of the others):")
        for course, e in missing:
            print(f'  {course}: {e["label"]} {e.get("title", "")}  [id {e["id"]}]')
    elif schedule.get("difficulty") is not False:
        print("Every exercise of the day has an effort estimate.")
    if args.check:
        return

    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps(schedule, indent=1, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, target)
    placed = sum(len(b["items"]) for b in schedule["blocks"])
    print(f"Schedule for {args.date}: {placed} items in {len(schedule['blocks'])} blocks.")
    for rest in schedule["left"]:
        pages = sum(r["to"] - r["from"] + 1 for r in rest.get("reading", []))
        parts = [f"{n} {word}" for n, word in ((pages, "pages or slides to read"), (len(rest.get("exercises", [])), "exercises"),
                                               (len(rest.get("reviews", [])), "reviews")) if n]
        print(f'  No block for {schedule["work"][rest["courseId"]].get("name", rest["courseId"])}: {", ".join(parts)}.')
    if args.no_pdf:
        return
    pdf = target.with_suffix(".pdf")
    known = {b["courseId"]: named(args.data, b["courseId"]) for b in schedule["blocks"]
             if b.get("courseId") and b["courseId"] not in schedule["work"]}
    problem = print_pdf(render(schedule, known), pdf)
    if problem:
        pdf.unlink(missing_ok=True)
        print(f"No PDF: {problem}. The schedule is on the page; the student can print it from there.")
    else:
        print(f"PDF: {pdf}")


if __name__ == "__main__":
    main()
