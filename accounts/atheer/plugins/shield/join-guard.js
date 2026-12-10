// ══════════════════════════════════════════════════════════════════════════════
//  join-guard.js — حارس الطلبات والدخول التلقائي (Atheer System)
//  - فحص تلقائي لطلبات الانضمام (group.join-request):
//      * رفض تلقائي للقائمة السوداء ومفاتيح الدول المحظورة.
//      * قبول تلقائي إذا لم يكن الشخص رابط جهاز (autoApproveNoDevice).
//      * رفض تلقائي لطلبات من لديهم جهاز مرتبط (rejectLinkedRequests).
//  - فحص فوري عند الدخول المباشر بدون موافقة طلبات.
//  - أوامر سهلة: .طلبات | .حظر | .فك_حظر
// ══════════════════════════════════════════════════════════════════════════════

import chalk from 'chalk';
import configImport from '../../core/config.js';
import {
    getProtectionConfig,
    updateProtectionConfig,
    getNotifyGroup,
    isBlacklisted,
    addToBlacklist,
    removeFromBlacklist,
    matchesBlockedPrefix,
    addBlockedPrefix,
    removeBlockedPrefix,
    getJoinGuardForGroup,
    setGroupJoinGuard,
} from '../../core/protectionConfig.js';
import {
    getCachedGroupMetadata,
    isGroupAdminFast,
    pacedCall,
    normalizePureId,
} from '../../engine/waCache.js';
import { sendInteractiveCard, quickButton, selectMenuButton, atheerCard, startAtheerLoader, progressBar, extractMessageInput, waitForUserReply, kvRow, statusMark, noteBlock, formatArabicDeviceCount, DECOR_RULE, decorRow } from '../../core/ui.js';
import { markNoticed } from '../../core/noticeMark.js';
import { notifyDeviceKicks } from '../../core/kickNotice.js';
import { getLinkedDevicesBatch, pureId, resolveIdentityAsync } from '../../core/identity.js';
import {
    getBotLinkGroupSettings,
    rememberMembers,
    setDeviceBaseline,
    activateGroup,
    isSkippedMember,
} from '../../core/botLinkProtection.js';

const OWNER_NUMBER = configImport?.owner
    ? String(configImport.owner).replace(/\D/g, '')
    : '';

const Atheer = {
    command:     ['طلبات', 'حظر', 'فك_حظر', 'فك'],
    description: 'إدارة وفحص طلبات الانضمام والقائمة السوداء',
    elite:       'on',
    group:       true,
    prv:         false,
    lock:        'off',
};

// كاش قصير لفحص الأجهزة المرتبطة لكل رقم (20 ثانية) لتفادي الضغط
const deviceCheckCache = new Map(); // pureId -> { hasLinkedDevice, devices, verified, expiresAt }
const DEVICE_CHECK_TTL_MS = 20_000;

// كاش حل الهوية lid → رقم (5 دقائق) حتى لا يتكرر نفس الاستعلام مع كل فحص طلبات.
const identityCache = new Map(); // pureId -> { pnJid, mentionJid, expiresAt }
const IDENTITY_TTL_MS = 5 * 60_000;

// حدود صارمة تمنع تضخم الكاشين مع مرور الوقت (عدد الأعضاء المتراكمين).
const DEVICE_CACHE_LIMIT = 2000;
const IDENTITY_CACHE_LIMIT = 5000;

/** إضافة مُقيّدة الحجم: تنظّف المنتهي أولاً ثم تُسقط الأقدم عند بلوغ الحد. */
function setBoundedCache(map, key, value, limit) {
    map.delete(key);
    map.set(key, value);
    if (map.size <= limit) return;
    const now = Date.now();
    for (const [k, v] of map) {
        if (v && typeof v.expiresAt === 'number' && v.expiresAt <= now) map.delete(k);
    }
    while (map.size > limit) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
    }
}

// للاختبارات: تفريغ كاش فحص الأجهزة لإعادة قراءة الحالة من واتساب فوراً.
export function clearDeviceCheckCache() {
    deviceCheckCache.clear();
}

export function clearIdentityCache() {
    identityCache.clear();
}

function extractParticipantInfo(entry) {
    if (!entry) return { jid: '', pn: '', lid: '', pure: '', name: '' };
    if (typeof entry === 'string') {
        return {
            jid: entry,
            pn: entry.endsWith('@s.whatsapp.net') ? entry : '',
            lid: entry.endsWith('@lid') ? entry : '',
            pure: normalizePureId(entry),
            name: '',
        };
    }
    const jid = entry.jid || entry.id || entry.participant || entry.phoneNumber || entry.phone_number || '';
    const pn = entry.phoneNumber || entry.phone_number || entry.participantPn || (String(jid).endsWith('@s.whatsapp.net') ? jid : '');
    const lid = entry.lid || entry.lidJid || entry.participantLid || (String(jid).endsWith('@lid') ? jid : '');
    const pure = normalizePureId(pn || jid);
    const name = String(entry.notify || entry.name || entry.pushName || '').trim();
    return { jid: String(jid), pn: String(pn), lid: String(lid || ''), pure, name };
}

function inspectCandidate(candidates) {
    const arr = (Array.isArray(candidates) ? candidates : [candidates]).filter(Boolean);
    const pures = arr.map(normalizePureId).filter(Boolean);
    if (OWNER_NUMBER && pures.includes(OWNER_NUMBER)) {
        return { blocked: false, reason: null };
    }
    if (isBlacklisted(arr)) {
        return { blocked: true, reason: 'مدرج في القائمة السوداء' };
    }
    const pref = matchesBlockedPrefix(arr);
    if (pref) {
        return { blocked: true, reason: `مفتاح دولة محظور (+${pref})` };
    }
    return { blocked: false, reason: null };
}

/**
 * فحص دفعة أرقام عبر USync لمعرفة من لديه جهاز مرتبط (device > 0)
 * يرجع Map<pureId, { hasLinkedDevice: boolean, devices: number[], verified: boolean }>
 */
