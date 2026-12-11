// ══════════════════════════════════════════════════════════════════════════════
//  بوت.js — تشغيل/إيقاف البوت في قروب واحد من الخاص بالأزرار
//  - .بوت                  (في الخاص) قائمة قروبات بأزرار، كل زر يفتح حالة القروب
//  - .بوت <رقم|اسم|jid>    حالة البوت في القروب المحدد + أزرار تشغيل/إيقاف
//  - .بوت تشغيل <هدف>      تشغيل البوت في القروب (الهدف: رقم القائمة أو اسمه أو jid)
//  - .بوت ايقاف <هدف>      إيقاف البوت كلياً في القروب (لا أوامر ولا حماية ولا ردود)
//  - .بوت حالة             القروبات الموقوفة حالياً
//  داخل القروب: .بوت يعرض حالة هذا القروب وحده.
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
import {
    isGroupBotStopped,
    setGroupBotStopped,
    getStoppedGroups,
} from '../../core/protectionConfig.js';
import {
    sendInteractiveCard,
    quickButton,
    selectMenuButton,
    atheerCard,
    kvRow,
} from '../../core/ui.js';
import { getParticipatingGroups } from '../../engine/waCache.js';

const Atheer = {
    command: ['بوت', 'bot', 'تشغيل_البوت', 'ايقاف_البوت'],
    description: 'تشغيل وإيقاف البوت في أي قروب من الخاص بالأزرار (رقم أو اسم القروب)',
    elite: 'off',
    group: false,
    prv: false,
    lock: 'off',
};

