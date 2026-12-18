"""Crammer: a local exam-preparation planner.

    python server.py            # serves http://localhost:8377 and opens it
    python server.py --no-open  # do not open a browser
    python server.py --port 9000
    python server.py --data some/other/folder

Every course has a folder data/courses/<id>/ with its content in course.json
and the uploaded course material in material/. Exams, blocked days, study days
and progress are in data/state.json. Only the standard library is used.
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import threading
import unicodedata
import webbrowser
import zipfile
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
EXAMPLES = ROOT / "examples"
DATA = ROOT / "data"
COURSES = DATA / "courses"
STATE = DATA / "state.json"
BACKUPS = DATA / "backups"
TRASH = DATA / "trash"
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
    for folder in COURSES.iterdir():
        if folder.is_dir():
            (folder / "material").mkdir(exist_ok=True)
    if STATE.exists():
        BACKUPS.mkdir(exist_ok=True)
        target = BACKUPS / f"state-{date.today().isoformat()}.json"
        if not target.exists():
            shutil.copy(STATE, target)
        for old in sorted(BACKUPS.glob("state-*.json"))[:-KEEP_BACKUPS]:
            old.unlink()


def check_course(course):
    """Raise ValueError if a course file does not have the expected shape."""
    if not isinstance(course, dict):
        raise ValueError("top level must be an object")
    for key in ("id", "name"):
        if not isinstance(course.get(key), str) or not course[key]:
            raise ValueError(f'missing "{key}"')
    if not isinstance(course.get("chapters"), list):
        raise ValueError('missing "chapters"')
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
        for ex in ch["exercises"]:
            if not isinstance(ex, dict) or not isinstance(ex.get("id"), str) or not isinstance(ex.get("label"), str):
                raise ValueError(f'chapter {ch["id"]}: every exercise needs "id" and "label"')
            if ex["id"] in seen:
                raise ValueError(f'duplicate exercise id "{ex["id"]}"')
            seen.add(ex["id"])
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


def load_courses():
    """All courses, oldest first, so that a new course appears last."""
    courses, errors = [], []
    for folder in sorted(p for p in COURSES.iterdir() if p.is_dir()):
        try:
            raw = (folder / "course.json").read_bytes()
            course = json.loads(raw.decode("utf-8-sig"))
            if isinstance(course, dict):
                course["id"] = folder.name  # the folder name is the id
            check_course(course)
            course["meta"] = course_meta(folder, raw)
            course["meta"]["created"] = created_at(folder, course)
            courses.append(course)
        except FileNotFoundError:
            errors.append(f"{folder.name}: there is no course.json in this folder")
        except (ValueError, OSError) as e:
            errors.append(f"{folder.name}/course.json: {e}")
    courses.sort(key=lambda c: c["meta"]["created"])
    return courses, errors


def write_course(folder, course, expected_rev=None):
    """Write course.json. Returns its new revision, or None if the file changed since `expected_rev`."""
    with LOCK:
        target = folder / "course.json"
        if expected_rev is not None and target.exists() and digest(target.read_bytes()) != expected_rev:
            return None
        course = {"id": folder.name, **{k: v for k, v in course.items() if k not in ("id", "meta")}}
        check_course(course)
        raw = json.dumps(course, indent=2, ensure_ascii=False).encode("utf-8")
        tmp = target.with_suffix(".tmp")
        tmp.write_bytes(raw)
        os.replace(tmp, target)
        return digest(raw)


def create_course(name, color):
    slug = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", slug.lower()).strip("-")[:40].strip("-") or "course"
    if slug in WINDOWS_RESERVED:
        slug = f"course-{slug}"
    cid, n = slug, 2
    while (COURSES / cid).exists():
        cid, n = f"{slug}-{n}", n + 1
    folder = COURSES / cid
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
        for block in state.get("blocked", {}).values():
            if block.get("courseId") == cid:
                del block["courseId"]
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
        folder = COURSES / cid
        if not cid or cid in (".", "..") or "/" in cid or "\\" in cid or not folder.is_dir():
            self.fail(404, "no such course")
            return None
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
            return self.reply_json({"courses": courses, "errors": errors, "state": state, "root": str(ROOT),
                                    "restart": source_digest() != STARTED_FROM})
        parts, _ = self.route()
        if parts[0] == "material":
            return self.send_material(parts[1:])
        target = (WEB / (path.lstrip("/") or "index.html")).resolve()
        if not target.is_relative_to(WEB) or not target.is_file():
            return self.reply(404, b"not found")
        self.reply(200, target.read_bytes(), MIME.get(target.suffix, "application/octet-stream"))

    def send_material(self, parts):
        """A file from a course's material folder: /material/<course id>/<path in the folder>."""
        cid = parts[0] if len(parts) > 1 else ""
        if cid in ("", ".", "..") or "/" in cid or "\\" in cid:
            return self.reply(404, b"not found")
        folder = (COURSES / cid / "material").resolve()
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
        except ValueError as e:
            return self.fail(400, str(e))
        self.fail(404, "not found")

    def receive_material(self, folder, name):
        """Store an uploaded file in the material folder; a zip archive is unpacked."""
        name = Path(name.replace("\\", "/")).name
        if not name or name.startswith("."):
            return self.fail(400, "the file needs a name")
        folder.mkdir(exist_ok=True)
        part = folder / (name + ".part")
        try:
            left = int(self.headers.get("Content-Length", 0))
            with open(part, "wb") as out:
                while left > 0:
                    chunk = self.rfile.read(min(left, 1 << 20))
                    if not chunk:
                        raise OSError("the upload was cut off")
                    out.write(chunk)
                    left -= len(chunk)
            if name.lower().endswith(".zip"):
                # extractall drops absolute paths and ".." from member names.
                with zipfile.ZipFile(part) as archive:
                    archive.extractall(folder / name[:-4])
                part.unlink()
            else:
                os.replace(part, folder / name)
        except (OSError, zipfile.BadZipFile) as e:
            part.unlink(missing_ok=True)
            reason = "it is not a valid zip file" if isinstance(e, zipfile.BadZipFile) else str(e)
            return self.fail(400, f"Could not store {name}: {reason}")
        self.reply_json(material_meta(folder))

    def do_DELETE(self):
        if not self.may_write():
            return
        parts, _ = self.route()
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
        global DATA, COURSES, STATE, BACKUPS, TRASH
        DATA = args.data.resolve()
        COURSES, STATE, BACKUPS, TRASH = DATA / "courses", DATA / "state.json", DATA / "backups", DATA / "trash"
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
