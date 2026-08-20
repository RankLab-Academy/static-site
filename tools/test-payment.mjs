/* Headless harness for js/features/payment-binance.js — proves the order
 * lifecycle, status mapping, polling, fulfilment and resume() without a
 * browser and without any Binance credentials. */
import fs from 'node:fs';
import vm from 'node:vm';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const config = JSON.parse(read('content/config.json'));

let ok = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { ok++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  → ' + extra : '')); }
};

function makeWorld({ mode = 'demo', fetchImpl = null, orders = [] } = {}) {
  const grants = [];
  const posted = [];
  const cfg = JSON.parse(JSON.stringify(config));
  cfg.monetization.payment.binancePay.mode = mode;
  cfg.monetization.payment.binancePay.pollIntervalMs = 5;
  cfg.monetization.payment.binancePay.pollTimeoutMs = 400;

  const books = [
    { id: 'book-06-paid', series: 'meta-x', ref: 'meta-x/book-06-paid',
      i18n: { en: { title: 'Paid Volume' } },
      chapters: [{ id: '01-cover' }],
      access: { gate: 'paid', price: 9, compareAt: 14 } },
    { id: 'book-07-bundle', series: 'meta-x', ref: 'meta-x/book-07-bundle',
      i18n: { en: { title: 'Bundle Volume' } },
      access: { gate: 'bundle', price: 12 } },
    { id: 'book-08-zero', series: 'meta-x', ref: 'meta-x/book-08-zero',
      i18n: { en: { title: 'Zero Priced' } },
      access: { gate: 'paid', price: 0 } }
  ];
  const seriesList = [{ id: 'meta-x', i18n: { en: { title: 'Meta-X' } }, books }];

  const store = orders.slice();
  const sandbox = {
    console, Date, Math, Promise, Object, Array, Number, String, JSON,
    setTimeout, clearTimeout, setInterval, clearInterval, URL,
    location: { href: 'https://w5d.example/index.html' },
    fetch: fetchImpl || (() => Promise.reject(new Error('no network in demo mode')))
  };
  sandbox.window = sandbox;
  sandbox.document = { createElement: () => ({ style: {} }), body: { appendChild() {} } };
  sandbox.addEventListener = () => {};

  sandbox.I18n = {
    locale: 'en',
    t: (k, v) => k + (v ? JSON.stringify(v) : ''),
    money: (a, c) => c + ' ' + a,
    clock: ms => Math.round(ms / 1000) + 's'
  };
  sandbox.Content = {
    config: cfg,
    library: { books, series: seriesList },
    book: ref => books.find(b => b.ref === ref) || null,
    series: id => seriesList.find(s => s.id === id) || null,
    pickI18n: (o, loc) => (o.i18n || o)[loc] || (o.i18n || o).en || {}
  };
  sandbox.DB = {
    uid: p => p + '_' + Math.random().toString(36).slice(2, 8),
    orders: {
      create: rec => {
        const o = Object.assign({ id: 'ord_' + store.length, status: 'created',
                                  createdAt: Date.now() }, rec);
        store.push(o); return Promise.resolve(o);
      },
      update: (id, p) => {
        const i = store.findIndex(o => o.id === id);
        if (i < 0) return Promise.resolve(null);
        store[i] = Object.assign({}, store[i], p, { updatedAt: Date.now() });
        return Promise.resolve(store[i]);
      },
      all: () => Promise.resolve(store.slice()),
      pending: () => Promise.resolve(store.filter(o => o.status === 'created' || o.status === 'pending'))
    },
    entitlements: {
      grant: (s, src, m) => { grants.push({ scope: s, source: src, meta: m }); return Promise.resolve(); },
      all: () => Promise.resolve(grants.map(g => ({ scope: g.scope, source: g.source })))
    },
    events: { log: () => Promise.resolve() }
  };
  sandbox.Access = { invalidate() {}, bundlesFor: () => cfg.monetization.bundles };

  const ctx = vm.createContext(sandbox);
  vm.runInContext(read('js/features/payment-binance.js'), ctx, { filename: 'payment.js' });
  return { sandbox, grants, posted, store, books, cfg };
}

