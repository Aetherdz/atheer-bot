// ══════════════════════════════════════════════════════════════════════════════
//  اوامر.js — قائمة أوامر أثير المختصرة بالأقسام (Atheer v2.4)
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
import { getLoadedSummary, getPlugins } from '../../engine/plugins.js';
import {
    sendInteractiveCard,
    quickButton,
    selectMenuButton,
    extractMessageInput,
    kvRow,
    DEV_BUTTON,
    DECOR_RULE,
    decorTitle,
    decorRow,
    decorHint,
} from '../../core/ui.js';

const Atheer = {
    command: ['اوامر', 'الأوامر', 'مساعدة', 'منيو', 'menu', 'help'],
    description: 'أقسام أوامر البوت',
    elite: 'off',
    group: false,
    prv: false,
    lock: 'off',
};

/** فهرس زخرفي مختصر: عدد الأوامر والإضافات والنخبة والمقفولة. */
function commandIndex() {
    let total = 0;
    for (const item of getLoadedSummary() || []) {
        if (!item || item.background) continue;
        total += Array.isArray(item.commands) ? item.commands.length : 0;
    }

    const handlers = new Set(Object.values(getPlugins() || {}));
    let elite = 0;
    let locked = 0;
    for (const handler of handlers) {
        if (!handler || typeof handler !== 'object') continue;
        if (handler.elite === 'on' || handler.elite === true) elite += 1;
        if (handler.lock === 'on') locked += 1;
    }

    return { total, plugins: handlers.size, elite, locked };
}

/** بطاقة ترحيب زخرفية: الهوية ثم أعداد حقيقية من محرك البلوجينات. */
function welcomeBody(idx, userName) {
    const rows = [
        decorRow('👤', 'الـمـسـتــخــدم', userName || 'عضو'),
        decorRow('🧩', 'الأوامـر', idx.total || '—'),
        decorRow('📦', 'الإضافـات', idx.plugins || '—'),
        decorRow('⚡', 'الـنـخـبـة', idx.elite || '—'),
    ];
    if (idx.locked) rows.push(decorRow('🔒', 'الـمـقـفـولـة', idx.locked));
    return [
        decorTitle('𝐀.𝐓𝐇𝐄𝐄𝐑-𝑽-𝟐'),
        DECOR_RULE,
        '',
        rows.join('\n'),
        '',
        DECOR_RULE,
        decorHint('اخـتـر قـسـمـا مـن الـقـائـمـة أدنــاه'),
    ].join('\n');
}

