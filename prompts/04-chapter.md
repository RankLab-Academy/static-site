# Prompt — generate a chapter

Path: `content/<locale>/<series>/<book>/NN-slug.md`

This is the only file in the tree that holds prose. Everything the library page
needs already lives in `book.json`, so a chapter carries just enough front matter
to place itself and render its own header.

---

## Paste from here

You are writing one chapter of a book for a static, client-only reader. Emit
**one markdown file**: a YAML front-matter block, then the body. No fence around
the whole thing, no commentary before or after.

### Front matter — exact keys

```yaml
---
id: "03-chapter-01"
title: The Ceiling of the Transistor
subtitle: Why silicon is not enough
type: chapter
part: "part-1"
chapter: 1
order: 3
access: free
locale: en
dir: ltr
author: Maher
words: 1010
minutes: 5
source: 03_Chapter_01_AR.md
updated: "2026-08-07"
---
```

- **`id`** — the filename without `.md`, quoted. Must be identical in every
  locale's copy of this chapter, because the filename is the chapter's identity;
  that is what lets a reader switch language mid-chapter and stay put.
- **`title`** — the chapter title in **this file's locale**. Unquoted unless it
  contains a `:` or starts with a character YAML would misread.
- **`subtitle`** — optional, one line.
- **`type`** — free-form, defaulting to `chapter`. The demo library uses `cover`,
  `contents`, `introduction`, `overview`, `chapter`, `conclusion`. Stick to those
  unless you are adding a genuinely new kind of front/back matter.
- **`part`** — a `parts[].id` from `book.json`, quoted. Omit if the book has no
  parts. A value matching no part still renders, just ungrouped in the TOC.
- **`chapter`** — the number the reader prints ("Chapter One"). Omit on front and
  back matter, which have no number.
- **`order`** — integer matching the filename prefix. Sorting uses `book.json`'s
  `chapters` array, so this is a cross-check, not the source of truth.
- **`access`** — `free`, `preview`, or `inherit`. Defaults to `inherit` when
  omitted. This is **advisory metadata only**: the gate that actually decides what
  a reader sees is `book.json`'s `access`, evaluated per book. Mark front matter
  and openers `free`, sample chapters `preview`, and leave everything else
  `inherit` — but do not rely on this key to withhold anything.
- **`locale`** — must match the folder: `en` under `content/en/…`.
- **`dir`** — `ltr` or `rtl`, matching that locale in `config.json`.
- **`words`** / **`minutes`** — integers, body only, excluding front matter.
  **Prefer omitting both.** When absent they are computed for you — words by the
  manifest generator, minutes at ~210–220 words per minute, floored at 1 — and a
  supplied value *overrides* that computation, so a wrong number is displayed as
  fact and also skews the library's aggregate reading-time stats.
- **`source`** — original filename if this is a translation or ingest, else omit.
- **`updated`** — `YYYY-MM-DD`, quoted so YAML keeps it a string.

Front matter is parsed by a deliberately small YAML reader: **flat scalars and
simple arrays only**. No nested maps, no anchors, no multi-line `|` or `>` blocks.
Quote any value containing `:`, `#`, or a leading `-`.

### Body rules

- Open with `# <Chapter label>` (e.g. `# Chapter One`), then the title as `##`,
  then any subtitle as `###`. The demo library styles that three-level opening as
  its chapter header.
- Heading levels **1–3 only**. The right-hand navigation rail collects levels 2
  and 3 (level 1 is the chapter title, already in the page header), and anything
  at level 4+ is dropped from navigation entirely — it will not appear in the
  rail.
- Write in real paragraphs separated by blank lines. The renderer marks each `<p>`
  so the ads engine can insert units **between** paragraphs; a chapter written as
  one giant block gets no clean insertion points, and a chapter under ~6
  paragraphs is never interrupted at all.
- Blockquotes for epigraphs and cited claims. Fenced code blocks with a language
  tag. Tables are fine. `---` for a section break.
- No raw HTML. No `<script>`, no inline `style`, no `<iframe>` — the renderer
  escapes them and you will see the tags as text.
- No front-matter duplication in the body: do not restate the subtitle or author
  as prose beyond the header block shown above.

### VOICE

> Declarative and unhedged. Short sentences, one idea each. Concrete nouns over
> abstractions. State the claim, then justify it — never "it could be argued
> that". Technical terms are defined the first time they appear. No filler
> transitions, no "in conclusion", no summarising what the reader just read.

Change this block if you are publishing something other than the demo treatise;
it is isolated here so the rest of the prompt stays reusable.

### Length

Aim for the word count given in the INPUT. If none is given, 900–1400 words —
long enough to earn a chapter, short enough to read in one sitting.

---

## INPUT

```
locale (en | ar | …):
series id / book folder:
filename (NN-slug.md):
type (chapter | introduction | conclusion | …):
part id, if any:
chapter number, if any:
title:
subtitle, if any:
target word count:
what this chapter must establish (the argument, in a few lines):
what the previous chapter established (so this one does not repeat it):
```
