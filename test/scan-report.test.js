// ══════════════════════════════════════════════════════════════════════════════
//  scan-report.test.js — .كشف: رسالة نتيجة واحدة فقط (لا نسخة مكررة)
//  كان البلوجين يعدّل رسالة التحميل بالنتيجة ثم يرسل نسخة ثانية بالمنشن،
//  فيصل المستخدم بطاقتان متطابقتان. الآن: حذف رسالة التحميل ثم رسالة واحدة
//  بالمنشن، أو تعديلها إن تعذّر الحذف — بلا أي تكرار.
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

const { default: scanPlugin } = await import('../accounts/atheer/plugins/shield/فحص-قروب.js');
const { startAtheerLoader } = await import('../accounts/atheer/core/ui.js');

const GROUP = '120363400000000077@g.us';
const MEMBER = '213511111111@s.whatsapp.net';
const CHAT = '213500000000@s.whatsapp.net';

function makeSock({ failDelete = false } = {}) {
    const sent = [];
    const sock = {
        user: { id: '213500000000:1@s.whatsapp.net' },
        sendMessage: async (jid, content) => {
            if (content?.delete) {
                if (failDelete) throw new Error('cannot delete');
                sent.push({ jid, delete: content.delete });
            } else {
                sent.push({ jid, ...content });
            }
            return { key: { id: `m${sent.length}` } };
        },
        groupMetadata: async (jid) => ({
            id: jid,
            subject: 'قروب الفحص',
            participants: [{ id: MEMBER, phoneNumber: MEMBER, admin: null }],
        }),
        getUSyncDevices: async (jids) => jids.map((jid, i) => ({ jid, device: i + 1 })),
    };
    return { sock, sent };
}

const msg = { key: { remoteJid: CHAT, participant: CHAT, fromMe: true, id: 'S1' }, message: { conversation: `.كشف ${GROUP}` } };

const finals = (sent) => sent.filter((m) => String(m.text || '').includes('أصحاب الأجهزة المرتبطة'));

test('.كشف يرسل نتيجة واحدة فقط بأسماء مقروءة في الخاص (لا نسخة مكررة)', async () => {
    const { sock, sent } = makeSock();

    await scanPlugin.execute({ sock, msg, args: [GROUP] });

    const results = finals(sent);
    assert.equal(results.length, 1, 'بطاقة نتيجة واحدة فقط');
    assert.equal(results[0].jid, CHAT, 'الرد يبقى في الخاص');
    // البطاقة في الخاص: لا منشن أخضر لطرف ثالث، فيظهر الرقم مقروءاً بلا @.
    assert.ok(String(results[0].text).includes('+213511111111'), 'رقم العضو ظاهر');
    assert.ok(!String(results[0].text).includes('@213511111111'), 'لا @ خام في الخاص');
    assert.ok(!Array.isArray(results[0].mentions) || results[0].mentions.length === 0, 'لا منشنات في الخاص');
    // لا منشن في الخاص، فتُعدَّل رسالة التحميل نفسها بلا نسخة ثانية.
    assert.ok(results[0].edit, 'تُعدَّل رسالة التحميل بالنتيجة');
    assert.equal(finals(sent).length, 1, 'لا نسخة مكررة');
});

test('.كشف بلا صلاحية حذف: يعدّل نفس الرسالة بلا نسخة ثانية', async () => {
    const { sock, sent } = makeSock({ failDelete: true });

    await scanPlugin.execute({ sock, msg, args: [GROUP] });

    const results = finals(sent);
    assert.equal(results.length, 1, 'لا يُرسل إلا نص نهائي واحد');
    assert.ok(results[0].edit, 'يُعدّل رسالة التحميل نفسها');
    assert.ok(String(results[0].text).includes('+213511111111'), 'رقم العضو ظاهر');
    assert.ok(!Array.isArray(results[0].mentions) || results[0].mentions.length === 0, 'لا منشنات في الخاص');
});

test('.كشف يعدّ الأجهزة المرتبطة فقط ويستبعد الهاتف الرئيسي', async () => {
    const { sock, sent } = makeSock();
    sock.getUSyncDevices = async (jids) => {
        const out = [];
        for (const jid of jids) {
            const user = String(jid).split('@')[0].split(':')[0];
            out.push({ user, jid: `${user}:0@s.whatsapp.net`, device: 0 });
            out.push({ user, jid: `${user}:5@s.whatsapp.net`, device: 5 });
            out.push({ user, jid: `${user}:9@s.whatsapp.net`, device: 9 });
        }
        return out;
    };

    await scanPlugin.execute({ sock, msg, args: [GROUP] });

    const results = finals(sent);
    assert.equal(results.length, 1);
    assert.ok(String(results[0].text).includes('2 جهاز'), 'عداد الأجهزة = جهازان مرتبطان (5 و9)');
    assert.ok(!String(results[0].text).includes('0 جهاز'), 'الهاتف الرئيسي لا يُحتسب رابطاً');
});

test('startAtheerLoader.finish يدعم المنشن في رسالة واحدة', async () => {
    const { sock, sent } = makeSock({ failDelete: true });
    const loader = await startAtheerLoader(sock, CHAT, 'عنوان', 'تفصيل', null, 20);
    await loader.finish('نتيجة', 'الجسم', { mentions: [MEMBER] });

    const edited = sent.filter((m) => m.edit);
    assert.equal(edited.length, 1, 'تعديل واحد لرسالة التحميل');
    assert.deepEqual(edited[0].mentions, [MEMBER]);
    assert.ok(String(edited[0].text).includes('نتيجة'));
});
