// ══════════════════════════════════════════════════════════════════════════════
//  anti-bot-immediate.test.js — الطرد الفوري عند ربط جهاز جديد
//  - رسالة تصدر من جهاز غير موجود في خط الأساس ⇒ فحص USync فوري بلا انتظار.
//  - الرسالة من جهاز معروف لا تطلق الطرد الفوري.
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

await import('../accounts/atheer/plugins/shield/anti-bot-link.js');
const guard = await import('../accounts/atheer/plugins/shield/join-guard.js');
const protection = await import('../accounts/atheer/core/protectionConfig.js');
const botLink = await import('../accounts/atheer/core/botLinkProtection.js');

const GID = '120363000000000099@g.us';
const MEMBER = '213550000099';
const MEMBER_JID = `${MEMBER}@s.whatsapp.net`;
const BOT_ID = '213500000000:1@s.whatsapp.net';

test.beforeEach(() => {
    botLink.resetBotLinkRuntime();
    guard.clearDeviceCheckCache();
    protection.updateProtectionConfig((cfg) => {
        cfg.antiBotLink ||= {};
        cfg.antiBotLink.groups ||= {};
        cfg.antiBotLink.groups[GID] = { enabled: true, kickOnNewDevice: true };
    });
});

test.after(() => {
    botLink.resetBotLinkRuntime();
    fs.writeFileSync(PROTECTION_PATH, originalRaw, 'utf8');
    protection.reloadProtectionConfig();
});

function makeSock() {
    const updates = [];
    const sock = {
        user: { id: BOT_ID, name: 'Atheer' },
        groupMetadata: async (jid) => ({
            id: jid,
            subject: 'قروب الطرد الفوري',
            participants: [
                { id: MEMBER_JID, admin: null },
                { id: BOT_ID, admin: 'superadmin' },
            ],
        }),
        getUSyncDevices: async () => ([
            `${MEMBER}:0@s.whatsapp.net`,
            `${MEMBER}:1@s.whatsapp.net`,
            `${MEMBER}:3@s.whatsapp.net`,
        ]),
        groupParticipantsUpdate: async (jid, participants, action) => {
            updates.push({ jid, participants: [...participants], action });
            return [];
        },
        sendMessage: async () => ({}),
    };
    return { sock, updates };
}

function messageFrom(device) {
    return {
        key: {
            remoteJid: GID,
            participant: `${MEMBER}:${device}@s.whatsapp.net`,
            participantAlt: MEMBER_JID,
            fromMe: false,
            id: `IMM${device}`,
        },
        message: { conversation: 'مرحبا' },
        pushName: 'member',
    };
}

function handler() {
    return global.messageEvHandlers.find((h) => h.__pluginTag === 'anti-bot-link');
}

test('رسالة من جهاز جديد في خط الأساس تُفحص فوراً وتُطرد بلا انتظار الدفعة', async () => {
    // خط الأساس يعرف الجهاز 1 فقط؛ الجهاز 3 رُبط للتو.
    botLink.setDeviceBaseline(GID, MEMBER, [1]);
    const { sock, updates } = makeSock();

    await handler()(sock, messageFrom(3));

    assert.equal(updates.length, 1, 'طرد فوري بدون انتظار 3 ثوان');
    assert.equal(updates[0].action, 'remove');
    assert.deepEqual(updates[0].participants, [MEMBER_JID]);
});

test('رسالة من جهاز معروف لا تطلق الطرد الفوري', async () => {
    botLink.setDeviceBaseline(GID, MEMBER, [1]);
    const { sock, updates } = makeSock();

    await handler()(sock, messageFrom(1));

    assert.equal(updates.length, 0, 'لا طرد قبل انتهاء مهلة التجميع');
});

test('معرّف رسالة يبدأ بـ 3EB0 ليس بصمة بوت ولا يطرد صاحب جهاز واحد', async () => {
    // واتساب نفسه يولّد معرّفات تبدأ بـ 3EB0؛ اعتبارها بصمة بوت كانت تطرد الأبرياء.
    botLink.setDeviceBaseline(GID, MEMBER, [1]);
    const { sock, updates } = makeSock();
    const msg = messageFrom(1);
    msg.key.id = `3EB0${'A'.repeat(16)}`;

    await handler()(sock, msg);

    assert.equal(updates.length, 0, 'لا طرد بسبب شكل معرّف الرسالة');
});
