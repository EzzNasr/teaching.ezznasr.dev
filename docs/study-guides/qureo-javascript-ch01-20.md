# Qureo JavaScript course: study guide, chapters 1–20

**Source:** the Qureo "JavaScript" course (`javascript_en`, by SPRIX Learning), lessons read on 2026-12-09.
Lesson titles are the platform's own. Key points are summarised in our own words. **Every practice question here is new material written by us.** Each one tests the same skill, in the same task type, as a task on the platform. None of the platform's questions is copied.

## How the platform works
- Each lesson is a short dialogue with hands-on tasks. Students only need the tasks.
- Task types:
  - **Run Code:** run a given program without changing it, then read the console.
  - **Write it:** type a program from a list of numbered steps, e.g. "(1) Declare… (2) Assign… (3) Output…". It must match exactly, including the text.
  - **Copy it:** type the same program as shown.
  - **Fill the blank:** complete one gap in a given program.
- Each block ends with a **Comprehension Check**, a review made of "Write it" and "Fill the blank" tasks. A result shows as **CLEAR** or **PERFECT**.

## The platform's code style (teach it exactly this way)
- `let x = 5;`: always `let`, and a semicolon on every line.
- Text in **double quotes**: `console.log("Hello");`
- Equality is checked with `==` (not `===`) in chapters 5–14. `===` only appears in chapter 15 (Types).
- `if` written on one line: `if (math == 100){console.log("Reward");}`, then `else {…}` on the next line.
- Text with a calculation: `console.log("Two muffins " + (320 * 2) + " codycoins");`. The calculation always goes in brackets.
- `for` loops: first `count = count + 1`, then `count++`, then `for (let i = 0; i < 10; i++)`. Tasks often require "the whole program in 3 lines" and give the variable name.
- Money is called "codycoins".

| Block | Chapters | Topic | Test |
|---|---|---|---|
| 1 | 1–3 | Console, calculations, variables | Ch 4 (8 Qs) |
| 2 | 5–7 | if, if-else, else if, comparison operators | Ch 8 (7 Qs) |
| 3 | 9–10 | `&&` and `\|\|`, `for` loops, `++` | Ch 11 (8 Qs) |
| 4 | 12–13 | Built-in and custom functions | Ch 14 (8 Qs) |
| 5 | 15–16 | Types and arrays | Ch 17 (10 Qs) |
| 6 | 18–19 | HTML and CSS | Ch 20 (9 Qs) |

The "Qs" figure is the question count the platform lists for each test. Each test's review page has its own hands-on tasks (3–10 of them), and the practice sets below follow those tasks one for one.

---

## Chapter 1 · Introduction
Lessons: What is programming? (i), (ii) · How to use an editor · Console · Comment · Comment out

**Key points**
- Programming means giving a computer instructions. The course teaches three languages: HTML, CSS and JavaScript.
- You write code in the **editor**. Running it shows the result in the **console**.
- `console.log("text");` prints text. A mistake in the code shows an **error**.
- `// …` at the start of a line makes a **comment**, a note the computer ignores.
- **Commenting out** means putting `//` in front of a line of code so it doesn't run.

**Tasks students do:** type `console.log` lines exactly, find and fix an error, turn a sentence into a comment, comment out one output line.

## Chapter 2 · Calculations and Strings
Lessons: How to output to the console · Calculation methods · Consolidation (1), (2)

**Key points**
- `console.log("1+1");` prints the text `1+1`. `console.log(1+1);` prints `2`.
- The operators are `+`, `-`, `*` (times) and `/` (divide).
- Very large results are shown in short form: `10000000000 * 10000000000` prints `1e+20`.
- To print text and a calculation together: `"text " + (calculation) + " text"`, with the calculation in brackets.

**Tasks:** let the computer calculate sums and products (including very large numbers), and build a price line such as "Set of 2 … codycoins" where the computer does the maths.

## Chapter 3 · Variables
Lessons: Declarations and Assignments · Variable practice

**Key points**
- Declare a variable with `let x;` and assign a value with `x = value;`.
- `x = x + 8;` adds to the value already stored.
- Print the variable's value with `console.log(x);`, **no quotes**. `console.log("x");` prints the letter x.

**Tasks:** follow numbered steps (declare, assign 0, add, add again, print), and assign a new value over an old one.

