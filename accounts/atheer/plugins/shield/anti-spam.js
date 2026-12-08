// ══════════════════════════════════════════════════════════════════════════════
//  anti-spam.js — مضاد السبام والإغراق والتعليق بقفل تلقائي 15 ثانية (Atheer v2.1)
//  - .سبام تشغيل / .سبام ايقاف : تفعيل أو إيقاف الحماية في القروب الحالي
//  - عند إرسال عضو (غير مشرف) أكثر من 5 رسائل خلال 5 ثوانٍ (باستثناء جهات الاتصال):
//      1) يحذف رسائل السبام فوراً.
//      2) يقفل الشات تلقائياً لمدة 15 ثانية ثم يعيد فتحه تلقائياً!
//  - كما يحذف رسائل التعليق الثقيلة (Anti-Virtex > 4000 حرف أو رموز خفية) فوراً.
// ══════════════════════════════════════════════════════════════════════════════

import chalk from 'chalk';
import configImport from '../../core/config.js';
import {
    getProtectionConfig,
    updateProtectionConfig,
    isAntiSpamEnabledForGroup,
    setGroupAntiSpam,
} from '../../core/protectionConfig.js';
import {
    isGroupAdminFast,
    prewarmGroupMetadata,
    pacedCall,
    normalizePureId,
} from '../../engine/waCache.js';
import { atheerCard, quickButton, sendInteractiveCard, kvRow, statusMark, noteBlock } from '../../core/ui.js';

const OWNER_NUMBER = configImport?.owner
    ? String(configImport.owner).replace(/\D/g, '')
    : '';

const Atheer = {
    command:     ['سبام', 'اغراق', 'مضاد_السبام'],
    description: 'قفل الشات تلقائياً 15 ثانية عند إرسال أكثر من 5 رسائل سبام + منع رسائل التعليق',
    elite:       'on',
    group:       true,
    prv:         false,
    lock:        'off',
};

const WRAPPERS = [
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
];

function unwrap(message) {
    let cur = message;
    for (let i = 0; i < 5; i++) {
        if (!cur || typeof cur !== 'object') break;
        let next = null;
        for (const w of WRAPPERS) {
            if (cur[w]?.message) { next = cur[w].message; break; }
        }
        if (!next) break;
        cur = next;
    }
    return cur;
}

function isContactMsg(msg) {
    const m = unwrap(msg?.message);
    if (!m) return false;
    if (m.contactMessage || m.contactsArrayMessage) return true;
    const doc = m.documentMessage;
    return !!(doc && (/vcard/i.test(String(doc.mimetype || '')) || /\.vcf$/i.test(String(doc.fileName || ''))));
}

// كشف رسائل التعليق الثقيلة (Virtex / Crash Text)
const INVISIBLE_CRASH_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\u061C\uFEFF]/g;
function isVirtexCrashMessage(msg) {
    const m = unwrap(msg?.message);
    if (!m) return false;
    const text =
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        '';
    if (!text) return false;
    if (text.length >= 4000) return true;
    const invisibleHits = text.match(INVISIBLE_CRASH_REGEX);
    return !!(invisibleHits && invisibleHits.length >= 150);
}

// تتبع نافذة الرسائل لكل عضو في كل قروب: `${chatId}:${pureId}` -> [{ ts, key }]
const burstTracker = new Map();
// منع تداخل مؤقتات القفل المؤقت لنفس القروب: chatId -> unlockTimer
const activeTempLocks = new Map();

