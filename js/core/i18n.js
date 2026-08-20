/* =============================================================================
 * js/core/i18n.js — locale, direction and UI strings
 * -----------------------------------------------------------------------------
 * Content strings live in the markdown / JSON files. This module only carries
 * *chrome* strings (buttons, labels, empty states). Adding a language is:
 *   1. add the locale to content/config.json → i18n.locales
 *   2. add a block to STRINGS below (or drop an i18n/<code>.json and it is
 *      merged over the built-ins at init)
 *
 *   window.I18n = {
 *     init(config)          -> Promise
 *     locale                -> 'en'
 *     dir                   -> 'ltr' | 'rtl'
 *     set(locale)           -> Promise (re-applies <html lang/dir>, emits event)
 *     t(key, vars)          -> string
 *     n(number)             -> localised number
 *     date(v) / relative(v) -> localised
 *     apply(root)           -> fills [data-i18n], [data-i18n-attr]
 *     locales               -> [{code,name,nativeName,dir,flag}]
 *   }
 * ========================================================================== */
(function () {
  'use strict';

  var STORAGE_KEY = 'w5d.locale';

  var STRINGS = {
    en: {
      /* chrome */
      'nav.library': 'Library',
      'nav.series': 'Series',
      'nav.shelf': 'My shelf',
      'nav.about': 'About',
      'nav.search': 'Search',
      'nav.settings': 'Settings',
      'nav.back': 'Back',
      'nav.backToLibrary': 'Back to library',
      'nav.skipToContent': 'Skip to content',
      'nav.menu': 'Menu',
      'nav.close': 'Close',
      'nav.language': 'Language',
      'nav.theme': 'Theme',

      /* library */
      'lib.title': 'The Library',
      'lib.subtitle': 'Founding treatises, read in the browser.',
      'lib.allSeries': 'All series',
      'lib.books': '{n} books',
      'lib.book': '1 book',
      'lib.chapters': '{n} chapters',
      'lib.words': '{n} words',
      'lib.readingTime': '{n} min read',
      'lib.hours': '{h}h {m}m',
      'lib.continue': 'Continue reading',
      'lib.continueIn': 'Continue in “{title}”',
      'lib.startReading': 'Start reading',
      'lib.openBook': 'Open',
      'lib.preview': 'Read preview',
      'lib.unlock': 'Unlock',
      'lib.resume': 'Resume',
      'lib.empty': 'Nothing here yet.',
      'lib.emptyHint': 'Drop a folder of markdown into /content and reload.',
      'lib.filterAll': 'All',
      'lib.filterFree': 'Free',
      'lib.filterUnlocked': 'Unlocked',
      'lib.filterLocked': 'Locked',
      'lib.sortOrder': 'Series order',
      'lib.sortNewest': 'Newest',
      'lib.sortLongest': 'Longest',
      'lib.searchPlaceholder': 'Search books, chapters, ideas…',
      'lib.noResults': 'No matches for “{q}”.',
      'lib.results': '{n} results',
      'lib.progress': '{n}% read',
      'lib.stats.series': 'series',
      'lib.stats.books': 'books',
      'lib.stats.chapters': 'chapters',
      'lib.stats.words': 'words',

      /* status */
      'status.available': 'Available',
      'status.preview': 'Preview',
      'status.upcoming': 'Coming soon',
      'status.draft': 'Draft',

      /* reader */
      'read.contents': 'Contents',
      'read.inThisChapter': 'In this chapter',
      'read.chapter': 'Chapter {n}',
      'read.part': 'Part {n}',
      'read.prev': 'Previous',
      'read.next': 'Next',
      'read.prevChapter': 'Previous chapter',
      'read.nextChapter': 'Next chapter',
      'read.finish': 'Finish book',
      'read.finished': 'You finished this book',
      'read.finishedHint': 'Take the assessment or move on to the next volume.',
      'read.bookmark': 'Bookmark',
      'read.bookmarked': 'Bookmarked',
      'read.note': 'Note',
      'read.notes': 'Notes',
      'read.notePlaceholder': 'Write a note for this chapter…',
      'read.noteSaved': 'Saved',
      'read.bookmarks': 'Bookmarks',
      'read.noBookmarks': 'No bookmarks yet.',
      'read.noNotes': 'No notes yet.',
      'read.fontSize': 'Text size',
      'read.smaller': 'Smaller',
      'read.larger': 'Larger',
      'read.measure': 'Line width',
      'read.narrow': 'Narrow',
      'read.normal': 'Normal',
      'read.wide': 'Wide',
      'read.theme.light': 'Light',
      'read.theme.dark': 'Dark',
      'read.theme.sepia': 'Sepia',
      'read.theme.night': 'Night',
      'read.readAloud': 'Read aloud',
      'read.stopReading': 'Stop',
      'read.print': 'Print',
      'read.loading': 'Loading chapter…',
      'read.error': 'That chapter could not be loaded.',
      'read.retry': 'Retry',
      'read.minutesLeft': '{n} min left',
      'read.progressOf': '{done} of {total} chapters',
      'read.shortcuts': 'Keyboard shortcuts',
      'read.copyLink': 'Copy link',
      'read.copied': 'Copied',

      /* access / gates */
      'gate.free': 'Free',
      'gate.locked': 'Locked',
      'gate.unlocked': 'Unlocked',
      'gate.previewEnds': 'The preview ends here',
      'gate.previewHint': 'Unlock this book to keep reading.',
      'gate.affiliate.title': 'Invite {n} readers to unlock',
      'gate.affiliate.body': 'Share your link. When {n} people open the library through it, this book unlocks permanently on this device.',
      'gate.affiliate.progress': '{have} of {need} invites',
      'gate.affiliate.cta': 'Get my invite link',
      'gate.quiz.title': 'Pass the assessment to unlock',
      'gate.quiz.body': 'Score {n}% or higher on the {book} assessment.',
      'gate.quiz.cta': 'Take the assessment',
      'gate.quiz.best': 'Your best score: {n}%',
      'gate.quiz.needFirst': 'Read {book} first.',
      'gate.paid.title': 'Purchase to unlock',
      'gate.paid.body': 'A one-time payment. Pay in crypto with Binance Pay.',
      'gate.paid.cta': 'Buy for {price}',
      'gate.bundle.title': 'Included in a bundle',
      'gate.bundle.body': 'Buy this volume on its own, or get more for less with a bundle.',
      'gate.bundle.cta': 'See bundles',
      'gate.buyAlone': 'Buy this book — {price}',
      'gate.orBundle': 'or save with a bundle',
      'gate.why': 'Why is this locked?',
      'gate.requirements': 'Requirements',

      /* affiliate */
      'aff.title': 'Invite & unlock',
      'aff.subtitle': 'Every reader who arrives through your link moves you up the ladder.',
      'aff.yourLink': 'Your invite link',
      'aff.yourCode': 'Your code',
      'aff.copy': 'Copy link',
      'aff.copied': 'Link copied',
      'aff.share': 'Share',
      'aff.qr': 'QR code',
      'aff.invites': 'Invites accepted',
      'aff.ladder': 'Reward ladder',
      'aff.nextReward': 'Next: {label} at {n} invites',
      'aff.allClaimed': 'Every reward claimed. Thank you.',
      'aff.claimed': 'Claimed',
      'aff.locked': 'Locked',
      'aff.simulate': 'Simulate an invite (demo)',
      'aff.demoNote': 'Demo mode: referrals are recorded locally on this device.',

      /* quiz */
      'quiz.title': 'Assessment',
      'quiz.for': 'Assessment · {book}',
      'quiz.intro': '{n} questions · pass mark {pass}% · {min} minutes',
      'quiz.start': 'Start assessment',
      'quiz.question': 'Question {i} of {n}',
      'quiz.submit': 'Submit answers',
      'quiz.next': 'Next question',
      'quiz.prev': 'Previous question',
      'quiz.review': 'Review answers',
      'quiz.score': 'You scored {n}%',
      'quiz.passed': 'Passed',
      'quiz.failed': 'Not passed',
      'quiz.passedBody': 'The next volume is now unlocked on this device.',
      'quiz.failedBody': 'You need {n}% to pass. Review the book and try again.',
      'quiz.retry': 'Try again',
      'quiz.attemptsLeft': '{n} attempts left',
      'quiz.noAttempts': 'No attempts left.',
      'quiz.cooldown': 'You can try again in {n}.',
      'quiz.correct': 'Correct',
      'quiz.incorrect': 'Incorrect',
      'quiz.explanation': 'Why',
      'quiz.unanswered': '{n} unanswered',
      'quiz.unansweredConfirm': '{n} questions are still unanswered. Submit anyway?',
      'quiz.timeLeft': '{n} left',
      'quiz.timeUp': 'Time is up — your answers were submitted.',
      'quiz.none': 'No assessment is published for this book yet.',
      'quiz.certificate': 'Download certificate',
      'quiz.certificateFor': 'Certificate · {book}',
      'quiz.multiHint': 'Choose every answer that applies.',
      'quiz.questionsLabel': 'questions',
      'quiz.passMarkLabel': 'to pass',
      'quiz.timeLimitLabel': 'time limit',
      'quiz.attemptsLabel': 'attempts left',
      'quiz.unlockedNow': 'Unlocked just now',

      /* payment */
      'pay.title': 'Checkout',
      'pay.item': 'Item',
      'pay.total': 'Total',
      'pay.payWith': 'Pay with Binance Pay',
      'pay.currency': 'Currency',
      'pay.creating': 'Creating your order…',
      'pay.scan': 'Scan to pay',
      'pay.scanHint': 'Open Binance → Pay → Scan, or use the button below.',
      'pay.openApp': 'Open in Binance',
      'pay.waiting': 'Waiting for payment…',
      'pay.expiresIn': 'Expires in {n}',
      'pay.success': 'Payment received',
      'pay.successBody': '“{title}” is unlocked. Enjoy the read.',
      'pay.failed': 'Payment failed',
      'pay.expired': 'This order expired.',
      'pay.cancelled': 'Order cancelled.',
      'pay.cancel': 'Cancel order',
      'pay.retry': 'Try again',
      'pay.startReading': 'Start reading',
      'pay.demoBanner': 'Demo mode — no real payment is taken. Use the buttons below to simulate the outcome.',
      'pay.demoPay': 'Simulate successful payment',
      'pay.demoFail': 'Simulate failure',
      'pay.secureNote': 'Your keys never touch this site. Orders are created server-side.',
      'pay.orderId': 'Order',
      'pay.bundles': 'Bundles',
      'pay.bestValue': 'Best value',
      'pay.save': 'Save {n}%',
      'pay.owned': 'Owned',

      /* ads */
      'ads.label': 'Sponsored',
      'ads.why': 'Why this ad?',
      'ads.close': 'Close ad',
      'ads.remove': 'Remove ads',
      'ads.removeHint': 'Any purchase removes ads across the library.',
      'ads.consentTitle': 'A word about ads',
      'ads.consentBody': 'We show a small number of ads to keep the library free. Choose how they are selected.',
      'ads.consentAccept': 'Allow personalised ads',
      'ads.consentBasic': 'Non-personalised only',
      'ads.consentManage': 'Manage',
      'ads.learnMore': 'Learn more',

      /* shelf / settings */
      'shelf.title': 'My shelf',
      'shelf.reading': 'Currently reading',
      'shelf.unlocked': 'Unlocked',
      'shelf.finished': 'Finished',
      'shelf.bookmarks': 'Bookmarks',
      'shelf.notes': 'Notes',
      'shelf.empty': 'Your shelf is empty. Open a book to get started.',
      'set.title': 'Settings',
      'set.appearance': 'Appearance',
      'set.reading': 'Reading',
      'set.data': 'Your data',
      'set.export': 'Export my data',
      'set.import': 'Import data',
      'set.reset': 'Erase everything',
      'set.resetConfirm': 'This erases progress, notes, bookmarks and unlocks on this device. Continue?',
      'set.dataNote': 'Everything is stored on this device only. Nothing is uploaded.',
      'set.storage': 'Storage',
      'set.storageMemory': 'In-memory (this session only)',
      'set.storageIdb': 'IndexedDB (persistent)',

      /* generic */
      'ui.ok': 'OK',
      'ui.cancel': 'Cancel',
      'ui.confirm': 'Confirm',
      'ui.save': 'Save',
      'ui.dismiss': 'Dismiss',
      'ui.loading': 'Loading…',
      'ui.error': 'Something went wrong.',
      'ui.of': 'of',
      'ui.more': 'More',
      'ui.less': 'Less',
      'ui.min': 'min',
      'ui.free': 'Free',
      'ui.new': 'New',
      'ui.done': 'Done',
      'ui.close': 'Close',
      'ui.print': 'Print',
      'ui.download': 'Download',
      'ui.copy': 'Copy',
      'ui.copied': 'Copied',
      'ui.retry': 'Retry',
      'ui.back': 'Back'
    },

    ar: {
      'nav.library': 'المَكْتَبَة',
      'nav.series': 'السَّلاسِل',
      'nav.shelf': 'رَفِّي',
      'nav.about': 'عَن',
      'nav.search': 'بَحْث',
      'nav.settings': 'الإِعْدَادَات',
      'nav.back': 'رُجُوع',
      'nav.backToLibrary': 'عَوْدَةٌ إلى المَكْتَبَة',
      'nav.skipToContent': 'تَخَطَّ إلى المُحْتَوَى',
      'nav.menu': 'القَائِمَة',
      'nav.close': 'إِغْلَاق',
      'nav.language': 'اللُّغَة',
      'nav.theme': 'المَظْهَر',

      'lib.title': 'المَكْتَبَة',
      'lib.subtitle': 'رَسَائِلُ تَأْسِيسِيَّةٌ تُقْرَأُ في المُتَصَفِّح.',
      'lib.allSeries': 'كُلُّ السَّلاسِل',
      'lib.books': '{n} كُتُب',
      'lib.book': 'كِتَابٌ واحِد',
      'lib.chapters': '{n} فَصْلًا',
      'lib.words': '{n} كَلِمَة',
      'lib.readingTime': 'قِرَاءَةٌ في {n} دَقِيقَة',
      'lib.hours': '{h} سَاعَة و{m} دَقِيقَة',
      'lib.continue': 'مُتَابَعَةُ القِرَاءَة',
      'lib.continueIn': 'مُتَابَعَةٌ في «{title}»',
      'lib.startReading': 'ابْدَأِ القِرَاءَة',
      'lib.openBook': 'افْتَح',
      'lib.preview': 'اقْرَأِ المُعَايَنَة',
      'lib.unlock': 'افْتَحِ القُفْل',
      'lib.resume': 'اسْتِئْنَاف',
      'lib.empty': 'لا شَيْءَ هُنا بَعْد.',
      'lib.emptyHint': 'أَضِفْ مُجَلَّدَ مِلَفَّاتِ ماركداون في ‎/content‎ ثُمَّ أَعِدِ التَّحْمِيل.',
      'lib.filterAll': 'الكُلّ',
      'lib.filterFree': 'مَجَّانِيّ',
      'lib.filterUnlocked': 'مَفْتُوح',
      'lib.filterLocked': 'مُقْفَل',
      'lib.sortOrder': 'تَرْتِيبُ السِّلْسِلَة',
      'lib.sortNewest': 'الأَحْدَث',
      'lib.sortLongest': 'الأَطْوَل',
      'lib.searchPlaceholder': 'ابْحَثْ في الكُتُبِ والفُصُولِ والأَفْكَار…',
      'lib.noResults': 'لا نَتَائِجَ لِـ «{q}».',
      'lib.results': '{n} نَتِيجَة',
      'lib.progress': 'قُرِئَ {n}%',
      'lib.stats.series': 'سِلْسِلَة',
      'lib.stats.books': 'كِتَاب',
      'lib.stats.chapters': 'فَصْل',
      'lib.stats.words': 'كَلِمَة',

      'status.available': 'مُتَاح',
      'status.preview': 'مُعَايَنَة',
      'status.upcoming': 'قَرِيبًا',
      'status.draft': 'مُسَوَّدَة',

      'read.contents': 'الفِهْرِس',
      'read.inThisChapter': 'في هَذا الفَصْل',
      'read.chapter': 'الفَصْلُ {n}',
      'read.part': 'البَابُ {n}',
      'read.prev': 'السَّابِق',
      'read.next': 'التَّالِي',
      'read.prevChapter': 'الفَصْلُ السَّابِق',
      'read.nextChapter': 'الفَصْلُ التَّالِي',
      'read.finish': 'أَتْمِمِ الكِتَاب',
      'read.finished': 'أَتْمَمْتَ هَذا الكِتَاب',
      'read.finishedHint': 'اخْتَبِرْ نَفْسَكَ أَوِ انْتَقِلْ إلى المُجَلَّدِ التَّالِي.',
      'read.bookmark': 'عَلَامَة',
      'read.bookmarked': 'مُعَلَّم',
      'read.note': 'مُلَاحَظَة',
      'read.notes': 'المُلَاحَظَات',
      'read.notePlaceholder': 'اكْتُبْ مُلَاحَظَةً لِهَذا الفَصْل…',
      'read.noteSaved': 'حُفِظَت',
      'read.bookmarks': 'العَلَامَات',
      'read.noBookmarks': 'لا عَلَامَاتِ بَعْد.',
      'read.noNotes': 'لا مُلَاحَظَاتِ بَعْد.',
      'read.fontSize': 'حَجْمُ النَّصّ',
      'read.smaller': 'أَصْغَر',
      'read.larger': 'أَكْبَر',
      'read.measure': 'عَرْضُ السَّطْر',
      'read.narrow': 'ضَيِّق',
      'read.normal': 'مُعْتَاد',
      'read.wide': 'وَاسِع',
      'read.theme.light': 'فَاتِح',
      'read.theme.dark': 'غَامِق',
      'read.theme.sepia': 'وَرَقِيّ',
      'read.theme.night': 'لَيْلِيّ',
      'read.readAloud': 'اقْرَأْ بِصَوْتٍ عَال',
      'read.stopReading': 'إِيقَاف',
      'read.print': 'طِبَاعَة',
      'read.loading': 'يُحَمَّلُ الفَصْل…',
      'read.error': 'تَعَذَّرَ تَحْمِيلُ هَذا الفَصْل.',
      'read.retry': 'أَعِدِ المُحَاوَلَة',
      'read.minutesLeft': 'بَقِيَتْ {n} دَقِيقَة',
      'read.progressOf': '{done} مِن {total} فَصْلًا',
      'read.shortcuts': 'اخْتِصَارَاتُ لَوْحَةِ المَفَاتِيح',
      'read.copyLink': 'انْسَخِ الرَّابِط',
      'read.copied': 'نُسِخ',

      'gate.free': 'مَجَّانِيّ',
      'gate.locked': 'مُقْفَل',
      'gate.unlocked': 'مَفْتُوح',
      'gate.previewEnds': 'تَنْتَهِي المُعَايَنَةُ هُنا',
      'gate.previewHint': 'افْتَحْ هَذا الكِتَابَ لِتُتَابِعَ القِرَاءَة.',
      'gate.affiliate.title': 'ادْعُ {n} قَارِئًا لِيُفْتَح',
      'gate.affiliate.body': 'شَارِكْ رَابِطَك. مَتَى دَخَلَ {n} أَشْخَاصٍ المَكْتَبَةَ مِنْه، فُتِحَ هَذا الكِتَابُ نِهَائِيًّا في هَذا الجِهَاز.',
      'gate.affiliate.progress': '{have} مِن {need} دَعْوَة',
      'gate.affiliate.cta': 'أَحْضِرْ رَابِطَ دَعْوَتِي',
      'gate.quiz.title': 'انْجَحْ في الاخْتِبَارِ لِيُفْتَح',
      'gate.quiz.body': 'حَقِّقْ {n}% أَوْ أَكْثَرَ في اخْتِبَارِ «{book}».',
      'gate.quiz.cta': 'ابْدَأِ الاخْتِبَار',
      'gate.quiz.best': 'أَفْضَلُ نَتِيجَةٍ لَك: {n}%',
      'gate.quiz.needFirst': 'اقْرَأْ «{book}» أَوَّلًا.',
      'gate.paid.title': 'اشْتَرِ لِيُفْتَح',
      'gate.paid.body': 'دَفْعَةٌ وَاحِدَة، بِالعُمْلَةِ المُشَفَّرَةِ عَبْرَ Binance Pay.',
      'gate.paid.cta': 'اشْتَرِ بِـ {price}',
      'gate.bundle.title': 'مُضَمَّنٌ في حُزْمَة',
      'gate.bundle.body': 'اشْتَرِ هَذا المُجَلَّدَ وَحْدَه، أَوِ احْصُلْ عَلَى المَزِيدِ بِأَقَلَّ عَبْرَ حُزْمَة.',
      'gate.bundle.cta': 'شَاهِدِ الحُزَم',
      'gate.buyAlone': 'اشْتَرِ هَذا الكِتَاب — {price}',
      'gate.orBundle': 'أَوْ وَفِّرْ مَعَ حُزْمَة',
      'gate.why': 'لِمَ هَذا مُقْفَل؟',
      'gate.requirements': 'المُتَطَلَّبَات',

      'aff.title': 'ادْعُ وافْتَح',
      'aff.subtitle': 'كُلُّ قَارِئٍ يَأْتِي مِنْ رَابِطِكَ يَرْفَعُكَ دَرَجَةً في السُّلَّم.',
      'aff.yourLink': 'رَابِطُ دَعْوَتِك',
      'aff.yourCode': 'رَمْزُك',
      'aff.copy': 'انْسَخِ الرَّابِط',
      'aff.copied': 'نُسِخَ الرَّابِط',
      'aff.share': 'شَارِك',
      'aff.qr': 'رَمْزُ الاسْتِجَابَة',
      'aff.invites': 'الدَّعَوَاتُ المَقْبُولَة',
      'aff.ladder': 'سُلَّمُ المُكَافَآت',
      'aff.nextReward': 'التَّالِي: {label} عِنْدَ {n} دَعْوَة',
      'aff.allClaimed': 'نِلْتَ كُلَّ المُكَافَآت. شُكْرًا لَك.',
      'aff.claimed': 'مَنِيلَة',
      'aff.locked': 'مُقْفَلَة',
      'aff.simulate': 'حَاكِ دَعْوَةً (تَجْرِيبِيّ)',
      'aff.demoNote': 'الوَضْعُ التَّجْرِيبِيّ: تُسَجَّلُ الدَّعَوَاتُ مَحَلِّيًّا في هَذا الجِهَاز.',

      'quiz.title': 'الاخْتِبَار',
      'quiz.for': 'اخْتِبَار · {book}',
      'quiz.intro': '{n} سُؤَالًا · حَدُّ النَّجَاح {pass}% · {min} دَقِيقَة',
      'quiz.start': 'ابْدَأِ الاخْتِبَار',
      'quiz.question': 'السُّؤَالُ {i} مِن {n}',
      'quiz.submit': 'أَرْسِلِ الأَجْوِبَة',
      'quiz.next': 'السُّؤَالُ التَّالِي',
      'quiz.prev': 'السُّؤَالُ السَّابِق',
      'quiz.review': 'رَاجِعِ الأَجْوِبَة',
      'quiz.score': 'نَتِيجَتُك {n}%',
      'quiz.passed': 'نَجَحْت',
      'quiz.failed': 'لَمْ تَنْجَح',
      'quiz.passedBody': 'فُتِحَ المُجَلَّدُ التَّالِي في هَذا الجِهَاز.',
      'quiz.failedBody': 'تَحْتَاجُ {n}% لِلنَّجَاح. رَاجِعِ الكِتَابَ ثُمَّ أَعِدِ المُحَاوَلَة.',
      'quiz.retry': 'أَعِدِ المُحَاوَلَة',
      'quiz.attemptsLeft': 'بَقِيَتْ {n} مُحَاوَلَة',
      'quiz.noAttempts': 'لا مُحَاوَلَاتِ مُتَبَقِّيَة.',
      'quiz.cooldown': 'يُمْكِنُكَ المُحَاوَلَةُ بَعْدَ {n}.',
      'quiz.correct': 'صَحِيح',
      'quiz.incorrect': 'خَطَأ',
      'quiz.explanation': 'التَّفْسِير',
      'quiz.unanswered': '{n} بِلَا جَوَاب',
      'quiz.unansweredConfirm': 'لا يَزَالُ {n} سُؤَالًا بِلَا جَوَاب. أَتُرْسِلُ عَلَى كُلِّ حَال؟',
      'quiz.timeLeft': 'بَقِيَ {n}',
      'quiz.timeUp': 'انْتَهَى الوَقْت — أُرْسِلَتْ أَجْوِبَتُك.',
      'quiz.none': 'لَمْ يُنْشَرْ لِهَذا الكِتَابِ اخْتِبَارٌ بَعْد.',
      'quiz.certificate': 'حَمِّلِ الشَّهَادَة',
      'quiz.certificateFor': 'شَهَادَة · {book}',
      'quiz.multiHint': 'اخْتَرْ كُلَّ جَوَابٍ يَنْطَبِق.',
      'quiz.questionsLabel': 'سُؤَالًا',
      'quiz.passMarkLabel': 'لِلنَّجَاح',
      'quiz.timeLimitLabel': 'مُدَّةُ الاخْتِبَار',
      'quiz.attemptsLabel': 'مُحَاوَلَةٌ مُتَبَقِّيَة',
      'quiz.unlockedNow': 'فُتِحَ الآن',

      'pay.title': 'الدَّفْع',
      'pay.item': 'العُنْصُر',
      'pay.total': 'المَجْمُوع',
      'pay.payWith': 'ادْفَعْ عَبْرَ Binance Pay',
      'pay.currency': 'العُمْلَة',
      'pay.creating': 'يُنْشَأُ طَلَبُك…',
      'pay.scan': 'امْسَحْ لِلدَّفْع',
      'pay.scanHint': 'افْتَحْ Binance ← Pay ← امْسَح، أَوِ اسْتَخْدِمِ الزِّرَّ أَدْنَاه.',
      'pay.openApp': 'افْتَحْ في Binance',
      'pay.waiting': 'في انْتِظَارِ الدَّفْع…',
      'pay.expiresIn': 'يَنْتَهِي بَعْدَ {n}',
      'pay.success': 'وَصَلَ الدَّفْع',
      'pay.successBody': '«{title}» صَارَ مَفْتُوحًا. قِرَاءَةً مُمْتِعَة.',
      'pay.failed': 'فَشِلَ الدَّفْع',
      'pay.expired': 'انْتَهَتْ صَلَاحِيَّةُ الطَّلَب.',
      'pay.cancelled': 'أُلْغِيَ الطَّلَب.',
      'pay.cancel': 'أَلْغِ الطَّلَب',
      'pay.retry': 'أَعِدِ المُحَاوَلَة',
      'pay.startReading': 'ابْدَأِ القِرَاءَة',
      'pay.demoBanner': 'وَضْعٌ تَجْرِيبِيّ — لا يُؤْخَذُ دَفْعٌ حَقِيقِيّ. اسْتَخْدِمِ الأَزْرَارَ أَدْنَاهُ لِمُحَاكَاةِ النَّتِيجَة.',
      'pay.demoPay': 'حَاكِ دَفْعًا نَاجِحًا',
      'pay.demoFail': 'حَاكِ فَشَلًا',
      'pay.secureNote': 'مَفَاتِيحُكَ لا تَمَسُّ هَذا المَوْقِع. تُنْشَأُ الطَّلَبَاتُ في الخَادِم.',
      'pay.orderId': 'الطَّلَب',
      'pay.bundles': 'الحُزَم',
      'pay.bestValue': 'الأَفْضَلُ قِيمَة',
      'pay.save': 'وَفِّرْ {n}%',
      'pay.owned': 'مَمْلُوك',

      'ads.label': 'مُمَوَّل',
      'ads.why': 'لِمَ هَذا الإِعْلَان؟',
      'ads.close': 'أَغْلِقِ الإِعْلَان',
      'ads.remove': 'أَزِلِ الإِعْلَانَات',
      'ads.removeHint': 'أَيُّ شِرَاءٍ يُزِيلُ الإِعْلَانَاتِ في كُلِّ المَكْتَبَة.',
      'ads.consentTitle': 'كَلِمَةٌ عَنِ الإِعْلَانَات',
      'ads.consentBody': 'نَعْرِضُ عَدَدًا قَلِيلًا مِنَ الإِعْلَانَاتِ لِتَبْقَى المَكْتَبَةُ مَجَّانِيَّة. اخْتَرْ كَيْفَ تُنْتَقَى.',
      'ads.consentAccept': 'اسْمَحْ بِإِعْلَانَاتٍ مُخَصَّصَة',
      'ads.consentBasic': 'غَيْرُ مُخَصَّصَةٍ فَقَط',
      'ads.consentManage': 'إِدَارَة',
      'ads.learnMore': 'اعْرِفْ أَكْثَر',

      'shelf.title': 'رَفِّي',
      'shelf.reading': 'أَقْرَأُ الآن',
      'shelf.unlocked': 'مَفْتُوح',
      'shelf.finished': 'مُنْتَهٍ',
      'shelf.bookmarks': 'العَلَامَات',
      'shelf.notes': 'المُلَاحَظَات',
      'shelf.empty': 'رَفُّكَ خَالٍ. افْتَحْ كِتَابًا لِتَبْدَأ.',
      'set.title': 'الإِعْدَادَات',
      'set.appearance': 'المَظْهَر',
      'set.reading': 'القِرَاءَة',
      'set.data': 'بَيَانَاتُك',
      'set.export': 'صَدِّرْ بَيَانَاتِي',
      'set.import': 'اسْتَوْرِدْ بَيَانَات',
      'set.reset': 'امْسَحْ كُلَّ شَيْء',
      'set.resetConfirm': 'سَيُمْسَحُ التَّقَدُّمُ والمُلَاحَظَاتُ والعَلَامَاتُ والأَقْفَالُ المَفْتُوحَةُ في هَذا الجِهَاز. أَتُتَابِع؟',
      'set.dataNote': 'كُلُّ شَيْءٍ يُخَزَّنُ في هَذا الجِهَازِ فَقَط. لا شَيْءَ يُرْفَع.',
      'set.storage': 'التَّخْزِين',
      'set.storageMemory': 'في الذَّاكِرَة (هَذِهِ الجَلْسَةُ فَقَط)',
      'set.storageIdb': 'IndexedDB (دَائِم)',

      'ui.ok': 'حَسَنًا',
      'ui.cancel': 'إِلْغَاء',
      'ui.confirm': 'تَأْكِيد',
      'ui.save': 'حَفْظ',
      'ui.dismiss': 'إِخْفَاء',
      'ui.loading': 'يُحَمَّل…',
      'ui.error': 'حَدَثَ خَطَأٌ ما.',
      'ui.of': 'مِن',
      'ui.more': 'المَزِيد',
      'ui.less': 'أَقَلّ',
      'ui.min': 'دَقِيقَة',
      'ui.free': 'مَجَّانِيّ',
      'ui.new': 'جَدِيد',
      'ui.done': 'تَمّ',
      'ui.close': 'إِغْلَاق',
      'ui.print': 'طِبَاعَة',
      'ui.download': 'تَحْمِيل',
      'ui.copy': 'نَسْخ',
      'ui.copied': 'نُسِخ',
      'ui.retry': 'أَعِدِ المُحَاوَلَة',
      'ui.back': 'رُجُوع'
    }
  };

  var _locale = 'en';
  var _dir = 'ltr';
  var _locales = [{ code: 'en', name: 'English', nativeName: 'English', dir: 'ltr' }];
  var _extra = {};   // merged overrides from i18n/<code>.json

  /* ---------------------------------------------------------------- helpers */
  function detect(cfg) {
    var q = new URLSearchParams(location.search).get('lang');
    var codes = _locales.map(function (l) { return l.code; });
    if (q && codes.indexOf(q) >= 0) return q;
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (saved && codes.indexOf(saved) >= 0) return saved;
    } catch (e) {}
    var navLangs = (navigator.languages || [navigator.language || 'en']);
    for (var i = 0; i < navLangs.length; i++) {
      var base = String(navLangs[i]).toLowerCase().split('-')[0];
      if (codes.indexOf(base) >= 0) return base;
    }
    return (cfg && cfg.i18n && cfg.i18n.defaultLocale) || codes[0] || 'en';
  }

  function dirOf(code) {
    var l = _locales.filter(function (x) { return x.code === code; })[0];
    return (l && l.dir) || 'ltr';
  }

  function bag(code) {
    return Object.assign({}, STRINGS[code] || {}, _extra[code] || {});
  }

  function t(key, vars) {
    var s = bag(_locale)[key];
    if (s == null) {
      var chain = ['en'].concat(Object.keys(STRINGS));
      for (var i = 0; i < chain.length && s == null; i++) s = bag(chain[i])[key];
    }
    if (s == null) return key;
    if (!vars) return s;
    return s.replace(/\{(\w+)\}/g, function (m, k) {
      return vars[k] != null ? vars[k] : m;
    });
  }

  function n(value, opts) {
    var num = Number(value) || 0;
    try { return num.toLocaleString(_locale, opts || {}); }
    catch (e) { return String(num); }
  }

  function money(amount, currency) {
    try {
      return Number(amount).toLocaleString(_locale, {
        style: 'currency', currency: currency || 'USD',
        minimumFractionDigits: Number(amount) % 1 ? 2 : 0
      });
    } catch (e) { return '$' + amount; }
  }

  function date(v, opts) {
    var d = v instanceof Date ? v : new Date(v);
    if (isNaN(d)) return '';
    try {
      return d.toLocaleDateString(_locale, opts ||
        { year: 'numeric', month: 'short', day: 'numeric' });
    } catch (e) { return d.toISOString().slice(0, 10); }
  }

  function relative(v) {
    var ms = (v instanceof Date ? v.getTime() : Number(v)) - Date.now();
    var abs = Math.abs(ms);
    var units = [['year', 31536e6], ['month', 2592e6], ['week', 6048e5],
                 ['day', 864e5], ['hour', 36e5], ['minute', 6e4], ['second', 1e3]];
    for (var i = 0; i < units.length; i++) {
      if (abs >= units[i][1] || units[i][0] === 'second') {
        var val = Math.round(ms / units[i][1]);
        try {
          return new Intl.RelativeTimeFormat(_locale, { numeric: 'auto' })
            .format(val, units[i][0]);
        } catch (e) {
          return Math.abs(val) + ' ' + units[i][0] + (Math.abs(val) === 1 ? '' : 's') +
                 (ms < 0 ? ' ago' : '');
        }
      }
    }
    return '';
  }

  /** "1h 24m" style duration from minutes. */
  function duration(minutes) {
    var m = Math.max(0, Math.round(Number(minutes) || 0));
    if (m < 60) return t('lib.readingTime', { n: n(m) });
    return t('lib.hours', { h: n(Math.floor(m / 60)), m: n(m % 60) });
  }

  /**
   * Countdown clock from MILLISECONDS — "04:31", or "1:02:09" past the hour.
   * Distinct from duration(), which takes minutes and reads as prose. Use this
   * for anything that ticks (quiz timers, payment expiry) so the digits stay
   * a fixed width and the layout does not jitter every second.
   */
  function clock(ms) {
    var s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    var pad = function (v) { return v < 10 ? '0' + v : String(v); };
    /* Latin digits on purpose: a ticking clock is read as a glyph, not a word,
       and mixing Arabic-Indic digits into a monospaced timer breaks alignment. */
    return h ? h + ':' + pad(m) + ':' + pad(sec) : pad(m) + ':' + pad(sec);
  }

  /** Compact "12.3k" style. */
  function compact(value) {
    try {
      return Number(value).toLocaleString(_locale, {
        notation: 'compact', maximumFractionDigits: 1
      });
    } catch (e) { return n(value); }
  }

  /* --------------------------------------------------------------- DOM apply */
  function apply(root) {
    root = root || document;
    root.querySelectorAll('[data-i18n]').forEach(function (el) {
      var key = el.getAttribute('data-i18n');
      var vars = el.getAttribute('data-i18n-vars');
      try { vars = vars ? JSON.parse(vars) : null; } catch (e) { vars = null; }
      el.textContent = t(key, vars);
    });
    root.querySelectorAll('[data-i18n-attr]').forEach(function (el) {
      // format: "attr:key, attr2:key2"
      el.getAttribute('data-i18n-attr').split(',').forEach(function (pair) {
        var parts = pair.split(':');
        if (parts.length < 2) return;
        el.setAttribute(parts[0].trim(), t(parts.slice(1).join(':').trim()));
      });
    });
    root.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      el.innerHTML = t(el.getAttribute('data-i18n-html'));
    });
  }

  function applyDocument() {
    var html = document.documentElement;
    html.setAttribute('lang', _locale);
    html.setAttribute('dir', _dir);
    html.classList.toggle('is-rtl', _dir === 'rtl');
    html.classList.toggle('is-ltr', _dir !== 'rtl');
    apply(document);
  }

  function set(locale, opts) {
    opts = opts || {};
    var codes = _locales.map(function (l) { return l.code; });
    if (codes.indexOf(locale) < 0) return Promise.resolve(_locale);
    _locale = locale;
    _dir = dirOf(locale);
    window.I18n.locale = _locale;
    window.I18n.dir = _dir;
    try { localStorage.setItem(STORAGE_KEY, locale); } catch (e) {}
    if (window.DB && window.DB.settings) window.DB.settings.set('locale', locale);
    return loadOverrides(locale).then(function () {
      applyDocument();
      try {
        window.dispatchEvent(new CustomEvent('i18n:change', {
          detail: { locale: _locale, dir: _dir }
        }));
      } catch (e) {}
      if (opts.reload) location.reload();
      return _locale;
    });
  }

  /** Optional external dictionary: i18n/<code>.json — merged over built-ins. */
  function loadOverrides(code) {
    if (_extra[code]) return Promise.resolve(_extra[code]);
    return fetch('i18n/' + code + '.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j) _extra[code] = j; return j; })
      .catch(function () { return null; });
  }

  function init(cfg) {
    var conf = cfg || (window.Content && window.Content.config) || {};
    if (conf.i18n && Array.isArray(conf.i18n.locales)) {
      _locales = conf.i18n.locales.filter(function (l) { return l.enabled !== false; });
      if (!_locales.length) _locales = conf.i18n.locales;
    }
    window.I18n.locales = _locales;
    if (conf.storage && conf.storage.localeKey) STORAGE_KEY = conf.storage.localeKey;
    return set(detect(conf));
  }

  /* --------------------------------------------------------------- exports */
  window.I18n = {
    locale: _locale,
    dir: _dir,
    locales: _locales,
    strings: STRINGS,

    init: init,
    set: set,
    t: t,
    n: n,
    compact: compact,
    money: money,
    date: date,
    relative: relative,
    duration: duration,
    clock: clock,
    apply: apply,
    dirOf: dirOf,
    has: function (key) { return bag(_locale)[key] != null; },
    info: function (code) {
      return _locales.filter(function (l) { return l.code === (code || _locale); })[0] || null;
    },
    next: function () {
      var i = _locales.map(function (l) { return l.code; }).indexOf(_locale);
      return _locales[(i + 1) % _locales.length];
    }
  };
})();
