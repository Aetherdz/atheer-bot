// ══════════════════════════════════════════════════════════════════════════════
//  منشن.js — منشن مخفي سريع لكل أعضاء القروب للإعلانات (Atheer v2.2)
// ══════════════════════════════════════════════════════════════════════════════

import { getCachedGroupMetadata, pacedCall } from '../../engine/waCache.js';

const Atheer = {
    command: ['منشن', 'تاق', 'tagall'],
    description: 'إرسال إعلان مع منشن مخفي لكل أعضاء القروب',
    elite: 'on',
    group: true,
    prv: false,
    lock: 'off',
};

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const textArg = (args || []).join(' ').trim();
    const quotedText =
        msg.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation ||
        msg.message?.extendedTextMessage?.contextInfo?.quotedMessage?.extendedTextMessage?.text ||
        '';
    const text = textArg || quotedText || 'تنبيه للجميع.';

    let participants = [];
    try {
        const meta = await getCachedGroupMetadata(sock, chatId);
        participants = Array.isArray(meta?.participants) ? meta.participants : [];
    } catch (err) {
        return sock.sendMessage(chatId, { text: `تعذر جلب أعضاء القروب: ${err?.message || err}` }, { quoted: msg });
    }

    const mentions = participants
        .map((p) => p?.phoneNumber || p?.id || p?.jid)
        .filter((j) => typeof j === 'string' && (j.endsWith('@s.whatsapp.net') || j.endsWith('@lid')));

    await pacedCall('tagAll', () => sock.sendMessage(chatId, {
        text,
        mentions,
    }, { quoted: msg }), { minGapMs: 300 });
}

export default { Atheer, execute };
