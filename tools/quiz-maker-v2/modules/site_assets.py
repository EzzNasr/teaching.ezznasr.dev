"""
The site's shared files: copying assets_templates/ into the site's assets/ folder, the two style sheets every lesson
folder carries, and each group's accent colour.
"""

import difflib
import os

from modules import common
from modules.lesson_paths import group_dir, list_lesson_groups

# --------------------------------------------------------------------------
# Accent "tracks" for individual lesson pages (quiz.html/assignment.html/
# lesson_index.html). These link ONE shared /assets/base.css site-wide, so
# per-group recoloring works by stamping a class onto <body> and letting
# base.css's body.track-* rules override just the --accent/-strong/-soft
# trio (see assets_templates/base.css) — same technique the group portal
# pages already use in their own style.css, just centralized instead of
# duplicated per subject.
#
# Add an entry here any time a new group needs its own accent; anything
# not listed falls back to no class (base.css's default blue).
# --------------------------------------------------------------------------

TRACK_CLASS_BY_GROUP = {
    ("programming", "baccalaureate/grade-1-secondary"): "track-one",   # orange
    ("programming", "baccalaureate/grade-2-secondary"): "track-two",   # blue (= default)
    ("science", "preparatory/grade-3-preparatory"): "track-one",      # Science, 3rd Prep
    ("math", "preparatory/grade-3-preparatory"): "track-one",         # Math, 3rd Prep
    ("science", "secondary/grade-1-secondary"): "track-two",          # Integrated Science, 1st Secondary
}


def track_class_for_group(subject_slug, group_relpath):
    return TRACK_CLASS_BY_GROUP.get((subject_slug, group_relpath), "")


_OLD_CSS_LINK_RE = {
    "/assets/base.css": "./base.css",
    "/assets/forms.css": "./forms.css",
}


def _patch_lesson_html_css_links(lesson_dir):
    """Rewrite <link href="/assets/base.css"|"/assets/forms.css"> to the
    bundled relative ./base.css|./forms.css in any of a lesson's own HTML
    files that still use the old absolute, shared-file path — e.g. a
    lesson generated before CSS bundling existed. Safe/idempotent: files
    already using the relative path are left untouched. Returns True if
    anything was changed."""
    changed_any = False
    for html_name in ("index.html", "quiz.html", "assignment.html"):
        path = os.path.join(lesson_dir, html_name)
        if not os.path.exists(path):
            continue
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()
        original = content
        for old, new in _OLD_CSS_LINK_RE.items():
            content = content.replace('href="{}"'.format(old), 'href="{}"'.format(new))
        if content != original:
            with open(path, "w", encoding="utf-8") as f:
                f.write(content)
            changed_any = True
    return changed_any


def write_lesson_stylesheets(lesson_dir):
    """Copy base.css + forms.css straight into a lesson's own folder, so
    the lesson page is self-contained and never depends on someone
    remembering to click 'Sync site assets' to push /assets/base.css
    live. Lesson pages link these as ./base.css and ./forms.css
    (relative — works at any folder depth automatically, and unlike an
    absolute /assets/... path, also resolves when a file is opened
    directly in a browser rather than served by a webserver). Also
    patches any of the lesson's own HTML files still pointing at the old
    absolute /assets/base.css|forms.css path, so pre-existing lessons
    get fixed the moment this runs, not just newly generated ones."""
    os.makedirs(lesson_dir, exist_ok=True)
    for name in ("base.css", "forms.css"):
        content = common.load_asset_template(name)
        with open(os.path.join(lesson_dir, name), "w", encoding="utf-8") as f:
            f.write(content)
    _patch_lesson_html_css_links(lesson_dir)


