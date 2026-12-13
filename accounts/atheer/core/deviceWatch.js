// ══════════════════════════════════════════════════════════════════════════════
//  deviceWatch.js — عين الأجهزة: إشعار التغيّر + نافذة الثقة 24 ساعة
//  - يستمع لإشعار واتساب الرسمي `notification type="devices"` (Baileys يمرّره
//    على المقبس الخام: CB:notification,type=devices) فيفحص صاحب الإشعار وحده
//    ويطرده فوراً إن أضاف جهازاً — بلا انتظار أي مسح دوري.
//  - نافذة الحماية: أول 24 ساعة من رؤية العضو بلا جهاز = يُفحص كل تمريرة
//    ويُطرد إن ربط. بعدها يُعفى من المسح ويُعاد فحصه كل 12 ساعة، ولا يُطرد
//    إلا إذا ظهر جهاز جديد ليس في خط الأساس (لا طرد رجعي لقدامى).
//  - المشرفون لا يُفحصون ولا يُطردون في أي مسار هنا.
//  - خط الأساس لا يُحدَّث إلا بعد نجاح الطرد، فمحاولة فاشلة تُعاد تلقائياً.
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import configImport from './config.js';
import {
    getJoinGuardForGroup,
    isAntiBotLinkEnabledForGroup,
    isGroupScanSkipped,
    isGroupBotStopped,
    getProtectionConfig,
} from './protectionConfig.js';
import {
    getBotLinkGroupSettings,
    getDeviceBaseline,
    setDeviceBaseline,
    isSkippedMember,
} from './botLinkProtection.js';
import {
    queryDevices,
    invalidateDevice,
    rememberDevices,
} from './deviceCache.js';
import {
    getCachedGroupMetadata,
    getParticipatingGroups,
    isGroupAdminFast,
    pacedCall,
    normalizePureId,
} from '../engine/waCache.js';
import { markNoticed } from './noticeMark.js';
import { notifyDeviceKicks } from './kickNotice.js';

const OWNER_NUMBER = configImport?.owner ? String(configImport.owner).replace(/\D/g, '') : '';

const PROTECT_WINDOW_MS = 24 * 60 * 60_000; // 24 ساعة: نافذة يُطرد فيها من يربط
const TRUST_RECHECK_MS = 12 * 60 * 60_000;  // بعد الإعفاء: إعادة فحص كل 12 ساعة
const SWEEP_MIN_RECHECK_MS = 15_000;        // لا نعيد فحص الشخص قبل مرور التمريرة
const MAX_USERS_PER_SWEEP = 175;            // ≈5 طلبات USync لكل تمريرة (داخل السقف)
const TRUST_LIMIT = 20_000;

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const STATE_PATH = path.join(DATA_DIR, 'device-trust.json');
const STATE_TMP = `${STATE_PATH}.tmp`;

/** طرد فشل سابقاً: يبقى هنا حتى ينجح، فلا يضيع العقاب أبداً. */
const pendingKicks = new Map(); // `${groupId}:${pure}` -> victim
const PENDING_LIMIT = 500;
const PENDING_TTL_MS = 30 * 60_000;

/** pure -> { firstCleanAt, lastCleanAt, lastCheckedAt, trustedUntil } */
let trust = new Map();
let saveTimer = null;

function loadTrust() {
    try {
        const raw = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
        const users = raw?.users && typeof raw.users === 'object' ? raw.users : {};
        trust = new Map(Object.entries(users).filter(([, value]) => value && typeof value === 'object'));
    } catch {
        trust = new Map(); // أول تشغيل: لا ملف بعد.
    }
}

function flushTrust() {
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const entries = [...trust.entries()].slice(-TRUST_LIMIT);
        fs.writeFileSync(STATE_TMP, JSON.stringify({ version: 1, users: Object.fromEntries(entries) }), 'utf8');
        fs.renameSync(STATE_TMP, STATE_PATH);
    } catch {}
}

function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        flushTrust();
    }, 800);
    saveTimer.unref?.();
}

loadTrust();