export async function checkUsersLinkedDevices(sock, jids) {
    const results = new Map();
    if (!sock || typeof sock.getUSyncDevices !== 'function') return results;

    const now = Date.now();
    const toFetch = [];

    for (const raw of jids || []) {
        const pure = normalizePureId(raw);
        if (!pure) continue;
        const cached = deviceCheckCache.get(pure);
        if (cached && cached.expiresAt > now) {
            results.set(pure, cached);
            continue;
        }
        const queryJid = String(raw).includes('@') ? String(raw) : `${pure}@s.whatsapp.net`;
        if (!toFetch.some((x) => normalizePureId(x) === pure)) {
            toFetch.push(queryJid);
        }
    }

    if (!toFetch.length) return results;

    // تقسيم لدفعات من 40 رقم في طلب واحد فقط لتفادي Rate Limit
    for (let i = 0; i < toFetch.length; i += 40) {
        const chunk = toFetch.slice(i, i + 40);
        try {
            const rawDevices = await pacedCall(
                'usyncDeviceCheck',
                () => sock.getUSyncDevices(chunk, false, false),
                { minGapMs: 350, maxRetries: 1 }
            );

            const byUser = new Map();
            for (const q of chunk) {
                byUser.set(normalizePureId(q), new Set());
            }

            if (Array.isArray(rawDevices)) {
                for (const item of rawDevices) {
                    let user = '';
                    let dev = 0;
                    if (typeof item === 'string') {
                        const base = item.split('@')[0];
                        const [u, d] = base.split(':');
                        user = u || '';
                        dev = d ? Number(d) : 0;
                    } else if (item && typeof item === 'object') {
                        user = normalizePureId(item.user || item.jid || item.id);
                        dev = Number(item.device || 0);
                    }
                    if (!user) continue;
                    if (!byUser.has(user)) byUser.set(user, new Set());
                    byUser.get(user).add(Number.isFinite(dev) ? dev : 0);
                }
            }

            const exp = Date.now() + DEVICE_CHECK_TTL_MS;
            for (const [pure, devSet] of byUser.entries()) {
                const devices = [...devSet].sort((a, b) => a - b);
                const linkedOnly = devices.filter((d) => d > 0);
                const record = {
                    hasLinkedDevice: linkedOnly.length > 0,
                    linkedDevices: linkedOnly,
                    devices,
                    verified: devices.length > 0,
                    expiresAt: exp,
                };
                setBoundedCache(deviceCheckCache, pure, record, DEVICE_CACHE_LIMIT);
                results.set(pure, record);
            }
        } catch (err) {
            for (const q of chunk) {
                const pure = normalizePureId(q);
                results.set(pure, { hasLinkedDevice: false, linkedDevices: [], devices: [], verified: false });
            }
        }
    }

    // تنظيف خفيف للكاش
    if (deviceCheckCache.size > 600) {
        const t = Date.now();
        for (const [k, v] of deviceCheckCache.entries()) {
            if (v.expiresAt <= t) deviceCheckCache.delete(k);
        }
    }

    return results;
}

async function notifyMainGroup(sock, text, mentions = []) {
    const notifyJid = getNotifyGroup();
    if (!notifyJid || !notifyJid.endsWith('@g.us')) return;
    try {
        await pacedCall('notifySend', () => sock.sendMessage(notifyJid, { text, mentions }), { minGapMs: 300 });
    } catch (e) {
        console.log(chalk.yellow(`[JOIN GUARD] تعذر إرسال التنبيه للقروب الرئيسي: ${e?.message || e}`));
    }
}

/* ========================================================================== */
/*            1) مستمع طلبات الانضمام التلقائي (group.join-request)            */
/* ========================================================================== */

async function joinRequestHandler(sock, event) {
    try {
        if (!event || typeof event !== 'object') return;
        const groupId = event.id;
        if (!groupId || !groupId.endsWith('@g.us')) return;

        const action = String(event.action || 'created').toLowerCase();
        if (action !== 'created') return;

        const guard = getJoinGuardForGroup(groupId);
        if (!guard.enabled) return;

        const targetJid = event.participant || event.participantPn;
        if (!targetJid) return;

        const candidates = [event.participant, event.participantPn].filter(Boolean);
        const pure = normalizePureId(event.participantPn || event.participant);
        const check = inspectCandidate(candidates);

        let groupName = groupId;
        try {
            const meta = await getCachedGroupMetadata(sock, groupId);
            if (meta?.subject) groupName = meta.subject;
        } catch {}

        const mentionJid = event.participantPn?.endsWith('@s.whatsapp.net')
            ? event.participantPn
            : (targetJid.endsWith('@s.whatsapp.net') ? targetJid : null);

        // 1. فحص القائمة السوداء ومفاتيح الدول
        if (check.blocked) {
            try {
                await pacedCall(
                    'joinRequest',
                    () => sock.groupRequestParticipantsUpdate(groupId, [targetJid], 'reject'),
                    { minGapMs: 300 }
                );
                console.log(chalk.red(`[JOIN GUARD] رفض طلب تلقائي: ${pure} (${check.reason})`));
                await notifyMainGroup(
                    sock,
                    `🛡️ *فحص الطلبات — رفض تلقائي*\n\n` +
                    `🏷️ القروب: ${groupName}\n` +
                    `👤 الرقم: ${mentionJid ? '@' + pure : pure}\n` +
                    `📌 السبب: ${check.reason}\n` +
                    `🕒 الوقت: ${new Date().toLocaleString('ar-DZ', { hour12: false })}`,
                    mentionJid ? [mentionJid] : []
                );
            } catch (err) {
                console.log(chalk.yellow(`[JOIN GUARD] تعذر رفض الطلب لـ ${pure}: ${err?.message || err}`));
            }
            return;
        }

        // 2. فحص ربط الأجهزة (إذا كان "قبول بدون جهاز" أو "رفض رابطين" مفعّلاً)
        //    المستثنى بـ«.سكيب» لا يُرفض بسبب جهاز مرتبط.
        if ((guard.autoApproveNoDevice || guard.rejectLinkedRequests)
            && !isSkippedMember(groupId, [targetJid, ...candidates])) {
            const queryJid = event.participantPn || targetJid;
            const devMap = await checkUsersLinkedDevices(sock, [queryJid]);
            const devInfo = devMap.get(pure);

            if (devInfo?.verified && devInfo.hasLinkedDevice) {
                if (guard.rejectLinkedRequests) {
                    try {
                        await pacedCall(
                            'joinRequest',
                            () => sock.groupRequestParticipantsUpdate(groupId, [targetJid], 'reject'),
                            { minGapMs: 300 }
                        );
                        console.log(chalk.red(`[JOIN GUARD] رفض طلب لوجود جهاز مرتبط: ${pure} (devices: ${devInfo.linkedDevices.join(',')})`));
                        await notifyMainGroup(
                            sock,
                            `🛡️ *فحص الطلبات — رفض رابط جهاز/بوت*\n\n` +
                            `🏷️ القروب: ${groupName}\n` +
                            `👤 الرقم: ${mentionJid ? '@' + pure : pure}\n` +
                            `💻 الأجهزة المرتبطة: ${formatArabicDeviceCount(devInfo.linkedDevices.length)}\n` +
                            `🕒 الوقت: ${new Date().toLocaleString('ar-DZ', { hour12: false })}`,
                            mentionJid ? [mentionJid] : []
                        );
                    } catch (err) {
                        console.log(chalk.yellow(`[JOIN GUARD] تعذر رفض رابط الجهاز ${pure}: ${err?.message || err}`));
                    }
                } else {
                    // لا يُقبل تلقائياً — يُترك معلقاً للمشرفين مع تنبيه للقروب الرئيسي
                    await notifyMainGroup(
                        sock,
                        `⚠️ *طلب انضمام معلق (لديه جهاز مرتبط)*\n\n` +
                        `🏷️ القروب: ${groupName}\n` +
                        `👤 الرقم: ${mentionJid ? '@' + pure : pure}\n` +
                        `💻 أجهزة مرتبطة: ${formatArabicDeviceCount(devInfo.linkedDevices.length)}\n` +
                        `📌 لم يتم قبوله تلقائياً، بانتظار قرار المشرفين.`,
                        mentionJid ? [mentionJid] : []
                    );
                }
                return;
            }

            // ليس رابط أي جهاز (الهاتف الرئيسي فقط) + autoApproveNoDevice مفعّل → قبول تلقائي فوري!
            if (guard.autoApproveNoDevice && devInfo?.verified && !devInfo.hasLinkedDevice) {
                try {
                    await pacedCall(
                        'joinRequest',
                        () => sock.groupRequestParticipantsUpdate(groupId, [targetJid], 'approve'),
                        { minGapMs: 300 }
                    );
                    console.log(chalk.green(`[JOIN GUARD] قبول تلقائي (بدون جهاز مرتبط): ${pure} في ${groupName}`));
                } catch (err) {
                    console.log(chalk.yellow(`[JOIN GUARD] تعذر قبول ${pure}: ${err?.message || err}`));
                }
                return;
            }
        }

        // 3. قبول تلقائي عام للنظيفين (لو مفعّل)
        if (guard.autoApproveClean) {
            try {
                await pacedCall(
                    'joinRequest',
                    () => sock.groupRequestParticipantsUpdate(groupId, [targetJid], 'approve'),
                    { minGapMs: 300 }
                );
                console.log(chalk.green(`[JOIN GUARD] قبول تلقائي لطلب نظيف: ${pure} في ${groupName}`));
            } catch (err) {
                console.log(chalk.yellow(`[JOIN GUARD] تعذر قبول الطلب لـ ${pure}: ${err?.message || err}`));
            }
        }
    } catch (err) {
        console.error(chalk.red('[JOIN GUARD REQ ERROR]'), err?.message || err);
    }
}

