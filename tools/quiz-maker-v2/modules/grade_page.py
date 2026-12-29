"""
The lesson cards on a grade page (<div class="lessons">): sections and chapters, order, numbers, add and remove.

This is the card style of the hand-built group pages. The older style (".lesson-card" between markers) is in
listing_pages.py. Which one a page uses is detected from the page itself.
"""

import os
import re

# --------------------------------------------------------------------------
# "Grid" lesson cards — the newer visual format used by hand-built nested
# group pages (programming/baccalaureate/grade-1-secondary,
# grade-2-secondary, programming/other), which looks like:
#
#   <div class="lessons">
#   <a class="lesson" href="./slug/"><span class="number">01</span>
#     <h3>Title</h3><p>Desc</p><span class="open">Open lesson</span></a>
#   ...
#   </div></div></section>
#
# This is NOT the legacy .lesson-card.frame + LESSON_CARDS_START/END
# system (still used by flat subjects like english/math via
# subject_index.html/lesson_card.html). Detection is automatic — no
# markers to maintain by hand. The "Open lesson" label text is copied
# from whatever card already exists in the file, so Arabic vs English
# group pages each keep their own wording without the app hardcoding it.
# --------------------------------------------------------------------------

_GRID_CONTAINER_RE = re.compile(r'(<div class="lessons">)(.*?)(</div>\s*</div>\s*</section>)', re.DOTALL)
_GRID_CARD_RE = re.compile(
    r'<a class="lesson" href="\./([^/"]+)/"(?: data-section="([a-z-]+)")?>\s*'
    r'<span class="number">(\d+)</span>\s*'
    r'<h3>(.*?)</h3>\s*'
    r'<p>(.*?)</p>\s*'
    r'<span class="open">(.*?)</span>\s*</a>',
    re.DOTALL,
)


def is_grid_style_index(content):
    """True if this group index.html uses the newer '.lesson' grid card
    format instead of the legacy '.lesson-card.frame' + marker system."""
    return bool(_GRID_CONTAINER_RE.search(content)) and "lesson-card" not in content


def _parse_grid_cards(cards_block):
    return [
        {"slug": m.group(1), "section": m.group(2) or "", "number": m.group(3), "title": m.group(4),
         "desc": m.group(5), "open_label": m.group(6), "raw": m.group(0)}
        for m in _GRID_CARD_RE.finditer(cards_block)
    ]


# --- chapter sections, order and numbers -----------------------------------
# A grid index whose lessons carry chapter numbers (slug "chapter-2-lesson-3-...") is laid out BY CHAPTER, whatever order the
# lessons were created or pushed in: lessons without a chapter (an introductory session) first, then chapter 1, 2, 3 ...,
# each chapter's lessons by lesson number (ties by slug). The visible number is the position in that final order, and each
# chapter gets a heading row. A page with no chapter lessons at all (programming/other) keeps the old append-only behaviour.
_CHAPTER_SLUG_RE = re.compile(r'^chapter-(\d+)-lesson-(\d+)(?:-|$)')
_CHAPTER_TITLE_RE = re.compile(r'chap\w*\s*(\d+)', re.I)
_LESSON_TITLE_RE = re.compile(r'lesson\s*(\d+)', re.I)
# Sections that are not a chapter (Dec 2026): the owner picks one in the Quiz Maker's "Section" box and the lesson's card keeps
# it as data-section="...". They sit after the introduction and before chapter 1, in this order. id -> (English, Arabic).
GRID_SECTIONS = {
    "revisions": ("Revisions", "\u0627\u0644\u0645\u0631\u0627\u062c\u0639\u0627\u062a"),
    "practice-exams": ("Practice exams", "\u0627\u0644\u0646\u0645\u0627\u0630\u062c \u0627\u0644\u0627\u0633\u062a\u0631\u0634\u0627\u062f\u064a\u0629"),
}
_AR_ORDINALS = {1: "الأول", 2: "الثاني", 3: "الثالث", 4: "الرابع", 5: "الخامس", 6: "السادس", 7: "السابع", 8: "الثامن", 9: "التاسع", 10: "العاشر"}