function trustEntry(pure) {
    const key = normalizePureId(pure);
    if (!key) return null;
    let entry = trust.get(key);
    if (!entry) {
        entry = { firstCleanAt: 0, lastCleanAt: 0, lastCheckedAt: 0, trustedUntil: 0 };
        trust.set(key, entry);
        if (trust.size > TRUST_LIMIT) {
            const oldest = trust.keys().next().value;
            if (oldest !== undefined) trust.delete(oldest);
        }
    }
    return entry;
}

/** هل العضو معفى من المسح الآن (بقي 24 ساعة بلا جهاز)؟ */
export function isTrusted(pure, now = Date.now()) {
    const entry = trust.get(normalizePureId(pure));
    return Boolean(entry && entry.trustedUntil > now);
}

export function getTrustEntry(pure) {
    return trust.get(normalizePureId(pure)) || null;
}

/** يسجّل نتيجة فحص: مرتبط ⇒ صفر ثقة، نظيف ⇒ يبدأ/يكمل نافذة الـ24 ساعة. */
export function noteScanResult(pure, { linked = false, at = Date.now() } = {}) {
    const entry = trustEntry(pure);
    if (!entry) return null;
    entry.lastCheckedAt = at;
    if (linked) {
        entry.firstCleanAt = 0;
        entry.lastCleanAt = 0;
        entry.trustedUntil = 0;
        scheduleSave();
        return entry;
    }
    if (!entry.firstCleanAt) entry.firstCleanAt = at;
    entry.lastCleanAt = at;
    if (at - entry.firstCleanAt >= PROTECT_WINDOW_MS) {
        entry.trustedUntil = at + TRUST_RECHECK_MS;
    }
    scheduleSave();
    return entry;
}

export function resetDeviceWatch() {
    trust.clear();
    pendingKicks.clear();
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    try { fs.rmSync(STATE_PATH, { force: true }); } catch {}
    try { fs.rmSync(STATE_TMP, { force: true }); } catch {}
}

/* ───────────────────────────── مساعدات العضوية ───────────────────────────── */

const participantIds = (participant) => [
    participant?.id,
    participant?.jid,
    participant?.lid,
    participant?.lidJid,
    participant?.phoneNumber,
    participant?.phone_number,
]
    .filter(Boolean)
    .map(normalizePureId)
    .filter(Boolean);

function isProtectedGroup(groupId) {
    if (isAntiBotLinkEnabledForGroup(groupId) || getJoinGuardForGroup(groupId).enabled) return true;
    // «راقب» وحده (بلا حماية بوتات مفعّلة) يبقى يغطي كل القروبات كما كان.
    return getProtectionConfig().raqib?.enabled !== false;
}

/** ينفّذ الطرد فعلياً ثم يثبّت خط الأساس — لا تثبيت إن فشل الطرد. */
export async function kickLinked(sock, groupId, violators, { title = 'رقيب الأجهزة.', status = 'طُرد لربط جهاز' } = {}) {
    const safe = [];
    const now = Date.now();
    for (const v of Array.isArray(violators) ? violators : []) {
        if (!v?.pure || !v?.jid) continue;
        if (isSkippedMember(groupId, [...(v.candidates || []), v.pure, v.jid])) continue;
        const botPure = normalizePureId(sock?.user?.id);
        if (botPure && v.pure === botPure) continue;
        if (OWNER_NUMBER && v.pure === OWNER_NUMBER) continue;
        if (v.kickedAt && now - v.kickedAt < 20_000) continue;
        const { isAdmin, verified } = await isGroupAdminFast(sock, groupId, [v.jid, ...(v.candidates || [])]);
        if (isAdmin || !verified) continue;
        v.kickedAt = now;
        safe.push(v);
    }
    if (!safe.length) return [];

    for (const v of safe) {
        const keys = new Set([v.pure, ...(v.candidates || []).map(normalizePureId).filter(Boolean)]);
        markNoticed(groupId, [...keys]);
        markNoticed(groupId, [...keys].map((key) => `l${key}`));
    }

    try {
        await pacedCall(
            'groupKick',
            () => sock.groupParticipantsUpdate(groupId, safe.map((v) => v.jid), 'remove'),
            { minGapMs: 350 }
        );
    } catch {
        // فشل الطرد: لا نثبّت أي خط أساس، ونحفظ المحاولة لإعادة تنفيذها تلقائياً.
        const now = Date.now();
        for (const v of safe) {
            pendingKicks.set(`${groupId}:${v.pure}`, { ...v, groupId, kickedAt: 0, queuedAt: now });
        }
        while (pendingKicks.size > PENDING_LIMIT) {
            const oldest = pendingKicks.keys().next().value;
            if (oldest === undefined) break;
            pendingKicks.delete(oldest);
        }
        return [];
    }

    for (const v of safe) pendingKicks.delete(`${groupId}:${v.pure}`);

    for (const v of safe) {
        const devices = Array.isArray(v.devices) ? v.devices : [];
        setDeviceBaseline(groupId, v.pure, devices);
        invalidateDevice(v.pure);
        noteScanResult(v.pure, { linked: true });
    }
    try {
        await notifyDeviceKicks(sock, groupId, safe, { title, defaultStatus: status });
    } catch {}
    return safe;
}

