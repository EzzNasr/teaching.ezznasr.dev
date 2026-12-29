"""
Where lessons live on disk and on the site: subjects, groups (a grade or a courses folder) and lesson folders.
"""

import os

from modules.grade_page import is_grid_style_index

# --------------------------------------------------------------------------
# Lesson "groups" — a group is any listing folder inside a subject that has
# its own index.html with the LESSON_CARDS_START/END markers and houses
# lesson folders directly inside it. This is how programming/ now works:
#
#   programming/other/index.html + style.css              <- group ""      -> "other"
#   programming/baccalaureate/grade-1-secondary/index.html <- group "baccalaureate/grade-1-secondary"
#   programming/baccalaureate/grade-2-secondary/index.html <- group "baccalaureate/grade-2-secondary"
#
# Groups are discovered dynamically (nothing hardcoded), so new grades or a
# "Courses" folder for another subject show up automatically once they
# exist on disk with an index.html containing the markers.
#
# A subject can ALSO still be flat (english/, math/ today): if the subject
# root's own index.html has the markers, that's group "" (empty string =
# root), rendered with the ORIGINAL subject_index.html + shared
# /assets/base.css — unchanged behavior for subjects that were never
# restructured. Nested groups always use group_index.html + a local,
# self-contained style.css instead.
# --------------------------------------------------------------------------

LESSON_CARDS_MARKER = "<!-- LESSON_CARDS_START -->"

_SKIP_DIR_NAMES = {"assets", "_deleted-lessons", "__pycache__"}


def _dir_has_group_index(full_dir):
    index_path = os.path.join(full_dir, "index.html")
    if not os.path.exists(index_path):
        return False
    try:
        with open(index_path, "r", encoding="utf-8") as f:
            content = f.read()
    except OSError:
        return False
    return LESSON_CARDS_MARKER in content or is_grid_style_index(content)


def list_lesson_groups(site_root, subject_slug):
    """Return sorted relative paths (posix-style, '' for the subject root
    itself) of every group folder found under <site_root>/<subject_slug>/.
    A lesson folder (has quiz.html) is never itself treated as a group."""
    subject_dir = os.path.join(site_root, subject_slug)
    if not os.path.isdir(subject_dir):
        return []

    groups = []
    if _dir_has_group_index(subject_dir) and not os.path.exists(os.path.join(subject_dir, "quiz.html")):
        groups.append("")

    for dirpath, dirnames, _filenames in os.walk(subject_dir):
        dirnames[:] = [d for d in dirnames if d not in _SKIP_DIR_NAMES and not d.startswith(".")]
        rel = os.path.relpath(dirpath, subject_dir)
        if rel == ".":
            continue
        if os.path.exists(os.path.join(dirpath, "quiz.html")):
            continue  # this is a lesson folder, not a group
        if _dir_has_group_index(dirpath):
            groups.append(rel.replace(os.sep, "/"))

    return sorted(groups, key=lambda g: (g != "", g))


def group_display_name(group_relpath):
    """Human label for a group combobox, e.g. 'baccalaureate/grade-1-secondary'
    -> 'Baccalaureate / Grade 1 Secondary'; '' -> '(subject root)'."""
    if not group_relpath:
        return "(subject root)"
    parts = group_relpath.split("/")
    return " / ".join(p.replace("-", " ").title() for p in parts)


def group_dir(site_root, subject_slug, group_relpath):
    if group_relpath:
        return os.path.join(site_root, subject_slug, *group_relpath.split("/"))
    return os.path.join(site_root, subject_slug)


def group_index_path(site_root, subject_slug, group_relpath):
    return os.path.join(group_dir(site_root, subject_slug, group_relpath), "index.html")


def group_url_path(subject_slug, group_relpath):
    """Root-relative URL path (no leading/trailing slash) for a group's
    listing page, used only for canonical/meta tags and human-readable
    footer notes — actual navigation links stay relative."""
    parts = [subject_slug] + ([group_relpath] if group_relpath else [])
    return "/".join(parts)


def lesson_url_path(subject_slug, group_relpath, lesson_slug):
    return group_url_path(subject_slug, group_relpath) + "/" + lesson_slug


def list_existing_lessons(site_root, subject_slug, group_relpath=""):
    """Scan <site_root>/<subject>/<group_relpath>/ for lesson folders
    (anything containing a quiz.html), used by the Assignment/Attachment
    tabs to populate a 'pick an existing lesson' dropdown instead of
    retyping the slug. group_relpath="" scans the subject root directly
    (legacy flat subjects like english/math)."""
    scan_dir = group_dir(site_root, subject_slug, group_relpath)
    if not os.path.isdir(scan_dir):
        return []
    out = []
    try:
        for name in sorted(os.listdir(scan_dir)):
            full = os.path.join(scan_dir, name)
            if os.path.isdir(full) and os.path.exists(os.path.join(full, "quiz.html")):
                out.append(name)
    except OSError:
        pass
    return out
