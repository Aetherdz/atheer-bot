// ══════════════════════════════════════════════════════════════
//  anti-link.js — Ultra-Fast Automatic Anti-Link Guard ⚡
//  يحذف الروابط تلقائيًا في المجموعات ويطرد مرسلها (اختياري)
//
//  ✅ يعمل تلقائيًا بدون أمر (عبر global.messageEvHandlers)
//  ✅ الحذف فوري 0ms + 4 محاولات + تبديل LID/PN
//  ✅ استثناء صارم: روابط الأونر والمشرفين لا تُحذف ولا تُطرد أبدًا
//  ✅ أوامر .روابط للتحكم الحي (مجموعة / عام / طرد)
//
//  محرك كشف الروابط:
//   - يفكّ 6 طبقات من كل الأغلفة (ephemeral / viewOnce / V2 / V2Extension /
//     documentWithCaption / edited / associatedChild / groupStatus / V2)
//   - يجمع كل أسطح النص (conversation / extendedText / captions /
//     buttons / list / template) ثم يطابق regex مُجمّع مسبقًا.
//   - لا يخطئ على أوامر عربية مثل .اعدادات ولا على الأرقام العشرية 3.14
// ══════════════════════════════════════════════════════════════

import configImport from '../../core/config.js';
import {
    getProtectionConfig,
    isAntiLinkEnabledForGroup,
    setGroupAntiLink,
    updateProtectionConfig,
} from '../../core/protectionConfig.js';
import {
    isGroupAdminFast,
    prewarmGroupMetadata,
    isRateLimitError,
} from '../../engine/waCache.js';
import { sendInteractiveCard, quickButton, atheerCard } from '../../core/ui.js';

const Atheer = {
    command:     ['روابط', 'منع_الروابط', 'antilink'],
    description: 'حذف الروابط تلقائياً في المجموعات (يستثني المشرفين والأونر)',
    elite:       'on',
    group:       true,
    prv:         false,
    lock:        'off',
};

// رقم الأونر — يُقرأ مرة واحدة عند تحميل البلوجن
const OWNER_NUMBER = configImport?.owner
    ? configImport.owner.toString().replace(/\D/g, '')
    : '';

/* ========================================================================== */
/*                  1) كشف الروابط — محرك مُجمّع مسبقًا                        */
/* ========================================================================== */

// كل الأغلفة التي قد تخفي نصًا بداخلها
const WRAPPERS = [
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

// يجمع كل أسطح النص من رسالة مفكوكة
function collectSurfaces(m) {
    if (!m || typeof m !== 'object') return [];
    const out = [];
    const push = (value) => {
        if (typeof value === 'string' && value) out.push(value);
    };

    push(m.conversation);

    const ext = m.extendedTextMessage;
    if (ext && typeof ext === 'object') {
        push(ext.text);
        push(ext.matchedText);
        const canonical = ext.canonicalUrl;
        if (canonical) push(typeof canonical === 'string' ? canonical : canonical.url);
    }

    push(m.imageMessage?.caption);
    push(m.videoMessage?.caption);
    push(m.documentMessage?.caption);
    push(m.liveLocationMessage?.caption);

    push(m.buttonsMessage?.contentText);
    push(m.listMessage?.description);
    push(m.templateMessage?.hydratedTemplate?.hydratedContentText);

    return out;
}

// Regex موحّد مُجمّع مسبقًا (بدون g للاختبار السريع)
const LINK_SOURCE = [
    // 1) روابط بمخطط صريح
    String.raw`https?:\/\/\S+`,
    // 2) www.*
    String.raw`(?:^|[\s\n])www\.[a-z0-9-]+(?:\.[a-z]{2,})+(?:\/\S*)?`,
    // 3) منصات شائعة
    String.raw`(?:^|[\s\n])(?:chat\.whatsapp\.com|wa\.me|t\.me|telegram\.me|discord\.gg|discord\.com\/invite|bit\.ly|tinyurl\.com|youtu\.be|youtube\.com|tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com|instagram\.com|facebook\.com|fb\.watch|x\.com|twitter\.com|snapchat\.com)\/\S+`,
    // 4) نطاقات عامة + TLD محددة (لا تطابق .اعدادات ولا 3.14)
    String.raw`(?:^|[\s\n])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|io|gg|me|co|ly|tv|xyz|app|dev|site|online|store|shop|info|sa|ae|eg|dz|ma|iq|jo|kw|qa|om|bh|ps|uk|de|fr|ru|in|pk|tr|edu|gov)(?:\/[^\s]*)?(?=$|[\s\n.,!?)])`,
].join('|');

const LINK_REGEX = new RegExp(LINK_SOURCE, 'i');
const LINK_SCAN  = new RegExp(LINK_SOURCE, 'gi');

function textsContainLink(texts) {
    for (const text of texts) {
        if (LINK_REGEX.test(text)) return true;
    }
    return false;
}

// يستخرج أسماء النطاقات من نص (بعد تطبيع www/المخطط)
function extractHosts(texts) {
    const hosts = [];
    for (const text of texts) {
        LINK_SCAN.lastIndex = 0;
        let match;
        while ((match = LINK_SCAN.exec(text)) !== null) {
            let token = String(match[0] || '').trim();
            if (!token) continue;

            // إزالة علامات الترقيم الملتصقة (للروابط ذات المخطط)
            token = token.replace(/[)\]}>,.!?]+$/g, '');
            if (!token) continue;

            let url;
            try {
                if (/^https?:\/\//i.test(token)) {
                    url = new URL(token);
                } else {
                    url = new URL(`http://${token.replace(/^\/+/, '')}`);
                }
            } catch {
                continue;
            }
            const host = url.hostname.toLowerCase().replace(/^www\./, '');
            if (host) hosts.push(host);
        }
    }
    return hosts;
}

