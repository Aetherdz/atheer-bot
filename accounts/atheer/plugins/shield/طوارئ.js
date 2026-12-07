// ══════════════════════════════════════════════════════════════════════════════
//  طوارئ.js — قفل الطوارئ الفوري وإغلاق/فتح القروب (Atheer Emergency Lock)
//  - .طوارئ : يغلق القروب على المشرفين + يغيّر رابط الدعوة فوراً + ينبّه القروب الرئيسي
//  - .قفل   : يغلق الدردشة على المشرفين فقط
//  - .فتح   : يعيد فتح الدردشة لجميع الأعضاء
// ══════════════════════════════════════════════════════════════════════════════

import { getNotifyGroup } from '../../core/protectionConfig.js';
import { getCachedGroupMetadata, pacedCall } from '../../engine/waCache.js';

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
            return sock.sendMessage(chatId, {
                text: `✧━── ❝ 🔓 *فتح القروب* ❞ ──━✧\n\n✅ تم فتح الدردشة لجميع الأعضاء.\n╰━━〔 _𝐴𝑇𝐻𝐸𝐸𝑅_ 〕━━╯`,
            }, { quoted: msg });
        } catch (err) {
            return sock.sendMessage(chatId, { text: `❌ تعذر فتح القروب (تأكد أن البوت مشرف):\n${err?.message}` }, { quoted: msg });
        }
    }

    if (cmd === 'قفل') {
        try {
            await pacedCall('groupSetting', () => sock.groupSettingUpdate(chatId, 'announcement'), { minGapMs: 250 });
            return sock.sendMessage(chatId, {
                text: `✧━── ❝ 🔒 *قفل القروب* ❞ ──━✧\n\n⛔ تم إغلاق الدردشة على المشرفين فقط.\n_لإعادة الفتح أرسل:_ \`.فتح\``,
            }, { quoted: msg });
        } catch (err) {
            return sock.sendMessage(chatId, { text: `❌ تعذر قفل القروب (تأكد أن البوت مشرف):\n${err?.message}` }, { quoted: msg });
        }
    }

    // أمر .طوارئ — قفل + إبطال وتجديد رابط الدعوة في نفس اللحظة!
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
            text: '❌ فشل تفعيل وضع الطوارئ. تأكد أن البوت مشرف في هذا القروب.',
        }, { quoted: msg });
    }

    let groupName = chatId;
    try {
        const meta = await getCachedGroupMetadata(sock, chatId);
        if (meta?.subject) groupName = meta.subject;
    } catch {}

    await sock.sendMessage(chatId, {
        text:
`✧━── ❝ 🚨 *وضع الطوارئ مفعّل* ❞ ──━✧

✦ قفل الدردشة للمشرفين  ┊  ${lockedOk ? '✅ تم' : '❌ فشل'}
✦ إبطال وتجديد رابط الدعوة  ┊  ${revokedOk ? '✅ تم' : '❌ فشل'}

*◈─────⋆⋅☆⋅⋆─────◈*
_لإلغاء الإغلاق أرسل:_ \`.فتح\``,
    }, { quoted: msg });

    // إشعار فوري للقروب الرئيسي (بما فيها الرابط الجديد للأونر/المشرفين)
    const notifyJid = getNotifyGroup();
    if (notifyJid && notifyJid.endsWith('@g.us') && notifyJid !== chatId) {
        await pacedCall('notifySend', () => sock.sendMessage(notifyJid, {
            text:
`🚨 *تفعيل وضع الطوارئ — 𝐀𝐓𝐇𝐄𝐄𝐑*

🏷️ القروب: ${groupName}
🔒 القفل: ${lockedOk ? 'مغلق للمشرفين ✅' : 'فشل ❌'}
🔗 تجديد الرابط: ${revokedOk ? 'تم إبطال القديم ✅' : 'فشل ❌'}` +
(newCode ? `\n🆕 الرابط الجديد: https://chat.whatsapp.com/${newCode}` : '') +
`\n🕒 الوقت: ${new Date().toLocaleString('ar-DZ', { hour12: false })}`,
        }), { minGapMs: 300 }).catch(() => {});
    }
}

export default { Atheer, execute };
