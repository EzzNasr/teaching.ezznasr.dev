# Qureo JavaScript course: study guide, chapters 1–20

Source: the chapter and lesson list of the Qureo "JavaScript" course (`javascript_en`, 42 chapters), read on 2026-12-09.
Lesson titles are Qureo's own. The "What it covers" and "Key points" notes are our own summary for teaching, not copied from the platform.

The course runs in blocks: two or three teaching chapters, then a **Comprehension Check** test on that block.

| Block | Chapters | Topic | Test |
|---|---|---|---|
| 1 | 1–3 | First steps: console, calculations, variables | Ch 4 |
| 2 | 5–7 | Conditions: if, if-else, else if | Ch 8 |
| 3 | 9–10 | Logical operators and `for` loops | Ch 11 |
| 4 | 12–13 | Functions | Ch 14 |
| 5 | 15–16 | Types and arrays | Ch 17 |
| 6 | 18–19 | HTML and CSS basics | Ch 20 |

---

## Chapter 1 · Introduction
**What it covers:** what programming is, the editor and the console, and comments.

Lessons:
1. What is programming? (i)
2. What is programming? (ii)
3. How to use an editor
4. Console
5. Comment
6. Comment out

**Key points**
- A program is a list of instructions that the computer runs in order, top to bottom.
- `console.log(...)` prints to the console.
- `// text` is a comment, which the computer ignores.
- "Comment out" means putting `//` in front of a line of code to switch it off without deleting it.

## Chapter 2 · Calculations and Strings
**What it covers:** printing text, numbers and formulas to the console.

Lessons:
1. How to output to the console
2. Calculation methods
3. Consolidation (1)
4. Consolidation (2)

**Key points**
- Strings go in quotes: `console.log("Hello")`. Numbers have no quotes: `console.log(5)`.
- The operators are `+ - * /`. `console.log(3 + 4)` prints `7`, but `console.log("3 + 4")` prints the text `3 + 4`.
- `+` between strings joins them: `"Hello " + "Ali"`.
- Common trap: `"5" + 3` gives `"53"` (text), not `8`.

## Chapter 3 · Variables
**What it covers:** declaring a variable, assigning a value and reassigning it.

Lessons:
1. Declarations and Assignments
2. Variable practice

**Key points**
- Declare and assign: `let score = 10;`. Reassign without `let`: `score = 20;`.
- A variable holds one value at a time. The newest assignment replaces the old one.
- `score = score + 5;` uses the old value to compute the new one.
- Names are case-sensitive: `score` and `Score` are different variables.

## Chapter 4 · Comprehension Check (Chapters 1–3)
Test on console output, calculations, strings vs numbers, and variables.
**Revise:** what `console.log` prints for text vs numbers, operator results, and tracing variable values line by line.

---

## Chapter 5 · If statement
**What it covers:** "if condition A, do process A".

Lessons:
1. How to write variables
2. If statement
3. Practice if statement
4. How if statements work

**Key points**
```js
if (age >= 18) {
  console.log("Adult");
}
```
- The condition in `( )` is either true or false. The block in `{ }` runs only when it is true.
- Comparison operators: `>`, `<`, `>=`, `<=`, `===` (equal), `!==` (not equal).

## Chapter 6 · If-else statements
**What it covers:** "if A, do A; otherwise do B", plus comparison operators.

Lessons:
1. if-else statement
2. Practice if-else statements
3. Operator (1)
4. Operator (2)

**Key points**
- `else` runs when the condition is false. Exactly one of the two blocks runs.
- `=` assigns a value. `===` compares two values. Mixing them up is the most common mistake.

## Chapter 7 · Else if
**What it covers:** "if A, do A; otherwise if B, do B".

Lessons:
1. else if statements
2. else if practice (1)
3. else if practice (2)

**Key points**
- Conditions are checked top to bottom, and the **first** true one wins. The rest are skipped.
- Order matters. For grades, check `>= 90` before `>= 50`.
- A final `else` catches every case that matched nothing.

## Chapter 8 · Comprehension Check (Chapters 5–7)
Test on if, if-else, else if and comparison operators.
**Revise:** tracing which branch runs for a given value, and the order of `else if` conditions.

---

## Chapter 9 · Logical operator
**What it covers:** "and" and "or".

Lessons:
1. logical operator
2. Use of logical operators

**Key points**
- `&&` (and) is true only when both sides are true. `||` (or) is true when at least one side is true.
- Example: `if (age >= 13 && age <= 19)` checks whether someone is a teenager.
- `!` (not) flips true and false. It may appear even if the lesson centres on `&&` and `||`.

## Chapter 10 · Iterative operation
**What it covers:** a `for` loop that repeats a process a set number of times.