function hostMatchesAllowed(host, allowedDomain) {
    const domain = String(allowedDomain || '')
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .split('/')[0];

    if (!domain || !host) return false;
    return host === domain || host.endsWith(`.${domain}`);
}

// true فقط إذا كانت كل الروابط ضمن allowedDomains
function allLinksAllowed(texts, allowedDomains) {
    if (!Array.isArray(allowedDomains) || allowedDomains.length === 0) return false;

    const hosts = extractHosts(texts);
    if (hosts.length === 0) return false;

    return hosts.every((host) =>
        allowedDomains.some((domain) => hostMatchesAllowed(host, domain))
    );
}

/* ========================================================================== */
/*              2) الحذف الفوري + إعادة المحاولة الموثوقة                     */
/* ========================================================================== */

const MAX_DELETE_ATTEMPTS = 4;
const DELETE_ID_TTL_MS    = 60_000;
const RATE_LIMIT_RETRY_MS = 2200;
const RETRY_DELAYS_MS     = [250, 700, 1600];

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

function markDeleting(id, now = Date.now()) {
    sweepDeletingIds(now);
    if (deletingIds.has(id)) return false;
    deletingIds.add(id);
    deletingAt.set(id, now);
    return true;
}

function delay(ms) { return new Promise(r => setTimeout(r, Math.max(0, ms))); }

function isHarmlessDeleteError(err) {
    if (!err) return false;
    const raw = String(err?.message || err);
    return /not[\s_-]?found|item-not-found|404|does not exist/i.test(raw);
}

function logDeleteError(err) {
    console.log(`[anti-link] ⚠️ فشل حذف الرسالة: ${String(err?.message || err).slice(0, 120)}`);
}

// حدّ تزامن للإعادات فقط — لا يؤخر المحاولة الأولى (0ms)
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
    if (next) next();
    else activeRetries = Math.max(0, activeRetries - 1);
}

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

            if (isHarmlessDeleteError(err)) return true;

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
/*                     3) الطرد المبطّل التكرار (12s cooldown)                 */
/* ========================================================================== */

const KICK_DEDUPE_TTL_MS = 12_000;
const KICK_RL_RETRY_MS   = 900;

const recentlyKicked = new Map();
let lastKickSweep = Date.now();

function sweepRecentlyKicked(now) {
    if (now - lastKickSweep < 5_000) return;
    lastKickSweep = now;
    for (const [key, ts] of recentlyKicked) {
        if (now - ts >= KICK_DEDUPE_TTL_MS) recentlyKicked.delete(key);
    }
}

function logKickError(err, label) {
    const raw = String(err?.message || err);
    if (raw.includes('401') || raw.includes('not a group admin') || raw.includes('forbidden')) {
        console.log('[anti-link] ⚠️ البوت ليس مشرفاً لطرد العضو.');
    } else if (isRateLimitError(err)) {
        console.log(`[anti-link] ⏳ تجاوز حد الطلبات أثناء طرد ${label}.`);
    } else {
        console.log(`[anti-link] ⚠️ فشل طرد ${label}: ${raw.slice(0, 120)}`);
    }
}

