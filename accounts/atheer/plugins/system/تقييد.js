// ══════════════════════════════════════════════════════════════════════════════
//  تقييد.js — تقييد ردود البوت (Atheer v2.4)
// ══════════════════════════════════════════════════════════════════════════════

import { getCommandCooldown, setCommandCooldown } from '../../core/protectionConfig.js';
import { atheerCard, quickButton, sendInteractiveCard, kvRow, statusMark } from '../../core/ui.js';

const Atheer = {
    command:     ['تقييد', 'كولداون', 'cooldown'],
    description: 'تقييد ردود البوت',
    elite:       'on',
    group:       false,
    prv:         false,
    lock:        'off',
};

const isOn = (s) => ['تشغيل', 'تفعيل', 'on', '1'].includes(s);
const isOff = (s) => ['ايقاف', 'إيقاف', 'اطفاء', 'off', '0'].includes(s);

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const sub = (args[0] || '').trim().toLowerCase();
    const cur = getCommandCooldown();

    if (isOn(sub)) {
        const next = setCommandCooldown({ enabled: true });
        return sock.sendMessage(chatId, { text: atheerCard('التقييد.', kvRow('الـحـالـة', `✓ مفعّل (${next.seconds}ث)`)) }, { quoted: msg });
    }
    if (isOff(sub)) {
        setCommandCooldown({ enabled: false });
        return sock.sendMessage(chatId, { text: atheerCard('التقييد.', kvRow('الـحـالـة', '✕ متوقف')) }, { quoted: msg });
    }

    const num = parseInt(sub, 10);
    if (sub && Number.isFinite(num) && num >= 1 && num <= 60) {
        const next = setCommandCooldown({ enabled: true, seconds: num });
        return sock.sendMessage(chatId, { text: atheerCard('التقييد.', kvRow('الـمـدة', `✓ ${next.seconds}ث`)) }, { quoted: msg });
    }

    await sendInteractiveCard(sock, chatId, {
        title: 'تقييد الردود.',
        body: `${kvRow('الـحـالـة', statusMark(cur.enabled))}\n${kvRow('الـمـدة', `${cur.seconds}ث`)}`,
        buttons: [
            quickButton(cur.enabled ? 'إيقاف الآن' : 'تشغيل الآن', cur.enabled ? '.تقييد ايقاف' : '.تقييد تشغيل'),
            quickButton('3 ثوانٍ', '.تقييد 3'),
            quickButton('5 ثوانٍ', '.تقييد 5'),
        ],
        fallbackHint: '`.تقييد تشغيل` | `.تقييد ايقاف` | `.تقييد 5`',
        quoted: msg,
    });
}

export default { Atheer, execute };
