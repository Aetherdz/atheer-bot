// ══════════════════════════════════════════════════════════════════════════════
//  skip.js — أمر «.سكيب»: استثناء أعضاء من طرد ربط الأجهزة/البوتات
//  - يعرض كل من ربط جهازاً/بوتاً في القروب مرقّمين بالترتيب.
//  - العضو يكتب `.سكيب 1 2 3` فيُستثنى أول ثلاثة بالترتيب فلا يُطردون
//    حتى لو ربطوا جهازاً جديداً لاحقاً (حتى بعد إعادة التشغيل).
//  - `.سكيب قائمة` لعرض المستثنين، `.سكيب ازالة <رقم>` لإعادتهم للحماية،
//    `.سكيب مسح` لحذف القائمة كاملة.
//  - يُطبَّق الاستثناء في جميع مسارات الطرد: الفحص الفوري، الدوري، والقسري،
//    وعند الدخول المباشر أو قبول الطلبات.
// ══════════════════════════════════════════════════════════════════════════════

import configImport from '../../core/config.js';
import {
    getSkippedMembers,
    addSkippedMembers,
    removeSkippedMembers,
    clearSkippedMembers,
} from '../../core/botLinkProtection.js';
import { getCachedGroupMetadata, isGroupAdminFast, normalizePureId } from '../../engine/waCache.js';
import { checkUsersLinkedDevices } from './join-guard.js';
import {
    atheerCard,
    sendInteractiveCard,
    quickButton,
    formatArabicDeviceCount,
} from '../../core/ui.js';

const OWNER_NUMBER = configImport?.owner
    ? String(configImport.owner).replace(/\D/g, '')
    : '';

const Atheer = {
    command:     ['سكيب', 'skip'],
    description: 'استثناء أعضاء من طرد ربط الأجهزة/البوتات',
    elite:       'on',
    group:       true,
    prv:         false,
    lock:        'off',
};

// آخر قائمة مرقّمة لكل قروب، حتى يختار المستخدم أرقاماً من نفس الترتيب المعروض.
const lastScan = new Map(); // chatId -> { at, list: [{ pure, jid, queryJid, candidates, name, linkedDevices }] }
const LAST_SCAN_TTL_MS = 15 * 60_000;
const LAST_SCAN_LIMIT = 300;
const MAX_LISTED = 40;

const isArabicRemove = (s) => ['ازالة', 'إزالة', 'حذف', 'الغاء', 'إلغاء', 'remove'].includes(s);
const isArabicList = (s) => ['قائمة', 'المستثنين', 'المستثنون', 'list'].includes(s);

function setLastScan(chatId, list) {
    lastScan.delete(chatId);
    lastScan.set(chatId, { at: Date.now(), list });
    if (lastScan.size <= LAST_SCAN_LIMIT) return;
    const cutoff = Date.now() - LAST_SCAN_TTL_MS;
    for (const [key, value] of lastScan) {
        if (value.at < cutoff) lastScan.delete(key);
    }
    while (lastScan.size > LAST_SCAN_LIMIT) {
        const oldest = lastScan.keys().next().value;
        if (oldest === undefined) break;
        lastScan.delete(oldest);
    }
}

function getLastScan(chatId) {
    const entry = lastScan.get(chatId);
    if (!entry) return null;
    if (Date.now() - entry.at > LAST_SCAN_TTL_MS) {
        lastScan.delete(chatId);
        return null;
    }
    return entry;
}

/** أرقام صرفة من الوسائط والمنشنات (يقبل @رقم أو رقم بصيغته). */
function inputIds(args, msg) {
    const raw = [];
    const context = msg?.message?.extendedTextMessage?.contextInfo
        || msg?.message?.imageMessage?.contextInfo
        || msg?.message?.videoMessage?.contextInfo
        || null;
    for (const jid of context?.mentionedJid || []) raw.push(jid);
    for (const arg of args || []) raw.push(arg);
    return [...new Set(raw
        .map((value) => normalizePureId(value))
        .filter((value) => value.length >= 7))];
}

