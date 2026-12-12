// ══════════════════════════════════════════════════════════════════════════════
//  mode.test.js — مفتاح وضع النخبة (.وضع on/off)
//  يغطي: القراءة/الكتابة في config.js، الردود، ومنع غير النخبة من التبديل.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'config.js');
const originalRaw = fs.readFileSync(CONFIG_PATH, 'utf8');

const { default: plugin } = await import('../accounts/atheer/plugins/system/وضع.js');

function modeInFile() {
    const m = fs.readFileSync(CONFIG_PATH, 'utf8').match(/mode:\s*['"](on|off)['"]/);
    return m ? m[1] : null;
}

function makeSock(isElite = false) {
    const sent = [];
    return {
        sent,
        sock: {
            isElite: async () => isElite,
            sendMessage: async (jid, content) => { sent.push(content); return {}; },
        },
    };
}

const msgFromMe = (text = '.وضع') => ({
    key: { remoteJid: '120363000000000001@g.us', participant: '213500000000@s.whatsapp.net', fromMe: true },
    message: { conversation: text },
});

const msgFromUser = (text = '.وضع on') => ({
    key: { remoteJid: '120363000000000001@g.us', participant: '213599999999@s.whatsapp.net', fromMe: false },
    message: { conversation: text },
});

test.after(() => {
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
});

test.beforeEach(() => {
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
});

test('.وضع on يفعّل وضع النخبة ويكتبه في config.js', async () => {
    const { sock, sent } = makeSock();
    await plugin.execute({ sock, msg: msgFromMe(), args: ['on'], sender: { pn: '213500000000@s.whatsapp.net' } });
    assert.equal(modeInFile(), 'on');
    assert.match(String(sent[0].text), /يتجاهل أوامر أي شخص خارج قائمة النخبة/);
});

test('.وضع off يعيد فتح الأوامر للجميع', async () => {

    const { sock, sent } = makeSock();
    await plugin.execute({ sock, msg: msgFromMe(), args: ['off'], sender: { pn: '213500000000@s.whatsapp.net' } });
    assert.equal(modeInFile(), 'off');
    assert.match(String(sent[0].text), /يستطيع استخدام الأوامر الآن/);
});

test('.وضع يعرض الحالة الحالية بدون تعديل', async () => {
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
    const { sock, sent } = makeSock();
    await plugin.execute({ sock, msg: msgFromMe(), args: [], sender: { pn: '213500000000@s.whatsapp.net' } });
    // الافتراضي في config.js هو on (النخبة فقط).
    assert.equal(modeInFile(), 'on');
    assert.match(String(sent[0].text), /النخبة فقط/);
});

test('غير النخبة لا يستطيع تغيير الوضع', async () => {
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
    const { sock, sent } = makeSock(false);
    await plugin.execute({ sock, msg: msgFromUser(), args: ['off'], sender: { pn: '213599999999@s.whatsapp.net' } });
    assert.equal(modeInFile(), 'on');
    assert.match(String(sent[0].text), /للنخبة فقط/);
});
