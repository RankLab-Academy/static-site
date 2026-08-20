/* Headless harness for js/features/ads.js — proves selection, targeting,
 * frequency capping, size degradation, consent gating, entitlement silence and
 * (with a minimal DOM) inline paragraph insertion. */
import fs from 'node:fs';
import vm from 'node:vm';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const config = JSON.parse(read('content/config.json'));
const inventory = JSON.parse(read('content/ads.json'));

let ok = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { ok++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  → ' + extra : '')); }
};

function makeWorld({ adEvents = [], consent = null, adFree = false,
                     mutateConfig = null } = {}) {
  const cfg = JSON.parse(JSON.stringify(config));
  if (mutateConfig) mutateConfig(cfg);
  const events = adEvents.slice();
  const logged = [];
  const store = new Map();
  if (consent) store.set(cfg.ads.consent.storageKey, JSON.stringify(consent));

  const sandbox = {
    console, Date, Math, Promise, Object, Array, Number, String, JSON, Set, Map,
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: fn => setTimeout(fn, 0),
    innerHeight: 800,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
      removeItem: k => store.delete(k)
    },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(inventory) }),
    CustomEvent: class { constructor(n, o) { this.type = n; Object.assign(this, o); } },
    dispatchEvent: () => {},
    IntersectionObserver: undefined
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};

  const today = new Date().toISOString().slice(0, 10);
  sandbox.I18n = { locale: 'en', t: k => k };
  sandbox.Content = {
    config: cfg,
    pickI18n: (o, loc) => (o.i18n || o)[loc] || (o.i18n || o).en || {}
  };
  sandbox.DB = {
    ads: {
      session: 'sess1',
      log: (type, zone, campaign, meta) => {
        const rec = { type, zone: zone || '', campaign: campaign || '',
                      session: 'sess1', day: today, at: Date.now(), ...(meta || {}) };
        events.push(rec); logged.push(rec);
        return Promise.resolve();
      },
      countSession: (zone, type) => Promise.resolve(events.filter(r =>
        r.session === 'sess1' && (!zone || r.zone === zone) && (!type || r.type === type)).length),
      countToday: (campaign, type) => Promise.resolve(events.filter(r =>
        r.day === today && (!campaign || r.campaign === campaign) && (!type || r.type === type)).length),
      stats: () => Promise.resolve({ total: events.length }),
      prune: () => Promise.resolve()
    },
    all: (store2, opts) => Promise.resolve(
      store2 === 'adEvents'
        ? events.filter(r => !opts || !opts.index || r[opts.index] === opts.query)
        : []),
    settings: { set: () => Promise.resolve() }
  };
  sandbox.Access = { isAdFree: () => Promise.resolve(adFree) };
  sandbox.UI = {
    esc: s => String(s == null ? '' : s).replace(/[&<>"]/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    prefersReducedMotion: () => false,
    onEnter: (node, cb) => { cb(); return () => {}; },
    observeVisible: (node, cb) => { cb(true); return () => {}; },
    isMobile: () => false
  };
  sandbox.document = makeDoc();

  const ctx = vm.createContext(sandbox);
  vm.runInContext(read('js/features/ads.js'), ctx, { filename: 'ads.js' });
  return { sandbox, events, logged, cfg };
}

/* A DOM small enough to read, big enough for insertion order to be provable. */
function makeDoc() {
  const mk = (tag) => {
    const node = {
      tagName: String(tag).toUpperCase(),
      children: [], childNodes: [], parentNode: null,
      className: '', style: { setProperty() {} }, attrs: {}, _text: '',
      hidden: false, clientWidth: 0, offsetWidth: 0, offsetHeight: 100,
      innerHTML: '',
      classList: {
        add(...c) { node.className = (node.className + ' ' + c.join(' ')).trim(); },
        remove(...c) {
          node.className = node.className.split(/\s+/)
            .filter(x => x && !c.includes(x)).join(' ');
        },
        contains: c => node.className.split(/\s+/).includes(c),
        toggle() {}
      },
      setAttribute(k, v) { node.attrs[k] = String(v); },
      getAttribute: k => (k in node.attrs ? node.attrs[k] : null),
      appendChild(c) { c.parentNode = node; node.children.push(c); node.childNodes.push(c); return c; },
      insertAdjacentElement(pos, el) {
        const p = node.parentNode; if (!p) return el;
        const i = p.children.indexOf(node);
        p.children.splice(pos === 'afterend' ? i + 1 : i, 0, el);
        el.parentNode = p; return el;
      },
      remove() {
        const p = node.parentNode; if (!p) return;
        p.children = p.children.filter(c => c !== node); node.parentNode = null;
      },
      addEventListener() {},
      getBoundingClientRect: () => ({ top: 2000, bottom: 2100, left: 0, right: 300 }),
      querySelector: sel => node.querySelectorAll(sel)[0] || null,
      querySelectorAll(sel) {
        const out = [];
        const attrM = sel.match(/^(\w*)\[([\w-]+)\]$/);
        const walk = n => {
          for (const c of n.children) {
            if (attrM) {
              const tagOk = !attrM[1] || c.tagName === attrM[1].toUpperCase();
              if (tagOk && attrM[2] in c.attrs) out.push(c);
            } else if (c.tagName === sel.toUpperCase()) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
      get textContent() { return node._text; },
      set textContent(v) { node._text = v; }
    };
    return node;
  };
  return {
    createElement: mk,
    head: mk('head'),
    body: mk('body'),
    _mk: mk
  };
}

/* ------------------------------------------------------------------- tests */
console.log('\nads — inventory loads');
{
  const { sandbox } = makeWorld();
  const r = await sandbox.Ads.init();
  t('enabled', r.enabled === true);
  t('5 campaigns', r.campaigns === 5, String(r.campaigns));
  t('fallback present', !!sandbox.Ads._inventory().fallback);
}

console.log('\nads — size degrades to the largest that fits');
{
  const { sandbox } = makeWorld();
  const zone = { id: 'reader-top', sizes: [[970, 90], [728, 90], [320, 100]] };
  t('desktop 1200 -> 970x90', JSON.stringify(sandbox.Ads._chooseSize(zone, 1200)) === '[970,90]');
  t('tablet 800 -> 728x90', JSON.stringify(sandbox.Ads._chooseSize(zone, 800)) === '[728,90]');
  t('phone 375 -> 320x100', JSON.stringify(sandbox.Ads._chooseSize(zone, 375)) === '[320,100]');
  t('narrower than smallest still returns smallest (never 0-height)',
    JSON.stringify(sandbox.Ads._chooseSize(zone, 200)) === '[320,100]');
  t('zone with no sizes gets a sane default',
    sandbox.Ads._chooseSize({ id: 'x', sizes: [] }, 400)[1] === 250);
}

console.log('\nads — targeting rules');
{
  const { sandbox } = makeWorld();
  const ok2 = sandbox.Ads._targetingOk;
  t('entitled:false hidden from entitled reader',
    ok2({ targeting: { entitled: false } }, { entitled: true }) === false);
  t('entitled:false shown to non-entitled',
    ok2({ targeting: { entitled: false } }, { entitled: false }) === true);
  t('minChaptersRead gate blocks a newcomer',
    ok2({ targeting: { minChaptersRead: 4 } }, { chaptersRead: 1 }) === false);
  t('minChaptersRead gate passes a reader',
    ok2({ targeting: { minChaptersRead: 4 } }, { chaptersRead: 9 }) === true);
  t('missing chaptersRead counts as 0',
    ok2({ targeting: { minChaptersRead: 1 } }, {}) === false);
  t('series allowlist filters',
    ok2({ targeting: { series: ['bcia'] } }, { series: 'meta-x' }) === false);
  t('series allowlist admits',
    ok2({ targeting: { series: ['meta-x'] } }, { series: 'meta-x' }) === true);
  t('locale allowlist filters (locale is en)',
    ok2({ targeting: { locales: ['ar'] } }, {}) === false);
  t('no targeting = always eligible', ok2({}, {}) === true);
}

console.log('\nads — selection honours zone and format');
{
  const { sandbox } = makeWorld();
  await sandbox.Ads.init();
  const zone = { id: 'sidebar', format: 'skyscraper' };
  const c = await sandbox.Ads._select(zone, { entitled: false, chaptersRead: 20 });
  t('picked a campaign', !!c);
  t('picked one declaring this zone', c.zones.includes('sidebar'), c.id);
  t('picked one declaring this format', c.formats.includes('skyscraper'), c.id);

  const none = await sandbox.Ads._select(
    { id: 'nowhere', format: 'interstitial' }, { entitled: false, chaptersRead: 20 });
  t('no campaign for an unused zone', none === null);
}

console.log('\nads — an entitled reader is never targeted by entitled:false ads');
{
  const { sandbox } = makeWorld();
  await sandbox.Ads.init();
  /* Every seeded campaign is entitled:false, so an entitled reader gets none. */
  const c = await sandbox.Ads._select({ id: 'reader-top', format: 'leaderboard' },
    { entitled: true, chaptersRead: 20 });
  t('house-offline is the only entitled-agnostic one, and it needs 3 chapters',
    c === null || c.id === 'house-offline', c && c.id);
}

console.log('\nads — priority tiers gate the weighted draw');
{
  const { sandbox } = makeWorld();
  sandbox.Ads._setInventory({
    campaigns: [
      { id: 'lo', priority: 10, weight: 1, zones: ['z'], formats: ['f'] },
      { id: 'hi', priority: 99, weight: 1000, zones: ['z'], formats: ['f'] }
    ]
  });
  let sawHi = false, sawLo = false;
  for (let i = 0; i < 50; i++) {
    const c = await sandbox.Ads._select({ id: 'z', format: 'f' }, {});
    if (c.id === 'hi') sawHi = true;
    if (c.id === 'lo') sawLo = true;
  }
  t('lower priority number wins outright', sawLo === true);
  t('a heavier weight cannot beat a better priority', sawHi === false);
}

console.log('\nads — weights distribute within a tier');
{
  const { sandbox } = makeWorld();
  sandbox.Ads._setInventory({
    campaigns: [
      { id: 'a', priority: 10, weight: 90, zones: ['z'], formats: ['f'] },
      { id: 'b', priority: 10, weight: 10, zones: ['z'], formats: ['f'] }
    ]
  });
  const counts = { a: 0, b: 0 };
  for (let i = 0; i < 2000; i++) {
    counts[(await sandbox.Ads._select({ id: 'z', format: 'f' }, {})).id]++;
  }
  t('both appear', counts.a > 0 && counts.b > 0, JSON.stringify(counts));
  t('90/10 split is roughly respected',
    counts.a > counts.b * 4, JSON.stringify(counts));
}

console.log('\nads — per-campaign daily cap');
{
  const today = new Date().toISOString().slice(0, 10);
  const adEvents = Array.from({ length: 6 }, (_, i) => ({
    type: 'render', zone: 'reader-mid', campaign: 'house-invite',
    session: 'other', day: today, at: Date.now() - i * 1000
  }));
  const { sandbox } = makeWorld({ adEvents });
  await sandbox.Ads.init();
  let sawInvite = false;
  for (let i = 0; i < 30; i++) {
    const c = await sandbox.Ads._select({ id: 'reader-mid', format: 'native' },
      { entitled: false, chaptersRead: 20 });
    if (c && c.id === 'house-invite') sawInvite = true;
  }
  t('campaign at its perDay cap (4) is excluded', sawInvite === false);
}

console.log('\nads — per-zone session cap');
{
  const today = new Date().toISOString().slice(0, 10);
  /* config: sessionFrequencyCapPerZone = 6 */
  const adEvents = Array.from({ length: 6 }, () => ({
    type: 'render', zone: 'reader-top', campaign: 'whatever',
    session: 'sess1', day: today, at: Date.now()
  }));
  const { sandbox } = makeWorld({ adEvents });
  await sandbox.Ads.init();
  const c = await sandbox.Ads._select({ id: 'reader-top', format: 'leaderboard' },
    { entitled: false, chaptersRead: 20 });
  t('zone at its session cap yields nothing', c === null, c && c.id);
}

console.log('\nads — a dismissed campaign stays gone for the session');
{
  const { sandbox } = makeWorld();
  await sandbox.Ads.init();
  sandbox.Ads._dismissed.add('house-library-pass');
  let saw = false;
  for (let i = 0; i < 40; i++) {
    const c = await sandbox.Ads._select({ id: 'sidebar', format: 'skyscraper' },
      { entitled: false, chaptersRead: 20 });
    if (c && c.id === 'house-library-pass') saw = true;
  }
  t('closed campaign never returns', saw === false);
}

console.log('\nads — consent lifecycle');
{
  const { sandbox } = makeWorld();
  t('nothing stored yet', sandbox.Ads.consent.get() === null);
  t('consent is required per config', sandbox.Ads.consent.required() === true);
  t('personalised denied before a decision', sandbox.Ads.consent.personalisedAllowed() === false);
  sandbox.Ads.consent.set(true);
  t('granted', sandbox.Ads.consent.get().personalised === true);
  t('personalised now allowed', sandbox.Ads.consent.personalisedAllowed() === true);
  sandbox.Ads.consent.set(false);
  t('basic-only revokes personalisation', sandbox.Ads.consent.personalisedAllowed() === false);
}

console.log('\nads — consent is a lease that expires');
{
  const stale = { personalised: true, at: Date.now() - 200 * 864e5 };  // > 180d
  const { sandbox } = makeWorld({ consent: stale });
  t('expired consent reads as no consent', sandbox.Ads.consent.get() === null);
  const fresh = { personalised: true, at: Date.now() - 10 * 864e5 };
  t('fresh consent survives',
    makeWorld({ consent: fresh }).sandbox.Ads.consent.get().personalised === true);
}

console.log('\nads — entitled readers get total silence');
{
  const { sandbox } = makeWorld({ adFree: true });
  await sandbox.Ads.init();
  t('isSilent true', await sandbox.Ads.isSilent() === true);
  const host = sandbox.document.createElement('div');
  host.clientWidth = 800;
  const slot = await sandbox.Ads.mount('reader-top', host, {});
  t('mount refuses to create a slot', slot === null);
  t('nothing appended to the host', host.children.length === 0);
}

console.log('\nads — hideForEntitled:false lets ads run for buyers');
{
  const { sandbox } = makeWorld({
    adFree: true, mutateConfig: c => { c.ads.policy.hideForEntitled = false; }
  });
  t('isSilent false when the policy is off', await sandbox.Ads.isSilent() === false);
}

console.log('\nads — mount reserves height before anything renders');
{
  const { sandbox } = makeWorld({ consent: { personalised: false, at: Date.now() } });
  await sandbox.Ads.init();
  const host = sandbox.document.createElement('div');
  host.clientWidth = 1200;
  const slot = await sandbox.Ads.mount('reader-top', host, { chaptersRead: 20 });
  t('slot created', !!slot);
  t('a node was appended', host.children.length === 1);
  /* Height is reserved by `mount` itself, BEFORE the creative is awaited.
     That ordering is the whole anti-CLS guarantee, so assert it here while
     `slot.ready` is still pending. */
  t('min-height reserved from the chosen size',
    slot.el.style.minHeight === '90px', slot.el.style.minHeight);
  t('size chosen for a 1200px host', JSON.stringify(slot.size) === '[970,90]');
  t('zone recorded on the element', slot.el.getAttribute('data-ad-zone') === 'reader-top');
  t('labelled for assistive tech', slot.el.getAttribute('aria-label') === 'ads.label');
  t('height is reserved before the creative resolves', slot.rendered === false);
  const filled = await slot.ready;
  t('the creative fills once the slot nears the viewport', slot.rendered === true);
  t('a campaign was chosen', slot.campaign !== null && filled !== null);
  t('reserved height is unchanged after render',
    slot.el.style.minHeight === '90px', slot.el.style.minHeight);
}

console.log('\nads — hard consent mode blocks rendering entirely');
{
  const { sandbox } = makeWorld({ mutateConfig: c => { c.ads.consent.mode = 'hard'; } });
  await sandbox.Ads.init();
  const host = sandbox.document.createElement('div');
  host.clientWidth = 800;
  const slot = await sandbox.Ads.mount('reader-top', host, {});
  t('no slot before a consent decision', slot === null);
}

console.log('\nads — soft consent mode still runs house ads');
{
  const { sandbox } = makeWorld();   // config default is soft
  await sandbox.Ads.init();
  const host = sandbox.document.createElement('div');
  host.clientWidth = 800;
  const slot = await sandbox.Ads.mount('reader-top', host, { chaptersRead: 20 });
  t('slot created without consent in soft mode', !!slot);
}

console.log('\nads — maxPerPage is enforced');
{
  const { sandbox } = makeWorld({ mutateConfig: c => { c.ads.policy.maxPerPage = 2; } });
  await sandbox.Ads.init();
  const made = [];
  for (let i = 0; i < 5; i++) {
    const host = sandbox.document.createElement('div');
    host.clientWidth = 800;
    made.push(await sandbox.Ads.mount('reader-bottom', host, { chaptersRead: 20 }));
  }
  t('only 2 slots created', made.filter(Boolean).length === 2,
    String(made.filter(Boolean).length));
}

console.log('\nads — a disabled zone is never mounted');
{
  const { sandbox } = makeWorld();
  await sandbox.Ads.init();
  const host = sandbox.document.createElement('div');
  host.clientWidth = 800;
  /* interstitial is enabled:false in config */
  t('disabled zone yields null',
    await sandbox.Ads.mount('interstitial', host, {}) === null);
  t('unknown zone yields null',
    await sandbox.Ads.mount('no-such-zone', host, {}) === null);
}

console.log('\nads — inline insertion only ever lands after a paragraph');
{
  const { sandbox } = makeWorld();
  await sandbox.Ads.init();
  const doc = sandbox.document;
  const article = doc.createElement('article');
  /* 40 nodes: paragraphs with data-p, plus headings/lists that must be skipped */
  for (let i = 0; i < 40; i++) {
    const isP = i % 5 !== 0;
    const n = doc.createElement(isP ? 'p' : (i % 10 === 0 ? 'h2' : 'ul'));
    if (isP) n.setAttribute('data-p', String(i));
    n.textContent = 'word '.repeat(60);
    article.appendChild(n);
  }
  const slots = await sandbox.Ads.injectInline(article, { chaptersRead: 20 });
  t('at least one inline slot placed', slots.length >= 1, String(slots.length));
  t('never exceeds the zone maxInsertions (2)', slots.length <= 2, String(slots.length));

  const kids = article.children;
  const adIdx = kids.map((n, i) => (n.className || '').includes('ad-inline') ? i : -1)
                    .filter(i => i >= 0);
  t('every ad has a paragraph immediately before it',
    adIdx.every(i => kids[i - 1] && kids[i - 1].tagName === 'P' &&
                     'data-p' in kids[i - 1].attrs),
    JSON.stringify(adIdx));
  t('no ad is the last child', adIdx.every(i => i < kids.length - 1));
  t('no two ads are adjacent',
    adIdx.every((v, i) => i === 0 || v - adIdx[i - 1] > 1), JSON.stringify(adIdx));
}

console.log('\nads — a short chapter is never interrupted');
{
  const { sandbox } = makeWorld();
  await sandbox.Ads.init();
  const doc = sandbox.document;
  const article = doc.createElement('article');
  for (let i = 0; i < 5; i++) {
    const p = doc.createElement('p');
    p.setAttribute('data-p', String(i));
    p.textContent = 'word '.repeat(80);
    article.appendChild(p);
  }
  const slots = await sandbox.Ads.injectInline(article, { chaptersRead: 20 });
  t('fewer than 6 paragraphs -> no inline ads', slots.length === 0, String(slots.length));
  t('article untouched', article.children.length === 5);
}

console.log('\nads — entitled readers get no inline ads either');
{
  const { sandbox } = makeWorld({ adFree: true });
  await sandbox.Ads.init();
  const doc = sandbox.document;
  const article = doc.createElement('article');
  for (let i = 0; i < 40; i++) {
    const p = doc.createElement('p');
    p.setAttribute('data-p', String(i));
    p.textContent = 'word '.repeat(60);
    article.appendChild(p);
  }
  const slots = await sandbox.Ads.injectInline(article, {});
  t('no inline slots', slots.length === 0);
  t('article length unchanged', article.children.length === 40);
}

console.log('\nads — grid insertion respects stride and cap');
{
  const { sandbox } = makeWorld();
  await sandbox.Ads.init();
  const doc = sandbox.document;
  const grid = doc.createElement('div');
  for (let i = 0; i < 30; i++) grid.appendChild(doc.createElement('article'));
  const slots = await sandbox.Ads.injectGrid(grid, { chaptersRead: 20 });
  t('cards get ads', slots.length >= 1, String(slots.length));
  t('respects maxInsertions (2)', slots.length <= 2, String(slots.length));
  const idx = grid.children.map((n, i) => (n.className || '').includes('ad-grid') ? i : -1)
                  .filter(i => i >= 0);
  t('first ad sits after the 6th card', idx[0] === 6, JSON.stringify(idx));
}

console.log('\nads — event log records the funnel');
{
  const { sandbox, logged } = makeWorld();
  await sandbox.Ads.init();
  const host = sandbox.document.createElement('div');
  host.clientWidth = 800;
  const funnelSlot = await sandbox.Ads.mount('reader-top', host, { chaptersRead: 20 });
  await funnelSlot.ready;
  const types = logged.map(l => l.type);
  t('logged a request', types.includes('request'), JSON.stringify(types));
  t('logged a render', types.includes('render'), JSON.stringify(types));
  t('logged a view (observeVisible fires immediately in the stub)',
    types.includes('view'), JSON.stringify(types));
  t('request precedes render',
    types.indexOf('request') < types.indexOf('render'));
  t('render carries the zone', logged.find(l => l.type === 'render').zone === 'reader-top');
}

console.log('\nads — destroyAll cleans up');
{
  const { sandbox } = makeWorld();
  await sandbox.Ads.init();
  const host = sandbox.document.createElement('div');
  host.clientWidth = 800;
  await sandbox.Ads.mount('reader-top', host, { chaptersRead: 20 });
  t('one live slot', sandbox.Ads.slots().length === 1);
  sandbox.Ads.destroyAll();
  t('no live slots', sandbox.Ads.slots().length === 0);
  t('node removed from the DOM', host.children.length === 0);
}

/* Regression: a slot destroyed before it ever filled used to leave `ready`
   pending forever, quietly hanging any caller that awaited it. */
console.log('\nads — a slot torn down before it fills still settles');
{
  const { sandbox } = makeWorld();
  await sandbox.Ads.init();
  const host = sandbox.document.createElement('div');
  host.clientWidth = 800;
  const slot = await sandbox.Ads.mount('reader-top', host, { chaptersRead: 20 });
  sandbox.Ads.destroyAll();
  const settled = await Promise.race([
    slot.ready.then(v => ({ ok: true, v })),
    new Promise(r => setTimeout(() => r({ ok: false }), 250))
  ]);
  t('ready resolves rather than hanging', settled.ok === true);
  t('resolves with no campaign', settled.v === null);
}

console.log('\nads — disabling ads in config is absolute');
{
  const { sandbox } = makeWorld({ mutateConfig: c => { c.ads.enabled = false; } });
  const r = await sandbox.Ads.init();
  t('init reports disabled', r.enabled === false);
  const host = sandbox.document.createElement('div');
  host.clientWidth = 800;
  t('mount yields null', await sandbox.Ads.mount('reader-top', host, {}) === null);
  const doc = sandbox.document;
  const article = doc.createElement('article');
  for (let i = 0; i < 40; i++) {
    const p = doc.createElement('p');
    p.setAttribute('data-p', String(i));
    p.textContent = 'word '.repeat(60);
    article.appendChild(p);
  }
  t('injectInline yields nothing', (await sandbox.Ads.injectInline(article, {})).length === 0);
}

console.log('\n' + (fail ? `✗ ${fail} failed, ${ok} passed` : `✓ all ${ok} assertions passed`));
process.exit(fail ? 1 : 0);
