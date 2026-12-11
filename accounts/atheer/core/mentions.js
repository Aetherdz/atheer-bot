// ══════════════════════════════════════════════════════════════════════════════
//  mentions.js — بناء المنشن الصحيح لكل سياق (Atheer v2.4.42)
//  القاعدة التي يطبّقها واتساب فعلياً (من كود عميل الويب نفسه):
//   • نص الرسالة يُقسَّم على الرموز @<أرقام>، وكل رمز يُستبدل ببطاقة منشن
//     (MentionMutatorComponent) ما دام رقمه يطابق أي jid في mentionedJid.
//     هذا المطابق لا يشترط قروباً ولا عضوية في المحادثة، فيعمل في الخاص أيضاً.
//   • لذلك نرسل دائماً @أرقام + قائمة mentionedJid، ونمرّر صيغتي المعرّف معاً
//     (pn@s.whatsapp.net و lid@lid) لأن العميل يطابق بأرقام (user) الـ jid.
//   • صيغة النص تتبع صيغة المحادثة حين نكتب داخل قروب:
//       - قروب مرقّم (addressingMode = pn)  → @رقم الهاتف
//       - قروب يوزرات (addressingMode = lid) → @معرّف lid
//     وفي الخاص نفضّل رقم الهاتف لأنه أوضح لدى عميل المستقبِل.
//   • بطاقة المنشن تعرض اسم الشخص (أو يوزره) من دليل جهاز المستقيم، والضغط
//     عليها يفتح ملفه. إن كان مجهولاً لديه تظهر كرقم قابل للضغط.
//  بدون جid صالح لا نكتب @إطلاقاً، لأن @ بلا منشن يظهر نصاً خاماً.
// ══════════════════════════════════════════════════════════════════════════════

const PN_DOMAIN = /@(s\.whatsapp\.net|c\.us)$/i;
const LID_DOMAIN = /@(lid|hosted\.lid)$/i;
const GROUP_DOMAIN = /@g\.us$/i;
const PURE_DIGITS = /^\d{6,}$/;