def sync_all_lesson_stylesheets(site_root):
    """Re-copy the current base.css/forms.css templates into every
    existing lesson folder across every subject/group, and patch any
    old absolute /assets/base.css links in those lessons' HTML files to
    the bundled relative path. Use this after editing
    assets_templates/base.css (e.g. a new track color), or once after
    upgrading to bundled per-lesson stylesheets, so already-generated
    lessons pick up the change without regenerating one by one.

    Deliberately does its own folder scan here instead of reusing
    list_existing_lessons() — that one only counts a folder as a lesson
    if it has quiz.html (used to populate the quiz-editing dropdowns),
    which would silently skip older, content-only lessons that were
    never given a quiz. Here, anything with an index.html qualifies.
    Returns the list of lesson dirs touched."""
    touched = []
    for subject_slug, _label in common.SUBJECTS:
        groups = list_lesson_groups(site_root, subject_slug)
        if not groups:
            groups = [""]
        for group_relpath in groups:
            gdir = group_dir(site_root, subject_slug, group_relpath)
            if not os.path.isdir(gdir):
                continue
            try:
                names = sorted(os.listdir(gdir))
            except OSError:
                continue
            for name in names:
                full = os.path.join(gdir, name)
                if os.path.isdir(full) and os.path.exists(os.path.join(full, "index.html")):
                    write_lesson_stylesheets(full)
                    touched.append(full)
    return touched


def _site_asset_contents(drive_web_app_url):
    """[(filename, content)] for every file sync_site_assets writes, exactly
    as it writes them. Shared by sync_site_assets and
    preview_site_assets_changes so the "what would change" check can never
    disagree with what the sync really does."""
    out = []
    for name in ("auth.js", "quiz.js", "assign.js", "attachments.js", "video.js", "subscribe.js", "capture.js", "upload-guard.js", "math-render.js"):
        content = common.load_asset_template(name)
        content = content.replace("{{DRIVE_ENDPOINT}}", drive_web_app_url.strip())
        out.append((name, content))
    for name in ("base.css", "forms.css"):
        out.append((name, common.load_asset_template(name)))
    return out


def preview_site_assets_changes(site_root, drive_web_app_url):
    """What "Sync site assets" would do to <site_root>/assets/, WITHOUT
    writing anything: a list of (filename, "new" | "changed", lines_added,
    lines_removed), one per file that would differ. Line endings are ignored
    (Windows CRLF vs LF), so only real content differences show up.

    The point: sync overwrites assets/ from assets_templates/. A file edited
    directly in assets/ (instead of in its template) would be silently lost
    by the next sync — this makes that visible first."""
    assets_dir = os.path.join(site_root, "assets")
    changes = []
    for name, content in _site_asset_contents(drive_web_app_url):
        path = os.path.join(assets_dir, name)
        if not os.path.exists(path):
            changes.append((name, "new", len(content.splitlines()), 0))
            continue
        with open(path, "r", encoding="utf-8") as f:   # universal newlines: CRLF -> LF
            existing = f.read()
        if existing == content:
            continue
        added = removed = 0
        for line in difflib.unified_diff(existing.splitlines(), content.splitlines(), lineterm="", n=0):
            if line.startswith("+") and not line.startswith("+++"):
                added += 1
            elif line.startswith("-") and not line.startswith("---"):
                removed += 1
        changes.append((name, "changed", added, removed))
    return changes


def sync_site_assets(site_root, drive_web_app_url):
    """Write auth.js / quiz.js / assign.js / attachments.js from
    assets_templates/ into <site_root>/assets/, substituting the Drive
    bridge endpoint. Each engine carries its own el()/postToDrive() copy
    (common.js was tried as a shared home for these and rolled back —
    left in assets_templates/ unreferenced, not deleted, in case it's
    revisited later).
    Also copies the shared stylesheets (base.css, forms.css) the same
    way, kept in step with the shipped copy in assets_templates/.
    Call this after (re)configuring the Drive bridge or updating the
    generator so the live site picks up the new engine code.

    assets_templates/ is the ONLY place these files are edited — anything
    changed directly in <site_root>/assets/ is overwritten here. See
    preview_site_assets_changes() and check_asset_drift.py."""
    assets_dir = os.path.join(site_root, "assets")
    os.makedirs(assets_dir, exist_ok=True)
    written = []

    for name, content in _site_asset_contents(drive_web_app_url):
        out_path = os.path.join(assets_dir, name)
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(content)
        written.append(out_path)

    return written