/** يجمع كل من ربط جهازاً/بوتاً في القروب (باستثناء المشرفين والبوت والأونر والمستثنين). */
async function collectLinkedMembers(sock, chatId) {
    const meta = await getCachedGroupMetadata(sock, chatId);
    const participants = Array.isArray(meta?.participants) ? meta.participants : [];
    const botPure = normalizePureId(sock?.user?.id);
    const skipped = new Set(getSkippedMembers(chatId));

    const candidatesList = [];
    for (const participant of participants) {
        if (!participant) continue;
        if (participant.admin || participant.admin === 'admin' || participant.admin === 'superadmin') continue;

        const ids = [
            participant.id,
            participant.lid,
            participant.lidJid,
            participant.jid,
            participant.phoneNumber,
        ].filter(Boolean).map(String);
        if (!ids.length) continue;

        const pure = normalizePureId(participant.phoneNumber || ids[0]);
        if (!pure) continue;
        if (botPure && pure === botPure) continue;
        if (OWNER_NUMBER && pure === OWNER_NUMBER) continue;
        if (skipped.has(pure)) continue;
        if (ids.some((id) => skipped.has(normalizePureId(id)))) continue;

        const queryJid = String(participant.phoneNumber
            || ids.find((id) => id.endsWith('@s.whatsapp.net'))
            || ids[0]);
        candidatesList.push({
            pure,
            jid: String(participant.id || queryJid),
            queryJid,
            candidates: ids,
            name: String(participant.notify || participant.name || '').trim(),
        });
    }

    if (!candidatesList.length) {
        return { groupName: String(meta?.subject || chatId), scanned: 0, found: [] };
    }

    const devMap = await checkUsersLinkedDevices(sock, candidatesList.map((entry) => entry.queryJid));
    const found = [];
    for (const entry of candidatesList) {
        const info = devMap.get(entry.pure);
        if (!info?.verified || !info.hasLinkedDevice) continue;
        found.push({ ...entry, linkedDevices: info.linkedDevices || [] });
    }

    return { groupName: String(meta?.subject || chatId), scanned: candidatesList.length, found };
}

/** منشن أخضر إن أمكن (رقم حقيقي فقط)، وإلا عرض الرقم نصاً. */
function mentionOf(entry) {
    if (String(entry.queryJid || '').endsWith('@s.whatsapp.net')) return entry.queryJid;
    if (String(entry.jid || '').endsWith('@s.whatsapp.net')) return entry.jid;
    return '';
}

function displayTag(entry, index) {
    const mention = mentionOf(entry);
    const label = mention
        ? `@${normalizePureId(mention)}`
        : `\`${entry.pure}\``;
    const name = entry.name ? ` (${entry.name})` : '';
    return `${index}. ${label}${name} — ${formatArabicDeviceCount(entry.linkedDevices.length)}`;
}

async function sendToGroupOrChat(sock, chatId, content, msg) {
    if (sock.privateOrigin && typeof sock.sendToTarget === 'function') {
        const groupSock = Object.create(sock);
        groupSock.sendMessage = (jid, payload, opts) => sock.sendToTarget(jid, payload, opts);
        // البطاقة إلى القروب بلا اقتباس (رسالة الخاص الأصلية ليست في القروب).
        return groupSock.sendMessage(chatId, content);
    }
    return sock.sendMessage(chatId, content, { quoted: msg });
}

async function listSkipped(sock, chatId, msg) {
    const skipped = getSkippedMembers(chatId);
    if (!skipped.length) {
        return sock.sendMessage(chatId, {
            text: atheerCard('قائمة سكيب.', 'لا يوجد أعضاء مستثنون في هذا القروب.\nأرسل `.سكيب` لعرض رابطي الأجهزة ثم اختر أرقامهم.'),
        }, { quoted: msg });
    }

    let names = new Map();
    try {
        const meta = await getCachedGroupMetadata(sock, chatId);
        for (const participant of meta?.participants || []) {
            if (!participant) continue;
            const ids = [participant.id, participant.lid, participant.lidJid, participant.jid, participant.phoneNumber]
                .filter(Boolean).map(String);
            const label = String(participant.notify || participant.name || '').trim();
            if (!label) continue;
            for (const id of ids) {
                const pure = normalizePureId(id);
                if (pure) names.set(pure, label);
            }
        }
    } catch {}

    const lines = skipped.slice(0, MAX_LISTED).map((pure, index) => {
        const name = names.get(pure);
        return `${index + 1}. \`${pure}\`${name ? ` (${name})` : ''}`;
    });
    const extra = skipped.length > MAX_LISTED ? `\n\nو${skipped.length - MAX_LISTED} آخرين غير معروضين.` : '';
    return sock.sendMessage(chatId, {
        text: atheerCard('قائمة سكيب.', `المستثنون من طرد ربط الأجهزة (${skipped.length}):\n\n${lines.join('\n')}${extra}\n\nلإعادة أحدهم للحماية: \`.سكيب ازالة <رقمه>\``),
    }, { quoted: msg });
}

