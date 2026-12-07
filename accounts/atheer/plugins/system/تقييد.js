// ══════════════════════════════════════════════════════════════════════════════
//  تقييد.js — تقييد ردود البوت (Command Cooldown) لمنع سبام الأوامر (Atheer v2.1)
// ══════════════════════════════════════════════════════════════════════════════

import { getCommandCooldown, setCommandCooldown } from '../../core/protectionConfig.js';
import { atheerCard, quickButton, sendInteractiveCard } from '../../core/ui.js';

const Atheer = {
    command:     ['تقييد', 'كولداون', 'cooldown'],
    description: 'تقييد ردود البوت بين الأوامر لمنع السبام و Rate Limit (يستثني الأونر)',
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
        return sock.sendMessage(chatId, {
            text: atheerCard('تقييد ردود البوت.', `✅ *تم تشغيل التقييد* (مهلة \`${next.seconds}\` ثوانٍ بين كل أمر لكل عضو).`),
        }, { quoted: msg });
    }

    if (isOff(sub)) {
        setCommandCooldown({ enabled: false });
        return sock.sendMessage(chatId, {
            text: atheerCard('تقييد ردود البوت.', '⛔ *تم إيقاف تقييد ردود البوت.*'),
        }, { quoted: msg });
    }

    const num = parseInt(sub, 10);
    if (sub && Number.isFinite(num) && num >= 1 && num <= 60) {
        const next = setCommandCooldown({ enabled: true, seconds: num });
        return sock.sendMessage(chatId, {
            text: atheerCard('تقييد ردود البوت.', `✅ *تم ضبط التقييد على \`${next.seconds}\` ثوانٍ وتفعيله.*`),
        }, { quoted: msg });
    }

    await sendInteractiveCard(sock, chatId, {
        title: 'تقييد ردود البوت.',
        body:
            `✦ الحالة  ┊  ${cur.enabled ? '✅ مفعّل' : '⛔ متوقف'}\n` +
            `✦ المدة بين الأوامر  ┊  \`${cur.seconds}\` ثوانٍ لكل عضو\n` +
            `✦ الأونر والبوت  ┊  مستثنون دائماً`,
        buttons: [
            quickButton(cur.enabled ? '⛔ إيقاف التقييد' : '✅ تشغيل التقييد', cur.enabled ? '.تقييد ايقاف' : '.تقييد تشغيل'),
            quickButton('⏱️ 3 ثوانٍ', '.تقييد 3'),
            quickButton('⏱️ 5 ثوانٍ', '.تقييد 5'),
        ],
        fallbackHint: '• `.تقييد تشغيل` / `.تقييد ايقاف`\n• `.تقييد 5` (لتغيير عدد الثواني)',
        quoted: msg,
    });
}

export default { Atheer, execute };
