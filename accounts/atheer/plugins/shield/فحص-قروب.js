// ══════════════════════════════════════════════════════════════════════════════
//  فحص-قروب.js — كشف الأجهزة المرتبطة لأي قروب باختيار تفاعلي (Atheer v2.4)
//  - يدعم أصحاب اليوزرات (@lid) والأرقام الحقيقية مع منشن فعلي
//  - يعمل بـ .كشف هنا (داخل القروب) أو .كشف (لاختيار أي قروب برقم)
// ══════════════════════════════════════════════════════════════════════════════

import { getCachedGroupMetadata } from '../../engine/waCache.js';
import { resolveIdentityAsync, getLinkedDevicesBatch, pureId } from '../../core/identity.js';
import { startAtheerLoader, kvRow, atheerCard, extractMessageInput, noteBlock } from '../../core/ui.js';

const command = {
    command: ['فحص_قروب', 'كشف', 'كشف_قروب', 'فحص_اجهزة'],
    description: 'كشف الأجهزة المرتبطة لأعضاء أي قروب مع دعم اليوزرات',
    elite: 'on',
    group: false,
    prv: false,
};

function senderPureOf(msg, sock) {
    if (msg?.key?.fromMe) return pureId(sock?.user?.id || 'me');
    return pureId(msg?.key?.participant || msg?.key?.participantAlt || msg?.key?.remoteJid);
}

async function scan(sock, chat, group, msg) {
    const loader = await startAtheerLoader(sock, chat, 'فحص الأجهزة.', 'جمع أعضاء القروب', msg, 25);
    try {
        const meta = await getCachedGroupMetadata(sock, group);
        const participants = meta?.participants || [];
        const identities = await Promise.all(participants.map((p) => resolveIdentityAsync(sock, group, p, meta)));
        const { map, failed } = await getLinkedDevicesBatch(
            sock,
            identities.map((x) => x.pnJid || x.lidJid).filter(Boolean),
            {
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
            kvRow('الـقـروب', meta?.subject || group),
            kvRow('الأعـضـاء', participants.length),
            kvRow('رابـطـو أجـهـزة', found.length),
            ...(failed ? [kvRow('تـعـذر الـفـحـص', failed)] : []),
        ].join('\n');

        if (!found.length) {
            return loader.finish('نتيجة الكشف.', `${header}\n\n✓ القروب نظيف — لا توجد أجهزة مرتبطة.`);
        }

        const shown = found.slice(0, 25);
        const rows = shown
            .map(({ identity, devices }, i) => `${i + 1}. ${identity.label} ⪼〔${devices.size} جهاز〕`)
            .join('\n');
        const extra = found.length > 25 ? `\n+${found.length - 25} آخرين` : '';
        const mentions = shown.map(({ identity }) => identity.mentionJid).filter(Boolean);

        await loader.finish('نتيجة الكشف.', `${header}\n\n${rows}${extra}`);
        // إرسال رسالة منشن منفصلة فقط إذا كان loader.finish يستخدم edit (تعديل الرسالة في واتساب لا ينبّه المنشن)
        if (mentions.length) {
            await sock.sendMessage(chat, {
                text: atheerCard('أصحاب الأجهزة المرتبطة.', `${rows}${extra}`),
                mentions,
            }, { quoted: msg });
        }
    } catch (error) {
        await loader.finish('تعذر الفحص.', error?.message || String(error));
    }
}

export default {
    Atheer: command,
    async execute({ sock, msg, args = [] }) {
        const chat = msg.key.remoteJid;
        const sub = String(args[0] || '').trim().toLowerCase();

        if (sub === 'هنا') {
            if (!chat.endsWith('@g.us')) return sock.sendMessage(chat, { text: 'استخدم `.كشف هنا` داخل قروب.' }, { quoted: msg });
            return scan(sock, chat, chat, msg);
        }

        const groups = await sock.groupFetchAllParticipating();
        const entries = Object.entries(groups || {}).filter(([id]) => id.endsWith('@g.us'));
        if (!entries.length) {
            return sock.sendMessage(chat, { text: 'لا توجد قروبات متاحة للفحص.' }, { quoted: msg });
        }

        const ownerPure = senderPureOf(msg, sock);
        sock.activeListeners ||= new Map();
        const prevCleanup = sock.activeListeners.get(chat);
        if (typeof prevCleanup === 'function') prevCleanup();

        let timeout;
        const cleanup = () => {
            clearTimeout(timeout);
            try { sock.ev.off('messages.upsert', listener); } catch {}
            if (sock.activeListeners?.get(chat) === cleanup) sock.activeListeners.delete(chat);
        };

        const listener = async ({ messages }) => {
            for (const m of messages || []) {
                if (!m?.message || m.key?.remoteJid !== chat) continue;
                if (m.key?.id && m.key.id === msg.key?.id) continue;
                if (senderPureOf(m, sock) !== ownerPure) continue;

                const raw = extractMessageInput(m);
                const text = raw.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).trim();
                if (!text) continue;
                if (/^(0|انهاء|إنهاء|الغاء|إلغاء|cancel)$/i.test(text)) {
                    cleanup();
                    await sock.sendMessage(chat, { text: 'تم إغلاق اختيار القروب.' }, { quoted: m });
                    return;
                }
                const index = Number(text) - 1;
                if (Number.isInteger(index) && entries[index]) {
                    cleanup();
                    await scan(sock, chat, entries[index][0], m);
                    return;
                }
            }
        };

        sock.activeListeners.set(chat, cleanup);
        sock.ev.on('messages.upsert', listener);
        timeout = setTimeout(cleanup, 120_000);
        timeout.unref?.();

        const list = entries.slice(0, 40).map(([jid, g], i) => `◈ ${i + 1}. ${g.subject || jid}`).join('\n');
        return sock.sendMessage(chat, {
            text: atheerCard(
                'اختر قروباً للكشف.',
                `${list}\n\n${noteBlock('أرسل رقم القروب للفحص، أو `0` للإلغاء.')}`
            ),
        }, { quoted: msg });
    },
};