def lesson_position(slug, title=""):
    """(chapter, lesson) numbers of a lesson from its slug (title as a fallback); (None, None) when it has no chapter."""
    m = _CHAPTER_SLUG_RE.match(slug or "")
    if m:
        return int(m.group(1)), int(m.group(2))
    c = _CHAPTER_TITLE_RE.search(title or "")
    if c:
        l = _LESSON_TITLE_RE.search(title or "")
        return int(c.group(1)), (int(l.group(1)) if l else 0)
    return None, None


_UNIT_QUIZ_ICON = ('<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" '
                   'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3 8-8"/>'
                   '<path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/></svg>')


def _unit_quiz_link(chapter, href):
    return ('<a class="unit-quiz" href="{h}" aria-label="Unit {n} quiz">{icon}<span>Quiz</span></a>'
            .format(h=href, n=chapter, icon=_UNIT_QUIZ_ICON))


def _chapter_heading(chapter, quiz_href=None):
    # English first (big), the Arabic name small after it (Dec 2026).
    if chapter is None:
        return ('<div class="chapter-head" role="heading" aria-level="3" id="intro">'
                '<span>Introduction</span><i lang="ar">\u0645\u0642\u062f\u0645\u0629</i></div>')
    if chapter in GRID_SECTIONS:
        return ('<div class="chapter-head" role="heading" aria-level="3" id="{}"><span>{}</span><i lang="ar">{}</i></div>'
                .format(chapter, *GRID_SECTIONS[chapter]))
    ar = "\u0627\u0644\u0641\u0635\u0644 " + _AR_ORDINALS.get(chapter, str(chapter))
    quiz = _unit_quiz_link(chapter, quiz_href) if quiz_href else ""
    return ('<div class="chapter-head" role="heading" aria-level="3" id="chapter-{n}">'
            '<span>Chapter {n}</span><i lang="ar">{ar}</i>{quiz}</div>').format(n=chapter, ar=ar, quiz=quiz)


_QUIZ_LINK_RE = re.compile(r'class="lesson-link[^"]*"\s+href="[^"]*/quiz(?:\.html)?"')


def unit_quizzes(index_path, cards):
    """{chapter: "./slug/quiz.html"} for each chapter of 2+ lessons in which exactly ONE lesson links a quiz (a unit whose only quiz is
    its exam, like 3rd Prep Science). Chapters with a quiz in several lessons (programming) get none. Read from each
    lesson's own page next to the grade page."""
    found, size = {}, {}
    base = os.path.dirname(index_path)
    for c in cards:
        chap, _ = lesson_position(c["slug"], c["title"])
        if chap is None or c.get("section") in GRID_SECTIONS:
            continue
        size[chap] = size.get(chap, 0) + 1
        try:
            with open(os.path.join(base, c["slug"], "index.html"), "r", encoding="utf-8") as f:
                html = f.read()
        except OSError:
            continue
        if _QUIZ_LINK_RE.search(html):
            found.setdefault(chap, []).append(c["slug"])
    return {ch: "./" + slugs[0] + "/quiz.html" for ch, slugs in found.items() if len(slugs) == 1 and size[ch] > 1}


def layout_grid_cards(cards, quizzes=None):
    """cards: dicts with slug/number/title/desc/open_label. Returns the inner HTML of <div class="lessons"> (cards sorted by chapter
    and lesson, renumbered, with a heading row per chapter). With no chaptered lesson the cards are left in the given order.
    A card with a section (GRID_SECTIONS) goes under that section's heading, whatever chapter its name mentions."""
    pos = [(c["section"], 0) if c.get("section") in GRID_SECTIONS else lesson_position(c["slug"], c["title"]) for c in cards]
    chaptered = any(p[0] is not None for p in pos)
    items = list(zip(cards, pos))
    if chaptered:
        num = lambda c: int(c["number"]) if str(c["number"]).isdigit() else 0
        intro = sorted([cp for cp in items if cp[1][0] is None], key=lambda cp: (num(cp[0]), cp[0]["slug"]))   # keep their current order
        named = sorted([cp for cp in items if cp[1][0] in GRID_SECTIONS],
                       key=lambda cp: (list(GRID_SECTIONS).index(cp[1][0]), num(cp[0]), cp[0]["slug"]))
        chap = sorted([cp for cp in items if isinstance(cp[1][0], int)], key=lambda cp: (cp[1][0], cp[1][1] or 0, cp[0]["slug"]))
        items = intro + named + chap
        width = max([len(str(c["number"])) for c in cards] + [len(str(len(cards)))])
    out, last = [], object()
    for n, (c, (chap, _les)) in enumerate(items, 1):
        if chaptered and chap != last:
            out.append(_chapter_heading(chap, (quizzes or {}).get(chap))); last = chap
        num = str(n).zfill(width) if chaptered else str(c["number"])
        out.append('<a class="lesson" href="./{slug}/"{section}><span class="number">{num}</span>'
                   '<h3>{title}</h3><p>{desc}</p><span class="open">{open_label}</span></a>'.format(
                       slug=c["slug"], section=' data-section="{}"'.format(c["section"]) if c.get("section") else "", num=num, title=c["title"], desc=c["desc"], open_label=c["open_label"]))
    return "\n".join(out) + "\n"


