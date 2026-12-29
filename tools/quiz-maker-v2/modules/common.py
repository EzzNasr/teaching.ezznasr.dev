#!/usr/bin/env python3
"""
common.py - settings every part of the app needs: where the app and the site are, the subjects and submission types,
the config file, page templates, the site's name and the SEO step.

Everything else that was once here now has its own module; see _MOVED at the bottom.
"""

import importlib
import json
import os
import re
import sys

from modules import teacher_mode  # noqa: F401  (tests reach it as common.teacher_mode)

# --------------------------------------------------------------------------


def _is_frozen():
    return getattr(sys, "frozen", False)


if _is_frozen():
    EXE_DIR = os.path.dirname(os.path.abspath(sys.executable))
    TEMPLATES_BASE = getattr(sys, "_MEIPASS", EXE_DIR)
else:
    # this file lives in <app_root>/modules/common.py — app root is one up
    EXE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    TEMPLATES_BASE = EXE_DIR

TEMPLATES_DIR = os.path.join(TEMPLATES_BASE, "templates")
ASSETS_TEMPLATES_DIR = os.path.join(TEMPLATES_BASE, "assets_templates")
CONFIG_PATH = os.path.join(EXE_DIR, "quiz_maker_config.json")

# Known-good absolute fallback for the site root, used only if the relative
# search below can't find it (e.g. the app got moved somewhere unrelated).
ABS_FALLBACK_SITE_ROOT = r"D:\projects\teaching-site-new\teaching.ezznasr.dev"

SUBJECTS = [("programming", "Programming"), ("english", "English"), ("math", "Math"), ("science", "Science")]

SUBMIT_MODES = [
    ("text", "Paste text"),
    ("url", "Link (URL)"),
    ("file", "File upload"),
    ("both", "Link or file upload"),
    ("graded", "Graded questions (auto-marked)"),
]
# A new assignment starts as graded questions; the teacher can still pick "Paste text" etc.
DEFAULT_SUBMIT_MODE = "graded"


def submit_mode_label(slug):
    return next((label for s, label in SUBMIT_MODES if s == slug), SUBMIT_MODES[0][1])


def is_valid_site_root(path):
    """A real teaching-site root has an assets/ folder and a CNAME file."""
    if not path or not os.path.isdir(path):
        return False
    return os.path.isdir(os.path.join(path, "assets")) and os.path.exists(os.path.join(path, "CNAME"))


def find_site_root_relative():
    """Look near the running exe/script for the site folder: itself, its
    parent, its grandparent, and one level of subfolders under each."""
    seen = set()
    bases = [EXE_DIR, os.path.dirname(EXE_DIR), os.path.dirname(os.path.dirname(EXE_DIR))]
    for base in bases:
        if not base or base in seen or not os.path.isdir(base):
            continue
        seen.add(base)
        if is_valid_site_root(base):
            return base
        try:
            for name in os.listdir(base):
                sub = os.path.join(base, name)
                if is_valid_site_root(sub):
                    return sub
        except OSError:
            pass
    return None


def resolve_site_root(configured):
    """relative (near the app) -> absolute fallback -> not found, in that order."""
    if is_valid_site_root(configured):
        return configured, "config"
    found = find_site_root_relative()
    if found:
        return found, "relative"
    if is_valid_site_root(ABS_FALLBACK_SITE_ROOT):
        return ABS_FALLBACK_SITE_ROOT, "absolute-fallback"
    return None, "not-found"


def slugify(text):
    text = text.strip().lower()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    return text.strip("-")


SEO_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "seo"))


def site_name():
    """The one place the site's name lives: tools/seo/seo_config.json -> "site_name"."""
    try:
        with open(os.path.join(SEO_DIR, "seo_config.json"), "r", encoding="utf-8") as f:
            return json.load(f).get("site_name") or "Handasa"
    except Exception:
        return "Handasa"


def run_seo_build(site_root):
    """Re-stamp titles/meta/robots/JSON-LD on every page and rewrite sitemap.xml.
    Called after the Quiz/Assignment makers save a lesson so new pages are never
    published without SEO. Never raises: a failure here must not block saving."""
    try:
        import importlib.util
        spec = importlib.util.spec_from_file_location("seo_build", os.path.join(SEO_DIR, "seo_build.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        mod.run(site_root, quiet=True)
        return True
    except Exception as e:  # pragma: no cover - best effort
        print("SEO build skipped:", e)
        return False


def load_template(name):
    path = os.path.join(TEMPLATES_DIR, name)
    with open(path, "r", encoding="utf-8") as f:
        return f.read().replace("{{SITE_NAME}}", site_name())


def load_asset_template(name):
    path = os.path.join(ASSETS_TEMPLATES_DIR, name)
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def load_config():
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}
    return {}


def save_config(cfg):
    try:
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
    except Exception:
        pass


def update_config(**keys):
    """Save only these keys, on top of the file as it is NOW. The app's start-up copy must not be written back whole:
    it would wipe what a tab saved meanwhile (the WhatsApp phone's address and numbers were lost on every close)."""
    cfg = load_config()
    cfg.update(keys)
    save_config(cfg)
    return cfg


def get_drive_config(cfg):
    """Drive bridge (Apps Script Web App) settings, shared across the
    Assignment and Attachment tabs. admin_token gates privileged actions
    (attachment uploads); student assignment submissions don't need it."""
    return {
        "web_app_url": cfg.get("drive_web_app_url", ""),
        "admin_token": cfg.get("drive_admin_token", ""),
    }


def save_drive_config(cfg, web_app_url, admin_token):
    cfg["drive_web_app_url"] = web_app_url.strip()
    cfg["drive_admin_token"] = admin_token.strip()


# Names that used to be defined here and that older tests and scripts still read from `common`. They live in the
# module shown; the app itself imports them from there. Looked up only when asked for, so there is no import cycle.
_MOVED = {
    "GRADED_BULK_HELP": "bulk_parser",
    "parse_bulk_graded_questions": "bulk_parser",
    "GRID_SECTIONS": "grade_page",
    "_GRID_CONTAINER_RE": "grade_page",
    "is_grid_style_index": "grade_page",
    "lesson_position": "grade_page",
    "lesson_section": "grade_page",
    "normalize_grid_index": "grade_page",
    "remove_grid_lesson_card": "grade_page",
    "upsert_grid_lesson_card": "grade_page",
    "group_dir": "lesson_paths",
    "lesson_url_path": "lesson_paths",
    "list_existing_lessons": "lesson_paths",
    "list_lesson_groups": "lesson_paths",
    "upsert_lesson_card": "listing_pages",
    "merge_written_models": "question_data",
    "new_written_qid": "question_data",
    "split_written_models": "question_data",
    "track_class_for_group": "site_assets",
    "read_media_slot_url": "video_slots",
    "set_lesson_video": "video_slots",
    "set_lesson_video_parts": "video_slots",
    "update_media_slot": "video_slots",
    "_monitor_rects": "window_size",
    "geometry_visible": "window_size",
    "parse_geometry": "window_size",
}


def __getattr__(name):
    if name in _MOVED:
        return getattr(importlib.import_module("modules." + _MOVED[name]), name)
    raise AttributeError("module 'modules.common' has no attribute %r" % name)
