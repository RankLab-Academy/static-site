#!/usr/bin/env node
/* ===================================================================
   Scaffolds content/<series>/<book>/book.json for the demo corpus.
   Idempotent: writes only when the file is absent, unless --force.

     node tools/scaffold-books.mjs [--force]

   The gate ladder used here is the demo of the "free → premium" model:
     book 1  → free
     book 2  → affiliate  (N referrals)
     book 3  → quiz       (min score on the previous book)
     book 4+ → paid       (Binance Pay) / bundle
   =================================================================== */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const CONTENT = path.join(ROOT, 'content');
const FORCE = process.argv.includes('--force');

/* ------------------------------------------------------------------ */

const META_X = [
    {
        id: 'book-04-systems-engineering', number: 4, slug: 'systems-engineering',
        gate: { gate: 'affiliate', threshold: 3, reason: 'Invite three readers and this volume opens.' },
        grad: ['#0f766e', '#22d3ee'], icon: 'solar:widget-5-bold-duotone',
        en: {
            title: 'Systems Engineering', subtitle: 'From the part to the whole',
            description: 'Teaches the reader to stop seeing things as scattered singulars and to see composed bodies instead — with organs, functions, boundaries, feedback, failure points and points of strength. The passage from the science of components to the jurisprudence of whole construction.',
            keywords: ['systems thinking', 'feedback', 'distributed systems', 'observability', 'resilience']
        },
        ar: {
            title: 'هِنْدَسَةُ الأَنْظِمَة', subtitle: 'مِنَ الجُزْءِ إِلَى الكُلّ',
            description: 'يُعَلِّمُ القَارِئَ أَنْ لَا يَرَى الأَشْيَاءَ مُفْرَدَاتٍ مَبْعُوثَة، بَلْ أَجْسَادًا مُرَكَّبَةً، لَهَا أَعْضَاءٌ وَوَظَائِفُ وَحُدُودٌ وَتَغْذِيَةٌ رَاجِعَة.',
            keywords: ['تفكير الأنظمة', 'التغذية الراجعة', 'الأنظمة الموزعة', 'المرونة']
        }
    },
    {
        id: 'book-05-artificial-intelligence', number: 5, slug: 'artificial-intelligence',
        gate: { gate: 'quiz', threshold: 70, dependsOn: 'meta-x/book-04-systems-engineering', reason: 'Score 70% or more on the Systems Engineering assessment.' },
        grad: ['#4338ca', '#818cf8'], icon: 'solar:cpu-bolt-bold-duotone',
        en: {
            title: 'Artificial Intelligence', subtitle: 'From inference to learning',
            description: 'Artificial intelligence is not merely a tool that produces answers; it is a question about the nature of understanding itself. From the logic of search to the horizon of large models and embodied intelligence — without blind glorification or convulsive rejection.',
            keywords: ['search', 'inference', 'machine learning', 'large models', 'embodied intelligence']
        },
        ar: {
            title: 'الذَّكَاءُ الِاصْطِنَاعِيّ', subtitle: 'مِنَ الِاسْتِدْلَالِ إِلَى التَّعَلُّم',
            description: 'لَيْسَ الذَّكَاءُ الِاصْطِنَاعِيُّ مُجَرَّدَ أَدَاةٍ تُنْتِجُ إِجَابَات، بَلْ هُوَ سُؤَالٌ فِي طَبِيعَةِ الفَهْمِ نَفْسِه.',
            keywords: ['البحث', 'الاستدلال', 'تعلم الآلة', 'النماذج الكبيرة']
        }
    },
    {
        id: 'book-06-data-and-knowledge', number: 6, slug: 'data-and-knowledge',
        gate: { gate: 'paid', price: 9, compareAt: 15, reason: 'One-time purchase, paid in crypto through Binance Pay.' },
        grad: ['#065f46', '#34d399'], icon: 'solar:database-bold-duotone',
        en: {
            title: 'Data and Knowledge', subtitle: 'From the raw trace to insight',
            description: 'Data is not silent matter but a store of traces awaiting someone who understands its language. Knowledge is not an abundance of tables but the good ordering of significance. The bridge from collection to meaning.',
            keywords: ['data engineering', 'knowledge graphs', 'semantics', 'privacy', 'insight']
        },
        ar: {
            title: 'البَيَانَاتُ وَالمَعْرِفَة', subtitle: 'مِنَ الخَامِ إِلَى البَصِيرَة',
            description: 'البَيَانَاتُ لَيْسَتْ مَادَّةً صَامِتَة، بَلْ مَخْزُونُ أَثَرٍ يَنْتَظِرُ مَنْ يَفْهَمُ لُغَتَه. وَالمَعْرِفَةُ لَيْسَتْ كَثْرَةَ الجَدَاوِلِ، بَلْ حُسْنَ تَرْتِيبِ الدَّلَالَة.',
            keywords: ['هندسة البيانات', 'المعرفة', 'الدلالة', 'الخصوصية']
        }
    },
    {
        id: 'book-07-language-of-the-cell', number: 7, slug: 'language-of-the-cell',
        gate: { gate: 'paid', price: 12, compareAt: 19, reason: 'One-time purchase, paid in crypto through Binance Pay.' },
        grad: ['#7c2d12', '#fb923c'], icon: 'solar:test-tube-bold-duotone',
        en: {
            title: 'The Language of the Cell', subtitle: 'An introduction to molecular biology',
            description: 'If the computer reads code, the cell reads life. How information is stored in the gene, how it is read, how it is translated, and how it becomes structure, function and moving life in a growing body.',
            keywords: ['molecular biology', 'DNA', 'transcription', 'translation', 'gene expression']
        },
        ar: {
            title: 'لُغَةُ الخَلِيَّة', subtitle: 'مُقَدِّمَةٌ فِي البِيُولُوجْيَا الجُزَيْئِيَّة',
            description: 'إِذَا كَانَ الحَاسُوبُ يَقْرَأُ الرَّمْزَ، فَإِنَّ الخَلِيَّةَ تَقْرَأُ الحَيَاة. كَيْفَ تُخَزَّنُ المَعْلُومَةُ فِي الجِين، وَكَيْفَ تُقْرَأُ وَتُتَرْجَم.',
            keywords: ['البيولوجيا الجزيئية', 'الجين', 'النسخ', 'الترجمة']
        }
    },
    {
        id: 'book-08-biological-systems', number: 8, slug: 'biological-systems',
        gate: { gate: 'bundle', bundles: ['series-meta-x', 'library-pass'], price: 14, reason: 'Included in the Meta-X series bundle or the full library pass.' },
        grad: ['#166534', '#4ade80'], icon: 'solar:leaf-bold-duotone',
        en: {
            title: 'Biological Systems', subtitle: 'From the gene to the network',
            description: 'After the biological code comes the question of greater composition: how do genes and molecules become networks, pathways, tissues and interlocking systems? Here the passage from the science of the part to the jurisprudence of the whole of life truly begins.',
            keywords: ['systems biology', 'networks', 'pathways', 'modelling', 'emergence']
        },
        ar: {
            title: 'الأَنْظِمَةُ الحَيَوِيَّة', subtitle: 'مِنَ الجِينِ إِلَى الشَّبَكَة',
            description: 'بَعْدَ فَهْمِ الرَّمْزِ الحَيَوِيّ، يَأْتِي سُؤَالُ التَّرْكِيبِ الأَعْظَم: كَيْفَ تَتَحَوَّلُ الجِيناتُ إِلَى شَبَكَاتٍ وَمَسَارَاتٍ وَأَنْسِجَة؟',
            keywords: ['بيولوجيا الأنظمة', 'الشبكات', 'المسارات', 'الظهور']
        }
    },
    {
        id: 'book-09-bcia-engineering', number: 9, slug: 'bcia-engineering',
        gate: { gate: 'bundle', bundles: ['series-meta-x', 'library-pass'], price: 18, reason: 'Included in the Meta-X series bundle or the full library pass.' },
        grad: ['#5b21b6', '#c084fc'], icon: 'solar:cpu-bold-duotone',
        en: {
            title: 'BCIA Engineering', subtitle: 'Computation when it reads life and serves it',
            description: 'The volume that gathers every thread of the series: computer, programming, mathematics, systems, intelligence, data, the language of the cell and biological networks. Here BCIA is not an ornamented slogan but a field with concepts, languages, constraints and an engineering architecture.',
            keywords: ['BCIA', 'bio-interfaces', 'living substrate', 'engineering architecture', 'governance']
        },
        ar: {
            title: 'هِنْدَسَةُ BCIA', subtitle: 'الحَوْسَبَةُ حِينَ تَقْرَأُ الحَيَاةَ وَتَخْدُمُهَا',
            description: 'الكِتَابُ الَّذِي يَجْمَعُ خُيُوطَ السِّلْسِلَةِ كُلِّهَا. هُنَا لَا تَكُونُ BCIA شِعَارًا مُجَمَّلًا، بَلْ حَقْلًا مَعْرِفِيًّا لَهُ مَفَاهِيمُهُ وَلُغَاتُهُ وَضَوَابِطُه.',
            keywords: ['BCIA', 'الواجهات الحيوية', 'الركيزة الحية', 'الحوكمة']
        }
    },
    {
        id: 'book-10-ethics-of-cognitive-power', number: 10, slug: 'ethics-of-cognitive-power',
        gate: { gate: 'quiz', threshold: 80, dependsOn: 'meta-x/book-09-bcia-engineering', reason: 'The capstone opens only to readers who scored 80% or more on BCIA Engineering.' },
        grad: ['#831843', '#f472b6'], icon: 'solar:scale-bold-duotone',
        en: {
            title: 'The Ethics of Cognitive Power', subtitle: 'The human being in the age of living technology',
            description: 'The ordering summit of the whole level: a book on limits, responsibility, and what it means for a human being to hold an ever-increasing capacity to read, design and direct. Not an apologetic appendix but a structural part without which the series does not complete.',
            keywords: ['ethics', 'responsibility', 'human dignity', 'governance', 'limits']
        },
        ar: {
            title: 'أَخْلَاقُ القُوَّةِ المَعْرِفِيَّة', subtitle: 'الإِنْسَانُ فِي عَصْرِ التِّقَانَةِ الحَيَّة',
            description: 'القِمَّةُ النَّاظِمَةُ لِلْمُسْتَوَى كُلِّه: كِتَابٌ فِي الحُدُودِ وَالمَسْؤُولِيَّةِ وَمَعْنَى أَنْ يَمْلِكَ الإِنْسَانُ قُدْرَةً مُتَزَايِدَةً عَلَى القِرَاءَةِ وَالتَّصْمِيمِ وَالتَّوْجِيه.',
            keywords: ['الأخلاق', 'المسؤولية', 'كرامة الإنسان', 'الحوكمة']
        }
    }
];