async function showScan(sock, chatId, msg) {
    const { groupName, scanned, found } = await collectLinkedMembers(sock, chatId);
    if (!found.length) {
        setLastScan(chatId, []);
        return sendToGroupOrChat(sock, chatId, {
            text: atheerCard('سكيب رابطي الأجهزة.', `القروب «${groupName}» نظيف.\n✦ الأعضاء المفحوصون: \`${scanned}\`\n✦ لا يوجد من ربط جهازاً/بوتاً حالياً.`),
        }, msg);
    }

    const shown = found.slice(0, MAX_LISTED);
    setLastScan(chatId, shown);

    const mentions = shown.map(mentionOf).filter(Boolean);
    const lines = shown.map((entry, index) => displayTag(entry, index + 1));
    const extra = found.length > shown.length
        ? `\n\nتُعرض أول ${shown.length} من ${found.length}.`
        : '';
    const body = [
        `القروب: ${groupName}`,
        `رابطو الأجهزة/البوتات (${found.length}):`,
        '',
        lines.join('\n'),
        extra,
        '',
        'اكتب أرقامهم بالترتيب لاستثنائهم، مثل:',
        '`.سكيب 1 2 3` — يستثني أول ثلاثة بالترتيب.',
    ].join('\n');

    await sendToGroupOrChat(sock, chatId, {
        text: atheerCard('سكيب رابطي الأجهزة.', body),
        mentions,
    }, msg);

    if (sock.privateOrigin) {
        await sock.sendMessage(chatId, {
            text: `أُرسلت قائمة رابطي الأجهزة إلى «${groupName}». اكتب \`.سكيب 1 2 3\` هنا للاستثناء.`,
        });
    }
    return undefined;
}

async function addByNumbers(sock, chatId, msg, args) {
    const entry = getLastScan(chatId);
    const numbers = [...new Set(args.map((value) => Number(String(value).trim())).filter((n) => Number.isInteger(n) && n > 0))];
    if (!numbers.length) return false;

    if (!entry || !entry.list.length) {
        await sock.sendMessage(chatId, {
            text: atheerCard('سكيب.', 'لا توجد قائمة محفوظة بعد.\nأرسل `.سكيب` أولاً ليُعرض رابطو الأجهزة بالترتيب، ثم اكتب أرقامهم.'),
        }, { quoted: msg });
        return true;
    }

    const invalid = numbers.filter((n) => n > entry.list.length);
    const picked = numbers.filter((n) => n <= entry.list.length).map((n) => entry.list[n - 1]);
    if (!picked.length) {
        await sock.sendMessage(chatId, {
            text: atheerCard('سكيب.', `الأرقام المطلوبة غير موجودة. القائمة الحالية فيها \`${entry.list.length}\` عضواً مرقّماً.`),
        }, { quoted: msg });
        return true;
    }

    addSkippedMembers(chatId, picked.flatMap((member) => [member.pure, member.jid, ...(member.candidates || [])]));

    const mentions = picked.map(mentionOf).filter(Boolean);
    const lines = picked.map((member, index) => displayTag(member, index + 1));
    const invalidNote = invalid.length ? `\n\nأرقام خارج القائمة تم تجاهلها: ${invalid.join(', ')}` : '';
    await sendToGroupOrChat(sock, chatId, {
        text: atheerCard('تم الاستثناء من الطرد.', `لن يُطرد هؤلاء حتى لو ربطوا جهازاً أو بوتاً لاحقاً:\n\n${lines.join('\n')}${invalidNote}\n\nلإعادتهم للحماية: \`.سكيب ازالة <رقم>\``),
        mentions,
    }, msg);
    if (sock.privateOrigin) {
        await sock.sendMessage(chatId, {
            text: `تم استثناء ${picked.length} عضواً من طرد ربط الأجهزة.`,
        });
    }
    return true;
}

/** هل يملك المرسل صلاحية تعديل قائمة سكيب؟ (الأونر/النخبة/مشرف القروب) */
async function canManage(sock, chatId, msg, sender) {
    if (msg?.key?.fromMe) return true;
    const senderIds = [sender?.pn, sender?.lid, msg?.key?.participant].filter(Boolean);
    if (OWNER_NUMBER && senderIds.some((id) => normalizePureId(id) === OWNER_NUMBER)) return true;
    try {
        if (sender?.pn && await sock.isElite?.({ sock, id: sender.pn })) return true;
    } catch {}
    try {
        const { isAdmin } = await isGroupAdminFast(sock, chatId, senderIds);
        if (isAdmin) return true;
    } catch {}
    return false;
}

