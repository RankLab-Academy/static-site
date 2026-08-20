/* =============================================================================
 * js/core/db.js — local-first persistence layer (IndexedDB)
 * -----------------------------------------------------------------------------
 * This module is the ONLY place in the app that talks to a storage engine.
 * Everything else calls the DB facade below. To move to a server database
 * later, implement the same facade against fetch() and swap the file — no
 * other module needs to change.
 *
 *   window.DB = {
 *     ready()                              -> Promise<IDBDatabase>
 *     get(store, key), put(store, value), del(store, key)
 *     all(store, {index, query, limit})    -> Promise<Array>
 *     count(store, {index, query})         -> Promise<number>
 *     clear(store), wipe()
 *
 *     // typed helpers
 *     settings.get/set/all
 *     progress.set/get/map/forBook/clear
 *     bookmarks.toggle/is/all/remove
 *     notes.set/get/forBook/all/remove
 *     highlights.add/forChapter/remove
 *     entitlements.grant/revoke/has/all/matching
 *     referrals.record/count/all/setSelfCode/getSelfCode
 *     quiz.saveAttempt/attempts/best/lastAt
 *     orders.create/update/get/all/pending
 *     ads.log/countSession/countToday/prune
 *     events.log/recent
 *
 *     exportAll() / importAll(dump)
 *   }
 *
 * Design notes
 *  - Every record carries `updatedAt` (epoch ms) so a future sync engine can
 *    do last-write-wins without schema changes.
 *  - Keys are composed with `\u0000`-free "a/b#c" strings so they stay
 *    human-readable in devtools.
 *  - All writes fire a `db:change` event on window with { store, key, op } so
 *    UI can react without polling.
 * ========================================================================== */
