// ══════════════════════════════════════════════════════════════════════════════
//  deviceCache.js — ذاكرة أجهزة واحدة يتشاركها كل مسارات الفحص
//  - قبل أي طلب USync نقرأ ذاكرة Baileys المجانية (sock.userDevicesCache)
//    التي تُملأ تلقائياً مع كل رسالة، فلا ندفع طلباً لبيانات موجودة أصلاً.
//  - ما تبقى يُطلب بدفعات صغيرة عبر pacedCall (سقف usyncDeviceCheck).
//  - السجل الواحد لكل رقم يمنع فحص الشخص نفسه مرتين في قروبين مختلفين.
// ══════════════════════════════════════════════════════════════════════════════

import { pacedCall, isRateLimitError, normalizePureId } from '../engine/waCache.js';

const DEFAULT_TTL_MS = 15_000;
const CACHE_LIMIT = 4000;

/** @type {Map<string, { at:number, devices:number[], linkedDevices:number[], hasLinkedDevice:boolean, verified:boolean, expiresAt:number }>} */
const cache = new Map();

function cleanDeviceList(values) {
    const list = (Array.isArray(values) ? values : [])
        .map(Number)
        .filter((value) => Number.isInteger(value) && value >= 0);
    return [...new Set(list)].sort((a, b) => a - b);
}

