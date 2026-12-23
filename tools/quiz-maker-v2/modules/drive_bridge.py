#!/usr/bin/env python3
"""
drive_bridge.py — thin client for the Apps Script Web App (see
apps_script/Code.gs) that proxies uploads into your own Google Drive.
Stdlib only (urllib), so no extra pip installs are needed for the exe.
"""

import base64
import http.client
import json
import mimetypes
import os
import socket
import urllib.error
import urllib.request

from . import teacher_mode


class DriveBridgeError(Exception):
    pass


def _guard(subject_or_lesson):
    """Teacher mode (modules/teacher_mode.py): refuse a subject outside the teacher's scope before any network
    call. Raised as DriveBridgeError so the tabs' existing error handling shows it. The server enforces the same."""
    try:
        teacher_mode.guard_subject(subject_or_lesson)
    except teacher_mode.TeacherModeError as e:
        raise DriveBridgeError(str(e))


# Seconds to wait for an answer. Apps Script can be slow (cold start, a big sheet), so these are generous,
# but finite: a dead connection now ends in a clear message instead of a job that never finishes.
DEFAULT_TIMEOUT = 60   # Apps Script can take over 30 s on a cold start
UPLOAD_TIMEOUT = 120      # a file upload sends the whole file base64-encoded in one request


def _timeout_message(timeout):
    return ("The Drive bridge didn't answer within {} seconds. Check your internet connection and try again "
            "(Apps Script is sometimes slow for a minute after a deploy).".format(timeout))


def _post_json(web_app_url, payload, timeout=DEFAULT_TIMEOUT):
    if not web_app_url:
        raise DriveBridgeError("Drive bridge isn't configured yet. Set the Web App URL first.")

    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        web_app_url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        raise DriveBridgeError("Drive bridge returned HTTP {}: {}".format(e.code, e.read().decode("utf-8", "ignore")))
    except urllib.error.URLError as e:
        if isinstance(e.reason, (socket.timeout, TimeoutError)):
            raise DriveBridgeError(_timeout_message(timeout))
        raise DriveBridgeError("Couldn't reach the Drive bridge URL: {}".format(e.reason))
    except (socket.timeout, TimeoutError):   # the answer itself was too slow (read timeout)
        raise DriveBridgeError(_timeout_message(timeout))
    except (OSError, http.client.HTTPException) as e:   # connection reset / dropped mid-answer
        raise DriveBridgeError("The connection to the Drive bridge failed: {}".format(e or e.__class__.__name__))

    try:
        data = json.loads(raw)
    except ValueError:
        raise DriveBridgeError("Drive bridge returned something that wasn't JSON:\n" + raw[:400])

    if not data.get("ok"):
        raise DriveBridgeError(data.get("error", "Drive bridge reported an unknown error."))
    return data


def upload_attachment(web_app_url, admin_token, subject, lesson, file_path, title):
    """Admin-only: push a file into the ATTACHMENTS Drive folder (configured
    server-side in Code.gs). Returns {"file_id": ..., "view_url": ...}."""
    _guard(subject)
    filename = os.path.basename(file_path)
    mime_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
    with open(file_path, "rb") as f:
        data_b64 = base64.b64encode(f.read()).decode("ascii")

    payload = {
        "action": "upload_attachment",
        "token": admin_token,
        "subject": subject,
        "lesson": lesson,
        "filename": filename,
        "mime_type": mime_type,
        "title": title or filename,
        "data_base64": data_b64,
    }
    return _post_json(web_app_url, payload, timeout=UPLOAD_TIMEOUT)


def delete_attachment(web_app_url, admin_token, file_id):
    payload = {"action": "delete_attachment", "token": admin_token, "file_id": file_id}
    return _post_json(web_app_url, payload)


def test_connection(web_app_url, admin_token):
    """Ping the bridge. Returns the full response: with the Phase 4 backend it also carries
    {"kind", "subjects", "name"} (owner / teacher); see teacher_mode.identity_from_ping()."""
    payload = {"action": "ping", "token": admin_token}
    return _post_json(web_app_url, payload)


# -- Videos: locked/unlocked lesson videos, see Code.gs's "Videos" section --
# admin_set_video/get_video/admin_list_videos are already implemented and
# deployed server-side; this is just a thin client for them, matching the
# upload_attachment/delete_attachment pattern above.

