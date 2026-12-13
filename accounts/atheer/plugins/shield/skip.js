// ══════════════════════════════════════════════════════════════════════════════
//  skip.js — أمر «.سكيب / .امان»: إعفاء أعضاء من طرد ربط الأجهزة/البوتات
//  - «قروب الأمان»: تختار قروباً واحداً، وكل أعضائه معفيّون من الطرد في كل
//    القروبات ما داموا داخل قروب الأمان (الإعفاء مرتبط بالعضوية ويُحدَّث تلقائياً
//    عند الدخول والخروج).
//  - «أرقام الأمان»: أرسل رقم الهاتف مباشرة فيُضاف إلى إعفاء عالمي دائم:
//    `.سكيب 2135xxxxxxx` أو `.سكيب اضافة 2135xxxxxxx`.
//  - `.سكيب` وحده يعرض لوحة الأمان: قروب الأمان + عدد الأرقام + إجراءات سريعة.
//  - `.سكيب قائمة` يعرض الحالة، `.سكيب ازالة <رقم>` يزيل رقماً من الأمان،
//    `.سكيب مسح` يفرّغ أرقام الأمان، `.سكيب قروب ازالة` يلغي قروب الأمان.
//  - تبقى قائمة «سكيب» القديمة لكل قروب محفوظة ومحترمة (لا تراجع).
//  - يُطبَّق الإعفاء في جميع مسارات الطرد: الفحص الفوري، الدوري، والقسري،
//    وعند الدخول المباشر أو قبول الطلبات.
// ══════════════════════════════════════════════════════════════════════════════

import configImport from '../../core/config.js';
import {
    getSkippedMembers,
    addSkippedMembers,
    removeSkippedMembers,
    clearSkippedMembers,
    getSafeGroupId,
    setSafeGroupId,
    clearSafeGroupId,
    getSafetyMembers,
    addSafetyMembers,
    removeSafetyMembers,
    clearSafetyMembers,
    setSafeGroupMembers,
    addSafeGroupMember,
    removeSafeGroupMember,
    getSafeGroupMemberCount,
} from '../../core/botLinkProtection.js';
import { getCachedGroupMetadata, getParticipatingGroups, isGroupAdminFast, normalizePureId } from '../../engine/waCache.js';
import { checkUsersLinkedDevices, scanRequestsForSkip } from './join-guard.js';
import { rememberFromParticipants, resolvePnJidForLid } from '../../core/lid-map.js';
import { formatMention, displayName } from '../../core/mentions.js';
import {
    atheerCard,
    sendInteractiveCard,
    sendMentionNote,
    quickButton,
    selectMenuButton,
    startAtheerLoader,
    formatArabicDeviceCount,
    kvRow,
    statusMark,
} from '../../core/ui.js';

const OWNER_NUMBER = configImport?.owner
    ? String(configImport.owner).replace(/\D/g, '')
    : '';

