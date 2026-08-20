# Prompt — generate `content/<series>/<book>/quiz.json`

An assessment is load-bearing: a `quiz` gate on another book points here via
`dependsOn`, and passing this quiz is what unlocks it. A quiz that is too easy
gives content away; one that is unfair strands readers behind a wall they cannot
climb.

---

## Paste from here

You are generating `quiz.json` for a static, client-only book-series library.
Emit **one JSON object and nothing else** — no prose, no fence, no comments.

### Exact schema

```json
{
  "id": "quiz-meta-x-04",
  "book": "meta-x/book-04-systems-engineering",
  "passMark": 70,
  "attemptsAllowed": 3,
  "cooldownHours": 6,
  "timeLimitMinutes": 15,
  "i18n": {
    "en": {
      "title": "Systems Engineering — assessment",
      "intro": "Ten questions on boundaries, composition, feedback and resilience. Score 70% or more to unlock Artificial Intelligence."
    },
    "ar": { "title": "…", "intro": "…" }
  },
  "questions": [
    {
      "id": "q1",
      "type": "single",
      "i18n": {
        "en": {
          "prompt": "What distinguishes a system from a mere collection of parts?",
          "options": [
            "It has more parts",
            "Its parts are relations that produce behaviour the parts alone do not have",
            "It is made of hardware",
            "It runs software"
          ],
          "explanation": "A system is defined by relations and the behaviour that emerges from them — not by the count or material of its parts."
        },
        "ar": { "prompt": "…", "options": ["…", "…", "…", "…"], "explanation": "…" }
      },
      "answer": 1,
      "points": 1
    }
  ]
}
```

### Header fields

- **`id`** — unique across the library. Convention: `quiz-<series>-<NN>`.
- **`book`** — **fully-qualified** ref, `"<series>/<book-folder>"`. This is the
  book being tested, not the book being unlocked.
- **`passMark`** — integer 0–100, a **percentage of points**, not a question
  count. Scoring is `round(earned / total * 100)`, and the comparison is `>=`, so
  `passMark: 70` with 10 single-point questions means exactly 7 correct passes.
  Defaults to `config.json.quiz.passMarkDefault` if omitted.
- **`attemptsAllowed`** — integer. When exhausted, the reader is locked out
  permanently, so do not go below 2. Once a reader has passed, attempts and
  cooldown stop applying and their best score is kept, so a later failure cannot
  take an unlock away.
- **`cooldownHours`** — hours to wait after a **failed** attempt. An abandoned
  attempt costs nothing: nothing is recorded until submit.
- **`timeLimitMinutes`** — whole minutes for the whole attempt. Omit for untimed.
  Budget ~60–90 seconds per question.
- **`i18n.<locale>.title`** and **`.intro`** — one key per enabled locale. The
  intro should say how many questions, what they cover, and **what passing
  unlocks** — that is the reader's only statement of the reward.

### Questions

- **`id`** — unique within the quiz, `q1`, `q2`, …
- **`type`** — `single` (one correct option) or `multi` (several).
- **`answer`** — a **0-based index** into `options` for `single`, or an **array of
  0-based indices** for `multi`. This is the most common place to introduce a bug:
  the first option is `0`, not `1`.
  - Options are shuffled at runtime when `config.json.quiz.shuffleOptions` is on,
    and each option carries its original index through the shuffle, so `answer`
    always refers to the **authored order**. Never renumber it for display.
  - `multi` is graded as **set equality** — all correct indices and no incorrect
    ones. There is no partial credit within a question.
- **`points`** — positive integer, normally `1`. Use a higher value only to weight
  a genuinely harder question; remember `passMark` is a percentage of the total.
- **`i18n.<locale>.prompt`** — one question, no compound "and also" clauses.
- **`i18n.<locale>.options`** — **the same number of options in every locale, in
  the same order**, because `answer` indexes all of them at once. A locale with a
  different option count or order silently marks correct answers wrong. 4 options
  for `single`, 4–6 for `multi`.
- **`i18n.<locale>.explanation`** — required. Shown after submit
  (`config.json.quiz.showExplanations`), on right and wrong answers alike. Explain
  *why* the answer is right, do not just restate it; this is the only teaching
  moment the reader gets.

### Question quality

- Test **comprehension of the argument**, not recall of a phrase. A reader who
  understood the book should pass without having memorised it; a reader who
  skimmed headings should not.
- Distractors must be **plausible and wrong** — a common misconception, a
  neighbouring concept, a claim true of something else. Never filler like "None of
  the above" or an obviously absurd option; both effectively shorten the question.
- No option is a giveaway by length or specificity. Keep them comparable — the
  longest option being correct is a well-known tell.
- No "which of the following is NOT" phrasing; negation compounds with shuffling
  and confuses readers who understood the material.
- Every question must be answerable **from the book alone**, with no outside
  knowledge and no dependence on another question's answer.
- Spread coverage across the whole book, not just the first chapters.
- Emit `config.json.quiz.questionsPerAttempt` questions (default 10), or more if
  the INPUT asks — the engine samples that many per attempt.

### Hard constraints

- Valid JSON, UTF-8, no trailing commas, no comment keys.
- RTL text verbatim as UTF-8, never `\uXXXX`-escaped.
- `answer` indices are 0-based and within range of `options`.
- Every locale of a question has an identical option count and order.
- Every question has an `explanation` in every locale.

---

## INPUT

```
book being tested (series/book-folder):
quiz id:
what unlocking this quiz grants (named in the intro):
passMark / attempts / cooldownHours / timeLimitMinutes:
number of questions:
locales to emit (default: en, ar):
the book's key claims, chapter by chapter:
misconceptions worth using as distractors:
```
