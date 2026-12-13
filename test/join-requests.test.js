// ══════════════════════════════════════════════════════════════════════════════
//  join-requests.test.js — .طلبات: قروبات المشرف + فحص الطلبات + رفض الرابطين
//  يمرّ عبر محرك الرسائل نفسه للتأكد من السلوك الفعلي:
//    - .طلبات من الخاص يعرض فقط القروبات التي المرسل مشرف فيها.
//    - اختيار قروب يفحص طلباته فعلياً ويصنّف: رابطان أو أكثر / رابط واحد / بلا روابط.
//    - زر «رفض أصحاب الرابطين» يرفض فقط من لديه جهازان مرتبطان أو أكثر.
//    - «قبول النظيف» يقبل فقط من لا يملك أي رابط جهاز.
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
const joinGuard = await import('../accounts/atheer/plugins/shield/join-guard.js');
const waCache = await import('../accounts/atheer/engine/waCache.js');
const lidMap = await import('../accounts/atheer/core/lid-map.js');

const ADMIN = '213599999999@s.whatsapp.net';
const GROUP_A = '120363400000000001@g.us';
const GROUP_B = '120363400000000002@g.us';

const REQ_DOUBLE = '213111111111@s.whatsapp.net';
const REQ_SINGLE = '213222222222@s.whatsapp.net';
const REQ_NONE = '213333333333@s.whatsapp.net';
const REQ_UNKNOWN = '213444444444@s.whatsapp.net';

