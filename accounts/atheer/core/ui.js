// ══════════════════════════════════════════════════════════════════════════════
//  ui.js — محرك زخارف وبطاقات وأزرار واتساب التفاعلية المتوافقة مع كل الأجهزة
//  - يستخدم البنية المعتمدة الحديثة:
//      documentWithCaptionMessage -> interactiveMessage.nativeFlowMessage
//      مع العقد الثنائية الرسمية (biz + engagement + native_flow v:9 + bot للخاص)
//    ما يمنع نهائياً رسالة "تحديث واتساب / لا يدعم هذا الإصدار" على Android/iOS/Web.
//  - تراجع آمن تلقائي إلى النص المرقّم إذا تعذر الإرسال لأي سبب.
// ══════════════════════════════════════════════════════════════════════════════

import { generateWAMessageFromContent } from '@whiskeysockets/baileys';

export const ATHEER_LINE   = '⎔⋅• ━ ╼╃ ⌬〔 🪶 〕⌬ ╄╾ ━ •⋅⎔';
export const ATHEER_HEADER = `𓄲 ╏ 𝐀.𝐓𝐇𝐄𝐄𝐑-𝑽-𝟐 :\n${ATHEER_LINE}`;
export const ATHEER_FOOTER = `${ATHEER_LINE}\n> ⸢ 🪶╎𝐀.𝐓𝐇𝐄𝐄𝐑⏤͟͟͞͞𝑽-𝟐 ⸥`;

export const DEV_WHATSAPP_URL = 'https://wa.me/213779502739';
export const OFFICIAL_SITE_URL = 'https://atheer-bot.vercel.app';

export const DEV_BUTTON = {
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
        display_text: '👨‍💻 Dev',
        url: DEV_WHATSAPP_URL,
        merchant_url: DEV_WHATSAPP_URL,
    }),
};

