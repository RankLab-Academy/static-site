#!/usr/bin/env node
/* ===================================================================
   Builds content/manifest.json — the single artefact the browser reads
   to know the entire library without any directory listing.

     node tools/build-manifest.mjs

   Discovery is purely file-system driven:
     content/<series>/series.json           → a series
     content/<series>/<book>/book.json      → a book
     content/<locale>/<series>/<book>/*.md  → a chapter (per locale)

   So publishing new content = dropping a folder tree in. Re-run this
   script (or let the browser fall back to runtime probing) and the site
   picks it up with no code change.
   =================================================================== */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const CONTENT = path.join(ROOT, 'content');

/* ---------- tiny YAML front-matter parser (flat scalars + arrays) --- */
function parseFrontMatter(raw) {
    if (!raw.startsWith('---')) return { data: {}, body: raw };
    const end = raw.indexOf('\n---', 3);
    if (end === -1) return { data: {}, body: raw };
    const block = raw.slice(4, end);
    const body = raw.slice(end + 4).replace(/^\n/, '');
    const data = {};
    for (const line of block.split('\n')) {
        const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
        if (!m) continue;
        let [, k, v] = m;
        v = v.trim();
        if (v === '') { data[k] = null; continue; }
        if (v.startsWith('[') && v.endsWith(']')) {
            data[k] = v.slice(1, -1).split(',').map((s) => unquote(s.trim())).filter(Boolean);
            continue;
        }
        data[k] = coerce(unquote(v));
    }
    return { data, body };
}
function unquote(s) {
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        return s.slice(1, -1).replace(/\\"/g, '"');
    }
    return s;
}
function coerce(v) {
    if (v === 'true') return true;
    if (v === 'false') return false;
    if (v === 'null') return null;
    if (/^-?\d+$/.test(v)) return Number(v);
    if (/^-?\d*\.\d+$/.test(v)) return Number(v);
    return v;
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const exists = (p) => fs.existsSync(p);

/* ---------- config + locales --------------------------------------- */
const config = readJson(path.join(CONTENT, 'config.json'));
const locales = config.i18n.locales.filter((l) => l.enabled !== false).map((l) => l.code);
const defaultLocale = config.i18n.defaultLocale;

/* ---------- discover series ---------------------------------------- */
const seriesDirs = fs.readdirSync(CONTENT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !locales.includes(e.name) && e.name !== 'schema')
    .map((e) => e.name)
    .filter((n) => exists(path.join(CONTENT, n, 'series.json')));

const manifest = {
    version: config.version,
    generated: new Date().toISOString(),
    defaultLocale,
    locales: config.i18n.locales,
    stats: { series: 0, books: 0, chapters: 0, words: 0, minutes: 0 },
    series: []
};

for (const sid of seriesDirs.sort()) {
    const sMeta = readJson(path.join(CONTENT, sid, 'series.json'));
    const seriesNode = {
        ...sMeta,
        path: `${config.content.root}/${sid}`,
        books: [],
        stats: { books: 0, chapters: 0, words: 0, minutes: 0 }
    };

    // Book order: explicit list in series.json, then any extra dirs found on disk.
    const declared = Array.isArray(sMeta.books) ? sMeta.books : [];
    const onDisk = fs.readdirSync(path.join(CONTENT, sid), { withFileTypes: true })
        .filter((e) => e.isDirectory() && exists(path.join(CONTENT, sid, e.name, 'book.json')))
        .map((e) => e.name);
    const bookIds = [...declared.filter((b) => onDisk.includes(b)), ...onDisk.filter((b) => !declared.includes(b))];

    for (const bid of bookIds) {
        const bDir = path.join(CONTENT, sid, bid);
        const bMeta = readJson(path.join(bDir, 'book.json'));

        const bookNode = {
            ...bMeta,
            series: sid,
            path: `${config.content.root}/${sid}/${bid}`,
            hasQuiz: exists(path.join(bDir, bMeta.quiz || 'quiz.json')),
            localesAvailable: [],
            chapters: [],
            stats: { chapters: 0, words: 0, minutes: 0 }
        };

        // Which chapter files exist? Declared order wins; otherwise sorted disk order
        // taken from the default locale (falling back to any locale present).
        const declaredFiles = (bMeta.chapters || []).map((c) => (typeof c === 'string' ? c : c.file));
        let files = declaredFiles;
        if (!files.length) {
            for (const loc of [defaultLocale, ...locales]) {
                const d = path.join(CONTENT, loc, sid, bid);
                if (exists(d)) { files = fs.readdirSync(d).filter((f) => f.endsWith('.md')).sort(); break; }
            }
        }

        for (const file of files) {
            const chapter = {
                file,
                id: file.replace(/\.md$/, ''),
                i18n: {},
                locales: []
            };

            for (const loc of locales) {
                const p = path.join(CONTENT, loc, sid, bid, file);
                if (!exists(p)) continue;
                const { data, body } = parseFrontMatter(fs.readFileSync(p, 'utf8'));
                const wc = data.words || (body.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
                chapter.locales.push(loc);
                chapter.i18n[loc] = {
                    title: data.title || chapter.id,
                    subtitle: data.subtitle || '',
                    words: wc,
                    minutes: data.minutes || Math.max(1, Math.round(wc / 210)),
                    src: `${config.content.root}/${loc}/${sid}/${bid}/${file}`
                };
                // Structural fields are locale-independent — first locale wins.
                chapter.type ??= data.type || 'chapter';
                chapter.part ??= data.part || 'part-1';
                if (data.chapter != null) chapter.number ??= data.chapter;
                chapter.order ??= data.order ?? files.indexOf(file);
                chapter.access ??= data.access || 'inherit';
                chapter.updated ??= data.updated || null;
            }

            if (!chapter.locales.length) continue;   // declared but not delivered yet
            const ref = chapter.i18n[defaultLocale] || chapter.i18n[chapter.locales[0]];
            chapter.words = ref.words;
            chapter.minutes = ref.minutes;
            bookNode.chapters.push(chapter);
            bookNode.stats.chapters++;
            bookNode.stats.words += ref.words;
            bookNode.stats.minutes += ref.minutes;
            for (const l of chapter.locales) {
                if (!bookNode.localesAvailable.includes(l)) bookNode.localesAvailable.push(l);
            }
        }

        bookNode.chapters.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

        // Derive status if the author left it unset.
        if (!bookNode.status) {
            bookNode.status = bookNode.stats.chapters > 2 ? 'available'
                : bookNode.stats.chapters ? 'preview' : 'upcoming';
        }

        seriesNode.books.push(bookNode);
        seriesNode.stats.books++;
        seriesNode.stats.chapters += bookNode.stats.chapters;
        seriesNode.stats.words += bookNode.stats.words;
        seriesNode.stats.minutes += bookNode.stats.minutes;
    }

    seriesNode.books.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    manifest.series.push(seriesNode);
    manifest.stats.series++;
    manifest.stats.books += seriesNode.stats.books;
    manifest.stats.chapters += seriesNode.stats.chapters;
    manifest.stats.words += seriesNode.stats.words;
    manifest.stats.minutes += seriesNode.stats.minutes;
}

manifest.series.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

const out = path.join(CONTENT, 'manifest.json');
fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

// Stamp config.generated so the browser can detect staleness.
config.generated = manifest.generated;
fs.writeFileSync(path.join(CONTENT, 'config.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');

const s = manifest.stats;
console.log(`manifest.json written`);
console.log(`  series   ${s.series}`);
console.log(`  books    ${s.books}`);
console.log(`  chapters ${s.chapters}`);
console.log(`  words    ${s.words.toLocaleString('en-US')}`);
console.log(`  reading  ~${Math.round(s.minutes / 60)}h ${s.minutes % 60}m`);
for (const ser of manifest.series) {
    console.log(`  · ${ser.id}: ${ser.stats.books} book(s), ${ser.stats.chapters} chapter(s)`);
}
