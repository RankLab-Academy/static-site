/* =============================================================================
 * js/core/content.js — filesystem-driven content loader
 * -----------------------------------------------------------------------------
 * Publishing a new book must be nothing more than dropping a folder tree into
 * /content. This module makes that true. It discovers the library at runtime
 * using three strategies, in order:
 *
 *   1. manifest  — read content/manifest.json  (fast, one request, offline-safe)
 *   2. probe     — walk content/<series>/series.json → book.json → chapters
 *                  (works with zero build step; needs series index or config)
 *   3. autoindex — parse an Apache/nginx directory listing of content/
 *                  (works when nothing is registered at all)
 *
 * Every strategy produces the SAME normalised library object, so the rest of
 * the app never knows or cares which one ran.
 *
 *   window.Content = {
 *     init(opts)                -> Promise<library>
 *     config                    -> parsed content/config.json
 *     library                   -> { series:[], books:[], byId, stats }
 *     series(id) / book(ref) / chapter(bookRef, chapterId)
 *     bookRef(series, book)     -> "series/book"
 *     resolveBook(query)        -> book | null   (id, slug, code, ref, number)
 *     loadChapter(book, chapterId, locale) -> Promise<{data, body, html, ...}>
 *     loadQuiz(book)            -> Promise<quiz|null>
 *     prefetch(book, ids, loc)
 *     search(term, locale)      -> [hits]
 *     stats()
 *   }
 * ========================================================================== */
