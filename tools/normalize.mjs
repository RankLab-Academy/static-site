#!/usr/bin/env node
/* ===================================================================
   Post-ingest normaliser for the English content tree.

     node tools/normalize.mjs [--dry]

   • Converts SHOUTED headings ("### 1. THE FUNDAMENTAL QUESTION") into
     Title Case, which the LLM sometimes produces from the Arabic.
   • Leaves acronyms (BCIA, BSN, LPN, AMN, DNA, OSI, AI, TCP/IP…) alone.
   • Never touches front-matter, body prose, code, or Arabic files.
   =================================================================== */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const EN = path.join(ROOT, 'content', 'en');
const DRY = process.argv.includes('--dry');

const KEEP = new Set([
    'BCIA', 'BSN', 'LPN', 'AMN', 'DNA', 'RNA', 'OSI', 'AI', 'TCP', 'IP', 'TCP/IP',
    'QCM', 'API', 'CPU', 'GPU', 'LLM', 'META-X', 'META-Ω', 'ATP', 'CRISPR', 'BMI', 'UX', 'SEO'
]);

const LOWER = new Set([
    'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor',
    'of', 'on', 'onto', 'or', 'over', 'per', 'the', 'to', 'up', 'via', 'with', 'is', 'it'
]);

function titleCaseWord(w, index) {
    // Split off leading/trailing punctuation & markdown emphasis
    const m = w.match(/^([^\p{L}\p{N}]*)([\p{L}\p{N}''/–-]*)([^\p{L}\p{N}]*)$/u);
    if (!m) return w;
    const [, pre, core, post] = m;
    if (!core) return w;
    if (KEEP.has(core.toUpperCase())) return pre + core.toUpperCase() + post;
    if (/^\d+$/.test(core)) return w;
    // Only rewrite if the core is entirely uppercase (i.e. shouted)
    if (core !== core.toUpperCase() || core.length < 2) return w;
    const lower = core.toLowerCase();
    const cased = index > 0 && LOWER.has(lower)
        ? lower
        // Capitalise after start, whitespace, slash or hyphen — but NOT after an
        // apostrophe, so "author's" does not become "Author'S".
        : lower.replace(/(^|[\s/–-])(\p{L})/gu, (s, a, b) => a + b.toUpperCase());
    return pre + cased + post;
}

function fixHeading(line) {
    const m = line.match(/^(#{1,6}\s+)(.*)$/);
    if (!m) return line;
    const [, hash, text] = m;
    // Require at least one shouted run of 4+ letters to act at all
    if (!/\p{Lu}{4,}/u.test(text)) return line;
    const words = text.split(/(\s+)/);
    // `li` counts only words that carry letters, so a leading enumerator such as
    // "1." or "§" does not consume position 0 and swallow the first real word.
    let li = 0;
    const out = words.map((w) => {
        if (/^\s+$/.test(w)) return w;
        const hasLetters = /\p{L}/u.test(w);
        const r = titleCaseWord(w, hasLetters ? li : -1);
        if (hasLetters) li++;
        return r;
    }).join('');
    return hash + out;
}

let changed = 0;
function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!e.name.endsWith('.md')) continue;

        const raw = fs.readFileSync(p, 'utf8');
        const fmEnd = raw.startsWith('---') ? raw.indexOf('\n---', 3) + 4 : 0;
        const head = raw.slice(0, fmEnd);
        const body = raw.slice(fmEnd);

        let inFence = false;
        const lines = body.split('\n').map((line) => {
            if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return line; }
            if (inFence) return line;
            return fixHeading(line);
        });
        const next = head + lines.join('\n');
        if (next !== raw) {
            changed++;
            console.log(`  ~ ${path.relative(ROOT, p)}`);
            if (!DRY) fs.writeFileSync(p, next, 'utf8');
        }
    }
}

if (!fs.existsSync(EN)) {
    console.error('content/en not found — run tools/ingest.mjs first.');
    process.exit(1);
}
walk(EN);
console.log(`${DRY ? '[dry] ' : ''}Normalised headings in ${changed} file(s).`);
