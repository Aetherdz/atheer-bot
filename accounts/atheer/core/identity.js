// ══════════════════════════════════════════════════════════════════════════════
//  identity.js — حلّ هويات واتساب (رقم / LID / يوزر) ووجهة التنبيهات الموحدة
//  - يدعم WhatsApp Usernames (@username) و @lid و @s.whatsapp.net في Baileys v7
//  - يضمن عدم ضياع أي تنبيه حتى لو لم يُضبط notifyGroup بعد (يسقط تلقائياً للأونر)
// ══════════════════════════════════════════════════════════════════════════════

import config from './config.js';
import { getNotifyGroup, getNotifyTarget } from './protectionConfig.js';
import {
    resolvePnJidForLid,
    rememberFromIdentity,
    rememberFromKey,
    rememberFromParticipants,
} from './lid-map.js';
import { preferredJid } from './mentions.js';
import { pacedCall, isRateLimitError } from '../engine/waCache.js';
import { getCachedRecord, rememberDevices, readSockDevices } from './deviceCache.js';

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
    const pushName = String(
        extra.pushName || input?.notify || input?.name || input?.pushName || ''
    ).trim();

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

    // المنشن لا يعمل إلا إذا طابق نصه صيغة معرّف المحادثة نفسها:
    // قروب رقمي → @رقم، قروب يوزرات (lid) → @lid. نختار على هذا الأساس،
    // ونحتفظ بالصيغتين كي تستطيع طبقة الإرسال تمرير الاثنين معاً.
    const addressingMode = String(metadata?.addressingMode || '').toLowerCase();
    const mentionJid = preferredJid({ pnJid, lidJid }, addressingMode) || null;
    // pureId يبقى الرقم أولاً لأنه مفتاح فحوص الأجهزة والصلاحيات في بقية البوت.
    const idBase = pureId(pnJid || lidJid);

    let label = 'غير معروف';
    if (mentionJid) {
        label = `@${pureId(mentionJid)}`;
    } else if (username) {
        label = `@${username}`;
    } else if (pushName) {
        label = pushName;
    }

    return {
        pnJid: pnJid || null,
        lidJid: lidJid || null,
        mentionJid,
        addressingMode: addressingMode || null,
        name: pushName || null,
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
    // أي مطابقة lid↔pn نراها تُخزّن فوراً ليستفيد منها البوت كله في المنشنات.
    // الفحوصات الدفعية تُمرّر skipRemember وتخزّن المشاركين مرة واحدة بدل كل عضو.
    if (!extra?.skipRemember) {
        rememberFromKey(input && typeof input === 'object' ? input : null);
        rememberFromParticipants(groupMetadata?.participants);
    }
    if (!info.pnJid && info.lidJid) {
        const resolvedPn = await resolvePnJidForLid(sock, info.lidJid);
        if (resolvedPn && /^\d{6,}$/.test(pureId(resolvedPn))) {
            const digits = pureId(resolvedPn);
            if (digits) {
                info.pnJid = `${digits}@s.whatsapp.net`;
                // الرقم الجديد لا يغيّر صيغة المنشن: القروب الـ lid يبقى @lid،
                // والرقمي يبقى @رقم. نعيد الحساب بدل فرض الرقم دائماً.
                info.mentionJid = preferredJid(info, info.addressingMode) || info.pnJid;
                info.pureId = digits;
                info.label = `@${pureId(info.mentionJid)}`;
            }
        }
    }
    rememberFromIdentity(info);
    const purePn = info.pnJid ? pureId(info.pnJid) : '';
    const pureLid = info.lidJid ? pureId(info.lidJid) : '';
    info.aliases = [purePn, pureLid ? `l${pureLid}` : ''].filter(Boolean);
    info.digits = [purePn, pureLid].filter(Boolean);
    return info;
}

const isThrottleError = (error) => isRateLimitError(error)
    || /connection closed|stream errored|timed out|timeout|ECONNRESET|ETIMEDOUT|too many|limit/i
        .test(String(error?.message || error));

export async function getLinkedDevicesBatch(sock, jids, {
    chunkSize = 40, delayMs = 700, maxDelayMs = 5000, onProgress, maxAgeMs = 45_000,
} = {}) {
    const unique = [...new Map((jids || []).filter(Boolean).map((jid) => [pureId(jid), jid])).values()];
    const map = new Map();
    let failed = 0;
    let delay = Math.max(0, delayMs);
    let rateLimited = false;

    // الطبقة الأولى: الذاكرة المشتركة ثم ذاكرة Baileys المجانية. أي رقم معروف
    // الآن لا يُدفع فيه طلب USync، وهو أكبر مكسب سرعة عند تكرار الأعضاء بين القروبات.
    const toFetch = [];
    for (const jid of unique) {
        const key = pureId(jid);
        if (!key) continue;
        const cached = getCachedRecord(key, { maxAgeMs }) || await readSockDevices(sock, key);
        if (cached) {
            map.set(key, new Set(cached.linkedDevices));
            continue;
        }
        toFetch.push(jid);
    }

    // كل طلبات USync تتقاسم نفس الطابور مع بقية ميزات الحماية، فلا تتزاحم
    // الفحوصات المتوازية (المسح الدوري + فحص يدوي + طلبات الانضمام) على واتساب.
    outer:
    for (let i = 0; i < toFetch.length; i += Math.max(1, chunkSize)) {
        const chunk = toFetch.slice(i, i + Math.max(1, chunkSize));
        try {
            const result = await pacedCall(
                'usyncDeviceCheck',
                () => sock.getUSyncDevices(chunk, false, false),
                { minGapMs: 400, maxRetries: 2, baseDelayMs: 2000 }
            );
            const allDevices = new Map();
            for (const j of chunk) {
                const d = pureId(j);
                if (d && !map.has(d)) map.set(d, new Set());
                if (d) allDevices.set(d, new Set());
            }
            for (const item of result || []) {
                const digits = pureId(item?.jid || item?.id || item?.user);
                if (!digits) continue;
                const device = Number(item?.device ?? item?.deviceId ?? 0);
                const devices = map.get(digits) || new Set();
                // نعدّ فقط الأجهزة المرتبطة الإضافية (device > 0)، وليس الهاتف الرئيسي (0)
                if (Number.isFinite(device) && device > 0) devices.add(device);
                map.set(digits, devices);
                const record = allDevices.get(digits) || new Set();
                if (Number.isFinite(device) && device >= 0) record.add(device);
                allDevices.set(digits, record);
            }
            for (const [digits, devices] of allDevices) {
                if (devices.size) rememberDevices(digits, [...devices], { ttlMs: maxAgeMs });
            }
            delay = Math.max(0, delayMs);
        } catch (error) {
            if (isThrottleError(error)) {
                // توقف مبكر: الاستمرار في بقية الدفعات يزيد الحظر ويُفقد الفحص كله.
                failed += Math.max(0, toFetch.length - i);
                rateLimited = true;
                break outer;
            }
            failed += chunk.length;
            delay = Math.min(maxDelayMs, Math.max(delay * 2, delayMs));
        }
        onProgress?.(Math.min(100, Math.round(((i + chunk.length) / Math.max(toFetch.length, 1)) * 100)), i + chunk.length, toFetch.length);
        if (i + chunk.length < toFetch.length && delay) await new Promise((resolve) => setTimeout(resolve, delay));
    }
    return { map, failed, rateLimited };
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
    const notifyTarget = getNotifyTarget();
    if (notifyTarget) return notifyTarget;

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
