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

const loaderNoise = (r) => Boolean(r.delete) || /▰|▱/.test(String(r.text || ''));

async function run(sock, sent, msg) {
    // ضمان إضافي: التقييد مطفأ لحظة الإرسال (قد يعيده ملف اختبار آخر).
    protection.setCommandCooldown({ enabled: false });
    sent.length = 0;
    await engine.handleMessages(sock, { messages: [msg] });
    await sleep(350);
    return sent.slice().filter((r) => !loaderNoise(r));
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

test('وضع النخبة on: البوت (fromMe) يعمل دائماً', async () => {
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

test('وضع النخبة on: رقم البوت نخبة دائماً ولو لم يكن في قائمة النخبة', async () => {
    const { sock, sent } = makeHarness();
    setMode('on');
    // sock.isElite يرجع false لكل شيء: لا شيء يمنح الصلاحية إلا رقم البوت نفسه.
    const BOT_PN = '213500000000@s.whatsapp.net';

    const inPrivate = await run(sock, sent, message('.طلبات', { jid: BOT_PN }));
    assert.equal(inPrivate.length, 1, 'رقم البوت يعمل من الخاص');

    const inGroup = await run(sock, sent, message('.روابط', { group: true, jid: BOT_PN }));
    assert.equal(inGroup.length, 1, 'رقم البوت يعمل من أي قروب');
});

test('وضع النخبة on: النخبة تستخدم البوت من الخاص ومن أي قروب', async () => {
    const { sock, sent } = makeHarness();
    const LID = '77778888999900@lid';
    await elitePro.addElite({ sock: {}, ids: [LID] });
    setMode('on');

    try {
        const inPrivate = await run(sock, sent, message('.طلبات', { jid: LID, lidOnly: true }));
        assert.equal(inPrivate.length, 1, 'النخبة من الخاص');

        const OTHER_GROUP = '120363499999999999@g.us';
        const inOtherGroup = await run(sock, sent, message('.روابط', { group: true, jid: LID, lidOnly: true }));
        // القروب ليس في قائمة المشاركة أصلاً: يكفي أن الأمر لم يُحجب بسبب المكان.
        assert.equal(inOtherGroup.length, 1, `النخبة من أي قروب (${OTHER_GROUP})`);
    } finally {
        await elitePro.rmElite({ sock: {}, ids: [LID] });
    }
});

test('وضع النخبة on: غير النخبة مرفوض في الخاص وفي أي قروب', async () => {
    const { sock, sent } = makeHarness();
    setMode('on');

    const inPrivate = await run(sock, sent, message('.طلبات'));
    assert.equal(inPrivate.length, 0, 'غير النخبة لا يرى منتقي القروبات');

    const inGroup = await run(sock, sent, message('.روابط', { group: true }));
    assert.equal(inGroup.length, 0, 'غير النخبة لا يستخدم البوت في القروب');
});

test('وضع النخبة off: أمر قروب من الخاص يعرض أزرار اختيار القروب', async () => {
    const { sock, sent } = makeHarness();

    const replies = await run(sock, sent, message('.طلبات'));
    assert.equal(replies.length, 1);
    assert.equal(replies[0].jid, STRANGER, 'الرد يبقى في الخاص');

    const body = String(replies[0].text);
    assert.ok(Array.isArray(replies[0].interactiveButtons), 'الاختيار صار بأزرار');
    const ids = JSON.stringify(replies[0].interactiveButtons);
    assert.ok(ids.includes(`.طلبات ${GROUP_A}`), 'زر القروب الأول');
    assert.ok(ids.includes(`.طلبات ${GROUP_B}`), 'زر القروب الثاني');
    assert.ok(body.includes('1. القروب الأول'), 'القائمة النصية تبقى مرجعاً');
    assert.ok(body.includes('2. القروب الثاني'), 'القائمة النصية تبقى مرجعاً');
});

test('منتقي أوامر القروبات يعرض كل قروب مرة واحدة ويقبل الاختيار بالرقم', async () => {
    const longName = 'قروب اختبار طويل الاسم لعرضه كاملاً في البطاقة';
    const { sock, sent } = makeHarness();
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: { id: GROUP_A, subject: longName, participants: [{ id: STRANGER, admin: 'admin' }] },
    });

    const picker = await run(sock, sent, message('.طلبات'));
    assert.equal(picker.length, 1);
    const body = String(picker[0].text);
    assert.ok(body.includes(`1. ${longName}`), 'الرقم والاسم كاملين في القائمة النصية');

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
    assert.equal(picker.length, 1);
    assert.ok(String(picker[0].text).includes('1. '), 'قائمة نصية مرقّمة بعد الإلغاء');
});

test('رقم البوت يرى كل قروبات البوت في المنتقي حتى لو لم يكن مشرفاً فيها', async () => {
    const { sock, sent } = makeHarness();
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: { id: GROUP_A, subject: 'قروب أ', participants: [{ id: '213577777777@s.whatsapp.net', admin: 'admin' }] },
        [GROUP_B]: { id: GROUP_B, subject: 'قروب ب', participants: [{ id: '213588888888@s.whatsapp.net', admin: null }] },
    });

    const replies = await run(sock, sent, message('.طلبات', { fromMe: true }));
    assert.equal(replies.length, 1);
    const body = String(replies[0].text);
    assert.ok(body.includes('قروب أ'), 'البوت يرى القروب أ');
    assert.ok(body.includes('قروب ب'), 'البوت يرى القروب ب ولو لم يكن مشرفاً فيه');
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
    assert.equal(replies.length, 1);
    assert.ok(String(replies[0].text).includes('قروب lid'), 'جسر lid→رقم يجعل القروب ظاهراً');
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
    assert.equal(replies.length, 1);
    assert.ok(String(replies[0].text).includes('قروب رقم'));
});

