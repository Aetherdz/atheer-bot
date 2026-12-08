// ══════════════════════════════════════════════════════════════════════════════
//  join-guard.js — حارس الطلبات والدخول التلقائي (Atheer System)
//  - فحص تلقائي لطلبات الانضمام (group.join-request):
//      * رفض تلقائي للقائمة السوداء ومفاتيح الدول المحظورة.
//      * قبول تلقائي إذا لم يكن الشخص رابط جهاز (autoApproveNoDevice).
//      * رفض تلقائي لطلبات من لديهم جهاز مرتبط (rejectLinkedRequests).
//  - فحص فوري عند الدخول المباشر بدون موافقة طلبات + رسالة/أمر دخول تلقائي.
//  - أوامر سهلة: .طلبات | .حظر | .فك_حظر | .ترحيب | .دخول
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
    pacedCall,
    normalizePureId,
} from '../../engine/waCache.js';
import { sendInteractiveCard, quickButton, selectMenuButton, atheerCard, startAtheerLoader, progressBar, extractMessageInput, waitForUserReply } from '../../core/ui.js';

const OWNER_NUMBER = configImport?.owner
    ? String(configImport.owner).replace(/\D/g, '')
    : '';

const Atheer = {
    command:     ['طلبات', 'حظر', 'فك_حظر', 'فك', 'ترحيب', 'دخول'],
    description: 'إدارة وفحص طلبات الانضمام والقائمة السوداء ورسالة الدخول',
    elite:       'on',
    group:       true,
    prv:         false,
    lock:        'off',
};

// كاش قصير لفحص الأجهزة المرتبطة لكل رقم (20 ثانية) لتفادي الضغط
const deviceCheckCache = new Map(); // pureId -> { hasLinkedDevice, devices, verified, expiresAt }
const DEVICE_CHECK_TTL_MS = 20_000;

