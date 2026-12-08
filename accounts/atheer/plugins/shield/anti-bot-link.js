// ══════════════════════════════════════════════════════════════════════════════
//  anti-bot-link.js — كاشف وطارد رابطي البوتات/الأجهزة بعد الدخول (Atheer System)
//  - يطرد تلقائياً أي عضو غير مشرف يربط بوت أو جهاز إضافي بعد دخوله القروب.
//  - يستثني الأونر والبوت وجميع مشرفي القروب دائماً (Fail-Safe).
//  - مقاوم تماماً لـ Rate Limit:
//      1) كشف فوري بـ 0ms من بصمة الرسالة أو معرّف الجهاز.
//      2) تجميع فحص النشطين في طلب USync واحد كل 3 ثوان (بحد فحص كل 60 ثانية للعضو).
//      3) مسح دوري خفيف كل 60 ثانية بدفعة واحدة لكل 40 عضو للقروبات المفعّلة فقط.
//  - أوامر سهلة: .طرد_بوت | .مضاد_البوت | .رابط_جهاز
// ══════════════════════════════════════════════════════════════════════════════

import chalk from 'chalk';
import { jidDecode } from '@whiskeysockets/baileys';
import configImport from '../../core/config.js';
import {
    getProtectionConfig,
    updateProtectionConfig,
    getNotifyGroup,
    isAntiBotLinkEnabledForGroup,
    setGroupAntiBotLink,
} from '../../core/protectionConfig.js';
import {
    getCachedGroupMetadata,
    isGroupAdminFast,
    pacedCall,
    normalizePureId,
} from '../../engine/waCache.js';
import { checkUsersLinkedDevices } from './join-guard.js';
import { markNoticed } from '../../core/noticeMark.js';
import { startAtheerLoader, progressBar, sendInteractiveCard, quickButton, kvRow, statusMark } from '../../core/ui.js';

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

// بصمات معرفات رسائل بوتات Baileys الشهيرة
const BOT_MSG_ID_REGEX = /^(?:3EB0[0-9A-F]{12,}|BAE5[0-9A-F]{12,}|B1E[0-9A-F]{13,})$/i;

const USER_CHECK_COOLDOWN_MS = 60_000;
const KICK_COOLDOWN_MS = 20_000;
const BATCH_FLUSH_MS = 3_000;

const lastUserChecked = new Map(); // chatId:pureId -> ts
const recentlyKicked = new Map();  // chatId:pureId -> ts
const pendingBatches = new Map();  // chatId -> { users: Map<pure, { jid, candidates }>, timer }
const activeGroups = new Map();    // chatId -> latest sock ref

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
    const notifyJid = getNotifyGroup();
    if (!notifyJid || !notifyJid.endsWith('@g.us')) return;
    let groupName = groupId;
    try {
        const meta = await getCachedGroupMetadata(sock, groupId);
        if (meta?.subject) groupName = meta.subject;
    } catch {}

    const lines = targets
        .map((t) => `• ${t.pure} (${t.reason})`)
        .join('\n');

    try {
        await pacedCall(
            'notifySend',
            () => sock.sendMessage(notifyJid, {
                text:
                    `🛡️ *مضاد البوتات — طرد رابط جهاز*\n\n` +
                    `🏷️ القروب: ${groupName}\n` +
                    `👤 المطرودون (غير مشرفين):\n${lines}\n` +
                    `🕒 الوقت: ${new Date().toLocaleString('ar-DZ', { hour12: false })}`,
            }),
            { minGapMs: 300 }
        );
    } catch {}
}

