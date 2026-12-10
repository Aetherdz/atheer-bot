// ══════════════════════════════════════════════════════════════════════════════
//  ui.js — محرك زخارف وبطاقات وأزرار واتساب التفاعلية (Native toxic-baileys)
//  - يستخدم المسار الأصلي في toxic-baileys:
//      sock.sendMessage(jid, { text, footer, interactiveButtons, mentions })
//    الذي يبني تلقائياً bottom_sheet + tap_target_list + messageVersion:1
//    + عقدة biz واحدة سليمة بدون أي تكرار أو رفض من خادم واتساب!
//  - تراجع آمن تلقائي إلى بطاقة نصية مرقّمة عند أي خطأ.
//  - ملاحظة مثبتة: نص الرسالة التفاعلية (interactiveMessage/body) يُحوَّل إلى
//    caption ويُعرض كنص أعمال، فلا يحوّل الرموز @الرقم إلى بطاقات منشن. لذلك
//    تُعرض البطاقات بأسماء مقروءة، وتُرسل المنشنات في رسالة نصية قصيرة منفصلة
//    عبر sendMentionNote حيث يعمل محوّل المنشن (WAWebTextMentionFormatMutator).
// ══════════════════════════════════════════════════════════════════════════════

import { formatMention, jidDigits, pushMentions } from './mentions.js';

export const SYM_OK = '✓';
export const SYM_NO = '✕';
export const SYM_BULLET = '◈';
export const SYM_ARROW = '⪼';
export const SYM_NOTE = '*✦ مـلاحـظـة : ⤹*';
export function kvRow(label, value) { return `*⧉┆◞${label} ⪼〔 ${value} 〕*`; }

// زخرفة موحّدة مستوحاة من قوالب واتساب: عنوان ترحيبي + قاعدة + صفوف أيقونية.
export const DECOR_RULE = '*╼֪ׄ╾╼ׁ֪╾ִ╼✦༉᱖ ╼֪ׄ╾╼ׁ֪╾ִ╼֪╾*';
export function decorTitle(name, icon = '✦') {
    return `*⸝⸝ ω𝖾ℓ𝖼𝗈ო𝖾 ƚ𝗈 ${name} ${icon}⤸⋆.*`;
}
export function decorRow(icon, label, value) {
    return `*꒰${icon}꒱ ⦂ ${label} ↜ ⇡ ${value} ⇣*`;
}
export function decorHint(text) {
    return `*⊹ ˖✦￤${text} !*`;
}
export function kvList(pairs) {
    return (pairs || []).filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '')
        .map(([label, value]) => kvRow(label, value)).join('\n');
}
export function statusMark(bool, onText = 'مفعّل', offText = 'متوقف') {
    return bool ? `✓ ${onText}` : `✕ ${offText}`;
}
export function noteBlock(text) { return `${SYM_NOTE}\n${text}`; }

export const ATHEER_LINE   = '⎔⋅• ━ ╼╃ ⌬〔 ✦ 〕⌬ ╄╾ ━ •⋅⎔';
export const ATHEER_HEADER = `𓄲 ╏ 𝐀.𝐓𝐇𝐄𝐄𝐑-𝑽-𝟐 :\n${ATHEER_LINE}`;
export const ATHEER_FOOTER = `${ATHEER_LINE}\n> ⸢ 𝐀.𝐓𝐇𝐄𝐄𝐑 ⸥`;

export const DEV_WHATSAPP_URL = 'https://wa.me/213779502739';
export const OFFICIAL_SITE_URL = 'https://atheer-bot.vercel.app';

export const DEV_BUTTON = {
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
        display_text: 'DEV',
        url: DEV_WHATSAPP_URL,
        landing_page_url: DEV_WHATSAPP_URL,
        merchant_url: DEV_WHATSAPP_URL,
    }),
};

