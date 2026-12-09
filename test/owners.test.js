// ══════════════════════════════════════════════════════════════════════════════
//  owners.test.js — صلاحية الأونر الممنوح (.اونر)
//  يغطي: المنح، المطابقة بـ @s.whatsapp.net و@lid، السحب، والقائمة.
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

const owners = await import('../accounts/atheer/core/owners.js');

function reset() {
    fs.rmSync(DATA_PATH, { force: true });
    owners.reloadOwners();
}

test.after(() => {
    if (backup === null) fs.rmSync(DATA_PATH, { force: true });
    else fs.writeFileSync(DATA_PATH, backup, 'utf8');
    owners.reloadOwners();
});

test.beforeEach(() => reset());

test('normalizeOwnerId يستخرج الرقم الصرف من أي صيغة', () => {
    assert.equal(owners.normalizeOwnerId('213551234567:12@s.whatsapp.net'), '213551234567');
    assert.equal(owners.normalizeOwnerId('213551234567@lid'), '213551234567');
    assert.equal(owners.normalizeOwnerId('+213 551 23 45 67'), '213551234567');
    assert.equal(owners.normalizeOwnerId(''), '');
});

test('addGrantedOwners يمنح ويحفظ في owners.json', () => {
    const res = owners.addGrantedOwners(['213551111111@s.whatsapp.net']);
    assert.equal(res.added.length, 1);
    assert.ok(fs.existsSync(DATA_PATH));

    const saved = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
    assert.deepEqual(saved.owners, ['213551111111@s.whatsapp.net']);
});

test('isGrantedOwner يطابق الرقم نفسه عبر @s.whatsapp.net و@lid', () => {
    owners.addGrantedOwners(['213552222222@lid']);

    assert.equal(owners.isGrantedOwner('213552222222@s.whatsapp.net'), true);
    assert.equal(owners.isGrantedOwner('213552222222:4@s.whatsapp.net'), true);
    assert.equal(owners.isGrantedOwner('213552222222@lid'), true);
    assert.equal(owners.isGrantedOwner('213559999999@s.whatsapp.net'), false);
    assert.equal(owners.isGrantedOwner(''), false);
});

test('المنح المتكرر لا يضيف نسخة ثانية', () => {
    owners.addGrantedOwners(['213553333333@s.whatsapp.net']);
    const again = owners.addGrantedOwners(['213553333333@s.whatsapp.net']);
    assert.equal(again.added.length, 0);
    assert.equal(again.existing.length, 1);
    assert.equal(owners.getGrantedOwners().length, 1);
});

test('منح lid مع الرقم يخزّن الصيغتين ويُعرض الشخص مرة واحدة', () => {
    const lid = '77777777777777@lid';
    const pn = '213553333333@s.whatsapp.net';
    owners.addGrantedOwners([lid, pn], [[lid, pn]]);

    // المطابقة تعمل بأي صيغة تصل بها رسائل الشخص.
    assert.equal(owners.isGrantedOwner(lid), true);
    assert.equal(owners.isGrantedOwner(pn), true);
    // القائمة تعرضه مرة واحدة فقط.
    assert.equal(owners.getGrantedOwners().length, 1);

    // السحب بالرقم يسحب الصيغتين معاً.
    owners.removeGrantedOwners([pn]);
    assert.equal(owners.isGrantedOwner(lid), false);
    assert.equal(owners.isGrantedOwner(pn), false);
    assert.equal(owners.getGrantedOwners().length, 0);
});

test('removeGrantedOwners يسحب الصلاحية ويبلّغ عن غير الموجود', () => {
    owners.addGrantedOwners(['213554444444@s.whatsapp.net']);
    const res = owners.removeGrantedOwners(['213554444444@lid']);
    assert.equal(res.removed.length, 1);
    assert.equal(owners.isGrantedOwner('213554444444@s.whatsapp.net'), false);

    const missing = owners.removeGrantedOwners(['213550000000@s.whatsapp.net']);
    assert.equal(missing.removed.length, 0);
    assert.equal(missing.missing.length, 1);
});

test('reloadOwners يعيد القراءة من الملف بعد تعديل خارجي', () => {
    owners.addGrantedOwners(['213555555555@s.whatsapp.net']);
    fs.writeFileSync(DATA_PATH, JSON.stringify({ owners: ['213556666666@s.whatsapp.net'] }), 'utf8');
    owners.reloadOwners();

    assert.equal(owners.isGrantedOwner('213556666666@s.whatsapp.net'), true);
    assert.equal(owners.isGrantedOwner('213555555555@s.whatsapp.net'), false);
});

test('resolveIdentity يبني منشناً نظيفاً بلا أقواس أو يوزر', async () => {
    const { resolveIdentity } = await import('../accounts/atheer/core/identity.js');
    const info = resolveIdentity('213557777777@s.whatsapp.net', null, { username: 'someone' });
    assert.equal(info.label, '@213557777777');
    assert.ok(!info.label.includes('('));
    assert.ok(!info.label.includes('@someone'));
});
