#!/usr/bin/env node
/* ===================================================================
   Ingest the uploaded Arabic markdown sources into the canonical
   content tree, translating each into English with the LLM proxy.

     node tools/ingest.mjs            # ar + en (translate missing en)
     node tools/ingest.mjs --ar-only  # copy Arabic only, no LLM calls
     node tools/ingest.mjs --force    # re-translate even if en exists

   Output: content/<locale>/<series>/<book>/<file>.md  with YAML
   front-matter that the browser-side loader parses.
   =================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import { SRC_DIR, BOOKS } from './content-map.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CONTENT = path.join(ROOT, 'content');
const argv = process.argv.slice(2);
const AR_ONLY = argv.includes('--ar-only');
const FORCE = argv.includes('--force');
const CONCURRENCY = Number(process.env.INGEST_CONCURRENCY || 4);

const API_KEY = process.env.GSK_TOKEN || process.env.OPENAI_API_KEY;
const BASE_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const MODEL = process.env.INGEST_MODEL || 'gpt-5-mini';

/* ------------------------------------------------------------------ */
/* helpers                                                            */
/* ------------------------------------------------------------------ */

function yamlEscape(v) {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[:#\-'"\[\]{}&*?|>%@`]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s;
}

function frontMatter(obj) {
    const lines = ['---'];
    for (const [k, v] of Object.entries(obj)) {
        if (v === undefined || v === null || v === '') continue;
        if (Array.isArray(v)) {
            lines.push(`${k}: [${v.map((x) => yamlEscape(x)).join(', ')}]`);
        } else {
            lines.push(`${k}: ${yamlEscape(v)}`);
        }
    }
    lines.push('---', '');
    return lines.join('\n');
}

/** Strip the wrapping <div dir="rtl"> and any leading duplicate H1 title. */
function cleanBody(raw) {
    let s = raw.replace(/^\uFEFF/, '');
    s = s.replace(/<div\s+dir=["']rtl["']\s*>\s*/gi, '');
    s = s.replace(/\s*<\/div>\s*$/i, '');
    return s.trim() + '\n';
}

function words(s) {
    return (s.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
}

/* ------------------------------------------------------------------ */
/* translation                                                        */
/* ------------------------------------------------------------------ */

const SYSTEM_PROMPT = `You are a scholarly translator rendering classical-register Arabic scientific philosophy into precise, dignified English.

RULES
1. Translate the Arabic markdown into English. Output ONLY the translated markdown — no preamble, no code fences, no commentary.
2. Preserve markdown structure exactly: heading levels, blockquotes, tables, lists, bold/italic, horizontal rules, numbering.
3. Keep Latin technical acronyms as-is: BCIA, BSN, LPN, AMN, Meta-X, Meta-Ω, DNA, OSI, TCP/IP, AI.
4. Arabic-Indic numerals (١٢٣…) become Western numerals (123…).
5. Qur'anic verses inside blockquotes: give a respectful English rendering, keep the surah/verse citation line.
6. The author's name مَاهِر renders as "Maher".
7. Register: formal, essayistic, confident — the voice of a founding treatise, not a textbook. Do not simplify, summarise, or omit any paragraph.
8. Preserve every horizontal rule (---) and every section number heading.`;

async function translate(text, meta) {
    const res = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${API_KEY}`
        },
        body: JSON.stringify({
            model: MODEL,
            messages: [
                { role: 'system', content: SYSTEM_PROMPT },
                {
                    role: 'user',
                    content: `Document: ${meta.title}\nSubtitle: ${meta.subtitle || ''}\nType: ${meta.type}\n\n--- ARABIC MARKDOWN ---\n${text}`
                }
            ]
        })
    });
    if (!res.ok) {
        const body = await res.text();
        throw new Error(`LLM ${res.status}: ${body.slice(0, 300)}`);
    }
    const json = await res.json();
    let out = json.choices?.[0]?.message?.content || '';
    out = out.replace(/^\s*```(?:markdown|md)?\s*\n/i, '').replace(/\n```\s*$/i, '');
    return out.trim() + '\n';
}

/* ------------------------------------------------------------------ */
/* main                                                               */
/* ------------------------------------------------------------------ */

const tasks = [];

for (const book of BOOKS) {
    for (const f of book.files) {
        const srcPath = path.join(SRC_DIR, f.src);
        if (!fs.existsSync(srcPath)) {
            console.warn(`  ! missing source: ${f.src}`);
            continue;
        }
        const raw = cleanBody(fs.readFileSync(srcPath, 'utf8'));
        for (const locale of AR_ONLY ? ['ar'] : ['ar', 'en']) {
            const outDir = path.join(CONTENT, locale, book.series, book.book);
            const outPath = path.join(outDir, f.out);
            tasks.push({ book, f, raw, locale, outDir, outPath });
        }
    }
}

let done = 0;
const total = tasks.length;

async function runTask(t) {
    const { book, f, raw, locale, outDir, outPath } = t;
    fs.mkdirSync(outDir, { recursive: true });

    const meta = f[locale] || f.en;
    let body;

    if (locale === 'ar') {
        body = raw;
    } else if (!FORCE && fs.existsSync(outPath) && fs.readFileSync(outPath, 'utf8').length > 400) {
        console.log(`  = skip (exists) ${locale}/${book.series}/${book.book}/${f.out}`);
        done++;
        return;
    } else {
        process.stdout.write(`  → translating ${book.series}/${book.book}/${f.out} …\n`);
        body = await translate(raw, { ...meta, type: f.type });
    }

    const fm = frontMatter({
        id: f.out.replace(/\.md$/, ''),
        title: meta.title,
        subtitle: meta.subtitle,
        type: f.type,
        part: f.part,
        chapter: f.chapter,
        order: f.order,
        access: f.access || 'free',
        locale,
        dir: locale === 'ar' ? 'rtl' : 'ltr',
        author: locale === 'ar' ? 'مَاهِر' : 'Maher',
        words: words(body),
        minutes: Math.max(1, Math.round(words(body) / 210)),
        source: f.src,
        updated: new Date().toISOString().slice(0, 10)
    });

    fs.writeFileSync(outPath, fm + body, 'utf8');
    done++;
    console.log(`  ✓ [${done}/${total}] ${locale}/${book.series}/${book.book}/${f.out}`);
}

async function pool(items, n, fn) {
    const queue = [...items];
    const workers = Array.from({ length: n }, async () => {
        while (queue.length) {
            const item = queue.shift();
            try { await fn(item); } catch (e) { console.error(`  ✗ ${item.locale}/${item.f.out}: ${e.message}`); }
        }
    });
    await Promise.all(workers);
}

console.log(`Ingesting ${total} file(s)  (model: ${MODEL}, concurrency: ${CONCURRENCY})`);
await pool(tasks, CONCURRENCY, runTask);
console.log('Done.');