const OMEGA = [
    {
        id: 'book-01-philosophy-of-digital-science', number: 1, slug: 'philosophy-of-digital-science',
        gate: { gate: 'free', reason: 'The opening critical volume is open to everyone.' },
        grad: ['#7c2d12', '#f59e0b'], icon: 'solar:atom-bold-duotone',
        en: {
            title: 'The Philosophy of Digital Science', subtitle: 'A critique and deepening of the first three Meta-X books',
            description: 'Looks philosophically and critically at the computer, programming and mathematics. What is the reality of computation? Is programming thought or industry? And how justified is calling mathematics “the language of truth”?',
            keywords: ['philosophy of computation', 'critique', 'epistemology', 'mathematics']
        },
        ar: {
            title: 'فَلْسَفَةُ العِلْمِ الرَّقْمِيِّ', subtitle: 'نَقْدٌ وَتَعْمِيقٌ لِكُتُبِ Meta-X الثَّلَاثَةِ الأُولَى',
            description: 'يَنْظُرُ فِي الحَاسُوبِ وَالبَرْمَجَةِ وَالرِّيَاضِيَّاتِ نَظَرَةً فَلْسَفِيَّةً نَقْدِيَّة: فَمَا حَقِيقَةُ الحِسَاب؟ وَهَلِ البَرْمَجَةُ فِكْرٌ أَمْ صِنَاعَة؟',
            keywords: ['فلسفة الحساب', 'النقد', 'المعرفة', 'الرياضيات']
        }
    },
    {
        id: 'book-02-philosophy-of-systems-and-intelligence', number: 2, slug: 'philosophy-of-systems-and-intelligence',
        gate: { gate: 'affiliate', threshold: 5, reason: 'Invite five readers and this volume opens.' },
        grad: ['#9a3412', '#fbbf24'], icon: 'solar:graph-up-bold-duotone',
        en: {
            title: 'The Philosophy of Systems and Intelligence', subtitle: 'A critique and deepening of the three middle Meta-X books',
            description: 'Scrutinises the premises of the age of intelligent systems. What is the reality of a system? What separates simulating understanding from possessing it? And what do data do to truth?',
            keywords: ['emergence', 'feedback', 'philosophy of AI', 'data and truth']
        },
        ar: {
            title: 'فَلْسَفَةُ الأَنْظِمَةِ وَالذَّكَاء', subtitle: 'نَقْدٌ وَتَعْمِيقٌ لِكُتُبِ Meta-X الثَّلَاثَةِ الوُسْطَى',
            description: 'تَمْحِيصُ مُقَدَّمَاتِ عَصْرِ الأَنْظِمَةِ الذَّكِيَّة: مَا حَقِيقَةُ النِّظَام؟ وَمَا الفَرْقُ بَيْنَ مُحَاكَاةِ الفَهْمِ وَامْتِلَاكِه؟',
            keywords: ['الظهور', 'التغذية الراجعة', 'فلسفة الذكاء', 'البيانات والحقيقة']
        }
    },
    {
        id: 'book-03-philosophy-of-life-and-ethics-of-destiny', number: 3, slug: 'philosophy-of-life-and-ethics-of-destiny',
        gate: { gate: 'paid', price: 19, compareAt: 29, reason: 'One-time purchase, paid in crypto through Binance Pay.' },
        grad: ['#7f1d1d', '#fca5a5'], icon: 'solar:heart-pulse-bold-duotone',
        en: {
            title: 'The Philosophy of Life and the Ethics of Destiny', subtitle: 'A critique and deepening of the last four Meta-X books',
            description: 'The gravest review: the volumes that touch life itself. Is life an information system, or is the living greater than every theory? Here critique is no longer a theoretical luxury but a necessity of destiny.',
            keywords: ['philosophy of life', 'reductionism', 'bioethics', 'destiny', 'dignity']
        },
        ar: {
            title: 'فَلْسَفَةُ الحَيَاةِ وَأَخْلَاقِيَّاتُ المَصِير', subtitle: 'نَقْدٌ وَتَعْمِيقٌ لِكُتُبِ Meta-X الأَرْبَعَةِ الأُخْرَى',
            description: 'أَخْطَرُ المُرَاجَعَات: تِلْكَ الَّتِي تُلَامِسُ الحَيَاةَ نَفْسَهَا. هَلِ الحَيَاةُ نِظَامُ مَعْلُومَةٍ أَمْ أَنَّ الحَيَّ أَعْظَمُ مِنْ كُلِّ نَظَرِيَّة؟',
            keywords: ['فلسفة الحياة', 'الاختزال', 'أخلاق الأحياء', 'المصير']
        }
    }
];

