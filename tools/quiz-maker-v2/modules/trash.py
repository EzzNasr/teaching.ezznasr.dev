"""
Deleting a lesson without losing it: its folder moves to _deleted-lessons/ next to the site, and can be put back.
"""

import os
import re
import shutil
import time

from modules.grade_page import _GRID_CONTAINER_RE, is_grid_style_index, normalize_grid_index, remove_grid_lesson_card
from modules.lesson_paths import group_dir, group_index_path
from modules.listing_pages import _extract_lesson_card

def delete_lesson(site_root, subject_slug, group_relpath, lesson_slug):
    """Remove a lesson's card from its group/subject index and move its
    folder OUT of the site — into a `_deleted-lessons/` folder that sits
    next to (not inside) site_root, so it never gets published, but
    nothing is permanently erased on disk. The exact card markup is
    stashed inside the moved folder (`_card.html`) so recover_lesson() can
    restore it byte-for-byte. Returns the path it was moved to.

    Note: this only touches local files. Anything already uploaded via
    the Attachment Maker's Drive bridge stays in Drive untouched — delete
    those there separately if you want them gone too.
    """
    lesson_dir = os.path.join(group_dir(site_root, subject_slug, group_relpath), lesson_slug)
    if not os.path.isdir(lesson_dir):
        raise FileNotFoundError(lesson_dir)

    index_path = group_index_path(site_root, subject_slug, group_relpath)
    card_markup = None
    if os.path.exists(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            content = f.read()
        if is_grid_style_index(content):
            card_markup = remove_grid_lesson_card(index_path, lesson_slug)
        else:
            new_content, card_markup = _extract_lesson_card(content, lesson_slug, subject_slug)
            with open(index_path, "w", encoding="utf-8") as f:
                f.write(new_content)

    trash_root = os.path.join(os.path.dirname(os.path.abspath(site_root)), "_deleted-lessons")
    os.makedirs(trash_root, exist_ok=True)
    group_enc = group_relpath.replace("/", "~") if group_relpath else "_"
    dest_name = "{}__{}__{}__{}".format(subject_slug, group_enc, lesson_slug, time.strftime("%Y%m%d-%H%M%S"))
    dest = os.path.join(trash_root, dest_name)
    shutil.move(lesson_dir, dest)

    if card_markup:
        with open(os.path.join(dest, "_card.html"), "w", encoding="utf-8") as f:
            f.write(card_markup)

    return dest


def _trash_root(site_root):
    return os.path.join(os.path.dirname(os.path.abspath(site_root)), "_deleted-lessons")


def list_deleted_lessons(site_root):
    """List entries in _deleted-lessons/, newest first. Each entry:
    {"name": <trash-folder-name>, "dir": <full path>, "subject": ...,
    "lesson": ..., "deleted_at": "YYYY-MM-DD HH:MM:SS" or ""}."""
    trash_root = _trash_root(site_root)
    if not os.path.isdir(trash_root):
        return []
    out = []
    for name in sorted(os.listdir(trash_root), reverse=True):
        full = os.path.join(trash_root, name)
        if not os.path.isdir(full):
            continue
        parts = name.split("__")
        group_relpath = ""
        if len(parts) == 4:
            subject_slug, group_enc, lesson_slug, stamp = parts
            group_relpath = "" if group_enc == "_" else group_enc.replace("~", "/")
        elif len(parts) == 3:
            # legacy trash entries created before group support existed
            subject_slug, lesson_slug, stamp = parts
        else:
            subject_slug, lesson_slug, stamp = "?", name, ""
        if stamp:
            try:
                deleted_at = time.strftime("%Y-%m-%d %H:%M:%S", time.strptime(stamp, "%Y%m%d-%H%M%S"))
            except ValueError:
                deleted_at = stamp
        else:
            deleted_at = ""
        out.append({"name": name, "dir": full, "subject": subject_slug, "group": group_relpath,
                     "lesson": lesson_slug, "deleted_at": deleted_at})
    return out


def recover_lesson(site_root, trash_dir_name):
    """Move a trashed lesson folder back into the site and, if a stashed
    `_card.html` sidecar exists, re-insert its exact original card into
    the subject index. Returns (subject_slug, lesson_slug).
    Raises FileExistsError if a lesson already occupies that slot."""
    trash_root = _trash_root(site_root)
    src = os.path.join(trash_root, trash_dir_name)
    if not os.path.isdir(src):
        raise FileNotFoundError(src)
    parts = trash_dir_name.split("__")
    if len(parts) == 4:
        subject_slug, group_enc, lesson_slug, _stamp = parts
        group_relpath = "" if group_enc == "_" else group_enc.replace("~", "/")
    elif len(parts) == 3:
        # legacy trash entries created before group support existed
        subject_slug, lesson_slug, _stamp = parts
        group_relpath = ""
    else:
        raise ValueError("Unrecognized trash folder name: " + trash_dir_name)

    dest_dir = os.path.join(group_dir(site_root, subject_slug, group_relpath), lesson_slug)
    if os.path.exists(dest_dir):
        raise FileExistsError(dest_dir)

    card_sidecar = os.path.join(src, "_card.html")
    card_markup = None
    if os.path.exists(card_sidecar):
        with open(card_sidecar, "r", encoding="utf-8") as f:
            card_markup = f.read()

    os.makedirs(group_dir(site_root, subject_slug, group_relpath), exist_ok=True)
    shutil.move(src, dest_dir)

    moved_sidecar = os.path.join(dest_dir, "_card.html")
    if os.path.exists(moved_sidecar):
        os.remove(moved_sidecar)  # don't leave our bookkeeping file inside the live lesson folder

    if card_markup:
        index_path = group_index_path(site_root, subject_slug, group_relpath)
        if os.path.exists(index_path):
            with open(index_path, "r", encoding="utf-8") as f:
                content = f.read()
            if is_grid_style_index(content):
                m = _GRID_CONTAINER_RE.search(content)
                if m:
                    open_tag, cards_block, close_tag = m.group(1), m.group(2), m.group(3)
                    rebuilt = cards_block.rstrip("\n ") + "\n" + card_markup + "\n"
                    new_content = content[:m.start()] + open_tag + "\n" + rebuilt + close_tag + content[m.end():]
                    with open(index_path, "w", encoding="utf-8") as f:
                        f.write(new_content)
                    normalize_grid_index(index_path)      # back under its own section and number
            else:
                start_marker = "<!-- LESSON_CARDS_START -->"
                end_marker = "<!-- LESSON_CARDS_END -->"
                if start_marker in content and end_marker in content:
                    before = content.split(start_marker)[0]
                    after = content.split(end_marker)[1]
                    middle = content.split(start_marker)[1].split(end_marker)[0]
                    new_middle = middle.rstrip("\n ") + "\n" + card_markup + "\n"
                    new_content = before + start_marker + "\n" + new_middle + end_marker + after
                    with open(index_path, "w", encoding="utf-8") as f:
                        f.write(new_content)

    return subject_slug, lesson_slug


def purge_deleted_lessons(site_root, older_than_days=None):
    """Permanently erase entries from _deleted-lessons/. With
    older_than_days set, only entries older than that survive the cut;
    with it left None, everything in the trash is purged. Returns the
    list of trash-folder names that were removed."""
    trash_root = _trash_root(site_root)
    if not os.path.isdir(trash_root):
        return []
    cutoff = time.time() - older_than_days * 86400 if older_than_days else None
    removed = []
    for name in os.listdir(trash_root):
        full = os.path.join(trash_root, name)
        if not os.path.isdir(full):
            continue
        if cutoff is not None and os.path.getmtime(full) > cutoff:
            continue
        shutil.rmtree(full)
        removed.append(name)
    return removed
