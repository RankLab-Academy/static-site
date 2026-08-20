# Prompt — generate `content/config.json`

Site-wide settings. One per library. This file wires up locales, the gate ladder,
payment, ads policy, affiliate rewards and storage keys, so an error here is
visible on every page.

Most projects should **copy the existing `content/config.json` and edit it**
rather than regenerate it. Use this prompt when starting a new library from
scratch.

---

## Paste from here

You are generating `config.json` for a static, client-only book-series library.
Emit **one JSON object and nothing else** — no prose, no fence.

`$comment` and `comment` keys are permitted here (they are ordinary string values
the code ignores) but `//` comments are not — this must parse as strict JSON.

### Top-level shape

```json
{
  "version": "3.0.0",
  "generated": "2026-08-07T13:38:22.730Z",
  "site":         { … },
  "i18n":         { … },
  "content":      { … },
  "reader":       { … },
  "monetization": { … },
  "ads":          { … },
  "affiliate":    { … },
  "quiz":         { … },
  "storage":      { … },
  "seo":          { … }
}
```

### `site`

```json
{
  "id": "w5d-library",
  "name": "W5D Library",
  "tagline": "A living library of founding treatises",
  "description": "…used as the default <meta> description…",
  "publisher": "HumanIT · 2030B",
  "author": "Maher",
  "url": "",
  "logoText": "W5",
  "themeColor": "#6328FF",
  "accentColor": "#00C4FD"
}
```

`logoText` is 1–3 characters — it renders inside a small square. `url` may be
empty for local use. `themeColor`/`accentColor` are hex and feed both the CSS
tokens and the browser theme colour.

### `i18n`

```json
{
  "defaultLocale": "en",
  "locales": [
    { "code": "en", "name": "English", "nativeName": "English", "dir": "ltr", "flag": "🇬🇧", "enabled": true },
    { "code": "ar", "name": "Arabic",  "nativeName": "العربية",  "dir": "rtl", "flag": "🇸🇦", "enabled": true }
  ],
  "fallbackChain": ["en", "ar"]
}
```

Each locale record needs **all six** keys. `dir` must be `ltr` or `rtl` — the
entire layout flips from this one value. `defaultLocale` must appear in `locales`
and should be first in `fallbackChain`. Every locale listed here must have an
`i18n.<code>` block in **every** `series.json`, `book.json` and `quiz.json`.

### `content`

```json
{
  "root": "content",
  "manifest": "content/manifest.json",
  "seriesFile": "series.json",
  "bookFile": "book.json",
  "quizFile": "quiz.json",
  "discovery": { "mode": "manifest" }
}
```

`discovery.mode` is `manifest` (read the generated manifest — one request, fast,
offline-safe), `probe` (walk the tree at runtime), or `autoindex` (parse a server
directory listing). The loader degrades `manifest → probe → autoindex`, so
`manifest` is correct for production; use `probe` only while authoring, when you
do not want to rerun the generator on every change.

### `reader`

```json
{
  "defaultFontScale": 1,
  "fontScaleRange": [0.85, 1.6],
  "themes": ["light", "dark", "sepia", "night"],
  "measures": ["narrow", "normal", "wide"],
  "features": {
    "toc": true, "search": true, "bookmarks": true, "notes": true,
    "highlights": true, "progress": true, "readingTime": true,
    "keyboardShortcuts": true, "offlineCache": true,
    "textToSpeech": true, "printExport": true
  }
}
```

`themes` lists **palettes**. Do not add `auto` — it is a policy, not a palette,
and the app appends it to the cycle itself. Each palette needs a matching
`[data-theme="…"]` block in `css/library.css`, so adding a name here without CSS
yields an unstyled page. `fontScaleRange` is `[min, max]` multipliers.

### `monetization`

```json
{
  "currency": "USD",
  "gates": { "free": {…}, "affiliate": {…}, "quiz": {…}, "paid": {…}, "bundle": {…} },
  "previewPolicy": {
    "freeChapters": 1,
    "freeParagraphs": 12,
    "blurTail": true,
    "showFullTocAlways": true
  },
  "payment": { "provider": "binance-pay", "binancePay": {…} },
  "bundles": [ … ]
}
```

- **`gates`** — all five keys must be present, each with `label`, `description`
  and an Iconify `icon`. These are the strings shown on paywalls. `affiliate` also
  takes `referralParam` and `defaultThreshold`; `quiz` takes `defaultThreshold`,
  `attemptsAllowed`, `cooldownHours`. A `book.json` gate not described here has no
  copy to render, and unknown gates fail closed.
- **`previewPolicy`** — site-wide, not per book. `freeChapters` chapters open in
  full, then `freeParagraphs` paragraphs of the next. `showFullTocAlways: true`
  lets readers see the whole structure of a locked book, which sells it better than
  hiding it. The withheld tail is removed from the DOM, not merely blurred —
  `blurTail` only styles the visible boundary.
