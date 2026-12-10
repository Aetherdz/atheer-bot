// ══════════════════════════════════════════════════════════════════════════════
//  private-commands.test.js — أوامر القروبات من الخاص + وضع النخبة الحقيقي
//  يمرّ عبر محرك الرسائل نفسه (handleMessages) لا عبر استدعاء البلوجين مباشرة،
//  لضمان أن السلوك الفعلي للبوت هو ما يُختبر:
//    - وضع النخبة on  → صفر ردود لأي غير نخبة/أونر (خاص وقروب).
//    - وضع النخبة off → الأوامر تعمل للجميع.
//    - أمر قروب من الخاص → منتقي قروبات، والضغط ينفّذ على القروب ويجيب في الخاص.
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

const ELITE_PATH = path.join(ROOT, 'accounts', 'atheer', 'engine', 'elite-pro.json');
const eliteBackup = fs.existsSync(ELITE_PATH) ? fs.readFileSync(ELITE_PATH, 'utf8') : null;

const engine = await import('../accounts/atheer/engine/messages.js');
const protection = await import('../accounts/atheer/core/protectionConfig.js');
const elitePro = await import('../accounts/atheer/engine/elite-pro.js');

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
        groupMetadata: async (jid) => ({ id: jid, subject: 'قروب', participants: [] }),
        groupFetchAllParticipating: async () => ({
            [GROUP_A]: { id: GROUP_A, subject: 'القروب الأول', participants: [{ id: STRANGER, admin: 'admin' }] },
            [GROUP_B]: { id: GROUP_B, subject: 'القروب الثاني', participants: [{ id: STRANGER, admin: 'admin' }] },
        }),
        groupRequestParticipantsList: async () => [],
        groupRequestParticipantsUpdate: async () => [],
        getUSyncDevices: async () => [],
        readMessages: async () => {},
        updateMediaMessage: async (m) => m,
        onWhatsApp: async (num) => [{ jid: num }],
    };
    return { sock, sent };
}

function message(text, { fromMe = false, jid = STRANGER, group = false, lidOnly = false } = {}) {
    const remoteJid = group ? GROUP_A : jid;
    return {
        key: {
            remoteJid,
            participant: fromMe ? undefined : jid,
            // lidOnly: عضو لا يظهر رقمه إطلاقاً، فلا يوجد participantAlt.
            participantAlt: fromMe || lidOnly ? undefined : jid,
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
    // ضمان إضافي: التقييد مطفأ لحظة الإرسال (قد يعيده ملف اختبار آخر).
    protection.setCommandCooldown({ enabled: false });
    sent.length = 0;
    await engine.handleMessages(sock, { messages: [msg] });
    await sleep(350);
    return sent.slice();
}

test.before(async () => {
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
    await engine.initializePlugins();
});

test.beforeEach(() => {
    setMode('off');
    // التقييد (cooldown) قد يُعاد تفعيله من ملفات اختبار أخرى؛ نطفئه لكل حالة.
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
});

test.after(() => {
    fs.writeFileSync(CONFIG_PATH, cfgBackup, 'utf8');
    fs.writeFileSync(PROTECTION_PATH, protBackup, 'utf8');
    protection.reloadProtectionConfig();
    if (eliteBackup === null) fs.rmSync(ELITE_PATH, { force: true });
    else fs.writeFileSync(ELITE_PATH, eliteBackup, 'utf8');
    elitePro.clearCache?.();
});

test('وضع النخبة on: غير النخبة لا يستلم أي رد، لا في القروب ولا في الخاص', async () => {
    const { sock, sent } = makeHarness();
    setMode('on');

    const inGroup = await run(sock, sent, message('.ضبط', { group: true }));
    assert.equal(inGroup.length, 0, 'لا يجب الرد داخل القروب');

    const inPrivate = await run(sock, sent, message('.اعدادات'));
    assert.equal(inPrivate.length, 0, 'لا يجب الرد في الخاص');

    const groupCmdPrivate = await run(sock, sent, message('.طلبات'));
    assert.equal(groupCmdPrivate.length, 0, 'لا يجب إظهار منتقي القروبات');
});

test('وضع النخبة on: الأونر (fromMe) يعمل دائماً', async () => {
    const { sock, sent } = makeHarness();
    setMode('on');

    const replies = await run(sock, sent, message('.اعدادات', { fromMe: true, jid: OWNER }));
    assert.equal(replies.length, 1);
    assert.match(String(replies[0].text), /لوحة تحكم أثير/);
});

test('وضع النخبة on: نخبة بـ @lid فقط لا تُتجاهل', async () => {
    const { sock, sent } = makeHarness();
    const LID = '11112222333344@lid';
    // النخبة مسجّلة بالـ lid فقط (عضو لا يظهر رقمه) — عبر آلية النخبة الحقيقية.
    await elitePro.addElite({ sock: {}, ids: [LID] });
    assert.equal(await elitePro.isElite({ sock, id: LID }), true);
    setMode('on');

    const replies = await run(sock, sent, message('.روابط', { group: true, jid: LID, lidOnly: true }));
    assert.equal(replies.length, 1, 'النخبة بالـ lid يجب أن تُستجاب');

    await elitePro.rmElite({ sock: {}, ids: [LID] });
});

test('وضع النخبة on: أونر ممنوح بـ @lid فقط يتخطى الوضع', async () => {
    const { sock, sent } = makeHarness();
    const LID = '55556666777788@lid';
    const owners = await import('../accounts/atheer/core/owners.js');
    owners.addGrantedOwners([LID]);
    setMode('on');

    const replies = await run(sock, sent, message('.روابط', { group: true, jid: LID, lidOnly: true }));
    assert.equal(replies.length, 1, 'الأونر الممنوح بالـ lid يجب أن يتخطى وضع النخبة');

    owners.removeGrantedOwners([LID]);
});

test('وضع النخبة off: أمر قروب من الخاص يعرض منتقي قروبات بأوامر كاملة', async () => {
    const { sock, sent } = makeHarness();

    const replies = await run(sock, sent, message('.طلبات'));
    assert.equal(replies.length, 1);
    assert.equal(replies[0].jid, STRANGER, 'الرد يبقى في الخاص');

    const menu = (replies[0].interactiveButtons || []).find((b) => b.name === 'single_select');
    assert.ok(menu, 'يجب إرسال قائمة اختيار القروبات');
    const rows = JSON.parse(menu.buttonParamsJson).sections.flatMap((s) => s.rows);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => String(r.id).startsWith('.طلبات ')));
    assert.ok(rows.some((r) => String(r.id).includes(GROUP_A)));
});

