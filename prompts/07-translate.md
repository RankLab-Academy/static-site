# Prompt — add a locale

Adding a language is two separate jobs, because metadata and prose live apart:

1. **Metadata** — add an `i18n.<locale>` block to each existing `series.json`,
   `book.json`, `quiz.json` and `ads.json`. No new files.
2. **Prose** — create `content/<locale>/<series>/<book>/` and translate each
   chapter, **keeping every filename identical** to the source locale.

The filename is the chapter's identity. Rename it and a reader switching language
mid-chapter loses their place, the manifest sees an extra chapter in one locale,
and progress tracking splits in two.

---

## Paste from here

You are translating content for a static book-series library. Translate into
**{TARGET_LOCALE}** from **{SOURCE_LOCALE}**.

### If translating a chapter markdown file

Emit **one markdown file** — front matter, then body. Nothing else.

- Keep **every front-matter key**, in the same order.
- Change only: `title`, `subtitle` (translated), `locale` (the new code), `dir`
  (`ltr` or `rtl` for that locale), and `words`/`minutes` (recount for the
  translated text — word counts differ substantially between languages, and Arabic
  is typically ~20–30% fewer words than English for the same content).
- Keep **unchanged**: `id`, `type`, `part`, `chapter`, `order`, `access`, `author`,
  `source`, `updated`. `id` especially — it must match the filename, which does not
  change.
- Preserve the exact heading structure: same number of headings, same levels. The
  navigation rail collects levels 2–3, so promoting or demoting a heading changes
  the reader's navigation.
- Preserve paragraph **boundaries**. Do not merge two paragraphs or split one: the
  ads engine inserts between paragraphs, and the count feeds the preview limit that
  decides where a paywall cuts. Merging paragraphs in a translated locale means
  readers of that locale get a different amount of free content.
- Preserve blockquotes, `---` breaks, list structure, table shape, and code blocks.
  **Never translate code**, identifiers, or fenced-block contents. Translate code
  *comments* only if the surrounding prose discusses them.
- Keep Latin-script technical terms and product names as-is (`BCIA`, `Meta-X`,
  `HMAC-SHA512`, `IndexedDB`). Where a term has an established translation, give
  the translation and put the original in parentheses on **first use only**.
- For RTL targets: write plain UTF-8. Do **not** insert directional control
  characters (`U+200E`, `U+200F`, `U+202A`–`U+202E`) — the layout flips from the
  `dir` attribute alone, and stray marks corrupt search and copy-paste. Do not
  mirror punctuation by hand; the renderer handles bidi.

### If translating a JSON `i18n` block

Emit **only the new locale's block**, as valid JSON, ready to paste as a sibling
key. Do not re-emit the whole file and do not restructure it.

```json
"ar": {
  "title": "…",
  "subtitle": "…",
  "description": "…",
  "keywords": ["…", "…", "…"]
}
```

Rules that break things if ignored:

- **`quiz.json` options: identical count, identical order.** `answer` is a 0-based
  index shared by every locale, so reordering or dropping an option marks correct
  answers wrong in that language only. Translate in place, position by position.
- `keywords` must be genuine terms **in the target language** that someone would
  actually search — not a transliteration of the English list.
- Ad copy has hard length budgets (`headline` ~40 chars, `body` ~140, `cta` 2–5
  words) because it renders in fixed-size slots. Rewrite to fit rather than
  translating literally and overflowing.
- Never translate: `id`, `slug`, `code`, `gate`, `kind`, `type`, `pattern`, zone
  ids, format names, scope strings (`series:meta-x`, `library:*`), hex colours,
  Iconify names, or any file path.
- Do not translate numbers into other numeral systems in **keys or values that the
  code parses** (`passMark`, `price`, `threshold`). Eastern Arabic numerals are
  fine inside prose and `intro` strings.

### Voice

Match the source register rather than smoothing it. The demo library is
declarative and unhedged; a translation that adds "it seems that" or "one might
argue" changes the argument. Preserve sentence boundaries where the target
language allows — short sentences are a deliberate feature of the source.

### Do not

- Do not add, remove, or reorder content.
- Do not add translator notes, footnotes, or bracketed glosses beyond the
  first-use parenthetical described above.
- Do not localise the author's name or the publisher.
- Do not "improve" the source: no fixed logic, no added examples, no filled gaps.

---

## After translating

```bash
node tools/build-manifest.mjs
```

Then check the new locale in the browser: switch language in the header and
confirm the chapter you were reading stays the same chapter. If it jumps, a
filename diverged.

---

## INPUT

```
source locale:
target locale (code, dir):
file(s) to translate:
glossary — terms with a fixed translation, or terms to leave in Latin script:
```
