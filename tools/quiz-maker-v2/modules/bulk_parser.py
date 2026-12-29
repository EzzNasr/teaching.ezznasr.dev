"""
The bulk-paste format for questions: the help text shown next to the box, and the parser.

assets/bulk-parse.js is the browser's copy of this parser (the teacher's page); the two must read a block the same way.
"""

import re

from modules.question_data import clean_question_marks, new_written_qid

GRADED_BULK_HELP = """Bulk paste format for graded questions \u2014 one block per question:

MCQ (same syntax on the Quiz & lesson and Assignment pages):
Q: What does the def keyword do?
A) Deletes a variable
B) Starts a function definition *
C) Defines a class
D) Imports a module
E: def marks the start of a function definition.

True/False:
TF: Python is a compiled language.
Correct: False
E: Python is interpreted, not compiled.

Matching (shows one dropdown per row, options shared across rows):
MATCH: Match each term to its definition
- Variable -> Stores a value
- Loop -> Repeats code
- Function -> Named block of code
E: optional explanation

Written (the student photographs a handwritten answer; you grade it later, by hand):
WRITTEN: Explain the difference between a list and a tuple.
Marks: 8
Model: A list is mutable, a tuple is not. (can continue on the next lines)
E: optional explanation shown to the student after grading.
- "W:" works instead of "WRITTEN:", and "Max:" instead of "Marks:". Marks defaults to 1.
- The model answer is kept on the server for the grading page; students never receive it.
- Until you grade it, the written question is NOT counted: a quiz with 12 auto questions
  and 8 written marks reads 12/12 now, then (say) 17/20 once you grade it.

Marks on any question: a "Marks: 2" line under a multiple choice, true/false or matching
question makes it worth 2 (halves are fine: 1.5). Left out, it is worth 1. It is all or
nothing: a right answer gets every mark. (Quiz Maker only; assignments count each as 1.)
Bonus question: a "Bonus: 2" line instead makes it a bonus worth 2: what the student earns adds
to the score, nothing is added to the total, so missing it costs nothing. Works on written too.

Separate questions with a blank line or a line of ---.
Mark correct MCQ option(s) with a * right after them (up to 6 options,
A-F) \u2014 star more than one for a "select all that apply" question.
"Correct:" for True/False takes True or False (case-insensitive).
Each "- label -> answer" line under MATCH is one row; the dropdown options
shown to students are every row's answer, alphabetized (so position never
gives the answer away).
"E:" (explanation) is optional on every question type.

Math (equations): write \\( ... \\) for inline math and \\[ ... \\] for display math, on ONE line.
"$...$" is NOT a delimiter (a price like $5 stays $5). A "*" inside the math is
never an answer marker; only a "*" after the option (outside the math) is. For a
literal star at the very end of an option, write \\* instead of *. In a question
prompt (it is HTML) write \\lt and \\gt instead of < and >. Math is not rendered
inside the answer dropdowns of a MATCH question.

In both the Quiz & lesson and Assignment sections, a "Ch: N" line on its
own sets the chapter for every question after it, until the next "Ch:"
line \u2014 same convention in both places. Questions before the first
"Ch:" line use the chapter selected in the dropdown above this box."""


