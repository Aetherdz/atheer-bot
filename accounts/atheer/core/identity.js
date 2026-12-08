// ══════════════════════════════════════════════════════════════════════════════
//  identity.js — حلّ هويات واتساب (رقم / LID / يوزر) ووجهة التنبيهات الموحدة
//  - يدعم WhatsApp Usernames (@username) و @lid و @s.whatsapp.net في Baileys v7
//  - يضمن عدم ضياع أي تنبيه حتى لو لم يُضبط notifyGroup بعد (يسقط تلقائياً للأونر)
// ══════════════════════════════════════════════════════════════════════════════

import config from './config.js';
import { getNotifyGroup } from './protectionConfig.js';

export function cleanDigits(value) {
    return String(value || '').replace(/\D/g, '');
}

export function pureId(jid) {
    if (!jid) return '';
    return String(jid).split('@')[0].split(':')[0];
}

export function normalizeUsername(u) {
    if (!u || typeof u !== 'string') return '';
    const cleaned = u.trim().replace(/^@+/, '');
    return cleaned || '';
}

/**
 * استخراج كل حقول الهوية من string أو object (participant / author / msg.key)
 * ومطابقتها مع metadata.participants لحلّ @lid ↔ @s.whatsapp.net و username.
 */
export function resolveIdentity(input, metadata = null, extra = {}) {
    let pnJid = '';
    let lidJid = '';
    let username = normalizeUsername(extra.username);
    const pushName = String(extra.pushName || '').trim();

    const absorbJid = (val) => {
        if (!val || typeof val !== 'string') return;
        const v = val.trim();
        if (!v) return;
        if (v.endsWith('@s.whatsapp.net')) {
            if (!pnJid) pnJid = `${pureId(v)}@s.whatsapp.net`;
        } else if (v.endsWith('@lid')) {
            if (!lidJid) lidJid = `${pureId(v)}@lid`;
        }
    };

    const absorbObj = (obj) => {
        if (!obj) return;
        if (typeof obj === 'string') {
            absorbJid(obj);
            return;
        }
        if (typeof obj !== 'object') return;
        absorbJid(obj.phoneNumber);
        absorbJid(obj.pn);
        absorbJid(obj.jid);
        absorbJid(obj.id);
        absorbJid(obj.lid);
        absorbJid(obj.lidJid);
        absorbJid(obj.participant);
        absorbJid(obj.participantAlt);
        if (!username) {
            username = normalizeUsername(
                obj.username || obj.participantUsername || obj.authorUsername
            );
        }
    };

    absorbObj(input);
    absorbJid(extra.pn);
    absorbJid(extra.lid);
    absorbJid(extra.alt);

    // مطابقة مع أعضاء القروب لحلّ LID أو جلب اليوزر/الرقم
    const participants = Array.isArray(metadata?.participants) ? metadata.participants : [];
    if (participants.length && (!pnJid || !username || !lidJid)) {
        const needlePn = pureId(pnJid);
        const needleLid = pureId(lidJid);
        const found = participants.find((p) => {
            if (!p || typeof p !== 'object') return false;
            const ids = [p.id, p.jid, p.phoneNumber, p.lid, p.lidJid]
                .filter(Boolean)
                .map(pureId);
            if (needlePn && ids.includes(needlePn)) return true;
            if (needleLid && ids.includes(needleLid)) return true;
            if (username && normalizeUsername(p.username).toLowerCase() === username.toLowerCase()) {
                return true;
            }
            return false;
        });
        if (found) absorbObj(found);
    }

    const mentionJid = pnJid || lidJid || null;
    const idBase = pureId(pnJid || lidJid);

    // صيغة عرض قصيرة وواضحة على واتساب:
    // - لو فيه رقم ويوزر: @213... (@user)
    // - لو فيه رقم فقط: @213...
    // - لو يوزر بدون رقم (حساب بـ LID فقط): @user (أو @lid + الاسم)
    let label = 'غير معروف';
    if (pnJid && username) {
        label = `@${pureId(pnJid)} (@${username})`;
    } else if (pnJid) {
        label = `@${pureId(pnJid)}`;
    } else if (lidJid && username) {
        label = `@${pureId(lidJid)} (@${username})`;
    } else if (lidJid && pushName) {
        label = `@${pureId(lidJid)} (${pushName})`;
    } else if (lidJid) {
        label = `@${pureId(lidJid)}`;
    } else if (username) {
        label = `@${username}`;
    } else if (pushName) {
        label = pushName;
    }

    return {
        pnJid: pnJid || null,
        lidJid: lidJid || null,
        mentionJid,
        username: username || null,
        pushName: pushName || null,
        pureId: idBase,
        label,
    };
}

/**
 * التحقق هل الهوية تخص البوت نفسه (بالرقم أو بالـ LID)
 */
export function isBotIdentity(sock, identity) {
    const botPn = pureId(sock?.user?.id);
    const botLid = pureId(sock?.user?.lid);
    const targets = [
        pureId(identity?.pnJid),
        pureId(identity?.lidJid),
        identity?.pureId,
    ].filter(Boolean);

    return targets.some((t) => (botPn && t === botPn) || (botLid && t === botLid));
}

/**
 * تحديد وجهة إرسال التنبيهات:
 * 1) قروب الإشعارات المحدد في protection.json (notifyGroup)
 * 2) رقم الأونر في config.js إذا لم يُحدد قروب
 * 3) محادثة البوت الذاتية (sock.user.id) كآخر خيار حتى لا يضيع أي تنبيه
 */
export function resolveAlertTarget(sock) {
    const notifyGroup = getNotifyGroup();
    if (notifyGroup) return notifyGroup;

    const ownerDigits = cleanDigits(config?.owner);
    if (ownerDigits.length >= 6) return `${ownerDigits}@s.whatsapp.net`;

    const botPn = pureId(sock?.user?.id);
    if (botPn.length >= 6) return `${botPn}@s.whatsapp.net`;

    return null;
}

export default {
    cleanDigits,
    pureId,
    normalizeUsername,
    resolveIdentity,
    isBotIdentity,
    resolveAlertTarget,
};
