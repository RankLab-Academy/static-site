# W5D Library

A static, client-only **book-series reader**. Long-form treatises in English and
Arabic, read offline, unlocked progressively — free, by referral, by assessment,
or by purchase.

For the **HumanIT** department of **2030B** projects.

Nothing is compiled and nothing is hardcoded. Every title, chapter, price and
gate in the interface comes from files under `content/`, so publishing is
dropping a folder tree in and re-running one script.

---

## Quick start

```bash
python3 -m http.server 8099        # any static server will do
# → http://localhost:8099
```

There is no build step, no `npm install`, and no server-side code. Open
`index.html` through a **server** rather than `file://` — the content loader uses
`fetch`, which is blocked on `file://` by CORS.

```bash
node tools/build-manifest.mjs      # after adding or editing content
node tools/test-quiz.mjs           # 62 assertions
node tools/test-payment.mjs        # 50 assertions
node tools/test-ads.mjs            # 81 assertions
```

---

## 1 · How content works

**Metadata is locale-neutral. Prose is per-locale.** That one rule explains the
whole layout.

```
content/
  config.json            site settings: locales, gates, payment, ads, storage
  manifest.json          GENERATED — the whole library in one request
  ads.json               house ad campaigns
  <series>/
    series.json          shelf identity + ordered book list
    <book>/
      book.json          numbering, cover, gate, and EVERY language's titles
      quiz.json          optional assessment
  <locale>/<series>/<book>/
    NN-slug.md           the prose, one file per chapter
```

A book's title and description live in `book.json` under `i18n.<locale>`, not in
the markdown. So the library page can list, search and filter every book in every
language without opening a single chapter file, and adding a language means adding
one folder of `.md` files rather than re-editing metadata everywhere.

**Chapter filenames are the cross-locale identity.** `en/…/03-chapter-01.md` and
`ar/…/03-chapter-01.md` are the same chapter; that is what lets a reader switch
language mid-chapter and stay where they were.

### Discovery has three levels

`config.json → content.discovery.mode` picks the starting point, and the loader
degrades on its own:

| mode | how | when |
|---|---|---|
| `manifest` | read `content/manifest.json` | production — one request, offline-safe |
| `probe` | walk `series.json` → `book.json` → chapters at runtime | while authoring, so you needn't rebuild |
| `autoindex` | parse a server directory listing | last resort |

Because it falls back `manifest → probe → autoindex`, a forgotten
`build-manifest` run costs performance rather than breaking the site.

### Adding a book

1. `mkdir content/<series>/book-NN-slug` and write `book.json`
2. Add the folder name to `series.json`'s `books` array
3. Write chapters to `content/<locale>/<series>/book-NN-slug/`
4. `node tools/build-manifest.mjs`

See [`prompts/`](prompts/) for prompts that generate each of these files
correctly, including the field-level constraints that break things silently.

---

## 2 · Free → premium

Each book declares one gate in `book.json → access`. The ladder, in the order the
demo library uses it:

| gate | unlocks when | needs |
|---|---|---|
| `free` | always | — |
| `affiliate` | N referrals accepted | `threshold` |
| `quiz` | score ≥ threshold on **another** book's assessment | `threshold`, `dependsOn` |
| `paid` | one-time Binance Pay purchase | `price` |
| `bundle` | covered by a series or library bundle | `bundles` |

An **unrecognised gate fails closed** — the book locks and offers no unlock path.

Entitlements are **scopes** in IndexedDB: `book:<series>/<book>`,
`series:<id>`, `library:*`. A bundle grants the broad scope, which satisfies any
book in range regardless of that book's own gate.

Every locked book still shows a preview — `previewPolicy` in `config.json` opens
the first chapter and the first N paragraphs of the next, and front matter (cover,
contents, introduction) is always readable, because a table of contents behind a
paywall is hostile rather than persuasive. The withheld remainder is **removed
from the DOM**, not merely hidden, so unpaid prose never reaches the page.

### Payment

Binance Pay, `demo` or `live`, set by `monetization.payment.binancePay.mode`. A
**missing mode defaults to `demo`**, so a misconfiguration cannot make live calls.

`demo` simulates the whole order lifecycle in the browser — no keys, fully
clickable. `live` posts to `endpoint`, which must be a small server or Worker
holding the merchant certificate.

> **No API key or secret belongs anywhere in this repository.** Everything here
> ships to every visitor's browser. Binance Pay request signing is HMAC-SHA512
> over the merchant secret and must happen server-side.

---

## 3 · Ads

House campaigns live in `content/ads.json`; zones, caps and consent policy in
`config.json → ads`.

- **Height is reserved before anything loads.** `sizes` is largest-first, the
  engine picks the largest that fits, and the slot is sized before the creative
  resolves — no layout shift.
- **Inline units only ever land after a paragraph**, which is why the renderer
  marks them. A chapter under ~6 paragraphs is never interrupted.
- **Buyers see nothing.** `policy.hideForEntitled` silences ads entirely for
  anyone with an entitlement.
