// ══════════════════════════════════════════════════════════════════════════════
//  ui.js — محرك زخارف وبطاقات وأزرار عائمة منفصلة (Floating Pill Buttons V2)
//  - يرسل الأزرار الجديدة العائمة والمنفصلة أسفل الرسالة (أكثر من زرين جنباً إلى جنب)
//    عبر buttonsMessage + native_flow v:9 (mixed) في toxic-baileys.
//  - مع تراجع آمن تلقائي إلى interactiveMessage ثم النص العادي عند الحاجة.
// ══════════════════════════════════════════════════════════════════════════════

import { generateWAMessageFromContent } from '@whiskeysockets/baileys';

export const ATHEER_LINE   = '⎔⋅• ━ ╼╃ ⌬〔 🪶 〕⌬ ╄╾ ━ •⋅⎔';
export const ATHEER_HEADER = `𓄲 ╏ 𝐀.𝐓𝐇𝐄𝐄𝐑-𝑽-𝟐 :\n${ATHEER_LINE}`;
export const ATHEER_FOOTER = `${ATHEER_LINE}\n> ⸢ 🪶╎𝐀.𝐓𝐇𝐄𝐄𝐑⏤͟͟͞͞𝑽-𝟐 ⸥`;

export const DEV_WHATSAPP_URL = 'https://wa.me/213779502739';
export const OFFICIAL_SITE_URL = 'https://atheer-bot.vercel.app';

export const DEV_BUTTON = {
    kind: 'url',
    text: '👨‍💻 Dev',
    url: DEV_WHATSAPP_URL,
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
        display_text: '👨‍💻 Dev',
        url: DEV_WHATSAPP_URL,
    }),
};

export const SITE_BUTTON = {
    kind: 'url',
    text: '🌐 الموقع',
    url: OFFICIAL_SITE_URL,
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
        display_text: '🌐 الموقع',
        url: OFFICIAL_SITE_URL,
    }),
};

export function quickButton(text, id) {
    return {
        kind: 'reply',
        text: String(text),
        id: String(id),
        name: 'quick_reply',
        buttonParamsJson: JSON.stringify({
            display_text: String(text),
            id: String(id),
        }),
    };
}

export function selectMenuButton(title, sections) {
    return {
        kind: 'select',
        text: String(title),
        name: 'single_select',
        buttonParamsJson: JSON.stringify({
            title: String(title),
            sections,
        }),
    };
}

/**
 * استخراج النص أو معرّف الزر المضغوط من أي نوع رسالة واتساب (عائم، تفاعلي، قائمة، نص)
 */
export function extractMessageInput(msg) {
    const m = msg?.message;
    if (!m) return '';

    const nf = m.interactiveResponseMessage?.nativeFlowResponseMessage;
    if (nf?.paramsJson) {
        try {
            const parsed = JSON.parse(nf.paramsJson);
            if (parsed?.id) return String(parsed.id).trim();
        } catch {}
    }

    if (m.buttonsResponseMessage?.selectedButtonId) {
        return String(m.buttonsResponseMessage.selectedButtonId).trim();
    }
    if (m.templateButtonReplyMessage?.selectedId) {
        return String(m.templateButtonReplyMessage.selectedId).trim();
    }
    if (m.listResponseMessage?.singleSelectReply?.selectedRowId) {
        return String(m.listResponseMessage.singleSelectReply.selectedRowId).trim();
    }

    return (
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        ''
    ).trim();
}

export function progressBar(percent, slots = 12) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    const filled = Math.round((pct / 100) * slots);
    const empty = Math.max(0, slots - filled);
    return `${'▰'.repeat(filled)}${'▱'.repeat(empty)} ${pct}%`;
}

export function atheerCard(title, body) {
    const cleanTitle = title ? `◈ ↷ *${title}*\n\n` : '';
    return `${ATHEER_HEADER}\n\n${cleanTitle}${body}\n\n${ATHEER_FOOTER}`;
}

function buildButtonNodes(chatId) {
    const isGroup = String(chatId || '').endsWith('@g.us');
    return [
        {
            tag: 'biz',
            attrs: {},
            content: [
                {
                    tag: 'interactive',
                    attrs: { type: 'native_flow', v: '1' },
                    content: [
                        { tag: 'native_flow', attrs: { v: '9', name: 'mixed' } },
                    ],
                },
            ],
        },
        ...(isGroup ? [] : [{ tag: 'bot', attrs: { biz_bot: '1' } }]),
    ];
}

