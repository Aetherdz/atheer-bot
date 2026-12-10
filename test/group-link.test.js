// ══════════════════════════════════════════════════════════════════════════════
//  group-link.test.js — .رابط: قائمة القروبات (مشرف فقط) + رابط الدعوة
//  - من الخاص: بطاقة اختيار قروباتك التي أنت مشرف فيها، بلا تكرار لاسم القروب.
//  - اختيار قروب يجلب رابط دعوته ويصلك في الخاص.
//  - من داخل القروب: يجلب رابط القروب نفسه إن كنت مشرفاً فيه.
//  - غير المشرف: رفض واضح بلا رابط.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'config.js');
const cfgBackup = fs.readFileSync(CONFIG_PATH, 'utf8');

const engine = await import('../accounts/atheer/engine/messages.js');
const protection = await import('../accounts/atheer/core/protectionConfig.js');

const ADMIN = '213599999999@s.whatsapp.net';
const OTHER = '213588888888@s.whatsapp.net';
const GROUP_ADMIN = '120363411111111111@g.us';
const GROUP_ADMIN_2 = '120363433333333333@g.us';
const GROUP_OTHER = '120363422222222222@g.us';
const GROUP_NOCODE = '120363444444444444@g.us';

function setMode(value) {
    fs.writeFileSync(
        CONFIG_PATH,
        fs.readFileSync(CONFIG_PATH, 'utf8').replace(/(mode:\s*['"])(on|off)(['"])/, `$1${value}$3`),
        'utf8'
    );
}

function makeHarness({ twoAdminGroups = false, noInviteCode = false } = {}) {
    const sent = [];
    const groups = {
        [GROUP_ADMIN]: {
            id: GROUP_ADMIN,
            subject: 'قروب الإشراف',
            participants: [{ id: ADMIN, admin: 'admin' }],
        },
        [GROUP_OTHER]: {
            id: GROUP_OTHER,
            subject: 'قروب آخر',
            participants: [{ id: OTHER, admin: 'superadmin' }],
        },
    };
    if (noInviteCode) {
        groups[GROUP_NOCODE] = {
            id: GROUP_NOCODE,
            subject: 'قروب بلا رابط',
            participants: [{ id: ADMIN, admin: 'admin' }],
        };
    }
    if (twoAdminGroups) {
        groups[GROUP_ADMIN_2] = {
            id: GROUP_ADMIN_2,
            subject: 'قروب ثانٍ',
            participants: [{ id: ADMIN, admin: 'superadmin' }],
        };
    }
    const sock = {
        user: { id: '213500000000:1@s.whatsapp.net', name: 'Atheer' },
        ev: { on: () => {}, off: () => {} },
        sendMessage: async (jid, content) => {
            sent.push({ jid, ...content });
            return { key: { id: `m${sent.length}` } };
        },
        isElite: async () => false,
        groupFetchAllParticipating: async () => groups,
        groupMetadata: async (jid) => groups[jid] || { id: jid, subject: jid, participants: [] },
        groupInviteCode: async (jid) => {
            if (jid === GROUP_NOCODE) return null;
            return jid === GROUP_ADMIN_2 ? 'CODE2' : 'CODEA';
        },
        groupRevokeInvite: async () => 'REVOKED',
        getUSyncDevices: async () => [],
        readMessages: async () => {},
        updateMediaMessage: async (m) => m,
        onWhatsApp: async (num) => [{ jid: num }],
    };
    return { sock, sent };
}

function message(text, { jid = ADMIN, group = null, participant = ADMIN } = {}) {
    return {
        key: {
            remoteJid: group || jid,
            participant: group ? participant : undefined,
            participantAlt: group ? participant : undefined,
            fromMe: false,
            id: `X${Math.random()}`,
        },
        message: { conversation: text },
        pushName: 'owner',
        messageTimestamp: Math.floor(Date.now() / 1000),
    };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(sock, sent, msg, wait = 900) {
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
    sent.length = 0;
    await engine.handleMessages(sock, { messages: [msg] });
    await sleep(wait);
    return sent.slice();
}

function rowsOf(reply) {
    const menu = (reply.interactiveButtons || []).find((b) => b.name === 'single_select');
    if (!menu) return [];
    return JSON.parse(menu.buttonParamsJson).sections.flatMap((s) => s.rows);
}

test.before(async () => {
    setMode('off');
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
    await engine.initializePlugins();
});

test.beforeEach(() => {
    setMode('off');
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
});

test.after(() => {
    fs.writeFileSync(CONFIG_PATH, cfgBackup, 'utf8');
    protection.reloadProtectionConfig();
});

test('.رابط من الخاص يعرض قروبات المشرف فقط بلا تكرار اسم القروب', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 200);

    const replies = await run(sock, sent, message('.رابط'));
    assert.equal(replies.length, 1, 'بطاقة اختيار واحدة');
    assert.equal(replies[0].jid, ADMIN, 'الرد في الخاص');

    const rows = rowsOf(replies[0]);
    assert.equal(rows.length, 1, 'قروب واحد فقط أن المرسل مشرف فيه');
    assert.match(rows[0].title, /قروب الإشراف/);
    assert.ok(!String(rows[0].description).includes('قروب الإشراف'), 'الوصف لا يكرر اسم القروب');
    assert.ok(!String(replies[0].text).includes('قروب الإشراف'), 'نص البطاقة لا يكرر اسم القروب');
    assert.ok(String(rows[0].id).includes(GROUP_ADMIN));
});

test('.رابط <jid> من الخاص يجلب الرابط في الخاص', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 200);

    const replies = await run(sock, sent, message(`.رابط ${GROUP_ADMIN}`));
    assert.equal(replies.length, 1);
    assert.equal(replies[0].jid, ADMIN, 'الرابط في الخاص لا في القروب');
    const text = String(replies[0].text || '');
    assert.match(text, /https:\/\/chat\.whatsapp\.com\/CODEA/);
    assert.ok(text.includes('قروب الإشراف'), 'اسم القروب في البطاقة');
});

