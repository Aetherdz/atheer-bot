// ══════════════════════════════════════════════════════════════════════════════
//  اوامر.js — قائمة أوامر أثير المختصرة بالأقسام (Atheer v2.4)
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
import {
    sendInteractiveCard,
    quickButton,
    selectMenuButton,
    extractMessageInput,
    kvRow,
    DEV_BUTTON,
} from '../../core/ui.js';

const Atheer = {
    command: ['اوامر', 'الأوامر', 'مساعدة', 'منيو', 'menu', 'help'],
    description: 'أقسام أوامر البوت',
    elite: 'off',
    group: false,
    prv: false,
    lock: 'off',
};

async function execute({ sock, msg, args }) {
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
                `${kvRow(`${p}نخبة`, 'قائمة النخبة')}\n` +
                `${kvRow(`${p}قروب`, 'توزيع الإشعارات')}\n` +
                `${kvRow(`${p}فحص / ${p}اجهزة`, 'الحالة والأجهزة')}\n` +
                `${kvRow(`${p}لوق / ${p}تقييد`, 'اللوق والتقييد')}\n` +
                `${kvRow(`${p}تحديث / ${p}حدث / ${p}مشاكل`, 'تحديث وصيانة')}`,
            buttons: [
                quickButton('الإعدادات', `${p}اعدادات`),
                quickButton('الإشعارات', `${p}قروب`),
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

    await sendInteractiveCard(sock, chatId, {
        title: 'أوامر أثير.',
        body: kvRow('الأقـسـام', 'الحماية · النظام · القروب · الترفيه'),
        buttons: [
            selectMenuButton('اختر القسم', [{
                title: 'الأقسام',
                rows: [
                    { title: 'الحماية', description: 'جهات · راقب · كشف · طلبات · بوتات · حظر', id: `${p}اوامر حماية` },
                    { title: 'النظام', description: 'اعدادات · نخبة · قروب · فحص · تحديث', id: `${p}اوامر نظام` },
                    { title: 'القروب', description: 'مراقب · طرد · ترقية · منشن · قروبات · طوارئ', id: `${p}اوامر قروب` },
                    { title: 'الترفيه', description: 'تيك2 · كتابة', id: `${p}اوامر ترفيه` },
                ],
            }]),
            quickButton('الإعدادات', `${p}اعدادات`),
            DEV_BUTTON,
        ],
        fallbackHint: `\`${p}اوامر حماية\` | \`${p}اوامر نظام\` | \`${p}اوامر قروب\` | \`${p}اوامر ترفيه\``,
        quoted: msg,
    });
}

export default { Atheer, execute };