function extractParticipantInfo(entry) {
    if (!entry) return { jid: '', pn: '', pure: '' };
    if (typeof entry === 'string') {
        return { jid: entry, pn: entry.endsWith('@s.whatsapp.net') ? entry : '', pure: normalizePureId(entry) };
    }
    const jid = entry.jid || entry.id || entry.participant || entry.phoneNumber || entry.phone_number || '';
    const pn = entry.phoneNumber || entry.phone_number || entry.participantPn || (String(jid).endsWith('@s.whatsapp.net') ? jid : '');
    const pure = normalizePureId(pn || jid);
    return { jid: String(jid), pn: String(pn), pure };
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
                deviceCheckCache.set(pure, record);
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
        if (guard.autoApproveNoDevice || guard.rejectLinkedRequests) {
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
                            `💻 الأجهزة المرتبطة: ${devInfo.linkedDevices.join(', ')}\n` +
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
                        `💻 أجهزة مرتبطة: ${devInfo.linkedDevices.join(', ')}\n` +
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
        if (!guard.enabled && !guard.entryMessageEnabled) return;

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
        const welcomeTargets = [];

        for (const raw of participants) {
            const info = extractParticipantInfo(raw);
            if (!info.jid || (botPure && info.pure === botPure)) continue;

            if (guard.enabled) {
                const check = inspectCandidate([info.jid, info.pn]);
                if (check.blocked) {
                    toKick.push(info.jid);
                    kickLogs.push({ ...info, reason: check.reason });
                    continue;
                }
            }

            if (guard.entryMessageEnabled) {
                welcomeTargets.push(info);
            }
        }

        if (toKick.length > 0) {
            try {
                await pacedCall(
                    'groupKick',
                    () => sock.groupParticipantsUpdate(groupId, toKick, 'remove'),
                    { minGapMs: 300 }
                );
                const lines = kickLogs.map((k) => `• ${k.pure} — ${k.reason}`).join('\n');
                console.log(chalk.red(`[JOIN GUARD] طرد فوري عند الدخول المباشر (${toKick.length}) في ${groupName}`));
                await notifyMainGroup(
                    sock,
                    `🛡️ *حماية الدخول المباشر — طرد فوري*\n\n` +
                    `🏷️ القروب: ${groupName}\n` +
                    `👤 المطرودون:\n${lines}\n` +
                    `🕒 الوقت: ${new Date().toLocaleString('ar-DZ', { hour12: false })}`
                );
            } catch (err) {
                console.log(chalk.yellow(`[JOIN GUARD] تعذر الطرد عند الدخول: ${err?.message || err}`));
            }
        }

        if (welcomeTargets.length > 0 && guard.entryText) {
            const mentions = welcomeTargets
                .map((t) => (t.pn?.endsWith('@s.whatsapp.net') ? t.pn : (t.jid.endsWith('@s.whatsapp.net') ? t.jid : null)))
                .filter(Boolean);

            const userTags = welcomeTargets.map((t) => `@${t.pure}`).join(' ، ');
            const finalText = guard.entryText
                .replace(/\{user\}/gi, userTags)
                .replace(/\{group\}/gi, groupName)
                .replace(/\{count\}/gi, memberCount || '?');

            try {
                await pacedCall(
                    'entryMsg',
                    () => sock.sendMessage(groupId, { text: finalText, mentions }),
                    { minGapMs: 400 }
                );
            } catch (err) {
                console.log(chalk.yellow(`[JOIN GUARD] تعذر إرسال رسالة الدخول: ${err?.message || err}`));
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

async function handleRequestsCommand(sock, msg, args, chatId) {
    const sub = (args[0] || '').trim().toLowerCase();
    const sub2 = (args[1] || '').trim().toLowerCase();
    const guard = getJoinGuardForGroup(chatId);

    // تشغيل / إيقاف ميزة موافقة المشرفين في واتساب
    if (sub === 'كل') {
        return handleAllGroupRequests(sock, msg, chatId);
    }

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
    if (sub === 'بدون_جهاز' || sub === 'امنين' || sub === 'آمنين' || sub === 'قبول_نظيف' || sub === 'تلقائي') {
        const nextVal = isOnArg(sub2) ? true : (isOffArg(sub2) ? false : !guard.autoApproveNoDevice);
        setGroupJoinGuard(chatId, { enabled: true, autoApproveNoDevice: nextVal });
        return sock.sendMessage(chatId, {
            text: nextVal
                ? 'تم تفعيل القبول التلقائي للحسابات الآمنة (بدون جهاز مرتبط).'
                : 'تم إيقاف القبول التلقائي للحسابات الآمنة.',
        }, { quoted: msg });
    }

    // أمر سهل: رفض تلقائي لطلبات رابطي الأجهزة/البوتات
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
            body:
                `قبول الآمنين تلقائياً: ${guard.autoApproveNoDevice ? 'مفعّل' : 'متوقف'}\n` +
                `رفض رابطي الأجهزة: ${guard.rejectLinkedRequests ? 'مفعّل' : 'متوقف'}\n` +
                `رسالة الترحيب: ${guard.entryMessageEnabled ? 'مفعّلة' : 'متوقفة'}`,
            buttons: [
                selectMenuButton('تعديل الخيارات', [{
                    title: 'خيارات الطلبات',
                    rows: [
                        { title: guard.autoApproveNoDevice ? 'إيقاف قبول الآمنين' : 'تفعيل قبول الآمنين', description: 'قبول تلقائي لمن ليس لديه جهاز مرتبط', id: '.طلبات امنين' },
                        { title: guard.rejectLinkedRequests ? 'إيقاف رفض الرابطين' : 'تفعيل رفض الرابطين', description: 'رفض تلقائي لرابطي البوتات والأجهزة', id: '.طلبات رابطين' },
                        { title: 'فحص هذا القروب', description: 'رفض المحظورين والمشبوهين الآن', id: '.طلبات فحص' },
                        { title: 'فحص كل القروبات', description: 'عرض الطلبات المعلقة في كل قروباتك', id: '.طلبات كل' },
                    ],
                }]),
                quickButton('فحص الآن', '.طلبات فحص'),
                quickButton('كل القروبات', '.طلبات كل'),
            ],
            fallbackHint: '`.طلبات امنين` | `.طلبات رابطين` | `.طلبات فحص` | `.طلبات كل`',
            quoted: msg,
        });
    }

    // جلب قائمة الطلبات المعلقة
    let list;
    try {
        list = await pacedCall('joinRequestList', () => sock.groupRequestParticipantsList(chatId), { minGapMs: 300 });
    } catch (e) {
        return sock.sendMessage(chatId, { text: atheerCard('تعذر جلب الطلبات.', `تأكد أن البوت مشرف:\n${e?.message}`) }, { quoted: msg });
    }

    const items = Array.isArray(list) ? list : [];
    if (!items.length) {
        return sendInteractiveCard(sock, chatId, {
            title: 'طلبات الانضمام.',
            body:
                `لا توجد طلبات معلقة هنا.\n` +
                `قبول الآمنين: ${guard.autoApproveNoDevice ? 'مفعّل' : 'متوقف'} · رفض الرابطين: ${guard.rejectLinkedRequests ? 'مفعّل' : 'متوقف'}`,
            buttons: [
                quickButton('إعدادات الطلبات', '.طلبات اعدادات'),
                quickButton('كل القروبات', '.طلبات كل'),
            ],
            fallbackHint: '`.طلبات اعدادات` | `.طلبات كل`',
            quoted: msg,
        });
    }

    const parsed = items.map(extractParticipantInfo).filter((x) => x.jid);
    const devMap = await checkUsersLinkedDevices(sock, parsed.map((p) => p.pn || p.jid));

    const cleanNoDevice = [];
    const linkedUsers = [];
    const blocked = [];

    for (const info of parsed) {
        const check = inspectCandidate([info.jid, info.pn]);
        if (check.blocked) {
            blocked.push({ ...info, reason: check.reason });
            continue;
        }
        const dev = devMap.get(info.pure);
        if (dev?.verified && dev.hasLinkedDevice) {
            linkedUsers.push({ ...info, devices: dev.linkedDevices });
        } else {
            cleanNoDevice.push(info);
        }
    }

    if (sub === 'فحص') {
        const toReject = [
            ...blocked,
            ...(guard.rejectLinkedRequests ? linkedUsers : []),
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
                `✅ نظيف (بدون جهاز مرتبط): ${cleanNoDevice.length}\n` +
                `💻 لديه جهاز/بوت مرتبط: ${linkedUsers.length}${guard.rejectLinkedRequests ? ' (تم رفضهم)' : ' (معلق)'}\n` +
                `⛔ محظور/وهمي (تم رفضهم): ${blocked.length}`,
        }, { quoted: msg });
    }

    if (sub === 'قبول' || sub === 'قبول_الكل') {
        const toReject = [
            ...blocked,
            ...(guard.rejectLinkedRequests ? linkedUsers : []),
        ];
        const toApprove = (guard.autoApproveNoDevice || guard.rejectLinkedRequests)
            ? cleanNoDevice
            : [...cleanNoDevice, ...linkedUsers];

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
                (!guard.rejectLinkedRequests && guard.autoApproveNoDevice && linkedUsers.length
                    ? `\n• متروكون للمشرفين (رابطي أجهزة): ${linkedUsers.length}`
                    : ''),
        }, { quoted: msg });
    }

    if (sub === 'رفض_سؤال') {
        return sendInteractiveCard(sock, chatId, {
            title: 'تأكيد رفض الكل.',
            body: `سيتم رفض جميع الطلبات المعلقة (${parsed.length}).`,
            buttons: [
                quickButton('تأكيد الرفض', '.طلبات رفض'),
                quickButton('إلغاء', '.طلبات'),
            ],
            quoted: msg,
        });
    }

    if (sub === 'رفض' || sub === 'رفض_الكل') {
        await pacedCall(
            'joinRequest',
            () => sock.groupRequestParticipantsUpdate(chatId, parsed.map((p) => p.jid), 'reject'),
            { minGapMs: 300 }
        );
        return sock.sendMessage(chatId, { text: `تم رفض جميع الطلبات المعلقة (${parsed.length}).` }, { quoted: msg });
    }

    return sendInteractiveCard(sock, chatId, {
        title: `طلبات الانضمام (${parsed.length}).`,
        body: `آمنون: ${cleanNoDevice.length} · رابطو أجهزة: ${linkedUsers.length} · محظورون: ${blocked.length}`,
        buttons: [
            quickButton('قبول الآمنين', '.طلبات قبول'),
            selectMenuButton('إجراءات أخرى', [{
                title: 'إدارة الطلبات',
                rows: [
                    { title: 'فحص ورفض المشبوهين', description: 'رفض المحظورين والرابطين فقط', id: '.طلبات فحص' },
                    { title: 'رفض الكل (مع تأكيد)', description: 'رفض جميع الطلبات المعلقة', id: '.طلبات رفض_سؤال' },
                    { title: 'إعدادات الطلبات', description: 'تفعيل القبول/الرفض التلقائي', id: '.طلبات اعدادات' },
                    { title: 'فحص كل القروبات', description: 'عرض الطلبات في باقي القروبات', id: '.طلبات كل' },
                ],
            }]),
            quickButton('كل القروبات', '.طلبات كل'),
        ],
        fallbackHint: '`.طلبات قبول` | `.طلبات فحص` | `.طلبات رفض` | `.طلبات اعدادات`',
        quoted: msg,
    });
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

