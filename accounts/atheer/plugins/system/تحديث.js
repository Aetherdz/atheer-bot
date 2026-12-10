// ══════════════════════════════════════════════════════════════════════════════
//  تحديث.js — فحص وتحديث بوت أثير تلقائياً من GitHub Releases (Atheer v2.4.34)
//  - يعمل لكل من التثبيت بـ git clone والتثبيت عبر ZIP / install.sh
//  - يحفظ الجلسة (ملف_الاتصال) والإعدادات والنخبة و node_modules بالكامل
//  - لا يخمّن اسم الحزمة: يقرأ أصول الإصدار الحقيقية ويجرّب المرشحات بـ Range
//  - يتحقق من إصدار الأرشيف قبل تطبيقه، فلا تحديث ناقص ولا رجوع للخلف
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { exec } from 'child_process';
import { promisify } from 'util';
import axios from 'axios';
import {
    startAtheerLoader,
    progressBar,
    quickButton,
    SITE_BUTTON,
    sendInteractiveCard,
} from '../../core/ui.js';
import {
    RELEASE_WEB_LATEST,
    RAW_PACKAGE_URL,
    RELEASE_API,
    pickReleaseAsset,
    releaseAssetCandidates,
    tagDownloadUrl,
    latestDownloadUrl,
    bareVersion,
    isNewerVersion,
} from '../../core/updateSource.js';

const execAsync = promisify(exec);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../../../../');

const WEB_LATEST = RELEASE_WEB_LATEST;
const RAW_PACKAGE = RAW_PACKAGE_URL;
const API_LATEST = RELEASE_API;

// المسارات المحمية التي لا تُستبدل أبداً أثناء التحديث عبر ZIP
const PRESERVE_PATHS = new Set([
    'ملف_الاتصال',
    'node_modules',
    '.git',
    'accounts/acc.txt',
    'accounts/atheer/core/config.js',
    'accounts/atheer/core/data',
    'accounts/atheer/engine/elite-pro.json',
]);

const Atheer = {
    command:     ['تحديث', 'update'],
    description: 'يفحص وجود إصدار أحدث لبوت أثير ويحدّثه تلقائياً',
    elite:       'on',
    group:       false,
    prv:         false,
    lock:        'off',
};

function getLocalVersion() {
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
        return String(pkg.version || '2.3.0').replace(/^v/, '');
    } catch {
        return '2.3.0';
    }
}

/** يجرّب رابطاً بطلب بايت واحد: 200/206 يعني موجود، وأي خطأ يعني غير موجود. */
async function urlExists(url) {
    if (!url) return false;
    try {
        const res = await axios.get(url, {
            timeout: 12_000,
            maxRedirects: 5,
            responseType: 'arraybuffer',
            headers: { 'User-Agent': 'Atheer-Bot', Range: 'bytes=0-0' },
            validateStatus: (s) => s >= 200 && s < 400,
        });
        return Boolean(res?.status);
    } catch {
        return false;
    }
}

/**
 * يجلب بيانات آخر إصدار: الوسم والنسخة و(إن أمكن) قائمة الأصول الحقيقية.
 * كل مصدر مستقل: فشل أحدهما لا يُفشل الآخر.
 */
async function fetchLatestRelease() {
    let tag = '';
    let ver = '';
    let assets = [];

    // 1) إعادة توجيه صفحة Releases (بلا حد 60/ساعة).
    try {
        const res = await axios.get(WEB_LATEST, {
            timeout: 12_000,
            maxRedirects: 5,
            headers: { 'User-Agent': 'Mozilla/5.0 Atheer-Bot' },
            validateStatus: (s) => s >= 200 && s < 400,
        });
        const finalUrl = String(res?.request?.res?.responseUrl || '');
        const match = finalUrl.match(/\/releases\/tag\/(v?[\d.]+(?:-[\w.]+)?)/i);
        if (match) {
            tag = match[1].startsWith('v') ? match[1] : `v${match[1]}`;
            ver = bareVersion(tag);
        }
    } catch {}

    // 2) وسم الإصدار من الـ API مع أسماء الأصول الحقيقية (المصدر الأدق).
    try {
        const res = await axios.get(API_LATEST, {
            timeout: 12_000,
            headers: { 'User-Agent': 'Atheer-Bot', Accept: 'application/vnd.github+json' },
        });
        const apiTag = String(res?.data?.tag_name || '').trim();
        if (apiTag) {
            tag = apiTag.startsWith('v') ? apiTag : `v${apiTag}`;
            ver = bareVersion(tag);
        }
        if (Array.isArray(res?.data?.assets)) assets = res.data.assets;
    } catch {}

    // 3) النسخة من package.json على main (احتياط أخير للنسخة).
    if (!ver) {
        try {
            const res = await axios.get(RAW_PACKAGE, {
                timeout: 10_000,
                headers: { 'User-Agent': 'Mozilla/5.0 Atheer-Bot' },
            });
            ver = bareVersion(res?.data?.version || '');
            if (ver && !tag) tag = `v${ver}`;
        } catch {}
    }

    return { tag, ver, assets, zipUrl: '' };
}

