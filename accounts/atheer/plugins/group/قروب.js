// ══════════════════════════════════════════════════════════════════════════════
//  قروب.js — توزيع تنبيهات القروبات على وجهات مرقّمة (Atheer v2.4)
//  - .قروب ضبط <رقم>    تعيين هذا القروب كوجهة إشعارات للخانة (1..20)
//  - .قروب <رقم>        فتح جلسة تفاعلية لإسناد القروبات (يدعم 1 4 7-10 و حذف)
//  - .قروب              عرض ملخص كل الخانات والوجهة الرئيسية
// ══════════════════════════════════════════════════════════════════════════════

import { getSlots, setSlotTarget, getSlotOf, assignGroup, unassignGroup, groupsOfSlot } from '../../core/notifyRouter.js';
import { getNotifyGroup, getNotifyTarget } from '../../core/protectionConfig.js';
import { pureId } from '../../core/identity.js';
import { kvRow, atheerCard, sendInteractiveCard, quickButton, extractMessageInput, noteBlock } from '../../core/ui.js';
import { getParticipatingGroups } from '../../engine/waCache.js';

const norm = (s) => String(s || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

function senderPureOf(msg, sock) {
    if (msg?.key?.fromMe) return pureId(sock?.user?.id || 'me');
    return pureId(msg?.key?.participant || msg?.key?.participantAlt || msg?.key?.remoteJid);
}

const handler = {
    Atheer: {
        command: ['قروب', 'توجيه', 'notifygroup'],
        description: 'توجيه تنبيهات كل مجموعة قروبات إلى قروب إشعارات مخصص',
        elite: 'on',
        group: false,
        prv: false,
    },
    async execute({ sock, msg, args = [] }) {
        const chat = msg.key.remoteJid;
        const parts = args.map(norm);
        const slot = Number(parts[0]);

        if (parts[0] === 'ضبط' && Number(parts[1]) >= 1 && Number(parts[1]) <= 20) {
            const target = parts[2] || (chat.endsWith('@g.us') ? chat : '');
            if (!target.endsWith('@g.us')) {
                return sock.sendMessage(chat, { text: 'استخدم `.قروب ضبط 1` داخل قروب الإشعارات أو أرفق JID القروب.' }, { quoted: msg });
            }
            setSlotTarget(parts[1], target);
            return sock.sendMessage(chat, {
                text: atheerCard('ضبط وجهة الإشعارات.', `${kvRow('الـخـانـة', parts[1])}\n${kvRow('الـوجـهـة', target)}`),
            }, { quoted: msg });
        }

        if (Number.isInteger(slot) && slot >= 1 && slot <= 20) {
            const list = await getParticipatingGroups(sock).catch(() => []);
            const entries = list
                .filter((entry) => String(entry?.jid || '').endsWith('@g.us'))
                .map((entry) => [entry.jid, entry.meta || { id: entry.jid, subject: entry.name }]);
            const assigned = new Set(groupsOfSlot(slot));
            const lines = entries
                .slice(0, 45)
                .map(([jid, meta], i) => `${assigned.has(jid) ? '✓' : (getSlotOf(jid) ? `◈${getSlotOf(jid)}` : '·')} ${i + 1}. ${meta.subject || jid}`)
                .join('\n');

            const ownerPure = senderPureOf(msg, sock);
            sock.activeListeners ||= new Map();
            const prevCleanup = sock.activeListeners.get(chat);
            if (typeof prevCleanup === 'function') prevCleanup();

            let timeout;
            const cleanup = () => {
                clearTimeout(timeout);
                try { sock.ev.off('messages.upsert', onMessages); } catch {}
                if (sock.activeListeners?.get(chat) === cleanup) sock.activeListeners.delete(chat);
            };

            const listener = async (m) => {
                if (!m?.message || m.key?.remoteJid !== chat) return;
                if (m.key?.id && m.key.id === msg.key?.id) return;
                if (senderPureOf(m, sock) !== ownerPure) return;

                const text = norm(extractMessageInput(m)).trim();
                if (!text) return;

                // تجديد المهلة عند التفاعل
                clearTimeout(timeout);
                timeout = setTimeout(cleanup, 300_000);
                timeout.unref?.();

                if (/^(انهاء|إنهاء|الغاء|إلغاء|تم|خلاص|done|end|cancel)$/i.test(text)) {
                    cleanup();
                    await sock.sendMessage(chat, { text: `✓ تم إغلاق جلسة الخانة ${slot}.` }, { quoted: m });
                    return;
                }
                if (text === 'عرض') {
                    const list = groupsOfSlot(slot).map((jid, idx) => `${idx + 1}. ${entries.find(([id]) => id === jid)?.[1]?.subject || jid}`);
                    await sock.sendMessage(chat, {
                        text: atheerCard(`قروبات الخانة ${slot}.`, list.length ? list.join('\n') : 'لا توجد قروبات مسندة لهذه الخانة.'),
                    }, { quoted: m });
                    return;
                }
                if (/^(حذف|ازالة|إزالة|شيل)/.test(text)) {
                    let removed = 0;
                    for (const n of text.replace(/^(حذف|ازالة|إزالة|شيل)/, '').match(/\d+/g) || []) {
                        const target = entries[Number(n) - 1];
                        if (target) { unassignGroup(target[0]); removed++; }
                    }
                    await sock.sendMessage(chat, { text: removed ? `✓ تم إزالة ${removed} قروب من الخانة ${slot}.` : 'لم يُتعرف على أرقام صحيحة.' }, { quoted: m });
                    return;
                }
                const nums = text.match(/\d+(?:-\d+)?/g) || [];
                let added = 0;
                for (const term of nums) {
                    const [a, b = a] = term.split('-').map(Number);
                    const lo = Math.min(a, b);
                    const hi = Math.max(a, b);
                    for (let n = lo; n <= hi; n++) {
                        if (entries[n - 1]) { assignGroup(entries[n - 1][0], slot); added++; }
                    }
                }
                if (added) {
                    await sock.sendMessage(chat, { text: `✓ تم إسناد ${added} قروب إلى الخانة ${slot}. (أرسل عرض أو انهاء)` }, { quoted: m });
                }
            };

            const onMessages = async ({ messages }) => {
                for (const m of messages || []) await listener(m);
            };
            timeout = setTimeout(cleanup, 300_000);
            timeout.unref?.();
            sock.activeListeners.set(chat, cleanup);
            sock.ev.on('messages.upsert', onMessages);

            return sock.sendMessage(chat, {
                text: atheerCard(
                    `توجيه الخانة ${slot}.`,
                    `${kvRow('الـخـانـة', slot)}\n\n${lines || 'لا توجد قروبات.'}\n\n${noteBlock('أرسل الأرقام (مثال: `1 4 7-10`) أو `حذف 4` أو `عرض` أو `انهاء`.')}`
                ),
            }, { quoted: msg });
        }

        const slots = getSlots();
        const rows = Object.entries(slots).map(([n, jid]) => kvRow(`الـخـانـة ${n}`, `${groupsOfSlot(n).length} قروب ⪼ ${jid.split('@')[0]}`));
        const mainNotify = getNotifyTarget() || getNotifyGroup();
        const body = [
            ...(rows.length ? rows : [kvRow('الـخـانـات', 'غير مضبوطة')]),
            kvRow('الـرئـيـسـي', mainNotify ? mainNotify.split('@')[0] : 'الأونر'),
        ].join('\n');

        return sendInteractiveCard(sock, chat, {
            title: 'توزيع الإشعارات.',
            body,
            buttons: [
                ...(chat.endsWith('@g.us') ? [quickButton('ضبط الخانة 1', '.قروب ضبط 1')] : []),
                quickButton('قروبات الخانة 1', '.قروب 1'),
                quickButton('الإعدادات', '.اعدادات'),
            ],
            fallbackHint: '`.قروب ضبط 1` | `.قروب 1`',
            quoted: msg,
        });
    },
};

export default handler;