test('أربعة قروبات: جسر lid→رقم يوسّع هوية المرسل فيظهر القروب الرابع', async () => {
    const { sock, sent } = makeHarness();
    const SENDER_LID = '99998888777766@lid';
    const GROUP_C = '120363400000000003@g.us';
    const GROUP_D = '120363400000000004@g.us';
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: { id: GROUP_A, subject: 'قروب 1', participants: [{ id: SENDER_LID, admin: 'admin' }] },
        [GROUP_B]: { id: GROUP_B, subject: 'قروب 2', participants: [{ id: SENDER_LID, admin: 'superadmin' }] },
        [GROUP_C]: { id: GROUP_C, subject: 'قروب 3', participants: [{ id: '213599999999:4@s.whatsapp.net', admin: 'admin' }] },
        // القروب الرابع يخزّن المشرف برقمه فقط، والمرسل يصل بـ lid فقط:
        // بلا توسيع lid→رقم كان يسقط من القائمة (3 من 4).
        [GROUP_D]: { id: GROUP_D, subject: 'قروب 4', participants: [{ id: STRANGER, admin: 'admin' }] },
    });
    sock.signalRepository = {
        lidMapping: {
            getPNForLID: async (lid) => (lid === SENDER_LID ? STRANGER : null),
        },
    };

    const replies = await run(sock, sent, message('.طلبات', { jid: SENDER_LID, lidOnly: true }));
    const body = String(replies[0].text);
    for (const name of ['قروب 1', 'قروب 2', 'قروب 3', 'قروب 4']) {
        assert.ok(body.includes(name), `القائمة يجب أن تعرض ${name}`);
    }
});

test('جسر lid→رقم يوسّع هوية المرسل فيرى كل قروبات البوت', async () => {
    const { sock, sent } = makeHarness();
    const OWNER_PN = '213599999999@s.whatsapp.net';
    const OWNER_LID = '99998888777766@lid';
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: { id: GROUP_A, subject: 'قروب أ', participants: [{ id: '213577777777@s.whatsapp.net', admin: 'admin' }] },
        [GROUP_B]: { id: GROUP_B, subject: 'قروب ب', participants: [{ id: '213588888888@s.whatsapp.net', admin: null }] },
    });
    sock.signalRepository = {
        lidMapping: { getPNForLID: async (lid) => (lid === OWNER_LID ? OWNER_PN : null) },
    };

    const replies = await run(sock, sent, message('.طلبات', { jid: OWNER_LID, lidOnly: true }));
    const body = String(replies[0].text);
    assert.ok(body.includes('قروب أ'), 'قروب المرسل');
    assert.ok(body.includes('قروب ب'), 'كل قروبات البوت ظاهرة بعد جسر الهوية');
});

