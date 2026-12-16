import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getNotifyGroup, getNotifyTarget } from './protectionConfig.js';
import { resolveAlertTarget } from './identity.js';
import { pacedCall } from '../engine/waCache.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(dir, 'data', 'notify-routes.json');
const tmp = `${file}.tmp`;
let cache;

function read() {
    if (cache) return cache;
    try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { cache = {}; }
    cache.slots ||= {};
    cache.sources ||= {};
    return cache;
}
function write() {
    const data = read();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
}
export function getSlots() { return { ...read().slots }; }
export function setSlotTarget(slotNum, targetJid) {
    const n = Number(slotNum), jid = String(targetJid || '').trim();
    if (!Number.isInteger(n) || n < 1 || n > 20 || !jid.endsWith('@g.us')) return false;
    read().slots[String(n)] = jid; write(); return jid;
}
export function removeSlotTarget(slotNum) { delete read().slots[String(slotNum)]; write(); }
export function getSlotOf(sourceGroupId) { return Number(read().sources[sourceGroupId]) || null; }
export function assignGroup(sourceGroupId, slotNum) {
    const n = Number(slotNum);
    if (!String(sourceGroupId || '').endsWith('@g.us') || !Number.isInteger(n) || n < 1 || n > 20) return false;
    read().sources[sourceGroupId] = n; write(); return true;
}
export function unassignGroup(sourceGroupId) { delete read().sources[sourceGroupId]; write(); }
export function groupsOfSlot(slotNum) { return Object.entries(read().sources).filter(([, n]) => Number(n) === Number(slotNum)).map(([jid]) => jid); }
export function getAlertTargets(sock, sourceGroupId) {
    const data = read();
    const slot = data.sources[sourceGroupId];
    const base = getNotifyTarget() || getNotifyGroup();
    const configured = [...new Set([slot ? data.slots[String(slot)] : '', base].filter(Boolean))];
    return configured.length ? configured : [resolveAlertTarget(sock)].filter(Boolean);
}
export async function sendRoutedAlert(sock, sourceGroupId, content) {
    const targets = getAlertTargets(sock, sourceGroupId);
    const results = await Promise.allSettled(targets.map((jid) => pacedCall('routedAlert', () => sock.sendMessage(jid, typeof content === 'string' ? { text: content } : content), { minGapMs: 250 })));
    return { targets, results };
}
