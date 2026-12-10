// ══════════════════════════════════════════════════════════════════════════════
//  menu-decor.test.js — بطاقة .اوامر بالزخرفة الموحّدة وأعداد حقيقية
//  القالب: عنوان ترحيبي + قاعدة + صفوف أيقونية، وقيمه من محرك البلوجينات.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

const engine = await import('../accounts/atheer/engine/messages.js');
const ui = await import('../accounts/atheer/core/ui.js');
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

test('.اوامر تعرض القالب الزخرفي وأعداداً حقيقية', async () => {
    const { sock, sent } = makeSock();

    await menuPlugin.execute({ sock, msg, args: [], sender: { name: 'Obi710' } });

    assert.equal(sent.length, 1, 'بطاقة واحدة');
    const text = String(sent[0].text || '');
    assert.ok(text.includes(ui.DECOR_RULE), 'القاعدة الزخرفية');
    assert.match(text, /ω𝖾ℓ𝖼𝗈ო𝖾/, 'العنوان الترحيبي');
    assert.match(text, /꒰👤꒱ ⦂ الـمـسـتــخــدم ↜ ⇡ Obi710 ⇣/, 'اسم المستخدم في صف أيقوني');
    assert.match(text, /꒰🧩꒱ ⦂ الأوامـر ↜ ⇡ \d+ ⇣/, 'عدد الأوامر');
    assert.match(text, /꒰📦꒱ ⦂ الإضافـات ↜ ⇡ \d+ ⇣/, 'عدد الإضافات');
    assert.match(text, /꒰⚡꒱ ⦂ الـنـخـبـة ↜ ⇡ \d+ ⇣/, 'عدد النخبة');
    assert.ok(text.includes(ui.decorHint('اخـتـر قـسـمـا مـن الـقـائـمـة أدنــاه')), 'سطر التلميح');
    assert.ok(Array.isArray(sent[0].interactiveButtons) && sent[0].interactiveButtons.length > 0, 'أزرار القائمة موجودة');
});

test('شكل الأزرار: زرّان أصليان MENU وDEV فقط', async () => {
    const { sock, sent } = makeSock();

    await menuPlugin.execute({ sock, msg, args: [], sender: { name: 'Obi710' } });

    const buttons = sent[0].interactiveButtons || [];
    assert.equal(buttons.length, 2, 'زرّان فقط مثل القالب');
    const menu = buttons.find((b) => b.name === 'single_select');
    assert.ok(menu, 'زر MENU قائمة أصلية');
    const menuParams = JSON.parse(menu.buttonParamsJson);
    assert.equal(String(menuParams.title), 'MENU');
    assert.ok(menuParams.sections[0].rows.some((r) => r.id === '.اعدادات'), 'الإعدادات داخل قائمة MENU');
    const dev = buttons.find((b) => b.name === 'cta_url');
    assert.ok(dev, 'زر DEV رابط أصلي');
    assert.equal(JSON.parse(dev.buttonParamsJson).display_text, 'DEV');
});

test('.اوامر حماية يبقى قسمًا مستقلًا بلا قالب الترحيب', async () => {
    const { sock, sent } = makeSock();

    await menuPlugin.execute({ sock, msg, args: ['حماية'] });

    const text = String(sent[0].text || '');
    assert.match(text, /الحماية\./);
    assert.ok(!text.includes(ui.DECOR_RULE), 'قالب الترحيب للبطاقة الرئيسية فقط');
});
