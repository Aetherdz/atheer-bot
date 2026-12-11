// ══════════════════════════════════════════════════════════════════════════════
//  group-link.js — .رابط: يعرض قروباتك التي أنت مشرف فيها ثم يجلب رابط دعوة القروب
//  - من الخاص: تظهر قائمة القروبات (اختيار تفاعلي) ثم يصل الرابط في الخاص.
//  - من أي قروب: يجلب رابط القروب نفسه إن كنت مشرفاً فيه.
//  - يدعم الاختيار بالرقم أو الاسم أو معرّف القروب مباشرة.
// ══════════════════════════════════════════════════════════════════════════════

import {
    sendInteractiveCard,
    copyButton,
    urlButton,
    atheerCard,
    selectMenuButton,
    DECOR_RULE,
    decorRow,
} from '../../core/ui.js';
import { getCachedGroupMetadata, getCachedInviteCode, getParticipatingGroups } from '../../engine/waCache.js';

const GROUP_JID_RE = /^[0-9]{6,}(?:-[0-9]+)?@g\.us$/;
const ARABIC_DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g;
const norm = (s) => String(s || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const fold = (s) => norm(s)
    .toLowerCase()
    .replace(ARABIC_DIACRITICS, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
const pure = (value) => String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');

/** معرّفات المرسل بكل الصيغ (رقم / lid) لمطابقة قوائم المشرفين. */
function identityIds(sender, msg, chatId) {
    const ids = [sender?.pn];
    if (sender?.lid && (!msg?.key?.fromMe || pure(sender.lid) !== pure(chatId))) {
        ids.push(sender.lid);
    }
    if (!msg?.key?.fromMe) {
        ids.push(
            msg?.key?.participant,
            msg?.key?.participantAlt,
            msg?.key?.participantPn,
            msg?.key?.remoteJidPn,
            chatId
        );
    }
    return [...new Set(ids.filter(Boolean))];
}

function isAdmin(meta, ids) {
    const targets = new Set((ids || []).map(pure).filter(Boolean));
    if (!targets.size) return false;
    return (Array.isArray(meta?.participants) ? meta.participants : []).some((p) => {
        if (!p?.admin) return false;
        return [p.id, p.lid, p.jid, p.phoneNumber].some((field) => {
            const id = pure(field);
            return id && targets.has(id);
        });
    });
}

/** قروبات يشارك فيها البوت ويكون المرسل مشرفاً فيها. */
async function adminGroups(sock, ids) {
    const groups = await getParticipatingGroups(sock).catch(() => []);
    return (groups || [])
        .filter((entry) => String(entry?.jid || '').endsWith('@g.us'))
        .filter((entry) => isAdmin(entry.meta, ids))
        .map((entry) => ({ jid: entry.jid, name: String(entry.name || entry.jid) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

/** رابط دعوة القروب: الكاش ثم الكود الحالي، وإن لم يوجد كود يُنشأ رابط جديد. */
async function inviteLinkFor(sock, gid) {
    let code = null;
    try {
        code = await getCachedInviteCode(sock, gid);
    } catch (err) {
        if (!/not-authorized|forbidden|not admin/i.test(String(err?.message || err))) throw err;
    }
    if (!code) {
        try {
            code = await sock.groupInviteCode(gid);
        } catch (err) {
            if (!/not-authorized|forbidden|not admin/i.test(String(err?.message || err))) throw err;
        }
    }
    if (!code) {
        try {
            code = await sock.groupRevokeInvite(gid);
        } catch {}
    }
    return code ? `https://chat.whatsapp.com/${code}` : '';
}

async function sendGroupLinkCard(sock, chatId, msg, gid, name) {
    const link = await inviteLinkFor(sock, gid);
    if (!link) throw new Error('لا يوجد رابط دعوة متاح لهذا القروب.');
    return sendInteractiveCard(sock, chatId, {
        title: 'رابط دعوة القروب.',
        body: [
            DECOR_RULE,
            decorRow('🏷️', 'الـقـروب', name || gid),
            decorRow('🔗', 'الـحـالـة', 'رابط جاهز للنسخ أو الفتح'),
            DECOR_RULE,
            '',
            `*${link}*`,
        ].join('\n'),
        buttons: [
            copyButton('نسخ الرابط', link),
            urlButton('فتح الرابط', link),
        ],
        fallbackHint: link,
        quoted: msg,
    });
}

/** قائمة القروبات التفاعلية من أي محادثة (خاص أو قروب). */
async function sendGroupPicker(sock, chatId, msg, command, prefix, entries) {
    if (!entries.length) {
        return sock.sendMessage(chatId, {
            text: atheerCard(
                'قروباتك كمشرف.',
                'لا توجد قروبات يشارك فيها البوت وأنت مشرف فيها.\nتأكد من صلاحيتك في القروب.'
            ),
        }, { quoted: msg });
    }
    const sections = [];
    for (let i = 0; i < entries.length && i < 30; i += 10) {
        sections.push({
            title: `القروبات ${i + 1}-${Math.min(i + 10, entries.length)}`,
            rows: entries.slice(i, i + 10).map((entry, offset) => {
                const index = i + offset + 1;
                return {
                    title: `${index}. ${entry.name}`,
                    description: `اختيار القروب ${index}`,
                    id: `${prefix}${command} ${entry.jid}`,
                };
            }),
        });
    }
    return sendInteractiveCard(sock, chatId, {
        title: 'اختر قروباً أنت مشرف فيه.',
        body: `اختر القروب من القائمة، أو اكتب رقمه في الأمر مثل \`${prefix}${command} 2\`.`,
        buttons: [selectMenuButton('اختر القروب', sections)],
        fallbackHint: `\`${prefix}${command} <jid>\``,
        quoted: msg,
    });
}

async function execute({ sock, msg, args, sender }) {
    const chatId = msg.key.remoteJid;
    const prefix = '.';
    const ids = identityIds(sender, msg, chatId);
    const entries = await adminGroups(sock, ids);
    const raw = String(args?.[0] || '').trim();

    let target = '';
    if (GROUP_JID_RE.test(raw)) {
        target = raw;
    } else if (raw) {
        const index = Number(norm(raw));
        if (Number.isInteger(index) && index >= 1 && index <= entries.length) {
            target = entries[index - 1].jid;
        } else {
            const needle = fold(raw);
            const exact = entries.find((entry) => fold(entry.name) === needle);
            if (exact) target = exact.jid;
        }
        if (!target) {
            return sock.sendMessage(chatId, {
                text: atheerCard(
                    'رابط القروب.',
                    'لم أجد قروباً بهذا الاسم أو الرقم ضمن قروباتك التي أنت مشرف فيها.\nأرسل `.رابط` لعرض القائمة.'
                ),
            }, { quoted: msg });
        }
    } else if (chatId.endsWith('@g.us')) {
        target = chatId;
    } else {
        return sendGroupPicker(sock, chatId, msg, 'رابط', prefix, entries);
    }

    let meta = null;
    try {
        meta = await getCachedGroupMetadata(sock, target);
        if (!meta) meta = await sock.groupMetadata(target);
    } catch {}
    if (!meta || !isAdmin(meta, ids)) {
        return sock.sendMessage(chatId, {
            text: atheerCard(
                'رابط القروب.',
                'هذا الأمر لقروباتك التي أنت مشرف فيها فقط.\nأرسل `.رابط` واختر قروباً أنت مشرف فيه.'
            ),
        }, { quoted: msg });
    }

    try {
        return await sendGroupLinkCard(sock, chatId, msg, target, String(meta.subject || target));
    } catch (err) {
        return sock.sendMessage(chatId, {
            text: atheerCard(
                'تعذر جلب الرابط.',
                `${err?.message || err}\n\nتأكد أن البوت مشرف في القروب.`
            ),
        }, { quoted: msg });
    }
}

export default {
    Atheer: {
        command: 'رابط',
        description: 'اختيار قروب أنت مشرف فيه وجلب رابط دعوته مع زر نسخ وفتح',
        elite: 'on',
        group: true,
    },
    execute,
};