const Atheer = {
    command:     ['سكيب', 'skip', 'امان', 'أمان'],
    description: 'أمان ربط الأجهزة: قروب أمان وأرقام معفاة في كل القروبات',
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

function setLastScan(chatId, list, addressingMode = '') {
    lastScan.delete(chatId);
    lastScan.set(chatId, { at: Date.now(), list, addressingMode });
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
    let meta = await getCachedGroupMetadata(sock, chatId);
    let participants = Array.isArray(meta?.participants) ? meta.participants : [];
    // قائمة المشاركة المختصرة قد تخلو من phoneNumber لأصحاب lid؛
    // الجلب الكامل يحمل الرقم فيصبح المنشن أخضر حقيقياً بدل معرّف lid.
    const needsNumbers = participants.some((p) => p && String(p.id || '').endsWith('@lid') && !p.phoneNumber && !p.phone_number);
    if (needsNumbers) {
        try {
            const full = await getCachedGroupMetadata(sock, chatId, { forceRefresh: true });
            if (Array.isArray(full?.participants) && full.participants.length) {
                meta = full;
                participants = full.participants;
                rememberFromParticipants(participants);
            }
        } catch {}
    }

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

        const pn = String(participant.phoneNumber || '').endsWith('@s.whatsapp.net')
            ? String(participant.phoneNumber)
            : (ids.find((id) => id.endsWith('@s.whatsapp.net')) || '');
        const pure = normalizePureId(pn || ids[0]);
        if (!pure) continue;
        if (botPure && pure === botPure) continue;
        if (OWNER_NUMBER && pure === OWNER_NUMBER) continue;
        if (skipped.has(pure)) continue;
        if (ids.some((id) => skipped.has(normalizePureId(id)))) continue;

        const queryJid = pn || ids.find((id) => id.endsWith('@s.whatsapp.net')) || ids[0];
        candidatesList.push({
            pure,
            pn,
            jid: String(participant.id || queryJid),
            queryJid,
            candidates: ids,
            name: String(participant.notify || participant.name || '').trim(),
        });
    }

    // لمن بقي بلا رقم: نحاول حله من السجل/الجلسة قبل عرض القائمة.
    const unresolved = candidatesList.filter((entry) => !entry.pn);
    if (unresolved.length) {
        await Promise.all(unresolved.map(async (entry) => {
            try {
                const resolved = await resolvePnJidForLid(sock, entry.jid || entry.queryJid);
                if (resolved) {
                    entry.pn = resolved;
                    entry.queryJid = resolved;
                    if (!entry.candidates.includes(resolved)) entry.candidates.push(resolved);
                }
            } catch {}
        }));
    }

    const addressingMode = String(meta?.addressingMode || '').toLowerCase();

    if (!candidatesList.length) {
        return { groupName: String(meta?.subject || chatId), scanned: 0, found: [], addressingMode };
    }

    const devMap = await checkUsersLinkedDevices(sock, candidatesList.map((entry) => entry.queryJid));
    const found = [];
    for (const entry of candidatesList) {
        const info = devMap.get(entry.pure) || devMap.get(normalizePureId(entry.queryJid));
        if (!info?.verified || !info.hasLinkedDevice) continue;
        found.push({ ...entry, linkedDevices: info.linkedDevices || [] });
    }

    return { groupName: String(meta?.subject || chatId), scanned: candidatesList.length, found, addressingMode };
}

/** نتيجة منشن جاهزة حسب وجهة الإرسال (منشن حقيقي في القروب والخاص). */
function mentionFor(entry, destChat, addressingMode) {
    return formatMention(entry, { chatId: destChat, addressingMode });
}

/**
 * سطر مرقّم للعرض. `plain` يكتب اسماً/رقماً مقروءاً بلا @ — يلزم داخل
 * البطاقة التفاعلية لأنها لا تحوّل @الرقم إلى منشن، فيظهر رقماً خاماً.
 */
function displayTag(entry, index, { destChat = '', addressingMode = '', plain = false } = {}) {
    const m = mentionFor(entry, destChat, addressingMode);
    const label = plain ? displayName(entry) : m.label;
    const count = Array.isArray(entry.linkedDevices)
        ? entry.linkedDevices.length
        : (Number.isFinite(entry.count) ? entry.count : null);
    const devices = count === null ? 'تعذر التحقق' : formatArabicDeviceCount(count);
    return `${index}. ${label} — ${devices}`;
}

/** يُزيل رسالة التحميل بعد انتهاء الفحص. */
async function dismissLoader(sock, chatId, loader) {
    if (!loader?.key) return;
    try {
        await sock.sendMessage(chatId, { delete: loader.key });
    } catch {}
}

/** بطاقة الاختيار بعد تحديد القروب: طلبات الانضمام أو الأعضاء. */
async function sendTargetChoice(sock, chatId, msg) {
    return sendInteractiveCard(sock, chatId, {
        title: 'سكيب.',
        body:
            'اختر ما تريد فحصه في القروب المحدد:\n\n' +
            '• *الطلبات*: طلبات الانضمام المعلقة وأجهزتها المرتبطة.\n' +
            '• *الأعضاء*: أعضاء القروب الحاليون وأجهزتهم المرتبطة.\n\n' +
            'بعد عرض القائمة المرقّمة أرسل الأرقام لاستثنائهم، مثل `.سكيب 1 2`.',
        buttons: [
            quickButton('الطلبات', '.سكيب طلبات'),
            quickButton('الأعضاء', '.سكيب اعضاء'),
        ],
        fallbackHint: '`.سكيب طلبات` | `.سكيب اعضاء`',
        quoted: sock.privateOrigin ? null : msg,
    });
}

