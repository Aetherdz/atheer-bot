// ══════════════════════════════════════════════════════════════
//  كتابة.js — لعبة الكتابة السريعة (نخبة فقط)
//  ✅ .كتابة → يبدأ جولات: يبعث كلمة أنمي، أول رد صحيح يسجل نقطة ويكمل فورًا بصمت
//  ✅ الإيقاف والنتائج بأمر .انهاء (ملف منفصل — انهاء.js)
//  ✅ تنظيف تلقائي للجلسات المنسية بعد 5 دقائق من عدم النشاط
// ══════════════════════════════════════════════════════════════

import { activeSessions } from "./كتابة-state.js";
import { extractMessageInput } from "../../core/ui.js";

// ── قائمة كلمات أنمي (≤5 حروف) ──────────────────────────────
const WORDS = [
    "غيو", "ميو", "ريو", "زورو", "نامي", "غون", "لوفي",
    "ماكي", "ريزي", "توجي", "يوجي", "باور", "يونا", "غوجو",
    "تيتش", "نيز", "نير", "ارثر", "سونغ", "سوهو",
    "نيجي", "ايانو", "انيا", "يور", "رين", "اثي",
    "ليفاي", "سيرا", "ريوك", "لايت", "ميسا", "فيكير",
];

const INACTIVITY_MS = 5 * 60 * 1000; // 5 دقائق

const roundHeader = word => `*⧉┊[ ${word} ] 🪶*`;

const Atheer = {
    command:     "كتابة",
    description: "بدء لعبة الكتابة السريعة (نخبة فقط)",
    elite:       "on",
    group:       true,
    prv:         false,
    lock:        "off",
};

async function nextRound(sock, chatId) {
    const session = activeSessions.get(chatId);
    if (!session || session.stopped) return;

    let word = WORDS[Math.floor(Math.random() * WORDS.length)];

    // تجنّب تكرار نفس الكلمة مرتين متتاليتين
    if (WORDS.length > 1) {
        let guard = 0;
        while (word === session.lastWord && guard++ < 10) {
            word = WORDS[Math.floor(Math.random() * WORDS.length)];
        }
    }

    session.currentWord = word;
    session.lastWord = word;

    await sock.sendMessage(chatId, { text: roundHeader(word) }).catch(() => {});
}

async function execute({ sock, msg }) {
    const chatId = msg.key.remoteJid;

    if (activeSessions.has(chatId)) {
        return sock.sendMessage(chatId, {
            text: "⚠️ _فيه جولة كتابة نشطة بالفعل. اكتب .انهاء لإيقافها._",
        }, { quoted: msg });
    }

    const session = {
        stopped:     false,
        currentWord: null,
        lastWord:    null,
        scores:      new Map(), // senderJid خام → عدد النقاط
        listener:    null,
        timeout:     null,
    };

    // إنهاء الجلسة وتنظيف مستمعها بالكامل
    const stopSession = async (notice) => {
        if (session.stopped) return;
        session.stopped = true;
        if (session.timeout) {
            clearTimeout(session.timeout);
            session.timeout = null;
        }
        try { sock.ev.off("messages.upsert", listener); } catch (e) {}
        activeSessions.delete(chatId);
        if (notice) await sock.sendMessage(chatId, { text: notice }).catch(() => {});
    };

    // إعادة ضبط مؤقت عدم النشاط عند كل إجابة صحيحة
    const resetTimeout = () => {
        if (session.timeout) clearTimeout(session.timeout);
        session.timeout = setTimeout(() => {
            stopSession("⌛ *انتهت الجولة تلقائياً بسبب عدم النشاط.*");
        }, INACTIVITY_MS);
    };

    const listener = ({ messages }) => {
        for (const m of messages || []) {
            if (!m?.message || m.key.remoteJid !== chatId) continue;
            if (session.stopped || !session.currentWord) continue;

            const text = extractMessageInput(m);
            if (!text || text !== session.currentWord) continue;

            const senderJid = m.key.participant || m.key.participantAlt || m.key.remoteJid;
            if (!senderJid) continue;

            // أول رد صحيح فقط لهذي الجولة — نقفلها فورًا لمنع تسجيل ردود لاحقة بنفس الجولة
            session.currentWord = null;

            const prev = session.scores.get(senderJid) || 0;
            session.scores.set(senderJid, prev + 1);

            resetTimeout();

            // يكمل بصمت — يبعث كلمة جديدة فورًا بدون أي رد تأكيد
            nextRound(sock, chatId);
        }
    };

    session.listener = listener;
    activeSessions.set(chatId, session);
    sock.ev.on("messages.upsert", listener);
    resetTimeout();

    await sock.sendMessage(chatId, {
        text: "*يلا نبلش*",
    }, { quoted: msg }).catch(() => {});

    await nextRound(sock, chatId);
}

export default { Atheer, execute };