/** أرقام المعرّف من أي صيغة (jid أو jid بجهاز أو نص). */
export function jidDigits(value) {
    return String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

export function isPnJid(value) {
    return PN_DOMAIN.test(String(value || '').trim());
}

export function isLidJid(value) {
    return LID_DOMAIN.test(String(value || '').trim());
}

export function isGroupChat(chatId) {
    return GROUP_DOMAIN.test(String(chatId || '').trim());
}

/** يوحّد أي معرّف إلى jid نظيف بلا لاحقة جهاز. يرجع '' إذا لم يكن معرّفاً صالحاً. */
function normalizeJid(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const digits = jidDigits(raw);
    if (!PURE_DIGITS.test(digits)) return '';
    if (isLidJid(raw)) return `${digits}@lid`;
    if (isPnJid(raw)) return `${digits}@s.whatsapp.net`;
    return '';
}

const PN_FIELDS = ['pn', 'pnJid', 'phoneNumber', 'phone_number', 'participantPn', 'senderPn'];
const LID_FIELDS = ['lid', 'lidJid', 'participantLid', 'senderLid', 'lidId'];
// حقول تحمل صيغة واحدة غير معروفة مسبقاً: نقرأ لاحقتها.
const JID_FIELDS = ['jid', 'id', 'participant', 'mentionJid', 'queryJid', 'sender', 'author'];

/**
 * يستخرج كل معرّفات الهوية المتاحة (رقم و/أو lid) من أي كائن هوية.
 * نُبقي الاثنين معاً: أحدهما صيغة القروب والآخر بديل يصلح للتنبيهات.
 */
export function identityJids(info) {
    const pn = new Set();
    const lid = new Set();

    const add = (value, kind) => {
        if (value == null) return;
        if (typeof value !== 'string' && typeof value !== 'number') return;
        const raw = String(value).trim();
        if (!raw) return;
        const jid = normalizeJid(raw);
        if (jid) {
            (isLidJid(jid) ? lid : pn).add(jid);
            return;
        }
        // أرقام صرفة: نعتمد على اسم الحقل لمعرفة نوعها، ولا نخمّن أبداً.
        if (PURE_DIGITS.test(raw)) {
            if (kind === 'lid') lid.add(`${raw}@lid`);
            else if (kind === 'pn') pn.add(`${raw}@s.whatsapp.net`);
        }
    };

    for (const field of PN_FIELDS) add(info?.[field], 'pn');
    for (const field of LID_FIELDS) add(info?.[field], 'lid');
    for (const field of JID_FIELDS) add(info?.[field], 'any');

    const pnList = [...pn];
    const lidList = [...lid];
    return { pn: pnList, lid: lidList, all: [...new Set([...pnList, ...lidList])] };
}

/** المعرّف الذي يجب أن يحمل نص المنشن بحسب صيغة المحادثة. */
export function preferredJid(info, addressingMode = '') {
    const { pn, lid } = identityJids(info);
    const mode = String(addressingMode || '').toLowerCase();
    if (mode === 'lid') return lid[0] || pn[0] || '';
    return pn[0] || lid[0] || '';
}

/** اسم مقروء للعرض حين لا يوجد معرّف صالح أصلاً (لا يمكن بناء منشن). */
export function displayName(info) {
    const name = String(info?.name || info?.pushName || info?.notify || '').trim();
    if (name) return name;
    const username = String(info?.username || '').replace(/^@+/, '').trim();
    const { pn, lid } = identityJids(info);
    if (pn[0]) return `+${jidDigits(pn[0])}`;
    if (username) return `@${username}`;
    if (lid[0]) return `عضو ${jidDigits(lid[0]).slice(-4)}`;
    return 'عضو';
}

/**
 * نتيجة جاهزة للدمج في نص ورسالة:
 *   label    => ما يُكتب في النص (منشن @معرّف، أو اسم عند تعذّر المنشن)
 *   mentions => قائمة jids التي تُمرَّر إلى sendMessage
 *   jid      => المعرّف المختار للنص (null إذا لا منشن)
 *
 * @param {object} info هوية موحّدة أو أي كائن فيه jid/pn/lid/name
 * @param {{chatId?:string, addressingMode?:string, inGroup?:boolean, plain?:boolean}} ctx
 *        وجهة الإرسال وصيغتها؛ `inGroup` يلزم حين لا يتوفر معرّف المحادثة
 *        (إشعارات تُوجَّه إلى قروب آخر غير الحدث). `plain` يفرض نصاً بلا منشن
 *        (عناوين أزرار أو سياق لا يُرسل معه mentions).
 */
export function formatMention(info, { chatId = '', addressingMode = '', inGroup, plain = false } = {}) {
    // سياق لا يمرّر mentions معه (زر، عنوان، سجل): @ هنا يبقى نصاً خاماً.
    if (plain) return { label: displayName(info), mentions: [], jid: null };

    // صيغة المعرّف تتبع صيغة المحادثة؛ وفي الخاص نختار الرقم أولاً لأنه
    // أوضح لدى الجهاز المستقيم (lid في الخاص قد يظهر أرقاماً بلا اسم).
    const groupTarget = typeof inGroup === 'boolean' ? inGroup : isGroupChat(chatId);
    const mode = groupTarget ? addressingMode : '';

    const chosen = preferredJid(info, mode);

    // هوية بلا معرّف صالح: اسم فقط، بلا @ مكسور.
    if (!chosen) return { label: displayName(info), mentions: [], jid: null };

    const { all } = identityJids(info);
    return {
        label: `@${jidDigits(chosen)}`,
        mentions: all,
        jid: chosen,
    };
}

/** يضيف منشنات نتيجة إلى قائمة بلا تكرار. */
export function pushMentions(list, mentions) {
    for (const jid of mentions || []) {
        if (jid && !list.includes(jid)) list.push(jid);
    }
    return list;
}

export default {
    jidDigits,
    isPnJid,
    isLidJid,
    isGroupChat,
    identityJids,
    preferredJid,
    displayName,
    formatMention,
    pushMentions,
};