/* ========================================================================== */
/*       2) مستمع الدخول المباشر (بدون طلبات أو بعد القبول — add)              */
/* ========================================================================== */

async function directJoinHandler(sock, event) {
    try {
        if (!event || event.action !== 'add') return;
        const groupId = event.id;
        if (!groupId || !groupId.endsWith('@g.us')) return;

        const guard = getJoinGuardForGroup(groupId);
        const botLink = getBotLinkGroupSettings(groupId);
        if (!guard.enabled && !botLink.enabled) return;
        // أي حدث دخول في قروب محمي يجعل المسح الدوري يغطيه دون انتظار رسالة.
        if (botLink.enabled) activateGroup(groupId, sock);

        const participants = Array.isArray(event.participants) ? event.participants : [];
        if (!participants.length) return;

        const botPure = normalizePureId(sock.user?.id);
        let groupName = groupId;
        let memberCount = '';
        try {
            const meta = await getCachedGroupMetadata(sock, groupId);
            if (meta?.subject) groupName = meta.subject;
            if (Array.isArray(meta?.participants)) memberCount = String(meta.participants.length);
        } catch {}

        const toKick = [];
        const kickLogs = [];

        for (const raw of participants) {
            const info = extractParticipantInfo(raw);
            if (!info.jid || (botPure && info.pure === botPure)) continue;
            if (OWNER_NUMBER && info.pure === OWNER_NUMBER) continue;

            // على حدث الدخول فقط: هؤلاء وافدون جدد بالفعل، لا فحص رجعي للقدامى.
            rememberMembers(groupId, [info.jid, info.pn].filter(Boolean));

            if (guard.enabled) {
                const check = inspectCandidate([info.jid, info.pn]);
                if (check.blocked) {
                    toKick.push(info.jid);
                    kickLogs.push({ ...info, reason: check.reason });
                    continue;
                }
            }

            // حماية رابط البوت/الجهاز: طرد الوافد الجديد المرتبط بجهاز فوراً.
            if (botLink.enabled) {
                let devices = [];
                let verified = false;
                try {
                    const query = info.pn || info.jid;
                    const batch = await getLinkedDevicesBatch(sock, [query], { delayMs: 0 });
                    const queryId = pureId(query);
                    // لا نكتب خط أساس فارغاً إذا فشل الفحص، وإلا صار كل جهاز قديم «جديداً».
                    if (batch?.map?.has(queryId)) {
                        verified = true;
                        devices = [...(batch.map.get(queryId) || [])]
                            .map(Number)
                            .filter((d) => Number.isInteger(d) && d > 0)
                            .sort((a, b) => a - b);
                    }
                } catch {}
                // خط أساس أجهزة الوافد لحظة الدخول: لا يُطرد بسببها لاحقاً،
                // بل فقط إن أضاف جهازاً جديداً بعد الدخول (kickOnNewDevice).
                if (verified) setDeviceBaseline(groupId, info.pure, devices);
                // المستثنى بـ«.سكيب» يدخل ولا يُطرد حتى لو كان جهازه مرتبطاً.
                const exemptFromKick = isSkippedMember(groupId, [info.jid, info.pn].filter(Boolean));
                if (!exemptFromKick && botLink.kickOnApproval && devices.length) {
                    const { isAdmin, verified } = await isGroupAdminFast(sock, groupId, [info.jid, info.pn].filter(Boolean));
                    if (!isAdmin && verified) {
                        toKick.push(info.jid);
                        kickLogs.push({
                            ...info,
                            devices,
                            reason: 'دخل بجهاز مرتبط',
                        });
                    }
                }
            }
        }

        if (toKick.length > 0) {
            try {
                for (const k of kickLogs) markNoticed(groupId, k.pure, k.jid, k.pn);
                await pacedCall(
                    'groupKick',
                    () => sock.groupParticipantsUpdate(groupId, toKick, 'remove'),
                    { minGapMs: 300 }
                );
                console.log(chalk.red(`[JOIN GUARD] طرد فوري عند الدخول المباشر (${toKick.length}) في ${groupName}`));
                await notifyDeviceKicks(sock, groupId, kickLogs, {
                    title: 'طرد فوري عند الدخول.',
                    defaultStatus: 'طُرد عند الدخول',
                });
            } catch (err) {
                console.log(chalk.yellow(`[JOIN GUARD] تعذر الطرد عند الدخول: ${err?.message || err}`));
            }
        }

    } catch (err) {
        console.error(chalk.red('[JOIN GUARD ADD ERROR]'), err?.message || err);
    }
}