function setMode(value) {
    fs.writeFileSync(
        CONFIG_PATH,
        fs.readFileSync(CONFIG_PATH, 'utf8').replace(/(mode:\s*['"])(on|off)(['"])/, `$1${value}$3`),
        'utf8'
    );
}

function makeHarness() {
    const sent = [];
    const updates = [];
    const listCalls = [];
    const sock = {
        user: { id: '213500000000:1@s.whatsapp.net', name: 'Atheer' },
        ev: { on: () => {}, off: () => {} },
        sendMessage: async (jid, content) => {
            sent.push({ jid, ...content });
            return { key: { id: `m${sent.length}` } };
        },
        isElite: async () => false,
        groupMetadata: async (jid) => ({
            id: jid,
            subject: jid === GROUP_A ? 'قروب الإشراف' : 'قروب آخر',
            participants: jid === GROUP_A
                ? [{ id: ADMIN, admin: 'admin' }]
                : [{ id: '213588888888@s.whatsapp.net', admin: 'superadmin' }],
        }),
        groupFetchAllParticipating: async () => ({
            [GROUP_A]: {
                id: GROUP_A,
                subject: 'قروب الإشراف',
                participants: [{ id: ADMIN, admin: 'admin' }],
            },
            [GROUP_B]: {
                id: GROUP_B,
                subject: 'قروب آخر',
                participants: [{ id: '213588888888@s.whatsapp.net', admin: 'superadmin' }],
            },
        }),
        groupRequestParticipantsList: async (jid) => {
            listCalls.push(jid);
            return [
                { jid: REQ_DOUBLE },
                { jid: REQ_SINGLE },
                { jid: REQ_NONE },
                { jid: REQ_UNKNOWN },
            ];
        },
        groupRequestParticipantsUpdate: async (jid, participants, action) => {
            updates.push({ jid, participants: [...participants], action });
            return [];
        },
        getUSyncDevices: async () => ([
            '213111111111:0@s.whatsapp.net',
            '213111111111:1@s.whatsapp.net',
            '213111111111:2@s.whatsapp.net',
            '213222222222:0@s.whatsapp.net',
            '213222222222:1@s.whatsapp.net',
            '213333333333:0@s.whatsapp.net',
        ]),
        readMessages: async () => {},
        updateMediaMessage: async (m) => m,
        onWhatsApp: async (num) => [{ jid: num }],
    };
    return { sock, sent, updates, listCalls };
}

function message(text, { fromMe = false, jid = ADMIN, group = false } = {}) {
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

const loaderNoise = (r) => Boolean(r.delete) || /▰|▱/.test(String(r.text || ''));

async function run(sock, sent, msg, wait = 700, { raw = false } = {}) {
    protection.setCommandCooldown({ enabled: false });
    sent.length = 0;
    await engine.handleMessages(sock, { messages: [msg] });
    await sleep(wait);
    const out = sent.slice();
    return raw ? out : out.filter((r) => !loaderNoise(r));
}

function buttonsOf(reply) {
    const menu = (reply.interactiveButtons || []).find((b) => b.name === 'single_select');
    if (!menu) return [];
    return JSON.parse(menu.buttonParamsJson).sections.flatMap((s) => s.rows);
}

function allButtonIds(reply) {
    return (reply.interactiveButtons || []).map((b) => {
        try { return JSON.parse(b.buttonParamsJson).id || ''; } catch { return ''; }
    }).filter(Boolean);
}

// البطاقة التفاعلية تعرض أسماء فقط (لا @)، والمنشن الحقيقي في رسالة نصية قصيرة.
const isCard = (r) => Array.isArray(r.interactiveButtons) && r.interactiveButtons.length > 0;
const isMentionNote = (r) => !isCard(r) && Array.isArray(r.mentions) && r.mentions.length > 0;
const cardOf = (replies) => replies.find(isCard);
const noteOf = (replies) => replies.find(isMentionNote);

test.before(async () => {
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
    await engine.initializePlugins();
});

test.beforeEach(() => {
    setMode('off');
    protection.setCommandCooldown({ enabled: false, seconds: 0 });
    joinGuard.clearDeviceCheckCache();
    joinGuard.clearIdentityCache();
    waCache.groupMetaStore.clear();
    lidMap.resetLidMap();
    // نُبقي الهدف محدداً بين الاختبارات؛ لذا نمسحه قبل كل حالة عبر .الهدف.
});

test.after(() => {
    fs.writeFileSync(CONFIG_PATH, cfgBackup, 'utf8');
    fs.writeFileSync(PROTECTION_PATH, protBackup, 'utf8');
    protection.reloadProtectionConfig();
});

test('.طلبات من الخاص يعرض كل قروبات البوت بلا شرط الإشراف', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    const replies = await run(sock, sent, message('.طلبات'));
    assert.equal(replies.length, 1);
    assert.equal(replies[0].jid, ADMIN, 'الرد في الخاص');

    const body = String(replies[0].text);
    assert.ok(body.includes('قروب الإشراف'), 'قروب الإشراف');
    assert.ok(body.includes('قروب آخر'), 'قروب لا إشراف للمرسل فيه يظهر أيضاً');
});

test('يجلب بيانات القروب الناقصة ويظهرها في قائمة .طلبات', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    // بيانات القائمة بلا أعضاء: يجب ألا تُسقط القروب من قائمة كل القروبات.
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: { id: GROUP_A, subject: 'قروب بلا أعضاء' },
        [GROUP_B]: {
            id: GROUP_B,
            subject: 'قروب آخر',
            participants: [{ id: '213588888888@s.whatsapp.net', admin: 'admin' }],
        },
    });
    sock.groupMetadata = async (jid) => ({
        id: jid,
        subject: jid === GROUP_A ? 'قروب بلا أعضاء' : 'قروب آخر',
        participants: jid === GROUP_A
            ? [{ id: ADMIN, admin: 'superadmin' }]
            : [{ id: '213588888888@s.whatsapp.net', admin: 'admin' }],
    });

    const replies = await run(sock, sent, message('.طلبات'));
    const body = String(replies[0].text);
    assert.ok(body.includes('قروب بلا أعضاء'), 'يُضم القروب ولو كانت بياناته مبتورة');
    assert.ok(body.includes('قروب آخر'), 'كل القروبات تظهر بلا شرط الإشراف');
});

