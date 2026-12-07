// ══════════════════════════════════════════════════════════════════════════════
//  ui.js — محرك زخارف وبطاقات وشريط التحميل الحي لنظام أثير (Atheer V2 UI)
// ══════════════════════════════════════════════════════════════════════════════

export const ATHEER_LINE   = '⌬··─┼⌬〔 🪶 〕⌬┼─··⌬';
export const ATHEER_HEADER = `📎 ┆ *𝐴𝑇𝐻𝐸𝐸𝑅-𝑉2 :*\n${ATHEER_LINE}`;
export const ATHEER_FOOTER = `${ATHEER_LINE}\n> 「 🪶 ┆ *𝐴𝑇𝐻𝐸𝐸𝑅—𝑉2* 」`;

/**
 * شريط تحميل دقيق ومطابق لشكل واتساب: ▰▰▰▰▱▱▱▱▱▱ 40%
 */
export function progressBar(percent, slots = 10) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    const filled = Math.round((pct / 100) * slots);
    const empty = Math.max(0, slots - filled);
    return `${'▰'.repeat(filled)}${'▱'.repeat(empty)} *${pct}%*`;
}

/**
 * تغليف أي رد داخل بطاقة أثير الرسمية المزخرفة
 */
export function atheerCard(title, body) {
    const cleanTitle = title ? `◈ ↷ *${title}*\n\n` : '';
    return `${ATHEER_HEADER}\n\n${cleanTitle}${body}\n\n${ATHEER_FOOTER}`;
}

/**
 * بطاقة تحميل حية تتحدث داخل نفس الرسالة (بدون سبام رسائل)
 */
export async function startAtheerLoader(sock, chatId, title, detail = '', quotedMsg = null, initialPercent = 25) {
    const buildLoading = (pct, statusLine = '⏳ _جاري العمل..._', subDetail = detail) => {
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
        async update(percent, statusLine = '⏳ _جاري العمل..._', subDetail = detail) {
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
    progressBar,
    atheerCard,
    startAtheerLoader,
};
