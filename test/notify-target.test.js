// ══════════════════════════════════════════════════════════════════════════════
//  notify-target.test.js — وجهة الإشعارات: قروب أو رقم خاص + إضافة الرقم للنخبة
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import * as protection from '../accounts/atheer/core/protectionConfig.js';
import * as notifyRouter from '../accounts/atheer/core/notifyRouter.js';
import { resolveAlertTarget } from '../accounts/atheer/core/identity.js';
import * as elitePro from '../accounts/atheer/engine/elite-pro.js';
import notifyPlugin from '../accounts/atheer/plugins/shield/اشعارات.js';

const NUMBER = '213999900001';
const JID = `${NUMBER}@s.whatsapp.net`;

function makeSock() {
    const sent = [];
    return {
        sent,
        sock: {
            user: { id: '213500000000:1@s.whatsapp.net' },
            ev: { on: () => {}, off: () => {} },
            sendMessage: async (jid, content) => {
                sent.push({ jid, ...content });
                return { key: { id: `n${sent.length}` } };
            },
        },
    };
}

const privateMsg = (text) => ({
    key: { remoteJid: '213599999999@s.whatsapp.net', fromMe: false, id: `N${Math.random()}` },
    message: { conversation: text },
});

test.after(() => {
    protection.setNotifyTarget('');
    protection.setNotifyGroup('');
    elitePro.rmElite({ sock: {}, ids: [JID] }).catch(() => {});
});

test('setNotifyTarget يحوّل الرقم إلى @s.whatsapp.net وله الأولوية في التوجيه', async () => {
    protection.setNotifyTarget(NUMBER);
    assert.equal(protection.getNotifyTarget(), JID);
    assert.equal(resolveAlertTarget({}), JID);
    assert.deepEqual(notifyRouter.getAlertTargets({}, '120363400000000099@g.us'), [JID]);

    protection.setNotifyTarget('120363400000000099@g.us');
    assert.equal(protection.getNotifyTarget(), '120363400000000099@g.us');

    protection.setNotifyTarget('');
    assert.equal(protection.getNotifyTarget(), '');
});

test('.اشعارات <رقم> يضبط الوجهة ويضيف الرقم إلى النخبة', async () => {
    const { sock, sent } = makeSock();
    await notifyPlugin.execute({
        sock,
        msg: privateMsg(`.اشعارات ${NUMBER}`),
        args: [NUMBER],
    });

    assert.equal(protection.getNotifyTarget(), JID);
    assert.equal(await elitePro.isElite({ sock, id: JID }), true, 'الرقم أُضيف إلى النخبة');
    assert.match(String(sent.at(-1)?.text || ''), /النخبة/);

    const alerts = [];
    const routedSock = {
        ...sock,
        sendMessage: async (jid, content) => { alerts.push({ jid, text: content.text }); return {}; },
    };
    const result = await notifyRouter.sendRoutedAlert(routedSock, '120363400000000099@g.us', { text: 'ALERT' });
    assert.ok(result.targets.includes(JID));
    assert.ok(alerts.some((a) => a.jid === JID && a.text === 'ALERT'));
});

test('.اشعارات هنا يعيّن القروب الحالي و .اشعارات ايقاف يزيل الوجهة', async () => {
    const { sock, sent } = makeSock();
    const groupJid = '120363400000000099@g.us';
    await notifyPlugin.execute({
        sock,
        msg: { key: { remoteJid: groupJid, fromMe: false }, message: { conversation: '.اشعارات هنا' } },
        args: ['هنا'],
    });
    assert.equal(protection.getNotifyTarget(), groupJid);

    await notifyPlugin.execute({
        sock,
        msg: privateMsg('.اشعارات ايقاف'),
        args: ['ايقاف'],
    });
    assert.equal(protection.getNotifyTarget(), '');
    assert.match(String(sent.at(-1)?.text || ''), /إزالة/);
});
