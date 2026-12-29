"""Golden pages: what Quiz Maker publishes, byte for byte, for made-up lessons."""
import os

import _qm as qm
from _check import check, golden, run

# every question type, marks, a bonus, two chapters; characters that break badly-escaped pages
QUESTIONS = """Q: Which is true: 3 < 5 && "a" > 'A'?
A) Yes & no, it costs $5 *
B) <b>Never</b>
C) Say "hi" *
D) 100% \\ done
E: Use &amp; in HTML; $x$ is not math.

TF: The list [1, 2] has two items.
Correct: True
Marks: 2
E: len() is 2.

MATCH: Match the term
- zeta -> last letter
- alpha -> first letter
E: Alphabet.

Ch: 3
Q: ما هو المتغير؟
A) مكان لحفظ قيمة *
B) أمر للطباعة
Bonus: 1.5

WRITTEN: Explain "scope" in your own words.
Marks: 4
Model: MODEL-ANSWER-MUST-STAY-PRIVATE
E: Shown after grading.
"""

SCIENCE_Q = """Q: ليه الأيونات \\(Na^+\\) و \\(Cl^-\\) بتنجذب؟
A) شحنات مختلفة *
B) نفس الشحنة
E: $5 مش معادلة.

TF: الأيون السالب اسمه أنيون.
Correct: True
"""

MATH_Q = """Q: Solve \\(x^2 - 1 = 0\\) when \\(x \\gt 0\\).
A) \\(x = 1\\) *
B) \\(x = -1\\)

TF: \\(1^2 = 1\\)
Correct: True
"""


def assets_copied(d, lesson):
    for name in ("base.css", "forms.css"):
        with open(os.path.join(qm.APP_DIR, "assets_templates", name), "rb") as f:
            want = f.read().replace(b"\r\n", b"\n").replace(b"\n", os.linesep.encode())
        check("the lesson carries its own " + name, d.raw(lesson + "/" + name) == want)


def make(d, subject, group, name, questions, **fields):
    d.choose(d.quiz, subject=subject, group=group)
    d.paste(d.quiz, questions)
    d.fill(d.quiz, lesson_name=name, **fields)
    d.press(d.quiz, "Generate lesson files")


def programming_without_bridge():
    """a lesson with no Drive bridge: everything is in the pages"""
    with qm.Desk(bridge=False) as d:
        make(d, "Programming", "Baccalaureate / Grade 1 Secondary", "Chapter 2 Lesson 1: Lists & $Loops",
             QUESTIONS, lesson_desc="Lists & loops, it's $5 (مقدمة)", video_url="https://youtu.be/abcDEF12345",
             assign_prompt="Write 2 loops & explain them.\nUse $ signs.")
        lesson = qm.GRADE1 + "/chapter-2-lesson-1-lists-loops"
        check("the lesson folder is named from the lesson name", d.exists(lesson + "/quiz.html"),
              d.status.get() + str(d.said()))
        for page in ("index.html", "quiz.html", "assignment.html"):
            golden("prog-nobridge-" + page, d.raw(lesson + "/" + page))
        golden("prog-grade-index.html", d.raw(qm.GRADE1 + "/index.html"))
        golden("prog-attachments.json", d.raw(lesson + "/attachments.json"))
        assets_copied(d, lesson)
        quiz = d.text(lesson + "/quiz.html")
        check("with no bridge the model answer of a written question is still not in the page",
              "MODEL-ANSWER-MUST-STAY-PRIVATE" not in quiz + d.text(lesson + "/index.html"))
        data = qm.page_json(quiz, "quiz-data")
        check("the page's quiz data has all five questions with the text exactly as typed",
              len(data["questions"]) == 5 and data["questions"][0]["prompt"] == "Which is true: 3 < 5 && \"a\" > 'A'?"
              and data["questions"][0]["options"] == ["Yes & no, it costs $5", "<b>Never</b>", 'Say "hi"', "100% \\ done"]
              and data["questions"][3]["prompt"] == "ما هو المتغير؟", data)
        check("nothing was sent anywhere and no program was started", d.backend.calls == [] and qm.PROCESSES == [],
              (d.backend.actions(), qm.PROCESSES))
        check("the owner is told the video is not protected without the bridge",
              d.heard("unprotected", kind="warning"), d.said())


def programming_with_bridge():
    """with the bridge, the questions and answers never go into the page"""
    with qm.Desk() as d:
        make(d, "Programming", "Baccalaureate / Grade 1 Secondary", "Chapter 2 Lesson 1: Lists & $Loops",
             QUESTIONS, lesson_desc="Lists & loops", video_url="https://youtu.be/abcDEF12345")
        lesson = qm.GRADE1 + "/chapter-2-lesson-1-lists-loops"
        golden("prog-bridge-quiz.html", d.raw(lesson + "/quiz.html"))
        golden("prog-bridge-index.html", d.raw(lesson + "/index.html"))
        pages = d.text(lesson + "/quiz.html") + d.text(lesson + "/index.html") + d.text(lesson + "/assignment.html")
        check("no question, answer, explanation or model answer is in any page",
              not any(s in pages for s in ("Which is true", "Say \\\"hi", "len() is 2", "MODEL-ANSWER", "questions\":")))
        check("the raw video link is not in the page", "abcDEF12345" not in pages)


