// ══════════════════════════════════════════════════════════════════════════════
//  device-notice.test.js — إشعار طرد «ربط جهازاً جديداً» يعرض العدد لا معرّف الجهاز
//  الرقم بين قوسين سابقاً كان معرّف جهاز واتساب (مثل 16) لا عدد الأجهزة،
//  فكان يُربك المستخدم. الآن: الحالة بلا معرّفات، وصف «الأجهزة» يحمل العدد الصحيح.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

const { notifyDeviceKicks } = await import('../accounts/atheer/core/kickNotice.js');

const GROUP = '120363400000000078@g.us';
const MEMBER = '213111111111@s.whatsapp.net';

function makeSock() {
    const sent = [];
    const sock = {
        user: { id: '213500000000:1@s.whatsapp.net' },
        sendMessage: async (jid, content) => {
            sent.push({ jid, ...content });
            return { key: { id: `m${sent.length}` } };
        },
        groupMetadata: async (jid) => ({ id: jid, subject: 'قروب الاختبار', participants: [] }),
        groupInviteCode: async () => 'TESTCODE',
    };
    return { sock, sent };
}

test('إشعار ربط جهاز جديد يعرض عدد الأجهزة لا معرّف الجهاز', async () => {
    const { sock, sent } = makeSock();

    await notifyDeviceKicks(sock, GROUP, [{
        pure: '213111111111',
        jid: MEMBER,
        devices: [2, 16],
        reason: 'ربط جهازاً جديداً',
    }], { title: 'رقيب الأجهزة.' });

    const text = sent.map((m) => String(m.text || '')).join('\n');
    assert.match(text, /ربط جهازاً جديداً/);
    assert.match(text, /جهازان/, 'عدد الأجهزة المرتبطة = جهازان');
    assert.ok(!text.includes('(16)'), 'لا يُعرض معرّف الجهاز بين قوسين');
    assert.ok(!text.includes('2,16'), 'لا تُعرض قائمة معرّفات الأجهزة');
});