async function runKick(sock, chatId, participant, label) {
    try {
        await sock.groupParticipantsUpdate(chatId, [participant], 'remove');
        return true;
    } catch (err) {
        if (!isRateLimitError(err)) {
            logKickError(err, label);
            return false;
        }
        await delay(KICK_RL_RETRY_MS);
        try {
            await sock.groupParticipantsUpdate(chatId, [participant], 'remove');
            return true;
        } catch (retryErr) {
            logKickError(retryErr, label);
            return false;
        }
    }
}

function scheduleKick(sock, chatId, participant, senderPure) {
    if (!participant) return;
    const now = Date.now();
    sweepRecentlyKicked(now);

    const dedupeKey = `${chatId}:${senderPure}`;
    const lastKick = recentlyKicked.get(dedupeKey);
    if (lastKick && now - lastKick < KICK_DEDUPE_TTL_MS) return;

    // نسجّل فورًا قبل أي عملية لمنع تكرار الطرد المتزامن
    recentlyKicked.set(dedupeKey, now);
    runKick(sock, chatId, participant, senderPure).catch(() => {});
}

/* ========================================================================== */
/*                                 الهاندلر                                   */
/* ========================================================================== */

function normalizeId(value) {
    if (!value) return '';
    return String(value).split('@')[0].split(':')[0];
}

async function handler(sock, msg) {
    const chatId = msg.key?.remoteJid;

    // القروبات فقط
    if (!chatId?.endsWith('@g.us')) return;

    // 🔥 تسخين بيانات القروب (0ms إن كانت مخزّنة) ليكون Set المشرفين جاهزًا
    try { prewarmGroupMetadata(sock, chatId); } catch { /* لا نعطّل الرسالة */ }

    // احترام الإعدادات الحيّة من .اعدادات
    if (!isAntiLinkEnabledForGroup(chatId)) return;

    // كشف الرابط أولًا (سريع جدًا — لا عمل للرسائل العادية)
    const unwrapped = unwrapMessage(msg?.message);
    const texts = collectSurfaces(unwrapped);
    if (texts.length === 0) return;
    if (!textsContainLink(texts)) return;

    const id = msg.key?.id;
    if (!id) return;

    const prot = getProtectionConfig()?.antiLink || {};

    // نطاقات مسموحة: إذا كانت كل الروابط ضمنها → لا حذف ولا طرد
    if (allLinksAllowed(texts, prot.allowedDomains)) return;

    // ── استثناء الأونر ──
    const senderRaw = msg.key.fromMe
        ? (sock.user?.id || msg.key.participant || chatId)
        : (msg.key.participant || msg.key.participantAlt || chatId);
    if (!senderRaw) return;

    const candidateJids = [msg.key.participant, msg.key.participantAlt, senderRaw].filter(Boolean);
    const candidatePures = [...new Set(candidateJids.map(normalizeId).filter(Boolean))];

    // البوت نفسه لا يُحذف رابطه ولا يُطرد
    if (msg.key.fromMe === true) return;
    if (OWNER_NUMBER && candidatePures.includes(OWNER_NUMBER)) return;

    // ── استثناء المشرفين: لا حذف ولا طرد ──
    // FAIL-SAFE: أدمن OR تعذّر التحقق (verified=false) → لا حذف ولا طرد.
    if (prot.exemptAdmins !== false) {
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
        if (isAdmin || !verified) return;
    }

    // منع حذف نفس الرسالة مرتين
    if (!markDeleting(id)) return;

    // ── الحذف الفوري (0ms) + الإعادات ──
    deleteWithRetry(sock, chatId, msg, senderRaw).catch(() => {});

    // ── طرد اختياري (افتراضيًا متوقف) ──
    if (prot.kickNonAdmins === true) {
        const kickJid = msg.key.participant || msg.key.participantAlt || senderRaw;
        scheduleKick(sock, chatId, kickJid, normalizeId(senderRaw));
    }
}

/* ========================================================================== */
/*                      التسجيل الآمن أمام إعادة التحميل                       */
/* ========================================================================== */

if (!global.messageEvHandlers) global.messageEvHandlers = [];
global.messageEvHandlers = global.messageEvHandlers.filter(h => h.__pluginTag !== 'anti-link');
handler.__pluginTag = 'anti-link';
global.messageEvHandlers.push(handler);

/* ========================================================================== */
/*                                  الأمر                                     */
/* ========================================================================== */

const ON_WORDS  = new Set(['تشغيل', 'تفعيل', 'on']);
const OFF_WORDS = new Set(['ايقاف', 'إيقاف', 'اطفاء', 'إطفاء', 'off']);

function onOff(value) {
    return value ? 'مفعّل ✅' : 'متوقف ⛔';
}