async function handleEntryMessageCommand(sock, msg, args, chatId) {
    const sub = (args[0] || '').trim().toLowerCase();
    const guard = getJoinGuardForGroup(chatId);

    if (!sub) {
        return sendInteractiveCard(sock, chatId, {
            title: 'رسالة الترحيب.',
            body:
                `الحالة: ${guard.entryMessageEnabled ? 'مفعّلة' : 'متوقفة'}\n` +
                `النص: ${guard.entryText}`,
            buttons: [
                quickButton(guard.entryMessageEnabled ? 'إيقاف الآن' : 'تشغيل الآن', guard.entryMessageEnabled ? '.ترحيب ايقاف' : '.ترحيب تشغيل'),
                quickButton('تغيير النص', '.ترحيب تعديل'),
            ],
            fallbackHint: '`.ترحيب <النص الجديد>` (يدعم `{user}` و `{group}`)',
            quoted: msg,
        });
    }

    if (sub === 'تعديل') {
        await sendInteractiveCard(sock, chatId, {
            title: 'تغيير رسالة الترحيب.',
            body: 'أرسل نص الترحيب الجديد الآن (يدعم `{user}` و `{group}`).',
            buttons: [quickButton('إلغاء', 'إلغاء')],
            quoted: msg,
        });
        waitForUserReply(sock, chatId, msg, async (replyMsg, replyText) => {
            setGroupJoinGuard(chatId, { entryMessageEnabled: true, entryText: replyText });
            await sock.sendMessage(chatId, { text: `تم حفظ وتفعيل الترحيب:\n\n${replyText}` }, { quoted: replyMsg });
        });
        return;
    }

    if (isOnArg(sub)) {
        setGroupJoinGuard(chatId, { entryMessageEnabled: true });
        return sock.sendMessage(chatId, { text: 'تم تفعيل رسالة الترحيب لهذا القروب.' }, { quoted: msg });
    }

    if (isOffArg(sub)) {
        setGroupJoinGuard(chatId, { entryMessageEnabled: false });
        return sock.sendMessage(chatId, { text: 'تم إيقاف رسالة الدخول التلقائية لهذا القروب.' }, { quoted: msg });
    }

    if (sub === 'عام') {
        const newText = args.slice(1).join(' ').trim();
        if (!newText) return sock.sendMessage(chatId, { text: 'مثال: `.ترحيب عام أهلاً {user}`' }, { quoted: msg });
        updateProtectionConfig((cfg) => {
            if (!cfg.joinGuard) cfg.joinGuard = {};
            if (!cfg.joinGuard.entryMessage) cfg.joinGuard.entryMessage = { enabled: true };
            cfg.joinGuard.entryMessage.text = newText;
        });
        return sock.sendMessage(chatId, { text: `تم تحديث الترحيب العام:\n\n${newText}` }, { quoted: msg });
    }

    const customText = args.join(' ').trim();
    setGroupJoinGuard(chatId, { entryMessageEnabled: true, entryText: customText });
    return sock.sendMessage(chatId, { text: `تم حفظ وتفعيل الترحيب:\n\n${customText}` }, { quoted: msg });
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
    if (firstWord === 'ترحيب' || firstWord === 'دخول') {
        return handleEntryMessageCommand(sock, msg, args, chatId);
    }
    return handleRequestsCommand(sock, msg, args, chatId);
}

export default { Atheer, execute };