async function lockChatTemporarily(sock, chatId, lockSec, reasonText, senderPure) {
    if (activeTempLocks.has(chatId)) return; // مقفول مؤقتاً بالفعل

    try {
        await pacedCall('groupSetting', () => sock.groupSettingUpdate(chatId, 'announcement'), { minGapMs: 200 });
    } catch (err) {
        console.log(chalk.yellow(`[ANTI-SPAM] تعذر قفل القروب ${chatId}: ${err?.message || err}`));
        return;
    }

    await sock.sendMessage(chatId, {
        text: atheerCard(
            'حماية السبام والإغراق.',
            `🔒 *تم قفل الشات مؤقتاً لمدة ${lockSec} ثانية*\n✦ السبب: ${reasonText}\n✦ المرسل: \`${senderPure}\`\n\n⏳ _سيُعاد فتح الشات تلقائياً بعد ${lockSec} ثانية._`
        ),
    }).catch(() => {});

    const timer = setTimeout(async () => {
        activeTempLocks.delete(chatId);
        try {
            await pacedCall('groupSetting', () => sock.groupSettingUpdate(chatId, 'not_announcement'), { minGapMs: 200 });
            await sock.sendMessage(chatId, {
                text: atheerCard('انتهى القفل المؤقت.', '🔓 *تم إعادة فتح الشات للجميع.*\nيرجى تجنب السبام والتكرار.'),
            }).catch(() => {});
        } catch (err) {
            console.log(chalk.yellow(`[ANTI-SPAM] تعذر إعادة فتح القروب ${chatId}: ${err?.message || err}`));
        }
    }, lockSec * 1000);

    if (typeof timer.unref === 'function') timer.unref();
    activeTempLocks.set(chatId, timer);
}

async function spamHandler(sock, msg) {
    const chatId = msg.key?.remoteJid;
    if (!chatId || !chatId.endsWith('@g.us')) return;
    if (msg.key?.fromMe === true) return;
    if (!isAntiSpamEnabledForGroup(chatId)) return;

    // جهات الاتصال يتولاها anti-contact.js بالطرد الفوري — لا نكرر العمل
    if (isContactMsg(msg)) return;

    try { prewarmGroupMetadata(sock, chatId); } catch {}

    const senderRaw = msg.key.participant || msg.key.participantAlt;
    if (!senderRaw) return;
    const candidates = [msg.key.participant, msg.key.participantAlt].filter(Boolean);
    const pure = normalizePureId(msg.key.participantAlt || senderRaw);
    if (!pure) return;

    if (OWNER_NUMBER && candidates.some((c) => normalizePureId(c) === OWNER_NUMBER)) return;

    const cfg = getProtectionConfig().antiSpam || {};
    const maxMessages = Number(cfg.maxMessages) > 1 ? Number(cfg.maxMessages) : 5;
    const windowMs = (Number(cfg.windowSec) > 0 ? Number(cfg.windowSec) : 5) * 1000;
    const lockSec = Number(cfg.lockSec) > 0 ? Number(cfg.lockSec) : 15;
    const checkVirtex = cfg.antiVirtex !== false;
    const exemptAdmins = cfg.exemptAdmins !== false;

    const isCrash = checkVirtex && isVirtexCrashMessage(msg);

    const key = `${chatId}:${pure}`;
    const now = Date.now();
    const list = (burstTracker.get(key) || []).filter((e) => now - e.ts <= windowMs);
    list.push({ ts: now, msgKey: msg.key });
    burstTracker.set(key, list);

    // تنظيف خفيف للذاكرة
    if (burstTracker.size > 1500) {
        for (const [k, arr] of burstTracker.entries()) {
            if (!arr.length || now - arr[arr.length - 1].ts > windowMs * 2) burstTracker.delete(k);
        }
    }

    const isFlood = list.length > maxMessages;
    if (!isCrash && !isFlood) return;

    // التحقق من استثناء المشرفين بـ O(1) قبل أي إجراء
    if (exemptAdmins) {
        const { isAdmin, verified } = await isGroupAdminFast(sock, chatId, candidates);
        if (isAdmin || !verified) {
            burstTracker.delete(key);
            return;
        }
    }

    // حذف الرسالة أو الدفعة فوراً
    const keysToDelete = isCrash ? [msg.key] : list.map((e) => e.msgKey);
    burstTracker.delete(key);

    for (const delKey of keysToDelete) {
        sock.sendMessage(chatId, {
            delete: {
                remoteJid: chatId,
                id: delKey.id,
                participant: delKey.participant || senderRaw,
                fromMe: false,
            },
        }).catch(() => {});
    }

    const reason = isCrash
        ? 'إرسال رسالة تعليق ثقيلة (Virtex)'
        : `إرسال أكثر من ${maxMessages} رسائل متتالية (سبام)`;

    await lockChatTemporarily(sock, chatId, lockSec, reason, pure);
}

