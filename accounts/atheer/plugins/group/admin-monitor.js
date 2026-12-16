// ══════════════════════════════════════════════════════════════════════════════
//  admin-monitor.js — مراقب صلاحيات المشرفين في كل القروبات (Atheer v2.2)
//  - يرصد أي ترقية أو سحب إشراف في أي قروب يتواجد فيه البوت (حتى لو لم يكن مشرفاً)
//  - يدعم الأرقام (@s.whatsapp.net) و @lid ويوزرات واتساب (@username) للمنفّذ والعضو
//  - يرسل تنبيهاً مختصراً لقروب الإشعارات (أو للأونر تلقائياً إن لم يُحدد قروب)
// ══════════════════════════════════════════════════════════════════════════════

import chalk from 'chalk';
import { getCachedGroupMetadata, getCachedInviteCode } from '../../engine/waCache.js';
import { getProtectionConfig, updateProtectionConfig, getNotifyGroup, getNotifyTarget } from '../../core/protectionConfig.js';
import { resolveIdentityAsync, isBotIdentity } from '../../core/identity.js';
import { formatMention } from '../../core/mentions.js';
import { sendRoutedAlert } from '../../core/notifyRouter.js';
import { wasNoticed } from '../../core/noticeMark.js';
import { sendInteractiveCard, quickButton, atheerCard, kvRow, statusMark } from '../../core/ui.js';

if (!global.groupEvHandlers) global.groupEvHandlers = [];

const MONITOR_ACTIONS = new Set(['promote', 'demote', 'remove']);

// مفاتيح هوية موحّدة (أرقام/LID/يوزر) لمقارنة العضو بالمنفّذ
function identityKeySet(info) {
    const keys = new Set();
    const add = (value) => {
        if (!value) return;
        const pure = String(value).split('@')[0].split(':')[0];
        if (pure) keys.add(pure);
    };
    add(info?.pureId);
    add(info?.pnJid);
    add(info?.lidJid);
    for (const alias of info?.aliases || []) add(alias);
    for (const digit of info?.digits || []) add(digit);
    return keys;
}

function sameIdentity(a, b) {
    if (!a || !b) return false;
    const keysA = identityKeySet(a);
    if (!keysA.size) return false;
    for (const key of identityKeySet(b)) {
        if (keysA.has(key)) return true;
    }
    return false;
}

const handler = async (sock, update) => {
    try {
        const prot = getProtectionConfig();
        if (prot?.adminMonitor?.enabled === false) return;

        const {
            participants: rawParticipants,
            action,
            author,
            authorPn,
            authorUsername,
        } = update || {};
        const groupId = update?.id;
        if (!groupId || !String(groupId).endsWith('@g.us')) return;

        const actionLower = String(action || '').toLowerCase();
        if (!MONITOR_ACTIONS.has(actionLower)) return;

        const participants = Array.isArray(rawParticipants) ? rawParticipants : [];
        if (!participants.length) return;

        let metadata = null;
        let groupName = groupId;
        try {
            metadata = await getCachedGroupMetadata(sock, groupId);
            if (metadata?.subject) groupName = metadata.subject;
        } catch {}

        const authorInfo = await resolveIdentityAsync(sock, groupId, author, metadata, {
            pn: authorPn,
            username: authorUsername,
        });

        // تجاهل التعديلات التي نفذها البوت نفسه (بالرقم أو بالـ LID)
        if (isBotIdentity(sock, authorInfo)) return;

        const hasAuthor = Boolean(
            authorInfo?.pureId || authorInfo?.pnJid || authorInfo?.lidJid || authorInfo?.username
        );

        let inviteLine = '';
        try {
            const inviteCode = await getCachedInviteCode(sock, groupId);
            if (inviteCode) inviteLine = kvRow('الرابط', `https://chat.whatsapp.com/${inviteCode}`);
        } catch {}

        const title = actionLower === 'promote'
            ? 'ترقية مشرف.'
            : actionLower === 'demote'
                ? 'سحب إشراف.'
                : 'إخراج عضو.';
        const timeStr = new Date().toLocaleString('ar-DZ', { hour12: false });

        for (const target of participants) {
            const targetInfo = await resolveIdentityAsync(sock, groupId, target, metadata);
            const targetKnown = Boolean(
                targetInfo?.pureId || targetInfo?.pnJid || targetInfo?.lidJid || targetInfo?.username
            );
            if (!targetKnown) continue;

            if (actionLower === 'remove') {
                // خروج تطوعي: العضو نفسه هو المنفّذ — لا تنبيه
                if (!hasAuthor || sameIdentity(targetInfo, authorInfo)) continue;
                // طرد مُعلَن مسبقاً (جهات الاتصال / رابط البوت) — لا نكرّر التنبيه
                if (wasNoticed(groupId, targetInfo.aliases, targetInfo.digits, targetInfo.pureId)) continue;
            }

            // التنبيه يذهب لقروب الإشعارات لا لقروب الحدث: نبني المنشن لوجهته.
            const targetWho = formatMention(targetInfo, { inGroup: true, addressingMode: 'pn' });
            const authorWho = formatMention(authorInfo, { inGroup: true, addressingMode: 'pn' });
            const mentions = [...new Set([...targetWho.mentions, ...authorWho.mentions])];

            const body = [
                kvRow('القروب', groupName),
                kvRow('العضو', targetWho.label),
                kvRow('المنفّذ', authorWho.label),
                kvRow('الوقت', timeStr),
                inviteLine,
            ].filter(Boolean).join('\n');

            await sendRoutedAlert(sock, groupId, {
                text: atheerCard(title, body),
                ...(mentions.length ? { mentions } : {}),
            });
        }
    } catch (err) {
        console.error(chalk.red('[ADMIN MONITOR ERROR]'), err?.message);
    }
};

