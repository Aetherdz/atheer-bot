// ══════════════════════════════════════════════════════════════════════════════
//  اونر.js — منح/سحب صلاحية الأونر بمنشن أو بالردّ (Atheer v2.4.9)
//  - .اونر            بالردّ على شخص: يمنحه صلاحية أونر كاملة (بدون باسورد)
//  - .اونر @شخص       أو .اونر <رقم>
//  - .اونر ازالة      بالردّ عليه أو بمنشنه لسحب الصلاحية
//  - .اونر قائمة      يعرض الأونر الممنوحين
//  الأونر الممنوح يتخطى باسورد .اعدادات والنخبة والتقييد، ويستطيع منح غيره.
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
import { atheerCard, kvRow } from '../../core/ui.js';
import {
    addGrantedOwners,
    removeGrantedOwners,
    getGrantedOwners,
    isGrantedOwner,
    normalizeOwnerId,
} from '../../core/owners.js';
import { rememberLidPn, resolvePnJidForLid, isLidId } from '../../core/lid-map.js';
import { getCachedGroupMetadata } from '../../engine/waCache.js';
import { formatMention, isPnJid, isLidJid } from '../../core/mentions.js';

const OWNER_NUMBER = config?.owner ? String(config.owner).replace(/\D/g, '') : '';

function unwrap(message) {
    let cur = message;
    for (let i = 0; i < 4 && cur; i++) {
        if (cur.ephemeralMessage?.message) cur = cur.ephemeralMessage.message;
        else if (cur.viewOnceMessage?.message) cur = cur.viewOnceMessage.message;
        else if (cur.viewOnceMessageV2?.message) cur = cur.viewOnceMessageV2.message;
        else if (cur.documentWithCaptionMessage?.message) cur = cur.documentWithCaptionMessage.message;
        else break;
    }
    return cur;
}

function contextOf(msg) {
    const m = unwrap(msg?.message) || {};
    return m.extendedTextMessage?.contextInfo
        || m.imageMessage?.contextInfo
        || m.videoMessage?.contextInfo
        || m.audioMessage?.contextInfo
        || m.documentMessage?.contextInfo
        || m.stickerMessage?.contextInfo
        || null;
}

/**
 * يوسّع المعرّف إلى كل صيغه (jid + lid + phoneNumber) عبر واتساب،
 * حتى يعمل المنح بغض النظر عن الصيغة التي تصل بها رسائل الشخص لاحقاً.
 */
async function expandTargets(sock, target) {
    const set = new Set([target].filter(Boolean));
    let lid = String(target || '').endsWith('@lid') ? String(target) : '';
    let pn = '';
    const applyLookup = (res) => {
        const first = Array.isArray(res) ? res[0] : res;
        if (!first) return;
        if (first.jid) set.add(pn = first.jid);
        if (first.lid) set.add(lid = first.lid);
        if (first.phoneNumber) set.add(pn || `${normalizeOwnerId(first.phoneNumber)}@s.whatsapp.net`);
    };
    try {
        const pure = normalizeOwnerId(target);
        if (pure && typeof sock?.onWhatsApp === 'function') {
            applyLookup(await sock.onWhatsApp(`${pure}@s.whatsapp.net`));
            // عضو لا يظهر رقمه إطلاقاً: نجرّب صيغة الـ lid نفسها أيضاً.
            if (!pn) applyLookup(await sock.onWhatsApp(String(target)));
        }
    } catch {}
    return { ids: [...set], lid, pn };
}

const Atheer = {
    command: ['اونر', 'owner'],
    description: 'يمنح صلاحية الأونر الكاملة بالردّ على شخص أو بمنشنه (وبدون باسورد)',
    elite: 'off',
    group: false,
    prv: false,
    lock: 'off',
};

