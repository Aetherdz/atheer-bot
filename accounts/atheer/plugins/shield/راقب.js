// ══════════════════════════════════════════════════════════════════════════════
//  راقب.js — رقيب الدخول والأجهزة المرتبطة (Atheer v2.4)
//  - فحص دوري كل 30 ثانية لكل القروبات وكل الأعضاء (يتوقف في قروب «.تخطي»)
//  - الفحص اليدوي «.راقب فحص» يعمل دائماً حتى في قروب متخطى
//  - أول فحص لكل قروب يسجل قاعدة مرجعية بصمت (بدون إشعارات للقدامى)
//  - ينبه فقط عند دخول عضو بجهاز/بوت مرتبط أو عند ربط جهاز جديد بعد الدخول
//  - يدعم الأرقام (@s.whatsapp.net) و @lid ويوزرات واتساب (@username)
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getProtectionConfig, updateProtectionConfig, isGroupScanSkipped } from '../../core/protectionConfig.js';
import { getCachedGroupMetadata, getCachedInviteCode, getParticipatingGroups } from '../../engine/waCache.js';
import { resolveIdentity, resolveIdentityAsync, getLinkedDevicesBatch, pureId, isBotIdentity } from '../../core/identity.js';
import { sendRoutedAlert } from '../../core/notifyRouter.js';
import { sweep as deviceSweep } from '../../core/deviceWatch.js';
import { getActiveGroups } from '../../core/botLinkProtection.js';
import { kvRow, atheerCard, sendInteractiveCard, quickButton, statusMark, noteBlock, formatArabicDeviceCount } from '../../core/ui.js';

const stateFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../core/data/raqib.json');
let state = {};
let latestSock = null;
try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { state = {}; }