async function reply(sock, msg, chatId, text) {
    await sock.sendMessage(chatId, { text }, { quoted: msg });
}

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const cfg = getProtectionConfig();
    const antiLink = cfg?.antiLink || {};

    const sub0 = String(args?.[0] || '').toLowerCase().trim();
    const sub1 = String(args?.[1] || '').toLowerCase().trim();

    // .روابط (بلا وسيط) → بطاقة حديثة بأزرار تفاعلية
    if (!sub0) {
        const groupEnabled  = isAntiLinkEnabledForGroup(chatId);
        const globalEnabled = antiLink.enabled !== false;
        const exemptAdmins  = antiLink.exemptAdmins !== false;
        const kickNonAdmins = antiLink.kickNonAdmins === true;

        return sendInteractiveCard(sock, chatId, {
            title: 'حماية الروابط التلقائية.',
            body:
                `✦ هذه المجموعة  ┊  ${onOff(groupEnabled)}\n` +
                `✦ الحالة العامة  ┊  ${onOff(globalEnabled)}\n` +
                `✦ استثناء المشرفين  ┊  ${onOff(exemptAdmins)}\n` +
                `✦ طرد مرسل الرابط  ┊  ${onOff(kickNonAdmins)}`,
            buttons: [
                quickButton(groupEnabled ? '⛔ إيقاف الروابط' : '✅ تشغيل الروابط', groupEnabled ? '.روابط ايقاف' : '.روابط تشغيل'),
                quickButton(kickNonAdmins ? '⛔ إيقاف الطرد' : '🚫 تفعيل الطرد', kickNonAdmins ? '.روابط طرد ايقاف' : '.روابط طرد تشغيل'),
                quickButton('⚙️ الإعدادات', '.اعدادات'),
            ],
            fallbackHint: '• `.روابط تشغيل` / `.روابط ايقاف`\n• `.روابط طرد تشغيل` / `.روابط طرد ايقاف`',
            quoted: msg,
        });
    }

    // .روابط تشغيل / .روابط تفعيل / .روابط on
    if (ON_WORDS.has(sub0) && !sub1) {
        setGroupAntiLink(chatId, true);
        return reply(sock, msg, chatId, '✅ تم تفعيل حماية الروابط في هذه المجموعة.');
    }

    // .روابط ايقاف / .روابط اطفاء / .روابط off
    if (OFF_WORDS.has(sub0) && !sub1) {
        setGroupAntiLink(chatId, false);
        return reply(sock, msg, chatId, '⛔ تم إيقاف حماية الروابط في هذه المجموعة.');
    }

    // .روابط عام تشغيل / .روابط عام ايقاف
    if ((sub0 === 'عام' || sub0 === 'global') && ON_WORDS.has(sub1)) {
        updateProtectionConfig((draft) => {
            if (!draft.antiLink || typeof draft.antiLink !== 'object') draft.antiLink = {};
            draft.antiLink.enabled = true;
        });
        return reply(sock, msg, chatId, '✅ تم تفعيل حماية الروابط عام (لكل المجموعات).');
    }
    if ((sub0 === 'عام' || sub0 === 'global') && OFF_WORDS.has(sub1)) {
        updateProtectionConfig((draft) => {
            if (!draft.antiLink || typeof draft.antiLink !== 'object') draft.antiLink = {};
            draft.antiLink.enabled = false;
        });
        return reply(sock, msg, chatId, '⛔ تم إيقاف حماية الروابط عام (لكل المجموعات).');
    }

    // .روابط طرد تشغيل / .روابط طرد ايقاف
    if (sub0 === 'طرد' && ON_WORDS.has(sub1)) {
        updateProtectionConfig((draft) => {
            if (!draft.antiLink || typeof draft.antiLink !== 'object') draft.antiLink = {};
            draft.antiLink.kickNonAdmins = true;
        });
        return reply(sock, msg, chatId, '✅ تم تفعيل طرد غير المشرفين عند إرسال رابط.');
    }
    if (sub0 === 'طرد' && OFF_WORDS.has(sub1)) {
        updateProtectionConfig((draft) => {
            if (!draft.antiLink || typeof draft.antiLink !== 'object') draft.antiLink = {};
            draft.antiLink.kickNonAdmins = false;
        });
        return reply(sock, msg, chatId, '⛔ تم إيقاف طرد غير المشرفين (حذف الرابط فقط).');
    }

    // أمر غير معروف
    return reply(sock, msg, chatId,
        '❓ أمر غير معروف.\nاستخدم .روابط لعرض الحالة والأوامر المتاحة.');
}

export default { Atheer, execute };
