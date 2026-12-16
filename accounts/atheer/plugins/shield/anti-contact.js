// ══════════════════════════════════════════════════════════════
//  anti-contact.js — Lightning Anti-Contact Spam Engine ⚡
//  يحذف أي رسالة "جهة اتصال" فورًا ويطرد مرسلها بالقروب
//
//  ✅ يعمل تلقائيًا بدون أمر (عبر global.messageEvHandlers)
//  ✅ الحذف يشمل الجميع بلا استثناء (حتى الأونر/الأدمن)
//  ✅ الطرد مستثنى للأونر والأدمنية فقط
//
//  ⚡ محرك "البرق" لمكافحة سبام جهات الاتصال:
//   1) كشف كامل بلا أي تجاوز: يفكّ 6 طبقات من كل الأغلفة
//      (ephemeral / viewOnce / V2 / V2Extension / documentWithCaption /
//       edited / associatedChild / groupStatus / groupStatusV2)
//      ويطابق contactMessage / contactsArrayMessage /
//      documentMessage (mimetype vcard أو ملف .vcf).
//   2) حذف فوري محاولة أولى 0ms + إعادة محاولة موثوقة (4 محاولات)
//      مع تبديل LID/PN عند فشل المحاولة الأولى (Baileys v7).
//      منع تكرار الحذف عبر deletingIds (TTL 60s).
//   3) طرد فوري مبطّل التكرار (recentlyKicked TTL 12s) + دمج الدفعات
//      (pendingKickBatches) لرمي سبامر واحد عشرات الرسائل = طرد واحد فقط.
// ══════════════════════════════════════════════════════════════

import configImport from '../../core/config.js';
import {
    getProtectionConfig,
    updateProtectionConfig,
    isAntiContactEnabledForGroup,
    setGroupAntiContact,
    getNotifyGroup,
    getNotifyTarget,
} from '../../core/protectionConfig.js';
import {
    getCachedGroupMetadata,
    getCachedInviteCode,
    isGroupAdminFast,
    prewarmGroupMetadata,
    isRateLimitError,
} from '../../engine/waCache.js';
import {
    resolveIdentityAsync,
} from '../../core/identity.js';
import { sendRoutedAlert } from '../../core/notifyRouter.js';
import { markNoticed } from '../../core/noticeMark.js';
import { atheerCard, sendInteractiveCard, quickButton, kvRow, statusMark } from '../../core/ui.js';

const Atheer = {
    command:     ['جهات', 'جهات_الاتصال'],
    description: 'حذف جهات الاتصال تلقائياً ورصد المرسل (يدعم الأرقام واليوزرات)',
    elite:       'on',
    group:       true,
    prv:         false,
    lock:        'off',
};

// ⚙️ الحذف يشمل الجميع دائمًا (0ms)، أما الطرد فيُقرأ حيًّا من
// protectionConfig.antiContact (exemptAdmins / kickNonAdmins) عبر أمر .اعدادات.

// رقم الأونر — يُقرأ مرة واحدة عند تحميل البلوجن
const OWNER_NUMBER = configImport?.owner
    ? configImport.owner.toString().replace(/\D/g, '')
    : '';

/* ========================================================================== */
/*                      1) الكشف الكامل بلا أي تجاوز                          */
/* ========================================================================== */

// كل الأغلفة التي قد تخفي رسالة جهة اتصال بداخلها
const WRAPPERS = [
    'deviceSentMessage',
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'editedMessage',
    'associatedChildMessage',
    'groupStatusMessage',
    'groupStatusMessageV2',
];

const MAX_UNWRAP_DEPTH = 6;

// يفكّ الرسالة المتداخلة حتى 6 طبقات عبر كل الأغلفة
function unwrapMessage(message) {
    let current = message;
    for (let depth = 0; depth < MAX_UNWRAP_DEPTH; depth++) {
        if (!current || typeof current !== 'object') break;

        let inner = null;
        for (const wrapper of WRAPPERS) {
            const wrapped = current[wrapper];
            if (wrapped && typeof wrapped === 'object' && wrapped.message) {
                inner = wrapped.message;
                break;
            }
        }
        if (!inner || inner === current) break;
        current = inner;
    }
    return current;
}