let saveTimer;
function save(immediate = false) {
    clearTimeout(saveTimer);
    const write = () => {
        try {
            fs.mkdirSync(path.dirname(stateFile), { recursive: true });
            const tmp = `${stateFile}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
            fs.renameSync(tmp, stateFile);
        } catch {}
    };
    if (immediate) write();
    else { saveTimer = setTimeout(write, 250); saveTimer.unref?.(); }
}

function formatDeviceCount(n, prev = null) {
    const label = formatArabicDeviceCount;
    if (prev !== null && prev !== undefined) return `${prev} ⪼ ${label(n)}`;
    return label(n);
}

function normalizeDeviceIds(values) {
    return [...new Set((Array.isArray(values) ? values : [])
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value > 0))]
        .sort((a, b) => a - b);
}

const DEFAULT_INTERVAL_SEC = 15;
const MIN_INTERVAL_SEC = 10;
const IN_TESTS = Boolean(process.env.NODE_TEST_CONTEXT);

/** مدة الدورة الدورية بالثواني: 15 افتراضياً، وأقل قيمة مسموحة 10. */
export function getRaqibIntervalSec() {
    const value = Number(getProtectionConfig().raqib?.intervalSec);
    if (Number.isFinite(value) && value > 0) return Math.max(MIN_INTERVAL_SEC, Math.round(value));
    return DEFAULT_INTERVAL_SEC;
}

async function scanGroup(sock, groupId, joined = [], { manual = false } = {}) {
    const prot = getProtectionConfig().raqib || {};
    if (prot.enabled === false) return 0;
    if (!groupId || !String(groupId).endsWith('@g.us')) return 0;
    // «.تخطي» يوقف الفحص التلقائي فقط؛ الفحص اليدوي يعمل دائماً.
    if (!manual && isGroupScanSkipped(groupId)) return 0;

    let meta;
    try { meta = await getCachedGroupMetadata(sock, groupId); } catch { return 0; }

    const firstScan = !state[`__baseline|${groupId}`];
    const joinedIds = new Set(joined.map((j) => pureId(typeof j === 'string' ? j : (j?.phoneNumber || j?.id || j?.lid))));

    // الفحص الدوري يغطي كل الأعضاء: من لا سجل له يُسجَّل بصمت كخط أساس،
    // والتنبيه يبقى فقط عند الدخول بجهاز أو عند إضافة جهاز جديد بعد ذلك.
    const people = (meta?.participants || []).filter((p) => {
        // المشرفون خارج الفحص دائماً: لا طلب لهم ولا تنبيه.
        if (!p || p.admin) return false;
        const info = resolveIdentity(p, meta);
        const id = pureId(info.pnJid || info.lidJid);
        return Boolean(id);
    });
    if (!people.length) {
        state[`__baseline|${groupId}`] = true;
        save(firstScan);
        return 0;
    }

    const identities = (await Promise.all(people.map((p) => resolveIdentityAsync(sock, groupId, p, meta))))
        .filter((info) => !isBotIdentity(sock, info));

    const { map } = await getLinkedDevicesBatch(
        sock,
        identities.map((i) => i.pnJid || i.lidJid).filter(Boolean),
        { chunkSize: 35, delayMs: 600 }
    );

    let inviteLine = '';
    let alertsSent = 0;

    for (const info of identities) {
        const id = pureId(info.pnJid || info.lidJid);
        if (!id || !map.has(id)) continue;
        const key = `${groupId}|${id}`;
        const devices = normalizeDeviceIds([...(map.get(id) || [])]);
        const old = state[key];
        const isJoin = joinedIds.has(id);

        if (!old) {
            state[key] = { joinedAt: isJoin ? Date.now() : 0, devices };
            if (isJoin && devices.length >= 1) {
                if (!inviteLine) {
                    try {
                        const code = await getCachedInviteCode(sock, groupId);
                        if (code) inviteLine = kvRow('الـرابـط', `https://chat.whatsapp.com/${code}`);
                    } catch {}
                }
                const who = formatMention(info, { inGroup: true, addressingMode: 'pn' });
                const body = [
                    kvRow('الـقـروب', meta?.subject || groupId),
                    kvRow('الـعـضـو', who.label),
                    kvRow('الأجـهـزة', formatDeviceCount(devices.length)),
                    kvRow('الـحـالـة', 'انضم ومعه جهاز مرتبط'),
                    inviteLine,
                    kvRow('الـوقـت', new Date().toLocaleString('ar-DZ', { hour12: false })),
                ].filter(Boolean).join('\n');
                await sendRoutedAlert(sock, groupId, {
                    text: atheerCard('رقيب الأجهزة.', body),
                    mentions: who.mentions,
                });
                alertsSent++;
            }
        } else {
            const oldDevices = normalizeDeviceIds(old.devices);
            const added = devices.filter((d) => !oldDevices.includes(d));
            const shouldAlert = (isJoin && devices.length >= 1) || (!isJoin && added.length > 0);
            if (shouldAlert) {
                if (!inviteLine) {
                    try {
                        const code = await getCachedInviteCode(sock, groupId);
                        if (code) inviteLine = kvRow('الـرابـط', `https://chat.whatsapp.com/${code}`);
                    } catch {}
                }
                const who = formatMention(info, { inGroup: true, addressingMode: 'pn' });
                const body = [
                    kvRow('الـقـروب', meta?.subject || groupId),
                    kvRow('الـعـضـو', who.label),
                    kvRow('الأجـهـزة', isJoin ? formatDeviceCount(devices.length) : formatDeviceCount(devices.length, oldDevices.length)),
                    kvRow('الـحـالـة', isJoin ? 'انضم ومعه جهاز مرتبط' : 'ربط جهازاً جديداً بعد الدخول'),
                    inviteLine,
                    kvRow('الـوقـت', new Date().toLocaleString('ar-DZ', { hour12: false })),
                ].filter(Boolean).join('\n');
                await sendRoutedAlert(sock, groupId, {
                    text: atheerCard('رقيب الأجهزة.', body),
                    mentions: who.mentions,
                });
                alertsSent++;
            }
            state[key] = { joinedAt: isJoin ? Date.now() : old.joinedAt, devices };
        }
    }

    state[`__baseline|${groupId}`] = true;
    save(joined.length > 0 || firstScan || alertsSent > 0);
    return alertsSent;
}

if (global.__raqibTimer) clearTimeout(global.__raqibTimer);
if (global.groupEvHandlers) global.groupEvHandlers = global.groupEvHandlers.filter((h) => h.__pluginTag !== 'raqib');

const evHandler = async (sock, update) => {
    latestSock = sock;
    if (update?.action === 'add' && update?.id) {
        scanGroup(sock, update.id, update.participants || []).catch(() => {});
    }
};
evHandler.__pluginTag = 'raqib';
global.groupEvHandlers ||= [];
global.groupEvHandlers.push(evHandler);

