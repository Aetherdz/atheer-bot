// ══════════════════════════════════════════════════════════════════════════════
//  تخطي.js — استثناء قروبات كاملة من فحص الأجهزة المرتبطة (Atheer)
//  - `.تخطي`              في الخاص: قائمة بكل قروبات البوت، اختر قروباً فيُتخطى
//                          أو يُلغى تخطيه. في القروب: تخطي/إلغاء هذا القروب.
//  - `.تخطي قائمة`        نص بكل القروبات المتخطاة حالياً.
//  - `.تخطي <jid|رقم|اسم>` تخطي قروب محدد بلا قائمة.
//  - `.تخطي حذف <هدف>`    إعادة القروب إلى الفحص.
//  - `.تخطي الكل` / `.تخطي مسح` تخطي كل القروبات / إلغاء التخطي عن الجميع.
//
//  القروب المتخطى لا يُفحص نهائياً: لا عند دخول عضو، لا عند طلب انضمام،
//  ولا بالأمر اليدوي. يُحفظ التخطي في protection.json ويصمد بعد إعادة التشغيل.
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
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
    description: 'استثناء قروبات كاملة من فحص الأجهزة المرتبطة (دخول، طلبات، وفحص يدوي)',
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

async function callerIds(sock, msg, sender) {
    const ids = [
        sender?.pn,
        sender?.lid,
        msg?.key?.participant,
        msg?.key?.participantAlt,
        msg?.key?.remoteJidAlt,
        msg?.key?.remoteJid,
    ].filter(Boolean);
    if (msg?.key?.fromMe) ids.push('me');
    return [...new Set(ids)];
}

/** الأمر للأونر والنخبة فقط (وإلا فتحه أي عضو ليعطّل الحماية عن قروبه). */
async function canManage({ sock, msg, sender }) {
    if (msg?.key?.fromMe) return true;

    const ownerDigits = String(config?.owner || '').replace(/\D/g, '');
    const ids = await callerIds(sock, msg, sender);
    if (ownerDigits && ids.some((id) => String(id).replace(/\D/g, '') === ownerDigits)) return true;

    for (const id of ids) {
        if (id === 'me') continue;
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

function resolveTarget(entries, raw) {
    const value = norm(raw).trim();
    if (!value) return null;

    if (GROUP_JID_RE.test(value)) {
        return entries.find((group) => group.jid === value) || null;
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

const stateLine = (jid) => isGroupScanSkipped(jid) ? '⛔ متخطى' : '✅ يُفحص';

async function showPicker(sock, chat, msg, note = '') {
    const entries = await fetchGroups(sock);
    if (!entries.length) {
        return sock.sendMessage(chat, {
            text: atheerCard('تخطي القروبات.', 'لا توجد قروبات يشارك فيها البوت حالياً.'),
        }, { quoted: msg });
    }

    const shown = entries.slice(0, 30);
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
        .map((group, i) => `${i + 1}. ${stateLine(group.jid)} — ${group.name}`)
        .join('\n');

    return sendInteractiveCard(sock, chat, {
        title: 'تخطي قروبات من فحص الأجهزة.',
        body: [
            ...(note ? [note, ''] : []),
            kvRow('الـقـروبات', entries.length),
            kvRow('الـمـتـخـطـاة', skippedCount),
            '',
            'اختر قروباً من الأزرار لتخطيه، واختره مرة أخرى لإلغاء تخطيه.',
            'القروب المتخطى لا يُفحص عند الدخول ولا عند طلب الانضمام ولا بالأمر اليدوي.',
            '',
            '*الحالة الحالية:*',
            fullList,
        ].join('\n'),
        buttons: [
            selectMenuButton('اختر القروب', sections),
            quickButton('القروبات المتخطاة', '.تخطي قائمة'),
        ],
        fallbackHint: 'اكتب `.تخطي <رقم أو اسم القروب>` للتخطي، أو `.تخطي حذف <رقم>` للرجوع.',
        quoted: msg,
    });
}

async function showList(sock, chat, msg) {
    const skipped = getSkippedScanGroups();
    if (!skipped.length) {
        return sock.sendMessage(chat, {
            text: atheerCard('القروبات المتخطاة.', 'لا يوجد قروب متخطٍ — كل القروبات تُفحص.'),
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
            'للرجوع إلى الفحص: `.تخطي حذف <رقم أو اسم>` أو `.تخطي` واختر القروب.',
        ].filter((line) => line !== null).join('\n')),
    }, { quoted: msg });
}

const STATE_TEXT = {
    skipped: '⛔ لن يُفحص هذا القروب نهائياً: لا عند الدخول، لا عند طلب الانضمام، ولا بالأمر اليدوي.',
    scanned: '✅ عاد القروب إلى الفحص: عند الدخول، عند طلب الانضمام، وبالأمر اليدوي.',
};

async function applyState(sock, chat, msg, group, skipped) {
    setGroupScanSkipped(group.jid, skipped, group.name);
    return sock.sendMessage(chat, {
        text: atheerCard(
            skipped ? 'تم تخطي القروب.' : 'تم إلغاء تخطي القروب.',
            [
                kvRow('الـقـروب', group.name),
                kvRow('الـحـالـة', skipped ? '⛔ متخطى' : '✅ يُفحص'),
                kvRow('الـمـعـرّف', `\`${group.jid}\``),
                '',
                skipped ? STATE_TEXT.skipped : STATE_TEXT.scanned,
                '',
                'لعرض القائمة والتغيير بالأزرار: `.تخطي`.',
            ].join('\n')
        ),
        buttons: [quickButton('القروبات المتخطاة', '.تخطي قائمة'), quickButton('تغيير بالاختيار', '.تخطي')],
        quoted: msg,
    });
}

async function execute({ sock, msg, args = [], sender }) {
    const chat = msg.key.remoteJid;
    const isGroup = String(chat || '').endsWith('@g.us');

    if (!(await canManage({ sock, msg, sender }))) {
        return sock.sendMessage(chat, {
            text: atheerCard('تخطي القروبات.', 'هذا الأمر للأونر أو النخبة فقط.'),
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
    const rawTarget = (remove ? args.slice(1) : args).join(' ').trim();

    if (!rawTarget) {
        if (isGroup) {
            const name = await groupName(sock, chat);
            return applyState(sock, chat, msg, { jid: chat, name }, !isGroupScanSkipped(chat));
        }
        return showPicker(sock, chat, msg);
    }

    const value = norm(rawTarget).trim();
    let group = null;
    if (GROUP_JID_RE.test(value)) {
        // معرّف مباشر: يكفي أن يكون قروباً صالحاً، حتى لو لم يظهر في القائمة.
        group = { jid: value, name: await groupName(sock, value) };
    } else {
        group = resolveTarget(await fetchGroups(sock), value);
    }

    if (!group) {
        return sock.sendMessage(chat, {
            text: atheerCard('تخطي القروبات.', `لم أجد القروب «${rawTarget}».\nأرسل \`.تخطي\` لاختياره من القائمة.`),
        }, { quoted: msg });
    }

    return applyState(sock, chat, msg, group, !remove);
}

export default { Atheer, execute };