test('يعرض قروباً تُخزَّن فيه الهوية بـ lid فقط في قائمة .طلبات', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    sock.user = { id: '213500000000@s.whatsapp.net', name: 'Atheer' };
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: {
            id: GROUP_A,
            subject: 'قروب يخزّن المشرف بـ lid',
            participants: [{ id: '555000111@lid', admin: 'admin' }],
        },
    });
    sock.signalRepository = {
        lidMapping: { getPNForLID: async () => '213500000000@s.whatsapp.net' },
    };

    const replies = await run(sock, sent, message('.طلبات', { fromMe: true, jid: ADMIN }));
    const body = String(replies[0].text);
    assert.ok(body.includes('قروب يخزّن المشرف بـ lid'), 'يظهر بلا اعتماد على صيغة هوية المرسل');
});

test('فحص طلبات القروب يعرض المرتبطين فقط ولا يذكر غيرهم', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    const replies = await run(sock, sent, message(`.طلبات ${GROUP_A}`), 1400);
    assert.equal(replies.length, 2, 'بطاقة أسماء + رسالة منشن قصيرة');
    const card = cardOf(replies);
    const note = noteOf(replies);
    assert.ok(card, 'بطاقة الفحص موجودة');
    assert.ok(note, 'رسالة المنشنات موجودة');
    assert.equal(card.jid, ADMIN, 'البطاقة تُرسل إلى الخاص لا إلى القروب');
    assert.equal(note.jid, ADMIN, 'المنشنات في الخاص أيضاً');
    assert.ok(!replies.some((r) => r.jid === GROUP_A), 'لا يُرسل أي شيء إلى القروب');
    const text = String(card.text || '');
    // البطاقة التفاعلية تعرض المرتبطين فقط، بلا @ خام.
    assert.match(text, /\+213111111111/);
    assert.match(text, /\+213222222222/);
    assert.ok(!text.includes('213333333333'), 'غير المرتبط لا يظهر ولا يُذكر رقمه');
    assert.ok(!text.includes('213444444444'), 'غير المرتبط لا يظهر ولا يُذكر رقمه');
    assert.ok(!text.includes('@213111111111'), 'لا @ خام داخل البطاقة');
    assert.ok(!/بلا روابط/.test(text), 'لا قسم لغير المرتبطين');
    // رسالة منشن قصيرة للمرتبطين فقط.
    const noteText = String(note.text || '');
    assert.match(noteText, /@213111111111/);
    assert.match(noteText, /@213222222222/);
    assert.ok(!noteText.includes('213333333333'), 'لا منشن لغير المرتبط');
    assert.ok(!noteText.includes('213444444444'), 'لا منشن لغير المرتبط');
    const mentionedIds = note.mentions;
    assert.ok(mentionedIds.includes(REQ_DOUBLE), 'منشن صاحب الرابطين');
    assert.ok(mentionedIds.includes(REQ_SINGLE), 'منشن صاحب الرابط الواحد');
    assert.ok(!mentionedIds.includes(REQ_NONE), 'لا منشن للطلب النظيف');
    // الأجهزة المرتبطة فقط هي التي تُعدّ.
    assert.match(text, /جهازان/);
    assert.match(text, /رابط واحد/);

    const ids = allButtonIds(card).concat(buttonsOf(card).map((r) => r.id));
    assert.ok(ids.includes('.طلبات رفض_مرتبط'), 'زر رفض كل المرتبطين');
    assert.ok(ids.includes('.طلبات رفض_مزدوج'), 'اختيار رفض الرابطين فقط');
    assert.ok(ids.includes('.طلبات قبول_نظيف'), 'زر قبول النظيف');
});

