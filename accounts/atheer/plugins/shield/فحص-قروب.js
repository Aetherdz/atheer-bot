// ══════════════════════════════════════════════════════════════════════════════
//  فحص-قروب.js — كشف الأجهزة المرتبطة لأي قروب باختيار تفاعلي (Atheer v2.4)
//  - يدعم أصحاب اليوزرات (@lid) والأرقام الحقيقية مع منشن فعلي
//  - يعمل بـ .كشف هنا (داخل القروب) أو .كشف (اختيار أي قروب بالأزرار/الرقم/الاسم)
//  - الرد النهائي رسالة واحدة فقط (لا نسخة مكررة بعد التعديل).
// ══════════════════════════════════════════════════════════════════════════════

import { getCachedGroupMetadata, getParticipatingGroups, isRateLimitError } from '../../engine/waCache.js';
import { isGroupScanSkipped } from '../../core/protectionConfig.js';
import { resolveIdentityAsync, getLinkedDevicesBatch, pureId } from '../../core/identity.js';
import { rememberFromParticipants } from '../../core/lid-map.js';
import { formatMention } from '../../core/mentions.js';
import {
    atheerCard,
    startAtheerLoader,
    kvRow,
    noteBlock,
    sendInteractiveCard,
    selectMenuButton,
    quickButton,
    DECOR_RULE,
    decorRow,
} from '../../core/ui.js';

const command = {
    command: ['فحص_قروب', 'كشف', 'كشف_قروب', 'فحص_اجهزة'],
    description: 'كشف الأجهزة المرتبطة لأعضاء أي قروب مع دعم اليوزرات',
    elite: 'on',
    group: false,
    prv: false,
};

