/* Headless harness for js/features/quiz.js — exercises the scoring core with
 * stubs for DB / Content / I18n, so shuffling, answer mapping, cooldown and
 * entitlement granting are proven before any browser is involved. */
import fs from 'node:fs';
import vm from 'node:vm';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const quizJson = JSON.parse(read('content/meta-x/book-04-systems-engineering/quiz.json'));

let ok = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { ok++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  → ' + extra : '')); }
};

/* ----------------------------------------------------------- stub universe */
function makeWorld({ attempts = [], now = Date.now() } = {}) {
  const grants = [];
  const saved = [];
  const listeners = {};

  const books = [
    { id: 'book-04-systems-engineering', series: 'meta-x',
      ref: 'meta-x/book-04-systems-engineering',
      i18n: { en: { title: 'Systems Engineering' } }, access: { gate: 'free' } },
    { id: 'book-05-artificial-intelligence', series: 'meta-x',
      ref: 'meta-x/book-05-artificial-intelligence',
      i18n: { en: { title: 'Artificial Intelligence' } },
      access: { gate: 'quiz', threshold: 70, dependsOn: 'meta-x/book-04-systems-engineering' } },
    /* bare-id form of dependsOn, to prove ref normalisation */
    { id: 'book-06-shorthand', series: 'meta-x', ref: 'meta-x/book-06-shorthand',
      i18n: { en: { title: 'Shorthand Dep' } },
      access: { gate: 'quiz', threshold: 70, dependsOn: 'book-04-systems-engineering' } }
  ];

  const sandbox = {
    console,
    Date, Math, Promise, Object, Array, Number, String, JSON, Blob: class {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }
  };
  sandbox.window = sandbox;
  sandbox.document = { createElement: () => ({ style: {}, click() {}, remove() {} }),
                       body: { appendChild() {} } };
  sandbox.addEventListener = (k, fn) => { (listeners[k] ||= []).push(fn); };

  sandbox.I18n = {
    locale: 'en',
    t: (k, v) => k + (v ? JSON.stringify(v) : ''),
    duration: m => m + 'min',
    clock: ms => Math.round(ms / 1000) + 's',
    date: v => new Date(v).toISOString().slice(0, 10)
  };

  sandbox.Content = {
    config: { quiz: { questionsPerAttempt: 10, shuffleQuestions: true,
                      shuffleOptions: true, passMarkDefault: 70, certificate: true },
              site: {} },
    library: { books },
    book: ref => books.find(b => b.ref === ref) || null,
    loadQuiz: () => Promise.resolve(JSON.parse(JSON.stringify(quizJson))),
    pickI18n: (o, loc) => (o.i18n || o)[loc] || (o.i18n || o).en || {}
  };

  sandbox.DB = {
    uid: p => p + '_' + Math.random().toString(36).slice(2, 8),
    quiz: {
      attempts: () => Promise.resolve(attempts.slice()
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))),
      saveAttempt: r => { saved.push(r); attempts.push(r); return Promise.resolve(r); }
    },
    entitlements: { grant: (s, src, m) => { grants.push({ scope: s, source: src, meta: m }); return Promise.resolve(); } },
    events: { log: () => Promise.resolve() }
  };

  sandbox.Access = {
    grant: (b, src, meta) => {
      grants.push({ scope: 'book:' + (b.ref || b), source: src, meta });
      return Promise.resolve();
    },
    invalidate() {}
  };

  const ctx = vm.createContext(sandbox);
  vm.runInContext(read('js/features/quiz.js'), ctx, { filename: 'quiz.js' });
  return { ctx, sandbox, grants, saved, books };
}

/* ------------------------------------------------------------------- tests */
console.log('\nquiz.js — load & normalise');
{
  const { sandbox } = makeWorld();
  const q = await sandbox.Quiz.load('meta-x/book-04-systems-engineering');
  t('loads the quiz', !!q);
  t('10 questions', q.questions.length === 10, String(q.questions.length));
  t('passMark 70', q.passMark === 70);
  t('attemptsAllowed 3', q.attemptsAllowed === 3);
  t('cooldownHours 6', q.cooldownHours === 6);
  t('timeLimit 15', q.timeLimitMinutes === 15);
  t('locale-resolved prompt is a string',
    typeof q.questions[0].prompt === 'string' && q.questions[0].prompt.length > 10);
  t('options carry original index', q.questions[0].options.every((o, i) => o.i === i));
  t('bookTitle resolved', q.bookTitle === 'Systems Engineering', q.bookTitle);
  t('totalPoints = 10', q.totalPoints === 10, String(q.totalPoints));
  t('answer key present', q.questions.every(x => x.answer !== undefined));
}

console.log('\nquiz.js — status on a clean device');
{
  const { sandbox } = makeWorld();
  const s = await sandbox.Quiz.status('meta-x/book-04-systems-engineering');
  t('available', s.available === true);
  t('canStart', s.canStart === true);
  t('3 attempts left', s.attemptsLeft === 3);
  t('no best score', s.bestScore === 0 && s.best === null);
  t('not passed', s.passed === false);
  t('blocked = none', s.blocked === 'none');
}