def _split_option_marker(text):
    """(clean_text, is_correct) for one MCQ option line (the text after "A) ").

    The correct-answer marker is a "*" at the very end of the option, OUTSIDE any math. A "*" inside
    \\( ... \\) or \\[ ... \\] (for example \\(x^*\\) or \\(a*b\\)) is part of the equation, and so is a
    "*" that sits in math that is never closed. A trailing "\\*" is a literal star: the backslash is
    dropped, the star stays, and the option is not marked. Every other backslash is left exactly as
    typed (the scan skips each backslash pair, so "a\\\\*" is "a\\\\" plus a real marker)."""
    s = text.rstrip()
    closer = None            # None = outside math; ")" or "]" = inside \\( or \\[
    last = None              # (index, kind, inside_math) of the final token
    i, n = 0, len(s)
    while i < n:
        c = s[i]
        if c == "\\" and i + 1 < n:
            d = s[i + 1]
            if closer is None and d in "([":
                closer = ")" if d == "(" else "]"
                last = (i, "open", False)
            elif closer is not None and d == closer:
                closer = None
                last = (i, "close", True)
            else:
                last = (i, "escstar" if d == "*" else "other", closer is not None)
            i += 2
            continue
        last = (i, "star" if c == "*" else "other", closer is not None)
        i += 1
    if last is None:
        return s.strip(), False
    idx, kind, in_math = last
    if in_math:
        return s.strip(), False
    if kind == "star":
        return s[:idx].strip(), True
    if kind == "escstar":
        return (s[:idx] + "*").strip(), False
    return s.strip(), False