def science_and_math():
    """science and math lessons: Arabic, formulas, no assignment"""
    for subject, group, folder, name, questions, tag in (
            ("Science", "Preparatory / Grade 3 Preparatory", qm.SCIENCE, "Chapter 1 Lesson 2 | الأيونات",
             SCIENCE_Q, "science"),
            ("Math", "Preparatory / Grade 3 Preparatory", qm.MATH, "Chapter 1 Lesson 3 | Equations", MATH_Q, "math")):
        with qm.Desk(bridge=False) as d:
            make(d, subject, group, name, questions, include_assignment=False)
            lesson = folder + "/" + ("chapter-1-lesson-2" if tag == "science" else "chapter-1-lesson-3-equations")
            golden(tag + "-quiz.html", d.raw(lesson + "/quiz.html"))
            golden(tag + "-index.html", d.raw(lesson + "/index.html"))
            golden(tag + "-grade-index.html", d.raw(folder + "/index.html"))
            check(tag + ": no assignment page when the lesson has none", not d.exists(lesson + "/assignment.html")
                  and "/assignment.html" not in d.text(lesson + "/index.html"))
            q = qm.page_json(d.text(lesson + "/quiz.html"), "quiz-data")["questions"][0]
            if tag == "math":
                check("math backslashes reach the page's data unchanged",
                      q["prompt"] == "Solve \\(x^2 - 1 = 0\\) when \\(x \\gt 0\\)." and q["options"][0] == "\\(x = 1\\)", q)


def english_flat_subject():
    """a subject with no grades gets its own list page"""
    with qm.Desk(bridge=False) as d:
        make(d, "English", None, "Present Simple", "TF: He go.\nCorrect: False\n\nTF: He goes.\nCorrect: True\n",
             lesson_desc="Verbs")
        golden("english-list.html", d.raw("english/index.html"))
        golden("english-quiz.html", d.raw("english/present-simple/quiz.html"))


def sections_and_chapters():
    """revision and practice-exam sections sit before chapter 1; lessons sort by chapter"""
    with qm.Desk(bridge=False) as d:
        d.choose(d.quiz, subject="Programming", group="Baccalaureate / Grade 1 Secondary")
        for name, section in (("Chapter 2 Lesson 1", ""), ("Model Exam 1", "Practice exams"),
                              ("Chapter 3 Revision", "Revisions"), ("Chapter 1 Lesson 2", ""),
                              ("Welcome", ""), ("Chapter 1 Lesson 1", "")):
            d.press(d.quiz, "New lesson / clear form")
            d.paste(d.quiz, "TF: ok\nCorrect: True\n")
            d.fill(d.quiz, lesson_name=name, section=section or "By chapter (from the lesson name)",
                   include_assignment=False)
            d.press(d.quiz, "Generate lesson files")
        golden("prog-sections-index.html", d.raw(qm.GRADE1 + "/index.html"))


def assignment_page():
    """the assignment page: graded and written questions, then a link submission"""
    with qm.Desk(bridge=False) as d:
        make(d, "Programming", "Baccalaureate / Grade 1 Secondary", "Chapter 1 Lesson 1", "TF: ok\nCorrect: True\n")
        d.choose(d.assign, subject="Programming", group="Baccalaureate / Grade 1 Secondary",
                 lesson="chapter-1-lesson-1")
        d.press(d.assign, "Refresh")
        d.paste(d.assign, QUESTIONS)
        d.fill(d.assign, prompt="Answer all of these.\nالسؤال الأخير مقالي & مهم.")
        d.press(d.assign, "Update assignment page")
        lesson = qm.GRADE1 + "/chapter-1-lesson-1"
        golden("assignment-graded.html", d.raw(lesson + "/assignment.html"))
        page = d.text(lesson + "/assignment.html")
        items = qm.page_json(page, "assign-questions")["items"]
        check("the assignment holds five questions in order, each with an id",
              [i["type"] for i in items] == ["mcq", "truefalse", "match", "mcq", "written"]
              and [i["id"] for i in items][:4] == ["g1", "g2", "g3", "g4"] and items[4]["id"].startswith("w"), items)
        check("the model answer is not in the assignment page", "MODEL-ANSWER" not in page)
        d.fill(d.assign, mode_label="Link (URL)", prompt="Send your repository link.")
        d.press(d.assign, "Update assignment page")
        page = d.text(lesson + "/assignment.html")
        check("a link assignment asks for a link and carries no questions",
              'data-mode="url"' in page and qm.page_json(page, "assign-questions") == {"items": []}
              and "Send your repository link." in page)


run([programming_without_bridge, programming_with_bridge, science_and_math, english_flat_subject,
     sections_and_chapters, assignment_page])