test('طلب بـ lid يُحل إلى رقمه بعد USync ويُمنشن به', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    const LID = '999999999901@lid';
    const PN = '213666666666@s.whatsapp.net';
    let mapped = false; // Baileys يخزّن خريطة lid→pn أثناء USync.
    sock.groupRequestParticipantsList = async () => [{ jid: LID }];
    sock.signalRepository = {
        lidMapping: {
            getPNForLID: async (jid) => (mapped && String(jid).includes('999999999901') ? PN : null),
        },
    };
    sock.getUSyncDevices = async () => {
        mapped = true;
        return [
            '213666666666:0@s.whatsapp.net',
            '213666666666:4@s.whatsapp.net',
            '213666666666:7@s.whatsapp.net',
        ];
    };

    const replies = await run(sock, sent, message(`.طلبات ${GROUP_A}`), 1600);
    const card = cardOf(replies);
    const note = noteOf(replies);
    assert.ok(card && note, 'البطاقة ورسالة المنشنات تصلان إلى الخاص');
    assert.ok(!replies.some((r) => r.jid === GROUP_A), 'لا يُرسل شيء إلى القروب');
    const text = String(card.text || '');
    assert.match(text, /\+213666666666/, 'يُعرض رقم الهاتف المقروء بعد حل الـ lid');
    assert.match(String(note.text || ''), /@213666666666/, 'المنشن الحقيقي بالرقم بعد حل الـ lid');
    assert.ok(note.mentions.includes(PN), 'هوية الرقم ضمن المنشنات');
    assert.ok(!text.includes('@999999999901') && !String(note.text).includes('@999999999901'), 'لا يُعرض lid خام');
    assert.match(text, /جهازان/);
});

test('رفض المرتبطين يُظهر أسماء من رُفض بمنشنات حقيقية', async () => {
    const { sock, sent, updates } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);
    await run(sock, sent, message(`.طلبات ${GROUP_A}`), 1400);

    const replies = await run(sock, sent, message('.طلبات رفض_مرتبط'), 1400);
    assert.equal(replies.length, 2, 'بطاقة النتيجة + رسالة منشن قصيرة');
    const card = cardOf(replies);
    const note = noteOf(replies);
    assert.ok(card && note, 'البطاقة والمنشنات موجودة');
    assert.equal(card.jid, ADMIN, 'كل شيء في الخاص');
    assert.match(String(card.text || ''), /تم رفض 2 طلباً/);
    assert.match(String(note.text || ''), /@213111111111/, 'منشن صاحب الجهازين');
    assert.match(String(note.text || ''), /@213222222222/, 'منشن صاحب الجهاز الواحد');
    assert.ok(note.mentions.includes(REQ_DOUBLE) && note.mentions.includes(REQ_SINGLE), 'المنشنات تحمل هويتي المرفوضين');

    const reject = updates.filter((u) => u.action === 'reject').pop();
    assert.deepEqual(reject.participants.sort(), [REQ_DOUBLE, REQ_SINGLE].sort(), 'رفض كل من ربط جهازاً');
});

test('لا مرتبطين: الفحص يكتفي بملخص والرفض يُلغى بلا أي أمر', async () => {
    const { sock, sent, updates } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    const jids = ['213811111111@s.whatsapp.net', '213822222222@s.whatsapp.net'];
    sock.groupRequestParticipantsList = async () => jids.map((jid) => ({ jid }));
    // جهاز واحد فقط لكل شخص (الجهاز الأساسي) ⇒ لا جهاز مرتبط إضافي.
    sock.getUSyncDevices = async () => jids.map((jid) => `${jid.split('@')[0]}:0@s.whatsapp.net`);

    const scan = await run(sock, sent, message(`.طلبات ${GROUP_A}`), 1600);
    const scanCard = scan.find((r) => r.jid === ADMIN);
    assert.ok(scanCard, 'البطاقة في الخاص');
    assert.match(String(scanCard.text || ''), /لا مرتبطين/, 'ملخص بلا أقسام فارغة');
    assert.match(String(scanCard.text || ''), /أُلغيت عملية الرفض/);
    assert.ok(!scan.some((r) => r.jid === GROUP_A), 'لا شيء يذهب إلى القروب');

    const cancelled = await run(sock, sent, message('.طلبات رفض_مرتبط'), 1400);
    const card = cancelled.find((r) => r.jid === ADMIN);
    assert.ok(card, 'بطاقة إلغاء في الخاص');
    assert.match(String(card.text || ''), /أُلغيت العملية/);
    assert.match(String(card.text || ''), /لا يوجد أي طلب مرتبط/);
    assert.equal(updates.filter((u) => u.action === 'reject').length, 0, 'لا يُرسل أي أمر رفض');
});