/** فحص طلبات الانضمام في القروب المحدد وعرضها مرقّمة للاستثناء. */
async function showRequestsScan(sock, chatId, msg, targetGroup = chatId) {
    const loader = await startAtheerLoader(
        sock, chatId, 'فحص الطلبات.', 'جارٍ جلب الطلبات وفحص الأجهزة المرتبطة...',
        sock.privateOrigin || !isGroupJid(chatId) ? null : msg, 20
    );
    let result = null;
    try {
        result = await scanRequestsForSkip(sock, targetGroup);
    } catch (e) {
        await dismissLoader(sock, chatId, loader);
        return sock.sendMessage(chatId, {
            text: atheerCard('تعذر جلب الطلبات.', `تأكد أن البوت مشرف في القروب:\n${e?.message || e}`),
        }, { quoted: sock.privateOrigin || !isGroupJid(chatId) ? undefined : msg });
    }
    await dismissLoader(sock, chatId, loader);

    const { groupName, list, addressingMode } = result;
    if (!list.length) {
        setLastScan(chatId, []);
        return sendToGroupOrChat(sock, chatId, {
            text: atheerCard('سكيب الطلبات.', `القروب «${groupName}» لا يوجد فيه أي طلب مرتبط بجهاز.\nغير المرتبطين لا يظهرون في هذه القائمة إطلاقاً.`),
        }, msg);
    }

    const shown = list.slice(0, MAX_LISTED);
    setLastScan(chatId, shown, addressingMode);

    const destChat = sock.privateOrigin || !isGroupJid(chatId) ? '' : chatId;
    const groupSuffix = targetGroup && targetGroup !== chatId ? ` ${targetGroup}` : '';
    const lines = shown.map((entry, index) => displayTag(entry, index + 1, { destChat, addressingMode, plain: true }));
    const extra = list.length > shown.length
        ? `\n\nتُعرض أول ${shown.length} من ${list.length}.`
        : '';
    const body = [
        `القروب: ${groupName}`,
        `الطلبات المرتبطة بجهاز (${list.length}):`,
        '',
        lines.join('\n'),
        extra,
        '',
        'اكتب أرقامهم بالترتيب لاستثنائهم، مثل:',
        '`.سكيب 1 2` — يستثني أول اثنين.',
    ].join('\n');

    const quoted = sock.privateOrigin || !isGroupJid(chatId) ? null : msg;
    const card = await sendInteractiveCard(sock, chatId, {
        title: 'سكيب الطلبات.',
        body,
        buttons: [
            quickButton('فحص الأعضاء', `.سكيب اعضاء${groupSuffix}`),
            quickButton('قائمة الأمان', '.سكيب قائمة'),
        ],
        fallbackHint: '`.سكيب 1 2` | `.سكيب اعضاء` | `.سكيب قائمة`',
        quoted,
    });
    // المنشن الحقيقي في رسالة نصية قصيرة منفصلة (البطاقة تعرض أسماء فقط).
    await sendMentionNote(sock, chatId, shown, {
        title: 'منشنات الطلبات',
        addressingMode,
        quoted,
    });
    return card;
}