if (!global.joinRequestEvHandlers) global.joinRequestEvHandlers = [];
joinRequestHandler.__pluginTag = 'join-guard';
global.joinRequestEvHandlers = global.joinRequestEvHandlers.filter((h) => h.__pluginTag !== 'join-guard');
global.joinRequestEvHandlers.push(joinRequestHandler);

if (!global.groupEvHandlers) global.groupEvHandlers = [];
directJoinHandler.__pluginTag = 'join-guard-add';
global.groupEvHandlers = global.groupEvHandlers.filter((h) => h.__pluginTag !== 'join-guard-add');
global.groupEvHandlers.push(directJoinHandler);

/* ========================================================================== */
/*                           أوامر الإدارة المبسطة                            */
/* ========================================================================== */

function unwrapForContext(m) {
    let cur = m;
    for (let i = 0; i < 4; i++) {
        if (cur?.deviceSentMessage?.message) cur = cur.deviceSentMessage.message;
        else if (cur?.ephemeralMessage?.message) cur = cur.ephemeralMessage.message;
        else break;
    }
    return cur;
}

function resolveTargetFromMessage(msg, args) {
    const m = unwrapForContext(msg?.message);
    const replyParticipant = m?.extendedTextMessage?.contextInfo?.participant;
    if (replyParticipant) return replyParticipant;
    const mentioned = m?.extendedTextMessage?.contextInfo?.mentionedJid;
    if (Array.isArray(mentioned) && mentioned[0]) return mentioned[0];
    const argDigits = (args[0] || '').replace(/\D/g, '');
    if (argDigits.length >= 6) return `${argDigits}@s.whatsapp.net`;
    return null;
}

const isOnArg = (s) => ['تشغيل', 'تفعيل', 'on', '1'].includes(s);
const isOffArg = (s) => ['ايقاف', 'اطفاء', 'off', '0'].includes(s);
function botIsAdmin(meta, sock) {
    const self = [normalizePureId(sock.user?.id), normalizePureId(sock.user?.lid)].filter(Boolean);
    return (meta?.participants || []).some((p) => {
        const ids = [p.id, p.jid, p.lid, p.phoneNumber].map(normalizePureId);
        return ids.some((id) => id && self.includes(id)) && Boolean(p.admin);
    });
}

async function handleAllGroupRequests(sock, msg, chatId) {
    const loader = await startAtheerLoader(sock, chatId, 'فحص طلبات كل القروبات.', 'جلب القروبات المدارة...', msg, 20);
    try {
        const groups = await pacedCall('fetchGroups', () => sock.groupFetchAllParticipating(), { minGapMs: 300 });
        const entries = Object.entries(groups || {}).filter(([gid]) => gid.endsWith('@g.us'));
        const managed = entries.filter(([, meta]) => botIsAdmin(meta, sock));
        let scannedGroups = 0, pending = 0, rejected = 0, linked = 0, errors = 0;
        const total = Math.max(managed.length, 1);
        for (let i = 0; i < managed.length; i++) {
            const [gid] = managed[i];
            const guard = getJoinGuardForGroup(gid);
            try {
                const list = await pacedCall('joinRequestList', () => sock.groupRequestParticipantsList(gid), { minGapMs: 350 });
                const parsed = (Array.isArray(list) ? list : []).map(extractParticipantInfo).filter((x) => x.jid);
                pending += parsed.length;
                const devMap = await checkUsersLinkedDevices(sock, parsed.map((u) => u.pn || u.jid));
                const toReject = [];
                for (const candidate of parsed) {
                    const check = inspectCandidate([candidate.jid, candidate.pn]);
                    const device = devMap.get(candidate.pure);
                    if (check.blocked || (guard.rejectLinkedRequests && device?.verified && device.hasLinkedDevice)) {
                        toReject.push(candidate.jid);
                        if (!check.blocked) linked++;
                    }
                }
                if (toReject.length) {
                    await pacedCall('joinRequest', () => sock.groupRequestParticipantsUpdate(gid, toReject, 'reject'), { minGapMs: 350 });
                    rejected += toReject.length;
                }
                scannedGroups++;
            } catch (error) {
                errors++;
                console.log(chalk.yellow(`[JOIN GUARD] تعذر فحص طلبات ${gid}: ${error?.message || error}`));
            }
            await loader.update(20 + Math.round(((i + 1) / total) * 75), '⏳ جارٍ فحص الطلبات...', `${i + 1}/${managed.length} قروب`);
        }
        const summary = `${progressBar(100)}\n\n🏘️ القروبات المدارة: ${managed.length}\n🔍 تم فحصها: ${scannedGroups} | الطلبات: ${pending}\n⛔ رُفضت المحظورة: ${rejected} (منها ${linked} لرابطي الأجهزة)\n⚠️ تعذّر فحص: ${errors}`;
        await loader.finish('ملخص الطلبات — كل القروبات', summary);
        return sendInteractiveCard(sock, chatId, {
            title: 'ملخص الطلبات — كل القروبات',
            body: summary,
            buttons: [quickButton('⚙️ إعدادات الطلبات', '.طلبات اعدادات'), quickButton('📋 طلبات هذا القروب', '.طلبات')],
            quoted: msg,
        });
    } catch (error) {
        return loader.finish('تعذر فحص القروبات', `❌ ${error?.message || error}`);
    }
}

/**
 * منشن حقيقي للعضو: النص @الرقم + jid في قائمة mentions.
 * يُحلّ الـ lid إلى رقم الهاتف أولاً (من جلسة البوت/ميتاداتا القروب)،
 * وإن تعذر يبقى منشن lid صالحاً داخل قروبات الـ lid.
 */
