/* ===================================================================
   W5D Library — Markdown renderer (zero dependency)

   Purpose-built for the book corpus: headings, emphasis, blockquotes,
   lists, tables, fences, rules, links, images, footnotes, inline code —
   plus front-matter parsing and a heading index for the TOC.

   window.MD = {
     parse(raw)       -> { data, body }    front-matter split
     render(body, o)  -> { html, headings, paragraphs, words }
     inline(text)     -> html
     slug(text)       -> string
     stripMarkdown(t) -> plain text
   }
   =================================================================== */

(function () {
    'use strict';

    /* ---------------- escaping ---------------- */
    const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
    const escAttr = (s) => esc(s).replace(/\n/g, ' ');

    /* ---------------- front matter ---------------- */
    function parse(raw) {
        const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        if (!text.startsWith('---')) return { data: {}, body: text };
        const end = text.indexOf('\n---', 3);
        if (end === -1) return { data: {}, body: text };
        const block = text.slice(4, end);
        const body = text.slice(end + 4).replace(/^\n+/, '');
        const data = {};
        block.split('\n').forEach((line) => {
            const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
            if (!m) return;
            const k = m[1];
            const v = m[2].trim();
            if (v === '') { data[k] = null; return; }
            if (v.startsWith('[') && v.endsWith(']')) {
                data[k] = v.slice(1, -1).split(',')
                    .map((s) => coerce(unquote(s.trim())))
                    .filter((s) => s !== '');
                return;
            }
            data[k] = coerce(unquote(v));
        });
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

    /* ---------------- text helpers ---------------- */
    function stripMarkdown(t, opts) {
        const o = opts || {};
        let s = String(t || '')
            .replace(/```[\s\S]*?```/g, o.keepCode === false ? '' : ' ')
            .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/`([^`]*)`/g, '$1')
            .replace(/(\*\*\*|\*\*|\*|___|__|~~)/g, '')
            .replace(/<[^>]+>/g, '');
        if (o.blocks === false) return s.trim();
        s = s
            .replace(/^\s{0,3}#{1,6}\s+/gm, '')      // ATX headings
            .replace(/^\s{0,3}>\s?/gm, '')            // blockquote markers
            .replace(/^\s{0,3}([-*_])\s*(?:\1\s*){2,}$/gm, '')  // thematic breaks
            .replace(/^\s{0,3}[-*+]\s+/gm, '')        // bullets
            .replace(/^\s{0,3}\d+[.)]\s+/gm, '')      // ordered markers
            .replace(/^\s*\|/gm, '')                  // table pipes (leading)
            .replace(/\|/g, ' ');
        return s.trim();
    }

    function slug(text) {
        return stripMarkdown(text, { blocks: false })
            .toLowerCase()
            // Arabic diacritics carry no identity for anchors — drop them so
            // fully-vocalised and bare spellings resolve to the same slug.
            .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
            .replace(/[^\p{L}\p{N}\s-]/gu, '')
            .trim()
            .replace(/\s+/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 80) || 'section';
    }

    /* ---------------- inline pass ---------------- */
    function inline(src) {
        let s = esc(src);

        // Inline code first, so its contents survive every later rule untouched.
        const codes = [];
        s = s.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (m, ticks, body) => {
            codes.push(body.trim());
            return `\u0000C${codes.length - 1}\u0000`;
        });

        // Images, then links (order matters: ![]() must win over []()).
        s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g,
            (m, alt, url, title) =>
                `<img src="${escAttr(url)}" alt="${escAttr(alt)}" loading="lazy" decoding="async"${title ? ` title="${escAttr(title)}"` : ''}>`);

        s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (m, label, url, title) => {
            const external = /^https?:\/\//i.test(url);
            const rel = external ? ' target="_blank" rel="noopener noreferrer"' : '';
            return `<a href="${escAttr(url)}"${title ? ` title="${escAttr(title)}"` : ''}${rel}>${label}</a>`;
        });

        // Bare URLs
        s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>()]+)/g,
            (m, pre, url) => `${pre}<a href="${escAttr(url)}" target="_blank" rel="noopener noreferrer">${url}</a>`);

        // Emphasis — longest markers first
        s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
        s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        s = s.replace(/(^|[^\w*])\*([^*\n]+)\*(?![\w*])/g, '$1<em>$2</em>');
        s = s.replace(/___([^_]+)___/g, '<strong><em>$1</em></strong>');
        s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
        s = s.replace(/(^|[^\w_])_([^_\n]+)_(?![\w_])/g, '$1<em>$2</em>');
        s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
        s = s.replace(/==([^=]+)==/g, '<mark>$1</mark>');

        // Footnote references
        s = s.replace(/\[\^([^\]]+)\]/g, (m, id) =>
            `<sup class="md-fnref" id="fnref-${escAttr(id)}"><a href="#fn-${escAttr(id)}">${esc(id)}</a></sup>`);

        // Typographic niceties
        s = s.replace(/(\s|^)&quot;([^&]+)&quot;/g, '$1&ldquo;$2&rdquo;');
        s = s.replace(/---/g, '&mdash;');

        // Hard line breaks
        s = s.replace(/(?: {2,}|\\)\n/g, '<br>\n');

        // Restore code spans
        s = s.replace(/\u0000C(\d+)\u0000/g, (m, i) => `<code class="md-code">${codes[Number(i)]}</code>`);
        return s;
    }

    /* ---------------- block renderer ---------------- */
    function render(body, opts) {
        const o = Object.assign({
            headingBase: 2,        // demote H1 -> H2 so the page keeps a single H1
            headingIds: true,
            collectHeadings: true,
            paragraphMarks: true,  // data-p index drives ad insertion + preview cuts
            allowHtml: true
        }, opts || {});

        const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
        const out = [];
        const headings = [];
        const footnotes = [];
        const usedIds = new Set();
        let paragraphs = 0;
        let i = 0;

        const uid = (base) => {
            let id = base;
            let n = 2;
            while (usedIds.has(id)) id = `${base}-${n++}`;
            usedIds.add(id);
            return id;
        };

        const isBlockStart = (l) =>
            /^\s*(#{1,6}\s|>|```|~~~|([-*+]|\d+[.)])\s|\[\^[^\]]+\]:)/.test(l) ||
            /^\s*([-*_])(\s*\1){2,}\s*$/.test(l) ||
            /^\s*<\/?(div|details|summary|figure|figcaption|iframe|section|aside|table|hr|p)\b/i.test(l);

        while (i < lines.length) {
            const line = lines[i];

            if (!line.trim()) { i++; continue; }

            /* fenced code */
            const fence = line.match(/^\s*(`{3,}|~{3,})\s*([\w+#-]*)\s*$/);
            if (fence) {
                const ch = fence[1][0];
                const lang = fence[2] || '';
                const buf = [];
                i++;
                const closer = new RegExp(`^\\s*${ch === '`' ? '`' : '~'}{3,}\\s*$`);
                while (i < lines.length && !closer.test(lines[i])) buf.push(lines[i++]);
                i++;
                out.push(`<pre class="md-pre"${lang ? ` data-lang="${escAttr(lang)}"` : ''}><code${lang ? ` class="language-${escAttr(lang)}"` : ''}>${esc(buf.join('\n'))}</code></pre>`);
                continue;
            }

            /* raw HTML passthrough — the Arabic sources use <div dir="rtl"> wrappers */
            if (o.allowHtml && /^\s*<\/?(div|details|summary|figure|figcaption|iframe|section|aside|table|thead|tbody|tr|td|th|hr|br|img|p|span|small|kbd)\b/i.test(line)) {
                out.push(line);
                i++;
                continue;
            }

            /* horizontal rule */
            if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
                out.push('<hr class="md-hr">');
                i++;
                continue;
            }

            /* ATX heading */
            const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
            if (h) {
                const rawLevel = h[1].length;
                const text = h[2];
                const level = Math.min(6, rawLevel + (o.headingBase - 1));
                const id = o.headingIds ? uid(slug(text)) : '';
                if (o.collectHeadings && rawLevel <= 3) {
                    headings.push({ level: rawLevel, text: stripMarkdown(text), id });
                }
                out.push(`<h${level}${id ? ` id="${id}"` : ''} class="md-h md-h${rawLevel}">${inline(text)}</h${level}>`);
                i++;
                continue;
            }

            /* setext heading */
            if (i + 1 < lines.length && /^\s*(=+|-{2,})\s*$/.test(lines[i + 1]) && line.trim() && !isBlockStart(line)) {
                const rawLevel = lines[i + 1].trim()[0] === '=' ? 1 : 2;
                const level = Math.min(6, rawLevel + (o.headingBase - 1));
                const id = o.headingIds ? uid(slug(line)) : '';
                if (o.collectHeadings) headings.push({ level: rawLevel, text: stripMarkdown(line), id });
                out.push(`<h${level}${id ? ` id="${id}"` : ''} class="md-h md-h${rawLevel}">${inline(line.trim())}</h${level}>`);
                i += 2;
                continue;
            }

            /* blockquote */
            if (/^\s*>/.test(line)) {
                const buf = [];
                while (i < lines.length && /^\s*>/.test(lines[i])) {
                    buf.push(lines[i].replace(/^\s*>\s?/, ''));
                    i++;
                }
                const inner = render(buf.join('\n'), Object.assign({}, o, {
                    collectHeadings: false, headingIds: false, paragraphMarks: false
                }));
                // A trailing em-dash line is an attribution -> render as a pull quote.
                const last = (buf[buf.length - 1] || '').trim();
                const cited = /^(—|--|&mdash;)/.test(last);
                out.push(`<blockquote class="md-quote${cited ? ' md-quote-cited' : ''}">${inner.html}</blockquote>`);
                continue;
            }

            /* footnote definition */
            const fn = line.match(/^\[\^([^\]]+)\]:\s*(.*)$/);
            if (fn) {
                const buf = [fn[2]];
                i++;
                while (i < lines.length && /^\s{2,}\S/.test(lines[i])) buf.push(lines[i++].trim());
                footnotes.push({ id: fn[1], html: inline(buf.join(' ')) });
                continue;
            }

            /* table */
            if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/.test(lines[i + 1])) {
                const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
                const header = cells(line);
                const align = cells(lines[i + 1]).map((c) =>
                    /^:-+:$/.test(c) ? 'center' : /^-+:$/.test(c) ? 'right' : /^:-+$/.test(c) ? 'left' : '');
                i += 2;
                const rows = [];
                while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
                const th = header.map((c, n) => `<th${align[n] ? ` style="text-align:${align[n]}"` : ''}>${inline(c)}</th>`).join('');
                const tb = rows.map((r) =>
                    `<tr>${r.map((c, n) => `<td${align[n] ? ` style="text-align:${align[n]}"` : ''}>${inline(c)}</td>`).join('')}</tr>`
                ).join('');
                out.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></div>`);
                continue;
            }

            /* list */
            if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
                const block = [];
                while (i < lines.length) {
                    const l = lines[i];
                    if (/^\s*([-*+]|\d+[.)])\s+/.test(l) || /^\s{2,}\S/.test(l)) { block.push(l); i++; continue; }
                    if (!l.trim() && i + 1 < lines.length && /^(\s*([-*+]|\d+[.)])\s+|\s{2,}\S)/.test(lines[i + 1])) {
                        block.push('');
                        i++;
                        continue;
                    }
                    break;
                }
                out.push(renderList(block, o));
                continue;
            }

            /* paragraph */
            const buf = [];
            while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++]);
            if (!buf.length) { out.push(inline(line)); i++; continue; }
            const idx = paragraphs++;
            out.push(`<p class="md-p"${o.paragraphMarks ? ` data-p="${idx}"` : ''}>${inline(buf.join('\n'))}</p>`);
        }

        if (footnotes.length) {
            out.push(`<section class="md-footnotes"><hr><ol>${footnotes.map((f) =>
                `<li id="fn-${escAttr(f.id)}">${f.html} <a class="md-fnback" href="#fnref-${escAttr(f.id)}" aria-label="Back to reference">&#8617;</a></li>`
            ).join('')}</ol></section>`);
        }

        const words = (stripMarkdown(body).match(/[\p{L}\p{N}'’-]+/gu) || []).length;
        return { html: out.join('\n'), headings, paragraphs, words };
    }

    /* ---------------- nested lists ---------------- */
    function renderList(block, o) {
        const first = block.find((l) => /^\s*([-*+]|\d+[.)])\s+/.test(l)) || '';
        const baseIndent = (first.match(/^\s*/) || [''])[0].length;
        const ordered = /^\s*\d+[.)]\s+/.test(first);
        const startAt = ordered ? Number((first.match(/^\s*(\d+)/) || [, '1'])[1]) : null;

        const items = [];
        let current = null;
        for (const raw of block) {
            const m = raw.match(/^(\s*)([-*+]|\d+[.)])\s+([\s\S]*)$/);
            const indent = (raw.match(/^\s*/) || [''])[0].length;
            if (m && indent <= baseIndent + 1) {
                if (current) items.push(current);
                current = { lines: [m[3]], nested: [] };
            } else if (current) {
                if (!raw.trim()) { current.nested.push(''); continue; }
                if (indent > baseIndent + 1) current.nested.push(raw.slice(baseIndent + 2));
                else current.lines.push(raw.trim());
            }
        }
        if (current) items.push(current);

        const html = items.map((it) => {
            let text = it.lines.join(' ').trim();
            const task = text.match(/^\[([ xX])\]\s*(.*)$/);
            const nestedHasList = it.nested.some((l) => /^\s*([-*+]|\d+[.)])\s+/.test(l));
            const nested = nestedHasList
                ? renderList(it.nested, o)
                : it.nested.filter((l) => l.trim()).length
                    ? `<p class="md-p md-li-p">${inline(it.nested.join(' ').trim())}</p>`
                    : '';
            if (task) {
                const done = task[1].toLowerCase() === 'x';
                return `<li class="md-task"><input type="checkbox" disabled${done ? ' checked' : ''}> ${inline(task[2])}${nested}</li>`;
            }
            return `<li>${inline(text)}${nested}</li>`;
        }).join('');

        return ordered
            ? `<ol class="md-ol"${startAt && startAt !== 1 ? ` start="${startAt}"` : ''}>${html}</ol>`
            : `<ul class="md-ul">${html}</ul>`;
    }

    window.MD = { parse, render, inline, slug, stripMarkdown, esc };
})();