let sweepRunning = false;

async function periodicSweep() {
    if (sweepRunning) return;
    if (getProtectionConfig().raqib?.enabled === false) return;
    // قد لا تصل أي رسالة بعد إعادة التشغيل: نأخذ مقبساً من القروبات النشطة.
    const sock = latestSock || getActiveGroups().values().next().value || null;
    if (!sock) return;
    sweepRunning = true;
    try {
        // التمريرة الدورية صارت ذكية: تفحص من هم داخل نافذة الـ24 ساعة فقط،
        // بلا تكرار بين القروبات، وتطرد من ربط جهازاً جديداً فعلياً.
        await deviceSweep(sock);
    } catch {} finally {
        sweepRunning = false;
    }
}

/**
 * دورة ذاتية: تنطلق كل 15 ثانية (قابلة للتعديل من raqib.intervalSec).
 * ما دامت الدورة السابقة تعمل لا تُطلق دورة جديدة، فلا تتراكم الطلبات
 * على حساب واتساب ولا تتعارض المسوحات.
 */
function scheduleRaqibSweep() {
    if (IN_TESTS) return;
    const delayMs = getRaqibIntervalSec() * 1000;
    global.__raqibTimer = setTimeout(async () => {
        try { await periodicSweep(); } finally { scheduleRaqibSweep(); }
    }, delayMs);
    global.__raqibTimer.unref?.();
}
scheduleRaqibSweep();

export { scanGroup as scanGroupNow };

export default {
    Atheer: {
        command: ['راقب', 'رقيب', 'raqib'],
        description: 'رقيب الأجهزة: مسح كل 15 ثانية لمن هم داخل نافذة 24 ساعة + طرد فوري عند ربط جهاز جديد',
        elite: 'on',
        group: false,
        prv: false,
    },
    async execute({ sock, msg, args = [] }) {
        latestSock = sock;
        const chat = msg.key.remoteJid;
        const sub = String(args[0] || '').trim().toLowerCase();

        if (['تشغيل', 'تشغيل_الآن', 'on', '1'].includes(sub)) {
            updateProtectionConfig((c) => { c.raqib ||= {}; c.raqib.enabled = true; });
        } else if (['إيقاف', 'ايقاف', 'إيقاف_الآن', 'off', '0'].includes(sub)) {
            updateProtectionConfig((c) => { c.raqib ||= {}; c.raqib.enabled = false; });
        } else if (sub === 'فحص') {
            const groups = await getParticipatingGroups(sock, { force: true }).catch(() => []);
            const gids = groups.map((entry) => entry.jid).filter((id) => String(id).endsWith('@g.us'));
            let totalAlerts = 0;
            for (let i = 0; i < gids.length; i++) {
                totalAlerts += await scanGroup(sock, gids[i], [], { manual: true });
                // فاصل بين القروبات حتى لا يتسبب الفحص اليدوي في rate-overlimit.
                if (i + 1 < gids.length) await new Promise((resolve) => setTimeout(resolve, 900));
            }
            return sock.sendMessage(chat, {
                text: atheerCard('فحص الرقيب.', `${kvRow('القروبات المفحوصة', gids.length)}\n${kvRow('التنبيهات المرصودة', totalAlerts)}`),
            }, { quoted: msg });
        }

        const cfg = getProtectionConfig().raqib || {};
        const enabled = cfg.enabled !== false;
        const trackedGroups = Object.keys(state).filter((k) => k.startsWith('__baseline|')).length;

        return sendInteractiveCard(sock, chat, {
            title: 'رقيب الأجهزة.',
            body:
                `${kvRow('الـحـالـة', statusMark(enabled))}\n` +
                `${kvRow('الـمـراقـبـة', `كل ${getRaqibIntervalSec()}ث · كل الأعضاء`)}\n` +
                `${kvRow('الـقـروبـات', trackedGroups || 'الكل')}`,
            buttons: [
                quickButton(enabled ? 'إيقاف الآن' : 'تشغيل الآن', enabled ? '.راقب ايقاف' : '.راقب تشغيل'),
                quickButton('فحص الآن', '.راقب فحص'),
            ],
            fallbackHint: '`.راقب تشغيل` | `.راقب ايقاف` | `.راقب فحص`',
            quoted: msg,
        });
    },
};
