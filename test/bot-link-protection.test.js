// ══════════════════════════════════════════════════════════════════════════════
//  bot-link-protection.test.js — خط أساس الأجهزة وإعدادات كل قروب
//  يغطي: عدم الطرد الرجعي للقدامى، رصد الجهاز الجديد فقط، وإعدادات القروب.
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

const {
    getBotLinkGroupSettings,
    setBotLinkGroupSetting,
    rememberMembers,
    isSeenMember,
    setDeviceBaseline,
    getDeviceBaseline,
    forgetMember,
    deviceChange,
    resetBotLinkRuntime,
    flushBotLinkState,
    normalizeBotLinkId,
} = await import('../accounts/atheer/core/botLinkProtection.js');
const { reloadProtectionConfig } = await import('../accounts/atheer/core/protectionConfig.js');

test.after(() => {
    // إعادة ملف الحماية كما كان حرفياً ثم تحميله من جديد في الذاكرة.
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
    reloadProtectionConfig();
});

test.beforeEach(() => resetBotLinkRuntime());

test('normalizeBotLinkId يزيل لاحقة الجهاز والرموز غير الرقمية', () => {
    assert.equal(normalizeBotLinkId('213551234567:12@s.whatsapp.net'), '213551234567');
    assert.equal(normalizeBotLinkId('213551234567@lid'), '213551234567');
    assert.equal(normalizeBotLinkId('+213 551 23 45 67'), '213551234567');
    assert.equal(normalizeBotLinkId(''), '');
});

test('getBotLinkGroupSettings يعيد الافتراضيات عندما لا يوجد إعداد للقروب', () => {
    const settings = getBotLinkGroupSettings('120363000000000001@g.us');
    assert.equal(settings.enabled, false);
    assert.equal(settings.kickOnApproval, false);
    assert.equal(settings.kickOnNewDevice, false);
});

test('إعدادات كل قروب مستقلة وتُحفظ في protection.json', () => {
    const gid = '120363000000000002@g.us';
    setBotLinkGroupSetting(gid, 'enabled', true);

    let settings = getBotLinkGroupSettings(gid);
    assert.equal(settings.enabled, true);
    // عند تفعيل الحماية، الخياران يتبعانها افتراضياً.
    assert.equal(settings.kickOnApproval, true);
    assert.equal(settings.kickOnNewDevice, true);

    setBotLinkGroupSetting(gid, 'kickOnApproval', false);
    settings = getBotLinkGroupSettings(gid);
    assert.equal(settings.enabled, true);
    assert.equal(settings.kickOnApproval, false);
    assert.equal(settings.kickOnNewDevice, true);

    // قروب آخر لا يتأثر.
    assert.equal(getBotLinkGroupSettings('120363000000000003@g.us').enabled, false);

    const saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    assert.equal(saved.antiBotLink.groups[gid].enabled, true);
    assert.equal(saved.antiBotLink.groups[gid].kickOnApproval, false);
});

test('setBotLinkGroupSetting يرفض الإعدادات غير المعروفة', () => {
    const gid = '120363000000000004@g.us';
    assert.equal(setBotLinkGroupSetting(gid, 'nonsense', true), false);
    assert.equal(setBotLinkGroupSetting('', 'enabled', true), false);
});

test('أول قراءة لجهاز عضو تُسجَّل كخط أساس ولا تُنتج طرداً', () => {
    const result = deviceChange('120363000000000010@g.us', '213550000001', [0]);
    assert.equal(result.status, 'baseline');
    assert.deepEqual(result.added, []);
    assert.deepEqual(getDeviceBaseline('120363000000000010@g.us', '213550000001'), []);
});

test('عضو قديم وجهازه القديم لا يُرصد كجهاز جديد (لا طرد رجعي)', () => {
    const gid = '120363000000000011@g.us';
    const member = '213550000002';

    // حالة العضو وقت التفعيل: هاتف رئيسي + جهاز مرتبط قديم (4).
    assert.equal(deviceChange(gid, member, [0, 4]).status, 'baseline');
    // بعد التفعيل، نفس الأجهزة كما هي.
    assert.equal(deviceChange(gid, member, [0, 4]).status, 'ok');
    assert.equal(deviceChange(gid, member, [4]).status, 'ok');
});

test('ربط جهاز جديد بعد خط الأساس يُرصد مرة واحدة فقط', () => {
    const gid = '120363000000000012@g.us';
    const member = '213550000003';

    deviceChange(gid, member, [0]);
    const first = deviceChange(gid, member, [0, 7]);
    assert.equal(first.status, 'new_device');
    assert.deepEqual(first.added, [7]);

    // نفس الجهاز لا يُرصد مرتين.
    assert.equal(deviceChange(gid, member, [0, 7]).status, 'ok');
    // جهاز ثالث جديد يُرصد وحده.
    const second = deviceChange(gid, member, [0, 7, 11]);
    assert.equal(second.status, 'new_device');
    assert.deepEqual(second.added, [11]);
});

test('setDeviceBaseline يتجاهل الهاتف الرئيسي ويحفظ الأجهزة المرتبطة', () => {
    const gid = '120363000000000013@g.us';
    assert.deepEqual(setDeviceBaseline(gid, '213550000004@s.whatsapp.net', [0, 3, 9]), [3, 9]);
    assert.deepEqual(getDeviceBaseline(gid, '213550000004'), [3, 9]);
    // لا يُرصد الطرد لأجهزة موجودة مسبقاً في الخط.
    assert.equal(deviceChange(gid, '213550000004', [0, 3, 9]).status, 'ok');
});

test('rememberMembers / forgetMember يتتبعان الأعضاء الموجودين', () => {
    const gid = '120363000000000014@g.us';
    rememberMembers(gid, ['213550000005@s.whatsapp.net', '213550000006@lid']);
    assert.equal(isSeenMember(gid, '213550000005'), true);
    assert.equal(isSeenMember(gid, '213550000099'), false);

    setDeviceBaseline(gid, '213550000005', [2]);
    forgetMember(gid, '213550000005');
    assert.equal(isSeenMember(gid, '213550000005'), false);
    assert.equal(getDeviceBaseline(gid, '213550000005'), null);
});

test('خط الأساس يبقى بعد إعادة التشغيل (يُحفظ على القرص)', async () => {
    const gid = '120363000000000016@g.us';
    setDeviceBaseline(gid, '213550000008', [4, 9]);
    flushBotLinkState();

    // وحدة جديدة تقرأ الملف كأن البوت أُعيد تشغيله.
    const fresh = await import('../accounts/atheer/core/botLinkProtection.js?restart=1');
    assert.deepEqual(fresh.getDeviceBaseline(gid, '213550000008'), [4, 9]);
    assert.equal(fresh.deviceChange(gid, '213550000008', [4, 9, 12]).status, 'new_device');
    fresh.resetBotLinkRuntime();
});

test('resetBotLinkRuntime يفرّغ خط الأساس بالكامل', () => {
    const gid = '120363000000000015@g.us';
    deviceChange(gid, '213550000007', [5]);
    resetBotLinkRuntime();
    assert.equal(getDeviceBaseline(gid, '213550000007'), null);
    assert.equal(isSeenMember(gid, '213550000007'), false);
});