function isContactMessage(msg) {
    const m = unwrapMessage(msg?.message);
    if (!m || typeof m !== 'object') return false;

    if (m.contactMessage || m.contactsArrayMessage) return true;

    // سبامر يرسل جهة الاتصال كـ "مستند" بامتداد .vcf أو mimetype vcard
    const doc = m.documentMessage;
    if (doc && typeof doc === 'object') {
        const mime = String(doc.mimetype || '');
        const name = String(doc.fileName || doc.filename || '');
        if (/vcard/i.test(mime) || /\.vcf$/i.test(name)) return true;
    }

    return false;
}

function describeContactPayload(msg) {
    const m = unwrapMessage(msg?.message);
    if (!m) return 'جهة اتصال';
    if (m.contactsArrayMessage) {
        const list = Array.isArray(m.contactsArrayMessage.contacts) ? m.contactsArrayMessage.contacts : [];
        return list.length > 1 ? `جهات اتصال (${list.length})` : 'جهة اتصال';
    }
    if (m.contactMessage) {
        const name = String(m.contactMessage.displayName || '').trim();
        const vcard = String(m.contactMessage.vcard || '');
        const userMatch = vcard.match(/(?:X-WA-USERNAME|USERNAME)[^:]*:([^\r\n]+)/i);
        const sharedUser = userMatch ? `@${userMatch[1].trim().replace(/^@+/, '')}` : '';
        if (sharedUser) return `بطاقة يوزر (${sharedUser})`;
        return name ? `جهة اتصال (${name.slice(0, 30)})` : 'جهة اتصال';
    }
    if (m.documentMessage) {
        const fname = String(m.documentMessage.fileName || m.documentMessage.filename || '').trim();
        return fname ? `ملف (${fname.slice(0, 30)})` : 'ملف جهة اتصال (.vcf)';
    }
    return 'جهة اتصال';
}

// منع تكرار تنبيه نفس الشخص في نفس القروب خلال 5 ثوانٍ عند الإغراق
const ALERT_DEDUPE_MS = 5_000;
const recentContactAlerts = new Map();

async function notifyContactDeleted(sock, chatId, msg, senderRaw, actionLabel, precomputed = null) {
    try {
        const key = `${chatId}:${normalizeId(senderRaw)}`;
        const now = Date.now();
        const prev = recentContactAlerts.get(key);
        if (prev && now - prev < ALERT_DEDUPE_MS) return;
        recentContactAlerts.set(key, now);
        if (recentContactAlerts.size > 300) {
            for (const [k, ts] of recentContactAlerts) {
                if (now - ts >= ALERT_DEDUPE_MS) recentContactAlerts.delete(k);
            }
        }

        let metadata = null;
        try { metadata = await getCachedGroupMetadata(sock, chatId); } catch {}
        const groupName = metadata?.subject || chatId;

        const who = precomputed || await resolveIdentityAsync(sock, chatId, msg.key, metadata, {
            alt: msg.key.participantAlt,
            username: msg.key.participantUsername,
            pushName: msg.pushName,
        });

        let inviteLine = '';
        try {
            const code = await getCachedInviteCode(sock, chatId);
            if (code) inviteLine = kvRow('الرابط', `https://chat.whatsapp.com/${code}`);
        } catch {}

        const kind = describeContactPayload(msg);
        const notified = formatMention(who, { inGroup: true, addressingMode: 'pn' });
        const mentions = notified.mentions;
        const body = [
            kvRow('القروب', groupName),
            kvRow('الشخص', notified.label),
            kvRow('المحتوى', kind),
            kvRow('الإجراء', actionLabel),
            inviteLine,
        ].filter(Boolean).join('\n');

        await sendRoutedAlert(sock, chatId, {
            text: atheerCard('رصد وحذف جهة اتصال.', body),
            ...(mentions.length ? { mentions } : {}),
        });
    } catch {}
}

/* ========================================================================== */
/*              2) الحذف الفوري + إعادة المحاولة الموثوقة                     */
/* ========================================================================== */

const MAX_DELETE_ATTEMPTS  = 4;         // محاولة 0 فورية + 3 إعادات
const DELETE_ID_TTL_MS     = 60_000;    // عمر منع التكرار
const RATE_LIMIT_RETRY_MS  = 2200;      // انتظار خاص عند 429
const RETRY_DELAYS_MS      = [250, 700, 1600]; // انتظار الإعادات (250/700/1600)

// منع حذف نفس الرسالة مرتين (Set + TTL 60s)
const deletingIds = new Set();
const deletingAt  = new Map();
let lastIdSweep   = Date.now();

