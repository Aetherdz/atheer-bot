// ══════════════════════════════════════════════════════════════════════════════
//  تخطي.js — استثناء قروبات من الفحص التلقائي للأجهزة المرتبطة (Atheer)
//  - `.تخطي`                 في الخاص: قائمة مرقّمة بكل قروبات البوت + أزرار.
//                            في القروب: تخطي/إلغاء تخطي هذا القروب.
//  - `.تخطي 1 2 3`           تخطي هذه القروبات بأرقامها من القائمة (عدة قروبات دفعة).
//  - `.تخطي حذف 1 2`         إعادة القروبات إلى الفحص التلقائي.
//  - `.تخطي قائمة`           نص بكل القروبات المتخطاة.
//  - `.تخطي الكل` / `.تخطي مسح`
//
//  المقياس: التخطي يوقف الفحص *التلقائي* فقط. أما الفحص اليدوي (`.كشف`
//  و`.فحص_قروب` و`.طرد_بوت فحص`)، وفحص العضو عند دخوله، وفحص طالب الانضمام
//  فتبقى تعمل دائماً في كل القروبات بلا استثناء.
//  الأمر للأونر والنخبة فقط: أي عضو آخر لا يستطيع تعطيل الفحص عن قروبه.
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
import { isGrantedOwner } from '../../core/owners.js';
import {
    isGroupScanSkipped,
    setGroupScanSkipped,
    getSkippedScanGroups,
} from '../../core/protectionConfig.js';
import { getParticipatingGroups } from '../../engine/waCache.js';
import {
    sendInteractiveCard,
    quickButton,
    selectMenuButton,
    atheerCard,
    kvRow,
} from '../../core/ui.js';

const Atheer = {
    command: ['تخطي', 'تجاهل', 'skipgroup'],
    description: 'استثناء قروبات من الفحص التلقائي فقط: .تخطي 1 2 3 (الفحص اليدوي والدخول والطلبات تعمل دائماً)',
    elite: 'off',
    group: false,
    prv: false,
    lock: 'off',
};

