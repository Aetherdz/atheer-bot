// ══════════════════════════════════════════════════════════════════════════════
//  نخبة.js — إدارة قائمة النخبة مع دعم المنشن للأرقام واليوزرات (Atheer v2.4)
//  - .نخبة            عرض لوحة الإدارة والأزرار
//  - .نخبة اضف 213...  أو بالرد / بالمنشن  → إضافة عضو (رقم أو يوزر @lid)
//  - .نخبة ازل ...     أو بالرد / بالمنشن  → إزالة عضو
//  - .نخبة قائمة       عرض الأعضاء مع منشن حقيقي
//  - .نخبة مسح تاكيد   تفريغ القائمة (يبقي البوت نفسه)
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
import { getCachedGroupMetadata } from '../../engine/waCache.js';
import { resolveIdentityAsync } from '../../core/identity.js';
import {
    sendInteractiveCard,
    sendMentionNote,
    quickButton,
    extractMessageInput,
    waitForUserReply,
    atheerCard,
    kvRow,
    noteBlock,
} from '../../core/ui.js';
import { addElite, rmElite, getEliteList, linkEliteAlias, eliteReset } from '../../engine/elite-pro.js';
import { formatMention, displayName } from '../../core/mentions.js';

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

/**
 * جمع الأهداف من: الرد + المنشن + الأرقام المكتوبة يدوياً.
 * يتجاهل الرموز التي تبدأ بـ @ في النص حتى لا يحوّل أرقام الـ @lid إلى أرقام هاتف وهمية!
 */
function collectTargets(msg, args) {
    const ctx = getContext(msg?.message);
    const out = [];

    if (ctx?.participant) out.push(String(ctx.participant));
    if (Array.isArray(ctx?.mentionedJid)) {
        for (const jid of ctx.mentionedJid) if (jid) out.push(String(jid));
    }

    for (const token of args.slice(1)) {
        const raw = String(token || '').trim();
        if (!raw || raw.startsWith('@')) continue; // المنشن يُؤخذ من mentionedJid فقط
        const d = digitsOnly(raw);
        if (d.length >= 6) out.push(`${d}@s.whatsapp.net`);
    }

    return [...new Set(out.filter(Boolean))];
}

async function resolveDisplayList(sock, chatId, entries) {
    let metadata = null;
    if (chatId.endsWith('@g.us')) {
        try { metadata = await getCachedGroupMetadata(sock, chatId); } catch {}
    }
    return Promise.all(entries.map((entry) => resolveIdentityAsync(sock, chatId, entry, metadata)));
}

async function showPanel(sock, chatId, msg) {
    const p = config.prefix || '.';
    const list = getEliteList();
    const metadata = chatId.endsWith('@g.us')
        ? await getCachedGroupMetadata(sock, chatId).catch(() => null)
        : null;
    const addressingMode = String(metadata?.addressingMode || '').toLowerCase();
    const resolved = await resolveDisplayList(sock, chatId, list.entries.slice(0, 5));
    // البطاقة التفاعلية تعرض أسماء مقروءة فقط؛ المنشن الحقيقي في رسالة قصيرة.
    const sample = resolved.map((info) => `◈ ${displayName(info)}`).join('\n');

    const card = await sendInteractiveCard(sock, chatId, {
        title: 'النخبة.',
        body:
            `${kvRow('الـعـدد', list.count)}` +
            (sample ? `\n${sample}${list.count > 5 ? `\n◈ +${list.count - 5}` : ''}` : ''),
        buttons: [
            quickButton('إضافة', `${p}نخبة اضف`),
            quickButton('إزالة', `${p}نخبة ازل`),
            quickButton('القائمة', `${p}نخبة قائمة`),
        ],
        fallbackHint: `\`${p}نخبة اضف @عضو\``,
        quoted: msg,
    });
    await sendMentionNote(sock, chatId, resolved, {
        title: 'منشنات النخبة',
        addressingMode,
        quoted: msg,
    });
    return card;
}

