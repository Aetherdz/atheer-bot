// ══════════════════════════════════════════════════════════════════════════════
//  scan-skip.test.js — «.تخطي»: إيقاف الفحص *التلقائي* فقط
//  يتحقق أن:
//    - الأمر للأونر والنخبة فقط: الأونر الممنوح يعمل، وأي رقم آخر يُرفض برسالة واضحة.
//    - الأمر يقبل أرقام القروبات دفعة واحدة (`.تخطي 1 3`).
//    - الفحص التلقائي (إشارة جهاز في رسالة) لا يعمل في قروب متخطى.
//    - الفحص اليدوي يعمل دائماً في القروب المتخطى.
//    - الدخول المباشر بجهاز مرتبط يُفحص ويُطرد دائماً حتى في قروب متخطى.
//    - `.تخطي حذف` يعيد القروب إلى الفحص التلقائي.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PROTECTION_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'data', 'protection.json');
const OWNERS_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'data', 'owners.json');
const RAQIB_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'data', 'raqib.json');
const originalRaw = fs.readFileSync(PROTECTION_PATH, 'utf8');
const ownersRaw = fs.existsSync(OWNERS_PATH) ? fs.readFileSync(OWNERS_PATH, 'utf8') : null;
const raqibRaw = fs.existsSync(RAQIB_PATH) ? fs.readFileSync(RAQIB_PATH, 'utf8') : null;

const skipPlugin = await import('../accounts/atheer/plugins/shield/تخطي.js');
const antiBot = await import('../accounts/atheer/plugins/shield/anti-bot-link.js');
const protection = await import('../accounts/atheer/core/protectionConfig.js');
const botLink = await import('../accounts/atheer/core/botLinkProtection.js');
const guard = await import('../accounts/atheer/plugins/shield/join-guard.js');
const owners = await import('../accounts/atheer/core/owners.js');
const raqib = await import('../accounts/atheer/plugins/shield/راقب.js');
const waCache = await import('../accounts/atheer/engine/waCache.js');

if (global.__antiBotLinkTimer) {
    clearInterval(global.__antiBotLinkTimer);
    global.__antiBotLinkTimer = null;
}

const GID = '120363500000000011@g.us';
const GID_B = '120363500000000012@g.us';
const GID_C = '120363500000000013@g.us';
const MEMBER = '213577770011';
const MEMBER_JID = `${MEMBER}@s.whatsapp.net`;
const BOT_ID = '213500000000:1@s.whatsapp.net';
const OWNER_CHAT = '213500000000@s.whatsapp.net';
const OTHER_CHAT = '213599990001@s.whatsapp.net';

const msgFrom = (chat, text, { fromMe = false } = {}) => ({
    key: { remoteJid: chat, participant: chat, fromMe, id: `SK${text}` },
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
        cfg.antiBotLink.groups[GID_B] = { enabled: true, kickOnApproval: true, kickOnNewDevice: true };
        cfg.antiBotLink.groups[GID_C] = { enabled: true, kickOnApproval: true, kickOnNewDevice: true };
        cfg.raqib = { enabled: true, intervalSec: 30, watchHours: 12 };
    });
});

test.after(() => {
    botLink.resetBotLinkRuntime();
    fs.writeFileSync(PROTECTION_PATH, originalRaw, 'utf8');
    protection.reloadProtectionConfig();
    if (ownersRaw === null) fs.rmSync(OWNERS_PATH, { force: true });
    else fs.writeFileSync(OWNERS_PATH, ownersRaw, 'utf8');
    owners.reloadOwners();
    if (raqibRaw === null) fs.rmSync(RAQIB_PATH, { force: true });
    else fs.writeFileSync(RAQIB_PATH, raqibRaw, 'utf8');
});