function mentionOf(info) {
    const pn = normalizePureId(info?.pn);
    if (/^\d{6,}$/.test(pn)) return { label: `@${pn}`, jid: `${pn}@s.whatsapp.net` };
    // لا نضع @ على معرّف lid لا يمكن منشنه فعلياً؛ نعرض الرقم نصاً بدلاً من منشن مكسور.
    if (String(info?.mentionJid || '').endsWith('@s.whatsapp.net')) {
        const pure = normalizePureId(info.mentionJid);
        if (/^\d{6,}$/.test(pure)) return { label: `@${pure}`, jid: String(info.mentionJid) };
    }
    const fallback = String(info?.pure || normalizePureId(info?.jid) || '').trim();
    return { label: fallback || 'عضو', jid: null };
}

/** يحلّ هوية كل طالب (lid → رقم) قبل الفحص حتى يُمنشن برقمه الحقيقي. */
async function resolveRequestIdentities(sock, gid, parsed) {
    if (!parsed.length) return;
    let meta = null;
    try { meta = await getCachedGroupMetadata(sock, gid); } catch {}
    const now = Date.now();
    await Promise.all(parsed.map(async (info) => {
        if (info.pn) {
            info.mentionJid = info.pn;
            return;
        }
        const key = normalizePureId(info.lid || info.jid);
        const cached = key ? identityCache.get(key) : null;
        if (cached && cached.expiresAt > now) {
            if (cached.pnJid) {
                info.pn = cached.pnJid;
                info.pure = normalizePureId(cached.pnJid);
            }
            info.mentionJid = cached.mentionJid || info.jid;
            return;
        }
        try {
            const id = await resolveIdentityAsync(sock, gid, { jid: info.jid, lid: info.lid }, meta);
            if (id?.pnJid) {
                info.pn = id.pnJid;
                info.pure = normalizePureId(id.pnJid);
            }
            info.mentionJid = id?.mentionJid || info.jid;
            if (key && id?.pnJid) {
                setBoundedCache(identityCache, key, {
                    pnJid: id.pnJid,
                    mentionJid: info.mentionJid,
                    expiresAt: now + IDENTITY_TTL_MS,
                }, IDENTITY_CACHE_LIMIT);
            }
        } catch {
            info.mentionJid = info.jid;
        }
    }));
}

function pushMention(mentions, info) {
    const m = mentionOf(info);
    if (m.jid && !mentions.includes(m.jid)) mentions.push(m.jid);
    return m.label;
}

function requestLabel(info) {
    return mentionOf(info).label;
}

function linkedCountOf(dev) {
    if (!dev || !dev.verified) return null;
    if (Array.isArray(dev.linkedDevices)) return dev.linkedDevices.length;
    return dev.hasLinkedDevice ? 1 : 0;
}

/** يجلب طلبات القروب ويصنّفها: رابطان أو أكثر / رابط واحد / بلا روابط / تعذر التحقق / محظور. */
async function classifyGroupRequests(sock, gid) {
    const list = await pacedCall('joinRequestList', () => sock.groupRequestParticipantsList(gid), { minGapMs: 300 });
    const parsed = (Array.isArray(list) ? list : []).map(extractParticipantInfo).filter((x) => x.jid);
    // نحتفظ بمفتاح الفحص الأصلي (lid أو رقم) لأن USync يُخزّن خريطة lid→pn بجانبه.
    for (const info of parsed) info.queryPure = info.pure;
    const devMap = parsed.length
        ? await checkUsersLinkedDevices(sock, parsed.map((p) => p.pn || p.jid))
        : new Map();
    // بعد USync صارت خريطة lid→pn متاحة داخل المكتبة، فنحل الهوية الآن لمنشن فعلي.
    await resolveRequestIdentities(sock, gid, parsed);
    const buckets = { double: [], single: [], none: [], unverified: [], blocked: [] };
    for (const info of parsed) {
        const check = inspectCandidate([info.jid, info.pn]);
        const dev = devMap.get(info.pure) || devMap.get(info.queryPure);
        const count = linkedCountOf(dev);
        info.count = count;
        info.devices = Array.isArray(dev?.linkedDevices) ? dev.linkedDevices : [];
        if (check.blocked) {
            buckets.blocked.push({ ...info, reason: check.reason });
            continue;
        }
        if (count === null) buckets.unverified.push(info);
        else if (count >= 2) buckets.double.push({ ...info, count, devices: dev.linkedDevices || [] });
        else if (count === 1) buckets.single.push({ ...info, count, devices: dev.linkedDevices || [] });
        else buckets.none.push(info);
    }
    return { parsed, buckets };
}

/**
 * قائمة طلبات الانضمام للاستثناء عبر «.سكيب»: كل طلب مع عدد أجهزته المرتبطة.
 * تُرجع الطلبات بترتيبها الأصلي، وتستبعد المستثنى مسبقاً.
 */
export async function scanRequestsForSkip(sock, gid) {
    const { parsed } = await classifyGroupRequests(sock, gid);
    let groupName = gid;
    try {
        const meta = await getCachedGroupMetadata(sock, gid);
        if (meta?.subject) groupName = meta.subject;
    } catch {}
    const list = parsed
        .filter((info) => !isSkippedMember(gid, [info.jid, info.pn, info.lid, info.mentionJid].filter(Boolean)))
        .map((info) => ({
            pure: info.pure,
            jid: info.jid,
            queryJid: info.pn || info.jid,
            candidates: [...new Set([info.jid, info.pn, info.lid, info.mentionJid].filter(Boolean))],
            name: String(info.name || '').trim(),
            linkedDevices: Array.isArray(info.devices) ? info.devices : [],
            count: Number.isFinite(info.count) ? info.count : null,
        }));
    return { groupName, list };
}

async function loadRequests(sock, msg, chatId) {
    try {
        return await classifyGroupRequests(sock, chatId);
    } catch (e) {
        await sock.sendMessage(chatId, {
            text: atheerCard('تعذر جلب الطلبات.', `تأكد أن البوت مشرف في القروب:\n${e?.message || e}`),
        }, { quoted: msg });
        return null;
    }
}

/** يُزيل رسالة التحميل بعد انتهاء الفحص، ويترك البطاقة النهائية وحدها. */
async function dismissLoader(sock, chatId, loader) {
    if (!loader?.key) return;
    try {
        await sock.sendMessage(chatId, { delete: loader.key });
    } catch {}
}

