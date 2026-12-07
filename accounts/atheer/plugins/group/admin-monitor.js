// ========== مراقب صلاحيات المشرفين ==========

import chalk from 'chalk';
import { getCachedGroupMetadata, getCachedInviteCode } from '../../engine/waCache.js';
import { getProtectionConfig, getNotifyGroup } from '../../core/protectionConfig.js';
import { sendInteractiveCard, quickButton } from '../../core/ui.js';

let warnedMissingNotifyGroup = false;

if (!global.groupEvHandlers) global.groupEvHandlers = [];

// استخراج JID آمن من string أو object
const rawOf = (value) => {
    if (!value) return "غير معروف";
    if (typeof value === "string") return value;
    return value.phoneNumber || value.id || value.jid || value.lid || "غير معروف";
};

const handler = async (sock, update) => {
    try {
        // احترام الإعدادات الحيّة
        const prot = getProtectionConfig();
        if (prot?.adminMonitor?.enabled === false) return;

        // مجموعة الإشعارات الديناميكية (من protection.json — بدون hardcode)
        const notifyJid = getNotifyGroup();
        if (!notifyJid) {
            if (!warnedMissingNotifyGroup) {
                warnedMissingNotifyGroup = true;
                console.log(chalk.yellow(
                    "[ADMIN MONITOR] ⚠️ لم يتم تحديد مجموعة إشعارات (notifyGroup). الإشعارات معطلة حتى يتم ضبطها."
                ));
            }
            return;
        }

        console.log(chalk.bgYellow.black(" [ADMIN MONITOR] "), "update:", JSON.stringify(update));

        const { participants: rawParticipants, action, author } = update || {};
        const groupId = update?.id;
        const participants = Array.isArray(rawParticipants) ? rawParticipants : [];

        if (action !== "promote" && action !== "demote") {
            console.log(chalk.gray(`[ADMIN MONITOR] action ignored: ${action}`));
            return;
        }

        const botNum = (sock.user?.id || "").split(":")[0];

        // ✅ author قد يكون object أو string أو null
        const authorRaw = rawOf(author);

        // جلب اسم الجروب + رابطه + حل lid للـ author (من الكاش — بدون طلبات متكررة)
        let groupName = groupId;
        let authorPn = authorRaw;
        let metadata = null;

        try {
            metadata = await getCachedGroupMetadata(sock, groupId);
            if (metadata?.subject) groupName = metadata.subject;
        } catch (e) {
            console.log(chalk.gray(`[ADMIN MONITOR] metadata unavailable: ${e?.message}`));
        }

        // لو author جاء @lid — دور عليه في participants
        if (authorRaw.endsWith("@lid") && Array.isArray(metadata?.participants)) {
            const found = metadata.participants.find(
                (p) => p?.id === authorRaw || p?.lidJid === authorRaw || p?.lid === authorRaw
            );
            if (found?.id?.endsWith("@s.whatsapp.net")) {
                authorPn = found.id;
            } else if (found?.phoneNumber) {
                authorPn = found.phoneNumber;
            }
        }

        // رابط الجروب من الكاش — بدون أي رابط وهمي
        let inviteCode = null;
        try {
            inviteCode = await getCachedInviteCode(sock, groupId);
        } catch (e) {
            console.log(chalk.gray(`[ADMIN MONITOR] invite code unavailable: ${e?.message}`));
        }

        const groupLink = inviteCode
            ? `https://chat.whatsapp.com/${inviteCode}`
            : `غير متاح (البوت ليس مشرفاً) - ID: ${groupId}`;

        const authorNum = String(authorPn).split("@")[0];

        // لو البوت هو المنفذ → تجاهل
        if (botNum && authorNum === botNum) return;

        const isPromote  = action === "promote";
        const emoji      = isPromote ? "⬆️" : "⬇️";
        const actionText = isPromote ? "تمت ترقيته مشرفاً" : "تم سحب إشرافه";
        const label      = isPromote ? "🟢 ترقية مشرف" : "🔴 إزالة إشراف";

        for (const target of participants) {
            // ✅ target قد يكون object أو string
            const targetPn = rawOf(target);
            const targetNum = String(targetPn).split("@")[0];

            // ✅ mentions لازم تكون @s.whatsapp.net فقط — ما يقبل @lid
            const toMention = (jid) => {
                if (!jid || jid === "غير معروف") return null;
                if (jid.endsWith("@s.whatsapp.net")) return jid;
                if (jid.endsWith("@lid")) return null; // تجاهل lid
                return null;
            };

            const mentions = [toMention(targetPn), toMention(authorPn)].filter(Boolean);

            const msgText =
`${emoji} ${label}

🏷️ الجروب  : ${groupName}
👤 العضو   : @${targetNum}  ← ${actionText}
🧩 المنفّذ  : @${authorNum}
🕐 الوقت   : ${new Date().toLocaleString('ar-DZ', { hour12: false })}

🌿 .ৎ˚₊‧ *⏤͟͟͞͞✧⸾ ⁽ 🜸 ₎ رابــط الجـروب 🗞️𓏲 ࣪₊*
\`\`\`『 ${groupLink} 』\`\`\``;

            console.log(chalk.green(`[ADMIN MONITOR] sending... mentions: ${JSON.stringify(mentions)}`));

            await sock.sendMessage(notifyJid, {
                text: msgText,
                mentions
            });

            console.log(chalk.green(`[ADMIN MONITOR] ✅ sent!`));
        }

    } catch (err) {
        console.error(chalk.red("[ADMIN MONITOR ERROR]"), err?.message, err?.stack);
    }
};

// ✅ تسجيل بنظام الوسم — يصمد أمام أمر "حدث" ويعيد التحميل بدون تكرار
handler.__pluginTag = 'admin-monitor';
global.groupEvHandlers = global.groupEvHandlers.filter(h => h.__pluginTag !== 'admin-monitor');
global.groupEvHandlers.push(handler);

console.log(chalk.green("✅ [ADMIN MONITOR] registered successfully"));

export default {
    Atheer: {
        command: "مراقب",
        description: "يعرض حالة مراقبة صلاحيات المشرفين",
        elite: "on",
    },
    execute: async ({ sock, msg }) => {
        const chatId = msg.key.remoteJid;
        const count  = global.groupEvHandlers?.length ?? 0;
        const prot = getProtectionConfig();
        const monitorEnabled = prot?.adminMonitor?.enabled !== false;
        const notifyJid = getNotifyGroup();

        await sendInteractiveCard(sock, chatId, {
            title: 'مراقب صلاحيات المشرفين.',
            body:
                `✦ الحالة  ┊  ${monitorEnabled ? '✅ مفعّل' : '⛔ متوقف'}\n` +
                `✦ ترقية وسحب المشرفين  ┊  ✅ نشط\n` +
                `✦ معالجات مسجّلة  ┊  \`${count}\`\n` +
                `✦ قروب الإشعارات  ┊  \`${notifyJid || 'غير محدد'}\``,
            buttons: [
                quickButton('⚙️ الإعدادات', '.اعدادات'),
                quickButton('⚡ فحص النظام', '.فحص'),
            ],
            quoted: msg,
        });
    }
};
