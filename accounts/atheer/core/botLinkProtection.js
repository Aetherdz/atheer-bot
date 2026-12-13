// ══════════════════════════════════════════════════════════════════════════════
//  botLinkProtection.js — إعدادات ومتابعة حماية «رابط البوت/الجهاز» لكل قروب
//  - إعدادات لكل قروب: طرد الداخل الجديد المرتبط بجهاز، وطرد من يربط جهازاً
//    جديداً بعد تفعيل الحماية (خط أساس = حالة الأعضاء وقت التفعيل).
//  - لا يوجد طرد رجعي: من كان داخل القروب وجهازه مربوط قبل التفعيل يبقى.
//  - خط الأساس محفوظ على القرص (data/device-baselines.json) ليبقى بعد إعادة
//    التشغيل، ويُطرد أي جهاز جديد يُرصد بعد آخر حالة محفوظة.
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getProtectionConfig, updateProtectionConfig } from './protectionConfig.js';
import { getCachedGroupMetadata } from '../engine/waCache.js';

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const normalizeBotLinkId = (id) => String(id || '').split(':')[0].split('@')[0].replace(/\D/g, '');

export function getBotLinkGroupSettings(groupId) {
    const cfg = getProtectionConfig();
    const groups = isPlainObject(cfg.antiBotLink?.groups) ? cfg.antiBotLink.groups : {};
    const raw = groups[groupId];
    const group = isPlainObject(raw) ? raw : { enabled: raw };
    const enabled = typeof group.enabled === 'boolean' ? group.enabled : Boolean(cfg.antiBotLink?.enabled);
    return {
        enabled,
        // عند تفعيل الحماية يفترض الافتراضي حماية القروب، ويمكن تعطيل كل خيار على حدة.
        kickOnApproval: typeof group.kickOnApproval === 'boolean' ? group.kickOnApproval : enabled,
        kickOnNewDevice: typeof group.kickOnNewDevice === 'boolean' ? group.kickOnNewDevice : enabled,
    };
}

export function setBotLinkGroupSetting(groupId, setting, enabled) {
    const key = String(groupId || '').trim();
    if (!key || !['enabled', 'kickOnApproval', 'kickOnNewDevice'].includes(setting)) return false;
    updateProtectionConfig((config) => {
        config.antiBotLink ||= {};
        config.antiBotLink.groups ||= {};
        const existing = isPlainObject(config.antiBotLink.groups[key]) ? config.antiBotLink.groups[key] : {};
        config.antiBotLink.groups[key] = { ...existing, [setting]: Boolean(enabled) };
    });
    return Boolean(enabled);
}

/* ─────────────── قائمة «سكيب»: مستثنون من الطرد عند ربط جهاز ─────────────── */

/** كل المستثنين في قروب (أرقام صرفة). */
export function getSkippedMembers(groupId) {
    const key = String(groupId || '').trim();
    if (!key) return [];
    const raw = getProtectionConfig()?.antiBotLink?.skip?.[key];
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.map(normalizeBotLinkId).filter(Boolean))];
}

/**
 * هل أي من المعرّفات الممرّرة معفى من الطرد في هذا القروب؟
 * الإعفاء يتحقّق من ثلاثة مصادر:
 *   1) قائمة «سكيب» الخاصة بالقروب (السلوك القديم، يبقى محفوظاً).
 *   2) أرقام «الأمان» اليدوية (إعفاء عالمي دائم في كل القروبات).
 *   3) عضوية «قروب الأمان» (إعفاء عالمي ما دام العضو داخل القروب).
 */
export function isSkippedMember(groupId, participants = []) {
    const skipped = new Set(getSkippedMembers(groupId));
    const safety = new Set(getSafetyMembers());
    const list = Array.isArray(participants) ? participants : [participants];
    return list.some((participant) => {
        const pure = normalizeBotLinkId(participant);
        if (!pure) return false;
        return skipped.has(pure) || safety.has(pure) || safeGroupMembers.has(pure);
    });
}

/** إضافة مستثنين جدد (بلا تكرار) وإرجاع القائمة الكاملة. */
export function addSkippedMembers(groupId, participants = []) {
    const key = String(groupId || '').trim();
    if (!key) return [];
    const next = new Set(getSkippedMembers(key));
    let changed = false;
    for (const participant of participants) {
        const pure = normalizeBotLinkId(participant);
        if (!pure || next.has(pure)) continue;
        next.add(pure);
        changed = true;
    }
    if (changed) {
        updateProtectionConfig((config) => {
            config.antiBotLink ||= {};
            config.antiBotLink.skip ||= {};
            config.antiBotLink.skip[key] = [...next];
        });
    }
    return [...next];
}

