// ══════════════════════════════════════════════════════════════════════════════
//  ادارة.js — أوامر الإدارة السريعة للقروب (طرد / ترقية / تنزيل / قروبات)
//  - تدعم الرد والمنشن والرقم و @lid ويوزرات واتساب
//  - تحمي الأونر وحساب البوت نفسه من أي طرد أو تنزيل بالخطأ
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
import { getCachedGroupMetadata, pacedCall, normalizePureId } from '../../engine/waCache.js';
import { resolveIdentityAsync, isBotIdentity, cleanDigits } from '../../core/identity.js';
import { sendInteractiveCard, quickButton, extractMessageInput } from '../../core/ui.js';
import { formatMention } from '../../core/mentions.js';

const Atheer = {
    command: ['طرد', 'ترقية', 'ترقيه', 'تنزيل', 'قروبات', 'القروبات'],
    description: 'طرد أو ترقية أو تنزيل عضو (بالرد/المنشن/الرقم) وعرض قائمة القروبات',
    elite: 'on',
    group: false,
    prv: false,
    lock: 'off',
};

const WRAPPERS = ['deviceSentMessage', 'ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'editedMessage'];

function unwrap(raw) {
    let cur = raw;
    for (let i = 0; i < 6; i++) {
        if (!cur || typeof cur !== 'object') break;
        let next = null;
        for (const k of WRAPPERS) {
            if (cur[k]?.message) { next = cur[k].message; break; }
        }
        if (!next) break;
        cur = next;
    }
    return cur;
}

function resolveTarget(msg, args) {
    const m = unwrap(msg?.message);
    const ctx = m?.extendedTextMessage?.contextInfo || m?.imageMessage?.contextInfo || m?.videoMessage?.contextInfo;
    if (ctx?.participant) return String(ctx.participant);
    if (Array.isArray(ctx?.mentionedJid) && ctx.mentionedJid[0]) return String(ctx.mentionedJid[0]);
    const digits = cleanDigits(args?.[0]);
    if (digits.length >= 6) return `${digits}@s.whatsapp.net`;
    return null;
}

async function handleGroupsList(sock, chatId, msg) {
    try {
        const all = await pacedCall('fetchGroups', () => sock.groupFetchAllParticipating(), { minGapMs: 300 });
        const entries = Object.entries(all || {}).filter(([id]) => id.endsWith('@g.us'));
        const selfIds = [normalizePureId(sock.user?.id), normalizePureId(sock.user?.lid)].filter(Boolean);

        const lines = [];
        let adminCount = 0;
        for (const [gid, meta] of entries) {
            const parts = Array.isArray(meta?.participants) ? meta.participants : [];
            const isAdmin = parts.some((p) => {
                const ids = [p.id, p.jid, p.lid, p.phoneNumber].map(normalizePureId);
                return ids.some((id) => id && selfIds.includes(id)) && Boolean(p.admin);
            });
            if (isAdmin) adminCount++;
            lines.push(`${lines.length + 1}. ${meta?.subject || gid} (${parts.length}) ${isAdmin ? '· مشرف' : ''}`);
        }

        const shown = lines.slice(0, 15).join('\n');
        const extra = lines.length > 15 ? `\n+${lines.length - 15} قروب آخر` : '';

        return sendInteractiveCard(sock, chatId, {
            title: `قروبات البوت (${entries.length}).`,
            body: `مشرف في: ${adminCount} قروب\n\n${shown || 'لا توجد قروبات.'}${extra}`,
            buttons: [
                quickButton('طلبات كل القروبات', '.طلبات كل'),
                quickButton('فحص البوتات', '.بوتات كل'),
            ],
            quoted: msg,
        });
    } catch (err) {
        return sock.sendMessage(chatId, { text: `تعذر جلب القروبات: ${err?.message || err}` }, { quoted: msg });
    }
}

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const raw = extractMessageInput(msg);
    const cmd = raw.split(/\s+/)[0]?.replace(/^[^\u0600-\u06FFa-zA-Z0-9_]+/, '').toLowerCase() || '';

    if (cmd === 'قروبات' || cmd === 'القروبات') {
        return handleGroupsList(sock, chatId, msg);
    }

    if (!chatId.endsWith('@g.us')) {
        return sock.sendMessage(chatId, { text: 'هذا الأمر يعمل داخل القروبات فقط.' }, { quoted: msg });
    }

    const targetRaw = resolveTarget(msg, args);
    if (!targetRaw) {
        return sock.sendMessage(chatId, { text: `رُد على العضو أو أشر إليه بمنشن أو اكتب رقمه بعد .${cmd}` }, { quoted: msg });
    }

    let metadata = null;
    try { metadata = await getCachedGroupMetadata(sock, chatId); } catch {}
    // حل غير متزامن: يُترجم @lid إلى رقم فيصبح المنشن أخضر حقيقياً.
    const info = await resolveIdentityAsync(sock, chatId, targetRaw, metadata);
    const ownerDigits = cleanDigits(config?.owner);

    const action = cmd === 'طرد' ? 'remove' : (cmd === 'تنزيل' ? 'demote' : 'promote');

    if (action !== 'promote') {
        if (isBotIdentity(sock, info)) {
            return sock.sendMessage(chatId, { text: 'لا يمكن تنفيذ هذا الأمر على البوت نفسه.' }, { quoted: msg });
        }
        if (ownerDigits && info.pureId === ownerDigits) {
            return sock.sendMessage(chatId, { text: 'لا يمكن تنفيذ هذا الأمر على الأونر.' }, { quoted: msg });
        }
    }

    const actionJid = info.pnJid || info.lidJid || targetRaw;
    try {
        await pacedCall('groupMemberAction', () => sock.groupParticipantsUpdate(chatId, [actionJid], action), { minGapMs: 250 });
        const verb = action === 'remove' ? 'تم طرد' : (action === 'promote' ? 'تمت ترقية' : 'تم تنزيل');
        // المنشن بصيغة القروب نفسها (رقم أو lid)؛ في الخاص يظهر الاسم بدل @ خام.
        const who = formatMention(info, {
            chatId,
            addressingMode: metadata?.addressingMode || info.addressingMode || '',
        });
        return sock.sendMessage(chatId, {
            text: `${verb} ${who.label}.`,
            ...(who.mentions.length ? { mentions: who.mentions } : {}),
        }, { quoted: msg });
    } catch (err) {
        return sock.sendMessage(chatId, { text: `تعذر التنفيذ (تأكد أن البوت مشرف): ${err?.message || err}` }, { quoted: msg });
    }
}

export default { Atheer, execute };
