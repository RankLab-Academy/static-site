# Prompt — generate `content/ads.json`

House campaigns. This is the creative inventory the ads engine draws from; the
zones, caps and consent policy that constrain it live in
`config.json.ads`.

---

## Paste from here

You are generating `ads.json` for a static, client-only book-series library.
Emit **one JSON object and nothing else** — no prose, no fence. `$comment` string
keys are allowed; `//` comments are not.

### Exact schema

```json
{
  "version": "1.0.0",
  "campaigns": [
    {
      "id": "house-library-pass",
      "kind": "house",
      "priority": 10,
      "weight": 40,
      "enabled": true,
      "formats": ["leaderboard", "rectangle", "card", "native", "skyscraper"],
      "zones": ["reader-top", "reader-mid", "reader-bottom", "sidebar", "library-grid"],
      "targeting": { "entitled": false, "minChaptersRead": 2 },
      "caps": { "perSession": 3, "perDay": 6 },
      "i18n": {
        "en": {
          "eyebrow": "Support the library",
          "headline": "Read everything, forever",
          "body": "One payment unlocks every series, removes every ad, and keeps the library free for readers who cannot pay.",
          "cta": "See the library pass",
          "disclosure": "From the publisher"
        },
        "ar": { "eyebrow": "…", "headline": "…", "body": "…", "cta": "…", "disclosure": "…" }
      },
      "action": { "type": "bundles", "target": "library-pass" },
      "style": { "accent": "#6328FF", "pattern": "grid" }
    }
  ],
  "fallback": {
    "id": "house-fallback",
    "i18n": {
      "en": { "headline": "Ad-free right now", "body": "Nothing to show you here. Enjoy the quiet." },
      "ar": { "headline": "…", "body": "…" }
    }
  }
}
```

### Campaign fields

- **`id`** — unique. Prefix `house-` for self-promotion.
- **`kind`** — `house` (own promotion) or `partner`.
- **`priority`** — lower number wins **outright**. Selection picks the best
  eligible priority tier first, then draws by weight *within* that tier, so a
  weight of 1000 at priority 20 never beats a weight of 1 at priority 10. Use
  tiers to rank campaign classes (10 = flagship, 50 = filler), not to fine-tune.
- **`weight`** — relative share within the same priority tier. Integers.
- **`enabled`** — `false` retires a campaign without deleting its creative.
- **`formats`** / **`zones`** — a campaign is eligible only where **both** match
  the zone's `format` and `id` from `config.json.ads.zones`. A typo in either
  silently makes the campaign undrawable, so copy the names from config.
  - Write copy that survives every format you list: the same `body` renders in a
    970×90 leaderboard and a 300×600 skyscraper. If a message needs length, do not
    claim `leaderboard`.
- **`targeting`** — all keys optional and **AND-ed**. Omit the object for
  always-eligible.
  - `entitled: false` — only readers who have bought nothing. This is the right
    setting for any campaign selling something; showing a purchase ad to a buyer is
    the most annoying possible ad. Note that `config.json.ads.policy.hideForEntitled`
    normally silences ads for buyers entirely, so `entitled: true` is rarely useful.
  - `minChaptersRead` — integer. A missing reader value counts as `0`, so this
    gates newcomers out. Use it to stop pitching a purchase before the reader has
    seen anything worth buying.
  - `series` — array of series ids; restricts to those shelves.
  - `locales` — **plural** — array of locale codes. Only list a locale you actually
    wrote copy for. (`locale` singular is silently ignored, which makes the
    campaign run everywhere; this is an easy typo to miss.)
- **`caps`** — `perSession` and `perDay`, per campaign. These sit *under* the
  global `sessionFrequencyCapPerZone` and `dailyFrequencyCapPerCampaign` in config;
  whichever is stricter applies. A reader who dismisses a campaign never sees it
  again that session.
- **`i18n.<locale>`** — one block per enabled locale, **all of them**.
  - `eyebrow` — 2–4 words above the headline.
  - `headline` — under ~40 characters; it must not wrap to three lines in a
    leaderboard.
  - `body` — one or two sentences, under ~140 characters.
  - `cta` — 2–5 words, an imperative verb.
  - `disclosure` — the honesty label, e.g. "From the publisher". Required; the
    engine also renders the global `labelText` ("Sponsored"), and this names *who*
    is behind the ad.
- **`action`** — where the click goes. `type` is one of exactly five values;
  anything else is a dead click, because the dispatcher simply falls through:
  - `bundles` — open checkout. `target` = a bundle id from
    `config.json.monetization.bundles`. An unmatched id degrades gracefully to the
    full bundle list rather than doing nothing.
  - `book` — open a book in the reader. `target` = `"<series>/<book-folder>"`,
    **required**.
  - `quiz` — open an assessment. `target` = a book ref; if omitted it falls back to
    the current reading context, so a reader-zone campaign can leave it out.
  - `affiliate` — open the referral panel. No `target`.
  - `url` — `http(s)` opens in a new tab, anything else is treated as a same-tab
    path. `target` required.
  - There is **no `series` action type**. To promote a shelf, use `bundles` with
    that series' bundle id, or `url` with a library link.
- **`style`** — `accent` (hex) and `pattern` (`grid` | `dots` | `waves` | `none`).

### `fallback`

Rendered when every campaign is capped, filtered out or disabled. Required.
It needs only `id` and `i18n.<locale>.{headline, body}`. Keep it honest and
light — the slot's height is already reserved, so the alternative is an empty box,
and an empty box reads as broken.

### Copy rules

- No fake urgency, no countdowns, no invented scarcity, no "limited time" unless
  it is literally true.
- Do not imitate the reader UI or pretend to be a chapter, a system notice, or a
  next-chapter link. The disclosure exists because the ad must be recognisable as
  an ad.
- No claims about the reader ("you're clearly serious about…").
- No all-caps, no exclamation stacking, no emoji in `headline`.
- Sell the actual benefit: what unlocks, what disappears, what it costs.

### Hard constraints

- Valid JSON, UTF-8, no trailing commas, no `//` comments.
- RTL text verbatim as UTF-8, never `\uXXXX`-escaped.
- Every `zones` entry is a real zone `id` and every `formats` entry a real
  `format` from `config.json.ads.zones`.
- Every `action.target` resolves to a real bundle id, book ref, series id or URL.
- Every enabled locale has a full `i18n` block, in every campaign and in
  `fallback`.

---

## INPUT

```
what you are promoting (bundles, specific books, the affiliate programme):
zones and formats available (copy from config.json.ads.zones):
priority tiers you want:
locales to emit (default: en, ar):
tone (default: plain, honest, no hype):
per-campaign caps:
```