/** حذف مستثنين وإرجاع القائمة الباقية. */
export function removeSkippedMembers(groupId, participants = []) {
    const key = String(groupId || '').trim();
    if (!key) return [];
    const remove = new Set((participants || []).map(normalizeBotLinkId).filter(Boolean));
    if (!remove.size) return getSkippedMembers(key);
    const next = getSkippedMembers(key).filter((pure) => !remove.has(pure));
    updateProtectionConfig((config) => {
        config.antiBotLink ||= {};
        config.antiBotLink.skip ||= {};
        config.antiBotLink.skip[key] = next;
    });
    return next;
}

export function clearSkippedMembers(groupId) {
    return removeSkippedMembers(groupId, getSkippedMembers(groupId));
}

/* ═══════════════ نظام «الأمان» — إعفاء عالمي من طرد ربط الأجهزة ═══════════════ */
/*
 * مصدران للإعفاء العالمي (يعملان في كل القروبات لا في قروب واحد):
 *  - «قروب الأمان»: عضو واحد فقط يُخزَّن كمعرّف قروب، وكل أعضائه معفيّون ما داموا
 *    فيه. العضوية تُقرأ من بيانات القروب وتُحدَّث عند الدخول/الخروج، فلا يبقى
 *    الإعفاء لمن خرج.
 *  - «أرقام الأمان»: أرقام تُضاف يدوياً فتُعفى دائماً حتى تُزال.
 * كل مسارات الطرد تمرّ على isSkippedMember فيحترم المصدرين تلقائياً.
 */

/** معرّف «قروب الأمان» الوحيد أو ''. */
export function getSafeGroupId() {
    const id = String(getProtectionConfig()?.antiBotLink?.safeGroup || '').trim();
    return id.endsWith('@g.us') ? id : '';
}

export function setSafeGroupId(groupId) {
    const key = String(groupId || '').trim();
    if (!key.endsWith('@g.us')) return '';
    updateProtectionConfig((config) => {
        config.antiBotLink ||= {};
        config.antiBotLink.safeGroup = key;
    });
    return key;
}

export function clearSafeGroupId() {
    updateProtectionConfig((config) => {
        if (config.antiBotLink) delete config.antiBotLink.safeGroup;
    });
    resetSafeGroupRuntime();
}

/** أرقام الأمان اليدوية (أرقام صرفة، بلا تكرار). */
export function getSafetyMembers() {
    const raw = getProtectionConfig()?.antiBotLink?.safety;
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.map(normalizeBotLinkId).filter(Boolean))];
}

function writeSafetyMembers(mutator) {
    const next = mutator(new Set(getSafetyMembers()));
    updateProtectionConfig((config) => {
        config.antiBotLink ||= {};
        config.antiBotLink.safety = [...next];
    });
    return [...next];
}

export function addSafetyMembers(participants = []) {
    return writeSafetyMembers((set) => {
        for (const participant of participants) {
            const pure = normalizeBotLinkId(participant);
            if (pure) set.add(pure);
        }
        return set;
    });
}

export function removeSafetyMembers(participants = []) {
    const remove = new Set((participants || []).map(normalizeBotLinkId).filter(Boolean));
    return writeSafetyMembers((set) => {
        for (const pure of remove) set.delete(pure);
        return set;
    });
}

export function clearSafetyMembers() {
    return removeSafetyMembers(getSafetyMembers());
}

/* ── ذاكرة أعضاء «قروب الأمان» (تُحدَّث من الأحداث ومن بيانات القروب) ── */

const safeGroupMembers = new Set(); // pure ids لأعضاء قروب الأمان الحاليين
const SAFE_GROUP_TTL_MS = 60_000;
let safeGroupMembersAt = 0;
let safeGroupRefreshing = null;

export function getSafeGroupMemberSet() {
    return safeGroupMembers;
}

/** هل أي من المعرّفات عضو في قروب الأمان حالياً؟ */
export function isSafeGroupMember(participants = []) {
    if (!safeGroupMembers.size) return false;
    const list = Array.isArray(participants) ? participants : [participants];
    return list.some((participant) => {
        const pure = normalizeBotLinkId(participant);
        return Boolean(pure) && safeGroupMembers.has(pure);
    });
}

/** استبدال كامل لأعضاء قروب الأمان (تُمرَّر عناصر فردية أو مصفوفات معرّفات). */
export function setSafeGroupMembers(participants = []) {
    safeGroupMembers.clear();
    addSafeGroupMember(participants);
    safeGroupMembersAt = Date.now();
    return safeGroupMembers.size;
}

