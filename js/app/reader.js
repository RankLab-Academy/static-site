/* =============================================================================
 * js/app/reader.js — the reading surface
 * -----------------------------------------------------------------------------
 * Responsibilities, in the order they happen:
 *
 *   route -> resolve book + chapter -> check access -> load markdown ->
 *   render (possibly truncated to a preview) -> restore scroll -> track
 *   progress -> mount ads between paragraphs
 *
 * Two rules shape most of the code:
 *
 *   1. Access is decided BEFORE the markdown is injected, never after. Rendering
 *      a full chapter and then hiding part of it with CSS would ship the whole
 *      text to a reader who has not unlocked it.
 *   2. Progress is written on a throttle and on exit, never on every scroll
 *      event — IndexedDB writes are cheap but not free, and a 4000-word chapter
 *      fires hundreds of scroll events.
 * ========================================================================== */
(function () {
  'use strict';

  var view = {
    book: null,
    chapter: null,
    doc: null,        // loadChapter result
    preview: null,    // Access.preview result
    fs: 1,
    measure: 'normal'
  };

  var els = {};
  var offShortcuts = null;

  /* ------------------------------------------------------------------ start */
  Boot.start()
    .then(function () {
      Boot.chrome({ onLocale: function () { load(Router.current, { keepScroll: true }); } });
      cache();
      wire();
      return prefs();
    })
    .then(function () { return load(Router.current); })
    .catch(function (err) { Boot.fail(err, UI.qs('[data-boot-error]') || els.main); });

  function cache() {
    els.reader = UI.qs('.reader');
    els.main = UI.qs('[data-reader-main]');
    els.toc = UI.qs('[data-toc]');
    els.tocList = UI.qs('[data-toc-list]');
    els.tocBook = UI.qs('[data-toc-book]');
    els.scrim = UI.qs('[data-toc-scrim]');
    els.rail = UI.qs('[data-rail]');
    els.railToc = UI.qs('[data-rail-toc]');
    els.progress = UI.qs('[data-progress-fill]');
  }

  /* Reader knobs persist per device, not per book — someone who needs larger
     text needs it everywhere. */
  function prefs() {
    if (!window.DB) return Promise.resolve();
    return Promise.all([
      DB.settings.get('fontScale', 1),
      DB.settings.get('measure', 'normal')
    ]).then(function (v) {
      view.fs = Number(v[0]) || 1;
      view.measure = v[1] || 'normal';
      applyPrefs();
    });
  }

  function applyPrefs() {
    if (!els.reader) return;
    els.reader.style.setProperty('--fs', String(view.fs));
    els.reader.setAttribute('data-measure', view.measure);
  }

  /* ------------------------------------------------------------------- wire */
  function wire() {
    Router.onChange(function (route) { load(route); });

    /* TOC drawer (mobile). The scrim exists only to catch the dismiss tap. */
    var tocBtn = UI.qs('[data-act="toc"]');
    if (tocBtn) tocBtn.addEventListener('click', function () { toggleToc(); });
    if (els.scrim) els.scrim.addEventListener('click', function () { toggleToc(false); });

    /* One delegated listener for every toolbar button. (`Router.delegate` is
       not this — it only intercepts `a[data-route]` for soft navigation.) */
    var acts = {
      settings: openSettings,
      notes: openNotes,
      bookmark: toggleBookmark,
      share: shareChapter,
      print: function () { window.print(); }
    };
    document.addEventListener('click', function (ev) {
      var btn = ev.target.closest && ev.target.closest('[data-act]');
      if (!btn) return;
      var fn = acts[btn.getAttribute('data-act')];
      if (fn) { ev.preventDefault(); fn(); }
    });

    /* Keyboard. Arrow keys follow READING order, so in RTL the left arrow
       advances — mapping them to prev/next by physical direction would be
       backwards for half the library. */
    offShortcuts = UI.shortcuts({
      'arrowright': function () { step(I18n.dir === 'rtl' ? -1 : 1); },
      'arrowleft': function () { step(I18n.dir === 'rtl' ? 1 : -1); },
      't': function () { toggleToc(); },
      'b': toggleBookmark,
      's': openSettings,
      'escape': function () { toggleToc(false); }
    });

    /* Progress: throttled while scrolling, flushed on the way out. A reader
       who closes the tab mid-chapter must still find their place. */
    window.addEventListener('scroll', UI.throttle(onScroll, 250), { passive: true });
    window.addEventListener('pagehide', function () { save(true); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') save(true);
    });

    if (window.Access) Access.onChange(function () { load(Router.current, { keepScroll: true }); });
  }

  /* ------------------------------------------------------------------- load */
  function load(route, opts) {
    opts = opts || {};
    var b = route.book ? Content.resolveBook(route.book) : null;
    if (!b) return fail('read.error');

    var c = Content.chapter(b.ref, route.chapter) || b.chapters[0];
    if (!c) return fail('read.error');

    view.book = b;
    view.chapter = c;
    loading();

    return Access.preview(b, c)
      .then(function (p) {
        view.preview = p;
        /* A chapter with no preview allowance is not fetched at all. */
        if (!p.allowed) { renderLocked(p); return null; }
        return Content.loadChapter(b.ref, c.id, I18n.locale);
      })
      .then(function (doc) {
        if (!doc) return;
        view.doc = doc;
        render(doc, view.preview);
        buildToc();
        if (!opts.keepScroll) restore();
        /* The next chapter is very likely the next request; warming it makes
           the transition feel instant without costing a request now. */
        var n = Content.neighbours(b.ref, c.id).next;
        if (n) Content.prefetch(b.ref, [n.id], I18n.locale);
      })
      .catch(function (err) { fail('read.error', err); });
  }

  function loading() {
    if (!els.main) return;
    els.main.innerHTML = '';
    var wrap = UI.el('div', { class: 'reader-loading' });
    wrap.appendChild(UI.el('div', { class: 'sk__line sk__line--h' }));
    for (var i = 0; i < 8; i++) wrap.appendChild(UI.el('div', { class: 'sk__line' }));
    els.main.appendChild(wrap);
  }

  function fail(key, err) {
    if (!els.main) return;
    els.main.innerHTML = '';
    els.main.appendChild(UI.el('div', { class: 'reader-error' }, [
      UI.el('iconify-icon', { icon: 'lucide:book-x' }),
      UI.el('h2', { text: I18n.t(key) }),
      UI.el('p', { text: (err && err.message) || '' }),
      UI.el('div', { class: 'reader-error__actions' }, [
        UI.el('a', { class: 'btn btn--ghost', href: Router.libraryUrl({ locale: I18n.locale }),
                     text: I18n.t('nav.backToLibrary') }),
        UI.el('button', { class: 'btn btn--primary', type: 'button', text: I18n.t('ui.retry'),
                          onclick: function () { load(Router.current); } })
      ])
    ]));
  }

  /* ----------------------------------------------------------------- render */
  function render(doc, preview) {
    var b = view.book, c = view.chapter;
    var bi = Content.pickI18n(b.i18n, I18n.locale);

    els.main.innerHTML = '';
    document.title = doc.title + ' · ' + (bi.title || b.id);

    /* head */
    var head = UI.el('header', { class: 'chapter-head' }, [
      UI.el('div', { class: 'chapter-head__wrap' }, [
        UI.el('nav', { class: 'chapter-head__crumb' }, [
          UI.el('a', { href: Router.libraryUrl({ locale: I18n.locale }), text: I18n.t('nav.library') }),
          document.createTextNode(' / '),
          UI.el('a', {
            href: Router.libraryUrl({ series: b.series, locale: I18n.locale }),
            text: Content.pickI18n(b.seriesRef.i18n, I18n.locale).title || b.series
          }),
          document.createTextNode(' / '),
          UI.el('span', { text: bi.title || b.id })
        ]),
        c.part ? UI.el('div', { class: 'chapter-head__part', text: c.part }) : null,
        UI.el('h1', { text: doc.title }),
        doc.subtitle ? UI.el('p', { class: 'chapter-head__sub', text: doc.subtitle }) : null,
        UI.el('div', { class: 'chapter-head__meta' }, [
          metaSpan('lucide:hash', I18n.t('read.chapter') + ' ' + (c.index + 1)),
          metaSpan('lucide:clock', I18n.duration(doc.minutes)),
          metaSpan('lucide:type', I18n.t('lib.words', { n: I18n.compact(doc.words) }))
        ])
      ].filter(Boolean))
    ]);
    els.main.appendChild(head);

    /* body */
    var art = UI.el('article', { class: 'md', lang: doc.locale, dir: doc.dir });
    art.innerHTML = doc.html;

    /* A partial preview drops the tail from the DOM entirely rather than
       hiding it — the unpaid text must not be in the page at all. */
    if (!preview.full && preview.limit !== Infinity) {
      truncate(art, preview.limit);
    }

    var wrap = UI.el('div', { class: 'article-wrap' + (preview.full ? '' : ' gate-fade') }, art);
    els.main.appendChild(wrap);

    if (!preview.full) wrap.appendChild(softGate());

    /* Ads only in fully-unlocked chapters. Interrupting a teaser with an ad
       is the worst of both worlds. */
    if (preview.full && window.Ads) {
      Ads.mountAll(els.main, { page: 'reader', book: b.ref, chaptersRead: c.index });
      /* `injectInline` places units BETWEEN paragraphs (it only inserts after
         a p[data-p]), which is why the renderer marks them in the first place. */
      Ads.injectInline(art, { page: 'reader', book: b.ref, chaptersRead: c.index });
    }

    els.main.appendChild(chapterNav());
    if (window.I18n) I18n.apply(els.main);
  }

  function metaSpan(icon, text) {
    return UI.el('span', {}, [
      UI.el('iconify-icon', { icon: icon, 'aria-hidden': 'true' }),
      document.createTextNode(' ' + text)
    ]);
  }

  /* Keeps the first `limit` paragraphs and everything before them, discards
     the rest. Paragraph nodes are the unit because that is what the renderer
     marks with data-p. */
  function truncate(root, limit) {
    var kept = 0, cutting = false;
    Array.prototype.slice.call(root.children).forEach(function (node) {
      if (cutting) { node.remove(); return; }
      if (node.hasAttribute && node.hasAttribute('data-p')) {
        kept++;
        if (kept >= limit) cutting = true;
      }
    });
  }

  /* The in-page paywall shown at the end of a preview. */
  function softGate() {
    var req = Access.requirements(view.preview.verdict);
    var host = UI.el('div', { class: 'gate' });
    if (!req) return host;

    host.appendChild(UI.el('div', { class: 'gate__icon' }, [
      UI.el('iconify-icon', { icon: req.icon })
    ]));
    host.appendChild(UI.el('div', { class: 'gate__label', text: I18n.t('gate.previewEnds') }));
    host.appendChild(UI.el('h2', { class: 'gate__title', text: req.title }));
    host.appendChild(UI.el('p', { class: 'gate__body', text: req.body }));

    if (req.gate === 'paid' && req.price) {
      host.appendChild(UI.el('div', {
        class: 'gate__price', text: I18n.money(req.price, req.currency)
      }));
    }
    if (req.progressLabel && req.progress) {
      host.appendChild(UI.el('div', { class: 'gate__progress' }, [
        UI.el('div', { class: 'pbar' }, [
          UI.el('div', {
            class: 'pbar__fill',
            style: { width: Math.round((req.progress.ratio || 0) * 100) + '%' }
          })
        ]),
        UI.el('div', { class: 'pbar__label', text: req.progressLabel })
      ]));
    }

    host.appendChild(UI.el('div', { class: 'gate__actions' }, [
      UI.el('button', {
        class: 'btn btn--primary', type: 'button', text: req.cta,
        onclick: function () { runGate(req); }
      })
    ]));

    /* Bundles are an alternative route, not the headline — a reader who wants
       one book should not be pushed at the whole library first. */
    if (req.bundles && req.bundles.length && window.Pay) {
      host.appendChild(UI.el('p', { class: 'gate__alt' }, [
        UI.el('button', {
          type: 'button', text: I18n.t('gate.orBundle'),
          onclick: function () { Pay.openBundles(view.book.ref); }
        })
      ]));
    }
    return host;
  }

  function renderLocked(p) {
    els.main.innerHTML = '';
    var wrap = UI.el('div', { class: 'article-wrap' });
    view.preview = p;
    wrap.appendChild(softGate());
    els.main.appendChild(wrap);
    /* The contents stay browsable even when the text does not: knowing what
       is inside is part of deciding to buy it. */
    if (p.showToc !== false) buildToc();
  }

  function runGate(req) {
    if (req.action === 'affiliate' && window.Affiliate) return Affiliate.openPanel({ book: view.book.ref });
    if (req.action === 'quiz' && window.Quiz) return Quiz.open(req.quizBook || view.book.ref);
    if (req.action === 'buy' && window.Pay) return Pay.buy(view.book.ref);
    if (req.action === 'bundle' && window.Pay) return Pay.openBundles(view.book.ref);
  }

  /* -------------------------------------------------------------------- toc */
  function buildToc() {
    var b = view.book, c = view.chapter;
    if (els.tocBook) {
      var bi = Content.pickI18n(b.i18n, I18n.locale);
      els.tocBook.innerHTML = '';
      els.tocBook.appendChild(UI.el('div', {
        class: 'toc__book__series',
        text: Content.pickI18n(b.seriesRef.i18n, I18n.locale).title || b.series
      }));
      els.tocBook.appendChild(UI.el('div', { class: 'toc__book__title', text: bi.title || b.id }));
      els.tocBook.appendChild(UI.el('div', {
        class: 'toc__book__meta',
        text: I18n.t('lib.chapters', { n: b.stats.chapters }) + ' · ' + I18n.duration(b.stats.minutes)
      }));
    }

    if (els.tocList) {
      els.tocList.innerHTML = '';
      var lastPart = null;
      b.chapters.forEach(function (ch) {
        if (ch.part && ch.part !== lastPart) {
          lastPart = ch.part;
          els.tocList.appendChild(UI.el('li', { class: 'toc__part', text: ch.part }));
        }
        var ci = Content.pickI18n(ch.i18n, I18n.locale);
        els.tocList.appendChild(UI.el('li', {}, [
          UI.el('a', {
            class: 'toc__link' + (ch.id === c.id ? ' is-active' : ''),
            href: Router.readUrl(b.ref, ch.id, I18n.locale),
            'aria-current': ch.id === c.id ? 'true' : null
          }, [
            UI.el('span', { class: 'toc__n', text: String(ch.index + 1) }),
            UI.el('span', { class: 'toc__label', text: ci.title || ch.id }),
            ch.minutes ? UI.el('span', { class: 'toc__mins', text: I18n.duration(ch.minutes) }) : null
          ].filter(Boolean))
        ]));
      });
    }

    railToc();
  }

  /* The right rail lists headings WITHIN the chapter. `level` is the RAW
     markdown level, and the renderer only collects levels 1-3; level 1 is the
     chapter title, already shown in the header, so the rail is 2-3. */
  function railToc() {
    if (!els.railToc) return;
    var heads = (view.doc && view.doc.headings) || [];
    els.railToc.innerHTML = '';
    var useful = heads.filter(function (h) { return h.level >= 2 && h.level <= 3; });
    if (els.rail) els.rail.hidden = useful.length < 2;
    if (els.reader) els.reader.classList.toggle('has-rail', useful.length >= 2);
    useful.forEach(function (h) {
      els.railToc.appendChild(UI.el('li', { 'data-depth': String(h.level) }, [
        UI.el('a', { href: '#' + h.id, text: h.text })
      ]));
    });
    spy(useful);
  }

  /* Scroll-spy. IntersectionObserver rather than scroll math so it costs
     nothing while the reader is still. */
  var spyOff = null;
  function spy(heads) {
    if (spyOff) { spyOff(); spyOff = null; }
    if (!heads.length || !('IntersectionObserver' in window)) return;
    var links = {};
    UI.qsa('a', els.railToc).forEach(function (a) {
      links[a.getAttribute('href').slice(1)] = a;
    });
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        UI.qsa('.is-active', els.railToc).forEach(function (a) { a.classList.remove('is-active'); });
        var a = links[en.target.id];
        if (a) a.classList.add('is-active');
      });
    }, { rootMargin: '-80px 0px -70% 0px' });
    heads.forEach(function (h) {
      var node = document.getElementById(h.id);
      if (node) obs.observe(node);
    });
    spyOff = function () { obs.disconnect(); };
  }

  function toggleToc(force) {
    if (!els.toc) return;
    var open = force != null ? force : !els.toc.classList.contains('is-open');
    els.toc.classList.toggle('is-open', open);
    if (els.scrim) els.scrim.classList.toggle('is-open', open);
    UI.lockScroll(open && UI.isMobile());
  }

  /* --------------------------------------------------------------- chapters */
  function chapterNav() {
    var n = Content.neighbours(view.book.ref, view.chapter.id);
    var nav = UI.el('nav', { class: 'chapter-nav' });
    if (n.prev) nav.appendChild(navLink(n.prev, 'prev'));
    if (n.next) nav.appendChild(navLink(n.next, 'next'));
    if (!n.next) nav.appendChild(finish());
    return nav;
  }

  function navLink(ch, dir) {
    var ci = Content.pickI18n(ch.i18n, I18n.locale);
    var icon = dir === 'next'
      ? (I18n.dir === 'rtl' ? 'lucide:arrow-left' : 'lucide:arrow-right')
      : (I18n.dir === 'rtl' ? 'lucide:arrow-right' : 'lucide:arrow-left');
    return UI.el('a', {
      class: 'chapter-nav__link chapter-nav__link--' + dir,
      href: Router.readUrl(view.book.ref, ch.id, I18n.locale)
    }, [
      UI.el('iconify-icon', { icon: icon, 'aria-hidden': 'true' }),
      UI.el('span', { class: 'chapter-nav__body' }, [
        UI.el('span', { class: 'chapter-nav__dir', text: I18n.t('read.' + dir + 'Chapter') }),
        UI.el('span', { class: 'chapter-nav__title', text: ci.title || ch.id })
      ])
    ]);
  }

  function finish() {
    return UI.el('div', { class: 'finish' }, [
      UI.el('div', { class: 'finish__card' }, [
        UI.el('iconify-icon', { class: 'finish__icon', icon: 'lucide:party-popper' }),
        UI.el('h2', { class: 'finish__title', text: I18n.t('read.finished') }),
        UI.el('p', { class: 'finish__body', text: I18n.t('read.finishedHint') }),
        UI.el('div', { class: 'finish__actions' }, [
          UI.el('a', {
            class: 'btn btn--primary',
            href: Router.libraryUrl({ locale: I18n.locale }),
            text: I18n.t('nav.backToLibrary')
          })
        ])
      ])
    ]);
  }

  function step(delta) {
    var n = Content.neighbours(view.book.ref, view.chapter.id);
    var target = delta > 0 ? n.next : n.prev;
    if (target) Router.go(Router.readUrl(view.book.ref, target.id, I18n.locale));
  }

  /* --------------------------------------------------------------- progress */
  function onScroll() {
    var ratio = scrollRatio();
    if (els.progress) els.progress.style.width = (ratio * 100) + '%';
    save(false, ratio);
  }

  function scrollRatio() {
    var h = document.documentElement.scrollHeight - window.innerHeight;
    return h > 0 ? UI.clamp(window.scrollY / h, 0, 1) : 0;
  }

  var lastSaved = 0;
  function save(force, ratio) {
    if (!window.DB || !view.book || !view.chapter) return;
    var now = Date.now();
    if (!force && now - lastSaved < 4000) return;
    lastSaved = now;
    DB.progress.set(view.book.ref, view.chapter.id,
      ratio != null ? ratio : scrollRatio(),
      { locale: I18n.locale, scrollY: Math.round(window.scrollY) });
  }

  function restore() {
    if (!window.DB) return;
    DB.progress.get(view.book.ref, view.chapter.id).then(function (rec) {
      /* Only restore a genuine mid-chapter position. Sending someone back to
         97% of a chapter they finished is disorienting, and the top is the
         right place to re-read from. */
      if (!rec || rec.done || !rec.scrollY || (rec.ratio || 0) < 0.04) return;
      window.scrollTo({ top: rec.scrollY, behavior: 'auto' });
      /* The toast's callback option is `action` (paired with `actionLabel`);
         both are required before the button is rendered at all. */
      UI.toast(I18n.t('lib.continueIn', { n: Math.round((rec.ratio || 0) * 100) }), {
        type: 'info',
        actionLabel: I18n.t('nav.back'),
        action: function () { window.scrollTo({ top: 0, behavior: 'smooth' }); }
      });
    });
  }

  /* --------------------------------------------------------------- controls */
  function toggleBookmark() {
    if (!window.DB || !view.book) return;
    DB.bookmarks.toggle(view.book.ref, view.chapter.id, {
      title: view.doc ? view.doc.title : view.chapter.id,
      locale: I18n.locale
    }).then(function (on) {
      UI.toast(I18n.t(on ? 'read.bookmarked' : 'read.bookmark'), { type: on ? 'success' : 'info' });
      paintBookmark(on);
    });
  }

  function paintBookmark(on) {
    var btn = UI.qs('[data-act="bookmark"]');
    if (!btn) return;
    btn.setAttribute('aria-pressed', String(!!on));
    var icon = btn.querySelector('iconify-icon');
    if (icon) icon.setAttribute('icon', on ? 'lucide:bookmark-check' : 'lucide:bookmark');
  }

  function shareChapter() {
    /* `UI.share` never rejects — it RESOLVES with 'native' | 'copied' |
       'cancelled' | 'failed', already falling back to the clipboard itself.
       So the outcome is reported from the resolved value, not a .catch. */
    UI.share({
      title: view.doc ? view.doc.title : document.title,
      url: location.href
    }).then(function (how) {
      if (how === 'copied') UI.toast(I18n.t('read.copied'), { type: 'success' });
      else if (how === 'failed') UI.toast(I18n.t('ui.error'), { type: 'error' });
    });
  }

  function openSettings() {
    var body = UI.el('div', {});

    body.appendChild(row(I18n.t('read.fontSize'), seg(
      [['0.85', 'A-'], ['1', 'A'], ['1.3', 'A+'], ['1.6', 'A++']],
      String(view.fs),
      function (v) {
        view.fs = Number(v);
        applyPrefs();
        if (window.DB) DB.settings.set('fontScale', view.fs);
      }
    )));

    body.appendChild(row(I18n.t('read.measure'), seg(
      [['narrow', I18n.t('read.narrow')], ['normal', I18n.t('read.normal')], ['wide', I18n.t('read.wide')]],
      view.measure,
      function (v) {
        view.measure = v;
        applyPrefs();
        if (window.DB) DB.settings.set('measure', v);
      }
    )));

    var themes = ((Content.config.reader || {}).themes || ['light', 'dark', 'sepia', 'night']);
    body.appendChild(row(I18n.t('nav.theme'), seg(
      themes.map(function (t) { return [t, I18n.t('read.theme.' + t)]; }),
      UI.theme.get(),
      function (v) { UI.theme.set(v); }
    )));

    UI.sheet({ title: I18n.t('set.title'), body: body, size: 'sm' });
  }

  function row(label, control) {
    return UI.el('div', { class: 'set-row' }, [
      UI.el('div', { class: 'set-row__label', text: label }),
      control
    ]);
  }

  function seg(options, active, onPick) {
    var wrap = UI.el('div', { class: 'seg' });
    options.forEach(function (o) {
      var btn = UI.el('button', {
        type: 'button', text: o[1],
        'aria-pressed': String(o[0] === active),
        onclick: function () {
          UI.qsa('button', wrap).forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
          btn.setAttribute('aria-pressed', 'true');
          onPick(o[0]);
        }
      });
      wrap.appendChild(btn);
    });
    return wrap;
  }

  function openNotes() {
    if (!window.DB || !view.book) return;
    DB.notes.get(view.book.ref, view.chapter.id).then(function (text) {
      var area = UI.el('textarea', {
        class: 'note-editor', rows: '8',
        placeholder: I18n.t('read.notePlaceholder')
      });
      area.value = text || '';
      UI.sheet({
        title: I18n.t('read.notes'),
        body: area,
        size: 'sm',
        actions: [
          { label: I18n.t('ui.cancel'), variant: 'ghost' },
          {
            label: I18n.t('ui.save'), variant: 'primary',
            onClick: function () {
              DB.notes.set(view.book.ref, view.chapter.id, area.value, { locale: I18n.locale })
                .then(function () { UI.toast(I18n.t('read.noteSaved'), { type: 'success' }); });
            }
          }
        ]
      });
    });
  }
})();
