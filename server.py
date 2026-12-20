"""Crammer: a local exam-preparation planner.

    python server.py            # serves http://localhost:8377 and opens it
    python server.py --no-open  # do not open a browser
    python server.py --port 9000
    python server.py --data some/other/folder

Every course has a folder data/courses/<id>/ with its content in course.json
and the uploaded course material in material/. An archived course has its
folder in data/archive/ instead. Exams, blocked days, study days and progress
are in data/state.json. A course, or all of them, can be exported to a zip
file and imported from one. Only the standard library is used.
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import unicodedata
import webbrowser
import zipfile
import zlib
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
EXAMPLES = ROOT / "examples"
DATA = ROOT / "data"
COURSES = DATA / "courses"
ARCHIVE = DATA / "archive"  # the folders of archived courses
STATE = DATA / "state.json"
BACKUPS = DATA / "backups"
TRASH = DATA / "trash"
SCHEDULES = DATA / "schedules"  # <date>.json: the schedule of a day; <date>.pdf: the same to print
KEEP_BACKUPS = 14
WINDOWS_RESERVED = {"con", "prn", "aux", "nul"} | {f"{n}{i}" for n in ("com", "lpt") for i in range(1, 10)}

# Set explicitly: on Windows the registry can map .js to text/plain, which
# makes browsers refuse to load ES modules.
MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
}

# Course material is opened from the links of chapters. It is untrusted, so
# only these types are shown in the browser. Everything else is offered as a
# download: an HTML page shown from this address could run scripts against
# the server.
MATERIAL_MIME = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8",
}
LISTED_FILES = 1000  # at most this many material files are named to the page

# The number of the data format: what course.json and state.json look like and
# how an export file is laid out. Every export carries it. Most changes need no
# new number: a new optional field is simply not there in older data. Raise it
# only when an older Crammer would read the new data wrongly, and then add the
# step from the old number to UPGRADES, so that older exports still come in.
FORMAT = 1
# UPGRADES[n](folder, kind) rewrites an unpacked export of format n, in `folder`,
# as format n + 1; `kind` is "course" or "project". An import that would need a
# step that is not here is refused as a version mismatch.
UPGRADES = {}
MAX_FILES = 50000  # in one export file
MAX_JSON = 64 << 20  # bytes of one JSON file in an export
# Material that is compressed already is stored in an export as it is.
PACKED = {".pdf", ".zip", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".mp4", ".mp3", ".docx", ".pptx", ".xlsx"}
BAD_ZIP = (zipfile.BadZipFile, zipfile.LargeZipFile, RuntimeError, NotImplementedError, EOFError, zlib.error)
ASK_AGENT = ("open the Crammer folder with your coding agent, give it this file and ask it to import it. "
             "AGENTS.md tells it how.")

LOCK = threading.Lock()


def source_digest():
    try:
        return hashlib.sha1(Path(__file__).read_bytes()).hexdigest()
    except OSError:
        return None


# The code this process runs. If server.py changes on disk afterwards, the page
# is told so and asks for a restart.
STARTED_FROM = source_digest()


def init_data():
    """Create data/ (with the example course) on first run; back up the state once a day."""
    if not DATA.exists():
        for f in EXAMPLES.glob("*.json"):
            (COURSES / f.stem).mkdir(parents=True)
            shutil.copy(f, COURSES / f.stem / "course.json")
    COURSES.mkdir(parents=True, exist_ok=True)
    # Courses used to be single files, data/courses/<id>.json: give each its folder.
    for f in COURSES.glob("*.json"):
        try:
            cid = json.loads(f.read_text(encoding="utf-8-sig"))["id"]
            folder = COURSES / cid
            folder.mkdir()
        except (ValueError, KeyError, TypeError, OSError):
            continue
        shutil.move(f, folder / "course.json")
    ARCHIVE.mkdir(exist_ok=True)
    for left in DATA.glob(".importing-*"):  # from an import that was cut off
        shutil.rmtree(left, ignore_errors=True)
    for folder in list(COURSES.iterdir()):
        if not folder.is_dir():
            continue
        (folder / "material").mkdir(exist_ok=True)
        # Archived courses used to stay in data/courses, marked in course.json: move them.
        try:
            marked = json.loads((folder / "course.json").read_text(encoding="utf-8-sig")).get("archived") is True
        except (ValueError, AttributeError, OSError):
            continue
        if marked and not (ARCHIVE / folder.name).exists():
            shutil.move(folder, ARCHIVE / folder.name)
            unmark(ARCHIVE / folder.name)
    if STATE.exists():
        BACKUPS.mkdir(exist_ok=True)
        target = BACKUPS / f"state-{date.today().isoformat()}.json"
        if not target.exists():
            shutil.copy(STATE, target)
        for old in sorted(BACKUPS.glob("state-*.json"))[:-KEEP_BACKUPS]:
            old.unlink()


def unmark(folder):
    """Take the old "archived" mark out of a course file: where the folder is says it now."""
    target = folder / "course.json"
    try:
        course = json.loads(target.read_text(encoding="utf-8-sig"))
        if isinstance(course, dict) and "archived" in course:
            del course["archived"]
            tmp = target.with_suffix(".tmp")
            tmp.write_bytes(json.dumps(course, indent=2, ensure_ascii=False).encode("utf-8"))
            os.replace(tmp, target)
    except (ValueError, OSError):
        pass


def check_course(course):
    """Raise ValueError if a course file does not have the expected shape."""
    if not isinstance(course, dict):
        raise ValueError("top level must be an object")
    for key in ("id", "name"):
        if not isinstance(course.get(key), str) or not course[key]:
            raise ValueError(f'missing "{key}"')
    if not isinstance(course.get("chapters"), list):
        raise ValueError('missing "chapters"')
    if not isinstance(course.get("unit", ""), str):
        raise ValueError('"unit" must be "pages" or "slides"')
    seen = set()
    for ch in course["chapters"]:
        if not isinstance(ch, dict) or not isinstance(ch.get("id"), str) or not isinstance(ch.get("title"), str):
            raise ValueError('every chapter needs "id" and "title"')
        if not isinstance(ch.setdefault("pages", 0), int) or ch["pages"] < 0:
            raise ValueError(f'chapter {ch["id"]}: "pages" must be a whole number')
        if not isinstance(ch.setdefault("exercises", []), list):
            raise ValueError(f'chapter {ch["id"]}: "exercises" must be a list')
        if not isinstance(ch.get("link", ""), str):
            raise ValueError(f'chapter {ch["id"]}: "link" must be text')
        links = ch.get("links", [])
        if not isinstance(links, list) or not all(
                isinstance(l, dict) and isinstance(l.get("link"), str) and isinstance(l.get("title", ""), str) for l in links):
            raise ValueError(f'chapter {ch["id"]}: "links" must be a list of {{"title", "link"}}')
        sheets = ch.get("sheets", [])
        if not isinstance(sheets, list) or not all(
                isinstance(s, dict) and isinstance(s.get("link"), str) and isinstance(s.get("title", ""), str) for s in sheets):
            raise ValueError(f'chapter {ch["id"]}: "sheets" must be a list of {{"title", "link"}}')
        for ex in ch["exercises"]:
            if not isinstance(ex, dict) or not isinstance(ex.get("id"), str) or not isinstance(ex.get("label"), str):
                raise ValueError(f'chapter {ch["id"]}: every exercise needs "id" and "label"')
            if ex["id"] in seen:
                raise ValueError(f'duplicate exercise id "{ex["id"]}"')
            seen.add(ex["id"])
            if not isinstance(ex.get("link", ""), str):
                raise ValueError(f'exercise {ex["id"]}: "link" must be text')
            est = ex.get("estimate")
            if est is not None:
                for key in ("difficulty", "computation"):
                    if not isinstance(est, dict) or not isinstance(est.get(key), (int, float)):
                        raise ValueError(f'exercise {ex["id"]}: estimate needs numeric "{key}"')


def digest(raw):
    return hashlib.sha1(raw).hexdigest()


def material_files(folder):
    """The files in a material folder, as paths within it."""
    if not folder.is_dir():
        return []
    return sorted(p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file())


def material_meta(folder):
    files = material_files(folder)
    return {"material": len(files), "files": files[:LISTED_FILES]}


def course_meta(folder, raw):
    """What the page needs to know about a course besides its content."""
    return {"rev": digest(raw), "folder": str(folder), "materialFolder": str(folder / "material"),
            **material_meta(folder / "material")}


def created_at(folder, course):
    """When a course was created: recorded in course.json, else the age of its folder."""
    if isinstance(course.get("created"), str):
        return course["created"]
    info = folder.stat()
    return datetime.fromtimestamp(getattr(info, "st_birthtime", info.st_ctime)).isoformat(timespec="seconds")


def find_course(cid):
    """The folder of a course, in data/courses or in the archive; None if there is none."""
    if not cid or cid in (".", "..") or "/" in cid or "\\" in cid:
        return None
    for parent in (COURSES, ARCHIVE):
        if (parent / cid).is_dir():
            return parent / cid
    return None


def set_archived(folder, archived):
    """Move a course into or out of the archive. Returns its folder afterwards."""
    with LOCK:
        target = (ARCHIVE if archived else COURSES) / folder.name
        if target != folder:
            target.parent.mkdir(exist_ok=True)
            shutil.move(folder, target)
        unmark(target)
        return target


def load_courses():
    """All courses, oldest first, so that a new course appears last."""
    courses, errors = [], []
    folders = [p for parent in (COURSES, ARCHIVE) if parent.is_dir() for p in parent.iterdir() if p.is_dir()]
    for folder in sorted(folders, key=lambda p: p.name):
        try:
            raw = (folder / "course.json").read_bytes()
            course = json.loads(raw.decode("utf-8-sig"))
            if isinstance(course, dict):
                course["id"] = folder.name  # the folder name is the id
                # Whether a course is archived is where its folder is, not what its file says.
                course.pop("archived", None)
                if folder.parent == ARCHIVE:
                    course["archived"] = True
            check_course(course)
            course["meta"] = course_meta(folder, raw)
            course["meta"]["created"] = created_at(folder, course)
            courses.append(course)
        except FileNotFoundError:
            errors.append(f"{folder.parent.name}/{folder.name}: there is no course.json in this folder")
        except (ValueError, OSError) as e:
            errors.append(f"{folder.parent.name}/{folder.name}/course.json: {e}")
    courses.sort(key=lambda c: c["meta"]["created"])
    return courses, errors


def write_course(folder, course, expected_rev=None):
    """Write course.json. Returns its new revision, or None if the file changed since `expected_rev`."""
    with LOCK:
        target = folder / "course.json"
        if expected_rev is not None and target.exists() and digest(target.read_bytes()) != expected_rev:
            return None
        course = {"id": folder.name, **{k: v for k, v in course.items() if k not in ("id", "meta", "archived")}}
        check_course(course)
        raw = json.dumps(course, indent=2, ensure_ascii=False).encode("utf-8")
        tmp = target.with_suffix(".tmp")
        tmp.write_bytes(raw)
        os.replace(tmp, target)
        return digest(raw)


def new_id(name):
    """An id for a new course, made from its name, that no course has yet."""
    slug = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", slug.lower()).strip("-")[:40].strip("-") or "course"
    if slug in WINDOWS_RESERVED:
        slug = f"course-{slug}"
    cid, n = slug, 2
    while (COURSES / cid).exists() or (ARCHIVE / cid).exists():
        cid, n = f"{slug}-{n}", n + 1
    return cid


def create_course(name, color):
    folder = COURSES / new_id(name)
    cid = folder.name
    (folder / "material").mkdir(parents=True)
    course = {"name": name, "created": datetime.now().isoformat(timespec="milliseconds"), "chapters": []}
    if color:
        course["color"] = color
    write_course(folder, course)
    return cid


def remove_course(folder):
    """Move a course to data/trash, with its exams and progress, and take it out of the state."""
    cid = folder.name
    with LOCK:
        state = load_state()
        TRASH.mkdir(exist_ok=True)
        target = TRASH / f"{cid}-{datetime.now():%Y%m%d-%H%M%S}"
        shutil.move(folder, target)
        kept = {
            "progress": state.get("courses", {}).pop(cid, None),
            "exams": [e for e in state.get("exams", []) if e.get("courseId") == cid],
        }
        (target / "removed-state.json").write_text(json.dumps(kept, indent=1, ensure_ascii=False), encoding="utf-8")
        state["exams"] = [e for e in state.get("exams", []) if e.get("courseId") != cid]
        for entry in [*state.get("blocked", {}).values(), *state.get("events", [])]:
            if entry.get("courseId") == cid:
                del entry["courseId"]
        if cid in state.get("courseOrder", []):
            state["courseOrder"].remove(cid)
        write_state(state)


def load_state():
    if not STATE.exists():
        return {"rev": 0}
    return json.loads(STATE.read_text(encoding="utf-8"))


def write_state(state):
    """Write the state atomically under a new revision. Call with LOCK held."""
    state["rev"] = state.get("rev", 0) + 1
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=1, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, STATE)
    return state["rev"]


def save_state(state):
    """Save the state sent by the page. Returns the new revision, or None if the page was stale."""
    with LOCK:
        if state.get("rev", 0) != load_state().get("rev", 0):
            return None
        return write_state(state)


# ---- schedules ----

# A schedule is the layout of one day: blocks of time, and in the blocks for a
# course what to read, solve and review there. The page sends the blocks and
# the work that the plan asks for on that day; tools/schedule.py, run by the
# student's agent, divides the work over the blocks and makes the PDF.
# "study" was the one kind of block for a course before "read" and "exercise":
# it takes both, and schedules that have it keep it.
COURSE_KINDS = ("read", "exercise", "study", "review")
BLOCK_KINDS = COURSE_KINDS + ("lunch", "dinner", "break", "meeting", "other")
CLOCK = re.compile(r"([01]\d|2[0-3]):[0-5]\d\Z")
MAX_BLOCKS, MAX_ITEMS = 60, 2000


def clean_schedule(given, day):
    """The schedule of `day` as the page sends it, in the shape it is stored in. Raises ValueError."""
    text = lambda value, limit=300: value.strip()[:limit] if isinstance(value, str) else ""
    whole = lambda value: value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else None
    blocks = []
    given_blocks = given.get("blocks")
    if not isinstance(given_blocks, list) or not given_blocks or len(given_blocks) > MAX_BLOCKS:
        raise ValueError("a schedule needs at least one block")
    for b in given_blocks:
        if (not isinstance(b, dict) or b.get("kind") not in BLOCK_KINDS
                or not all(isinstance(b.get(k), str) and CLOCK.match(b[k]) for k in ("start", "end")) or b["end"] <= b["start"]):
            raise ValueError("every block needs a kind, a start and an end after it")
        block = {"start": b["start"], "end": b["end"], "kind": b["kind"]}
        if b["kind"] in COURSE_KINDS:
            block["courseId"] = text(b.get("courseId"))  # a review block without one is for all courses
            if b["kind"] != "review" and not block["courseId"]:
                raise ValueError("a block for reading or for exercises needs a course")
        else:
            if text(b.get("title")):
                block["title"] = text(b.get("title"))
            # A category of the student's own: a block of the kind "other" that has a name.
            if b["kind"] == "other" and text(b.get("label"), 40):
                block["label"] = text(b.get("label"), 40)
        blocks.append(block)
    blocks.sort(key=lambda b: (b["start"], b["end"]))

    def exercise(e):
        if not isinstance(e, dict) or not text(e.get("id")) or not text(e.get("label")):
            raise ValueError("an exercise of the schedule needs an id and a label")
        return {"id": text(e["id"]), "label": text(e["label"]), "title": text(e.get("title")), "chapter": text(e.get("chapter")),
                "link": text(e.get("link"), 1000)}

    work, items = {}, 0
    given_work = given.get("work")
    for cid, w in given_work.items() if isinstance(given_work, dict) else ():
        if not isinstance(w, dict):
            continue
        reading = []
        for r in w.get("reading") if isinstance(w.get("reading"), list) else ():
            if not isinstance(r, dict) or not whole(r.get("from")) or not whole(r.get("to")) or r["to"] < r["from"]:
                raise ValueError("a reading of the schedule needs the pages it runs from and to")
            reading.append({"chapterId": text(r.get("chapterId")), "chapter": text(r.get("chapter")), "from": r["from"], "to": r["to"],
                            "link": text(r.get("link"), 1000)})
        lists = {key: [exercise(e) for e in (w.get(key) if isinstance(w.get(key), list) else ())] for key in ("exercises", "reviews")}
        items += len(reading) + len(lists["exercises"]) + len(lists["reviews"])
        color = w.get("color") if isinstance(w.get("color"), str) and re.fullmatch(r"#[0-9a-fA-F]{6}", w["color"]) else "#888888"
        work[text(cid)] = {"name": text(w.get("name")) or text(cid), "color": color,
                           "unit": "slides" if w.get("unit") == "slides" else "pages", "reading": reading, **lists}
    if items > MAX_ITEMS:
        raise ValueError("too much work for one day")
    return {"date": day, "difficulty": given.get("difficulty") is not False, "blocks": blocks, "work": work,
            "requested": datetime.now().isoformat(timespec="seconds")}


def schedule_paths(day):
    return SCHEDULES / f"{day}.json", SCHEDULES / f"{day}.pdf"


def write_schedule(day, given, host=""):
    """
    Store the schedule the page sends for a day. What was made from an earlier one for that day goes.
    `host` is where the page reached this server: the PDF links to the material there.
    """
    schedule = clean_schedule(given, day)
    if re.fullmatch(r"(localhost|127\.0\.0\.1)(:\d{1,5})?", host):
        schedule["base"] = f"http://{host}"
    target, pdf = schedule_paths(day)
    with LOCK:
        SCHEDULES.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(schedule, indent=1, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, target)
        pdf.unlink(missing_ok=True)
    return {**schedule, "pdf": False}


def remove_schedule(day):
    with LOCK:
        for path in schedule_paths(day):
            path.unlink(missing_ok=True)


def load_schedules():
    """
    The schedules from yesterday on, oldest first, and what could not be read. The last
    one before that comes along too: a new day can take its outline from it.
    """
    schedules, errors = [], []
    since = (date.today() - timedelta(days=1)).isoformat()
    files = sorted(f for f in SCHEDULES.glob("*.json") if is_date(f.stem)) if SCHEDULES.is_dir() else []
    for f in [f for f in files if f.stem < since][-1:] + [f for f in files if f.stem >= since]:
        try:
            schedule = json.loads(f.read_text(encoding="utf-8-sig"))
            if not isinstance(schedule, dict) or not isinstance(schedule.get("blocks"), list):
                raise ValueError("it is not a schedule")
        except (ValueError, OSError) as e:
            errors.append(f"schedules/{f.name}: {e}")
            continue
        schedules.append({**schedule, "date": f.stem, "pdf": f.with_suffix(".pdf").is_file()})
    return schedules, errors


# ---- export and import ----

class Mismatch(Exception):
    """An export in a format that this version can neither read nor convert."""


def stamp(kind):
    return {"crammer": kind, "format": FORMAT, "exported": datetime.now().isoformat(timespec="seconds")}


def add_course(archive, folder, prefix, with_material):
    """Put a course folder into an export: its course.json and, if asked for, its material."""
    raw = (folder / "course.json").read_bytes()
    try:
        course = json.loads(raw.decode("utf-8-sig"))
        if isinstance(course, dict) and not isinstance(course.get("created"), str):
            # Its age is then that of its folder, which an export does not carry.
            course["created"] = created_at(folder, course)
            raw = json.dumps(course, indent=2, ensure_ascii=False).encode("utf-8")
    except ValueError:
        pass  # a file that cannot be read goes in as it is
    archive.writestr(prefix + "course.json", raw)
    if with_material:
        for name in material_files(folder / "material"):
            packed = Path(name).suffix.lower() in PACKED
            archive.write(folder / "material" / name, f"{prefix}material/{name}",
                          zipfile.ZIP_STORED if packed else zipfile.ZIP_DEFLATED)


# An export file is packed lightly: large material (data files of hundreds of MB) would
# otherwise take half a minute, for a file that is hardly smaller.
PACKING = 1


class Chunked:
    """
    Where an export file is written to: it goes to the browser while it is made, in
    chunks (HTTP/1.1 chunked transfer), since its length is not known beforehand.
    `start` is called before the first bytes go out, to send the headers; until
    then, a failure can still be answered with an error.
    """

    def __init__(self, wfile, start, size=1 << 16):
        self.wfile, self.start, self.size = wfile, start, size
        self.waiting, self.started = bytearray(), False

    def write(self, data):
        self.waiting += data
        if len(self.waiting) >= self.size:
            self.flush()
        return len(data)

    def flush(self):
        if not self.waiting:
            return
        if not self.started:
            self.started = True
            self.start()
        self.wfile.write(b"%x\r\n" % len(self.waiting) + self.waiting + b"\r\n")
        self.waiting = bytearray()

    def end(self):
        """The file is complete. Without this the browser takes the download as broken off."""
        self.flush()
        self.wfile.write(b"0\r\n\r\n")


def export_course(out, folder, with_material, with_progress):
    """Write one course as an export file: course.json, material/ and progress.json."""
    cid = folder.name
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=PACKING, strict_timestamps=False) as archive:
        archive.writestr("crammer.json", json.dumps(stamp("course"), indent=1))
        add_course(archive, folder, "", with_material)
        if with_progress:
            with LOCK:
                state = load_state()
            kept = {
                "progress": state.get("courses", {}).get(cid),
                "exams": [e for e in state.get("exams", []) if e.get("courseId") == cid],
            }
            archive.writestr("progress.json", json.dumps(kept, indent=1, ensure_ascii=False))


# The settings of the page (under the cog, and the number of weeks of the calendar) are
# plain fields of the state: {name: (what holds when nothing is stored, whether a value fits)}.
# An export file names every one of them under "settings", so that an import can tell
# "as when nothing is stored" from "not exported".
SETTINGS = {
    "roundPerDay": (True, lambda v: isinstance(v, bool)),
    "calendarWeeks": (None, lambda v: isinstance(v, int) and not isinstance(v, bool) and 1 <= v <= 26),
    "warnAfterExam": (True, lambda v: isinstance(v, bool)),  # the warning for a study day after the exam
    # The categories the student added for the blocks of a schedule.
    "scheduleKinds": (None, lambda v: isinstance(v, list) and 0 < len(v) <= 100 and all(isinstance(k, str) and 0 < len(k) <= 40 for k in v)),
}


def settings_of(state):
    """The settings as an export file carries them."""
    return {key: state[key] if fits(state.get(key)) else default for key, (default, fits) in SETTINGS.items()}


def take_settings(state, given):
    """Put the settings of an import into the state: a setting it names replaces the one here."""
    for key, (default, fits) in SETTINGS.items():
        if key in given:
            if fits(given[key]) and given[key] != default:
                state[key] = given[key]
            else:
                state.pop(key, None)


def export_all(out, with_material, with_progress, with_calendar, with_archive, with_settings=False):
    """
    Write all courses as an export file: courses/<id>/ and, with the archive,
    archive/<id>/. state.json in it has what was asked for of the state: the
    progress (per course, with the exams), the calendar (exams, blocked days,
    meetings and deadlines), the settings, or any of them together.
    """
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=PACKING, strict_timestamps=False) as archive:
        archive.writestr("crammer.json", json.dumps(stamp("project"), indent=1))
        if with_progress or with_calendar or with_settings:
            with LOCK:
                state = load_state()
            keys = (["courseOrder"] + ["exams"] * (with_progress or with_calendar) + ["courses"] * with_progress
                    + ["blocked", "events"] * with_calendar)
            kept = {key: state[key] for key in keys if key in state}
            if with_settings:
                kept["settings"] = settings_of(state)
            archive.writestr("state.json", json.dumps(kept, indent=1, ensure_ascii=False))
        for parent in (COURSES, ARCHIVE) if with_archive else (COURSES,):
            for folder in sorted(parent.iterdir()) if parent.is_dir() else []:
                if (folder / "course.json").is_file():
                    add_course(archive, folder, f"{parent.name}/{folder.name}/", with_material)


def check_format(fmt):
    """Refuse an export whose format this version cannot read. Returns the format."""
    if not isinstance(fmt, int) or isinstance(fmt, bool) or fmt < 1:
        raise ValueError("This is not a Crammer export: it does not say which format it has.")
    if fmt > FORMAT:
        raise Mismatch(f"Version mismatch: this file was made by a newer Crammer (data format {fmt}; this "
                       f"version reads format {FORMAT}). Update Crammer and import the file again. "
                       f"If that is not possible, {ASK_AGENT}")
    if any(n not in UPGRADES for n in range(fmt, FORMAT)):
        raise Mismatch(f"Version mismatch: this file was made by an older Crammer (data format {fmt}), and this "
                       f"version (format {FORMAT}) cannot convert it by itself. To get it in, {ASK_AGENT}")
    return fmt


def read_stamp(archive):
    """Check that a zip file is an export. Returns its kind, "course" or "project", and its format."""
    try:
        info = archive.getinfo("crammer.json")
        if info.file_size > 1 << 20:
            raise KeyError
        made = json.loads(archive.read(info).decode("utf-8-sig"))
        if not isinstance(made, dict) or not isinstance(made.get("crammer"), str):
            raise KeyError
    except (KeyError, ValueError):
        raise ValueError("This zip file is not a Crammer export.") from None
    fmt = check_format(made.get("format"))  # first: a newer format may have other kinds
    if made["crammer"] not in ("course", "project"):
        raise ValueError("This zip file is not a Crammer export.")
    return made["crammer"], fmt


def safe_parts(name):
    """The parts of a path inside an export, or None if it cannot be stored safely under a folder."""
    parts = name.split("/")
    for part in parts:
        if (not part or part in (".", "..") or part != part.strip(" ") or part.endswith(".")
                or any(c in '\\:' or ord(c) < 32 for c in part)
                or part.split(".")[0].lower() in WINDOWS_RESERVED):
            return None
    return parts


def material_parts(name):
    """
    The parts of the path of an uploaded file within material/: a file name, or
    folders and a file name when a whole folder is uploaded. None if it cannot
    be stored there: a path that leads out of the folder, a hidden file or
    folder, or on Windows a name that the system gives another meaning.
    """
    parts = [part for part in name.replace("\\", "/").split("/") if part]
    for part in parts:
        if part.startswith(".") or any(ord(c) < 32 for c in part):
            return None
        if os.name == "nt" and safe_parts(part) is None:  # "C:x" would replace the whole path
            return None
    return parts or None


def unpack(archive, dest, wanted):
    """
    Write the files of an export below `dest`, which must be a new folder.
    `wanted(parts)` says whether the file with these path parts is one of ours;
    anything else in the zip is ignored. The file is untrusted: no name can lead
    outside `dest`, and it cannot fill the disk. Returns how many files were left
    out because of their names.
    """
    infos = [i for i in archive.infolist() if not i.is_dir()]
    if len(infos) > MAX_FILES:
        raise ValueError("The file has too many files in it.")
    dest.mkdir(parents=True)
    # What a file unpacks to is at most the size it states: more is not read.
    if sum(i.file_size for i in infos) > shutil.disk_usage(dest).free - (256 << 20):
        raise ValueError("There is not enough room on the disk to unpack the file.")
    skipped = 0
    for info in infos:
        parts = safe_parts(info.filename)
        if parts is None:
            skipped += 1
        elif wanted(parts):
            target = dest.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(info) as src, open(target, "wb") as out:
                shutil.copyfileobj(src, out)
    return skipped


def upgrade(folder, kind, fmt):
    for n in range(fmt, FORMAT):
        UPGRADES[n](folder, kind)


def read_json(path):
    if path.stat().st_size > MAX_JSON:
        raise ValueError(f"{path.name} in the file is too large.")
    try:
        return json.loads(path.read_bytes().decode("utf-8-sig"))
    except ValueError:
        raise ValueError(f"{path.name} in the file cannot be read.") from None


# What comes out of an imported file is not trusted. The page expects certain
# shapes in the state; anything that does not have them is left out, so that a
# wrong or damaged file cannot stop the page from working. A new field that is
# a list or an object has to be added here, or imports drop it.
PLAIN = (str, int, float, bool, type(None))
DATE = re.compile(r"\d{4}-\d{2}-\d{2}\Z")


def is_date(value):
    return isinstance(value, str) and bool(DATE.match(value))


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def record(value, dates=(), numbers=(), texts=()):
    """The plain values of an object, with None where a named field is not of its kind."""
    out = {k: v for k, v in value.items() if isinstance(v, PLAIN)}
    for keys, fits in ((dates, is_date), (numbers, is_number), (texts, lambda v: isinstance(v, str))):
        for key in keys:
            if key in out and not fits(out[key]):
                out[key] = None
    return out


def clean_progress(given):
    """The progress of one course (state.courses.<id>) out of an import."""
    if not isinstance(given, dict):
        return {}
    out = record(given, numbers=["reviewTarget"])
    days = given.get("studyDays")
    out["studyDays"] = sorted({d for d in days if is_date(d)}) if isinstance(days, list) else []
    out["exercises"], out["reading"] = {}, {}
    exercises, reading = given.get("exercises"), given.get("reading")
    for eid, st in exercises.items() if isinstance(exercises, dict) else ():
        if not isinstance(st, dict):
            continue
        entry = out["exercises"][eid] = {}
        if isinstance(st.get("done"), dict):
            entry["done"] = {"date": None, "rating": None, "minutes": None,
                             **record(st["done"], dates=["date"], numbers=["minutes"], texts=["rating"])}
        if isinstance(st.get("reviews"), list):
            entry["reviews"] = [{"date": None, "feel": None, **record(r, dates=["date"], texts=["feel"])}
                                for r in st["reviews"] if isinstance(r, dict)]
    for chid, log in reading.items() if isinstance(reading, dict) else ():
        if isinstance(log, list):
            out["reading"][chid] = [record(e) for e in log if isinstance(e, dict)
                                    and is_date(e.get("date")) and is_number(e.get("pages"))]
    return out


def clean_exam(exam, cid=None):
    """An exam out of an import, or None. With `cid` it becomes an exam of that course."""
    if not isinstance(exam, dict) or not is_date(exam.get("date")):
        return None
    out = {"name": "", **record(exam, texts=["name"])}
    if cid:
        out["courseId"] = cid
    if cid or not isinstance(out.get("id"), str) or not out["id"]:
        out["id"] = os.urandom(6).hex()
    return out if isinstance(out.get("courseId"), str) else None


def clean_state(given):
    """The whole state out of an import."""
    if not isinstance(given, dict):
        raise ValueError("state.json in the file is not what Crammer writes.")
    out = record(given)
    listed = lambda key: given[key] if isinstance(given.get(key), list) else []
    keyed = lambda key: given[key].items() if isinstance(given.get(key), dict) else ()
    out["exams"] = [e for e in map(clean_exam, listed("exams")) if e]
    out["blocked"] = {day: record(b, texts=["note", "courseId"]) for day, b in keyed("blocked")
                      if is_date(day) and isinstance(b, dict) and isinstance(b.get("type"), str)}
    out["events"] = [{"id": os.urandom(6).hex(), **record(e, texts=["time", "courseId"])} for e in listed("events")
                     if isinstance(e, dict) and is_date(e.get("date")) and isinstance(e.get("id", ""), str)
                     and isinstance(e.get("kind"), str) and isinstance(e.get("title"), str)]
    out["courseOrder"] = [cid for cid in listed("courseOrder") if isinstance(cid, str)]
    out["courses"] = {cid: clean_progress(p) for cid, p in keyed("courses") if isinstance(p, dict)}
    # The settings the file names, each as it is stored or None for what holds when nothing is stored.
    out["settings"] = {key: value if SETTINGS[key][1](value) else None
                       for key, value in keyed("settings") if key in SETTINGS} if isinstance(given.get("settings"), dict) else None
    return out


def read_import(upload, staging):
    """
    Unpack an uploaded file into `staging`. Returns the courses in it, each as
    {folder, course, kept, archived, was}, then the state that came with them (or
    None) and the number of files that were left out. `kept` is the progress and
    the exams of the course, or None; `was` the id the course had.
    """
    one = lambda folder, course, kept=None, archived=False, was=None: {
        "folder": folder, "course": course, "kept": kept, "archived": archived, "was": was}
    if not zipfile.is_zipfile(upload):  # a bare course.json
        staging.mkdir()
        try:
            return [one(staging, read_json(upload))], None, 0
        except ValueError:
            raise ValueError("This is neither a Crammer export (.zip) nor a course file (.json).") from None
    with zipfile.ZipFile(upload) as archive:
        kind, fmt = read_stamp(archive)
        if kind == "course":
            wanted = lambda p: p in (["course.json"], ["progress.json"]) or (p[0] == "material" and len(p) > 1)
        else:
            wanted = lambda p: p == ["state.json"] or (p[0] in ("courses", "archive") and len(p) > 2 and (
                p[2:] == ["course.json"] or (p[2] == "material" and len(p) > 3)))
        skipped = unpack(archive, staging, wanted)
    upgrade(staging, kind, fmt)
    if kind == "course":
        if not (staging / "course.json").is_file():
            return [], None, skipped
        kept = staging / "progress.json"
        return [one(staging, read_json(staging / "course.json"), read_json(kept) if kept.is_file() else None)], None, skipped
    state = clean_state(read_json(staging / "state.json")) if (staging / "state.json").is_file() else None
    found = []
    for name in ("courses", "archive"):
        for folder in sorted((staging / name).iterdir()) if (staging / name).is_dir() else []:
            if (folder / "course.json").is_file():
                kept = state and {"progress": state["courses"].get(folder.name),
                                  "exams": [e for e in state["exams"] if e["courseId"] == folder.name]}
                if kept and kept["progress"] is None and not kept["exams"]:
                    kept = None  # nothing was recorded for this course, or it was not exported
                found.append(one(folder, read_json(folder / "course.json"), kept, name == "archive", folder.name))
    # In the order they had: that of the tabs, then by age.
    order = state["courseOrder"] if state else []
    age = lambda c: str(c["course"].get("created", "")) if isinstance(c["course"], dict) else ""
    found.sort(key=lambda c: (order.index(c["was"]) if c["was"] in order else len(order), age(c)))
    return found, state, skipped


def import_file(upload, work):
    """
    Add the course or the courses of an uploaded file next to the ones that are
    there; nothing is replaced. Progress and exams that come with a course are
    added under its new id. Blocked days, meetings and deadlines that come with
    a file of all courses are added where they are not there yet; settings that
    come with it replace the ones here.
    """
    found, given, skipped = read_import(upload, work / "content")
    if not found:
        raise ValueError("There is no course in this file.")
    for item in found:
        course = item["course"]
        if not isinstance(course, dict):
            raise ValueError("A course in this file is not what Crammer writes.")
        item["wish"] = item["was"] or (course["id"] if isinstance(course.get("id"), str) and course["id"] else course.get("name"))
        item["course"] = course = {k: v for k, v in course.items() if k not in ("id", "meta", "archived")}
        try:
            check_course({"id": "new", **course})
        except ValueError as e:
            name = course["name"] if isinstance(course.get("name"), str) and course["name"] else item["wish"]
            raise ValueError(f"The course “{name}” in this file is not complete: {e}.") from None
        (item["folder"] / "progress.json").unlink(missing_ok=True)
        (item["folder"] / "material").mkdir(exist_ok=True)
    with_state = given is not None or any(isinstance(item["kept"], dict) for item in found)
    added, ids, calendar = [], {}, 0  # ids: the id a course had in the file -> the one it has here
    started = datetime.now()
    with LOCK:
        state = load_state() if with_state else None
        try:
            for i, item in enumerate(found):
                cid = new_id(item["wish"])
                # The newest courses here, in the order they had.
                course = {"id": cid, **item["course"], "created": (started + timedelta(milliseconds=i)).isoformat(timespec="milliseconds")}
                (item["folder"] / "course.json").write_text(json.dumps(course, indent=2, ensure_ascii=False), encoding="utf-8")
                parent = ARCHIVE if item["archived"] else COURSES
                parent.mkdir(exist_ok=True)
                os.rename(item["folder"], parent / cid)
                added.append(parent / cid)
                ids[item["was"]] = cid
                item["id"] = cid
        except OSError as e:
            for folder in added:  # only what this import has just put there
                shutil.rmtree(folder, ignore_errors=True)
            raise OSError(f"a course could not be put in place, and nothing was imported ({e})") from None
        if state is not None:
            for item in found:
                kept = item["kept"]
                if isinstance(kept, dict):
                    if isinstance(kept.get("progress"), dict):
                        state.setdefault("courses", {})[item["id"]] = clean_progress(kept["progress"])
                    exams = kept["exams"] if isinstance(kept.get("exams"), list) else []
                    state.setdefault("exams", []).extend(e for e in (clean_exam(e, item["id"]) for e in exams) if e)
            if given is not None:
                def here(entry):  # an entry of the calendar, pointing at the course as it is called here
                    entry = dict(entry)
                    if entry.get("courseId") in ids:
                        entry["courseId"] = ids[entry["courseId"]]
                    else:
                        entry.pop("courseId", None)
                    return entry
                blocked, events = state.setdefault("blocked", {}), state.setdefault("events", [])
                for day, block in given["blocked"].items():
                    if day not in blocked:
                        blocked[day] = here(block)
                        calendar += 1
                have = {e.get("id") for e in events if isinstance(e, dict)}
                for event in given["events"]:
                    if event["id"] not in have:
                        events.append(here(event))
                        calendar += 1
                if given["settings"]:
                    take_settings(state, given["settings"])
            write_state(state)
    return {
        "courses": [{"id": item["id"], "name": item["course"]["name"], "archived": item["archived"]} for item in found],
        "progress": any(isinstance(item["kept"], dict) and isinstance(item["kept"].get("progress"), dict) for item in found),
        "calendar": calendar,
        "settings": bool(given and given["settings"]),
        "skipped": skipped,
    }


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def reply(self, status, body=b"", content_type="text/plain; charset=utf-8"):
        if status >= 400:
            self.close_connection = True  # the request body may not have been read
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def reply_json(self, obj, status=200):
        self.reply(status, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json")

    def fail(self, status, message):
        self.reply_json({"error": message}, status)

    def local_only(self):
        """Refuse requests that did not address this machine by name (DNS rebinding)."""
        host = self.headers.get("Host", "").rsplit(":", 1)[0]
        if host in ("localhost", "127.0.0.1"):
            return True
        self.reply(403, b"forbidden")
        return False

    def may_write(self):
        """Writes must carry a custom header: browsers do not let other sites send one here."""
        if not self.local_only():
            return False
        if self.headers.get("X-Crammer") != "1":
            self.reply(403, b"forbidden")
            return False
        return True

    def read_json(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        if not isinstance(body, dict):
            raise ValueError("expected a JSON object")
        return body

    def route(self):
        """Split the path into (parts, query); /api/courses/x/material -> ['api', 'courses', 'x', 'material']."""
        url = urlsplit(self.path)
        return [unquote(p) for p in url.path.strip("/").split("/")], parse_qs(url.query)

    def course_folder(self, cid):
        folder = find_course(cid)
        if not folder:
            self.fail(404, "no such course")
        return folder

    def do_GET(self):
        if not self.local_only():
            return
        path = self.path.split("?", 1)[0]
        if path == "/api/data":
            courses, errors = load_courses()
            try:
                state = load_state()
            except ValueError as e:
                return self.fail(500, f"data/state.json is not valid JSON: {e}")
            schedules, unread = load_schedules()
            return self.reply_json({"courses": courses, "errors": errors + unread, "state": state, "root": str(ROOT),
                                    "schedules": schedules, "restart": source_digest() != STARTED_FROM})
        parts, query = self.route()
        if parts == ["api", "schedules"]:
            return self.reply_json({"schedules": load_schedules()[0]})
        if parts[0] == "schedule" and len(parts) == 2:
            return self.send_schedule(parts[1])
        if parts[0] == "material":
            return self.send_material(parts[1:])
        if parts == ["api", "export"]:
            return self.send_export(None, query)
        if parts[:2] == ["api", "courses"] and parts[3:] == ["export"]:
            folder = self.course_folder(parts[2])
            return folder and self.send_export(folder, query)
        target = (WEB / (path.lstrip("/") or "index.html")).resolve()
        if not target.is_relative_to(WEB) or not target.is_file():
            return self.reply(404, b"not found")
        self.reply(200, target.read_bytes(), MIME.get(target.suffix, "application/octet-stream"))

    def send_material(self, parts):
        """A file from a course's material folder: /material/<course id>/<path in the folder>."""
        course = find_course(parts[0]) if len(parts) > 1 else None
        if not course:
            return self.reply(404, b"not found")
        folder = (course / "material").resolve()
        try:
            target = (folder / "/".join(parts[1:])).resolve()
            if not target.is_relative_to(folder) or not target.is_file():
                raise FileNotFoundError
            size = target.stat().st_size
            f = open(target, "rb")
        except (OSError, ValueError):
            return self.reply(404, b"not found")
        shown = MATERIAL_MIME.get(target.suffix.lower())
        with f:
            self.send_response(200)
            self.send_header("Content-Type", shown or "application/octet-stream")
            self.send_header("Content-Length", str(size))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            if not shown:
                self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(target.name)}")
            self.end_headers()
            try:
                shutil.copyfileobj(f, self.wfile)
            except OSError:
                self.close_connection = True  # the browser stopped reading

    def send_schedule(self, name):
        """The schedule of a day as a PDF to download: /schedule/<date>.pdf."""
        day = name[:-4] if name.endswith(".pdf") else ""
        # Only for the page itself: another site could otherwise start downloads here.
        if not is_date(day) or self.headers.get("Sec-Fetch-Site", "same-origin") not in ("same-origin", "none"):
            return self.reply(404, b"not found")
        try:
            body = schedule_paths(day)[1].read_bytes()
        except OSError:
            return self.reply(404, b"not found")
        self.send_response(200)
        self.send_header("Content-Type", "application/pdf")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Disposition", f'attachment; filename="schedule-{day}.pdf"')
        self.end_headers()
        self.wfile.write(body)

    def send_export(self, folder, query):
        """An export file as a download: of one course, or of all courses when `folder` is None."""
        # Only for the page itself: another site could otherwise start downloads here.
        if self.headers.get("Sec-Fetch-Site", "same-origin") not in ("same-origin", "none"):
            return self.reply(403, b"forbidden")
        with_material = query.get("material", ["1"])[0] != "0"
        with_progress = query.get("progress", ["0"])[0] == "1"
        name = f"crammer-{folder.name if folder else 'all-courses'}-{date.today().isoformat()}.zip"

        def start():
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Transfer-Encoding", "chunked")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(name)}")
            self.end_headers()

        # The file goes out while it is made: the browser shows the download at once, also
        # when the material is large and takes a while to pack.
        out = Chunked(self.wfile, start)
        try:
            if folder:
                export_course(out, folder, with_material, with_progress)
            else:
                export_all(out, with_material, with_progress,
                           query.get("calendar", ["0"])[0] == "1", query.get("archive", ["0"])[0] == "1",
                           query.get("settings", ["0"])[0] == "1")
            out.end()
        except (OSError, ValueError) as e:
            if not out.started:
                return self.fail(500, f"Could not make the export: {e}")
            # Part of it is sent already, or the browser stopped reading: break off, so
            # that what arrived is not taken for a whole file.
            self.close_connection = True

    def do_PUT(self):
        if not self.may_write():
            return
        parts, _ = self.route()
        try:
            if parts == ["api", "state"]:
                rev = save_state(self.read_json())
                if rev is None:
                    return self.fail(409, "stale")
                return self.reply_json({"rev": rev})
            if parts[:2] == ["api", "schedules"] and len(parts) == 3 and is_date(parts[2]):
                try:
                    return self.reply_json(write_schedule(parts[2], self.read_json(), self.headers.get("Host", "")))
                except OSError as e:
                    return self.fail(500, f"Could not store the schedule: {e}")
            if parts[:2] == ["api", "courses"] and parts[3:] == ["archived"]:
                folder = self.course_folder(parts[2])
                if not folder:
                    return
                archived = self.read_json().get("archived")
                if not isinstance(archived, bool):
                    raise ValueError('expected "archived": true or false')
                try:
                    set_archived(folder, archived)
                except OSError as e:
                    return self.fail(500, f"Could not move the course folder: {e}")
                return self.reply_json({"archived": archived})
            if parts[:2] == ["api", "courses"] and len(parts) == 3:
                folder = self.course_folder(parts[2])
                if not folder:
                    return
                body = self.read_json()
                if not isinstance(body.get("course"), dict):
                    raise ValueError('expected "course"')
                rev = write_course(folder, body["course"], body.get("rev"))
                if rev is None:
                    return self.fail(409, "stale")
                return self.reply_json({"rev": rev})
        except ValueError as e:
            return self.fail(400, str(e))
        self.fail(404, "not found")

    def do_POST(self):
        if not self.may_write():
            return
        parts, query = self.route()
        try:
            if parts == ["api", "courses"]:
                body = self.read_json()
                name = str(body.get("name", "")).strip()
                if not name:
                    raise ValueError("a course needs a name")
                return self.reply_json({"id": create_course(name, body.get("color"))})
            if parts[:2] == ["api", "courses"] and parts[3:] == ["material"]:
                folder = self.course_folder(parts[2])
                if folder:
                    self.receive_material(folder / "material", query.get("name", [""])[0])
                return
            if parts == ["api", "import"]:
                return self.receive_import()
        except ValueError as e:
            return self.fail(400, str(e))
        self.fail(404, "not found")

    def receive(self, target):
        """Write the body of the request to a file."""
        left = int(self.headers.get("Content-Length", 0))
        with open(target, "wb") as out:
            while left > 0:
                chunk = self.rfile.read(min(left, 1 << 20))
                if not chunk:
                    raise OSError("the upload was cut off")
                out.write(chunk)
                left -= len(chunk)

    def receive_import(self):
        """Take an uploaded export file and add what is in it."""
        DATA.mkdir(exist_ok=True)
        work = Path(tempfile.mkdtemp(prefix=".importing-", dir=DATA))  # next to the data, so that it can be moved in
        try:
            self.receive(work / "upload")
            status, answer = 200, import_file(work / "upload", work)
        except Mismatch as e:
            status, answer = 422, {"error": str(e), "mismatch": True}
        except BAD_ZIP:
            status, answer = 400, {"error": "The file is damaged, or not a zip file that Crammer can read."}
        except ValueError as e:
            status, answer = 400, {"error": str(e)}
        except OSError as e:
            status, answer = 500, {"error": f"Could not import the file: {e}"}
        finally:
            shutil.rmtree(work, ignore_errors=True)  # before the answer: nothing of it is left by then
        self.reply_json(answer, status)

    def receive_material(self, folder, name):
        """
        Store an uploaded file in the material folder; a zip archive is unpacked.
        The name may be a path, for a file out of an uploaded folder: the folders
        are made as needed.
        """
        parts = material_parts(name)
        if not parts:
            self.receive(os.devnull)  # read the upload, so that the answer arrives
            return self.fail(400, f"Could not store {name or 'the file'}: it cannot be kept under that name")
        name = "/".join(parts)
        folder.mkdir(exist_ok=True)
        target = folder.joinpath(*parts)
        part = target.with_name(target.name + ".part")
        try:
            # Not through a link that leads out of the material folder either.
            if not target.parent.resolve().is_relative_to(folder.resolve()):
                raise OSError("its folder is outside the material folder")
            target.parent.mkdir(parents=True, exist_ok=True)
        except OSError as e:
            self.receive(os.devnull)
            return self.fail(400, f"Could not store {name}: {getattr(e, 'strerror', None) or e}")
        try:
            self.receive(part)
            if target.name.lower().endswith(".zip"):
                # extractall drops absolute paths and ".." from member names.
                with zipfile.ZipFile(part) as archive:
                    archive.extractall(target.with_name(target.name[:-4]))
                part.unlink()
            else:
                os.replace(part, target)
        except (OSError, zipfile.BadZipFile) as e:
            part.unlink(missing_ok=True)
            reason = "it is not a valid zip file" if isinstance(e, zipfile.BadZipFile) else getattr(e, "strerror", None) or str(e)
            return self.fail(400, f"Could not store {name}: {reason}")
        self.reply_json(material_meta(folder))

    def do_DELETE(self):
        if not self.may_write():
            return
        parts, _ = self.route()
        if parts[:2] == ["api", "schedules"] and len(parts) == 3 and is_date(parts[2]):
            try:
                remove_schedule(parts[2])
            except OSError as e:
                return self.fail(500, f"Could not remove the schedule: {e}")
            return self.reply_json({})
        if parts[:2] != ["api", "courses"] or len(parts) != 3:
            return self.fail(404, "not found")
        folder = self.course_folder(parts[2])
        if not folder:
            return
        try:
            remove_course(folder)
        except (OSError, ValueError) as e:
            return self.fail(500, f"Could not remove the course: {e}")
        self.reply_json({})


def main():
    parser = argparse.ArgumentParser(description="Crammer: local exam-preparation planner")
    parser.add_argument("--port", type=int, default=8377)
    parser.add_argument("--no-open", action="store_true", help="do not open a browser window")
    parser.add_argument("--data", type=Path, help="keep the data in this folder instead of ./data")
    args = parser.parse_args()

    if args.data:
        global DATA, COURSES, ARCHIVE, STATE, BACKUPS, TRASH, SCHEDULES
        DATA = args.data.resolve()
        COURSES, ARCHIVE = DATA / "courses", DATA / "archive"
        STATE, BACKUPS, TRASH = DATA / "state.json", DATA / "backups", DATA / "trash"
        SCHEDULES = DATA / "schedules"
    init_data()
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError as e:
        sys.exit(f"Cannot listen on port {args.port} ({e}). Is Crammer already running? Try --port.")
    url = f"http://localhost:{args.port}"
    print(f"Crammer is running at {url}  (Ctrl+C to stop)")
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
