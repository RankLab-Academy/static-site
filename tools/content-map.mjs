/* ===================================================================
   Maps the uploaded Arabic source markdown files onto the canonical
   content tree used by the app.

   Canonical tree:
     content/<locale>/<series>/<book>/<NN>-<slug>.md

   Every entry declares the front-matter that the ingest step will
   prepend to the translated / copied markdown body.
   =================================================================== */

export const SRC_DIR = '/home/user/uploaded_files';

/* ---- Series: bcia (the root / foundation series) ---- */
const bciaBook1 = [
    { src: '00_Cover_AR.md', out: '00-cover.md', type: 'cover', part: 'front', order: 0, en: { title: 'Cover', subtitle: 'The Arabic origin of post-transistor science' }, ar: { title: 'الغِلَاف', subtitle: 'الأَصْلُ العَرَبِيُّ لِعِلْمِ ما بَعْدَ التِّرَانْزِسْتُور' }, access: 'free' },
    { src: '01_TOC_AR.md', out: '01-contents.md', type: 'contents', part: 'front', order: 1, en: { title: 'Table of Contents', subtitle: 'The complete map of the book' }, ar: { title: 'الفَهْرَسُ الشَّامِل', subtitle: 'خَرِيطَةُ الكِتَابِ الكَامِلَة' }, access: 'free' },
    { src: '02_Introduction_AR.md', out: '02-introduction.md', type: 'introduction', part: 'front', order: 2, en: { title: 'Introduction', subtitle: 'Why this science, and why in Arabic' }, ar: { title: 'المُقَدِّمَة', subtitle: 'لِمَ هَذَا العِلْمُ ولِمَ بِالعَرَبِيَّة' }, access: 'free' },

    { src: '03_Chapter_01_AR.md', out: '03-chapter-01.md', type: 'chapter', part: 'part-1', order: 3, chapter: 1, en: { title: 'The Ceiling of the Transistor', subtitle: 'Why silicon is not enough' }, ar: { title: 'سَقْفُ التِّرَانْزِسْتُور', subtitle: 'لِمَ لَا تَكْفِي السِّيلِيكُونَ' }, access: 'free' },
    { src: '04_Chapter_02_AR.md', out: '04-chapter-02.md', type: 'chapter', part: 'part-1', order: 4, chapter: 2, en: { title: 'The Cell as Successor to the Transistor', subtitle: 'The living heir' }, ar: { title: 'الخَلِيَّةُ خَلِيفَةُ التِّرَانْزِسْتُور', subtitle: 'الوَارِثُ الحَيّ' }, access: 'free' },
    { src: '05_Chapter_03_AR.md', out: '05-chapter-03.md', type: 'chapter', part: 'part-1', order: 5, chapter: 3, en: { title: 'The Brain as Successor to the Network', subtitle: 'The architecture that learns' }, ar: { title: 'الدِّمَاغُ خَلِيفَةُ الشَّبَكَة', subtitle: 'العِمَارَةُ الَّتِي تَتَعَلَّم' }, access: 'free' },
    { src: '06_Chapter_04_AR.md', out: '06-chapter-04.md', type: 'chapter', part: 'part-1', order: 6, chapter: 4, en: { title: 'What “Living Cognitive Architecture” Means', subtitle: 'Defining the field' }, ar: { title: 'مَعْنَى «عِمَارَةٍ حَيَّةٍ مُدْرِكَة»', subtitle: 'تَعْرِيفُ الحَقْل' }, access: 'free' },

    { src: '07_Chapter_05_AR.md', out: '07-chapter-05.md', type: 'chapter', part: 'part-2', order: 7, chapter: 5, en: { title: 'The Seven Layers', subtitle: 'The structure of BCIA' }, ar: { title: 'الطَّبَقَاتُ السَّبْع', subtitle: 'بِنْيَةُ عِلْمِ BCIA' }, access: 'free' },
    { src: '08_Chapter_06_AR.md', out: '08-chapter-06.md', type: 'chapter', part: 'part-2', order: 8, chapter: 6, en: { title: 'BioSemantic Signal Notation (BSN)', subtitle: 'The scientific language of the cell' }, ar: { title: 'لِسَانُ الإِشَارَةِ الحَيَّة (BSN)', subtitle: 'لُغَةُ الخَلِيَّةِ العِلْمِيَّة' }, access: 'free' },
    { src: '09_Chapter_07_AR.md', out: '09-chapter-07.md', type: 'chapter', part: 'part-2', order: 9, chapter: 7, en: { title: 'Living Protocols (LPN)', subtitle: 'How cells converse' }, ar: { title: 'البُرُوتُوكُولاتُ الحَيَّة (LPN)', subtitle: 'كَيْفَ تَتَحَاوَرُ الخَلَايَا' }, access: 'free' },
    { src: '10_Chapter_08_AR.md', out: '10-chapter-08.md', type: 'chapter', part: 'part-2', order: 10, chapter: 8, en: { title: 'Architecture Map Notation (AMN)', subtitle: 'How we draw a living architecture' }, ar: { title: 'خَرِيطَةُ العِمَارَة الحَيَّة (AMN)', subtitle: 'كَيْفَ نَرْسُم' }, access: 'free' },

    { src: '11_Chapter_09_AR.md', out: '11-chapter-09.md', type: 'chapter', part: 'part-3', order: 11, chapter: 9, en: { title: 'Why Arabic', subtitle: 'The breadth of the tongue and the narrowness of translation' }, ar: { title: 'لِمَ العَرَبِيَّة', subtitle: 'سَعَةُ اللِّسَانِ وضِيقُ التَّرْجَمَة' }, access: 'free' },
    { src: '12_Chapter_10_AR.md', out: '12-chapter-10.md', type: 'chapter', part: 'part-3', order: 12, chapter: 10, en: { title: 'What Cannot Be Translated', subtitle: 'How Arabic carries what other languages cannot' }, ar: { title: 'مَا لَا يُتَرْجَم', subtitle: 'كَيْفَ تَحْمِلُ العَرَبِيَّةُ ما لَا تَحْمِلُهُ لُغَاتُ العَالَم' }, access: 'free' },
    { src: '13_Chapter_11_AR.md', out: '13-chapter-11.md', type: 'chapter', part: 'part-3', order: 13, chapter: 11, en: { title: 'A World That Thinks in Arabic', subtitle: 'The civilisational shift' }, ar: { title: 'عَالَمٌ يُدْرِكُ بِالعَرَبِيَّة', subtitle: 'التَّحَوُّلُ الحَضَارِيّ' }, access: 'free' },
    { src: '14_Chapter_12_AR.md', out: '14-chapter-12.md', type: 'chapter', part: 'part-3', order: 14, chapter: 12, en: { title: 'Root of the Eight Series', subtitle: 'Why this book is the origin' }, ar: { title: 'جِذْرُ السَّلَاسِلِ الثَّمَان', subtitle: 'لِمَ هَذَا الكِتَابُ هُوَ الأَصْل' }, access: 'free' },

    { src: '15_Conclusion_AR.md', out: '15-conclusion.md', type: 'conclusion', part: 'back', order: 15, en: { title: 'Conclusion', subtitle: 'The author’s testament' }, ar: { title: 'الخَاتِمَة', subtitle: 'وَصِيَّةُ المُؤَلِّف' }, access: 'free' }
];