/** إضافة عضو/أعضاء لقروب الأمان (مثل حدث الدخول). */
export function addSafeGroupMember(participants = []) {
    const list = Array.isArray(participants) ? participants : [participants];
    for (const raw of list) {
        const ids = Array.isArray(raw) ? raw : [raw];
        for (const id of ids) {
            const pure = normalizeBotLinkId(id);
            if (pure) safeGroupMembers.add(pure);
        }
    }
    return safeGroupMembers.size;
}

/** إزالة عضو/أعضاء من قروب الأمان (مثل حدث الخروج). */
export function removeSafeGroupMember(participants = []) {
    const list = Array.isArray(participants) ? participants : [participants];
    for (const raw of list) {
        const ids = Array.isArray(raw) ? raw : [raw];
        for (const id of ids) {
            const pure = normalizeBotLinkId(id);
            if (pure) safeGroupMembers.delete(pure);
        }
    }
    return safeGroupMembers.size;
}

export function getSafeGroupMemberCount() {
    return safeGroupMembers.size;
}

export function safeGroupNeedsRefresh(maxAgeMs = SAFE_GROUP_TTL_MS) {
    return Boolean(getSafeGroupId()) && Date.now() - safeGroupMembersAt >= maxAgeMs;
}

/** يقرأ أعضاء قروب الأمان من بيانات واتساب ويحدّث الذاكرة (مُقيَّد بمهلة). */
export async function refreshSafeGroupMembers(sock, { force = false } = {}) {
    const groupId = getSafeGroupId();
    if (!groupId) {
        safeGroupMembers.clear();
        safeGroupMembersAt = Date.now();
        return 0;
    }
    if (!sock) return safeGroupMembers.size;
    if (!force && !safeGroupNeedsRefresh()) return safeGroupMembers.size;
    if (safeGroupRefreshing) return safeGroupRefreshing;

    safeGroupRefreshing = (async () => {
        try {
            const meta = await getCachedGroupMetadata(sock, groupId, { forceRefresh: true });
            const participants = Array.isArray(meta?.participants) ? meta.participants : [];
            setSafeGroupMembers(participants.map((p) => [
                p?.id, p?.lid, p?.lidJid, p?.jid, p?.phoneNumber, p?.phone_number,
            ].filter(Boolean)));
        } catch {
            safeGroupMembersAt = Date.now(); // فشل مؤقت: لا نكرر المحاولة فوراً
        }
        return safeGroupMembers.size;
    })();

    try {
        return await safeGroupRefreshing;
    } finally {
        safeGroupRefreshing = null;
    }
}

export function resetSafeGroupRuntime() {
    safeGroupMembers.clear();
    safeGroupMembersAt = 0;
    safeGroupRefreshing = null;
}

/* ─────────────────────────── حالة التشغيل (ذاكرة فقط) ─────────────────────────── */

const seenMembers = new Map();   // groupId -> Set<pure>
const deviceBaselines = new Map(); // `${groupId}:${pure}` -> number[]
const activeGroups = new Map();  // groupId -> sock (مشتركة بين نسخ البلوجين بعد إعادة التحميل)

/* ───────────── حفظ خط الأساس على القرص ليبقى بعد إعادة التشغيل ───────────── */

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const STATE_PATH = path.join(DATA_DIR, 'device-baselines.json');
const STATE_TMP = `${STATE_PATH}.tmp`;
const MAX_STATE_ENTRIES = 20_000;

let saveTimer = null;

function cleanDevices(devices) {
    return [...new Set((devices || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))]
        .sort((a, b) => a - b);
}

function loadDeviceBaselines() {
    try {
        const raw = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
        const source = raw?.baselines && typeof raw.baselines === 'object' ? raw.baselines : raw;
        for (const [key, devices] of Object.entries(source || {})) {
            if (!/^.+@g\.us:\d+$/.test(key)) continue;
            deviceBaselines.set(key, cleanDevices(devices));
        }
    } catch {
        /* لا ملف بعد: أول تشغيل يبدأ بخط أساس فارغ. */
    }
}

/** كتابة فورية للحالة (تُستخدم عند الإغلاق وفي الاختبارات). */
export function flushBotLinkState() {
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const entries = [...deviceBaselines.entries()].slice(-MAX_STATE_ENTRIES);
        fs.writeFileSync(STATE_TMP, JSON.stringify({ version: 1, baselines: Object.fromEntries(entries) }), 'utf8');
        fs.renameSync(STATE_TMP, STATE_PATH);
    } catch {
        /* الحالة في الذاكرة تبقى صالحة حتى لو تعذر الحفظ. */
    }
}

function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        flushBotLinkState();
    }, 800);
    saveTimer.unref?.();
}

loadDeviceBaselines();


const groupKey = (groupId, participant) => `${groupId}:${normalizeBotLinkId(participant)}`;

