// ══════════════════════════════════════════════════════════════════════════════
//  skip.test.js — أمر «.سكيب» واستثناء الأعضاء من طرد ربط الأجهزة
//  يغطي: تخزين/حذف الاستثناء وحفظه، عدم الطرد في الفحص القسري وعند الدخول،
//  واستعادة الحماية بعد الإزالة، واختيار الأرقام بالترتيب من قائمة العرض.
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

const botLink = await import('../accounts/atheer/core/botLinkProtection.js');
const protection = await import('../accounts/atheer/core/protectionConfig.js');
const guard = await import('../accounts/atheer/plugins/shield/join-guard.js');
const antiBot = await import('../accounts/atheer/plugins/shield/anti-bot-link.js');
const skipPlugin = (await import('../accounts/atheer/plugins/shield/skip.js')).default;

// أوقف مؤقت المسح الدوري حتى لا يتدخل في الاختبارات.
if (global.__antiBotLinkTimer) {
    clearInterval(global.__antiBotLinkTimer);
    global.__antiBotLinkTimer = null;
}

const addHandler = (global.groupEvHandlers || []).find((h) => h.__pluginTag === 'join-guard-add');
assert.equal(typeof addHandler, 'function', 'يجب أن يسجل join-guard مستمع حدث الإضافة');

const {
    getSkippedMembers,
    addSkippedMembers,
    removeSkippedMembers,
    clearSkippedMembers,
    isSkippedMember,
    setBotLinkGroupSetting,
    setDeviceBaseline,
    resetBotLinkRuntime,
} = botLink;

test.after(() => {
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
    protection.reloadProtectionConfig();
});

test.beforeEach(() => {
    resetBotLinkRuntime();
    guard.clearDeviceCheckCache();
});

const BOT_ID = '213550000999:5@s.whatsapp.net';

function makeSock({ devicesByNumber = {} } = {}) {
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
                for (const device of devicesByNumber[digits] || [0]) {
                    out.push({ user: digits, device });
                }
            }
            return out;
        },
        async groupMetadata(jid) {
            return {
                id: jid,
                subject: 'قروب سكيب',
                participants: [
                    { id: '213550000101@s.whatsapp.net', admin: null },
                    { id: '213550000102@s.whatsapp.net', admin: null },
                    { id: '213550000777@s.whatsapp.net', admin: 'admin' },
                    { id: BOT_ID, admin: 'superadmin' },
                ],
            };
        },
        async groupParticipantsUpdate(jid, participants, action) {
            kicks.push({ jid, participants: [...participants], action });
            return participants.map((participant) => ({ status: '200', jid: participant }));
        },
        async sendMessage(jid, payload) {
            sends.push({ jid, payload });
            return { key: { id: 'MSG' } };
        },
    };
    return sock;
}

test('حفظ قائمة سكيب: إضافة، كشف بالصيغ، إزالة، ثم مسح', () => {
    const gid = '120363000000002001@g.us';

    addSkippedMembers(gid, ['213550000201@s.whatsapp.net']);
    addSkippedMembers(gid, ['213550000201:9@s.whatsapp.net', '213550000202@lid']);
    assert.deepEqual(getSkippedMembers(gid), ['213550000201', '213550000202']);

    assert.equal(isSkippedMember(gid, ['213550000201:3@s.whatsapp.net']), true);
    assert.equal(isSkippedMember(gid, ['213550000202@lid']), true);
    assert.equal(isSkippedMember(gid, ['213550000203']), false);

    const saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    assert.deepEqual(saved.antiBotLink.skip[gid], ['213550000201', '213550000202']);

    removeSkippedMembers(gid, ['213550000201']);
    assert.deepEqual(getSkippedMembers(gid), ['213550000202']);
    assert.equal(isSkippedMember(gid, ['213550000201']), false);

    clearSkippedMembers(gid);
    assert.deepEqual(getSkippedMembers(gid), []);
});

test('الفحص القسري لا يطرد المستثنى، وبعد الإزالة يعود للطرد', async () => {
    const gid = '120363000000002002@g.us';
    const member = '213550000101@s.whatsapp.net';
    setBotLinkGroupSetting(gid, 'enabled', true);

    addSkippedMembers(gid, [member]);
    const sock = makeSock({ devicesByNumber: { '213550000101': [0, 4] } });

    const exempt = await antiBot.scanGroupForLinkedBots(sock, gid, 'force');
    assert.equal(exempt.found.length, 0, 'المستثنى لا يظهر ضمن رابطي الأجهزة');
    assert.equal(sock.kicks.length, 0, 'لا طرد للمستثنى');

    removeSkippedMembers(gid, [member]);
    guard.clearDeviceCheckCache();
    const restored = await antiBot.scanGroupForLinkedBots(sock, gid, 'force');
    assert.equal(restored.found.length, 1);
    assert.equal(sock.kicks.length, 1);
    assert.equal(sock.kicks[0].action, 'remove');
    assert.deepEqual(sock.kicks[0].participants, [member]);
});

test('الدخول المباشر لا يطرد المستثنى حتى لو دخل بجهاز مرتبط', async () => {
    const gid = '120363000000002003@g.us';
    const member = '213550000101@s.whatsapp.net';
    setBotLinkGroupSetting(gid, 'enabled', true);
    setBotLinkGroupSetting(gid, 'kickOnApproval', true);
    addSkippedMembers(gid, [member]);

    const sock = makeSock({ devicesByNumber: { '213550000101': [0, 8] } });
    await addHandler(sock, { id: gid, action: 'add', participants: [member] });
    assert.equal(sock.kicks.length, 0, 'المستثنى يدخل بلا طرد');

    removeSkippedMembers(gid, [member]);
    guard.clearDeviceCheckCache();
    setDeviceBaseline(gid, '213550000101', []);
    const sock2 = makeSock({ devicesByNumber: { '213550000101': [0, 8] } });
    await addHandler(sock2, { id: gid, action: 'add', participants: [member] });
    assert.equal(sock2.kicks.length, 1, 'بعد الإزالة يُطرد كالمعتاد');
});

test('«.سكيب» يعرض رابطي الأجهزة مرقّمين ثم «.سكيب 1» يستثني الأول', async () => {
    const gid = '120363000000002004@g.us';
    setBotLinkGroupSetting(gid, 'enabled', true);
    const sock = makeSock({ devicesByNumber: { '213550000101': [0, 2] } });
    const msg = { key: { remoteJid: gid, fromMe: false }, message: { conversation: '.سكيب' } };
    const sender = { pn: '213550000777@s.whatsapp.net' };

    await skipPlugin.execute({ sock, msg, args: ['اعضاء'], sender });
    const listed = sock.sends.at(-1)?.payload?.text || '';
    assert.match(listed, /رابطو الأجهزة\/البوتات \(1\)/);
    assert.match(listed, /1\./);

    await skipPlugin.execute({ sock, msg, args: ['1'], sender });
    assert.deepEqual(getSkippedMembers(gid), ['213550000101']);
    assert.match(sock.sends.at(-1)?.payload?.text || '', /تم الاستثناء من الطرد/);

    // إعادة العرض لا تُظهر المستثنى.
    guard.clearDeviceCheckCache();
    await skipPlugin.execute({ sock, msg, args: ['اعضاء'], sender });
    assert.match(sock.sends.at(-1)?.payload?.text || '', /نظيف|لا يوجد من ربط/);
});
