// ══════════════════════════════════════════════════════════════════════════════
//  owner-grant.test.js — .اونر: المنح بالردّ، مطابقة pn/lid، السحب، والقائمة
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DATA_PATH = path.join(ROOT, 'accounts', 'atheer', 'core', 'data', 'owners.json');
const backup = fs.existsSync(DATA_PATH) ? fs.readFileSync(DATA_PATH, 'utf8') : null;

const { default: plugin } = await import('../accounts/atheer/plugins/system/اونر.js');
const owners = await import('../accounts/atheer/core/owners.js');

const CHAT = '120363555555555555@g.us';
const OWNER = '213500000000@s.whatsapp.net';
const TARGET_PN = '213512345678@s.whatsapp.net';
const TARGET_LID = '99887766554433@lid';

function makeSock() {
    const sent = [];
    return {
        sent,
        sock: {
            user: { id: '213500000000:1@s.whatsapp.net' },
            sendMessage: async (jid, content) => { sent.push(content); return {}; },
            onWhatsApp: async () => [{ jid: TARGET_PN, lid: TARGET_LID, phoneNumber: '213512345678' }],
        },
    };
}

function ownerMsg(text, ctx = {}) {
    return {
        key: { remoteJid: CHAT, participant: OWNER, participantAlt: OWNER, fromMe: true },
        message: { extendedTextMessage: { text, contextInfo: ctx } },
        pushName: 'owner',
    };
}

test.after(() => {
    if (backup === null) fs.rmSync(DATA_PATH, { force: true });
    else fs.writeFileSync(DATA_PATH, backup, 'utf8');
    owners.reloadOwners();
});

test.beforeEach(() => {
    fs.rmSync(DATA_PATH, { force: true });
    owners.reloadOwners();
});

test('.اونر بالردّ يمنح كل صيغ المعرّف (pn + lid)', async () => {
    const { sock, sent } = makeSock();
    await plugin.execute({
        sock,
        msg: ownerMsg('.اونر', { participant: TARGET_LID, quotedMessage: { conversation: 'hi' } }),
        args: [],
        sender: { pn: OWNER, lid: OWNER },
    });

    assert.equal(sent.length, 1);
    assert.match(String(sent[0].text), /تم منح الأونر/);
    assert.equal(owners.isGrantedOwner(TARGET_LID), true);
    assert.equal(owners.isGrantedOwner(TARGET_PN), true);
    assert.equal(owners.isGrantedOwner('213512345678@s.whatsapp.net'), true);
});

test('.اونر يمنح بالمنشن أيضاً', async () => {
    const { sock } = makeSock();
    await plugin.execute({
        sock,
        msg: ownerMsg('.اونر', { mentionedJid: [TARGET_PN] }),
        args: [],
        sender: { pn: OWNER },
    });
    assert.equal(owners.isGrantedOwner(TARGET_PN), true);
});

test('.اونر قائمة يعرض الممنوحين بمنشن', async () => {
    const { sock, sent } = makeSock();
    await plugin.execute({ sock, msg: ownerMsg('.اونر', { participant: TARGET_PN }), args: [], sender: { pn: OWNER } });
    await plugin.execute({ sock, msg: ownerMsg('.اونر قائمة'), args: ['قائمة'], sender: { pn: OWNER } });

    const listCard = sent.at(-1);
    assert.match(String(listCard.text), /الأونر الممنوحون/);
    assert.ok(Array.isArray(listCard.mentions) && listCard.mentions.length >= 1);
});

test('.اونر ازالة يسحب كل الصيغ', async () => {
    const { sock } = makeSock();
    await plugin.execute({ sock, msg: ownerMsg('.اونر', { participant: TARGET_PN }), args: [], sender: { pn: OWNER } });
    assert.equal(owners.isGrantedOwner(TARGET_PN), true);

    await plugin.execute({
        sock,
        msg: ownerMsg('.اونر ازالة', { participant: TARGET_LID }),
        args: ['ازالة'],
        sender: { pn: OWNER },
    });
    assert.equal(owners.isGrantedOwner(TARGET_PN), false);
    assert.equal(owners.isGrantedOwner(TARGET_LID), false);
});

function makeSockNoLookup() {
    const sent = [];
    return {
        sent,
        sock: {
            user: { id: '213500000000:1@s.whatsapp.net' },
            sendMessage: async (jid, content) => { sent.push(content); return {}; },
            // لا نتيجة: العضو لا يظهر رقمه إطلاقاً (لديه @lid فقط).
            onWhatsApp: async () => null,
        },
    };
}

test('منح عضو لا يظهر رقمه (@lid فقط) بالردّ', async () => {
    const { sock } = makeSockNoLookup();
    const LID = '11112222333344@lid';

    await plugin.execute({
        sock,
        msg: ownerMsg('.اونر', { participant: LID }),
        args: [],
        sender: { pn: OWNER },
    });

    assert.equal(owners.isGrantedOwner(LID), true);
    // المطابقة تعمل بأي صيغة تحمل نفس الأرقام.
    assert.equal(owners.isGrantedOwner('11112222333344@s.whatsapp.net'), true);
    // وتظهر في القائمة مرة واحدة.
    assert.equal(owners.getGrantedOwners().filter((j) => j.includes('11112222333344')).length, 1);

    // السحب بالـ lid نفسه.
    await plugin.execute({
        sock,
        msg: ownerMsg('.اونر ازالة', { participant: LID }),
        args: ['ازالة'],
        sender: { pn: OWNER },
    });
    assert.equal(owners.isGrantedOwner(LID), false);
});

test('غير المصرّح له يُتجاهل بصمت', async () => {
    const { sock, sent } = makeSock();
    await plugin.execute({
        sock,
        msg: {
            key: { remoteJid: CHAT, participant: '213599999999@s.whatsapp.net', fromMe: false },
            message: { extendedTextMessage: { text: '.اونر', contextInfo: { participant: TARGET_PN } } },
        },
        args: [],
        sender: { pn: '213599999999@s.whatsapp.net' },
    });
    assert.equal(sent.length, 0);
    assert.equal(owners.isGrantedOwner(TARGET_PN), false);
});
