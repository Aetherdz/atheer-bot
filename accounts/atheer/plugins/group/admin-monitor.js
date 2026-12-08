// ══════════════════════════════════════════════════════════════════════════════
//  admin-monitor.js — مراقب صلاحيات المشرفين في كل القروبات (Atheer v2.2)
//  - يرصد أي ترقية أو سحب إشراف في أي قروب يتواجد فيه البوت (حتى لو لم يكن مشرفاً)
//  - يدعم الأرقام (@s.whatsapp.net) و @lid ويوزرات واتساب (@username) للمنفّذ والعضو
//  - يرسل تنبيهاً مختصراً لقروب الإشعارات (أو للأونر تلقائياً إن لم يُحدد قروب)
// ══════════════════════════════════════════════════════════════════════════════

import chalk from 'chalk';
import { getCachedGroupMetadata, getCachedInviteCode, pacedCall } from '../../engine/waCache.js';
import { getProtectionConfig, updateProtectionConfig, getNotifyGroup } from '../../core/protectionConfig.js';
import { resolveIdentity, isBotIdentity, resolveAlertTarget } from '../../core/identity.js';
import { sendInteractiveCard, quickButton, atheerCard } from '../../core/ui.js';

if (!global.groupEvHandlers) global.groupEvHandlers = [];

const handler = async (sock, update) => {
    try {
        const prot = getProtectionConfig();
        if (prot?.adminMonitor?.enabled === false) return;

        const notifyJid = resolveAlertTarget(sock);
        if (!notifyJid) return;

        const {
            participants: rawParticipants,
            action,
            author,
            authorPn,
            authorUsername,
        } = update || {};
        const groupId = update?.id;
        if (!groupId || !String(groupId).endsWith('@g.us')) return;
        if (action !== 'promote' && action !== 'demote') return;

        const participants = Array.isArray(rawParticipants) ? rawParticipants : [];
        if (!participants.length) return;

        let metadata = null;
        let groupName = groupId;
        try {
            metadata = await getCachedGroupMetadata(sock, groupId);
            if (metadata?.subject) groupName = metadata.subject;
        } catch {}

        const authorInfo = resolveIdentity(author, metadata, {
            pn: authorPn,
            username: authorUsername,
        });

        // تجاهل التعديلات التي نفذها البوت نفسه (بالرقم أو بالـ LID)
        if (isBotIdentity(sock, authorInfo)) return;

        let inviteLine = '';
        try {
            const inviteCode = await getCachedInviteCode(sock, groupId);
            if (inviteCode) inviteLine = `\nالرابط: https://chat.whatsapp.com/${inviteCode}`;
        } catch {}

        const isPromote = action === 'promote';
        const title = isPromote ? 'ترقية مشرف.' : 'سحب إشراف.';
        const timeStr = new Date().toLocaleString('ar-DZ', { hour12: false });

        for (const target of participants) {
            const targetInfo = resolveIdentity(target, metadata);
            const mentions = [...new Set([targetInfo.mentionJid, authorInfo.mentionJid].filter(Boolean))];

            const body =
                `القروب: ${groupName}\n` +
                `العضو: ${targetInfo.label}\n` +
                `المنفّذ: ${authorInfo.label}\n` +
                `الوقت: ${timeStr}` +
                inviteLine;

            await pacedCall('adminAlert', () => sock.sendMessage(notifyJid, {
                text: atheerCard(title, body),
                ...(mentions.length ? { mentions } : {}),
            }), { minGapMs: 250 });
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
        description: 'مراقبة ترقية وسحب المشرفين في كل القروبات',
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
        const notifyGroup = getNotifyGroup();
        const targetLabel = notifyGroup ? 'قروب الإشعارات' : 'الأونر (تلقائي)';

        await sendInteractiveCard(sock, chatId, {
            title: 'مراقب المشرفين.',
            body:
                `الحالة: ${enabled ? 'مفعّل (كل القروبات)' : 'متوقف'}\n` +
                `التنبيهات: ${targetLabel}`,
            buttons: [
                quickButton(enabled ? 'إيقاف الآن' : 'تشغيل الآن', enabled ? '.مراقب ايقاف' : '.مراقب تشغيل'),
                quickButton('الإعدادات', '.اعدادات'),
            ],
            fallbackHint: '`.مراقب تشغيل` | `.مراقب ايقاف`',
            quoted: msg,
        });
    },
};
