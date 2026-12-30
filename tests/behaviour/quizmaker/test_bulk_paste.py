"""Bulk paste: what a pasted block of text turns into, and what the user is told."""
import time
import tkinter as tk

import _qm as qm
from _check import check, run


def parse(text, chapter=1):
    """The questions without their running "id" numbers and written ids."""
    return [{k: v for k, v in q.items() if k not in ("id", "qid")} for q in qm.parse_bulk(text, chapter)]


def each_type():
    """every question type as the format help describes it"""
    check("multiple choice, one correct",
          parse("Q: What is def?\nA) A loop\nB) A function *\nC) A class\nE: It starts a function.") ==
          [{"type": "mcq", "prompt": "What is def?", "options": ["A loop", "A function", "A class"], "correct": [1],
            "explain": "It starts a function.", "chapter": 1}], parse("Q: What is def?\nA) A loop\nB) A function *"))
    check("two starred options = select all that apply",
          parse("Q: evens?\nA) 2 *\nB) 3\nC) 4 *")[0]["correct"] == [0, 2])
    check("six options, small letters",
          parse("Q: q\na) 1\nb) 2\nc) 3\nd) 4\ne) 5\nf) 6 *")[0]["options"] == ["1", "2", "3", "4", "5", "6"]
          and parse("Q: q\na) 1\nb) 2\nc) 3\nd) 4\ne) 5\nf) 6 *")[0]["correct"] == [5])
    check("true/false in any letter case",
          [q["correct"] for q in parse("TF: a\nCorrect: TRUE\n\nTF: b\ncorrect: false\n")] == [True, False])
    m = parse("MATCH: Terms\n- Loop -> Repeats\n- Variable -> Stores\n- List -> Stores\nE: why")
    check("matching keeps the rows in order; the choices are each answer once, alphabetical",
          m == [{"type": "match", "prompt": "Terms", "rows": [{"label": "Loop", "correct": "Repeats"},
                 {"label": "Variable", "correct": "Stores"}, {"label": "List", "correct": "Stores"}],
                 "options": ["Repeats", "Stores"], "explain": "why", "chapter": 1}], m)
    w = parse("WRITTEN: Explain\nwith an example.\nMarks: 8\nModel: one\ntwo\nE: three\nfour")
    check("written: several lines of question, model answer and explanation",
          w == [{"type": "written", "prompt": "Explain\nwith an example.", "max_marks": 8, "model_answer": "one\ntwo",
                 "explain": "three\nfour", "chapter": 1}], w)
    w = parse("W: Short\nMax: 2.5\nModel: m")
    check('"W:" and "Max:" work too; a written question is worth 1 unless said',
          w[0]["type"] == "written" and w[0]["max_marks"] == 2.5 and parse("W: x\nModel: m")[0]["max_marks"] == 1, w)


def marks_bonus_chapters():
    """marks, bonus and chapter lines"""
    got = parse("Q: a\nA) 1 *\nB) 2\nMarks: 2\n\nTF: b\nCorrect: True\nMax: 1.5\n\nTF: c\nCorrect: True\n\n"
                "Q: d\nA) 1 *\nB) 2\nBonus: 3\n\nWRITTEN: e\nBonus: 4\nModel: m\n")
    check("marks and bonus belong to their own question only",
          [(q.get("marks"), q.get("bonus"), q.get("max_marks")) for q in got] ==
          [(2, None, None), (1.5, None, None), (None, None, None), (3, True, None), (None, True, 4)], got)
    got = parse("TF: a\nCorrect: True\nCh: 3\nTF: b\nCorrect: True\n---\nTF: c\nCorrect: True\nch: 12\nTF: d\nCorrect: True", 2)
    check("the chosen chapter until a Ch: line, then that one until the next",
          [q["chapter"] for q in got] == [2, 3, 3, 12], got)
    check("no blank line or separator needed between questions",
          len(parse("Q: a\nA) 1 *\nB) 2\nQ: b\nA) 1\nB) 2 *\nTF: c\nCorrect: False\nMATCH: d\n- a -> 1\n- b -> 2")) == 4)