function sweepDeletingIds(now) {
    if (now - lastIdSweep < 15_000) return;
    lastIdSweep = now;
    for (const [id, ts] of deletingAt) {
        if (now - ts >= DELETE_ID_TTL_MS) {
            deletingAt.delete(id);
            deletingIds.delete(id);
        }
    }
}

// يعيد false إذا كانت الرسالة مُعالَجة بالفعل
function markDeleting(id, now = Date.now()) {
    sweepDeletingIds(now);
    if (deletingIds.has(id)) return false;
    deletingIds.add(id);
    deletingAt.set(id, now);
    return true;
}

function delay(ms) { return new Promise(r => setTimeout(r, Math.max(0, ms))); }

// أخطاء الحذف غير الضارة (الرسالة غير موجودة/محذوفة مسبقاً)
function isHarmlessDeleteError(err) {
    if (!err) return false;
    const raw = String(err?.message || err);
    return /not[\s_-]?found|item-not-found|404|does not exist/i.test(raw);
}

function logDeleteError(err) {
    console.log(`[anti-contact] ⚠️ فشل حذف الرسالة: ${String(err?.message || err).slice(0, 120)}`);
}

// ── حدّ تزامن للإعادات فقط — لا يؤخر أبدًا المحاولة الأولى (0ms) ──
const MAX_RETRY_CONCURRENCY = 6;
let activeRetries = 0;
const retryWaiters = [];

function acquireRetrySlot() {
    if (activeRetries < MAX_RETRY_CONCURRENCY) {
        activeRetries += 1;
        return Promise.resolve();
    }
    return new Promise((resolve) => retryWaiters.push(resolve));
}

function releaseRetrySlot() {
    const next = retryWaiters.shift();
    if (next) {
        // نقل الفتحة للدور التالي دون تغيير العداد
        next();
    } else {
        activeRetries = Math.max(0, activeRetries - 1);
    }
}

/**
 * حذف مع إعادة محاولة ذكية.
 * - المحاولة 0 فورية (0ms) أبدًا.
 * - 3 إعادات (250/700/1600ms، أو 2200ms عند rate limit).
 * - تتوقف فورًا عند النجاح أو خطأ غير ضار (محذوفة مسبقًا/404).
 * - تبديل participant <-> participantAlt عند فشل المحاولة الأولى
 *   (يحل عدم تطابق LID/PN في Baileys v7).
 */
async function deleteWithRetry(sock, chatId, msg, senderRaw) {
    const id = msg?.key?.id;
    if (!id) return false;

    const fromMe = msg.key.fromMe === true;
    const baseParticipant = msg.key.participant || senderRaw;
    const altParticipant = (msg.key.participantAlt && msg.key.participantAlt !== baseParticipant)
        ? msg.key.participantAlt
        : null;

    for (let attempt = 0; attempt < MAX_DELETE_ATTEMPTS; attempt++) {
        const isRetry = attempt > 0;
        if (isRetry) await acquireRetrySlot();

        // المحاولة الفردية تستخدم participantAlt (تبديل LID/PN)
        const useAlt = altParticipant && attempt > 0 && (attempt % 2 === 1);
        const deleteKey = {
            remoteJid: chatId,
            id,
            participant: useAlt ? altParticipant : baseParticipant,
            fromMe,
        };

        try {
            await sock.sendMessage(chatId, { delete: deleteKey });
            if (isRetry) releaseRetrySlot();
            return true;
        } catch (err) {
            if (isRetry) releaseRetrySlot();

            if (isHarmlessDeleteError(err)) return true; // محذوفة مسبقًا — توقف

            if (attempt === MAX_DELETE_ATTEMPTS - 1) {
                logDeleteError(err);
                return false;
            }

            const wait = isRateLimitError(err)
                ? RATE_LIMIT_RETRY_MS
                : RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
            await delay(wait);
        }
    }
    return false;
}

/* ========================================================================== */
/*          3) الطرد الفوري مبطّل التكرار + دمج الدفعات                        */
/* ========================================================================== */

const KICK_DEDUPE_TTL_MS   = 12_000; // لا يُطرد نفس العضو مرتين خلال 12s
const KICK_COALESCE_MS     = 180;    // نافذة دمج الطرد العادية
const KICK_COALESCE_RL_MS  = 900;    // نافذة دمج أطول عند rate limit
const KICK_FINALIZE_MS     = 300;    // إبقاء حالة القروب حيّة قليلًا بعد الطرد