/** يحدد رابط الحزمة الفعلي: أصل حقيقي من الـ API، ثم مرشحات مُتحقَّق منها. */
async function resolveZipUrl({ tag, ver, assets }) {
    const picked = pickReleaseAsset(assets, tag, ver);
    if (picked?.url) return picked.url;

    const names = releaseAssetCandidates(tag, ver);
    // أحدث إصدار أولاً (لا يعتمد على صياغة الوسم)، ثم الوسم الحرفي.
    for (const base of ['latest', 'tag']) {
        for (const name of names) {
            const url = base === 'latest' ? latestDownloadUrl(name) : tagDownloadUrl(tag, name);
            if (await urlExists(url)) return url;
        }
    }
    return '';
}

function shouldPreserve(relPosix) {
    for (const p of PRESERVE_PATHS) {
        if (relPosix === p || relPosix.startsWith(p + '/')) return true;
    }
    return false;
}

function copyUpdateFiles(srcBase, dstBase, relPrefix = '') {
    const entries = fs.readdirSync(srcBase, { withFileTypes: true });
    for (const ent of entries) {
        const relPosix = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
        if (shouldPreserve(relPosix)) continue;
        const srcPath = path.join(srcBase, ent.name);
        const dstPath = path.join(dstBase, ent.name);
        if (ent.isDirectory()) {
            fs.mkdirSync(dstPath, { recursive: true });
            copyUpdateFiles(srcPath, dstPath, relPosix);
        } else if (ent.isFile()) {
            fs.mkdirSync(path.dirname(dstPath), { recursive: true });
            fs.copyFileSync(srcPath, dstPath);
        }
    }
}

async function applyZipUpdate(zipUrl, loader, expectedVer = '') {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atheer-upd-'));
    const zipFile = path.join(tmpDir, 'update.zip');
    const extractDir = path.join(tmpDir, 'out');
    fs.mkdirSync(extractDir, { recursive: true });

    try {
        await loader.update(45, 'جاري تحميل ملف التحديث...');
        let resp;
        try {
            resp = await axios.get(zipUrl, {
                responseType: 'arraybuffer',
                timeout: 60_000,
                maxContentLength: 200 * 1024 * 1024,
                headers: { 'User-Agent': 'Atheer-Bot' },
            });
        } catch (err) {
            const status = err?.response?.status;
            throw new Error(status === 404
                ? 'ملف التحديث غير موجود في هذا الإصدار على GitHub (404).'
                : `تعذر تحميل ملف التحديث (${status || err?.code || 'شبكة'}).`);
        }
        const buf = Buffer.from(resp.data);
        if (!buf.length) throw new Error('ملف التحديث فارغ.');
        fs.writeFileSync(zipFile, buf);

        await loader.update(65, 'جاري فك الضغط وتطبيق التحديث...');
        try {
            await execAsync(`unzip -oq "${zipFile}" -d "${extractDir}"`, { timeout: 60_000 });
        } catch {
            await execAsync(`python3 -m zipfile -e "${zipFile}" "${extractDir}"`, { timeout: 60_000 });
        }

        // تحديد الجذر الحقيقي داخل الأرشيف (مثلاً atheer-bot/)
        const topEntries = fs.readdirSync(extractDir, { withFileTypes: true }).filter((e) => e.isDirectory());
        const srcRoot = topEntries.length === 1 && fs.existsSync(path.join(extractDir, topEntries[0].name, 'package.json'))
            ? path.join(extractDir, topEntries[0].name)
            : extractDir;

        // تحقق الإصدار قبل لمس ملفات البوت: أرشيف ناقص أو قديم لا يُطبَّق أبداً.
        let archiveVer = '';
        try {
            const pkg = JSON.parse(fs.readFileSync(path.join(srcRoot, 'package.json'), 'utf8'));
            archiveVer = bareVersion(pkg?.version || '');
        } catch {}
        if (!archiveVer) throw new Error('الأرشيف المنزّل لا يحتوي package.json صالحاً.');
        if (expectedVer && archiveVer !== bareVersion(expectedVer)) {
            throw new Error(`الأرشيف إصداره ${archiveVer} وليس ${bareVersion(expectedVer)}.`);
        }

        copyUpdateFiles(srcRoot, rootDir);
    } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
}

