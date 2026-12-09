// ══════════════════════════════════════════════════════════════════════════════
//  join-guard-add.test.js — طرد الوافد الجديد ومن ربط جهازاً جديداً
//  يغطي المسار الحقيقي: group-participants.update (add) + مسح القروب.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'data', 'protection.json');
const originalRaw = fs.readFileSync(CONFIG_PATH, 'utf8');

const joinGuard = await import('../accounts/atheer/plugins/shield/join-guard.js');
const antiBot = await import('../accounts/atheer/plugins/shield/anti-bot-link.js');
const { setBotLinkGroupSetting, resetBotLinkRuntime } = await import('../accounts/atheer/core/botLinkProtection.js');
const { reloadProtectionConfig } = await import('../accounts/atheer/core/protectionConfig.js');

// أوقف مؤقت المسح الدوري حتى ينتهي الاختبار.
if (global.__antiBotLinkTimer) {
    clearInterval(global.__antiBotLinkTimer);
    global.__antiBotLinkTimer = null;
}

const addHandler = (global.groupEvHandlers || []).find((h) => h.__pluginTag === 'join-guard-add');
assert.equal(typeof addHandler, 'function', 'يجب أن يسجل join-guard مستمع حدث الإضافة');

test.after(() => {
    // إعادة ملف الحماية كما كان حرفياً ثم تحميله من جديد في الذاكرة.
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
    reloadProtectionConfig();
});

test.beforeEach(() => {
    resetBotLinkRuntime();
    if (typeof joinGuard.clearDeviceCheckCache === 'function') joinGuard.clearDeviceCheckCache();
});

const BOT_ID = '213550000999:5@s.whatsapp.net';

function makeSock({ devicesByNumber = {}, meta = null, jidMeta = {} } = {}) {
    const kicks = [];
    const sends = [];
    const sock = {
        user: { id: BOT_ID },
        kicks,
        sends,
        async getUSyncDevices(jids) {
            const out = [];
            for (const jid of jids || []) {
                const digits = String(jid).split(':')[0].split('@')[0];
                const devs = devicesByNumber[digits] || [0];
                for (const device of devs) out.push({ user: digits, device });
            }
            return out;
        },
        async groupMetadata(jid) {
            if (jidMeta[jid]) return jidMeta[jid];
            return meta || { id: jid, subject: 'قروب الاختبار', participants: [] };
        },
        async groupParticipantsUpdate(jid, participants, action) {
            kicks.push({ jid, participants, action });
            return participants.map((participant) => ({ status: '200', jid: participant }));
        },
        async sendMessage(jid, payload) {
            sends.push({ jid, payload });
            return { key: { id: 'MSG' } };
        },
    };
    return sock;
}

function addEvent(gid, participants) {
    return { id: gid, action: 'add', participants, author: '213550000777@s.whatsapp.net' };
}

test('وافد جديد بجهاز مرتبط يُطرد عند الموافقة (kickOnApproval)', async () => {
    const gid = '120363000000001001@g.us';
    const newMember = '213550000101@s.whatsapp.net';
    setBotLinkGroupSetting(gid, 'enabled', true);
    setBotLinkGroupSetting(gid, 'kickOnApproval', true);

    const sock = makeSock({
        devicesByNumber: { '213550000101': [0, 12] },
        meta: {
            id: gid,
            subject: 'قروب الاختبار',
            participants: [
                { id: BOT_ID, admin: 'superadmin' },
                { id: null },
            ].filter((p) => p.id),
        },
    });

    await addHandler(sock, addEvent(gid, [newMember]));

    assert.equal(sock.kicks.length, 1, 'يجب أن يُنفَّذ طرد واحد');
    assert.equal(sock.kicks[0].action, 'remove');
    assert.deepEqual(sock.kicks[0].participants, [newMember]);
});

test('وافد جديد بهاتف رئيسي فقط لا يُطرد', async () => {
    const gid = '120363000000001002@g.us';
    const newMember = '213550000102@s.whatsapp.net';
    setBotLinkGroupSetting(gid, 'enabled', true);
    setBotLinkGroupSetting(gid, 'kickOnApproval', true);

    const sock = makeSock({
        devicesByNumber: { '213550000102': [0] },
        meta: { id: gid, subject: 'قروب', participants: [{ id: BOT_ID, admin: 'admin' }] },
    });

    await addHandler(sock, addEvent(gid, [newMember]));
    assert.equal(sock.kicks.length, 0);
});

