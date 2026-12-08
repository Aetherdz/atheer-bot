// ══════════════════════════════════════════════════════════════════════════════
//  settings.js — لوحة تحكم أثير التفاعلية بالأزرار (Atheer v2.1 Interactive)
//  - أزرار حقيقية (single_select + quick_reply + زر Dev) عبر toxic-baileys
//  - تصميم مضغوط يوفر المساحة مع دعم كامل للضغط على الأزرار أو كتابة الأرقام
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
    getCommandCooldown,
    setCommandCooldown,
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
import {
    DEV_BUTTON,
    SITE_BUTTON,
    quickButton,
    selectMenuButton,
    extractMessageInput,
    sendInteractiveCard,
    atheerCard,
} from '../../core/ui.js';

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
    description: "لوحة تحكم أثير التفاعلية بالأزرار (حماية + سبام + حالات + بوت + ثيم + حساب)",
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
    '1': 'Atheer Cyber (سماوي)',
    '2': 'Atheer Matrix (أخضر)',
    '3': 'Atheer Crimson (أحمر)',
    '4': 'Atheer Royal Gold (ذهبي)',
    '5': 'Atheer Stealth (رمادي)',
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
    } catch { return false; }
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
        return "خطأ";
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

async function performRestart(sock, msg) {
    const decode = (jid) => (jidDecode(jid)?.user || jid.split('@')[0]) + '@s.whatsapp.net';
    const sender = decode(msg.key.participant || msg.participant || msg.key.remoteJid);
    console.log(chalk.cyan(`[ATHEER] Restart initiated by ${sender}`));
    try { await global.__flushAuthKeys?.(); } catch {}
    await sleep(300);
    process.send?.('reset');
    await sleep(200);
    process.exit(0);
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

const isBack = (s) => ['0', 'رجوع', 'عودة', 'الغاء', 'set_back'].includes(s);
const badge = (v) => (v ? '✅ مفعّل' : '⛔ متوقف');
const dot = (v) => (v ? '🟢' : '🔴');

async function execute({ sock, msg }) {
    const chatId = msg.key.remoteJid;
    const sender = msg.key.participant || chatId;

    if (activeSessions.has(chatId)) {
        const prev = activeSessions.get(chatId);
        sock.ev.off("messages.upsert", prev.listener);
        clearTimeout(prev.timeout);
        activeSessions.delete(chatId);
    }

    let state = "MAIN";
    const temp = { password: "", targetFile: "", targetCmd: "" };
    let timeoutId = null;

    const cleanupSession = () => {
        if (timeoutId) { clearTimeout(timeoutId); timeoutId = null; }
        sock.ev.off("messages.upsert", listener);
        activeSessions.delete(chatId);
    };

    const sendSimple = async (title, body) => {
        await sock.sendMessage(chatId, { text: atheerCard(title, body) });
    };

    const updateProt = (fn) => updateProtectionConfig((cfg) => { fn(cfg); return cfg; });

    /* ======================== القوائم التفاعلية المضغوطة ======================== */

    const showMainMenu = async (quoted = null) => {
        state = "MAIN";
        const curPrefix = getConfigValue('prefix') || 'فارغ';
        const botOn = getConfigValue('bot') === 'on';
        const logsOn = isConsoleLogsEnabled();
        const cd = getCommandCooldown();

        const body =
            `البوت: ${botOn ? 'يعمل' : 'متوقف'} · البريفكس: \`${curPrefix}\`\n` +
            `اللوق: ${logsOn ? 'ظاهر' : 'مخفي'} · التقييد: ${cd.enabled ? cd.seconds + 'ث' : 'مغلق'}`;

        await sendInteractiveCard(sock, chatId, {
            title: 'لوحة تحكم أثير.',
            body,
            buttons: [
                selectMenuButton('فتح الإعدادات', [
                    {
                        title: 'أقسام أثير',
                        rows: [
                            { title: 'الحماية الشاملة', description: 'السبام، الحالات، الروابط، الطلبات، البوتات، الإشعارات', id: '1' },
                            { title: 'تحكم البوت واللوق', description: 'تشغيل/إيقاف، النخبة، اللوق، التقييد، ريستارت', id: '2' },
                            { title: 'صلاحيات الأوامر', description: 'تخصيص نخبة / قفل / قروب / خاص لأي أمر', id: '3' },
                            { title: 'تغيير البريفكس', description: `الرمز الحالي: ${curPrefix}`, id: '4' },
                            { title: 'كلمة سر القفل', description: 'عرض وتغيير كلمة المرور', id: '5' },
                            { title: 'ثيمات التيرمنال', description: '5 ثيمات ATHEER', id: '6' },
                            { title: 'إدارة الحساب', description: 'تغيير الاسم، تسجيل خروج، حذف', id: '7' },
                        ],
                    },
                ]),
                quickButton('الحماية', '1'),
                DEV_BUTTON,
            ],
            fallbackHint: '`1` الحماية | `2` البوت | `3` الأوامر | `4` البريفكس | `5` الباسوورد | `6` الثيم | `7` الحساب',
            quoted,
        });
    };

    const showProtectionMenu = async () => {
        state = "PROT_MENU";
        const c = getProtectionConfig();
        const stateOf = (v) => (v ? 'مفعّل' : 'متوقف');
        const body =
            `السبام: ${stateOf(c.antiSpam?.enabled)} · الحالات: ${stateOf(c.antiStatus?.enabled)}\n` +
            `جهات الاتصال: ${stateOf(c.antiContact?.enabled !== false)} · الروابط: ${stateOf(c.antiLink?.enabled !== false)}\n` +
            `الطلبات: ${stateOf(c.joinGuard?.enabled !== false)} · البوتات: ${stateOf(c.antiBotLink?.enabled)}\n` +
            `المراقب: ${stateOf(c.adminMonitor?.enabled !== false)} · الإشعارات: ${getNotifyGroup() ? 'قروب مربوط' : 'الأونر تلقائياً'}`;

        await sendInteractiveCard(sock, chatId, {
            title: 'الحماية الشاملة.',
            body,
            buttons: [
                selectMenuButton('اختر قسم الحماية', [
                    {
                        title: 'دروع الحماية',
                        rows: [
                            { title: 'قروب الإشعارات الرئيسي', description: getNotifyGroup() || 'تلقائي للأونر', id: '1' },
                            { title: 'مضاد السبام والتعليق', description: `قفل ${c.antiSpam?.lockSec || 15}ث عند +${c.antiSpam?.maxMessages || 5} رسائل`, id: '2' },
                            { title: 'حذف حالات القروب', description: stateOf(c.antiStatus?.enabled), id: '3' },
                            { title: 'الطلبات والدخول', description: `قبول الآمنين: ${stateOf(c.joinGuard?.autoApproveNoDevice)}`, id: '4' },
                            { title: 'طرد رابطي البوتات', description: stateOf(c.antiBotLink?.enabled), id: '5' },
                            { title: 'حماية جهات الاتصال', description: stateOf(c.antiContact?.enabled !== false), id: '6' },
                            { title: 'حذف الروابط تلقائياً', description: stateOf(c.antiLink?.enabled !== false), id: '7' },
                            { title: 'مراقب المشرفين والأجهزة', description: stateOf(c.adminMonitor?.enabled !== false), id: '8' },
                        ],
                    },
                ]),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` إشعارات | `2` سبام | `3` حالات | `4` طلبات | `5` بوتات | `6` جهات | `7` روابط | `8` مراقب | `0` رجوع',
        });
    };

    const showProtNotify = async () => {
        state = "PROT_NOTIFY";
        await sendInteractiveCard(sock, chatId, {
            title: 'قروب الإشعارات.',
            body: `الحالي: \`${getNotifyGroup() || 'تلقائي للأونر'}\`\nأرسل ID القروب أو اضغط تعيين هذا القروب.`,
            buttons: [
                ...(chatId.endsWith('@g.us') ? [quickButton('تعيين هذا القروب', 'هنا')] : []),
                quickButton('إزالة القروب', 'ايقاف'),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: 'اكتب *هنا* (داخل قروب) أو ID القروب أو `0` للرجوع',
        });
    };

    const showProtSpam = async () => {
        state = "PROT_SPAM";
        const sp = getProtectionConfig().antiSpam || {};
        await sendInteractiveCard(sock, chatId, {
            title: 'مضاد السبام.',
            body:
                `الحالة العامة: ${sp.enabled ? 'مفعّل' : 'متوقف'}\n` +
                `الحد: +${sp.maxMessages || 5} رسائل · قفل ${sp.lockSec || 15}ث · Virtex: ${sp.antiVirtex !== false ? 'مفعّل' : 'متوقف'}`,
            buttons: [
                quickButton(sp.enabled ? 'إيقاف عام' : 'تشغيل عام', '1'),
                quickButton(sp.antiVirtex !== false ? 'إيقاف Virtex' : 'تشغيل Virtex', '2'),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` تشغيل/إيقاف | `2` Virtex | `0` رجوع',
        });
    };

    const showProtStatus = async () => {
        state = "PROT_STATUS";
        const st = getProtectionConfig().antiStatus || {};
        await sendInteractiveCard(sock, chatId, {
            title: 'حذف حالات القروب.',
            body:
                `الحالة العامة: ${st.enabled ? 'مفعّل' : 'متوقف'}\n` +
                `استثناء المشرفين: ${st.exemptAdmins !== false ? 'مفعّل' : 'متوقف'}`,
            buttons: [
                quickButton(st.enabled ? 'إيقاف عام' : 'تشغيل عام', '1'),
                quickButton('استثناء المشرفين', '2'),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` تشغيل/إيقاف | `2` مشرفين | `0` رجوع',
        });
    };

    const showProtJoin = async () => {
        state = "PROT_JOIN";
        const jg = getProtectionConfig().joinGuard || {};
        const em = jg.entryMessage || {};
        await sendInteractiveCard(sock, chatId, {
            title: 'الطلبات والدخول.',
            body:
                `قبول الآمنين: ${jg.autoApproveNoDevice ? 'مفعّل' : 'متوقف'} · رفض الرابطين: ${jg.rejectLinkedRequests ? 'مفعّل' : 'متوقف'}\n` +
                `رسالة الدخول: ${em.enabled !== false ? 'مفعّلة' : 'متوقفة'}`,
            buttons: [
                selectMenuButton('تعديل الخيارات', [{
                    title: 'خيارات الطلبات والدخول',
                    rows: [
                        { title: jg.autoApproveNoDevice ? 'إيقاف قبول الآمنين' : 'تفعيل قبول الآمنين', description: 'قبول من ليس لديه جهاز مرتبط', id: '2' },
                        { title: jg.rejectLinkedRequests ? 'إيقاف رفض الرابطين' : 'تفعيل رفض الرابطين', description: 'رفض رابطي الأجهزة تلقائياً', id: '3' },
                        { title: em.enabled !== false ? 'إيقاف رسالة الدخول' : 'تفعيل رسالة الدخول', description: 'الترحيب التلقائي عند الدخول', id: '4' },
                        { title: 'تعديل نص الترحيب', description: 'تغيير رسالة الدخول الافتراضية', id: '5' },
                    ],
                }]),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` الفحص | `2` آمنين | `3` رفض رابطين | `4` ترحيب | `5` تعديل النص | `0` رجوع',
        });
    };

    const showProtAntiBot = async () => {
        state = "PROT_ANTIBOT";
        const ab = getProtectionConfig().antiBotLink || {};
        await sendInteractiveCard(sock, chatId, {
            title: 'طرد رابطي البوتات.',
            body:
                `الحالة العامة: ${ab.enabled ? 'مفعّل' : 'متوقف'}\n` +
                `استثناء المشرفين: ${ab.exemptAdmins !== false ? 'مفعّل' : 'متوقف'}`,
            buttons: [
                quickButton(ab.enabled ? 'إيقاف عام' : 'تشغيل عام', '1'),
                quickButton('استثناء المشرفين', '2'),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` تشغيل/إيقاف | `2` مشرفين | `0` رجوع',
        });
    };

    const showProtContacts = async () => {
        state = "PROT_CONTACTS";
        const ac = getProtectionConfig().antiContact || {};
        await sendInteractiveCard(sock, chatId, {
            title: 'حماية جهات الاتصال.',
            body:
                `الحالة: ${ac.enabled !== false ? 'مفعّل' : 'متوقف'}\n` +
                `استثناء المشرفين: ${ac.exemptAdmins !== false ? 'مفعّل' : 'متوقف'} · الطرد: ${ac.kickNonAdmins !== false ? 'مفعّل' : 'متوقف'}`,
            buttons: [
                selectMenuButton('تعديل الخيارات', [{
                    title: 'خيارات جهات الاتصال',
                    rows: [
                        { title: ac.enabled !== false ? 'إيقاف الحماية' : 'تشغيل الحماية', description: 'تشغيل أو إيقاف حذف جهات الاتصال', id: '1' },
                        { title: 'تبديل استثناء المشرفين', description: ac.exemptAdmins !== false ? 'مفعّل حالياً' : 'متوقف حالياً', id: '2' },
                        { title: ac.kickNonAdmins !== false ? 'حذف فقط (إيقاف الطرد)' : 'تفعيل الطرد', description: 'طرد مرسل جهة الاتصال غير المشرف', id: '3' },
                    ],
                }]),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` تشغيل/إيقاف | `2` مشرفين | `3` طرد | `0` رجوع',
        });
    };

    const showProtLinks = async () => {
        state = "PROT_LINKS";
        const al = getProtectionConfig().antiLink || {};
        await sendInteractiveCard(sock, chatId, {
            title: 'حذف الروابط.',
            body:
                `الحالة: ${al.enabled !== false ? 'مفعّل' : 'متوقف'}\n` +
                `استثناء المشرفين: ${al.exemptAdmins !== false ? 'مفعّل' : 'متوقف'} · الطرد: ${al.kickNonAdmins ? 'مفعّل' : 'متوقف'}`,
            buttons: [
                selectMenuButton('تعديل الخيارات', [{
                    title: 'خيارات الروابط',
                    rows: [
                        { title: al.enabled !== false ? 'إيقاف الحماية' : 'تشغيل الحماية', description: 'تشغيل أو إيقاف حذف الروابط', id: '1' },
                        { title: 'تبديل استثناء المشرفين', description: al.exemptAdmins !== false ? 'مفعّل حالياً' : 'متوقف حالياً', id: '2' },
                        { title: al.kickNonAdmins ? 'حذف فقط (إيقاف الطرد)' : 'تفعيل الطرد', description: 'طرد مرسل الرابط غير المشرف', id: '3' },
                    ],
                }]),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` تشغيل/إيقاف | `2` مشرفين | `3` طرد | `0` رجوع',
        });
    };

    const showProtMonitors = async () => {
        state = "PROT_MONITORS";
        const c = getProtectionConfig();
        const am = c.adminMonitor || {};
        const dm = c.deviceMonitor || {};
        await sendInteractiveCard(sock, chatId, {
            title: 'مراقب المشرفين والأجهزة.',
            body:
                `مراقب المشرفين: ${am.enabled !== false ? 'مفعّل' : 'متوقف'}\n` +
                `مراقب الأجهزة (${dm.intervalSec || 10}ث): ${dm.enabled !== false ? 'مفعّل' : 'متوقف'}`,
            buttons: [
                selectMenuButton('تعديل المراقبة', [{
                    title: 'خيارات المراقبة',
                    rows: [
                        { title: am.enabled !== false ? 'إيقاف مراقب المشرفين' : 'تشغيل مراقب المشرفين', description: 'رصد الترقية والسحب في كل القروبات', id: '1' },
                        { title: dm.enabled !== false ? 'إيقاف مراقب الأجهزة' : 'تشغيل مراقب الأجهزة', description: 'فحص الأجهزة المرتبطة بالحساب', id: '2' },
                        { title: 'تبديل التنبيه بالقروب الرئيسي', description: dm.notifyInGroup !== false ? 'مفعّل حالياً' : 'متوقف حالياً', id: '3' },
                    ],
                }]),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` مشرفين | `2` أجهزة | `3` قروب | `0` رجوع',
        });
    };

    const showBotMenu = async () => {
        state = "BOT_MENU";
        const botOn = getConfigValue('bot') === 'on';
        const modeOn = getConfigValue('mode') === 'on';
        const logsOn = isConsoleLogsEnabled();
        const cd = getCommandCooldown();

        await sendInteractiveCard(sock, chatId, {
            title: 'تحكم البوت واللوق.',
            body:
                `البوت: ${botOn ? 'يعمل' : 'متوقف'} · وضع النخبة: ${modeOn ? 'مفعّل' : 'للجميع'}\n` +
                `اللوق: ${logsOn ? 'ظاهر' : 'مخفي'} · التقييد: ${cd.enabled ? cd.seconds + 'ث' : 'مغلق'}`,
            buttons: [
                selectMenuButton('خيارات البوت', [
                    {
                        title: 'تحكم النظام',
                        rows: [
                            { title: botOn ? 'إيقاف البوت' : 'تشغيل البوت', description: 'تشغيل أو إيقاف استجابة البوت', id: '1' },
                            { title: modeOn ? 'فتح للجميع' : 'وضع النخبة فقط', description: 'تقييد البوت على النخبة أو فتحه للجميع', id: '2' },
                            { title: logsOn ? 'إخفاء اللوق' : 'إظهار اللوق', description: 'تبديل عرض سجلات التيرمنال', id: '4' },
                            { title: cd.enabled ? 'إيقاف تقييد الردود' : 'تشغيل تقييد الردود', description: `المهلة: ${cd.seconds}ث`, id: '5' },
                            { title: 'إعادة تشغيل (ريستارت)', description: 'إعادة تشغيل آمنة مع حفظ الجلسة', id: '3' },
                        ],
                    },
                ]),
                quickButton(logsOn ? 'إخفاء اللوق' : 'إظهار اللوق', '4'),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` البوت | `2` نخبة | `3` ريستارت | `4` اللوق | `5` التقييد | `0` رجوع',
        });
    };

    const showThemeMenu = async () => {
        state = "THEME_MENU";
        const folders = getThemes();
        if (!folders.length) return sendSimple('الثيمات.', 'لا توجد ثيمات مثبتة.');
        const settingsPath = join(themesDir, "settings.txt");
        const current = fs.existsSync(settingsPath)
            ? fs.readFileSync(settingsPath, "utf8").trim().replace(/[\[\]]/g, '')
            : '1';

        await sendInteractiveCard(sock, chatId, {
            title: 'ثيمات التيرمنال.',
            body: `الثيم الحالي: \`${THEME_LABELS[current] || current}\``,
            buttons: [
                selectMenuButton('اختر الثيم', [
                    {
                        title: 'ثيمات ATHEER',
                        rows: folders.map((f) => ({
                            title: THEME_LABELS[f] || `ثيم ${f}`,
                            description: f === current ? 'مفعّل حالياً' : 'اضغط للتفعيل وإعادة التشغيل',
                            id: f,
                        })),
                    },
                ]),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: folders.map((f) => `\`${f}\` ${THEME_LABELS[f] || f}`).join('\n') + '\n`0` رجوع',
        });
    };

    const showAccountMenu = async () => {
        state = "ACCOUNT_MENU";
        const accName = getCurrentAccountName() || "atheer";
        await sendInteractiveCard(sock, chatId, {
            title: 'إدارة الحساب.',
            body: `الحساب النشط: \`${accName}\``,
            buttons: [
                selectMenuButton('خيارات الحساب', [{
                    title: 'إدارة الحساب',
                    rows: [
                        { title: 'تغيير اسم الحساب', description: 'إعادة تسمية مجلد الحساب', id: '1' },
                        { title: 'تسجيل خروج', description: 'فصل جلسة واتساب الحالية', id: '2' },
                        { title: 'حذف الحساب', description: 'حذف الحساب نهائياً', id: '3' },
                    ],
                }]),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` تغيير الاسم | `2` تسجيل خروج | `3` حذف | `0` رجوع',
        });
    };

    const showCmdSettingsMenu = async () => {
        state = "CMD_EDIT";
        const s = readCommandSettings(temp.targetFile);
        await sendInteractiveCard(sock, chatId, {
            title: `صلاحيات الأمر: ${temp.targetCmd}.`,
            body:
                `نخبة: ${s.elite === "on" ? "مفعّل" : "لا"} · قفل: ${s.lock === "on" ? "مفعّل" : "لا"}\n` +
                `مجموعات: ${s.group ? "نعم" : "لا"} · خاص: ${s.prv ? "نعم" : "لا"}`,
            buttons: [
                selectMenuButton('تعديل الصلاحيات', [{
                    title: 'صلاحيات الأمر',
                    rows: [
                        { title: 'تبديل وضع النخبة', description: s.elite === "on" ? 'مفعّل حالياً' : 'للجميع حالياً', id: '1' },
                        { title: 'تبديل كلمة السر (القفل)', description: s.lock === "on" ? 'مقفول حالياً' : 'مفتوح حالياً', id: '2' },
                        { title: 'قروبات فقط', description: 'تشغيل الأمر في القروبات فقط', id: '3' },
                        { title: 'خاص فقط', description: 'تشغيل الأمر في الخاص فقط', id: '4' },
                        { title: 'في كل مكان', description: 'القروبات والخاص معاً', id: '5' },
                    ],
                }]),
                quickButton('رجوع', '0'),
            ],
            fallbackHint: '`1` نخبة | `2` قفل | `3` مجموعات | `4` خاص | `5` كل مكان | `0` رجوع',
        });
    };

    /* ======================== معالج الضغط والرسائل ======================== */

    const listener = async ({ messages }) => {
        for (const newMsg of messages || []) {
            if (!newMsg?.message || newMsg.key?.remoteJid !== chatId) continue;
            const newSender = newMsg.key.participant || newMsg.key.remoteJid;
            if (newSender !== sender) continue;

            const input = extractMessageInput(newMsg);
            if (!input) continue;

            if (state === "MAIN") {
                if (input === "1" || input === "حماية" || input === "الحماية") return showProtectionMenu();
                if (input === "2" || input === "بوت" || input === "البوت") return showBotMenu();
                if (input === "3" || input === "اوامر" || input === "الأوامر") {
                    state = "CMD_WAIT";
                    return sendSimple('تخصيص أمر.', '✍️ أرسل *اسم الأمر* المراد تعديله (أو `0` للرجوع):');
                }
                if (input === "4" || input === "بريفكس" || input === "البريفكس") {
                    state = "PREFIX_WAIT";
                    return sendSimple('تغيير البريفكس.', `البريفكس الحالي: \`${getConfigValue('prefix') || 'فارغ'}\`\nأرسل الرمز الجديد أو *فارغ* (أو \`0\` للرجوع):`);
                }
                if (input === "5" || input === "باسوورد" || input === "كلمة السر") {
                    state = "PASS_VIEW";
                    return sendInteractiveCard(sock, chatId, {
                        title: 'كلمة سر القفل.',
                        body: `🔑 الحالية: \`${getPassword()}\``,
                        buttons: [quickButton('✏️ تغيير كلمة السر', 'تغير'), quickButton('🔙 رجوع', '0')],
                        fallbackHint: 'اكتب *تغير* للتعديل أو `0` للرجوع',
                    });
                }
                if (input === "6" || input === "ثيم" || input === "الثيمات") return showThemeMenu();
                if (input === "7" || input === "حساب" || input === "الحساب") return showAccountMenu();
                return;
            }

            if (state === "PROT_MENU") {
                if (isBack(input)) return showMainMenu();
                if (input === "1" || input.includes("قروب") || input.includes("اشعار")) return showProtNotify();
                if (input === "2" || input.includes("سبام") || input.includes("اغراق")) return showProtSpam();
                if (input === "3" || input.includes("حالات")) return showProtStatus();
                if (input === "4" || input.includes("طلب") || input.includes("دخول")) return showProtJoin();
                if (input === "5" || input.includes("بوت")) return showProtAntiBot();
                if (input === "6" || input.includes("جهات")) return showProtContacts();
                if (input === "7" || input.includes("روابط")) return showProtLinks();
                if (input === "8" || input.includes("مراقب") || input.includes("اجهزة")) return showProtMonitors();
                return;
            }

            if (state === "PROT_NOTIFY") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "هنا") {
                    if (!chatId.endsWith('@g.us')) return sendSimple('تنبيه.', '⚠️ اكتب *هنا* داخل قروب أو أرسل ID القروب.');
                    setNotifyGroup(chatId);
                    await sendSimple('تم الحفظ.', `✅ قروب الإشعارات: \`${chatId}\``);
                    return showProtectionMenu();
                }
                if (input === "ايقاف" || input === "حذف") {
                    setNotifyGroup('');
                    await sendSimple('تمت الإزالة.', '⛔ تمت إزالة قروب الإشعارات.');
                    return showProtectionMenu();
                }
                if (/^\d{8,}(?:-\d+)?(?:@g\.us)?$/.test(input)) {
                    const target = input.endsWith('@g.us') ? input : `${input}@g.us`;
                    setNotifyGroup(target);
                    await sendSimple('تم الحفظ.', `✅ قروب الإشعارات: \`${target}\``);
                    return showProtectionMenu();
                }
                return sendSimple('إدخال غير صالح.', 'أرسل ID القروب أو اضغط *تعيين هذا القروب* أو `0` للرجوع.');
            }

            if (state === "PROT_SPAM") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1") {
                    const cur = !!getProtectionConfig().antiSpam?.enabled;
                    updateProt((c) => { c.antiSpam.enabled = !cur; });
                    return showProtSpam();
                }
                if (input === "2") {
                    const cur = getProtectionConfig().antiSpam?.antiVirtex !== false;
                    updateProt((c) => { c.antiSpam.antiVirtex = !cur; });
                    return showProtSpam();
                }
                return;
            }

            if (state === "PROT_STATUS") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1") {
                    const cur = !!getProtectionConfig().antiStatus?.enabled;
                    updateProt((c) => { c.antiStatus.enabled = !cur; });
                    return showProtStatus();
                }
                if (input === "2") {
                    const cur = getProtectionConfig().antiStatus?.exemptAdmins !== false;
                    updateProt((c) => { c.antiStatus.exemptAdmins = !cur; });
                    return showProtStatus();
                }
                return;
            }

            if (state === "PROT_JOIN") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1") {
                    const cur = getProtectionConfig().joinGuard?.enabled !== false;
                    updateProt((c) => { c.joinGuard.enabled = !cur; });
                    return showProtJoin();
                }
                if (input === "2") {
                    const cur = !!getProtectionConfig().joinGuard?.autoApproveNoDevice;
                    updateProt((c) => { c.joinGuard.autoApproveNoDevice = !cur; });
                    return showProtJoin();
                }
                if (input === "3") {
                    const cur = !!getProtectionConfig().joinGuard?.rejectLinkedRequests;
                    updateProt((c) => { c.joinGuard.rejectLinkedRequests = !cur; });
                    return showProtJoin();
                }
                if (input === "4") {
                    const cur = getProtectionConfig().joinGuard?.entryMessage?.enabled !== false;
                    updateProt((c) => { c.joinGuard.entryMessage.enabled = !cur; });
                    return showProtJoin();
                }
                if (input === "5" || input === "نص") {
                    state = "PROT_JOIN_TEXT";
                    return sendSimple('تعديل رسالة الدخول.', '✍️ أرسل النص الجديد (يدعم `{user}` و `{group}` و `{count}`) أو `0` للرجوع:');
                }
                return;
            }

            if (state === "PROT_JOIN_TEXT") {
                if (isBack(input)) return showProtJoin();
                updateProt((c) => {
                    c.joinGuard.entryMessage.text = input;
                    c.joinGuard.entryMessage.enabled = true;
                });
                return showProtJoin();
            }

            if (state === "PROT_ANTIBOT") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1") {
                    const cur = !!getProtectionConfig().antiBotLink?.enabled;
                    updateProt((c) => { c.antiBotLink.enabled = !cur; });
                    return showProtAntiBot();
                }
                if (input === "2") {
                    const cur = getProtectionConfig().antiBotLink?.exemptAdmins !== false;
                    updateProt((c) => { c.antiBotLink.exemptAdmins = !cur; });
                    return showProtAntiBot();
                }
                return;
            }

            if (state === "PROT_CONTACTS") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1") {
                    const cur = getProtectionConfig().antiContact?.enabled !== false;
                    updateProt((c) => { c.antiContact.enabled = !cur; });
                    return showProtContacts();
                }
                if (input === "2") {
                    const cur = getProtectionConfig().antiContact?.exemptAdmins !== false;
                    updateProt((c) => { c.antiContact.exemptAdmins = !cur; });
                    return showProtContacts();
                }
                if (input === "3") {
                    const cur = getProtectionConfig().antiContact?.kickNonAdmins !== false;
                    updateProt((c) => { c.antiContact.kickNonAdmins = !cur; });
                    return showProtContacts();
                }
                return;
            }

            if (state === "PROT_LINKS") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1") {
                    const cur = getProtectionConfig().antiLink?.enabled !== false;
                    updateProt((c) => { c.antiLink.enabled = !cur; });
                    return showProtLinks();
                }
                if (input === "2") {
                    const cur = getProtectionConfig().antiLink?.exemptAdmins !== false;
                    updateProt((c) => { c.antiLink.exemptAdmins = !cur; });
                    return showProtLinks();
                }
                if (input === "3") {
                    const cur = !!getProtectionConfig().antiLink?.kickNonAdmins;
                    updateProt((c) => { c.antiLink.kickNonAdmins = !cur; });
                    return showProtLinks();
                }
                return;
            }

            if (state === "PROT_MONITORS") {
                if (isBack(input)) return showProtectionMenu();
                if (input === "1") {
                    const cur = getProtectionConfig().adminMonitor?.enabled !== false;
                    updateProt((c) => { c.adminMonitor.enabled = !cur; });
                    return showProtMonitors();
                }
                if (input === "2") {
                    const cur = getProtectionConfig().deviceMonitor?.enabled !== false;
                    updateProt((c) => { c.deviceMonitor.enabled = !cur; });
                    return showProtMonitors();
                }
                if (input === "3") {
                    const cur = getProtectionConfig().deviceMonitor?.notifyInGroup !== false;
                    updateProt((c) => { c.deviceMonitor.notifyInGroup = !cur; });
                    return showProtMonitors();
                }
                return;
            }

            if (state === "BOT_MENU") {
                if (isBack(input)) return showMainMenu();
                if (input === "1") {
                    updateConfigFile('bot', getConfigValue('bot') === 'on' ? 'off' : 'on');
                    return showBotMenu();
                }
                if (input === "2") {
                    updateConfigFile('mode', getConfigValue('mode') === 'on' ? 'off' : 'on');
                    return showBotMenu();
                }
                if (input === "3") {
                    await sendSimple('إعادة التشغيل.', '🔄 جاري إعادة تشغيل بوت أثير...');
                    cleanupSession();
                    return performRestart(sock, msg);
                }
                if (input === "4") {
                    setConsoleLogs(!isConsoleLogsEnabled());
                    return showBotMenu();
                }
                if (input === "5") {
                    const cd = getCommandCooldown();
                    setCommandCooldown({ enabled: !cd.enabled });
                    return showBotMenu();
                }
                return;
            }

            if (state === "CMD_WAIT") {
                if (isBack(input)) return showMainMenu();
                const cmdName = input.split(" ")[0];
                const filePath = await findFileByCommand(cmdName);
                if (!filePath) return sendSimple('غير موجود.', '❌ لم يتم العثور على الأمر، حاول مجدداً أو `0` للرجوع.');
                if (filePath.includes("settings.js")) return sendSimple('محمي.', '⚠️ أمر الإعدادات محمي.');
                temp.targetFile = filePath;
                temp.targetCmd = cmdName;
                return showCmdSettingsMenu();
            }

            if (state === "CMD_EDIT") {
                if (isBack(input)) return showMainMenu();
                const s = readCommandSettings(temp.targetFile);
                let changed = false;
                if (input === "1") { updateCommandSetting(temp.targetFile, "elite", s.elite === "on" ? "off" : "on"); changed = true; }
                else if (input === "2") { updateCommandSetting(temp.targetFile, "lock", s.lock === "on" ? "off" : "on"); changed = true; }
                else if (input === "3") { updateCommandSetting(temp.targetFile, "group", "true"); updateCommandSetting(temp.targetFile, "prv", "false"); changed = true; }
                else if (input === "4") { updateCommandSetting(temp.targetFile, "prv", "true"); updateCommandSetting(temp.targetFile, "group", "false"); changed = true; }
                else if (input === "5") { updateCommandSetting(temp.targetFile, "group", "false"); updateCommandSetting(temp.targetFile, "prv", "false"); changed = true; }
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
                await sendSimple('تم التحديث.', `✅ البريفكس الجديد: \`${newPrefix || '(فارغ)'}\``);
                cleanupSession();
                return;
            }

            if (state === "PASS_VIEW") {
                if (isBack(input)) return showMainMenu();
                if (input === "تغير" || input === "تغيير") {
                    state = "PASS_NEW";
                    return sendSimple('تغيير كلمة السر.', '🔑 أرسل كلمة السر الجديدة (أو `0` للرجوع):');
                }
                return;
            }
            if (state === "PASS_NEW") {
                if (isBack(input)) return showMainMenu();
                temp.password = input;
                state = "PASS_CONFIRM";
                return sendSimple('تأكيد كلمة السر.', '🔑 أعد كتابة كلمة السر للتأكيد:');
            }
            if (state === "PASS_CONFIRM") {
                if (input === temp.password) {
                    setPassword(temp.password);
                    await sendSimple('تم التحديث.', `✅ كلمة السر الجديدة: \`${temp.password}\``);
                } else {
                    await sendSimple('خطأ.', '❌ كلمتا السر غير متطابقتين.');
                }
                cleanupSession();
                return;
            }

            if (state === "THEME_MENU") {
                if (isBack(input)) return showMainMenu();
                if (getThemes().includes(input)) {
                    setTheme(input);
                    await sendSimple('تم تغيير الثيم.', `🎨 الثيم: *${THEME_LABELS[input] || input}*\n🔄 جاري إعادة التشغيل...`);
                    cleanupSession();
                    await sleep(800);
                    return performRestart(sock, msg);
                }
                return;
            }

            if (state === "ACCOUNT_MENU") {
                if (isBack(input)) return showMainMenu();
                if (input === "1") {
                    state = "ACC_RENAME";
                    return sendSimple('تغيير اسم الحساب.', '✏️ أرسل الاسم الجديد (أو `0` للرجوع):');
                }
                if (input === "2") {
                    state = "ACC_LOGOUT";
                    return sendInteractiveCard(sock, chatId, {
                        title: 'تأكيد تسجيل الخروج.',
                        body: '⚠️ هل أنت متأكد من تسجيل الخروج؟',
                        buttons: [quickButton('✅ نعم', 'نعم'), quickButton('🔙 إلغاء', '0')],
                        fallbackHint: 'اكتب *نعم* أو `0` للإلغاء',
                    });
                }
                if (input === "3") {
                    const accName = getCurrentAccountName();
                    if (accName === getMasterAccountName() || accName === 'bot') {
                        await sendSimple('محمي.', '⛔ لا يمكنك حذف الحساب الرئيسي.');
                        return showAccountMenu();
                    }
                    state = "ACC_DELETE";
                    return sendSimple('حذف الحساب.', `⚠️ اكتب *حذف* لتأكيد حذف [ ${accName} ] أو \`0\` للإلغاء.`);
                }
                return;
            }

            if (state === "ACC_RENAME") {
                if (isBack(input)) return showAccountMenu();
                const currentAcc = getCurrentAccountName();
                const forbidden = ["bot", "session", "core", "engine", "themes", "plugins", "accounts", "node_modules"];
                if (!/^[a-zA-Z0-9_\u0600-\u06FF-]+$/.test(input) || forbidden.includes(input.toLowerCase())) {
                    return sendSimple('اسم غير صالح.', '⚠️ الاسم محجوز أو يحتوي رموزاً غير مسموحة.');
                }
                const accountsDir = join(rootDir, "accounts");
                const oldPath = join(accountsDir, currentAcc);
                const newPath = join(accountsDir, input);
                if (fs.existsSync(newPath)) return sendSimple('موجود.', '⚠️ هذا الاسم مستخدم بالفعل.');
                try {
                    fs.cpSync(oldPath, newPath, { recursive: true });
                    if (fs.existsSync(join(oldPath, "main"))) fs.writeFileSync(join(newPath, "main"), input, "utf8");
                    const accTxtPath = join(accountsDir, "acc.txt");
                    if (fs.existsSync(accTxtPath)) fs.writeFileSync(accTxtPath, `[${input}]`, "utf8");
                    try { fs.rmSync(oldPath, { recursive: true, force: true }); } catch {}
                    await sendSimple('تم تغيير الاسم.', `✅ الاسم الجديد: \`${input}\`\n🔄 جاري إعادة التشغيل...`);
                    cleanupSession();
                    await sleep(1000);
                    return performRestart(sock, msg);
                } catch (e) {
                    return sendSimple('خطأ.', `❌ ${e?.message}`);
                }
            }

            if (state === "ACC_LOGOUT") {
                if (input === "نعم") {
                    await sendSimple('تسجيل الخروج.', '👋 جاري تسجيل الخروج...');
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
                    await sendSimple('حذف الحساب.', res.success ? `✅ تم حذف [ ${accName} ].` : `❌ ${res.msg}`);
                    cleanupSession();
                    await sleep(1200);
                    return performRestart(sock, msg);
                }
                return showAccountMenu();
            }
        }
    };

    sock.ev.on("messages.upsert", listener);
    timeoutId = setTimeout(() => cleanupSession(), 300_000);
    activeSessions.set(chatId, { listener, timeout: timeoutId });

    await showMainMenu(msg);
}

export default { Atheer, execute };
