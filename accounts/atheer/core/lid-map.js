// ══════════════════════════════════════════════════════════════════════════════
//  lid-map.js — سجل ثنائي الاتجاه بين الرقم (@s.whatsapp.net) والحساب (@lid)
//  الهدف: كل منشن في البوت يكون منشناً أخضر حقيقياً حتى لأصحاب اليوزر (@lid).
//  المصادر: بيانات القروبات، مفاتيح الرسائل (participantAlt/remoteJidAlt)،
//           طلبات الانضمام (phone_number)، ومكتبة الجلسة (lidMapping).
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'lid-map.json');
const TMP_PATH = `${STORE_PATH}.tmp`;

const MAX_ENTRIES = 30000;
// أثناء الاختبارات لا نكتب ملف السجل: يبقى التخزين في الذاكرة فقط.
const IN_TESTS = process.argv.includes('--test') || process.execArgv.includes('--test');
const MIN_DIGITS = 6;
const FLUSH_DELAY_MS = 4000;

/** أرقام صرفة من أي صيغة معرّف (jid / jid بجهاز / نص). */
export function digitsOf(value) {
    return String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

export function isLidId(value) {
    return /@(hosted\.)?lid$/i.test(String(value || '').trim());
}

export function isPnId(value) {
    return /@(c\.us|s\.whatsapp\.net)$/i.test(String(value || '').trim());
}

const lidToPn = new Map(); // lidDigits -> pnDigits
const pnToLid = new Map(); // pnDigits -> lidDigits
let dirty = false;
let flushTimer = null;

function load() {
    try {
        const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
        const map = parsed && typeof parsed.map === 'object' ? parsed.map : parsed;
        for (const [lidRaw, pnRaw] of Object.entries(map || {})) {
            const lid = digitsOf(lidRaw);
            const pn = digitsOf(pnRaw);
            if (lid.length < MIN_DIGITS || pn.length < MIN_DIGITS || lid === pn) continue;
            lidToPn.set(lid, pn);
            pnToLid.set(pn, lid);
        }
    } catch {
        /* first run: no file yet */
    }
}

function scheduleFlush() {
    if (IN_TESTS || process.env.ATHEER_NO_LID_MAP_FILE === '1') return;
    dirty = true;
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
        flushTimer = null;
        if (!dirty) return;
        dirty = false;
        try {
            fs.mkdirSync(DATA_DIR, { recursive: true });
            const map = {};
            for (const [lid, pn] of lidToPn) map[lid] = pn;
            fs.writeFileSync(TMP_PATH, JSON.stringify({ version: 1, map }), 'utf8');
            fs.renameSync(TMP_PATH, STORE_PATH);
        } catch {
            /* persistence must never break the bot */
        }
    }, FLUSH_DELAY_MS);
    if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

/**
 * تثبيت زوج (lid ↔ pn). الترتيب غير مهم: تُستدل الجهتان من لاحقة المعرّف.
 * يرجع true إذا أضاف/حدّث زوجاً فعلياً.
 */
export function rememberLidPn(first, second) {
    const a = String(first || '').trim();
    const b = String(second || '').trim();
    if (!a || !b) return false;

    let lidRaw = '';
    let pnRaw = '';
    if (isLidId(a) && isPnId(b)) { lidRaw = a; pnRaw = b; }
    else if (isLidId(b) && isPnId(a)) { lidRaw = b; pnRaw = a; }
    else if (isLidId(a)) { lidRaw = a; pnRaw = b; }
    else if (isLidId(b)) { lidRaw = b; pnRaw = a; }
    else if (isPnId(a) && !isPnId(b)) { pnRaw = a; lidRaw = b; }
    else if (isPnId(b) && !isPnId(a)) { pnRaw = b; lidRaw = a; }
    else return false; // رقمان أو معرّفان بلا لاحقة واضحة: لا نخمّن

    const lid = digitsOf(lidRaw);
    const pn = digitsOf(pnRaw);
    if (lid.length < MIN_DIGITS || pn.length < MIN_DIGITS || lid === pn) return false;
    if (lidToPn.get(lid) === pn) return false;

    // إعادة الإدراج تُبقي الأحدث آخراً لسياسة الحذف.
    if (lidToPn.has(lid)) lidToPn.delete(lid);
    if (pnToLid.has(pn)) pnToLid.delete(pn);
    lidToPn.set(lid, pn);
    pnToLid.set(pn, lid);

    while (lidToPn.size > MAX_ENTRIES) {
        const oldest = lidToPn.keys().next().value;
        if (oldest === undefined) break;
        const oldPn = lidToPn.get(oldest);
        lidToPn.delete(oldest);
        if (oldPn && pnToLid.get(oldPn) === oldest) pnToLid.delete(oldPn);
    }

    scheduleFlush();
    return true;
}

