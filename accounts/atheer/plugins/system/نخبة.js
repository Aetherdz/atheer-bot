// ══════════════════════════════════════════════════════════════════════════════
//  نخبة.js — إدارة قائمة النخبة (Atheer v2.2)
//  - .نخبة            عرض لوحة الإدارة والأزرار
//  - .نخبة اضف 213...  أو بالرد / بالمنشن  → إضافة عضو
//  - .نخبة ازل ...     أو بالرد / بالمنشن  → إزالة عضو
//  - .نخبة قائمة       عرض الأعضاء الحاليين
//  - .نخبة مسح تاكيد   تفريغ القائمة (يبقي البوت نفسه)
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
import {
    sendInteractiveCard,
    quickButton,
    extractMessageInput,
    waitForUserReply,
    kvRow,
    noteBlock,
} from '../../core/ui.js';
import { addElite, rmElite, getEliteList, eliteReset } from '../../engine/elite-pro.js';

const Atheer = {
    command: ['نخبة', 'النخبة', 'نخبه', 'elite'],
    description: 'إدارة قائمة النخبة: إضافة، إزالة، عرض، مسح',
    elite: 'on',
    group: false,
    prv: false,
    lock: 'off',
};

const WRAPPERS = [
    'deviceSentMessage', 'ephemeralMessage', 'viewOnceMessage',
    'viewOnceMessageV2', 'viewOnceMessageV2Extension',
    'documentWithCaptionMessage', 'editedMessage',
];

function unwrap(raw) {
    let cur = raw;
    for (let i = 0; i < 6; i++) {
        if (!cur || typeof cur !== 'object') break;
        let next = null;
        for (const key of WRAPPERS) {
            if (cur[key]?.message) { next = cur[key].message; break; }
        }
        if (!next) break;
        cur = next;
    }
    return cur;
}

function getContext(raw) {
    const m = unwrap(raw);
    if (!m) return null;
    return (
        m.extendedTextMessage?.contextInfo ||
        m.imageMessage?.contextInfo ||
        m.videoMessage?.contextInfo ||
        m.documentMessage?.contextInfo ||
        m.audioMessage?.contextInfo ||
        null
    );
}

function digitsOnly(value) {
    return String(value || '').replace(/\D/g, '');
}

/** جمع الأهداف من: الرد + المنشن + الأرقام المكتوبة */
function collectTargets(msg, args) {
    const ctx = getContext(msg?.message);
    const out = [];

    if (ctx?.participant) out.push(String(ctx.participant));
    if (Array.isArray(ctx?.mentionedJid)) {
        for (const jid of ctx.mentionedJid) if (jid) out.push(String(jid));
    }
    for (const token of args.slice(1)) {
        const d = digitsOnly(token);
        if (d.length >= 6) out.push(`${d}@s.whatsapp.net`);
    }

    return [...new Set(out.filter(Boolean))];
}

function prettyId(id) {
    return String(id).replace(/@s\.whatsapp\.net$/, '').replace(/@lid$/, '');
}

async function showPanel(sock, chatId, msg) {
    const p = config.prefix || '.';
    const list = getEliteList();
    const sample = list.jids.slice(0, 5).map((j) => `• ${prettyId(j)}`).join('\n');

    return sendInteractiveCard(sock, chatId, {
        title: 'إدارة النخبة.',
        body:
            `${kvRow('الأعضاء الحاليون', list.count)}\n` +
            (sample ? `${sample}${list.count > 5 ? `\n• +${list.count - 5} آخرين` : ''}\n` : '') +
            `\n${noteBlock(`الإضافة: \`${p}نخبة اضف\` بالرد أو بالمنشن أو بالرقم`)}\n` +
            `الإزالة: \`${p}نخبة ازل\` بنفس الطريقة`,
        buttons: [
            quickButton('إضافة', `${p}نخبة اضف`),
            quickButton('إزالة', `${p}نخبة ازل`),
            quickButton('القائمة', `${p}نخبة قائمة`),
        ],
        fallbackHint: `\`${p}نخبة اضف 213xxxxxxxxx\` أو بالرد على العضو.`,
        quoted: msg,
    });
}