// `${chatId}:${senderPure}` -> timestamp
const recentlyKicked = new Map();
let lastKickSweep = Date.now();

function sweepRecentlyKicked(now) {
    if (now - lastKickSweep < 5_000) return;
    lastKickSweep = now;
    for (const [key, ts] of recentlyKicked) {
        if (now - ts >= KICK_DEDUPE_TTL_MS) recentlyKicked.delete(key);
    }
}

// chatId -> { users: Map<senderPure, senderRaw>, timer, inFlight, rateLimited, finalizeTimer }
const pendingKickBatches = new Map();

function maybeFinalize(chatId, state) {
    if (pendingKickBatches.get(chatId) !== state) return;
    if (state.inFlight > 0) return;
    if (state.timer) return;
    if (state.users.size > 0) return;

    if (state.finalizeTimer) return;
    state.finalizeTimer = setTimeout(() => {
        state.finalizeTimer = null;
        if (pendingKickBatches.get(chatId) !== state) return;
        if (state.inFlight > 0 || state.timer || state.users.size > 0) return;
        pendingKickBatches.delete(chatId);
    }, KICK_FINALIZE_MS);
    state.finalizeTimer.unref?.();
}

function logKickError(err, label) {
    const raw = String(err?.message || err);
    if (raw.includes('401') || raw.includes('not a group admin') || raw.includes('forbidden')) {
        console.log('[anti-contact] ⚠️ البوت ليس مشرفاً لطرد العضو.');
    } else if (isRateLimitError(err)) {
        console.log(`[anti-contact] ⏳ تجاوز حد الطلبات أثناء طرد ${label}.`);
    } else {
        console.log(`[anti-contact] ⚠️ فشل طرد ${label}: ${raw.slice(0, 120)}`);
    }
}

// تنفيذ عملية طرد واحدة (مع إعادة محاولة واحدة على 429)
async function runKickGroup(sock, chatId, participants, label, state) {
    if (!participants || participants.length === 0) return true;
    state.inFlight += 1;
    try {
        try {
            await sock.groupParticipantsUpdate(chatId, participants, 'remove');
            return true;
        } catch (err) {
            if (!isRateLimitError(err)) {
                logKickError(err, label);
                return false;
            }
            state.rateLimited = true;
            await delay(KICK_COALESCE_RL_MS);
            try {
                await sock.groupParticipantsUpdate(chatId, participants, 'remove');
                return true;
            } catch (retryErr) {
                if (isRateLimitError(retryErr)) state.rateLimited = true;
                logKickError(retryErr, label);
                return false;
            }
        }
    } finally {
        state.inFlight = Math.max(0, state.inFlight - 1);
        maybeFinalize(chatId, state);
    }
}

function scheduleFlush(sock, chatId, state) {
    if (state.timer) return;
    const wait = state.rateLimited ? KICK_COALESCE_RL_MS : KICK_COALESCE_MS;
    state.timer = setTimeout(() => {
        state.timer = null;
        const current = pendingKickBatches.get(chatId);
        if (current !== state) return;
        if (state.users.size === 0) { maybeFinalize(chatId, state); return; }

        const participants = Array.from(state.users.values());
        const label = Array.from(state.users.keys()).join(',');
        state.users.clear();
        // لا ننتظر هنا — العملية نفسها تدير العداد والتزامن
        runKickGroup(sock, chatId, participants, label, state);
    }, wait);
    state.timer.unref?.();
}

/**
 * جدولة طرد مرسل جهة الاتصال:
 * - أول سبامر بالقروب → طرد فوري 0ms.
 * - سبامر آخر أثناء وجود طرد بالطريق → يُجمع في دفعة واحدة بعد 180ms
 *   (أو 900ms إن كان القروب تحت rate limit).
 * - نفس السبامر خلال 12s → لا طرد إضافي (recentlyKicked).
 */
