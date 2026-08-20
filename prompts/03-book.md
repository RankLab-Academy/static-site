# Prompt — generate `content/<series>/<book>/book.json`

This is the file that decides **how a book is unlocked**. Get `access` wrong and
either paid content leaks or free content is walled off, so read the gate table
before generating.

---

## Paste from here

You are generating `book.json` for a static, client-only book-series library.
Emit **one JSON object and nothing else** — no prose, no fence, no comments.

### Exact schema

```json
{
  "id": "book-06-data-and-knowledge",
  "series": "meta-x",
  "order": 6,
  "number": 6,
  "code": "MX-6",
  "slug": "data-and-knowledge",
  "status": "preview",
  "cover": {
    "gradient": ["#065f46", "#34d399"],
    "icon": "solar:database-bold-duotone",
    "pattern": "grid"
  },
  "access": {
    "gate": "paid",
    "price": 9,
    "compareAt": 15,
    "reason": "One-time purchase, paid in crypto through Binance Pay."
  },
  "meta": {
    "isbn": null,
    "edition": "1st",
    "published": "2026-08",
    "license": "All rights reserved",
    "pages": null
  },
  "i18n": {
    "en": {
      "title": "Data and Knowledge",
      "subtitle": "From the raw trace to insight",
      "description": "Data is not silent matter but a store of traces awaiting someone who understands its language.",
      "keywords": ["data engineering", "knowledge graphs", "semantics", "privacy"]
    },
    "ar": { "title": "…", "subtitle": "…", "description": "…", "keywords": ["…"] }
  },
  "parts": [
    {
      "id": "part-1",
      "kind": "part",
      "number": 1,
      "i18n": {
        "en": { "title": "Part One · The Foundational Volume", "summary": "Chapters 1-4." },
        "ar": { "title": "…", "summary": "…" }
      }
    }
  ],
  "chapters": [
    { "file": "00-overview.md" },
    { "file": "01-chapter-01.md" }
  ],
  "quiz": "quiz.json"
}
```

### Identity fields

- **`id`** — must equal the folder name. Convention: `book-NN-slug`, zero-padded.
- **`series`** — the parent series `id`. Must match, or the book never appears.
- **`order`** / **`number`** — usually the same integer. `order` sorts within the
  shelf; `number` is what the UI prints as "Book 6". They differ only when the
  numbering is editorial (e.g. a book 0 prologue that must sort first).
- **`code`** — short badge, e.g. `MX-6`.
- **`slug`** — URL segment, without the `book-NN-` prefix.
- **`status`** — one of:
  - `published` — complete, all chapters present.
  - `preview` — some chapters exist, the rest are announced. Renders a badge.
  - `draft` — hidden from the library listing.
- **`cover`** — same rules as `series.json`: exactly two hex colours dark → light
  (white text is painted over them, so the first must be dark), an Iconify
  `collection:name`, and a pattern from `grid|dots|waves|none`.

### `access` — the gate ladder

`gate` takes exactly one of five values, each with its own required companions.
**An unrecognised `gate` fails closed** — the book locks and no unlock path is
offered — so do not invent values.

| `gate` | Required | Optional | Meaning |
|---|---|---|---|
| `free` | — | — | Open to everyone, no account. |
| `affiliate` | `threshold` (int) | — | Unlocks at N accepted referrals. |
| `quiz` | `threshold` (0–100), `dependsOn` | — | Unlocks by scoring ≥ threshold on **another book's** assessment. |
| `paid` | `price` (number) | `compareAt` | One-time Binance Pay purchase. |
| `bundle` | `bundles` (array of ids) | `price` | Included in a bundle; `price` allows buying it alone. |

`access` also accepts a **bare string shorthand** — `"access": "free"` is expanded
to `{ "gate": "free" }`. Only use it for `free`, since every other gate needs
companion fields. Prefer the object form so `reason` is always present.

- **`reason`** — required on every gate, including `free`. One sentence, shown on
  the paywall. Write it as an invitation, not a refusal: "Invite three readers and
  this volume opens" beats "You do not have access".
- **`dependsOn`** — a **fully-qualified** book ref, `"<series>/<book-folder>"`,
  e.g. `"meta-x/book-04-systems-engineering"`. A bare folder name resolves within
  the same series, but qualify it anyway. The referenced book must actually have a
  `quiz.json`, or the gate can never be satisfied.
- **`bundles`** — ids from `config.json.monetization.bundles[].id`. This list only
  *adds* offers: any `library` bundle, and any `series` bundle whose `target` is
  this book's series, is offered automatically. So naming them is documentation
  rather than plumbing, and an id matching no bundle is quietly dropped instead of
  breaking checkout.
- **`compareAt`** — must be **greater than** `price`; it renders struck through.
  Omit it rather than setting it equal.
- Prices are plain numbers in `config.json.monetization.currency` — `9`, not
  `"$9"` and not `900` minor units.

Two gate facts that change how you write `reason`:

- Every gated book still shows a **preview** — the first chapter and first N
  paragraphs, per `config.json.monetization.previewPolicy`. This is site-wide, not
  per book, so a `paid` book is never a blank wall and the copy should not imply
  one.
- Entitlements are **scopes**: a bundle grants `series:<id>` or `library:*`, which
  satisfies any book in range regardless of its own gate. A `paid` book inside a
  purchased series bundle is already unlocked.

### `meta`

Bibliographic, all optional — emit `null` rather than omitting a key or inventing
a value. `published` is `YYYY-MM` or `YYYY-MM-DD`. Never fabricate an ISBN.

### `i18n`

One key per locale enabled in `config.json.i18n.locales`, **all of them present**.
A missing locale falls back down the chain, which shows the wrong language on the
card rather than failing loudly.

- `title` — no series name and no "Book 6" prefix; the UI adds both.
- `subtitle` — one line.
- `description` — 2–4 sentences, used on the card and as the `<meta>` description.
- `keywords` — 3–6 short phrases **written in that locale**. Do not copy the
  English list into the Arabic block.

### `parts`

Chapter groupings for the table of contents. Optional, but recommended for long
books.

- `id` — referenced by each chapter's `part:` front-matter key; must match exactly.
- `kind` — `front-matter`, `part`, or `back-matter`.
- `number` — omit on front and back matter.
- `i18n.<locale>.title` and `.summary`.

A chapter whose `part` matches no `parts[].id` still renders — it just sits
ungrouped in the TOC.

### `chapters`

Ordered array of `{ "file": "NN-name.md" }`. **The order here is reading order**,
and the filename is the chapter's identity across every locale.

- Each filename must exist under `content/<locale>/<series>/<book>/` for at least
  the default locale.
- Zero-pad the numeric prefix so lexical and numeric order agree.
- Titles are **not** listed here — they come from each markdown file's front
  matter, so translating a chapter needs no metadata edit.

### `quiz`

`"quiz.json"` if a sibling quiz file exists, otherwise omit the key entirely.
Required if any other book points at this one via `dependsOn`.

### Hard constraints

- Valid JSON, UTF-8, no trailing commas, no comment keys (`//` is not JSON).
- RTL text verbatim as UTF-8, never `\uXXXX`-escaped, no directional control
  characters.
- `id` == folder name, `series` == parent series id.
- `gate` is one of the five listed values, with its required companions present.

---

## INPUT

```
book folder name:
parent series id:
order / number:
short code:
status (published | preview | draft):
gate (free | affiliate | quiz | paid | bundle) + threshold/price/dependsOn/bundles:
what the book argues, a paragraph:
chapter filenames in reading order:
parts, if any:
locales to emit (default: en, ar):
cover mood:
```