function backupPreservedFiles(baseDir, backupDir) {
    for (const rel of PRESERVE_PATHS) {
        if (rel === 'node_modules' || rel === '.git' || rel === 'ملف_الاتصال') continue;
        const src = path.join(baseDir, rel);
        if (!fs.existsSync(src)) continue;
        const dst = path.join(backupDir, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.cpSync(src, dst, { recursive: true, force: true });
    }
}

function restorePreservedFiles(backupDir, baseDir) {
    for (const rel of PRESERVE_PATHS) {
        if (rel === 'node_modules' || rel === '.git' || rel === 'ملف_الاتصال') continue;
        const src = path.join(backupDir, rel);
        if (!fs.existsSync(src)) continue;
        const dst = path.join(baseDir, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.cpSync(src, dst, { recursive: true, force: true });
    }
}

async function applyGitUpdate(loader) {
    const tmpBak = fs.mkdtempSync(path.join(os.tmpdir(), 'atheer-gitbak-'));
    try {
        backupPreservedFiles(rootDir, tmpBak);
        await loader.update(45, 'جاري سحب آخر التعديلات...');
        await execAsync('git fetch origin main --tags --force', { cwd: rootDir, timeout: 60_000 });
        await execAsync('git reset --hard origin/main', { cwd: rootDir, timeout: 30_000 });
        restorePreservedFiles(tmpBak, rootDir);
        await loader.update(75, 'تحديث الحزم...');
        await execAsync('npm install --omit=dev --no-audit --no-fund', { cwd: rootDir, timeout: 120_000 }).catch(() => {});
    } finally {
        try { fs.rmSync(tmpBak, { recursive: true, force: true }); } catch {}
    }
}

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const sub = (args[0] || '').trim().toLowerCase();
    const localVer = getLocalVersion();

    if (sub === 'الان' || sub === 'الآن' || sub === 'now') {
        const loader = await startAtheerLoader(sock, chatId, 'تحديث بوت أثير.', 'جاري جلب آخر إصدار...', msg, 25);
        try {
            if (fs.existsSync(path.join(rootDir, '.git'))) {
                await applyGitUpdate(loader);
            } else {
                const latest = await fetchLatestRelease();
                if (!latest.ver) throw new Error('تعذر قراءة رقم آخر إصدار من GitHub.');
                latest.zipUrl = await resolveZipUrl(latest);
                if (!latest.zipUrl) {
                    throw new Error(`لا توجد حزمة تحديث صالحة في الإصدار ${latest.tag} على GitHub.`);
                }
                await applyZipUpdate(latest.zipUrl, loader, latest.ver);
            }

            const nextVer = getLocalVersion();
            if (nextVer === localVer) {
                return loader.finish(
                    'لا تغيير مطلوب.',
                    `${progressBar(100)}\n\nأنت على الإصدار \`v${nextVer}\` بالفعل.`
                );
            }
            await loader.finish(
                'تم التحديث بنجاح.',
                `${progressBar(100)}\n\nالإصدار الجديد: \`v${nextVer}\`\nجاري إعادة تشغيل البوت...`
            );
            setTimeout(() => {
                process.send?.('reset');
                process.exit(0);
            }, 1200);
        } catch (err) {
            return loader.finish('فشل التحديث.', `${String(err?.message || err).slice(0, 180)}`);
        }
        return;
    }

    const loader = await startAtheerLoader(sock, chatId, 'فحص التحديثات.', 'الاتصال بـ GitHub Releases...', msg, 40);
    try {
        const latest = await fetchLatestRelease();
        if (!latest.ver) throw new Error('تعذر قراءة رقم آخر إصدار من GitHub.');
        const isNewer = isNewerVersion(latest.ver, localVer);

        if (!isNewer) {
            return loader.finish(
                'أنت على أحدث إصدار.',
                `${progressBar(100)}\n\nالإصدار الحالي: \`v${localVer}\``
            );
        }

        await loader.finish(
            'يتوفر تحديث جديد.',
            `${progressBar(100)}\n\nالحالي: \`v${localVer}\` ← الجديد: \`${latest.tag}\``
        );

        await sendInteractiveCard(sock, chatId, {
            title: `تحديث ${latest.tag} متاح.`,
            body: 'اضغط تحديث الآن للتحديث التلقائي مع حفظ الجلسة والإعدادات.',
            buttons: [
                quickButton('تحديث الآن', '.تحديث الان'),
                SITE_BUTTON,
            ],
            fallbackHint: 'أرسل `.تحديث الان`',
        });
    } catch (err) {
        return loader.finish('تعذر فحص التحديثات.', `${err?.message || err}`);
    }
}

// تصدير دوال التشخيص لاختبار التحديث الحقيقي في بيئة معزولة.
export { fetchLatestRelease, resolveZipUrl, applyZipUpdate, getLocalVersion };
export default { Atheer, execute };
