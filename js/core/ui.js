/* =============================================================================
 * js/core/ui.js — shared UX primitives
 * -----------------------------------------------------------------------------
 * Small, dependency-free helpers every page uses. Accessibility is the point
 * here: focus traps, aria-live announcements, reduced-motion respect, and
 * keyboard-first modals.
 *
 *   window.UI = {
 *     el(tag, attrs, children)  -> HTMLElement
 *     esc(str) / html(strings)  -> safe text
 *     qs / qsa
 *     toast(msg, opts)          -> { close }
 *     modal({title, body, actions, size}) -> { close, el }
 *     sheet(...)                -> bottom sheet on mobile, modal on desktop
 *     confirm(msg, opts)        -> Promise<boolean>
 *     announce(msg)             -> screen-reader live region
 *     theme.get/set/cycle/init
 *     copy(text)                -> Promise<boolean>
 *     share({title,text,url})   -> Promise
 *     qr(text, size)            -> SVG string (no dependency)
 *     debounce / throttle / raf
 *     observeVisible(el, cb, opts) -> disconnect fn
 *     lockScroll(on)
 *     prefersReducedMotion()
 *     skeleton(n)
 *     formatBytes / clamp
 *   }
 * ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ basics */
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** Tagged template that escapes every interpolation. */
  function html(strings) {
    var vals = Array.prototype.slice.call(arguments, 1);
    return strings.reduce(function (out, str, i) {
      var v = vals[i - 1];
      if (v && v.__raw) v = v.__raw;
      else if (Array.isArray(v)) v = v.map(function (x) {
        return (x && x.__raw) ? x.__raw : esc(x);
      }).join('');
      else v = esc(v);
      return out + v + str;
    });
  }
  function raw(s) { return { __raw: String(s == null ? '' : s) }; }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class' || k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k.indexOf('on') === 0 && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else node.setAttribute(k, v === true ? '' : v);
    });
    (Array.isArray(children) ? children : (children != null ? [children] : []))
      .forEach(function (c) {
        if (c == null || c === false) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    return node;
  }

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function debounce(fn, ms) {
    var t;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms || 150);
    };
  }

  function throttle(fn, ms) {
    var last = 0, timer;
    return function () {
      var args = arguments, self = this, dt = Date.now() - last;
      if (dt >= (ms || 100)) { last = Date.now(); fn.apply(self, args); }
      else {
        clearTimeout(timer);
        timer = setTimeout(function () {
          last = Date.now(); fn.apply(self, args);
        }, (ms || 100) - dt);
      }
    };
  }

  function raf(fn) { return requestAnimationFrame(fn); }

  function prefersReducedMotion() {
    try { return matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch (e) { return false; }
  }

  function isMobile() {
    try { return matchMedia('(max-width: 767px)').matches; } catch (e) { return false; }
  }

  /* ---------------------------------------------------------------- announce */
  var live;
  function announce(msg, assertive) {
    if (!live) {
      live = el('div', {
        id: 'ui-live', class: 'sr-only',
        'aria-live': 'polite', 'aria-atomic': 'true'
      });
      document.body.appendChild(live);
    }
    live.setAttribute('aria-live', assertive ? 'assertive' : 'polite');
    live.textContent = '';
    setTimeout(function () { live.textContent = String(msg || ''); }, 30);
  }

  /* ------------------------------------------------------------------- toast */
  var toastHost;
  function toast(message, opts) {
    opts = opts || {};
    if (!toastHost) {
      toastHost = el('div', { class: 'ui-toasts', role: 'status', 'aria-live': 'polite' });
      document.body.appendChild(toastHost);
    }
    var icon = opts.icon || ({
      success: 'lucide:check-circle-2',
      error: 'lucide:alert-circle',
      info: 'lucide:info',
      warn: 'lucide:alert-triangle'
    }[opts.type] || 'lucide:info');

    var node = el('div', { class: 'ui-toast ui-toast--' + (opts.type || 'info') }, [
      el('span', { class: 'ui-toast__icon', html: '<iconify-icon icon="' + esc(icon) + '"></iconify-icon>' }),
      el('span', { class: 'ui-toast__msg', text: String(message) })
    ]);

    if (opts.action && opts.actionLabel) {
      node.appendChild(el('button', {
        class: 'ui-toast__action', type: 'button', text: opts.actionLabel,
        onclick: function () { opts.action(); close(); }
      }));
    }
    node.appendChild(el('button', {
      class: 'ui-toast__close', type: 'button',
      'aria-label': 'Dismiss', html: '<iconify-icon icon="lucide:x"></iconify-icon>',
      onclick: close
    }));

    toastHost.appendChild(node);
    raf(function () { node.classList.add('is-in'); });

    var timer = opts.duration === 0 ? null
      : setTimeout(close, opts.duration || 3800);

    function close() {
      if (timer) clearTimeout(timer);
      node.classList.remove('is-in');
      node.classList.add('is-out');
      setTimeout(function () { node.remove(); }, prefersReducedMotion() ? 0 : 260);
    }
    return { close: close, el: node };
  }

  /* ------------------------------------------------------------- focus trap */
  var FOCUSABLE = 'a[href],button:not([disabled]),textarea,input,select,' +
                  'details,[tabindex]:not([tabindex="-1"])';

  function trapFocus(container) {
    function onKey(ev) {
      if (ev.key !== 'Tab') return;
      var items = qsa(FOCUSABLE, container).filter(function (n) {
        return n.offsetParent !== null;
      });
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1];
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault(); last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault(); first.focus();
      }
    }
    container.addEventListener('keydown', onKey);
    return function () { container.removeEventListener('keydown', onKey); };
  }

  /* ------------------------------------------------------------ scroll lock */
  var lockCount = 0, savedScroll = 0;
  function lockScroll(on) {
    if (on) {
      if (lockCount++ === 0) {
        savedScroll = window.scrollY;
        document.body.style.top = -savedScroll + 'px';
        document.body.classList.add('is-locked');
      }
    } else {
      if (--lockCount <= 0) {
        lockCount = 0;
        document.body.classList.remove('is-locked');
        document.body.style.top = '';
        window.scrollTo(0, savedScroll);
      }
    }
  }

  /* ------------------------------------------------------------------ modal */
  function modal(opts) {
    opts = opts || {};
    var prevFocus = document.activeElement;
    var titleId = 'm' + Math.random().toString(36).slice(2, 8);

    var head = el('div', { class: 'ui-modal__head' }, [
      el('div', { class: 'ui-modal__titles' }, [
        opts.eyebrow ? el('p', { class: 'ui-modal__eyebrow', text: opts.eyebrow }) : null,
        el('h2', { class: 'ui-modal__title', id: titleId, text: opts.title || '' }),
        opts.subtitle ? el('p', { class: 'ui-modal__sub', text: opts.subtitle }) : null
      ]),
      opts.closable === false ? null : el('button', {
        class: 'ui-modal__x', type: 'button',
        'aria-label': (window.I18n ? I18n.t('nav.close') : 'Close'),
        html: '<iconify-icon icon="lucide:x"></iconify-icon>',
        onclick: function () { close('dismiss'); }
      })
    ]);

    var bodyNode = el('div', { class: 'ui-modal__body' });
    if (typeof opts.body === 'string') bodyNode.innerHTML = opts.body;
    else if (opts.body) bodyNode.appendChild(opts.body);

    var foot = null;
    if (opts.actions && opts.actions.length) {
      foot = el('div', { class: 'ui-modal__foot' },
        opts.actions.map(function (a) {
          return el('button', {
            class: 'ui-btn ' + (a.variant ? 'ui-btn--' + a.variant : 'ui-btn--ghost'),
            type: 'button',
            text: a.label,
            'data-action': a.id || a.label,
            onclick: function () {
              var keep = a.onClick && a.onClick(api);
              if (keep !== false && a.keepOpen !== true) close(a.id || 'action');
            }
          });
        }));
    }

    var panel = el('div', {
      class: 'ui-modal__panel' + (opts.size ? ' ui-modal__panel--' + opts.size : '') +
             (opts.sheet && isMobile() ? ' ui-modal__panel--sheet' : ''),
      role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId
    }, [head, bodyNode, foot]);

    var overlay = el('div', { class: 'ui-modal' }, panel);
    overlay.addEventListener('mousedown', function (ev) {
      if (ev.target === overlay && opts.closable !== false) close('backdrop');
    });

    function onKey(ev) {
      if (ev.key === 'Escape' && opts.closable !== false) { ev.stopPropagation(); close('escape'); }
    }
    document.addEventListener('keydown', onKey, true);

    document.body.appendChild(overlay);
    lockScroll(true);
    var untrap = trapFocus(panel);
    raf(function () {
      overlay.classList.add('is-in');
      var target = qs('[data-autofocus]', panel) || qs(FOCUSABLE, panel) || panel;
      try { target.focus({ preventScroll: true }); } catch (e) {}
    });

    var closed = false;
    function close(reason) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      untrap();
      overlay.classList.remove('is-in');
      overlay.classList.add('is-out');
      setTimeout(function () {
        overlay.remove();
        lockScroll(false);
        try { prevFocus && prevFocus.focus({ preventScroll: true }); } catch (e) {}
        if (opts.onClose) opts.onClose(reason);
      }, prefersReducedMotion() ? 0 : 220);
    }

    var api = {
      el: overlay, panel: panel, body: bodyNode, foot: foot,
      close: close,
      setBody: function (v) {
        if (typeof v === 'string') bodyNode.innerHTML = v;
        else { bodyNode.innerHTML = ''; bodyNode.appendChild(v); }
        return api;
      },
      setTitle: function (v) { qs('.ui-modal__title', head).textContent = v; return api; },
      setActions: function (list) {
        if (foot) foot.remove();
        foot = el('div', { class: 'ui-modal__foot' }, (list || []).map(function (a) {
          return el('button', {
            class: 'ui-btn ' + (a.variant ? 'ui-btn--' + a.variant : 'ui-btn--ghost'),
            type: 'button', text: a.label,
            onclick: function () {
              var keep = a.onClick && a.onClick(api);
              if (keep !== false && a.keepOpen !== true) close(a.id || 'action');
            }
          });
        }));
        panel.appendChild(foot);
        api.foot = foot;
        return api;
      }
    };
    return api;
  }

  function sheet(opts) {
    return modal(Object.assign({ sheet: true }, opts || {}));
  }

  function confirm(message, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var done = false;
      modal({
        title: opts.title || (window.I18n ? I18n.t('ui.confirm') : 'Confirm'),
        body: el('p', { class: 'ui-modal__text', text: message }),
        size: 'sm',
        actions: [
          { label: opts.cancelLabel || (window.I18n ? I18n.t('ui.cancel') : 'Cancel'),
            variant: 'ghost',
            onClick: function () { done = true; resolve(false); } },
          { label: opts.confirmLabel || (window.I18n ? I18n.t('ui.confirm') : 'Confirm'),
            variant: opts.danger ? 'danger' : 'primary',
            onClick: function () { done = true; resolve(true); } }
        ],
        onClose: function () { if (!done) resolve(false); }
      });
    });
  }

  /* ------------------------------------------------------------------ theme */
  var THEME_KEY = 'w5d.theme';
  var THEMES = ['light', 'dark', 'sepia', 'night'];

  var theme = {
    get: function () {
      try { return localStorage.getItem(THEME_KEY) || 'auto'; }
      catch (e) { return 'auto'; }
    },
    resolved: function () {
      var t = theme.get();
      if (t !== 'auto') return t;
      try {
        return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      } catch (e) { return 'light'; }
    },
    set: function (name) {
      try { localStorage.setItem(THEME_KEY, name); } catch (e) {}
      theme.apply();
      if (window.DB && window.DB.settings) window.DB.settings.set('theme', name);
      try {
        window.dispatchEvent(new CustomEvent('theme:change', { detail: { theme: name } }));
      } catch (e) {}
      return name;
    },
    apply: function () {
      var r = theme.resolved();
      var html = document.documentElement;
      THEMES.forEach(function (t) { html.classList.toggle('theme-' + t, t === r); });
      html.setAttribute('data-theme', r);
      html.classList.toggle('dark', r === 'dark' || r === 'night');
      var meta = qs('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content',
          r === 'dark' ? '#0b1020' : r === 'night' ? '#05060d' :
          r === 'sepia' ? '#f4ecd8' : '#ffffff');
      }
      return r;
    },
    cycle: function (list) {
      var order = list || THEMES;
      var i = order.indexOf(theme.resolved());
      return theme.set(order[(i + 1) % order.length]);
    },
    init: function (key, themes) {
      if (key) THEME_KEY = key;
      if (themes && themes.length) THEMES = themes;
      theme.apply();
      try {
        matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
          if (theme.get() === 'auto') theme.apply();
        });
      } catch (e) {}
      return theme.resolved();
    },
    themes: function () { return THEMES.slice(); }
  };

  /* ------------------------------------------------------------ copy / share */
  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(String(text))
        .then(function () { return true; })
        .catch(fallback);
    }
    return Promise.resolve(fallback());

    function fallback() {
      try {
        var ta = el('textarea', {
          style: { position: 'fixed', top: '-1000px', opacity: '0' }
        });
        ta.value = String(text);
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (e) { return false; }
    }
  }

  function share(data) {
    if (navigator.share) {
      return navigator.share(data).then(function () { return 'native'; })
        .catch(function () { return 'cancelled'; });
    }
    return copy(data.url || data.text || '').then(function (ok) {
      return ok ? 'copied' : 'failed';
    });
  }

  /* --------------------------------------------------------------------- QR */
  /* The encoder lives in js/core/qr.js — a spec-faithful ISO/IEC 18004
     implementation verified bit-for-bit against a reference encoder. Loading
     it is optional: qr() simply returns null when the script is absent, and
     every caller already treats null as "no QR available". */
  function qr(text, size, opts) {
    if (!window.QRCode || !window.QRCode.svg) return null;
    return window.QRCode.svg(text, size, opts);
  }

  /* ------------------------------------------------------- visibility helper */
  /** Fires cb(true) when el is >= threshold visible for dwell ms; cb(false) on exit. */
  function observeVisible(node, cb, opts) {
    opts = opts || {};
    if (!('IntersectionObserver' in window)) {
      setTimeout(function () { cb(true); }, 0);
      return function () {};
    }
    var timer = null, fired = false;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting && en.intersectionRatio >= (opts.threshold || 0.5)) {
          if (timer || (fired && opts.once)) return;
          timer = setTimeout(function () {
            timer = null; fired = true;
            cb(true, en);
            if (opts.once) io.disconnect();
          }, opts.dwell || 0);
        } else {
          if (timer) { clearTimeout(timer); timer = null; }
          if (fired && !opts.once) cb(false, en);
        }
      });
    }, {
      threshold: [0, opts.threshold || 0.5, 1],
      rootMargin: opts.rootMargin || '0px'
    });
    io.observe(node);
    return function () { if (timer) clearTimeout(timer); io.disconnect(); };
  }

  /** Fires once when node enters the viewport (+ rootMargin). For lazy loading. */
  function onEnter(node, cb, rootMargin) {
    if (!('IntersectionObserver' in window)) { cb(); return function () {}; }
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) {
        io.disconnect(); cb();
      }
    }, { rootMargin: rootMargin || '200px' });
    io.observe(node);
    return function () { io.disconnect(); };
  }

  /* ---------------------------------------------------------------- skeleton */
  function skeleton(lines, opts) {
    opts = opts || {};
    var wrap = el('div', { class: 'ui-skel' + (opts.class ? ' ' + opts.class : '') });
    for (var i = 0; i < (lines || 3); i++) {
      wrap.appendChild(el('div', {
        class: 'ui-skel__line',
        style: { width: (60 + Math.round(Math.random() * 35)) + '%' }
      }));
    }
    return wrap;
  }

  function formatBytes(b) {
    var u = ['B', 'KB', 'MB', 'GB'], i = 0, n = Number(b) || 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i ? n.toFixed(1) : n) + ' ' + u[i];
  }

  /** Progress ring SVG (0..1). */
  function ring(value, size, stroke) {
    var s = size || 36, w = stroke || 3, r = (s - w) / 2, c = 2 * Math.PI * r;
    var pct = clamp(Number(value) || 0, 0, 1);
    return '<svg class="ui-ring" width="' + s + '" height="' + s + '" viewBox="0 0 ' + s + ' ' + s + '" aria-hidden="true">' +
      '<circle class="ui-ring__bg" cx="' + s / 2 + '" cy="' + s / 2 + '" r="' + r + '" fill="none" stroke-width="' + w + '"/>' +
      '<circle class="ui-ring__fg" cx="' + s / 2 + '" cy="' + s / 2 + '" r="' + r + '" fill="none" stroke-width="' + w +
      '" stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + (c * (1 - pct)).toFixed(2) +
      '" stroke-linecap="round" transform="rotate(-90 ' + s / 2 + ' ' + s / 2 + ')"/></svg>';
  }

  /* --------------------------------------------------------------- keyboard */
  function shortcuts(map, opts) {
    opts = opts || {};
    function onKey(ev) {
      var tag = (ev.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || ev.target.isContentEditable) {
        if (ev.key !== 'Escape') return;
      }
      var combo = (ev.ctrlKey || ev.metaKey ? 'mod+' : '') +
                  (ev.shiftKey && ev.key.length > 1 ? 'shift+' : '') +
                  ev.key.toLowerCase();
      var fn = map[combo] || map[ev.key] || map[ev.key.toLowerCase()];
      if (fn) { ev.preventDefault(); fn(ev); }
    }
    document.addEventListener('keydown', onKey);
    return function () { document.removeEventListener('keydown', onKey); };
  }

  /* ---------------------------------------------------------------- exports */
  window.UI = {
    qs: qs, qsa: qsa, el: el, esc: esc, html: html, raw: raw,
    clamp: clamp, debounce: debounce, throttle: throttle, raf: raf,
    prefersReducedMotion: prefersReducedMotion, isMobile: isMobile,
    announce: announce, toast: toast,
    modal: modal, sheet: sheet, confirm: confirm,
    trapFocus: trapFocus, lockScroll: lockScroll,
    theme: theme, copy: copy, share: share, qr: qr,
    observeVisible: observeVisible, onEnter: onEnter,
    skeleton: skeleton, formatBytes: formatBytes, ring: ring,
    shortcuts: shortcuts
  };
})();
