// ══════════════════════════════════════════════════════════════════════════════
//  device-watch.test.js — المسار السريع: إشعار الأجهزة + نافذة الثقة
//  يغطي:
//    - إشعار واتساب type="devices" يفحص صاحبه وحده ويطرده فوراً.
//    - المشرف لا يُفحص ولا يُطرد من أي مسار.
//    - المستثنى بـ«.سكيب» لا يُطرد.
//    - طرد فاشل لا يُثبّت خط الأساس ويُعاد تلقائياً.
//    - عضو بقي 24 ساعة بلا جهاز يُعفى من المسح، ومن هو داخل النافذة يُفحص.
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

const watch = await import('../accounts/atheer/core/deviceWatch.js');
const deviceCache = await import('../accounts/atheer/core/deviceCache.js');
const botLink = await import('../accounts/atheer/core/botLinkProtection.js');
const protection = await import('../accounts/atheer/core/protectionConfig.js');
const waCache = await import('../accounts/atheer/engine/waCache.js');

const GID = '120363700000000001@g.us';
const MEMBER = '213551111111';
const MEMBER_JID = `${MEMBER}@s.whatsapp.net`;
const ADMIN = '213552222222';
const ADMIN_JID = `${ADMIN}@s.whatsapp.net`;
const BOT_ID = '213500000000:1@s.whatsapp.net';

test.beforeEach(() => {
    botLink.resetBotLinkRuntime();
    botLink.clearSkippedMembers(GID);
    watch.resetDeviceWatch();
    deviceCache.clearDeviceCache();
    waCache.groupMetaStore.delete(GID);
    protection.updateProtectionConfig((cfg) => {
        cfg.antiBotLink ||= {};
        cfg.antiBotLink.enabled = true;
        cfg.antiBotLink.groups ||= {};
        cfg.antiBotLink.groups[GID] = { enabled: true, kickOnNewDevice: true, kickOnApproval: true };
        cfg.antiBotLink.skip ||= {};
        cfg.antiBotLink.safety = [];
        cfg.joinGuard ||= {};
        cfg.joinGuard.enabled = false;
        cfg.raqib ||= {};
        cfg.raqib.enabled = true;
        delete cfg.raqib.intervalSec;
    });
});

test.after(() => {
    botLink.resetBotLinkRuntime();
    watch.resetDeviceWatch();
    deviceCache.clearDeviceCache();
    fs.writeFileSync(PROTECTION_PATH, originalRaw, 'utf8');
    protection.reloadProtectionConfig();
});

function makeSock({ participants, devices = [0, 5], failKick = false } = {}) {
    const updates = [];
    const usyncCalls = [];
    const meta = {
        id: GID,
        subject: 'قروب الإشعار',
        participants: participants || [
            { id: MEMBER_JID, phoneNumber: MEMBER_JID, admin: null },
            { id: ADMIN_JID, phoneNumber: ADMIN_JID, admin: 'admin' },
            { id: BOT_ID, admin: 'superadmin' },
        ],
    };
    const sock = {
        user: { id: BOT_ID, name: 'Atheer' },
        groupMetadata: async () => meta,
        groupFetchAllParticipating: async () => ({ [GID]: meta }),
        getUSyncDevices: async (jids) => {
            usyncCalls.push([...(jids || [])]);
            return (jids || []).flatMap((jid) => {
                const user = String(jid).split('@')[0].split(':')[0];
                return devices.map((device) => `${user}:${device}@s.whatsapp.net`);
            });
        },
        groupParticipantsUpdate: async (jid, list, action) => {
            if (failKick) throw new Error('not-authorized');
            updates.push({ jid, participants: [...list], action });
            return [];
        },
        sendMessage: async () => ({ key: { id: 'm1' } }),
        groupInviteCode: async () => 'CODE',
    };
    return { sock, updates, usyncCalls };
}

function devicesNotification({ from = MEMBER_JID, tag = 'add', device = 5 } = {}) {
    const user = String(from).split('@')[0].split(':')[0];
    return {
        tag: 'notification',
        attrs: { from, type: 'devices', id: 'N1' },
        content: [{
            tag,
            attrs: { device_hash: 'hash' },
            content: [{ tag: 'device', attrs: { jid: `${user}:${device}@s.whatsapp.net` } }],
        }],
    };
}