(function () {
  'use strict';

  var DEFAULTS = {
    configUrl: 'content/config.json',
    manifestUrl: 'content/manifest.json',
    root: 'content',
    discovery: 'manifest'
  };

  var _config = null;
  var _library = null;
  var _chapterCache = new Map();   // "loc|ref|chapterId" -> parsed chapter
  var _quizCache = new Map();
  var _initPromise = null;
  var _strategy = null;

  /* ------------------------------------------------------------------ fetch */
  function fetchJSON(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
      return r.json();
    });
  }

  function fetchText(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
      return r.text();
    });
  }

  function join() {
    return Array.prototype.slice.call(arguments)
      .filter(function (p) { return p != null && p !== ''; })
      .join('/')
      .replace(/\/{2,}/g, '/');
  }

  /* ------------------------------------------------------------ normalising */
  function pickI18n(obj, locale, fallbacks) {
    if (!obj) return {};
    if (obj.i18n) obj = obj.i18n;
    if (obj[locale]) return obj[locale];
    var chain = fallbacks || (_config && _config.i18n && _config.i18n.fallbackChain) || ['en'];
    for (var i = 0; i < chain.length; i++) if (obj[chain[i]]) return obj[chain[i]];
    var keys = Object.keys(obj);
    return keys.length ? obj[keys[0]] : {};
  }

  function slugFromId(id) {
    return String(id || '').replace(/^book-\d+-/, '').replace(/^\d+-/, '');
  }

  /** Build the flat lookup layer over a discovered series[] tree. */
  function normalise(seriesList, extra) {
    var books = [];
    var byId = {};
    var stats = { series: 0, books: 0, chapters: 0, words: 0, minutes: 0 };

    seriesList = (seriesList || []).slice().sort(function (a, b) {
      return (a.order || 99) - (b.order || 99);
    });

    seriesList.forEach(function (s) {
      s.slug = s.slug || s.id;
      s.path = s.path || join(_config.content.root, s.id);
      s.books = (s.books || []).slice().sort(function (a, b) {
        return (a.order || a.number || 99) - (b.order || b.number || 99);
      });

      s.books.forEach(function (b) {
        b.series = b.series || s.id;
        b.ref = s.id + '/' + b.id;
        b.slug = b.slug || slugFromId(b.id);
        b.number = b.number || b.order || 0;
        b.path = b.path || join(_config.content.root, s.id, b.id);
        b.access = b.access || { gate: 'free' };
        b.status = b.status || 'available';
        b.cover = b.cover || s.cover || {};
        b.seriesRef = s;

        b.chapters = (b.chapters || []).slice().sort(function (x, y) {
          return (x.order || 0) - (y.order || 0);
        });
        b.chapters.forEach(function (c, i) {
          c.id = c.id || String(c.file || '').replace(/\.md$/, '');
          c.book = b.ref;
          c.index = i;
          c.order = c.order != null ? c.order : i;
          c.type = c.type || 'chapter';
          c.part = c.part || null;
          c.access = c.access || 'inherit';
          c.locales = c.locales || Object.keys(c.i18n || { en: 1 });
        });

        b.stats = b.stats || {
          chapters: b.chapters.length,
          words: b.chapters.reduce(function (n, c) { return n + (c.words || 0); }, 0),
          minutes: b.chapters.reduce(function (n, c) { return n + (c.minutes || 0); }, 0)
        };

        books.push(b);
        byId[b.ref] = b;
        stats.books++;
        stats.chapters += b.chapters.length;
        stats.words += b.stats.words || 0;
        stats.minutes += b.stats.minutes || 0;
      });

      s.stats = s.stats || {
        books: s.books.length,
        chapters: s.books.reduce(function (n, b) { return n + b.chapters.length; }, 0),
        words: s.books.reduce(function (n, b) { return n + (b.stats.words || 0); }, 0)
      };
      stats.series++;
    });

    return Object.assign({
      series: seriesList,
      books: books,
      byId: byId,
      stats: stats,
      strategy: _strategy
    }, extra || {});
  }

  /* ============================== strategy 1: manifest ==================== */
  function viaManifest() {
    var url = (_config.content && _config.content.manifest) || DEFAULTS.manifestUrl;
    return fetchJSON(url).then(function (m) {
      if (!m || !Array.isArray(m.series)) throw new Error('manifest has no series[]');
      _strategy = 'manifest';
      // manifest stores per-locale chapter metadata under c.i18n
      m.series.forEach(function (s) {
        (s.books || []).forEach(function (b) {
          (b.chapters || []).forEach(function (c) {
            c.number = c.number != null ? c.number : c.chapter;
          });
        });
      });
      return normalise(m.series, { generated: m.generated, manifestVersion: m.version });
    });
  }

  /* ============================== strategy 2: probe ======================= */
  /* Needs a list of series ids. Sources, in order:
   *   config.content.series[]  (explicit)
   *   content/series.json      (an index array)
   *   autoindex of content/
   */
  function seriesIds() {
    var explicit = _config.content && _config.content.series;
    if (Array.isArray(explicit) && explicit.length) return Promise.resolve(explicit);
    return fetchJSON(join(_config.content.root, 'series.json'))
      .then(function (j) {
        if (Array.isArray(j)) return j.map(function (x) { return x.id || x; });
        if (j && Array.isArray(j.series)) return j.series.map(function (x) { return x.id || x; });
        throw new Error('no series index');
      })
      .catch(function () { return listDirs(_config.content.root); });
  }

  function viaProbe() {
    var root = _config.content.root;
    var seriesFile = _config.content.seriesFile || 'series.json';
    var bookFile = _config.content.bookFile || 'book.json';
    var locales = enabledLocales().map(function (l) { return l.code; });

    return seriesIds().then(function (ids) {
      if (!ids || !ids.length) throw new Error('probe: no series found');
      return Promise.all(ids.map(function (sid) {
        return fetchJSON(join(root, sid, seriesFile))
          .then(function (s) {
            s.id = s.id || sid;
            s.path = join(root, sid);
            var bookIds = (s.books || []).map(function (b) {
              return typeof b === 'string' ? b : (b.id || b.dir);
            }).filter(Boolean);
            if (!bookIds.length) return listDirs(join(root, sid)).then(function (d) {
              return probeBooks(s, d, root, bookFile, locales);
            });
            return probeBooks(s, bookIds, root, bookFile, locales);
          })
          .catch(function (e) {
            console.warn('[content] probe skipped series', sid, e.message);
            return null;
          });
      }));
    }).then(function (list) {
      var series = list.filter(Boolean);
      if (!series.length) throw new Error('probe produced nothing');
      _strategy = 'probe';
      return normalise(series);
    });
  }

  function probeBooks(s, bookIds, root, bookFile, locales) {
    return Promise.all(bookIds.map(function (bid) {
      return fetchJSON(join(root, s.id, bid, bookFile))
        .then(function (b) {
          b.id = b.id || bid;
          b.series = s.id;
          b.path = join(root, s.id, bid);
          // Resolve chapter metadata by reading each markdown front-matter.
          var chapters = (b.chapters || []).map(function (c) {
            return typeof c === 'string' ? { file: c } : c;
          });
          if (!chapters.length) return b;
          return Promise.all(chapters.map(function (c, i) {
            return hydrateChapter(c, i, s.id, bid, locales);
          })).then(function (hydrated) {
            b.chapters = hydrated;
            return b;
          });
        })
        .catch(function (e) {
          console.warn('[content] probe skipped book', bid, e.message);
          return null;
        });
    })).then(function (books) {
      s.books = books.filter(Boolean);
      return s;
    });
  }

  /** Read the front matter of every locale variant of one chapter file. */
  function hydrateChapter(c, i, seriesId, bookId, locales) {
    var root = _config.content.root;
    c.id = c.id || String(c.file).replace(/\.md$/, '');
    c.i18n = c.i18n || {};
    c.order = c.order != null ? c.order : i;
    return Promise.all(locales.map(function (loc) {
      var url = join(root, loc, seriesId, bookId, c.file);
      return fetchText(url).then(function (raw) {
        var fm = window.MD.parse(raw);
        var words = fm.data.words || countWords(fm.body);
        c.i18n[loc] = {
          title: fm.data.title || c.id,
          subtitle: fm.data.subtitle || '',
          words: Number(words) || 0,
          minutes: Number(fm.data.minutes) || Math.max(1, Math.round(words / 220)),
          src: url
        };
        c.type = c.type || fm.data.type || 'chapter';
        c.part = c.part || fm.data.part || null;
        c.access = c.access || fm.data.access || 'inherit';
        c.number = c.number != null ? c.number : fm.data.chapter;
        if (fm.data.order != null) c.order = Number(fm.data.order);
        // seed the cache — we already paid for the bytes
        _chapterCache.set(loc + '|' + seriesId + '/' + bookId + '|' + c.id,
          { data: fm.data, body: fm.body, url: url, locale: loc });
        return loc;
      }).catch(function () { return null; });
    })).then(function (found) {
      c.locales = found.filter(Boolean);
      var primary = c.locales[0];
      if (primary) {
        c.words = c.i18n[primary].words;
        c.minutes = c.i18n[primary].minutes;
      }
      return c;
    });
  }

  /* ============================== strategy 3: autoindex =================== */
  /** Parse an HTML directory listing (Apache/nginx/python http.server). */
  function listDir(url) {
    return fetchText(url.replace(/\/?$/, '/')).then(function (html) {
      var out = [];
      var re = /href\s*=\s*["']([^"'?#]+)["']/gi, m;
      while ((m = re.exec(html))) {
        var href = m[1];
        if (/^(https?:)?\/\//i.test(href)) continue;
        if (href === '../' || href === '/' || href === './') continue;
        if (href.indexOf('..') === 0) continue;
        var name = href.replace(/\/+$/, '').split('/').pop();
        if (!name || name.charAt(0) === '.') continue;
        out.push({ name: decodeURIComponent(name), dir: /\/$/.test(href) });
      }
      // de-dupe
      var seen = {};
      return out.filter(function (e) {
        if (seen[e.name]) return false;
        seen[e.name] = 1;
        return true;
      });
    });
  }

  function listDirs(url) {
    return listDir(url).then(function (entries) {
      return entries.filter(function (e) { return e.dir || !/\.\w+$/.test(e.name); })
                    .map(function (e) { return e.name; });
    }).catch(function () { return []; });
  }

  function viaAutoindex() {
    var root = _config.content.root;
    var locales = enabledLocales().map(function (l) { return l.code; });
    var localeSet = {};
    locales.forEach(function (l) { localeSet[l] = 1; });

    return listDirs(root).then(function (dirs) {
      var seriesDirs = dirs.filter(function (d) {
        return !localeSet[d] && d !== 'schema' && d !== 'assets';
      });
      if (!seriesDirs.length) throw new Error('autoindex: no series directories');
      return Promise.all(seriesDirs.map(function (sid) {
        return listDirs(join(root, sid)).then(function (bookDirs) {
          return Promise.all(bookDirs.map(function (bid) {
            var primary = locales[0];
            return listDir(join(root, primary, sid, bid)).then(function (files) {
              var mds = files.filter(function (f) { return /\.md$/i.test(f.name); })
                             .map(function (f) { return { file: f.name }; })
                             .sort(function (a, b) { return a.file.localeCompare(b.file); });
              var book = { id: bid, series: sid, chapters: mds };
              return Promise.all(mds.map(function (c, i) {
                return hydrateChapter(c, i, sid, bid, locales);
              })).then(function () { return book; });
            }).catch(function () { return null; });
          })).then(function (books) {
            return { id: sid, books: books.filter(Boolean) };
          });
        });
      }));
    }).then(function (series) {
      series = series.filter(function (s) { return s.books.length; });
      if (!series.length) throw new Error('autoindex produced nothing');
      _strategy = 'autoindex';
      return normalise(series);
    });
  }

  /* -------------------------------------------------------------- discovery */
  function discover() {
    var mode = (_config.content && _config.content.discovery &&
                _config.content.discovery.mode) || 'manifest';
    var order;
    if (mode === 'probe') order = [viaProbe, viaManifest, viaAutoindex];
    else if (mode === 'autoindex') order = [viaAutoindex, viaProbe, viaManifest];
    else order = [viaManifest, viaProbe, viaAutoindex];

    return order.reduce(function (chain, strat) {
      return chain.catch(function (err) {
        if (err) console.warn('[content] strategy failed:', err.message);
        return strat();
      });
    }, Promise.reject(null));
  }

  /* ------------------------------------------------------------------ init */
  function init(opts) {
    if (_initPromise) return _initPromise;
    opts = opts || {};
    _initPromise = fetchJSON(opts.configUrl || DEFAULTS.configUrl)
      .catch(function (e) {
        console.warn('[content] config.json unreadable, using defaults:', e.message);
        return {};
      })
      .then(function (cfg) {
        _config = withDefaults(cfg);
        window.Content.config = _config;
        return discover();
      })
      .then(function (lib) {
        _library = lib;
        window.Content.library = lib;
        try {
          window.dispatchEvent(new CustomEvent('content:ready', { detail: lib }));
        } catch (e) {}
        return lib;
      });
    return _initPromise;
  }

  function withDefaults(cfg) {
    cfg = cfg || {};
    cfg.site = cfg.site || { name: 'Library' };
    cfg.i18n = cfg.i18n || {};
    cfg.i18n.defaultLocale = cfg.i18n.defaultLocale || 'en';
    cfg.i18n.locales = cfg.i18n.locales || [
      { code: 'en', name: 'English', nativeName: 'English', dir: 'ltr', enabled: true }
    ];
    cfg.i18n.fallbackChain = cfg.i18n.fallbackChain ||
      cfg.i18n.locales.map(function (l) { return l.code; });
    cfg.content = Object.assign({
      root: 'content', manifest: 'content/manifest.json',
      seriesFile: 'series.json', bookFile: 'book.json', quizFile: 'quiz.json',
      discovery: { mode: 'manifest' }
    }, cfg.content || {});
    cfg.reader = cfg.reader || {};
    cfg.monetization = cfg.monetization || { gates: {}, previewPolicy: {} };
    cfg.ads = cfg.ads || { enabled: false, zones: [] };
    cfg.affiliate = cfg.affiliate || { enabled: false };
    cfg.quiz = cfg.quiz || {};
    cfg.storage = cfg.storage || {};
    return cfg;
  }

  function enabledLocales() {
    var l = (_config && _config.i18n && _config.i18n.locales) || [];
    var on = l.filter(function (x) { return x.enabled !== false; });
    return on.length ? on : l;
  }

  /* -------------------------------------------------------------- accessors */
  function series(id) {
    if (!_library) return null;
    return _library.series.filter(function (s) {
      return s.id === id || s.slug === id || s.code === id;
    })[0] || null;
  }

  function book(ref) {
    if (!_library || !ref) return null;
    return _library.byId[ref] || resolveBook(ref);
  }

  function resolveBook(query) {
    if (!_library || query == null) return null;
    var q = String(query).toLowerCase();
    var list = _library.books;
    var exact = list.filter(function (b) {
      return b.ref.toLowerCase() === q || b.id.toLowerCase() === q;
    })[0];
    if (exact) return exact;
    return list.filter(function (b) {
      return b.slug.toLowerCase() === q ||
             String(b.code || '').toLowerCase() === q ||
             String(b.number) === q ||
             b.id.toLowerCase().indexOf(q) === 0;
    })[0] || null;
  }

  function chapter(bookRef, chapterId) {
    var b = book(bookRef);
    if (!b) return null;
    if (chapterId == null) return b.chapters[0] || null;
    var q = String(chapterId).toLowerCase();
    return b.chapters.filter(function (c) {
      return c.id.toLowerCase() === q ||
             String(c.file || '').toLowerCase() === q ||
             String(c.order) === q ||
             String(c.index) === q;
    })[0] || null;
  }

  function neighbours(bookRef, chapterId) {
    var b = book(bookRef);
    var c = chapter(bookRef, chapterId);
    if (!b || !c) return { prev: null, next: null };
    return {
      prev: b.chapters[c.index - 1] || null,
      next: b.chapters[c.index + 1] || null
    };
  }

  /* ---------------------------------------------------------- chapter fetch */
  function chapterUrl(b, c, locale) {
    var i18n = (c.i18n || {})[locale];
    if (i18n && i18n.src) return i18n.src;
    return join(_config.content.root, locale, b.series, b.id, c.file || (c.id + '.md'));
  }

  function localeFor(c, wanted) {
    var have = c.locales || Object.keys(c.i18n || {});
    if (!have.length) return wanted;
    if (have.indexOf(wanted) >= 0) return wanted;
    var chain = _config.i18n.fallbackChain || [];
    for (var i = 0; i < chain.length; i++) {
      if (have.indexOf(chain[i]) >= 0) return chain[i];
    }
    return have[0];
  }

  function loadChapter(bookRef, chapterId, locale, renderOpts) {
    var b = book(bookRef);
    if (!b) return Promise.reject(new Error('Unknown book: ' + bookRef));
    var c = chapter(bookRef, chapterId);
    if (!c) return Promise.reject(new Error('Unknown chapter: ' + chapterId));

    locale = localeFor(c, locale || _config.i18n.defaultLocale);
    var key = locale + '|' + b.ref + '|' + c.id;
    var cached = _chapterCache.get(key);

    var step = cached
      ? Promise.resolve(cached)
      : fetchText(chapterUrl(b, c, locale)).then(function (raw) {
          var fm = window.MD.parse(raw);
          var rec = { data: fm.data, body: fm.body, locale: locale,
                      url: chapterUrl(b, c, locale) };
          _chapterCache.set(key, rec);
          return rec;
        });

    return step.then(function (rec) {
      var dir = dirFor(locale);
      var rendered = window.MD.render(rec.body, Object.assign({
        headingBase: 2, headingIds: true, collectHeadings: true,
        paragraphMarks: true, allowHtml: true
      }, renderOpts || {}));
      return {
        book: b,
        chapter: c,
        locale: locale,
        dir: dir,
        data: rec.data,
        body: rec.body,
        html: rendered.html,
        headings: rendered.headings,
        paragraphs: rendered.paragraphs,
        words: rendered.words || rec.data.words || 0,
        minutes: rec.data.minutes ||
                 Math.max(1, Math.round((rendered.words || 0) / 220)),
        title: rec.data.title || (c.i18n[locale] || {}).title || c.id,
        subtitle: rec.data.subtitle || (c.i18n[locale] || {}).subtitle || '',
        url: rec.url
      };
    });
  }

  function dirFor(locale) {
    var l = (_config.i18n.locales || []).filter(function (x) {
      return x.code === locale;
    })[0];
    return (l && l.dir) || 'ltr';
  }

  function prefetch(bookRef, chapterIds, locale) {
    var b = book(bookRef);
    if (!b) return Promise.resolve([]);
    var ids = chapterIds && chapterIds.length
      ? chapterIds
      : b.chapters.slice(0, 3).map(function (c) { return c.id; });
    return Promise.all(ids.map(function (id) {
      return loadChapter(b.ref, id, locale).catch(function () { return null; });
    }));
  }

  /* ------------------------------------------------------------------- quiz */
  function loadQuiz(bookRef) {
    var b = book(bookRef);
    if (!b) return Promise.resolve(null);
    if (_quizCache.has(b.ref)) return Promise.resolve(_quizCache.get(b.ref));
    var file = b.quiz || _config.content.quizFile || 'quiz.json';
    var url = join(b.path, typeof file === 'string' ? file : 'quiz.json');
    return fetchJSON(url).then(function (q) {
      q.book = b.ref;
      _quizCache.set(b.ref, q);
      return q;
    }).catch(function () {
      _quizCache.set(b.ref, null);
      return null;
    });
  }

  /* ----------------------------------------------------------------- search */
  /** Metadata search — instant, no network. Full-text uses searchDeep(). */
  function search(term, locale) {
    if (!_library || !term) return [];
    var q = String(term).trim().toLowerCase();
    if (!q) return [];
    locale = locale || _config.i18n.defaultLocale;
    var hits = [];

    _library.series.forEach(function (s) {
      var si = pickI18n(s.i18n, locale);
      if (match(si.title) || match(si.subtitle) || match(si.description)) {
        hits.push({ kind: 'series', score: 60, series: s,
                    title: si.title, subtitle: si.subtitle || '' });
      }
      s.books.forEach(function (b) {
        var bi = pickI18n(b.i18n, locale);
        var kw = (bi.keywords || []).join(' ');
        if (match(bi.title) || match(bi.subtitle) || match(bi.description) || match(kw)) {
          hits.push({ kind: 'book', score: 80, book: b, series: s,
                      title: bi.title, subtitle: bi.subtitle || '' });
        }
        b.chapters.forEach(function (c) {
          var ci = pickI18n(c.i18n, locale);
          if (match(ci.title) || match(ci.subtitle)) {
            hits.push({ kind: 'chapter', score: 100, book: b, series: s, chapter: c,
                        title: ci.title, subtitle: ci.subtitle || '' });
          }
        });
      });
    });

    return hits.sort(function (a, b) { return b.score - a.score; });

    function match(v) {
      return v && String(v).toLowerCase().indexOf(q) >= 0;
    }
  }

  /** Full-text search across already-cached chapters (+ optionally fetch all). */
  function searchDeep(term, locale, opts) {
    opts = opts || {};
    var q = String(term || '').trim().toLowerCase();
    if (!q || !_library) return Promise.resolve([]);
    locale = locale || _config.i18n.defaultLocale;

    var targets = [];
    _library.books.forEach(function (b) {
      if (opts.book && b.ref !== opts.book) return;
      b.chapters.forEach(function (c) { targets.push([b, c]); });
    });

    var scan = opts.fetchAll
      ? Promise.all(targets.map(function (t) {
          return loadChapter(t[0].ref, t[1].id, locale).catch(function () { return null; });
        }))
      : Promise.resolve(targets.map(function (t) {
          var rec = _chapterCache.get(locale + '|' + t[0].ref + '|' + t[1].id);
          return rec ? { book: t[0], chapter: t[1], body: rec.body, data: rec.data } : null;
        }));

    return scan.then(function (loaded) {
      var out = [];
      loaded.filter(Boolean).forEach(function (doc) {
        var plain = window.MD.stripMarkdown(doc.body).toLowerCase();
        var at = plain.indexOf(q);
        if (at < 0) return;
        var raw = window.MD.stripMarkdown(doc.body);
        out.push({
          kind: 'text',
          book: doc.book, chapter: doc.chapter,
          title: doc.data.title || doc.chapter.id,
          excerpt: excerpt(raw, at, q.length),
          count: plain.split(q).length - 1
        });
      });
      return out.sort(function (a, b) { return b.count - a.count; });
    });
  }

  function excerpt(text, at, len) {
    var start = Math.max(0, at - 70), end = Math.min(text.length, at + len + 90);
    return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() +
           (end < text.length ? '…' : '');
  }

  function countWords(s) {
    return (String(s).replace(/[#>*_`\[\]()~-]/g, ' ')
      .match(/[\p{L}\p{N}]+/gu) || []).length;
  }

  /* ---------------------------------------------------------------- exports */
  window.Content = {
    // state (populated by init)
    config: null,
    library: null,
    get strategy() { return _strategy; },

    init: init,
    reload: function () {
      _initPromise = null; _library = null;
      _chapterCache.clear(); _quizCache.clear();
      return init();
    },

    // accessors
    series: series,
    book: book,
    resolveBook: resolveBook,
    chapter: chapter,
    neighbours: neighbours,
    bookRef: function (s, b) { return s + '/' + b; },
    enabledLocales: enabledLocales,
    dirFor: dirFor,
    pickI18n: pickI18n,

    // loading
    loadChapter: loadChapter,
    loadQuiz: loadQuiz,
    prefetch: prefetch,
    chapterUrl: chapterUrl,

    // search
    search: search,
    searchDeep: searchDeep,

    // introspection
    stats: function () { return _library ? _library.stats : null; },
    cacheSize: function () { return _chapterCache.size; },

    // low-level, exposed for tools/debug
    _fetchJSON: fetchJSON,
    _fetchText: fetchText,
    _listDir: listDir,
    join: join
  };
})();
