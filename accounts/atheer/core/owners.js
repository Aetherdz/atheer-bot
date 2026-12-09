// ══════════════════════════════════════════════════════════════════════════════
//  owners.js — قائمة الأونر الممنوحين (صلاحية كاملة بدون باسورد)
//  - تُخزَّن في core/data/owners.json
//  - المقارنة بالرقم الصرف، لذا تعمل مع @s.whatsapp.net و@lid معاً
//  - تُحمَّل مرة واحدة في الذاكرة، والكتابة ذرّية (tmp + rename)
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, 'data', 'owners.json');
const TMP_PATH = `${DATA_PATH}.tmp`;

const cache = { owners: new Set(), links: {}, loaded: false };

/** رقم صرف من أي صيغة: 213...:12@s.whatsapp.net أو 213...@lid */
export function normalizeOwnerId(value) {
    if (value === null || value === undefined) return '';
    return String(value).split('@')[0].split(':')[0].replace(/\D/g, '');
}

function normalizeJid(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const pure = normalizeOwnerId(raw);
    if (!pure) return '';
    if (raw.endsWith('@lid')) return `${pure}@lid`;
    return `${pure}@s.whatsapp.net`;
}

function ensureLoaded() {
    if (cache.loaded) return cache;
    let parsed = null;
    try {
        parsed = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
    } catch {
        parsed = null;
    }
    const list = Array.isArray(parsed?.owners) ? parsed.owners : [];
    cache.owners = new Set(list.map(normalizeJid).filter(Boolean));
    // روابط lid ↔ رقم: لضمّ الشخص الواحد في القائمة مع إبقاء كل صيغه للمطابقة.
    cache.links = parsed?.links && typeof parsed.links === 'object' && !Array.isArray(parsed.links)
        ? { ...parsed.links }
        : {};
    cache.loaded = true;
    return cache;
}

function persist() {
    const data = { owners: [...cache.owners], links: cache.links };
    const serialized = JSON.stringify(data, null, 2);
    try {
        fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
        fs.writeFileSync(TMP_PATH, serialized, 'utf8');
        fs.renameSync(TMP_PATH, DATA_PATH);
    } catch {
        try {
            fs.writeFileSync(DATA_PATH, serialized, 'utf8');
        } catch {
            /* الذاكرة تبقى المرجع عند تعذّر الكتابة */
        }
    }
}

/** هل أي من المعرّفات (jid/pn/lid) يخص أونراً ممنوحاً؟ */
export function isGrantedOwner(...ids) {
    ensureLoaded();
    if (!cache.owners.size) return false;
    for (const id of ids.flat().filter(Boolean)) {
        const pure = normalizeOwnerId(id);
        if (!pure) continue;
        if (cache.owners.has(`${pure}@s.whatsapp.net`)) return true;
        if (cache.owners.has(`${pure}@lid`)) return true;
    }
    return false;
}

export function getGrantedOwners() {
    ensureLoaded();
    // لا نعرض صيغة lid إن كانت مرتبطة برقم معروف (الشخص واحد).
    return [...cache.owners].filter((jid) => !(jid.endsWith('@lid') && cache.links[jid]));
}

/**
 * يمنح الصلاحية لمعرّف أو أكثر.
 * يعيد { added, existing, skipped } حيث skipped معرّفات غير صالحة.
 */
export function addGrantedOwners(ids, pairs = []) {
    ensureLoaded();
    const list = Array.isArray(ids) ? ids : [ids];
    const added = [];
    const existing = [];
    const skipped = [];
    for (const raw of list.flat().filter(Boolean)) {
        const jid = normalizeJid(raw);
        if (!jid) { skipped.push(String(raw)); continue; }
        if (cache.owners.has(jid)) { existing.push(jid); continue; }
        cache.owners.add(jid);
        added.push(jid);
    }
    // روابط lid ↔ الرقم الصرف: تُحفظ للمطابقة والعرض معاً.
    let linked = false;
    for (const pair of pairs) {
        const lid = normalizeJid(pair?.[0]);
        const pn = normalizeJid(pair?.[1]);
        if (!lid || !pn || !lid.endsWith('@lid') || !pn.endsWith('@s.whatsapp.net')) continue;
        if (cache.links[lid] === pn) continue;
        cache.links[lid] = pn;
        linked = true;
    }
    if (added.length || linked) persist();
    return { added, existing, skipped };
}

export function removeGrantedOwners(ids) {
    ensureLoaded();
    const list = Array.isArray(ids) ? ids : [ids];
    const removed = [];
    const missing = [];
    for (const raw of list.flat().filter(Boolean)) {
        const pure = normalizeOwnerId(raw);
        if (!pure) { missing.push(String(raw)); continue; }
        let hit = false;
        for (const jid of [`${pure}@s.whatsapp.net`, `${pure}@lid`]) {
            if (cache.owners.delete(jid)) {
                delete cache.links[jid];
                hit = true;
            }
        }
        // احذف أي صيغة lid مرتبطة بهذا الرقم، حتى لا يبقى الشخص أونراً بصيغة أخرى.
        const pnKey = `${pure}@s.whatsapp.net`;
        for (const [lid, pn] of Object.entries(cache.links)) {
            if (pn === pnKey) {
                if (cache.owners.delete(lid)) hit = true;
                delete cache.links[lid];
            }
        }
        (hit ? removed : missing).push(pnKey);
    }
    if (removed.length) persist();
    return { removed, missing };
}

/** إعادة القراءة من الملف (للاختبارات أو بعد تعديل يدوي). */
export function reloadOwners() {
    cache.loaded = false;
    return ensureLoaded();
}

export default {
    normalizeOwnerId,
    isGrantedOwner,
    getGrantedOwners,
    addGrantedOwners,
    removeGrantedOwners,
    reloadOwners,
};