console.log('\nquiz.js — perfect attempt scores 100 and grants dependents');
{
  const { sandbox, grants } = makeWorld();
  const q = await sandbox.Quiz.load('meta-x/book-04-systems-engineering');
  const key = Object.fromEntries(q.questions.map(x => [x.id, x.answer]));

  const session = await sandbox.Quiz.start('meta-x/book-04-systems-engineering');
  t('session has 10 items', session.items.length === 10);
  t('shuffle changed order at least once',
    session.items.map(i => i.id).join() !== q.questions.map(i => i.id).join());

  for (const it of session.items) {
    const want = key[it.id];
    const display = it.options.findIndex(o => o.i === want);
    session.answer(it.id, display);
  }
  t('all answered', session.unanswered() === 0);

  const res = await session.submit();
  t('score 100', res.score === 100, String(res.score));
  t('passed', res.passed === true);
  t('10/10 correct', res.correctCount === 10);
  t('review carries explanations', res.review.every(r => typeof r.explanation === 'string'));
  t('granted dependent AI book',
    grants.some(g => g.scope === 'book:meta-x/book-05-artificial-intelligence'));
  t('granted bare-id dependent too',
    grants.some(g => g.scope === 'book:meta-x/book-06-shorthand'));
  t('grant source = quiz', grants.every(g => g.source === 'quiz'));
  t('unlocked list surfaced', (res.unlocked || []).length === 2, JSON.stringify(res.unlocked));
}

console.log('\nquiz.js — wrong answers score 0 and grant nothing');
{
  const { sandbox, grants } = makeWorld();
  const q = await sandbox.Quiz.load('meta-x/book-04-systems-engineering');
  const key = Object.fromEntries(q.questions.map(x => [x.id, x.answer]));
  const session = await sandbox.Quiz.start('meta-x/book-04-systems-engineering');
  for (const it of session.items) {
    const want = key[it.id];
    const wrong = it.options.findIndex(o => o.i !== want);
    session.answer(it.id, wrong);
  }
  const res = await session.submit();
  t('score 0', res.score === 0, String(res.score));
  t('not passed', res.passed === false);
  t('no entitlement granted', grants.length === 0);
  t('every review row wrong', res.review.every(r => !r.correct));
}

console.log('\nquiz.js — partial score rounds correctly (7/10 = 70 = pass)');
{
  const { sandbox } = makeWorld();
  const q = await sandbox.Quiz.load('meta-x/book-04-systems-engineering');
  const key = Object.fromEntries(q.questions.map(x => [x.id, x.answer]));
  const session = await sandbox.Quiz.start('meta-x/book-04-systems-engineering');
  session.items.forEach((it, i) => {
    const want = key[it.id];
    const idx = i < 7
      ? it.options.findIndex(o => o.i === want)
      : it.options.findIndex(o => o.i !== want);
    session.answer(it.id, idx);
  });
  const res = await session.submit();
  t('score 70', res.score === 70, String(res.score));
  t('70 >= passMark 70 → passed', res.passed === true);
}

console.log('\nquiz.js — skipping counts as wrong, not as an error');
{
  const { sandbox } = makeWorld();
  const q = await sandbox.Quiz.load('meta-x/book-04-systems-engineering');
  const key = Object.fromEntries(q.questions.map(x => [x.id, x.answer]));
  const session = await sandbox.Quiz.start('meta-x/book-04-systems-engineering');
  session.items.slice(0, 5).forEach(it => {
    session.answer(it.id, it.options.findIndex(o => o.i === key[it.id]));
  });
  t('5 unanswered', session.unanswered() === 5);
  const res = await session.submit();
  t('score 50', res.score === 50, String(res.score));
  t('5 rows flagged skipped', res.review.filter(r => r.skipped).length === 5);
}

console.log('\nquiz.js — attempts exhausted blocks a new start');
{
  const past = Date.now() - 40 * 3600e3;   // well outside the 6h cooldown
  const attempts = [1, 2, 3].map(i => ({
    id: 'a' + i, book: 'meta-x/book-04-systems-engineering',
    score: 30, passed: false, createdAt: past + i * 1000
  }));
  const { sandbox } = makeWorld({ attempts });
  const s = await sandbox.Quiz.status('meta-x/book-04-systems-engineering');
  t('0 attempts left', s.attemptsLeft === 0);
  t('blocked = attempts', s.blocked === 'attempts', s.blocked);
  t('canStart false', s.canStart === false);
  let threw = null;
  await sandbox.Quiz.start('meta-x/book-04-systems-engineering').catch(e => { threw = e; });
  t('start() rejects', threw && /quiz-blocked:attempts/.test(threw.message), String(threw));
}