/* ------------------------------------------------------------------- tests */
console.log('\npayment — merchantTradeNo obeys the Binance charset rule');
{
  const { sandbox } = makeWorld();
  let allGood = true, seen = new Set();
  for (let i = 0; i < 500; i++) {
    const n = sandbox.Pay._merchantTradeNo();
    if (!/^[a-zA-Z0-9]{1,32}$/.test(n)) { allGood = false; break; }
    seen.add(n);
  }
  t('500 ids are alphanumeric, <= 32 chars', allGood);
  t('500 ids are unique', seen.size === 500, String(seen.size));
}

console.log('\npayment — SKU derivation');
{
  const { sandbox } = makeWorld();
  const s = sandbox.Pay.skuForBook('meta-x/book-06-paid');
  t('kind book', s.kind === 'book');
  t('price 9', s.price === 9);
  t('compareAt 14', s.compareAt === 14);
  t('title from i18n', s.title === 'Paid Volume', s.title);
  t('subtitle is the series title', s.subtitle === 'Meta-X', s.subtitle);
  t('grants exactly this book', JSON.stringify(s.grants) === '["book:meta-x/book-06-paid"]');
  t('currency from config', s.currency === 'USD', s.currency);

  const lib = sandbox.Pay.skuForBundle(
    sandbox.Content.config.monetization.bundles.find(b => b.id === 'library-pass'));
  t('bundle kind', lib.kind === 'bundle');
  t('bundle price 99', lib.price === 99);
  t('bundle grants library:*', JSON.stringify(lib.grants) === '["library:*"]');

  t('unknown book yields null', sandbox.Pay.skuForBook('nope/nope') === null);
}

console.log('\npayment — status vocabulary maps Binance -> ours');
{
  const { sandbox } = makeWorld();
  const m = sandbox.Pay._statusMap;
  t('INITIAL -> created', m.INITIAL === 'created');
  t('PENDING -> pending', m.PENDING === 'pending');
  t('PAID -> paid', m.PAID === 'paid');
  t('CANCELED -> cancelled (our spelling)', m.CANCELED === 'cancelled');
  t('ERROR -> failed', m.ERROR === 'failed');
  t('EXPIRED -> expired', m.EXPIRED === 'expired');
  t('all six documented states covered', Object.keys(m).length === 6);
}

console.log('\npayment — demo mode reports demo, live reports live');
{
  t('demo', makeWorld({ mode: 'demo' }).sandbox.Pay.mode() === 'demo');
  t('live', makeWorld({ mode: 'live' }).sandbox.Pay.mode() === 'live');
  t('missing mode defaults to demo (no accidental live calls)',
    (() => {
      const w = makeWorld({ mode: 'demo' });
      delete w.sandbox.Content.config.monetization.payment.binancePay.mode;
      return w.sandbox.Pay.isDemo() === true;
    })());
}

console.log('\npayment — fulfilment grants every scope with the right source');
{
  const { sandbox, grants } = makeWorld();
  await sandbox.Pay._fulfil({
    id: 'o1', sku: 'bundle:library-pass', kind: 'bundle',
    grants: ['library:*'], price: 99, currency: 'USD'
  });
  t('one grant', grants.length === 1);
  t('scope library:*', grants[0].scope === 'library:*');
  t('source bundle', grants[0].source === 'bundle');
  t('order id in meta', grants[0].meta.order === 'o1');

  await sandbox.Pay._fulfil({
    id: 'o2', sku: 'book:x', kind: 'book', grants: ['book:x'], price: 9
  });
  t('book purchase source = purchase', grants[1].source === 'purchase');
}

