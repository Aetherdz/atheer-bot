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
                `\`${p}جهات\` حذف جهات الاتصال + رصد المرسل\n` +
                `\`${p}طلبات\` / \`${p}طلبات كل\` إدارة الطلبات\n` +
                `\`${p}حظر\` / \`${p}فك\` القائمة السوداء ومفاتيح الدول\n` +
                `\`${p}بوتات\` / \`${p}بوتات كل\` طرد رابطي الأجهزة\n` +
                `\`${p}روابط\` الروابط · \`${p}حالات\` الحالات · \`${p}سبام\` السبام`,
            buttons: [
                quickButton('الطلبات', `${p}طلبات`),
                quickButton('جهات الاتصال', `${p}جهات`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'نظام': {
            title: 'أوامر النظام.',
            body:
                `\`${p}اعدادات\` لوحة التحكم · \`${p}نخبة\` إدارة النخبة\n` +
                `\`${p}فحص\` الأداء · \`${p}اجهزة\` الأجهزة · \`${p}لوق\` اللوق\n` +
                `\`${p}تقييد\` التقييد · \`${p}تحديث\` التحديث\n` +
                `\`${p}حدث\` إعادة تحميل · \`${p}مشاكل\` الأخطاء`,
            buttons: [
                quickButton('الإعدادات', `${p}اعدادات`),
                quickButton('النخبة', `${p}نخبة`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'قروب': {
            title: 'أوامر القروب.',
            body:
                `\`${p}طرد\` / \`${p}ترقية\` / \`${p}تنزيل\` إدارة الأعضاء\n` +
                `\`${p}منشن\` منشن مخفي للجميع · \`${p}قروبات\` قائمة القروبات\n` +
                `\`${p}مراقب\` رصد الإشراف · \`${p}ترحيب\` الترحيب\n` +
                `\`${p}رابط\` الرابط · \`${p}jid\` المعرّف\n` +
                `\`${p}طوارئ\` / \`${p}قفل\` / \`${p}فتح\` قفل القروب`,
            buttons: [
                quickButton('قروباتي', `${p}قروبات`),
                quickButton('مراقب المشرفين', `${p}مراقب`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'ترفيه': {
            title: 'الوسائط والألعاب.',
            body:
                `\`${p}تيك2 <رابط>\` تحميل تيك توك\n` +
                `\`${p}كتابة\` بدء جولة الكتابة · \`${p}انهاء\` إنهاء الجولة`,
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
                    { title: 'الحماية', description: 'الجهات، الطلبات، الحظر، البوتات، الروابط، الحالات، السبام', id: `${p}اوامر حماية` },
                    { title: 'النظام', description: 'الإعدادات، النخبة، الفحص، الأجهزة، اللوق، التقييد، التحديث', id: `${p}اوامر نظام` },
                    { title: 'القروب', description: 'الطرد، الترقية، المنشن، القروبات، المراقب، الترحيب، الطوارئ', id: `${p}اوامر قروب` },
                    { title: 'الترفيه', description: 'تحميل تيك توك ولعبة الكتابة', id: `${p}اوامر ترفيه` },
                ],
            }]),
            quickButton('الإعدادات', `${p}اعدادات`),
            DEV_BUTTON,
        ],
        fallbackHint: `أرسل \`${p}اوامر حماية\` أو \`${p}اوامر نظام\` أو \`${p}اوامر قروب\` أو \`${p}اوامر ترفيه\``,
        quoted: msg,
    });
}

export default { Atheer, execute };