export function rememberMembers(groupId, participants = []) {
    const set = seenMembers.get(groupId) || new Set();
    for (const raw of participants) {
        const ids = Array.isArray(raw) ? raw : [raw];
        for (const id of ids) {
            const pure = normalizeBotLinkId(id);
            if (pure) set.add(pure);
        }
    }
    seenMembers.set(groupId, set);
    return set;
}

export function isSeenMember(groupId, participant) {
    const pure = normalizeBotLinkId(participant);
    return Boolean(pure && seenMembers.get(groupId)?.has(pure));
}

export function setDeviceBaseline(groupId, participant, devices = []) {
    const key = groupKey(groupId, participant);
    if (!normalizeBotLinkId(participant)) return [];
    const clean = cleanDevices(devices);
    deviceBaselines.set(key, clean);
    scheduleSave();
    return clean;
}

export function getDeviceBaseline(groupId, participant) {
    return deviceBaselines.get(groupKey(groupId, participant)) || null;
}

export function forgetMember(groupId, participant) {
    const pure = normalizeBotLinkId(participant);
    if (!pure) return;
    deviceBaselines.delete(groupKey(groupId, participant));
    seenMembers.get(groupId)?.delete(pure);
    scheduleSave();
}

/**
 * يقارن أجهزة العضو الحالية بخط الأساس بلا أي تعديل (قراءة فقط).
 * تُستخدم قبل الطرد حتى لا يُبتلع الجهاز الجديد إن فشل الطرد.
 */
export function peekDeviceChange(groupId, participant, devices = []) {
    const pure = normalizeBotLinkId(participant);
    if (!pure) return { status: 'unknown', added: [], baseline: null, current: [] };
    const current = cleanDevices(devices);
    const baseline = deviceBaselines.get(groupKey(groupId, participant));
    if (!baseline) return { status: 'baseline', added: [], baseline: null, current };
    const added = current.filter((device) => !baseline.includes(device));
    return {
        status: added.length ? 'new_device' : 'ok',
        added,
        baseline,
        current,
    };
}

/**
 * يقارن أجهزة العضو الحالية بخط الأساس.
 * - لا يوجد خط أساس → يُسجَّل كما هو (baseline) ولا يُطرد أحد.
 * - يوجد جهاز إضافي جديد → new_device.
 * - غير ذلك → ok.
 */
export function deviceChange(groupId, participant, devices = []) {
    const pure = normalizeBotLinkId(participant);
    if (!pure) return { status: 'unknown', added: [] };
    const key = groupKey(groupId, participant);
    const current = cleanDevices(devices);
    const baseline = deviceBaselines.get(key);
    if (!baseline) {
        deviceBaselines.set(key, current);
        scheduleSave();
        return { status: 'baseline', added: [] };
    }
    const added = current.filter((device) => !baseline.includes(device));
    if (added.length) {
        // نضم الأجهزة الجديدة لخط الأساس حتى لا يتكرر التنبيه/الطرد نفسه.
        deviceBaselines.set(key, [...new Set([...baseline, ...current])].sort((a, b) => a - b));
        scheduleSave();
        return { status: 'new_device', added };
    }
    return { status: 'ok', added: [] };
}

/* ─────────────────────── مجموعات نشطة للمسح الدوري ─────────────────────── */

export function activateGroup(chatId, sock) {
    if (chatId && sock) activeGroups.set(String(chatId), sock);
}

export function deactivateGroup(chatId) {
    if (chatId) activeGroups.delete(String(chatId));
}

export function getActiveGroups() {
    return activeGroups;
}

export function resetBotLinkRuntime() {
    seenMembers.clear();
    deviceBaselines.clear();
    activeGroups.clear();
    resetSafeGroupRuntime();
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    try { fs.rmSync(STATE_PATH, { force: true }); } catch {}
    try { fs.rmSync(STATE_TMP, { force: true }); } catch {}
}

export default {
    getBotLinkGroupSettings,
    setBotLinkGroupSetting,
    rememberMembers,
    isSeenMember,
    setDeviceBaseline,
    getDeviceBaseline,
    forgetMember,
    peekDeviceChange,
    deviceChange,
    activateGroup,
    deactivateGroup,
    getActiveGroups,
    resetBotLinkRuntime,
    flushBotLinkState,
    getSafeGroupId,
    setSafeGroupId,
    clearSafeGroupId,
    getSafetyMembers,
    addSafetyMembers,
    removeSafetyMembers,
    clearSafetyMembers,
    getSafeGroupMemberSet,
    isSafeGroupMember,
    setSafeGroupMembers,
    addSafeGroupMember,
    removeSafeGroupMember,
    getSafeGroupMemberCount,
    safeGroupNeedsRefresh,
    refreshSafeGroupMembers,
    resetSafeGroupRuntime,
};
