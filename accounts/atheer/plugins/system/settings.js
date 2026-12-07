// ══════════════════════════════════════════════════════════════════════════════
//  settings.js — لوحة تحكم أثير المتكاملة (Atheer Control Panel v2.0)
//  - تصميم وهوية Atheer الخاصة بزخارف ورموز واضحة ومميزة
//  - اختيار فوري بالأرقام (1-7، 0 للرجوع) أو بالكلمات
// ══════════════════════════════════════════════════════════════════════════════

import fs from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { jidDecode } from "@whiskeysockets/baileys";
import { loadPlugins } from '../../engine/plugins.js';
import chalk from 'chalk';
import crypto from 'crypto';
import configObj from '../../core/config.js';
import {
    getProtectionConfig,
    updateProtectionConfig,
    getNotifyGroup,
    setNotifyGroup,
} from '../../core/protectionConfig.js';
import { updateEncryptionPassword } from '../../core/dataUtils.js';
import {
    deleteAccount,
    logoutAccount,
    getCurrentAccountName,
    getMasterAccountName,
} from '../../../accountUtils.js';
import { invalidateConfigCache } from '../../engine/messages.js';
import { isConsoleLogsEnabled, setConsoleLogs } from '../../core/logControl.js';
import { ATHEER_HEADER, ATHEER_FOOTER, ATHEER_LINE } from '../../core/ui.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const SECRET_KEY = crypto.createHash('sha256').update(process.env.ATHEER_SESSION_SECRET || 'atheer_secure_session_v2').digest();

function encryptText(text) {
    try {
        const iv = crypto.randomBytes(16);
        const cipher = crypto.createCipheriv('aes-256-cbc', SECRET_KEY, iv);
        let encrypted = cipher.update(text, 'utf8', 'base64');
        encrypted += cipher.final('base64');
        return iv.toString('base64') + ':' + encrypted;
    } catch { return null; }
}

function decryptTextSafe(text) {
    try {
        const index = text.indexOf(':');
        if (index === -1) return null;
        const iv = Buffer.from(text.slice(0, index), 'base64');
        const data = text.slice(index + 1);
        const decipher = crypto.createDecipheriv('aes-256-cbc', SECRET_KEY, iv);
        let decrypted = decipher.update(data, 'base64', 'utf8');
        decrypted += decipher.final('utf8');
        return decrypted;
    } catch { return null; }
}

const Atheer = {
    command: "اعدادات",
    description: "لوحة تحكم أثير الشاملة (حماية + بوت + اوامر + بريفكس + باسوورد + ثيم + حساب)",
    elite: "off",
    group: false,
    prv: false,
    lock: "on",
};

const botDir = join(__dirname, "../../");
const rootDir = join(__dirname, "../../../../");
const themesDir = join(botDir, "core", "themes");
const passwordPath = join(rootDir, "ملف_الاتصال", "Password.txt");
const configPath = join(botDir, "core", "config.js");
const pluginsDir = join(botDir, "plugins");

const activeSessions = new Map();
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

const THEME_LABELS = {
    '1': '💠 Atheer Cyber  ┊  سماوي وبنفسجي',
    '2': '🟢 Atheer Matrix  ┊  أخضر ماتريكس',
    '3': '🔴 Atheer Crimson  ┊  أحمر درع',
    '4': '🟡 Atheer Royal Gold  ┊  ذهبي ملكي',
    '5': '⚪ Atheer Stealth  ┊  رمادي احترافي',
};

