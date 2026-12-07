// ══════════════════════════════════════════════════════════════════════════════
//  cachedAuthState.js — كاش RAM لمفاتيح Signal فوق ملف_الاتصال (Atheer v2.0)
//  - يمنع آلاف عمليات القراءة/الكتابة المتكررة للقرص في القروبات النشطة.
//  - متوافق 100% مع مجلد ملف_الاتصال الحالي (نفس صيغة useMultiFileAuthState).
//  - يحفظ التعديلات بالخلفية كل 1.5 ثانية وعند الإغلاق الآمن.
// ══════════════════════════════════════════════════════════════════════════════

import { useMultiFileAuthState } from '@whiskeysockets/baileys';

const MAX_KEY_ENTRIES = 12_000;
const FLUSH_DEBOUNCE_MS = 200;

export async function useCachedAuthState(sessionDir) {
    const { state: baseState, saveCreds } = await useMultiFileAuthState(sessionDir, { maxPreKeys: 100 });

    /** @type {Map<string, any>} key = `${type}::${id}` */
    const ramCache = new Map();
    /** @type {Map<string, Record<string, any>>} pending writes by type */
    const dirtyByType = new Map();

    let flushTimer = null;
    let flushing = Promise.resolve();

    function evictIfNeeded() {
        if (ramCache.size <= MAX_KEY_ENTRIES) return;
        const dropCount = Math.floor(MAX_KEY_ENTRIES * 0.15);
        let dropped = 0;
        for (const k of ramCache.keys()) {
            ramCache.delete(k);
            if (++dropped >= dropCount) break;
        }
    }

    async function flushNow() {
        if (flushTimer) {
            clearTimeout(flushTimer);
            flushTimer = null;
        }
        if (dirtyByType.size === 0) return flushing;

        const batch = {};
        for (const [type, map] of dirtyByType.entries()) {
            batch[type] = map;
        }
        dirtyByType.clear();

        flushing = flushing
            .then(() => baseState.keys.set(batch))
            .catch(() => {});
        return flushing;
    }

    function scheduleFlush() {
        if (flushTimer) return;
        flushTimer = setTimeout(() => {
            flushTimer = null;
            flushNow();
        }, FLUSH_DEBOUNCE_MS);
        if (typeof flushTimer.unref === 'function') flushTimer.unref();
    }

    const cachedKeys = {
        async get(type, ids) {
            const out = {};
            const missed = [];

            for (const id of ids || []) {
                const k = `${type}::${id}`;
                if (ramCache.has(k)) {
                    const v = ramCache.get(k);
                    if (v !== null && v !== undefined) out[id] = v;
                } else {
                    missed.push(id);
                }
            }

            if (missed.length > 0) {
                const loaded = await baseState.keys.get(type, missed);
                for (const id of missed) {
                    const val = loaded && loaded[id] !== undefined ? loaded[id] : null;
                    ramCache.set(`${type}::${id}`, val);
                    if (val !== null && val !== undefined) out[id] = val;
                }
                evictIfNeeded();
            }

            return out;
        },

        async set(data) {
            for (const type of Object.keys(data || {})) {
                const entries = data[type];
                if (!entries || typeof entries !== 'object') continue;
                let bucket = dirtyByType.get(type);
                if (!bucket) {
                    bucket = {};
                    dirtyByType.set(type, bucket);
                }
                for (const id of Object.keys(entries)) {
                    const val = entries[id];
                    ramCache.set(`${type}::${id}`, val === undefined ? null : val);
                    bucket[id] = val;
                }
            }
            evictIfNeeded();
            scheduleFlush();
        },
    };

    const wrappedState = {
        creds: baseState.creds,
        keys: cachedKeys,
    };

    // Expose global flush hook so restarts (theme change, .تحديث, SIGTERM) never lose keys
    global.__flushAuthKeys = flushNow;

    return {
        state: wrappedState,
        saveCreds,
        flushKeys: flushNow,
    };
}

export default { useCachedAuthState };
