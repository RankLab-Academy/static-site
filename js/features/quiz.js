/* =============================================================================
 *  quiz.js — the assessment engine behind the `quiz` gate
 * -----------------------------------------------------------------------------
 *  A book whose gate is `quiz` opens when the reader scores at or above a
 *  threshold on *another* book's assessment (`dependsOn`). This module owns
 *  everything between "reader clicks Take the assessment" and "Access.evaluate()
 *  now returns allowed:true".
 *
 *  Responsibilities
 *    load()        read + normalise quiz.json for the active locale
 *    status()      may I sit this assessment right now? (attempts, cooldown)
 *    start()       mint an attempt: shuffle, start the clock, hand back a session
 *    session.*     answer / navigate / submit, entirely in memory until submit
 *    submit()      score, persist the attempt, grant the entitlement on a pass
 *    open()        the whole UX as a modal — intro → questions → results
 *    certificate() a printable SVG for a passing score
 *
 *  Design notes
 *  ------------
 *  * The correct answers never leave this module before submit. They are read
 *    from the loaded quiz object at scoring time, not copied into the session,
 *    so a curious reader poking at `session` in the console finds only their
 *    own answers. This is deterrence, not security — everything is client-side
 *    and a determined reader can always read quiz.json. That is a deliberate
 *    trade-off: the assessment is a *pace-setter*, not an exam. When quizzes
 *    must be authoritative, move scoring behind `config.quiz.verify.endpoint`
 *    and this module's public surface does not change.
 *
 *  * Attempts are append-only in IndexedDB, so `best` can never regress and a
 *    pass, once earned, survives a later failure.
 *
 *  * Cooldown is measured from the *last* attempt, not the first, so a reader
 *    who burns two attempts back-to-back waits before the third.
 *
 *  Depends on: DB, Content, I18n, UI, Access   (Router optional)
 * ========================================================================== */
