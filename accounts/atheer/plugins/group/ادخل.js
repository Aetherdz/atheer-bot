// ══════════════════════════════════════════════════════════════════════════════
//  ادخل.js — دخول البوت إلى قروب عبر رابط دعوة (Atheer v2.4.6)
//  - .ادخل                 ردّ على رسالة فيها رابط الدعوة
//  - .ادخل <الرابط>        الرابط مع الأمر مباشرة
//  - تقبل روابط chat.whatsapp.com فقط، ويُستخرج رمز الدعوة بأمان.
// ══════════════════════════════════════════════════════════════════════════════

import { atheerCard, kvRow, statusMark } from '../../core/ui.js';

const INVITE_REGEX = /(?:https?:\/\/)?(?:www\.)?chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]{10,})/i;

function unwrap(message) {
    let cur = message;
    for (let i = 0; i < 4 && cur; i++) {
        if (cur.ephemeralMessage?.message) cur = cur.ephemeralMessage.message;
        else if (cur.viewOnceMessage?.message) cur = cur.viewOnceMessage.message;
        else if (cur.viewOnceMessageV2?.message) cur = cur.viewOnceMessageV2.message;
        else if (cur.documentWithCaptionMessage?.message) cur = cur.documentWithCaptionMessage.message;
        else break;
    }
    return cur;
}

function textOf(message) {
    const m = unwrap(message);
    if (!m) return '';
    return String(
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        m.documentMessage?.caption ||
        ''
    ).trim();
}

function quotedTextOf(msg) {
    const m = unwrap(msg?.message);
    const quoted = m?.extendedTextMessage?.contextInfo?.quotedMessage
        || m?.imageMessage?.contextInfo?.quotedMessage
        || m?.videoMessage?.contextInfo?.quotedMessage
        || null;
    return textOf(quoted);
}

function extractInviteCode(msg, args = []) {
    const fromArgs = args.join(' ');
    for (const candidate of [fromArgs, quotedTextOf(msg), textOf(msg?.message)]) {
        const match = String(candidate || '').match(INVITE_REGEX);
        if (match?.[1]) return match[1];
    }
    return '';
}

const Atheer = {
    command: ['ادخل', 'انضم'],
    description: 'يدخل البوت إلى قروب عبر رابط دعوة (رد على الرابط أو أرفقه مع الأمر)',
    elite: 'on',
    group: false,
    prv: false,
    lock: 'off',
};

async function execute({ sock, msg, args = [] }) {
    const chat = msg.key.remoteJid;
    const code = extractInviteCode(msg, args);

    if (!code) {
        return sock.sendMessage(chat, {
            text: atheerCard(
                'دخول عبر رابط.',
                `${kvRow('الـطـريـقـة', 'ردّ على رسالة الرابط بـ .ادخل')}\n${kvRow('أو', '.ادخل https://chat.whatsapp.com/xxxx')}`
            ),
        }, { quoted: msg });
    }

    try {
        const jid = await sock.groupAcceptInvite(code);
        if (!jid) throw new Error('لم يُعِد واتساب معرّف القروب.');

        let name = jid;
        try {
            const meta = await sock.groupMetadata(jid);
            if (meta?.subject) name = meta.subject;
        } catch {}

        return sock.sendMessage(chat, {
            text: atheerCard(
                'تم الدخول.',
                `${kvRow('الـقـروب', name)}\n${kvRow('الـحـالـة', statusMark(true, 'دخلت بنجاح'))}`
            ),
        }, { quoted: msg });
    } catch (error) {
        const raw = String(error?.message || error);
        let reason = 'تعذر الدخول بهذا الرابط.';
        if (/already|conflict|409/i.test(raw)) reason = 'البوت عضو في القروب بالفعل.';
        else if (/invalid|expired|revoked|404|not-found|gone/i.test(raw)) reason = 'الرابط منتهي أو غير صالح.';
        else if (/rate|429|too many/i.test(raw)) reason = 'ضغط على واتساب، أعد المحاولة بعد قليل.';
        return sock.sendMessage(chat, {
            text: atheerCard('تعذر الدخول.', `${kvRow('الـسـبـب', reason)}\n${kvRow('الـرابـط', code)}`)
        }, { quoted: msg });
    }
}

export default { Atheer, execute };
export { extractInviteCode };