const GROUP_JID_RE = /^[0-9]{6,}(?:-[0-9]+)?@g\.us$/;
const norm = (s) => String(s || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const ARABIC_DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g;
const fold = (s) => norm(s).toLowerCase().replace(ARABIC_DIACRITICS, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim();

async function listGroups(sock) {
    // كاش قصير + منع تداخل + رجوع لآخر قائمة ناجحة عند ضغط واتساب.
    return getParticipatingGroups(sock);
}

function resolveGroup(entries, raw) {
    const value = norm(raw).trim();
    if (!value) return null;
    if (GROUP_JID_RE.test(value)) return entries.find((g) => g.jid === value) || { jid: value, name: value };
    const index = Number(value);
    if (Number.isInteger(index) && index >= 1 && index <= entries.length) return entries[index - 1];
    const needle = fold(value);
    if (!needle) return null;
    return entries.find((g) => fold(g.name) === needle)
        || entries.find((g) => fold(g.name).includes(needle))
        || null;
}

const scansInFlight = new Set();

async function scan(sock, chat, group, msg) {
    if (scansInFlight.has(group)) {
        return sock.sendMessage(chat, {
            text: 'فحص هذا القروب جارٍ بالفعل. انتظر وصول النتيجة بدل تكرار الطلب.',
        }, { quoted: msg });
    }
    scansInFlight.add(group);
    try {
        return await runScan(sock, chat, group, msg);
    } finally {
        scansInFlight.delete(group);
    }
}

async function runScan(sock, chat, group, msg) {
    if (isGroupScanSkipped(group)) {
        return sock.sendMessage(chat, {
            text: '⛔ هذا القروب متخطى من فحص الأجهزة، فلا يُفحص نهائياً.\nلإعادته: `.تخطي` ثم اختر القروب، أو `.تخطي حذف` داخل القروب.',
        }, { quoted: msg });
    }
    const loader = await startAtheerLoader(sock, chat, 'فحص الأجهزة.', 'جمع أعضاء القروب', msg, 25);
    try {
        const meta = await getCachedGroupMetadata(sock, group);
        const participants = meta?.participants || [];
        // نخزّن المشاركين مرة واحدة بدل O(n²) داخل كل استدعاء.
        rememberFromParticipants(participants);
        const identities = await Promise.all(
            participants.map((p) => resolveIdentityAsync(sock, group, p, meta, { skipRemember: true }))
        );
        const { map, failed, rateLimited } = await getLinkedDevicesBatch(
            sock,
            identities.map((x) => x.pnJid || x.lidJid).filter(Boolean),
            {
                // دفعات أكبر وتباعد أطول = طلبات أقل إلى واتساب لكل قروب.
                chunkSize: 40,
                delayMs: 900,
                onProgress: (pct, done, total) => loader.update(Math.max(25, pct), `فحص ${done}/${total}`),
            }
        );

        const found = identities
            .map((identity) => ({
                identity,
                devices: map.get(pureId(identity.pnJid || identity.lidJid)) || new Set(),
            }))
            .filter(({ devices }) => devices.size >= 1)
            .sort((a, b) => b.devices.size - a.devices.size);

        const header = [
            decorRow('🏷️', 'الـقـروب', meta?.subject || group),
            decorRow('👥', 'الأعـضـاء', participants.length),
            decorRow('🔗', 'رابـطـو أجـهـزة', found.length),
            ...(failed ? [decorRow('❓', 'تـعـذر الـفـحـص', failed)] : []),
        ].join('\n');
        const throttleNote = rateLimited
            ? '\n\n⏳ واتساب يحدّ الطلبات الآن، فأُوقف الفحص مبكراً وحُفظت النتائج الجزئية. أعد المحاولة بعد دقيقة لإكمال بقية الأعضاء.'
            : '';

        if (!found.length) {
            return loader.finish(
                rateLimited ? 'فحص غير مكتمل.' : 'نتيجة الكشف.',
                rateLimited
                    ? `${header}\n\nلم يكتمل الفحص بسبب ضغط الطلبات.${throttleNote}`
                    : `${header}\n\n✓ القروب نظيف — لا توجد أجهزة مرتبطة.`
            );
        }

        // المنشن حقيقي في الوجهتين: داخل القروب بصيغة القروب، وفي الخاص برقم
        // الهاتف لأن العميل المستقيم يطابق @الرقم مع mentionedJid ويعرض بطاقة.
        const destChat = sock.privateOrigin ? '' : chat;
        const mode = meta?.addressingMode || '';
        const rowFor = (identity, devices, index) => {
            const m = formatMention(identity, { chatId: destChat, addressingMode: mode });
            return { line: `${index}. ${m.label} ⪼〔${devices.size} جهاز〕`, mentions: m.mentions };
        };

        // كل من ربط جهازاً يُعرض باسمه: لا سقف يخفي أحداً.
        const rows = found.map(({ identity, devices }, i) => rowFor(identity, devices, i + 1));
        const INLINE_MAX = 40;
        const inlineCount = found.length <= INLINE_MAX ? found.length : 10;
        const inlineRows = rows.slice(0, inlineCount).map((r) => r.line).join('\n');
        const restCount = found.length - inlineCount;

        // رسالة نهائية واحدة: نحذف رسالة التحميل ونرسل البطاقة بالمنشن، أو نعدّلها
        // إن تعذّر الحذف. لا تُرسل نسخة ثانية بعد التعديل أبداً.
        await loader.finish(
            'أصحاب الأجهزة المرتبطة.',
            `${header}\n\n${inlineRows}${restCount > 0 ? `\n\n+${restCount} في الرسائل التالية` : ''}${throttleNote}`,
            { mentions: [...new Set(rows.slice(0, inlineCount).flatMap((r) => r.mentions))] }
        );

        if (restCount > 0) {
            const chatId = msg?.key?.remoteJid;
            for (let i = inlineCount; i < found.length; i += 35) {
                const slice = rows.slice(i, i + 35);
                await sock.sendMessage(chatId, {
                    text: atheerCard('أصحاب الأجهزة — تكملة', slice.map((r) => r.line).join('\n')),
                    mentions: [...new Set(slice.flatMap((r) => r.mentions))],
                });
            }
        }
    } catch (error) {
        const throttled = isRateLimitError(error)
            || /connection closed|stream errored|timed out|timeout|ECONNRESET|ETIMEDOUT/i
                .test(String(error?.message || error));
        await loader.finish(
            'تعذر الفحص.',
            throttled
                ? 'واتساب يحدّ الطلبات حالياً بسبب كثرة الفحوصات. انتظر دقيقة ثم أعد المحاولة؛ سيعود الفحص طبيعياً دون إعادة تشغيل البوت.'
                : (error?.message || String(error))
        );
    }
}

export default {
    Atheer: command,
    async execute({ sock, msg, args = [] }) {
        const chat = msg.key.remoteJid;
        const parts = args.map((arg) => norm(arg).trim());
        const first = parts[0] || '';

        if (['هنا', 'هذه', 'الحالي'].includes(first)) {
            if (!String(chat).endsWith('@g.us')) {
                return sock.sendMessage(chat, { text: 'استخدم `.كشف هنا` داخل قروب.' }, { quoted: msg });
            }
            return scan(sock, chat, chat, msg);
        }

        const direct = parts.find((arg) => GROUP_JID_RE.test(arg));
        if (direct) return scan(sock, chat, direct, msg);

        const entries = await listGroups(sock);
        if (!entries.length) {
            return sock.sendMessage(chat, {
                text: 'لا توجد قروبات متاحة الآن.\nإن كان البوت موجوداً في قروبات فواتساب يحدّ الطلبات مؤقتاً بسبب كثرة الفحوصات. انتظر دقيقة وأعد المحاولة، أو أرسل معرّف القروب مباشرة: `.كشف 1203630...@g.us`.',
            }, { quoted: msg });
        }

        const query = parts.join(' ').trim();
        if (query) {
            const picked = resolveGroup(entries, query);
            if (picked) return scan(sock, chat, picked.jid, msg);
            return sock.sendMessage(chat, {
                text: `لم أطابق قروباً باسم أو رقم \`${query}\`.\nأرسل \`.كشف\` لعرض القروبات بالأزرار.`,
            }, { quoted: msg });
        }

        const shown = entries.slice(0, 30);
        const sections = [];
        for (let i = 0; i < shown.length; i += 10) {
            sections.push({
                title: `القروبات ${i + 1}-${Math.min(i + 10, shown.length)}`,
                rows: shown.slice(i, i + 10).map((group, offset) => ({
                    // اسم كامل بلا قطع من طرفنا، والقائمة الكاملة في نص البطاقة.
                    // القروب المتخطى «.تخطي» يظهر بعلامة حتى لا يُحسب ظهوره خطأً.
                    title: `${isGroupScanSkipped(group.jid) ? '⛔ ' : ''}${i + offset + 1}. ${group.name}`,
                    // الوصف يحمل الاسم الكامل لأن عنوان الزر محدود في واتساب.
                    description: isGroupScanSkipped(group.jid) ? `متخطى من الفحص — ${group.name}` : group.name,
                    id: `.كشف ${group.jid}`,
                })),
            });
        }

        const fullList = shown.map((group, i) => `${i + 1}. ${group.name}`).join('\n');
        return sendInteractiveCard(sock, chat, {
            title: 'اختر قروباً للكشف.',
            body: `${kvRow('الـقـروبات', entries.length)}\n\nاختر القروب من الأزرار، أو اكتب رقمه/اسمه: \`.كشف 3\` أو \`.كشف اسم القروب\`.\n\n*أسماء القروبات كاملة:*\n${fullList}${entries.length > 30 ? `\n\nتُعرض أول 30؛ مرّر JID مباشرة للباقي.` : ''}`,
            buttons: [
                selectMenuButton('اختر القروب', sections),
                ...(String(chat).endsWith('@g.us') ? [quickButton('فحص هذا القروب', '.كشف هنا')] : []),
            ],
            fallbackHint: `${noteBlock('`.كشف 3` أو `.كشف اسم القروب`')}`,
            quoted: msg,
        });
    },
};
