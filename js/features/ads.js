/* =============================================================================
 * js/features/ads.js — the ads engine
 * -----------------------------------------------------------------------------
 * Ads pay for the free tier. That gives them a budget of trust, and this engine
 * is written to spend it carefully. Every rule below exists because the obvious
 * cheap alternative makes reading worse:
 *
 *   RESERVED SPACE      Every slot reserves its height before anything loads.
 *                       An ad that appears and shoves the paragraph you are
 *                       reading down the page is the single most hostile thing
 *                       an ad can do. No slot ever changes size after render.
 *
 *   NEVER MID-SENTENCE  Inline ads land between paragraphs, at a configurable
 *                       stride, never inside a heading, list, table, blockquote
 *                       or code block, and never adjacent to another ad.
 *
 *   LAZY + VIEWABLE     Nothing renders until it is near the viewport. An
 *                       impression is only counted after the unit has been
 *                       >= viewabilityThreshold visible for viewabilityDwellMs
 *                       — the same standard we would want applied to us.
 *
 *   CAPPED              Per-zone session caps and per-campaign daily caps, both
 *                       persisted, so the tenth chapter is not the tenth time
 *                       you see the same pitch.
 *
 *   CONSENT-GATED       Personalised ads require explicit opt-in. Refusing costs
 *                       the reader nothing: non-personalised house ads still
 *                       render, so "no" is a real choice rather than a wall.
 *
 *   ENTITLED = SILENT   Anyone who paid, or who unlocked the library, sees no
 *                       ads at all. `hideForEntitled` is honoured everywhere,
 *                       including slots already on the page.
 *
 *   CLOSEABLE           After allowCloseAfterMs a unit can be dismissed, and it
 *                       stays dismissed for the session.
 *
 *   MOTION-AWARE        prefers-reduced-motion disables rotation and animation.
 *
 *   window.Ads = {
 *     init(opts)                 -> Promise
 *     mount(zoneId, host, ctx)   -> Promise<slot|null>
 *     mountAll(root, ctx)        -> Promise<slot[]>
 *     injectInline(article, ctx) -> Promise<slot[]>
 *     injectGrid(grid, ctx)      -> Promise<slot[]>
 *     refresh() / destroyAll()
 *     consent: { get, set, ask, required }
 *     stats() / isSilent()
 *   }
 *
 * Depends on: Content, I18n, UI, DB   (Access, Pay, Affiliate, Quiz optional)
 * ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ config */
  var _inv = null;             // content/ads.json
  var _slots = [];             // live slots
  var _consent = null;         // { personalised, at }
  var _silent = null;          // cached "reader is entitled" verdict
  var _ready = null;
  var _seq = 0;

  function cfg() { return (window.Content && Content.config) || {}; }
  function ads() { return cfg().ads || {}; }
  function policy() { return ads().policy || {}; }
  function zones() { return ads().zones || []; }
  function zoneById(id) {
    return zones().filter(function (z) { return z.id === id; })[0] || null;
  }
  function t(k, v) { return window.I18n ? I18n.t(k, v) : k; }
  function locale() { return window.I18n ? I18n.locale : 'en'; }
  function esc(s) { return window.UI ? UI.esc(s) : String(s == null ? '' : s); }
  function reduceMotion() {
    return policy().respectReduceMotion !== false &&
           window.UI && UI.prefersReducedMotion();
  }

  /* ----------------------------------------------------------------- consent */
  var CONSENT_KEY = function () {
    return (ads().consent && ads().consent.storageKey) || 'w5d.consent';
  };

  function consentGet() {
    if (_consent) return _consent;
    try {
      var raw = localStorage.getItem(CONSENT_KEY());
      if (!raw) return null;
      var v = JSON.parse(raw);
      var days = (ads().consent && ads().consent.expireDays) || 180;
      if (v && v.at && Date.now() - v.at > days * 864e5) {
        localStorage.removeItem(CONSENT_KEY());
        return null;                       // consent is a lease, not a deed
      }
      _consent = v;
      return v;
    } catch (e) { return null; }
  }

  function consentSet(personalised) {
    _consent = { personalised: !!personalised, at: Date.now() };
    try { localStorage.setItem(CONSENT_KEY(), JSON.stringify(_consent)); } catch (e) {}
    if (window.DB) DB.settings.set('ads.consent', _consent);
    emit('ads:consent', _consent);
    refresh();
    return _consent;
  }

  function consentRequired() {
    return !!(ads().consent && ads().consent.required);
  }

  /** May we run a *personalised* provider (AdSense with ad personalisation)? */
  function personalisedAllowed() {
    if (!consentRequired()) {
      return (ads().consent || {}).personalisedByDefault !== false;
    }
    var c = consentGet();
    return !!(c && c.personalised);
  }

  /**
   * The soft/hard distinction matters. `soft`: house (contextual, non-tracking)
   * ads run before a decision, because a house ad for our own books profiles
   * nobody. `hard`: nothing renders until the reader answers.
   */
  function mayRenderBeforeConsent() {
    if (!consentRequired()) return true;
    return ((ads().consent || {}).mode || 'soft') === 'soft';
  }

  function askConsent() {
    if (!window.UI || consentGet()) return Promise.resolve(consentGet());
    return new Promise(function (resolve) {
      var m = UI.modal({
        title: t('ads.consentTitle'),
        size: 'sm',
        closable: false,
        body: UI.el('div', { class: 'ads-consent' }, [
          UI.el('p', { class: 'ads-consent__body', text: t('ads.consentBody') })
        ]),
        actions: [
          { id: 'basic', label: t('ads.consentBasic'), variant: 'ghost',
            onClick: function () { resolve(consentSet(false)); } },
          { id: 'ok', label: t('ads.consentAccept'), variant: 'primary',
            onClick: function () { resolve(consentSet(true)); } }
        ]
      });
      void m;
    });
  }

  /* ------------------------------------------------------------- entitlement */
  /** Anyone who paid gets silence. Checked once, invalidated on db:change. */
  function isSilent() {
    if (policy().hideForEntitled === false) return Promise.resolve(false);
    if (_silent !== null) return Promise.resolve(_silent);
    if (!window.Access) { _silent = false; return Promise.resolve(false); }
    return Access.isAdFree().then(function (free) {
      _silent = !!free;
      return _silent;
    }).catch(function () { _silent = false; return false; });
  }

  /* ------------------------------------------------------------------- init  */
  function init(opts) {
    if (_ready) return _ready;
    opts = opts || {};
    if (!ads().enabled) {
      _ready = Promise.resolve({ enabled: false });
      return _ready;
    }
    var url = opts.inventory || 'content/ads.json';
    _ready = fetch(url, { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (inv) {
        _inv = inv || { campaigns: [], fallback: null };
        consentGet();
        /* Keep the event store from growing without bound on a device that
           reads here for years. */
        if (window.DB && DB.ads && DB.ads.prune) DB.ads.prune(30);
        return { enabled: true, campaigns: (_inv.campaigns || []).length };
      });
    return _ready;
  }

  /* -------------------------------------------------------------- selection  */
  /**
   * Pick a campaign for a zone. Filters first (hard rules), then weighted
   * random among survivors — weights let a campaign be *more likely* without
   * ever being the *only* thing a reader sees.
   */
  function selectCampaign(zone, ctx) {
    ctx = ctx || {};
    var pool = (_inv && _inv.campaigns || []).filter(function (c) {
      if (c.enabled === false) return false;
      if (c.zones && c.zones.length && c.zones.indexOf(zone.id) < 0) return false;
      if (c.formats && c.formats.length && zone.format &&
          c.formats.indexOf(zone.format) < 0) return false;
      if (dismissed.has(c.id)) return false;
      return targetingOk(c, ctx);
    });
    if (!pool.length) return Promise.resolve(null);

    /* Cap checks need the event store, so they run async over the survivors. */
    return Promise.all(pool.map(function (c) {
      return capOk(zone, c).then(function (ok) { return ok ? c : null; });
    })).then(function (rows) {
      var live = rows.filter(Boolean);
      if (!live.length) return null;

      var top = Math.min.apply(null, live.map(function (c) {
        return c.priority == null ? 100 : c.priority;
      }));
      var tier = live.filter(function (c) {
        return (c.priority == null ? 100 : c.priority) === top;
      });
      return weighted(tier);
    });
  }

  function weighted(list) {
    var total = list.reduce(function (s, c) { return s + (c.weight || 1); }, 0);
    var r = Math.random() * total;
    for (var i = 0; i < list.length; i++) {
      r -= (list[i].weight || 1);
      if (r <= 0) return list[i];
    }
    return list[list.length - 1];
  }

  function targetingOk(c, ctx) {
    var tg = c.targeting || {};
    if (tg.entitled === false && ctx.entitled) return false;
    if (tg.entitled === true && !ctx.entitled) return false;
    if (tg.minChaptersRead != null &&
        (ctx.chaptersRead || 0) < tg.minChaptersRead) return false;
    if (tg.series && tg.series.length && ctx.series &&
        tg.series.indexOf(ctx.series) < 0) return false;
    if (tg.books && tg.books.length && ctx.book &&
        tg.books.indexOf(ctx.book) < 0) return false;
    if (tg.locales && tg.locales.length &&
        tg.locales.indexOf(locale()) < 0) return false;
    if (tg.gates && tg.gates.length && ctx.gate &&
        tg.gates.indexOf(ctx.gate) < 0) return false;
    return true;
  }

  /** Zone session cap AND campaign daily cap must both pass. */
  function capOk(zone, c) {
    if (!window.DB || !DB.ads) return Promise.resolve(true);
    var zoneCap = zone.sessionCap != null
      ? zone.sessionCap
      : policy().sessionFrequencyCapPerZone;
    var dayCap = (c.caps && c.caps.perDay != null)
      ? c.caps.perDay
      : policy().dailyFrequencyCapPerCampaign;
    var sessCap = c.caps && c.caps.perSession != null ? c.caps.perSession : null;

    return Promise.all([
      zoneCap ? DB.ads.countSession(zone.id, 'render') : Promise.resolve(0),
      dayCap ? DB.ads.countToday(c.id, 'render') : Promise.resolve(0),
      sessCap ? countSessionCampaign(c.id) : Promise.resolve(0)
    ]).then(function (r) {
      if (zoneCap && r[0] >= zoneCap) return false;
      if (dayCap && r[1] >= dayCap) return false;
      if (sessCap && r[2] >= sessCap) return false;
      return true;
    }).catch(function () { return true; });
  }

  /* DB.ads has no per-campaign session counter; derive one from the session
     index rather than widening the storage schema for a single caller. */
  function countSessionCampaign(campaignId) {
    if (!window.DB || !DB.all) return Promise.resolve(0);
    return DB.all('adEvents', { index: 'session', query: DB.ads.session })
      .then(function (rows) {
        return rows.filter(function (r) {
          return r.campaign === campaignId && r.type === 'render';
        }).length;
      }).catch(function () { return 0; });
  }

  var dismissed = new Set();   // campaign ids closed by the reader this session

  /* ------------------------------------------------------------- dimensions  */
  /**
   * Reserve height before render. The chosen size is the largest declared size
   * that fits the host width, so a 970x90 leaderboard degrades to 320x100 on a
   * phone instead of overflowing or collapsing.
   */
  function chooseSize(zone, hostWidth) {
    var sizes = (zone.sizes || []).slice().sort(function (a, b) { return b[0] - a[0]; });
    if (!sizes.length) return [0, 250];
    for (var i = 0; i < sizes.length; i++) {
      if (sizes[i][0] <= hostWidth) return sizes[i];
    }
    return sizes[sizes.length - 1];
  }

  /* ------------------------------------------------------------------ mount  */
  /**
   * Create a slot in `host` for `zoneId`.
   * Resolves to null when the zone is disabled, the reader is entitled, the
   * page cap is reached, or consent is pending in `hard` mode.
   */
  function mount(zoneId, host, ctx) {
    ctx = ctx || {};
    if (!host) return Promise.resolve(null);

    return init().then(function () {
      if (!ads().enabled) return null;
      var zone = zoneById(zoneId);
      if (!zone || zone.enabled === false) return null;

      return isSilent().then(function (silent) {
        if (silent) return null;
        if (!mayRenderBeforeConsent() && !consentGet()) return null;

        var max = policy().maxPerPage;
        if (max && _slots.filter(function (s) { return !s.destroyed; }).length >= max) {
          return null;
        }

        var width = host.clientWidth || host.offsetWidth ||
                    (host.parentElement && host.parentElement.clientWidth) || 320;
        var size = chooseSize(zone, width);

        var el = document.createElement('aside');
        el.className = 'ad ad--' + (zone.format || 'rectangle') +
                       ' ad--' + zone.id + ' is-reserved';
        el.setAttribute('data-ad-zone', zone.id);
        el.setAttribute('role', 'complementary');
        el.setAttribute('aria-label', t('ads.label'));
        /* Reserve the box now. This is the anti-shift guarantee: the height is
           set before any creative exists and is never changed afterwards. */
        el.style.minHeight = size[1] + 'px';
        el.innerHTML = '<span class="ad__reserving" aria-hidden="true"></span>';
        host.appendChild(el);

        var slot = {
          id: 'slot' + (++_seq),
          zone: zone,
          el: el,
          size: size,
          ctx: ctx,
          campaign: null,
          rendered: false,
          viewed: false,
          destroyed: false,
          rotateTimer: 0,
          unobserve: null,
          unenter: null,
          ready: null      // resolves with the campaign (or null) once filled
        };
        /* `mount` deliberately resolves before the creative exists — waiting for
           the viewport would make the whole call hang above the fold. Callers
           that genuinely need the creative (tests, measurement, teardown
           ordering) await `slot.ready` instead. */
        slot.ready = new Promise(function (resolve) { slot._settle = resolve; });
        _slots.push(slot);

        /* Lazy: nothing is chosen or drawn until the slot nears the viewport. */
        slot.unenter = window.UI
          ? UI.onEnter(el, function () { fill(slot); },
                       policy().lazyLoadRootMargin || '320px')
          : (fill(slot), function () {});

        return slot;
      });
    });
  }

  function mountAll(root, ctx) {
    root = root || document;
    var hosts = Array.prototype.slice.call(root.querySelectorAll('[data-ad-slot]'));
    return Promise.all(hosts.map(function (h) {
      return mount(h.getAttribute('data-ad-slot'), h, ctx);
    })).then(function (r) { return r.filter(Boolean); });
  }

  /* ------------------------------------------------------------------- fill  */
  function fill(slot) {
    /* Every exit path must settle `slot.ready`, otherwise anyone awaiting a
       slot that got destroyed or fell through to the fallback waits forever. */
    function done(c) {
      if (slot._settle) { slot._settle(c); slot._settle = null; }
      return c;
    }
    if (slot.destroyed) return Promise.resolve(done(null));
    var zone = slot.zone;

    return selectCampaign(zone, slot.ctx).then(function (c) {
      if (slot.destroyed) return done(null);

      if (!c) {
        renderFallback(slot);
        return done(null);
      }
      slot.campaign = c;
      log('request', zone.id, c.id);

      if ((ads().provider || 'house') === 'adsense' && adsenseReady(zone)) {
        renderAdsense(slot);
      } else {
        renderHouse(slot, c);
      }

      slot.rendered = true;
      log('render', zone.id, c.id, { format: zone.format, size: slot.size.join('x') });
      watchViewability(slot);
      scheduleRotation(slot);
      return done(c);
    }).catch(function () {
      /* A broken creative must not leave a permanently pending slot. */
      if (!slot.destroyed) renderFallback(slot);
      return done(null);
    });
  }

  /* ------------------------------------------------------------- house render */
  function renderHouse(slot, c) {
    var d = window.Content ? Content.pickI18n(c, locale()) : (c.i18n || {}).en || {};
    var st = c.style || {};
    var zone = slot.zone;
    var closeable = policy().allowCloseAfterMs != null;

    slot.el.classList.remove('is-reserved');
    slot.el.classList.add('ad--house', 'is-live');
    if (st.pattern) slot.el.setAttribute('data-pattern', st.pattern);
    if (st.accent) slot.el.style.setProperty('--ad-accent', st.accent);

    slot.el.innerHTML =
      '<span class="ad__label">' + esc(d.disclosure || t('ads.label')) + '</span>' +
      (closeable
        ? '<button class="ad__close" type="button" hidden ' +
          'aria-label="' + esc(t('ads.close')) + '" data-ad-close>' +
            '<iconify-icon icon="lucide:x"></iconify-icon>' +
          '</button>'
        : '') +
      '<div class="ad__inner">' +
        (d.eyebrow ? '<p class="ad__eyebrow">' + esc(d.eyebrow) + '</p>' : '') +
        '<h3 class="ad__headline">' + esc(d.headline || '') + '</h3>' +
        (d.body ? '<p class="ad__body">' + esc(d.body) + '</p>' : '') +
        (d.cta
          ? '<button class="ad__cta" type="button" data-ad-cta>' +
              esc(d.cta) +
              '<iconify-icon icon="lucide:arrow-right"></iconify-icon>' +
            '</button>'
          : '') +
      '</div>' +
      '<button class="ad__why" type="button" data-ad-why>' +
        esc(t('ads.why')) +
      '</button>';

    var cta = slot.el.querySelector('[data-ad-cta]');
    if (cta) cta.addEventListener('click', function () { activate(slot, c); });

    var why = slot.el.querySelector('[data-ad-why]');
    if (why) why.addEventListener('click', function () { explain(slot, c); });

    var close = slot.el.querySelector('[data-ad-close]');
    if (close) {
      /* The close button only appears after the reader has had a moment to see
         what they are closing — an instantly-dismissable ad is a mis-tap trap,
         and a never-dismissable one is a hostage situation. */
      setTimeout(function () {
        if (!slot.destroyed) close.hidden = false;
      }, policy().allowCloseAfterMs || 8000);
      close.addEventListener('click', function () {
        dismissed.add(c.id);
        log('close', zone.id, c.id);
        destroy(slot, true);
      });
    }
    void zone;
  }

  function renderFallback(slot) {
    var f = (_inv && _inv.fallback) || null;
    var d = f && window.Content ? Content.pickI18n(f, locale()) : (f && f.i18n && f.i18n.en) || {};
    slot.el.classList.remove('is-reserved');
    slot.el.classList.add('ad--empty');
    /* Keep the reserved height: collapsing it here would shift the page, which
       is exactly what the reservation was for. */
    slot.el.innerHTML =
      '<div class="ad__inner ad__inner--empty">' +
        '<h3 class="ad__headline">' + esc(d.headline || '') + '</h3>' +
        (d.body ? '<p class="ad__body">' + esc(d.body) + '</p>' : '') +
      '</div>';
  }

  /* ----------------------------------------------------------- adsense render */
  function adsenseReady(zone) {
    var a = ads().adsense || {};
    return !!(a.client && a.slots && a.slots[zone.id]);
  }

  function renderAdsense(slot) {
    var a = ads().adsense || {};
    ensureAdsenseScript(a);
    slot.el.classList.remove('is-reserved');
    slot.el.classList.add('ad--adsense', 'is-live');
    slot.el.innerHTML =
      '<span class="ad__label">' + esc(t('ads.label')) + '</span>' +
      '<ins class="adsbygoogle" style="display:block;width:100%;height:' +
        slot.size[1] + 'px"' +
        ' data-ad-client="' + esc(a.client) + '"' +
        ' data-ad-slot="' + esc(a.slots[slot.zone.id]) + '"' +
        (a.testMode ? ' data-adtest="on"' : '') +
        /* Without consent we must request non-personalised ads explicitly. */
        (personalisedAllowed() ? '' : ' data-npa-on-unknown-consent="1"') +
      '></ins>';
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
      if (!personalisedAllowed()) window.adsbygoogle.requestNonPersonalizedAds = 1;
    } catch (e) { /* blocked or offline — the reserved box simply stays empty */ }
  }

  var _adsenseLoaded = false;
  function ensureAdsenseScript(a) {
    if (_adsenseLoaded || !a.client) return;
    _adsenseLoaded = true;
    var s = document.createElement('script');
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' +
            encodeURIComponent(a.client);
    document.head.appendChild(s);
  }

  /* -------------------------------------------------------------- viewability */
  /**
   * An impression is only real if a human could have seen it. We use the same
   * bar we would want applied to us: >= threshold of pixels visible for at
   * least dwell ms, counted once.
   */
  function watchViewability(slot) {
    if (!window.UI || !UI.observeVisible) return;
    slot.unobserve = UI.observeVisible(slot.el, function (visible) {
      if (!visible || slot.viewed || slot.destroyed) return;
      slot.viewed = true;
      log('view', slot.zone.id, slot.campaign && slot.campaign.id, {
        size: slot.size.join('x')
      });
    }, {
      threshold: policy().viewabilityThreshold || 0.5,
      dwell: policy().viewabilityDwellMs || 1000,
      once: true
    });
  }

  /* ----------------------------------------------------------------- rotation */
  function scheduleRotation(slot) {
    var every = policy().rotateEveryMs;
    if (!every || reduceMotion()) return;      // motion-sensitive readers opt out
    if (slot.rotateTimer) clearTimeout(slot.rotateTimer);
    slot.rotateTimer = setTimeout(function () {
      if (slot.destroyed) return;
      /* Only rotate what nobody is looking at: swapping the creative under a
         reader's eyes is disorienting and steals the click they were about to
         make. */
      var r = slot.el.getBoundingClientRect();
      var onScreen = r.bottom > 0 && r.top < window.innerHeight;
      if (onScreen) { scheduleRotation(slot); return; }
      rotate(slot);
    }, every);
  }

  function rotate(slot) {
    if (slot.destroyed) return;
    var prev = slot.campaign && slot.campaign.id;
    selectCampaign(slot.zone, slot.ctx).then(function (c) {
      if (slot.destroyed) return;
      if (!c || c.id === prev) { scheduleRotation(slot); return; }
      slot.viewed = false;
      if (slot.unobserve) { slot.unobserve(); slot.unobserve = null; }
      slot.campaign = c;
      renderHouse(slot, c);
      log('render', slot.zone.id, c.id, { rotated: true });
      watchViewability(slot);
      scheduleRotation(slot);
    });
  }

  /* ------------------------------------------------------------------ actions */
  function activate(slot, c) {
    log('click', slot.zone.id, c.id);
    var a = c.action || {};
    var target = a.target;

    if (a.type === 'bundles') {
      if (window.Pay) {
        var bundle = ((cfg().monetization || {}).bundles || [])
          .filter(function (b) { return b.id === target; })[0];
        if (bundle) return Pay.buyBundle(bundle);
        return Pay.openBundles(slot.ctx.book || null);
      }
      return;
    }
    if (a.type === 'affiliate') {
      if (window.Affiliate) return Affiliate.openPanel();
      return;
    }
    if (a.type === 'quiz') {
      var ref = target || slot.ctx.quizBook || slot.ctx.book;
      if (window.Quiz && ref) return Quiz.open(ref);
      return;
    }
    if (a.type === 'book' && window.Router && target) {
      return Router.go(Router.readUrl(target));
    }
    if (a.type === 'url' && target) {
      if (/^https?:/i.test(target)) window.open(target, '_blank', 'noopener');
      else location.href = target;
      return;
    }
  }

  /**
   * "Why this ad?" — an ad that will not explain itself does not deserve the
   * space. This tells the truth: which campaign, why it was chosen, what is
   * stored, and how to make it stop.
   */
  function explain(slot, c) {
    if (!window.UI) return;
    var d = window.Content ? Content.pickI18n(c, locale()) : {};
    var cons = consentGet();
    var body = UI.el('div', { class: 'ads-why' });
    body.innerHTML =
      '<p class="ads-why__lede">' + esc(d.headline || '') + '</p>' +
      '<dl class="ads-why__list">' +
        row(t('ads.label'), esc(d.disclosure || t('ads.label'))) +
        row('Campaign', '<code>' + esc(c.id) + '</code>') +
        row('Zone', '<code>' + esc(slot.zone.id) + '</code>') +
        row('Provider', esc(ads().provider || 'house')) +
        row('Personalised', personalisedAllowed() ? 'yes' : 'no') +
        row('Consent', cons ? (cons.personalised ? 'granted' : 'basic only') : 'not asked') +
      '</dl>' +
      '<p class="ads-why__note">' + esc(t('ads.removeHint')) + '</p>';

    UI.modal({
      title: t('ads.why'), size: 'sm', body: body,
      actions: [
        { id: 'manage', label: t('ads.consentManage'), variant: 'ghost',
          onClick: function () {
            try { localStorage.removeItem(CONSENT_KEY()); } catch (e) {}
            _consent = null;
            setTimeout(askConsent, 250);
          } },
        { id: 'remove', label: t('ads.remove'), variant: 'primary',
          onClick: function () {
            if (window.Pay) Pay.openBundles(slot.ctx.book || null);
          } },
        { id: 'close', label: t('ui.close') }
      ]
    });

    function row(k, v) {
      return '<div class="ads-why__row"><dt>' + esc(k) + '</dt><dd>' + v + '</dd></div>';
    }
  }

  /* -------------------------------------------------------- inline insertion */
  /**
   * Insert in-article units between paragraphs.
   *
   * The markdown renderer stamps `data-p` on every paragraph, which is what
   * makes this safe: we only ever insert *after* a real paragraph node, so an
   * ad can never land inside a heading, list, table, blockquote or code block,
   * and never between a figure and its caption.
   */
  function injectInline(article, ctx) {
    if (!article) return Promise.resolve([]);
    return init().then(function () {
      if (!ads().enabled) return [];
      return isSilent().then(function (silent) {
        if (silent) return [];

        var inlineZones = zones().filter(function (z) {
          return z.enabled !== false && z.position === 'in-article' && z.inline;
        });
        if (!inlineZones.length) return [];

        var paras = Array.prototype.slice.call(article.querySelectorAll('p[data-p]'));
        if (paras.length < 6) return [];      // too short to interrupt at all

        var jobs = [];
        inlineZones.forEach(function (z) {
          var stride = z.inline.everyNParagraphs || 14;
          var maxIns = z.inline.maxInsertions || 2;
          var minWords = policy().minWordsBetweenInline || 0;
          var placed = 0, wordsSince = 0, lastIndex = -99;

          for (var i = 0; i < paras.length && placed < maxIns; i++) {
            wordsSince += (paras[i].textContent || '').split(/\s+/).length;
            var far = (i - lastIndex) >= stride;
            var enough = !minWords || wordsSince >= minWords;
            /* Never as the last thing in the article — that is the bottom
               zone's job, and two ads in a row reads as a wall. */
            var notLast = i < paras.length - 2;
            if (far && enough && notLast) {
              var holder = document.createElement('div');
              holder.className = 'ad-inline';
              holder.setAttribute('data-ad-slot', z.id);
              paras[i].insertAdjacentElement('afterend', holder);
              jobs.push(mount(z.id, holder, ctx));
              placed++; lastIndex = i; wordsSince = 0;
            }
          }
        });
        return Promise.all(jobs).then(function (r) { return r.filter(Boolean); });
      });
    });
  }

  /** Same idea for a card grid: insert after every Nth card. */
  function injectGrid(grid, ctx) {
    if (!grid) return Promise.resolve([]);
    return init().then(function () {
      if (!ads().enabled) return [];
      return isSilent().then(function (silent) {
        if (silent) return [];
        var gz = zones().filter(function (z) {
          return z.enabled !== false && z.position === 'in-grid' && z.inline;
        });
        if (!gz.length) return [];

        var cards = Array.prototype.slice.call(grid.children).filter(function (n) {
          return !n.classList.contains('ad-grid');
        });
        var jobs = [];
        gz.forEach(function (z) {
          var stride = z.inline.everyNCards || 6;
          var maxIns = z.inline.maxInsertions || 2;
          var placed = 0;
          for (var i = stride - 1; i < cards.length && placed < maxIns; i += stride) {
            var holder = document.createElement('div');
            holder.className = 'ad-grid';
            holder.setAttribute('data-ad-slot', z.id);
            cards[i].insertAdjacentElement('afterend', holder);
            jobs.push(mount(z.id, holder, ctx));
            placed++;
          }
        });
        return Promise.all(jobs).then(function (r) { return r.filter(Boolean); });
      });
    });
  }

  /* ------------------------------------------------------------- lifecycle   */
  function destroy(slot, collapse) {
    if (!slot || slot.destroyed) return;
    slot.destroyed = true;
    /* A slot torn down before it ever filled would otherwise leave `ready`
       pending for the lifetime of the page. */
    if (slot._settle) { slot._settle(null); slot._settle = null; }
    if (slot.rotateTimer) clearTimeout(slot.rotateTimer);
    if (slot.unobserve) slot.unobserve();
    if (slot.unenter) slot.unenter();
    if (collapse) {
      /* A reader-initiated close is the one time collapsing is right: they
         asked for the space back. Animate to zero so it does not jolt. */
      slot.el.style.transition = reduceMotion() ? 'none' : 'height .18s ease, opacity .18s ease';
      slot.el.style.height = slot.el.offsetHeight + 'px';
      slot.el.style.overflow = 'hidden';
      requestAnimationFrame(function () {
        slot.el.style.height = '0px';
        slot.el.style.minHeight = '0px';
        slot.el.style.opacity = '0';
      });
      setTimeout(function () { if (slot.el.parentNode) slot.el.remove(); },
                 reduceMotion() ? 0 : 200);
    } else if (slot.el.parentNode) {
      slot.el.remove();
    }
    _slots = _slots.filter(function (s) { return s !== slot; });
  }

  function destroyAll() {
    _slots.slice().forEach(function (s) { destroy(s, false); });
    _slots = [];
  }

  /** Re-evaluate every slot — used after consent, purchase or locale change. */
  function refresh() {
    _silent = null;
    return isSilent().then(function (silent) {
      if (silent) { destroyAll(); return []; }
      var live = _slots.slice();
      live.forEach(function (s) {
        if (s.rendered) {
          s.viewed = false;
          if (s.unobserve) { s.unobserve(); s.unobserve = null; }
          fill(s);
        }
      });
      return live;
    });
  }

  /* ------------------------------------------------------------------ events */
  function log(type, zone, campaign, meta) {
    if (window.DB && DB.ads) DB.ads.log(type, zone, campaign, meta);
    emit('ads:' + type, { zone: zone, campaign: campaign, meta: meta || null });
  }

  function emit(name, detail) {
    try {
      window.dispatchEvent(new CustomEvent(name, { detail: detail }));
    } catch (e) {}
  }

  /* A purchase must silence ads immediately, not on the next page load. */
  window.addEventListener('db:change', function (ev) {
    var store = ev.detail && ev.detail.store;
    if (store === 'entitlements') refresh();
  });
  window.addEventListener('i18n:change', function () {
    _slots.forEach(function (s) { if (s.rendered && s.campaign) renderHouse(s, s.campaign); });
  });

  /* ---------------------------------------------------------------- exports  */
  window.Ads = {
    init: init,
    mount: mount,
    mountAll: mountAll,
    injectInline: injectInline,
    injectGrid: injectGrid,
    refresh: refresh,
    destroy: destroy,
    destroyAll: destroyAll,
    isSilent: isSilent,
    slots: function () { return _slots.slice(); },
    stats: function () {
      return window.DB && DB.ads ? DB.ads.stats() : Promise.resolve(null);
    },
    consent: {
      get: consentGet,
      set: consentSet,
      ask: askConsent,
      required: consentRequired,
      personalisedAllowed: personalisedAllowed
    },
    /* exposed for tests */
    _select: selectCampaign,
    _targetingOk: targetingOk,
    _chooseSize: chooseSize,
    _weighted: weighted,
    _inventory: function () { return _inv; },
    _setInventory: function (inv) { _inv = inv; _ready = Promise.resolve({ enabled: true }); },
    _dismissed: dismissed
  };
})();
