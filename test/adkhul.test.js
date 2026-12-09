// ══════════════════════════════════════════════════════════════════════════════
//  adkhul.test.js — أمر .ادخل (دخول البوت عبر رابط دعوة)
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

const plugin = await import('../accounts/atheer/plugins/group/ادخل.js');
const { extractInviteCode, default: pluginDefault } = plugin;

const CODE = 'AbCdEfGhIjKl';
const LINK = `https://chat.whatsapp.com/${CODE}`;

function makeMessage({ text = '', quoted = null } = {}) {
    const message = { conversation: text };
    if (quoted) {
        message.extendedTextMessage = {
            text,
            contextInfo: { quotedMessage: { conversation: quoted } },
        };
    }
    return { key: { remoteJid: '213550000001@s.whatsapp.net', id: 'ABCDEF' }, message };
}

function makeSock({ acceptResult = '120363000000009999@g.us', acceptError = null } = {}) {
    const sends = [];
    return {
        sends,
        async groupAcceptInvite(code) {
            if (acceptError) throw acceptError;
            return acceptResult;
        },
        async groupMetadata(jid) {
            return { id: jid, subject: 'قروب جديد' };
        },
        async sendMessage(jid, payload) {
            sends.push({ jid, payload });
            return { key: { id: 'MSG' } };
        },
    };
}

test('يستخرج رمز الدعوة من نص الأمر', () => {
    assert.equal(extractInviteCode(makeMessage({ text: `.ادخل ${LINK}` }), [LINK]), CODE);
});

test('يستخرج رمز الدعوة من رسالة تم الرد عليها', () => {
    const msg = makeMessage({ text: '.ادخل', quoted: `انضموا هنا: ${LINK}` });
    assert.equal(extractInviteCode(msg, []), CODE);
});

test('يقبل صيغة invite/ وhttp بدون s', () => {
    assert.equal(extractInviteCode(makeMessage({}), ['http://chat.whatsapp.com/invite/ZzYyXx1234']), 'ZzYyXx1234');
});

test('يرفض النص الذي لا يحتوي رابط دعوة صالح', () => {
    assert.equal(extractInviteCode(makeMessage({ text: '.ادخل مرحبا' }), ['مرحبا']), '');
    assert.equal(extractInviteCode(makeMessage({ text: 'https://example.com/abc' }), ['https://example.com']), '');
});

test('execute: بدون رابط يشرح الطريقة ولا يحاول الدخول', async () => {
    const sock = makeSock();
    await pluginDefault.execute({ sock, msg: makeMessage({ text: '.ادخل' }), args: [] });
    assert.equal(sock.sends.length, 1);
    assert.match(sock.sends[0].payload.text, /ردّ على رسالة الرابط/);
});

test('execute: يدخل القروب ويعرض اسمه عند نجاح الرابط', async () => {
    const sock = makeSock();
    await pluginDefault.execute({ sock, msg: makeMessage({ text: `.ادخل ${LINK}` }), args: [LINK] });
    assert.equal(sock.sends.length, 1);
    assert.match(sock.sends[0].payload.text, /تم الدخول/);
    assert.match(sock.sends[0].payload.text, /قروب جديد/);
});

test('execute: يوضح أن الرابط منتهي عند فشل واتساب', async () => {
    const sock = makeSock({ acceptError: new Error('invalid invite code') });
    await pluginDefault.execute({ sock, msg: makeMessage({ text: `.ادخل ${LINK}` }), args: [LINK] });
    assert.equal(sock.sends.length, 1);
    assert.match(sock.sends[0].payload.text, /منتهي أو غير صالح/);
});

test('execute: يوضح أن البوت عضو بالفعل عند conflict', async () => {
    const sock = makeSock({ acceptError: new Error('409 conflict') });
    await pluginDefault.execute({ sock, msg: makeMessage({ text: `.ادخل ${LINK}` }), args: [LINK] });
    assert.match(sock.sends[0].payload.text, /عضو في القروب بالفعل/);
});