async function applyEliteChange(sock, chatId, replyMsg, isAdd, targets) {
    const p = config.prefix || '.';
    const result = isAdd
        ? await addElite({ sock, ids: targets })
        : await rmElite({ sock, ids: targets });

    const okLines = (result.success || []).map((r) => `• ${prettyId(r.id)}`);
    const failLines = (result.fail || []).map((r) => {
        const reason = r.error === 'exist_already' ? 'موجود مسبقاً'
            : r.error === 'not_exist' ? 'غير موجود'
            : (r.error || 'فشل');
        return `• ${prettyId(r.id)} — ${reason}`;
    });

    const body = [
        isAdd ? `تمت الإضافة: ${okLines.length}` : `تمت الإزالة: ${okLines.length}`,
        ...okLines,
        ...(failLines.length ? ['', `لم يتم (${failLines.length}):`, ...failLines] : []),
    ].join('\n');

    return sendInteractiveCard(sock, chatId, {
        title: isAdd ? 'نتيجة الإضافة.' : 'نتيجة الإزالة.',
        body,
        buttons: [quickButton('القائمة', `${p}نخبة قائمة`), quickButton('رجوع', `${p}نخبة`)],
        quoted: replyMsg,
    });
}

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const p = config.prefix || '.';

    // استخراج الأمر الفرعي (يدعم الأزرار عبر extractMessageInput)
    let sub = (args[0] || '').trim().toLowerCase();
    if (!sub) {
        const raw = extractMessageInput(msg);
        sub = raw.split(/\s+/).slice(1)[0]?.trim().toLowerCase() || '';
    }

    const isAdd = ['اضف', 'أضف', 'اضافه', 'إضافة', 'ضيف', 'add'].includes(sub);
    const isRemove = ['ازل', 'أزل', 'احذف', 'حذف', 'ازاله', 'إزالة', 'remove', 'del', 'delete'].includes(sub);
    const isList = ['قائمة', 'قائمه', 'عرض', 'list'].includes(sub);
    const isReset = ['مسح', 'تفريغ', 'reset', 'clear'].includes(sub);

    if (!sub || (!isAdd && !isRemove && !isList && !isReset)) {
        return showPanel(sock, chatId, msg);
    }

    if (isList) {
        const list = getEliteList();
        if (!list.count) {
            return sendInteractiveCard(sock, chatId, {
                title: 'قائمة النخبة.',
                body: 'لا يوجد أعضاء في النخبة بعد.',
                buttons: [quickButton('إضافة عضو', `${p}نخبة اضف`)],
                quoted: msg,
            });
        }
        const lines = list.jids.map((j, i) => `${i + 1}. ${prettyId(j)}`).join('\n');
        const body = `${lines}${list.count > list.jids.length ? `\n(+${list.count - list.jids.length} بدون رقم معروف)` : ''}`;
        return sendInteractiveCard(sock, chatId, {
            title: `قائمة النخبة (${list.count}).`,
            body,
            buttons: [
                quickButton('إضافة', `${p}نخبة اضف`),
                quickButton('إزالة', `${p}نخبة ازل`),
            ],
            quoted: msg,
        });
    }

    if (isReset) {
        const confirm = (args[1] || '').trim().toLowerCase();
        if (!['تاكيد', 'تأكيد', 'نعم', 'yes'].includes(confirm)) {
            return sendInteractiveCard(sock, chatId, {
                title: 'تفريغ قائمة النخبة.',
                body: `سيتم حذف كل الأعضاء (يبقي البوت نفسه).\nللتأكيد أرسل: \`${p}نخبة مسح تاكيد\``,
                buttons: [quickButton('إلغاء', `${p}نخبة`)],
                quoted: msg,
            });
        }
        await eliteReset({ sock });
        return sendInteractiveCard(sock, chatId, {
            title: 'تم التفريغ.',
            body: 'أُفرغت قائمة النخبة مع الإبقاء على البوت.',
            buttons: [quickButton('رجوع', `${p}نخبة`)],
            quoted: msg,
        });
    }

    // إضافة أو إزالة
    const targets = collectTargets(msg, args);
    if (!targets.length) {
        await sendInteractiveCard(sock, chatId, {
            title: isAdd ? 'إضافة عضو للنخبة.' : 'إزالة عضو من النخبة.',
            body: 'أرسل الرقم الآن، أو رُد على العضو، أو أشر إليه بمنشن (خلال 30 ثانية).',
            buttons: [quickButton('إلغاء', 'إلغاء')],
            fallbackHint: `مثال: \`${p}نخبة ${isAdd ? 'اضف' : 'ازل'} 213xxxxxxxxx\``,
            quoted: msg,
        });
        waitForUserReply(sock, chatId, msg, async (replyMsg, replyText) => {
            const tokens = ['_', ...replyText.trim().split(/\s+/)];
            const found = collectTargets(replyMsg, tokens);
            if (!found.length) {
                await sock.sendMessage(chatId, { text: 'لم يُتعرف على رقم أو منشن.' }, { quoted: replyMsg });
                return;
            }
            await applyEliteChange(sock, chatId, replyMsg, isAdd, found);
        });
        return;
    }

    return applyEliteChange(sock, chatId, msg, isAdd, targets);
}

export default { Atheer, execute };