async function applyEliteChange(sock, chatId, replyMsg, isAdd, rawTargets) {
    const p = config.prefix || '.';
    let metadata = null;
    if (chatId.endsWith('@g.us')) {
        try { metadata = await getCachedGroupMetadata(sock, chatId); } catch {}
    }

    // حل كل هدف عبر الهوية الموحدة (رقم حقيقي + @lid + يوزر) قبل الإضافة أو الإزالة
    const resolvedTargets = await Promise.all(
        rawTargets.map((t) => resolveIdentityAsync(sock, chatId, t, metadata))
    );
    const addressingMode = String(metadata?.addressingMode || '').toLowerCase();

    const okLines = [];
    const failLines = [];
    const mentions = [];

    for (const info of resolvedTargets) {
        const primaryId = info.pnJid || info.lidJid;
        if (!primaryId) continue;

        const idsToProcess = isAdd
            ? [primaryId]
            : [...new Set([info.pnJid, info.lidJid].filter(Boolean))];

        const res = isAdd
            ? await addElite({ sock, ids: idsToProcess })
            : await rmElite({ sock, ids: idsToProcess });

        // لو أُضيف بالـ pnJid وكان له lidJid معروف من القروب نربط الزوجين بدون أي تكرار في العدّ
        if (isAdd && info.pnJid && info.lidJid) {
            linkEliteAlias(info.pnJid, info.lidJid);
        }

        if (info.mentionJid) mentions.push(info.mentionJid);

        // منشن حقيقي حسب وجهة الإرسال: قروب = @معرّف بصيغته، خاص = @رقم الهاتف.
        const who = formatMention(info, { chatId, addressingMode });
        if (who.jid) mentions.push(...who.mentions);

        if ((res.success || []).length > 0) {
            okLines.push(`✓ ${who.label}`);
        } else {
            const firstErr = res.fail?.[0]?.error;
            const reason = firstErr === 'exist_already' ? 'موجود مسبقاً'
                : firstErr === 'not_exist' ? 'غير موجود'
                : (firstErr || 'فشل');
            failLines.push(`✕ ${who.label} ⪼〔${reason}〕`);
        }
    }

    const body = [
        kvRow(isAdd ? 'تـمـت الإضـافـة' : 'تـمـت الإزالـة', okLines.length),
        ...okLines,
        ...(failLines.length ? ['', kvRow('لـم يـتـم', failLines.length), ...failLines] : []),
    ].join('\n');

    // إرسال كرسالة نصية عادية (extendedTextMessage) حتى يفعّل واتساب المنشن الحي باللون الأزرق دائماً
    return sock.sendMessage(chatId, {
        text: atheerCard(isAdd ? 'نتيجة الإضافة.' : 'نتيجة الإزالة.', body),
        mentions: [...new Set(mentions)],
    }, { quoted: replyMsg });
}

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const p = config.prefix || '.';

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
        const resolved = await resolveDisplayList(sock, chatId, list.entries.slice(0, 30));
        const metadata = chatId.endsWith('@g.us')
            ? await getCachedGroupMetadata(sock, chatId).catch(() => null)
            : null;
        const addressingMode = String(metadata?.addressingMode || '').toLowerCase();
        const shown = resolved.map((info) => formatMention(info, { chatId, addressingMode }));
        const lines = shown.map((m, i) => `${i + 1}. ${m.label}`).join('\n');
        const extra = list.count > resolved.length ? `\n◈ +${list.count - resolved.length} آخرين` : '';
        const mentions = [...new Set(shown.flatMap((m) => m.mentions))];

        // إرسال القائمة كـ extendedTextMessage لتفعيل المنشن الحي لكل عضو (رقم أو يوزر)
        return sock.sendMessage(chatId, {
            text: atheerCard(`قائمة النخبة (${list.count}).`, `${lines}${extra}`),
            mentions,
        }, { quoted: msg });
    }

    if (isReset) {
        const confirm = (args[1] || '').trim().toLowerCase();
        if (!['تاكيد', 'تأكيد', 'نعم', 'yes'].includes(confirm)) {
            return sendInteractiveCard(sock, chatId, {
                title: 'تفريغ قائمة النخبة.',
                body: `${noteBlock(`سيتم حذف كل الأعضاء مع الإبقاء على البوت.\nللتأكيد أرسل: \`${p}نخبة مسح تاكيد\``)}`,
                buttons: [quickButton('إلغاء', `${p}نخبة`)],
                quoted: msg,
            });
        }
        await eliteReset({ sock });
        return sendInteractiveCard(sock, chatId, {
            title: 'تم التفريغ.',
            body: '✓ أُفرغت قائمة النخبة مع الإبقاء على البوت.',
            buttons: [quickButton('رجوع', `${p}نخبة`)],
            quoted: msg,
        });
    }

    const targets = collectTargets(msg, args);
    if (!targets.length) {
        await sendInteractiveCard(sock, chatId, {
            title: isAdd ? 'إضافة عضو للنخبة.' : 'إزالة عضو من النخبة.',
            body: noteBlock('أرسل الرقم الآن، أو رُد على العضو، أو أشر إليه بمنشن (خلال 30 ثانية).'),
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