test('kickOnApproval متوقف: يدخل الوافد ولو بجهاز مرتبط، وتُسجَّل أجهزته كخط أساس', async () => {
    const gid = '120363000000001003@g.us';
    const newMember = '213550000103@s.whatsapp.net';
    setBotLinkGroupSetting(gid, 'enabled', true);
    setBotLinkGroupSetting(gid, 'kickOnApproval', false);

    const sock = makeSock({
        devicesByNumber: { '213550000103': [0, 6] },
        meta: { id: gid, subject: 'قروب', participants: [{ id: BOT_ID, admin: 'admin' }] },
    });

    await addHandler(sock, addEvent(gid, [newMember]));
    assert.equal(sock.kicks.length, 0);

    const { getDeviceBaseline } = await import('../accounts/atheer/core/botLinkProtection.js');
    assert.deepEqual(getDeviceBaseline(gid, '213550000103'), [6]);
});

test('عضو قديم بجهاز مرتبط لا يُطرد عند الفحص (لا طرد رجعي)', async () => {
    const gid = '120363000000001004@g.us';
    const member = '213550000104';
    setBotLinkGroupSetting(gid, 'enabled', true);
    setBotLinkGroupSetting(gid, 'kickOnNewDevice', true);

    const sock = makeSock({
        devicesByNumber: { [member]: [0, 3] },
        meta: {
            id: gid,
            subject: 'قروب',
            participants: [{ id: `${member}@s.whatsapp.net`, admin: null }],
        },
    });

    const report = await antiBot.scanGroupForLinkedBots(sock, gid, 'report');
    assert.equal(report.scanned, 1);
    assert.equal(report.found.length, 1, 'يُعرض كصاحب جهاز مرتبط في الفحص');
    assert.equal(report.fresh.length, 0, 'لكن ليس جهازاً جديداً');
    assert.equal(report.kicked.length, 0);
    assert.equal(sock.kicks.length, 0, 'الفحص العادي لا يطرد');
});

test('من يربط جهازاً جديداً بعد خط الأساس يُطرد في المسح التلقائي', async () => {
    const gid = '120363000000001005@g.us';
    const member = '213550000105';
    setBotLinkGroupSetting(gid, 'enabled', true);
    setBotLinkGroupSetting(gid, 'kickOnNewDevice', true);

    const devicesByNumber = { [member]: [0, 2] };
    const sock = makeSock({
        devicesByNumber,
        meta: {
            id: gid,
            subject: 'قروب',
            participants: [{ id: `${member}@s.whatsapp.net`, admin: null }],
        },
    });

    // أول مسح: خط أساس.
    const baseline = await antiBot.scanGroupForLinkedBots(sock, gid, 'auto');
    assert.equal(baseline.fresh.length, 0);
    assert.equal(sock.kicks.length, 0);

    // الجهاز الجديد يظهر بعد انتهاء كاش الفحص (20 ثانية في الإنتاج).
    devicesByNumber[member] = [0, 2, 8];
    joinGuard.clearDeviceCheckCache();

    const afterLink = await antiBot.scanGroupForLinkedBots(sock, gid, 'auto');
    assert.equal(afterLink.fresh.length, 1);
    assert.deepEqual(afterLink.fresh[0].linkedDevices, [8]);
    assert.equal(afterLink.kicked.length, 1);
    assert.equal(sock.kicks.length, 1);
    assert.deepEqual(sock.kicks[0].participants, [`${member}@s.whatsapp.net`]);

    // لا تكرار للطرد نفسه في المسح التالي.
    const again = await antiBot.scanGroupForLinkedBots(sock, gid, 'auto');
    assert.equal(again.fresh.length, 0);
    assert.equal(sock.kicks.length, 1);
});

test('مشرف القروب يُستثنى من مسح الأجهزة دائماً', async () => {
    const gid = '120363000000001006@g.us';
    const admin = '213550000106';
    setBotLinkGroupSetting(gid, 'enabled', true);
    setBotLinkGroupSetting(gid, 'kickOnNewDevice', true);

    const sock = makeSock({
        devicesByNumber: { [admin]: [0, 9] },
        meta: {
            id: gid,
            subject: 'قروب',
            participants: [{ id: `${admin}@s.whatsapp.net`, admin: 'admin' }],
        },
    });

    const result = await antiBot.scanGroupForLinkedBots(sock, gid, 'force');
    assert.equal(result.scanned, 0);
    assert.equal(sock.kicks.length, 0);
});
