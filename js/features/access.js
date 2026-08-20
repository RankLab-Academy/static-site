/* =============================================================================
 * js/features/access.js — the free → premium gate ladder
 * -----------------------------------------------------------------------------
 * One book, one gate. A gate answers a single question: may this reader open
 * this book right now, and if not, what exactly must they do?
 *
 *   free      always open
 *   affiliate open once N referrals have been credited
 *   quiz      open once a score >= threshold is recorded on `dependsOn`
 *   paid      open once purchased (or covered by a bundle)
 *   bundle    open via a series/library bundle, or bought on its own
 *
 * Every unlock is stored as an *entitlement* in IndexedDB, so a gate that has
 * been satisfied once stays satisfied even if the underlying condition later
 * changes (a refunded referral must not lock a book the reader already opened).
 *
 *   window.Access = {
 *     evaluate(book)      -> Promise<verdict>
 *     check(book)         -> Promise<boolean>            (shorthand)
 *     evaluateAll()       -> Promise<Map ref -> verdict>
 *     preview(book, ch)   -> Promise<{allowed, limit, reason}>
 *     grant(book, source) -> Promise<verdict>
 *     requirements(book)  -> descriptive object for the paywall UI
 *     isAdFree()          -> Promise<boolean>
 *     onChange(fn)
 *   }
 *
 * verdict = {
 *   ref, gate, allowed, reason, source,
 *   progress: { have, need, ratio },     // for affiliate / quiz gates
 *   price, currency, bundles,            // for paid / bundle gates
 *   blocking: 'referrals'|'score'|'payment'|'dependency'|null,
 *   dependsOn, entitlement
 * }
 * ========================================================================== */