function scheduleKick(sock, chatId, senderRaw, senderPure) {
    const now = Date.now();
    sweepRecentlyKicked(now);

    const dedupeKey = `${chatId}:${senderPure}`;
    const lastKick = recentlyKicked.get(dedupeKey);
    if (lastKick && now - lastKick < KICK_DEDUPE_TTL_MS) return;

    // نسجّل فورًا قبل أي عملية حتى تلتقط بقية الرسائل المتزامنة أنها طُردت
    recentlyKicked.set(dedupeKey, now);

    const existing = pendingKickBatches.get(chatId);
    if (!existing) {
        // أول طرد لهذا القروب → فوري (0ms)
        const state = {
            users: new Map(),
            timer: null,
            inFlight: 0,
            rateLimited: false,
            finalizeTimer: null,
        };
        pendingKickBatches.set(chatId, state);
        runKickGroup(sock, chatId, [senderRaw], senderPure, state);
        return;
    }

    // يوجد طرد بالطريق/دفعة جارية → اجمع هذا السبامر وافرغ الدفعة معًا
    existing.users.set(senderPure, senderRaw);
    if (existing.finalizeTimer) {
        clearTimeout(existing.finalizeTimer);
        existing.finalizeTimer = null;
    }
    scheduleFlush(sock, chatId, existing);
}

/* ========================================================================== */
/*                      فحص استثناء الأونر / الأدمن                            */
/* ========================================================================== */

// يوحّد المعرّفات: "12345:3@s.whatsapp.net" -> "12345"
function normalizeId(value) {
    if (!value) return '';
    return String(value).split('@')[0].split(':')[0];
}

/* ========================================================================== */
/*                                 الهاندلر                                   */
/* ========================================================================== */

async function handler(sock, msg) {
    const chatId = msg.key?.remoteJid;

    // القروبات فقط
    if (!chatId?.endsWith('@g.us')) return;

    // 🔥 تسخين بيانات القروب في الخلفية لأي رسالة (0ms إن كانت مخزّنة)
    // حتى يكون Set المشرفين جاهزًا في الرام قبل لحظة الطرد.
    try { prewarmGroupMetadata(sock, chatId); } catch { /* لا نعطّل الرسالة */ }

    if (!isContactMessage(msg)) return;

    // احترام الإعدادات الحيّة من .اعدادات
    if (!isAntiContactEnabledForGroup(chatId)) return;

    const id = msg.key?.id;
    if (!id) return;

    // منع معالجة/حذف نفس الرسالة مرتين
    if (!markDeleting(id)) return;

    // معرّف المرسل الخام — نفس القيمة كما وصلت من واتساب
    const senderRaw = msg.key.fromMe
        ? (sock.user?.id || msg.key.participant || chatId)
        : (msg.key.participant || msg.key.participantAlt || chatId);
    if (!senderRaw) return;

    // كل بدائل هوية المرسل (PN + LID + الخام)
    const candidateJids = [msg.key.participant, msg.key.participantAlt, senderRaw].filter(Boolean);
    const candidatePures = [...new Set(candidateJids.map(normalizeId).filter(Boolean))];

    // الإعدادات الحية
    const prot = getProtectionConfig()?.antiContact || {};
    const exemptAdmins  = prot.exemptAdmins  !== false; // الافتراضي: true
    const kickNonAdmins = prot.kickNonAdmins !== false; // الافتراضي: true

    // ── الحذف: فوري (0ms) وللجميع بلا استثناء — لا ينتظر فحص الأدمن ولا الطرد ──
    deleteWithRetry(sock, chatId, msg, senderRaw).catch(() => {});

    // ── لا تطرد البوت نفسه ──
    if (msg.key.fromMe === true) {
        notifyContactDeleted(sock, chatId, msg, senderRaw, 'حذف فقط (حساب البوت)').catch(() => {});
        return;
    }
    if (!kickNonAdmins) {
        notifyContactDeleted(sock, chatId, msg, senderRaw, 'حذف فقط').catch(() => {});
        return;
    }

    // ── الأونر لا يُطرد أبدًا (بأي بديل هوية) ──
    if (OWNER_NUMBER && candidatePures.includes(OWNER_NUMBER)) {
        notifyContactDeleted(sock, chatId, msg, senderRaw, 'حذف فقط (الأونر)').catch(() => {});
        return;
    }

    // ── الأدمنية: لا يطرد أبدًا ──
    // FAIL-SAFE: إذا كان أدمن OR تعذّر التحقق (verified=false) → لا طرد إطلاقًا.
    if (exemptAdmins) {
        let isAdmin = false;
        let verified = false;
        try {
            const result = await isGroupAdminFast(sock, chatId, candidateJids);
            isAdmin  = result?.isAdmin === true;
            verified = result?.verified === true;
        } catch {
            isAdmin = false;
            verified = false;
        }
        if (isAdmin || !verified) {
            notifyContactDeleted(sock, chatId, msg, senderRaw, isAdmin ? 'حذف فقط (مشرف)' : 'حذف فقط').catch(() => {});
            return;
        }
    }

    // ── الطرد: فوري مبطّل التكرار + دمج الدفعات (JID نظيف) ──
    // نوسم هوية العضو قبل الطرد حتى يتجاهل «مراقب المشرفين» تنبيه الإخراج المكرر.
    const kickJid = msg.key.participant || msg.key.participantAlt || senderRaw;
    let offender = null;
    try {
        let metadata = null;
        try { metadata = await getCachedGroupMetadata(sock, chatId); } catch {}
        offender = await resolveIdentityAsync(sock, chatId, msg.key, metadata, {
            alt: msg.key.participantAlt,
            username: msg.key.participantUsername,
            pushName: msg.pushName,
        });
        markNoticed(chatId, offender.aliases, offender.digits, offender.pureId);
    } catch {}
    scheduleKick(sock, chatId, kickJid, normalizeId(senderRaw));
    notifyContactDeleted(sock, chatId, msg, senderRaw, 'حذف وطرد', offender).catch(() => {});
}

