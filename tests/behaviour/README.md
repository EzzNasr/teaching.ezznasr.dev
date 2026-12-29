# Behaviour tests

These tests say what the platform does for a student, a teacher or the owner. They send requests the way a page does and
look at the answer, the saved rows, and the messages that went out. They never look at how the code does it, so they keep
working when the code is reorganised, and they can be pointed at a different server later.

```
node tests/behaviour/run.js              all
node tests/behaviour/run.js people       one area
node tests/behaviour/run.js people --coverage
```

- `_backend.js`: everything a test may use. Start with `const be = start()`.
- `_google.js`: the stand-in for Google (Sheets, Drive, Telegram...). It copies Google's traps, such as `"010"` becoming `10`.
- `people/`, `lessons/`, `followup/`: the backend. `pages/`: the site in a real browser. `quizmaker/`: the desktop app.

Writing one: name it after what someone would notice ("the older device is signed out"), decide the expected result from
what should happen, not by copying what the code returns, and check what was saved as well as the answer. If the code does
something that looks wrong, do not write the wrong result down as expected: report it.