test('طلب يحمل phone_number مع lid يُمنشن بالرقم مباشرة بلا انتظار أي خريطة', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    const LID = '999999999902@lid';
    const PN = '213777777777@s.whatsapp.net';
    sock.groupRequestParticipantsList = async () => ([{ jid: LID, phone_number: PN }]);
    sock.signalRepository = { lidMapping: { getPNForLID: async () => null } };
    sock.getUSyncDevices = async () => (['213777777777:0@s.whatsapp.net', '213777777777:2@s.whatsapp.net']);

    const replies = await run(sock, sent, message(`.طلبات ${GROUP_A}`), 1800);
    const card = cardOf(replies);
    const note = noteOf(replies);
    assert.ok(card && note, 'البطاقة والمنشنات في الخاص');
    assert.match(String(card.text || ''), /\+213777777777/, 'الرقم الحقيقي من phone_number');
    assert.match(String(note.text || ''), /@213777777777/, 'الرقم الحقيقي كمنشن');
    assert.ok(note.mentions.includes(PN), 'الرقم ضمن المنشنات');
    assert.ok(!String(card.text).includes('@999999999902') && !String(note.text).includes('@999999999902'), 'لا يُعرض lid خام');
});

test('بطاقة الفحص تعرض كل الأسماء بلا سقف حتى لو تجاوزت حجم البطاقة', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    const numbers = Array.from({ length: 24 }, (_, i) => `21390000${String(i).padStart(4, '0')}`);
    const jids = numbers.map((n) => `${n}@s.whatsapp.net`);
    sock.groupRequestParticipantsList = async () => jids.map((jid) => ({ jid }));
    sock.getUSyncDevices = async () => jids.flatMap((jid) => [
        `${jid.split('@')[0]}:0@s.whatsapp.net`,
        `${jid.split('@')[0]}:1@s.whatsapp.net`,
    ]);

    const replies = await run(sock, sent, message(`.طلبات ${GROUP_A}`), 2400);
    assert.ok(!replies.some((r) => r.jid === GROUP_A), 'لا شيء يذهب إلى القروب');
    const all = replies.map((r) => String(r.text || '')).join('\n');
    for (const jid of jids) {
        assert.ok(all.includes(`@${jid.split('@')[0]}`), `منشن ${jid} ظاهر كاملاً`);
    }
    const mentioned = replies.flatMap((r) => r.mentions || []);
    assert.ok(mentioned.length >= jids.length, 'كل الطلبات تُمنشن لا تُكتب أرقاماً');
});

test('رفض المرتبطين يُظهر اثني عشر اسماً كاملة في البطاقة والتفصيل', async () => {
    const { sock, sent, updates } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    const numbers = Array.from({ length: 12 }, (_, i) => `21380000${String(i).padStart(4, '0')}`);
    const jids = numbers.map((n) => `${n}@s.whatsapp.net`);
    sock.groupRequestParticipantsList = async () => jids.map((jid) => ({ jid }));
    sock.getUSyncDevices = async () => jids.map((jid) => `${jid.split('@')[0]}:5@s.whatsapp.net`);

    await run(sock, sent, message(`.طلبات ${GROUP_A}`), 2400);
    const replies = await run(sock, sent, message('.طلبات رفض_مرتبط'), 2400);
    assert.ok(!replies.some((r) => r.jid === GROUP_A), 'الرفض والتقرير في الخاص فقط');
    const all = replies.map((r) => String(r.text || '')).join('\n');
    assert.match(all, /تم رفض 12 طلباً/);
    for (const jid of jids) {
        assert.ok(all.includes(`@${jid.split('@')[0]}`), `منشن ${jid} ظاهر كاملاً`);
    }
    const reject = updates.filter((u) => u.action === 'reject').pop();
    assert.equal(reject.participants.length, 12, 'رفض كل المرتبطين فعلياً');
});

