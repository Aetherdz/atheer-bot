#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════════════════════
//  setup.js — معالج الإعداد السريع لبوت أثير (Atheer Interactive Setup)
//  يضبط رقم الأونر، رقم الربط، البريفكس، الثيم، واللوق في أقل من 15 ثانية!
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const configPath = path.join(__dirname, 'accounts', 'atheer', 'core', 'config.js');
const themeSettingsPath = path.join(__dirname, 'accounts', 'atheer', 'core', 'themes', 'settings.txt');
const protectionPath = path.join(__dirname, 'accounts', 'atheer', 'core', 'data', 'protection.json');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((resolve) => rl.question(q, (ans) => resolve(ans.trim())));

const C = {
    cyan: '\x1b[36m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    bold: '\x1b[1m',
    reset: '\x1b[0m',
};

async function main() {
    console.log(`${C.cyan}${C.bold}
╭────────────────────────────────────────────────────────╮
│              ATHEER BOT v2.0 — QUICK SETUP             │
│           معالج الإعداد السريع لبوت أثير               │
╰────────────────────────────────────────────────────────╯${C.reset}\n`);

    const rawOwner = await ask(`${C.yellow}1) رقم الأونر (مع مفتاح الدولة بدون +، مثال 213555000000): ${C.reset}`);
    const ownerDigits = rawOwner.replace(/\D/g, '');

    const rawPhone = await ask(`${C.yellow}2) رقم واتساب البوت للربط (اضغط Enter لإدخاله وقت التشغيل): ${C.reset}`);
    const phoneDigits = rawPhone.replace(/\D/g, '');

    let pairingCode = '';
    if (phoneDigits) {
        const rawCode = await ask(`${C.yellow}3) كود الربط (8 أحرف/أرقام إنجليزية، مثال ATHEER01 — أو Enter للافتراضي): ${C.reset}`);
        const cleanCode = rawCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        if (cleanCode.length === 8) pairingCode = cleanCode;
        else if (!rawCode) pairingCode = 'ATHEER01';
    }

    const rawPrefix = await ask(`${C.yellow}4) رمز الأوامر / البريفكس (اضغط Enter للافتراضي . ): ${C.reset}`);
    const prefix = rawPrefix || '.';

    console.log(`\n${C.cyan}الثيمات المتاحة:${C.reset}  [1] Cyber  [2] Matrix  [3] Crimson  [4] Gold  [5] Stealth`);
    const rawTheme = await ask(`${C.yellow}5) اختر رقم الثيم (اضغط Enter للافتراضي 1): ${C.reset}`);
    const theme = ['1', '2', '3', '4', '5'].includes(rawTheme) ? rawTheme : '1';

    const rawLogs = await ask(`${C.yellow}6) إخفاء لوق التيرمنال؟ [y/n] (الافتراضي y = مخفي ونظيف): ${C.reset}`);
    const consoleLogs = rawLogs.toLowerCase() === 'n' || rawLogs === 'لا';

    // 1. Update config.js cleanly
    if (fs.existsSync(configPath)) {
        let code = fs.readFileSync(configPath, 'utf8');
        code = code.replace(/let\s+prefix\s*=\s*[^;]+;/, `let prefix = '${prefix.replace(/'/g, "\\'")}';`);
        if (ownerDigits) {
            code = code.replace(/owner:\s*[^,]+,/, `owner: process.env.OWNER_NUMBER || '${ownerDigits}',`);
        }
        if (phoneDigits) {
            code = code.replace(/phone:\s*[^,]+,/, `phone: process.env.PAIRING_PHONE || '${phoneDigits}',`);
        }
        if (pairingCode) {
            code = code.replace(/code:\s*[^,]+,/, `code: process.env.PAIRING_CODE || '${pairingCode}',`);
        }
        fs.writeFileSync(configPath, code, 'utf8');
    }

    // 2. Update theme
    fs.mkdirSync(path.dirname(themeSettingsPath), { recursive: true });
    fs.writeFileSync(themeSettingsPath, `[${theme}]`, 'utf8');

    // 3. Update protection.json consoleLogs
    if (fs.existsSync(protectionPath)) {
        try {
            const prot = JSON.parse(fs.readFileSync(protectionPath, 'utf8'));
            prot.system = { ...(prot.system || {}), consoleLogs };
            fs.writeFileSync(protectionPath, JSON.stringify(prot, null, 2), 'utf8');
        } catch {}
    }

    console.log(`\n${C.green}${C.bold}✓ تم حفظ إعدادات بوت أثير بنجاح!${C.reset}`);
    console.log(`${C.cyan}• الأونر  :${C.reset} ${ownerDigits || '(غير محدد — عدّله لاحقاً في config.js)'}`);
    console.log(`${C.cyan}• البريفكس:${C.reset} ${prefix}`);
    console.log(`${C.cyan}• الثيم   :${C.reset} [${theme}]`);
    console.log(`${C.cyan}• اللوق   :${C.reset} ${consoleLogs ? 'ظاهر' : 'مخفي (أمر .لوق للتبديل)'}\n`);
    console.log(`${C.green}شغّل البوت الآن بالأمر:${C.reset}  ${C.bold}npm start${C.reset}\n`);

    rl.close();
}

main().catch((err) => {
    console.error('Setup Error:', err?.message || err);
    rl.close();
    process.exit(1);
});