/**
 * تحويل مصفوفة الأزرار لصيغة Floating Pill Buttons V2 (منفصلة وجنباً إلى جنب أسفل الرسالة)
 */
function toFloatingButtons(buttons) {
    const out = [];
    for (let i = 0; i < buttons.length; i++) {
        const b = buttons[i];
        if (!b || typeof b !== 'object') continue;
        if (b.kind === 'reply' || b.name === 'quick_reply') {
            let id = b.id;
            let text = b.text;
            if (!id || !text) {
                try {
                    const p = JSON.parse(b.buttonParamsJson || '{}');
                    id = id || p.id || `btn_${i}`;
                    text = text || p.display_text || 'زر';
                } catch {}
            }
            out.push({
                buttonId: String(id || `btn_${i}`),
                buttonText: { displayText: String(text || 'زر') },
                type: 1,
            });
        } else if (b.name && b.buttonParamsJson) {
            out.push({
                buttonId: b.id || `${b.name}_${i}`,
                buttonText: { displayText: String(b.text || 'خيار') },
                type: 4,
                nativeFlowInfo: {
                    name: b.name,
                    paramsJson: b.buttonParamsJson,
                },
            });
        }
    }
    return out;
}

/**
 * إرسال بطاقة أثير مع الأزرار العائمة المنفصلة الجديدة (جنباً إلى جنب أسفل الرسالة)
 * الأولوية:
 *  1) Floating Pill Buttons V2 (buttonsMessage + native_flow v:9 mixed)
 *  2) تراجع إلى interactiveMessage
 *  3) تراجع مضمون إلى بطاقة نصية مرقّمة
 */
export async function sendInteractiveCard(sock, chatId, { title = '', body = '', buttons = [], fallbackHint = '', quoted = null } = {}) {
    const cleanTitle = title ? `◈ ↷ *${title}*\n\n` : '';
    const contentText = `${ATHEER_HEADER}\n\n${cleanTitle}${body}\n\n${ATHEER_LINE}`;
    const footerText = '⸢ 🪶╎𝐀.𝐓𝐇𝐄𝐄𝐑⏤͟͟͞͞𝑽-𝟐 ⸥';

    if (Array.isArray(buttons) && buttons.length > 0) {
        // 1) الأزرار الجديدة العائمة المنفصلة أسفل الرسالة (يدعم أكثر من زرين جنباً إلى جنب)
        if (typeof sock?.relayMessage === 'function' && typeof generateWAMessageFromContent === 'function') {
            try {
                const floatingBtns = toFloatingButtons(buttons);
                if (floatingBtns.length > 0) {
                    const waMsg = generateWAMessageFromContent(
                        chatId,
                        {
                            viewOnceMessage: {
                                message: {
                                    buttonsMessage: {
                                        contentText,
                                        footerText,
                                        headerType: 1,
                                        buttons: floatingBtns,
                                    },
                                },
                            },
                        },
                        {
                            userJid: sock.user?.id,
                            ...(quoted ? { quoted } : {}),
                        }
                    );

                    await sock.relayMessage(chatId, waMsg.message, {
                        messageId: waMsg.key.id,
                        additionalNodes: buildButtonNodes(chatId),
                    });
                    return waMsg;
                }
            } catch {
                // نكمل للتراجع التالي بسلاسة
            }
        }

        // 2) تراجع إلى interactiveMessage
        try {
            return await sock.sendMessage(
                chatId,
                {
                    interactiveMessage: {
                        header: `𓄲 ╏ 𝐀.𝐓𝐇𝐄𝐄𝐑-𝑽-𝟐 :`,
                        title: `${ATHEER_LINE}\n\n${cleanTitle}${body}\n\n${ATHEER_LINE}`,
                        footer: footerText,
                        buttons: buttons.map((b) => ({ name: b.name, buttonParamsJson: b.buttonParamsJson })),
                    },
                },
                quoted ? { quoted } : {}
            );
        } catch {}
    }

    // 3) تراجع نهائي مضمون للنص المرقّم
    const fallbackBody = fallbackHint ? `${body}\n\n${fallbackHint}` : body;
    return await sock.sendMessage(
        chatId,
        { text: atheerCard(title, fallbackBody) },
        quoted ? { quoted } : {}
    );
}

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
