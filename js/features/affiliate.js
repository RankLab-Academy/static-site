/* =============================================================================
 * js/features/affiliate.js — invite-to-unlock
 * -----------------------------------------------------------------------------
 * Each device mints a stable share code. Arriving with ?ref=CODE credits that
 * code once per visitor. Crossing a rung on the reward ladder grants
 * entitlements through Access.
 *
 * On the honesty of a client-only implementation: with IndexedDB alone a
 * referral cannot be *proved* — a determined reader can grant themselves the
 * whole ladder from the console. That is a deliberate, documented trade-off
 * for this demo: the gate is a nudge, not a vault. Point `verify.endpoint` at
 * a server that returns signed counts and attribution becomes trustworthy
 * without any other file changing.
 *
 *   window.Affiliate = {
 *     init()             -> Promise   (captures ?ref, mints own code, settles)
 *     code()             -> Promise<string>
 *     link(opts)         -> Promise<string>
 *     count()            -> Promise<number>
 *     status()           -> Promise<{code, link, count, rewards[], next}>
 *     shareTo(channel)   -> Promise
 *     openPanel(opts)    -> modal
 *     simulate()         -> Promise   (demo only)
 *   }
 * ========================================================================== */
(function () {
  'use strict';

  var VISITOR_KEY = 'w5d.visitor';
  var CLAIM_KEY = 'affiliate.claimed';
  var ATTRIB_KEY = 'affiliate.attributedTo';

  function cfg() {
    return ((window.Content && window.Content.config) || {}).affiliate || {};
  }
  function refParam() {
    var mon = ((window.Content && window.Content.config) || {}).monetization || {};
    return ((mon.gates || {}).affiliate || {}).referralParam || 'ref';
  }
  function t(k, v) { return window.I18n ? window.I18n.t(k, v) : k; }

  /* --------------------------------------------------------------- identity */
  var ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O/1/I ambiguity

  function mint(length) {
    var n = length || cfg().selfCodeLength || 7;
    var out = '';
    var buf = new Uint8Array(n);
    try { crypto.getRandomValues(buf); }
    catch (e) { for (var i = 0; i < n; i++) buf[i] = Math.floor(Math.random() * 256); }
    for (var j = 0; j < n; j++) out += ALPHABET[buf[j] % ALPHABET.length];
    return out;
  }

  /** Stable per-device visitor id, so one visitor credits a code only once. */
  function visitorId() {
    var v = null;
    try { v = localStorage.getItem(VISITOR_KEY); } catch (e) {}
    if (!v) {
      v = mint(12);
      try { localStorage.setItem(VISITOR_KEY, v); } catch (e) {}
    }
    return v;
  }

  var _code = null;
  function code() {
    if (_code) return Promise.resolve(_code);
    if (!window.DB) return Promise.resolve((_code = mint()));
    return window.DB.referrals.getSelfCode().then(function (existing) {
      if (existing) return (_code = existing);
      var fresh = mint();
      return window.DB.referrals.setSelfCode(fresh).then(function () {
        return (_code = fresh);
      });
    });
  }

  /* ------------------------------------------------------------------- link */
  function link(opts) {
    opts = opts || {};
    return code().then(function (c) {
      var base = opts.base || (location.origin +
        location.pathname.replace(/[^/]*$/, '') + (opts.page || 'index.html'));
      var u = new URL(base, location.href);
      u.searchParams.set(refParam(), c);
      if (opts.book) u.searchParams.set('book', opts.book);
      if (opts.locale) u.searchParams.set('lang', opts.locale);
      return u.toString();
    });
  }

  /* ----------------------------------------------------------- attribution */
  /** Credit an inbound ?ref= exactly once per device. */
  function capture() {
    var sp = new URLSearchParams(location.search);
    var incoming = sp.get(refParam()) || sp.get('ref');
    if (!incoming || !window.DB) return Promise.resolve(null);

    return Promise.all([code(), window.DB.settings.get(ATTRIB_KEY, null)])
      .then(function (r) {
        var mine = r[0], already = r[1];
        if (incoming === mine) return null;   // self-referral: ignore
        if (already) return null;             // one attribution per device

        return window.DB.referrals.record(incoming, {
          visitor: visitorId(),
          landedOn: location.pathname + location.search,
          at: Date.now()
        }).then(function (rec) {
          return window.DB.settings.set(ATTRIB_KEY, incoming).then(function () {
            try {
              window.dispatchEvent(new CustomEvent('affiliate:attributed', {
                detail: { code: incoming }
              }));
            } catch (e) {}
            return rec;
          });
        });
      });
  }

  function count() {
    return code().then(function (c) {
      return window.DB ? window.DB.referrals.count(c) : 0;
    });
  }

  /* ---------------------------------------------------------- reward ladder */
  function ladder() {
    return (cfg().rewards || []).slice().sort(function (a, b) {
      return (a.referrals || 0) - (b.referrals || 0);
    });
  }

  /** Grant every rung the reader has reached but not yet been given. */
  function settle() {
    if (!window.DB) return Promise.resolve([]);
    return Promise.all([count(), window.DB.settings.get(CLAIM_KEY, [])])
      .then(function (r) {
        var have = r[0], claimed = r[1] || [];
        var due = ladder().filter(function (rung) {
          return have >= (rung.referrals || 0) &&
                 claimed.indexOf(rung.referrals) < 0 &&
                 (rung.grants || []).length;
        });
        if (!due.length) return [];

        var jobs = [];
        due.forEach(function (rung) {
          (rung.grants || []).forEach(function (scope) {
            jobs.push(window.DB.entitlements.grant(scope, 'affiliate', {
              rung: rung.referrals, label: rung.label
            }));
          });
        });

        return Promise.all(jobs).then(function () {
          var next = claimed.concat(due.map(function (d) { return d.referrals; }));
          return window.DB.settings.set(CLAIM_KEY, next).then(function () {
            if (window.Access) window.Access.invalidate();
            due.forEach(function (rung) {
              if (window.UI && rung.label) {
                window.UI.toast(rung.label, { type: 'success', icon: 'lucide:gift' });
              }
            });
            return due;
          });
        });
      });
  }

  function status() {
    return Promise.all([code(), count(), link()]).then(function (r) {
      var c = r[0], have = r[1], url = r[2];
      var rungs = ladder().map(function (rung) {
        return Object.assign({}, rung, {
          reached: have >= (rung.referrals || 0),
          remaining: Math.max(0, (rung.referrals || 0) - have)
        });
      });
      var next = rungs.filter(function (x) { return !x.reached; })[0] || null;
      return { code: c, link: url, count: have, rewards: rungs, next: next };
    });
  }

  /* ------------------------------------------------------------------ share */
  var CHANNELS = {
    copy: function (url) {
      return window.UI.copy(url).then(function (ok) {
        if (ok) window.UI.toast(t('aff.copied'), { type: 'success' });
        return ok;
      });
    },
    x: function (url, text) {
      open('https://twitter.com/intent/tweet?text=' + encodeURIComponent(text) +
        '&url=' + encodeURIComponent(url), '_blank', 'noopener');
    },
    whatsapp: function (url, text) {
      open('https://wa.me/?text=' + encodeURIComponent(text + ' ' + url),
        '_blank', 'noopener');
    },
    telegram: function (url, text) {
      open('https://t.me/share/url?url=' + encodeURIComponent(url) +
        '&text=' + encodeURIComponent(text), '_blank', 'noopener');
    },
    linkedin: function (url) {
      open('https://www.linkedin.com/sharing/share-offsite/?url=' +
        encodeURIComponent(url), '_blank', 'noopener');
    },
    email: function (url, text) {
      location.href = 'mailto:?subject=' + encodeURIComponent(text) +
        '&body=' + encodeURIComponent(url);
    },
    native: function (url, text) {
      return window.UI.share({ title: text, text: text, url: url });
    }
  };

  function shareTo(channel, opts) {
    opts = opts || {};
    return link(opts).then(function (url) {
      var site = ((window.Content && window.Content.config) || {}).site || {};
      var text = opts.text || (site.name
        ? site.name + ' — ' + (site.tagline || '')
        : t('aff.title'));
      var fn = CHANNELS[channel] || CHANNELS.copy;
      return fn(url, text);
    });
  }

  var ICONS = {
    copy: 'lucide:link', x: 'simple-icons:x', whatsapp: 'simple-icons:whatsapp',
    telegram: 'simple-icons:telegram', linkedin: 'simple-icons:linkedin',
    email: 'lucide:mail', qr: 'lucide:qr-code', native: 'lucide:share-2'
  };

  /* ------------------------------------------------------------------ panel */
  function openPanel(opts) {
    opts = opts || {};
    var UI = window.UI;
    var host = UI.el('div', { class: 'aff' });
    host.appendChild(UI.skeleton(3));

    var m = UI.modal({
      eyebrow: t('aff.title'),
      title: opts.title || t('aff.title'),
      subtitle: t('aff.subtitle'),
      body: host,
      size: 'md'
    });

    status().then(function (s) {
      host.innerHTML = '';

      /* link + code */
      host.appendChild(UI.el('div', { class: 'aff__block' }, [
        UI.el('h3', { class: 'aff__h', text: t('aff.yourLink') }),
        UI.el('div', { class: 'aff__linkrow' }, [
          UI.el('input', {
            class: 'aff__link', type: 'text', readonly: true, value: s.link,
            'aria-label': t('aff.yourLink'),
            onclick: function () { this.select(); }
          }),
          UI.el('button', {
            class: 'ui-btn ui-btn--primary aff__copy', type: 'button',
            'data-autofocus': '',
            html: '<iconify-icon icon="lucide:copy"></iconify-icon><span>' +
                  UI.esc(t('aff.copy')) + '</span>',
            onclick: function () {
              var btn = this;
              UI.copy(s.link).then(function (ok) {
                if (!ok) return;
                btn.classList.add('is-done');
                btn.querySelector('span').textContent = t('read.copied');
                UI.announce(t('aff.copied'));
                setTimeout(function () {
                  btn.classList.remove('is-done');
                  btn.querySelector('span').textContent = t('aff.copy');
                }, 1800);
              });
            }
          })
        ]),
        UI.el('p', { class: 'aff__code' }, [
          UI.el('span', { text: t('aff.yourCode') + ': ' }),
          UI.el('code', { text: s.code })
        ])
      ]));

      /* share channels */
      var channels = (cfg().shareChannels || ['copy']).slice();
      if (navigator.share && channels.indexOf('native') < 0) channels.unshift('native');
      var row = UI.el('div', { class: 'aff__channels' });
      channels.forEach(function (ch) {
        if (ch === 'qr') return;    // rendered separately below
        row.appendChild(UI.el('button', {
          class: 'aff__ch', type: 'button', 'data-ch': ch,
          title: ch, 'aria-label': ch,
          html: '<iconify-icon icon="' + (ICONS[ch] || 'lucide:share-2') + '"></iconify-icon>',
          onclick: function () { shareTo(ch); }
        }));
      });
      host.appendChild(UI.el('div', { class: 'aff__block' }, [
        UI.el('h3', { class: 'aff__h', text: t('aff.share') }),
        row
      ]));

      /* QR */
      if ((cfg().shareChannels || []).indexOf('qr') >= 0) {
        var svg = UI.qr(s.link, 168, { fg: 'currentColor' });
        if (svg) {
          host.appendChild(UI.el('div', { class: 'aff__block aff__qr' }, [
            UI.el('h3', { class: 'aff__h', text: t('aff.qr') }),
            UI.el('div', { class: 'aff__qrbox', html: svg })
          ]));
        }
      }

      /* ladder */
      var maxRung = s.rewards.length
        ? s.rewards[s.rewards.length - 1].referrals : 1;
      var bar = UI.el('div', { class: 'aff__bar' }, [
        UI.el('div', {
          class: 'aff__barfill',
          style: { width: Math.min(100, (s.count / maxRung) * 100) + '%' }
        })
      ]);
      var list = UI.el('ol', { class: 'aff__ladder' },
        s.rewards.map(function (r) {
          return UI.el('li', {
            class: 'aff__rung' + (r.reached ? ' is-reached' : ''),
            'aria-current': r === s.next ? 'step' : null
          }, [
            UI.el('span', {
              class: 'aff__rungn',
              html: r.reached
                ? '<iconify-icon icon="lucide:check"></iconify-icon>'
                : String(r.referrals)
            }),
            UI.el('span', { class: 'aff__runglabel', text: r.label || '' }),
            UI.el('span', {
              class: 'aff__rungstate',
              text: r.reached ? t('aff.claimed')
                : (r.remaining + ' ' + t('aff.invites').toLowerCase())
            })
          ]);
        }));

      host.appendChild(UI.el('div', { class: 'aff__block' }, [
        UI.el('h3', { class: 'aff__h' }, [
          UI.el('span', { text: t('aff.ladder') }),
          UI.el('strong', { class: 'aff__count', text: String(s.count) })
        ]),
        bar,
        list,
        s.next
          ? UI.el('p', {
              class: 'aff__next',
              text: t('aff.nextReward', { label: s.next.label || '', n: s.next.referrals })
            })
          : UI.el('p', { class: 'aff__next', text: t('aff.allClaimed') })
      ]));

      /* demo affordance — makes the ladder testable without real traffic */
      if (opts.demo !== false) {
        host.appendChild(UI.el('div', { class: 'aff__demo' }, [
          UI.el('p', { class: 'aff__demonote', text: t('aff.demoNote') }),
          UI.el('button', {
            class: 'ui-btn ui-btn--ghost ui-btn--sm', type: 'button',
            html: '<iconify-icon icon="lucide:user-plus"></iconify-icon><span>' +
                  UI.esc(t('aff.simulate')) + '</span>',
            onclick: function () {
              simulate().then(function () {
                m.close();
                openPanel(opts);
              });
            }
          })
        ]));
      }
    });

    return m;
  }

  /* ------------------------------------------------------------------- demo */
  /** Record a synthetic referral so the ladder can be exercised locally. */
  function simulate() {
    if (!window.DB) return Promise.resolve(0);
    return code().then(function (c) {
      return window.DB.referrals.record(c, {
        visitor: mint(12), simulated: true, at: Date.now()
      });
    }).then(function () {
      return settle();
    }).then(function () {
      if (window.Access) window.Access.invalidate();
      return count();
    }).then(function (n) {
      if (window.UI) window.UI.toast(t('aff.invites') + ': ' + n, { type: 'success' });
      return n;
    });
  }

  /* ------------------------------------------------------------------- init */
  var _inited = null;
  function init() {
    if (_inited) return _inited;
    if (cfg().enabled === false) return (_inited = Promise.resolve(null));
    _inited = code()
      .then(capture)
      .then(settle)
      .catch(function (e) {
        console.warn('[affiliate]', e);
        return null;
      });
    return _inited;
  }

  window.Affiliate = {
    init: init,
    code: code,
    link: link,
    count: count,
    status: status,
    ladder: ladder,
    settle: settle,
    capture: capture,
    shareTo: shareTo,
    openPanel: openPanel,
    simulate: simulate,
    visitorId: visitorId
  };
})();