def special_text():
    """characters are kept exactly as typed"""
    q = parse('Q: 3 < 5 && "x" $5 <code>a*b</code>\nA) Use int\\*\nB) \\(x^*\\) *\nC) ١٢ نعم\nE: a & b')[0]
    check("symbols, a literal star, math with a star, and Arabic",
          q["prompt"] == '3 < 5 && "x" $5 <code>a*b</code>' and q["options"] == ["Use int*", "\\(x^*\\)", "١٢ نعم"]
          and q["correct"] == [1] and q["explain"] == "a & b", q)
    check("Windows line endings give the same result",
          parse("Q: a\r\nA) 1 *\r\nB) 2\r\n") == parse("Q: a\nA) 1 *\nB) 2"))


def bad_blocks():
    """incomplete questions are not added, and the good ones around them still are"""
    for name, text in (("a choice question with one option", "Q: a\nA) only *"),
                       ("true/false with no Correct: line", "TF: a\nE: b"),
                       ("matching with one row", "MATCH: a\n- x -> y"),
                       ("a written question with no text", "WRITTEN:\nModel: m"),
                       ("options with no question", "A) 1 *\nB) 2"),
                       ("plain prose", "Homework for next week: read page 5."),
                       ("nothing at all", "   \n\n")):
        check(name + " adds nothing", parse(text) == [], parse(text))
        check("  and a good question after it is still read",
              [q["prompt"] for q in parse(text + "\n\nTF: good\nCorrect: True")] == ["good"],
              parse(text + "\n\nTF: good\nCorrect: True"))


def in_the_dialog():
    """the Bulk paste window: the live count, the messages, Cancel"""
    with qm.Desk() as d:
        seen = {}

        def look(dlg):
            box = next(w for w in qm.find(dlg, tk.Text) if str(w.cget("state")) == "normal")
            line = next(w for w in qm.find(dlg, tk.Label) if str(w.cget("textvariable")))

            def preview(text):
                said = lambda: dlg.getvar(str(line.cget("textvariable")))
                before = said()
                box.delete("1.0", "end")
                box.insert("1.0", text)
                box.event_generate("<<Paste>>")
                end = time.time() + 10          # the count follows a moment later; a busy PC takes longer
                while said() == before and time.time() < end:
                    dlg.update()
                    time.sleep(0.01)
                return said()
            seen["some"] = preview("Q: a\nA) 1 *\nB) 2\n\nTF: b\nCorrect: True\n\nTF: c\nCorrect: True")
            seen["none"] = preview("just words")
            d.button_in(dlg, "Add questions")
            seen["open after nothing"] = bool(dlg.winfo_exists())
            seen["help"] = " ".join(w.get("1.0", "end") for w in qm.find(dlg, tk.Text) if w is not box)
            d.button_in(dlg, "Cancel")
        d.press_with_dialog(d.quiz, "+ Bulk paste...", look)
        check("the count under the box says what will be added",
              seen["some"].startswith("Will add") and "3 questions" in seen["some"] and "2" in seen["some"], seen["some"])
        check("text with no question is called unrecognised", seen["none"].startswith("Nothing recognised"), seen["none"])
        check("Add with nothing to add: an error, and the window stays open",
              d.heard("No valid questions", kind="error") and seen["open after nothing"], d.said())
        check("the window shows the format help", "MATCH:" in seen["help"] and "Correct:" in seen["help"])
        check("Cancel adds nothing", d.quiz.questions == [])
        d.paste(d.quiz, "WRITTEN: a\n\nWRITTEN: b\nModel: m")
        check("a written question with no model answer is added with a warning that counts it",
              len(d.quiz.questions) == 2 and d.heard("1 written", "Model:", kind="warning"), d.said())
        d.paste(d.quiz, "TF: c\nCorrect: True")
        check("a second paste adds to the list, in order",
              [q["prompt"] for q in d.quiz.questions] == ["a", "b", "c"])
        d.fill(d.quiz, chapter="7")
        d.paste(d.quiz, "TF: d\nCorrect: True")
        check("the chapter chosen on the page applies to what is pasted", d.quiz.questions[-1]["chapter"] == 7)


run([each_type, marks_bonus_chapters, special_text, bad_blocks, in_the_dialog])