const GROUP_JID_RE = /^[0-9]{6,}(?:-[0-9]+)?@g\.us$/;
const norm = (s) => String(s || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const ARABIC_DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g;
const fold = (s) => norm(s).toLowerCase()
    .replace(ARABIC_DIACRITICS, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();

const REMOVE_WORDS = ['حذف', 'ازالة', 'إزالة', 'الغاء', 'إلغاء', 'تفعيل', 'تشغيل', 'رجوع', 'الغى'];
const LIST_WORDS = ['قائمة', 'الحالة', 'حالة', 'list', 'status'];
const ALL_WORDS = ['الكل', 'كل', 'كلها'];
const CLEAR_WORDS = ['مسح', 'تفريغ', 'حذف_الكل'];

const ALWAYS_NOTE = 'الفحص اليدوي وعند الدخول وطلبات الانضمام يعمل دائماً في كل القروبات.';

const pureId = (value) => String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');

/**
 * كل صيغ هوية المرسل، مع جسر lid↔رقم من مخزن واتساب المحلي عند توفره،
 * حتى لا يُرفض الأونر إذا وصلت رسالته بصيغة lid فقط.
 */
async function identityIds(sock, msg, sender) {
    const ids = [
        sender?.pn,
        sender?.lid,
        msg?.key?.participant,
        msg?.key?.participantAlt,
        msg?.key?.participantPn,
        msg?.key?.remoteJidAlt,
        msg?.key?.remoteJidPn,
        msg?.key?.remoteJid,
    ].filter(Boolean);

    const mapping = sock?.signalRepository?.lidMapping;
    if (mapping) {
        for (const id of [...ids]) {
            try {
                if (String(id).endsWith('@lid')) {
                    const pn = await mapping.getPNForLID?.(String(id));
                    const value = typeof pn === 'string' ? pn : (pn?.pn || pn?.phoneNumber || pn?.jid);
                    if (value) ids.push(value);
                } else {
                    const lid = await mapping.getLIDForPN?.(`${pureId(id)}@s.whatsapp.net`);
                    if (lid) ids.push(lid);
                }
            } catch {}
        }
    }

    return [...new Set(ids)];
}

/** الأمر للأونر (الأصلي أو الممنوح) والنخبة فقط. */
async function canManage({ sock, msg, sender }) {
    if (msg?.key?.fromMe) return true;

    const ids = await identityIds(sock, msg, sender);
    if (isGrantedOwner(ids)) return true;

    const ownerDigits = pureId(config?.owner);
    if (ownerDigits && ids.some((id) => pureId(id) === ownerDigits)) return true;

    for (const id of ids) {
        try {
            if (await sock.isElite?.({ sock, id })) return true;
        } catch {}
    }
    return false;
}


async function fetchGroups(sock) {
    const groups = await getParticipatingGroups(sock).catch(() => []);
    return (groups || [])
        .filter((entry) => GROUP_JID_RE.test(String(entry?.jid || '')))
        .map((entry) => ({ jid: String(entry.jid), name: String(entry.name || entry.jid) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

async function groupName(sock, jid) {
    try {
        const meta = await sock.groupMetadata(jid);
        if (meta?.subject) return String(meta.subject);
    } catch {}
    return jid;
}

/** يقبل رقم القائمة، أو اسم القروب، أو معرّفه الكامل. */
function resolveTarget(entries, raw) {
    const value = norm(raw).trim();
    if (!value) return null;

    if (GROUP_JID_RE.test(value)) {
        return entries.find((group) => group.jid === value) || { jid: value, name: value };
    }

    const index = Number(value);
    if (Number.isInteger(index) && index >= 1 && index <= entries.length) {
        return entries[index - 1];
    }

    const needle = fold(value);
    if (!needle) return null;
    return entries.find((group) => fold(group.name) === needle)
        || entries.find((group) => fold(group.name).includes(needle))
        || null;
}

const stateLine = (jid) => isGroupScanSkipped(jid) ? '⛔ متخطى (لا فحص تلقائي)' : '✅ فحص تلقائي';

async function showPicker(sock, chat, msg, note = '') {
    const entries = await fetchGroups(sock);
    if (!entries.length) {
        return sock.sendMessage(chat, {
            text: atheerCard('تخطي القروبات.', 'لا توجد قروبات يشارك فيها البوت حالياً.'),
        }, { quoted: msg });
    }

    const shown = entries.slice(0, 40);
    const sections = [];
    for (let i = 0; i < shown.length; i += 8) {
        sections.push({
            title: `القروبات ${i + 1}-${Math.min(i + 8, shown.length)}`,
            rows: shown.slice(i, i + 8).map((group, offset) => ({
                title: `${isGroupScanSkipped(group.jid) ? '⛔' : '✅'} ${i + offset + 1}. ${group.name}`.slice(0, 60),
                description: `${stateLine(group.jid)} — ${group.jid}`,
                // الزر يغيّر الحالة: المتخطى يُرسل أمر إلغاء التخطي والعكس.
                id: isGroupScanSkipped(group.jid) ? `.تخطي حذف ${group.jid}` : `.تخطي ${group.jid}`,
            })),
        });
    }

    const skippedCount = entries.filter((group) => isGroupScanSkipped(group.jid)).length;
    const fullList = shown
        .map((group, i) => `${i + 1}. ${isGroupScanSkipped(group.jid) ? '⛔ متخطى' : '✅'} ${group.name}`)
        .join('\n');

    return sendInteractiveCard(sock, chat, {
        title: 'تخطي القروبات من الفحص التلقائي.',
        body: [
            ...(note ? [note, ''] : []),
            kvRow('الـقـروبات', entries.length),
            kvRow('الـمـتـخـطـاة', skippedCount),
            '',
            'اكتب أرقام القروبات مباشرة: `.تخطي 1 2 3` — وللإلغاء: `.تخطي حذف 1 2`.',
            'أو اضغط القروب من الأزرار.',
            ALWAYS_NOTE,
            '',
            '*القروبات وأرقامها:*',
            fullList,
        ].join('\n'),
        buttons: [
            selectMenuButton('اختر القروب', sections),
            quickButton('القروبات المتخطاة', '.تخطي قائمة'),
        ],
        fallbackHint: '`.تخطي 1 3` للتخطي، `.تخطي حذف 1` للرجوع، `.تخطي قائمة` للعرض.',
        quoted: msg,
    });
}

async function showList(sock, chat, msg) {
    const skipped = getSkippedScanGroups();
    if (!skipped.length) {
        return sock.sendMessage(chat, {
            text: atheerCard('القروبات المتخطاة.', 'لا يوجد قروب متخطٍ — الفحص التلقائي يعمل في كل القروبات.'),
        }, { quoted: msg });
    }

    const lines = [];
    for (const entry of skipped.slice(0, 50)) {
        const name = entry.name || await groupName(sock, entry.jid);
        lines.push(`• ${name}\n  \`${entry.jid}\``);
    }
    const extra = skipped.length > 50 ? `\n+${skipped.length - 50} آخرين` : '';

    return sock.sendMessage(chat, {
        text: atheerCard('القروبات المتخطاة.', [
            ...lines,
            extra,
            '',
            ALWAYS_NOTE,
            '',
            'للرجوع إلى الفحص التلقائي: `.تخطي حذف <الرقم أو الاسم>`.',
        ].filter((line) => line !== null).join('\n')),
    }, { quoted: msg });
}

async function applyState(sock, chat, msg, group, skipped) {
    setGroupScanSkipped(group.jid, skipped, group.name);
    return sock.sendMessage(chat, {
        text: atheerCard(
            skipped ? 'تم تخطي القروب.' : 'تم إلغاء تخطي القروب.',
            [
                kvRow('الـقـروب', group.name),
                kvRow('الـحـالـة', skipped ? '⛔ لا فحص تلقائي' : '✅ فحص تلقائي'),
                kvRow('الـمـعـرّف', `\`${group.jid}\``),
                '',
                ALWAYS_NOTE,
                '',
                'لعرض القائمة والتغيير بالأرقام أو الأزرار: `.تخطي`.',
            ].join('\n')
        ),
        buttons: [quickButton('القروبات المتخطاة', '.تخطي قائمة'), quickButton('تغيير بالاختيار', '.تخطي')],
        quoted: msg,
    });
}

async function applyMany(sock, chat, msg, groups, skipped, failedTokens) {
    for (const group of groups) setGroupScanSkipped(group.jid, skipped, group.name);

    const doneLines = groups.map((group, i) => `${i + 1}. ${group.name}\n   \`${group.jid}\``);
    const failedLines = failedTokens.length
        ? ['', 'لم أطابق:', ...failedTokens.map((token) => `• ${token}`)]
        : [];

    return sock.sendMessage(chat, {
        text: atheerCard(
            skipped
                ? `تم تخطي ${groups.length} قروباً.`
                : `تم إلغاء تخطي ${groups.length} قروباً.`,
            [
                ...doneLines,
                ...failedLines,
                '',
                ALWAYS_NOTE,
                '',
                'للتغيير لاحقاً: `.تخطي` (قائمة مرقّمة) أو `.تخطي حذف <رقم>`.',
            ].join('\n')
        ),
        buttons: [quickButton('القروبات المتخطاة', '.تخطي قائمة'), quickButton('القائمة المرقّمة', '.تخطي')],
        quoted: msg,
    });
}

async function execute({ sock, msg, args = [], sender }) {
    const chat = msg.key.remoteJid;
    const isGroup = String(chat || '').endsWith('@g.us');

    if (!(await canManage({ sock, msg, sender }))) {
        return sock.sendMessage(chat, {
            text: atheerCard('تخطي القروبات.', 'هذا الأمر للأونر فقط.'),
        }, { quoted: msg });
    }

    const first = norm(args[0] || '').trim().toLowerCase();

    if (CLEAR_WORDS.includes(first)) {
        for (const entry of getSkippedScanGroups()) {
            setGroupScanSkipped(entry.jid, false, entry.name);
        }
        return showPicker(sock, chat, msg, '✅ أُلغي التخطي عن كل القروبات.');
    }

    if (ALL_WORDS.includes(first)) {
        const entries = await fetchGroups(sock);
        for (const group of entries) setGroupScanSkipped(group.jid, true, group.name);
        return showPicker(sock, chat, msg, `⛔ تم تخطي ${entries.length} قروباً.`);
    }

    if (LIST_WORDS.includes(first)) {
        return showList(sock, chat, msg);
    }

    const remove = REMOVE_WORDS.includes(first);
    const tokens = (remove ? args.slice(1) : args)
        .map((token) => norm(token).trim())
        .filter(Boolean);

    if (!tokens.length) {
        if (isGroup) {
            const name = await groupName(sock, chat);
            return applyState(sock, chat, msg, { jid: chat, name }, !isGroupScanSkipped(chat));
        }
        return showPicker(sock, chat, msg);
    }

    const entries = await fetchGroups(sock);
    const groups = [];
    const failedTokens = [];
    const seen = new Set();
    for (const token of tokens) {
        const group = resolveTarget(entries, token);
        if (!group) {
            failedTokens.push(token);
            continue;
        }
        if (seen.has(group.jid)) continue;
        seen.add(group.jid);
        if (group.name === group.jid) group.name = await groupName(sock, group.jid);
        groups.push(group);
    }

    if (!groups.length) {
        return sock.sendMessage(chat, {
            text: atheerCard(
                'تخطي القروبات.',
                [
                    `لم أطابق: ${failedTokens.join(', ')}`,
                    '',
                    'أرسل `.تخطي` لعرض القائمة المرقّمة، ثم اكتب الأرقام: `.تخطي 1 2 3`.',
                ].join('\n')
            ),
        }, { quoted: msg });
    }

    return applyMany(sock, chat, msg, groups, !remove, failedTokens);
}

export default { Atheer, execute };