async function execute({ sock, msg, args = [], sender }) {
    const chat = msg.key.remoteJid;
    const meta = String(chat).endsWith('@g.us')
        ? await getCachedGroupMetadata(sock, chat).catch(() => null)
        : null;
    const addressingMode = String(meta?.addressingMode || '').toLowerCase();
    /** منشن صحيح لوجهة الإرسال: قروب = @معرّف، خاص = اسم/رقم بلا @. */
    const whoOf = (ids = []) => formatMention({
        jid: ids.find((v) => v) || '',
        pn: ids.find((v) => isPnJid(v)) || '',
        lid: ids.find((v) => isLidJid(v)) || '',
    }, { chatId: chat, addressingMode });
    const actorIds = [
        msg.key?.participantAlt,
        msg.key?.participant,
        msg.key?.remoteJidAlt,
        sender?.pn,
        sender?.lid,
    ].filter(Boolean);

    const isMainOwner = msg.key?.fromMe === true
        || (OWNER_NUMBER && actorIds.some((id) => normalizeOwnerId(id) === OWNER_NUMBER));
    const allowed = isMainOwner || isGrantedOwner(actorIds);
    // غير المصرّح لهم: تجاهل صامت حتى لا يتحول الأمر إلى سبام.
    if (!allowed) return;

    const ctx = contextOf(msg);
    // نجمع كل صيغ معرّف الشخص المُشار إليه (pn + lid + بديل الردّ) لا واحدة فقط،
    // حتى تعمل الصلاحية أياً كانت الصيغة التي تصل بها رسائله لاحقاً.
    const quotedIds = [ctx?.participantAlt, ctx?.participant].filter(Boolean);
    const mentioned = Array.isArray(ctx?.mentionedJid) ? ctx.mentionedJid : [];

    const rawArgs = args.map((a) => String(a || '').trim()).filter(Boolean);
    const action = rawArgs[0]?.toLowerCase() || '';
    const removeMode = ['ازالة', 'إزالة', 'احذف', 'احذفه', 'مسح', 'الغاء', 'إلغاء', 'remove', 'del'].includes(action);
    const listMode = ['قائمة', 'قائمه', 'عرض', 'list', 'الاونر', 'الأونر'].includes(action);

    // الهدف: ردّ ← منشن ← رقم في النص.
    const targetIds = [...quotedIds, ...mentioned].filter(Boolean);
    let target = targetIds[0] || '';
    if (!target) {
        const numeric = rawArgs.find((a) => /^\+?\d{6,}$/.test(a));
        if (numeric) target = `${normalizeOwnerId(numeric)}@s.whatsapp.net`;
    }
    if (target && !targetIds.length) targetIds.push(target);

    /** يوسّع كل المعرّفات المجمّعة إلى صيغها الكاملة (pn + lid + رقم) مع ربطها. */
    const expandAll = async () => {
        const set = new Set();
        const pairs = [];
        for (const id of targetIds) {
            const { ids, lid, pn } = await expandTargets(sock, id);
            for (const v of ids) set.add(v);
            if (lid && pn) pairs.push([lid, pn]);
        }
        return { ids: [...set], pairs };
    };

    if (listMode) {
        return sendList(sock, chat, msg);
    }

    if (!target) {
        return sock.sendMessage(chat, {
            text: atheerCard(
                'صلاحية الأونر.',
                `${kvRow('الـمـنـح', 'ردّ على رسالة الشخص بـ .اونر')}\n` +
                `${kvRow('أو', '.اونر @الشخص أو .اونر <رقم>')}\n` +
                `${kvRow('الـسـحـب', '.اونر ازالة بالردّ عليه')}\n` +
                `${kvRow('الـقـائـمـة', '.اونر قائمة')}`
            ),
        }, { quoted: msg });
    }

    const targetPure = normalizeOwnerId(target);

    if (removeMode) {
        const expansion = await expandAll();
        const who = whoOf(expansion.ids.length ? expansion.ids : targetIds);
        const res = removeGrantedOwners(expansion.ids);
        if (!res.removed.length) {
            return sock.sendMessage(chat, {
                text: atheerCard('سحب الأونر.', `${kvRow('الـحـالـة', 'هذا الشخص ليس أونراً ممنوحاً')}`),
                mentions: who.mentions,
            }, { quoted: msg });
        }
        return sock.sendMessage(chat, {
            text: atheerCard(
                'تم سحب الأونر.',
                `${kvRow('الـعـضـو', who.label)}\n${kvRow('الـحـالـة', 'أُزيلت صلاحية الأونر')}`
            ),
            mentions: who.mentions,
        }, { quoted: msg });
    }

    // منع منح الصلاحية للبوت نفسه بلا فائدة.
    const botPure = normalizeOwnerId(sock?.user?.id);
    if (botPure && targetPure === botPure) {
        return sock.sendMessage(chat, {
            text: atheerCard('صلاحية الأونر.', `${kvRow('الـحـالـة', 'هذا هو البوت نفسه')}`),
        }, { quoted: msg });
    }

    const expansion = await expandAll();
    for (const [lid, pn] of expansion.pairs) rememberLidPn(lid, pn);
    // صاحب اليوزر (@lid) لا يُمنشن بالرقم وحده: نبني المنشن من كل الصيغ المتاحة.
    let mentionJid = target;
    if (isLidId(target)) {
        mentionJid = (await resolvePnJidForLid(sock, target)) || '';
    }
    const who = whoOf([...expansion.ids, mentionJid, target].filter(Boolean));
    const res = addGrantedOwners(expansion.ids, expansion.pairs);
    if (res.existing.length && !res.added.length) {
        return sock.sendMessage(chat, {
            text: atheerCard('صلاحية الأونر.', `${kvRow('الـعـضـو', who.label)}\n${kvRow('الـحـالـة', 'أونر ممنوح بالفعل')}`),
            mentions: who.mentions,
        }, { quoted: msg });
    }

    return sock.sendMessage(chat, {
        text: atheerCard(
            'تم منح الأونر.',
            `${kvRow('الـعـضـو', who.label)}\n` +
            `${kvRow('الـصـلاحـيـات', 'كامل الإعدادات بدون باسورد + النخبة')}\n` +
            `${kvRow('يـسـتـطـيـع', 'منح غيره عبر .اونر')}`
        ),
        mentions: who.mentions,
    }, { quoted: msg });
}

async function sendList(sock, chat, msg) {
    const owners = getGrantedOwners();
    if (!owners.length) {
        return sock.sendMessage(chat, {
            text: atheerCard('الأونر الممنوحون.', `${kvRow('الـقـائـمـة', 'لا يوجد أونر ممنوح بعد')}`),
        }, { quoted: msg });
    }

    const meta = String(chat).endsWith('@g.us')
        ? await getCachedGroupMetadata(sock, chat).catch(() => null)
        : null;
    const addressingMode = String(meta?.addressingMode || '').toLowerCase();
    const shown = owners.map((jid) => formatMention({
        jid,
        pn: isPnJid(jid) ? jid : '',
        lid: isLidJid(jid) ? jid : '',
    }, { chatId: chat, addressingMode }));
    const lines = shown.map((m, i) => `${i + 1}. ${m.label}`).join('\n');
    const mentions = [...new Set(shown.flatMap((m) => m.mentions))];
    return sock.sendMessage(chat, {
        text: atheerCard(
            'الأونر الممنوحون.',
            `${kvRow('الـعـدد', String(owners.length))}\n\n${lines}`
        ),
        mentions,
    }, { quoted: msg });
}

export default { Atheer, execute };