export const SITE_BUTTON = {
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
        display_text: '🌐 الموقع',
        url: OFFICIAL_SITE_URL,
        merchant_url: OFFICIAL_SITE_URL,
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

export function copyButton(text, copyCode) {
    return {
        name: 'cta_copy',
        buttonParamsJson: JSON.stringify({
            display_text: String(text),
            id: 'copy_code',
            copy_code: String(copyCode),
        }),
    };
}

export function urlButton(text, url) {
    return {
        name: 'cta_url',
        buttonParamsJson: JSON.stringify({
            display_text: String(text),
            url: String(url),
            merchant_url: String(url),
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

const INPUT_WRAPPERS = [
    'deviceSentMessage',
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'editedMessage',
];

function unwrapInputMessage(raw) {
    let cur = raw;
    for (let i = 0; i < 6; i++) {
        if (!cur || typeof cur !== 'object') break;
        let next = null;
        for (const key of INPUT_WRAPPERS) {
            if (cur[key]?.message) {
                next = cur[key].message;
                break;
            }
        }
        if (!next) break;
        cur = next;
    }
    return cur;
}

/**
 * استخراج النص أو معرّف الزر المضغوط من أي نوع رسالة واتساب
 * (بما فيها رسائل الهاتف نفسه deviceSentMessage و الرسائل المؤقتة ephemeralMessage!)
 */
export function extractMessageInput(msg) {
    const m = unwrapInputMessage(msg?.message);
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

function buildInteractiveNodes(chatId) {
    const isGroup = String(chatId || '').endsWith('@g.us');
    const ts = Math.floor(Date.now() / 1000) - 77980457;
    const nodes = [
        {
            tag: 'biz',
            attrs: { actual_actors: '2', host_storage: '2', privacy_mode_ts: String(ts) },
            content: [
                {
                    tag: 'engagement',
                    attrs: { customer_service_state: 'open', conversation_state: 'open' },
                    content: [],
                },
                {
                    tag: 'interactive',
                    attrs: { type: 'native_flow', v: '1' },
                    content: [
                        { tag: 'native_flow', attrs: { v: '9', name: 'mixed' }, content: [] },
                    ],
                },
            ],
        },
    ];
    // المحادثات الخاصة 1:1 تتطلب عقدة bot لظهور الأزرار على كل الأجهزة
    if (!isGroup) {
        nodes.push({ tag: 'bot', attrs: { biz_bot: '1' } });
    }
    return nodes;
}

function normalizeButtons(buttons) {
    const out = [];
    for (let i = 0; i < (buttons || []).length; i++) {
        const b = buttons[i];
        if (!b || typeof b !== 'object') continue;
        if (b.name && typeof b.buttonParamsJson === 'string') {
            out.push({ name: b.name, buttonParamsJson: b.buttonParamsJson });
        } else if (b.id || b.text) {
            out.push(quickButton(b.text || `زر ${i + 1}`, b.id || `btn_${i + 1}`));
        }
    }
    return out;
}

/**
 * إرسال بطاقة أثير بأزرار nativeFlow الحديثة المتوافقة مع آخر تحديثات واتساب
 * (Android + iOS + WhatsApp Web) بدون خطأ "تحديث واتساب" أبداً.
 */
export async function sendInteractiveCard(sock, chatId, { title = '', body = '', buttons = [], mentions = [], fallbackHint = '', quoted = null } = {}) {
    const cleanTitle = title ? `◈ ↷ *${title}*\n\n` : '';
    const fullBody = `${ATHEER_HEADER}\n\n${cleanTitle}${body}\n\n${ATHEER_LINE}`;
    const footerText = '⸢ 🪶╎𝐀.𝐓𝐇𝐄𝐄𝐑⏤͟͟͞͞𝑽-𝟐 ⸥';
    const cleanButtons = normalizeButtons(buttons);
    const hasMentions = Array.isArray(mentions) && mentions.length > 0;

    if (cleanButtons.length > 0 && typeof sock?.relayMessage === 'function' && typeof generateWAMessageFromContent === 'function') {
        try {
            const interactivePayload = {
                messageContextInfo: {
                    deviceListMetadata: {},
                    deviceListMetadataVersion: 2,
                },
                interactiveMessage: {
                    body: { text: fullBody },
                    footer: { text: footerText },
                    header: { title: '', hasMediaAttachment: false },
                    ...(hasMentions ? { contextInfo: { mentionedJid: mentions } } : {}),
                    nativeFlowMessage: {
                        buttons: cleanButtons,
                        messageParamsJson: '',
                    },
                },
            };

            const waMsg = generateWAMessageFromContent(
                chatId,
                {
                    documentWithCaptionMessage: {
                        message: interactivePayload,
                    },
                },
                {
                    userJid: sock.authState?.creds?.me?.id || sock.user?.id,
                    ...(quoted ? { quoted } : {}),
                }
            );

            await sock.relayMessage(chatId, waMsg.message, {
                messageId: waMsg.key.id,
                additionalNodes: buildInteractiveNodes(chatId),
            });
            return waMsg;
        } catch {
            // تراجع آمن للخطوة التالية
        }
    }

    // تراجع ثانٍ عبر toxic-baileys sendMessage المباشر
    if (cleanButtons.length > 0) {
        try {
            return await sock.sendMessage(
                chatId,
                {
                    interactiveMessage: {
                        header: '𓄲 ╏ 𝐀.𝐓𝐇𝐄𝐄𝐑-𝑽-𝟐 :',
                        title: `${ATHEER_LINE}\n\n${cleanTitle}${body}\n\n${ATHEER_LINE}`,
                        footer: footerText,
                        buttons: cleanButtons,
                    },
                },
                quoted ? { quoted } : {}
            );
        } catch {}
    }

    // تراجع نهائي مضمون للنص المرقّم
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
    copyButton,
    urlButton,
    selectMenuButton,
    extractMessageInput,
    progressBar,
    atheerCard,
    sendInteractiveCard,
    startAtheerLoader,
};
