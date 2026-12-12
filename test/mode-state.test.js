// ══════════════════════════════════════════════════════════════════════════════
//  mode-state.test.js — القراءة المباشرة لمفتاح وضع النخبة من config.js
//  يضمن أن .وضع on/off يسري فوراً بلا كاش (وإلا يرد البوت على غير النخبة).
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

const { isEliteModeOn, isBotEnabled, readConfigFlag } = await import('../accounts/atheer/core/modeState.js');

const writeMode = (value) => {
    fs.writeFileSync(CONFIG_PATH, fs.readFileSync(CONFIG_PATH, 'utf8').replace(/(mode:\s*['"])(on|off)(['"])/, `$1${value}$3`), 'utf8');
};

test.after(() => fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8'));
test.beforeEach(() => fs.writeFileSync(CONFIG_PATH, originalRaw, 'utf8'));

test('isEliteModeOn يقرأ التغيير فوراً دون أي كاش', () => {
    // الافتراضي في config.js: وضع النخبة مفعّل (البوت للنخبة فقط).
    assert.match(originalRaw, /mode:\s*['"]on['"]/);

    writeMode('on');
    assert.equal(isEliteModeOn(), true);

    writeMode('off');
    assert.equal(isEliteModeOn(), false);

    writeMode('on');
    assert.equal(isEliteModeOn(), true);
});

test('isBotEnabled يقرأ bot: on/off مباشرة', () => {
    assert.equal(isBotEnabled(), true);

    fs.writeFileSync(CONFIG_PATH, fs.readFileSync(CONFIG_PATH, 'utf8').replace(/(bot:\s*['"])(on|off)(['"])/, '$1off$3'), 'utf8');
    assert.equal(isBotEnabled(), false);
});

test('readConfigFlag يرجع القيمة الافتراضية عند غياب المفتاح', () => {
    assert.equal(readConfigFlag('لا_يوجد_مفتاح', 'off'), 'off');
});
