// ══════════════════════════════════════════════════════════════════════════════
//  update-source.test.js — يمنع تكرار عطل 404 في .تحديث
//  يثبت أن اختيار الحزمة يعتمد على أسماء الأصول الحقيقية لا على تخمين الاسم،
//  وأن مقارنة الإصدارات سليمة (لا تحديث للأسفل ولا إعادة تحميل بلا داعٍ).
// ══════════════════════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';

const src = await import('../accounts/atheer/core/updateSource.js');

const asset = (name) => ({ name, browser_download_url: `https://example.test/${name}` });

test('يختار الحزمة المصدرية الحقيقية بدل تخمين الاسم', () => {
    const assets = [asset('atheer-bot-v2.4.32.zip'), asset('atheer-bot-v2.4.32-ready.zip')];
    const picked = src.pickReleaseAsset(assets, 'v2.4.32');
    assert.equal(picked.name, 'atheer-bot-v2.4.32.zip');
    assert.equal(picked.url, 'https://example.test/atheer-bot-v2.4.32.zip');
});

test('يقبل الأسماء غير القياسية التي كانت تُسبب 404', () => {
    const onlyReady = [asset('atheer-bot-v2.4.41-ready.zip')];
    assert.equal(src.pickReleaseAsset(onlyReady, 'v2.4.41').name, 'atheer-bot-v2.4.41-ready.zip');

    const prefixed = [asset('atheer-bot-2.4.41.zip')];
    assert.equal(src.pickReleaseAsset(prefixed, '2.4.41').name, 'atheer-bot-2.4.41.zip');

    const plain = [asset('v2.4.41.zip')];
    assert.equal(src.pickReleaseAsset(plain, 'v2.4.41').name, 'v2.4.41.zip');
});

test('لا يختار أصلاً من إصدار آخر ولا يرجع شيئاً بلا أصول', () => {
    const other = [asset('atheer-bot-v2.4.10.zip')];
    assert.equal(src.pickReleaseAsset(other, 'v2.4.32'), null);
    assert.equal(src.pickReleaseAsset([], 'v2.4.32'), null);
    assert.equal(src.pickReleaseAsset(null, 'v2.4.32'), null);
});

test('أسماء المرشحات تغطي الصيغتين المصدرية والجاهزة', () => {
    const names = src.releaseAssetCandidates('v2.4.32', '2.4.32');
    assert.ok(names.includes('atheer-bot-v2.4.32.zip'));
    assert.ok(names.includes('atheer-bot-2.4.32.zip'));
    assert.ok(names.includes('atheer-bot-v2.4.32-ready.zip'));
    assert.equal(new Set(names).size, names.length, 'بلا تكرار');
    assert.equal(src.releaseAssetCandidates('v2.4.32', '2.4.32')[0], 'atheer-bot-v2.4.32.zip');
});

test('مقارنة الإصدارات: لا تحديث للأسفل ولا عند التساوي', () => {
    assert.equal(src.compareVersions('2.4.41', '2.4.32'), 1);
    assert.equal(src.compareVersions('2.4.32', '2.4.41'), -1);
    assert.equal(src.compareVersions('v2.4.32', '2.4.32'), 0);
    assert.equal(src.compareVersions('2.5.0', '2.4.99'), 1);
    assert.equal(src.compareVersions('2.4.32', '2.4.32-beta'), 1, 'النهائي أحدث من التجريبي');
    assert.equal(src.isNewerVersion('2.4.32', '2.4.32'), false);
    assert.equal(src.isNewerVersion('2.4.31', '2.4.32'), false, 'لا رجوع للخلف');
    assert.equal(src.isNewerVersion('2.4.41', '2.4.32'), true);
    assert.equal(src.isNewerVersion('', '2.4.32'), false);
});

test('روابط التنزيل تُبنى من الوسم أو من latest', () => {
    assert.equal(
        src.tagDownloadUrl('v2.4.41', 'atheer-bot-v2.4.41.zip'),
        'https://github.com/Aetherdz/atheer-bot/releases/download/v2.4.41/atheer-bot-v2.4.41.zip'
    );
    assert.equal(
        src.latestDownloadUrl('atheer-bot-v2.4.41.zip'),
        'https://github.com/Aetherdz/atheer-bot/releases/latest/download/atheer-bot-v2.4.41.zip'
    );
});
