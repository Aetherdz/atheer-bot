import { sendInteractiveCard, copyButton, quickButton } from '../../core/ui.js';

export default {
    Atheer: {
        command: 'jid',
        description: 'يعرض JID القروب الحالي مع زر نسخ فوري',
        elite: 'on', group: true, prv: false, lock: 'off'
    },

    execute: async ({ sock, msg }) => {
        const chatId = msg.key.remoteJid;
        await sendInteractiveCard(sock, chatId, {
            title: 'معرّف القروب (JID).',
            body: `🆔 \`${chatId}\``,
            buttons: [
                copyButton('📋 نسخ الـ JID', chatId),
                quickButton('🔗 رابط القروب', '.رابط'),
            ],
            quoted: msg,
        });
    }
};