export const SITE_BUTTON = {
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
        display_text: 'الموقع',
        url: OFFICIAL_SITE_URL,
        landing_page_url: OFFICIAL_SITE_URL,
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
            landing_page_url: String(url),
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
 * (بما فيها رسائل الهاتف نفسه deviceSentMessage و الرسائل المؤقتة ephemeralMessage)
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

export function formatArabicDeviceCount(count) {
    const n = Math.max(0, Math.trunc(Number(count) || 0));
    if (n === 1) return 'جهاز واحد';
    if (n === 2) return 'جهازان';
    return `${n} أجهزة`;
}

export function atheerCard(title, body) {
    const cleanTitle = title ? `◈ ↷ *${title}*\n\n` : '';
    return `${ATHEER_HEADER}\n\n${cleanTitle}${body}\n\n${ATHEER_FOOTER}`;
}

/**
 * يبني رسالة منشن قصيرة: سطر واحد لكل شخص، بلا أسماء ولا أرقام مكتوبة،
 * وبلا تكرار (نستبعد الهوية إذا ظهر أي من أرقامها pn أو lid سابقاً).
 * تُرسل كنص عادي لأنها وحدها تعرض بطاقات المنشن القابلة للضغط.
 */
export function buildMentionNote(identities, { chatId = '', addressingMode = '', title = 'المنشنات' } = {}) {
    const lines = [];
    const mentions = [];
    const seenDigits = new Set();
    for (const info of identities || []) {
        if (!info) continue;
        const m = formatMention(info, { chatId, addressingMode });
        if (!m.jid) continue;
        const digits = [...m.mentions.map((jid) => jidDigits(jid)), jidDigits(m.jid)].filter(Boolean);
        if (digits.some((d) => seenDigits.has(d))) continue;
        for (const d of digits) seenDigits.add(d);
        lines.push(m.label);
        pushMentions(mentions, m.mentions);
    }
    if (!lines.length) return null;
    const head = title ? `◈ ↷ *${title}*\n\n` : '';
    return { text: `${head}${lines.join('\n')}`, mentions };
}

/** يرسل المنشنات في رسالة نصية مختصرة (لا في نص البطاقة التفاعلية). */
export async function sendMentionNote(sock, chatId, identities, { title = 'المنشنات', addressingMode = '', quoted = null } = {}) {
    const note = buildMentionNote(identities, { chatId, addressingMode, title });
    if (!note) return null;
    try {
        return await sock.sendMessage(chatId, { text: note.text, mentions: note.mentions }, quoted ? { quoted } : {});
    } catch {
        return null;
    }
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
 * إرسال بطاقة أثير بأزرار تفاعلية عبر المسار الرسمي المدمج في toxic-baileys
 * (sock.sendMessage مع interactiveButtons) — بدون أي عقد biz مكررة!
 */
export async function sendInteractiveCard(sock, chatId, { title = '', body = '', buttons = [], mentions = [], fallbackHint = '', quoted = null } = {}) {
    const cleanTitle = title ? `◈ ↷ *${title}*\n\n` : '';
    const fullBody = `${ATHEER_HEADER}\n\n${cleanTitle}${body}\n\n${ATHEER_LINE}`;
    const footerText = '⸢ 𝐀.𝐓𝐇𝐄𝐄𝐑 ⸥';
    let cleanButtons = normalizeButtons(buttons);
    if (cleanButtons.length > 3) {
        const rows = cleanButtons.map((button, index) => {
            let params = {};
            try { params = JSON.parse(button.buttonParamsJson || '{}'); } catch {}
            return {
                title: String(params.display_text || `إجراء ${index + 1}`).slice(0, 24),
                description: String(params.url || params.copy_code || ''),
                id: String(params.id || params.url || params.copy_code || `action_${index + 1}`),
            };
        });
        cleanButtons = [selectMenuButton('اختر إجراء', [{ title: 'الإجراءات', rows }])];
    }
    const hasMentions = Array.isArray(mentions) && mentions.length > 0;
    const sendOpts = quoted ? { quoted } : {};

    if (cleanButtons.length > 0) {
        try {
            return await sock.sendMessage(
                chatId,
                {
                    text: fullBody,
                    footer: footerText,
                    interactiveButtons: cleanButtons,
                    ...(hasMentions ? { mentions } : {}),
                },
                sendOpts
            );
        } catch (err) {
            // في حال فشل الأزرار لأي سبب، نرسل البطاقة النصية فورا حتى لا يسكت البوت أبداً
            process.stderr.write(`[UI] interactiveButtons fallback: ${err?.message || err}\n`);
        }
    }

    const fallbackBody = fallbackHint ? `${body}\n\n${fallbackHint}` : body;
    return await sock.sendMessage(
        chatId,
        {
            text: atheerCard(title, fallbackBody),
            ...(hasMentions ? { mentions } : {}),
        },
        sendOpts
    );
}

export async function startAtheerLoader(sock, chatId, title, detail = '', quotedMsg = null, initialPercent = 28) {
    const buildLoading = (pct, statusLine = 'جـاري الـشـغـل.', subDetail = detail) => {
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
        async update(percent, statusLine = 'جـاري الـشـغـل.', subDetail = detail) {
            if (!msgKey) return;
            try {
                await sock.sendMessage(chatId, {
                    text: buildLoading(percent, statusLine, subDetail),
                    edit: msgKey,
                });
            } catch {}
        },
        async finish(finalTitle, finalBody, options = {}) {
            const text = atheerCard(finalTitle || title, finalBody);
            const mentions = Array.isArray(options.mentions) ? options.mentions.filter(Boolean) : [];
            if (msgKey && mentions.length) {
                // رسالة واحدة فقط: تعديل الرسالة لا ينبّه المنشن، فنحذف رسالة
                // التحميل ثم نرسل البطاقة النهائية مرة واحدة بالمنشن.
                // وإن تعذّر الحذف (لا صلاحية) نعدّل نفس الرسالة بلا نسخة ثانية.
                try {
                    await sock.sendMessage(chatId, { delete: msgKey });
                    await sock.sendMessage(chatId, { text, mentions }, quotedMsg ? { quoted: quotedMsg } : {});
                    return;
                } catch {}
            }
            try {
                if (msgKey) {
                    await sock.sendMessage(chatId, { text, edit: msgKey, ...(mentions.length ? { mentions } : {}) });
                } else {
                    await sock.sendMessage(chatId, { text, ...(mentions.length ? { mentions } : {}) }, quotedMsg ? { quoted: quotedMsg } : {});
                }
            } catch {
                await sock.sendMessage(chatId, { text }, quotedMsg ? { quoted: quotedMsg } : {}).catch(() => {});
            }
        },
    };
}

const pendingInputWaiters = new Map(); // `${chatId}:${senderPure}` -> cleanup()

function senderPureOf(msg, sock) {
    if (msg?.key?.fromMe) {
        return String(sock?.user?.id || 'me').split('@')[0].split(':')[0];
    }
    const raw = msg?.key?.participant || msg?.key?.participantAlt || msg?.key?.remoteJid || '';
    return String(raw).split('@')[0].split(':')[0];
}

/**
 * انتظار رد المستخدم التالي لمدة 30 ثانية بعد الضغط على زر يحتاج إدخالاً
 * (مثل رقم عضو في .نخبة أو نص ترحيب جديد) — يلغي نفسه تلقائياً عند الإلغاء أو انتهاء الوقت.
 */
export function waitForUserReply(sock, chatId, triggerMsg, onReply, timeoutMs = 30_000) {
    if (!sock?.ev) return () => {};
    const targetPure = senderPureOf(triggerMsg, sock);
    const key = `${chatId}:${targetPure}`;

    const prev = pendingInputWaiters.get(key);
    if (prev) prev();

    let timer = null;
    const cleanup = () => {
        if (timer) clearTimeout(timer);
        try { sock.ev.off('messages.upsert', listener); } catch {}
        if (pendingInputWaiters.get(key) === cleanup) {
            pendingInputWaiters.delete(key);
        }
    };

    const listener = async ({ messages }) => {
        for (const m of messages || []) {
            if (!m?.message || m.key?.remoteJid !== chatId) continue;
            if (m.key?.id && m.key.id === triggerMsg?.key?.id) continue;
            if (senderPureOf(m, sock) !== targetPure) continue;

            const text = extractMessageInput(m);
            if (!text) continue;

            cleanup();
            if (['0', 'الغاء', 'إلغاء', 'cancel'].includes(text.toLowerCase())) {
                await sock.sendMessage(chatId, { text: 'تم الإلغاء.' }, { quoted: m }).catch(() => {});
                return;
            }
            try {
                await onReply(m, text);
            } catch {}
            return;
        }
    };

    pendingInputWaiters.set(key, cleanup);
    sock.ev.on('messages.upsert', listener);
    timer = setTimeout(cleanup, timeoutMs);
    timer.unref?.();
    return cleanup;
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
    waitForUserReply,
};
