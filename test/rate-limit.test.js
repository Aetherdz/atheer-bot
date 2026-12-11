// ══════════════════════════════════════════════════════════════════════════════
//  rate-limit.test.js — صمود الفحص أمام حدّ طلبات واتساب
//  يغطي:
//    - بقاء قائمة القروبات متاحة من آخر نجاح عند فشل groupFetchAllParticipating.
//    - توقف فحص الأجهزة مبكراً عند انقطاع الاتصال بدل مضاعفة الحظر.
//    - ألا يقول الفحص «القروب نظيف» إذا لم يكتمل بسبب ضغط الطلبات.
//    - سقف الطلبات لكل نافذة زمنية (يمنع أي دفعة تتجاوز السرعة الآمنة).
//    - مسح القروبات الكبيرة على شرائح متناوبة بدل دفعة واحدة لكل الأعضاء.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

const waCache = await import('../accounts/atheer/engine/waCache.js');
const { getLinkedDevicesBatch } = await import('../accounts/atheer/core/identity.js');
const { default: scanPlugin } = await import('../accounts/atheer/plugins/shield/فحص-قروب.js');
const { scanGroupForLinkedBots } = await import('../accounts/atheer/plugins/shield/anti-bot-link.js');
const guard = await import('../accounts/atheer/plugins/shield/join-guard.js');
const botLink = await import('../accounts/atheer/core/botLinkProtection.js');

if (global.__antiBotLinkTimer) {
    clearInterval(global.__antiBotLinkTimer);
    global.__antiBotLinkTimer = null;
}

const GROUP = '120363400000000088@g.us';
const MEMBER = '213522222222@s.whatsapp.net';
const CHAT = '213500000000@s.whatsapp.net';
const BOT_ID = '213500000000:1@s.whatsapp.net';
const BIG_GROUP = '120363400000000077@g.us';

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

test('سقف الطلبات: الزائد عن النافذة ينتظر دوره بدل الإرسال مع البقية', async () => {
    const stamps = [];
    const fire = () => waCache.pacedCall('budget-probe', async () => {
        stamps.push(Date.now());
        return true;
    }, { limit: 2, windowMs: 400, minGapMs: 0 });

    await Promise.all([fire(), fire(), fire()]);

    assert.equal(stamps.length, 3);
    assert.ok(
        stamps[2] - stamps[0] >= 350,
        `الطلب الثالث انتظر النافذة (${stamps[2] - stamps[0]}ms)`
    );
});

test('قروب كبير: المسح الدوري يفحص شرائح متناوبة بدل كل الأعضاء دفعة واحدة', async () => {
    botLink.resetBotLinkRuntime();
    guard.clearDeviceCheckCache();

    const members = Array.from({ length: 5 }, (_, i) => ({
        id: `21351000000${i}@s.whatsapp.net`,
        admin: null,
    }));
    let usyncCalls = 0;
    const sock = {
        user: { id: BOT_ID },
        groupMetadata: async (jid) => ({ id: jid, subject: 'قروب كبير', participants: members }),
        getUSyncDevices: async (chunk) => {
            usyncCalls += 1;
            return chunk.map((jid) => `${String(jid).split('@')[0]}:0@s.whatsapp.net`);
        },
    };

    const first = await scanGroupForLinkedBots(sock, BIG_GROUP, 'report', { limit: 2 });
    assert.equal(first.scanned, 2, 'الشريحة الأولى عضوان فقط');
    assert.equal(first.checked.length, 2);
    assert.equal(usyncCalls, 1, 'طلب USync واحد للشريحة');

    const second = await scanGroupForLinkedBots(sock, BIG_GROUP, 'report', { limit: 2 });
    assert.equal(second.scanned, 2);
    assert.ok(
        !second.checked.some((pure) => first.checked.includes(pure)),
        'الشريحة الثانية لا تكرر أعضاء الأولى'
    );
    botLink.resetBotLinkRuntime();
});

test('المسح الدوري يعيد استخدام نتيجة الفحص داخل المدة بدل تكرار الطلب', async () => {
    guard.clearDeviceCheckCache();
    let calls = 0;
    const sock = {
        getUSyncDevices: async (chunk) => {
            calls += 1;
            return chunk.map((jid) => `${String(jid).split('@')[0]}:0@s.whatsapp.net`);
        },
    };
    const ids = ['213511111111@s.whatsapp.net', '213522222222@s.whatsapp.net'];

    await guard.checkUsersLinkedDevices(sock, ids, { maxAgeMs: 60_000 });
    await guard.checkUsersLinkedDevices(sock, ids, { maxAgeMs: 60_000 });

    assert.equal(calls, 1, 'طلب واحد فقط خلال مدة الصلاحية');
});