async function execute({ sock, msg, args, sender }) {
    const chatId = msg.key.remoteJid;
    const sub = String(args[0] || '').trim().toLowerCase();

    if (!(await canManage(sock, chatId, msg, sender))) {
        return sock.sendMessage(chatId, {
            text: atheerCard('سكيب.', 'هذا الأمر متاح لمشرفي القروب أو النخبة فقط.'),
        }, { quoted: msg });
    }

    if (isArabicList(sub)) {
        return listSkipped(sock, chatId, msg);
    }

    if (['فحص', 'تحديث', 'عرض'].includes(sub)) {
        return showScan(sock, chatId, msg);
    }

    if (['مسح', 'تفريغ', 'clear'].includes(sub)) {
        const removed = getSkippedMembers(chatId).length;
        clearSkippedMembers(chatId);
        return sock.sendMessage(chatId, {
            text: atheerCard('مسح قائمة سكيب.', removed
                ? `أُعيد ${removed} عضواً إلى الحماية. سيُطردون عند ربط جهاز جديد.`
                : 'القائمة فارغة أصلاً.'),
        }, { quoted: msg });
    }

    if (isArabicRemove(sub)) {
        const rest = args.slice(1);
        if (!rest.length || ['الكل', 'كل', 'all'].includes(String(rest[0]).trim().toLowerCase())) {
            const removed = getSkippedMembers(chatId).length;
            clearSkippedMembers(chatId);
            return sock.sendMessage(chatId, {
                text: atheerCard('إزالة الاستثناء.', removed
                    ? `أُعيد ${removed} عضواً إلى الحماية.`
                    : 'القائمة فارغة أصلاً.'),
            }, { quoted: msg });
        }

        const ids = inputIds(rest, msg);
        if (!ids.length) {
            return sock.sendMessage(chatId, {
                text: atheerCard('إزالة الاستثناء.', 'أرسل الرقم أو منشن العضو: `.سكيب ازالة 2135xxxxxxx`'),
            }, { quoted: msg });
        }
        const before = new Set(getSkippedMembers(chatId));
        removeSkippedMembers(chatId, ids);
        const removed = ids.filter((id) => before.has(id));
        return sock.sendMessage(chatId, {
            text: atheerCard('إزالة الاستثناء.', removed.length
                ? `أُعيد ${removed.length} عضواً إلى الحماية:\n${removed.map((id) => `\`${id}\``).join('\n')}`
                : 'لم يُعثر على أحد من الأرقام المذكورة في قائمة الاستثناء.'),
        }, { quoted: msg });
    }

    if (['اضافة', 'إضافة', 'add'].includes(sub)) {
        const ids = inputIds(args.slice(1), msg);
        if (!ids.length) {
            return sock.sendMessage(chatId, {
                text: atheerCard('إضافة استثناء.', 'أرسل الرقم أو منشن العضو: `.سكيب اضافة 2135xxxxxxx`'),
            }, { quoted: msg });
        }
        const before = new Set(getSkippedMembers(chatId));
        addSkippedMembers(chatId, ids);
        const added = ids.filter((id) => !before.has(id));
        return sock.sendMessage(chatId, {
            text: atheerCard('إضافة استثناء.', added.length
                ? `أُضيف ${added.length} عضواً إلى قائمة سكيب:\n${added.map((id) => `\`${id}\``).join('\n')}`
                : 'كل الأرقام المذكورة مستثناة مسبقاً.'),
        }, { quoted: msg });
    }

    // أرقام فقط: اختيار من القائمة المعروضة بالترتيب.
    if (args.length && args.every((value) => /^\d+$/.test(String(value).trim()))) {
        const handled = await addByNumbers(sock, chatId, msg, args);
        if (handled) return undefined;
    }

    if (!args.length) {
        return showScan(sock, chatId, msg);
    }

    return sendInteractiveCard(sock, chatId, {
        title: 'سكيب رابطي الأجهزة.',
        body:
            '`.سكيب` — يعرض رابطي الأجهزة مرقّمين بالترتيب.\n' +
            '`.سكيب 1 2 3` — يستثني أول ثلاثة بالترتيب.\n' +
            '`.سكيب فحص` — إعادة فحص القروب الحالي.\n' +
            '`.سكيب قائمة` — المستثنون حالياً.\n' +
            '`.سكيب ازالة <رقم>` — إعادة عضو للحماية.\n' +
            '`.سكيب اضافة <رقم>` — استثناء مباشر برقم.\n' +
            '`.سكيب مسح` — حذف كل القائمة.',
        buttons: [
            quickButton('عرض رابطي الأجهزة', '.سكيب'),
            quickButton('قائمة المستثنين', '.سكيب قائمة'),
        ],
        fallbackHint: '`.سكيب` | `.سكيب 1 2 3` | `.سكيب قائمة` | `.سكيب ازالة <رقم>`',
        quoted: msg,
    });
}

export default { Atheer, execute };
