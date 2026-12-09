// ══════════════════════════════════════════════════════════════════════════════
//  botLinkProtection.js — إعدادات ومتابعة حماية «رابط البوت/الجهاز» لكل قروب
//  - إعدادات لكل قروب: طرد الداخل الجديد المرتبط بجهاز، وطرد من يربط جهازاً
//    جديداً بعد تفعيل الحماية (خط أساس = حالة الأعضاء وقت التفعيل).
//  - لا يوجد طرد رجعي: من كان داخل القروب وجهازه مربوط قبل التفعيل يبقى.
//  - الحالة في الذاكرة فقط (تُعاد تهيئتها عند إعادة التشغيل) لضمان عدم الطرد
//    الخاطئ للقدامى بعد أي تحديث أو إعادة اتصال.
// ══════════════════════════════════════════════════════════════════════════════

import { getProtectionConfig, updateProtectionConfig } from './protectionConfig.js';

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

/* ─────────────────────────── حالة التشغيل (ذاكرة فقط) ─────────────────────────── */

const seenMembers = new Map();   // groupId -> Set<pure>
const deviceBaselines = new Map(); // `${groupId}:${pure}` -> number[]
const activeGroups = new Map();  // groupId -> sock (مشتركة بين نسخ البلوجين بعد إعادة التحميل)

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
    const clean = [...new Set((devices || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
    deviceBaselines.set(key, clean);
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
    const current = [...new Set((devices || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
    const baseline = deviceBaselines.get(key);
    if (!baseline) {
        deviceBaselines.set(key, current);
        return { status: 'baseline', added: [] };
    }
    const added = current.filter((device) => !baseline.includes(device));
    if (added.length) {
        // نضم الأجهزة الجديدة لخط الأساس حتى لا يتكرر التنبيه/الطرد نفسه.
        deviceBaselines.set(key, [...new Set([...baseline, ...current])].sort((a, b) => a - b));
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
}

export default {
    getBotLinkGroupSettings,
    setBotLinkGroupSetting,
    rememberMembers,
    isSeenMember,
    setDeviceBaseline,
    getDeviceBaseline,
    forgetMember,
    deviceChange,
    activateGroup,
    deactivateGroup,
    getActiveGroups,
    resetBotLinkRuntime,
};
