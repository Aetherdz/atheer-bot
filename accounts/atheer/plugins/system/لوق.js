// ══════════════════════════════════════════════════════════════════════════════
//  لوق.js — التحكم الفوري بإخفاء وإظهار لوق التيرمنال بأزرار حديثة (Atheer v2.1)
// ══════════════════════════════════════════════════════════════════════════════

import {
    isConsoleLogsEnabled,
    setConsoleLogs,
    clearTerminal,
} from '../../core/logControl.js';
import { sendInteractiveCard, quickButton } from '../../core/ui.js';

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
        return sendInteractiveCard(sock, chatId, {
            title: 'تنظيف التيرمنال.',
            body: '✅ تم مسح شاشة التيرمنال بنجاح.',
            buttons: [
                quickButton(isConsoleLogsEnabled() ? '🔕 إخفاء اللوق' : '📜 إظهار اللوق', isConsoleLogsEnabled() ? '.لوق اخفاء' : '.لوق اظهار'),
            ],
            quoted: msg,
        });
    }

    let nextState = isConsoleLogsEnabled();
    if (ON_WORDS.includes(sub)) {
        nextState = setConsoleLogs(true);
    } else if (OFF_WORDS.includes(sub)) {
        nextState = setConsoleLogs(false);
    } else if (sub === 'تبديل') {
        nextState = setConsoleLogs(!nextState);
    }

    await sendInteractiveCard(sock, chatId, {
        title: 'لوق التيرمنال.',
        body: `✦ الحالة الآن  ┊  ${nextState ? '✅ ظاهر (Live Logs)' : '🔕 مخفي (وضع صامت نظيف)'}`,
        buttons: [
            quickButton(nextState ? '🔕 إخفاء اللوق' : '📜 إظهار اللوق', nextState ? '.لوق اخفاء' : '.لوق اظهار'),
            quickButton('🧹 مسح الشاشة', '.لوق مسح'),
        ],
        fallbackHint: '• `.لوق اخفاء` | `.لوق اظهار` | `.لوق مسح`',
        quoted: msg,
    });
}

export default { Atheer, execute };
