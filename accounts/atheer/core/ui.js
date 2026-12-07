// ══════════════════════════════════════════════════════════════════════════════
//  ui.js — محرك زخارف وبطاقات وأزرار تفاعلية وشريط تحميل حي (Atheer V2.1 UI)
// ══════════════════════════════════════════════════════════════════════════════

export const ATHEER_LINE   = '⎔⋅• ━ ╼╃ ⌬〔 🪶 〕⌬ ╄╾ ━ •⋅⎔';
export const ATHEER_HEADER = `𓄲 ╏ 𝐀.𝐓𝐇𝐄𝐄𝐑-𝑽-𝟐 :\n${ATHEER_LINE}`;
export const ATHEER_FOOTER = `${ATHEER_LINE}\n> ⸢ 🪶╎𝐀.𝐓𝐇𝐄𝐄𝐑⏤͟͟͞͞𝑽-𝟐 ⸥`;

export const DEV_WHATSAPP_URL = 'https://wa.me/213779502739';
export const OFFICIAL_SITE_URL = 'https://atheer-bot.vercel.app';

/**
 * أزرار روابط جاهزة (Dev + الموقع الرسمي)
 */
export const DEV_BUTTON = {
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
        display_text: '👨‍💻 Dev',
        url: DEV_WHATSAPP_URL,
    }),
};

export const SITE_BUTTON = {
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
        display_text: '🌐 الموقع الرسمي',
        url: OFFICIAL_SITE_URL,
    }),
};

export function quickButton(text, id) {
    return {
        name: 'quick_reply',
        buttonParamsJson: JSON.stringify({
            display_text: String(text),
            id: String(id),
        }),
    };
}

export function selectMenuButton(title, sections) {
    return {
        name: 'single_select',
        buttonParamsJson: JSON.stringify({
            title: String(title),
            sections,
        }),
    };
}

/**
 * استخراج النص أو معرّف الزر المضغوط من أي نوع رسالة واتساب (نص، زر تفاعلي، قائمة)
 */
export function extractMessageInput(msg) {
    const m = msg?.message;
    if (!m) return '';

    // 1. استجابة الأزرار التفاعلية (Native Flow quick_reply / single_select)
    const nf = m.interactiveResponseMessage?.nativeFlowResponseMessage;
    if (nf?.paramsJson) {
        try {
            const parsed = JSON.parse(nf.paramsJson);
            if (parsed?.id) return String(parsed.id).trim();
        } catch {}
    }

    // 2. أزرار وقوائم كلاسيكية
    if (m.buttonsResponseMessage?.selectedButtonId) {
        return String(m.buttonsResponseMessage.selectedButtonId).trim();
    }
    if (m.templateButtonReplyMessage?.selectedId) {
        return String(m.templateButtonReplyMessage.selectedId).trim();
    }
    if (m.listResponseMessage?.singleSelectReply?.selectedRowId) {
        return String(m.listResponseMessage.singleSelectReply.selectedRowId).trim();
    }

    // 3. نص عادي أو كابشن
    return (
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        ''
    ).trim();
}

/**
 * شريط تحميل دقيق ومطابق لشكل واتساب (12 خانة): ▰▰▰▱▱▱▱▱▱▱▱▱ 28%
 */
export function progressBar(percent, slots = 12) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    const filled = Math.round((pct / 100) * slots);
    const empty = Math.max(0, slots - filled);
    return `${'▰'.repeat(filled)}${'▱'.repeat(empty)} ${pct}%`;
}

/**
 * تغليف أي رد داخل بطاقة أثير الرسمية المزخرفة
 */
export function atheerCard(title, body) {
    const cleanTitle = title ? `◈ ↷ *${title}*\n\n` : '';
    return `${ATHEER_HEADER}\n\n${cleanTitle}${body}\n\n${ATHEER_FOOTER}`;
}

/**
 * إرسال بطاقة تفاعلية بأزرار حقيقية عبر toxic-baileys مع تراجع آمن تلقائي للنص
 * إذا لم يدعم الجهاز الأزرار.
 */
export async function sendInteractiveCard(sock, chatId, { title = '', body = '', buttons = [], fallbackHint = '', quoted = null } = {}) {
    const cleanTitle = title ? `◈ ↷ *${title}*\n\n` : '';
    const compactBody = `${cleanTitle}${body}`;

    if (Array.isArray(buttons) && buttons.length > 0) {
        try {
            return await sock.sendMessage(
                chatId,
                {
                    interactiveMessage: {
                        header: `𓄲 ╏ 𝐀.𝐓𝐇𝐄𝐄𝐑-𝑽-𝟐 :`,
                        title: `${ATHEER_LINE}\n\n${compactBody}\n\n${ATHEER_LINE}`,
                        footer: '⸢ 🪶╎𝐀.𝐓𝐇𝐄𝐄𝐑⏤͟͟͞͞𝑽-𝟐 ⸥',
                        buttons,
                    },
                },
                quoted ? { quoted } : {}
            );
        } catch {
            // تراجع تلقائي فوري لبطاقة النص المرقّمة بدون أي تعطل
        }
    }

    const fallbackBody = fallbackHint ? `${body}\n\n${fallbackHint}` : body;
    return await sock.sendMessage(
        chatId,
        { text: atheerCard(title, fallbackBody) },
        quoted ? { quoted } : {}
    );
}

/**
 * بطاقة تحميل حية تتحدث داخل نفس الرسالة (بدون سبام رسائل)
 */
export async function startAtheerLoader(sock, chatId, title, detail = '', quotedMsg = null, initialPercent = 28) {
    const buildLoading = (pct, statusLine = '⏳ جـاري الـشـغـل.', subDetail = detail) => {
        const lines = [
            progressBar(pct),
            ...(subDetail ? ['', `_${subDetail}_`] : []),
            '',
            statusLine,
        ].join('\n');
        return atheerCard(title, lines);
    };

    let msgKey = null;
    try {
        const sent = await sock.sendMessage(
            chatId,
            { text: buildLoading(initialPercent) },
            quotedMsg ? { quoted: quotedMsg } : {}
        );
        msgKey = sent?.key || null;
    } catch {}

    return {
        key: msgKey,
        async update(percent, statusLine = '⏳ جـاري الـشـغـل.', subDetail = detail) {
            if (!msgKey) return;
            try {
                await sock.sendMessage(chatId, {
                    text: buildLoading(percent, statusLine, subDetail),
                    edit: msgKey,
                });
            } catch {}
        },
        async finish(finalTitle, finalBody) {
            const text = atheerCard(finalTitle || title, finalBody);
            try {
                if (msgKey) {
                    await sock.sendMessage(chatId, { text, edit: msgKey });
                } else {
                    await sock.sendMessage(chatId, { text }, quotedMsg ? { quoted: quotedMsg } : {});
                }
            } catch {
                await sock.sendMessage(chatId, { text }, quotedMsg ? { quoted: quotedMsg } : {}).catch(() => {});
            }
        },
    };
}

export default {
    ATHEER_LINE,
    ATHEER_HEADER,
    ATHEER_FOOTER,
    DEV_WHATSAPP_URL,
    OFFICIAL_SITE_URL,
    DEV_BUTTON,
    SITE_BUTTON,
    quickButton,
    selectMenuButton,
    extractMessageInput,
    progressBar,
    atheerCard,
    sendInteractiveCard,
    startAtheerLoader,
};