function makeSock({ joinApprovalMode = null } = {}) {
    const kicks = [];
    const sent = [];
    let usyncCalls = 0;
    const sock = {
        user: { id: BOT_ID, name: 'Atheer' },
        sendMessage: async (jid, content) => {
            sent.push({ jid, ...content });
            return { key: { id: `m${sent.length}` } };
        },
        groupFetchAllParticipating: async () => ({
            [GID]: { id: GID, subject: 'ألف', participants: [] },
            [GID_B]: { id: GID_B, subject: 'باء', participants: [] },
            [GID_C]: { id: GID_C, subject: 'جيم', participants: [] },
        }),
        groupMetadata: async (jid) => ({
            id: jid,
            subject: 'قروب الاختبار',
            joinApprovalMode,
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
    return { sock, kicks, sent, usyncCalls: () => usyncCalls };
}

test('«.تخطي 1 3» يخطي القروبات بأرقامها دفعة واحدة (أونر)', async () => {
    const { sock } = makeSock();

    // من هاتف البوت نفسه (fromMe) = الأونر.
    await skipPlugin.default.execute({ sock, msg: msgFrom(OWNER_CHAT, '.تخطي 1 3', { fromMe: true }), args: ['1', '3'] });

    const skipped = protection.getSkippedScanGroups().map((g) => g.jid);
    assert.deepEqual(skipped.sort(), [GID, GID_C].sort(), 'تخطي الأول والثالث فقط');
    assert.equal(protection.isGroupScanSkipped(GID_B), false, 'الثاني بقي يُفحص');

    await skipPlugin.default.execute({ sock, msg: msgFrom(OWNER_CHAT, '.تخطي حذف 1', { fromMe: true }), args: ['حذف', '1'] });
    assert.equal(protection.isGroupScanSkipped(GID), false, 'أُلغي تخطي الأول');
    assert.equal(protection.isGroupScanSkipped(GID_C), true, 'الثالث بقي متخطياً');
});

test('«.تخطي» يرفض غير الأونر ويقبل الأونر الممنوح برقمه', async () => {
    const outsider = makeSock();
    await skipPlugin.default.execute({
        sock: outsider.sock,
        msg: msgFrom(OTHER_CHAT, '.تخطي 1'),
        args: ['1'],
        sender: { pn: OTHER_CHAT, lid: OTHER_CHAT },
    });

    assert.match(String(outsider.sent.at(-1)?.text || ''), /للأونر فقط/, 'غير الأونر يُرفض بوضوح');
    assert.equal(protection.isGroupScanSkipped(GID), false, 'لا تغيير على حالة التخطي');

    // الأونر الممنوح عبر `.اونر` برقم مختلف عن رقم البوت: يجب أن يُقبل.
    owners.addGrantedOwners([OTHER_CHAT]);
    try {
        const granted = makeSock();
        await skipPlugin.default.execute({
            sock: granted.sock,
            msg: msgFrom(OTHER_CHAT, '.تخطي 1'),
            args: ['1'],
            sender: { pn: OTHER_CHAT, lid: OTHER_CHAT },
        });
        assert.equal(protection.isGroupScanSkipped(GID), true, 'الأونر الممنوح خطّى القروب');
    } finally {
        if (ownersRaw === null) fs.rmSync(OWNERS_PATH, { force: true });
        else fs.writeFileSync(OWNERS_PATH, ownersRaw, 'utf8');
        owners.reloadOwners();
    }
});

test('الفحص اليدوي يعمل دائماً حتى في قروب متخطى', async () => {
    protection.setGroupScanSkipped(GID, true, 'قروب');
    const { sock, usyncCalls } = makeSock();

    const res = await antiBot.scanGroupForLinkedBots(sock, GID, 'report');

    assert.equal(res.scanned, 1, 'العضو غير المشرف فُحص');
    assert.ok(usyncCalls() >= 1, 'الفحص اليدوي أرسل طلبه');
});

test('الدورة الدورية الافتراضية 30 ثانية وتقبل التعديل', () => {
    assert.equal(raqib.getRaqibIntervalSec(), 30, 'افتراضي 30 ثانية');

    protection.updateProtectionConfig((cfg) => { cfg.raqib.intervalSec = 45; });
    assert.equal(raqib.getRaqibIntervalSec(), 45, 'يقرأ القيمة المخصصة');

    protection.updateProtectionConfig((cfg) => { cfg.raqib.intervalSec = 3; });
    assert.equal(raqib.getRaqibIntervalSec(), 10, 'أقل مدة مسموحة 10 ثوانٍ');
});

test('الفحص الدوري يغطي الأعضاء القدامى لا الجدد فقط', async () => {
    const { sock, usyncCalls } = makeSock();
    waCache.groupMetaStore.delete(GID_C);

    await raqib.scanGroupNow(sock, GID_C, [], { manual: true });

    assert.ok(usyncCalls() >= 1, 'العضو القديم بلا سجل دخول فُحص أيضاً');
});

test('قروب بموافقة انضمام وفحص طلبات: لا فحص مكرر عند الدخول', async () => {
    const handler = global.groupEvHandlers.find((h) => h.__pluginTag === 'join-guard-add');
    assert.ok(handler, 'معالج الدخول مسجّل');

    protection.setGroupJoinGuard(GID, { enabled: true, autoApproveNoDevice: true, rejectLinkedRequests: true });
    waCache.groupMetaStore.delete(GID);
    try {
        const { sock, kicks, usyncCalls } = makeSock({ joinApprovalMode: 'on' });
        await handler(sock, { id: GID, action: 'add', participants: [MEMBER_JID] });

        assert.equal(usyncCalls(), 0, 'فحص الطلب كفى فلا نعيد الفحص عند الدخول');
        assert.equal(kicks.length, 0, 'لا طرد عند الدخول في هذا الوضع');
    } finally {
        protection.setGroupJoinGuard(GID, { autoApproveNoDevice: false, rejectLinkedRequests: false });
    }
});

test('قروب بلا موافقة انضمام: الدخول يُفحص ويُطرد دائماً', async () => {
    const handler = global.groupEvHandlers.find((h) => h.__pluginTag === 'join-guard-add');
    protection.setGroupJoinGuard(GID, { enabled: true, autoApproveNoDevice: true, rejectLinkedRequests: true });
    waCache.groupMetaStore.delete(GID);
    try {
        const { sock, kicks, usyncCalls } = makeSock({ joinApprovalMode: 'off' });
        await handler(sock, { id: GID, action: 'add', participants: [MEMBER_JID] });

        assert.ok(usyncCalls() >= 1, 'يُفحص الداخل لأن القروب يقبل الدخول المباشر');
        assert.equal(kicks.length, 1, 'يُطرد الداخل بجهاز مرتبط');
    } finally {
        protection.setGroupJoinGuard(GID, { autoApproveNoDevice: false, rejectLinkedRequests: false });
    }
});

test('الدخول المباشر بجهاز مرتبط يُطرد دائماً حتى في قروب متخطى', async () => {
    const handler = global.groupEvHandlers.find((h) => h.__pluginTag === 'join-guard-add');
    assert.ok(handler, 'معالج الدخول مسجّل');

    protection.setGroupScanSkipped(GID, true, 'قروب');
    const { sock, kicks, usyncCalls } = makeSock();
    await handler(sock, { id: GID, action: 'add', participants: [MEMBER_JID] });

    assert.ok(usyncCalls() >= 1, 'الداخل يُفحص حتى مع التخطي');
    assert.equal(kicks.length, 1, 'يُطرد الداخل بجهاز مرتبط');
    assert.equal(kicks[0].action, 'remove');
});

test('الفحص التلقائي (رسالة من جهاز جديد) يتوقف في قروب متخطى ويعود بعد الإلغاء', async () => {
    const handler = global.messageEvHandlers.find((h) => h.__pluginTag === 'anti-bot-link');
    assert.ok(handler, 'معالج الرسائل مسجّل');

    const message = {
        key: {
            remoteJid: GID,
            participant: `${MEMBER}:7@s.whatsapp.net`,
            participantAlt: MEMBER_JID,
            fromMe: false,
            id: 'AUTO1',
        },
        message: { conversation: 'مرحبا' },
    };

    protection.setGroupScanSkipped(GID, true, 'قروب');
    botLink.setDeviceBaseline(GID, MEMBER, [0]);
    let { sock, kicks, usyncCalls } = makeSock();
    await handler(sock, message);
    assert.equal(usyncCalls(), 0, 'لا فحص تلقائي في قروب متخطى');
    assert.equal(kicks.length, 0, 'لا طرد تلقائي في قروب متخطى');

    protection.setGroupScanSkipped(GID, false, 'قروب');
    botLink.resetBotLinkRuntime();
    guard.clearDeviceCheckCache();
    ({ sock, kicks } = makeSock());
    botLink.setDeviceBaseline(GID, MEMBER, [0]);
    await handler(sock, message);
    assert.equal(kicks.length, 1, 'عاد الطرد التلقائي بعد إلغاء التخطي');
});