- **`bundles`** — each needs `id`, `kind` (`series` | `library`), `target`,
  `title`, `price`, and `grants`. `grants` entries are **scopes**:
  `series:<series-id>`, `library:*`, or `book:<series>/<book>`. Any `bundles`
  array in a `book.json` gate must reference ids defined here. `compareAt` must
  exceed `price`. At most one bundle should be `featured`.
- **`payment.binancePay`** — `mode` is `demo` or `live`. **A missing `mode`
  defaults to `demo`** so a misconfiguration can never make live calls.
  - `demo` simulates the whole order lifecycle in the browser, no keys needed.
  - `live` posts to `endpoint` + `createOrderPath` / `queryOrderPath`.
  - **Never put an API key or secret in this file.** It ships to every browser.
    Binance Pay request signing is HMAC-SHA512 over the merchant secret and must
    happen on a server or Worker behind `endpoint`.
  - `currency` here is the settlement crypto (`USDT`); `monetization.currency` is
    the display currency for prices. `supportedCurrencies` populates the checkout
    selector. `expireMinutes`, `pollIntervalMs`, `pollTimeoutMs` bound the order.

### `ads`

`enabled`, `provider` (`house` | `adsense` | `custom`), `consent`, `adsense`,
`policy`, `zones`.

- **`consent`** — `required`, `mode` (`soft` renders house ads before a decision
  and personalised ones only after; `hard` renders nothing until the reader
  chooses), `storageKey`, `expireDays` (consent is a lease and re-asks on expiry),
  `personalisedByDefault` (keep `false`).
- **`policy`** — `hideForEntitled: true` means buyers see no ads at all, which is
  most of the value of buying. `maxPerPage`, `minWordsBetweenInline`,
  `sessionFrequencyCapPerZone`, `dailyFrequencyCapPerCampaign`, `rotateEveryMs`,
  `lazyLoadRootMargin`, `viewabilityThreshold`, `viewabilityDwellMs`,
  `respectReduceMotion`, `labelText`, `allowCloseAfterMs`.
- **`zones`** — each needs `id`, `placement` (`reader` | `library`), `position`,
  `format`, `sizes`, `priority`, `enabled`. `format` must be one of
  `leaderboard`, `native`, `rectangle`, `skyscraper`, `card`, `interstitial` — a
  format outside that set has no CSS and renders as an unstyled box. `sizes` is an
  array of `[w, h]` pairs, **largest first**: the engine picks the largest that
  fits and reserves that height before anything loads, which is what prevents
  layout shift. In-article and in-grid zones take an `inline` object
  (`everyNParagraphs` / `everyNCards`, `maxInsertions`).
- Zone ids are referenced by `content/ads.json` campaigns and by
  `ads.adsense.slots`, so renaming one orphans campaigns.

### `affiliate`

`enabled`, `cookieDays`, `selfCodeLength`, `shareChannels`, and `rewards`.
Each reward is `{ referrals, grants, label, badge }` with `grants` using the same
scope vocabulary as bundles. Keep `rewards` sorted ascending by `referrals`. A
reward with `grants: []` is a pure milestone badge.

### `quiz`

`questionsPerAttempt`, `shuffleQuestions`, `shuffleOptions`, `showExplanations`
(`after-submit` | `immediate` | `never`), `passMarkDefault`, `certificate`.

### `storage`

`dbName`, `dbVersion`, `themeKey`, `localeKey`. All learner state is IndexedDB on
the device. **Changing `dbName` orphans every reader's progress, bookmarks,
entitlements and quiz history** — treat it as permanent. `themeKey` is read by an
inline pre-paint script in each HTML page's `<head>`; if you change it, change it
there too or the page flashes white on load.

### `seo`

`twitter`, `ogImage`, `sitemap`, `jsonLd`. Empty strings are fine.

### Hard constraints

- Valid strict JSON, UTF-8, no trailing commas, no `//` comments.
- No secrets, keys, tokens or merchant certificates anywhere in the file.
- All five `monetization.gates` keys present.
- Every `ads.zones[].format` from the six supported values.
- `i18n.defaultLocale` present in `i18n.locales`.
- Every scope in `grants` is `series:<id>`, `library:*`, or `book:<series>/<book>`.

---

## INPUT

```
site name / tagline / publisher / author:
brand colours (theme, accent):
locales (code, name, nativeName, dir, flag):
display currency:
bundles (id, kind, target, title, price, compareAt, grants):
preview policy (free chapters, free paragraphs):
ads: enabled? provider? consent mode?
affiliate reward ladder (referrals → grants):
```
