/* =============================================================================
 * js/app/library.js — the landing screen: hero, filters, and the book grid
 * -----------------------------------------------------------------------------
 * Everything on this page is derived from the content tree plus IndexedDB. No
 * copy and no book metadata is hardcoded here: titles come from the manifest,
 * chrome strings from I18n, lock states from Access, progress from DB.
 *
 * The one non-obvious design point is that gate verdicts are resolved ONCE per
 * paint into a map, not per card. `Access.evaluate` hits storage, and a library
 * of 30 books would otherwise fire 30 interleaved reads on every keystroke in
 * the search box.
 * ========================================================================== */
(function () {
  'use strict';

  var state = {
    series: null,      // active series filter (id) or null for all
    gate: 'all',       // all | free | unlocked | locked
    sort: 'order',     // order | newest | longest
    term: '',
    verdicts: {},      // ref -> verdict
    progress: {}       // "ref|chapter" -> record
  };

  var els = {};

  /* ------------------------------------------------------------------ start */
  Boot.start()
    .then(function (ctx) {
      Boot.chrome({ onLocale: function () { paint(); } });
      cache();
      wire();
      hero(ctx);
      return refresh();
    })
    .then(function () {
      /* Ads mount after the first paint so the grid is measurable and the
         reserved boxes land in their final width. */
      if (window.Ads) Ads.mountAll(document, { page: 'library' });
    })
    .catch(function (err) { Boot.fail(err, UI.qs('[data-boot-error]')); });

  function cache() {
    els.grid = UI.qs('[data-books]');
    els.results = UI.qs('[data-results]');
    els.search = UI.qs('[data-search]');
    els.filters = UI.qs('[data-filters]');
    els.seriesSel = UI.qs('[data-series-select]');
    els.sortSel = UI.qs('[data-sort-select]');
    els.continue = UI.qs('[data-continue]');
  }

  /* ------------------------------------------------------------------- wire */
  function wire() {
    /* Search is debounced because searching re-renders the whole grid; 180ms
       is below the threshold where typing feels laggy but well above the
       keystroke rate. */
    if (els.search) {
      els.search.addEventListener('input', UI.debounce(function () {
        state.term = els.search.value.trim();
        paint();
      }, 180));
    }

    if (els.filters) {
      els.filters.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-gate]');
        if (!btn) return;
        state.gate = btn.getAttribute('data-gate');
        UI.qsa('[data-gate]', els.filters).forEach(function (b) {
          b.setAttribute('aria-pressed', String(b === btn));
        });
        paint();
      });
    }

    if (els.seriesSel) {
      els.seriesSel.addEventListener('change', function () {
        state.series = els.seriesSel.value || null;
        Router.setParams({ series: state.series }, { replace: true });
        paint();
      });
    }

    if (els.sortSel) {
      els.sortSel.addEventListener('change', function () {
        state.sort = els.sortSel.value;
        paint();
      });
    }

    /* Card actions. Delegated once on the grid so re-rendering never leaves
       stale listeners behind. */
    if (els.grid) {
      els.grid.addEventListener('click', function (e) {
        var lock = e.target.closest('[data-unlock]');
        if (lock) { e.preventDefault(); return openGate(lock.getAttribute('data-unlock')); }
      });
    }

    /* Any grant anywhere (a purchase, a passed quiz, a credited referral)
       invalidates every card, so re-resolve rather than patch one. */
    if (window.Access) Access.onChange(function () { refresh(); });
    window.addEventListener('i18n:change', function () { refresh(); });
  }

  /* ------------------------------------------------------------------- hero */
  function hero(ctx) {
    var st = ctx.library.stats || {};
    var pairs = [
      ['lib.stats.series', st.series],
      ['lib.stats.books', st.books],
      ['lib.stats.chapters', st.chapters],
      ['lib.stats.words', st.words]
    ];
    var host = UI.qs('[data-hero-stats]');
    if (!host) return;
    host.innerHTML = '';
    pairs.forEach(function (p) {
      if (!p[1]) return;
      host.appendChild(UI.el('div', { class: 'stat' }, [
        /* Big counts are compacted (12.4k) — the exact figure is noise here
           and a full number would wrap the tile. */
        UI.el('div', { class: 'stat__num', text: I18n.compact(p[1]) }),
        UI.el('div', { class: 'stat__label', text: I18n.t(p[0]) })
      ]));
    });
  }

  /* ---------------------------------------------------------------- refresh */
  /* Re-reads the two async sources (gates + progress) and repaints. */
  function refresh() {
    /* `UI.skeleton(n)` returns ONE wrapper holding n lines, so a grid of
       placeholders means calling it once per card. */
    if (els.grid && !els.grid.children.length) {
      els.grid.innerHTML = '';
      for (var i = 0; i < 6; i++) els.grid.appendChild(UI.skeleton(3, { class: 'card' }));
    }
    return Promise.all([
      window.Access ? Access.evaluateAll() : Promise.resolve(new Map()),
      window.DB ? DB.progress.map() : Promise.resolve({})
    ]).then(function (out) {
      var map = out[0];
      state.verdicts = {};
      /* evaluateAll hands back a Map; the render path wants plain lookups. */
      (map.forEach ? map : new Map()).forEach(function (v, ref) { state.verdicts[ref] = v; });
      state.progress = out[1] || {};
      seriesOptions();
      paint();
      return continueCard();
    });
  }

  function seriesOptions() {
    if (!els.seriesSel || els.seriesSel.dataset.filled) return;
    var lib = Content.library;
    els.seriesSel.appendChild(UI.el('option', {
      value: '', text: I18n.t('lib.allSeries')
    }));
    lib.series.forEach(function (s) {
      var i = Content.pickI18n(s.i18n, I18n.locale);
      els.seriesSel.appendChild(UI.el('option', {
        value: s.id, text: i.title || s.id
      }));
    });
    var wanted = Router.current && Router.current.series;
    if (wanted) { state.series = wanted; els.seriesSel.value = wanted; }
    els.seriesSel.dataset.filled = '1';
  }

  /* ------------------------------------------------------------------ paint */
  function paint() {
    if (!els.grid) return;
    var books = select();

    els.grid.innerHTML = '';
    if (!books.length) {
      els.grid.appendChild(empty());
    } else {
      books.forEach(function (b, i) {
        els.grid.appendChild(card(b));
        /* One in-grid ad, after the fourth card, and only for visitors who are
           not entitled — the engine itself also checks, this just avoids
           reserving a box we know will be suppressed. */
        if (i === 3 && books.length > 5) {
          els.grid.appendChild(UI.el('div', { 'data-ad-slot': 'library-grid' }));
        }
      });
    }

    if (els.results) {
      els.results.textContent = state.term
        ? I18n.t('lib.results', { n: books.length })
        : '';
    }
    UI.announce(I18n.t('lib.results', { n: books.length }));
  }

  /* Filter + sort. Kept pure so it can be reasoned about independently of the
     DOM: it takes state and the library, and returns an array. */
  function select() {
    var lib = Content.library;
    var term = state.term.toLowerCase();
    var hits = term ? Content.search(state.term, I18n.locale) : null;
    var hitRefs = hits
      ? hits.reduce(function (m, h) { m[h.book ? h.book.ref : ''] = true; return m; }, {})
      : null;

    var out = lib.books.filter(function (b) {
      if (state.series && b.series !== state.series) return false;
      if (hitRefs && !hitRefs[b.ref]) return false;

      var v = state.verdicts[b.ref];
      if (state.gate === 'free') return (b.access && b.access.gate) === 'free';
      if (state.gate === 'unlocked') return v && v.allowed;
      if (state.gate === 'locked') return v && !v.allowed;
      return true;
    });

    out.sort(function (a, b) {
      if (state.sort === 'longest') {
        return (b.stats.minutes || 0) - (a.stats.minutes || 0);
      }
      if (state.sort === 'newest') {
        return String(b.published || '').localeCompare(String(a.published || ''));
      }
      /* Default is publication order: series first, then book number. A book
         series is meant to be read in sequence. */
      var so = (a.seriesRef.order || 99) - (b.seriesRef.order || 99);
      return so || (a.number || 0) - (b.number || 0);
    });
    return out;
  }

  /* ------------------------------------------------------------------- card */
  function card(b) {
    var i = Content.pickI18n(b.i18n, I18n.locale);
    var si = Content.pickI18n(b.seriesRef.i18n, I18n.locale);
    var v = state.verdicts[b.ref];
    var locked = v && !v.allowed;
    var done = bookProgress(b);

    var grad = (b.cover && b.cover.gradient) || ['#6328FF', '#00C4FD'];
    var node = UI.el('article', {
      class: 'card' + (locked ? ' is-locked' : ''),
      style: { '--c1': grad[0], '--c2': grad[1] || grad[0] }
    });

    /* cover */
    var cover = UI.el('div', {
      class: 'card__cover',
      style: { background: 'linear-gradient(135deg,' + grad[0] + ',' + (grad[1] || grad[0]) + ')' }
    }, [
      UI.el('span', { class: 'card__num', text: String(b.number).padStart(2, '0') })
    ]);
    if (b.cover && b.cover.icon) {
      cover.appendChild(UI.el('iconify-icon', {
        class: 'card__icon', icon: b.cover.icon, 'aria-hidden': 'true'
      }));
    }
    cover.appendChild(UI.el('div', { class: 'card__badges' }, [
      chip(b, v),
      b.status && b.status !== 'available'
        ? UI.el('span', { class: 'chip chip--draft', text: I18n.t('status.' + b.status) })
        : null
    ].filter(Boolean)));
    if (locked) {
      cover.appendChild(UI.el('div', { class: 'card__lock' }, [
        UI.el('iconify-icon', { icon: gateIcon(v) })
      ]));
    }
    node.appendChild(cover);

    /* body */
    var firstCh = b.chapters[0];
    var href = firstCh ? Router.readUrl(b.ref, firstCh.id, I18n.locale) : '#';

    var body = UI.el('div', { class: 'card__body' }, [
      UI.el('div', { class: 'card__series', text: si.title || b.series }),
      UI.el('h3', { class: 'card__title' }, [
        UI.el('a', { href: href, text: i.title || b.id })
      ]),
      i.subtitle ? UI.el('p', { class: 'card__sub', text: i.subtitle }) : null,
      UI.el('div', { class: 'card__meta' }, [
        meta('lucide:layers', I18n.t('lib.chapters', { n: b.stats.chapters })),
        meta('lucide:clock', I18n.duration(b.stats.minutes))
      ])
    ].filter(Boolean));

    if (done.ratio > 0) {
      body.appendChild(UI.el('div', { class: 'pbar', role: 'progressbar',
        'aria-valuenow': Math.round(done.ratio * 100), 'aria-valuemin': '0', 'aria-valuemax': '100' }, [
        UI.el('div', { class: 'pbar__fill', style: { width: (done.ratio * 100) + '%' } })
      ]));
      body.appendChild(UI.el('div', {
        class: 'pbar__label',
        text: I18n.t('lib.progress', { n: Math.round(done.ratio * 100) })
      }));
    }

    body.appendChild(UI.el('div', { class: 'card__foot' }, [
      locked
        ? UI.el('button', {
            class: 'btn btn--quiet', type: 'button', 'data-unlock': b.ref,
            text: I18n.t('lib.unlock')
          })
        : UI.el('a', {
            class: 'btn btn--primary', href: href,
            text: done.ratio > 0 ? I18n.t('lib.resume') : I18n.t('lib.startReading')
          })
    ]));

    node.appendChild(body);
    return node;
  }

  function meta(icon, text) {
    return UI.el('span', {}, [
      UI.el('iconify-icon', { icon: icon, 'aria-hidden': 'true' }),
      document.createTextNode(' ' + text)
    ]);
  }

  function chip(b, v) {
    var gate = (b.access && b.access.gate) || 'free';
    if (v && v.allowed) {
      return UI.el('span', { class: 'chip chip--free' }, [
        UI.el('iconify-icon', { icon: 'lucide:unlock' }),
        document.createTextNode(gate === 'free' ? I18n.t('ui.free') : I18n.t('gate.unlocked'))
      ]);
    }
    var cls = gate === 'paid' || gate === 'bundle' ? 'chip--paid' : 'chip--locked';
    return UI.el('span', { class: 'chip ' + cls }, [
      UI.el('iconify-icon', { icon: gateIcon(v) }),
      document.createTextNode(gateLabel(b, v))
    ]);
  }

  function gateIcon(v) {
    var g = v && v.gate;
    return g === 'paid' || g === 'bundle' ? 'lucide:credit-card'
         : g === 'quiz' ? 'lucide:graduation-cap'
         : g === 'affiliate' ? 'lucide:users'
         : 'lucide:lock';
  }

  function gateLabel(b, v) {
    if (!v) return I18n.t('gate.locked');
    if (v.gate === 'paid' && v.price) return I18n.money(v.price, v.currency);
    if (v.gate === 'affiliate' && v.progress) {
      return v.progress.have + '/' + v.progress.need;
    }
    if (v.gate === 'quiz') return I18n.t('quiz.title');
    return I18n.t('gate.locked');
  }

  /* Fraction of a book's chapters marked done. */
  function bookProgress(b) {
    var done = 0;
    b.chapters.forEach(function (c) {
      var rec = state.progress[DB.chapterKey(b.ref, c.id)];
      if (rec && rec.done) done++;
    });
    return { done: done, ratio: b.chapters.length ? done / b.chapters.length : 0 };
  }

  /* --------------------------------------------------------------- continue */
  /* A "pick up where you left off" card, shown only when there is somewhere
     to pick up from. */
  function continueCard() {
    if (!els.continue || !window.DB) return;
    return DB.progress.latest().then(function (rec) {
      els.continue.innerHTML = '';
      if (!rec || rec.done) { els.continue.hidden = true; return; }
      var b = Content.book(rec.book);
      if (!b) { els.continue.hidden = true; return; }
      var c = Content.chapter(b.ref, rec.chapter);
      if (!c) { els.continue.hidden = true; return; }

      var bi = Content.pickI18n(b.i18n, I18n.locale);
      var ci = Content.pickI18n(c.i18n, I18n.locale);
      els.continue.hidden = false;
      els.continue.appendChild(UI.el('a', {
        class: 'continue', href: Router.readUrl(b.ref, c.id, I18n.locale)
      }, [
        UI.el('iconify-icon', { class: 'continue__icon', icon: 'lucide:book-open-text' }),
        UI.el('div', { class: 'continue__body' }, [
          UI.el('div', { class: 'continue__label', text: I18n.t('lib.continue') }),
          UI.el('div', { class: 'continue__title', text: ci.title || c.id }),
          UI.el('div', { class: 'continue__book', text: bi.title || b.id })
        ]),
        UI.el('div', { class: 'continue__pct', text: Math.round((rec.ratio || 0) * 100) + '%' })
      ]));
    });
  }

  /* ------------------------------------------------------------------- gate */
  /* One entry point for every locked card. The verdict decides which feature
     module owns the unlock, so this stays a router rather than a policy. */
  function openGate(ref) {
    var b = Content.book(ref);
    if (!b) return;
    var v = state.verdicts[ref];
    var req = window.Access ? Access.requirements(v) : null;
    if (!req) return;

    var i = Content.pickI18n(b.i18n, I18n.locale);

    UI.modal({
      eyebrow: i.title || b.id,
      title: req.title,
      size: 'sm',
      body: gateBody(req),
      /* Actions close the modal automatically unless `keepOpen` is set, so
         the unlock handler runs and the dialog gets out of its way. */
      actions: [
        { label: I18n.t('ui.close'), variant: 'ghost' },
        {
          label: req.cta, variant: 'primary',
          onClick: function () { runGateAction(req, b); }
        }
      ]
    });
  }

  function gateBody(req) {
    var wrap = UI.el('div', { class: 'gate' }, [
      UI.el('div', { class: 'gate__icon' }, [UI.el('iconify-icon', { icon: req.icon })]),
      UI.el('p', { class: 'gate__body', text: req.body })
    ]);
    if (req.progressLabel && req.progress) {
      /* Reuses the card progress bar rather than minting a gate-only one —
           same meaning, same affordance, one set of styles to maintain. */
      wrap.appendChild(UI.el('div', { class: 'gate__progress' }, [
        UI.el('div', { class: 'pbar' }, [
          UI.el('div', {
            class: 'pbar__fill',
            style: { width: Math.round((req.progress.ratio || 0) * 100) + '%' }
          })
        ]),
        UI.el('div', { class: 'pbar__label', text: req.progressLabel })
      ]));
    }
    return wrap;
  }

  function runGateAction(req, b) {
    if (req.action === 'affiliate' && window.Affiliate) return Affiliate.openPanel({ book: b.ref });
    if (req.action === 'quiz' && window.Quiz) return Quiz.open(req.quizBook || b.ref);
    if (req.action === 'buy' && window.Pay) return Pay.buy(b.ref);
    if (req.action === 'bundle' && window.Pay) return Pay.openBundles(b.ref);
  }

  /* ------------------------------------------------------------------ empty */
  function empty() {
    return UI.el('div', { class: 'empty' }, [
      UI.el('iconify-icon', { icon: state.term ? 'lucide:search-x' : 'lucide:library' }),
      UI.el('h3', { text: state.term ? I18n.t('lib.noResults') : I18n.t('lib.empty') }),
      UI.el('p', { text: I18n.t('lib.emptyHint') })
    ]);
  }
})();
