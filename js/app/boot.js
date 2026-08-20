/* =============================================================================
 * js/app/boot.js — the shared start-up sequence for every page
 * -----------------------------------------------------------------------------
 * Both index.html and read.html need the same six things awake before they can
 * draw anything: storage, content, locale, theme, ads and the affiliate capture.
 * Doing that in one place keeps the two page controllers free to be purely
 * about their own screen.
 *
 * Order matters and is not arbitrary:
 *
 *   1. DB      — everything else may want to read a setting or an entitlement.
 *   2. Content — parses content/config.json, which is the input to steps 3-5.
 *   3. I18n    — needs config.i18n; also decides <html lang/dir>.
 *   4. theme   — needs config.reader.themes; applied early so the first paint
 *                is already in the right palette (no white flash into dark).
 *   5. Ads / Affiliate — optional, best-effort, and deliberately NOT awaited by
 *                the page: a dead ad server must never keep a book closed.
 *
 *   window.Boot = {
 *     start(opts)  -> Promise<{ config, library, locale, dir }>
 *     ready        -> the same promise, for late callers
 *     chrome(opts) -> fills the shared header/footer behaviour
 *     fail(err)    -> full-page error state
 *   }
 * ========================================================================== */
(function () {
  'use strict';

  var _ready = null;

  /* ------------------------------------------------------------------ start */
  function start(opts) {
    if (_ready) return _ready;
    opts = opts || {};

    _ready = Promise.resolve()
      /* 1. Storage. `DB.ready` resolves even when IndexedDB is unavailable —
            it falls back to an in-memory store — so this never rejects and a
            private-mode visitor still gets a working reader. */
      .then(function () { return window.DB ? DB.ready : null; })

      /* 2. Content. This is the only step whose failure is fatal: with no
            config and no manifest there is no library to show. */
      .then(function () { return window.Content.init(opts.content); })

      /* 3. Locale. A ?lang= in the URL wins over the stored preference so
            shared links land in the language they were written in. */
      .then(function (library) {
        var wanted = window.Router && Router.current && Router.current.locale;
        return Promise.resolve(window.I18n.init(window.Content.config))
          .then(function () {
            /* `I18n.info(code)` returns the locale record or null — that is the
               membership test. (`I18n.has` checks a STRING KEY, not a locale.) */
            if (wanted && wanted !== I18n.locale && I18n.info(wanted)) {
              return I18n.set(wanted);
            }
          })
          .then(function () { return library; });
      })

      /* 4. Theme. */
      .then(function (library) {
        var reader = (window.Content.config || {}).reader || {};
        var themes = (reader.themes || ['light', 'dark', 'sepia', 'night']).slice();
        /* `auto` is not a palette, it is a policy — it has to be selectable in
           the cycle even though no [data-theme="auto"] block exists. */
        if (themes.indexOf('auto') < 0) themes.push('auto');
        UI.theme.init(null, themes);
        return library;
      })

      /* 5. Best-effort extras. Failures here are logged and swallowed: neither
            ads nor referral capture is allowed to block the page. */
      .then(function (library) {
        if (window.Affiliate) Affiliate.init().catch(warn('affiliate'));
        if (window.Ads) Ads.init().catch(warn('ads'));

        var out = {
          config: window.Content.config,
          library: library,
          locale: I18n.locale,
          dir: I18n.dir
        };
        document.documentElement.classList.add('is-booted');
        return out;
      });

    return _ready;
  }

  function warn(what) {
    return function (err) {
      if (window.console) console.warn('[boot] ' + what + ' unavailable:', err && err.message);
      return null;
    };
  }

  /* ----------------------------------------------------------------- chrome */
  /* Header/footer wiring that is identical on both pages: brand text, the
     language and theme switchers, and the static i18n sweep. */
  function chrome(opts) {
    opts = opts || {};
    var cfg = window.Content.config || {};
    var site = cfg.site || {};

    UI.qsa('[data-site-name]').forEach(function (n) { n.textContent = site.name || ''; });
    UI.qsa('[data-site-tagline]').forEach(function (n) { n.textContent = site.tagline || ''; });
    UI.qsa('[data-site-logo]').forEach(function (n) { n.textContent = site.logoText || ''; });
    UI.qsa('[data-site-publisher]').forEach(function (n) {
      n.textContent = site.publisher || site.name || '';
    });
    UI.qsa('[data-year]').forEach(function (n) {
      n.textContent = String(new Date().getFullYear());
    });

    /* Theme toggle cycles the configured palettes. The label is the NEXT
       theme, not the current one, because that is what the click will do. */
    var themeBtn = UI.qs('[data-act="theme"]');
    if (themeBtn) {
      var paintTheme = function () {
        var now = UI.theme.get();
        themeBtn.setAttribute('title', I18n.t('nav.theme') + ' — ' + now);
        themeBtn.setAttribute('aria-label', I18n.t('nav.theme'));
        var icon = themeBtn.querySelector('iconify-icon');
        if (icon) {
          icon.setAttribute('icon',
            now === 'dark' ? 'lucide:moon' :
            now === 'night' ? 'lucide:moon-star' :
            now === 'sepia' ? 'lucide:book-open' :
            now === 'auto' ? 'lucide:monitor' : 'lucide:sun');
        }
      };
      themeBtn.addEventListener('click', function () { UI.theme.cycle(); paintTheme(); });
      window.addEventListener('theme:change', paintTheme);
      paintTheme();
    }

    /* Language switch. `I18n.next()` returns the following enabled locale, so
       a two-locale site gets a straight toggle and a wider one rotates. */
    var langBtn = UI.qs('[data-act="lang"]');
    if (langBtn) {
      var paintLang = function () {
        var next = I18n.next();
        var label = langBtn.querySelector('[data-lang-label]');
        /* The button advertises the language you would switch TO. Locale
           records carry code/name/nativeName/dir/flag — there is no `short`,
           so the code is what fits in the button. */
        if (label) label.textContent = next ? next.code.toUpperCase() : '';
        langBtn.setAttribute('title', I18n.t('nav.language'));
        langBtn.setAttribute('aria-label',
          I18n.t('nav.language') + ' — ' + ((next && next.nativeName) || ''));
      };
      langBtn.addEventListener('click', function () {
        var next = I18n.next();
        if (!next) return;
        /* Persist through the URL as well as storage: a reload, a copied link
           and a back-button all have to agree on the language. */
        Router.setParams({ lang: next.code }, { replace: true });
        I18n.set(next.code).then(function () {
          paintLang();
          if (opts.onLocale) opts.onLocale(next.code);
        });
      });
      paintLang();
      window.addEventListener('i18n:change', paintLang);
    }

    I18n.apply(document);
  }

  /* ------------------------------------------------------------------- fail */
  /* A boot failure is almost always a missing or malformed content tree, so
     the message names the file rather than showing a generic apology. */
  function fail(err, host) {
    var target = host || UI.qs('[data-boot-error]') || document.body;
    var msg = (err && err.message) || String(err || 'unknown error');
    /* Styled with `.empty`, which lives in library.css — the only stylesheet
       guaranteed to be loaded on every page. `.reader-error` would be unstyled
       here because reader.css is read.html-only.

       The copy is deliberately untranslated: I18n may be exactly what failed
       to start, and a hardcoded English sentence beats a raw key. */
    target.innerHTML = '';
    target.appendChild(UI.el('div', { class: 'empty' }, [
      UI.el('iconify-icon', { icon: 'lucide:triangle-alert' }),
      UI.el('h3', { text: 'This library could not be opened' }),
      UI.el('p', {
        text: 'The content index failed to load. Check that content/config.json ' +
              'and content/manifest.json exist and are valid JSON.'
      }),
      UI.el('p', { class: 'empty__detail', text: msg }),
      UI.el('div', { class: 'empty__actions' }, [
        UI.el('button', {
          class: 'btn btn--primary', type: 'button',
          text: 'Reload',
          onclick: function () { location.reload(); }
        })
      ])
    ]));
    if (window.console) console.error('[boot]', err);
  }

  window.Boot = {
    start: start,
    chrome: chrome,
    fail: fail,
    get ready() { return _ready; }
  };
})();
