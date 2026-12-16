// ══════════════════════════════════════════════════════════════════════════════
//  anti-bot-link.js — كاشف وطارد رابطي البوتات/الأجهزة بعد الدخول (Atheer System)
//  - يطرد تلقائياً أي عضو غير مشرف يربط بوت أو جهاز إضافي بعد دخوله القروب.
//  - يستثني الأونر والبوت وجميع مشرفي القروب دائماً (Fail-Safe).
//  - المقصود بالفحص: عدد الأجهزة المرتبطة فعلياً لكل عضو عبر USync، بلا أي
//    تخمين من صيغة معرّف الرسالة (معرّفات واتساب العادية تبدأ بـ 3EB0 أيضاً،
//    فاعتبارها بصمة بوت يطرد الأبرياء).
//  - الكشف بلا أي مسح دوري ولا استعلام جماعي:
//      1) جهاز الإرسال ظاهر في مفتاح كل رسالة؛ إن كان جهازاً مرتبطاً غير
//         معروف ⇒ فحص USync واحد لذلك العضو فقط ثم طرد في نفس الثانية.
//      2) العضو الجديد يُفحص مرة واحدة عند دخوله (join-guard).
//      3) `.طرد_بوت فحص` فحص يدوي عند الطلب.
//      4) `.تخطي` يستثني قروبات كاملة من الفحص نهائياً (لا دوري ولا دخول ولا يدوي).
//    خط الأساس محفوظ على القرص ويصمد بعد إعادة التشغيل.
//  - أوامر سهلة: .طرد_بوت | .مضاد_البوت | .رابط_جهاز
// ══════════════════════════════════════════════════════════════════════════════

import chalk from 'chalk';
import { jidDecode } from '@whiskeysockets/baileys';
import configImport from '../../core/config.js';
import {
    getProtectionConfig,
    updateProtectionConfig,
    getNotifyGroup,
    getNotifyTarget,
    isAntiBotLinkEnabledForGroup,
    isGroupScanSkipped,
    setGroupAntiBotLink,
} from '../../core/protectionConfig.js';
import { notifyDeviceKicks } from '../../core/kickNotice.js';
import {
    getCachedGroupMetadata,
    isGroupAdminFast,
    pacedCall,
    normalizePureId,
} from '../../engine/waCache.js';
import { checkUsersLinkedDevices } from './join-guard.js';
import { markNoticed } from '../../core/noticeMark.js';
import {
    getBotLinkGroupSettings,
    setBotLinkGroupSetting,
    rememberMembers,
    peekDeviceChange,
    getDeviceBaseline,
    setDeviceBaseline,
    activateGroup,
    deactivateGroup,
    isSkippedMember,
    refreshSafeGroupMembers,
} from '../../core/botLinkProtection.js';
import { startAtheerLoader, progressBar, sendInteractiveCard, quickButton, kvRow, statusMark, formatArabicDeviceCount } from '../../core/ui.js';

const OWNER_NUMBER = configImport?.owner
    ? String(configImport.owner).replace(/\D/g, '')
    : '';

const Atheer = {
    command:     ['طرد_بوت', 'بوتات', 'مضاد_البوت', 'رابط_جهاز'],
    description: 'يطرد تلقائياً أي عضو غير مشرف يربط بوت أو جهاز بعد دخوله القروب',
    elite:       'on',
    group:       true,
    prv:         false,
    lock:        'off',
};

const USER_CHECK_COOLDOWN_MS = 60_000;
const KICK_COOLDOWN_MS = 20_000;
const BATCH_FLUSH_MS = 3_000;

const lastUserChecked = new Map(); // chatId:pureId -> ts
const recentlyKicked = new Map();  // chatId:pureId -> ts
const pendingBatches = new Map();  // chatId -> { users: Map<pure, { jid, candidates }>, timer }
// حدود صارمة تمنع تضخم السجلات مع مرور الوقت.
const CHECK_LOG_LIMIT = 5000;
const KICK_LOG_LIMIT = 2000;
const LOG_TTL_MS = 10 * 60_000;
let lastSock = null;

