"""
Plain question data, no screen: marks, ids of written questions, and keeping model answers out of public pages.

A written question is graded by hand from a photo of the student's answer. Its model answer must never reach the
public quiz JSON (get_quiz serves that to every student), so it is split out here and stored on the server instead.
"""

import uuid

def clean_question_marks(value):
    """Marks for a choice / true-false / matching question: a number from 0.5 to 100, in halves.
    Anything else (blank, 0, text) is the old default, 1. Same rule as the server's _p2cMarks."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return 1
    if v != v or not (v > 0):
        return 1
    v = min(100.0, int(v * 2 + 0.5) / 2)   # halves, rounded half up like the server and the browser
    if v < 0.5:
        return 1
    return int(v) if v == int(v) else v


def new_written_qid():
    return "w" + uuid.uuid4().hex[:8]


def split_written_models(questions):
    """-> (public_questions, models). public_questions has model_answer removed from
    every written question; models is the list admin_set_written_models takes."""
    public, models = [], []
    for q in questions:
        if isinstance(q, dict) and q.get("type") == "written":
            pub = {k: v for k, v in q.items() if k != "model_answer"}
            public.append(pub)
            models.append({"question_id": q["qid"], "max_marks": q.get("max_marks", 1),
                           "model_answer": q.get("model_answer", ""), "prompt": q.get("prompt", "")})
        else:
            public.append(q)
    return public, models


def merge_written_models(questions, models):
    """Put model answers (and max marks) back onto written questions after loading a lesson."""
    by_id = {m.get("question_id"): m for m in models or []}
    for q in questions:
        if isinstance(q, dict) and q.get("type") == "written":
            m = by_id.get(q.get("qid"))
            if m:
                q["model_answer"] = m.get("model_answer", "")
                if m.get("max_marks"):
                    q["max_marks"] = m["max_marks"]
    return questions
