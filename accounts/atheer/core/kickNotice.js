// ══════════════════════════════════════════════════════════════════════════════
//  kickNotice.js — إشعار موحّد لطرد من ربط جهاز (بنفس قالب «راقب»)
//  - قروب + عضو (منشن نظيف بدون أقواس) + عدد الأجهزة + الحالة + رابط القروب + الوقت
//  - يُرسَل عبر راوتر الإشعارات (sendRoutedAlert) فيصل لقروب الإشعارات أو للأونر.
// ══════════════════════════════════════════════════════════════════════════════

import { atheerCard, kvRow, formatArabicDeviceCount } from './ui.js';
import { sendRoutedAlert } from './notifyRouter.js';
import { resolveIdentityAsync } from './identity.js';
import { formatMention } from './mentions.js';
import { getCachedGroupMetadata, getCachedInviteCode } from '../engine/waCache.js';

function victimDeviceCount(victim) {
    const list = victim?.devices || victim?.linkedDevices;
    if (Array.isArray(list)) return list.filter((d) => Number(d) > 0).length;
    const n = Number(victim?.deviceCount ?? 0);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

/**
 * يرسل إشعار طرد موحّداً (قالب راقب) لشخص أو أكثر.
 * كل ضحية: { pure, jid, pn?, queryJid?, reason?, devices?|linkedDevices?, status? }
 */
export async function notifyDeviceKicks(sock, groupId, victims, options = {}) {
    const title = options.title || 'رقيب الأجهزة.';
    const defaultStatus = options.defaultStatus || 'طُرد لربط جهاز مرتبط';
    const list = Array.isArray(victims) ? victims.filter(Boolean) : [];
    if (!list.length) return 0;

    let meta = null;
    try { meta = await getCachedGroupMetadata(sock, groupId); } catch {}
    const groupName = meta?.subject || groupId;

    let inviteLine = '';
    try {
        const code = await getCachedInviteCode(sock, groupId);
        if (code) inviteLine = kvRow('الـرابـط', `https://chat.whatsapp.com/${code}`);
    } catch {}

    const mentions = [];
    const blocks = [];

    for (const victim of list) {
        const candidatePn = (Array.isArray(victim.candidates) ? victim.candidates : [])
            .find((c) => String(c || '').endsWith('@s.whatsapp.net'));
        const pnJid = victim.pn || victim.queryJid || candidatePn || '';
        let info = null;
        try {
            info = await resolveIdentityAsync(
                sock,
                groupId,
                { id: victim.jid, participantAlt: pnJid, lid: victim.jid },
                meta,
                { pn: pnJid }
            );
        } catch { info = null; }

        // الإشعار يذهب لقروب إشعارات غالباً مرقّم: نفضّل الرقم، ونمرّر معه lid
        // أيضاً لأن واتساب يطابق النص مع أي صيغة في mentionedJid.
        const who = formatMention({
            jid: info?.lidJid || victim.jid,
            pn: info?.pnJid || victim.pn || victim.queryJid,
            lid: info?.lidJid || victim.jid,
            name: info?.name || info?.pushName || '',
        }, { inGroup: true, addressingMode: 'pn' });
        mentions.push(...who.mentions);

        const label = who.label;
        const count = victimDeviceCount(victim);
        const status = victim.status || victim.reason || defaultStatus;

        blocks.push([
            kvRow('الـقـروب', groupName),
            kvRow('الـعـضـو', label),
            count > 0 ? kvRow('الأجـهـزة', formatArabicDeviceCount(count)) : '',
            kvRow('الـحـالـة', status),
            inviteLine,
            kvRow('الـوقـت', new Date().toLocaleString('ar-DZ', { hour12: false })),
        ].filter(Boolean).join('\n'));
    }

    const uniqueMentions = [...new Set(mentions.filter(Boolean))];
    await sendRoutedAlert(sock, groupId, {
        text: atheerCard(title, blocks.join('\n\n')),
        mentions: uniqueMentions,
    });

    return blocks.length;
}

export default { notifyDeviceKicks };