/** تسجيل مُقيّد الحجم: ينظّف القديم ثم يُسقط الأقدم عند بلوغ الحد. */
function logBounded(map, key, value, limit) {
    map.delete(key);
    map.set(key, value);
    if (map.size <= limit) return;
    const cutoff = Date.now() - LOG_TTL_MS;
    for (const [k, ts] of map) {
        if (ts < cutoff) map.delete(k);
    }
    while (map.size > limit) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
    }
}

/** رقم الجهاز من مفتاح الرسالة: 213...:7@s.whatsapp.net → 7 (0 للهاتف الرئيسي). */
function deviceIdOf(jid) {
    const left = String(jid || '').split('@')[0];
    const device = Number(left.split(':')[1]);
    return Number.isInteger(device) && device > 0 ? device : 0;
}

function isOwnerCandidate(candidates) {
    if (!OWNER_NUMBER) return false;
    return candidates.some((c) => normalizePureId(c) === OWNER_NUMBER);
}

function isBotSelf(sock, candidates) {
    const botPure = normalizePureId(sock?.user?.id);
    if (!botPure) return false;
    return candidates.some((c) => normalizePureId(c) === botPure);
}

// نوسم هوية المطرود قبل الطرد حتى يتجاهل «مراقب المشرفين» تنبيه الإخراج المكرر.
function markViolatorNoticed(chatId, violator) {
    const keys = new Set();
    const add = (jid) => {
        if (!jid) return;
        const raw = String(jid);
        const pure = normalizePureId(jid);
        if (!pure) return;
        keys.add(pure);
        if (raw.endsWith('@lid')) keys.add(`l${pure}`);
    };
    for (const candidate of violator.candidates || []) add(candidate);
    add(violator.jid);
    if (violator.pure) keys.add(violator.pure);
    if (keys.size) markNoticed(chatId, [...keys]);
}

async function notifyKick(sock, groupId, targets) {
    // قالب «راقب» نفسه: منشن العضو + عدد الأجهزة + الحالة + رابط القروب.
    try {
        await notifyDeviceKicks(sock, groupId, targets, {
            title: 'رقيب الأجهزة.',
            defaultStatus: 'طُرد لربط جهاز مرتبط',
        });
    } catch {}
}

async function kickLinkedViolators(sock, chatId, violators) {
    if (!violators.length) return [];

    const now = Date.now();
    const safeToKick = [];
    for (const v of violators) {
        // استثناء «.سكيب»: عضو مستثنى لا يُطرد بأي مسار حتى لو ربط جهازاً.
        if (isSkippedMember(chatId, [...(v.candidates || []), v.pure, v.jid])) continue;

        const key = `${chatId}:${v.pure}`;
        const prev = recentlyKicked.get(key);
        if (prev && now - prev < KICK_COOLDOWN_MS) continue;

        if (isBotSelf(sock, v.candidates) || isOwnerCandidate(v.candidates)) continue;

        const { isAdmin, verified } = await isGroupAdminFast(sock, chatId, v.candidates);
        // Fail-safe: لا نطرد أبداً مشرفاً أو عضواً تعذر التحقق من رتبته.
        if (isAdmin || !verified) continue;

        logBounded(recentlyKicked, key, now, KICK_LOG_LIMIT);
        safeToKick.push(v);
    }

    if (!safeToKick.length) return [];

    // وسم الهوية قبل الطرد حتى لا يكرّر مراقب المشرفين تنبيه الإخراج.
    for (const violator of safeToKick) markViolatorNoticed(chatId, violator);

    try {
        await pacedCall(
            'groupKick',
            () => sock.groupParticipantsUpdate(chatId, safeToKick.map((v) => v.jid), 'remove'),
            { minGapMs: 350 }
        );
        console.log(chalk.red(`[ANTI-BOT] طرد ${safeToKick.length} رابط بوت/جهاز من ${chatId}`));
        await notifyKick(sock, chatId, safeToKick);
        return safeToKick;
    } catch (err) {
        console.log(chalk.yellow(`[ANTI-BOT] تعذر الطرد في ${chatId}: ${err?.message || err}`));
        return [];
    }
}

