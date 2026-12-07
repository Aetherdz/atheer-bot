// ══════════════════════════════════════════════════════════════════════════════
//  اوامر.js — قائمة أوامر أثير التفاعلية بالأقسام والأزرار الحديثة (Atheer v2.2)
//  - مختصرة وأنيقة، كل الأوامر المذكورة حقيقية ومفحوصة 100%
//  - تعمل عند الضغط على أي قسم في القائمة المنسدلة أو بكتابة .اوامر <القسم>
// ══════════════════════════════════════════════════════════════════════════════

import { getPlugins } from '../../engine/plugins.js';
import config from '../../core/config.js';
import {
    sendInteractiveCard,
    quickButton,
    selectMenuButton,
    extractMessageInput,
    DEV_BUTTON,
} from '../../core/ui.js';

const Atheer = {
    command: ['اوامر', 'الأوامر', 'مساعدة', 'منيو', 'menu', 'help'],
    description: 'يعرض أقسام أوامر بوت أثير بأزرار حديثة',
    elite: 'off',
    group: false,
    prv: false,
    lock: 'off',
};

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const p = config.prefix || '.';

    // قراءة القسم من args أو من الزر المضغوط عبر extractMessageInput
    let category = (Array.isArray(args) && args.length ? args.join(' ') : '').trim().toLowerCase();
    if (!category) {
        const raw = extractMessageInput(msg);
        category = raw.split(/\s+/).slice(1).join(' ').trim().toLowerCase();
    }

    const sections = {
        'حماية': {
            title: 'أوامر الحماية والأمن.',
            body:
                `✦ \`${p}سبام\` ◂ قفل 15ث عند الإغراق + منع Virtex\n` +
                `✦ \`${p}حالات\` ◂ حذف حالات القروب تلقائياً\n` +
                `✦ \`${p}روابط\` ◂ حذف الروابط تلقائياً بدون طرد\n` +
                `✦ \`${p}طلبات\` / \`${p}طلبات كل\` ◂ فحص وقبول الطلبات\n` +
                `✦ \`${p}طرد_بوت\` / \`${p}طرد_بوت كل\` ◂ طرد رابطي البوتات\n` +
                `✦ \`${p}حظر\` / \`${p}فك_حظر\` ◂ القائمة السوداء ومفاتيح الدول`,
            buttons: [
                quickButton('📋 الطلبات', `${p}طلبات`),
                quickButton('⚙️ الإعدادات', `${p}اعدادات`),
                quickButton('🔙 الأقسام', `${p}اوامر`),
            ],
        },
        'نظام': {
            title: 'أوامر النظام والإدارة.',
            body:
                `✦ \`${p}اعدادات\` ◂ لوحة التحكم بالأزرار\n` +
                `✦ \`${p}فحص\` ◂ سرعة الاستجابة والكاش و 429\n` +
                `✦ \`${p}اجهزة\` ◂ فحص الأجهزة المرتبطة بالحساب\n` +
                `✦ \`${p}لوق\` ◂ إخفاء وإظهار لوق التيرمنال\n` +
                `✦ \`${p}تقييد\` ◂ تقييد ردود البوت لمنع السبام\n` +
                `✦ \`${p}تحديث\` / \`${p}حدث\` / \`${p}مشاكل\` ◂ تحديث وإدارة`,
            buttons: [
                quickButton('⚙️ الإعدادات', `${p}اعدادات`),
                quickButton('⚡ فحص', `${p}فحص`),
                quickButton('🔙 الأقسام', `${p}اوامر`),
            ],
        },
        'قروب': {
            title: 'أوامر القروب.',
            body:
                `✦ \`${p}مراقب\` ◂ مراقب ترقية وسحب المشرفين\n` +
                `✦ \`${p}رابط\` ◂ استخراج ونسخ رابط دعوة القروب\n` +
                `✦ \`${p}jid\` ◂ عرض ونسخ معرّف القروب\n` +
                `✦ \`${p}ترحيب\` ◂ تخصيص رسالة الدخول التلقائية\n` +
                `✦ \`${p}طوارئ\` / \`${p}قفل\` / \`${p}فتح\` ◂ قفل فوري وتجديد الرابط`,
            buttons: [
                quickButton('🔗 رابط القروب', `${p}رابط`),
                quickButton('🆔 معرّف القروب', `${p}jid`),
                quickButton('🔙 الأقسام', `${p}اوامر`),
            ],
        },
        'ترفيه': {
            title: 'الوسائط والألعاب.',
            body:
                `✦ \`${p}تيك2 <رابط>\` ◂ تحميل تيك توك فوري (HD/SD)\n` +
                `✦ \`${p}كتابة\` ◂ بدء جولة الكتابة السريعة\n` +
                `✦ \`${p}انهاء\` ◂ إنهاء الجولة وعرض ترتيب الفائزين`,
            buttons: [
                quickButton('🎮 ابدأ كتابة', `${p}كتابة`),
                quickButton('🔙 الأقسام', `${p}اوامر`),
            ],
        },
    };

    const selected = sections[category];
    if (selected) {
        return sendInteractiveCard(sock, chatId, {
            title: selected.title,
            body: selected.body,
            buttons: selected.buttons,
            quoted: msg,
        });
    }

    const totalCmds = Object.keys(getPlugins()).length;

    await sendInteractiveCard(sock, chatId, {
        title: 'قائمة أوامر أثير.',
        body:
            `✦ اختر القسم من القائمة بالأسفل لعرض أوامره فوراً\n` +
            `✦ \`🛡️ الحماية\`  ┊  \`⚙️ النظام\`  ┊  \`👥 القروب\`  ┊  \`🎵 الترفيه\`\n` +
            `_إجمالي الأوامر الجاهزة: ${totalCmds} أمراً_`,
        buttons: [
            selectMenuButton('📋 اختر قسم الأوامر', [{
                title: 'أقسام بوت أثير',
                rows: [
                    { title: '🛡️ أوامر الحماية', description: 'السبام، الحالات، الروابط، الطلبات، طرد البوتات، الحظر', id: `${p}اوامر حماية` },
                    { title: '⚙️ أوامر النظام', description: 'الإعدادات، الفحص، الأجهزة، اللوق، التقييد، التحديث', id: `${p}اوامر نظام` },
                    { title: '👥 أوامر القروب', description: 'المراقب، الرابط، JID، الترحيب، الطوارئ والقفل', id: `${p}اوامر قروب` },
                    { title: '🎵 الوسائط والألعاب', description: 'تحميل تيك توك وفعالية الكتابة السريعة', id: `${p}اوامر ترفيه` },
                ],
            }]),
            quickButton('⚙️ الإعدادات', `${p}اعدادات`),
            quickButton('⚡ فحص', `${p}فحص`),
            DEV_BUTTON,
        ],
        fallbackHint: `أرسل: \`${p}اوامر حماية\` | \`${p}اوامر نظام\` | \`${p}اوامر قروب\` | \`${p}اوامر ترفيه\``,
        quoted: msg,
    });
}

export default { Atheer, execute };