(function () {
  'use strict';

  var DB_NAME = 'w5d-library';
  var DB_VERSION = 2;

  /* ---------------------------------------------------------------- schema */
  // name -> { keyPath, autoIncrement, indexes: [[name, keyPath, opts]] }
  var SCHEMA = {
    settings:     { keyPath: 'key' },
    progress:     { keyPath: 'key',
                    indexes: [['book', 'book'], ['updatedAt', 'updatedAt']] },
    bookmarks:    { keyPath: 'key',
                    indexes: [['book', 'book'], ['createdAt', 'createdAt']] },
    notes:        { keyPath: 'key',
                    indexes: [['book', 'book'], ['updatedAt', 'updatedAt']] },
    highlights:   { keyPath: 'id', autoIncrement: true,
                    indexes: [['chapter', 'chapter'], ['book', 'book']] },
    entitlements: { keyPath: 'scope',
                    indexes: [['source', 'source'], ['createdAt', 'createdAt']] },
    referrals:    { keyPath: 'id',
                    indexes: [['code', 'code'], ['createdAt', 'createdAt']] },
    quizAttempts: { keyPath: 'id', autoIncrement: true,
                    indexes: [['book', 'book'], ['createdAt', 'createdAt']] },
    orders:       { keyPath: 'id',
                    indexes: [['status', 'status'], ['sku', 'sku'],
                              ['createdAt', 'createdAt']] },
    adEvents:     { keyPath: 'id', autoIncrement: true,
                    indexes: [['zone', 'zone'], ['campaign', 'campaign'],
                              ['day', 'day'], ['session', 'session'],
                              ['type', 'type']] },
    events:       { keyPath: 'id', autoIncrement: true,
                    indexes: [['type', 'type'], ['at', 'at']] }
  };

  var STORES = Object.keys(SCHEMA);

  /* ------------------------------------------------------------- utilities */
  var now = function () { return Date.now(); };
  var today = function (d) {
    d = d ? new Date(d) : new Date();
    return d.toISOString().slice(0, 10);
  };
  var uid = function (prefix) {
    return (prefix || 'id') + '_' +
      Date.now().toString(36) +
      Math.random().toString(36).slice(2, 8);
  };

  function emit(store, key, op) {
    try {
      window.dispatchEvent(new CustomEvent('db:change', {
        detail: { store: store, key: key, op: op }
      }));
    } catch (e) { /* noop */ }
  }

  /* Session id — one per tab-session, used for ad frequency capping. */
  var SESSION_KEY = 'w5d.session';
  var sessionId = (function () {
    try {
      var s = sessionStorage.getItem(SESSION_KEY);
      if (!s) { s = uid('s'); sessionStorage.setItem(SESSION_KEY, s); }
      return s;
    } catch (e) { return uid('s'); }
  })();

  /* ------------------------------------------------------------- open / mem */
  var supported = (function () {
    try { return typeof indexedDB !== 'undefined' && !!indexedDB; }
    catch (e) { return false; }
  })();

  var _db = null;
  var _opening = null;

  function upgrade(db, tx) {
    STORES.forEach(function (name) {
      var def = SCHEMA[name];
      var os;
      if (!db.objectStoreNames.contains(name)) {
        os = db.createObjectStore(name, {
          keyPath: def.keyPath,
          autoIncrement: !!def.autoIncrement
        });
      } else {
        os = tx.objectStore(name);
      }
      (def.indexes || []).forEach(function (ix) {
        if (!os.indexNames.contains(ix[0])) {
          os.createIndex(ix[0], ix[1], ix[2] || {});
        }
      });
    });
  }

  function open() {
    if (_db) return Promise.resolve(_db);
    if (_opening) return _opening;
    if (!supported) return Promise.reject(new Error('IndexedDB unavailable'));

    _opening = new Promise(function (resolve, reject) {
      var req;
      try { req = indexedDB.open(DB_NAME, DB_VERSION); }
      catch (e) { return reject(e); }

      req.onupgradeneeded = function (ev) {
        upgrade(req.result, req.transaction);
        // Migration from the v1 "w5d-academy" database, if present.
        if (ev.oldVersion < 2) { /* fresh stores handled above */ }
      };
      req.onsuccess = function () {
        _db = req.result;
        _db.onversionchange = function () { try { _db.close(); } catch (e) {} _db = null; };
        resolve(_db);
      };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { reject(new Error('IndexedDB blocked')); };
    }).catch(function (err) {
      _opening = null;
      throw err;
    });

    return _opening;
  }

  /* ---------------------------------------------- in-memory fallback engine */
  /* Used when IndexedDB is unavailable (private mode, file://, old browser).
     Keeps the app fully functional for the session. */
  var mem = {};
  var memSeq = 0;
  STORES.forEach(function (n) { mem[n] = new Map(); });

  var useMem = false;

  function memKeyFor(store, value) {
    var def = SCHEMA[store];
    if (def.autoIncrement) {
      if (value[def.keyPath] == null) value[def.keyPath] = ++memSeq;
      return value[def.keyPath];
    }
    return value[def.keyPath];
  }

  /* ------------------------------------------------------------ primitives */
  function tx(store, mode) {
    return open().then(function (db) {
      var t = db.transaction(store, mode);
      return { t: t, os: t.objectStore(store) };
    });
  }

  function wrap(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function get(store, key) {
    if (useMem) return Promise.resolve(mem[store].get(key) || undefined);
    return tx(store, 'readonly')
      .then(function (c) { return wrap(c.os.get(key)); })
      .catch(function () { useMem = true; return mem[store].get(key); });
  }

  function put(store, value) {
    value = value || {};
    if (value.updatedAt == null) value.updatedAt = now();
    if (useMem) {
      var k = memKeyFor(store, value);
      mem[store].set(k, value);
      emit(store, k, 'put');
      return Promise.resolve(k);
    }
    return tx(store, 'readwrite')
      .then(function (c) { return wrap(c.os.put(value)); })
      .then(function (k) { emit(store, k, 'put'); return k; })
      .catch(function () {
        useMem = true;
        var k2 = memKeyFor(store, value);
        mem[store].set(k2, value);
        emit(store, k2, 'put');
        return k2;
      });
  }

  function del(store, key) {
    if (useMem) { mem[store].delete(key); emit(store, key, 'del'); return Promise.resolve(); }
    return tx(store, 'readwrite')
      .then(function (c) { return wrap(c.os.delete(key)); })
      .then(function () { emit(store, key, 'del'); })
      .catch(function () { useMem = true; mem[store].delete(key); emit(store, key, 'del'); });
  }

  function all(store, opts) {
    opts = opts || {};
    if (useMem) {
      var arr = Array.from(mem[store].values());
      if (opts.index && opts.query != null) {
        var kp = indexKeyPath(store, opts.index);
        arr = arr.filter(function (r) { return r[kp] === opts.query; });
      }
      if (opts.limit) arr = arr.slice(0, opts.limit);
      return Promise.resolve(arr);
    }
    return tx(store, 'readonly').then(function (c) {
      var src = opts.index ? c.os.index(opts.index) : c.os;
      var q = opts.query != null ? IDBKeyRange.only(opts.query) : (opts.range || null);
      if (src.getAll) return wrap(src.getAll(q, opts.limit || undefined));
      // cursor fallback
      return new Promise(function (resolve, reject) {
        var out = [], cur = src.openCursor(q);
        cur.onsuccess = function () {
          var k = cur.result;
          if (!k || (opts.limit && out.length >= opts.limit)) return resolve(out);
          out.push(k.value); k.continue();
        };
        cur.onerror = function () { reject(cur.error); };
      });
    }).catch(function () {
      useMem = true;
      return all(store, opts);
    });
  }

  function indexKeyPath(store, index) {
    var def = SCHEMA[store];
    var found = (def.indexes || []).filter(function (i) { return i[0] === index; })[0];
    return found ? found[1] : index;
  }

  function count(store, opts) {
    opts = opts || {};
    return all(store, opts).then(function (a) { return a.length; });
  }

  function clear(store) {
    if (useMem) { mem[store].clear(); emit(store, null, 'clear'); return Promise.resolve(); }
    return tx(store, 'readwrite')
      .then(function (c) { return wrap(c.os.clear()); })
      .then(function () { emit(store, null, 'clear'); })
      .catch(function () { useMem = true; mem[store].clear(); });
  }

  function wipe() {
    return Promise.all(STORES.map(clear));
  }

  /* =========================================================================
   * Typed helpers
   * ====================================================================== */

  /* keys: book = "series/book", chapter key = "series/book#chapterId" */
  function chKey(book, chapter) { return book + '#' + chapter; }

  /* ------------------------------------------------------------- settings */
  var settings = {
    get: function (key, fallback) {
      return get('settings', key).then(function (r) {
        return r && 'value' in r ? r.value : fallback;
      });
    },
    set: function (key, value) {
      return put('settings', { key: key, value: value });
    },
    all: function () {
      return all('settings').then(function (rows) {
        var o = {};
        rows.forEach(function (r) { o[r.key] = r.value; });
        return o;
      });
    },
    remove: function (key) { return del('settings', key); }
  };

  /* ------------------------------------------------------------- progress */
  var progress = {
    /** ratio 0..1, scroll offset in px, optional locale */
    set: function (book, chapter, ratio, extra) {
      var rec = Object.assign({
        key: chKey(book, chapter),
        book: book,
        chapter: chapter,
        ratio: Math.max(0, Math.min(1, Number(ratio) || 0)),
        done: (Number(ratio) || 0) >= 0.92,
        updatedAt: now()
      }, extra || {});
      return put('progress', rec);
    },
    get: function (book, chapter) { return get('progress', chKey(book, chapter)); },
    forBook: function (book) { return all('progress', { index: 'book', query: book }); },
    map: function () {
      return all('progress').then(function (rows) {
        var m = {};
        rows.forEach(function (r) { m[r.key] = r; });
        return m;
      });
    },
    latest: function () {
      return all('progress').then(function (rows) {
        return rows.sort(function (a, b) {
          return (b.updatedAt || 0) - (a.updatedAt || 0);
        })[0] || null;
      });
    },
    clear: function () { return clear('progress'); }
  };

  /* ------------------------------------------------------------ bookmarks */
  var bookmarks = {
    toggle: function (book, chapter, meta) {
      var key = chKey(book, chapter);
      return get('bookmarks', key).then(function (existing) {
        if (existing) return del('bookmarks', key).then(function () { return false; });
        return put('bookmarks', Object.assign({
          key: key, book: book, chapter: chapter, createdAt: now()
        }, meta || {})).then(function () { return true; });
      });
    },
    is: function (book, chapter) {
      return get('bookmarks', chKey(book, chapter)).then(Boolean);
    },
    all: function () {
      return all('bookmarks').then(function (r) {
        return r.sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      });
    },
    forBook: function (book) { return all('bookmarks', { index: 'book', query: book }); },
    remove: function (book, chapter) { return del('bookmarks', chKey(book, chapter)); },
    clear: function () { return clear('bookmarks'); }
  };

  /* ---------------------------------------------------------------- notes */
  var notes = {
    set: function (book, chapter, text, meta) {
      var key = chKey(book, chapter);
      if (!text || !String(text).trim()) return del('notes', key);
      return put('notes', Object.assign({
        key: key, book: book, chapter: chapter,
        text: String(text), updatedAt: now()
      }, meta || {}));
    },
    get: function (book, chapter) {
      return get('notes', chKey(book, chapter)).then(function (r) {
        return r ? r.text : '';
      });
    },
    record: function (book, chapter) { return get('notes', chKey(book, chapter)); },
    forBook: function (book) { return all('notes', { index: 'book', query: book }); },
    all: function () {
      return all('notes').then(function (r) {
        return r.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      });
    },
    remove: function (book, chapter) { return del('notes', chKey(book, chapter)); },
    clear: function () { return clear('notes'); }
  };

  /* ----------------------------------------------------------- highlights */
  var highlights = {
    add: function (book, chapter, rec) {
      return put('highlights', Object.assign({
        book: book, chapter: chKey(book, chapter),
        createdAt: now()
      }, rec || {}));
    },
    forChapter: function (book, chapter) {
      return all('highlights', { index: 'chapter', query: chKey(book, chapter) });
    },
    forBook: function (book) { return all('highlights', { index: 'book', query: book }); },
    all: function () { return all('highlights'); },
    remove: function (id) { return del('highlights', id); },
    clear: function () { return clear('highlights'); }
  };

  /* --------------------------------------------------------- entitlements */
  /* A "scope" is one of:
   *    book:<series>/<bookId>
   *    series:<seriesId>
   *    library:*
   *    bundle:<bundleId>
   */
  var entitlements = {
    grant: function (scope, source, meta) {
      return put('entitlements', Object.assign({
        scope: scope,
        source: source || 'manual',   // free | affiliate | quiz | purchase | bundle | manual | promo
        createdAt: now()
      }, meta || {}));
    },
    revoke: function (scope) { return del('entitlements', scope); },
    has: function (scope) { return get('entitlements', scope).then(Boolean); },
    all: function () { return all('entitlements'); },
    /** returns true when any granted scope covers the requested one */
    covers: function (bookRef, seriesId) {
      return all('entitlements').then(function (rows) {
        for (var i = 0; i < rows.length; i++) {
          var s = rows[i].scope;
          if (s === 'library:*') return rows[i];
          if (seriesId && s === 'series:' + seriesId) return rows[i];
          if (bookRef && s === 'book:' + bookRef) return rows[i];
        }
        return null;
      });
    },
    clear: function () { return clear('entitlements'); }
  };

  /* -------------------------------------------------------------- referrals */
  var referrals = {
    /** Record an inbound referral (someone arrived with ?ref=CODE). */
    record: function (code, meta) {
      var id = 'r_' + code + '_' + (meta && meta.visitor ? meta.visitor : uid('v'));
      return get('referrals', id).then(function (existing) {
        if (existing) return existing;
        var rec = Object.assign({
          id: id, code: String(code), createdAt: now(),
          confirmed: true, self: false
        }, meta || {});
        return put('referrals', rec).then(function () { return rec; });
      });
    },
    /** Credited referrals for my own code. */
    count: function (myCode) {
      if (!myCode) return Promise.resolve(0);
      return all('referrals', { index: 'code', query: String(myCode) })
        .then(function (rows) {
          return rows.filter(function (r) { return r.confirmed && !r.self; }).length;
        });
    },
    all: function () { return all('referrals'); },
    setSelfCode: function (code) { return settings.set('affiliate.code', code); },
    getSelfCode: function () { return settings.get('affiliate.code', null); },
    clear: function () { return clear('referrals'); }
  };

  /* ------------------------------------------------------------------ quiz */
  var quiz = {
    saveAttempt: function (rec) {
      return put('quizAttempts', Object.assign({
        createdAt: now()
      }, rec || {}));
    },
    attempts: function (book) {
      return all('quizAttempts', { index: 'book', query: book })
        .then(function (rows) {
          return rows.sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
        });
    },
    best: function (book) {
      return quiz.attempts(book).then(function (rows) {
        return rows.reduce(function (best, r) {
          return (!best || (r.score || 0) > (best.score || 0)) ? r : best;
        }, null);
      });
    },
    lastAt: function (book) {
      return quiz.attempts(book).then(function (rows) {
        return rows.length ? rows[0].createdAt : 0;
      });
    },
    all: function () { return all('quizAttempts'); },
    clear: function () { return clear('quizAttempts'); }
  };

  /* ---------------------------------------------------------------- orders */
  var orders = {
    create: function (rec) {
      var o = Object.assign({
        id: uid('ord'),
        status: 'created',   // created | pending | paid | expired | cancelled | failed
        createdAt: now()
      }, rec || {});
      return put('orders', o).then(function () { return o; });
    },
    update: function (id, patch) {
      return get('orders', id).then(function (o) {
        if (!o) return null;
        var next = Object.assign({}, o, patch || {}, { updatedAt: now() });
        return put('orders', next).then(function () { return next; });
      });
    },
    get: function (id) { return get('orders', id); },
    all: function () {
      return all('orders').then(function (r) {
        return r.sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      });
    },
    pending: function () {
      return all('orders').then(function (rows) {
        return rows.filter(function (o) {
          return o.status === 'created' || o.status === 'pending';
        });
      });
    },
    paid: function () {
      return all('orders', { index: 'status', query: 'paid' });
    },
    clear: function () { return clear('orders'); }
  };

  /* ------------------------------------------------------------------- ads */
  var ads = {
    session: sessionId,
    /** type: request | render | view | click | close */
    log: function (type, zone, campaign, meta) {
      return put('adEvents', Object.assign({
        type: type, zone: zone || '', campaign: campaign || '',
        session: sessionId, day: today(), at: now()
      }, meta || {}));
    },
    countSession: function (zone, type) {
      return all('adEvents', { index: 'session', query: sessionId })
        .then(function (rows) {
          return rows.filter(function (r) {
            return (!zone || r.zone === zone) && (!type || r.type === type);
          }).length;
        });
    },
    countToday: function (campaign, type) {
      return all('adEvents', { index: 'day', query: today() })
        .then(function (rows) {
          return rows.filter(function (r) {
            return (!campaign || r.campaign === campaign) && (!type || r.type === type);
          }).length;
        });
    },
    stats: function () {
      return all('adEvents').then(function (rows) {
        var s = { total: rows.length, byType: {}, byZone: {}, byCampaign: {} };
        rows.forEach(function (r) {
          s.byType[r.type] = (s.byType[r.type] || 0) + 1;
          if (r.zone) s.byZone[r.zone] = (s.byZone[r.zone] || 0) + 1;
          if (r.campaign) s.byCampaign[r.campaign] = (s.byCampaign[r.campaign] || 0) + 1;
        });
        return s;
      });
    },
    /** Drop events older than `days` so the store never grows unbounded. */
    prune: function (days) {
      var cutoff = now() - (days || 30) * 864e5;
      return all('adEvents').then(function (rows) {
        var stale = rows.filter(function (r) { return (r.at || 0) < cutoff; });
        return Promise.all(stale.map(function (r) { return del('adEvents', r.id); }));
      });
    },
    clear: function () { return clear('adEvents'); }
  };

  /* ---------------------------------------------------------------- events */
  var events = {
    log: function (type, payload) {
      return put('events', { type: type, payload: payload || null, at: now() });
    },
    recent: function (limit) {
      return all('events').then(function (rows) {
        return rows.sort(function (a, b) { return (b.at || 0) - (a.at || 0); })
                   .slice(0, limit || 50);
      });
    },
    clear: function () { return clear('events'); }
  };

  /* ------------------------------------------------------- export / import */
  function exportAll() {
    return Promise.all(STORES.map(function (s) {
      return all(s).then(function (rows) { return [s, rows]; });
    })).then(function (pairs) {
      var data = {};
      pairs.forEach(function (p) { data[p[0]] = p[1]; });
      return {
        format: 'w5d-library-export',
        version: DB_VERSION,
        exportedAt: new Date().toISOString(),
        data: data
      };
    });
  }

  function importAll(dump, opts) {
    opts = opts || {};
    if (!dump || !dump.data) return Promise.reject(new Error('Invalid export file'));
    var chain = opts.replace ? wipe() : Promise.resolve();
    return chain.then(function () {
      var jobs = [];
      STORES.forEach(function (s) {
        (dump.data[s] || []).forEach(function (row) {
          if (SCHEMA[s].autoIncrement) delete row[SCHEMA[s].keyPath];
          jobs.push(put(s, row));
        });
      });
      return Promise.all(jobs);
    }).then(function () {
      emit(null, null, 'import');
      return true;
    });
  }

  /* ------------------------------------------------------------------ ready */
  function ready() {
    return open().catch(function () {
      useMem = true;
      console.warn('[db] IndexedDB unavailable — using in-memory store for this session.');
      return null;
    });
  }

  /* ------------------------------------------------------------------ facade */
  window.DB = {
    name: DB_NAME,
    version: DB_VERSION,
    stores: STORES,
    session: sessionId,
    get isMemory() { return useMem; },

    ready: ready,
    open: open,

    // primitives
    get: get, put: put, del: del, all: all, count: count,
    clear: clear, wipe: wipe,

    // helpers
    settings: settings,
    progress: progress,
    bookmarks: bookmarks,
    notes: notes,
    highlights: highlights,
    entitlements: entitlements,
    referrals: referrals,
    quiz: quiz,
    orders: orders,
    ads: ads,
    events: events,

    exportAll: exportAll,
    importAll: importAll,

    // small utils shared by features
    uid: uid,
    today: today,
    chapterKey: chKey
  };
})();