- **Consent is a lease**, not a flag — it expires after `expireDays` and re-asks.
  In `soft` mode house ads run before a decision and personalised ones only after;
  in `hard` mode nothing renders until the reader chooses.
- Frequency capping is per zone per session and per campaign per day, and a
  dismissed campaign stays gone for the session.
- When everything is capped or filtered, an honest fallback note renders — the
  height is already reserved, and an empty box reads as broken.

---

## 4 · Architecture

Plain scripts on `window`, no modules and no bundler, so **load order is
dependency order** — each file assumes its predecessors exist.

```
js/core/markdown.js     window.MD       front matter + markdown → HTML, headings, paragraph marks
js/core/db.js           window.DB       IndexedDB facade, in-memory fallback
js/core/i18n.js         window.I18n     locales, strings, dir flipping
js/core/content.js      window.Content  discovery, library model, chapter loading
js/core/router.js       window.Router   URL state
js/core/ui.js           window.UI       modals, toasts, theme, shortcuts, share
js/core/qr.js           window.QRCode   QR for referral links

js/features/access.js           window.Access     the gate ladder
js/features/affiliate.js        window.Affiliate  referral codes, reward rungs
js/features/quiz.js             window.Quiz       assessments, scoring, unlocks
js/features/payment-binance.js  window.Pay        Binance Pay orders
js/features/ads.js              window.Ads        selection, capping, viewability

js/app/boot.js          window.Boot     shared bootstrap
js/app/library.js                       landing controller
js/app/reader.js                        reader controller
```

`boot.js` runs the five steps in dependency order — `DB.ready` → `Content.init`
→ `I18n.init` → theme → ads/affiliate — because content must exist before
strings resolve against it, and the theme must settle before ads paint.

### Pages

| page | shell for |
|---|---|
| `index.html` | the library: hero stats, search, gate filters, series/sort, book cards |
| `read.html` | the reader: TOC drawer, prose, heading rail, notes, progress |

Both contain **zero content** — no titles, no counts, no series names. Both carry
an inline pre-paint theme guard reading `localStorage['w5d.theme']` so the page
never flashes white.

### Storage

IndexedDB v2, database `w5d-library`, eleven stores:

```
settings  progress  bookmarks  notes  highlights  entitlements
referrals  quizAttempts  orders  adEvents  events
```

All learner state is local to the device, and the module falls back to an
in-memory map when IndexedDB is unavailable (private windows, blocked storage) so
nothing throws.

`js/core/db.js` is a **facade**. Swapping it for a remote adapter moves the whole
app to a server database without touching another file — the planned upgrade path
away from device-local state.

> Changing `storage.dbName` orphans every reader's progress, bookmarks,
> entitlements and quiz history. Treat it as permanent.

### Styling

`css/library.css` holds tokens, chrome and every widget the feature modules render;
`css/reader.css` holds the reading surface. Two rules keep them honest:

- **Logical properties throughout** (`margin-inline`, `border-inline-start`), so
  Arabic works by flipping `dir` alone rather than by a mirrored stylesheet.
- **Every selector matches markup the JS actually emits.** Class names, tag names
  and states are read out of the emitting module rather than assumed — the reason
  `.quiz__facts` targets `> li` and `.quiz__dot` is styled as the empty button it
  is.

Themes are custom properties on `:root`, re-declared per `[data-theme]`. Adding a
palette to `reader.themes` requires a matching CSS block; `auto` is a policy the
app appends, not a palette.

---

## 5 · i18n

`en` (ltr) and `ar` (rtl), configured in `config.json → i18n.locales`.

Chrome strings live in `js/core/i18n.js`; everything else is content. An optional
`i18n/<code>.json` can override chrome strings — its absence is expected and logs
a harmless 404.

RTL is handled by setting `dir` on the document. Content is plain UTF-8 with **no
directional control characters**, which would corrupt search and copy-paste.

---

## 6 · Verification

193 assertions across quiz, payment and ads, run with `node`:

```bash
node tools/test-quiz.mjs && node tools/test-payment.mjs && node tools/test-ads.mjs
```

They cover the parts where being wrong is expensive: answer mapping surviving
option shuffling, pass marks at the boundary, attempt lockout and cooldown,
order-status vocabulary, expiry beating polling, resumed orders after a reload,
frequency caps, reserved height before render, and inline ads never landing
anywhere but after a paragraph.

Beyond the suites, the library is verified in a headless browser by DOM probe
rather than by console output alone — reading real rendered classes, real gate
verdicts and real unlock transitions.

---

## 7 · Layout

```
index.html  read.html
css/        library.css  reader.css
js/         core/  features/  app/
content/    config.json  manifest.json  ads.json  <series>/  <locale>/
prompts/    authoring prompts, one per file type
tools/      build-manifest, content-map, ingest, normalize, scaffold-books,
            and three test suites
```

---

## 8 · Roadmap

- Server-side Binance Pay endpoint (the signing half `live` mode needs)
- Remote DB adapter behind `js/core/db.js`, replacing device-local state
- Full-text search across chapters
- Offline cache via service worker
- Certificates for passed assessments
