// ══════════════════════════════════════════════════════════════════════════════
//  اوامر.js — قائمة أوامر أثير التفاعلية بالأقسام (Atheer v2.4)
//  - مختصرة، منظمة بزخرفة *⧉┆◞الحقل ⪼〔القيمة〕*، حد أقصى 3 أزرار
//  - كل أمر مذكور هنا مسجّل فعلياً ومطابق لوظيفته الحقيقية
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
import {
    sendInteractiveCard,
    quickButton,
    selectMenuButton,
    extractMessageInput,
    kvRow,
    noteBlock,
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

    let category = (Array.isArray(args) && args.length ? args.join(' ') : '').trim().toLowerCase();
    if (!category) {
        const raw = extractMessageInput(msg);
        category = raw.split(/\s+/).slice(1).join(' ').trim().toLowerCase();
    }

    const sections = {
        'حماية': {
            title: 'أوامر الحماية.',
            body:
                `${kvRow(`${p}جهات`, 'حذف جهات الاتصال + رصد المرسل')}\n` +
                `${kvRow(`${p}راقب`, 'رقيب الأجهزة للجدد (12 ساعة)')}\n` +
                `${kvRow(`${p}كشف`, 'كشف الأجهزة المرتبطة لأي قروب')}\n` +
                `${kvRow(`${p}طلبات`, 'عرض وقبول ورفض الطلبات + كل القروبات')}\n` +
                `${kvRow(`${p}بوتات`, 'طرد رابطي الأجهزة + فحص كل القروبات')}\n` +
                `${kvRow(`${p}حظر / ${p}فك`, 'القائمة السوداء ومفاتيح الدول')}\n` +
                `${kvRow(`${p}روابط / ${p}حالات / ${p}سبام`, 'حماية القروب التلقائية')}`,
            buttons: [
                quickButton('الطلبات', `${p}طلبات`),
                quickButton('رقيب الأجهزة', `${p}راقب`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'نظام': {
            title: 'أوامر النظام.',
            body:
                `${kvRow(`${p}اعدادات`, 'لوحة التحكم الشاملة')}\n` +
                `${kvRow(`${p}نخبة`, 'إضافة وإزالة وعرض النخبة')}\n` +
                `${kvRow(`${p}قروب`, 'توزيع إشعارات القروبات على خانات')}\n` +
                `${kvRow(`${p}فحص / ${p}اجهزة`, 'الأداء والأجهزة المرتبطة')}\n` +
                `${kvRow(`${p}لوق / ${p}تقييد`, 'لوق التيرمنال وتقييد الردود')}\n` +
                `${kvRow(`${p}تحديث / ${p}حدث / ${p}مشاكل`, 'تحديث وإعادة تحميل وفحص')}`,
            buttons: [
                quickButton('الإعدادات', `${p}اعدادات`),
                quickButton('توزيع الإشعارات', `${p}قروب`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'قروب': {
            title: 'أوامر القروب.',
            body:
                `${kvRow(`${p}مراقب`, 'رصد الترقية والسحب والطرد بكل القروبات')}\n` +
                `${kvRow(`${p}طرد / ${p}ترقية / ${p}تنزيل`, 'إدارة الأعضاء بالرد أو المنشن')}\n` +
                `${kvRow(`${p}منشن`, 'إعلان بمنشن مخفي للجميع')}\n` +
                `${kvRow(`${p}قروبات`, 'قائمة قروبات البوت وعدد أعضائها')}\n` +
                `${kvRow(`${p}رابط / ${p}jid`, 'رابط الدعوة ومعرّف القروب')}\n` +
                `${kvRow(`${p}طوارئ / ${p}قفل / ${p}فتح`, 'قفل فوري وتجديد الرابط')}`,
            buttons: [
                quickButton('قروباتي', `${p}قروبات`),
                quickButton('مراقب القروبات', `${p}مراقب`),
                quickButton('رجوع', `${p}اوامر`),
            ],
        },
        'ترفيه': {
            title: 'الوسائط والألعاب.',
            body:
                `${kvRow(`${p}تيك2`, 'تحميل تيك توك مباشرة')}\n` +
                `${kvRow(`${p}كتابة / ${p}انهاء`, 'جولة الكتابة السريعة وترتيب الفائزين')}`,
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
            `${kvRow('الأقـسـام', 'الحماية · النظام · القروب · الترفيه')}\n\n` +
            noteBlock('اختر القسم من القائمة بالأسفل لعرض أوامره فوراً.'),
        buttons: [
            selectMenuButton('اختر القسم', [{
                title: 'أقسام بوت أثير',
                rows: [
                    { title: 'الحماية', description: 'الجهات، الرقيب، الكشف، الطلبات، البوتات، الحظر، الروابط', id: `${p}اوامر حماية` },
                    { title: 'النظام', description: 'الإعدادات، النخبة، توجيه الإشعارات، الفحص، التحديث', id: `${p}اوامر نظام` },
                    { title: 'القروب', description: 'المراقب، الطرد، الترقية، المنشن، القروبات، الطوارئ', id: `${p}اوامر قروب` },
                    { title: 'الترفيه', description: 'تحميل تيك توك ولعبة الكتابة', id: `${p}اوامر ترفيه` },
                ],
            }]),
            quickButton('الإعدادات', `${p}اعدادات`),
            DEV_BUTTON,
        ],
        fallbackHint: `أرسل \`${p}اوامر حماية\` | \`${p}اوامر نظام\` | \`${p}اوامر قروب\` | \`${p}اوامر ترفيه\``,
        quoted: msg,
    });
}

export default { Atheer, execute };
