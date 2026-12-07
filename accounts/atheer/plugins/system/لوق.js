// ══════════════════════════════════════════════════════════════════════════════
//  لوق.js — التحكم الفوري بإخفاء وإظهار لوق التيرمنال (Atheer V2 UI)
// ══════════════════════════════════════════════════════════════════════════════

import {
    isConsoleLogsEnabled,
    setConsoleLogs,
    clearTerminal,
} from '../../core/logControl.js';
import { atheerCard } from '../../core/ui.js';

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
            text: atheerCard('تنظيف التيرمنال.', '✅ تم مسح شاشة التيرمنال بنجاح.'),
        }, { quoted: msg });
    }

    let nextState;
    if (ON_WORDS.includes(sub)) nextState = true;
    else if (OFF_WORDS.includes(sub)) nextState = false;
    else nextState = !isConsoleLogsEnabled();

    setConsoleLogs(nextState);

    const body =
`✦ الحالة الآن  ┊  ${nextState ? '✅ ظاهر (Live Logs)' : '🔕 مخفي (وضع صامت نظيف)'}

• \`.لوق اخفاء\` ◂ إخفاء اللوق بالكامل
• \`.لوق اظهار\` ◂ إظهار اللوق الحية
• \`.لوق مسح\` ◂ تنظيف شاشة التيرمنال`;

    await sock.sendMessage(chatId, { text: atheerCard('لوق التيرمنال.', body) }, { quoted: msg });
}

export default { Atheer, execute };