if (!global.messageEvHandlers) global.messageEvHandlers = [];
spamHandler.__pluginTag = 'anti-spam';
global.messageEvHandlers = global.messageEvHandlers.filter((h) => h.__pluginTag !== 'anti-spam');
global.messageEvHandlers.push(spamHandler);

const isOn = (s) => ['تشغيل', 'تفعيل', 'on', '1'].includes(s);
const isOff = (s) => ['ايقاف', 'إيقاف', 'اطفاء', 'off', '0'].includes(s);
async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const sub = (args[0] || '').trim().toLowerCase();
    const sub2 = (args[1] || '').trim().toLowerCase();
    const cfg = getProtectionConfig().antiSpam || {};
    const enabledHere = isAntiSpamEnabledForGroup(chatId);

    if (isOn(sub)) {
        setGroupAntiSpam(chatId, true);
        return sock.sendMessage(chatId, {
            text: atheerCard(
                'مضاد السبام والإغراق.',
                `✓ *تم تشغيل مضاد السبام في هذا القروب.*\n✦ الحد: أكثر من \`${cfg.maxMessages || 5}\` رسائل ← قفل الشات \`${cfg.lockSec || 15}\` ثانية تلقائياً.\n✦ المشرفون والأونر مستثنون دائماً.`
            ),
        }, { quoted: msg });
    }

    if (isOff(sub)) {
        setGroupAntiSpam(chatId, false);
        return sock.sendMessage(chatId, {
            text: atheerCard('مضاد السبام والإغراق.', '⛔ *تم إيقاف مضاد السبام في هذا القروب.*'),
        }, { quoted: msg });
    }

    if (sub === 'حد') {
        const n = parseInt(sub2, 10);
        if (!Number.isFinite(n) || n < 3 || n > 20) {
            return sock.sendMessage(chatId, { text: atheerCard('ضبط حد السبام.', 'مثال: `.سبام حد 5` (من 3 إلى 20 رسالة).') }, { quoted: msg });
        }
        updateProtectionConfig((c) => { c.antiSpam.maxMessages = n; });
        return sock.sendMessage(chatId, { text: atheerCard('ضبط حد السبام.', `✓ تم ضبط حد السبام على *أكثر من ${n} رسائل*.`) }, { quoted: msg });
    }

    if (sub === 'وقت') {
        const s = parseInt(sub2, 10);
        if (!Number.isFinite(s) || s < 5 || s > 120) {
            return sock.sendMessage(chatId, { text: atheerCard('ضبط مدة القفل.', 'مثال: `.سبام وقت 15` (من 5 إلى 120 ثانية).') }, { quoted: msg });
        }
        updateProtectionConfig((c) => { c.antiSpam.lockSec = s; });
        return sock.sendMessage(chatId, { text: atheerCard('ضبط مدة القفل.', `✓ تم ضبط مدة القفل المؤقت على *${s} ثانية*.`) }, { quoted: msg });
    }

    const body = [
        kvRow('الحماية هنا', `${statusMark(enabledHere)} ${enabledHere ? 'مفعّل' : 'متوقف'}`),
        kvRow('حد الرسائل', `${cfg.maxMessages || 5} رسائل`),
        kvRow('مدة القفل', `${cfg.lockSec || 15} ثانية`),
    ].join('\n') + noteBlock('المشرفون والأونر مستثنون دائمًا.');

    await sendInteractiveCard(sock, chatId, {
        title: 'مضاد السبام.',
        body,
        buttons: [
            quickButton(enabledHere ? 'إيقاف الآن' : 'تشغيل الآن', enabledHere ? '.سبام ايقاف' : '.سبام تشغيل'),
            quickButton('الإعدادات', '.اعدادات'),
        ],
        fallbackHint: '`.سبام تشغيل` | `.سبام ايقاف` | `.سبام حد 5` | `.سبام وقت 15`',
        quoted: msg,
    });
}

export default { Atheer, execute };
