// Compact category-based Atheer command directory.
import { getPlugins } from '../../engine/plugins.js';
import config from '../../core/config.js';
import { sendInteractiveCard, quickButton, selectMenuButton, DEV_BUTTON } from '../../core/ui.js';

const Atheer = {
    command: ['اوامر', 'الأوامر', 'مساعدة', 'منيو', 'menu', 'help'],
    description: 'يعرض أقسام أوامر بوت أثير',
    elite: 'off',
    group: false,
    prv: false,
    lock: 'off',
};

async function execute({ sock, msg }) {
    const chatId = msg.key.remoteJid;
    const p = config.prefix || '.';
    const raw = msg.message?.conversation || msg.message?.extendedTextMessage?.text || '';
    const category = raw.trim().split(/\s+/).slice(1).join(' ').toLowerCase();
    const categories = {
        'حماية': ['🛡️ أوامر الحماية', [`${p}طلبات`, `${p}طرد_بوت`, `${p}حظر`, `${p}فك_حظر`, `${p}سبام`, `${p}روابط`], `${p}طلبات اعدادات`],
        'نظام': ['⚙️ أوامر النظام', [`${p}اعدادات`, `${p}فحص`, `${p}اجهزة`, `${p}لوق`, `${p}تحديث`, `${p}تقييد`], `${p}اعدادات`],
        'قروب': ['👥 أوامر القروب', [`${p}رابط`, `${p}مراقب`, `${p}jid`, `${p}ترحيب`, `${p}طوارئ`, `${p}قفل / ${p}فتح`], `${p}رابط`],
        'ترفيه': ['🎵 الوسائط والألعاب', [`${p}تيك2`, `${p}كتابة`, `${p}انهاء`, `${p}لعبة`, `${p}صورة`], `${p}تيك2`],
    };
    const selected = categories[category];
    if (selected) {
        const [title, commands, action] = selected;
        return sendInteractiveCard(sock, chatId, {
            title,
            body: `• ${commands.slice(0, 5).join('\n• ')}`,
            buttons: [quickButton('🔙 الأقسام', `${p}اوامر`), quickButton('⚡ إجراء سريع', action)],
            quoted: msg,
        });
    }

    await sendInteractiveCard(sock, chatId, {
        title: 'قائمة أوامر أثير',
        body: `مرحباً بك في أثير 🪶\n${Object.keys(getPlugins()).length} أمر متاح، منظّم في أربعة أقسام.\nاختر القسم من القائمة للوصول السريع.`,
        buttons: [
            selectMenuButton('📋 اختر قسم الأوامر', [{
                title: 'الأقسام',
                rows: [
                    { title: '🛡️ أوامر الحماية', id: `${p}اوامر حماية` },
                    { title: '⚙️ أوامر النظام', id: `${p}اوامر نظام` },
                    { title: '👥 أوامر القروب', id: `${p}اوامر قروب` },
                    { title: '🎵 الوسائط والألعاب', id: `${p}اوامر ترفيه` },
                ],
            }]),
            quickButton('⚙️ الإعدادات', `${p}اعدادات`),
            quickButton('⚡ فحص', `${p}فحص`),
            DEV_BUTTON,
        ],
        quoted: msg,
    });
}

export default { Atheer, execute };