function formatRequestBucket(title, list, withDevices, mentions) {
    if (!list.length) return `${title}: لا أحد`;
    const shown = list.slice(0, 20);
    const lines = shown.map((info, i) => {
        const label = pushMention(mentions, info);
        const count = withDevices && Number.isFinite(info.count) ? ` 〔${formatArabicDeviceCount(info.count)}〕` : '';
        return `${i + 1}. ${label}${count}`;
    });
    const extra = list.length > shown.length ? `\n+${list.length - shown.length} آخرين` : '';
    return `${title} (${list.length}):\n${lines.join('\n')}${extra}`;
}

/** غير المرتبطين (رابط واحد / بلا روابط / تعذر التحقق): عددهم فقط بلا سرد أسماء. */
function nonLinkedCount(buckets) {
    return buckets.single.length + buckets.none.length + buckets.unverified.length;
}

async function rejectRequestsMatching(sock, msg, chatId, title, pick) {
    const result = await loadRequests(sock, msg, chatId);
    if (!result) return;
    const targets = pick(result.buckets);
    if (!targets.length) {
        return sock.sendMessage(chatId, { text: `لا توجد طلبات مطابقة لـ «${title}».` }, { quoted: msg });
    }
    await pacedCall(
        'joinRequest',
        () => sock.groupRequestParticipantsUpdate(chatId, targets.map((x) => x.jid), 'reject'),
        { minGapMs: 300 }
    );
    return sock.sendMessage(chatId, { text: `تم رفض ${targets.length} طلباً (${title}).` }, { quoted: msg });
}

async function sendRequestsScanCard(sock, msg, chatId) {
    let groupName = chatId;
    try {
        const meta = await getCachedGroupMetadata(sock, chatId);
        if (meta?.subject) groupName = meta.subject;
    } catch {}

    const loader = await startAtheerLoader(
        sock, chatId, 'فحص الطلبات.', 'جارٍ جلب الطلبات وفحص الأجهزة المرتبطة...',
        sock.privateOrigin ? null : msg, 20
    );
    const result = await loadRequests(sock, msg, chatId);
    await dismissLoader(sock, chatId, loader);
    if (!result) return;
    const { parsed, buckets } = result;
    const guard = getJoinGuardForGroup(chatId);

    if (!parsed.length) {
        return sendInteractiveCard(sock, chatId, {
            title: 'طلبات الانضمام.',
            body:
                `لا توجد طلبات معلقة في «${groupName}».\n` +
                `قبول الآمنين: ${guard.autoApproveNoDevice ? 'مفعّل' : 'متوقف'} · رفض الرابطين: ${guard.rejectLinkedRequests ? 'مفعّل' : 'متوقف'}`,
            buttons: [
                quickButton('إعدادات الطلبات', '.طلبات اعدادات'),
                quickButton('كل القروبات', '.طلبات كل'),
            ],
            fallbackHint: '`.طلبات اعدادات` | `.طلبات كل`',
            quoted: msg,
        });
    }

    const header = [
        decorRow('🏷️', 'الـقـروب', groupName),
        decorRow('👥', 'الـطـلـبـات', parsed.length),
        decorRow('⚠️', 'رابطان أو أكثر', buckets.double.length),
        decorRow('🔗', 'رابط واحد', buckets.single.length),
        decorRow('🆓', 'بلا روابط', buckets.none.length),
        buckets.unverified.length ? decorRow('❓', 'تعذر التحقق', buckets.unverified.length) : null,
        buckets.blocked.length ? decorRow('⛔', 'محظورون', buckets.blocked.length) : null,
    ].filter(Boolean).join('\n');

    const mentions = [];
    const body = [
        DECOR_RULE,
        header,
        DECOR_RULE,
        formatRequestBucket('*أصحاب رابطان أو أكثر*', buckets.double, true, mentions),
        `*غير المرتبطين*: ${nonLinkedCount(buckets)}`,
        buckets.blocked.length ? formatRequestBucket('*محظورون*', buckets.blocked, false, mentions) : null,
    ].filter((x) => x !== null).join('\n\n');

    // الرد يبقى في الخاص دائماً: لا تُرسل أي بطاقة إلى القروب.
    const card = await sendInteractiveCard(sock, chatId, {
        title: `فحص الطلبات — ${groupName}`,
        body,
        mentions,
        buttons: [
            quickButton('رفض أصحاب الرابطين', '.طلبات رفض_مزدوج'),
            quickButton('قبول النظيف', '.طلبات قبول_نظيف'),
            selectMenuButton('إجراءات أخرى', [{
                title: 'الطلبات',
                rows: [
                    { title: 'رفض كل المرتبطين', description: 'رابط واحد أو أكثر', id: '.طلبات رفض_مرتبط' },
                    { title: 'فحص وإجراء تلقائي', id: '.طلبات فحص' },
                    { title: 'رفض الكل', id: '.طلبات رفض_سؤال' },
                    { title: 'الإعدادات', id: '.طلبات اعدادات' },
                    { title: 'كل القروبات', id: '.طلبات كل' },
                ],
            }]),
        ],
        fallbackHint: '`.طلبات رفض_مزدوج` | `.طلبات رفض_مرتبط` | `.طلبات قبول_نظيف`',
        quoted: sock.privateOrigin ? null : msg,
    });

    return card;
}