async function flushGroupChecks(sock, chatId, { force = false } = {}) {
    const batch = pendingBatches.get(chatId);
    if (!batch) return;
    pendingBatches.delete(chatId);
    if (batch.timer) clearTimeout(batch.timer);

    const entries = [...batch.users.values()];
    if (!entries.length) return;
    if (!isAntiBotLinkEnabledForGroup(chatId)) return;

    const settings = getBotLinkGroupSettings(chatId);
    if (!settings.kickOnNewDevice) return;

    const devMap = await checkUsersLinkedDevices(sock, entries.map((e) => e.jid), { force });
    rememberMembers(chatId, entries.flatMap((e) => [e.jid, ...(e.candidates || [])]));
    const violators = [];
    for (const entry of entries) {
        const info = devMap.get(entry.pure);
        if (!info?.verified) continue;
        const devices = info.hasLinkedDevice ? info.linkedDevices : [];
        // قراءة فقط: خط الأساس لا يُحدَّث إلا بعد نجاح الطرد.
        const change = peekDeviceChange(chatId, entry.pure, devices);
        if (change.status === 'baseline') {
            setDeviceBaseline(chatId, entry.pure, info.devices);
            continue;
        }
        if (change.status === 'new_device') {
            violators.push({
                ...entry,
                devices: info.devices,
                linkedDevices: change.added,
                reason: 'ربط جهازاً جديداً',
            });
        }
    }
    if (violators.length > 0) {
        const kicked = await kickLinkedViolators(sock, chatId, violators);
        // خط الأساس يُثبَّت للمطرودين فقط؛ من فشل طرده يبقى «جديداً» ويُعاد فحصه.
        for (const victim of kicked) setDeviceBaseline(chatId, victim.pure, victim.devices || []);
    }
}

function queueUserCheck(sock, chatId, pure, jid, candidates, { immediate = false } = {}) {
    const now = Date.now();
    const key = `${chatId}:${pure}`;
    const last = lastUserChecked.get(key);
    if (last && now - last < USER_CHECK_COOLDOWN_MS && !immediate) return;
    logBounded(lastUserChecked, key, now, CHECK_LOG_LIMIT);

    let batch = pendingBatches.get(chatId);
    if (!batch) {
        batch = { users: new Map(), timer: null };
        pendingBatches.set(chatId, batch);
    }
    batch.users.set(pure, { pure, jid, candidates });

    // إشارة جهاز جديد من مفتاح الرسالة: افحص فوراً وبلا كاش بدل انتظار
    // الدفعة (3 ثوان) أو الاكتفاء بنتيجة فحص قديمة.
    if (immediate) {
        if (batch.timer) {
            clearTimeout(batch.timer);
            batch.timer = null;
        }
        return flushGroupChecks(sock, chatId, { force: true });
    }

    if (!batch.timer) {
        batch.timer = setTimeout(() => {
            flushGroupChecks(sock, chatId).catch(() => {});
        }, BATCH_FLUSH_MS);
        batch.timer.unref?.();
    }
}

/* ========================================================================== */
/*          الطبقة 1: الفحص الفوري أثناء نشاط الرسائل (بدون Rate Limit)        */
/* ========================================================================== */

async function messageHandler(sock, msg) {
    if (sock) lastSock = sock;
    const chatId = msg.key?.remoteJid;
    if (!chatId || !chatId.endsWith('@g.us')) return;
    if (msg.key?.fromMe === true) return;
    if (!isAntiBotLinkEnabledForGroup(chatId)) return;
    // قروب متخطى: لا فحص ولا طرد تلقائي إطلاقاً حتى يُلغى التخطي.
    if (isGroupScanSkipped(chatId)) return;

    activateGroup(chatId, sock);

    const participant = msg.key.participant || msg.key.participantAlt;
    if (!participant) return;

    const candidates = [msg.key.participant, msg.key.participantAlt].filter(Boolean);
    const pure = normalizePureId(msg.key.participantAlt || participant);
    if (!pure || isOwnerCandidate(candidates) || isBotSelf(sock, candidates)) return;

    // جهاز الإرسال ظاهر في مفتاح الرسالة: إن كان جهازاً مرتبطاً (غير الهاتف
    // الأساسي 0) ولم يكن في خط الأساس ⇒ إشارة قوية. حتى لو لم نكن نعرف خط
    // الأساس بعد، نفحص العضو فوراً (طلب واحد) لنسجّل أجهزته الحقيقية كلها.
    const senderDevice = [msg.key.participant, msg.key.participantAlt]
        .map(deviceIdOf)
        .find((device) => device > 0) || 0;
    const baseline = getDeviceBaseline(chatId, pure);
    const newDeviceSignal = senderDevice > 0
        && (!Array.isArray(baseline) || !baseline.includes(senderDevice));

    // 2) فحص مجمّع عبر USync للعضو النشط (بحد مرة كل 60 ثانية لكل عضو)
    const queryJid = msg.key.participantAlt?.endsWith('@s.whatsapp.net')
        ? msg.key.participantAlt
        : participant;
    await queueUserCheck(sock, chatId, pure, queryJid, candidates, { immediate: newDeviceSignal });
}

