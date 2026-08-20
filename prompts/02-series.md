# Prompt — generate `content/<series>/series.json`

A series is a shelf: an ordered list of books plus the identity the library card
shows. It holds **no prose**.

---

## Paste from here

You are generating `series.json` for a static, client-only book-series library.
Emit **one JSON object and nothing else** — no prose, no markdown fence, no
comments (`//` is not valid JSON).

### Exact schema

```json
{
  "id": "meta-x",
  "order": 2,
  "code": "Meta-X",
  "slug": "meta-x",
  "cover": {
    "gradient": ["#0f766e", "#22d3ee"],
    "icon": "solar:book-bookmark-bold-duotone",
    "pattern": "grid"
  },
  "i18n": {
    "en": {
      "title": "Meta-X — The Knowledge Ladder",
      "subtitle": "Ten books from the computer to the ethics of cognitive power",
      "tagline": "Every layer explained before the layer that stands on it.",
      "description": "The teaching series. Ten volumes climbing from the computer, programming and mathematics, through systems engineering, artificial intelligence and data, into the language of the cell, biological systems, BCIA engineering, and finally the ethics of cognitive power."
    },
    "ar": {
      "title": "…",
      "subtitle": "…",
      "tagline": "…",
      "description": "…"
    }
  },
  "books": [
    "book-04-systems-engineering",
    "book-05-artificial-intelligence"
  ]
}
```

### Field rules

- **`id`** — must equal the folder name. Lowercase, hyphens, no spaces. This is
  the join key: `book.json.series`, `bundles[].target` and every
  `series:<id>` entitlement scope all reference it, so changing it later
  orphans data.
- **`order`** — integer, controls shelf order on the library page. Gaps are fine.
- **`code`** — short display badge (`Meta-X`, `BCIA`). Keep under ~8 characters;
  it renders inside a chip.
- **`slug`** — the URL segment. Normally identical to `id`.
- **`cover.gradient`** — exactly two hex colours, dark → light. They are painted
  as a CSS gradient behind the card, with white text over them, so the **first**
  colour must be dark enough to keep that text readable. Do not emit two light
  colours.
- **`cover.icon`** — an [Iconify](https://icon-sets.iconify.design/) name in
  `collection:name` form. Prefer the `solar:*-bold-duotone` set for visual
  consistency with the existing shelves.
- **`cover.pattern`** — one of `grid`, `dots`, `waves`, `none`.
- **`i18n`** — one key per locale in `config.json.i18n.locales`. **Every enabled
  locale must be present**; a missing locale falls back down the chain and shows
  the wrong language on the card rather than failing loudly.
  - `title` — full series title, may include the code.
  - `subtitle` — one line, what the arc covers.
  - `tagline` — one short sentence, the organising principle. Shown on hover.
  - `description` — 2–4 sentences for the series page and `<meta>` description.
- **`books`** — array of **folder names**, in reading order. Each must be an
  existing sibling directory containing a `book.json`. Do not use titles or
  numbers here; the folder name is the identity.

### Hard constraints

- Valid JSON, UTF-8, no trailing commas, no comment keys.
- Arabic (or any RTL) text goes in verbatim as UTF-8. Do **not** escape it to
  `\uXXXX` and do **not** insert directional control characters.
- `books` order is the reading order the reader UI trusts for "next book".

---

## INPUT

Fill this in, then run the prompt.

```
series id (= folder name):
order (integer):
short code:
what the series covers, in a few sentences:
book folder names in reading order:
locales to emit (default: en, ar):
cover mood (e.g. "teal, technical" / "amber, philosophical"):
```