async function handleRequestsCommand(sock, msg, args, chatId) {
    const sub = (args[0] || '').trim().toLowerCase();
    const sub2 = (args[1] || '').trim().toLowerCase();
    const guard = getJoinGuardForGroup(chatId);

    if (sub === 'كل') {
        return handleAllGroupRequests(sock, msg, chatId);
    }

    // تشغيل / إيقاف ميزة موافقة المشرفين في واتساب
    if (sub === 'تفعيل' || sub === 'قفل') {
        try {
            await sock.groupJoinApprovalMode(chatId, 'on');
            return sock.sendMessage(chatId, { text: '✅ تم تفعيل *موافقة المشرفين على الطلبات* في هذا القروب.' }, { quoted: msg });
        } catch (e) {
            return sock.sendMessage(chatId, { text: `❌ تعذر التفعيل (تأكد أن البوت مشرف):\n${e?.message}` }, { quoted: msg });
        }
    }

    if (sub === 'ايقاف' || sub === 'فتح') {
        try {
            await sock.groupJoinApprovalMode(chatId, 'off');
            return sock.sendMessage(chatId, { text: '⛔ تم إيقاف *موافقة المشرفين على الطلبات* في هذا القروب.' }, { quoted: msg });
        } catch (e) {
            return sock.sendMessage(chatId, { text: `❌ تعذر الإيقاف:\n${e?.message}` }, { quoted: msg });
        }
    }

    // أمر سهل: قبول تلقائي فقط لمن ليس رابط جهاز
    if (sub === 'بدون_جهاز' || sub === 'امنين' || sub === 'آمنين' || sub === 'قبول_نظيف_تلقائي' || sub === 'تلقائي') {
        const nextVal = isOnArg(sub2) ? true : (isOffArg(sub2) ? false : !guard.autoApproveNoDevice);
        setGroupJoinGuard(chatId, { enabled: true, autoApproveNoDevice: nextVal });
        return sock.sendMessage(chatId, {
            text: nextVal
                ? 'تم تفعيل القبول التلقائي للحسابات الآمنة (بدون جهاز مرتبط).'
                : 'تم إيقاف القبول التلقائي للحسابات الآمنة.',
        }, { quoted: msg });
    }

    // أمر سهل: رفض تلقائي لطلبات رابطي الأجهزة/البوتات (إعداد مستمر)
    if (sub === 'رفض_رابطين' || sub === 'رابطين' || sub === 'رفض_بوت') {
        const nextVal = isOnArg(sub2) ? true : (isOffArg(sub2) ? false : !guard.rejectLinkedRequests);
        setGroupJoinGuard(chatId, { enabled: true, rejectLinkedRequests: nextVal });
        return sock.sendMessage(chatId, {
            text: nextVal
                ? 'تم تفعيل رفض طلبات رابطي الأجهزة تلقائياً.'
                : 'تم إيقاف رفض طلبات رابطي الأجهزة.',
        }, { quoted: msg });
    }

    // إعدادات الطلبات السريعة بقائمة واضحة
    if (sub === 'اعدادات' || sub === 'حالة') {
        return sendInteractiveCard(sock, chatId, {
            title: 'إعدادات الطلبات.',
            body: [
                kvRow('قـبـول الآمـنـيـن', statusMark(guard.autoApproveNoDevice)),
                kvRow('رفـض الـرابـطـيـن', statusMark(guard.rejectLinkedRequests)),
            ].join('\n'),
            buttons: [
                selectMenuButton('تعديل', [{
                    title: 'الطلبات',
                    rows: [
                        { title: guard.autoApproveNoDevice ? 'إيقاف قبول الآمنين' : 'قبول الآمنين', id: '.طلبات امنين' },
                        { title: guard.rejectLinkedRequests ? 'إيقاف رفض الرابطين' : 'رفض الرابطين', id: '.طلبات رابطين' },
                        { title: 'فحص هنا', id: '.طلبات فحص' },
                        { title: 'كل القروبات', id: '.طلبات كل' },
                    ],
                }]),
                quickButton('فحص الآن', '.طلبات فحص'),
                quickButton('كل القروبات', '.طلبات كل'),
            ],
            fallbackHint: '`.طلبات امنين` | `.طلبات رابطين` | `.طلبات فحص`',
            quoted: msg,
        });
    }

    // رفض فوري لأصحاب رابطان أو أكثر (زر «رفض أصحاب الرابطين»).
    if (sub === 'رفض_مزدوج' || sub === 'رابطان' || sub === 'رفض_رابطين_الآن') {
        return rejectRequestsMatching(
            sock, msg, chatId, 'أصحاب رابطان أو أكثر',
            (b) => [...b.blocked, ...b.double]
        );
    }

    // رفض فوري لكل من لديه أي جهاز مرتبط (رابط واحد أو أكثر).
    if (sub === 'رفض_مرتبط' || sub === 'مرتبط' || sub === 'رفض_كل_المرتبطين') {
        return rejectRequestsMatching(
            sock, msg, chatId, 'كل المرتبطين',
            (b) => [...b.blocked, ...b.double, ...b.single]
        );
    }

    // قبول فوري للنظيف فقط (بلا أي رابط جهاز).
    if (sub === 'قبول_نظيف' || sub === 'نظيف' || sub === 'قبول_الامنين') {
        const result = await loadRequests(sock, msg, chatId);
        if (!result) return;
        const targets = result.buckets.none;
        if (!targets.length) {
            return sock.sendMessage(chatId, { text: 'لا توجد طلبات نظيفة (بلا روابط) لقبولها.' }, { quoted: msg });
        }
        await pacedCall(
            'joinRequest',
            () => sock.groupRequestParticipantsUpdate(chatId, targets.map((x) => x.jid), 'approve'),
            { minGapMs: 300 }
        );
        return sock.sendMessage(chatId, { text: `تم قبول ${targets.length} طلباً نظيفاً (بلا روابط).` }, { quoted: msg });
    }

    if (sub === 'فحص') {
        const result = await loadRequests(sock, msg, chatId);
        if (!result) return;
        const { parsed, buckets } = result;
        const linked = [...buckets.double, ...buckets.single];
        const toReject = [
            ...buckets.blocked,
            ...(guard.rejectLinkedRequests ? linked : []),
        ];
        if (toReject.length > 0) {
            await pacedCall(
                'joinRequest',
                () => sock.groupRequestParticipantsUpdate(chatId, toReject.map((b) => b.jid), 'reject'),
                { minGapMs: 300 }
            );
        }
        return sock.sendMessage(chatId, {
            text:
                `🛡️ *نتيجة فحص الطلبات المعلقة (${parsed.length}):*\n\n` +
                `✅ نظيف (بلا روابط): ${buckets.none.length}\n` +
                `💻 رابطان أو أكثر: ${buckets.double.length}${guard.rejectLinkedRequests ? ' (تم رفضهم)' : ' (معلق)'}\n` +
                `📱 رابط واحد: ${buckets.single.length}${guard.rejectLinkedRequests ? ' (تم رفضهم)' : ' (معلق)'}\n` +
                `❔ تعذر التحقق: ${buckets.unverified.length}\n` +
                `⛔ محظور/وهمي (تم رفضهم): ${buckets.blocked.length}`,
        }, { quoted: msg });
    }

    if (sub === 'قبول' || sub === 'قبول_الكل') {
        const result = await loadRequests(sock, msg, chatId);
        if (!result) return;
        const { buckets } = result;
        const linked = [...buckets.double, ...buckets.single];
        const toReject = [
            ...buckets.blocked,
            ...(guard.rejectLinkedRequests ? linked : []),
        ];
        const toApprove = (guard.autoApproveNoDevice || guard.rejectLinkedRequests)
            ? buckets.none
            : [...buckets.none, ...linked];

        if (toReject.length > 0) {
            await pacedCall(
                'joinRequest',
                () => sock.groupRequestParticipantsUpdate(chatId, toReject.map((b) => b.jid), 'reject'),
                { minGapMs: 300 }
            ).catch(() => {});
        }
        if (toApprove.length > 0) {
            await pacedCall(
                'joinRequest',
                () => sock.groupRequestParticipantsUpdate(chatId, toApprove.map((c) => c.jid), 'approve'),
                { minGapMs: 300 }
            );
        }
        return sock.sendMessage(chatId, {
            text:
                `✅ *تم تنفيذ القبول الذكي:*\n` +
                `• تم قبولهم: ${toApprove.length}\n` +
                `• تم رفضهم (محظورين/رابطين): ${toReject.length}` +
                (!guard.rejectLinkedRequests && guard.autoApproveNoDevice && linked.length
                    ? `\n• متروكون للمشرفين (رابطو أجهزة): ${linked.length}`
                    : ''),
        }, { quoted: msg });
    }

    if (sub === 'رفض_سؤال') {
        const result = await loadRequests(sock, msg, chatId);
        if (!result) return;
        return sendInteractiveCard(sock, chatId, {
            title: 'تأكيد رفض الكل.',
            body: `سيتم رفض جميع الطلبات المعلقة (${result.parsed.length}).`,
            buttons: [
                quickButton('تأكيد الرفض', '.طلبات رفض'),
                quickButton('إلغاء', '.طلبات'),
            ],
            quoted: msg,
        });
    }

    if (sub === 'رفض' || sub === 'رفض_الكل') {
        const result = await loadRequests(sock, msg, chatId);
        if (!result) return;
        await pacedCall(
            'joinRequest',
            () => sock.groupRequestParticipantsUpdate(chatId, result.parsed.map((p) => p.jid), 'reject'),
            { minGapMs: 300 }
        );
        return sock.sendMessage(chatId, { text: `تم رفض جميع الطلبات المعلقة (${result.parsed.length}).` }, { quoted: msg });
    }

    // الفحص الافتراضي: تصنيف واضح لمن لديه رابطان ومن لديه أقل، مع أزرار الإجراء.
    return sendRequestsScanCard(sock, msg, chatId);
}

