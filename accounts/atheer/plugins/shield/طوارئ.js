// ══════════════════════════════════════════════════════════════════════════════
//  طوارئ.js — قفل الطوارئ الفوري وإغلاق/فتح القروب بأزرار واضحة (Atheer v2.2)
// ══════════════════════════════════════════════════════════════════════════════

import { getCachedGroupMetadata, pacedCall } from '../../engine/waCache.js';
import { sendRoutedAlert } from '../../core/notifyRouter.js';
import { sendInteractiveCard, quickButton, atheerCard, extractMessageInput, kvRow, statusMark } from '../../core/ui.js';

const Atheer = {
    command:     ['طوارئ', 'قفل', 'فتح'],
    description: 'قفل طوارئ فوري (إغلاق القروب + تجديد الرابط) أو قفل وفتح الدردشة',
    elite:       'on',
    group:       true,
    prv:         false,
    lock:        'off',
};

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const raw = extractMessageInput(msg);
    const cmd = raw.split(/\s+/)[0]?.replace(/^[^\u0600-\u06FFa-zA-Z0-9_]+/, '').toLowerCase() || '';
    const sub = (args?.[0] || raw.split(/\s+/)[1] || '').trim().toLowerCase();

    if (cmd === 'فتح') {
        try {
            await pacedCall('groupSetting', () => sock.groupSettingUpdate(chatId, 'not_announcement'), { minGapMs: 250 });
            return sendInteractiveCard(sock, chatId, {
                title: 'فتح القروب.',
                body: 'الحالة: الدردشة مفتوحة للجميع.',
                buttons: [
                    quickButton('قفل القروب', '.قفل'),
                    quickButton('طوارئ', '.طوارئ سؤال'),
                ],
                quoted: msg,
            });
        } catch (err) {
            return sock.sendMessage(chatId, { text: atheerCard('تعذر الفتح.', `تأكد أن البوت مشرف:\n${err?.message}`) }, { quoted: msg });
        }
    }

    if (cmd === 'قفل') {
        try {
            await pacedCall('groupSetting', () => sock.groupSettingUpdate(chatId, 'announcement'), { minGapMs: 250 });
            return sendInteractiveCard(sock, chatId, {
                title: 'قفل القروب.',
                body: 'الحالة: الدردشة للمشرفين فقط.',
                buttons: [quickButton('فتح القروب', '.فتح')],
                quoted: msg,
            });
        } catch (err) {
            return sock.sendMessage(chatId, { text: atheerCard('تعذر القفل.', `تأكد أن البوت مشرف:\n${err?.message}`) }, { quoted: msg });
        }
    }

    // تأكيد عند الضغط من زر لتجنب إلغاء الرابط بالخطأ
    if (sub === 'سؤال') {
        return sendInteractiveCard(sock, chatId, {
            title: 'تأكيد وضع الطوارئ.',
            body: 'سيتم قفل القروب وتغيير رابط الدعوة فوراً.',
            buttons: [
                quickButton('تأكيد الطوارئ', '.طوارئ تاكيد'),
                quickButton('إلغاء', '.طوارئ الغاء'),
            ],
            quoted: msg,
        });
    }
    if (sub === 'الغاء' || sub === 'إلغاء') {
        return sock.sendMessage(chatId, { text: 'تم إلغاء الطوارئ.' }, { quoted: msg });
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
            text: atheerCard('فشل الطوارئ.', 'تأكد أن البوت مشرف في هذا القروب.'),
        }, { quoted: msg });
    }

    let groupName = chatId;
    try {
        const meta = await getCachedGroupMetadata(sock, chatId);
        if (meta?.subject) groupName = meta.subject;
    } catch {}

    await sendInteractiveCard(sock, chatId, {
        title: 'تم تفعيل الطوارئ.',
        body:
            `${kvRow('القفل', statusMark(lockedOk))}\n` +
            `${kvRow('تجديد الرابط', statusMark(revokedOk))}`,
        buttons: [quickButton('فتح القروب', '.فتح')],
        quoted: msg,
    });

    await sendRoutedAlert(sock, chatId, {
        text: atheerCard('تفعيل الطوارئ.',
            `${kvRow('القروب', groupName)}\n${kvRow('القفل', statusMark(lockedOk))}\n${kvRow('الرابط', revokedOk ? 'تم تجديده' : 'فشل')}` +
            (newCode ? `\n${kvRow('الرابط الجديد', `https://chat.whatsapp.com/${newCode}`)}` : '')),
    });
}

export default { Atheer, execute };