console.log('\npayment — live mode posts to the configured query endpoint');
{
  let body = null, url = null;
  const fetchImpl = (u, opts) => {
    url = u; body = JSON.parse(opts.body);
    return Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve({
        status: 'SUCCESS', data: { status: 'UNRECOGNISED_BY_US' }
      })
    });
  };
  const { sandbox } = makeWorld({ mode: 'live', fetchImpl });
  const r = await sandbox.Pay._pollOrder(
    { id: 'o1', merchantTradeNo: 'abc123', status: 'pending',
      expireTime: Date.now() + 60e3 },
    () => {}
  ).promise;
  t('poll hit endpoint + queryOrderPath from config',
    typeof url === 'string' && url === '/api/payments/binance/query-order', String(url));
  t('query body carries merchantTradeNo', body && body.merchantTradeNo === 'abc123');
  t('an unrecognised status is never treated as paid',
    r.status !== 'paid', JSON.stringify(r));
  t('unrecognised status leaves the order pending until timeout',
    r.timedOut === true && r.status === 'pending', JSON.stringify(r));
}

console.log('\npayment — live poll resolves paid and stops');
{
  let calls = 0;
  const fetchImpl = () => {
    calls++;
    return Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve({
        status: 'SUCCESS',
        data: { status: calls < 2 ? 'PENDING' : 'PAID', transactionId: 'TX99' }
      })
    });
  };
  const { sandbox, store } = makeWorld({ mode: 'live', fetchImpl });
  const o = await sandbox.DB.orders.create({
    merchantTradeNo: 'abc', sku: 'book:x', kind: 'book', grants: ['book:x'],
    status: 'pending', expireTime: Date.now() + 60e3
  });
  const poller = sandbox.Pay._pollOrder(o, () => {});
  const r = await poller.promise;
  t('resolves paid', r.status === 'paid', JSON.stringify(r));
  t('order row updated to paid', store.find(x => x.id === o.id).status === 'paid');
  t('transactionId captured', store.find(x => x.id === o.id).transactionId === 'TX99');
  t('polled more than once', calls >= 2, String(calls));
}

console.log('\npayment — a network blink does not fail the payment');
{
  let calls = 0;
  const fetchImpl = () => {
    calls++;
    if (calls <= 3) return Promise.reject(new Error('ECONNRESET'));
    return Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve({ status: 'SUCCESS', data: { status: 'PAID' } })
    });
  };
  const { sandbox } = makeWorld({ mode: 'live', fetchImpl });
  const o = await sandbox.DB.orders.create({
    merchantTradeNo: 'abc', grants: ['book:x'], status: 'pending',
    expireTime: Date.now() + 60e3
  });
  const r = await sandbox.Pay._pollOrder(o, () => {}).promise;
  t('survives 3 failed polls then sees PAID', r.status === 'paid', JSON.stringify(r));
}

console.log('\npayment — a FAIL envelope surfaces the real reason');
{
  const fetchImpl = () => Promise.resolve({
    ok: true, status: 200,
    json: () => Promise.resolve({
      status: 'FAIL', code: '400201',
      errorMessage: 'merchantTradeNo is invalid or duplicated'
    })
  });
  const { sandbox } = makeWorld({ mode: 'live', fetchImpl });
  const o = await sandbox.DB.orders.create({
    merchantTradeNo: 'dupe', grants: ['book:x'], status: 'pending',
    expireTime: Date.now() + 60e3
  });
  /* Poll swallows errors by design (network blink), so it should time out
     rather than mark the order paid. */
  const r = await sandbox.Pay._pollOrder(o, () => {}).promise;
  t('never marks paid on a FAIL envelope', r.status !== 'paid', JSON.stringify(r));
}