/* ---- Series: meta-x (books 4 → 10) ---- */
function metaXBook(src, out, en, ar) {
    return [{ src, out: '00-overview.md', type: 'overview', part: 'front', order: 0, en, ar, access: 'free' }];
}

/* ---- Series: meta-omega (books 1 → 3) ---- */
function omegaBook(coverSrc, tocSrc, enCover, arCover, enToc, arToc) {
    return [
        { src: coverSrc, out: '00-cover.md', type: 'cover', part: 'front', order: 0, en: enCover, ar: arCover, access: 'free' },
        { src: tocSrc, out: '01-contents.md', type: 'contents', part: 'front', order: 1, en: enToc, ar: arToc, access: 'preview' }
    ];
}

export const BOOKS = [
    {
        series: 'bcia',
        book: 'book-01-living-cognitive-architecture',
        files: bciaBook1
    },
    {
        series: 'meta-x',
        book: 'book-04-systems-engineering',
        files: metaXBook('04_Book_Systems_Engineering_AR.md', '00-overview.md',
            { title: 'Book Four · Systems Engineering', subtitle: 'From the part to the whole' },
            { title: 'الكِتَابُ الرَّابِع · هِنْدَسَةُ الأَنْظِمَة', subtitle: 'مِنَ الجُزْءِ إِلَى الكُلّ' })
    },
    {
        series: 'meta-x',
        book: 'book-05-artificial-intelligence',
        files: metaXBook('05_Book_Artificial_Intelligence_AR.md', '00-overview.md',
            { title: 'Book Five · Artificial Intelligence', subtitle: 'From inference to learning' },
            { title: 'الكِتَابُ الخَامِس · الذَّكَاءُ الِاصْطِنَاعِيّ', subtitle: 'مِنَ الِاسْتِدْلَالِ إِلَى التَّعَلُّم' })
    },
    {
        series: 'meta-x',
        book: 'book-06-data-and-knowledge',
        files: metaXBook('06_Book_Data_and_Knowledge_AR.md', '00-overview.md',
            { title: 'Book Six · Data and Knowledge', subtitle: 'From the raw trace to insight' },
            { title: 'الكِتَابُ السَّادِس · البَيَانَاتُ وَالمَعْرِفَة', subtitle: 'مِنَ الخَامِ إِلَى البَصِيرَة' })
    },
    {
        series: 'meta-x',
        book: 'book-07-language-of-the-cell',
        files: metaXBook('07_Book_Language_of_the_Cell_AR.md', '00-overview.md',
            { title: 'Book Seven · The Language of the Cell', subtitle: 'An introduction to molecular biology' },
            { title: 'الكِتَابُ السَّابِع · لُغَةُ الخَلِيَّة', subtitle: 'مُقَدِّمَةٌ فِي البِيُولُوجْيَا الجُزَيْئِيَّة' })
    },
    {
        series: 'meta-x',
        book: 'book-08-biological-systems',
        files: metaXBook('08_Book_Biological_Systems_AR.md', '00-overview.md',
            { title: 'Book Eight · Biological Systems', subtitle: 'From the gene to the network' },
            { title: 'الكِتَابُ الثَّامِن · الأَنْظِمَةُ الحَيَوِيَّة', subtitle: 'مِنَ الجِينِ إِلَى الشَّبَكَة' })
    },
    {
        series: 'meta-x',
        book: 'book-09-bcia-engineering',
        files: metaXBook('09_Book_BCIA_Engineering_AR.md', '00-overview.md',
            { title: 'Book Nine · BCIA Engineering', subtitle: 'Computation when it reads life and serves it' },
            { title: 'الكِتَابُ التَّاسِع · هِنْدَسَةُ BCIA', subtitle: 'الحَوْسَبَةُ حِينَ تَقْرَأُ الحَيَاةَ وَتَخْدُمُهَا' })
    },
    {
        series: 'meta-x',
        book: 'book-10-ethics-of-cognitive-power',
        files: metaXBook('10_Book_Ethics_of_Cognitive_Power_AR.md', '00-overview.md',
            { title: 'Book Ten · The Ethics of Cognitive Power', subtitle: 'The human being in the age of living technology' },
            { title: 'الكِتَابُ العَاشِر · أَخْلَاقُ القُوَّةِ المَعْرِفِيَّة', subtitle: 'الإِنْسَانُ فِي عَصْرِ التِّقَانَةِ الحَيَّة' })
    },
    {
        series: 'meta-omega',
        book: 'book-01-philosophy-of-digital-science',
        files: omegaBook('Omega_Book_01_Cover_AR.md', 'Omega_Book_01_TOC_AR.md',
            { title: 'Cover · The Philosophy of Digital Science', subtitle: 'A critique and deepening of the first three Meta-X books' },
            { title: 'الغِلَاف · فَلْسَفَةُ العِلْمِ الرَّقْمِيِّ', subtitle: 'نَقْدٌ وَتَعْمِيقٌ لِكُتُبِ Meta-X الثَّلَاثَةِ الأُولَى' },
            { title: 'Table of Contents', subtitle: 'Twelve chapters of critical review' },
            { title: 'الفِهْرِس', subtitle: 'اثْنَا عَشَرَ فَصْلًا مِنَ المُرَاجَعَةِ النَّقْدِيَّة' })
    },
    {
        series: 'meta-omega',
        book: 'book-02-philosophy-of-systems-and-intelligence',
        files: omegaBook('Omega_Book_02_Cover_AR.md', 'Omega_Book_02_TOC_AR.md',
            { title: 'Cover · The Philosophy of Systems and Intelligence', subtitle: 'A critique and deepening of the three middle Meta-X books' },
            { title: 'الغِلَاف · فَلْسَفَةُ الْأَنْظِمَةِ وَالذَّكَاءِ', subtitle: 'نَقْدٌ وَتَعْمِيقٌ لِكُتُبِ Meta-X الثَّلَاثَةِ الْوُسْطَى' },
            { title: 'Table of Contents', subtitle: 'Twelve chapters of critical review' },
            { title: 'الفِهْرِس', subtitle: 'اثْنَا عَشَرَ فَصْلًا مِنَ المُرَاجَعَةِ النَّقْدِيَّة' })
    },
    {
        series: 'meta-omega',
        book: 'book-03-philosophy-of-life-and-ethics-of-destiny',
        files: omegaBook('Omega_Book_03_Cover_AR.md', 'Omega_Book_03_TOC_AR.md',
            { title: 'Cover · The Philosophy of Life and the Ethics of Destiny', subtitle: 'A critique and deepening of the last four Meta-X books' },
            { title: 'الغِلَاف · فَلْسَفَةُ الْحَيَاةِ وَأَخْلَاقِيَّاتُ الْمَصِيرِ', subtitle: 'نَقْدٌ وَتَعْمِيقٌ لِكُتُبِ Meta-X الْأَرْبَعَةِ الْأُخْرَى' },
            { title: 'Table of Contents', subtitle: 'Twelve chapters of critical review' },
            { title: 'الفِهْرِس', subtitle: 'اثْنَا عَشَرَ فَصْلًا مِنَ المُرَاجَعَةِ النَّقْدِيَّة' })
    }
];