def parse_bulk_graded_questions(text, current_chapter=None):
    """Parses the MCQ / True-False / Matching bulk-paste block above into
    a flat list of typed question dicts ready for JSON embedding. Mirrors
    quiz_tab.py's old parse_bulk_questions() structurally (same block-flush
    pattern) but supports three question shapes instead of one.

    current_chapter is None only if the caller omits it (items then get
    no "chapter" key at all). Both Quiz Maker and Assignment Maker pass
    the tab's currently-selected chapter; a "Ch: N" line overrides it
    from that point on, same convention in both places."""
    text = text.strip()
    if not text:
        return []

    items = []
    counter = [0]
    chapter = current_chapter

    def next_id():
        counter[0] += 1
        return "g" + str(counter[0])

    mode = None  # "mcq" | "tf" | "match" | None
    q_text, options, correct, explain = None, [], [], ""
    tf_text, tf_correct, tf_explain = None, None, ""
    match_prompt, match_rows, match_explain = None, [], ""
    w_prompt, w_marks, w_model, w_explain, w_field = None, 1, "", "", "prompt"
    marks = [1]   # "Marks: 2" under a choice / true-false / matching question (1 when left out)
    bonus = [False]   # "Bonus: 2" under any question: a bonus question worth 2 (adds to the score, not the total)

    def flush():
        item = None
        if mode == "written" and w_prompt:
            item = {
                "type": "written", "qid": new_written_qid(), "prompt": w_prompt.strip(),
                "max_marks": w_marks, "model_answer": w_model.strip(), "explain": w_explain.strip(),
            }
        elif mode == "mcq" and q_text and len(options) >= 2:
            item = {
                "id": next_id(), "type": "mcq", "prompt": q_text,
                "options": list(options), "correct": list(correct) if correct else [0],
                "explain": explain,
            }
        elif mode == "tf" and tf_text and tf_correct is not None:
            item = {
                "id": next_id(), "type": "truefalse", "prompt": tf_text,
                "correct": tf_correct, "explain": tf_explain,
            }
        elif mode == "match" and match_prompt and len(match_rows) >= 2:
            pool = sorted(set(r["correct"] for r in match_rows))
            item = {
                "id": next_id(), "type": "match", "prompt": match_prompt,
                "rows": list(match_rows), "options": pool, "explain": match_explain,
            }
        if item is not None:
            if item["type"] != "written" and marks[0] != 1:
                item["marks"] = marks[0]
            if bonus[0]:
                item["bonus"] = True
            if chapter is not None:
                item["chapter"] = chapter
            items.append(item)
        marks[0] = 1
        bonus[0] = False

    for raw_line in text.split("\n"):
        line = raw_line.strip()
        if not line:
            continue

        if re.match(r"^-{3,}$", line):
            flush()
            mode = None
            q_text, options, correct, explain = None, [], [], ""
            tf_text, tf_correct, tf_explain = None, None, ""
            match_prompt, match_rows, match_explain = None, [], ""
            w_prompt, w_marks, w_model, w_explain, w_field = None, 1, "", "", "prompt"
            continue

        ch_match = re.match(r"^Ch:\s*(\d+)", line, re.IGNORECASE)
        if ch_match:
            flush()
            mode = None
            q_text, options, correct, explain = None, [], [], ""
            tf_text, tf_correct, tf_explain = None, None, ""
            match_prompt, match_rows, match_explain = None, [], ""
            w_prompt, w_marks, w_model, w_explain, w_field = None, 1, "", "", "prompt"
            chapter = int(ch_match.group(1))
            continue

        wm = re.match(r"^(WRITTEN|W):\s*(.*)$", line, re.IGNORECASE)
        if wm:
            flush()
            mode = "written"
            w_prompt, w_marks, w_model, w_explain, w_field = wm.group(2).strip(), 1, "", "", "prompt"
            continue

        bn = re.match(r"^BONUS:\s*([0-9]+(?:\.[0-9]+)?)", line, re.IGNORECASE)
        if bn and mode in ("mcq", "tf", "match", "written"):
            bonus[0] = True
            if mode == "written":
                v = float(bn.group(1))
                w_marks = (int(v) if v == int(v) else v) if 0 < v <= 100 else 1
            else:
                marks[0] = clean_question_marks(bn.group(1))
            continue

        if mode == "written":
            mk = re.match(r"^(MARKS|MAX):\s*([0-9]+(?:\.[0-9]+)?)", line, re.IGNORECASE)
            if mk:
                v = float(mk.group(2))
                w_marks = (int(v) if v == int(v) else v) if 0 < v <= 100 else 1
                continue
            md = re.match(r"^MODEL:\s*(.*)$", line, re.IGNORECASE)
            if md:
                w_model, w_field = md.group(1), "model"
                continue
            if line.startswith("E:"):
                w_explain, w_field = line[2:].strip(), "explain"
                continue
            if not re.match(r"^(Q:|TF:|MATCH:|Ch:)", line, re.IGNORECASE):   # a continuation line of the current field
                if w_field == "model":
                    w_model += "\n" + line
                elif w_field == "explain":
                    w_explain += "\n" + line
                else:
                    w_prompt += "\n" + line
                continue

        if mode in ("mcq", "tf", "match"):
            mk = re.match(r"^(MARKS|MAX):\s*([0-9]+(?:\.[0-9]+)?)", line, re.IGNORECASE)
            if mk:
                marks[0] = clean_question_marks(mk.group(2))
                continue

        if line.startswith("Q:"):
            flush()
            mode = "mcq"
            q_text, options, correct, explain = line[2:].strip(), [], [], ""
            continue

        if line.startswith("TF:"):
            flush()
            mode = "tf"
            tf_text, tf_correct, tf_explain = line[3:].strip(), None, ""
            continue

        if line.upper().startswith("MATCH:"):
            flush()
            mode = "match"
            match_prompt = line.split(":", 1)[1].strip()
            match_rows, match_explain = [], ""
            continue

        opt_match = re.match(r"^([A-Fa-f])\)", line)
        if mode == "mcq" and opt_match:
            opt_text, is_correct = _split_option_marker(line[2:].strip())
            options.append(opt_text)
            if is_correct:
                correct.append(len(options) - 1)
            continue

        if mode == "tf" and line.lower().startswith("correct:"):
            tf_correct = line.split(":", 1)[1].strip().lower().startswith("t")
            continue

        if mode == "match" and line.startswith("-") and "->" in line:
            label, ans = line[1:].split("->", 1)
            match_rows.append({"label": label.strip(), "correct": ans.strip()})
            continue

        if line.startswith("E:"):
            explain_text = line[2:].strip()
            if mode == "mcq":
                explain = explain_text
            elif mode == "tf":
                tf_explain = explain_text
            elif mode == "match":
                match_explain = explain_text
            continue

    flush()
    return items