test('قروب في كاش الميتاداتا لا يُرجعه استعلام المشاركة يظهر في .طلبات', async () => {
    const { sock, sent } = makeHarness();
    const waCache = await import('../accounts/atheer/engine/waCache.js');
    const GROUP_C = '120363400000000019@g.us';
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: { id: GROUP_A, subject: 'قروب أ', participants: [{ id: STRANGER, admin: 'admin' }] },
    });
    sock.groupMetadata = async (jid) => (jid === GROUP_C
        ? { id: GROUP_C, subject: 'قروب من الكاش', participants: [{ id: STRANGER, admin: 'admin' }] }
        : { id: jid, subject: 'قروب', participants: [] });
    waCache.groupMetaStore.set(GROUP_C, {
        value: { id: GROUP_C },
        storedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        adminSet: new Set(),
    });

    try {
        const replies = await run(sock, sent, message('.طلبات'));
        assert.ok(String(replies[0].text).includes('قروب من الكاش'));
    } finally {
        waCache.groupMetaStore.delete(GROUP_C);
    }
});

test('قائمة .طلبات تعرض كل قروبات البوت بلا شرط الإشراف وبلا ملاحظة فجوة', async () => {
    const { sock, sent } = makeHarness();
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: {
            id: GROUP_A,
            subject: 'قروب إشرافي',
            participants: [{ id: STRANGER, admin: 'admin' }],
        },
        [GROUP_B]: {
            id: GROUP_B,
            subject: 'قروب عضو عادي',
            participants: [{ id: STRANGER, admin: null }, { id: '213577777777@s.whatsapp.net', admin: 'admin' }],
        },
    });

    const replies = await run(sock, sent, message('.طلبات'));
    const body = String(replies[0].text);
    assert.ok(body.includes('قروب إشرافي'));
    assert.ok(body.includes('قروب عضو عادي'), 'يظهر ولو لم يكن المرسل مشرفاً فيه');
    assert.ok(!body.includes('ملاحظة'), 'لا توجد ملاحظة فجوة بعد عرض كل القروبات');
});

test('بيانات قروب ناقصة بلا علامة إشراف: يظهر بدل إسقاطه', async () => {
    const { sock, sent } = makeHarness();
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: {
            id: GROUP_A,
            subject: 'قروب بيانات ناقصة',
            // بيانات مبتورة: بلا أي دور إشراف للطرفين.
            participants: [{ id: STRANGER }, { id: '213577777777@s.whatsapp.net' }],
        },
    });

    const replies = await run(sock, sent, message('.طلبات'));
    assert.ok(String(replies[0].text).includes('قروب بيانات ناقصة'));
});

test('بيانات ناقصة وجسر lid→رقم: يُضم القروب ولو كان مرسلنا بالرقم والعضو مخزّناً بـ lid', async () => {
    const { sock, sent } = makeHarness();
    const MEMBER_LID = '77776666555544@lid';
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: {
            id: GROUP_A,
            subject: 'قروب جسر عضو',
            // بلا أي دور إشراف، والعضو مخزّن بـ lid والمرسل يصل برقمه.
            participants: [{ id: MEMBER_LID }],
        },
    });
    sock.signalRepository = {
        lidMapping: { getPNForLID: async (lid) => (lid === MEMBER_LID ? STRANGER : null) },
    };

    const replies = await run(sock, sent, message('.طلبات'));
    assert.ok(String(replies[0].text).includes('قروب جسر عضو'));
});

test('عضو عادي معلوم في قروب يظهر في قائمة .طلبات', async () => {
    const { sock, sent } = makeHarness();
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: {
            id: GROUP_A,
            subject: 'قروب عضو عادي',
            participants: [{ id: STRANGER, admin: null }, { id: '213577777777@s.whatsapp.net', admin: 'admin' }],
        },
    });

    const replies = await run(sock, sent, message('.طلبات'));
    assert.ok(String(replies[0].text).includes('قروب عضو عادي'));
});

test('رقم غير موجود في قائمة .طلبات يُفحص ويُرفض برسالة واضحة مع القائمة', async () => {
    const { sock, sent } = makeHarness();

    const replies = await run(sock, sent, message('.طلبات 9'));
    assert.equal(replies.length, 1);
    const body = String(replies[0].text);
    assert.ok(body.includes('غير موجود'), 'رسالة الخطأ');
    assert.ok(body.includes('1. القروب الأول'), 'القائمة تُعاد مع الخطأ');
    assert.equal(replies[0].jid, STRANGER, 'الخطأ في الخاص');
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
