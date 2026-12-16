// ══════════════════════════════════════════════════════════════════════════════
//  اشعارات.js — تحديد وجهة الإشعارات (قروب أو رقم خاص) (Atheer v2.4)
//  - .اشعارات               عرض الوجهة الحالية وأزرار التعديل
//  - .اشعارات هنا           تعيين القروب الحالي كوجهة للإشعارات
//  - .اشعارات <رقم>         تعيين رقم خاص كوجهة دائمة + إضافته تلقائياً للنخبة
//  - .اشعارات <jid@g.us>    تعيين قروب محدد كوجهة
//  - .اشعارات ايقاف         إزالة الوجهة المحددة (يعود النظام تلقائياً)
// ══════════════════════════════════════════════════════════════════════════════

import {
    getNotifyGroup,
    setNotifyGroup,
    getNotifyTarget,
    setNotifyTarget,
} from '../../core/protectionConfig.js';
import { addElite } from '../../engine/elite-pro.js';
import {
    sendInteractiveCard,
    quickButton,
    kvRow,
    statusMark,
} from '../../core/ui.js';

const Atheer = {
    command:     ['اشعارات', 'إشعارات'],
    description: 'تحديد قروب أو رقم خاص لإرسال الإشعارات إليه (والرقم يُضاف للنخبة تلقائياً)',
    elite:       'on',
    group:       false,
    prv:         false,
    lock:        'off',
};

const arabicDigits = (s) => String(s || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

async function addEliteSafely(sock, jid) {
    try {
        const res = await addElite({ sock, ids: [jid] });
        if ((res?.success || []).length) return 'added';
        const err = res?.fail?.[0]?.error;
        return err === 'exist_already' ? 'exists' : 'failed';
    } catch {
        return 'failed';
    }
}

async function execute({ sock, msg, args = [] }) {
    const chatId = msg.key.remoteJid;
    const isGroup = chatId.endsWith('@g.us');
    const raw = arabicDigits((args[0] || '').trim());
    const lower = raw.toLowerCase();
    const currentTarget = getNotifyTarget();
    const currentGroup = getNotifyGroup();

    if (!raw) {
        return sendInteractiveCard(sock, chatId, {
            title: 'وجهة الإشعارات.',
            body:
                `${kvRow('الوجهة المحددة', currentTarget || 'غير محددة')}\n` +
                `${kvRow('قروب الإشعارات', currentGroup || 'غير محدد')}\n` +
                `${kvRow('الأولوية', currentTarget ? 'الوجهة المحددة' : (currentGroup ? 'قروب الإشعارات' : 'الأونر تلقائياً'))}`,
            buttons: [
                ...(isGroup ? [quickButton('تعيين هذا القروب', '.اشعارات هنا')] : []),
                quickButton('إزالة التحديد', '.اشعارات ايقاف'),
            ],
            fallbackHint: '`.اشعارات 213...` | `.اشعارات هنا` | `.اشعارات ايقاف`',
            quoted: msg,
        });
    }

    if (['ايقاف', 'اطفاء', 'حذف', 'ازالة', 'إزالة', 'مسح', 'off'].includes(lower)) {
        setNotifyTarget('');
        setNotifyGroup('');
        return sock.sendMessage(chatId, {
            text: '⛔ تمت إزالة وجهة الإشعارات (سيعود النظام للأونر تلقائياً).',
        }, { quoted: msg });
    }

    if (lower === 'هنا' || lower === 'هذا') {
        if (!isGroup) {
            return sock.sendMessage(chatId, {
                text: '⚠️ «هنا» تعمل داخل قروب فقط. من الخاص أرسل رقم الهاتف.',
            }, { quoted: msg });
        }
        setNotifyTarget(chatId);
        return sock.sendMessage(chatId, {
            text: `✅ تم تعيين هذا القروب وجهةً دائمةً للإشعارات:\n\`${chatId}\``,
        }, { quoted: msg });
    }

    if (raw.includes('@g.us')) {
        setNotifyTarget(raw);
        return sock.sendMessage(chatId, {
            text: `✅ تم تعيين قروب الإشعارات:\n\`${raw}\``,
        }, { quoted: msg });
    }

    if (raw.includes('@s.whatsapp.net')) {
        const jid = raw;
        setNotifyTarget(jid);
        const elite = await addEliteSafely(sock, jid);
        return sock.sendMessage(chatId, {
            text:
                `✅ تم تعيين وجهة الإشعارات إلى:\n\`${jid}\`\n` +
                (elite === 'added' ? '✅ تمت إضافته إلى النخبة تلقائياً.' :
                    elite === 'exists' ? 'ℹ️ موجود مسبقاً في النخبة.' :
                        '⚠️ تعذرت إضافته للنخبة.'),
        }, { quoted: msg });
    }

    const digits = raw.replace(/\D/g, '');
    if (digits.length >= 6) {
        const jid = `${digits}@s.whatsapp.net`;
        setNotifyTarget(jid);
        const elite = await addEliteSafely(sock, jid);
        return sock.sendMessage(chatId, {
            text:
                `${statusMark(true)} تم تعيين وجهة الإشعارات إلى الرقم:\n📱 \`${digits}\`\n` +
                (elite === 'added' ? '✅ تمت إضافته إلى النخبة تلقائياً.' :
                    elite === 'exists' ? 'ℹ️ موجود مسبقاً في النخبة.' :
                        '⚠️ تعذرت إضافته للنخبة.') +
                '\nالآن إشعارات الطرد والطلبات والمراقبة تصل إليه مباشرة.',
        }, { quoted: msg });
    }

    return sock.sendMessage(chatId, {
        text: '⚠️ أرسل رقم هاتف صحيحاً (مع مفتاح الدولة بلا +)، أو `هنا` داخل قروب، أو `ايقاف`.',
    }, { quoted: msg });
}

export default { Atheer, execute };