test('رفض أصحاب الرابطين يرفض فقط من لديه جهازان مرتبطان', async () => {
    const { sock, sent, updates } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);
    await run(sock, sent, message(`.طلبات ${GROUP_A}`), 1400);

    const replies = await run(sock, sent, message('.طلبات رفض_مزدوج'), 1200);
    const card = cardOf(replies);
    assert.ok(card, 'بطاقة النتيجة موجودة');
    assert.match(String(card.text), /تم رفض 1 طلباً/);

    const reject = updates.filter((u) => u.action === 'reject').pop();
    assert.ok(reject, 'يجب إرسال طلب رفض');
    assert.deepEqual(reject.participants, [REQ_DOUBLE], 'رفض صاحب الجهازين فقط');
});

test('قبول النظيف يقبل فقط من لا يملك أي رابط جهاز', async () => {
    const { sock, sent, updates } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);
    await run(sock, sent, message(`.طلبات ${GROUP_A}`), 1400);

    const replies = await run(sock, sent, message('.طلبات قبول_نظيف'), 1200);
    const card = cardOf(replies);
    assert.ok(card, 'بطاقة القبول موجودة');
    assert.match(String(card.text), /تم قبول 1 طلباً نظيفاً/);

    const approve = updates.filter((u) => u.action === 'approve').pop();
    assert.ok(approve, 'يجب إرسال طلب قبول');
    assert.deepEqual(approve.participants, [REQ_NONE], 'قبول من بلا أي رابط فقط');
});

test('اختيار .طلبات برقم يستخدم ترتيب كل قروبات البوت', async () => {
    const { sock, sent, listCalls } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    // قروب ليس المرسل مشرفاً فيه واسمه يتقدّم في الترتيب.
    sock.groupFetchAllParticipating = async () => ({
        [GROUP_B]: {
            id: GROUP_B,
            subject: 'أ قروب لست مشرفاً فيه',
            participants: [{ id: '213588888888@s.whatsapp.net', admin: 'superadmin' }],
        },
        [GROUP_A]: {
            id: GROUP_A,
            subject: 'ب قروب أنا مشرف فيه',
            participants: [{ id: ADMIN, admin: 'admin' }],
        },
    });

    const first = await run(sock, sent, message('.طلبات 1'), 1600);
    assert.equal(first.length, 2, 'بطاقة + رسالة منشن في الخاص');
    assert.ok(first.every((r) => r.jid === ADMIN), 'الرد في الخاص لا في القروب');
    assert.deepEqual(listCalls.slice(-1), [GROUP_B]);

    const second = await run(sock, sent, message('.طلبات 2'), 1600);
    assert.equal(second[0].jid, ADMIN);
    assert.deepEqual(listCalls.slice(-1), [GROUP_A]);
});

test('fromMe: .طلبات من هاتف البوت يعرض كل قروبات البوت', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    sock.groupFetchAllParticipating = async () => ({
        [GROUP_A]: {
            id: GROUP_A,
            subject: 'قروب البوت مشرف فيه',
            participants: [{ id: '213500000000:5@s.whatsapp.net', admin: 'admin' }],
        },
        [GROUP_B]: {
            id: GROUP_B,
            subject: 'قروب الشخص الآخر مشرف فيه',
            participants: [{ id: ADMIN, admin: 'admin' }],
        },
    });

    // fromMe: الرسالة من هاتف البوت، والقائمة تعرض كل القروبات بلا اعتماد على هوية المرسل.
    const replies = await run(sock, sent, message('.طلبات', { fromMe: true, jid: ADMIN }));
    assert.equal(replies.length, 1);
    const body = String(replies[0].text);
    assert.ok(body.includes('قروب البوت مشرف فيه'));
    assert.ok(body.includes('قروب الشخص الآخر مشرف فيه'));
});

