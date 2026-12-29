"""
Listing pages: put a lesson's card on its group or subject page, and create a new group page.

The older card style (".lesson-card" between LESSON_CARDS markers) is handled here; the grid style in grade_page.py.
"""

import os
import re

from modules import common
from modules.grade_page import is_grid_style_index, upsert_grid_lesson_card
from modules.lesson_paths import group_dir, group_display_name, group_index_path, group_url_path

def _lesson_card_pattern(lesson_slug, subject_slug=None):
    """Match a lesson card by its href, accepting both the current relative
    form (href="./lesson-slug/") and the legacy absolute form
    (href="/subject-slug/lesson-slug/") so old, not-yet-regenerated subject
    index pages still work with delete/recover/update."""
    rel = r'href="\./{}/"'.format(re.escape(lesson_slug))
    if subject_slug:
        legacy = r'href="/{}/{}/"'.format(re.escape(subject_slug), re.escape(lesson_slug))
        href = "(?:{}|{})".format(rel, legacy)
    else:
        href = rel
    return r'\s*(<a class="lesson-card frame" {}>.*?</a>)\s*'.format(href)


def _extract_lesson_card(content, lesson_slug, subject_slug=None):
    """Pull a lesson's <a class="lesson-card"...> block out of a group/
    subject index.html content between the LESSON_CARDS markers, returning
    (content_with_card_removed, exact_card_markup_or_None). Keeping the
    exact markup (not reconstructing it later) is what lets recovery
    restore the card byte-for-byte instead of guessing at its fields."""
    start_marker = "<!-- LESSON_CARDS_START -->"
    end_marker = "<!-- LESSON_CARDS_END -->"
    if start_marker not in content or end_marker not in content:
        return content, None
    before = content.split(start_marker)[0]
    after = content.split(end_marker)[1]
    middle = content.split(start_marker)[1].split(end_marker)[0]
    pattern = _lesson_card_pattern(lesson_slug, subject_slug)
    m = re.search(pattern, middle, re.DOTALL)
    card_markup = m.group(1) if m else None
    new_middle = re.sub(pattern, "\n", middle, flags=re.DOTALL)
    new_content = before + start_marker + "\n" + new_middle.strip("\n") + "\n" + end_marker + after
    return new_content, card_markup


def create_group(site_root, subject_slug, group_relpath, group_title, group_lede):
    """Create a new nested group folder (e.g. 'baccalaureate/grade-3-secondary')
    with its own self-contained index.html + style.css. Raises FileExistsError
    if that folder already has an index.html (won't overwrite silently)."""
    if not group_relpath:
        raise ValueError("group_relpath is required to create a new group")
    gdir = group_dir(site_root, subject_slug, group_relpath)
    index_path = os.path.join(gdir, "index.html")
    if os.path.exists(index_path):
        raise FileExistsError(index_path)
    os.makedirs(gdir, exist_ok=True)

    group_slug = group_relpath.split("/")[-1]
    index_html = common.load_template("group_index.html")
    index_html = (index_html
                  .replace("{{GROUP_TITLE}}", group_title)
                  .replace("{{GROUP_LEDE}}", group_lede)
                  .replace("{{GROUP_SLUG}}", group_slug)
                  .replace("{{GROUP_URL_PATH}}", group_url_path(subject_slug, group_relpath))
                  .replace("{{ABOUT_BLOCK}}", ""))
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(index_html)

    style_css = common.load_asset_template("group_style.css")
    with open(os.path.join(gdir, "style.css"), "w", encoding="utf-8") as f:
        f.write(style_css)

    return gdir


