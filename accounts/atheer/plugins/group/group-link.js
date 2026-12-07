import { sendInteractiveCard, copyButton, urlButton, atheerCard } from '../../core/ui.js';
import { getCachedInviteCode } from '../../engine/waCache.js';

export default {
    Atheer: {
        command: "رابط",
        description: "يجلب رابط دعوة القروب الحالي أو أي قروب عبر ID مع زر نسخ وفتح",
        elite: "on",
    },
    execute: async ({ sock, msg, args }) => {
        const chatId = msg.key.remoteJid;
        let groupId = args[0]?.trim();

        if (!groupId) {
            if (chatId.endsWith("@g.us")) {
                groupId = chatId;
            } else {
                return sock.sendMessage(chatId, {
                    text: atheerCard('استخراج رابط القروب.', '❗ أرسل ID القروب أو استخدم الأمر داخل القروب:\n`.رابط 120363000000000000@g.us`'),
                }, { quoted: msg });
            }
        }

        const fullId = groupId.includes("@g.us") ? groupId : `${groupId}@g.us`;

        try {
            const code = await getCachedInviteCode(sock, fullId) || await sock.groupInviteCode(fullId);
            const link = `https://chat.whatsapp.com/${code}`;

            await sendInteractiveCard(sock, chatId, {
                title: 'رابط دعوة القروب.',
                body: `🔗 \`${link}\``,
                buttons: [
                    copyButton('📋 نسخ الرابط', link),
                    urlButton('🔗 فتح الرابط', link),
                ],
                quoted: msg,
            });
        } catch (err) {
            await sock.sendMessage(chatId, {
                text: atheerCard('تعذر جلب الرابط.', `❌ ${err?.message}\n\nتأكد أن البوت مشرف في القروب.`),
            }, { quoted: msg });
        }
    }
};