/* ─────────────────────── إشعار تغيّر الأجهزة (فوري) ─────────────────────── */

function readNotification(node) {
    if (!node || node.tag !== 'notification') return null;
    if (String(node.attrs?.type || '') !== 'devices') return null;
    const child = Array.isArray(node.content) ? node.content[0] : null;
    const tag = String(child?.tag || '').toLowerCase();
    if (tag === 'remove') return null; // إزالة جهاز ليست مخالفة.
    const devices = (Array.isArray(child?.content) ? child.content : [])
        .filter((item) => item?.tag === 'device' && item.attrs?.jid)
        .map((item) => normalizePureId(item.attrs.jid))
        .filter(Boolean);
    const fromJid = String(node.attrs?.from || '');
    const pure = normalizePureId(fromJid);
    if (!pure) return null;
    return { pure, fromJid, devices, tag };
}

/** يجمع القروبات المحمية التي هذا الرقم عضو غير مشرف فيها. */
async function protectedMemberships(sock, pure) {
    const groups = await getParticipatingGroups(sock).catch(() => []);
    const found = [];
    for (const entry of Array.isArray(groups) ? groups : []) {
        const groupId = String(entry?.jid || '');
        if (!groupId.endsWith('@g.us')) continue;
        if (!isProtectedGroup(groupId) || isGroupScanSkipped(groupId) || isGroupBotStopped(groupId)) continue;
        let meta = null;
        try { meta = await getCachedGroupMetadata(sock, groupId); } catch {}
        const participant = (meta?.participants || []).find((p) => participantIds(p).includes(pure));
        if (!participant) continue;
        if (participant.admin) continue; // المشرفون خارج الفحص دائماً.
        const candidates = [participant.phoneNumber, participant.id, participant.lid, participant.jid]
            .filter(Boolean)
            .map(String);
        if (isSkippedMember(groupId, [...candidates, pure])) continue;
        found.push({
            groupId,
            jid: String(participant.id || candidates[0] || `${pure}@s.whatsapp.net`),
            queryJid: String(participant.phoneNumber || participant.id || `${pure}@s.whatsapp.net`),
            candidates,
            subject: meta?.subject || groupId,
        });
    }
    return found;
}

/**
 * عند وصول إشعار «تغيّرت أجهزة فلان»: نفحص فلاناً وحده ونطرده إن لزم.
 * يرجع قائمة الطرد المنفّذة (للتشخيص والاختبارات).
 */