/* ========================================================================== */
/*          الطبقة 2: الفحص عند الطلب وبعد الدخول (لا مسح دوري)             */
/* ========================================================================== */

async function scanGroupForLinkedBots(sock, chatId, mode = 'auto') {
    // الفحص اليدوي دائم ولا يتأثر بـ«.تخطي»؛ التخطي يخص الفحص التلقائي فقط.
    // تحديث أعضاء «قروب الأمان» (مُقيَّد بمهلة) ليُعفوا من الطرد أيضاً.
    await refreshSafeGroupMembers(sock).catch(() => {});
    const meta = await getCachedGroupMetadata(sock, chatId);
    const participants = Array.isArray(meta?.participants) ? meta.participants : [];
    const botPure = normalizePureId(sock?.user?.id);

    const nonAdmins = [];
    for (const p of participants) {
        if (!p) continue;
        if (p.admin === 'admin' || p.admin === 'superadmin' || Boolean(p.admin)) continue;
        const jid = p.phoneNumber || (String(p.id || '').endsWith('@s.whatsapp.net') ? p.id : p.id);
        if (!jid) continue;
        const candidates = [p.id, p.lid, p.jid, p.phoneNumber].filter(Boolean);
        const pure = normalizePureId(p.phoneNumber || p.id);
        if (!pure || (botPure && pure === botPure) || isOwnerCandidate(candidates)) continue;
        // المستثنى بـ«.سكيب» لا يُفحص ولا يظهر في نتائج الطرد.
        if (isSkippedMember(chatId, [...candidates, pure])) continue;
        nonAdmins.push({ pure, jid: p.id || jid, queryJid: p.phoneNumber || jid, candidates });
    }

    if (!nonAdmins.length) {
        return { scanned: 0, found: [], kicked: [], fresh: [] };
    }

    const settings = getBotLinkGroupSettings(chatId);
    const devMap = await checkUsersLinkedDevices(sock, nonAdmins.map((u) => u.queryJid));
    rememberMembers(chatId, nonAdmins.flatMap((u) => [u.jid, u.queryJid, ...(u.candidates || [])]));

    const found = [];
    const fresh = [];
    for (const u of nonAdmins) {
        const info = devMap.get(u.pure);
        if (!info?.verified) continue;
        const devices = info.hasLinkedDevice ? info.linkedDevices : [];
        // قراءة فقط قبل الطرد: لا يُبتلع الجهاز الجديد إن فشل الطرد.
        const change = peekDeviceChange(chatId, u.pure, devices);
        if (change.status === 'baseline') {
            setDeviceBaseline(chatId, u.pure, info.devices);
        }
        if (!info.hasLinkedDevice) continue;
        found.push({
            ...u,
            linkedDevices: info.linkedDevices,
            devices: info.devices,
            reason: 'جهاز مرتبط',
        });
        if (change.status === 'new_device') {
            fresh.push({
                ...u,
                linkedDevices: change.added,
                devices: info.devices,
                reason: 'ربط جهازاً جديداً',
            });
        }
    }

    let kicked = [];
    if (mode === 'force' && found.length > 0) {
        kicked = await kickLinkedViolators(sock, chatId, found);
    } else if (mode === 'auto' && settings.kickOnNewDevice && fresh.length > 0) {
        kicked = await kickLinkedViolators(sock, chatId, fresh);
    } else if (mode === 'report') {
        // فحص تقريري (تفعيل/طلب يدوي بلا طرد): نثبّت خط الأساس الحالي للجميع.
        for (const u of nonAdmins) {
            const info = devMap.get(u.pure);
            if (info?.verified) setDeviceBaseline(chatId, u.pure, info.devices);
        }
    }
    // التثبيت بعد النجاح فقط: من فشل طرده يبقى جهازه «جديداً» فتُعاد المحاولة.
    for (const victim of kicked) setDeviceBaseline(chatId, victim.pure, victim.devices || []);

    return { scanned: nonAdmins.length, found, kicked, fresh };
}

