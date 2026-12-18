"""Count the pages of a PDF that actually have to be read.

Blank pages and pages with only a few sentences (title pages, chapter
dividers, "this page intentionally left blank") are left out.

    python tools/count_pages.py book.pdf
    python tools/count_pages.py book.pdf --pages 13-41 --pages 42-80   # one line per chapter
    python tools/count_pages.py book.pdf -v                           # verdict for every page
    python tools/count_pages.py slides.pdf --min-words 0              # slides: every slide counts

Page numbers are positions in the PDF file (first page = 1), not the numbers
printed on the pages. Needs pypdf:  pip install pypdf
"""

import argparse
import sys

DEFAULT_MIN_WORDS = 60  # roughly "more than three sentences"


def has_image(page):
    try:
        xobjects = page["/Resources"].get("/XObject")
        if xobjects is None:
            return False
        return any(x.get_object().get("/Subtype") == "/Image" for x in xobjects.get_object().values())
    except Exception:
        return False


def judge(page, min_words):
    """Return (words, verdict); verdict is 'read', 'blank', 'short' or 'scan'."""
    words = len((page.extract_text() or "").split())
    if words >= min_words:
        return words, "read"
    if words == 0:
        # No text at all: either an empty page or a scanned one we cannot judge.
        return words, "scan" if has_image(page) else "blank"
    return words, "short"


def parse_range(text, total):
    try:
        first, _, last = text.partition("-")
        first, last = int(first), int(last or first)
    except ValueError:
        raise argparse.ArgumentTypeError(f"not a page range: {text!r} (use e.g. 13-41)")
    if not 1 <= first <= last <= total:
        raise argparse.ArgumentTypeError(f"range {text} is outside the file, which has {total} pages")
    return first, last


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pdf")
    parser.add_argument("--pages", action="append", metavar="A-B", help="only this range; may be repeated")
    parser.add_argument("--min-words", type=int, default=DEFAULT_MIN_WORDS,
                        help=f"pages with fewer words are not counted (default {DEFAULT_MIN_WORDS})")
    parser.add_argument("-v", "--verbose", action="store_true", help="list every page")
    args = parser.parse_args()

    try:
        from pypdf import PdfReader
    except ImportError:
        sys.exit("This tool needs pypdf:  pip install pypdf")

    reader = PdfReader(args.pdf)
    total = len(reader.pages)
    try:
        ranges = [parse_range(r, total) for r in args.pages] if args.pages else [(1, total)]
    except argparse.ArgumentTypeError as e:
        sys.exit(str(e))

    scans = 0
    for first, last in ranges:
        tally = {"read": 0, "blank": 0, "short": 0, "scan": 0}
        for number in range(first, last + 1):
            words, verdict = judge(reader.pages[number - 1], args.min_words)
            tally[verdict] += 1
            if args.verbose:
                note = {"read": "", "blank": "skipped, blank", "short": "skipped, too little text",
                        "scan": "counted, image without text"}[verdict]
                print(f"  p. {number:<5}{words:>5} words  {note}".rstrip())
        # A scanned page cannot be judged, so it counts.
        counted = tally["read"] + tally["scan"]
        scans += tally["scan"]
        print(f"pages {first}-{last}: {counted} to read of {last - first + 1} "
              f"({tally['blank']} blank, {tally['short']} with fewer than {args.min_words} words)")
    if scans:
        print(f"warning: {scans} pages are images without a text layer (scans?). "
              "They were counted as pages to read; check them by eye.", file=sys.stderr)


if __name__ == "__main__":
    main()
