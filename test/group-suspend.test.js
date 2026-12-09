// ══════════════════════════════════════════════════════════════════════════════
//  group-suspend.test.js — تخصيص القروب الكامل + الإيقاف الكلي (بلاك ليست)
//  يغطي: إيقاف كل أقسام الحماية لقروب واحد دون غيره، والرجوع عنها،
//  واحترام الإعدادات لكل قروب على حدة.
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

const pc = await import('../accounts/atheer/core/protectionConfig.js');

const GID = '120363111111111111@g.us';
const OTHER = '120363222222222222@g.us';

test.after(() => {
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
    pc.reloadProtectionConfig();
});

test.beforeEach(() => {
    fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8');
    pc.reloadProtectionConfig();
});

test('الإيقاف الكلي يوقف كل الأقسام لهذا القروب فقط', () => {
    pc.setGroupAntiLink(OTHER, true);
    pc.setGroupAntiContact(OTHER, true);
    pc.setGroupAntiSpam(OTHER, true);
    pc.setGroupAntiStatus(OTHER, true);
    pc.setGroupAntiBotLink(OTHER, true);
    pc.setGroupJoinGuard(OTHER, { enabled: true, rejectLinkedRequests: true });

    pc.setGroupProtectionSuspended(GID, true);
    assert.equal(pc.isGroupProtectionSuspended(GID), true);

    assert.equal(pc.isAntiLinkEnabledForGroup(GID), false);
    assert.equal(pc.isAntiContactEnabledForGroup(GID), false);
    assert.equal(pc.isAntiSpamEnabledForGroup(GID), false);
    assert.equal(pc.isAntiStatusEnabledForGroup(GID), false);
    assert.equal(pc.isAntiBotLinkEnabledForGroup(GID), false);
    assert.equal(pc.getJoinGuardForGroup(GID).enabled, false);

    // القروب الآخر غير متأثر.
    assert.equal(pc.isAntiLinkEnabledForGroup(OTHER), true);
    assert.equal(pc.isAntiContactEnabledForGroup(OTHER), true);
    assert.equal(pc.isAntiSpamEnabledForGroup(OTHER), true);
    assert.equal(pc.isAntiStatusEnabledForGroup(OTHER), true);
    assert.equal(pc.isAntiBotLinkEnabledForGroup(OTHER), true);
    assert.equal(pc.getJoinGuardForGroup(OTHER).enabled, true);
});

test('رفع الإيقاف يعيد الإعدادات السابقة كما كانت', () => {
    pc.setGroupAntiLink(GID, true);
    pc.setGroupJoinGuard(GID, { enabled: true, rejectLinkedRequests: true });
    pc.setGroupProtectionSuspended(GID, true);

    pc.setGroupProtectionSuspended(GID, false);
    assert.equal(pc.isGroupProtectionSuspended(GID), false);
    assert.equal(pc.isAntiLinkEnabledForGroup(GID), true);
    assert.equal(pc.getJoinGuardForGroup(GID).rejectLinkedRequests, true);
});

test('تخصيص قروب لا يغيّر القروب الآخر', () => {
    pc.setGroupAntiLink(GID, false);
    pc.setGroupAntiLink(OTHER, true);
    assert.equal(pc.isAntiLinkEnabledForGroup(GID), false);
    assert.equal(pc.isAntiLinkEnabledForGroup(OTHER), true);

    pc.setGroupAntiSpam(GID, true);
    assert.equal(pc.isAntiSpamEnabledForGroup(GID), true);
    assert.equal(pc.isAntiSpamEnabledForGroup(OTHER), false);
});

test('getJoinGuardForGroup يدعم رفض أصحاب الأجهزة لكل قروب', () => {
    pc.setGroupJoinGuard(GID, { rejectLinkedRequests: true });
    assert.equal(pc.getJoinGuardForGroup(GID).rejectLinkedRequests, true);
    assert.equal(pc.getJoinGuardForGroup(OTHER).rejectLinkedRequests, false);
});
