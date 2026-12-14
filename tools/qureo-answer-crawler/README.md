# QUREO course content fetcher

This small local tool exports text already rendered in a normal browser session for the JavaScript course. It can also collect visible elements marked with answer/correct/solution labels as `answer_hints`.

It does not determine answers or evade access restrictions. If the course requires an account, sign in manually in the opened Chrome window. The crawler stays on `me-tp.qureo.education`, observes a delay between pages, and defaults to the course path prefix.

## Setup

From the teaching site repository:

```powershell
.\.venv\Scripts\python.exe -m pip install playwright
```

## Run

```powershell
.\.venv\Scripts\python.exe tools/qureo-answer-crawler/crawl_course.py --out work/qureo-javascript.json
```

The browser opens visibly. Complete any normal sign-in there, then click **Resume** in Playwright Inspector. By default, the browser session is temporary and closes after the run. Pass `--profile-dir tools/qureo-answer-crawler/.browser-profile` if you explicitly want a local profile that keeps the sign-in session between runs; protect that folder like a credential.

The JSON contains each visited URL, page title, rendered text, visible answer-like UI snippets, and the actions taken for supplied answers.

Pass `--answer` once per answer, in lesson order. The tool fills one visible text field or selects a radio option whose label exactly matches your value. If that radio option is already selected, it records that state without clicking it again. With `--advance`, it clicks an enabled **Next** or **Got it** control after each answer, then continues to the next supplied answer. It stops if the answer does not match a visible field/choice or the page cannot advance.

```powershell
.\.venv\Scripts\python.exe tools/qureo-answer-crawler/crawl_course.py `
  --url https://me-tp.qureo.education/chapter/30001/lecture/30001010 `
  --path-prefix "" --max-pages 1 --answer "I want to play with it!" --advance `
  --out work/qureo-first-lesson.json
```

Options:

- `--max-pages 40` limits the crawl.
- `--profile-dir PATH` opts into a persistent local Chrome session at that path.
- `--path-prefix /course/javascript_en` scopes links to the course URL path. Use `--path-prefix ""` if the course navigates to other paths on the same QUREO host.
- `--delay 1.0` sets the pause between pages.
- `--no-login-pause` skips the manual wait when the public pages need no sign-in.
- `--answer "..."` enters only the exact value you supply on the first page.
- Repeat `--answer "..."` for each later question in the lesson.
- `--advance` walks through enabled Next/Got it controls after entering answers.

The tool uses the Chrome already installed on Windows. The site's page structure may render exercises in a canvas or require navigation that has no ordinary links. In those cases this export will include only text and answer hints visible in the DOM; it will not guess hidden answers.
