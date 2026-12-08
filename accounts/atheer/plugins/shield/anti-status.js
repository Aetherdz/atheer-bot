// ══════════════════════════════════════════════════════════════════════════════
//  anti-status.js — حذف حالات القروب (Group Status V2) تلقائياً (Atheer v2.1)
//  - يعمل عبر sock.deleteGroupStatus في toxic-baileys مع تراجع آمن للحذف العادي.
//  - يستثني الأونر والبوت ومشرفي القروب دائماً (Fail-Safe).
//  - الأوامر: .حالات تشغيل / .حالات ايقاف / .حالات عام تشغيل/ايقاف
// ══════════════════════════════════════════════════════════════════════════════

import configImport from '../../core/config.js';
import {
    getProtectionConfig,
    updateProtectionConfig,
    isAntiStatusEnabledForGroup,
    setGroupAntiStatus,
} from '../../core/protectionConfig.js';
import {
    isGroupAdminFast,
    prewarmGroupMetadata,
    normalizePureId,
} from '../../engine/waCache.js';
import { atheerCard, quickButton, sendInteractiveCard, kvRow, statusMark, noteBlock } from '../../core/ui.js';

const OWNER_NUMBER = configImport?.owner
    ? String(configImport.owner).replace(/\D/g, '')
    : '';

const Atheer = {
    command:     ['حالات', 'حذف_الحالات', 'منع_الحالات'],
    description: 'يحذف حالات القروب (Group Status) من الأعضاء تلقائياً ويستثني المشرفين',
    elite:       'on',
    group:       true,
    prv:         false,
    lock:        'off',
};

function isGroupStatusMsg(msg) {
    const m = msg?.message;
    if (!m) return false;
    if (m.groupStatusMessage || m.groupStatusMessageV2) return true;
    const inner = m.ephemeralMessage?.message || m;
    if (inner?.groupStatusMessage || inner?.groupStatusMessageV2) return true;
    for (const val of Object.values(inner || {})) {
        if (val && typeof val === 'object' && val.contextInfo?.isGroupStatus === true) {
            return true;
        }
    }
    return false;
}

async function statusHandler(sock, msg) {
    const chatId = msg.key?.remoteJid;
    if (!chatId || !chatId.endsWith('@g.us')) return;
    if (msg.key?.fromMe === true) return;
    if (!isGroupStatusMsg(msg)) return;
    if (!isAntiStatusEnabledForGroup(chatId)) return;

    try { prewarmGroupMetadata(sock, chatId); } catch {}

    const senderRaw = msg.key.participant || msg.key.participantAlt;
    if (!senderRaw) return;
    const candidates = [msg.key.participant, msg.key.participantAlt].filter(Boolean);

    if (OWNER_NUMBER && candidates.some((c) => normalizePureId(c) === OWNER_NUMBER)) return;

    const cfg = getProtectionConfig().antiStatus || {};
    if (cfg.exemptAdmins !== false) {
        const { isAdmin, verified } = await isGroupAdminFast(sock, chatId, candidates);
        if (isAdmin || !verified) return;
    }

    // حذف حالة القروب عبر toxic-baileys deleteGroupStatus مع تراجع آمن
    let deleted = false;
    if (typeof sock.deleteGroupStatus === 'function') {
        try {
            await sock.deleteGroupStatus(chatId, {
                id: msg.key.id,
                participant: msg.key.participant || senderRaw,
            });
            deleted = true;
        } catch {}
    }

    if (!deleted) {
        await sock.sendMessage(chatId, {
            delete: {
                remoteJid: chatId,
                id: msg.key.id,
                participant: msg.key.participant || senderRaw,
                fromMe: false,
            },
        }).catch(() => {});
    }
}

if (!global.messageEvHandlers) global.messageEvHandlers = [];
statusHandler.__pluginTag = 'anti-status';
global.messageEvHandlers = global.messageEvHandlers.filter((h) => h.__pluginTag !== 'anti-status');
global.messageEvHandlers.push(statusHandler);

const isOn = (s) => ['تشغيل', 'تفعيل', 'on', '1'].includes(s);
const isOff = (s) => ['ايقاف', 'إيقاف', 'اطفاء', 'off', '0'].includes(s);
async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const sub = (args[0] || '').trim().toLowerCase();
    const sub2 = (args[1] || '').trim().toLowerCase();
    const enabledHere = isAntiStatusEnabledForGroup(chatId);
    const cfg = getProtectionConfig().antiStatus || {};

    if (isOn(sub)) {
        setGroupAntiStatus(chatId, true);
        return sock.sendMessage(chatId, {
            text: atheerCard('منع حالات القروب.', '✓ *تم تفعيل حذف حالات القروب تلقائياً في هذا القروب* (المشرفون والأونر مستثنون).'),
        }, { quoted: msg });
    }

    if (isOff(sub)) {
        setGroupAntiStatus(chatId, false);
        return sock.sendMessage(chatId, {
            text: atheerCard('منع حالات القروب.', '⛔ *تم إيقاف حذف حالات القروب في هذا القروب.*'),
        }, { quoted: msg });
    }

    if (sub === 'عام') {
        const val = isOn(sub2) ? true : (isOff(sub2) ? false : !cfg.enabled);
        updateProtectionConfig((c) => { c.antiStatus.enabled = val; });
        return sock.sendMessage(chatId, {
            text: atheerCard('منع حالات القروب.', val ? '✓ *تم تفعيل منع حالات القروب بشكل عام.*' : '✕ *تم إيقاف منع حالات القروب بشكل عام.*'),
        }, { quoted: msg });
    }

    await sendInteractiveCard(sock, chatId, {
        title: 'حذف حالات القروب.',
        body: [
            kvRow('الحماية هنا', `${statusMark(enabledHere)} ${enabledHere ? 'مفعّل' : 'متوقف'}`),
            kvRow('الحالة العامة', `${statusMark(cfg.enabled)} ${cfg.enabled ? 'مفعّل' : 'متوقف'}`),
        ].join('\n') + noteBlock('المشرفون والأونر مستثنون دائمًا.'),
        buttons: [
            quickButton(enabledHere ? 'إيقاف الآن' : 'تشغيل الآن', enabledHere ? '.حالات ايقاف' : '.حالات تشغيل'),
            quickButton('الإعدادات', '.اعدادات'),
        ],
        fallbackHint: '`.حالات تشغيل` | `.حالات ايقاف` | `.حالات عام`',
        quoted: msg,
    });
}

export default { Atheer, execute };