async function handleBlacklistCommand(sock, msg, args, chatId, isUnban) {
    const sub = (args[0] || '').trim().toLowerCase();

    if (!isUnban && sub === 'قائمة') {
        const cfg = getProtectionConfig().joinGuard || {};
        const bl = cfg.blacklist || [];
        const bp = cfg.blockedPrefixes || [];
        return sock.sendMessage(chatId, {
            text:
                `🛡️ *القائمة السوداء — Atheer*\n\n` +
                `🚫 الأرقام المحظورة (${bl.length}):\n${bl.length ? bl.slice(0, 30).map((n) => `• ${n}`).join('\n') : '(فارغة)'}\n\n` +
                `🌍 مفاتيح الدول المحظورة (${bp.length}):\n${bp.length ? bp.map((p) => `+${p}`).join(' ، ') : '(لا يوجد)'}`,
        }, { quoted: msg });
    }

    if (!isUnban && sub === 'مفتاح') {
        const action = (args[1] || '').trim().toLowerCase();
        if (action === 'حذف' || action === 'ازالة') {
            const pref = (args[2] || '').replace(/\D/g, '');
            if (!pref) return sock.sendMessage(chatId, { text: 'مثال: `.حظر مفتاح حذف 92`' }, { quoted: msg });
            const ok = removeBlockedPrefix(pref);
            return sock.sendMessage(chatId, { text: ok ? `✅ تم إزالة المفتاح +${pref}.` : `⚠️ المفتاح +${pref} غير موجود.` }, { quoted: msg });
        }
        const pref = (args[1] || '').replace(/\D/g, '');
        if (!pref) return sock.sendMessage(chatId, { text: 'مثال: `.حظر مفتاح 92`' }, { quoted: msg });
        addBlockedPrefix(pref);
        return sock.sendMessage(chatId, { text: `✅ تم حظر المفتاح *+${pref}* تلقائياً.` }, { quoted: msg });
    }

    const target = resolveTargetFromMessage(msg, args);
    if (!target) {
        return sock.sendMessage(chatId, {
            text: isUnban
                ? 'استخدم: `.فك_حظر <رقم>` أو بالرد/المنشن على العضو.'
                : 'استخدم: `.حظر <رقم>` أو بالرد/المنشن على العضو.\nللقائمة: `.حظر قائمة` | مفتاح دولة: `.حظر مفتاح 92`',
        }, { quoted: msg });
    }

    const pure = normalizePureId(target);
    if (isUnban) {
        const ok = removeFromBlacklist(pure);
        return sock.sendMessage(chatId, {
            text: ok ? `✅ تم إزالة الرقم *${pure}* من القائمة السوداء.` : `⚠️ الرقم *${pure}* غير موجود في القائمة السوداء.`,
        }, { quoted: msg });
    }

    if (OWNER_NUMBER && pure === OWNER_NUMBER) {
        return sock.sendMessage(chatId, { text: '⛔ لا يمكن حظر الأونر.' }, { quoted: msg });
    }

    addToBlacklist(pure);
    let kickedNow = false;
    try {
        await pacedCall('groupKick', () => sock.groupParticipantsUpdate(chatId, [target], 'remove'), { minGapMs: 250 });
        kickedNow = true;
    } catch {}

    return sock.sendMessage(chatId, {
        text: `🚫 تم إضافة *${pure}* للقائمة السوداء الدائمة${kickedNow ? ' وطرده فوراً من القروب' : ''}.`,
    }, { quoted: msg });
}

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const rawText = extractMessageInput(msg);
    const firstWord = rawText.split(/\s+/)[0]?.replace(/^[^\u0600-\u06FFa-zA-Z0-9_]+/, '').toLowerCase() || '';

    if (firstWord === 'حظر') {
        return handleBlacklistCommand(sock, msg, args, chatId, false);
    }
    if (firstWord === 'فك_حظر' || firstWord === 'فك') {
        return handleBlacklistCommand(sock, msg, args, chatId, true);
    }
    return handleRequestsCommand(sock, msg, args, chatId);
}

export default { Atheer, execute };