console.log('\npayment — expiry beats polling');
{
  const fetchImpl = () => Promise.resolve({
    ok: true, status: 200,
    json: () => Promise.resolve({ status: 'SUCCESS', data: { status: 'PENDING' } })
  });
  const { sandbox, store } = makeWorld({ mode: 'live', fetchImpl });
  const o = await sandbox.DB.orders.create({
    merchantTradeNo: 'exp', grants: ['book:x'], status: 'pending',
    expireTime: Date.now() - 1000
  });
  const r = await sandbox.Pay._pollOrder(o, () => {}).promise;
  t('resolves expired', r.status === 'expired', JSON.stringify(r));
  t('order row marked expired', store.find(x => x.id === o.id).status === 'expired');
}

console.log('\npayment — stop() ends the loop without resolving a state');
{
  const fetchImpl = () => Promise.resolve({
    ok: true, status: 200,
    json: () => Promise.resolve({ status: 'SUCCESS', data: { status: 'PENDING' } })
  });
  const { sandbox } = makeWorld({ mode: 'live', fetchImpl });
  const o = await sandbox.DB.orders.create({
    merchantTradeNo: 'stp', grants: ['book:x'], status: 'pending',
    expireTime: Date.now() + 60e3
  });
  const p = sandbox.Pay._pollOrder(o, () => {});
  p.stop();
  const r = await p.promise;
  t('reports stopped', r.stopped === true, JSON.stringify(r));
}

console.log('\npayment — resume() settles orders a reload abandoned');
{
  const fetchImpl = () => Promise.resolve({
    ok: true, status: 200,
    json: () => Promise.resolve({ status: 'SUCCESS', data: { status: 'PAID' } })
  });
  const orders = [{
    id: 'ord_old', merchantTradeNo: 'old1', status: 'pending', mode: 'live',
    kind: 'book', sku: 'book:meta-x/book-06-paid',
    grants: ['book:meta-x/book-06-paid'], price: 9,
    expireTime: Date.now() + 600e3, createdAt: Date.now() - 60e3
  }];
  const { sandbox, grants, store } = makeWorld({ mode: 'live', fetchImpl, orders });
  await sandbox.Pay.resume();
  t('pending order became paid', store[0].status === 'paid', store[0].status);
  t('entitlement granted on resume',
    grants.some(g => g.scope === 'book:meta-x/book-06-paid'), JSON.stringify(grants));
}

console.log('\npayment — resume() expires stale orders instead of paying them');
{
  const fetchImpl = () => Promise.resolve({
    ok: true, status: 200,
    json: () => Promise.resolve({ status: 'SUCCESS', data: { status: 'PAID' } })
  });
  const orders = [{
    id: 'ord_stale', merchantTradeNo: 'stale', status: 'pending', mode: 'live',
    grants: ['book:x'], expireTime: Date.now() - 5000, createdAt: Date.now() - 60e3
  }];
  const { sandbox, grants, store } = makeWorld({ mode: 'live', fetchImpl, orders });
  await sandbox.Pay.resume();
  t('stale order expired', store[0].status === 'expired', store[0].status);
  t('no entitlement from a stale order', grants.length === 0);
}

console.log('\npayment — resume() leaves demo orders alone');
{
  const orders = [{
    id: 'ord_demo', merchantTradeNo: 'dm', status: 'pending', mode: 'demo',
    grants: ['book:x'], expireTime: Date.now() + 600e3, createdAt: Date.now()
  }];
  const { sandbox, grants, store } = makeWorld({ mode: 'demo', orders });
  await sandbox.Pay.resume();
  t('demo order untouched', store[0].status === 'pending', store[0].status);
  t('no phantom entitlement', grants.length === 0);
}

console.log('\npayment — a zero-priced SKU fulfils without a checkout');
{
  const { sandbox, grants } = makeWorld();
  const res = await sandbox.Pay.buy('meta-x/book-08-zero');
  t('reports paid', res && res.status === 'paid', JSON.stringify(res));
  t('flagged free', res && res.free === true);
  t('entitlement granted', grants.some(g => g.scope === 'book:meta-x/book-08-zero'));
}

console.log('\n' + (fail ? `✗ ${fail} failed, ${ok} passed` : `✓ all ${ok} assertions passed`));
process.exit(fail ? 1 : 0);