test('داخل القروب: .طلبات يفحص طلبات القروب نفسه', async () => {
    const { sock, sent } = makeHarness();
    const replies = await run(sock, sent, message('.طلبات', { group: true }), 1400);
    const card = cardOf(replies);
    const note = noteOf(replies);
    assert.ok(card && note, 'بطاقة + منشنات داخل القروب');
    assert.equal(card.jid, GROUP_A, 'الرد داخل القروب نفسه');
    assert.equal(note.jid, GROUP_A, 'المنشنات في القروب نفسه');
    assert.match(String(card.text || ''), /فحص الطلبات/);
    assert.match(String(card.text || ''), /رابطان أو أكثر/);
});

test('كل التحكم من الخاص: .سكيب لا يرسل أي شيء إلى القروب', async () => {
    const { sock, sent } = makeHarness();
    await run(sock, sent, message('.الهدف ازالة'), 250);

    const replies = await run(sock, sent, message(`.سكيب ${GROUP_A}`), 1400);
    assert.ok(replies.length >= 1, 'يوجد رد في الخاص');
    assert.ok(replies.every((r) => r.jid === ADMIN), 'كل الردود في الخاص');
    assert.ok(!replies.some((r) => r.jid === GROUP_A), 'ولا رسالة واحدة في القروب');
});

test('.سكيب من الخاص يعرض لوحة الأمان ثم كل قروبات البوت عند اختيار قروب الأمان', async () => {
    const { sock, sent } = makeHarness();

    const home = await run(sock, sent, message('.سكيب'), 800);
    assert.equal(home.length, 1);
    const homeIds = allButtonIds(home[0]);
    assert.ok(homeIds.includes('.سكيب قروب'), 'زر قروب الأمان');
    assert.ok(homeIds.includes('.سكيب قائمة'), 'زر قائمة الأمان');

    const picker = await run(sock, sent, message('.سكيب قروب'), 800);
    assert.equal(picker.length, 1);
    const ids = allButtonIds(picker[0]).concat(buttonsOf(picker[0]).map((r) => r.id));
    assert.ok(ids.includes(`.سكيب قروب ${GROUP_A}`), 'قروب الإشراف');
    assert.ok(ids.includes(`.سكيب قروب ${GROUP_B}`), 'قروب آخر لا إشراف للمرسل فيه');
});

test('اختيار قروب الأمان يحفظه ويحمي أعضائه في كل القروبات', async () => {
    const botLink = await import('../accounts/atheer/core/botLinkProtection.js');
    const { sock, sent } = makeHarness();

    const replies = await run(sock, sent, message(`.سكيب قروب ${GROUP_B}`), 1800);
    assert.equal(replies.length, 1);
    assert.equal(replies[0].jid, ADMIN, 'البطاقة في الخاص');
    assert.match(String(replies[0].text || ''), /قروب أمان/);

    assert.equal(botLink.getSafeGroupId(), GROUP_B, 'حُفظ قروب الأمان');
    assert.ok(botLink.isSafeGroupMember(['213588888888']), 'عضو القروب صار معفى في أي قروب');

    const list = await run(sock, sent, message('.سكيب قائمة'), 800);
    assert.match(String(list[0].text || ''), /قروب آخر/, 'يظهر اسم قروب الأمان في القائمة');

    // تنظيف الحالة حتى لا تؤثر على اختبارات الرفض اللاحقة.
    botLink.clearSafeGroupId();
});