test('منتقي أوامر القروبات يعرض كل قروب مرة واحدة ويقبل الاختيار بالرقم', async () => {
    const longName = 'قروب اختبار طويل الاسم لعرضه كاملاً في البطاقة';
    const { sock, sent } = makeHarness();
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: { id: GROUP_A, subject: longName, participants: [{ id: STRANGER, admin: 'admin' }] },
    });

    const picker = await run(sock, sent, message('.طلبات'));
    assert.equal(picker.length, 1);
    assert.ok(!String(picker[0].text).includes(longName), 'نص البطاقة لا يكرر اسم القروب');
    const rows = JSON.parse(
        ((picker[0].interactiveButtons || []).find((b) => b.name === 'single_select')).buttonParamsJson
    ).sections.flatMap((sec) => sec.rows);
    assert.match(String(rows[0].title), /^1\./, 'الرقم في العنوان');
    assert.ok(String(rows[0].title).includes(longName), 'الاسم في عنوان الصف');
    assert.equal(String(rows[0].description), 'اختيار القروب 1', 'الوصف لا يكرر الاسم');

    // الاختيار برقم القائمة ينفّذ على القروب والرد يبقى في الخاص.
    const picked = await run(sock, sent, message('.طلبات 1'));
    assert.equal(picked.length, 1);
    assert.equal(picked[0].jid, STRANGER);
});

test('اختيار قروب ثم تنفيذ الأمر: يعمل على القروب والرد في الخاص', async () => {
    const { sock, sent } = makeHarness();

    const replies = await run(sock, sent, message(`.طلبات ${GROUP_B}`));
    assert.equal(replies.length, 1);
    assert.equal(replies[0].jid, STRANGER, 'الرد النهائي في الخاص لا في القروب');

    // بعد الاختيار، الأمر بلا معرّف يستخدم القروب المحفوظ لنفس الخاص.
    const again = await run(sock, sent, message('.طلبات'));
    assert.equal(again.length, 1);
    assert.equal(again[0].jid, STRANGER);
});

test('.الهدف يعرض القروب المحدد ثم يلغيه', async () => {
    const { sock, sent } = makeHarness();

    await run(sock, sent, message(`.طلبات ${GROUP_A}`));

    const shown = await run(sock, sent, message('.الهدف'));
    assert.equal(shown.length, 1);
    assert.ok(String(shown[0].text).includes(GROUP_A));

    const cleared = await run(sock, sent, message('.الهدف ازالة'));
    assert.equal(cleared.length, 1);
    assert.match(String(cleared[0].text), /إلغاء/);

    // بعد الإلغاء يعود منتقي القروبات للظهور بدل التنفيذ المباشر.
    const picker = await run(sock, sent, message('.طلبات'));
    assert.ok((picker[0].interactiveButtons || []).some((b) => b.name === 'single_select'));
});

