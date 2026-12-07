// ══════════════════════════════════════════════════════════════════════════════
//  طوارئ.js — قفل الطوارئ الفوري وإغلاق/فتح القروب بأزرار تفاعلية (Atheer v2.1)
// ══════════════════════════════════════════════════════════════════════════════

import { getNotifyGroup } from '../../core/protectionConfig.js';
import { getCachedGroupMetadata, pacedCall } from '../../engine/waCache.js';
import { sendInteractiveCard, quickButton, atheerCard } from '../../core/ui.js';

const Atheer = {
    command:     ['طوارئ', 'قفل', 'فتح'],
    description: 'قفل طوارئ فوري (إغلاق القروب + تجديد الرابط) أو قفل وفتح الدردشة',
    elite:       'on',
    group:       true,
    prv:         false,
    lock:        'off',
};

async function execute({ sock, msg }) {
    const chatId = msg.key.remoteJid;
    const raw = (msg.message?.conversation || msg.message?.extendedTextMessage?.text || '').trim();
    const cmd = raw.split(/\s+/)[0]?.replace(/^[^\u0600-\u06FFa-zA-Z0-9_]+/, '').toLowerCase() || '';

    if (cmd === 'فتح') {
        try {
            await pacedCall('groupSetting', () => sock.groupSettingUpdate(chatId, 'not_announcement'), { minGapMs: 250 });
            return sendInteractiveCard(sock, chatId, {
                title: 'فتح القروب.',
                body: '🔓 *تم فتح الدردشة لجميع الأعضاء.*',
                buttons: [quickButton('🔒 قفل القروب', '.قفل'), quickButton('🚨 طوارئ', '.طوارئ')],
                quoted: msg,
            });
        } catch (err) {
            return sock.sendMessage(chatId, { text: atheerCard('تعذر الفتح.', `❌ تأكد أن البوت مشرف:\n${err?.message}`) }, { quoted: msg });
        }
    }

    if (cmd === 'قفل') {
        try {
            await pacedCall('groupSetting', () => sock.groupSettingUpdate(chatId, 'announcement'), { minGapMs: 250 });
            return sendInteractiveCard(sock, chatId, {
                title: 'قفل القروب.',
                body: '🔒 *تم إغلاق الدردشة على المشرفين فقط.*',
                buttons: [quickButton('🔓 فتح القروب الآن', '.فتح')],
                quoted: msg,
            });
        } catch (err) {
            return sock.sendMessage(chatId, { text: atheerCard('تعذر القفل.', `❌ تأكد أن البوت مشرف:\n${err?.message}`) }, { quoted: msg });
        }
    }

    let lockedOk = false;
    let revokedOk = false;
    let newCode = null;

    await Promise.all([
        pacedCall('groupSetting', () => sock.groupSettingUpdate(chatId, 'announcement'), { minGapMs: 200 })
            .then(() => { lockedOk = true; })
            .catch(() => {}),
        pacedCall('groupInvite', () => sock.groupRevokeInvite(chatId), { minGapMs: 200 })
            .then((code) => { revokedOk = true; newCode = code; })
            .catch(() => {}),
    ]);

    if (!lockedOk && !revokedOk) {
        return sock.sendMessage(chatId, {
            text: atheerCard('فشل الطوارئ.', '❌ تأكد أن البوت مشرف في هذا القروب.'),
        }, { quoted: msg });
    }

    let groupName = chatId;
    try {
        const meta = await getCachedGroupMetadata(sock, chatId);
        if (meta?.subject) groupName = meta.subject;
    } catch {}

    await sendInteractiveCard(sock, chatId, {
        title: 'وضع الطوارئ مفعّل.',
        body:
            `✦ قفل الدردشة للمشرفين  ┊  ${lockedOk ? '✅ تم' : '❌ فشل'}\n` +
            `✦ إبطال وتجديد رابط الدعوة  ┊  ${revokedOk ? '✅ تم' : '❌ فشل'}`,
        buttons: [quickButton('🔓 فتح القروب الآن', '.فتح')],
        quoted: msg,
    });

    const notifyJid = getNotifyGroup();
    if (notifyJid && notifyJid.endsWith('@g.us') && notifyJid !== chatId) {
        await pacedCall('notifySend', () => sock.sendMessage(notifyJid, {
            text: atheerCard(
                'تفعيل وضع الطوارئ.',
                `🏷️ القروب: ${groupName}\n🔒 القفل: ${lockedOk ? 'مغلق للمشرفين ✅' : 'فشل ❌'}\n🔗 تجديد الرابط: ${revokedOk ? 'تم إبطال القديم ✅' : 'فشل ❌'}` +
                (newCode ? `\n🆕 الرابط الجديد: https://chat.whatsapp.com/${newCode}` : '') +
                `\n🕒 الوقت: ${new Date().toLocaleString('ar-DZ', { hour12: false })}`
            ),
        }), { minGapMs: 300 }).catch(() => {});
    }
}

export default { Atheer, execute };
