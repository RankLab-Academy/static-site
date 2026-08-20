/* =============================================================================
 * js/core/router.js — query-string routing for a static site
 * -----------------------------------------------------------------------------
 * Shape of a reader URL:
 *   read.html?book=bcia/book-01-living-cognitive-architecture&ch=03-chapter-01&lang=en#anchor
 *
 * Short forms accepted (resolved by Content.resolveBook / Content.chapter):
 *   ?book=bcia/1            ?book=living-cognitive-architecture      ?b=BCIA-1
 *   &ch=3                   &ch=03-chapter-01.md                     &c=chapter-01
 *
 * Legacy hash routes (#/<series>/<book>/<chapter>) are upgraded silently.
 *
 *   window.Router = {
 *     parse(url)            -> { book, chapter, locale, view, anchor, params }
 *     current               -> last parsed route
 *     url(route)            -> string
 *     go(route, {replace})  -> navigates (pushState when same page)
 *     onChange(fn)          -> unsubscribe fn
 *     setAnchor(id)
 *     param(name) / setParams(obj, {replace})
 *   }
 * ========================================================================== */
(function () {
  'use strict';

  var ALIASES = {
    book: ['book', 'b', 'course', 'volume'],
    chapter: ['ch', 'chapter', 'c', 'lesson', 'part'],
    locale: ['lang', 'locale', 'l'],
    view: ['view', 'v'],
    series: ['series', 's'],
    ref: ['ref', 'r'],
    sku: ['sku'],
    order: ['order']
  };

  var listeners = [];
  var _current = null;
  var _suppress = false;

  function firstOf(sp, names) {
    for (var i = 0; i < names.length; i++) {
      var v = sp.get(names[i]);
      if (v != null && v !== '') return v;
    }
    return null;
  }

  function parse(href) {
    var u;
    try { u = new URL(href || location.href, location.href); }
    catch (e) { u = { search: '', hash: '', pathname: '' }; }

    var sp = new URLSearchParams(u.search || '');
    var route = {
      page: (u.pathname || '').split('/').pop() || 'index.html',
      book: firstOf(sp, ALIASES.book),
      chapter: firstOf(sp, ALIASES.chapter),
      locale: firstOf(sp, ALIASES.locale),
      view: firstOf(sp, ALIASES.view),
      series: firstOf(sp, ALIASES.series),
      ref: firstOf(sp, ALIASES.ref),
      sku: firstOf(sp, ALIASES.sku),
      order: firstOf(sp, ALIASES.order),
      anchor: (u.hash || '').replace(/^#/, ''),
      params: sp
    };

    // Legacy: #/<series>/<book>/<chapter>  or  #/<sectionId>/<lessonId>
    if (!route.book && route.anchor && route.anchor.charAt(0) === '/') {
      var seg = route.anchor.slice(1).split('/').filter(Boolean);
      if (seg.length >= 3) { route.book = seg[0] + '/' + seg[1]; route.chapter = seg[2]; }
      else if (seg.length === 2) { route.book = seg[0]; route.chapter = seg[1]; }
      else if (seg.length === 1) { route.book = seg[0]; }
      route.anchor = '';
      route.legacy = true;
    }

    return route;
  }

  function url(route, base) {
    route = route || {};
    var page = route.page || base || 'read.html';
    var sp = new URLSearchParams();
    if (route.book) sp.set('book', route.book);
    if (route.chapter != null && route.chapter !== '') sp.set('ch', route.chapter);
    if (route.series) sp.set('series', route.series);
    if (route.view) sp.set('view', route.view);
    if (route.locale) sp.set('lang', route.locale);
    if (route.sku) sp.set('sku', route.sku);
    if (route.order) sp.set('order', route.order);
    if (route.extra) {
      Object.keys(route.extra).forEach(function (k) {
        if (route.extra[k] != null) sp.set(k, route.extra[k]);
      });
    }
    var qs = sp.toString();
    return page + (qs ? '?' + qs : '') + (route.anchor ? '#' + route.anchor : '');
  }

  /** Reader link for a book (+ optional chapter). */
  function readUrl(bookRef, chapterId, locale, anchor) {
    return url({
      page: 'read.html', book: bookRef, chapter: chapterId,
      locale: locale, anchor: anchor
    });
  }

  function libraryUrl(opts) {
    opts = opts || {};
    return url({
      page: 'index.html', series: opts.series, view: opts.view,
      locale: opts.locale, anchor: opts.anchor
    });
  }

  function samePage(target) {
    var here = (location.pathname.split('/').pop() || 'index.html');
    var there = (String(target).split('?')[0].split('#')[0] || here);
    return here === there || there === '';
  }

  function go(route, opts) {
    opts = opts || {};
    var href = typeof route === 'string' ? route : url(route);
    if (opts.hard || !samePage(href)) { location.assign(href); return; }
    if (opts.replace) history.replaceState({ r: 1 }, '', href);
    else history.pushState({ r: 1 }, '', href);
    fire();
  }

  function setParams(obj, opts) {
    opts = opts || {};
    var u = new URL(location.href);
    Object.keys(obj || {}).forEach(function (k) {
      if (obj[k] == null || obj[k] === '') u.searchParams.delete(k);
      else u.searchParams.set(k, obj[k]);
    });
    var href = u.pathname.split('/').pop() + (u.searchParams.toString() ? '?' + u.searchParams : '') + u.hash;
    if (opts.silent) { _suppress = true; }
    history[opts.replace === false ? 'pushState' : 'replaceState']({ r: 1 }, '', href);
    if (opts.silent) { _suppress = false; _current = parse(); return; }
    fire();
  }

  function param(name) {
    return new URLSearchParams(location.search).get(name);
  }

  function setAnchor(id) {
    var u = new URL(location.href);
    u.hash = id ? '#' + id : '';
    history.replaceState({ r: 1 }, '',
      u.pathname.split('/').pop() + u.search + u.hash);
    _current = parse();
  }

  function fire() {
    if (_suppress) return;
    var prev = _current;
    _current = parse();
    window.Router.current = _current;
    listeners.slice().forEach(function (fn) {
      try { fn(_current, prev); } catch (e) { console.error('[router]', e); }
    });
  }

  function onChange(fn) {
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  window.addEventListener('popstate', fire);
  window.addEventListener('hashchange', function () {
    var prevAnchor = _current && _current.anchor;
    _current = parse();
    window.Router.current = _current;
    if (_current.anchor !== prevAnchor) {
      listeners.slice().forEach(function (fn) {
        try { fn(_current, null); } catch (e) {}
      });
    }
  });

  /** Intercept in-app links marked data-route so navigation stays soft. */
  function delegate(root) {
    (root || document).addEventListener('click', function (ev) {
      var a = ev.target.closest && ev.target.closest('a[data-route]');
      if (!a) return;
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
      var href = a.getAttribute('href');
      if (!href || /^(https?:)?\/\//.test(href)) return;
      if (!samePage(href)) return;     // let the browser do a full load
      ev.preventDefault();
      go(href, { replace: a.hasAttribute('data-replace') });
    });
  }

  _current = parse();

  window.Router = {
    current: _current,
    parse: parse,
    url: url,
    readUrl: readUrl,
    libraryUrl: libraryUrl,
    go: go,
    onChange: onChange,
    setParams: setParams,
    setAnchor: setAnchor,
    param: param,
    delegate: delegate,
    refresh: fire
  };
})();