/* ========================================================================== */
/*                      التسجيل الآمن أمام إعادة التحميل                       */
/* ========================================================================== */

if (!global.messageEvHandlers) global.messageEvHandlers = [];
global.messageEvHandlers = global.messageEvHandlers.filter(h => h.__pluginTag !== 'anti-contact');
handler.__pluginTag = 'anti-contact';
global.messageEvHandlers.push(handler);

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const sub = String(args?.[0] || '').trim().toLowerCase();
    const sub2 = String(args?.[1] || '').trim().toLowerCase();
    const isOn = (v) => ['تشغيل', 'تفعيل', 'on', '1'].includes(v);
    const isOff = (v) => ['ايقاف', 'اطفاء', 'off', '0'].includes(v);

    if (isOn(sub)) {
        setGroupAntiContact(chatId, true);
        return sock.sendMessage(chatId, { text: `${kvRow('الحالة هنا', statusMark(true))}\nتم تشغيل حذف جهات الاتصال في هذا القروب.` }, { quoted: msg });
    }
    if (isOff(sub)) {
        setGroupAntiContact(chatId, false);
        return sock.sendMessage(chatId, { text: `${kvRow('الحالة هنا', statusMark(false))}\nتم إيقاف حذف جهات الاتصال في هذا القروب.` }, { quoted: msg });
    }
    if (sub === 'طرد') {
        const cur = getProtectionConfig()?.antiContact?.kickNonAdmins !== false;
        const val = isOn(sub2) ? true : (isOff(sub2) ? false : !cur);
        updateProtectionConfig((c) => {
            if (!c.antiContact) c.antiContact = {};
            c.antiContact.kickNonAdmins = val;
        });
        return sock.sendMessage(chatId, { text: `${kvRow('الطرد', statusMark(val, 'مفعّل', 'حذف فقط'))}\n${val ? 'تم تفعيل الطرد عند إرسال جهة اتصال.' : 'تم إيقاف الطرد (حذف فقط).'}` }, { quoted: msg });
    }

    const enabledHere = isAntiContactEnabledForGroup(chatId);
    const kickOn = getProtectionConfig()?.antiContact?.kickNonAdmins !== false;
    const notifyLabel = (getNotifyTarget() || getNotifyGroup()) ? 'وجهة الإشعارات المحددة' : 'الأونر (تلقائي)';

    return sendInteractiveCard(sock, chatId, {
        title: 'حماية جهات الاتصال.',
        body:
            `${kvRow('الحالة هنا', statusMark(enabledHere))}\n` +
            `${kvRow('الطرد', statusMark(kickOn, 'مفعّل', 'حذف فقط'))}\n` +
            `${kvRow('التنبيهات', notifyLabel)}`,
        buttons: [
            quickButton(enabledHere ? 'إيقاف الآن' : 'تشغيل الآن', enabledHere ? '.جهات ايقاف' : '.جهات تشغيل'),
            quickButton(kickOn ? 'حذف فقط' : 'تفعيل الطرد', kickOn ? '.جهات طرد ايقاف' : '.جهات طرد تشغيل'),
            quickButton('إعدادات القروب', '.ضبط'),
        ],
        fallbackHint: '`.جهات تشغيل` | `.جهات ايقاف` | `.جهات طرد تشغيل` | `.ضبط`',
        quoted: msg,
    });
}

export default { Atheer, execute };
