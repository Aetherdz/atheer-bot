// ══════════════════════════════════════════════════════════════════════════════
//  لوق.js — التحكم الفوري بإخفاء وإظهار لوق التيرمنال (Atheer Log Control)
//  - .لوق        : تبديل الإخفاء/الإظهار فوراً
//  - .لوق اخفاء  : إخفاء جميع اللوقات في التيرمنال
//  - .لوق اظهار  : إظهار اللوقات الحية في التيرمنال
//  - .لوق مسح    : تنظيف شاشة التيرمنال
// ══════════════════════════════════════════════════════════════════════════════

import {
    isConsoleLogsEnabled,
    setConsoleLogs,
    clearTerminal,
} from '../../core/logControl.js';

const Atheer = {
    command:     ['لوق', 'لوقز', 'سجل', 'logs', 'log'],
    description: 'إخفاء أو إظهار سجلات (Log) التيرمنال فورياً بدون إعادة تشغيل',
    elite:       'on',
    group:       false,
    prv:         false,
    lock:        'off',
};

const ON_WORDS  = ['اظهار', 'إظهار', 'تشغيل', 'تفعيل', 'on', 'show', '1'];
const OFF_WORDS = ['اخفاء', 'إخفاء', 'ايقاف', 'إيقاف', 'اطفاء', 'off', 'hide', '0'];

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const sub = (args[0] || '').trim().toLowerCase();

    if (sub === 'مسح' || sub === 'تنظيف' || sub === 'clear') {
        clearTerminal();
        return sock.sendMessage(chatId, {
            text: `✧━── ❝ 🧹 *تنظيف التيرمنال* ❞ ──━✧\n\n✅ تم مسح شاشة التيرمنال بنجاح.`,
        }, { quoted: msg });
    }

    let nextState;
    if (ON_WORDS.includes(sub)) nextState = true;
    else if (OFF_WORDS.includes(sub)) nextState = false;
    else nextState = !isConsoleLogsEnabled();

    setConsoleLogs(nextState);

    await sock.sendMessage(chatId, {
        text:
`✧━── ❝ 📜 *لوق التيرمنال — 𝐀𝐓𝐇𝐄𝐄𝐑* ❞ ──━✧

✦ الحالة الآن  ┊  ${nextState ? '✅ ظاهر (Live Logs)' : '🔕 مخفي (وضع صامت نظيف)'}

*◈─────⋆⋅☆⋅⋆─────◈*
• \`.لوق اخفاء\` ◂ إخفاء اللوق بالكامل
• \`.لوق اظهار\` ◂ إظهار اللوق الحية
• \`.لوق مسح\` ◂ تنظيف شاشة التيرمنال`,
    }, { quoted: msg });
}

export default { Atheer, execute };