Lessons:
1. newline (e.g. in a program)
2. Iterative process
3. Practice for (1)
4. increment
5. Practice for (2)

**Key points**
```js
for (let i = 0; i < 5; i++) {
  console.log(i);   // 0 1 2 3 4
}
```
- The three parts are start (`let i = 0`), condition (`i < 5`) and step (`i++`).
- `i++` means `i = i + 1` (increment).
- Count the runs: `i < 5` starting from 0 runs 5 times, and `i <= 5` runs 6 times.
- Each `console.log` prints on a new line.

## Chapter 11 · Comprehension Check (Chapters 9–10)
Test on logical operators and `for` loops.
**Revise:** truth tables for `&&` and `||`, how many times a loop runs, and what it prints.

---

## Chapter 12 · Function (1)
**What it covers:** using and writing functions that take input, do a job and return a result.

Lessons:
1. What is a function?
2. Practice using functions
3. How to create a function
4. Practice using functions (2)
5. Practice using functions (3)

**Key points**
```js
function add(a, b) {
  return a + b;
}
console.log(add(2, 3));   // 5
```
- **Parameters** (`a`, `b`) are the inputs. **Arguments** (`2`, `3`) are the values passed in.
- `return` sends the result back and ends the function.
- A function does nothing until it is **called**.

## Chapter 13 · Function (2)
**What it covers:** built-in functions, including rounding down and random numbers.

Lessons:
1. Review of functions
2. truncate a fraction
3. How to create random numbers
4. Practice using functions

**Key points**
- `Math.floor(3.7)` gives `3`. It drops the fraction and rounds down.
- `Math.random()` gives a number from 0 up to, but not including, 1.
- Random whole number from 0 to 9: `Math.floor(Math.random() * 10)`.
- Dice roll from 1 to 6: `Math.floor(Math.random() * 6) + 1`.

## Chapter 14 · Comprehension Check (Chapters 12–13)
Test on writing and calling functions, `return`, `Math.floor` and `Math.random`.
**Revise:** what a function returns for given arguments, and the range of a random-number expression.

---

## Chapter 15 · Types
**What it covers:** telling string and number types apart, comparing them and converting between them.

Lessons:
1. character assignment
2. Data type differences
3. Type Determination
4. Comparison of values and types
5. Type conversion

**Key points**
- `typeof 5` is `"number"`. `typeof "5"` is `"string"`.
- `==` compares values only, so `5 == "5"` is true. `===` compares values **and** types, so `5 === "5"` is false.
- Converting: `Number("5")` gives `5`, `parseInt("12")` gives `12`, and `String(5)` gives `"5"`.

## Chapter 16 · Array
**What it covers:** writing arrays, reading their values and looping over them.

Lessons:
1. What is an array?
2. Array practice (1)
3. Arrays and for statements
4. Array practice (2)
5. Length of array

**Key points**
```js
let fruits = ["apple", "banana", "mango"];
console.log(fruits[0]);       // apple (indexes start at 0)
console.log(fruits.length);   // 3
for (let i = 0; i < fruits.length; i++) {
  console.log(fruits[i]);
}
```
- The last item is at index `length - 1`.
- Reading an index past the end gives `undefined`.

## Chapter 17 · Comprehension Check (Chapters 15–16)
Test on types, `==` vs `===`, type conversion, arrays and looping over arrays.
**Revise:** `typeof` results, indexes, `length`, and the output of a loop over an array.

---

## Chapter 18 · HTML (1)
**What it covers:** showing text and images in a browser with HTML.

Lessons:
1. What is HTML?
2. Display of text
3. Listing
4. Image display
5. Comment

**Key points**
- HTML is made of tags: `<h1>Title</h1>`, `<p>Paragraph</p>`.
- Lists: `<ul>` (bullets) or `<ol>` (numbers), with an `<li>` for each item.
- Image: `<img src="cat.png" alt="A cat">`. It has no closing tag.
- HTML comment: `<!-- note -->`.

## Chapter 19 · CSS (1)
**What it covers:** changing text colour, weight and size with CSS.

Lessons:
1. character color
2. Character thickness and size
3. class
4. Comment

**Key points**
```css
p { color: red; font-size: 20px; font-weight: bold; }
.note { color: blue; }      /* used as <p class="note"> */
```
- A rule is a selector, then `{ property: value; }`.
- A `.class` selector styles only the elements that carry that class.
- CSS comment: `/* note */`. This differs from both JavaScript (`//`) and HTML (`<!-- -->`).

## Chapter 20 · Comprehension Check (Chapters 18–19)
Test on HTML tags, lists, images, CSS properties and classes.
**Revise:** matching tags to what they display, CSS property names, and the three comment styles.
