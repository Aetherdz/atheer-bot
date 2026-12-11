// ══════════════════════════════════════════════════════════════════════════════
//  rate-limit.test.js — صمود الفحص أمام حدّ طلبات واتساب
//  يغطي:
//    - بقاء قائمة القروبات متاحة من آخر نجاح عند فشل groupFetchAllParticipating.
//    - توقف فحص الأجهزة مبكراً عند انقطاع الاتصال بدل مضاعفة الحظر.
//    - ألا يقول الفحص «القروب نظيف» إذا لم يكتمل بسبب ضغط الطلبات.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

const waCache = await import('../accounts/atheer/engine/waCache.js');
const { getLinkedDevicesBatch } = await import('../accounts/atheer/core/identity.js');
const { default: scanPlugin } = await import('../accounts/atheer/plugins/shield/فحص-قروب.js');

const GROUP = '120363400000000088@g.us';
const MEMBER = '213522222222@s.whatsapp.net';
const CHAT = '213500000000@s.whatsapp.net';

test('قائمة القروبات تبقى متاحة من آخر نجاح عند فشل واتساب', async () => {
    const sock = {
        groupFetchAllParticipating: async () => ({
            [GROUP]: { id: GROUP, subject: 'قروب الفحص', participants: [] },
        }),
    };

    const first = await waCache.getParticipatingGroups(sock, { force: true });
    assert.deepEqual(first.map((entry) => entry.jid), [GROUP]);
    assert.equal(first[0].name, 'قروب الفحص');

    // واتساب صار يرفض الطلبات: لا نُفقد القائمة ولا نرمي خطأ للمستخدم.
    sock.groupFetchAllParticipating = async () => { throw new Error('boom'); };
    const second = await waCache.getParticipatingGroups(sock, { force: true });
    assert.deepEqual(second.map((entry) => entry.jid), [GROUP], 'آخر قائمة ناجحة باقية');
});

test('فحص الأجهزة يتوقف مبكراً عند انقطاع الاتصال بدل الاستمرار في الحظر', async () => {
    let calls = 0;
    const jids = Array.from({ length: 6 }, (_, i) => `21350000${i}@s.whatsapp.net`);
    const sock = {
        getUSyncDevices: async () => {
            calls += 1;
            throw new Error('Connection Closed');
        },
    };

    const { map, failed, rateLimited } = await getLinkedDevicesBatch(sock, jids, {
        chunkSize: 1,
        delayMs: 0,
    });

    assert.equal(calls, 1, 'طلب واحد فقط ثم توقف');
    assert.equal(rateLimited, true, 'أُبلغ عن ضغط الطلبات');
    assert.equal(failed, jids.length, 'بقية الأعضاء محسوبون كتعذر فحص');
    assert.equal(map.size, 0);
});

test('الفحص لا يعرض «نظيف» حين يتوقف بسبب ضغط واتساب', async () => {
    const sent = [];
    const sock = {
        user: { id: '213500000000:1@s.whatsapp.net' },
        sendMessage: async (jid, content) => {
            if (!content?.delete) sent.push({ jid, ...content });
            return { key: { id: `m${sent.length}` } };
        },
        groupMetadata: async (jid) => ({
            id: jid,
            subject: 'قروب الفحص',
            participants: [{ id: MEMBER, phoneNumber: MEMBER, admin: null }],
        }),
        getUSyncDevices: async () => {
            throw new Error('Connection Closed');
        },
    };
    const msg = {
        key: { remoteJid: CHAT, participant: CHAT, fromMe: true, id: 'R1' },
        message: { conversation: `.فحص_قروب ${GROUP}` },
    };

    await scanPlugin.execute({ sock, msg, args: [GROUP] });

    const allText = sent.map((m) => String(m.text || '')).join('\n');
    assert.match(allText, /لم يكتمل الفحص/, 'رسالة صريحة بعدم اكتمال الفحص');
    assert.doesNotMatch(allText, /القروب نظيف/, 'لا ادعاء خاطئ بأن القروب نظيف');
});
