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
    getSafetyMembers,
    clearSafetyMembers,
    getSafeGroupId,
    setSafeGroupId,
    clearSafeGroupId,
    setSafeGroupMembers,
    removeSafeGroupMember,
    isSafeGroupMember,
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

test('رقم الأمان يُضاف بإرساله في «.سكيب» ويُعفي صاحبه في كل القروبات', async () => {
    const dm = '213550000777@s.whatsapp.net';
    const member = '213550000101';
    const gid = '120363000000002005@g.us';
    clearSafetyMembers();
    const sock = makeSock({ devicesByNumber: { [member]: [0, 4] } });
    const msg = { key: { remoteJid: dm, fromMe: true }, message: { conversation: `.سكيب ${member}` } };

    await skipPlugin.execute({ sock, msg, args: [member], sender: {} });
    assert.deepEqual(getSafetyMembers(), [member], 'الرقم أُضيف إلى قائمة الأمان');
    assert.equal(isSkippedMember(gid, [`${member}@s.whatsapp.net`]), true, 'معفى في أي قروب');

    // لا يطرد في فحص قسري لقروب آخر.
    setBotLinkGroupSetting(gid, 'enabled', true);
    const forced = await antiBot.scanGroupForLinkedBots(sock, gid, 'force');
    assert.equal(forced.found.some((entry) => entry.pure === member), false);
    assert.equal(sock.kicks.length, 0, 'لا طرد لرقم الأمان');

    // الإزالة تُعيده للحماية العادية.
    const removeMsg = { key: { remoteJid: dm, fromMe: true }, message: { conversation: `.سكيب ازالة ${member}` } };
    await skipPlugin.execute({ sock, msg: removeMsg, args: ['ازالة', member], sender: {} });
    assert.deepEqual(getSafetyMembers(), []);
    assert.equal(isSkippedMember(gid, [`${member}@s.whatsapp.net`]), false);
    clearSafetyMembers();
});

test('«.سكيب قروب <jid>» يعيّن قروب الأمان ويحمي أعضائه في القروبات الأخرى', async () => {
    const dm = '213550000777@s.whatsapp.net';
    const safeGroup = '120363000000002006@g.us';
    const otherGroup = '120363000000002007@g.us';
    const sock = makeSock();
    const msg = { key: { remoteJid: dm, fromMe: true }, message: { conversation: `.سكيب قروب ${safeGroup}` } };

    await skipPlugin.execute({ sock, msg, args: ['قروب', safeGroup], sender: {} });
    assert.equal(getSafeGroupId(), safeGroup, 'حُفظ قروب الأمان');
    assert.equal(isSafeGroupMember(['213550000101']), true, 'أعضاؤه صاروا معفيّين');
    assert.equal(isSkippedMember(otherGroup, ['213550000101@s.whatsapp.net']), true, 'الإعفاء يمتد لقروب آخر');

    // الخروج من قروب الأمان يُلغي الإعفاء.
    removeSafeGroupMember('213550000101');
    assert.equal(isSkippedMember(otherGroup, ['213550000101@s.whatsapp.net']), false);

    clearSafeGroupId();
    setSafeGroupMembers([]);
});

test('عضو قروب الأمان يدخل أي قروب بجهاز مرتبط دون طرد، ويُسجَّل في القائمة', async () => {
    const safeGroup = '120363000000002008@g.us';
    const otherGroup = '120363000000002009@g.us';
    const member = '213550000101@s.whatsapp.net';
    setSafeGroupId(safeGroup);
    setSafeGroupMembers([]);

    // بيانات القروب المُعاد جلبها بعد التحديث تضم العضو الجديد.
    const sock = makeSock({ devicesByNumber: { '213550000101': [0, 8] } });
    const baseMetadata = sock.groupMetadata.bind(sock);
    sock.groupMetadata = async (jid) => {
        const meta = await baseMetadata(jid);
        if (jid !== safeGroup) return meta;
        return { ...meta, participants: [...meta.participants, { id: member, admin: null }] };
    };
    setBotLinkGroupSetting(otherGroup, 'enabled', true);
    setBotLinkGroupSetting(otherGroup, 'kickOnApproval', true);

    await addHandler(sock, { id: safeGroup, action: 'add', participants: [member] });
    assert.equal(sock.kicks.length, 0, 'الداخل إلى قروب الأمان لا يُطرد');
    assert.equal(isSafeGroupMember([member]), true, 'أُضيف إلى أعضاء قروب الأمان');
    assert.equal(isSkippedMember(otherGroup, [member]), true, 'معفى في القروبات الأخرى أيضاً');

    clearSafeGroupId();
    setSafeGroupMembers([]);
});
