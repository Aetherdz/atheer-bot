// ══════════════════════════════════════════════════════════════════════════════
//  اوامر.js — قائمة أوامر أثير التفاعلية بالأقسام (Atheer v2.2)
//  - مختصرة: قسم واحد لكل مجموعة، قابل للفتح بالزر أو بكتابة .اوامر <القسم>
//  - كل أمر مذكور هنا مسجّل فعلياً في الإضافات (بدون أسماء وهمية)
// ══════════════════════════════════════════════════════════════════════════════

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
            title: 'أوامر الحماية.',
            body:
                `\`${p}طلبات\` ◂ عرض وقبول ورفض طلبات الانضمام\n` +
                `\`${p}حظر\` / \`${p}فك_حظر\` ◂ القائمة السوداء ومفاتيح الدول\n` +
                `\`${p}طرد_بوت\` ◂ طرد من يربط بوت أو جهاز\n` +
                `\`${p}روابط\` ◂ حذف الروابط\n` +
                `\`${p}حالات\` ◂ حذف حالات القروب\n` +
                `\`${p}سبام\` ◂ قفل عند الإغراق`,
            buttons: [
                quickButton('الطلبات', `${p}طلبات`),
                quickButton('الإعدادات', `${p}اعدادات`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'نظام': {
            title: 'أوامر النظام.',
            body:
                `\`${p}اعدادات\` ◂ لوحة التحكم\n` +
                `\`${p}فحص\` ◂ سرعة الاستجابة والكاش\n` +
                `\`${p}اجهزة\` ◂ الأجهزة المرتبطة بالحساب\n` +
                `\`${p}لوق\` ◂ إظهار وإخفاء اللوق\n` +
                `\`${p}تقييد\` ◂ تقييد الردود لمنع السبام\n` +
                `\`${p}تحديث\` ◂ تحديث البوت`,
            buttons: [
                quickButton('الإعدادات', `${p}اعدادات`),
                quickButton('فحص', `${p}فحص`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'قروب': {
            title: 'أوامر القروب.',
            body:
                `\`${p}مراقب\` ◂ مراقبة صلاحيات المشرفين\n` +
                `\`${p}رابط\` ◂ رابط دعوة القروب\n` +
                `\`${p}jid\` ◂ معرّف القروب\n` +
                `\`${p}ترحيب\` ◂ رسالة الدخول\n` +
                `\`${p}طوارئ\` / \`${p}قفل\` / \`${p}فتح\` ◂ قفل وتجديد الرابط`,
            buttons: [
                quickButton('رابط القروب', `${p}رابط`),
                quickButton('معرّف القروب', `${p}jid`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'ترفيه': {
            title: 'الوسائط والألعاب.',
            body:
                `\`${p}تيك2 <رابط>\` ◂ تحميل تيك توك\n` +
                `\`${p}كتابة\` ◂ بدء جولة الكتابة\n` +
                `\`${p}انهاء\` ◂ إنهاء الجولة وعرض الفائزين`,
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
            fallbackHint: `اكتب \`${p}اوامر\` للرجوع للأقسام.`,
            quoted: msg,
        });
    }

    await sendInteractiveCard(sock, chatId, {
        title: 'قائمة أوامر أثير.',
        body:
            `اختر القسم من القائمة لعرض أوامره.\n` +
            `الأقسام: الحماية · النظام · القروب · الترفيه`,
        buttons: [
            selectMenuButton('اختر القسم', [{
                title: 'أقسام بوت أثير',
                rows: [
                    { title: 'الحماية', description: 'الطلبات، الحظر، طرد البوتات، الروابط، الحالات، السبام', id: `${p}اوامر حماية` },
                    { title: 'النظام', description: 'الإعدادات، الفحص، الأجهزة، اللوق، التقييد، التحديث', id: `${p}اوامر نظام` },
                    { title: 'القروب', description: 'المراقب، الرابط، jid، الترحيب، الطوارئ', id: `${p}اوامر قروب` },
                    { title: 'الترفيه', description: 'تحميل تيك توك ولعبة الكتابة', id: `${p}اوامر ترفيه` },
                ],
            }]),
            quickButton('الإعدادات', `${p}اعدادات`),
            quickButton('فحص', `${p}فحص`),
            DEV_BUTTON,
        ],
        fallbackHint: `أرسل \`${p}اوامر حماية\` أو \`${p}اوامر نظام\` أو \`${p}اوامر قروب\` أو \`${p}اوامر ترفيه\``,
        quoted: msg,
    });
}

export default { Atheer, execute };