test('.رابط بالرقم من الخاص يختار القروب الثاني', async () => {
    const { sock, sent } = makeHarness({ twoAdminGroups: true });
    await run(sock, sent, message('.الهدف ازالة'), 200);

    const replies = await run(sock, sent, message('.رابط 2'));
    assert.equal(replies.length, 1);
    assert.equal(replies[0].jid, ADMIN);
    assert.match(String(replies[0].text || ''), /https:\/\/chat\.whatsapp\.com\/CODE2/);
});

test('.رابط داخل القروب يجلب رابط القروب نفسه للمشرف', async () => {
    const { sock, sent } = makeHarness();

    const replies = await run(sock, sent, message('.رابط', { group: GROUP_ADMIN }));
    assert.equal(replies.length, 1);
    assert.equal(replies[0].jid, GROUP_ADMIN, 'الرابط في القروب نفسه');
    assert.match(String(replies[0].text || ''), /https:\/\/chat\.whatsapp\.com\/CODEA/);
});

test('.رابط يرفض غير المشرف بلا كشف الرابط', async () => {
    const { sock, sent } = makeHarness();

    const replies = await run(sock, sent, message('.رابط', { group: GROUP_ADMIN, participant: OTHER }));
    assert.equal(replies.length, 1);
    const text = String(replies[0].text || '');
    assert.match(text, /مشرف/);
    assert.ok(!text.includes('chat.whatsapp.com'), 'لا رابط لغير المشرف');
});

test('.رابط ينشئ رابطاً جديداً إذا لم يوجد كود دعوة', async () => {
    const { sock, sent } = makeHarness({ noInviteCode: true });

    const replies = await run(sock, sent, message(`.رابط ${GROUP_NOCODE}`));
    assert.equal(replies.length, 1);
    assert.match(String(replies[0].text || ''), /https:\/\/chat\.whatsapp\.com\/REVOKED/);
});