/* ------------------------------------------------------------------ */

function chaptersOf(series, book) {
    const dir = path.join(CONTENT, 'en', series, book);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => ({ file: f }));
}

function overviewPart() {
    return [{
        id: 'front',
        kind: 'front-matter',
        i18n: {
            en: { title: 'Front matter', summary: 'Overview, ethical covenant and the chapter map.' },
            ar: { title: 'الافْتِتَاحِيَّة', summary: 'التَّعْرِيف، وَالعَهْدُ الأَخْلَاقِيّ، وَخَارِطَةُ الفُصُول.' }
        }
    }];
}

function build(seriesId, b, status) {
    return {
        id: b.id,
        series: seriesId,
        order: b.number,
        number: b.number,
        code: `${seriesId === 'meta-x' ? 'MX' : 'MΩ'}-${b.number}`,
        slug: b.slug,
        status,
        cover: { gradient: b.grad, icon: b.icon, pattern: 'grid' },
        access: b.gate,
        meta: { isbn: null, edition: '1st', published: '2026-08', license: 'All rights reserved', pages: null },
        i18n: { en: b.en, ar: b.ar },
        parts: overviewPart(),
        chapters: chaptersOf(seriesId, b.id),
        quiz: 'quiz.json'
    };
}

let written = 0;
for (const [seriesId, list] of [['meta-x', META_X], ['meta-omega', OMEGA]]) {
    for (const b of list) {
        const dir = path.join(CONTENT, seriesId, b.id);
        fs.mkdirSync(dir, { recursive: true });
        const out = path.join(dir, 'book.json');
        if (fs.existsSync(out) && !FORCE) { console.log(`  = ${path.relative(ROOT, out)}`); continue; }
        const chapters = chaptersOf(seriesId, b.id);
        const status = chapters.length > 2 ? 'available' : chapters.length ? 'preview' : 'upcoming';
        fs.writeFileSync(out, JSON.stringify(build(seriesId, b, status), null, 2) + '\n', 'utf8');
        written++;
        console.log(`  ✓ ${path.relative(ROOT, out)}  (${chapters.length} file(s), ${status})`);
    }
}
console.log(`Wrote ${written} book.json file(s).`);
