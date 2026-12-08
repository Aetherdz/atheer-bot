// ══════════════════════════════════════════════════════════════════════════════
//  لوق.js — إخفاء وإظهار لوق التيرمنال (Atheer v2.4)
// ══════════════════════════════════════════════════════════════════════════════

import { isConsoleLogsEnabled, setConsoleLogs, clearTerminal } from '../../core/logControl.js';
import { sendInteractiveCard, quickButton, kvRow, statusMark } from '../../core/ui.js';

const Atheer = {
    command:     ['لوق', 'لوقز', 'سجل', 'logs', 'log'],
    description: 'لوق التيرمنال',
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
        const on = isConsoleLogsEnabled();
        return sendInteractiveCard(sock, chatId, {
            title: 'لوق التيرمنال.',
            body: kvRow('الـشـاشـة', '✓ تم المسح'),
            buttons: [quickButton(on ? 'إخفاء الآن' : 'إظهار الآن', on ? '.لوق اخفاء' : '.لوق اظهار')],
            quoted: msg,
        });
    }

    let nextState = isConsoleLogsEnabled();
    if (ON_WORDS.includes(sub)) nextState = setConsoleLogs(true);
    else if (OFF_WORDS.includes(sub)) nextState = setConsoleLogs(false);
    else if (sub === 'تبديل') nextState = setConsoleLogs(!nextState);

    await sendInteractiveCard(sock, chatId, {
        title: 'لوق التيرمنال.',
        body: kvRow('الـحـالـة', statusMark(nextState, 'ظاهر', 'مخفي')),
        buttons: [
            quickButton(nextState ? 'إخفاء الآن' : 'إظهار الآن', nextState ? '.لوق اخفاء' : '.لوق اظهار'),
            quickButton('مسح الشاشة', '.لوق مسح'),
        ],
        fallbackHint: '`.لوق اخفاء` | `.لوق اظهار` | `.لوق مسح`',
        quoted: msg,
    });
}

export default { Atheer, execute };
