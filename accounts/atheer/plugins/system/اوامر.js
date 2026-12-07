// ══════════════════════════════════════════════════════════════════════════════
//  اوامر.js — قائمة أوامر أثير المضغوطة والتفاعلية (Atheer V2.1 UI)
// ══════════════════════════════════════════════════════════════════════════════

import { getPlugins } from '../../engine/plugins.js';
import { getProtectionConfig } from '../../core/protectionConfig.js';
import config from '../../core/config.js';
import { sendInteractiveCard, quickButton, DEV_BUTTON, SITE_BUTTON } from '../../core/ui.js';

const Atheer = {
    command:     ['اوامر', 'الأوامر', 'مساعدة', 'منيو', 'menu', 'help'],
    description: 'يعرض قائمة جميع أوامر بوت أثير مصنّفة مع أزرار تفاعلية سريعة',
    elite:       'off',
    group:       false,
    prv:         false,
    lock:        'off',
};

async function execute({ sock, msg }) {
    const chatId = msg.key.remoteJid;
    const p = config.prefix || '.';
    const prot = getProtectionConfig();
    const totalCmds = Object.keys(getPlugins()).length;

    const body =
`*🛡️ الحماية والأمن*
\`${p}سبام\` ┊ \`${p}حالات\` ┊ \`${p}روابط\` ┊ \`${p}طرد_بوت\`
\`${p}طلبات\` ┊ \`${p}حظر\` ┊ \`${p}ترحيب\` ┊ \`${p}طوارئ\` ┊ \`${p}قفل\` ┊ \`${p}فتح\`

*⚙️ النظام والإدارة*
\`${p}اعدادات\` ┊ \`${p}فحص\` ┊ \`${p}اجهزة\` ┊ \`${p}لوق\`
\`${p}تقييد\` ┊ \`${p}تحديث\` ┊ \`${p}حدث\` ┊ \`${p}مشاكل\`

*👥 القروب  &  🎵 الوسائط  &  🎮 الألعاب*
\`${p}مراقب\` ┊ \`${p}رابط\` ┊ \`${p}jid\` ┊ \`${p}تيك2\` ┊ \`${p}كتابة\` ┊ \`${p}انهاء\`

\`⚡ الأوامر: ${totalCmds} ┊ الحماية: ${prot?.antiContact?.enabled !== false ? 'نشطة ✅' : 'متوقفة ⛔'}\``;

    await sendInteractiveCard(sock, chatId, {
        title: 'قائمة أوامر أثير.',
        body,
        buttons: [
            quickButton('⚙️ الإعدادات', `${p}اعدادات`),
            quickButton('⚡ فحص النظام', `${p}فحص`),
            DEV_BUTTON,
            SITE_BUTTON,
        ],
        quoted: msg,
    });
}

export default { Atheer, execute };