## Chapter 4 · Comprehension Check (Ch 1–3), 8 questions
**Practice (new questions, same task types as the test)**
1. *Write it:* (1) Turn the line `Start of my program` into a comment. (2) On the next line, output `Welcome back`.
2. *Fill the blank:* complete the program so it prints `Pen and notebook for 75 codycoins`, with the computer calculating `25+50`.
   `console.log("Pen and notebook for " ____ " codycoins");`
3. *Write it:* (1) Declare the variable `goals`. (2) Assign 3 to `goals`. (3) Assign the value of `goals` plus 4. (4) Output the value of `goals`.

---

## Chapter 5 · If statement
Lessons: How to write variables · If statement · Practice if statement · How if statements work

**Key points**
- Declare and assign on one line: `let x = 0;`
- The form is `if (condition) { what to do }`. The block runs only when the condition is **true**.
- "Is equal to" is written `==`, two equals signs.

**Tasks:** declare a variable, then print a message only if it equals a given value, e.g. a reward if a score is 100.

## Chapter 6 · If-else statements
Lessons: if-else statement · Practice if-else statements · Operator (1) · Operator (2)

**Key points**
- The form is `if (condition) { if true } else { if false }`. Exactly one of the two blocks runs.
- Comparison operators: `<=` (less than or equal), `>=` (greater than or equal), `<` and `>`.
- A common mistake: using `==` where the task means "less than or equal" (`<=`).

**Tasks:** pass or fail by a mark, can or cannot ride by height, entry allowed by age.

## Chapter 7 · Else if
Lessons: else if statements · else if practice (1), (2)

**Key points**
- The form is `if (A) {…} else if (B) {…} else {…}`.
- The computer checks from the top line down (**sequential execution**). The first true condition runs, and the rest are skipped.
- `else if` can use any comparison operator.

**Tasks:** a prize by number (1, 2, 3…), a discount by group size, a stock message by how many items are left.

## Chapter 8 · Comprehension Check (Ch 5–7), 7 questions
**Practice (new questions, same task types)**
1. *Write it:* (1) Declare `math` and assign 90 on a single line. (2) If `math` is 90, output `You get a medal`.
2. *Write it:* this program is given:
   ```js
   let math = 60;
   if (math == 90){console.log("You get a medal");}
   ```
   On the third line, output `No medal` when the condition is not met.
3. *Fill the blank:* print `Retake` if `quiz` is less than or equal to 40, otherwise `Passed`.
   ```js
   let quiz = 25;
   ____
   else {console.log("Passed");}
   ```
4. *Write it:* (1) Declare `quiz` and assign 82. (2) If `quiz` is 100, output `Full marks`. (3) Otherwise, if `quiz` is greater than or equal to 80, output `Excellent`. (4) Otherwise, output `Keep trying`.

---

## Chapter 9 · Logical operator
Lessons: logical operator · Use of logical operators

**Key points**
- "Condition 1 and condition 2" is written `&&`. It is true only if both are true.
- "Condition 1 or condition 2" is written `||`. It is true if either one is true.

**Tasks:** a discount when the number of people is at least X **and** the fee is at least Y, and a price by age (child **or** senior).

## Chapter 10 · Iterative operation
Lessons: newline · Iterative process · Practice for (1) · increment · Practice for (2)

**Key points**
- Start a new line after `{` and before `}`. **Indentation** (spaces at the start of a line) makes code easier to read.
- The form is `for (start; condition; update) { what to repeat }`.
- `count = count + 1` can be shortened to `count++` (the **increment** operator).
- Counting: `let i = 0; i < 3` runs 3 times, and `let i = 1; i < 3` runs 2 times.

**Tasks:** print a word 10 or 100 times in "3 lines exactly" with a given variable name, and see how the starting value changes the count.

## Chapter 11 · Comprehension Check (Ch 9–10), 8 questions
**Practice (new questions, same task types)**
1. *Write it:* (1) Declare `age` and assign 12. (2) Declare `tickets` and assign 4. (3) If `age` is less than or equal to 14 **and** `tickets` is greater than or equal to 3, output `Family offer`.
2. *Write it:* (1) Declare `age` and assign 8. (2) If `age` is less than or equal to 10 **or** greater than or equal to 65, output `Half price`.
3. *Write it:* output `Keep going` 6 times. The whole program is 3 lines, the variable name is `i`, and it uses the increment operator.
4. *Write it:* output `Well done` 12 times, with the same rules as question 3.

---

## Chapter 12 · Function (1)
Lessons: What is a function? · Practice using functions · How to create a function · Practice using functions (2), (3)