(function () {
  'use strict';

  var listeners = [];
  var _cache = new Map();      // ref -> verdict (invalidated on db:change)

  function cfg() {
    return (window.Content && window.Content.config) || {};
  }
  function money() {
    return (cfg().monetization) || {};
  }

  /* --------------------------------------------------------------- helpers */
  function bookOf(book) {
    if (!book) return null;
    if (typeof book === 'string') {
      return window.Content ? window.Content.book(book) : null;
    }
    return book;
  }

  function accessSpec(b) {
    var a = b.access || { gate: 'free' };
    if (typeof a === 'string') a = { gate: a };
    return a;
  }

  function bundlesFor(b, spec) {
    var all = money().bundles || [];
    var named = spec.bundles || [];
    var out = all.filter(function (x) {
      if (named.indexOf(x.id) >= 0) return true;
      if (x.kind === 'library') return true;
      if (x.kind === 'series' && x.target === b.series) return true;
      return false;
    });
    // cheapest first, but keep a featured library pass visible
    return out.sort(function (p, q) { return (p.price || 0) - (q.price || 0); });
  }

  /* ------------------------------------------------------------- entitlement */
  function entitlementFor(b) {
    if (!window.DB) return Promise.resolve(null);
    return window.DB.entitlements.covers(b.ref, b.series);
  }

  /* ---------------------------------------------------------------- evaluate */
  function evaluate(book, opts) {
    opts = opts || {};
    var b = bookOf(book);
    if (!b) return Promise.resolve(null);
    if (!opts.fresh && _cache.has(b.ref)) return Promise.resolve(_cache.get(b.ref));

    var spec = accessSpec(b);
    var gate = spec.gate || 'free';

    var verdict = {
      ref: b.ref,
      book: b,
      gate: gate,
      allowed: false,
      reason: spec.reason || '',
      source: null,
      progress: null,
      price: spec.price != null ? spec.price : null,
      currency: money().currency || 'USD',
      bundles: [],
      blocking: null,
      dependsOn: spec.dependsOn || null,
      entitlement: null,
      threshold: spec.threshold != null ? spec.threshold : null
    };

    /* An explicit entitlement short-circuits every gate. */
    return entitlementFor(b).then(function (ent) {
      if (ent) {
        verdict.allowed = true;
        verdict.entitlement = ent;
        verdict.source = ent.source || 'entitlement';
        return verdict;
      }

      if (gate === 'free') {
        verdict.allowed = true;
        verdict.source = 'free';
        return verdict;
      }

      if (gate === 'affiliate') {
        var need = spec.threshold != null
          ? spec.threshold
          : ((money().gates || {}).affiliate || {}).defaultThreshold || 3;
        return referralCount().then(function (have) {
          verdict.progress = {
            have: have, need: need,
            ratio: need ? Math.min(1, have / need) : 1
          };
          if (have >= need) {
            verdict.allowed = true;
            verdict.source = 'affiliate';
            // Persist so the unlock survives a referral being revoked later.
            return grant(b, 'affiliate').then(function () { return verdict; });
          }
          verdict.blocking = 'referrals';
          return verdict;
        });
      }

      if (gate === 'quiz') {
        var pass = spec.threshold != null
          ? spec.threshold
          : (cfg().quiz || {}).passMarkDefault || 70;
        var dep = spec.dependsOn;
        if (!dep) {                       // misconfigured — fail closed, loudly
          verdict.blocking = 'dependency';
          verdict.reason = verdict.reason ||
            'This book is gated on an assessment but no source book is configured.';
          return verdict;
        }
        return bestScore(dep).then(function (best) {
          verdict.progress = {
            have: best != null ? best : 0, need: pass,
            ratio: pass ? Math.min(1, (best || 0) / pass) : 1
          };
          verdict.dependsOnBook = window.Content ? window.Content.book(dep) : null;
          if (best != null && best >= pass) {
            verdict.allowed = true;
            verdict.source = 'quiz';
            return grant(b, 'quiz').then(function () { return verdict; });
          }
          verdict.blocking = 'score';
          return verdict;
        });
      }

      if (gate === 'paid' || gate === 'bundle') {
        verdict.bundles = bundlesFor(b, spec);
        verdict.blocking = 'payment';
        if (verdict.price == null && verdict.bundles.length) {
          verdict.price = verdict.bundles[0].price;
        }
        verdict.compareAt = spec.compareAt != null ? spec.compareAt : null;
        return verdict;
      }

      /* Unknown gate: fail closed rather than leak paid content. */
      verdict.blocking = 'payment';
      verdict.reason = verdict.reason || 'This book is not available yet.';
      return verdict;
    }).then(function (v) {
      _cache.set(b.ref, v);
      return v;
    });
  }

  function check(book) {
    return evaluate(book).then(function (v) { return !!(v && v.allowed); });
  }

  function evaluateAll(opts) {
    var lib = window.Content && window.Content.library;
    if (!lib) return Promise.resolve(new Map());
    return Promise.all(lib.books.map(function (b) {
      return evaluate(b, opts).then(function (v) { return [b.ref, v]; });
    })).then(function (pairs) { return new Map(pairs); });
  }

  /* ------------------------------------------------------------- conditions */
  function referralCount() {
    if (!window.DB) return Promise.resolve(0);
    return window.DB.referrals.getSelfCode().then(function (code) {
      if (!code) return 0;
      return window.DB.referrals.count(code);
    });
  }

  function bestScore(bookRef) {
    if (!window.DB) return Promise.resolve(null);
    return window.DB.quiz.best(bookRef).then(function (a) {
      return a ? a.score : null;
    });
  }

  /* ------------------------------------------------------------------ grant */
  /** Record an unlock. `scope` defaults to this single book. */
  function grant(book, source, meta) {
    var b = bookOf(book);
    if (!b || !window.DB) return Promise.resolve(null);
    return window.DB.entitlements
      .grant('book:' + b.ref, source || 'manual', meta)
      .then(function () {
        invalidate(b.ref);
        return evaluate(b, { fresh: true });
      });
  }

  /** Apply a bundle's grant list (series:… / library:* / book:…). */
  function grantBundle(bundle, source) {
    if (!bundle || !window.DB) return Promise.resolve([]);
    var scopes = bundle.grants && bundle.grants.length
      ? bundle.grants
      : [(bundle.kind === 'library' ? 'library:*' : 'series:' + bundle.target)];
    return Promise.all(scopes.map(function (s) {
      return window.DB.entitlements.grant(s, source || 'purchase', {
        bundle: bundle.id, price: bundle.price
      });
    })).then(function () {
      invalidate();
      return scopes;
    });
  }

  function revoke(book) {
    var b = bookOf(book);
    if (!b || !window.DB) return Promise.resolve();
    return window.DB.entitlements.revoke('book:' + b.ref).then(function () {
      invalidate(b.ref);
    });
  }

  /* ---------------------------------------------------------------- preview */
  /** How much of a locked book may be shown. */
  function preview(book, chapter) {
    var b = bookOf(book);
    if (!b) return Promise.resolve({ allowed: false, limit: 0 });
    var policy = money().previewPolicy || {};
    return evaluate(b).then(function (v) {
      if (v && v.allowed) {
        return { allowed: true, full: true, limit: Infinity, verdict: v };
      }
      var idx = chapter && chapter.index != null
        ? chapter.index
        : (chapter ? b.chapters.indexOf(chapter) : 0);
      var freeChapters = policy.freeChapters != null ? policy.freeChapters : 1;
      var withinFree = idx < freeChapters;
      // Front matter (cover, contents, introduction) is always readable —
      // a table of contents behind a paywall is hostile, not persuasive.
      var isFront = chapter && (chapter.part === 'front' ||
        ['cover', 'contents', 'introduction'].indexOf(chapter.type) >= 0);
      if (isFront || withinFree) {
        return {
          allowed: true, full: false, verdict: v,
          limit: policy.freeParagraphs != null ? policy.freeParagraphs : 12,
          blurTail: policy.blurTail !== false,
          softEnd: !isFront
        };
      }
      return {
        allowed: false, full: false, verdict: v, limit: 0,
        showToc: policy.showFullTocAlways !== false
      };
    });
  }

  /* ----------------------------------------------------- requirements for UI */
  /** Human-facing description of what stands between reader and book. */
  function requirements(verdict) {
    if (!verdict) return null;
    var t = window.I18n ? window.I18n.t : function (k) { return k; };
    var gates = money().gates || {};
    var meta = gates[verdict.gate] || {};
    var out = {
      gate: verdict.gate,
      icon: meta.icon || 'lucide:lock',
      label: meta.label || verdict.gate,
      title: '',
      body: '',
      cta: '',
      action: null,
      progress: verdict.progress,
      bundles: verdict.bundles || [],
      price: verdict.price,
      currency: verdict.currency
    };

    if (verdict.gate === 'affiliate') {
      var need = (verdict.progress && verdict.progress.need) || verdict.threshold || 3;
      out.title = t('gate.affiliate.title', { n: need });
      out.body = t('gate.affiliate.body', { n: need });
      out.cta = t('gate.affiliate.cta');
      out.action = 'affiliate';
      if (verdict.progress) {
        out.progressLabel = t('gate.affiliate.progress', {
          have: verdict.progress.have, need: verdict.progress.need
        });
      }
    } else if (verdict.gate === 'quiz') {
      var depBook = verdict.dependsOnBook;
      var depTitle = depBook && window.Content
        ? (window.Content.pickI18n(depBook.i18n, window.I18n && window.I18n.locale).title || depBook.id)
        : (verdict.dependsOn || '');
      out.title = t('gate.quiz.title');
      out.body = t('gate.quiz.body', {
        n: (verdict.progress && verdict.progress.need) || verdict.threshold || 70,
        book: depTitle
      });
      out.cta = t('gate.quiz.cta');
      out.action = 'quiz';
      out.quizBook = verdict.dependsOn;
      if (verdict.progress && verdict.progress.have) {
        out.progressLabel = t('gate.quiz.best', { n: verdict.progress.have });
      }
    } else if (verdict.gate === 'paid') {
      out.title = t('gate.paid.title');
      out.body = verdict.reason || t('gate.paid.body');
      out.cta = t('gate.paid.cta', {
        price: window.I18n
          ? window.I18n.money(verdict.price, verdict.currency)
          : '$' + verdict.price
      });
      out.action = 'buy';
    } else if (verdict.gate === 'bundle') {
      out.title = t('gate.bundle.title');
      out.body = verdict.reason || t('gate.bundle.body');
      out.cta = verdict.price != null
        ? t('gate.buyAlone', {
            price: window.I18n
              ? window.I18n.money(verdict.price, verdict.currency)
              : '$' + verdict.price
          })
        : t('gate.bundle.cta');
      out.action = 'buy';
    } else {
      out.title = t('gate.free');
      out.body = verdict.reason || '';
    }
    return out;
  }

  /* ------------------------------------------------------------------ ad-free */
  /** Any purchase removes ads library-wide — a promise worth keeping. */
  function isAdFree() {
    if (!window.DB) return Promise.resolve(false);
    var policy = (cfg().ads || {}).policy || {};
    if (!policy.hideForEntitled) return Promise.resolve(false);
    return window.DB.entitlements.all().then(function (rows) {
      return rows.some(function (r) {
        return r.source === 'purchase' || r.source === 'bundle' ||
               r.scope === 'library:*' || /^series:/.test(r.scope);
      });
    });
  }

  /* -------------------------------------------------------------- invalidate */
  function invalidate(ref) {
    if (ref) _cache.delete(ref);
    else _cache.clear();
    listeners.slice().forEach(function (fn) {
      try { fn(ref || null); } catch (e) { console.error('[access]', e); }
    });
    try {
      window.dispatchEvent(new CustomEvent('access:change', { detail: { ref: ref || null } }));
    } catch (e) {}
  }

  function onChange(fn) {
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  /* React to any storage write that could move a gate. */
  window.addEventListener('db:change', function (ev) {
    var store = ev.detail && ev.detail.store;
    if (store === 'entitlements' || store === 'referrals' ||
        store === 'quizAttempts' || store === 'orders' || store === null) {
      invalidate();
    }
  });

  /* ---------------------------------------------------------------- exports */
  window.Access = {
    evaluate: evaluate,
    check: check,
    evaluateAll: evaluateAll,
    preview: preview,
    requirements: requirements,
    grant: grant,
    grantBundle: grantBundle,
    revoke: revoke,
    isAdFree: isAdFree,
    invalidate: invalidate,
    onChange: onChange,
    bundlesFor: function (book) {
      var b = bookOf(book);
      return b ? bundlesFor(b, accessSpec(b)) : [];
    },
    referralCount: referralCount,
    bestScore: bestScore
  };
})();
