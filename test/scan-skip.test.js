// ══════════════════════════════════════════════════════════════════════════════
//  scan-skip.test.js — «.تخطي»: استثناء قروب كامل من فحص الأجهزة
//  يتحقق أن:
//    - الأمر يضيف التخطي ويزيله ويحفظه في protection.json.
//    - .كشف / .فحص_قروب يرفضان فحص قروب متخطى بلا أي طلب USync.
//    - الفحص اليدوي (scanGroupForLinkedBots) لا يفحص قروباً متخطى.
//    - الدخول المباشر بجهاز مرتبط لا يُطرد في قروب متخطى، ويعود الطرد فوراً
//      بعد إلغاء التخطي.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PROTECTION_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'data', 'protection.json');
const originalRaw = fs.readFileSync(PROTECTION_PATH, 'utf8');

const skipPlugin = await import('../accounts/atheer/plugins/shield/تخطي.js');
const scanPlugin = await import('../accounts/atheer/plugins/shield/فحص-قروب.js');
const antiBot = await import('../accounts/atheer/plugins/shield/anti-bot-link.js');
const protection = await import('../accounts/atheer/core/protectionConfig.js');
const botLink = await import('../accounts/atheer/core/botLinkProtection.js');
const guard = await import('../accounts/atheer/plugins/shield/join-guard.js');

if (global.__antiBotLinkTimer) {
    clearInterval(global.__antiBotLinkTimer);
    global.__antiBotLinkTimer = null;
}

const GID = '120363500000000011@g.us';
const MEMBER = '213577770011';
const MEMBER_JID = `${MEMBER}@s.whatsapp.net`;
const BOT_ID = '213500000000:1@s.whatsapp.net';
const OWNER_CHAT = '213500000000@s.whatsapp.net';

const ownerMsg = (text) => ({
    key: { remoteJid: OWNER_CHAT, participant: OWNER_CHAT, fromMe: true, id: `SK${text}` },
    message: { conversation: text },
});

test.beforeEach(() => {
    botLink.resetBotLinkRuntime();
    guard.clearDeviceCheckCache();
    protection.updateProtectionConfig((cfg) => {
        cfg.scanSkip = { groups: {} };
        cfg.antiBotLink ||= {};
        cfg.antiBotLink.groups ||= {};
        cfg.antiBotLink.groups[GID] = { enabled: true, kickOnApproval: true, kickOnNewDevice: true };
    });
});

test.after(() => {
    botLink.resetBotLinkRuntime();
    fs.writeFileSync(PROTECTION_PATH, originalRaw, 'utf8');
    protection.reloadProtectionConfig();
});

function makeSock() {
    const kicks = [];
    let usyncCalls = 0;
    const sock = {
        user: { id: BOT_ID, name: 'Atheer' },
        sendMessage: async () => ({}),
        groupMetadata: async (jid) => ({
            id: jid,
            subject: 'قروب متخطى',
            participants: [
                { id: MEMBER_JID, phoneNumber: MEMBER_JID, admin: null },
                { id: BOT_ID, admin: 'superadmin' },
            ],
        }),
        getUSyncDevices: async (jids) => {
            usyncCalls += 1;
            return jids.flatMap((jid) => {
                const user = String(jid).split('@')[0].split(':')[0];
                return [{ jid: `${user}:0@s.whatsapp.net`, device: 0 }, { jid: `${user}:4@s.whatsapp.net`, device: 4 }];
            });
        },
        groupParticipantsUpdate: async (jid, participants, action) => {
            kicks.push({ jid, participants: [...participants], action });
            return [];
        },
    };
    return { sock, kicks, usyncCalls: () => usyncCalls };
}

test('«.تخطي» يضيف القروب ويحفظه، و«.تخطي حذف» يعيده', async () => {
    const { sock } = makeSock();

    await skipPlugin.default.execute({ sock, msg: ownerMsg(`.تخطي ${GID}`), args: [GID] });
    assert.equal(protection.isGroupScanSkipped(GID), true, 'القروب متخطى بعد الأمر');
    assert.deepEqual(protection.getSkippedScanGroups().map((g) => g.jid), [GID]);
    assert.equal(protection.getSkippedScanGroups()[0].name, 'قروب متخطى', 'الاسم محفوظ للعرض');

    await skipPlugin.default.execute({ sock, msg: ownerMsg('.تخطي حذف'), args: ['حذف', GID] });
    assert.equal(protection.isGroupScanSkipped(GID), false, 'أُلغي التخطي');
});

test('القروب المتخطى: .كشف يرفض الفحص بلا أي طلب USync', async () => {
    protection.setGroupScanSkipped(GID, true, 'قروب متخطى');
    const { sock, usyncCalls } = makeSock();
    const sent = [];
    sock.sendMessage = async (jid, content) => {
        sent.push({ jid, ...content });
        return { key: { id: 'm1' } };
    };

    await scanPlugin.default.execute({ sock, msg: ownerMsg(`.كشف ${GID}`), args: [GID] });

    const allText = sent.map((m) => String(m.text || '')).join('\n');
    assert.match(allText, /متخطى/, 'رسالة واضحة بأن القروب متخطى');
    assert.equal(usyncCalls(), 0, 'لا يُرسل أي طلب فحص');
});

test('الفحص اليدوي لا يمسّ قروباً متخطى', async () => {
    protection.setGroupScanSkipped(GID, true, 'قروب متخطى');
    const { sock, usyncCalls } = makeSock();

    const res = await antiBot.scanGroupForLinkedBots(sock, GID, 'force');

    assert.equal(res.skipped, true);
    assert.equal(res.scanned, 0);
    assert.equal(usyncCalls(), 0, 'لا استعلام أجهزة لقروب متخطى');
});

test('الدخول المباشر: لا طرد في قروب متخطى، ويعود الطرد بعد إلغاء التخطي', async () => {
    const handler = global.groupEvHandlers.find((h) => h.__pluginTag === 'join-guard-add');
    assert.ok(handler, 'معالج الدخول مسجّل');

    const event = { id: GID, action: 'add', participants: [MEMBER_JID] };

    protection.setGroupScanSkipped(GID, true, 'قروب متخطى');
    let { sock, kicks, usyncCalls } = makeSock();
    await handler(sock, event);
    assert.equal(usyncCalls(), 0, 'لا فحص أجهزة في قروب متخطى');
    assert.equal(kicks.length, 0, 'لا طرد في قروب متخطى');

    protection.setGroupScanSkipped(GID, false, 'قروب متخطى');
    botLink.resetBotLinkRuntime();
    guard.clearDeviceCheckCache();
    ({ sock, kicks } = makeSock());
    await handler(sock, event);
    assert.equal(kicks.length, 1, 'يُطرد الداخل بجهاز مرتبط بعد إلغاء التخطي');
    assert.equal(kicks[0].action, 'remove');
});