/** حصد أزواج lid/pn من قائمة أعضاء (metadata.participants أو أي شكل مشابه). */
export function rememberFromParticipants(participants) {
    let added = 0;
    for (const person of Array.isArray(participants) ? participants : []) {
        if (!person) continue;
        if (typeof person === 'string') continue;
        const ids = [person.id, person.jid, person.participant].filter(Boolean);
        const lidField = person.lid || person.lidJid || person.participantLid;
        const pnField = person.phoneNumber || person.phone_number || person.pn || person.participantPn;
        const lidId = ids.find(isLidId) || (isLidId(lidField) ? lidField : '');
        const pnId = ids.find(isPnId) || (isPnId(pnField) ? pnField : '');
        if (!lidId || !pnId) continue;
        if (rememberLidPn(lidId, pnId)) added += 1;
    }
    return added;
}

/** حصد الأزواج من مفتاح رسالة (يوفّرها Baileys لأي رسالة من صاحب lid). */
export function rememberFromKey(key) {
    if (!key || typeof key !== 'object') return 0;
    const pairs = [
        [key.remoteJid, key.remoteJidAlt],
        [key.participant, key.participantAlt],
        [key.senderLid, key.senderPn],
        [key.lid, key.pn],
    ];
    let added = 0;
    for (const [first, second] of pairs) {
        if (!first || !second) continue;
        if (rememberLidPn(first, second)) added += 1;
    }
    return added;
}

/** يحصد كل أزواج الهوية من كائن هوية موحّد (resolveIdentity). */
export function rememberFromIdentity(info) {
    if (!info || typeof info !== 'object') return false;
    return rememberLidPn(info.lidJid || '', info.pnJid || '');
}

export function pnJidForLid(value) {
    const lid = digitsOf(value);
    if (!lid) return '';
    const pn = lidToPn.get(lid);
    return pn ? `${pn}@s.whatsapp.net` : '';
}

export function lidJidForPn(value) {
    const pn = digitsOf(value);
    if (!pn) return '';
    const lid = pnToLid.get(pn);
    return lid ? `${lid}@lid` : '';
}

export function knownLidCount() {
    return lidToPn.size;
}

/**
 * يحلّ رقم صاحب lid من كل المصادر المتاحة:
 * السجل المحلي ← مكتبة الجلسة ← مفاتيح التخزين (lid-mapping reverse).
 */
export async function resolvePnJidForLid(sock, value) {
    const known = pnJidForLid(value);
    if (known) return known;

    const lidDigits = digitsOf(value);
    if (!lidDigits) return '';
    const lidJid = isLidId(value) ? String(value) : `${lidDigits}@lid`;

    let resolved = '';
    try {
        if (sock?.signalRepository?.lidMapping?.getPNForLID) {
            const mapped = await sock.signalRepository.lidMapping.getPNForLID(lidJid);
            const raw = typeof mapped === 'string'
                ? mapped
                : (mapped?.pn || mapped?.phoneNumber || mapped?.jid || '');
            if (raw) resolved = raw;
        }
    } catch {}

    if (!resolved) {
        try {
            if (sock?.authState?.keys?.get) {
                const reverseKey = `${lidDigits}_reverse`;
                const data = await sock.authState.keys.get('lid-mapping', [reverseKey]);
                const raw = data?.[reverseKey];
                if (typeof raw === 'string' && raw.trim()) resolved = raw.trim();
            }
        } catch {}
    }

    const pnDigits = digitsOf(resolved);
    if (!pnDigits || pnDigits === lidDigits) return '';
    rememberLidPn(lidJid, `${pnDigits}@s.whatsapp.net`);
    return `${pnDigits}@s.whatsapp.net`;
}

let lastHarvestAt = 0;
let harvestInFlight = null;

/**
 * حصد أزواج الهوية من كل قروبات البوت (بيانات المشاركين تحمل phoneNumber لأصحاب lid).
 * محمي بمهلة زمنية حتى لا يُثقل واتساب.
 */
export async function harvestGroups(sock, { ttlMs = 10 * 60_000, force = false } = {}) {
    if (!sock || typeof sock.groupFetchAllParticipating !== 'function') return 0;
    if (!force && Date.now() - lastHarvestAt < ttlMs) return 0;
    if (harvestInFlight) return harvestInFlight;

    harvestInFlight = (async () => {
        let added = 0;
        try {
            const groups = await sock.groupFetchAllParticipating();
            for (const meta of Object.values(groups || {})) {
                added += rememberFromParticipants(meta?.participants);
            }
            lastHarvestAt = Date.now();
        } catch {
            /* network hiccup: keep whatever we already have */
        } finally {
            harvestInFlight = null;
        }
        return added;
    })();

    return harvestInFlight;
}

/** لإعادة التهيئة في الاختبارات. */
export function resetLidMap() {
    lidToPn.clear();
    pnToLid.clear();
    lastHarvestAt = 0;
    harvestInFlight = null;
}

load();

export default {
    digitsOf,
    isLidId,
    isPnId,
    rememberLidPn,
    rememberFromParticipants,
    rememberFromKey,
    rememberFromIdentity,
    pnJidForLid,
    lidJidForPn,
    resolvePnJidForLid,
    harvestGroups,
    knownLidCount,
    resetLidMap,
};