test('الأونر يرى كل قروبات البوت في المنتقي حتى لو لم يكن مشرفاً فيها', async () => {
    const { sock, sent } = makeHarness();
    const owners = await import('../accounts/atheer/core/owners.js');
    const BOT_PN = '213500000000@s.whatsapp.net';
    const OWNERS_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'data', 'owners.json');
    const ownersExisted = fs.existsSync(OWNERS_PATH);
    owners.addGrantedOwners([BOT_PN]);
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: { id: GROUP_A, subject: 'قروب أ', participants: [{ id: '213577777777@s.whatsapp.net', admin: 'admin' }] },
        [GROUP_B]: { id: GROUP_B, subject: 'قروب ب', participants: [{ id: '213588888888@s.whatsapp.net', admin: null }] },
    });

    try {
        const replies = await run(sock, sent, message('.طلبات', { fromMe: true }));
        assert.equal(replies.length, 1);
        const rows = JSON.parse(
            ((replies[0].interactiveButtons || []).find((b) => b.name === 'single_select')).buttonParamsJson
        ).sections.flatMap((s) => s.rows);
        assert.equal(rows.length, 2, 'الأونر يجب أن يرى كل القروبات لا قروبات الإشراف فقط');
        assert.ok(rows.some((r) => String(r.id).includes(GROUP_A)));
        assert.ok(rows.some((r) => String(r.id).includes(GROUP_B)));
    } finally {
        owners.removeGrantedOwners([BOT_PN]);
        if (!ownersExisted) fs.rmSync(OWNERS_PATH, { force: true });
    }
});

test('مطابقة الإشراف تجسر lid→رقم عندما يكون المشرف مخزّناً بـ lid', async () => {
    const { sock, sent } = makeHarness();
    const ADMIN_LID = '11112222333344@lid';
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: { id: GROUP_A, subject: 'قروب lid', participants: [{ id: ADMIN_LID, admin: 'admin' }] },
    });
    sock.signalRepository = {
        lidMapping: {
            getPNForLID: async (lid) => (lid === ADMIN_LID ? STRANGER : null),
        },
    };

    const replies = await run(sock, sent, message('.طلبات'));
    const rows = JSON.parse(
        ((replies[0].interactiveButtons || []).find((b) => b.name === 'single_select')).buttonParamsJson
    ).sections.flatMap((s) => s.rows);
    assert.equal(rows.length, 1);
    assert.ok(String(rows[0].id).includes(GROUP_A));
});

test('مطابقة الإشراف تجسر رقم→lid عندما يصل المرسل بـ lid فقط', async () => {
    const { sock, sent } = makeHarness();
    const SENDER_LID = '99998888777766@lid';
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: { id: GROUP_A, subject: 'قروب رقم', participants: [{ id: STRANGER, admin: 'admin' }] },
    });
    sock.signalRepository = {
        lidMapping: {
            getLIDForPN: async (pn) => (String(pn).includes('213599999999') ? SENDER_LID : null),
        },
    };

    const replies = await run(sock, sent, message('.طلبات', { jid: SENDER_LID, lidOnly: true }));
    const rows = JSON.parse(
        ((replies[0].interactiveButtons || []).find((b) => b.name === 'single_select')).buttonParamsJson
    ).sections.flatMap((s) => s.rows);
    assert.equal(rows.length, 1);
    assert.ok(String(rows[0].id).includes(GROUP_A));
});

test('ضغطة الزر لا تُحجب بمهلة الأوامر، وجلسة .قروب لا تحجب أوامر الخاص', async () => {
    const { sock, sent } = makeHarness();
    protection.setCommandCooldown({ enabled: true, seconds: 5 });

    try {
        sent.length = 0;
        await engine.handleMessages(sock, { messages: [message('.طلبات')] });
        await sleep(350);
        assert.equal(sent.length, 1, 'أول أمر يمر');

        sent.length = 0;
        await engine.handleMessages(sock, { messages: [message('.طلبات')] });
        await sleep(350);
        assert.equal(sent.length, 0, 'الأمر المتكرر داخل المهلة يُحجب');

        const press = message('');
        press.message = {
            interactiveResponseMessage: {
                nativeFlowResponseMessage: {
                    paramsJson: JSON.stringify({ id: `.طلبات ${GROUP_B}` }),
                    name: 'quick_reply',
                },
            },
        };
        sent.length = 0;
        await engine.handleMessages(sock, { messages: [press] });
        await sleep(500);
        assert.ok(sent.length >= 1, 'ضغطة الزر تمر رغم مهلة الأوامر');
    } finally {
        protection.setCommandCooldown({ enabled: false, seconds: 3 });
    }

    // جلسة تفاعلية سابقة في نفس الخاص لا يجب أن تُسكت الأوامر.
    sock.activeListeners = new Map([[STRANGER, () => {}]]);
    const replies = await run(sock, sent, message('.طلبات'));
    assert.equal(replies.length, 1, 'activeListeners لا يحجب الأوامر بعد الآن');
});