function getConfigValue(key) {
    let content = "";
    try { content = fs.readFileSync(configPath, "utf8"); } catch { return key === 'prefix' ? (configObj?.prefix || '.') : 'off'; }
    if (key === 'prefix') {
        const match = content.match(/let\s+prefix\s*=\s*['"](.*?)['"];/);
        return match ? match[1] : configObj.prefix;
    }
    const regex = new RegExp(`${key}:\\s*['"](on|off)['"]`);
    const match = content.match(regex);
    return match ? match[1] : "off";
}

function updateConfigFile(key, value) {
    try {
        let content = fs.readFileSync(configPath, "utf8");
        if (key === 'prefix') {
            content = content.replace(/let\s+prefix\s*=\s*['"].*?['"];/, `let prefix = '${value}';`);
        } else {
            const regex = new RegExp(`(${key}:\\s*['"])(on|off)(['"])`, 'g');
            content = content.replace(regex, `$1${value}$3`);
        }
        fs.writeFileSync(configPath, content, "utf8");
        try { invalidateConfigCache(); } catch {}
        return true;
    } catch (e) {
        console.error("[settings] updateConfigFile failed:", e?.message);
        return false;
    }
}

function getThemes() {
    if (!fs.existsSync(themesDir)) return [];
    return fs.readdirSync(themesDir, { withFileTypes: true })
        .filter((f) => f.isDirectory())
        .map((f) => f.name)
        .sort();
}

function setTheme(themeName) {
    try {
        fs.writeFileSync(join(themesDir, "settings.txt"), `[${themeName}]`, "utf8");
        return true;
    } catch { return false; }
}

function getPassword() {
    if (!fs.existsSync(passwordPath)) return "غير محددة";
    try {
        const decrypted = decryptTextSafe(fs.readFileSync(passwordPath, "utf-8"));
        if (decrypted) return JSON.parse(decrypted).password || "غير محددة";
        return "خطأ في التشفير";
    } catch { return "خطأ"; }
}

function setPassword(newPass) {
    let existingData = { password: newPass, fingerprint: "" };
    if (fs.existsSync(passwordPath)) {
        try {
            const decrypted = decryptTextSafe(fs.readFileSync(passwordPath, "utf-8"));
            if (decrypted) {
                const oldData = JSON.parse(decrypted);
                if (oldData.fingerprint) existingData.fingerprint = oldData.fingerprint;
            }
        } catch {}
    }
    fs.writeFileSync(passwordPath, encryptText(JSON.stringify(existingData)), "utf-8");
}

function performRestart(sock, msg) {
    const decode = (jid) => (jidDecode(jid)?.user || jid.split('@')[0]) + '@s.whatsapp.net';
    const sender = decode(msg.key.participant || msg.participant || msg.key.remoteJid);
    console.log(chalk.cyan(`[ATHEER] Restart initiated by ${sender}`));
    process.send?.('reset');
    process.exit();
}

function getAllPluginFiles(dir, fileList = []) {
    if (!fs.existsSync(dir)) return [];
    for (const file of fs.readdirSync(dir)) {
        const filePath = join(dir, file);
        if (fs.statSync(filePath).isDirectory()) getAllPluginFiles(filePath, fileList);
        else if (file.endsWith(".js")) fileList.push(filePath);
    }
    return fileList;
}

async function findFileByCommand(cmdName) {
    const escaped = cmdName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const files = getAllPluginFiles(pluginsDir);
    for (const file of files) {
        const content = fs.readFileSync(file, "utf8");
        if (new RegExp(`command:\\s*(?:['"\`]${escaped}['"\`]|\\[[^\\]]*['"\`]${escaped}['"\`])`, 'i').test(content)) {
            return file;
        }
    }
    return null;
}

function readCommandSettings(filePath) {
    const code = fs.readFileSync(filePath, "utf8");
    const eliteMatch = code.match(/elite:\s*['"](on|off)['"]/i);
    const lockMatch = code.match(/lock:\s*['"](on|off)['"]/i);
    const groupMatch = code.match(/group:\s*(true|false)/i);
    const prvMatch = code.match(/prv:\s*(true|false)/i);
    return {
        elite: eliteMatch ? eliteMatch[1].toLowerCase() : null,
        lock: lockMatch ? lockMatch[1].toLowerCase() : null,
        group: groupMatch ? groupMatch[1].toLowerCase() === 'true' : null,
        prv: prvMatch ? prvMatch[1].toLowerCase() === 'true' : null,
    };
}

function updateCommandSetting(filePath, setting, value) {
    let code = fs.readFileSync(filePath, "utf8");
    let regex, replacement;
    if (setting === 'elite' || setting === 'lock') {
        regex = new RegExp(`(${setting}:\\s*['"])(on|off)(['"]\\s*,?)`, 'i');
        replacement = `$1${value}$3`;
    } else if (setting === 'group' || setting === 'prv') {
        regex = new RegExp(`(${setting}:\\s*)(true|false)(\\s*,?)`, 'i');
        replacement = `$1${value}$3`;
    }
    if (regex && regex.test(code)) {
        code = code.replace(regex, replacement);
        fs.writeFileSync(filePath, code, "utf8");
        return true;
    }
    return false;
}

const isBack = (s) => ['0', 'رجوع', 'عودة', 'الغاء'].includes(s);
const badge = (v) => (v ? '✅ مفعّل' : '⛔ متوقف');
const dot = (v) => (v ? '🟢' : '🔴');

const buildMainMenu = () => {
    const curPrefix = getConfigValue('prefix') || 'فارغ';
    return (
`${ATHEER_HEADER}

◈ ↷ *لوحة تحكم أثير.*

\`1\` ▸ *🛡️ الحماية*
\`الطلبات، طرد البوتات، الروابط، جهات الاتصال، المراقب\`

\`2\` ▸ *♻️ البوت*
\`تشغيل وإيقاف البوت، النخبة، اللوق، ريستارت\`

\`3\` ▸ *⛓️ الأوامر*
\`تخصيص الصلاحيات (نخبة / قفل / قروب / خاص)\`

\`4\` ▸ *❗️ البريفكس*
\`تغيير رمز الأوامر — الحالي: ( ${curPrefix} )\`

\`5\` ▸ *🔑 كلمة السر*
\`عرض وتغيير كلمة سر قفل الأوامر\`

\`6\` ▸ *🎨 الثيمات*
\`تغيير مظهر التيرمنال — 5 ثيمات ATHEER\`

\`7\` ▸ *👤 الحساب*
\`إدارة الحساب (تغيير الاسم / خروج / حذف)\`

_أرسل الرقم أو الاسم للاختيار_

${ATHEER_FOOTER}`
    );
};

async function execute({ sock, msg }) {
    const chatId = msg.key.remoteJid;
    const sender = msg.key.participant || chatId;

    if (activeSessions.has(chatId)) {
        const prev = activeSessions.get(chatId);
        sock.ev.off("messages.upsert", prev.listener);
        clearTimeout(prev.timeout);
        activeSessions.delete(chatId);
    }

    const sentMsg = await sock.sendMessage(chatId, { text: buildMainMenu() }, { quoted: msg });
    const botMsgKey = sentMsg.key;
    let state = "MAIN";
    const temp = { password: "", targetFile: "", targetCmd: "" };
    let timeoutId = null;

    const updateMessage = async (newText) => {
        try { await sock.sendMessage(chatId, { text: newText, edit: botMsgKey }); } catch {}
    };

    const cleanupSession = () => {
        if (timeoutId) { clearTimeout(timeoutId); timeoutId = null; }
        sock.ev.off("messages.upsert", listener);
        activeSessions.delete(chatId);
    };

    const updateProt = (fn) => updateProtectionConfig((cfg) => { fn(cfg); return cfg; });

    /* ======================== قوائم العرض المميزة ======================== */

    const showMainMenu = async () => {
        state = "MAIN";
        await updateMessage(buildMainMenu());
    };

    const showProtectionMenu = async () => {
        state = "PROT_MENU";
        const c = getProtectionConfig();
        const ng = getNotifyGroup() || "غير محدد";
        const jg = c.joinGuard || {};
        const ab = c.antiBotLink || {};
        const ac = c.antiContact || {};
        const al = c.antiLink || {};
        const am = c.adminMonitor || {};
        const dm = c.deviceMonitor || {};

        await updateMessage(
`${ATHEER_HEADER}

◈ ↷ *لوحة الحماية الشاملة.*

\`1\` ▸ *🔔 قروب الإشعارات*
\`${ng}\`

\`2\` ▸ *📋 الطلبات والدخول*
\`فحص ${dot(jg.enabled !== false)} ┊ بدون جهاز ${dot(jg.autoApproveNoDevice)} ┊ رفض رابطين ${dot(jg.rejectLinkedRequests)}\`

\`3\` ▸ *🤖 طرد رابطي البوتات* _(بعد الدخول)_
\`الحالة ${dot(ab.enabled)} ┊ استثناء المشرفين ${dot(ab.exemptAdmins !== false)}\`

\`4\` ▸ *📇 جهات الاتصال*
\`الحالة ${dot(ac.enabled !== false)} ┊ استثناء المشرفين ${dot(ac.exemptAdmins !== false)} ┊ الطرد ${dot(ac.kickNonAdmins !== false)}\`

\`5\` ▸ *🔗 الروابط التلقائية*
\`الحالة ${dot(al.enabled !== false)} ┊ استثناء المشرفين ${dot(al.exemptAdmins !== false)} ┊ الطرد ${dot(al.kickNonAdmins)}\`

\`6\` ▸ *📡 المراقب* _(المشرفين والأجهزة)_
\`المشرفين ${dot(am.enabled !== false)} ┊ الأجهزة ${dot(dm.enabled !== false)}\`

\`0\` ▸ 🔙 *رجوع للقائمة الرئيسية*

${ATHEER_FOOTER}`
        );
    };

    const showProtNotify = async () => {
        state = "PROT_NOTIFY";
        await updateMessage(
`✧━── ❝ 🔔 *قروب الإشعارات الرئيسي* ❞ ──━✧

📍 *القروب الحالي:*
\`${getNotifyGroup() || 'غير محدد'}\`

*◈─────⋆⋅☆⋅⋆─────◈*
✦ اكتب *هنا* ◂ لتعيين هذا القروب فوراً
✦ أرسل *ID القروب* ◂ لتعيين قروب آخر
✦ اكتب *ايقاف* ◂ لإزالة قروب الإشعارات

\`0\` ▸ 🔙 *رجوع*`
        );
    };

    const showProtJoin = async () => {
        state = "PROT_JOIN";
        const jg = getProtectionConfig().joinGuard || {};
        const em = jg.entryMessage || {};
        await updateMessage(
`✧━── ❝ 📋 *الطلبات والدخول التلقائي* ❞ ──━✧

\`1\` ▸ فحص الطلبات والدخول  ┊  ${badge(jg.enabled !== false)}
\`2\` ▸ قبول تلقائي _(بدون جهاز مرتبط)_  ┊  ${badge(jg.autoApproveNoDevice)}
\`3\` ▸ رفض تلقائي _(لرابطي الأجهزة)_  ┊  ${badge(jg.rejectLinkedRequests)}
\`4\` ▸ رسالة الدخول التلقائية  ┊  ${badge(em.enabled !== false)}
\`5\` ▸ ✍️ *تعديل نص رسالة/أمر الدخول*

💬 *النص الحالي:*
\`${String(em.text || '').slice(0, 100)}\`

*◈─────⋆⋅☆⋅⋆─────◈*
\`0\` ▸ 🔙 *رجوع*  ┊  _أرسل الرقم للتبديل_`
        );
    };

    const showProtAntiBot = async () => {
        state = "PROT_ANTIBOT";
        const ab = getProtectionConfig().antiBotLink || {};
        await updateMessage(
`✧━── ❝ 🤖 *طرد رابطي البوتات بعد الدخول* ❞ ──━✧

\`1\` ▸ الحالة العامة  ┊  ${badge(ab.enabled)}
\`2\` ▸ استثناء المشرفين والأونر  ┊  ${badge(ab.exemptAdmins !== false)}

💡 _لتفعيله على قروب واحد فقط أرسل داخله:_ \`.طرد_بوت تشغيل\`

*◈─────⋆⋅☆⋅⋆─────◈*
\`0\` ▸ 🔙 *رجوع*`
        );
    };

    const showProtContacts = async () => {
        state = "PROT_CONTACTS";
        const ac = getProtectionConfig().antiContact || {};
        await updateMessage(
`✧━── ❝ 📇 *حماية جهات الاتصال* ❞ ──━✧

\`1\` ▸ تفعيل الحماية  ┊  ${badge(ac.enabled !== false)}
\`2\` ▸ استثناء المشرفين من الطرد  ┊  ${badge(ac.exemptAdmins !== false)}
\`3\` ▸ طرد الأعضاء المخالفين  ┊  ${badge(ac.kickNonAdmins !== false)}

⚡ _محرك حذف فوري 0ms مع إعادة محاولة ضد السبام_

*◈─────⋆⋅☆⋅⋆─────◈*
\`0\` ▸ 🔙 *رجوع*`
        );
    };

    const showProtLinks = async () => {
        state = "PROT_LINKS";
        const al = getProtectionConfig().antiLink || {};
        await updateMessage(
`✧━── ❝ 🔗 *حماية الروابط التلقائية* ❞ ──━✧

\`1\` ▸ حذف الروابط تلقائياً  ┊  ${badge(al.enabled !== false)}
\`2\` ▸ استثناء المشرفين والأونر  ┊  ${badge(al.exemptAdmins !== false)}
\`3\` ▸ طرد مرسل الرابط  ┊  ${badge(al.kickNonAdmins)}

*◈─────⋆⋅☆⋅⋆─────◈*
\`0\` ▸ 🔙 *رجوع*`
        );
    };

    const showProtMonitors = async () => {
        state = "PROT_MONITORS";
        const c = getProtectionConfig();
        const am = c.adminMonitor || {};
        const dm = c.deviceMonitor || {};
        await updateMessage(
`✧━── ❝ 📡 *مراقب المشرفين والأجهزة* ❞ ──━✧

\`1\` ▸ مراقب ترقية وسحب المشرفين  ┊  ${badge(am.enabled !== false)}
\`2\` ▸ مراقب الأجهزة المرتبطة _(كل ${dm.intervalSec || 10}ث)_  ┊  ${badge(dm.enabled !== false)}
\`3\` ▸ تنبيهات الأجهزة لقروب الإشعارات  ┊  ${badge(dm.notifyInGroup !== false)}

*◈─────⋆⋅☆⋅⋆─────◈*
\`0\` ▸ 🔙 *رجوع*`
        );
    };

    const showBotMenu = async () => {
        state = "BOT_MENU";
        const botStatus = getConfigValue('bot');
        const modeStatus = getConfigValue('mode');
        const logsOn = isConsoleLogsEnabled();
        await updateMessage(
`✧━── ❝ ♻️ *تحكم البوت — 𝐀𝐓𝐇𝐄𝐄𝐑* ❞ ──━✧

\`1\` ▸ حالة البوت الآن  ┊  ${botStatus === 'on' ? '✅ يعمل' : '⛔ متوقف'}
\`2\` ▸ وضع النخبة فقط  ┊  ${modeStatus === 'on' ? '✅ مفعّل' : '⛔ للجميع'}
\`3\` ▸ 🔄 *إعادة تشغيل البوت (ريستارت)*
\`4\` ▸ 📜 لوق التيرمنال  ┊  ${logsOn ? '✅ ظاهر' : '🔕 مخفي'}

*◈─────⋆⋅☆⋅⋆─────◈*
\`0\` ▸ 🔙 *رجوع*`
        );
    };

    const showThemeMenu = async () => {
        state = "THEME_MENU";
        const folders = getThemes();
        if (!folders.length) return updateMessage("⚠️ لا توجد ثيمات مثبتة.");
        const settingsPath = join(themesDir, "settings.txt");
        const current = fs.existsSync(settingsPath)
            ? fs.readFileSync(settingsPath, "utf8").trim().replace(/[\[\]]/g, '')
            : '1';
        const list = folders
            .map((f) => `\`${f}\` ▸ ${THEME_LABELS[f] || f}${f === current ? '  ✦ *(الحالي)*' : ''}`)
            .join('\n');
        await updateMessage(
`✧━── ❝ 🎨 *ثيمات التيرمنال — 𝐀𝐓𝐇𝐄𝐄𝐑* ❞ ──━✧

${list}

*◈─────⋆⋅☆⋅⋆─────◈*
\`0\` ▸ 🔙 *رجوع*  ┊  _أرسل رقم الثيم لتطبيقه_`
        );
    };

    const showAccountMenu = async () => {
        state = "ACCOUNT_MENU";
        const accName = getCurrentAccountName() || "غير محدد";
        const hasEnc = fs.existsSync(join(botDir, "enc"));
        await updateMessage(
`✧━── ❝ 👤 *إدارة الحساب — 𝐀𝐓𝐇𝐄𝐄𝐑* ❞ ──━✧

🔖 *الحساب النشط:* \`${accName}\`

\`1\` ▸ ✏️ تغيير اسم الحساب
\`2\` ▸ 👋 تسجيل الخروج _(تبديل الحساب)_
\`3\` ▸ 🗑️ حذف الحساب نهائياً` +
(hasEnc ? `\n\`4\` ▸ 🔐 تغيير كلمة سر التشفير` : '') +
`\n\n*◈─────⋆⋅☆⋅⋆─────◈*\n\`0\` ▸ 🔙 *رجوع*`
        );
    };

    const showCmdSettingsMenu = async () => {
        state = "CMD_EDIT";
        const s = readCommandSettings(temp.targetFile);
        await updateMessage(
`✧━── ❝ ⛓️ *صلاحيات الأمر: ${temp.targetCmd}* ❞ ──━✧

\`1\` ▸ نخبة فقط  ┊  ${s.elite === "on" ? "✅" : "❌"}
\`2\` ▸ قفل بكلمة سر  ┊  ${s.lock === "on" ? "✅" : "❌"}
\`3\` ▸ للمجموعات فقط  ┊  ${s.group ? "✅" : "❌"}
\`4\` ▸ للخاص فقط  ┊  ${s.prv ? "✅" : "❌"}
\`5\` ▸ 🔄 ضبط _(يعمل في كل مكان)_

*◈─────⋆⋅☆⋅⋆─────◈*
\`0\` ▸ 🔙 *رجوع*`
        );
    };

    /* ======================== معالج الأوامر التفاعلي ======================== */

    const listener = async ({ messages }) => {
        for (const newMsg of messages || []) {
            if (!newMsg?.message || newMsg.key?.remoteJid !== chatId) continue;
            const newSender = newMsg.key.participant || newMsg.key.remoteJid;
            if (newSender !== sender) continue;

            const text = newMsg.message?.conversation || newMsg.message?.extendedTextMessage?.text || "";
            if (!text) continue;
            const input = text.trim();

            if (state === "MAIN") {
                if (input === "1" || input === "حماية" || input === "الحماية") return showProtectionMenu();
                if (input === "2" || input === "بوت" || input === "البوت") return showBotMenu();
                if (input === "3" || input === "اوامر" || input === "الأوامر") {
                    state = "CMD_WAIT";
                    return updateMessage("⛓️ *تخصيص أمر*\n\n✍️ أرسل *اسم الأمر* المراد تعديله:\n\`0\` ▸ 🔙 *رجوع*");
                }
                if (input === "4" || input === "بريفكس" || input === "البريفكس") {
                    state = "PREFIX_WAIT";
                    return updateMessage(`❗️ *تغيير البريفكس*\n\nالبريفكس الحالي: \`${getConfigValue('prefix') || 'فارغ'}\`\n✍️ أرسل الرمز الجديد أو اكتب *فارغ*:\n\`0\` ▸ 🔙 *رجوع*`);
                }
                if (input === "5" || input === "باسوورد" || input === "كلمة السر") {
                    state = "PASS_VIEW";
                    return updateMessage(`🔑 *كلمة سر القفل الحالية:*\n\`${getPassword()}\`\n\n✦ اكتب *تغير* لتعديلها\n\`0\` ▸ 🔙 *رجوع*`);
                }
                if (input === "6" || input === "ثيم" || input === "الثيمات") return showThemeMenu();
                if (input === "7" || input === "حساب" || input === "الحساب") return showAccountMenu();
                return;
            }

            if (state === "PROT_MENU") {
                if (isBack(input)) return showMainMenu();
                if (input === "1" || input.includes("قروب") || input.includes("اشعار")) return showProtNotify();
                if (input === "2" || input.includes("طلب") || input.includes("دخول")) return showProtJoin();
                if (input === "3" || input.includes("بوت")) return showProtAntiBot();
                if (input === "4" || input.includes("جهات")) return showProtContacts();
                if (input === "5" || input.includes("روابط")) return showProtLinks();
                if (input === "6" || input.includes("مراقب") || input.includes("اجهزة")) return showProtMonitors();
                return;
            }

            if (state === "PROT_NOTIFY") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "هنا") {
                    if (!chatId.endsWith('@g.us')) return updateMessage("⚠️ اكتب *هنا* داخل قروب، أو أرسل ID القروب مباشرة.\n\`0\` ▸ 🔙 *رجوع*");
                    setNotifyGroup(chatId);
                    await updateMessage(`✅ *تم تعيين هذا القروب كقروب الإشعارات الرئيسي*\n\`${chatId}\``);
                    await sleep(1200);
                    return showProtectionMenu();
                }
                if (input === "ايقاف" || input === "حذف") {
                    setNotifyGroup('');
                    await updateMessage("⛔ *تم إزالة قروب الإشعارات.*");
                    await sleep(1000);
                    return showProtectionMenu();
                }
                if (/^\d{8,}(?:-\d+)?(?:@g\.us)?$/.test(input)) {
                    const target = input.endsWith('@g.us') ? input : `${input}@g.us`;
                    setNotifyGroup(target);
                    await updateMessage(`✅ *تم حفظ قروب الإشعارات الرئيسي*\n\`${target}\``);
                    await sleep(1200);
                    return showProtectionMenu();
                }
                return updateMessage("⚠️ إدخال غير صالح. اكتب *هنا* (داخل قروب) أو أرسل ID القروب أو \`0\` للرجوع.");
            }

            if (state === "PROT_JOIN") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1" || input === "تشغيل" || input === "ايقاف") {
                    const cur = getProtectionConfig().joinGuard?.enabled !== false;
                    const val = input === "تشغيل" ? true : (input === "ايقاف" ? false : !cur);
                    updateProt((c) => { c.joinGuard.enabled = val; });
                    return showProtJoin();
                }
                if (input === "2" || input.includes("بدون")) {
                    const cur = !!getProtectionConfig().joinGuard?.autoApproveNoDevice;
                    updateProt((c) => { c.joinGuard.autoApproveNoDevice = !cur; });
                    return showProtJoin();
                }
                if (input === "3" || input.includes("رفض")) {
                    const cur = !!getProtectionConfig().joinGuard?.rejectLinkedRequests;
                    updateProt((c) => { c.joinGuard.rejectLinkedRequests = !cur; });
                    return showProtJoin();
                }
                if (input === "4" || input.includes("ترحيب")) {
                    const cur = getProtectionConfig().joinGuard?.entryMessage?.enabled !== false;
                    updateProt((c) => { c.joinGuard.entryMessage.enabled = !cur; });
                    return showProtJoin();
                }
                if (input === "5" || input === "نص") {
                    state = "PROT_JOIN_TEXT";
                    return updateMessage("✍️ *أرسل النص أو الأمر الجديد عند دخول عضو:*\n`يدعم {user} و {group} و {count}`\n\n`0` ▸ 🔙 *رجوع*");
                }
                return;
            }

            if (state === "PROT_JOIN_TEXT") {
                if (isBack(input)) return showProtJoin();
                updateProt((c) => {
                    c.joinGuard.entryMessage.text = input;
                    c.joinGuard.entryMessage.enabled = true;
                });
                await updateMessage("✅ *تم حفظ وتفعيل نص رسالة الدخول التلقائية.*");
                await sleep(1000);
                return showProtJoin();
            }

            if (state === "PROT_ANTIBOT") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1" || input === "تشغيل" || input === "ايقاف") {
                    const cur = !!getProtectionConfig().antiBotLink?.enabled;
                    const val = input === "تشغيل" ? true : (input === "ايقاف" ? false : !cur);
                    updateProt((c) => { c.antiBotLink.enabled = val; });
                    return showProtAntiBot();
                }
                if (input === "2" || input === "مشرفين") {
                    const cur = getProtectionConfig().antiBotLink?.exemptAdmins !== false;
                    updateProt((c) => { c.antiBotLink.exemptAdmins = !cur; });
                    return showProtAntiBot();
                }
                return;
            }

            if (state === "PROT_CONTACTS") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1" || input === "تشغيل" || input === "ايقاف") {
                    const cur = getProtectionConfig().antiContact?.enabled !== false;
                    const val = input === "تشغيل" ? true : (input === "ايقاف" ? false : !cur);
                    updateProt((c) => { c.antiContact.enabled = val; });
                    return showProtContacts();
                }
                if (input === "2" || input === "مشرفين") {
                    const cur = getProtectionConfig().antiContact?.exemptAdmins !== false;
                    updateProt((c) => { c.antiContact.exemptAdmins = !cur; });
                    return showProtContacts();
                }
                if (input === "3" || input === "طرد") {
                    const cur = getProtectionConfig().antiContact?.kickNonAdmins !== false;
                    updateProt((c) => { c.antiContact.kickNonAdmins = !cur; });
                    return showProtContacts();
                }
                return;
            }

            if (state === "PROT_LINKS") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1" || input === "تشغيل" || input === "ايقاف") {
                    const cur = getProtectionConfig().antiLink?.enabled !== false;
                    const val = input === "تشغيل" ? true : (input === "ايقاف" ? false : !cur);
                    updateProt((c) => { c.antiLink.enabled = val; });
                    return showProtLinks();
                }
                if (input === "2" || input === "مشرفين") {
                    const cur = getProtectionConfig().antiLink?.exemptAdmins !== false;
                    updateProt((c) => { c.antiLink.exemptAdmins = !cur; });
                    return showProtLinks();
                }
                if (input === "3" || input === "طرد") {
                    const cur = !!getProtectionConfig().antiLink?.kickNonAdmins;
                    updateProt((c) => { c.antiLink.kickNonAdmins = !cur; });
                    return showProtLinks();
                }
                return;
            }

            if (state === "PROT_MONITORS") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1" || input === "مشرفين") {
                    const cur = getProtectionConfig().adminMonitor?.enabled !== false;
                    updateProt((c) => { c.adminMonitor.enabled = !cur; });
                    return showProtMonitors();
                }
                if (input === "2" || input === "اجهزة") {
                    const cur = getProtectionConfig().deviceMonitor?.enabled !== false;
                    updateProt((c) => { c.deviceMonitor.enabled = !cur; });
                    return showProtMonitors();
                }
                if (input === "3" || input === "قروب") {
                    const cur = getProtectionConfig().deviceMonitor?.notifyInGroup !== false;
                    updateProt((c) => { c.deviceMonitor.notifyInGroup = !cur; });
                    return showProtMonitors();
                }
                return;
            }

            if (state === "BOT_MENU") {
                if (isBack(input)) return showMainMenu();
                if (input === "1" || input === "اطفاء" || input === "تشغيل") {
                    const cur = getConfigValue('bot');
                    const next = input === "تشغيل" ? 'on' : (input === "اطفاء" ? 'off' : (cur === 'on' ? 'off' : 'on'));
                    updateConfigFile('bot', next);
                    return showBotMenu();
                }
                if (input === "2" || input === "مود") {
                    const cur = getConfigValue('mode');
                    updateConfigFile('mode', cur === 'on' ? 'off' : 'on');
                    return showBotMenu();
                }
                if (input === "3" || input === "ريستارت") {
                    await updateMessage("🔄 *جاري إعادة تشغيل نظام أثير...*");
                    cleanupSession();
                    return performRestart(sock, msg);
                }
                if (input === "4" || input === "لوق" || input === "سجل") {
                    setConsoleLogs(!isConsoleLogsEnabled());
                    return showBotMenu();
                }
                return;
            }

            if (state === "CMD_WAIT") {
                if (isBack(input)) return showMainMenu();
                const cmdName = input.split(" ")[0];
                const filePath = await findFileByCommand(cmdName);
                if (!filePath) return updateMessage("❌ لم يتم العثور على الأمر، حاول مجدداً أو أرسل `0` للرجوع.");
                if (filePath.includes("settings.js")) return updateMessage("⚠️ أمر الإعدادات محمي. اختر أمراً آخر أو `0` للرجوع.");
                temp.targetFile = filePath;
                temp.targetCmd = cmdName;
                return showCmdSettingsMenu();
            }

            if (state === "CMD_EDIT") {
                if (isBack(input)) return showMainMenu();
                const s = readCommandSettings(temp.targetFile);
                let changed = false;
                if (input === "1" || input === "نخبة") { updateCommandSetting(temp.targetFile, "elite", s.elite === "on" ? "off" : "on"); changed = true; }
                else if (input === "2" || input === "قفل") { updateCommandSetting(temp.targetFile, "lock", s.lock === "on" ? "off" : "on"); changed = true; }
                else if (input === "3" || input === "مجموعات") { updateCommandSetting(temp.targetFile, "group", "true"); updateCommandSetting(temp.targetFile, "prv", "false"); changed = true; }
                else if (input === "4" || input === "خاص") { updateCommandSetting(temp.targetFile, "prv", "true"); updateCommandSetting(temp.targetFile, "group", "false"); changed = true; }
                else if (input === "5" || input === "ضبط") { updateCommandSetting(temp.targetFile, "group", "false"); updateCommandSetting(temp.targetFile, "prv", "false"); changed = true; }
                if (changed) {
                    try { await loadPlugins(); } catch {}
                    return showCmdSettingsMenu();
                }
                return;
            }

            if (state === "PREFIX_WAIT") {
                if (isBack(input)) return showMainMenu();
                if (input.includes(" ")) return;
                const newPrefix = input === "فارغ" ? "" : input;
                updateConfigFile('prefix', newPrefix);
                await updateMessage(`✅ *تم تحديث البريفكس إلى:* \`${newPrefix || '(فارغ)'}\``);
                cleanupSession();
                return;
            }

            if (state === "PASS_VIEW") {
                if (isBack(input)) return showMainMenu();
                if (input === "تغير" || input === "تغيير") {
                    state = "PASS_NEW";
                    return updateMessage("🔑 *أدخل كلمة السر الجديدة:*\n`0` ▸ 🔙 *رجوع*");
                }
                return;
            }
            if (state === "PASS_NEW") {
                if (isBack(input)) return showMainMenu();
                temp.password = input;
                state = "PASS_CONFIRM";
                return updateMessage("🔑 *أعد كتابة كلمة السر للتأكيد:*");
            }
            if (state === "PASS_CONFIRM") {
                if (input === temp.password) {
                    setPassword(temp.password);
                    await updateMessage(`✅ *تم تحديث كلمة السر بنجاح:* \`${temp.password}\``);
                } else {
                    await updateMessage("❌ *كلمتا السر غير متطابقتين.*");
                }
                cleanupSession();
                return;
            }

            if (state === "THEME_MENU") {
                if (isBack(input)) return showMainMenu();
                const folders = getThemes();
                if (folders.includes(input)) {
                    setTheme(input);
                    await updateMessage(`🎨 *تم تفعيل الثيم:*\n${THEME_LABELS[input] || input}\n\n🔄 *جاري إعادة التشغيل...*`);
                    cleanupSession();
                    await sleep(800);
                    return performRestart(sock, msg);
                }
                return;
            }

            if (state === "ACCOUNT_MENU") {
                if (isBack(input)) return showMainMenu();
                if (input === "1" || input.includes("اسم")) {
                    state = "ACC_RENAME";
                    return updateMessage("✏️ *أرسل الاسم الجديد للحساب:*\n`0` ▸ 🔙 *رجوع*");
                }
                if (input === "2" || input.includes("خروج")) {
                    state = "ACC_LOGOUT";
                    return updateMessage("⚠️ *هل أنت متأكد من تسجيل الخروج؟*\nاكتب *نعم* للتأكيد أو `0` للإلغاء.");
                }
                if (input === "3" || input.includes("حذف")) {
                    const accName = getCurrentAccountName();
                    if (accName === getMasterAccountName() || accName === 'bot') {
                        await updateMessage("⛔ *لا يمكنك حذف الحساب الرئيسي.*");
                        await sleep(1500);
                        return showAccountMenu();
                    }
                    state = "ACC_DELETE";
                    return updateMessage(`⚠️ *تحذير نهائي!*\nاكتب *حذف* لتأكيد حذف الحساب [ ${accName} ] أو \`0\` للإلغاء.`);
                }
                if ((input === "4" || input.includes("سر")) && fs.existsSync(join(botDir, "enc"))) {
                    state = "ACC_ENC_NEW";
                    return updateMessage("🔐 *أدخل كلمة سر التشفير الجديدة:*\n`0` ▸ 🔙 *رجوع*");
                }
                return;
            }

            if (state === "ACC_RENAME") {
                if (isBack(input)) return showAccountMenu();
                const currentAcc = getCurrentAccountName();
                const forbidden = ["bot", "session", "core", "engine", "themes", "plugins", "accounts", "node_modules"];
                if (!/^[a-zA-Z0-9_\u0600-\u06FF-]+$/.test(input) || forbidden.includes(input.toLowerCase())) {
                    return updateMessage("⚠️ الاسم غير صالح أو محجوز. حاول مجدداً أو أرسل `0` للرجوع.");
                }
                const accountsDir = join(rootDir, "accounts");
                const oldPath = join(accountsDir, currentAcc);
                const newPath = join(accountsDir, input);
                if (fs.existsSync(newPath)) return updateMessage("⚠️ هذا الاسم موجود بالفعل.");
                try {
                    fs.cpSync(oldPath, newPath, { recursive: true });
                    if (fs.existsSync(join(oldPath, "main"))) fs.writeFileSync(join(newPath, "main"), input, "utf8");
                    const accTxtPath = join(accountsDir, "acc.txt");
                    if (fs.existsSync(accTxtPath)) fs.writeFileSync(accTxtPath, `[${input}]`, "utf8");
                    try { fs.rmSync(oldPath, { recursive: true, force: true }); } catch {}
                    await updateMessage(`✅ *تم تغيير اسم الحساب إلى:* \`${input}\`\n🔄 *جاري إعادة التشغيل...*`);
                    cleanupSession();
                    await sleep(1200);
                    return performRestart(sock, msg);
                } catch (e) {
                    return updateMessage(`❌ تعذر تغيير الاسم: ${e?.message}`);
                }
            }

            if (state === "ACC_LOGOUT") {
                if (input === "نعم") {
                    await updateMessage("👋 *جاري تسجيل الخروج...*");
                    logoutAccount();
                    cleanupSession();
                    await sleep(800);
                    return performRestart(sock, msg);
                }
                return showAccountMenu();
            }

            if (state === "ACC_DELETE") {
                if (input === "حذف") {
                    const accName = getCurrentAccountName();
                    logoutAccount();
                    const res = deleteAccount(accName);
                    await updateMessage(res.success ? `✅ *تم حذف الحساب [ ${accName} ].*` : `❌ فشل الحذف: ${res.msg}`);
                    cleanupSession();
                    await sleep(1500);
                    return performRestart(sock, msg);
                }
                return showAccountMenu();
            }

            if (state === "ACC_ENC_NEW") {
                if (isBack(input)) return showAccountMenu();
                if (input.length < 3) return updateMessage("❌ كلمة السر قصيرة جداً.");
                const ok = updateEncryptionPassword(input);
                await updateMessage(ok ? `✅ *تم تحديث كلمة سر التشفير:* \`${input}\`` : "❌ فشل تحديث التشفير.");
                await sleep(1200);
                return showAccountMenu();
            }
        }
    };

    sock.ev.on("messages.upsert", listener);
    timeoutId = setTimeout(() => cleanupSession(), 300_000);
    activeSessions.set(chatId, { listener, timeout: timeoutId });
}

export default { Atheer, execute };
