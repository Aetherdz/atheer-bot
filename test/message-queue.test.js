// ══════════════════════════════════════════════════════════════════════════════
//  message-queue.test.js — طابور الرسائل لكل مرسل + رسالة خطأ آمنة
//  يغطي:
//    - رسالة ثانية من نفس المرسل لا تُسقط أثناء أمر طويل، وتُنفَّذ بعده بالترتيب.
//    - رسالة عضو آخر في نفس القروب لا تنتظر أمر عضو آخر (لا حجب بالقروب).
//    - أخطاء التنفيذ لا تكشف مسارات/تفاصيل داخلية للمستخدم.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROTECTION_PATH = path.join(__dirname, '..', 'accounts', 'atheer', 'core', 'data', 'protection.json');
const protectionBackup = fs.readFileSync(PROTECTION_PATH, 'utf8');

const engine = await import('../accounts/atheer/engine/messages.js');
const pluginsApi = await import('../accounts/atheer/engine/plugins.js');
const protection = await import('../accounts/atheer/core/protectionConfig.js');

const GID = '120363999000000321@g.us';
const MEMBER_A = '213511111111@s.whatsapp.net';
const MEMBER_B = '213522222222@s.whatsapp.net';
const PRIVATE = '213533333333@s.whatsapp.net';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeSock() {
    const sent = [];
    const sock = {
        user: { id: '213500000000:1@s.whatsapp.net', name: 'Atheer' },
        ev: { on: () => {}, off: () => {} },
        sendMessage: async (jid, content) => {
            sent.push({ jid, ...content });
            return { key: { id: `m${sent.length}` } };
        },
        isElite: async () => false,
        groupMetadata: async (jid) => ({ id: jid, subject: 'قروب الطابور', participants: [] }),
        groupFetchAllParticipating: async () => ({}),
        groupRequestParticipantsList: async () => [],
        groupRequestParticipantsUpdate: async () => [],
        getUSyncDevices: async () => [],
        readMessages: async () => {},
        updateMediaMessage: (m) => m,
        onWhatsApp: async (num) => [{ jid: num }],
    };
    return { sock, sent };
}

function message(text, { jid, gid = GID, id = `Q${Math.random()}` } = {}) {
    return {
        key: {
            remoteJid: gid,
            participant: jid,
            participantAlt: jid,
            fromMe: false,
            id,
        },
        message: { conversation: text },
        pushName: 'tester',
        messageTimestamp: Math.floor(Date.now() / 1000),
    };
}

test.before(async () => {
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
    await engine.initializePlugins();
});

test.beforeEach(() => {
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
});

test.after(() => {
    const plugins = pluginsApi.getPlugins();
    delete plugins['تست_طابور'];
    delete plugins['تست_خطأ'];
    // إعادة protection.json كما كان حرفياً (الاختبار يغيّر مهلة الأوامر).
    fs.writeFileSync(PROTECTION_PATH, protectionBackup, 'utf8');
    protection.reloadProtectionConfig();
});

test('رسالة ثانية من نفس المرسل لا تُسقط، ورسالة عضو آخر لا تنتظر', async () => {
    const { sock, sent } = makeSock();
    const events = [];
    let releaseA;
    const gateA = new Promise((resolve) => { releaseA = resolve; });

    pluginsApi.getPlugins()['تست_طابور'] = {
        execute: async ({ msg }) => {
            const who = msg.key.participant;
            if (who === MEMBER_B) {
                events.push('B-done');
                return;
            }
            events.push(`A-start:${msg.key.id}`);
            await gateA;
            events.push(`A-end:${msg.key.id}`);
        },
    };

    try {
        // أمر طويل من العضو A.
        await engine.handleMessages(sock, { messages: [message('.تست_طابور', { jid: MEMBER_A, id: 'A1' })] });
        await sleep(150);
        assert.deepEqual(events, ['A-start:A1'], 'العضو A بدأ وينتظر');

        // عضو آخر في نفس القروب يجب ألا ينتظر.
        await engine.handleMessages(sock, { messages: [message('.تست_طابور', { jid: MEMBER_B, id: 'B1' })] });
        await sleep(200);
        assert.ok(events.includes('B-done'), 'رسالة العضو B نُفّذت رغم انشغال A');
        assert.ok(!events.includes('A-end:A1'), 'A ما زال داخل الأمر الطويل');

        // رسالة ثانية من A أثناء انشغاله: تُحفظ وتُنفَّذ بعده لا تُسقط.
        await engine.handleMessages(sock, { messages: [message('.تست_طابور', { jid: MEMBER_A, id: 'A2' })] });
        await sleep(150);
        assert.ok(!events.includes('A-start:A2'), 'رسالة A2 تنتظر انتهاء A1 بالترتيب');

        releaseA();
        await sleep(300);
        const a1End = events.indexOf('A-end:A1');
        const a2Start = events.indexOf('A-start:A2');
        assert.ok(a1End !== -1 && a2Start !== -1, 'كلتا رسالتي A نُفّذتا');
        assert.ok(a1End < a2Start, 'الترتيب محفوظ: A1 ثم A2');
        assert.equal(sent.length, 0, 'أوامر الاختبار لا ترسل رسائل');
    } finally {
        releaseA?.();
    }
});

test('خطأ التنفيذ يُسجَّل ولا يكشف مساراً داخلياً للمستخدم', async () => {
    const { sock, sent } = makeSock();
    pluginsApi.getPlugins()['تست_خطأ'] = {
        execute: async () => {
            throw new Error('ENOENT: /home/private/secret-internal.js');
        },
    };

    await engine.handleMessages(sock, { messages: [message('.تست_خطأ', { jid: PRIVATE, gid: PRIVATE, id: 'E1' })] });
    await sleep(250);

    assert.equal(sent.length, 1);
    const text = String(sent[0].text || '');
    assert.match(text, /حدث خطأ غير متوقع/);
    assert.ok(!text.includes('/home/private'), 'المسار الداخلي لا يُرسل للمستخدم');
    assert.ok(!text.includes('ENOENT'), 'تفاصيل الخطأ لا تُرسل للمستخدم');
});