def _write_grid_index(content, m, cards, index_path=None):
    quizzes = unit_quizzes(index_path, cards) if index_path else None
    return content[:m.start()] + m.group(1) + "\n" + layout_grid_cards(cards, quizzes) + m.group(3) + content[m.end():]


def lesson_section(index_path, lesson_slug):
    """The section id ("revisions"...) on a lesson's card, "" when it has none (it goes by its chapter)."""
    try:
        with open(index_path, "r", encoding="utf-8") as f:
            m = _GRID_CONTAINER_RE.search(f.read())
    except OSError:
        return ""
    return next((c["section"] for c in _parse_grid_cards(m.group(2)) if c["slug"] == lesson_slug), "") if m else ""


def upsert_grid_lesson_card(index_path, lesson_slug, lesson_title, lesson_desc, section=None):
    """Insert or update a lesson's card in a grid-style group index.html, then lay the whole list out again (chapter sections,
    order, numbers; see layout_grid_cards). section: an id of GRID_SECTIONS, "" = by chapter, None = leave it as it is.
    Raises ValueError if the file isn't grid-style / the container can't be found."""
    if section and section not in GRID_SECTIONS:
        raise ValueError("Unknown section: " + section)
    with open(index_path, "r", encoding="utf-8") as f:
        content = f.read()
    m = _GRID_CONTAINER_RE.search(content)
    if not m:
        raise ValueError('No <div class="lessons">...</div></div></section> block found in ' + index_path)
    cards = _parse_grid_cards(m.group(2))
    open_label = cards[0]["open_label"] if cards else "Open lesson"
    existing = next((c for c in cards if c["slug"] == lesson_slug), None)
    if existing:
        existing["title"], existing["desc"] = lesson_title, lesson_desc
        if section is not None:
            existing["section"] = section
    else:
        width = max((len(c["number"]) for c in cards), default=2)
        next_n = max((int(c["number"]) for c in cards), default=0) + 1
        cards.append({"slug": lesson_slug, "section": section or "", "number": str(next_n).zfill(width), "title": lesson_title, "desc": lesson_desc, "open_label": open_label})
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(_write_grid_index(content, m, cards, index_path))


def normalize_grid_index(index_path):
    """Re-lay-out an existing grid index (sections, order, numbers) without adding anything. True if the file changed."""
    with open(index_path, "r", encoding="utf-8") as f:
        content = f.read()
    m = _GRID_CONTAINER_RE.search(content)
    if not m:
        return False
    cards = _parse_grid_cards(m.group(2))
    if not cards:
        return False
    new = _write_grid_index(content, m, cards, index_path)
    if new == content:
        return False
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(new)
    return True


def remove_grid_lesson_card(index_path, lesson_slug):
    """Remove a lesson's card from a grid-style group index.html (the rest is laid out again, so numbers stay consecutive).
    Returns the removed card's raw markup (stashed for trash recovery), or None if no matching card was found."""
    if not os.path.exists(index_path):
        return None
    with open(index_path, "r", encoding="utf-8") as f:
        content = f.read()
    m = _GRID_CONTAINER_RE.search(content)
    if not m:
        return None
    cards = _parse_grid_cards(m.group(2))
    removed = next((c for c in cards if c["slug"] == lesson_slug), None)
    if not removed:
        return None
    remaining = [c for c in cards if c["slug"] != lesson_slug]
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(_write_grid_index(content, m, remaining, index_path))
    return removed["raw"]
