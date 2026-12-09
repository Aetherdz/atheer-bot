// ══════════════════════════════════════════════════════════════════════════════
//  bot-control.test.js — تشغيل/إيقاف البوت في قروب واحد من الخاص
//  يمرّ عبر محرك الرسائل نفسه للتأكد من السلوك الفعلي:
//    - .بوت في الخاص: منتقي قروبات بأزرار (كل زر يحمل أمراً كاملاً).
//    - .بوت <jid> : بطاقة حالة + أزرار تشغيل/إيقاف.
//    - الإيقاف: صفر ردود لأي أمر في ذلك القروب، وبقية القروبات تعمل.
//    - التشغيل: يعود القروب للعمل فوراً.
//    - غير النخبة لا يستطيع التحكم.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'config.js');
const PROTECTION_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'data', 'protection.json');

const cfgBackup = fs.readFileSync(CONFIG_PATH, 'utf8');
const protBackup = fs.readFileSync(PROTECTION_PATH, 'utf8');

const engine = await import('../accounts/atheer/engine/messages.js');
const protection = await import('../accounts/atheer/core/protectionConfig.js');

const OWNER = '213500000000@s.whatsapp.net';
const STRANGER = '213599999999@s.whatsapp.net';
const GROUP_A = '120363400000000001@g.us';
const GROUP_B = '120363400000000002@g.us';