export async function onDevicesNotification(sock, node) {
    const notification = readNotification(node);
    if (!notification || !sock) return [];
    const { pure } = notification;
    if (OWNER_NUMBER && pure === OWNER_NUMBER) return [];
    const botPure = normalizePureId(sock?.user?.id);
    if (botPure && pure === botPure) return [];

    // ذاكرة Baileys تُحدَّث تلقائياً من نفس الإشعار، لكننا نريد رؤية اللحظة
    // الحالية لا نسخة قد تكون جزئية، فنُبطل السجل ونطلب الرقم وحده.
    invalidateDevice(pure);
    try { sock.userDevicesCache?.del?.(pure); } catch {}

    const memberships = await protectedMemberships(sock, pure);
    if (!memberships.length) return [];

    const devMap = await queryDevices(sock, [memberships[0].queryJid, memberships[0].jid], {
        force: true,
        maxAgeMs: SWEEP_MIN_RECHECK_MS,
    });
    const info = devMap.get(pure)
        || [...devMap.values()].find((record) => record?.verified);
    if (!info?.verified) return [];

    // نظيف: نُبقي نافذة الـ24 ساعة تمشي.
    if (!info.hasLinkedDevice) {
        noteScanResult(pure, { linked: false });
        return [];
    }

    const violators = [];
    for (const membership of memberships) {
        const settings = getBotLinkGroupSettings(membership.groupId);
        if (!settings.kickOnNewDevice) continue;
        const baseline = getDeviceBaseline(membership.groupId, pure);
        const added = Array.isArray(baseline)
            ? info.linkedDevices.filter((device) => !baseline.includes(device))
            : info.linkedDevices; // بلا خط أساس وداخل نافذة الحماية ⇒ جهاز جديد.
        if (!added.length) continue;
        violators.push({
            ...membership,
            pure,
            devices: info.devices,
            linkedDevices: added,
            reason: 'ربط جهازاً جديداً (إشعار واتساب)',
        });
    }

    const kicked = [];
    for (const violator of violators) {
        const done = await kickLinked(sock, violator.groupId, [{ ...violator, reason: violator.reason }], {
            title: 'رقيب الأجهزة.',
            status: 'طُرد فور ربط جهاز',
        });
        kicked.push(...done);
    }
    if (!kicked.length && violators.length) {
        // الطرد لم ينجح (صلاحية/شبكة): لا خط أساس جديد ⇒ يعيد المسح المحاولة.
        return [];
    }
    return kicked;
}

/* ────────────────────────── المسح الدوري السريع ────────────────────────── */

/**
 * يبني قائمة من يجب فحصهم الآن: غير مشرف، غير مستثنى، غير معفى (24 ساعة)،
 * بلا تكرار بين القروبات، الأقدم فحصاً أولاً.
 */
export async function collectWatchEntries(sock, { groups = null, now = Date.now(), limit = MAX_USERS_PER_SWEEP } = {}) {
    const list = Array.isArray(groups) ? groups : await getParticipatingGroups(sock).catch(() => []);
    const botPure = normalizePureId(sock?.user?.id);
    const byUser = new Map();

    for (const entry of Array.isArray(list) ? list : []) {
        const groupId = String(entry?.jid || '');
        if (!groupId.endsWith('@g.us')) continue;
        if (!isProtectedGroup(groupId) || isGroupScanSkipped(groupId) || isGroupBotStopped(groupId)) continue;
        let meta = null;
        try { meta = await getCachedGroupMetadata(sock, groupId); } catch {}
        for (const participant of meta?.participants || []) {
            if (!participant || participant.admin) continue;
            const ids = participantIds(participant);
            if (!ids.length) continue;
            const rawPn = participant.phoneNumber || participant.phone_number || '';
            const pnJid = String(rawPn).endsWith('@s.whatsapp.net') ? String(rawPn) : '';
            const pure = normalizePureId(pnJid || participant.id || ids[0]);
            if (!pure || (botPure && pure === botPure)) continue;
            if (OWNER_NUMBER && pure === OWNER_NUMBER) continue;
            const candidates = [participant.id, participant.lid, participant.jid, participant.phoneNumber]
                .filter(Boolean)
                .map(String);
            if (isSkippedMember(groupId, [...candidates, pure])) continue;
            if (isTrusted(pure, now)) continue;
            const state = trust.get(pure);
            if (state?.lastCheckedAt && now - state.lastCheckedAt < SWEEP_MIN_RECHECK_MS) continue;

            let current = byUser.get(pure);
            if (!current) {
                current = {
                    pure,
                    jid: String(participant.id || `${pure}@s.whatsapp.net`),
                    queryJid: pnJid || String(participant.id || `${pure}@s.whatsapp.net`),
                    candidates,
                    groups: [],
                    lastCheckedAt: state?.lastCheckedAt || 0,
                };
                byUser.set(pure, current);
            } else {
                current.candidates.push(...candidates);
                if (!current.groups.includes(groupId)) current.groups.push(groupId);
            }
            if (!current.groups.includes(groupId)) current.groups.push(groupId);
        }
    }

    return [...byUser.values()]
        .sort((a, b) => (a.lastCheckedAt || 0) - (b.lastCheckedAt || 0))
        .slice(0, Math.max(1, limit));
}