async function execute({ sock, msg, args, sender }) {
    const chatId = msg.key.remoteJid;
    const p = config.prefix || '.';

    let category = (Array.isArray(args) && args.length ? args.join(' ') : '').trim().toLowerCase();
    if (!category) {
        const raw = extractMessageInput(msg);
        category = raw.split(/\s+/).slice(1).join(' ').trim().toLowerCase();
    }

    const sections = {
        'حماية': {
            title: 'الحماية.',
            body:
                `${kvRow(`${p}جهات`, 'حذف جهات الاتصال')}\n` +
                `${kvRow(`${p}راقب`, 'رقيب الأجهزة للجدد')}\n` +
                `${kvRow(`${p}كشف`, 'كشف أجهزة قروب')}\n` +
                `${kvRow(`${p}طلبات`, 'طلبات الانضمام')}\n` +
                `${kvRow(`${p}بوتات`, 'طرد رابطي الأجهزة')}\n` +
                `${kvRow(`${p}حظر / ${p}فك`, 'القائمة السوداء')}\n` +
                `${kvRow(`${p}روابط / ${p}حالات / ${p}سبام`, 'حماية القروب')}`,
            buttons: [
                quickButton('الطلبات', `${p}طلبات`),
                quickButton('الرقيب', `${p}راقب`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'نظام': {
            title: 'النظام.',
            body:
                `${kvRow(`${p}اعدادات`, 'لوحة التحكم')}\n` +
                `${kvRow(`${p}وضع`, 'وضع النخبة on/off')}\n` +
                `${kvRow(`${p}اونر`, 'منح أونر بالردّ')}\n` +
                `${kvRow(`${p}ضبط`, 'حماية هذا القروب بالأزرار')}\n` +
                `${kvRow(`${p}الهدف`, 'قروب أوامر القروبات من الخاص')}\n` +
                `${kvRow(`${p}بوت`, 'تشغيل/إيقاف البوت في قروب من الخاص')}\n` +
                `${kvRow(`${p}نخبة`, 'قائمة النخبة')}\n` +
                `${kvRow(`${p}قروب`, 'توزيع الإشعارات')}\n` +
                `${kvRow(`${p}فحص / ${p}اجهزة`, 'الحالة والأجهزة')}\n` +
                `${kvRow(`${p}لوق / ${p}تقييد`, 'اللوق والتقييد')}\n` +
                `${kvRow(`${p}تحديث / ${p}حدث / ${p}مشاكل`, 'تحديث وصيانة')}`,
            buttons: [
                selectMenuButton('إدارة النظام', [{
                    title: 'خيارات النظام',
                    rows: [
                        { title: 'الإعدادات', id: `${p}اعدادات` },
                        { title: 'وضع النخبة', id: `${p}وضع` },
                        { title: 'الأونر', id: `${p}اونر` },
                        { title: 'ضبط هذا القروب', id: `${p}ضبط` },
                        { title: 'هدف أوامر القروبات', id: `${p}الهدف` },
                        { title: 'تشغيل/إيقاف البوت في قروب', id: `${p}بوت` },
                        { title: 'قروب الإشعارات', id: `${p}قروب` },
                    ],
                }]),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'قروب': {
            title: 'القروب.',
            body:
                `${kvRow(`${p}مراقب`, 'رصد الإشراف والطرد')}\n` +
                `${kvRow(`${p}طرد / ${p}ترقية / ${p}تنزيل`, 'إدارة الأعضاء')}\n` +
                `${kvRow(`${p}منشن`, 'منشن للجميع')}\n` +
                `${kvRow(`${p}قروبات`, 'قائمة القروبات')}\n` +
                `${kvRow(`${p}رابط / ${p}jid`, 'الرابط والمعرّف')}\n` +
                `${kvRow(`${p}طوارئ / ${p}قفل / ${p}فتح`, 'قفل القروب')}`,
            buttons: [
                quickButton('قروباتي', `${p}قروبات`),
                quickButton('المراقب', `${p}مراقب`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'ترفيه': {
            title: 'الترفيه.',
            body:
                `${kvRow(`${p}تيك2`, 'تحميل تيك توك')}\n` +
                `${kvRow(`${p}كتابة / ${p}انهاء`, 'لعبة الكتابة')}`,
            buttons: [
                quickButton('ابدأ كتابة', `${p}كتابة`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
    };

    const selected = sections[category];
    if (selected) {
        return sendInteractiveCard(sock, chatId, {
            title: selected.title,
            body: selected.body,
            buttons: selected.buttons,
            fallbackHint: `\`${p}اوامر\``,
            quoted: msg,
        });
    }

    const index = commandIndex();

    // شكل الأزرار المطلوب: زرّان أصليان فقط (MENU يفتح قائمة الأقسام + DEV رابط).
    await sendInteractiveCard(sock, chatId, {
        title: 'أوامر أثير.',
        body: welcomeBody(index, sender?.name || msg.pushName || 'عضو'),
        buttons: [
            selectMenuButton('MENU', [{
                title: 'الأقسام',
                rows: [
                    { title: 'الحماية', description: 'أوامر الحماية والفحص', id: `${p}اوامر حماية` },
                    { title: 'النظام', description: 'الإعدادات والنخبة', id: `${p}اوامر نظام` },
                    { title: 'القروب', description: 'إدارة الأعضاء والقروبات', id: `${p}اوامر قروب` },
                    { title: 'الترفيه', description: 'الألعاب والوسائط', id: `${p}اوامر ترفيه` },
                    { title: 'الإعدادات', description: 'لوحة التحكم', id: `${p}اعدادات` },
                ],
            }]),
            DEV_BUTTON,
        ],
        fallbackHint: `\`${p}اوامر حماية\` | \`${p}اوامر نظام\` | \`${p}اوامر قروب\` | \`${p}اوامر ترفيه\``,
        quoted: msg,
    });
}

export default { Atheer, execute };