function setMode(value) {
    fs.writeFileSync(
        CONFIG_PATH,
        fs.readFileSync(CONFIG_PATH, 'utf8').replace(/(mode:\s*['"])(on|off)(['"])/, `$1${value}$3`),
        'utf8'
    );
}

function makeHarness() {
    const sent = [];
    const sock = {
        user: { id: '213500000000:1@s.whatsapp.net', name: 'Atheer' },
        ev: { on: () => {}, off: () => {} },
        sendMessage: async (jid, content) => {
            sent.push({ jid, ...content });
            return { key: { id: `m${sent.length}` } };
        },
        isElite: async () => false,
        groupMetadata: async (jid) => ({ id: jid, subject: jid === GROUP_A ? 'القروب الأول' : 'القروب الثاني', participants: [] }),
        groupFetchAllParticipating: async () => ({
            [GROUP_A]: { id: GROUP_A, subject: 'القروب الأول' },
            [GROUP_B]: { id: GROUP_B, subject: 'القروب الثاني' },
        }),
        readMessages: async () => {},
        updateMediaMessage: async (m) => m,
        onWhatsApp: async (num) => [{ jid: num }],
    };
    return { sock, sent };
}

function message(text, { fromMe = false, jid = STRANGER, group = false } = {}) {
    const remoteJid = group ? GROUP_A : jid;
    return {
        key: {
            remoteJid,
            participant: fromMe ? undefined : jid,
            participantAlt: fromMe ? undefined : jid,
            fromMe,
            id: `X${Math.random()}`,
        },
        message: { conversation: text },
        pushName: 'tester',
        messageTimestamp: Math.floor(Date.now() / 1000),
    };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(sock, sent, msg) {
    protection.setCommandCooldown({ enabled: false });
    sent.length = 0;
    await engine.handleMessages(sock, { messages: [msg] });
    await sleep(350);
    return sent.slice();
}

function rowsOf(reply) {
    const menu = (reply.interactiveButtons || []).find((b) => b.name === 'single_select');
    if (!menu) return [];
    return JSON.parse(menu.buttonParamsJson).sections.flatMap((s) => s.rows);
}

test.before(async () => {
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
    await engine.initializePlugins();
});

test.beforeEach(() => {
    setMode('off');
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
    protection.setGroupBotStopped(GROUP_A, false);
    protection.setGroupBotStopped(GROUP_B, false);
});

test.after(() => {
    fs.writeFileSync(CONFIG_PATH, cfgBackup, 'utf8');
    fs.writeFileSync(PROTECTION_PATH, protBackup, 'utf8');
    protection.reloadProtectionConfig();
});

test('.بوت في الخاص يعرض قائمة قروبات بأوامر كاملة', async () => {
    const { sock, sent } = makeHarness();
    const replies = await run(sock, sent, message('.بوت', { fromMe: true, jid: OWNER }));

    assert.equal(replies.length, 1);
    assert.equal(replies[0].jid, OWNER);
    const rows = rowsOf(replies[0]);
    assert.equal(rows.length, 2, 'قروبان في القائمة');
    assert.ok(rows.every((r) => String(r.id).startsWith('.بوت ')));
    assert.ok(rows.some((r) => String(r.id).includes(GROUP_A)));
});

test('.بوت <jid> يعرض الحالة مع أزرار التشغيل والإيقاف', async () => {
    const { sock, sent } = makeHarness();
    const replies = await run(sock, sent, message(`.بوت ${GROUP_A}`, { fromMe: true, jid: OWNER }));

    assert.equal(replies.length, 1);
    assert.match(String(replies[0].text), /البوت يعمل/);
    const ids = (replies[0].interactiveButtons || []).map((b) => JSON.parse(b.buttonParamsJson).id);
    assert.ok(ids.includes(`.بوت ايقاف ${GROUP_A}`));
    assert.ok(ids.includes(`.بوت تشغيل ${GROUP_A}`));
});

test('إيقاف قروب من الخاص: صفر ردود فيه، وبقية القروبات تعمل', async () => {
    const { sock, sent } = makeHarness();

    const stop = await run(sock, sent, message(`.بوت ايقاف ${GROUP_A}`, { fromMe: true, jid: OWNER }));
    assert.equal(stop.length, 1);
    assert.match(String(stop[0].text), /تم إيقاف البوت/);
    assert.equal(protection.isGroupBotStopped(GROUP_A), true);

    // عضو عادي في القروب الموقوف: لا رد إطلاقاً.
    const inside = await run(sock, sent, message('.ضبط', { group: true }));
    assert.equal(inside.length, 0, 'لا يجب أن يرد البوت في قروب موقوف');

    // قروب آخر لم يُوقف: يرد طبيعياً.
    const other = await run(sock, sent, {
        ...message('.ضبط', { group: true }),
        key: { remoteJid: GROUP_B, participant: STRANGER, participantAlt: STRANGER, fromMe: false, id: 'B1' },
    });
    assert.equal(other.length, 1, 'القروب الآخر يعمل');
});

test('تشغيل القروب من الخاص يعيده للعمل فوراً', async () => {
    const { sock, sent } = makeHarness();
    protection.setGroupBotStopped(GROUP_A, true);

    const start = await run(sock, sent, message(`.بوت تشغيل ${GROUP_A}`, { fromMe: true, jid: OWNER }));
    assert.equal(start.length, 1);
    assert.match(String(start[0].text), /تم تشغيل البوت/);
    assert.equal(protection.isGroupBotStopped(GROUP_A), false);

    const inside = await run(sock, sent, message('.ضبط', { group: true }));
    assert.equal(inside.length, 1, 'يعود الرد بعد التشغيل');
});

test('الاختيار بالرقم (فهرس القائمة) يعمل', async () => {
    const { sock, sent } = makeHarness();

    await run(sock, sent, message('.بوت', { fromMe: true, jid: OWNER }));
    const byIndex = await run(sock, sent, message('.بوت ايقاف 1', { fromMe: true, jid: OWNER }));
    assert.equal(byIndex.length, 1);
    assert.match(String(byIndex[0].text), /تم إيقاف البوت/);
    assert.equal(protection.isGroupBotStopped(GROUP_A), true);
});

test('الاختيار باسم القروب يعمل', async () => {
    const { sock, sent } = makeHarness();

    const byName = await run(sock, sent, message('.بوت ايقاف القروب الثاني', { fromMe: true, jid: OWNER }));
    assert.equal(byName.length, 1);
    assert.match(String(byName[0].text), /تم إيقاف البوت/);
    assert.equal(protection.isGroupBotStopped(GROUP_B), true);
});

test('غير النخبة لا يستطيع إيقاف البوت', async () => {
    const { sock, sent } = makeHarness();

    const replies = await run(sock, sent, message(`.بوت ايقاف ${GROUP_A}`, { jid: STRANGER }));
    assert.equal(replies.length, 1);
    assert.match(String(replies[0].text), /للنخبة أو الأونر فقط/);
    assert.equal(protection.isGroupBotStopped(GROUP_A), false);
});

test('في القروب: .بوت يعرض حالة هذا القروب وحده', async () => {
    const { sock, sent } = makeHarness();

    const replies = await run(sock, sent, message('.بوت', { fromMe: true, group: true }));
    assert.equal(replies.length, 1);
    assert.match(String(replies[0].text), /البوت يعمل/);
    const ids = (replies[0].interactiveButtons || []).map((b) => JSON.parse(b.buttonParamsJson).id);
    assert.ok(ids.includes(`.بوت ايقاف ${GROUP_A}`));
});

test('قائمة .بوت تعرض الاسم الكامل ولو تجاوز حد عنوان الزر', async () => {
    const longName = 'قروب طويل جداً لاختبار عرض الاسم الكامل بلا أي قطع أو اختصار';
    const { sock, sent } = makeHarness();
    sock.groupFetchAllParticipating = async () => ({ [GROUP_A]: { id: GROUP_A, subject: longName } });

    const replies = await run(sock, sent, message('.بوت', { fromMe: true, jid: OWNER }));
    assert.equal(replies.length, 1);
    assert.ok(String(replies[0].text).includes(longName), 'الاسم الكامل مذكور في نص البطاقة');

    const rows = rowsOf(replies[0]);
    assert.equal(rows.length, 1);
    assert.match(String(rows[0].title), /1\./, 'الرقم ظاهر لاختياره بالكتابة');
    assert.equal(String(rows[0].description), longName, 'الاسم الكامل في وصف الزر أيضاً');
});

test('.بوت حالة يسرد القروبات الموقوفة', async () => {
    const { sock, sent } = makeHarness();
    protection.setGroupBotStopped(GROUP_B, true);

    const replies = await run(sock, sent, message('.بوت حالة', { fromMe: true, jid: OWNER }));
    assert.equal(replies.length, 1);
    assert.ok(String(replies[0].text).includes(GROUP_B));
});