def set_video(web_app_url, admin_token, lesson, slot, video_url, locked=None):
    """Admin-only: add/update/clear a (lesson, slot) row in the Videos
    sheet. video_url: a link (adds/replaces), or "" to clear the slot.
    locked: True/False, or leave as None to leave an existing row's lock
    state untouched (a brand-new row then starts locked, server-side
    default — see admin_set_video in Code.gs)."""
    _guard(lesson)
    payload = {
        "action": "admin_set_video",
        "token": admin_token,
        "lesson": lesson,
        "slot": slot,
        "video_url": video_url,
    }
    if locked is not None:
        payload["locked"] = locked
    return _post_json(web_app_url, payload)


def set_video_parts(web_app_url, admin_token, lesson, parts):
    """Admin-only: replace the lesson video's whole list of parts, in order. parts: [(title, video_url), ...].
    Returns {"lesson", "locked", "parts": [{"title", "embed_url"}]}. The existing lock is kept."""
    _guard(lesson)
    return _post_json(web_app_url, {
        "action": "admin_set_video_parts", "token": admin_token, "lesson": lesson,
        "parts": [{"title": t, "video_url": u} for t, u in parts]})


def list_videos(web_app_url, admin_token):
    """Admin-only: every row in the Videos sheet, as a list of
    {"lesson", "slot", "embed_url", "locked", "updated_at"} dicts, plus
    "parts": [{"title", "embed_url"}] when a lesson's video has several."""
    payload = {"action": "admin_list_videos", "token": admin_token}
    return _post_json(web_app_url, payload)


def get_video(web_app_url, admin_token, lesson, slot):
    """Admin-only convenience: the Videos-sheet row for one (lesson, slot),
    as {"lesson", "slot", "embed_url", "locked", "updated_at"}, or None if
    nothing is set there yet. There's no single-row admin lookup action
    server-side (get_video there is the public, session-gated one), so
    this pulls the full list and filters — fine at the size this sheet is
    expected to stay at."""
    lesson = str(lesson or "").strip().lower().strip("/")
    slot = str(slot or "").strip().lower()
    result = list_videos(web_app_url, admin_token)
    for row in result.get("videos", []):
        if str(row.get("lesson", "")).strip().lower() == lesson and \
           str(row.get("slot", "")).strip().lower() == slot:
            return row
    return None


def set_quiz_content(web_app_url, admin_token, lesson, quiz_json):
    """Admin-only: upsert the full quiz object (title/subject/lesson/questions,
    with correct answers) into the backend's QuizContent sheet, keyed by
    lesson. This is what get_quiz reads at view time — the questions never
    need to be baked into quiz.html's own source once this has run, the same
    way a video's URL doesn't need to be baked in once set_video has run."""
    _guard(lesson)
    payload = {
        "action": "admin_set_quiz_content",
        "token": admin_token,
        "lesson": lesson,
        "content_json": json.dumps(quiz_json),
    }
    return _post_json(web_app_url, payload)


def get_quiz_content(web_app_url, admin_token, lesson):
    """Admin-only: the full quiz object currently stored server-side for
    lesson (title/subject/lesson/questions), regardless of whether the quiz
    is locked — unlike the public get_quiz action, which withholds it while
    locked. Returns None if nothing has been synced there yet. Used when
    reopening a lesson for editing, so a synced lesson's question list still
    shows even though it's no longer baked into quiz.html."""
    payload = {"action": "admin_get_quiz_content", "token": admin_token, "lesson": lesson}
    result = _post_json(web_app_url, payload)
    return result.get("quiz")


def set_written_models(web_app_url, admin_token, lesson, models):
    """Admin-only: store each written question's model answer + max marks in the backend's
    WrittenModels tab (upsert). Kept apart from the quiz content because get_quiz hands that
    to every student."""
    _guard(lesson)
    return _post_json(web_app_url, {"action": "admin_set_written_models", "token": admin_token,
                                    "lesson": lesson, "models": models})


def get_written_models(web_app_url, admin_token, lesson):
    """Admin-only: the stored model answers for a lesson (list), so reopening a lesson for
    editing doesn't lose them."""
    return _post_json(web_app_url, {"action": "admin_get_written_models", "token": admin_token,
                                    "lesson": lesson}).get("models", [])
