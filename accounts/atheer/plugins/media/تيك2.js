// ══════════════════════════════════════════════════════════════
//  تيك2.js — تحميل مباشر وسريع من TikTok (بدون تحويل ffmpeg)
//  ✅ رابط فقط → تحميل فوري
//  ✅ لا بحث، لا جلسات، لا صفحات
//  ✅ يحاول HD أولاً كـ URL مباشر، ثم SD، ثم buffer خام بدون transcode
// ══════════════════════════════════════════════════════════════

import axios from 'axios';
import { startAtheerLoader, progressBar, atheerCard } from '../../core/ui.js';

const Atheer = {
    command:     ['تيك', 'تيك2', 'تيكطول', 'تيكفوري'],
    description: 'يحمّل فيديو TikTok من رابط مباشرة بدون تحويل',
    elite:       'off',
    group:       false,
    prv:         false,
    lock:        'off',
};

const TIKWM_BASE = 'https://www.tikwm.com';
const TIKWM_UA   =
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36';

const TIKWM_HEADERS = {
    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'Cookie':       'current_language=en',
    'User-Agent':   TIKWM_UA,
    'Referer':      'https://www.tikwm.com/',
};

// ══════════════════════════════════════════════════════════════
//  tikwm — تحميل بيانات الفيديو من رابط
// ══════════════════════════════════════════════════════════════
async function downloadByUrl(tiktokUrl) {
    const params = new URLSearchParams({ url: tiktokUrl, hd: '1' });

    const res = await axios.post(
        `${TIKWM_BASE}/api/`,
        params.toString(),
        { headers: TIKWM_HEADERS, timeout: 20_000 }
    );

    const body = res.data || {};

    // خطأ واضح من مزود الخدمة (TikWM)
    if (typeof body.code === 'number' && body.code !== 0) {
        return { error: body.msg || body.message || 'تعذر جلب الفيديو من المزود' };
    }

    const d = body.data;
    if (!d) return { error: 'لم يتم العثور على بيانات الفيديو' };

    return {
        title:    (d.title || d.desc || '').slice(0, 120),
        handle:   d.author?.unique_id || d.author?.nickname || 'مجهول',
        hdUrl:    d.hdplay || null,
        videoUrl: d.play   || null,
        images:   d.images || null,
        audioUrl: d.music  || null,
        type:     d.type   || 'video',
    };
}

async function fetchBuffer(url) {
    const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout:      90_000,
        headers: {
            'User-Agent': TIKWM_UA,
            'Referer':    'https://www.tiktok.com/',
        },
        maxRedirects: 10,
    });
    return Buffer.from(res.data);
}

function buildCaption(v) {
    return `🎵 *${v.title || 'بدون عنوان'}*\n👤 @${v.handle}\n\n> *TikTok — تحميل فوري*`;
}

// ══════════════════════════════════════════════════════════════
//  إرسال بدون أي تحويل: URL مباشر أولاً، ثم buffer خام
// ══════════════════════════════════════════════════════════════
async function sendRaw(sock, chatId, video, quotedMsg) {
    const caption = buildCaption(video);

    // slideshow
    if (video.type === 'image' && Array.isArray(video.images) && video.images.length) {
        for (let i = 0; i < video.images.length; i++) {
            await sock.sendMessage(chatId, {
                image:   { url: video.images[i] },
                caption: i === 0 ? caption : `📸 ${i + 1}/${video.images.length}`,
            }, i === 0 && quotedMsg ? { quoted: quotedMsg } : {}).catch(() => {});
        }
        if (video.audioUrl) {
            await sock.sendMessage(chatId, { audio: { url: video.audioUrl }, mimetype: 'audio/mp4' }).catch(() => {});
        }
        return true;
    }

    // ترتيب المرشحات: HD أولاً ثم SD (مع إزالة التكرار)
    const candidates = [...new Set([video.hdUrl, video.videoUrl].filter(Boolean))];
    if (!candidates.length) return false;

    // محاولة 1: إرسال الرابط مباشرة (HD ثم SD) — أسرع طريقة بدون معالجة
    for (const url of candidates) {
        try {
            await sock.sendMessage(chatId, {
                video:    { url },
                mimetype: 'video/mp4',
                caption,
            }, quotedMsg ? { quoted: quotedMsg } : {});
            return true;
        } catch (e) {
            console.error('[تيك2/url]', e?.message);
        }
    }

    // محاولة 2: تحميل buffer خام وإرساله كما هو، بدون transcode
    // نفضّل SD أولاً لأن فشل HD غالباً يكون بسبب الحجم/انتهاء الصلاحية
    const bufferCandidates = [...new Set([video.videoUrl, video.hdUrl].filter(Boolean))];
    for (const url of bufferCandidates) {
        try {
            const buf = await fetchBuffer(url);
            await sock.sendMessage(chatId, {
                video:    buf,
                mimetype: 'video/mp4',
                caption,
            }, quotedMsg ? { quoted: quotedMsg } : {});
            return true;
        } catch (e) {
            console.error('[تيك2/buffer]', e?.message);
        }
    }

    return false;
}

// ══════════════════════════════════════════════════════════════
//  execute
// ══════════════════════════════════════════════════════════════
async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const input  = args.join(' ').trim();

    if (!/https?:\/\/(www\.)?(tiktok\.com|vm\.tiktok|vt\.tiktok)/i.test(input)) {
        await sock.sendMessage(chatId, {
            text: atheerCard('تحميل تيك توك.', '🎵 أرسل رابط الفيديو مباشرة بعد الأمر:\n`.تيك2 https://vt.tiktok.com/...`'),
        }, { quoted: msg });
        return;
    }

    const [, loader] = await Promise.all([
        sock.sendMessage(chatId, { react: { text: '🕒', key: msg.key } }).catch(() => null),
        startAtheerLoader(sock, chatId, 'تحميل تيك توك.', 'جاري استخراج الرابط...', msg, 25),
    ]);

    try {
        const video = await downloadByUrl(input);

        if (video?.error) {
            await loader.finish('فشل التحميل.', `❌ *${video.error}*`);
            await sock.sendMessage(chatId, { react: { text: '✖️', key: msg.key } }).catch(() => {});
            return;
        }

        if (!video?.videoUrl && !video?.hdUrl && !video?.images) {
            await loader.finish('فشل التحميل.', '❌ *تعذر جلب الفيديو.* تأكد من صحة الرابط.');
            await sock.sendMessage(chatId, { react: { text: '✖️', key: msg.key } }).catch(() => {});
            return;
        }

        await loader.update(65, '⏳ _جاري الإرسال بجودة عالية..._', video.title || 'TikTok Video');
        const ok = await sendRaw(sock, chatId, video, msg);

        if (ok) {
            await sock.sendMessage(chatId, { react: { text: '✔️', key: msg.key } }).catch(() => {});
            await loader.finish('تم التحميل بنجاح.', `${progressBar(100)}\n\n🎵 *${video.title || 'تيك توك'}*\n👤 @${video.handle}`);
        } else {
            await loader.finish('فشل الإرسال.', '❌ *الفيديو قد يكون خاصاً أو محذوفاً.*');
            await sock.sendMessage(chatId, { react: { text: '✖️', key: msg.key } }).catch(() => {});
        }
    } catch (err) {
        console.error('[تيك2]', err?.message);
        await loader.finish('خطأ في التحميل.', `❌ ${err?.message?.slice(0, 100)}`);
        await sock.sendMessage(chatId, { react: { text: '✖️', key: msg.key } }).catch(() => {});
    }
}

export default { Atheer, execute };