/** إعادة تنفيذ الطردات التي فشلت سابقاً (إن عادت الصلاحية/الاتصال). */
export async function retryPendingKicks(sock) {
    if (!pendingKicks.size) return [];
    const now = Date.now();
    for (const [key, victim] of pendingKicks) {
        if (now - (victim.queuedAt || 0) > PENDING_TTL_MS) pendingKicks.delete(key);
    }
    if (!pendingKicks.size) return [];
    const byGroup = new Map();
    for (const victim of pendingKicks.values()) {
        const list = byGroup.get(victim.groupId) || [];
        list.push(victim);
        byGroup.set(victim.groupId, list);
    }
    const kicked = [];
    for (const [groupId, victims] of byGroup) {
        kicked.push(...await kickLinked(sock, groupId, victims, { status: 'إعادة محاولة طرد' }));
    }
    return kicked;
}

/** تمريرة مسح واحدة: تفحص من دخل حديثاً فقط وتطرد من ربط جهازاً جديداً. */
export async function sweep(sock, options = {}) {
    // أولاً: من فشل طرده في تمريرة سابقة يُعاد الآن.
    await retryPendingKicks(sock).catch(() => []);
    const entries = await collectWatchEntries(sock, options);
    if (!entries.length) return { scanned: 0, found: 0, kicked: [] };

    const devMap = await queryDevices(sock, entries.map((entry) => entry.queryJid), {
        maxAgeMs: SWEEP_MIN_RECHECK_MS,
    });

    const violators = [];
    let found = 0;
    for (const entry of entries) {
        const info = devMap.get(entry.pure);
        if (!info?.verified) continue;
        rememberDevices(entry.pure, info.devices, { ttlMs: SWEEP_MIN_RECHECK_MS });
        if (!info.hasLinkedDevice) {
            noteScanResult(entry.pure, { linked: false });
            for (const groupId of entry.groups) {
                if (!getDeviceBaseline(groupId, entry.pure)) {
                    setDeviceBaseline(groupId, entry.pure, info.devices);
                }
            }
            continue;
        }
        found++;
        for (const groupId of entry.groups) {
            const baseline = getDeviceBaseline(groupId, entry.pure);
            // بلا خط أساس (عضو قديم قبل التفعيل): نسجّله ولا نطرد رجعياً.
            if (!Array.isArray(baseline)) {
                setDeviceBaseline(groupId, entry.pure, info.devices);
                continue;
            }
            const settings = getBotLinkGroupSettings(groupId);
            if (!settings.kickOnNewDevice) continue;
            const added = info.linkedDevices.filter((device) => !baseline.includes(device));
            if (!added.length) continue;
            violators.push({
                pure: entry.pure,
                jid: entry.jid,
                queryJid: entry.queryJid,
                candidates: entry.candidates,
                devices: info.devices,
                linkedDevices: added,
                groupId,
                reason: 'ربط جهازاً جديداً',
            });
        }
        noteScanResult(entry.pure, { linked: true });
    }

    const kicked = [];
    for (const violator of violators) {
        const done = await kickLinked(sock, violator.groupId, [violator], {
            title: 'رقيب الأجهزة.',
            status: violator.reason,
        });
        kicked.push(...done);
    }
    return { scanned: entries.length, found, kicked };
}

export default {
    isTrusted,
    getTrustEntry,
    noteScanResult,
    resetDeviceWatch,
    flushTrust,
    kickLinked,
    onDevicesNotification,
    collectWatchEntries,
    retryPendingKicks,
    sweep,
};
