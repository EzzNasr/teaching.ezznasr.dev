"""
The video box on a generated page (<div class="media-slot">), and saving a lesson's video.

A lesson page, assignment page or quiz page holds one such box: either a placeholder or an <iframe> embed. Every place
that takes a video URL goes through here, so they all behave the same.
"""

import os
import re

from modules import drive_bridge, teacher_mode

MEDIA_SLOT_RE = re.compile(r'(<div class="media-slot">)(.*?)(</div>)', re.DOTALL)
VIDEO_PLACEHOLDER = "Video coming soon"
# Baked into a backend-managed slot instead of VIDEO_PLACEHOLDER: a video DOES
# exist there, video.js just hasn't fetched it yet, so the "add a URL" text
# would be actively wrong for the split second (or the JS-disabled case)
# before it runs.
VIDEO_LOADING_PLACEHOLDER = "Loading video&hellip;"


def normalize_video_url(url):
    """Accept whatever a person is likely to paste — a normal watch link,
    a youtu.be share link, a Shorts link, or an already-correct embed
    URL — and return a proper https://www.youtube.com/embed/ID URL.
    Anything that isn't recognizably YouTube (e.g. a Vimeo embed URL
    someone pastes on purpose) is passed through unchanged, since the
    iframe wrapper works with any embeddable video URL, not just
    YouTube's."""
    url = url.strip()
    if not url:
        return ""

    if re.search(r"youtube\.com/embed/", url) or re.search(r"player\.vimeo\.com", url):
        return url  # already an embed URL (or a non-YouTube embed) — leave as-is

    m = re.search(r"youtu\.be/([A-Za-z0-9_-]{6,})", url)
    if not m:
        m = re.search(r"youtube\.com/shorts/([A-Za-z0-9_-]{6,})", url)
    if not m:
        m = re.search(r"[?&]v=([A-Za-z0-9_-]{6,})", url)
    if m:
        video_id = m.group(1)
        return "https://www.youtube.com/embed/" + video_id

    return url  # not recognized as YouTube — pass through unchanged


def video_block_for(embed_url, title, placeholder=None):
    """Return the markup that belongs inside a <div class="media-slot">
    for a given (already-normalized) embed URL — an <iframe> if there is
    one, otherwise a placeholder box (VIDEO_PLACEHOLDER by default; pass
    placeholder= to use a different one, e.g. VIDEO_LOADING_PLACEHOLDER
    for a slot that's backend-managed but not yet fetched)."""
    if embed_url:
        return '<iframe src="{}" title="{}" allowfullscreen></iframe>'.format(embed_url, title)
    return VIDEO_PLACEHOLDER if placeholder is None else placeholder


def read_media_slot_url(html_path):
    """Return the iframe src currently sitting in html_path's media-slot,
    or "" if the file doesn't exist, has no media-slot, or the slot is
    just the placeholder."""
    if not os.path.isfile(html_path):
        return ""
    with open(html_path, "r", encoding="utf-8") as f:
        content = f.read()
    slot_match = MEDIA_SLOT_RE.search(content)
    if not slot_match:
        return ""
    iframe_match = re.search(r'<iframe src="([^"]+)"', slot_match.group(2))
    return iframe_match.group(1) if iframe_match else ""


def update_media_slot(html_path, raw_url, title, placeholder=None):
    """Find the <div class="media-slot">...</div> in html_path and swap
    its contents for an iframe embedding raw_url (normalized first), or
    back to the placeholder if raw_url is blank (see video_block_for for
    what placeholder= does). Returns the normalized embed_url ("" if
    cleared). Raises FileNotFoundError if html_path doesn't exist, or
    ValueError if it has no media-slot section."""
    if not os.path.isfile(html_path):
        raise FileNotFoundError(html_path)

    with open(html_path, "r", encoding="utf-8") as f:
        content = f.read()

    if not MEDIA_SLOT_RE.search(content):
        raise ValueError("no media-slot section found in {}".format(html_path))

    embed_url = normalize_video_url(raw_url)
    video_block = video_block_for(embed_url, title, placeholder)

    new_content = MEDIA_SLOT_RE.sub(
        lambda m: m.group(1) + "\n      " + video_block + "\n    " + m.group(3), content, count=1)

    with open(html_path, "w", encoding="utf-8") as f:
        f.write(new_content)

    return embed_url