async function kickLinkedViolators(sock, chatId, violators) {
    if (!violators.length) return [];

    const now = Date.now();
    const safeToKick = [];
    for (const v of violators) {
        const key = `${chatId}:${v.pure}`;
        const prev = recentlyKicked.get(key);
        if (prev && now - prev < KICK_COOLDOWN_MS) continue;

        if (isBotSelf(sock, v.candidates) || isOwnerCandidate(v.candidates)) continue;

        const { isAdmin, verified } = await isGroupAdminFast(sock, chatId, v.candidates);
        // Fail-safe: لا نطرد أبداً مشرفاً أو عضواً تعذر التحقق من رتبته.
        if (isAdmin || !verified) continue;

        recentlyKicked.set(key, now);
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

function queueUserCheck(sock, chatId, pure, jid, candidates) {
    const now = Date.now();
    const key = `${chatId}:${pure}`;
    const last = lastUserChecked.get(key);
    if (last && now - last < USER_CHECK_COOLDOWN_MS) return;
    lastUserChecked.set(key, now);

    let batch = pendingBatches.get(chatId);
    if (!batch) {
        batch = { users: new Map(), timer: null };
        pendingBatches.set(chatId, batch);
    }
    batch.users.set(pure, { pure, jid, candidates });

    if (!batch.timer) {
        batch.timer = setTimeout(async () => {
            pendingBatches.delete(chatId);
            const entries = [...batch.users.values()];
            if (!entries.length) return;
            if (!isAntiBotLinkEnabledForGroup(chatId)) return;

            const devMap = await checkUsersLinkedDevices(sock, entries.map((e) => e.jid));
            const violators = [];
            for (const entry of entries) {
                const info = devMap.get(entry.pure);
                if (info?.verified && info.hasLinkedDevice) {
                    violators.push({
                        ...entry,
                        reason: `جهاز مرتبط (${info.linkedDevices.join(',')})`,
                    });
                }
            }
            if (violators.length > 0) {
                await kickLinkedViolators(sock, chatId, violators);
            }
        }, BATCH_FLUSH_MS);
    }
}

/* ========================================================================== */
/*          الطبقة 1: الفحص الفوري أثناء نشاط الرسائل (بدون Rate Limit)        */
/* ========================================================================== */

async function messageHandler(sock, msg) {
    const chatId = msg.key?.remoteJid;
    if (!chatId || !chatId.endsWith('@g.us')) return;
    if (msg.key?.fromMe === true) return;
    if (!isAntiBotLinkEnabledForGroup(chatId)) return;

    activeGroups.set(chatId, sock);

    const participant = msg.key.participant || msg.key.participantAlt;
    if (!participant) return;

    const candidates = [msg.key.participant, msg.key.participantAlt].filter(Boolean);
    const pure = normalizePureId(msg.key.participantAlt || participant);
    if (!pure || isOwnerCandidate(candidates) || isBotSelf(sock, candidates)) return;

    // 1) كشف فوري بـ 0ms: هل الرسالة صادرة من جهاز فرعي (device > 0) أو بصمة بوت Baileys؟
    const decoded = jidDecode(participant);
    const msgId = String(msg.key?.id || '');
    const fromSubDevice = decoded && Number(decoded.device || 0) > 0;
    const isBotMsgId = BOT_MSG_ID_REGEX.test(msgId);

    if (fromSubDevice || isBotMsgId) {
        const reason = fromSubDevice
            ? `إرسال من جهاز مرتبط (device ${decoded.device})`
            : `بصمة رسالة بوت (${msgId.slice(0, 4)})`;
        await kickLinkedViolators(sock, chatId, [{ pure, jid: participant, candidates, reason }]);
        return;
    }

    // 2) فحص مجمّع عبر USync للعضو النشط (بحد مرة كل 60 ثانية لكل عضو)
    const queryJid = msg.key.participantAlt?.endsWith('@s.whatsapp.net')
        ? msg.key.participantAlt
        : participant;
    queueUserCheck(sock, chatId, pure, queryJid, candidates);
}

/* ========================================================================== */
/*            الطبقة 2: مسح دوري مجمّع للقروبات المفعّلة (كل 60 ثانية)         */
/* ========================================================================== */

async function scanGroupForLinkedBots(sock, chatId, shouldKick) {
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
        nonAdmins.push({ pure, jid: p.id || jid, queryJid: p.phoneNumber || jid, candidates });
    }

    if (!nonAdmins.length) {
        return { scanned: 0, found: [], kicked: [] };
    }

    const devMap = await checkUsersLinkedDevices(sock, nonAdmins.map((u) => u.queryJid));
    const found = [];
    for (const u of nonAdmins) {
        const info = devMap.get(u.pure);
        if (info?.verified && info.hasLinkedDevice) {
            found.push({
                ...u,
                linkedDevices: info.linkedDevices,
                reason: `جهاز مرتبط (${info.linkedDevices.join(',')})`,
            });
        }
    }

    let kicked = [];
    if (shouldKick && found.length > 0) {
        kicked = await kickLinkedViolators(sock, chatId, found);
    }

    return { scanned: nonAdmins.length, found, kicked };
}

// مؤقت مسح دوري نظيف (يُزال تلقائياً عند إعادة التحميل بـ .حدث)
if (global.__antiBotLinkTimer) {
    clearInterval(global.__antiBotLinkTimer);
    global.__antiBotLinkTimer = null;
}

let sweepInFlight = false;
global.__antiBotLinkTimer = setInterval(async () => {
    if (sweepInFlight || activeGroups.size === 0) return;
    sweepInFlight = true;
    try {
        for (const [chatId, sock] of activeGroups.entries()) {
            if (!isAntiBotLinkEnabledForGroup(chatId)) {
                activeGroups.delete(chatId);
                continue;
            }
            try {
                await scanGroupForLinkedBots(sock, chatId, true);
            } catch {}
        }
    } finally {
        sweepInFlight = false;
    }
}, 60_000);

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

    if (!sub) {
        return sendInteractiveCard(sock, chatId, {
            title: 'طرد رابطي البوتات.',
            body:
                `${kvRow('الحالة هنا', statusMark(enabledHere))}\n` +
                `${kvRow('الحالة العامة', statusMark(cfg.enabled))}`,
            buttons: [
                quickButton(enabledHere ? 'إيقاف الآن' : 'تشغيل الآن', enabledHere ? '.بوتات ايقاف' : '.بوتات تشغيل'),
                quickButton('فحص القروب', '.بوتات فحص'),
                quickButton('كل القروبات', '.بوتات كل'),
            ],
            fallbackHint: '`.بوتات فحص` | `.بوتات كل`',
            quoted: msg,
        });
    }

    if (isOnArg(sub)) {
        setGroupAntiBotLink(chatId, true);
        activeGroups.set(chatId, sock);
        return sock.sendMessage(chatId, {
            text: '✅ تم تفعيل *طرد رابطي البوتات/الأجهزة* في هذا القروب (المشرفون والأونر مستثنون دائماً).',
        }, { quoted: msg });
    }

    if (isOffArg(sub)) {
        setGroupAntiBotLink(chatId, false);
        activeGroups.delete(chatId);
        return sock.sendMessage(chatId, { text: '⛔ تم إيقاف *طرد رابطي البوتات/الأجهزة* في هذا القروب.' }, { quoted: msg });
    }

    if (sub === 'عام') {
        const val = isOnArg(sub2) ? true : (isOffArg(sub2) ? false : !cfg.enabled);
        updateProtectionConfig((c) => {
            if (!c.antiBotLink) c.antiBotLink = {};
            c.antiBotLink.enabled = val;
        });
        if (val) activeGroups.set(chatId, sock);
        return sock.sendMessage(chatId, {
            text: val
                ? '✅ تم تفعيل *طرد رابطي البوتات/الأجهزة* بشكل عام لكل القروبات.'
                : '⛔ تم إيقاف *طرد رابطي البوتات/الأجهزة* بشكل عام.',
        }, { quoted: msg });
    }

    if (sub === 'فحص') {
        const shouldKick = sub2 === 'طرد' || enabledHere;
        const loader = await startAtheerLoader(sock, chatId, 'فحص رابطي البوتات.', 'فحص الأجهزة المرتبطة للأعضاء غير المشرفين', msg, 35);
        try {
            const res = await scanGroupForLinkedBots(sock, chatId, shouldKick);
            if (!res.found.length) {
                return loader.finish(
                    'نتيجة فحص البوتات.',
                    `${progressBar(100)}\n\n✅ *القروب نظيف بالكامل!*\n✦ الأعضاء المفحوصون: \`${res.scanned}\`\n✦ أجهزة/بوتات مرتبطة: \`0\``
                );
            }
            const lines = res.found.slice(0, 20).map((f, i) => `${i + 1}. \`${f.pure}\` — أجهزة: ${f.linkedDevices.join(',')}`).join('\n');
            return loader.finish(
                'نتيجة فحص البوتات.',
                `${progressBar(100)}\n\n✦ الأعضاء المفحوصون: \`${res.scanned}\`\n✦ تم رصد رابطي أجهزة: \`${res.found.length}\`\n✦ تم طردهم: \`${res.kicked.length}\`\n\n${lines}`
            );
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
                    const shouldKick = forceKick || isAntiBotLinkEnabledForGroup(gid);
                    const result = await scanGroupForLinkedBots(sock, gid, shouldKick);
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

export default { Atheer, execute };