async function sendToGroupOrChat(sock, chatId, content, msg) {
    // من الخاص يبقى الرد في الخاص: لا نرسل شيئاً إلى القروب.
    if (sock.privateOrigin) {
        return sock.sendMessage(chatId, content);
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

async function showScan(sock, chatId, msg, targetGroup = chatId) {
    const loader = await startAtheerLoader(
        sock, chatId, 'فحص الأعضاء.', 'جارٍ فحص أجهزة أعضاء القروب...',
        sock.privateOrigin || !isGroupJid(chatId) ? null : msg, 20
    );
    const { groupName, scanned, found, addressingMode } = await collectLinkedMembers(sock, targetGroup);
    await dismissLoader(sock, chatId, loader);
    if (!found.length) {
        setLastScan(chatId, []);
        return sendToGroupOrChat(sock, chatId, {
            text: atheerCard('سكيب رابطي الأجهزة.', `القروب «${groupName}» نظيف.\n✦ الأعضاء المفحوصون: \`${scanned}\`\n✦ لا يوجد من ربط جهازاً/بوتاً حالياً.`),
        }, msg);
    }

    const shown = found.slice(0, MAX_LISTED);
    setLastScan(chatId, shown, addressingMode);

    const destChat = sock.privateOrigin || !isGroupJid(chatId) ? '' : chatId;
    const mentions = [...new Set(shown.flatMap((entry) => mentionFor(entry, destChat, addressingMode).mentions))];
    const lines = shown.map((entry, index) => displayTag(entry, index + 1, { destChat, addressingMode }));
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

    const destChat = sock.privateOrigin ? '' : chatId;
    const mentions = [...new Set(picked.flatMap((member) => mentionFor(member, destChat, entry.addressingMode).mentions))];
    const lines = picked.map((member, index) => displayTag(member, index + 1, {
        destChat,
        addressingMode: entry.addressingMode,
    }));
    const invalidNote = invalid.length ? `\n\nأرقام خارج القائمة تم تجاهلها: ${invalid.join(', ')}` : '';
    await sendToGroupOrChat(sock, chatId, {
        text: atheerCard('تم الاستثناء من الطرد.', `لن يُطرد هؤلاء حتى لو ربطوا جهازاً أو بوتاً لاحقاً:\n\n${lines.join('\n')}${invalidNote}\n\nلإعادتهم للحماية: \`.سكيب ازالة <رقم>\``),
        mentions,
    }, msg);
    return true;
}

/** هل المرسل مشرف في أي قروب يشارك فيه البوت؟ (لأوامر الأمان من الخاص). */
async function isAdminInAnyBotGroup(sock, senderIds) {
    const wanted = new Set(senderIds.map((id) => normalizePureId(id)).filter(Boolean));
    if (!wanted.size) return false;
    try {
        const groups = await getParticipatingGroups(sock);
        for (const entry of groups || []) {
            const meta = entry?.meta;
            const participants = Array.isArray(meta?.participants) ? meta.participants : [];
            for (const participant of participants) {
                if (!participant) continue;
                const admin = participant.admin;
                if (!(admin === 'admin' || admin === 'superadmin' || admin === true)) continue;
                if (idsOfParticipant(participant).some((id) => wanted.has(normalizePureId(id)))) return true;
            }
        }
    } catch {}
    return false;
}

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
    // أوامر الأمان تعمل من الخاص أيضاً: يكفي أن يكون المرسل مشرفاً في أحد قروبات البوت.
    if (!isGroupJid(chatId) && await isAdminInAnyBotGroup(sock, senderIds)) return true;
    return false;
}

const isGroupJid = (value) => String(value || '').endsWith('@g.us');

/** كل معرّفات عضو واحد بصيغها (رقم / lid / جهاز). */
function idsOfParticipant(participant) {
    if (!participant) return [];
    if (typeof participant === 'object') {
        return [participant.id, participant.lid, participant.lidJid, participant.jid,
            participant.phoneNumber, participant.phone_number].filter(Boolean).map(String);
    }
    return [String(participant)];
}

async function groupNameOf(sock, groupId) {
    try {
        const meta = await getCachedGroupMetadata(sock, groupId);
        return String(meta?.subject || groupId);
    } catch {
        return String(groupId);
    }
}

/** يحفظ قروب الأمان فوراً ويلتقط أعضاءه الحاليين ليكون الإعفاء سارياً من اللحظة. */
async function persistSafeGroup(sock, groupId) {
    const id = setSafeGroupId(groupId);
    if (!id) return { ok: false };
    try {
        const meta = await getCachedGroupMetadata(sock, id, { forceRefresh: true });
        setSafeGroupMembers((meta?.participants || []).map(idsOfParticipant));
    } catch {
        setSafeGroupMembers([]);
    }
    return { ok: true, id, name: await groupNameOf(sock, id), count: getSafeGroupMemberCount() };
}

/** كل قروبات البوت مرتبة بالاسم، بنفس الشكل الذي نبنيه في المنتقي. */
async function listBotGroups(sock) {
    const groups = await getParticipatingGroups(sock).catch(() => []);
    return (groups || [])
        .filter((entry) => isGroupJid(entry?.jid))
        .map((entry) => ({ jid: entry.jid, name: String(entry.name || entry.jid) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

function buildGroupSections(entries, { current = '', prefix = '', description = 'اختيار القروب' } = {}) {
    const sections = [];
    for (let i = 0; i < entries.length; i += 10) {
        sections.push({
            title: `القروبات ${i + 1}-${Math.min(i + 10, entries.length)}`,
            rows: entries.slice(i, i + 10).map((entry, offset) => {
                const index = i + offset + 1;
                const selected = entry.jid === current;
                return {
                    title: `${selected ? '✓ ' : ''}${index}. ${entry.name}`.slice(0, 60),
                    description: selected ? 'المحدد حالياً' : description,
                    id: `${prefix} ${entry.jid}`,
                };
            }),
        });
    }
    return sections;
}

/** قائمة اختيار قروب الأمان من الخاص (كل قروبات البوت). */
async function sendSafeGroupPicker(sock, chatId, msg) {
    const entries = await listBotGroups(sock);
    if (!entries.length) {
        return sock.sendMessage(chatId, {
            text: atheerCard('قروب الأمان.', 'لا توجد قروبات يشارك فيها البوت حالياً.'),
        }, { quoted: msg });
    }
    const sections = buildGroupSections(entries, {
        current: getSafeGroupId(),
        prefix: '.سكيب قروب',
        description: 'تعيين كقروب أمان',
    });
    return sendInteractiveCard(sock, chatId, {
        title: 'قروب الأمان.',
        body:
            'أعضاء القروب الذي تختاره يُعفون من طرد ربط الأجهزة في كل القروبات ما داموا أعضاء فيه.\n\n' +
            'اختر القروب من القائمة، أو أرسل `.سكيب قروب <jid>` مباشرة.',
        buttons: [selectMenuButton('اختر قروب الأمان', sections)],
        fallbackHint: '`.سكيب قروب <jid>`',
        quoted: msg,
    });
}

/** قائمة اختيار القروب الذي نفحصه لـ«.سكيب طلبات/اعضاء» من الخاص. */
async function sendScanGroupPicker(sock, chatId, msg, kind) {
    const entries = await listBotGroups(sock);
    const isReq = kind === 'طلبات';
    if (!entries.length) {
        return sock.sendMessage(chatId, {
            text: atheerCard(isReq ? 'سكيب الطلبات.' : 'سكيب الأعضاء.', 'لا توجد قروبات يشارك فيها البوت حالياً.'),
        }, { quoted: msg });
    }
    const sections = buildGroupSections(entries, {
        prefix: `.سكيب ${kind}`,
        description: isReq ? 'فحص طلباته' : 'فحص أعضائه',
    });
    return sendInteractiveCard(sock, chatId, {
        title: isReq ? 'فحص طلبات قروب.' : 'فحص أعضاء قروب.',
        body: 'اختر القروب الذي تريد فحصه، وستبقى كل الردود هنا في الخاص.',
        buttons: [selectMenuButton('اختر القروب', sections)],
        fallbackHint: `\`.سكيب ${kind} <jid>\``,
        quoted: msg,
    });
}

/** `.سكيب قروب` / `.سكيب قروب <jid>` / `.سكيب قروب ازالة`. */
async function handleSafeGroup(sock, chatId, msg, rest, isGroupChat) {
    const first = String(rest[0] || '').trim().toLowerCase();
    if (['ازالة', 'إزالة', 'حذف', 'الغاء', 'إلغاء', 'مسح', 'clear', 'remove', 'off'].includes(first)) {
        const previous = getSafeGroupId();
        clearSafeGroupId();
        return sock.sendMessage(chatId, {
            text: atheerCard('قروب الأمان.', previous
                ? 'أُلغي قروب الأمان. لن يبقى أعضاؤه معفيّين بسبب العضوية (أرقام الأمان تبقى كما هي).'
                : 'لا يوجد قروب أمان محدّد أصلاً.'),
        }, { quoted: msg });
    }

    const explicit = rest.find((value) => isGroupJid(String(value || '').trim()));
    if (explicit) {
        const result = await persistSafeGroup(sock, explicit);
        return sock.sendMessage(chatId, {
            text: atheerCard('قروب الأمان.', result.ok
                ? `تم تعيين «${result.name}» كقروب أمان.\nأعضاؤه الحاليون (${result.count}) معفيّون من طرد ربط الأجهزة في كل القروبات ما داموا فيه.`
                : 'معرّف القروب غير صالح.'),
        }, { quoted: msg });
    }

    if (isGroupChat) {
        const result = await persistSafeGroup(sock, chatId);
        return sock.sendMessage(chatId, {
            text: atheerCard('قروب الأمان.', result.ok
                ? `تم تعيين هذا القروب كقروب أمان.\nأعضاؤه الحاليون (${result.count}) معفيّون من طرد ربط الأجهزة في كل القروبات ما داموا فيه.`
                : 'تعذر تعيين هذا القروب.'),
        }, { quoted: msg });
    }

    return sendSafeGroupPicker(sock, chatId, msg);
}

/** `.سكيب قائمة` — حالة قروب الأمان وأرقام الأمان. */
async function listSafety(sock, chatId, msg) {
    const safeGroup = getSafeGroupId();
    const safety = getSafetyMembers();
    const lines = [];
    if (safeGroup) {
        lines.push(`*قروب الأمان:* ${await groupNameOf(sock, safeGroup)}`);
        lines.push(`عدد أعضائه الآن: ${getSafeGroupMemberCount()}`);
    } else {
        lines.push('*قروب الأمان:* غير محدّد');
    }
    lines.push('');
    if (safety.length) {
        lines.push(`*أرقام الأمان (${safety.length}):*`);
        safety.slice(0, MAX_LISTED).forEach((pure, index) => lines.push(`${index + 1}. \`${pure}\``));
        if (safety.length > MAX_LISTED) lines.push(`و${safety.length - MAX_LISTED} آخرين غير معروضين.`);
    } else {
        lines.push('*أرقام الأمان:* لا توجد أرقام مضافة.');
    }
    lines.push('');
    lines.push('لإضافة رقم: `.سكيب <الرقم>`');
    lines.push('لإزالة رقم: `.سكيب ازالة <الرقم>`');
    return sock.sendMessage(chatId, { text: atheerCard('قائمة الأمان.', lines.join('\n')) }, { quoted: msg });
}

/** لوحة `.سكيب` بلا وسائط. */
async function showSafetyHome(sock, chatId, msg) {
    const safeGroup = getSafeGroupId();
    const safetyCount = getSafetyMembers().length;
    const lines = [
        kvRow('قروب الأمان', safeGroup ? `محدّد (${getSafeGroupMemberCount()} عضواً)` : 'غير محدّد'),
        kvRow('أرقام الأمان', String(safetyCount)),
        '',
        'أعضاء قروب الأمان وأرقام الأمان معفيّون من طرد ربط الأجهزة في *كل القروبات*.',
        '',
        '• أرسل رقم الهاتف مباشرة لإضافته: `.سكيب 2135xxxxxxx`',
        '• لتعيين قروب أمان: `.سكيب قروب`',
    ];
    return sendInteractiveCard(sock, chatId, {
        title: 'أمان ربط الأجهزة.',
        body: lines.join('\n'),
        buttons: [
            quickButton('قروب الأمان', '.سكيب قروب'),
            quickButton('قائمة الأمان', '.سكيب قائمة'),
        ],
        fallbackHint: '`.سكيب 2135xxxxxxx` | `.سكيب قروب` | `.سكيب قائمة`',
        quoted: msg,
    });
}

async function addSafetyByNumbers(sock, chatId, msg, ids) {
    const before = new Set(getSafetyMembers());
    const next = addSafetyMembers(ids);
    const added = ids.filter((id) => !before.has(normalizePureId(id)));
    return sock.sendMessage(chatId, {
        text: atheerCard('إضافة إلى الأمان.', added.length
            ? `أُضيف ${added.length} إلى الأمان، لن يُطردوا من أي قروب:\n\n${added.map((id) => `\`${normalizePureId(id)}\``).join('\n')}\n\nالمجموع الآن: ${next.length}.`
            : 'كل الأرقام المذكورة موجودة مسبقاً في الأمان.'),
    }, { quoted: msg });
}

async function removeSafetyByNumbers(sock, chatId, msg, ids) {
    const before = new Set(getSafetyMembers());
    removeSafetyMembers(ids);
    const removed = ids.map(normalizePureId).filter((id) => before.has(id));
    return sock.sendMessage(chatId, {
        text: atheerCard('إزالة من الأمان.', removed.length
            ? `أُعيد ${removed.length} إلى الحماية:\n${removed.map((id) => `\`${id}\``).join('\n')}`
            : 'لا يوجد أحد من الأرقام المذكورة في أرقام الأمان.'),
    }, { quoted: msg });
}

async function execute({ sock, msg, args, sender }) {
    const chatId = msg.key.remoteJid;
    const isGroupChat = isGroupJid(chatId);
    const sub = String(args[0] || '').trim().toLowerCase();

    if (!(await canManage(sock, chatId, msg, sender))) {
        return sock.sendMessage(chatId, {
            text: atheerCard('أمان ربط الأجهزة.', 'هذا الأمر متاح لمشرفي القروب أو النخبة فقط.'),
        }, { quoted: msg });
    }

    // قروب الأمان.
    if (['قروب', 'مجموعة', 'group'].includes(sub)) {
        return handleSafeGroup(sock, chatId, msg, args.slice(1), isGroupChat);
    }

    // قائمة الأمان.
    if (isArabicList(sub)) {
        return listSafety(sock, chatId, msg);
    }

    // المسار المتقدم: فحص طلبات/أعضاء قروب محدد ثم الاستثناء بالترتيب.
    const targetArg = args.slice(1).find((value) => isGroupJid(String(value || '').trim()));
    if (sub === 'طلبات' || sub === 'الطلبات') {
        const target = targetArg || (isGroupChat ? chatId : '');
        if (!target) return sendScanGroupPicker(sock, chatId, msg, 'طلبات');
        return showRequestsScan(sock, chatId, msg, target);
    }
    if (['اعضاء', 'أعضاء', 'الاعضاء', 'الأعضاء'].includes(sub)) {
        const target = targetArg || (isGroupChat ? chatId : '');
        if (!target) return sendScanGroupPicker(sock, chatId, msg, 'اعضاء');
        return showScan(sock, chatId, msg, target);
    }
    if (['فحص', 'تحديث', 'عرض'].includes(sub)) {
        const target = targetArg || (isGroupChat ? chatId : '');
        if (!target) return sendScanGroupPicker(sock, chatId, msg, 'اعضاء');
        return showScan(sock, chatId, msg, target);
    }

    // إضافة رقم إلى الأمان.
    if (['اضافة', 'إضافة', 'add'].includes(sub)) {
        const ids = inputIds(args.slice(1), msg);
        if (!ids.length) {
            return sock.sendMessage(chatId, {
                text: atheerCard('إضافة إلى الأمان.', 'أرسل رقم الهاتف أو منشن العضو:\n`.سكيب اضافة 2135xxxxxxx`'),
            }, { quoted: msg });
        }
        return addSafetyByNumbers(sock, chatId, msg, ids);
    }

    // إزالة رقم من الأمان.
    if (isArabicRemove(sub)) {
        const ids = inputIds(args.slice(1), msg);
        if (!ids.length) {
            return sock.sendMessage(chatId, {
                text: atheerCard('إزالة من الأمان.', 'أرسل الرقم أو منشن العضو:\n`.سكيب ازالة 2135xxxxxxx`\nولإلغاء قروب الأمان: `.سكيب قروب ازالة`'),
            }, { quoted: msg });
        }
        return removeSafetyByNumbers(sock, chatId, msg, ids);
    }

    // مسح أرقام الأمان (قروب الأمان لا يتغيّر).
    if (['مسح', 'تفريغ', 'clear'].includes(sub)) {
        const removed = getSafetyMembers().length;
        clearSafetyMembers();
        return sock.sendMessage(chatId, {
            text: atheerCard('مسح الأمان.', removed
                ? `أُعيد ${removed} رقماً إلى الحماية. قروب الأمان (إن وُجد) لم يتغيّر.`
                : 'أرقام الأمان فارغة أصلاً.'),
        }, { quoted: msg });
    }

    // رقم هاتف كامل مباشرة => إضافة إلى الأمان (التبسيط المطلوب).
    const phoneArgs = args.filter((value) => {
        const raw = String(value || '').trim();
        if (isGroupJid(raw)) return false;
        return /^\+?\d{6,}$/.test(raw.replace(/[^\d+]/g, ''));
    });
    if (phoneArgs.length && phoneArgs.length === args.length) {
        return addSafetyByNumbers(sock, chatId, msg, inputIds(args, msg));
    }

    // أرقام صغيرة فقط => اختيار من آخر فحص (السلوك القديم).
    if (args.length && args.every((value) => /^\d+$/.test(String(value).trim()))) {
        const handled = await addByNumbers(sock, chatId, msg, args);
        if (handled) return undefined;
    }

    if (!args.length) {
        return showSafetyHome(sock, chatId, msg);
    }

    return sendInteractiveCard(sock, chatId, {
        title: 'أمان ربط الأجهزة.',
        body:
            '`.سكيب` — لوحة الأمان.\n' +
            '`.سكيب <رقم>` — يضيف الرقم إلى الأمان العالمي.\n' +
            '`.سكيب قروب` — يعيّن قروب الأمان (أعضاؤه معفيّون في كل القروبات).\n' +
            '`.سكيب قروب ازالة` — يلغي قروب الأمان.\n' +
            '`.سكيب قائمة` — يعرض قروب الأمان وأرقامه.\n' +
            '`.سكيب ازالة <رقم>` — يزيل رقماً من الأمان.\n' +
            '`.سكيب مسح` — يفرّغ أرقام الأمان.\n' +
            '`.سكيب اعضاء` / `.سكيب طلبات` — فحص متقدم لقروب محدد.',
        buttons: [
            quickButton('قروب الأمان', '.سكيب قروب'),
            quickButton('قائمة الأمان', '.سكيب قائمة'),
        ],
        fallbackHint: '`.سكيب <رقم>` | `.سكيب قروب` | `.سكيب قائمة`',
        quoted: msg,
    });
}

/* يبقي إعفاء قروب الأمان مطابقاً للعضوية: دخول يضيف، خروج يزيل. */
function safeGroupMembershipHandler(sock, event) {
    const safeGroup = getSafeGroupId();
    if (!safeGroup || event?.id !== safeGroup) return;
    const action = String(event?.action || '').toLowerCase();
    if (action !== 'add' && action !== 'remove') return;
    const participants = Array.isArray(event.participants) ? event.participants : [];
    if (!participants.length) return;
    const ids = participants.map(idsOfParticipant);
    if (action === 'add') addSafeGroupMember(ids);
    else removeSafeGroupMember(ids);
}

if (!global.groupEvHandlers) global.groupEvHandlers = [];
safeGroupMembershipHandler.__pluginTag = 'skip-safe-group';
global.groupEvHandlers = global.groupEvHandlers.filter((h) => h.__pluginTag !== 'skip-safe-group');
global.groupEvHandlers.push(safeGroupMembershipHandler);

export default { Atheer, execute };