# --------------------------------------------------------------------------
# Drive-bridge-backed video slots.
#
# Going forward, a *new or changed* video should be registered with the
# backend's Videos sheet (via drive_bridge.set_video) instead of being
# baked into the page as a raw, public <iframe> — the Videos sheet is what
# lets a video be locked behind entitlements (see Code.gs's "Videos"
# section) and what video.js reads at view time. update_media_slot() /
# video_block_for() above are unchanged and still used for CLEARING a slot
# to the placeholder and for legacy (not-yet-migrated) pages — the change
# is only in how a new video gets set.
#
# lesson here is a URL path like "programming/other/functions" (see
# lesson_url_path()); slot is "lesson" | "quiz" | "assignment".
# --------------------------------------------------------------------------


def set_lesson_video(web_app_url, admin_token, lesson, slot, video_url, title, html_path):
    """Register (or clear) a lesson's video. If the Drive bridge is
    configured, this calls drive_bridge.set_video first and, only if that
    succeeds, clears html_path's media-slot back to the placeholder —
    video.js fetches and renders the real thing (locked or not) at view
    time, so the page's own HTML never carries a live embed for this slot
    again. If the Drive bridge ISN'T configured, falls back to the old
    direct-iframe behavior (update_media_slot) so the app keeps working
    for anyone who hasn't set that up yet — that fallback video is a
    plain public iframe, not lock-protected.

    Returns (embed_url, used_backend): embed_url is "" if cleared;
    used_backend is False when the fallback path ran.

    Raises drive_bridge.DriveBridgeError if the backend call itself
    fails — html_path is left untouched in that case, so a failed call
    never leaves the page and the backend disagreeing about the video.
    Raises FileNotFoundError / ValueError exactly as update_media_slot
    does if html_path doesn't exist / has no media-slot section.
    """
    if not (web_app_url and admin_token):
        return update_media_slot(html_path, video_url, title), False

    embed_url = normalize_video_url(video_url)
    drive_bridge.set_video(web_app_url, admin_token, lesson, slot, embed_url)
    if teacher_mode.locks_lessons():
        # A teacher never changes lesson pages (Phase 2.5 step G): the backend row is all video.js needs.
        return embed_url, True
    # The video IS set now — just not fetched into this page yet — so bake
    # "Loading video…", not "add a YouTube embed URL to replace this box".
    update_media_slot(html_path, "", title, placeholder=VIDEO_LOADING_PLACEHOLDER)
    return embed_url, True


def set_lesson_video_parts(web_app_url, admin_token, lesson, parts, title, html_path):
    """Save a lesson video's whole list of parts ([(title, url), ...]) on the server, then put the page's
    "Loading video" box back (as set_lesson_video does). A teacher's copy of the page is never changed."""
    saved = drive_bridge.set_video_parts(web_app_url, admin_token, lesson,
                                         [(t, normalize_video_url(u)) for t, u in parts])
    if not teacher_mode.locks_lessons():
        update_media_slot(html_path, "", title, placeholder=VIDEO_LOADING_PLACEHOLDER)
    return saved


def get_lesson_video_url(web_app_url, admin_token, lesson, slot, html_path=None):
    """The embed URL currently set for (lesson, slot), for pre-filling a
    "Video URL" field when re-opening a lesson for editing. Prefers the
    Drive-bridge Videos sheet (the source of truth for anything set via
    set_lesson_video); falls back to whatever iframe is still baked into
    html_path for legacy/not-yet-migrated lessons, or if the Drive bridge
    isn't configured or isn't reachable right now. Returns "" if nothing
    is set either way."""
    if web_app_url and admin_token:
        try:
            row = drive_bridge.get_video(web_app_url, admin_token, lesson, slot)
        except drive_bridge.DriveBridgeError:
            row = None
        if row is not None:
            return row.get("embed_url", "")
    return read_media_slot_url(html_path) if html_path else ""


def video_block_for_regen(web_app_url, admin_token, lesson, slot, html_path, title):
    """What to write into a template's {{VIDEO_BLOCK}} when regenerating a
    page whose video (if any) was set independently of this regeneration
    (e.g. quiz.html/assignment.html's solution video, carried forward
    while the questions/prompt are rewritten). If this slot is backend-
    managed (a row exists in the Videos sheet), always returns the
    placeholder — video.js renders the real, possibly-locked video
    client-side, so baking it back into raw HTML on every regen would
    defeat the lock. Otherwise, preserves exactly what's already baked
    into html_path (a legacy iframe if this slot hasn't been migrated
    yet, or the placeholder if there's nothing)."""
    if web_app_url and admin_token:
        try:
            if drive_bridge.get_video(web_app_url, admin_token, lesson, slot) is not None:
                return VIDEO_LOADING_PLACEHOLDER
        except drive_bridge.DriveBridgeError:
            pass  # backend unreachable right now — fall back to preserving what's on the page
    return video_block_for(read_media_slot_url(html_path), title)