/** يبني سجل الفحص الموحّد من قائمة أرقام الأجهزة (0 = الهاتف الرئيسي). */
export function buildDeviceRecord(devices, { at = Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
    const all = cleanDeviceList(devices);
    const linkedDevices = all.filter((device) => device > 0);
    return {
        at,
        devices: all,
        linkedDevices,
        hasLinkedDevice: linkedDevices.length > 0,
        // سجل بلا أي جهاز = الطلب فشل أو سباق، ولا يُعتبر «نظيفاً» أبداً.
        verified: all.length > 0,
        expiresAt: at + ttlMs,
    };
}

function storeRecord(pure, record) {
    if (!pure || !record) return record;
    cache.delete(pure);
    cache.set(pure, record);
    if (cache.size > CACHE_LIMIT) {
        const now = Date.now();
        for (const [key, value] of cache) {
            if (!value || value.expiresAt <= now) cache.delete(key);
        }
        while (cache.size > CACHE_LIMIT) {
            const oldest = cache.keys().next().value;
            if (oldest === undefined) break;
            cache.delete(oldest);
        }
    }
    return record;
}

export function getCachedRecord(pure, { maxAgeMs = DEFAULT_TTL_MS } = {}) {
    const key = normalizePureId(pure);
    if (!key) return null;
    const record = cache.get(key);
    if (!record || !record.verified) return null;
    if (Date.now() - record.at >= maxAgeMs) return null;
    return record;
}

/** يقرأ ذاكرة Baileys المجانية (تُملأ مع كل رسالة، صلاحيتها 5 دقائق). */
export async function readSockDevices(sock, pure) {
    const store = sock?.userDevicesCache;
    if (!store || typeof store.get !== 'function') return null;
    try {
        const value = typeof store.mget === 'function'
            ? (await store.mget([pure]))?.[pure]
            : await store.get(pure);
        if (!Array.isArray(value) || !value.length) return null;
        const devices = value.map((entry) => {
            if (typeof entry === 'string') return Number(String(entry).split('@')[0].split(':')[1] || 0);
            return Number(entry?.device ?? 0);
        });
        const record = buildDeviceRecord(devices);
        return record.verified ? record : null;
    } catch {
        return null;
    }
}

/** يُبطل سجل رقم واحد (بعد إشعار تغيّر أجهزته، أو بعد طرد). */
export function invalidateDevice(pure) {
    const key = normalizePureId(pure);
    if (key) cache.delete(key);
}

export function clearDeviceCache() {
    cache.clear();
}

/** يثبّت أجهزة رقم كما رصدناها للتو (بلا طلب شبكة). */
export function rememberDevices(pure, devices, options = {}) {
    const key = normalizePureId(pure);
    if (!key) return null;
    return storeRecord(key, buildDeviceRecord(devices, options));
}

/** كم سجلاً صالحاً في الذاكرة الآن (للتشخيص والاختبارات). */
export function deviceCacheSize() {
    return cache.size;
}

function parseUsyncItems(items, chunk, byUser) {
    for (const item of Array.isArray(items) ? items : []) {
        let user = '';
        let device = 0;
        if (typeof item === 'string') {
            const [rawUser, rawDevice] = String(item).split('@')[0].split(':');
            user = rawUser || '';
            device = Number(rawDevice || 0);
        } else if (item && typeof item === 'object') {
            user = normalizePureId(item.user || item.jid || item.id);
            device = Number(item.device || 0);
        }
        if (!user) continue;
        if (!byUser.has(user)) byUser.set(user, new Set());
        byUser.get(user).add(Number.isFinite(device) ? device : 0);
    }
    for (const raw of chunk) {
        const pure = normalizePureId(raw);
        if (pure && !byUser.has(pure)) byUser.set(pure, new Set());
    }
}

/**
 * يفحص أرقاماً ويعيد Map<pure, record> بالشكل الذي تتوقعه بقية الملفات:
 * { at, devices, linkedDevices, hasLinkedDevice, verified, expiresAt }.
 * الترتيب: ذاكرتنا → ذاكرة Baileys → USync.
 */
export async function queryDevices(sock, jids, {
    force = false,
    maxAgeMs = DEFAULT_TTL_MS,
    chunkSize = 35,
    onProgress,
} = {}) {
    const results = new Map();
    if (!sock || typeof sock.getUSyncDevices !== 'function') return results;

    const wanted = new Map(); // pure -> jid
    for (const raw of jids || []) {
        const pure = normalizePureId(raw);
        if (!pure || wanted.has(pure)) continue;
        wanted.set(pure, String(raw).includes('@') ? String(raw) : `${pure}@s.whatsapp.net`);
    }

    const toFetch = [];
    for (const [pure, jid] of wanted) {
        if (!force) {
            const own = getCachedRecord(pure, { maxAgeMs });
            if (own) {
                results.set(pure, own);
                continue;
            }
            const free = await readSockDevices(sock, pure);
            if (free) {
                storeRecord(pure, free);
                results.set(pure, free);
                continue;
            }
        }
        toFetch.push({ pure, jid });
    }

    const size = Math.max(1, chunkSize);
    for (let i = 0; i < toFetch.length; i += size) {
        const chunk = toFetch.slice(i, i + size);
        try {
            const rawDevices = await pacedCall(
                'usyncDeviceCheck',
                () => sock.getUSyncDevices(chunk.map((entry) => entry.jid), false, false),
                { minGapMs: 350, maxRetries: 1 }
            );
            const byUser = new Map();
            parseUsyncItems(rawDevices, chunk.map((entry) => entry.jid), byUser);
            for (const [pure, devices] of byUser) {
                const record = buildDeviceRecord([...devices], { ttlMs: maxAgeMs });
                if (record.verified) storeRecord(pure, record);
                results.set(pure, record);
            }
        } catch (error) {
            for (const entry of chunk) {
                results.set(entry.pure, buildDeviceRecord([]));
            }
            if (isRateLimitError(error)
                || /connection closed|stream errored|timed out|timeout|ECONNRESET|ETIMEDOUT/i
                    .test(String(error?.message || error))) {
                break;
            }
        }
        onProgress?.(Math.min(100, Math.round(((i + chunk.length) / Math.max(toFetch.length, 1)) * 100)),
            i + chunk.length, toFetch.length);
    }

    return results;
}

export default {
    buildDeviceRecord,
    getCachedRecord,
    invalidateDevice,
    clearDeviceCache,
    rememberDevices,
    deviceCacheSize,
    queryDevices,
    readSockDevices,
};