const GROUP_JID_RE = /^[0-9]{6,}(?:-[0-9]+)?@g\.us$/;
const norm = (s) => String(s || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const ARABIC_DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g;
const fold = (s) => norm(s).toLowerCase().replace(ARABIC_DIACRITICS, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim();

const ON_WORDS = ['تشغيل', 'شغل', 'فتح', 'تفعيل', 'on', 'start'];
const OFF_WORDS = ['ايقاف', 'اقفال', 'قفل', 'تعطيل', 'وقف', 'off', 'stop'];
const LIST_WORDS = ['حالة', 'الحالة', 'قائمة', 'الموقوفة', 'list', 'status'];

const lastLists = new Map(); // chat -> { entries, at }

function setLastList(chat, entries) {
    lastLists.set(chat, { entries, at: Date.now() });
    if (lastLists.size > 200) {
        const now = Date.now();
        for (const [key, value] of lastLists.entries()) {
            if (now - value.at > 15 * 60_000) lastLists.delete(key);
        }
    }
}

function getLastList(chat) {
    const cached = lastLists.get(chat);
    if (!cached) return [];
    if (Date.now() - cached.at > 15 * 60_000) {
        lastLists.delete(chat);
        return [];
    }
    return cached.entries;
}

async function fetchGroups(sock, chat) {
    const groups = await getParticipatingGroups(sock).catch(() => []);
    const entries = (groups || [])
        .filter((entry) => String(entry?.jid || '').endsWith('@g.us'))
        .map((entry) => ({ jid: entry.jid, name: String(entry.name || entry.jid) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    if (entries.length) setLastList(chat, entries);
    return entries;
}

async function groupName(sock, jid) {
    try {
        const meta = await sock.groupMetadata(jid);
        if (meta?.subject) return String(meta.subject);
    } catch {}
    return jid;
}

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

/** التحكم بالبوت متاح للأونر والنخبة فقط. */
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

function resolveTarget(entries, raw) {
    const value = norm(raw).trim();
    if (!value) return null;

    if (GROUP_JID_RE.test(value)) {
        return entries.find((g) => g.jid === value) || { jid: value, name: value };
    }

    const index = Number(value);
    if (Number.isInteger(index) && index >= 1 && index <= entries.length) {
        return entries[index - 1];
    }

    const needle = fold(value);
    if (!needle) return null;
    return entries.find((g) => fold(g.name) === needle)
        || entries.find((g) => fold(g.name).includes(needle))
        || null;
}

function statusBody(group, stopped) {
    return [
        kvRow('الـقـروب', group.name),
        kvRow('الـحـالـة', stopped ? '⛔ البوت متوقف هنا' : '✅ البوت يعمل هنا'),
        kvRow('الـمـعـرّف', `\`${group.jid}\``),
        '',
        stopped
            ? 'متوقف كلياً: لا أوامر، لا ردود، ولا حماية تلقائية حتى تعيد تشغيله.'
            : 'يعمل: يستجيب للأوامر ويطبّق إعدادات الحماية الخاصة به.',
    ].join('\n');
}

function statusButtons(prefix, group) {
    return [
        quickButton('تشغيل البوت', `${prefix}بوت تشغيل ${group.jid}`),
        quickButton('إيقاف البوت', `${prefix}بوت ايقاف ${group.jid}`),
        quickButton('قروب آخر', `${prefix}بوت`),
    ];
}

async function showPicker(sock, chat, msg, prefix) {
    const entries = await fetchGroups(sock, chat);
    if (!entries.length) {
        return sock.sendMessage(chat, {
            text: atheerCard('تشغيل وإيقاف البوت.', 'لا توجد قروبات يشارك فيها البوت حالياً.'),
        }, { quoted: msg });
    }

    const shown = entries.slice(0, 30);
    const sections = [];
    for (let i = 0; i < shown.length; i += 10) {
        sections.push({
            title: `القروبات ${i + 1}-${Math.min(i + 10, shown.length)}`,
            rows: shown.slice(i, i + 10).map((group, offset) => ({
                // لا نقطع الاسم نحن؛ واتساب يقصّ عنوان الزر، ولذلك نعرض
                // القائمة الكاملة بأسماء كاملة في نص البطاقة أيضاً.
                title: `${isGroupBotStopped(group.jid) ? '⛔' : '✅'} ${i + offset + 1}. ${group.name}`,
                // الاسم الكامل في الوصف أيضاً: عنوان الزر يقصّه واتساب عند 24 حرفاً.
                description: group.name,
                id: `${prefix}بوت ${group.jid}`,
            })),
        });
    }

    const stoppedCount = getStoppedGroups().length;
    const fullList = shown
        .map((group, i) => `${i + 1}. ${isGroupBotStopped(group.jid) ? '⛔' : '✅'} ${group.name}`)
        .join('\n');
    return sendInteractiveCard(sock, chat, {
        title: 'تشغيل وإيقاف البوت في قروب.',
        body: [
            kvRow('الـقـروبات', entries.length),
            kvRow('الـمـوقـوفـة', stoppedCount),
            '',
            'اختر القروب من الأزرار، ثم اضغط «تشغيل البوت» أو «إيقاف البوت».',
            'ويمكنك كتابة: `.بوت تشغيل 3` أو `.بوت ايقاف اسم القروب`.',
            '',
            '*أسماء القروبات كاملة:*',
            fullList,
        ].filter((line) => line !== null).join('\n'),
        buttons: [
            selectMenuButton('اختر القروب', sections),
            quickButton('القروبات الموقوفة', `${prefix}بوت حالة`),
        ],
        fallbackHint: `اكتب \`${prefix}بوت <رقم أو اسم القروب>\` لعرض حالته، أو \`${prefix}بوت تشغيل 3\` لتشغيله.`,
        quoted: msg,
    });
}

async function showStatus(sock, chat, msg, prefix, group) {
    const stopped = isGroupBotStopped(group.jid);
    const name = group.name === group.jid ? await groupName(sock, group.jid) : group.name;
    return sendInteractiveCard(sock, chat, {
        title: stopped ? 'البوت متوقف في هذا القروب.' : 'البوت يعمل في هذا القروب.',
        body: statusBody({ ...group, name }, stopped),
        buttons: statusButtons(prefix, group),
        fallbackHint: `\`${prefix}بوت ${stopped ? 'تشغيل' : 'ايقاف'} ${group.jid}\``,
        quoted: msg,
    });
}

async function showStopped(sock, chat, msg) {
    const stopped = getStoppedGroups();
    if (!stopped.length) {
        return sock.sendMessage(chat, {
            text: atheerCard('القروبات الموقوفة.', 'البوت يعمل في كل القروبات — لا يوجد قروب موقوف.'),
        }, { quoted: msg });
    }
    const lines = [];
    for (const jid of stopped.slice(0, 40)) {
        lines.push(`• ${await groupName(sock, jid)}\n  \`${jid}\``);
    }
    const extra = stopped.length > 40 ? `\n+${stopped.length - 40} آخرين` : '';
    return sock.sendMessage(chat, {
        text: atheerCard('القروبات الموقوفة.', `${lines.join('\n')}${extra}\n\nللتشغيل: \`.بوت تشغيل اسم القروب\``),
    }, { quoted: msg });
}

async function applyAction(sock, chat, msg, prefix, group, start) {
    const name = group.name === group.jid ? await groupName(sock, group.jid) : group.name;
    setGroupBotStopped(group.jid, !start);
    const stopped = isGroupBotStopped(group.jid);
    return sendInteractiveCard(sock, chat, {
        title: start ? 'تم تشغيل البوت.' : 'تم إيقاف البوت.',
        body: [
            kvRow('الـقـروب', name),
            kvRow('الـحـالـة', stopped ? '⛔ متوقف كلياً' : '✅ يعمل'),
            kvRow('الـمـعـرّف', `\`${group.jid}\``),
            '',
            stopped
                ? 'لن يستجيب البوت لأي أمر في هذا القروب ولن يطبّق حمايته حتى تعيد تشغيله.'
                : 'البوت يستجيب للأوامر من جديد ويطبّق إعدادات حماية هذا القروب.',
        ].join('\n'),
        buttons: statusButtons(prefix, group),
        fallbackHint: `\`${prefix}بوت تشغيل ${group.jid}\` أو \`${prefix}بوت ايقاف ${group.jid}\``,
        quoted: msg,
    });
}

async function execute({ sock, msg, args = [], sender }) {
    const chat = msg.key.remoteJid;
    const isGroup = String(chat || '').endsWith('@g.us');
    const prefix = config.prefix || '.';

    if (!(await canManage({ sock, msg, sender }))) {
        return sock.sendMessage(chat, {
            text: atheerCard('تشغيل وإيقاف البوت.', 'هذا الأمر للنخبة أو الأونر فقط.'),
        }, { quoted: msg });
    }

    const first = norm(args[0] || '').trim().toLowerCase();
    let action = null;
    let rest = args;

    if (ON_WORDS.includes(first)) {
        action = 'on';
        rest = args.slice(1);
    } else if (OFF_WORDS.includes(first)) {
        action = 'off';
        rest = args.slice(1);
    } else if (LIST_WORDS.includes(first)) {
        return showStopped(sock, chat, msg);
    } else if (['اختر', 'اختيار', 'قائمة'].includes(first)) {
        return showPicker(sock, chat, msg, prefix);
    }

    const rawTarget = rest.find((arg) => GROUP_JID_RE.test(String(arg || '').trim()))
        || rest.join(' ').trim();

    let group = null;
    if (rawTarget) {
        let entries = getLastList(chat);
        if (!entries.length) entries = await fetchGroups(sock, chat);
        group = resolveTarget(entries, rawTarget);
        if (!group && GROUP_JID_RE.test(norm(rawTarget).trim())) {
            // معرّف مباشر لقروب لا يظهر في القائمة (مثلاً خرج البوت منه) — نتحقق منه فقط.
            group = { jid: norm(rawTarget).trim(), name: await groupName(sock, norm(rawTarget).trim()) };
        }
    } else if (isGroup) {
        group = { jid: chat, name: chat };
    }

    if (!group) {
        if (rawTarget) {
            return sock.sendMessage(chat, {
                text: atheerCard(
                    'لم أجد هذا القروب.',
                    `لم أطابق: \`${rawTarget}\`\n\nأرسل \`.بوت\` لعرض القروبات بالأزرار، أو استخدم رقم القروب من القائمة أو اسمه كما هو.`
                ),
            }, { quoted: msg });
        }
        return showPicker(sock, chat, msg, prefix);
    }

    if (action === 'on') return applyAction(sock, chat, msg, prefix, group, true);
    if (action === 'off') return applyAction(sock, chat, msg, prefix, group, false);
    return showStatus(sock, chat, msg, prefix, group);
}

export default { Atheer, execute };
