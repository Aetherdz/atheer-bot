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
    isRateLimitError,
    pacedCall,
    normalizePureId,
} from '../../engine/waCache.js';
import { sendInteractiveCard, sendMentionNote, quickButton, selectMenuButton, atheerCard, startAtheerLoader, progressBar, extractMessageInput, waitForUserReply, kvRow, statusMark, noteBlock, formatArabicDeviceCount, DECOR_RULE, decorRow } from '../../core/ui.js';
import { markNoticed } from '../../core/noticeMark.js';
import { notifyDeviceKicks } from '../../core/kickNotice.js';
import { getLinkedDevicesBatch, pureId, resolveIdentityAsync } from '../../core/identity.js';
import { formatMention, displayName, preferredJid } from '../../core/mentions.js';
import {
    resolvePnJidForLid,
    rememberLidPn,
    rememberFromParticipants,
    harvestGroups,
} from '../../core/lid-map.js';
import {
    getBotLinkGroupSettings,
    rememberMembers,
    setDeviceBaseline,
    activateGroup,
    isSkippedMember,
    getSafeGroupId,
    addSafeGroupMember,
    refreshSafeGroupMembers,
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

// كاش قصير لفحص الأجهزة المرتبطة لكل رقم (45 ثانية) لتفادي الضغط
const deviceCheckCache = new Map(); // pureId -> { hasLinkedDevice, devices, verified, expiresAt }
const DEVICE_CHECK_TTL_MS = 45_000;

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
    if (!entry) return { jid: '', pn: '', lid: '', pure: '', name: '', username: '' };
    if (typeof entry === 'string') {
        return {
            jid: entry,
            pn: entry.endsWith('@s.whatsapp.net') ? entry : '',
            lid: entry.endsWith('@lid') ? entry : '',
            pure: normalizePureId(entry),
            name: '',
            username: '',
        };
    }
    // طلب الانضمام لأصحاب اليوزر يصل كـ lid ومعه phone_number في نفس العقدة،
    // وهذا الرقم هو ما يجعل المنشن أخضر حقيقياً بدل معرّف lid الخام.
    const jid = entry.jid || entry.id || entry.participant || entry.phoneNumber || entry.phone_number || '';
    const pnRaw = entry.phoneNumber || entry.phone_number || entry.participantPn || entry.pn
        || (String(jid).endsWith('@s.whatsapp.net') ? jid : '');
    const pnDigits = /^\d{6,}$/.test(String(pnRaw).trim())
        ? String(pnRaw).trim()
        : normalizePureId(pnRaw);
    const pn = pnDigits ? `${pnDigits}@s.whatsapp.net` : '';
    const lidRaw = entry.lid || entry.lidJid || entry.participantLid
        || (String(jid).endsWith('@lid') ? jid : '');
    const pure = normalizePureId(pn || jid);
    const name = String(entry.notify || entry.name || entry.pushName || entry.display_name || '').trim();
    const username = String(entry.username || entry.participantUsername || entry.authorUsername || '')
        .replace(/^@+/, '')
        .trim();
    return {
        jid: String(jid),
        pn,
        lid: String(lidRaw || ''),
        pure,
        name,
        username,
        addressingMode: String(entry.addressingMode || '').toLowerCase(),
    };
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
export async function checkUsersLinkedDevices(sock, jids, options = {}) {
    const results = new Map();
    if (!sock || typeof sock.getUSyncDevices !== 'function') return results;

    // الزمن المسموح لقبول نتيجة سابقة: قصير للفحص الفوري، وأطول للمسح الدوري
    // حتى لا يُعاد استعلام نفس الأعضاء بلا فائدة في كل تمريرة.
    // force يتجاوز الكاش كلياً: إشارة جهاز جديد من مفتاح رسالة يجب أن تُفحص
    // الآن ولا تكتفي بنتيجة عمرها ثوانٍ.
    const force = options.force === true;
    const maxAgeMs = Number.isFinite(options.maxAgeMs) && options.maxAgeMs > 0
        ? options.maxAgeMs
        : DEVICE_CHECK_TTL_MS;

    const now = Date.now();
    const toFetch = [];

    for (const raw of jids || []) {
        const pure = normalizePureId(raw);
        if (!pure) continue;
        const cached = deviceCheckCache.get(pure);
        if (!force && cached && now - (cached.at || 0) < maxAgeMs) {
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
                    at: Date.now(),
                    hasLinkedDevice: linkedOnly.length > 0,
                    linkedDevices: linkedOnly,
                    devices,
                    verified: devices.length > 0,
                    expiresAt: exp,
                };
                // لا نُخزّن نتيجة فارغة: غالباً تعني فشل الطلب أو سباقاً،
                // وتخزينها يلوّث باقي الفحوص ويُظهر «تعذر التحقق» خطأً.
                if (devices.length > 0) {
                    setBoundedCache(deviceCheckCache, pure, record, DEVICE_CACHE_LIMIT);
                }
                results.set(pure, record);
            }
        } catch (err) {
            for (const q of chunk) {
                const pure = normalizePureId(q);
                results.set(pure, { hasLinkedDevice: false, linkedDevices: [], devices: [], verified: false });
            }
            // توقف عن بقية الدفعات عند ضغط واتساب: الاستمرار يضاعف الحظر.
            if (isRateLimitError(err)
                || /connection closed|stream errored|timed out|timeout|ECONNRESET|ETIMEDOUT/i
                    .test(String(err?.message || err))) {
                break;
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

/** سياق وجهة التنبيهات: قروب الإشعارات وصيغته (رقم أو lid) لبناء منشن صحيح. */
async function notifyMentionContext(sock) {
    const chatId = getNotifyGroup();
    // بلا قروب إشعارات: التنبيه يذهب للأونر في الخاص، ونمنشن فيه برقم الهاتف.
    if (!chatId || !String(chatId).endsWith('@g.us')) {
        return { chatId: chatId || '', addressingMode: '' };
    }
    let addressingMode = '';
    try {
        const meta = await getCachedGroupMetadata(sock, chatId);
        addressingMode = String(meta?.addressingMode || '').toLowerCase();
    } catch {}
    return { chatId, addressingMode };
}

async function joinRequestHandler(sock, event) {
    try {
        if (!event || typeof event !== 'object') return;
        const groupId = event.id;
        if (!groupId || !groupId.endsWith('@g.us')) return;

        const action = String(event.action || 'created').toLowerCase();
        if (action !== 'created') return;

        const guard = getJoinGuardForGroup(groupId);
        if (!guard.enabled) return;
        // تحديث أعضاء «قروب الأمان» (مُقيَّد بمهلة) ليعرف الفحص أن الطالب عضو فيه.
        await refreshSafeGroupMembers(sock).catch(() => {});

        const targetJid = event.participant || event.participantPn;
        if (!targetJid) return;

        const candidates = [event.participant, event.participantPn].filter(Boolean);
        let pure = normalizePureId(event.participantPn || event.participant);
        const check = inspectCandidate(candidates);

        let groupName = groupId;
        try {
            const meta = await getCachedGroupMetadata(sock, groupId);
            if (meta?.subject) groupName = meta.subject;
        } catch {}

        let mentionJid = event.participantPn?.endsWith('@s.whatsapp.net')
            ? event.participantPn
            : (targetJid.endsWith('@s.whatsapp.net') ? targetJid : null);
        // صاحب اليوزر يصل كـ lid بلا رقم: نحل رقمه حتى يكون التنبيه منشناً أخضر حقيقياً.
        if (!mentionJid) {
            const resolved = await resolvePnJidForLid(sock, event.participant || targetJid).catch(() => '');
            if (resolved) {
                mentionJid = resolved;
                pure = normalizePureId(resolved);
                if (!event.participantPn) event.participantPn = resolved;
            }
        }

        const notifyCtx = await notifyMentionContext(sock);
        const who = formatMention({
            jid: targetJid,
            lid: event.participant,
            pn: event.participantPn || mentionJid,
        }, notifyCtx);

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
                    `👤 العضو: ${who.label}\n` +
                    `📌 السبب: ${check.reason}\n` +
                    `🕒 الوقت: ${new Date().toLocaleString('ar-DZ', { hour12: false })}`,
                    who.mentions
                );
            } catch (err) {
                console.log(chalk.yellow(`[JOIN GUARD] تعذر رفض الطلب لـ ${pure}: ${err?.message || err}`));
            }
            return;
        }

        // 2. فحص ربط الأجهزة (إذا كان "قبول بدون جهاز" أو "رفض رابطين" مفعّلاً)
        //    المستثنى بـ«.سكيب» أو «قروب الأمان» لا يُرفض بسبب جهاز مرتبط.
        const inSafeGroup = groupId === getSafeGroupId();
        if ((guard.autoApproveNoDevice || guard.rejectLinkedRequests)
            && !isSkippedMember(groupId, [targetJid, ...candidates])) {
            const queryJid = event.participantPn || targetJid;
            const devMap = await checkUsersLinkedDevices(sock, [queryJid]);
            let devInfo = devMap.get(pure) || devMap.get(normalizePureId(queryJid));
            // إن فشل الفحص بالصيغة الأولى (lid غالباً) نعيده بالصيغة البديلة قبل الحكم.
            if (!devInfo?.verified) {
                const alt = [event.participantPn, targetJid, event.participant, mentionJid]
                    .filter(Boolean)
                    .find((jid) => normalizePureId(jid) !== normalizePureId(queryJid));
                if (alt) {
                    try {
                        const altMap = await checkUsersLinkedDevices(sock, [alt]);
                        devInfo = altMap.get(normalizePureId(alt)) || devInfo;
                        if (altMap.get(normalizePureId(alt))) pure = normalizePureId(alt);
                    } catch {}
                }
            }

            if (devInfo?.verified && devInfo.hasLinkedDevice) {
                if (!inSafeGroup) {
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
                                `👤 العضو: ${who.label}\n` +
                                `💻 الأجهزة المرتبطة: ${formatArabicDeviceCount(devInfo.linkedDevices.length)}\n` +
                                `🕒 الوقت: ${new Date().toLocaleString('ar-DZ', { hour12: false })}`,
                                who.mentions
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
                            `👤 العضو: ${who.label}\n` +
                            `💻 أجهزة مرتبطة: ${formatArabicDeviceCount(devInfo.linkedDevices.length)}\n` +
                            `📌 لم يتم قبوله تلقائياً، بانتظار قرار المشرفين.`,
                            who.mentions
                        );
                    }
                    return;
                }
                // «قروب الأمان»: لا رفض ولا تعليق بسبب الأجهزة؛ يُترك للقبول العام أو المشرف.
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

        // أبقِ ذاكرة أعضاء «قروب الأمان» محدثة (مُقيَّدة بمهلة)، واعرف هل هذا هو قروب الأمان.
        await refreshSafeGroupMembers(sock).catch(() => {});
        const safeGroupId = getSafeGroupId();
        const inSafeGroup = Boolean(safeGroupId) && groupId === safeGroupId;

        const participants = Array.isArray(event.participants) ? event.participants : [];
        if (!participants.length) return;

        const botPure = normalizePureId(sock.user?.id);
        let groupName = groupId;
        let memberCount = '';
        let joinApproval = false;
        try {
            const meta = await getCachedGroupMetadata(sock, groupId);
            if (meta?.subject) groupName = meta.subject;
            if (Array.isArray(meta?.participants)) memberCount = String(meta.participants.length);
            joinApproval = meta?.joinApprovalMode === 'on' || meta?.joinApprovalMode === true;
        } catch {}

        // قروب يطلب موافقة الانضمام + فحص الأجهزة في مسار الطلبات: العضو فُحص
        // قبل القبول، فإعادة فحصه عند الدخول طلب USync مكرّر بلا فائدة.
        // نتخطاه لتخفيف الضغط (الدخول المباشر في قروب بلا طلبات يبقى يُفحص دائماً).
        const requestDeviceCheck = guard.autoApproveNoDevice || guard.rejectLinkedRequests;
        const entryScanRedundant = joinApproval && requestDeviceCheck;

        const toKick = [];
        const kickLogs = [];

        for (const raw of participants) {
            const info = extractParticipantInfo(raw);
            if (!info.jid || (botPure && info.pure === botPure)) continue;
            if (OWNER_NUMBER && info.pure === OWNER_NUMBER) continue;

            // على حدث الدخول فقط: هؤلاء وافدون جدد بالفعل، لا فحص رجعي للقدامى.
            rememberMembers(groupId, [info.jid, info.pn].filter(Boolean));
            // الداخل إلى «قروب الأمان» يصبح معفى فوراً في كل القروبات.
            if (inSafeGroup) addSafeGroupMember([info.jid, info.pn, info.lid].filter(Boolean));

            if (guard.enabled) {
                const check = inspectCandidate([info.jid, info.pn]);
                if (check.blocked) {
                    toKick.push(info.jid);
                    kickLogs.push({ ...info, reason: check.reason });
                    continue;
                }
            }

            // حماية رابط البوت/الجهاز: طرد الوافد الجديد المرتبط بجهاز فوراً.
            // هذا الفحص دائم ولا يتأثر بـ«.تخطي» (التخطي للفحص التلقائي فقط).
            if (botLink.enabled && !entryScanRedundant) {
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
                // المستثنى بـ«.سكيب» أو الداخل إلى «قروب الأمان» لا يُطرد حتى لو كان جهازه مرتبطاً.
                const exemptFromKick = inSafeGroup
                    || isSkippedMember(groupId, [info.jid, info.pn].filter(Boolean));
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
                // التصنيف نفسه المستخدم في أمر .طلبات: يحل lid→رقم ويفحص الأجهزة
                // بالصيغتين، فلا يُرفض أحد خطأً ولا يبقى «تعذر التحقق» بلا داعٍ.
                const { parsed, buckets } = await classifyGroupRequests(sock, gid);
                pending += parsed.length;
                const linkedMatches = [...buckets.double, ...buckets.single];
                const toReject = guard.rejectLinkedRequests
                    ? [...buckets.blocked, ...linkedMatches].map((entry) => entry.jid)
                    : buckets.blocked.map((entry) => entry.jid);
                if (guard.rejectLinkedRequests) linked += linkedMatches.length;
                const uniqueRejects = [...new Set(toReject)];
                if (uniqueRejects.length) {
                    await pacedCall('joinRequest', () => sock.groupRequestParticipantsUpdate(gid, uniqueRejects, 'reject'), { minGapMs: 350 });
                    rejected += uniqueRejects.length;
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
 * منشن حقيقي للعضو حسب وجهة الإرسال:
 * - داخل قروب: النص @المعرّف بصيغة القروب + كل صيغ jid المتاحة (pn و lid).
 * - من الخاص: المنشن نفسه يعمل (العميل يطابق الرقم مع mentionedJid)،
 *   ونختار رقم الهاتف لأنه أوضح، فتُعرض بطاقة قابلة للضغط تفتح ملف الشخص.
 */
function mentionOf(info, { chatId = '', addressingMode = '' } = {}) {
    return formatMention(info, { chatId, addressingMode });
}

/** يحلّ هوية كل طالب (lid → رقم) قبل الفحص حتى يُمنشن برقمه الحقيقي. */
async function resolveRequestIdentities(sock, gid, parsed) {
    if (!parsed.length) return;
    let meta = null;
    try { meta = await getCachedGroupMetadata(sock, gid); } catch {}
    const now = Date.now();
    await Promise.all(parsed.map(async (info) => {
        if (info.pn) {
            info.mentionJid = preferredJid(info, info.addressingMode) || info.pn;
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
            // نلتقط أي اسم متاح (pushName/username) ليظهر مقروءاً في بطاقات الخاص.
            if (!info.name && id?.name) info.name = id.name;
            if (!info.username && id?.username) info.username = id.username;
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

function linkedCountOf(dev) {
    if (!dev || !dev.verified) return null;
    if (Array.isArray(dev.linkedDevices)) return dev.linkedDevices.length;
    return dev.hasLinkedDevice ? 1 : 0;
}

/** يدفع أزواج lid→pn المكتشفة إلى مكتبة الجلسة حتى تُستخدم تلقائياً في بقية البوت. */
function storeLidMappingsInSession(sock, parsed) {
    const pairs = [];
    for (const info of parsed || []) {
        const lid = String(info.lid || '').endsWith('@lid')
            ? String(info.lid)
            : (String(info.jid || '').endsWith('@lid') ? String(info.jid) : '');
        const pn = String(info.pn || '').endsWith('@s.whatsapp.net') ? String(info.pn) : '';
        if (!lid || !pn) continue;
        rememberLidPn(lid, pn);
        pairs.push({ lid, pn });
    }
    if (!pairs.length) return;
    try {
        sock?.signalRepository?.lidMapping?.storeLIDPNMappings?.(pairs)?.catch?.(() => {});
    } catch {}
}

/** يختار سجل الأجهزة المناسب لهوية ما من خريطة الفحص بأي صيغة مفتاح. */
function deviceRecordFor(info, devMap) {
    if (!devMap) return undefined;
    if (info?.pure && devMap.has(info.pure)) return devMap.get(info.pure);
    if (info?.queryPure && devMap.has(info.queryPure)) return devMap.get(info.queryPure);
    const pnPure = normalizePureId(info?.pn || info?.pnJid);
    if (pnPure && devMap.has(pnPure)) return devMap.get(pnPure);
    const lidPure = normalizePureId(info?.lid || info?.lidJid
        || (String(info?.jid || '').endsWith('@lid') ? info.jid : ''));
    if (lidPure && devMap.has(lidPure)) return devMap.get(lidPure);
    return undefined;
}

/** يجلب طلبات القروب ويصنّفها: رابطان أو أكثر / رابط واحد / بلا روابط / تعذر التحقق / محظور. */
async function classifyGroupRequests(sock, gid) {
    const list = await pacedCall('joinRequestList', () => sock.groupRequestParticipantsList(gid), { minGapMs: 300 });
    const parsed = (Array.isArray(list) ? list : []).map(extractParticipantInfo).filter((x) => x.jid);
    // نحتفظ بمفتاح الفحص الأصلي (lid أو رقم) لأن USync يُخزّن خريطة lid→pn بجانبه.
    for (const info of parsed) info.queryPure = info.pure;

    // صيغة القروب تحدد شكل المنشن الصحيح: @رقم في القروبات الرقمية و@lid في قروبات اليوزرات.
    let meta = null;
    try { meta = await getCachedGroupMetadata(sock, gid); } catch {}
    const addressingMode = String(meta?.addressingMode || '').toLowerCase();
    for (const info of parsed) info.addressingMode = addressingMode;

    // 1) خرائط lid→pn المرفقة بالطلبات نفسها: تُخزّن فوراً في السجل ومكتبة الجلسة.
    rememberFromParticipants(parsed.map((info) => ({
        id: info.jid,
        lid: info.lid,
        phoneNumber: info.pn,
    })));
    storeLidMappingsInSession(sock, parsed);

    // 2) من بقي بلا رقم: بيانات القروب الكاملة تحمل phone_number لأصحاب lid،
    //    ثم نحصد كل القروبات (محمي بمهلة) قبل أن نستسلم لعرض lid خام.
    if (parsed.some((info) => !info.pn)) {
        try {
            meta = await getCachedGroupMetadata(sock, gid, { forceRefresh: true }) || meta;
            rememberFromParticipants(meta?.participants);
        } catch {}
        await harvestGroups(sock).catch(() => 0);
        await Promise.all(parsed.filter((info) => !info.pn).map(async (info) => {
            const resolved = await resolvePnJidForLid(sock, info.lid || info.jid).catch(() => '');
            if (!resolved) return;
            info.pn = resolved;
            info.pure = normalizePureId(resolved);
            info.queryPure = info.pure;
            info.mentionJid = resolved;
        }));
    }

    // الفحص بالرقم أولاً لأنه أوضح دلالةً لدى واتساب من lid، ثم نجرب الأصل عند الفشل.
    const devMap = parsed.length
        ? await checkUsersLinkedDevices(sock, parsed.map((p) => p.pn || p.jid))
        : new Map();
    // بعد USync صارت خريطة lid→pn متاحة داخل المكتبة، فنحل الهوية الآن لمنشن فعلي.
    await resolveRequestIdentities(sock, gid, parsed);

    // بعض الطلبات تُفحص أولاً بـ lid فلا يعود لها جهاز معروف؛ بعد حلّ رقمها
    // نعيد فحصها بالرقم مرة واحدة حتى لا يظهر «تعذر التحقق» بلا سبب.
    const retryWithPn = parsed.filter((info) => {
        if (linkedCountOf(deviceRecordFor(info, devMap)) !== null) return false;
        const pnPure = normalizePureId(info.pn);
        return Boolean(pnPure && pnPure !== normalizePureId(info.queryPure));
    });
    if (retryWithPn.length && typeof sock?.getUSyncDevices === 'function') {
        try {
            const second = await checkUsersLinkedDevices(sock, retryWithPn.map((info) => info.pn));
            for (const [key, value] of second.entries()) devMap.set(key, value);
        } catch {}
    }

    const buckets = { double: [], single: [], none: [], unverified: [], blocked: [] };
    for (const info of parsed) {
        const check = inspectCandidate([info.jid, info.pn]);
        const dev = deviceRecordFor(info, devMap);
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
    let addressingMode = '';
    try {
        const meta = await getCachedGroupMetadata(sock, gid);
        if (meta?.subject) groupName = meta.subject;
        addressingMode = String(meta?.addressingMode || '').toLowerCase();
    } catch {}
    const list = parsed
        .filter((info) => !isSkippedMember(gid, [info.jid, info.pn, info.lid, info.mentionJid].filter(Boolean)))
        .map((info) => ({
            pure: info.pure,
            jid: info.jid,
            pn: info.pn || '',
            queryJid: info.pn || info.jid,
            candidates: [...new Set([info.jid, info.pn, info.lid, info.mentionJid].filter(Boolean))],
            name: String(info.name || '').trim(),
            linkedDevices: Array.isArray(info.devices) ? info.devices : [],
            count: Number.isFinite(info.count) ? info.count : null,
        }));
    return { groupName, list, addressingMode };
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

const CARD_MAX_LINES = 12;      // ما يتحمله نص البطاقة التفاعلية بأمان
const TEXT_CHUNK_LINES = 35;    // عدد الأسطر في كل رسالة تفصيلية
const TEXT_CHUNK_CHARS = 2600;  // حد الأحرف في الرسالة التفصيلية
const OUTCOME_PREVIEW_LINES = 8; // ما يُعرض داخل بطاقة النتيجة قبل التفصيل

/**
 * سطر واحد لطالب داخل البطاقة: اسم مقروء + عدد الأجهزة + السبب عند الحظر.
 * لا نكتب @ هنا: نص البطاقة التفاعلية لا يحوّل @الرقم إلى منشن، فيظهر رقماً
 * خاماً (وقد يظهر رقم الهاتف مع lid معاً). المنشن يُرسل في رسالة قصيرة منفصلة.
 */
function requestLine(info, index, { withDevices = false } = {}) {
    const label = displayName(info);
    const count = withDevices && Number.isFinite(info.count)
        ? ` — ${formatArabicDeviceCount(info.count)}`
        : '';
    const reason = info.reason ? ` — ${info.reason}` : '';
    return `${index + 1}. ${label}${count}${reason}`;
}

/** يبني قسماً كاملاً (كل الأسطر) بلا أي سقف عددي، ويحتفظ بهوية كل سطر للمنشن. */
function buildSection(title, list, options = {}) {
    const rows = (list || []).map((info, index) => ({
        line: requestLine(info, index, options),
        info,
    }));
    return { title, count: rows.length, rows };
}

/** نص البطاقة: أول `limit` سطراً من كل قسم (Infinity = الكل). */
function composeCardBody(sections, limit) {
    const body = sections.map((section) => {
        if (!section.count) return `${section.title}: لا أحد`;
        const shown = Number.isFinite(limit) ? section.rows.slice(0, limit) : section.rows;
        const rest = section.count - shown.length;
        return `${section.title} (${section.count}):\n${shown.map((r) => r.line).join('\n')}`
            + (rest > 0 ? `\n+${rest} آخرين في الرسائل التالية` : '');
    }).join('\n\n');
    return { body };
}

/**
 * يرسل بقية الأسطر التي لم تتسع لها البطاقة، مقسّمة على رسائل نصية آمنة.
 * بهذا لا يُخفى أي اسم مهما كثُر عدد الطلبات.
 */
async function sendSectionDetails(sock, chatId, sections, skipLines, quoted = null) {
    for (const section of sections) {
        const rows = section.rows.slice(skipLines);
        if (!rows.length) continue;
        let buffer = [];
        let chars = 0;
        const flush = async () => {
            if (!buffer.length) return;
            const text = atheerCard(`${section.title} — تكملة`, buffer.join('\n'));
            await sock.sendMessage(chatId, { text }, quoted ? { quoted } : {});
            buffer = [];
            chars = 0;
        };
        for (const row of rows) {
            if (buffer.length && (buffer.length >= TEXT_CHUNK_LINES || chars + row.line.length > TEXT_CHUNK_CHARS)) {
                await flush();
            }
            buffer.push(row.line);
            chars += row.line.length + 1;
        }
        await flush();
    }
}

/** بطاقة نتيجة (رفض/قبول) تعرض الأسماء كلها: مختصر ثم تفصيل بالبقية. */
async function sendOutcomeCard(sock, msg, chatId, {
    title, headline, entries, buttons, fallbackHint, note = '',
}) {
    const section = buildSection('*الأسماء*', entries, {
        withDevices: true,
        privateOrigin: Boolean(sock.privateOrigin),
    });
    const limit = section.count <= OUTCOME_PREVIEW_LINES ? Infinity : OUTCOME_PREVIEW_LINES;
    const composed = section.count ? composeCardBody([section], limit) : { body: '' };
    const names = section.count ? `\n\n${composed.body}` : '';
    const quoted = sock.privateOrigin ? null : msg;
    const card = await sendInteractiveCard(sock, chatId, {
        title,
        body: `${headline}${names}${note ? `\n\n${note}` : ''}`,
        buttons,
        fallbackHint,
        quoted,
    });
    if (section.count) {
        await sendSectionDetails(sock, chatId, [section], Number.isFinite(limit) ? limit : section.count, quoted);
        // البطاقة التفاعلية تعرض أسماء فقط؛ المنشن الحقيقي في رسالة نصية قصيرة.
        await sendMentionNote(sock, chatId, entries, {
            title: `منشنات ${title}`,
            addressingMode: entries[0]?.addressingMode || '',
            quoted,
        });
    }
    return card;
}

async function rejectRequestsMatching(sock, msg, chatId, title, pick) {
    const result = await loadRequests(sock, msg, chatId);
    if (!result) return;
    const seen = new Set();
    const targets = pick(result.buckets).filter((entry) => {
        const jid = String(entry?.jid || '');
        if (!jid || seen.has(jid)) return false;
        seen.add(jid);
        return true;
    });
    if (!targets.length) {
        // لا مرتبطين: لا نرسل أي أمر رفض، ونعلن الإلغاء صراحة بدل «تم الرفض 0».
        return sendInteractiveCard(sock, chatId, {
            title: 'أُلغيت العملية.',
            body: [
                `لا يوجد أي طلب مرتبط بجهاز أو بوت لـ «${title}» في هذا القروب.`,
                `الطلبات النظيفة: ${result.buckets.none.length}`,
                result.buckets.unverified.length
                    ? `تعذر التحقق من: ${result.buckets.unverified.length} — أعد الفحص بعد قليل.`
                    : '',
            ].filter(Boolean).join('\n'),
            buttons: [
                quickButton('إعادة الفحص', '.طلبات'),
                ...(result.buckets.none.length ? [quickButton('قبول النظيف', '.طلبات قبول_نظيف')] : []),
            ],
            quoted: sock.privateOrigin ? null : msg,
        });
    }
    await pacedCall(
        'joinRequest',
        () => sock.groupRequestParticipantsUpdate(chatId, targets.map((x) => x.jid), 'reject'),
        { minGapMs: 300 }
    );

    // الرفض يُظهر كل من رُفض بالاسم والمنشن، لا عدداً مجرداً.
    return sendOutcomeCard(sock, msg, chatId, {
        title: 'تم الرفض.',
        headline: `تم رفض ${targets.length} طلباً (${title}):`,
        entries: targets,
        buttons: [
            quickButton('إعادة الفحص', '.طلبات'),
            quickButton('المتبقي', `.طلبات ${chatId}`),
        ],
        fallbackHint: '`.طلبات` لإعادة عرض الطلبات المتبقية',
        note: 'كل من ظهر أعلاه مرفوض فعلياً؛ ومن تعذّر التحقق من رقمه يظهر برقمه المجهول.',
    });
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

    const linkedTotal = buckets.double.length + buckets.single.length + buckets.blocked.length;
    const privateOrigin = Boolean(sock.privateOrigin);

    // لا مرتبط ولا محظور ولا مجهول الحالة: لا شيء يستدعي الفحص أو الرفض. يُلغى العرض
    // ويُكتفى بملخص نظيف، بدل بطاقة طويلة كل أقسامها «لا أحد».
    if (!linkedTotal && !buckets.unverified.length) {
        return sendInteractiveCard(sock, chatId, {
            title: 'فحص الطلبات — لا مرتبطين.',
            body: [
                DECOR_RULE,
                decorRow('🏷️', 'الـقـروب', groupName),
                decorRow('👥', 'الـطـلـبـات', parsed.length),
                decorRow('✓', 'بلا أي جهاز مرتبط', buckets.none.length),
                DECOR_RULE,
                'لا يوجد أي طلب مرتبط بجهاز أو بوت، فأُلغيت عملية الرفض.',
            ].join('\n\n'),
            buttons: [
                ...(buckets.none.length ? [quickButton('قبول النظيف', '.طلبات قبول_نظيف')] : []),
                quickButton('إعادة الفحص', '.طلبات'),
                quickButton('كل القروبات', '.طلبات كل'),
            ],
            fallbackHint: '`.طلبات قبول_نظيف` | `.طلبات`',
            quoted: privateOrigin ? null : msg,
        });
    }

    const header = [
        decorRow('🏷️', 'الـقـروب', groupName),
        decorRow('👥', 'الـطـلـبـات', parsed.length),
        decorRow('⛔', 'الـمـرتـبـطـون', linkedTotal),
        decorRow('⚠️', 'رابطان أو أكثر', buckets.double.length),
        decorRow('🔗', 'رابط واحد', buckets.single.length),
        decorRow('🆓', 'بلا روابط', buckets.none.length),
        buckets.unverified.length ? decorRow('❓', 'تعذر التحقق', buckets.unverified.length) : null,
        buckets.blocked.length ? decorRow('⛔', 'محظورون', buckets.blocked.length) : null,
    ].filter(Boolean).join('\n');

    // كل الطلبات تُسرد بأسمائها: لا حذف ولا سقف. إن ضاقت البطاقة يُكمَل بتفصيل نصي.
    const sectionOptions = { withDevices: true, privateOrigin };
    const sections = [
        buildSection('*أصحاب رابطان أو أكثر*', buckets.double, sectionOptions),
        buildSection('*أصحاب رابط واحد*', buckets.single, sectionOptions),
        buildSection('*بلا روابط*', buckets.none, sectionOptions),
        buckets.unverified.length ? buildSection('*تعذر التحقق*', buckets.unverified, sectionOptions) : null,
        buckets.blocked.length ? buildSection('*محظورون*', buckets.blocked, sectionOptions) : null,
    ].filter(Boolean);
    const totalRows = sections.reduce((sum, section) => sum + section.count, 0);
    const limit = totalRows <= CARD_MAX_LINES ? Infinity : 3;
    const { body } = composeCardBody(sections, limit);
    const quoted = sock.privateOrigin ? null : msg;

    // الرد يبقى في الخاص دائماً: لا تُرسل أي بطاقة إلى القروب.
    const card = await sendInteractiveCard(sock, chatId, {
        title: `فحص الطلبات — ${groupName}`,
        body: [DECOR_RULE, header, DECOR_RULE, body].join('\n\n'),
        buttons: [
            quickButton('رفض المرتبطين', '.طلبات رفض_مرتبط'),
            quickButton('قبول النظيف', '.طلبات قبول_نظيف'),
            selectMenuButton('إجراءات أخرى', [{
                title: 'الطلبات',
                rows: [
                    { title: 'رفض الرابطين فقط', description: 'من لديه جهازان أو أكثر', id: '.طلبات رفض_مزدوج' },
                    { title: 'فحص وإجراء تلقائي', id: '.طلبات فحص' },
                    { title: 'قبول الكل', id: '.طلبات قبول' },
                    { title: 'رفض الكل', id: '.طلبات رفض_سؤال' },
                    { title: 'الإعدادات', id: '.طلبات اعدادات' },
                    { title: 'كل القروبات', id: '.طلبات كل' },
                ],
            }]),
        ],
        fallbackHint: '`.طلبات رفض_مرتبط` | `.طلبات رفض_مزدوج` | `.طلبات قبول_نظيف`',
        quoted,
    });

    await sendSectionDetails(sock, chatId, sections, Number.isFinite(limit) ? limit : totalRows, quoted);
    // بعد البطاقة والأسماء: رسالة منشن قصيرة واحدة تشمل كل الأقسام (بما فيها
    // أصحاب الرابطين والرابط الواحد وبلا روابط)، فيصل كل شخص كبطاقة قابلة للضغط.
    await sendMentionNote(sock, chatId, parsed, {
        title: 'منشنات الطلبات',
        addressingMode: parsed[0]?.addressingMode || '',
        quoted,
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
        return sendOutcomeCard(sock, msg, chatId, {
            title: 'تم القبول.',
            headline: `تم قبول ${targets.length} طلباً نظيفاً (بلا روابط):`,
            entries: targets,
            buttons: [quickButton('إعادة الفحص', '.طلبات')],
            fallbackHint: '`.طلبات` لعرض الطلبات المتبقية',
        });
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
        const summary =
            `نظيف (بلا روابط): ${buckets.none.length}\n` +
            `رابطان أو أكثر: ${buckets.double.length}\n` +
            `رابط واحد: ${buckets.single.length}\n` +
            `تعذر التحقق: ${buckets.unverified.length}\n` +
            `محظور/وهمي: ${buckets.blocked.length}`;
        const rejectTitle = `تم الرفض تلقائياً (${toReject.length})`
            + `${guard.rejectLinkedRequests ? '' : ' — المحظورون فقط'}:`;
        return sendOutcomeCard(sock, msg, chatId, {
            title: `نتيجة الفحص — ${parsed.length} طلباً`,
            headline: `${summary}\n\n` + (toReject.length ? rejectTitle : 'لم يُرفض أحد في هذه الجولة.'),
            entries: toReject,
            buttons: [
                quickButton('إعادة الفحص', '.طلبات'),
                quickButton('قبول النظيف', '.طلبات قبول_نظيف'),
            ],
            fallbackHint: '`.طلبات` | `.طلبات قبول_نظيف`',
        });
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
        const rejectedSection = buildSection('*المرفوضون*', toReject, {
            withDevices: true,
            privateOrigin: Boolean(sock.privateOrigin),
        });
        const approvedSection = buildSection('*المقبولون*', toApprove, {
            privateOrigin: Boolean(sock.privateOrigin),
        });
        const totalRows = toReject.length + toApprove.length;
        const limit = totalRows <= CARD_MAX_LINES ? Infinity : 3;
        const composed = composeCardBody([rejectedSection, approvedSection], limit);
        const card = await sendInteractiveCard(sock, chatId, {
            title: 'تم تنفيذ القبول الذكي.',
            body:
                `تم قبولهم: ${toApprove.length}\n` +
                `تم رفضهم (محظورين/رابطين): ${toReject.length}` +
                (!guard.rejectLinkedRequests && guard.autoApproveNoDevice && linked.length
                    ? `\nمتروكون للمشرفين (رابطو أجهزة): ${linked.length}`
                    : '') +
                `\n\n${composed.body}`,
            buttons: [quickButton('إعادة الفحص', '.طلبات')],
            fallbackHint: '`.طلبات` لعرض ما تبقى',
            quoted: sock.privateOrigin ? null : msg,
        });
        await sendSectionDetails(
            sock, chatId, [rejectedSection, approvedSection],
            Number.isFinite(limit) ? limit : totalRows,
            sock.privateOrigin ? null : msg
        );
        // القائمتان معاً (المرفوضون والمقبولون) في رسالة منشن قصيرة واحدة.
        await sendMentionNote(sock, chatId, [...toReject, ...toApprove], {
            title: 'منشنات القبول الذكي',
            addressingMode: [...toReject, ...toApprove][0]?.addressingMode || '',
            quoted: sock.privateOrigin ? null : msg,
        });
        return card;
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
            quoted: sock.privateOrigin ? null : msg,
        });
    }

    if (sub === 'رفض' || sub === 'رفض_الكل') {
        const result = await loadRequests(sock, msg, chatId);
        if (!result) return;
        if (!result.parsed.length) {
            return sendInteractiveCard(sock, chatId, {
                title: 'رفض الكل.',
                body: 'لا توجد طلبات معلقة لرفضها.',
                buttons: [quickButton('رجوع', '.طلبات')],
                quoted: sock.privateOrigin ? null : msg,
            });
        }
        await pacedCall(
            'joinRequest',
            () => sock.groupRequestParticipantsUpdate(chatId, result.parsed.map((p) => p.jid), 'reject'),
            { minGapMs: 300 }
        );
        return sendOutcomeCard(sock, msg, chatId, {
            title: 'تم رفض الكل.',
            headline: `تم رفض جميع الطلبات المعلقة (${result.parsed.length}):`,
            entries: result.parsed,
            buttons: [quickButton('إعادة الفحص', '.طلبات')],
            fallbackHint: '`.طلبات` لعرض ما تبقى',
        });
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