// تسجيل آمن ضد التكرار في global.messageEvHandlers
if (!global.messageEvHandlers) global.messageEvHandlers = [];
messageHandler.__pluginTag = 'anti-bot-link';
global.messageEvHandlers = global.messageEvHandlers.filter((h) => h.__pluginTag !== 'anti-bot-link');
global.messageEvHandlers.push(messageHandler);

/* ========================================================================== */
/*                           أوامر .طرد_بوت السهلة                            */
/* ========================================================================== */

const isOnArg = (s) => ['تشغيل', 'تفعيل', 'on', '1'].includes(s);
const isOffArg = (s) => ['ايقاف', 'اطفاء', 'off', '0'].includes(s);

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const sub = (args[0] || '').trim().toLowerCase();
    const sub2 = (args[1] || '').trim().toLowerCase();
    const enabledHere = isAntiBotLinkEnabledForGroup(chatId);
    const cfg = getProtectionConfig().antiBotLink || {};
    const groupSettings = getBotLinkGroupSettings(chatId);

    if (!sub) {
        return sendInteractiveCard(sock, chatId, {
            title: 'طرد رابطي البوتات.',
            body:
                `${kvRow('الحالة هنا', statusMark(enabledHere))}\n` +
                `${kvRow('طرد الداخل الجديد', statusMark(groupSettings.kickOnApproval))}\n` +
                `${kvRow('طرد الجهاز الجديد', statusMark(groupSettings.kickOnNewDevice))}\n` +
                `${kvRow('الإشعارات', getNotifyTarget() || getNotifyGroup() || 'الأونر تلقائياً')}`,
            buttons: [
                quickButton(enabledHere ? 'إيقاف الآن' : 'تشغيل الآن', enabledHere ? '.بوتات ايقاف' : '.بوتات تشغيل'),
                quickButton(groupSettings.kickOnApproval ? 'الداخل: إيقاف' : 'الداخل: تشغيل', '.بوتات دخول'),
                quickButton(groupSettings.kickOnNewDevice ? 'الجهاز: إيقاف' : 'الجهاز: تشغيل', '.بوتات جهاز'),
                quickButton('الإشعارات', '.اشعارات'),
                quickButton('فحص القروب', '.بوتات فحص'),
                quickButton('إعدادات القروب', '.ضبط'),
            ],
            fallbackHint: '`.بوتات فحص` | `.بوتات فحص طرد` | `.بوتات كل` | `.ضبط`',
            quoted: msg,
        });
    }

    if (isOnArg(sub)) {
        setGroupAntiBotLink(chatId, true);
        activateGroup(chatId, sock);
        // خط أساس فوري: الموجودون الآن (وأجهزتهم الحالية) لا يُطردون، والجديد بعده فقط.
        scanGroupForLinkedBots(sock, chatId, 'report').catch(() => {});
        return sock.sendMessage(chatId, {
            text: '✅ تم تفعيل *طرد رابطي البوتات/الأجهزة* في هذا القروب.\nالموجودون الآن مستثنون، ويُطرد فقط الداخل الجديد بجهاز مرتبط أو من يربط جهازاً جديداً.',
        }, { quoted: msg });
    }

    if (sub === 'دخول') {
        const val = !getBotLinkGroupSettings(chatId).kickOnApproval;
        setBotLinkGroupSetting(chatId, 'kickOnApproval', val);
        return sock.sendMessage(chatId, {
            text: val
                ? '✅ سيُطرد أي عضو جديد يدخل بجهاز/بوت مرتبط.'
                : '⛔ لن يُطرد الداخل الجديد بجهاز مرتبط.',
        }, { quoted: msg });
    }

    if (sub === 'جهاز') {
        const val = !getBotLinkGroupSettings(chatId).kickOnNewDevice;
        setBotLinkGroupSetting(chatId, 'kickOnNewDevice', val);
        return sock.sendMessage(chatId, {
            text: val
                ? '✅ سيُطرد من يربط جهازاً جديداً بعد التفعيل.'
                : '⛔ لن يُطرد من يربط جهازاً جديداً.',
        }, { quoted: msg });
    }

    if (isOffArg(sub)) {
        setGroupAntiBotLink(chatId, false);
        deactivateGroup(chatId);
        return sock.sendMessage(chatId, { text: '⛔ تم إيقاف *طرد رابطي البوتات/الأجهزة* في هذا القروب.' }, { quoted: msg });
    }

    if (sub === 'عام') {
        const val = isOnArg(sub2) ? true : (isOffArg(sub2) ? false : !cfg.enabled);
        updateProtectionConfig((c) => {
            if (!c.antiBotLink) c.antiBotLink = {};
            c.antiBotLink.enabled = val;
        });
        if (val) activateGroup(chatId, sock);
        return sock.sendMessage(chatId, {
            text: val
                ? '✅ تم تفعيل *طرد رابطي البوتات/الأجهزة* بشكل عام لكل القروبات.'
                : '⛔ تم إيقاف *طرد رابطي البوتات/الأجهزة* بشكل عام.',
        }, { quoted: msg });
    }

    // زر «تخطي»: إغلاق الفحص دون طرد أي شخص (منفصل تماماً عن الرفض التلقائي للطلبات).
    if (sub === 'تخطي' || sub === 'skip') {
        return sock.sendMessage(chatId, {
            text: '⏭️ تم التخطي — لم يُطرد أي عضو.',
        }, { quoted: msg });
    }

    if (sub === 'فحص' || sub === 'طرد_الكل' || sub === 'طرد') {
        const mode = (sub === 'طرد_الكل' || sub === 'طرد' || sub2 === 'طرد') ? 'force' : 'report';
        const loader = await startAtheerLoader(sock, chatId, 'فحص رابطي البوتات.', 'فحص الأجهزة المرتبطة للأعضاء غير المشرفين', msg, 35);
        try {
            const res = await scanGroupForLinkedBots(sock, chatId, mode);
            if (!res.found.length) {
                await loader.finish(
                    'نتيجة فحص البوتات.',
                    `${progressBar(100)}\n\n✅ *القروب نظيف بالكامل!*\n✦ الأعضاء المفحوصون: \`${res.scanned}\`\n✦ أجهزة/بوتات مرتبطة: \`0\``
                );
                return sendInteractiveCard(sock, chatId, {
                    title: 'فحص رابطي البوتات — نظيف.',
                    body: `لا يوجد أعضاء غير مشرفين مرتبطون بأجهزة/بوتات.\n\n${kvRow('الأعضاء المفحوصون', res.scanned)}\n${kvRow('الإشعارات', getNotifyTarget() || getNotifyGroup() || 'الأونر تلقائياً')}`,
                    buttons: [
                        quickButton('🔍 إعادة الفحص', '.بوتات فحص'),
                        quickButton('🔔 الإشعارات', '.اشعارات'),
                    ],
                    fallbackHint: '`.بوتات فحص` | `.اشعارات`',
                    quoted: msg,
                });
            }
            const lines = res.found.slice(0, 20).map((f, i) => `${i + 1}. \`${f.pure}\` — ${formatArabicDeviceCount(f.linkedDevices.length)}`).join('\n');
            const summary = `${progressBar(100)}\n\n✦ الأعضاء المفحوصون: \`${res.scanned}\`\n✦ تم رصد رابطي أجهزة: \`${res.found.length}\`\n✦ أعضاء ربطوا أجهزة جديدة: \`${res.fresh.length}\`\n✦ تم طردهم: \`${res.kicked.length}\`\n\n${lines}`;
            await loader.finish('نتيجة فحص البوتات.', summary);
            return sendInteractiveCard(sock, chatId, {
                title: `نتيجة فحص البوتات — ${res.found.length} مرتبط`,
                body:
                    `${kvRow('الأعضاء المفحوصون', res.scanned)}\n` +
                    `${kvRow('رابطو الأجهزة', res.found.length)}\n` +
                    `${kvRow('تم طردهم الآن', res.kicked.length)}\n` +
                    `${kvRow('الإشعارات', getNotifyTarget() || getNotifyGroup() || 'الأونر تلقائياً')}\n\n` +
                    (mode === 'force'
                        ? '🚫 تم تنفيذ الطرد الجماعي للرابطين (عدا المشرفين والاستثناءات).'
                        : 'اختر *طرد الكل* لطرد جميع الرابطين، أو *تخطي* لعدم الطرد.'),
                buttons: [
                    ...(mode === 'force' ? [] : [quickButton('🚫 طرد الكل', '.بوتات طرد_الكل')]),
                    quickButton('⏭️ تخطي', '.بوتات تخطي'),
                    quickButton('🔍 إعادة الفحص', '.بوتات فحص'),
                ],
                fallbackHint: '`.بوتات طرد_الكل` | `.بوتات تخطي` | `.بوتات فحص`',
                quoted: msg,
            });
        } catch (err) {
            return loader.finish('تعذر الفحص.', `❌ ${err?.message || err}`);
        }
    }

    if (sub === 'كل') {
        const forceKick = sub2 === 'طرد';
        const loader = await startAtheerLoader(sock, chatId, 'فحص روابط الأجهزة — كل القروبات.',
            '▰▰▰▱▱▱▱▱▱▱▱▱\nجلب القروبات المدارة...', msg, 15);
        try {
            const groups = await pacedCall('fetchGroups', () => sock.groupFetchAllParticipating(), { minGapMs: 300 });
            const entries = Object.entries(groups || {}).filter(([gid]) => gid.endsWith('@g.us'));
            const self = [normalizePureId(sock.user?.id), normalizePureId(sock.user?.lid)].filter(Boolean);
            const managed = entries.filter(([, meta]) => (meta?.participants || []).some((p) => {
                const ids = [p.id, p.jid, p.lid, p.phoneNumber].map(normalizePureId);
                return ids.some((id) => id && self.includes(id)) && Boolean(p.admin);
            }));
            let scanned = 0, linked = 0, kicked = 0, errors = 0;
            const results = [];
            for (let i = 0; i < managed.length; i++) {
                const [gid] = managed[i];
                try {
                    const result = await scanGroupForLinkedBots(sock, gid, forceKick ? 'force' : 'report');
                    scanned += result.scanned;
                    linked += result.found.length;
                    kicked += result.kicked.length;
                    if (result.found.length) results.push(`${managed[i][1]?.subject || gid}: ${result.found.length} ربط / ${result.kicked.length} طرد`);
                } catch (error) {
                    errors++;
                    console.log(chalk.yellow(`[ANTI-BOT] تعذر فحص ${gid}: ${error?.message || error}`));
                }
                const pct = 15 + Math.round(((i + 1) / Math.max(managed.length, 1)) * 80);
                await loader.update(pct, '⏳ جارٍ فحص الأعضاء...', `${i + 1}/${managed.length} قروب`);
            }
            const summary = `${progressBar(100)}\n\n🏘️ القروبات المدارة: ${managed.length}\n👥 أعضاء فُحصوا: ${scanned}\n🔗 روابط مكتشفة: ${linked} | طُردوا: ${kicked}\n⚠️ تعذّر فحص: ${errors}${forceKick ? '\n🚨 وضع الطرد القسري مفعّل.' : ''}${results.length ? `\n\n${results.slice(0, 8).join('\n')}` : ''}`;
            await loader.finish('ملخص فحص كل القروبات', summary);
            return sendInteractiveCard(sock, chatId, {
                title: 'ملخص فحص كل القروبات',
                body: summary,
                buttons: [quickButton('🔍 فحص هذا القروب', '.طرد_بوت فحص'), quickButton('⚙️ إعدادات', '.طرد_بوت')],
                quoted: msg,
            });
        } catch (error) {
            return loader.finish('تعذر الفحص', `❌ ${error?.message || error}`);
        }
    }

    return sock.sendMessage(chatId, { text: 'اكتب `.طرد_بوت` لعرض الأوامر المتاحة.' }, { quoted: msg });
}

export { scanGroupForLinkedBots };
export default { Atheer, execute };
