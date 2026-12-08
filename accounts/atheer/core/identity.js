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

export async function resolveIdentityAsync(sock, groupId, input, metadata = null, extra = {}) {
    let groupMetadata = metadata;
    if (!groupMetadata && groupId && typeof sock?.groupMetadata === 'function') {
        try { groupMetadata = await sock.groupMetadata(groupId); } catch {}
    }
    const info = resolveIdentity(input, groupMetadata, extra);
    if (!info.pnJid && info.lidJid) {
        let resolvedPn = '';
        if (sock?.signalRepository?.lidMapping?.getPNForLID) {
            try {
                const mapped = await sock.signalRepository.lidMapping.getPNForLID(info.lidJid);
                const pn = typeof mapped === 'string' ? mapped : (mapped?.pn || mapped?.phoneNumber || mapped?.jid);
                if (typeof pn === 'string' && pn.trim()) resolvedPn = pn.trim();
            } catch {}
        }
        if (!resolvedPn && sock?.authState?.keys?.get) {
            try {
                const revKey = `${pureId(info.lidJid)}_reverse`;
                const data = await sock.authState.keys.get('lid-mapping', [revKey]);
                const val = data?.[revKey];
                if (typeof val === 'string' && val.trim()) {
                    resolvedPn = val.includes('@') ? val.trim() : `${pureId(val)}@s.whatsapp.net`;
                }
            } catch {}
        }
        if (resolvedPn && (resolvedPn.endsWith('@s.whatsapp.net') || /^\d{6,}$/.test(pureId(resolvedPn)))) {
            const digits = pureId(resolvedPn);
            if (digits) {
                info.pnJid = `${digits}@s.whatsapp.net`;
                info.mentionJid = info.pnJid;
                info.pureId = digits;
                info.label = info.username ? `@${digits} (@${info.username})` : `@${digits}`;
            }
        }
    }
    const purePn = info.pnJid ? pureId(info.pnJid) : '';
    const pureLid = info.lidJid ? pureId(info.lidJid) : '';
    info.aliases = [purePn, pureLid ? `l${pureLid}` : ''].filter(Boolean);
    info.digits = [purePn, pureLid].filter(Boolean);
    return info;
}

export async function getLinkedDevicesBatch(sock, jids, {
    chunkSize = 35, delayMs = 600, maxDelayMs = 4000, onProgress,
} = {}) {
    const unique = [...new Map((jids || []).filter(Boolean).map((jid) => [pureId(jid), jid])).values()];
    const map = new Map();
    let failed = 0;
    let delay = Math.max(0, delayMs);
    for (let i = 0; i < unique.length; i += Math.max(1, chunkSize)) {
        const chunk = unique.slice(i, i + Math.max(1, chunkSize));
        let ok = false;
        for (let attempt = 0; attempt < 2 && !ok; attempt++) {
            try {
                const result = await sock.getUSyncDevices(chunk, false, false);
                for (const j of chunk) {
                    const d = pureId(j);
                    if (d && !map.has(d)) map.set(d, new Set());
                }
                for (const item of result || []) {
                    const digits = pureId(item?.jid || item?.id || item?.user);
                    if (!digits) continue;
                    const devices = map.get(digits) || new Set();
                    const device = Number(item?.device ?? item?.deviceId ?? 0);
                    // نعدّ فقط الأجهزة المرتبطة الإضافية (device > 0)، وليس الهاتف الرئيسي (0)
                    if (Number.isFinite(device) && device > 0) devices.add(device);
                    map.set(digits, devices);
                }
                delay = Math.max(0, delayMs);
                ok = true;
            } catch (error) {
                const isRl = /rate|429|too many|limit/i.test(String(error?.message || error));
                if (isRl) delay = Math.min(maxDelayMs, Math.max(delay * 2, delayMs));
                if (attempt === 0 && isRl) {
                    await new Promise((resolve) => setTimeout(resolve, delay));
                } else {
                    failed++;
                }
            }
        }
        onProgress?.(Math.min(100, Math.round(((i + chunk.length) / Math.max(unique.length, 1)) * 100)), i + chunk.length, unique.length);
        if (i + chunk.length < unique.length && delay) await new Promise((resolve) => setTimeout(resolve, delay));
    }
    return { map, failed };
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
    resolveIdentityAsync,
    getLinkedDevicesBatch,
    isBotIdentity,
    resolveAlertTarget,
};
