# Authoring prompts

Publishing here is **dropping a folder tree in**. No build step, no code change.
These prompts get an LLM to emit that tree correctly the first time.

Each file is a self-contained prompt: paste it into any capable model, fill the
`INPUT` block at the bottom, and paste the result into the path the prompt names.

| Prompt | Emits | Path |
|---|---|---|
| [`01-config.md`](01-config.md) | site-wide settings | `content/config.json` |
| [`02-series.md`](02-series.md) | one series | `content/<series>/series.json` |
| [`03-book.md`](03-book.md) | one book's metadata | `content/<series>/<book>/book.json` |
| [`04-chapter.md`](04-chapter.md) | one chapter's prose | `content/<locale>/<series>/<book>/NN-slug.md` |
| [`05-quiz.md`](05-quiz.md) | one assessment | `content/<series>/<book>/quiz.json` |
| [`06-ads.md`](06-ads.md) | house ad campaigns | `content/ads.json` |
| [`07-translate.md`](07-translate.md) | a locale of existing content | `content/<locale>/...` |

## The one rule that explains the whole layout

**Metadata is locale-neutral. Prose is per-locale.**

```
content/
  config.json                       ← site settings
  manifest.json                     ← GENERATED, never hand-edited
  ads.json                          ← house campaigns
  meta-x/                           ← series: metadata only
    series.json
    book-06-data-and-knowledge/
      book.json                     ← every language's title lives in here
      quiz.json
  en/meta-x/book-06-data-and-knowledge/
    00-overview.md                  ← English prose
  ar/meta-x/book-06-data-and-knowledge/
    00-overview.md                  ← same filenames, Arabic prose
```

A book's title, subtitle and description are **not** in the markdown — they are
in `book.json` under `i18n.<locale>`. That is what makes adding a language a
matter of adding one folder of `.md` files rather than re-editing metadata in
every language. It also means the library page can list and filter every book in
every language without opening a single chapter file.

Chapter **filenames must match across locales**. `en/.../03-chapter-01.md` and
`ar/.../03-chapter-01.md` are the same chapter; the filename is the identity, so
a reader switching language mid-chapter stays where they were.

## After you add files

```bash
node tools/build-manifest.mjs     # rebuild content/manifest.json
```

The browser reads `manifest.json` first because it is one request instead of
hundreds. If it is missing or stale the loader falls back to probing the tree at
runtime (`series.json` → `book.json` → chapter files), so a forgotten rebuild
degrades performance rather than breaking the site. Never edit the manifest by
hand — it is an artefact.

## House style for generated prose

The demo library is a translated Arabic treatise, and the English keeps its
register: declarative, unhedged, short sentences carrying one idea each. Prompts
that generate prose inherit that voice. If you are publishing something else,
change the `VOICE` line in `04-chapter.md` — it is isolated there on purpose.