**Key points**
- A function takes data (the **argument**), processes it and gives back a result (the **return value**).
- Built-in functions: `Math.round(x)` rounds to the nearest whole number, `Math.max(a, b, …)` gives the largest value and `Math.min(a, b, …)` the smallest.
- Make your own function with `function name(argument) { … return result; }`. A function name cannot contain a dot.
- Steps for writing one: name and argument → processing → `return` → call it with `console.log(name(value));`.

**Tasks:** round numbers, find the max or min, and build `split3(total)`, which divides a bill by 3, one line at a time.

## Chapter 13 · Function (2)
Lessons: Review of functions · truncate a fraction · How to create random numbers · Practice using functions

**Key points**
- `Math.floor(x)` drops the decimal part: `Math.floor(10.5)` is `10`, but `Math.round(10.5)` is `11`.
- `Math.random()` gives a random number from 0 up to, but not including, 1.
- `Math.random() >= 0.5` is a condition that is true about half the time, like a coin toss.
- Functions can be combined: `Math.random() * 10` gives a decimal from 0 up to 10, and `Math.floor(Math.random() * 10)` gives a whole number from 0 to 9.

**Tasks:** write a `sum(a, b)` function, compare `round` and `floor` on the same number, and print random numbers.

## Chapter 14 · Comprehension Check (Ch 12–13), 8 questions
**Practice (new questions, same task types)**
1. *Write it:* round `8.4` with `Math.round` and output it.
2. *Write it:* (1) Pass `3.5` to `Math.round` and output it. (2) Pass `3.5` to `Math.floor` and output it.
3. *Write it:* (1) Pass `40` and `25` to `Math.max` and output it. (2) Pass `40` and `25` to `Math.min` and output it.
4. *Write it:* call `Math.random` and output the result.
5. *Write it:* make a function that splits a total between 6 people. (1) The function name is `split6` and the argument name is `total`. (2) Declare `result` and assign `total / 6`. (3) Return `result`. (4) Pass `4800` and output the result.

---

## Chapter 15 · Types
Lessons: character assignment · Data type differences · Type Determination · Comparison of values and types · Type conversion

**Key points**
- Variables can hold text: `let fee = "1000 codycoins";`
- There are two data types here: **numbers** and **strings**. Anything inside `" "` is a string.
- `typeof value` tells you the type: `"number"` or `"string"`.
- `A === B` checks that the value **and** the type are the same, and gives `true` or `false`.
- `Number("10")` turns a string into a number, and `String(500)` turns a number into a string.

**Tasks:** assign a number and then a string, print `typeof`, test `===`, and convert both ways.

## Chapter 16 · Array
Lessons: What is an array? · Array practice (1) · Arrays and for statements · Array practice (2) · Length of array

**Key points**
- An array holds many values in `[ ]`, separated by commas, and is stored in a variable.
- Counting starts at **0**: `tempList[2]` is the **third** value. `console.log(tempList)` shows them all.
- Average with a loop:
  ```js
  let total = 0;
  for (let i = 0; i < 7; i++) { total = total + tempList[i]; }
  console.log(total / 7);
  ```
- `tempList.length` is the number of values.

**Tasks:** a week of temperatures, the average distance of runs, the average daily steps, and adding values then checking the length.

## Chapter 17 · Comprehension Check (Ch 15–16), 10 questions
**Practice (new questions, same task types)**
1. *Copy it:* `console.log(typeof 75); console.log(typeof "75 points");`, then explain the two outputs.
2. *Copy it:* `console.log(8 === "8");`. What does it print, and why?
3. *Copy it:* `console.log(Number("42")); console.log(String(7));`
4. *Copy it:* prices are 12, 30, 18, 25 and 9. Run `let prices = [12, 30, 18, 25, 9]; console.log(prices[3]);`. Which value appears?
5. *Write it:* scores are 70, 85, 90, 60 and 95. Assign them as an array to the variable `scores`.
6. *Write it:* print the average score. (1) Declare `total` and assign 0. (2) Repeat `total = total + scores[i]` 5 times. (3) Output `total / 5`.
7. *Fill the blank:* print how many values the array holds.
   ```js
   let scores = [70, 85, 90, 60, 95, 88, 77];
   console.log(____);
   ```

---

## Chapter 18 · HTML (1)
Lessons: What is HTML? · Display of text · Listing · Image display · Comment

**Key points**
- HTML is the structure ("framework") of a web page. It uses **tags**, mostly as pairs of a start tag and an end tag.
- Headings go from `<h1>` (biggest) to `<h6>`. `<p>` is a paragraph. `<br>` breaks a line and has no end tag.
- `<ul>` makes a bulleted list and `<ol>` a numbered list, each with an `<li>` for every item.
- `<img src="file.png" alt="description">`: `src` says which image to show, and `alt` describes it.
- Comment: `<!-- … -->`