test('.سكيب طلبات <jid> يفحص الطلبات ويذكر أصحابها في الخاص فقط', async () => {
    const { sock, sent } = makeHarness();

    const replies = await run(sock, sent, message(`.سكيب طلبات ${GROUP_A}`), 3200);
    const card = cardOf(replies);
    const note = noteOf(replies);
    assert.ok(card && note, 'بطاقة + منشنات');
    assert.equal(card.jid, ADMIN, 'النتيجة في الخاص');
    assert.equal(note.jid, ADMIN, 'المنشنات في الخاص');
    assert.ok(!replies.some((r) => r.jid === GROUP_A), 'لا شيء في القروب');
    const text = String(card.text || '');
    assert.match(text, /الطلبات المرتبطة بجهاز \(2\)/);
    assert.match(text, /\+213111111111/, 'اسم صاحب الرابطين في البطاقة');
    assert.ok(!text.includes('213333333333'), 'غير المرتبط لا يُذكر');
    assert.match(String(note.text || ''), /@213111111111/, 'منشن صاحب الرابطين في الخاص');
    assert.ok(note.mentions.length > 0, 'رسالة .سكيب تحمل منشنات');
});

test('فحص .طلبات يعرض مؤشر تحميل ثم يزيله', async () => {
    const { sock, sent } = makeHarness();

    const raw = await run(sock, sent, message(`.طلبات ${GROUP_A}`), 1600, { raw: true });
    assert.ok(raw.some((r) => /▰|▱/.test(String(r.text || ''))), 'رسالة تحميل أثناء الفحص');
    assert.ok(raw.some((r) => r.delete), 'تُحذف رسالة التحميل بعد الفحص');
    assert.ok(raw.some((r) => r.jid === ADMIN && String(r.text || '').includes('فحص الطلبات')), 'البطاقة النهائية');
    assert.ok(!raw.some((r) => r.jid === GROUP_A), 'ولا رسالة إلى القروب');
});

test('إشعار طلب انضمام في قروب إشعارات lid يمنشن @lid لا رقماً خاماً', async () => {
    const { sock, sent } = makeHarness();
    const NOTIFY = '120363499999999999@g.us';
    const LID = '999999999903@lid';
    const PN = '213888888888@s.whatsapp.net';
    protection.setNotifyGroup(NOTIFY);
    protection.setGroupJoinGuard(GROUP_A, { rejectLinkedRequests: true });
    // للرقم المستهدف جهاز إضافي واحد فقط، فيُرفض ويُنبَّه عليه.
    sock.getUSyncDevices = async (jids) => (jids || [])
        .filter((jid) => String(jid).includes('213888888888'))
        .flatMap(() => [
            '213888888888:0@s.whatsapp.net',
            '213888888888:1@s.whatsapp.net',
        ]);
    sock.groupMetadata = async (jid) => ({
        id: jid,
        subject: jid === NOTIFY ? 'قروب الإشعارات' : 'قروب الإشراف',
        addressingMode: 'lid',
        participants: [{ id: ADMIN, admin: 'admin' }],
    });

    const handler = (global.joinRequestEvHandlers || [])
        .find((h) => h.__pluginTag === 'join-guard');
    assert.equal(typeof handler, 'function', 'مستمع طلبات الانضمام مسجّل');
    await handler(sock, {
        id: GROUP_A,
        action: 'created',
        participant: LID,
        participantPn: PN,
        authorUsername: 'tester',
    });

    const notice = sent.find((m) => m.jid === NOTIFY);
    assert.ok(notice, 'إشعار في قروب الإشعارات');
    assert.match(String(notice.text), /@999999999903/, 'النص بصيغة lid التي يفهمها القروب');
    assert.ok(Array.isArray(notice.mentions), 'قائمة منشنات');
    assert.ok(notice.mentions.includes(LID), 'lid ضمن المنشنات');
    assert.ok(notice.mentions.includes(PN), 'الرقم أيضاً للتغطية');
    protection.setNotifyGroup('');
    protection.setGroupJoinGuard(GROUP_A, { rejectLinkedRequests: false });
});
