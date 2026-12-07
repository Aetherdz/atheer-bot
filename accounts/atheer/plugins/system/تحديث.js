// ══════════════════════════════════════════════════════════════════════════════
//  تحديث.js — فحص وتحديث بوت أثير مباشرة من GitHub Releases (Atheer v2.1)
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'fs';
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

const Atheer = {
    command:     ['تحديث', 'update'],
    description: 'يفحص وجود إصدار أحدث لبوت أثير على GitHub ويحدّثه تلقائياً',
    elite:       'on',
    group:       false,
    prv:         false,
    lock:        'off',
};

function getLocalVersion() {
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
        return String(pkg.version || '2.1.0').replace(/^v/, '');
    } catch {
        return '2.1.0';
    }
}

async function execute({ sock, msg, args }) {
    const chatId = msg.key.remoteJid;
    const sub = (args[0] || '').trim().toLowerCase();
    const localVer = getLocalVersion();

    if (sub === 'الان' || sub === 'الآن' || sub === 'now') {
        const loader = await startAtheerLoader(sock, chatId, 'تحديث بوت أثير.', 'سحب آخر التعديلات من GitHub', msg, 30);
        if (!fs.existsSync(path.join(rootDir, '.git'))) {
            return loader.finish(
                'التحديث اليدوي مطلوب.',
                '⚠️ هذا المجلد لم يُثبّت عبر `git clone`.\nقم بتحميل آخر ZIP من الموقع الرسمي: https://atheer-bot.vercel.app'
            );
        }
        try {
            const { stdout: pullOut } = await execAsync('git pull --ff-only', { cwd: rootDir, timeout: 45_000 });
            await loader.update(75, '📦 _تحديث الحزم (npm install)..._');
            await execAsync('npm install --omit=dev --no-audit --no-fund', { cwd: rootDir, timeout: 90_000 }).catch(() => {});
            await loader.finish(
                'تم التحديث بنجاح.',
                `${progressBar(100)}\n\n✅ *تم سحب آخر التعديلات بنجاح!*\n\`${String(pullOut || 'Updated').trim().slice(0, 120)}\`\n\n🔄 _جاري إعادة تشغيل أثير الآن..._`
            );
            setTimeout(() => {
                process.send?.('reset');
                process.exit(0);
            }, 1200);
        } catch (err) {
            return loader.finish('فشل التحديث.', `❌ ${String(err?.message || err).slice(0, 140)}`);
        }
        return;
    }

    const loader = await startAtheerLoader(sock, chatId, 'فحص التحديثات.', 'الاتصال بـ GitHub Releases', msg, 40);
    try {
        const res = await axios.get('https://api.github.com/repos/Aetherdz/atheer-bot/releases/latest', {
            timeout: 12_000,
            headers: { 'User-Agent': 'Atheer-Bot' },
        });
        const remoteTag = String(res.data?.tag_name || '').trim();
        const remoteVer = remoteTag.replace(/^v/, '');
        const isNewer = remoteVer && remoteVer !== localVer;

        if (!isNewer) {
            return loader.finish(
                'أنت على أحدث إصدار.',
                `${progressBar(100)}\n\n✅ *الإصدار الحالي:* \`v${localVer}\`\n✦ أحدث إصدار رسمي: \`${remoteTag || 'v' + localVer}\``
            );
        }

        await loader.finish(
            'يتوفر تحديث جديد.',
            `${progressBar(100)}\n\n✦ الإصدار الحالي: \`v${localVer}\`\n✦ الإصدار الجديد: \`${remoteTag}\`\n\n_أرسل \`.تحديث الان\` للتحديث التلقائي._`
        );

        await sendInteractiveCard(sock, chatId, {
            title: `تحديث ${remoteTag} متاح.`,
            body: `اضغط الزر بالأسفل للتحديث التلقائي الفوري أو زيارة الموقع.`,
            buttons: [
                quickButton('⬇️ تحديث الآن', '.تحديث الان'),
                SITE_BUTTON,
            ],
        });
    } catch (err) {
        return loader.finish('تعذر فحص التحديثات.', `❌ ${err?.message || err}`);
    }
}

export default { Atheer, execute };
