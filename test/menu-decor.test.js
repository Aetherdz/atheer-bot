// ══════════════════════════════════════════════════════════════════════════════
//  menu-decor.test.js — بطاقة .اوامر تعرض فهرساً زخرفياً بأعداد حقيقية
//  الزخرفة لا تُضيف طبقات: سطر واحد بين قاعدتين، وقيمه من محرك البلوجينات.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

const engine = await import('../accounts/atheer/engine/messages.js');
const { default: menuPlugin } = await import('../accounts/atheer/plugins/system/اوامر.js');

const CHAT = '213500000000@s.whatsapp.net';

function makeSock() {
    const sent = [];
    const sock = {
        user: { id: '213500000000:1@s.whatsapp.net' },
        sendMessage: async (jid, content) => {
            sent.push({ jid, ...content });
            return { key: { id: `m${sent.length}` } };
        },
    };
    return { sock, sent };
}

const msg = { key: { remoteJid: CHAT, participant: CHAT, fromMe: true, id: 'M1' }, message: { conversation: '.اوامر' } };

test.before(async () => {
    await engine.initializePlugins();
});

test('.اوامر تعرض فهرساً زخرفياً بأعداد حقيقية', async () => {
    const { sock, sent } = makeSock();

    await menuPlugin.execute({ sock, msg, args: [] });

    assert.equal(sent.length, 1, 'بطاقة واحدة');
    const text = String(sent[0].text || '');
    assert.match(text, /⌬ ───〔 ✦ 〕─── ⌬/, 'قاعدة زخرفية للفهرس');
    assert.match(text, /الأوامـر ⟵ 〔 \d+ 〕/, 'عدد الأوامر معروض');
    assert.match(text, /الـنـخـبـة ⟵ 〔 \d+ 〕/, 'عدد أوامر النخبة معروض');
    assert.match(text, /الأقـسـام/, 'سطر الأقسام باقٍ كما هو');
    assert.ok(Array.isArray(sent[0].interactiveButtons) && sent[0].interactiveButtons.length > 0, 'أزرار القائمة موجودة');
});

test('.اوامر حماية يبقى قسمًا مستقلًا بلا فهرس', async () => {
    const { sock, sent } = makeSock();

    await menuPlugin.execute({ sock, msg, args: ['حماية'] });

    const text = String(sent[0].text || '');
    assert.match(text, /الحماية\./);
    assert.ok(!text.includes('⌬ ───〔 ✦ 〕─── ⌬'), 'الفهرس للبطاقة الرئيسية فقط');
});
