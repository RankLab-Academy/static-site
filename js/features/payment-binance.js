/* =============================================================================
 * js/features/payment-binance.js — Binance Pay checkout
 * -----------------------------------------------------------------------------
 * Turns a `paid` / `bundle` gate into an entitlement.
 *
 *   Pay.buy(book)              one book
 *   Pay.buyBundle(bundle)      a series or library bundle
 *   Pay.openBundles(book)      the "or save with a bundle" chooser
 *   Pay.resume()               re-attach to orders left pending by a reload
 *
 * TWO MODES, ONE CODE PATH
 * ------------------------
 * `config.monetization.payment.binancePay.mode`:
 *
 *   demo — the entire order lifecycle is simulated in the browser. No keys, no
 *          network, no merchant account. The reader sees a real QR, a real
 *          countdown and real state transitions, and two buttons force the
 *          outcome. This exists so the checkout UX can be built, tested and
 *          demoed before anyone signs a merchant agreement.
 *
 *   live — `createOrder` / `queryOrder` are POSTed to `endpoint`, a small
 *          server or Worker that holds the merchant certificate and performs
 *          the signing. The API key and secret MUST NEVER be shipped in this
 *          static bundle: Binance Pay signs with HMAC-SHA512 over
 *          `timestamp\nnonce\nbody\n`, so anything able to sign is able to
 *          issue refunds. The browser therefore only ever sees public order
 *          artefacts (prepayId, checkoutUrl, qrContent, deeplink).
 *
 * The server contract this module expects (both paths return the raw Binance
 * envelope so the server stays a thin, auditable proxy):
 *
 *   POST {endpoint}{createOrderPath}
 *     -> { status:'SUCCESS', code:'000000', data:{
 *            prepayId, expireTime, qrContent, qrcodeLink, checkoutUrl,
 *            deeplink, universalUrl, currency, totalFee } }
 *   POST {endpoint}{queryOrderPath}   { merchantTradeNo } | { prepayId }
 *     -> { status:'SUCCESS', data:{ status:'INITIAL'|'PENDING'|'PAID'
 *                                  |'CANCELED'|'ERROR'|'EXPIRED', ... } }
 *
 * WHY WE STILL POLL WHEN A WEBHOOK EXISTS
 * ---------------------------------------
 * The webhook is the source of truth for the *merchant*; it cannot reach a
 * static page. Polling is how this browser learns the outcome. A production
 * deployment should have the webhook write the authoritative record and let
 * `queryOrder` read it back, so a reader who closes the tab mid-payment still
 * gets their entitlement on the next visit — which is exactly what `resume()`
 * is for.
 *
 * TRUST BOUNDARY (read this before going live)
 * --------------------------------------------
 * Entitlements are granted client-side into IndexedDB. That is honest for a
 * local-first reader — but it means a determined user can grant themselves any
 * book from the console. That is acceptable while the library is ad-supported
 * and device-local; it is NOT acceptable once real money is involved at scale.
 * The fix is not obfuscation, it is moving the grant server-side: have the
 * webhook record `paid` against an account and let `Access` read entitlements
 * from the server. `js/core/db.js` is the only file that would change.
 *
 * Depends on: DB, Content, I18n, UI, Access   (QRCode optional but wanted)
 * ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ config */
  function cfg() { return (window.Content && Content.config) || {}; }
  function money() { return cfg().monetization || {}; }
  function bp() { return (money().payment && money().payment.binancePay) || {}; }
  function isDemo() { return (bp().mode || 'demo') !== 'live'; }
  function t(k, v) { return window.I18n ? I18n.t(k, v) : k; }
  function esc(s) { return window.UI ? UI.esc(s) : String(s == null ? '' : s); }
  function fmt(amount, cur) {
    return window.I18n ? I18n.money(amount, cur || money().currency || 'USD')
                       : (cur || '$') + ' ' + amount;
  }
  function clock(ms) {
    if (window.I18n && I18n.clock) return I18n.clock(ms);
    var s = Math.max(0, Math.round(ms / 1000));
    return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }

  /* Binance: "letter or digit, no other symbol allowed, maximum length 32". */
  function merchantTradeNo() {
    var s = (Date.now().toString(36) + Math.random().toString(36).slice(2, 10) +
             Math.random().toString(36).slice(2, 10))
            .replace(/[^a-zA-Z0-9]/g, '');
    return s.slice(0, 32);
  }

  /* --------------------------------------------------------------- SKU model */
  /**
   * One shape for both things we sell, so the checkout UI never branches:
   *   { kind:'book'|'bundle', id, ref, title, subtitle, price, compareAt,
   *     currency, grants:[scope] }
   */
  function skuForBook(book) {
    var b = typeof book === 'string' ? (window.Content && Content.book(book)) : book;
    if (!b) return null;
    var spec = b.access || {};
    if (typeof spec === 'string') spec = { gate: spec };
    var meta = window.Content ? Content.pickI18n(b, window.I18n ? I18n.locale : 'en') : {};
    var series = window.Content ? Content.series(b.series) : null;
    var sMeta = series && window.Content ? Content.pickI18n(series, window.I18n ? I18n.locale : 'en') : {};
    return {
      kind: 'book',
      id: 'book:' + b.ref,
      ref: b.ref,
      title: meta.title || b.id,
      subtitle: sMeta.title || b.series,
      price: spec.price != null ? spec.price : 0,
      compareAt: spec.compareAt != null ? spec.compareAt : null,
      currency: money().currency || 'USD',
      grants: ['book:' + b.ref],
      book: b
    };
  }

  function skuForBundle(bundle) {
    if (!bundle) return null;
    var grants = (bundle.grants && bundle.grants.length)
      ? bundle.grants.slice()
      : [bundle.kind === 'library' ? 'library:*' : 'series:' + bundle.target];
    return {
      kind: 'bundle',
      id: 'bundle:' + bundle.id,
      ref: bundle.id,
      title: bundle.title,
      subtitle: t('pay.bundles'),
      price: bundle.price,
      compareAt: bundle.compareAt != null ? bundle.compareAt : null,
      currency: money().currency || 'USD',
      grants: grants,
      bundle: bundle
    };
  }

  /* ------------------------------------------------------------- order state */
  /* Our own record. Deliberately separate from Binance's: it survives provider
     changes, and it is what `resume()` and the shelf read. */
  function createLocalOrder(sku, payCurrency) {
    if (!window.DB) {
      return Promise.resolve({
        id: 'local_' + merchantTradeNo(), sku: sku.id, status: 'created',
        createdAt: Date.now()
      });
    }
    return DB.orders.create({
      merchantTradeNo: merchantTradeNo(),
      sku: sku.id,
      kind: sku.kind,
      ref: sku.ref,
      title: sku.title,
      grants: sku.grants,
      price: sku.price,
      currency: sku.currency,
      payCurrency: payCurrency || bp().currency || 'USDT',
      provider: 'binance-pay',
      mode: isDemo() ? 'demo' : 'live',
      status: 'created'
    });
  }

  function patch(order, fields) {
    if (!window.DB) return Promise.resolve(Object.assign(order, fields));
    return DB.orders.update(order.id, fields).then(function (next) {
      return next || Object.assign(order, fields);
    });
  }

  /* ------------------------------------------------------------- provider IO */
  function post(path, body) {
    var base = (bp().endpoint || '').replace(/\/$/, '');
    return fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (env) {
      /* Binance wraps everything; surface the real reason, not "undefined". */
      if (env && env.status === 'FAIL') {
        throw new Error(env.errorMessage || env.code || 'provider-error');
      }
      return (env && env.data) || env;
    });
  }

  /**
   * Ask the provider for payment artefacts.
   * Demo mode fabricates a plausible response — same field names, so the UI
   * and the live path are exercised identically.
   */
  function createProviderOrder(order, sku) {
    var minutes = bp().expireMinutes || 30;
    var expireTime = Date.now() + minutes * 60e3;

    if (isDemo()) {
      var fake = 'demo' + order.merchantTradeNo;
      return Promise.resolve({
        prepayId: fake,
        expireTime: expireTime,
        /* A scannable, honest payload: it says what it is. Scanning it in a
           real Binance app will not pay anything, which is the point. */
        qrContent: 'https://pay.binance.com/checkout/DEMO-' + fake,
        qrcodeLink: '',
        checkoutUrl: '',
        deeplink: '',
        universalUrl: '',
        currency: order.payCurrency,
        totalFee: String(sku.price)
      });
    }

    return post(bp().createOrderPath || '/create-order', {
      merchantTradeNo: order.merchantTradeNo,
      orderAmount: sku.price,
      currency: order.payCurrency,
      description: sku.title,
      returnUrl: absolute(bp().returnUrl),
      cancelUrl: absolute(bp().cancelUrl),
      orderExpireTime: expireTime,
      supportPayCurrency: (bp().supportedCurrencies || []).join(','),
      passThroughInfo: JSON.stringify({ orderId: order.id, sku: sku.id }),
      goodsDetails: [{
        goodsType: '02',                 // virtual goods
        goodsCategory: '1000',           // books, music & movies
        referenceGoodsId: sku.id.slice(0, 64),
        goodsName: sku.title.slice(0, 256),
        goodsDetail: (sku.subtitle || '').slice(0, 256)
      }],
      env: { terminalType: window.UI && UI.isMobile() ? 'WAP' : 'WEB' }
    });
  }

  function absolute(u) {
    if (!u) return '';
    try { return new URL(u, location.href).href; } catch (e) { return u; }
  }

  /** Map Binance's vocabulary onto ours. */
  var STATUS = {
    INITIAL: 'created', PENDING: 'pending', PAID: 'paid',
    CANCELED: 'cancelled', ERROR: 'failed', EXPIRED: 'expired'
  };

  function queryProviderOrder(order) {
    if (isDemo()) {
      /* Demo never advances on its own — the reader drives it. Returning the
         stored status keeps the polling loop honest instead of special-casing
         it away, so the live path is the one that gets exercised. */
      return Promise.resolve({ status: invert(order.status) });
    }
    return post(bp().queryOrderPath || '/query-order', {
      merchantTradeNo: order.merchantTradeNo
    });
  }

  function invert(local) {
    for (var k in STATUS) if (STATUS[k] === local) return k;
    return 'PENDING';
  }

  /* ----------------------------------------------------------------- granting */
  function fulfil(order) {
    var scopes = order.grants || [];
    if (!scopes.length || !window.DB) return Promise.resolve([]);
    return Promise.all(scopes.map(function (scope) {
      return DB.entitlements.grant(scope, order.kind === 'bundle' ? 'bundle' : 'purchase', {
        order: order.id, price: order.price, currency: order.currency
      });
    })).then(function () {
      if (window.Access) Access.invalidate();
      if (window.DB.events) DB.events.log('pay:fulfilled', {
        order: order.id, sku: order.sku, scopes: scopes
      });
      return scopes;
    });
  }

  /* ------------------------------------------------------------------ polling */
  /**
   * Poll until a terminal state, the deadline, or `stop()`.
   * Returns { promise, stop } so the UI can cancel on close without leaking an
   * interval into a closed modal.
   */
  function pollOrder(order, onTick) {
    var interval = bp().pollIntervalMs || 4000;
    var timeout = bp().pollTimeoutMs || 900000;
    var started = Date.now();
    var stopped = false;
    var timer = 0;
    var settle = null;          // captured resolver, so stop() can settle now

    var promise = new Promise(function (resolve) {
      settle = resolve;
      function tick() {
        if (stopped) return resolve({ status: order.status, stopped: true });

        if (order.expireTime && Date.now() > order.expireTime) {
          return patch(order, { status: 'expired' }).then(function (o) {
            resolve({ status: 'expired', order: o });
          });
        }
        if (Date.now() - started > timeout) {
          return resolve({ status: order.status, timedOut: true });
        }

        queryProviderOrder(order).then(function (data) {
          var next = STATUS[(data && data.status) || ''] || order.status;
          if (next !== order.status) {
            return patch(order, {
              status: next,
              transactionId: (data && data.transactionId) || order.transactionId || null
            }).then(function (o) {
              order = o;
              if (onTick) onTick(o);
              return o;
            });
          }
          if (onTick) onTick(order);
          return order;
        }).catch(function () {
          /* A failed poll is not a failed payment — the network may simply
             have blinked. Keep polling until the deadline. */
          if (onTick) onTick(order);
          return order;
        }).then(function (o) {
          if (o && (o.status === 'paid' || o.status === 'expired' ||
                    o.status === 'cancelled' || o.status === 'failed')) {
            return resolve({ status: o.status, order: o });
          }
          timer = setTimeout(tick, interval);
        });
      }
      timer = setTimeout(tick, interval);
    });

    return {
      promise: promise,
      /* Clearing the timer alone would leave `promise` pending forever, and any
         `await` on it — e.g. the modal's close handler — would hang silently.
         Settle explicitly. */
      stop: function () {
        if (stopped) return;
        stopped = true;
        if (timer) { clearTimeout(timer); timer = 0; }
        if (settle) settle({ status: order.status, stopped: true });
      }
    };
  }

  /* ----------------------------------------------------------------- checkout */
  /**
   * The whole purchase in one modal: summary → pay → outcome.
   * The reader never leaves the page unless they choose to open the Binance app.
   */
  function checkout(sku, opts) {
    opts = opts || {};
    if (!sku) return Promise.resolve(null);
    /* Priced at zero → nothing to charge for. Checked before the UI guard: a
       free grant needs no checkout screen, so it must not need a DOM either. */
    if (!sku.price) {
      return fulfil({ grants: sku.grants, kind: sku.kind, sku: sku.id, price: 0 })
        .then(function () { return { status: 'paid', free: true }; });
    }
    if (!window.UI) return Promise.reject(new Error('ui-missing'));

    var host = UI.el('div', { class: 'pay' });
    var poller = null;
    var countdown = 0;
    var settled = null;

    var modal = UI.modal({
      title: t('pay.title'),
      eyebrow: sku.subtitle || '',
      size: 'md',
      body: host,
      onClose: function () {
        if (poller) poller.stop();
        if (countdown) clearInterval(countdown);
        if (opts.onClose) opts.onClose(settled);
      }
    });

    var payCurrency = bp().currency || 'USDT';
    screenSummary();

    /* ------------------------------------------------------------ screen 1 */
    function screenSummary() {
      var currencies = bp().supportedCurrencies || [payCurrency];
      host.innerHTML =
        '<div class="pay__summary">' +
          line(t('pay.item'), esc(sku.title)) +
          (sku.compareAt && sku.compareAt > sku.price
            ? line(t('pay.save', { n: Math.round((1 - sku.price / sku.compareAt) * 100) }),
                   '<s>' + esc(fmt(sku.compareAt, sku.currency)) + '</s>')
            : '') +
          line(t('pay.total'), '<b class="pay__total">' + esc(fmt(sku.price, sku.currency)) + '</b>') +
          '<label class="pay__field">' +
            '<span>' + esc(t('pay.currency')) + '</span>' +
            '<select class="pay__select" data-cur>' +
              currencies.map(function (c) {
                return '<option value="' + esc(c) + '"' +
                       (c === payCurrency ? ' selected' : '') + '>' + esc(c) + '</option>';
              }).join('') +
            '</select>' +
          '</label>' +
          (isDemo()
            ? '<p class="pay__demo"><iconify-icon icon="lucide:flask-conical"></iconify-icon> ' +
              esc(t('pay.demoBanner')) + '</p>'
            : '<p class="pay__secure"><iconify-icon icon="lucide:shield-check"></iconify-icon> ' +
              esc(t('pay.secureNote')) + '</p>') +
          '<div class="pay__actions">' +
            '<button class="ui-btn ui-btn--primary pay__go" data-act="pay" data-autofocus>' +
              '<iconify-icon icon="lucide:bitcoin"></iconify-icon> ' +
              esc(t('pay.payWith')) +
            '</button>' +
          '</div>' +
        '</div>';

      var sel = host.querySelector('[data-cur]');
      if (sel) sel.addEventListener('change', function () { payCurrency = sel.value; });
      on('pay', begin);
    }

    function line(k, v) {
      return '<div class="pay__row"><span>' + esc(k) + '</span><span>' + v + '</span></div>';
    }
    function on(act, fn) {
      var n = host.querySelector('[data-act="' + act + '"]');
      if (n) n.addEventListener('click', fn);
    }

    /* ------------------------------------------------------------ screen 2 */
    function begin() {
      host.innerHTML = '<div class="pay__loading">' +
        (UI.skeleton ? UI.skeleton(4) : '') +
        '<p>' + esc(t('pay.creating')) + '</p></div>';

      var order;
      createLocalOrder(sku, payCurrency)
        .then(function (o) {
          order = o;
          return createProviderOrder(o, sku);
        })
        .then(function (data) {
          return patch(order, {
            status: 'pending',
            prepayId: data.prepayId || null,
            qrContent: data.qrContent || data.checkoutUrl || '',
            qrcodeLink: data.qrcodeLink || '',
            checkoutUrl: data.checkoutUrl || '',
            deeplink: data.deeplink || '',
            universalUrl: data.universalUrl || '',
            expireTime: data.expireTime || (Date.now() + (bp().expireMinutes || 30) * 60e3),
            totalFee: data.totalFee || String(sku.price)
          });
        })
        .then(function (o) {
          order = o;
          screenPay(o);
        })
        .catch(function (err) {
          screenOutcome({ status: 'failed', message: String(err.message || err) });
        });
    }

    function screenPay(order) {
      var link = order.universalUrl || order.deeplink || order.checkoutUrl || order.qrContent;
      /* Encode the QR ourselves rather than loading Binance's qrcodeLink image:
         one less third-party request, works offline, and never leaks the order
         to an image CDN. qrcodeLink stays available as a fallback. */
      var qrSvg = window.UI.qr ? UI.qr(order.qrContent || link, 200) : null;

      host.innerHTML =
        '<div class="pay__pending">' +
          '<div class="pay__qrbox">' +
            (qrSvg
              ? qrSvg
              : (order.qrcodeLink
                  ? '<img class="pay__qrimg" alt="" src="' + esc(order.qrcodeLink) + '">'
                  : '<div class="pay__qrmissing"><iconify-icon icon="lucide:qr-code"></iconify-icon></div>')) +
          '</div>' +
          '<p class="pay__scan"><b>' + esc(t('pay.scan')) + '</b><br>' +
            '<span class="pay__scanhint">' + esc(t('pay.scanHint')) + '</span></p>' +
          (link && !isDemo()
            ? '<a class="ui-btn ui-btn--primary pay__open" href="' + esc(link) + '" ' +
              'target="_blank" rel="noopener">' +
                '<iconify-icon icon="lucide:external-link"></iconify-icon> ' +
                esc(t('pay.openApp')) +
              '</a>'
            : '') +
          '<p class="pay__wait"><span class="pay__spinner"></span> ' +
            esc(t('pay.waiting')) + '</p>' +
          '<p class="pay__expiry" data-expiry></p>' +
          (isDemo()
            ? '<div class="pay__demoBtns">' +
                '<button class="ui-btn ui-btn--primary" data-act="demopay">' +
                  esc(t('pay.demoPay')) + '</button>' +
                '<button class="ui-btn ui-btn--ghost" data-act="demofail">' +
                  esc(t('pay.demoFail')) + '</button>' +
              '</div>'
            : '') +
          '<div class="pay__foot">' +
            '<button class="ui-btn ui-btn--quiet" data-act="cancel">' +
              esc(t('pay.cancel')) + '</button>' +
            '<code class="pay__oid">' + esc(t('pay.orderId')) + ' ' +
              esc(order.merchantTradeNo || order.id) + '</code>' +
          '</div>' +
        '</div>';

      /* Expiry ticker */
      if (countdown) clearInterval(countdown);
      var tickExpiry = function () {
        var node = host.querySelector('[data-expiry]');
        if (!node) return;
        var left = order.expireTime - Date.now();
        if (left <= 0) {
          clearInterval(countdown);
          node.textContent = t('pay.expired');
          return;
        }
        node.textContent = t('pay.expiresIn', { n: clock(left) });
      };
      tickExpiry();
      countdown = setInterval(tickExpiry, 1000);

      on('demopay', function () { forceDemo(order, 'paid'); });
      on('demofail', function () { forceDemo(order, 'failed'); });
      on('cancel', function () {
        patch(order, { status: 'cancelled' }).then(function (o) {
          if (poller) poller.stop();
          screenOutcome({ status: 'cancelled', order: o });
        });
      });

      poller = pollOrder(order, function (o) { order = o; });
      poller.promise.then(function (r) {
        if (r.stopped) return;
        if (r.status === 'paid') return fulfil(r.order || order).then(function () {
          screenOutcome({ status: 'paid', order: r.order || order });
        });
        screenOutcome({ status: r.status, order: r.order || order });
      });
    }

    function forceDemo(order, status) {
      if (poller) poller.stop();
      patch(order, {
        status: status,
        transactionId: status === 'paid' ? 'DEMO' + Date.now().toString(36) : null
      }).then(function (o) {
        if (status !== 'paid') return screenOutcome({ status: status, order: o });
        return fulfil(o).then(function () { screenOutcome({ status: 'paid', order: o }); });
      });
    }

    /* ------------------------------------------------------------ screen 3 */
    function screenOutcome(res) {
      if (countdown) clearInterval(countdown);
      settled = res;
      var paid = res.status === 'paid';
      var icon = paid ? 'lucide:check-circle-2'
               : res.status === 'expired' ? 'lucide:clock-alert'
               : res.status === 'cancelled' ? 'lucide:x-circle'
               : 'lucide:alert-circle';
      var head = paid ? t('pay.success')
               : res.status === 'expired' ? t('pay.expired')
               : res.status === 'cancelled' ? t('pay.cancelled')
               : t('pay.failed');

      host.innerHTML =
        '<div class="pay__outcome' + (paid ? ' is-paid' : ' is-not') + '">' +
          '<iconify-icon class="pay__outicon" icon="' + icon + '"></iconify-icon>' +
          '<h3 class="pay__outhead">' + esc(head) + '</h3>' +
          '<p class="pay__outbody">' +
            esc(paid ? t('pay.successBody', { title: sku.title })
                     : (res.message || '')) +
          '</p>' +
          '<div class="pay__actions">' +
            (paid
              ? (sku.kind === 'book'
                  ? '<button class="ui-btn ui-btn--primary" data-act="read" data-autofocus>' +
                      esc(t('pay.startReading')) + '</button>'
                  : '<button class="ui-btn ui-btn--primary" data-act="done" data-autofocus>' +
                      esc(t('ui.done')) + '</button>')
              : '<button class="ui-btn ui-btn--primary" data-act="retry" data-autofocus>' +
                  esc(t('pay.retry')) + '</button>') +
            '<button class="ui-btn ui-btn--ghost" data-act="done">' +
              esc(paid ? t('ui.close') : t('ui.cancel')) + '</button>' +
          '</div>' +
        '</div>';

      on('done', function () { modal.close(res.status); });
      on('retry', screenSummary);
      on('read', function () {
        modal.close('read');
        if (window.Router && sku.book) {
          var first = (sku.book.chapters || [])[0];
          Router.go(Router.readUrl(sku.ref, first && (first.id || first)));
        }
      });

      if (paid) {
        UI.announce(t('pay.success'), true);
        UI.toast(t('pay.success'), { type: 'success' });
      }
    }

    return modal;
  }

  /* ------------------------------------------------------------- entry points */
  function buy(book, opts) {
    return Promise.resolve(checkout(skuForBook(book), opts));
  }
  function buyBundle(bundle, opts) {
    return Promise.resolve(checkout(skuForBundle(bundle), opts));
  }

  /**
   * The chooser. Buying one book and buying the series are the same decision
   * viewed from two distances, so they belong on one screen — hiding the
   * bundle until after checkout would be a dark pattern in reverse.
   */
  function openBundles(book, opts) {
    if (!window.UI) return Promise.reject(new Error('ui-missing'));
    var own = skuForBook(book);
    var bundles = window.Access ? Access.bundlesFor(book) : (money().bundles || []);

    return ownedScopes().then(function (owned) {
      var host = UI.el('div', { class: 'pay__picker' });
      var cards = [];

      if (own && own.price) cards.push(cardFor(own, false));
      bundles.forEach(function (b) {
        var s = skuForBundle(b);
        var isOwned = s.grants.some(function (g) { return owned.indexOf(g) >= 0; });
        cards.push(cardFor(s, isOwned, b.featured));
      });

      host.innerHTML =
        '<p class="pay__pickerLede">' + esc(t('gate.bundle.body')) + '</p>' +
        '<div class="pay__cards">' + cards.join('') + '</div>';

      var modal = UI.modal({
        title: t('pay.bundles'), size: 'lg', body: host
      });

      host.querySelectorAll('[data-sku]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-sku');
          modal.close('pick');
          if (id === own.id) return buy(book, opts);
          var b = bundles.filter(function (x) { return 'bundle:' + x.id === id; })[0];
          if (b) buyBundle(b, opts);
        });
      });
      return modal;
    });

    function cardFor(s, owned, featured) {
      var off = s.compareAt && s.compareAt > s.price
        ? Math.round((1 - s.price / s.compareAt) * 100) : 0;
      return '<div class="pay__card' + (featured ? ' is-featured' : '') +
                 (owned ? ' is-owned' : '') + '">' +
        (featured ? '<span class="pay__flag">' + esc(t('pay.bestValue')) + '</span>' : '') +
        '<h4 class="pay__cardTitle">' + esc(s.title) + '</h4>' +
        '<p class="pay__cardPrice">' +
          '<b>' + esc(fmt(s.price, s.currency)) + '</b>' +
          (off ? ' <s>' + esc(fmt(s.compareAt, s.currency)) + '</s>' +
                 ' <em class="pay__off">' + esc(t('pay.save', { n: off })) + '</em>' : '') +
        '</p>' +
        (owned
          ? '<p class="pay__ownedTag"><iconify-icon icon="lucide:check"></iconify-icon> ' +
            esc(t('pay.owned')) + '</p>'
          : '<button class="ui-btn ui-btn--primary" data-sku="' + esc(s.id) + '">' +
            esc(s.kind === 'book' ? t('gate.buyAlone', { price: fmt(s.price, s.currency) })
                                  : t('gate.paid.cta', { price: fmt(s.price, s.currency) })) +
            '</button>') +
      '</div>';
    }
  }

  function ownedScopes() {
    if (!window.DB) return Promise.resolve([]);
    return DB.entitlements.all().then(function (rows) {
      return rows.map(function (r) { return r.scope; });
    });
  }

  /**
   * Re-attach to orders a reload abandoned. In live mode this is what turns a
   * "I paid but closed the tab" into an unlock without anyone filing a ticket.
   */
  function resume() {
    if (!window.DB) return Promise.resolve([]);
    return DB.orders.pending().then(function (pending) {
      if (!pending.length) return [];
      return Promise.all(pending.map(function (o) {
        if (o.expireTime && Date.now() > o.expireTime && o.status !== 'paid') {
          return patch(o, { status: 'expired' });
        }
        if (isDemo() && o.mode === 'demo') return o;   // demo orders never self-resolve
        return queryProviderOrder(o).then(function (data) {
          var next = STATUS[(data && data.status) || ''] || o.status;
          if (next === o.status) return o;
          return patch(o, { status: next }).then(function (n) {
            if (next === 'paid') {
              return fulfil(n).then(function () {
                if (window.UI) UI.toast(t('pay.success'), { type: 'success' });
                return n;
              });
            }
            return n;
          });
        }).catch(function () { return o; });
      }));
    });
  }

  /* ---------------------------------------------------------------- exports */
  window.Pay = {
    buy: buy,
    buyBundle: buyBundle,
    openBundles: openBundles,
    checkout: checkout,
    resume: resume,
    skuForBook: skuForBook,
    skuForBundle: skuForBundle,
    orders: function () { return window.DB ? DB.orders.all() : Promise.resolve([]); },
    mode: function () { return isDemo() ? 'demo' : 'live'; },
    isDemo: isDemo,
    /* exposed for tests */
    _statusMap: STATUS,
    _merchantTradeNo: merchantTradeNo,
    _fulfil: fulfil,
    _pollOrder: pollOrder
  };
})();
