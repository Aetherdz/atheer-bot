// ══════════════════════════════════════════════════════════════════════════════
//  group-tune.test.js — .ضبط: تخصيص حماية القروب من داخل القروب بالأزرار
//  يغطي: بطاقة الأزرار، تبديل الأقسام، عزل كل قروب عن الآخر، والإيقاف الكلي.
//  يتحقق أيضاً أن معرّفات الأزرار أوامر كاملة (تعمل عبر مسار الرسائل العادي).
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

const { default: plugin } = await import('../accounts/atheer/plugins/system/ضبط.js');
const pc = await import('../accounts/atheer/core/protectionConfig.js');
const { extractMessageInput } = await import('../accounts/atheer/core/ui.js');

const GID = '120363333333333333@g.us';
const OTHER = '120363444444444444@g.us';

function makeSock() {
    const sent = [];
    return {
        sent,
        sock: {
            user: { id: '213500000000:1@s.whatsapp.net' },
            sendMessage: async (jid, content) => { sent.push({ jid, ...content }); return {}; },
            groupMetadata: async () => ({ id: GID, subject: 'قروب الضبط', participants: [] }),
        },
    };
}

const msgFor = (gid = GID, text = '.ضبط') => ({
    key: { remoteJid: gid, participant: '213511111111@s.whatsapp.net' },
    message: { conversation: text },
});

test.after(() => {
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
    pc.reloadProtectionConfig();
});

test.beforeEach(() => {
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
    pc.reloadProtectionConfig();
});

test('.ضبط بلا وسائط يرسل بطاقة بأزرار كل الأقسام', async () => {
    const { sock, sent } = makeSock();
    await plugin.execute({ sock, msg: msgFor(), args: [] });

    assert.equal(sent.length, 1);
    const card = sent[0];
    assert.match(String(card.text), /تخصيص حماية هذا القروب/);
    assert.match(String(card.text), /قروب الضبط/);
    assert.ok(Array.isArray(card.interactiveButtons) && card.interactiveButtons.length > 0);
});

test('أزرار البطاقة تحمل أوامر كاملة تُقرأ من ضغطة الزر', async () => {
    const { sock, sent } = makeSock();
    await plugin.execute({ sock, msg: msgFor(), args: [] });

    const selectBtn = sent[0].interactiveButtons.find((b) => b.name === 'single_select');
    assert.ok(selectBtn, 'زر الأقسام يجب أن يكون single_select');
    const sections = JSON.parse(selectBtn.buttonParamsJson).sections;
    const rows = sections[0].rows;
    assert.equal(rows.length, 10);
    assert.ok(rows.every((row) => String(row.id).startsWith('.ضبط')));

    // ضغطة الزر تصل كرسالة تفاعلية، فيستخرجها المحرك كنص أمر كامل.
    const pressed = extractMessageInput({
        message: {
            interactiveResponseMessage: {
                nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: '.ضبط 4' }) },
            },
        },
    });
    assert.equal(pressed, '.ضبط 4');
});

test('التبديل يخص هذا القروب ولا يمس غيره', async () => {
    pc.setGroupAntiLink(OTHER, true);
    const { sock } = makeSock();

    const before = pc.isAntiLinkEnabledForGroup(GID);

    await plugin.execute({ sock, msg: msgFor(), args: ['4'] });
    assert.equal(pc.isAntiLinkEnabledForGroup(GID), !before);
    assert.equal(pc.isAntiLinkEnabledForGroup(OTHER), true);

    await plugin.execute({ sock, msg: msgFor(), args: ['4'] });
    assert.equal(pc.isAntiLinkEnabledForGroup(GID), before);
    assert.equal(pc.isAntiLinkEnabledForGroup(OTHER), true);
});

test('إيقاف كل الحماية ثم استئنافها يعيد الإعدادات السابقة', async () => {
    pc.setGroupAntiSpam(GID, true);
    pc.setGroupAntiContact(GID, true);
    const { sock } = makeSock();

    await plugin.execute({ sock, msg: msgFor(), args: ['10'] });
    assert.equal(pc.isGroupProtectionSuspended(GID), true);
    assert.equal(pc.isAntiSpamEnabledForGroup(GID), false);
    assert.equal(pc.isAntiContactEnabledForGroup(GID), false);

    await plugin.execute({ sock, msg: msgFor(), args: ['10'] });
    assert.equal(pc.isGroupProtectionSuspended(GID), false);
    assert.equal(pc.isAntiSpamEnabledForGroup(GID), true);
    assert.equal(pc.isAntiContactEnabledForGroup(GID), true);
});

test('تفعيل قسم يرفع الإيقاف الكلي تلقائياً', async () => {
    pc.setGroupProtectionSuspended(GID, true);
    const { sock } = makeSock();

    await plugin.execute({ sock, msg: msgFor(), args: ['7'] });
    assert.equal(pc.isGroupProtectionSuspended(GID), false);
    assert.equal(pc.isAntiStatusEnabledForGroup(GID), true);
});

test('.ضبط في الخاص يرفض بأدب', async () => {
    const { sock, sent } = makeSock();
    await plugin.execute({ sock, msg: msgFor('213511111111@s.whatsapp.net'), args: [] });

    assert.equal(sent.length, 1);
    assert.match(String(sent[0].text), /داخل القروب فقط/);
});
