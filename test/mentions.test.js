// ══════════════════════════════════════════════════════════════════════════════
//  mentions.test.js — قواعد المنشن الصحيح لكل سياق (v2.4.39)
//  • قروب يوزرات (addressingMode = lid): النص @lid + [pn, lid] في mentions.
//  • قروب مرقّم (addressingMode = pn): النص @pn + [pn, lid].
//  • الخاص: منشن حقيقي @رقم الهاتف + [pn, lid]، لأن العميل يطابق الرقم
//    مع mentionedJid بلا شرط قروب.
//  • هوية بلا معرّف صالح: اسم بديل بلا منشن مكسور.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

const {
    formatMention,
    preferredJid,
    identityJids,
    displayName,
    isPnJid,
    isLidJid,
    isGroupChat,
    pushMentions,
} = await import('../accounts/atheer/core/mentions.js');
const { buildMentionNote } = await import('../accounts/atheer/core/ui.js');

const PN = '213555000111@s.whatsapp.net';
const LID = '99887766554433@lid';
const GROUP = '120363000000000001@g.us';
const WHO = { pn: PN, lid: LID, name: 'أحمد' };

test('قروب يوزرات: النص بالـ lid والمنشن يحمل الصيغتين', () => {
    const m = formatMention(WHO, { chatId: GROUP, addressingMode: 'lid' });
    assert.equal(m.label, '@99887766554433');
    assert.equal(m.jid, LID);
    assert.deepEqual(m.mentions.sort(), [PN, LID].sort());
});

test('قروب مرقّم: النص بالرقم والمنشن يحمل الصيغتين', () => {
    const m = formatMention(WHO, { chatId: GROUP, addressingMode: 'pn' });
    assert.equal(m.label, `@${PN.split('@')[0]}`);
    assert.equal(m.jid, PN);
    assert.ok(m.mentions.includes(PN));
    assert.ok(m.mentions.includes(LID));
});

test('قروب يوزرات بلا رقم معروف: منشن lid يعمل بدل السقوط لاسم', () => {
    const m = formatMention({ lid: LID, name: 'أحمد' }, { chatId: GROUP, addressingMode: 'lid' });
    assert.equal(m.label, '@99887766554433');
    assert.deepEqual(m.mentions, [LID]);
});

test('الخاص: منشن حقيقي برقم الهاتف مع الصيغتين', () => {
    const m = formatMention(WHO, { chatId: '213555000111@s.whatsapp.net' });
    assert.equal(m.label, `@${PN.split('@')[0]}`);
    assert.equal(m.jid, PN);
    assert.deepEqual(m.mentions.sort(), [PN, LID].sort());
});

test('الخاص بلا اسم: منشن @رقم بدل رقم مكتوب', () => {
    const m = formatMention({ pn: PN }, { chatId: '213555000111@s.whatsapp.net' });
    assert.equal(m.label, `@${PN.split('@')[0]}`);
    assert.equal(m.jid, PN);
    assert.deepEqual(m.mentions, [PN]);
});

test('الخاص بهوية lid فقط: منشن @lid يعمل بلا رقم', () => {
    const m = formatMention({ lid: LID }, { chatId: '213555000111@s.whatsapp.net' });
    assert.equal(m.label, '@99887766554433');
    assert.equal(m.jid, LID);
    assert.deepEqual(m.mentions, [LID]);
});

test('plain: نص بلا منشن لسياق لا يمرّر mentions', () => {
    const m = formatMention(WHO, { chatId: GROUP, plain: true });
    assert.equal(m.label, 'أحمد');
    assert.equal(m.jid, null);
    assert.deepEqual(m.mentions, []);
});

test('الهوية بلا اسم ولا رقم: اسم بديل «عضو» بلا @', () => {
    const m = formatMention({}, { chatId: '213555000111@s.whatsapp.net' });
    assert.equal(m.label, 'عضو');
    assert.deepEqual(m.mentions, []);
});

test('inGroup يغني عن معرّف القروب عند بناء إشعار لقروب آخر', () => {
    const m = formatMention(WHO, { inGroup: true, addressingMode: 'pn' });
    assert.equal(m.jid, PN);
    assert.ok(m.mentions.length >= 1);
});

test('هوية بلا معرّف داخل قروب: اسم فقط بلا منشن مكسور', () => {
    const m = formatMention({ name: 'زائر' }, { chatId: GROUP, addressingMode: 'lid' });
    assert.equal(m.label, 'زائر');
    assert.equal(m.jid, null);
    assert.deepEqual(m.mentions, []);
});

test('أدوات مساعدة: تمييز الصيغ والأرقام والدمج بلا تكرار', () => {
    assert.equal(isPnJid(PN), true);
    assert.equal(isLidJid(LID), true);
    assert.equal(isGroupChat(GROUP), true);
    assert.equal(isGroupChat('213555000111@s.whatsapp.net'), false);

    const ids = identityJids({ jid: LID, phoneNumber: '213555000111', id: '213555000111:3@lid' });
    assert.deepEqual(ids.pn, [PN]);
    assert.deepEqual(ids.lid.sort(), ['213555000111@lid', LID].sort());

    const list = [];
    pushMentions(list, [PN, LID, PN]);
    assert.deepEqual(list.sort(), [PN, LID].sort());

    assert.equal(preferredJid(WHO, 'lid'), LID);
    assert.equal(preferredJid(WHO, 'pn'), PN);
    assert.equal(displayName({ lid: LID }), `عضو ${LID.split('@')[0].slice(-4)}`);
});

test('رسالة المنشن القصيرة: سطر واحد لكل شخص ولا تكرار بين pn و lid', () => {
    const note = buildMentionNote([
        WHO,
        { lid: LID }, // الشخص نفسه بصيغة ثانية: لا يُكرَّر
        { pn: '213444444444@s.whatsapp.net' },
    ], { chatId: '213555000999@s.whatsapp.net' });

    const lines = String(note.text).split('\n').filter((line) => line.startsWith('@'));
    assert.equal(lines.length, 2, 'سطران فقط لشخصين');
    assert.ok(lines[0].includes(PN.split('@')[0]), 'الخاص يفضّل رقم الهاتف');
    assert.ok(note.mentions.includes(PN) && note.mentions.includes(LID), 'الصيغتان في mentionedJid');
});

test('رسالة المنشن داخل قروب lid تستخدم @lid لا الرقم', () => {
    const note = buildMentionNote([WHO], { chatId: GROUP, addressingMode: 'lid' });
    assert.ok(String(note.text).includes(`@${LID.split('@')[0]}`));
    assert.ok(!String(note.text).includes(`@${PN.split('@')[0]}`));
});