// تسجيل آمن بالوسم — يصمد أمام أمر .حدث بدون تكرار
handler.__pluginTag = 'admin-monitor';
global.groupEvHandlers = global.groupEvHandlers.filter((h) => h.__pluginTag !== 'admin-monitor');
global.groupEvHandlers.push(handler);

console.log(chalk.green('✅ [ADMIN MONITOR] registered successfully'));

export default {
    Atheer: {
        command: ['مراقب', 'المراقب'],
        description: 'مراقبة ترقية وسحب المشرفين وإخراج الأعضاء في كل القروبات',
        elite: 'on',
    },
    execute: async ({ sock, msg, args }) => {
        const chatId = msg.key.remoteJid;
        const sub = (args?.[0] || '').trim().toLowerCase();

        if (['تشغيل', 'تفعيل', 'on', '1'].includes(sub)) {
            updateProtectionConfig((c) => {
                if (!c.adminMonitor) c.adminMonitor = {};
                c.adminMonitor.enabled = true;
            });
            return sock.sendMessage(chatId, { text: atheerCard('مراقب المشرفين.', 'تم تشغيل مراقبة الإشراف في كل القروبات.') }, { quoted: msg });
        }
        if (['ايقاف', 'اطفاء', 'off', '0'].includes(sub)) {
            updateProtectionConfig((c) => {
                if (!c.adminMonitor) c.adminMonitor = {};
                c.adminMonitor.enabled = false;
            });
            return sock.sendMessage(chatId, { text: atheerCard('مراقب المشرفين.', 'تم إيقاف مراقبة الإشراف.') }, { quoted: msg });
        }

        const prot = getProtectionConfig();
        const enabled = prot?.adminMonitor?.enabled !== false;
        const notifyGroup = getNotifyTarget() || getNotifyGroup();
        const targetLabel = notifyGroup ? 'وجهة الإشعارات المحددة' : 'الأونر (تلقائي)';

        await sendInteractiveCard(sock, chatId, {
            title: 'مراقب المشرفين.',
            body: `${kvRow('الحالة', statusMark(enabled, 'مفعّل (كل القروبات)'))}\n${kvRow('التنبيهات', targetLabel)}`,
            buttons: [
                quickButton(enabled ? 'إيقاف الآن' : 'تشغيل الآن', enabled ? '.مراقب ايقاف' : '.مراقب تشغيل'),
                quickButton('الإعدادات', '.اعدادات'),
            ],
            fallbackHint: '`.مراقب تشغيل` | `.مراقب ايقاف`',
            quoted: msg,
        });
    },
};