**Tasks:** a notepad page, a shopping list, a timetable, a food menu with pictures, and alt text.

## Chapter 19 · CSS (1)
Lessons: character color · Character thickness and size · class · Comment

**Key points**
- A CSS rule is **selector** (which part), **property** (what to change) and **value** (how): `h1{ color: red; }`
- Properties taught:
  - `color` and `background-color`
  - `font-weight` (`bold`, `normal`, or 100–900)
  - `font-size` in `px`
- In HTML, give a tag a class with `class="name"`. In CSS, select it with `.name{ … }`, where the dot is required.
- Comment: `/* … */`

**Tasks:** colour headings and paragraphs, change the background, make text bold, normal or a set size, and colour two paragraphs differently using classes.

## Chapter 20 · Comprehension Check (Ch 18–19), 9 questions
**Practice (new questions, same task types)**
1. *Write it:* (1) Use `h1` to show `School Trip`. (2) Use `h2` to show `Things to Bring`.
2. *Write it:* below that, use one `p` tag to show `Water`, `Snacks` and `Cap`, with `br` breaking the line after `Water` and after `Snacks`.
3. *Write it:* show the same three items as a **bulleted** list.
4. *Write it:* given `<h1>How to Plant a Seed</h1>` and the lines `Fill a pot`, `Plant the seed` and `Water it`, make them a **numbered** list.
5. *Write it:* on line 3, show the image `seed.png`.
6. *Write it:* add the description `A seed in a pot` to that image.
7. *Write it:* make the `h1` text blue.
8. *Write it:* (1) make the `h1` background `pink`. (2) Make the `p` text `bold`.
9. *Write it:* give the three paragraphs `Salam`, `Hello` and `Hola` the classes `arabic`, `english` and `spanish`.
10. *Write it:* colour the classes: `.arabic` green, `.english` orange, `.spanish` maroon.

---

## Answer key (for the teacher)

**Ch 4**
1. `// Start of my program` then `console.log("Welcome back");`
2. `+ (25 + 50) +`
3. `let goals;` · `goals = 3;` · `goals = goals + 4;` · `console.log(goals);` → `7`

**Ch 8**
1. `let math = 90;` · `if (math == 90){console.log("You get a medal");}`
2. `else {console.log("No medal");}`
3. `if (quiz <= 40){console.log("Retake");}`
4. `let quiz = 82;` · `if (quiz == 100){console.log("Full marks");}` · `else if (quiz >= 80){console.log("Excellent");}` · `else {console.log("Keep trying");}` → `Excellent`

**Ch 11**
1. `let age = 12;` · `let tickets = 4;` · `if (age <= 14 && tickets >= 3){console.log("Family offer");}`
2. `let age = 8;` · `if (age <= 10 || age >= 65){console.log("Half price");}`
3. `for (let i = 0; i < 6; i++) {` · `console.log("Keep going");` · `}`
4. The same with `i < 12` and `"Well done"`

**Ch 14**
1. `console.log(Math.round(8.4));` → `8`
2. `4` then `3`
3. `40` then `25`
4. `console.log(Math.random());`
5. `function split6(total) {` · `let result = total / 6;` · `return result;` · `}` · `console.log(split6(4800));` → `800`

**Ch 17**
1. `number`, `string`
2. `false`: same value, different type
3. `42`, `7`
4. `25`
5. `let scores = [70, 85, 90, 60, 95];`
6. `let total = 0;` · `for (let i = 0; i < 5; i++) { total = total + scores[i]; }` · `console.log(total / 5);` → `80`
7. `scores.length` → `7`

**Ch 20**
1. `<h1>School Trip</h1>` · `<h2>Things to Bring</h2>`
2. `<p>Water<br>Snacks<br>Cap</p>`
3. `<ul><li>Water</li><li>Snacks</li><li>Cap</li></ul>`
4. `<ol><li>Fill a pot</li><li>Plant the seed</li><li>Water it</li></ol>`
5. `<img src="seed.png">`
6. `<img src="seed.png" alt="A seed in a pot">`
7. `h1{ color: blue; }`
8. `h1{ background-color: pink; }` · `p{ font-weight: bold; }`
9. `<p class="arabic">Salam</p>` …
10. `.arabic{ color: green; }` · `.english{ color: orange; }` · `.spanish{ color: maroon; }`