test('إشعار الأجهزة يفحص صاحبه وحده ويطرده فوراً', async () => {
    const { sock, updates, usyncCalls } = makeSock();

    const kicked = await watch.onDevicesNotification(sock, devicesNotification());

    assert.equal(usyncCalls.length, 1, 'طلب USync واحد فقط');
    assert.ok(
        usyncCalls[0].every((jid) => String(jid).startsWith(MEMBER)),
        'لم يُفحص أحد غير صاحب الإشعار'
    );
    assert.equal(updates.length, 1, 'طرد واحد');
    assert.equal(updates[0].action, 'remove');
    assert.ok(updates[0].participants.includes(MEMBER_JID));
    assert.equal(kicked.length, 1, 'أُبلغ عن الطرد');
    // خط الأساس يُثبّت بعد نجاح الطرد لا قبله.
    assert.deepEqual(botLink.getDeviceBaseline(GID, MEMBER), [5]);
});

test('إشعار الأجهزة لمشرف لا يفحصه ولا يطرده', async () => {
    const { sock, updates, usyncCalls } = makeSock();

    await watch.onDevicesNotification(sock, devicesNotification({ from: ADMIN_JID, device: 9 }));

    assert.equal(usyncCalls.length, 0, 'المشرف لا يُفحص');
    assert.equal(updates.length, 0, 'المشرف لا يُطرد');
});

test('إشعار الأجهزة لمستثنى «.سكيب» لا يطرده', async () => {
    botLink.addSkippedMembers(GID, [MEMBER]);
    const { sock, updates } = makeSock();

    await watch.onDevicesNotification(sock, devicesNotification());

    assert.equal(updates.length, 0, 'المستثنى محمي حتى من إشعار الأجهزة');
});

test('طرد فاشل لا يُثبّت خط الأساس ويُعاد تلقائياً', async () => {
    const failing = makeSock({ failKick: true });
    const first = await watch.onDevicesNotification(failing.sock, devicesNotification());

    assert.equal(first.length, 0, 'لم ينجح الطرد');
    assert.equal(botLink.getDeviceBaseline(GID, MEMBER), null, 'لا خط أساس بعد فشل الطرد');

    // عادت الصلاحية: إعادة المحاولة تنجح بلا حاجة لإشعار جديد.
    const retry = makeSock();
    const kicked = await watch.retryPendingKicks(retry.sock);

    assert.equal(kicked.length, 1, 'أُعيد الطرد');
    assert.equal(retry.updates.length, 1);
    assert.deepEqual(botLink.getDeviceBaseline(GID, MEMBER), [5], 'ثُبّت بعد النجاح');
});

test('عضو بقي 24 ساعة بلا جهاز يُعفى من المسح، وداخل النافذة يُفحص', async () => {
    const now = Date.now();
    const YOUNG = '213553333333';
    const OLD = '213554444444';

    // داخل نافذة الحماية: أول رؤية نظيفة قبل دقيقة.
    watch.noteScanResult(YOUNG, { linked: false, at: now - 60_000 });
    watch.noteScanResult(YOUNG, { linked: false, at: now - 60_000 });
    // بقي 25 ساعة نظيفاً ⇒ معفى الآن.
    watch.noteScanResult(OLD, { linked: false, at: now - 25 * 60 * 60_000 });
    watch.noteScanResult(OLD, { linked: false, at: now - 1_000 });

    const participants = [
        { id: `${YOUNG}@s.whatsapp.net`, phoneNumber: `${YOUNG}@s.whatsapp.net`, admin: null },
        { id: `${OLD}@s.whatsapp.net`, phoneNumber: `${OLD}@s.whatsapp.net`, admin: null },
        { id: MEMBER_JID, phoneNumber: MEMBER_JID, admin: null },
        { id: ADMIN_JID, phoneNumber: ADMIN_JID, admin: 'admin' },
    ];
    const { sock } = makeSock({ participants });
    waCache.groupMetaStore.delete(GID);

    const entries = await watch.collectWatchEntries(sock, { groups: [{ jid: GID }], now });
    const ids = entries.map((entry) => entry.pure);

    assert.ok(ids.includes(YOUNG), 'داخل 24 ساعة: يُفحص');
    assert.ok(!ids.includes(OLD), 'بعد 24 ساعة: معفى من المسح');
    assert.ok(!ids.includes(ADMIN), 'المشرف خارج المسح دائماً');
    assert.ok(watch.isTrusted(OLD, now), 'وسم الإعفاء محفوظ');
});

test('المسح الدوري يطرد من ربط جهازاً جديداً مقابل خط الأساس', async () => {
    botLink.setDeviceBaseline(GID, MEMBER, [0]);
    const { sock, updates } = makeSock({ devices: [0, 7] });
    waCache.groupMetaStore.delete(GID);

    const result = await watch.sweep(sock, { groups: [{ jid: GID }] });

    assert.equal(result.kicked.length, 1, 'طُرد صاحب الجهاز الجديد');
    assert.equal(updates.length, 1);
    assert.ok(updates[0].participants.includes(MEMBER_JID));
    assert.deepEqual(botLink.getDeviceBaseline(GID, MEMBER), [7]);
});
