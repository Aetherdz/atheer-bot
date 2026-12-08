// ══════════════════════════════════════════════════════════════════════════════
//  تحديث.js — فحص وتحديث بوت أثير تلقائياً من GitHub Releases (Atheer v2.3)
//  - يعمل لكل من التثبيت بـ git clone والتثبيت عبر ZIP / install.sh
//  - يحفظ الجلسة (ملف_الاتصال) والإعدادات والنخبة و node_modules بالكامل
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

const execAsync = promisify(exec);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../../../../');

const RELEASE_WEB_LATEST = 'https://github.com/Aetherdz/atheer-bot/releases/latest';
const RAW_PACKAGE_URL = 'https://raw.githubusercontent.com/Aetherdz/atheer-bot/main/package.json';
const RELEASE_API = 'https://api.github.com/repos/Aetherdz/atheer-bot/releases/latest';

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

async function fetchLatestRelease() {
    // 1) الطريقة الأساسية: إعادة توجيه صفحة GitHub Releases (بلا حد 60/ساعة ولا خطأ 403 على السيرفرات المشتركة!)
    try {
        const res = await axios.get(RELEASE_WEB_LATEST, {
            timeout: 12_000,
            maxRedirects: 5,
            headers: { 'User-Agent': 'Mozilla/5.0 Atheer-Bot' },
            validateStatus: (s) => s >= 200 && s < 400,
        });
        const finalUrl = String(res?.request?.res?.responseUrl || '');
        const match = finalUrl.match(/\/releases\/tag\/(v?[\d.]+(?:-[\w.]+)?)/i);
        if (match) {
            const rawTag = match[1];
            const tag = rawTag.startsWith('v') ? rawTag : `v${rawTag}`;
            const ver = tag.replace(/^v/i, '');
            return {
                tag,
                ver,
                zipUrl: `https://github.com/Aetherdz/atheer-bot/releases/download/${tag}/atheer-bot-${tag}.zip`,
            };
        }
    } catch {}

    // 2) بديل ثانٍ بلا حد API: قراءة package.json الخام مباشرة من GitHub main
    try {
        const res = await axios.get(RAW_PACKAGE_URL, {
            timeout: 10_000,
            headers: { 'User-Agent': 'Mozilla/5.0 Atheer-Bot' },
        });
        const ver = String(res?.data?.version || '').replace(/^v/i, '').trim();
        if (ver) {
            const tag = `v${ver}`;
            return {
                tag,
                ver,
                zipUrl: `https://github.com/Aetherdz/atheer-bot/releases/download/${tag}/atheer-bot-${tag}.zip`,
            };
        }
    } catch {}

    // 3) آخر بديل: GitHub API الرسمي
    const res = await axios.get(RELEASE_API, {
        timeout: 12_000,
        headers: { 'User-Agent': 'Atheer-Bot' },
    });
    const tag = String(res.data?.tag_name || '').trim();
    const ver = tag.replace(/^v/i, '');
    const assets = Array.isArray(res.data?.assets) ? res.data.assets : [];
    const srcAsset = assets.find((a) => /^atheer-bot-v[\d.]+\.zip$/i.test(a.name || ''));
    return {
        tag,
        ver,
        zipUrl: srcAsset?.browser_download_url || res.data?.zipball_url || '',
    };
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

async function applyZipUpdate(zipUrl, loader) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atheer-upd-'));
    const zipFile = path.join(tmpDir, 'update.zip');
    const extractDir = path.join(tmpDir, 'out');
    fs.mkdirSync(extractDir, { recursive: true });

    try {
        await loader.update(45, 'جاري تحميل ملف التحديث...');
        const resp = await axios.get(zipUrl, {
            responseType: 'arraybuffer',
            timeout: 45_000,
            headers: { 'User-Agent': 'Atheer-Bot' },
        });
        fs.writeFileSync(zipFile, Buffer.from(resp.data));

        await loader.update(65, 'جاري فك الضغط وتطبيق التحديث...');
        try {
            await execAsync(`unzip -oq "${zipFile}" -d "${extractDir}"`, { timeout: 30_000 });
        } catch {
            await execAsync(`python3 -m zipfile -e "${zipFile}" "${extractDir}"`, { timeout: 30_000 });
        }

        // تحديد الجذر الحقيقي داخل الأرشيف (مثلاً atheer-bot/)
        const topEntries = fs.readdirSync(extractDir, { withFileTypes: true }).filter((e) => e.isDirectory());
        const srcRoot = topEntries.length === 1 && fs.existsSync(path.join(extractDir, topEntries[0].name, 'package.json'))
            ? path.join(extractDir, topEntries[0].name)
            : extractDir;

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
        await execAsync('git fetch origin main --tags', { cwd: rootDir, timeout: 45_000 });
        await execAsync('git reset --hard origin/main', { cwd: rootDir, timeout: 30_000 });
        restorePreservedFiles(tmpBak, rootDir);
        await loader.update(75, 'تحديث الحزم...');
        await execAsync('npm install --omit=dev --no-audit --no-fund', { cwd: rootDir, timeout: 90_000 }).catch(() => {});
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
                if (!latest.zipUrl) {
                    return loader.finish('تعذر التحديث.', 'لم يتم العثور على ملف التحديث في GitHub Releases.');
                }
                await applyZipUpdate(latest.zipUrl, loader);
            }

            const nextVer = getLocalVersion();
            await loader.finish(
                'تم التحديث بنجاح.',
                `${progressBar(100)}\n\nالإصدار الجديد: \`v${nextVer}\`\nجاري إعادة تشغيل البوت...`
            );
            setTimeout(() => {
                process.send?.('reset');
                process.exit(0);
            }, 1200);
        } catch (err) {
            return loader.finish('فشل التحديث.', `${String(err?.message || err).slice(0, 140)}`);
        }
        return;
    }

    const loader = await startAtheerLoader(sock, chatId, 'فحص التحديثات.', 'الاتصال بـ GitHub Releases...', msg, 40);
    try {
        const latest = await fetchLatestRelease();
        const isNewer = latest.ver && latest.ver !== localVer;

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

export default { Atheer, execute };