def upsert_lesson_card(site_root, subject_slug, group_relpath, lesson_slug, lesson_title, lesson_desc,
                        question_count=None, section=None):
    """Single entry point quiz_tab._generate() calls after writing a
    lesson's files: figures out whether the target group index.html is
    grid-style or legacy-style and inserts/updates the card accordingly.
    Creates the group's index.html + style.css first if this is a brand
    new nested group that doesn't exist on disk yet (legacy style only —
    grid-style group pages are hand-built, so a missing one is an error
    the caller should surface, not silently paper over)."""
    index_path = group_index_path(site_root, subject_slug, group_relpath)

    if os.path.exists(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            content = f.read()
        if is_grid_style_index(content):
            upsert_grid_lesson_card(index_path, lesson_slug, lesson_title, lesson_desc, section)
            return "grid"

    # legacy style (flat subject root like english/math, or a nested group
    # that was created through this app rather than hand-built)
    if not group_relpath:
        subject_title = dict(common.SUBJECTS).get(subject_slug, subject_slug.title())
        _upsert_legacy_subject_card(index_path, subject_slug, subject_title, lesson_slug,
                                     lesson_title, lesson_desc, question_count or 0)
    else:
        if not os.path.exists(index_path):
            create_group(site_root, subject_slug, group_relpath,
                          group_display_name(group_relpath), "")
        _upsert_legacy_group_card(index_path, subject_slug, lesson_slug, lesson_title,
                                   lesson_desc, question_count or 0)
    return "legacy"


def _legacy_lesson_card_markup(subject_slug, lesson_slug, lesson_title, lesson_desc, question_count):
    card = common.load_template("lesson_card.html")
    return (card
            .replace("{{SUBJECT_SLUG}}", subject_slug)
            .replace("{{LESSON_SLUG}}", lesson_slug)
            .replace("{{LESSON_TITLE}}", lesson_title)
            .replace("{{LESSON_DESC}}", lesson_desc)
            .replace("{{QUESTION_COUNT}}", str(question_count)))


def _upsert_legacy_subject_card(index_path, subject_slug, subject_title, lesson_slug, lesson_title,
                                 lesson_desc, question_count):
    card = _legacy_lesson_card_markup(subject_slug, lesson_slug, lesson_title, lesson_desc, question_count)
    start_marker = "<!-- LESSON_CARDS_START -->"
    end_marker = "<!-- LESSON_CARDS_END -->"

    if os.path.exists(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            content = f.read()
        if start_marker in content and end_marker in content:
            before = content.split(start_marker)[0]
            after = content.split(end_marker)[1]
            middle = content.split(start_marker)[1].split(end_marker)[0]
            middle = re.sub(_lesson_card_pattern(lesson_slug, subject_slug), "\n", middle, flags=re.DOTALL)
            new_middle = middle.rstrip() + "\n" + card
            new_content = before + start_marker + "\n" + new_middle + end_marker + after
            with open(index_path, "w", encoding="utf-8") as f:
                f.write(new_content)
            return
        raise ValueError(index_path + " exists but has no LESSON_CARDS_START/END markers.")

    os.makedirs(os.path.dirname(index_path), exist_ok=True)
    subj = common.load_template("subject_index.html")
    subj = (subj
            .replace("{{SUBJECT_TITLE}}", subject_title)
            .replace("{{SUBJECT_SLUG}}", subject_slug)
            .replace("{{SUBJECT_LEDE}}", "{} lessons, quizzes, and assignments.".format(subject_title))
            .replace("{{DWG_NO}}", "01")
            .replace("{{ABOUT_BLOCK}}", ""))
    subj = subj.replace(start_marker + "\n" + end_marker, start_marker + "\n" + card + end_marker)
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(subj)


def _upsert_legacy_group_card(index_path, subject_slug, lesson_slug, lesson_title, lesson_desc, question_count):
    card = _legacy_lesson_card_markup(subject_slug, lesson_slug, lesson_title, lesson_desc, question_count)
    start_marker = "<!-- LESSON_CARDS_START -->"
    end_marker = "<!-- LESSON_CARDS_END -->"
    with open(index_path, "r", encoding="utf-8") as f:
        content = f.read()
    if start_marker not in content or end_marker not in content:
        raise ValueError(index_path + " has no LESSON_CARDS_START/END markers.")
    before = content.split(start_marker)[0]
    after = content.split(end_marker)[1]
    middle = content.split(start_marker)[1].split(end_marker)[0]
    middle = re.sub(_lesson_card_pattern(lesson_slug), "\n", middle, flags=re.DOTALL)
    new_middle = middle.rstrip() + "\n" + card
    new_content = before + start_marker + "\n" + new_middle + end_marker + after
    with open(index_path, "w", encoding="utf-8") as f:
        f.write(new_content)