(function () {
  'use strict';

  var ATTEMPT_PREFIX = 'qa';

  /* ------------------------------------------------------------------ utils */
  function cfg() { return (window.Content && Content.config) || {}; }
  function qcfg() { return cfg().quiz || {}; }
  function t(k, v) { return window.I18n ? I18n.t(k, v) : k; }
  function locale() { return window.I18n ? I18n.locale : 'en'; }
  function esc(s) { return window.UI ? UI.esc(s) : String(s == null ? '' : s); }
  function now() { return Date.now(); }
  /** Ticking countdown from ms — fixed width so the layout never jitters. */
  function clock(ms) {
    if (window.I18n && I18n.clock) return I18n.clock(ms);
    var s = Math.max(0, Math.round(ms / 1000));
    var m = Math.floor(s / 60);
    return m + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }

  /** Fisher–Yates on a copy. Seedless: a reshuffle every attempt is the point. */
  function shuffled(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  function pick(obj, loc) {
    if (window.Content && Content.pickI18n) return Content.pickI18n(obj, loc);
    if (!obj) return {};
    var src = obj.i18n || obj;
    return src[loc] || src.en || src[Object.keys(src)[0]] || {};
  }

  function asArray(v) {
    if (v == null) return [];
    return Array.isArray(v) ? v.slice() : [v];
  }
  function sameSet(a, b) {
    if (a.length !== b.length) return false;
    var sa = a.slice().sort(), sb = b.slice().sort();
    for (var i = 0; i < sa.length; i++) if (String(sa[i]) !== String(sb[i])) return false;
    return true;
  }

  /* --------------------------------------------------------------- loading  */
  var _cache = new Map();   // bookRef|locale -> normalised quiz

  /**
   * Normalise quiz.json into a locale-resolved shape the UI can render without
   * touching i18n again:
   *
   *   { id, book, bookTitle, title, intro, passMark, attemptsAllowed,
   *     cooldownHours, timeLimitMinutes, certificate, showExplanations,
   *     questions: [ { id, type, prompt, options[], explanation, points,
   *                    answer (kept private-ish), hint } ],
   *     totalPoints }
   */
  function load(bookRef, loc) {
    loc = loc || locale();
    var key = bookRef + '|' + loc;
    if (_cache.has(key)) return Promise.resolve(_cache.get(key));
    if (!window.Content) return Promise.resolve(null);

    return Content.loadQuiz(bookRef).then(function (raw) {
      if (!raw || !raw.questions || !raw.questions.length) {
        _cache.set(key, null);
        return null;
      }
      var g = qcfg();
      var head = pick(raw, loc);
      var b = Content.book(bookRef);
      var bTitle = b ? (Content.pickI18n(b, loc).title || b.id) : bookRef;

      var questions = raw.questions.map(function (q, i) {
        var qi = pick(q, loc);
        var type = q.type || 'single';
        var options = (qi.options || q.options || []).map(function (o, oi) {
          return { i: oi, text: typeof o === 'string' ? o : (o.text || '') };
        });
        return {
          id: q.id || ('q' + (i + 1)),
          type: type,
          prompt: qi.prompt || q.prompt || '',
          options: options,
          explanation: qi.explanation || q.explanation || '',
          hint: qi.hint || q.hint || '',
          points: q.points == null ? 1 : Number(q.points) || 0,
          answer: q.answer
        };
      });

      var quiz = {
        id: raw.id || ('quiz-' + bookRef),
        book: bookRef,
        bookTitle: bTitle,
        title: head.title || t('quiz.title'),
        intro: head.intro || '',
        passMark: raw.passMark == null ? (g.passMarkDefault || 70) : raw.passMark,
        attemptsAllowed: raw.attemptsAllowed == null ? (g.attemptsAllowed || 0) : raw.attemptsAllowed,
        cooldownHours: raw.cooldownHours == null ? (g.cooldownHours || 0) : raw.cooldownHours,
        timeLimitMinutes: raw.timeLimitMinutes || 0,
        questionsPerAttempt: raw.questionsPerAttempt || g.questionsPerAttempt || questions.length,
        shuffleQuestions: raw.shuffleQuestions != null ? raw.shuffleQuestions : g.shuffleQuestions !== false,
        shuffleOptions: raw.shuffleOptions != null ? raw.shuffleOptions : g.shuffleOptions !== false,
        showExplanations: raw.showExplanations || g.showExplanations || 'after-submit',
        certificate: raw.certificate != null ? raw.certificate : g.certificate !== false,
        questions: questions,
        totalPoints: questions.reduce(function (s, q) { return s + q.points; }, 0)
      };
      _cache.set(key, quiz);
      return quiz;
    });
  }

  function invalidate() { _cache.clear(); }

  /* ---------------------------------------------------------------- status  */
  /**
   * @returns {Promise<{
   *   available, quiz, attempts, attemptsUsed, attemptsAllowed, attemptsLeft,
   *   best, bestScore, passed, passMark, lastAt, cooldownUntil, cooldownMs,
   *   canStart, blocked ('none'|'attempts'|'cooldown'|'missing'), reasonText }>}
   */
  function status(bookRef, loc) {
    return load(bookRef, loc).then(function (quiz) {
      if (!quiz) {
        return {
          available: false, quiz: null, attempts: [], attemptsUsed: 0,
          attemptsAllowed: 0, attemptsLeft: 0, best: null, bestScore: 0,
          passed: false, passMark: 0, lastAt: 0, cooldownUntil: 0, cooldownMs: 0,
          canStart: false, blocked: 'missing', reasonText: t('quiz.none')
        };
      }
      if (!window.DB) {
        return {
          available: true, quiz: quiz, attempts: [], attemptsUsed: 0,
          attemptsAllowed: quiz.attemptsAllowed,
          attemptsLeft: quiz.attemptsAllowed || Infinity,
          best: null, bestScore: 0, passed: false, passMark: quiz.passMark,
          lastAt: 0, cooldownUntil: 0, cooldownMs: 0,
          canStart: true, blocked: 'none', reasonText: ''
        };
      }
      return DB.quiz.attempts(bookRef).then(function (attempts) {
        var used = attempts.length;
        var allowed = quiz.attemptsAllowed || 0;   // 0 == unlimited
        var left = allowed ? Math.max(0, allowed - used) : Infinity;
        var best = attempts.reduce(function (b, a) {
          return (!b || (a.score || 0) > (b.score || 0)) ? a : b;
        }, null);
        var bestScore = best ? (best.score || 0) : 0;
        var passed = bestScore >= quiz.passMark;
        var lastAt = attempts.length ? attempts[0].createdAt : 0;
        var cdMs = (quiz.cooldownHours || 0) * 3600e3;
        var cooldownUntil = (!passed && lastAt && cdMs) ? lastAt + cdMs : 0;
        var remaining = Math.max(0, cooldownUntil - now());

        var blocked = 'none', reasonText = '';
        if (passed) {
          blocked = 'none';                          // a pass never re-locks
        } else if (left <= 0) {
          blocked = 'attempts'; reasonText = t('quiz.noAttempts');
        } else if (remaining > 0) {
          blocked = 'cooldown';
          /* duration() speaks in minutes and reads as prose — right for a
             "come back in 4 hours" message, wrong for a ticking clock. */
          reasonText = t('quiz.cooldown', {
            n: window.I18n ? I18n.duration(Math.ceil(remaining / 60000))
                           : Math.ceil(remaining / 60000) + 'm'
          });
        }

        return {
          available: true, quiz: quiz, attempts: attempts, attemptsUsed: used,
          attemptsAllowed: allowed, attemptsLeft: left,
          best: best, bestScore: bestScore, passed: passed,
          passMark: quiz.passMark, lastAt: lastAt,
          cooldownUntil: cooldownUntil, cooldownMs: remaining,
          canStart: blocked === 'none', blocked: blocked, reasonText: reasonText
        };
      });
    });
  }

  /* --------------------------------------------------------------- session  */
  /**
   * An in-memory attempt. Nothing is written to the DB until submit() so an
   * abandoned attempt costs the reader nothing — abandoning is not failing.
   */
  function start(bookRef, opts) {
    opts = opts || {};
    return status(bookRef, opts.locale).then(function (st) {
      if (!st.available) throw new Error('quiz-missing');
      if (!st.canStart && !opts.force) throw new Error('quiz-blocked:' + st.blocked);

      var quiz = st.quiz;
      var pool = quiz.shuffleQuestions ? shuffled(quiz.questions) : quiz.questions.slice();
      if (quiz.questionsPerAttempt && quiz.questionsPerAttempt < pool.length) {
        pool = pool.slice(0, quiz.questionsPerAttempt);
      }

      var items = pool.map(function (q) {
        var opts2 = quiz.shuffleOptions ? shuffled(q.options) : q.options.slice();
        return {
          id: q.id,
          type: q.type,
          prompt: q.prompt,
          hint: q.hint,
          points: q.points,
          /* `options[k].i` is the ORIGINAL index — the answer key is compared
             against those, so shuffling never changes what is correct. */
          options: opts2,
          answer: null            // number | number[] | string, display-space
        };
      });

      var session = {
        id: (window.DB ? DB.uid(ATTEMPT_PREFIX) : ATTEMPT_PREFIX + '_' + now()),
        book: bookRef,
        quiz: quiz,
        locale: opts.locale || locale(),
        items: items,
        index: 0,
        startedAt: now(),
        deadline: quiz.timeLimitMinutes ? now() + quiz.timeLimitMinutes * 60e3 : 0,
        submitted: false,
        result: null,

        /* -- navigation ---------------------------------------------------- */
        current: function () { return items[session.index]; },
        go: function (i) {
          session.index = Math.max(0, Math.min(items.length - 1, i));
          return session.current();
        },
        next: function () { return session.go(session.index + 1); },
        prev: function () { return session.go(session.index - 1); },

        /* -- answering ----------------------------------------------------- */
        /** For `multi`, calling with the same value toggles it off. */
        answer: function (qid, displayIndex) {
          var it = items.filter(function (x) { return x.id === qid; })[0];
          if (!it || session.submitted) return null;
          if (it.type === 'multi') {
            var cur = asArray(it.answer);
            var at = cur.indexOf(displayIndex);
            if (at >= 0) cur.splice(at, 1); else cur.push(displayIndex);
            it.answer = cur;
          } else {
            it.answer = displayIndex;
          }
          return it.answer;
        },
        answered: function () {
          return items.filter(function (x) {
            return x.answer !== null && !(Array.isArray(x.answer) && !x.answer.length);
          }).length;
        },
        unanswered: function () { return items.length - session.answered(); },
        timeLeft: function () {
          return session.deadline ? Math.max(0, session.deadline - now()) : Infinity;
        },
        expired: function () { return session.deadline > 0 && now() >= session.deadline; },

        /* -- scoring ------------------------------------------------------- */
        submit: function () { return submit(session); }
      };
      return session;
    });
  }

  /**
   * Score against the loaded quiz (not the session), persist the attempt, and
   * grant the entitlement when the mark is reached.
   */
  function submit(session) {
    if (session.submitted && session.result) return Promise.resolve(session.result);
    session.submitted = true;

    var quiz = session.quiz;
    var keyById = {};
    quiz.questions.forEach(function (q) { keyById[q.id] = q; });

    var earned = 0, possible = 0;
    var review = session.items.map(function (it) {
      var src = keyById[it.id] || {};
      /* map display answer(s) back to original option indices */
      var given = asArray(it.answer).map(function (d) {
        var o = it.options[d];
        return o ? o.i : d;
      });
      var expect = asArray(src.answer);
      var correct = expect.length > 0 && sameSet(given, expect);

      possible += it.points;
      if (correct) earned += it.points;

      return {
        id: it.id,
        type: it.type,
        prompt: it.prompt,
        options: it.options,
        given: given,
        givenDisplay: asArray(it.answer),
        expected: expect,
        correct: correct,
        skipped: given.length === 0,
        points: it.points,
        explanation: src.explanation || ''
      };
    });

    var score = possible ? Math.round((earned / possible) * 100) : 0;
    var passed = score >= quiz.passMark;

    var record = {
      id: session.id,
      book: session.book,
      quizId: quiz.id,
      locale: session.locale,
      score: score,
      earned: earned,
      possible: possible,
      passMark: quiz.passMark,
      passed: passed,
      correctCount: review.filter(function (r) { return r.correct; }).length,
      total: review.length,
      durationMs: now() - session.startedAt,
      timedOut: session.expired(),
      createdAt: now(),
      answers: review.map(function (r) {
        return { id: r.id, given: r.given, correct: r.correct };
      })
    };

    var result = Object.assign({}, record, { review: review, quiz: quiz });
    session.result = result;

    if (!window.DB) return Promise.resolve(result);

    return DB.quiz.saveAttempt(record).then(function () {
      /* Grant the entitlement on the DEPENDENT book(s): passing book N's
         assessment is what opens book N+1. Access.evaluate() also re-checks
         this lazily, but granting here makes the unlock immediate and
         durable — a later failed attempt cannot take it back. */
      if (!passed || !window.Content) return null;
      var deps = dependents(session.book);
      return Promise.all(deps.map(function (d) {
        return window.Access
          ? Access.grant(d, 'quiz', { score: score, from: session.book })
          : DB.entitlements.grant('book:' + d.ref, 'quiz', { score: score });
      })).then(function () {
        result.unlocked = deps.map(function (d) {
          return { ref: d.ref, title: Content.pickI18n(d, session.locale).title || d.id };
        });
        if (window.Access) Access.invalidate();
        return null;
      });
    }).then(function () {
      DB.events && DB.events.log && DB.events.log('quiz:submit', {
        book: session.book, score: score, passed: passed
      });
      return result;
    });
  }

  /**
   * Books whose `quiz` gate depends on this book's assessment.
   * `dependsOn` may be written as a full ref ("meta-x/book-04") or, for
   * brevity inside a series, as a bare book id ("book-04").
   */
  function dependents(bookRef) {
    var lib = window.Content && Content.library;
    if (!lib) return [];
    return lib.books.filter(function (b) {
      var a = b.access || {};
      if (typeof a === 'string') a = { gate: a };
      if (a.gate !== 'quiz' || !a.dependsOn) return false;
      var dep = a.dependsOn.indexOf('/') >= 0 ? a.dependsOn : b.series + '/' + a.dependsOn;
      return dep === bookRef;
    });
  }

  /* ------------------------------------------------------------------- UX   */
  /**
   * The full assessment experience in one modal. Three screens share one shell
   * so the reader never loses context: intro → question runner → results.
   */
  function open(bookRef, opts) {
    opts = opts || {};
    if (!window.UI) return Promise.reject(new Error('ui-missing'));

    return status(bookRef, opts.locale).then(function (st) {
      if (!st.available) { UI.toast(t('quiz.none'), { type: 'info' }); return null; }

      var host = UI.el('div', { class: 'quiz' });
      var modal = UI.modal({
        title: st.quiz.title,
        eyebrow: t('quiz.for', { book: st.quiz.bookTitle }),
        size: 'lg',
        body: host,
        onClose: function () { stopTimer(); if (opts.onClose) opts.onClose(lastResult); }
      });

      var lastResult = null;
      var timerHandle = 0;
      function stopTimer() { if (timerHandle) { clearInterval(timerHandle); timerHandle = 0; } }

      /* ---------------------------------------------------------- screen 1 */
      function screenIntro(s) {
        stopTimer();
        host.innerHTML =
          '<div class="quiz__intro">' +
            (s.quiz.intro ? '<p class="quiz__lede">' + esc(s.quiz.intro) + '</p>' : '') +
            '<ul class="quiz__facts">' +
              fact('lucide:list-checks', String(s.quiz.questions.length), t('quiz.questionsLabel')) +
              fact('lucide:target', s.quiz.passMark + '%', t('quiz.passMarkLabel')) +
              (s.quiz.timeLimitMinutes
                ? fact('lucide:timer', s.quiz.timeLimitMinutes + '′', t('quiz.timeLimitLabel'))
                : '') +
              (s.attemptsAllowed
                ? fact('lucide:rotate-ccw', String(s.attemptsLeft), t('quiz.attemptsLabel'))
                : '') +
            '</ul>' +
            (s.best
              ? '<p class="quiz__best' + (s.passed ? ' is-pass' : '') + '">' +
                  '<iconify-icon icon="' + (s.passed ? 'lucide:badge-check' : 'lucide:history') + '"></iconify-icon> ' +
                  esc(t('gate.quiz.best', { n: s.bestScore })) +
                '</p>'
              : '') +
            (s.reasonText
              ? '<p class="quiz__blocked"><iconify-icon icon="lucide:clock"></iconify-icon> ' +
                esc(s.reasonText) + '</p>'
              : '') +
            '<div class="quiz__actions">' +
              '<button class="ui-btn ui-btn--primary" data-act="start"' +
                (s.canStart ? '' : ' disabled') + ' data-autofocus>' +
                esc(t('quiz.start')) +
              '</button>' +
              (s.passed && s.quiz.certificate
                ? '<button class="ui-btn ui-btn--ghost" data-act="cert">' +
                    '<iconify-icon icon="lucide:award"></iconify-icon> ' +
                    esc(t('quiz.certificate')) +
                  '</button>'
                : '') +
            '</div>' +
          '</div>';

        on('start', function () {
          start(bookRef, { locale: opts.locale }).then(screenRun).catch(function (e) {
            UI.toast(String(e.message || e), { type: 'error' });
          });
        });
        on('cert', function () { certificate(bookRef); });
      }

      function fact(icon, big, label) {
        return '<li><iconify-icon icon="' + icon + '"></iconify-icon>' +
               '<b>' + esc(big) + '</b><span>' + esc(label) + '</span></li>';
      }
      function on(act, fn) {
        var n = host.querySelector('[data-act="' + act + '"]');
        if (n) n.addEventListener('click', fn);
      }

      /* ---------------------------------------------------------- screen 2 */
      function screenRun(session) {
        function paint() {
          var it = session.current();
          var i = session.index, n = session.items.length;
          var multi = it.type === 'multi';
          var tl = session.timeLeft();

          host.innerHTML =
            '<div class="quiz__run">' +
              '<div class="quiz__bar">' +
                '<div class="quiz__barfill" style="width:' + ((i / n) * 100) + '%"></div>' +
              '</div>' +
              '<div class="quiz__meta">' +
                '<span class="quiz__step">' + esc(t('quiz.question', { i: i + 1, n: n })) + '</span>' +
                (session.deadline
                  ? '<span class="quiz__timer' + (tl < 60e3 ? ' is-urgent' : '') + '" data-timer>' +
                      '<iconify-icon icon="lucide:timer"></iconify-icon> ' +
                      esc(t('quiz.timeLeft', { n: clock(tl) })) +
                    '</span>'
                  : '') +
              '</div>' +
              '<h3 class="quiz__prompt">' + esc(it.prompt) + '</h3>' +
              (multi ? '<p class="quiz__hint">' + esc(t('quiz.multiHint')) + '</p>' : '') +
              '<div class="quiz__options" role="' + (multi ? 'group' : 'radiogroup') + '">' +
                it.options.map(function (o, k) {
                  var chosen = multi
                    ? asArray(it.answer).indexOf(k) >= 0
                    : it.answer === k;
                  return '<button type="button" class="quiz__opt' + (chosen ? ' is-on' : '') + '"' +
                         ' data-opt="' + k + '" role="' + (multi ? 'checkbox' : 'radio') + '"' +
                         ' aria-checked="' + (chosen ? 'true' : 'false') + '">' +
                           '<span class="quiz__mark">' + String.fromCharCode(65 + k) + '</span>' +
                           '<span class="quiz__optText">' + esc(o.text) + '</span>' +
                         '</button>';
                }).join('') +
              '</div>' +
              '<div class="quiz__nav">' +
                '<button class="ui-btn ui-btn--ghost" data-act="prev"' +
                  (i === 0 ? ' disabled' : '') + '>' + esc(t('quiz.prev')) + '</button>' +
                '<span class="quiz__dots">' +
                  session.items.map(function (x, k) {
                    var done = x.answer !== null && !(Array.isArray(x.answer) && !x.answer.length);
                    return '<button type="button" class="quiz__dot' +
                           (done ? ' is-done' : '') + (k === i ? ' is-here' : '') + '"' +
                           ' data-jump="' + k + '" aria-label="' + (k + 1) + '"></button>';
                  }).join('') +
                '</span>' +
                (i === n - 1
                  ? '<button class="ui-btn ui-btn--primary" data-act="submit">' +
                      esc(t('quiz.submit')) + '</button>'
                  : '<button class="ui-btn ui-btn--primary" data-act="next">' +
                      esc(t('quiz.next')) + '</button>') +
              '</div>' +
            '</div>';

          host.querySelectorAll('[data-opt]').forEach(function (b) {
            b.addEventListener('click', function () {
              session.answer(it.id, Number(b.dataset.opt));
              if (!multi && session.index < n - 1) {
                setTimeout(function () { session.next(); paint(); }, 140);
              } else { paint(); }
            });
          });
          host.querySelectorAll('[data-jump]').forEach(function (b) {
            b.addEventListener('click', function () { session.go(Number(b.dataset.jump)); paint(); });
          });
          on('prev', function () { session.prev(); paint(); });
          on('next', function () { session.next(); paint(); });
          on('submit', function () { finish(session); });
        }

        stopTimer();
        if (session.deadline) {
          timerHandle = setInterval(function () {
            var node = host.querySelector('[data-timer]');
            var tl = session.timeLeft();
            if (session.expired()) { stopTimer(); finish(session, true); return; }
            if (node) {
              node.classList.toggle('is-urgent', tl < 60e3);
              node.innerHTML = '<iconify-icon icon="lucide:timer"></iconify-icon> ' +
                               esc(t('quiz.timeLeft', { n: clock(tl) }));
            }
          }, 1000);
        }
        paint();
      }

      function finish(session, auto) {
        var un = session.unanswered();
        var go = function () {
          stopTimer();
          if (auto) UI.toast(t('quiz.timeUp'), { type: 'info' });
          session.submit().then(screenResult);
        };
        /* Auto-submit on timeout never asks — the reader has no time to answer
           a dialog, and blocking the submit would cost them the attempt. */
        if (!auto && un > 0) {
          UI.confirm(t('quiz.unansweredConfirm', { n: un }), {
            title: t('quiz.submit'),
            confirmLabel: t('quiz.submit'),
            cancelLabel: t('ui.back')
          }).then(function (ok) { if (ok) go(); });
        } else { go(); }
      }

      /* ---------------------------------------------------------- screen 3 */
      function screenResult(res) {
        lastResult = res;
        var pass = res.passed;
        var ring = window.UI.ring ? UI.ring(res.score / 100, 132, 10) : '';

        host.innerHTML =
          '<div class="quiz__result' + (pass ? ' is-pass' : ' is-fail') + '">' +
            '<div class="quiz__scoreWrap">' +
              '<div class="quiz__ring">' + ring +
                '<span class="quiz__scoreNum">' + res.score + '<i>%</i></span>' +
              '</div>' +
              '<div class="quiz__verdict">' +
                '<p class="quiz__badge">' +
                  '<iconify-icon icon="' + (pass ? 'lucide:party-popper' : 'lucide:rotate-ccw') + '"></iconify-icon> ' +
                  esc(pass ? t('quiz.passed') : t('quiz.failed')) +
                '</p>' +
                '<p class="quiz__verdictBody">' +
                  esc(pass ? t('quiz.passedBody') : t('quiz.failedBody', { n: res.passMark })) +
                '</p>' +
                (pass && res.unlocked && res.unlocked.length
                  ? '<ul class="quiz__unlocked">' + res.unlocked.map(function (u) {
                      return '<li><iconify-icon icon="lucide:unlock"></iconify-icon> ' +
                             esc(u.title) + '</li>';
                    }).join('') + '</ul>'
                  : '') +
                '<p class="quiz__tally">' + res.correctCount + ' / ' + res.total + ' · ' +
                  esc(clock(res.durationMs)) + '</p>' +
              '</div>' +
            '</div>' +
            '<details class="quiz__reviewWrap"' + (pass ? '' : ' open') + '>' +
              '<summary>' + esc(t('quiz.review')) + '</summary>' +
              '<ol class="quiz__review">' +
                res.review.map(function (r) {
                  return '<li class="quiz__rItem' +
                           (r.correct ? ' is-correct' : (r.skipped ? ' is-skipped' : ' is-wrong')) + '">' +
                    '<p class="quiz__rPrompt">' + esc(r.prompt) + '</p>' +
                    '<ul class="quiz__rOpts">' +
                      r.options.map(function (o) {
                        var isRight = r.expected.indexOf(o.i) >= 0;
                        var isMine = r.given.indexOf(o.i) >= 0;
                        return '<li class="' +
                          (isRight ? 'is-right ' : '') + (isMine ? 'is-mine' : '') + '">' +
                          '<iconify-icon icon="' +
                            (isRight ? 'lucide:check' : (isMine ? 'lucide:x' : 'lucide:dot')) +
                          '"></iconify-icon>' + esc(o.text) + '</li>';
                      }).join('') +
                    '</ul>' +
                    (r.explanation
                      ? '<p class="quiz__rWhy"><b>' + esc(t('quiz.explanation')) + '</b> ' +
                        esc(r.explanation) + '</p>'
                      : '') +
                  '</li>';
                }).join('') +
              '</ol>' +
            '</details>' +
            '<div class="quiz__actions">' +
              (pass
                ? (res.quiz.certificate
                    ? '<button class="ui-btn ui-btn--primary" data-act="cert" data-autofocus>' +
                        '<iconify-icon icon="lucide:award"></iconify-icon> ' +
                        esc(t('quiz.certificate')) + '</button>'
                    : '') +
                  '<button class="ui-btn ui-btn--ghost" data-act="done">' +
                    esc(t('ui.done')) + '</button>'
                : '<button class="ui-btn ui-btn--primary" data-act="again" data-autofocus>' +
                    esc(t('quiz.retry')) + '</button>' +
                  '<button class="ui-btn ui-btn--ghost" data-act="done">' +
                    esc(t('nav.close')) + '</button>') +
            '</div>' +
          '</div>';

        on('cert', function () { certificate(bookRef); });
        on('done', function () { modal.close('done'); });
        on('again', function () {
          status(bookRef, opts.locale).then(function (s2) {
            if (s2.canStart) start(bookRef, { locale: opts.locale }).then(screenRun);
            else screenIntro(s2);
          });
        });

        if (pass) UI.announce(t('quiz.score', { n: res.score }) + ' — ' + t('quiz.passed'), true);
      }

      if (opts.skipIntro && st.canStart) {
        start(bookRef, { locale: opts.locale }).then(screenRun);
      } else {
        screenIntro(st);
      }
      return modal;
    });
  }

  /* ------------------------------------------------------------ certificate */
  /**
   * A printable certificate rendered as inline SVG — no images, no fonts to
   * load, prints crisply and survives being saved as .svg.
   */
  function certificate(bookRef, loc) {
    loc = loc || locale();
    return Promise.all([load(bookRef, loc), status(bookRef, loc)]).then(function (r) {
      var quiz = r[0], st = r[1];
      if (!quiz || !st.passed) {
        if (window.UI) UI.toast(t('quiz.failed'), { type: 'info' });
        return null;
      }
      var site = (cfg().site || {});
      var when = window.I18n ? I18n.date(st.best.createdAt) : new Date(st.best.createdAt).toDateString();
      var svg = certSvg({
        title: quiz.bookTitle,
        score: st.bestScore,
        date: when,
        publisher: site.publisher || site.name || '',
        author: site.author || '',
        accent: site.accentColor || '#6328FF',
        id: st.best.id
      });

      if (!window.UI) return svg;
      var box = UI.el('div', { class: 'quiz__cert' });
      box.innerHTML = svg;
      UI.modal({
        title: t('quiz.certificateFor', { book: quiz.bookTitle }),
        size: 'lg',
        body: box,
        actions: [
          { id: 'print', label: t('ui.print'), variant: 'primary', keepOpen: true,
            onClick: function () { printSvg(svg); return false; } },
          { id: 'save', label: t('ui.download'), variant: 'ghost', keepOpen: true,
            onClick: function () { downloadSvg(svg, 'certificate-' + bookRef.replace(/\//g, '-') + '.svg'); return false; } },
          { id: 'close', label: t('nav.close') }
        ]
      });
      return svg;
    });
  }

  function certSvg(d) {
    var W = 900, H = 620;
    function tx(s) { return esc(s); }
    return '' +
'<svg class="cert" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Certificate">' +
  '<defs>' +
    '<linearGradient id="cg" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="' + d.accent + '"/><stop offset="1" stop-color="#00C4FD"/>' +
    '</linearGradient>' +
  '</defs>' +
  '<rect width="' + W + '" height="' + H + '" fill="#fff"/>' +
  '<rect x="16" y="16" width="' + (W - 32) + '" height="' + (H - 32) + '" fill="none" stroke="url(#cg)" stroke-width="3"/>' +
  '<rect x="28" y="28" width="' + (W - 56) + '" height="' + (H - 56) + '" fill="none" stroke="#e6e6f0" stroke-width="1"/>' +
  '<text x="' + (W / 2) + '" y="112" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="13" letter-spacing="6" fill="#8a8aa3">CERTIFICATE OF COMPLETION</text>' +
  '<text x="' + (W / 2) + '" y="182" text-anchor="middle" font-family="Plus Jakarta Sans,Inter,sans-serif" font-size="15" fill="#55556e">This certifies that the reader has passed the assessment for</text>' +
  '<text x="' + (W / 2) + '" y="256" text-anchor="middle" font-family="Plus Jakarta Sans,Inter,sans-serif" font-size="38" font-weight="700" fill="#14142b">' + tx(d.title) + '</text>' +
  '<line x1="240" y1="292" x2="' + (W - 240) + '" y2="292" stroke="#e6e6f0" stroke-width="2"/>' +
  '<text x="' + (W / 2) + '" y="360" text-anchor="middle" font-family="JetBrains Mono,monospace" font-size="72" font-weight="700" fill="url(#cg)">' + d.score + '%</text>' +
  '<text x="' + (W / 2) + '" y="392" text-anchor="middle" font-family="Inter,sans-serif" font-size="13" letter-spacing="3" fill="#8a8aa3">FINAL SCORE</text>' +
  '<text x="88" y="510" font-family="Inter,sans-serif" font-size="12" letter-spacing="2" fill="#8a8aa3">DATE</text>' +
  '<text x="88" y="534" font-family="Inter,sans-serif" font-size="16" fill="#14142b">' + tx(d.date) + '</text>' +
  '<text x="' + (W - 88) + '" y="510" text-anchor="end" font-family="Inter,sans-serif" font-size="12" letter-spacing="2" fill="#8a8aa3">ISSUED BY</text>' +
  '<text x="' + (W - 88) + '" y="534" text-anchor="end" font-family="Inter,sans-serif" font-size="16" fill="#14142b">' + tx(d.publisher) + '</text>' +
  '<text x="' + (W / 2) + '" y="580" text-anchor="middle" font-family="JetBrains Mono,monospace" font-size="10" fill="#b4b4c6">' + tx(d.id) + '</text>' +
'</svg>';
  }

  function printSvg(svg) {
    var w = window.open('', '_blank', 'width=980,height=740');
    if (!w) return;
    w.document.write('<!doctype html><meta charset="utf-8"><title>Certificate</title>' +
      '<style>html,body{margin:0;display:grid;place-items:center;background:#fff}' +
      'svg{max-width:100%;height:auto}@page{size:landscape;margin:8mm}</style>' + svg);
    w.document.close();
    w.focus();
    setTimeout(function () { w.print(); }, 250);
  }

  function downloadSvg(svg, name) {
    var blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  /* ------------------------------------------------------------- reactivity */
  window.addEventListener('i18n:change', invalidate);

  /* ---------------------------------------------------------------- exports */
  window.Quiz = {
    load: load,
    status: status,
    start: start,
    submit: submit,
    open: open,
    certificate: certificate,
    dependents: dependents,
    invalidate: invalidate
  };
})();