console.log('\nquiz.js — cooldown blocks, and force overrides');
{
  const attempts = [{ id: 'a1', book: 'meta-x/book-04-systems-engineering',
                      score: 40, passed: false, createdAt: Date.now() - 60e3 }];
  const { sandbox } = makeWorld({ attempts });
  const s = await sandbox.Quiz.status('meta-x/book-04-systems-engineering');
  t('blocked = cooldown', s.blocked === 'cooldown', s.blocked);
  t('cooldown ms ~6h', s.cooldownMs > 5.9 * 3600e3 && s.cooldownMs <= 6 * 3600e3);
  t('2 attempts left', s.attemptsLeft === 2);
  let threw = null;
  await sandbox.Quiz.start('meta-x/book-04-systems-engineering').catch(e => { threw = e; });
  t('start() rejects on cooldown', threw && /cooldown/.test(threw.message));
  const forced = await sandbox.Quiz.start('meta-x/book-04-systems-engineering', { force: true });
  t('force: true starts anyway', !!forced && forced.items.length === 10);
}

console.log('\nquiz.js — a pass is permanent: no cooldown, no attempt lockout');
{
  const attempts = [
    { id: 'a1', book: 'meta-x/book-04-systems-engineering', score: 90, passed: true, createdAt: Date.now() - 60e3 },
    { id: 'a2', book: 'meta-x/book-04-systems-engineering', score: 20, passed: false, createdAt: Date.now() - 30e3 }
  ];
  const { sandbox } = makeWorld({ attempts });
  const s = await sandbox.Quiz.status('meta-x/book-04-systems-engineering');
  t('best is the 90, not the latest 20', s.bestScore === 90, String(s.bestScore));
  t('passed stays true after a later failure', s.passed === true);
  t('no cooldown once passed', s.blocked === 'none', s.blocked);
}

console.log('\nquiz.js — dependents() resolves both ref forms');
{
  const { sandbox } = makeWorld();
  const deps = sandbox.Quiz.dependents('meta-x/book-04-systems-engineering');
  t('finds 2 dependents', deps.length === 2, String(deps.length));
  const none = sandbox.Quiz.dependents('meta-x/book-99-nothing');
  t('unrelated book has none', none.length === 0);
}

console.log('\nquiz.js — answer mapping survives option shuffling');
{
  /* The strongest guarantee: whatever the display order, the correct display
     slot always scores. Run it 40 times so a lucky shuffle cannot pass. */
  const { sandbox } = makeWorld();
  const q = await sandbox.Quiz.load('meta-x/book-04-systems-engineering');
  const key = Object.fromEntries(q.questions.map(x => [x.id, x.answer]));
  let allPerfect = true;
  for (let n = 0; n < 40; n++) {
    const s = await sandbox.Quiz.start('meta-x/book-04-systems-engineering', { force: true });
    for (const it of s.items) {
      s.answer(it.id, it.options.findIndex(o => o.i === key[it.id]));
    }
    const r = await s.submit();
    if (r.score !== 100) { allPerfect = false; break; }
  }
  t('40 shuffled runs all score 100', allPerfect);
}

console.log('\nquiz.js — multi-select toggling and set equality');
{
  const { sandbox } = makeWorld();
  const s = await sandbox.Quiz.start('meta-x/book-04-systems-engineering');
  const it = s.items[0];
  it.type = 'multi'; it.answer = null;
  s.answer(it.id, 0);
  s.answer(it.id, 2);
  t('two selections held', JSON.stringify(it.answer) === '[0,2]', JSON.stringify(it.answer));
  s.answer(it.id, 0);
  t('re-click toggles off', JSON.stringify(it.answer) === '[2]', JSON.stringify(it.answer));
}

console.log('\nquiz.js — navigation clamps at both ends');
{
  const { sandbox } = makeWorld();
  const s = await sandbox.Quiz.start('meta-x/book-04-systems-engineering');
  s.prev(); t('prev at 0 stays 0', s.index === 0);
  s.go(999); t('go past end clamps', s.index === 9, String(s.index));
  s.next(); t('next at end stays', s.index === 9);
  s.go(4); t('go(4) works', s.index === 4);
  t('current() matches index', s.current() === s.items[4]);
}

console.log('\nquiz.js — abandoning an attempt costs nothing');
{
  const { sandbox, saved } = makeWorld();
  await sandbox.Quiz.start('meta-x/book-04-systems-engineering');
  t('no attempt persisted before submit', saved.length === 0);
}

console.log('\nquiz.js — double submit is idempotent');
{
  const { sandbox, saved } = makeWorld();
  const s = await sandbox.Quiz.start('meta-x/book-04-systems-engineering');
  const a = await s.submit();
  const b = await s.submit();
  t('same result object', a === b);
  t('persisted exactly once', saved.length === 1, String(saved.length));
}

console.log('\n' + (fail ? `✗ ${fail} failed, ${ok} passed` : `✓ all ${ok} assertions passed`));
process.exit(fail ? 1 : 0);
