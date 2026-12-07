import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, jidNormalizedUser } from '@whiskeysockets/baileys';
import fs from 'fs-extra';
import pino from 'pino';
import path from 'path';
import chalk from 'chalk';
import readline from 'readline';
import { fileURLToPath, pathToFileURL } from 'url';
import crypto from 'crypto';
import os from 'os';
import delay from 'delay';


import { ensureAccountFiles } from './accounts/accountUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const IS_LOGIN_MODE = process.env.LOGIN_MODE === 'true';


const ACCOUNT_NAME = process.env.ACCOUNT_NAME || 'default';

const DEFAULT_FOLDER = path.resolve(__dirname, 'accounts', 'atheer');


const TARGET_FOLDER = process.env.TARGET_FOLDER || path.join(__dirname, 'accounts', ACCOUNT_NAME);


const RESOURCE_DIR = IS_LOGIN_MODE ? DEFAULT_FOLDER : TARGET_FOLDER;


const sessionDir = path.join(__dirname, 'ملف_الاتصال');
const passwordFile = path.join(sessionDir, 'Password.txt'); 
const errorFilePath = path.join(__dirname, 'accounts', 'errorMsg.txt');


const SECRET_KEY = crypto.createHash('sha256').update(process.env.ATHEER_SESSION_SECRET || 'atheer_secure_session_v2').digest();
const LEGACY_SECRET_KEY = crypto.createHash('sha256').update('jnd_secure_session_v1').digest();

function encryptText(text) {
  try {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', SECRET_KEY, iv);
    let encrypted = cipher.update(text, 'utf8', 'base64');
    encrypted += cipher.final('base64');
    return iv.toString('base64') + ':' + encrypted;
  } catch (e) { return null; }
}

function decryptWithKey(text, key) {
  const index = text.indexOf(':');
  if (index === -1) return null;
  const ivBase64 = text.slice(0, index);
  const data = text.slice(index + 1);
  const iv = Buffer.from(ivBase64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  let decrypted = decipher.update(data, 'base64', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

function decryptTextSafe(text) {
  try {
    return decryptWithKey(text, SECRET_KEY);
  } catch {
    try {
      return decryptWithKey(text, LEGACY_SECRET_KEY);
    } catch {
      return null;
    }
  }
}

if (fs.existsSync(errorFilePath)) {
  try {
    const content = fs.readFileSync(errorFilePath, 'utf8').trim();
    if (!/^[A-Za-z0-9+/]{20,}={0,2}:[A-Za-z0-9+/]+={0,2}$/.test(content)) {
      fs.writeFileSync(errorFilePath, encryptText(content));
    }
  } catch (err) {}
}

const question = (text) =>
  new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(text, (answer) => { rl.close(); resolve(answer); });
  });


function getSystemFingerprint() {
    try {
        const platform = os.platform();
        const arch = os.arch();
        const user = os.userInfo().username || 'unknown';
        const cpus = os.cpus();
        const cpuModel = cpus.length > 0 ? cpus[0].model : 'generic_cpu';
        
        const sysData = `${platform}_${arch}_${user}_${cpuModel}`;
        return crypto.createHash('md5').update(sysData).digest('hex');
    } catch (e) {
        return 'fallback_fingerprint_' + os.arch(); 
    }
}


let handleMessages, initializePlugins, elitePro, config, loginHandler;
let logger;
let themeData = { asciiArt: '', themeName: 'Atheer Cyber', themeColor: '#00E5FF' };

// Optimisation / reliability modules (loaded only outside login mode)
let waCache = null;
let deviceMonitor = null;
let protectionConfig = null;
let logControl = null;
let cachedAuthMod = null;
let attachSocketHandlers = null;
let logToHistory = null;

// Cached Baileys version (avoids 500-1200ms network round-trip on reconnects)
let cachedWaVersion = null;
let cachedWaVersionAt = 0;
const WA_VERSION_TTL_MS = 12 * 60 * 60 * 1000;

async function getBaileysVersionFast() {
    const now = Date.now();
    if (cachedWaVersion && now - cachedWaVersionAt < WA_VERSION_TTL_MS) {
        return cachedWaVersion;
    }
    const { version } = await fetchLatestBaileysVersion();
    cachedWaVersion = version;
    cachedWaVersionAt = now;
    return version;
}

// Socket lifecycle state
let currentSock = null;
let cleanupFns = [];
let reconnectTimer = null;
let reconnectAttempt = 0;
let isStarting = false;

async function importFirstAvailable(dirs, fileName) {
    for (const dir of dirs) {
        const filePath = path.join(dir, fileName);
        try {
            if (fs.existsSync(filePath)) {
                return await import(pathToFileURL(filePath).href);
            }
        } catch (err) {
            console.log(chalk.yellow(`⚠️ Failed to load ${fileName}: ${err?.message || err}`));
        }
    }
    return null;
}

async function bootstrapSystem() {

    if (!IS_LOGIN_MODE && ACCOUNT_NAME !== 'default') {
        ensureAccountFiles(ACCOUNT_NAME);
    }

    try {
        const utilsPath = path.join(RESOURCE_DIR, 'utils');
        const finalUtilsPath = fs.existsSync(path.join(utilsPath, 'console.js')) 
            ? utilsPath 
            : path.join(DEFAULT_FOLDER, 'utils');


        const loggerModule = await import(pathToFileURL(path.join(finalUtilsPath, 'console.js')).href);
        logger = loggerModule.default;
    } catch (e) { 
        logger = console;
    }


    try {
        const settingsPath = path.join(RESOURCE_DIR, 'core', 'themes', 'settings.txt');
        const folderName = fs.existsSync(settingsPath)
            ? fs.readFileSync(settingsPath, 'utf-8').trim().replace(/[\[\]]/g, '')
            : '1';
        const themeFolder = path.join(RESOURCE_DIR, 'core', 'themes', folderName || '1');
        if (fs.existsSync(themeFolder)) {
            const jsFiles = (await fs.readdir(themeFolder)).filter(f => f.endsWith('.js'));
            if (jsFiles.length > 0) {
                const asciiArtPath = path.join(themeFolder, jsFiles[0]);
                const themeArt = await import(pathToFileURL(asciiArtPath).href);
                const themeContent = fs.readFileSync(asciiArtPath, 'utf-8');
                const match = themeContent.match(/chalk\.hex\(['"](#(?:[0-9A-Fa-f]{6}))['"]\)/);
                themeData = {
                    asciiArt: themeArt.asciiArt || '',
                    themeName: themeArt.themeName || folderName,
                    themeColor: themeArt.themeColor || (match ? match[1] : '#00E5FF'),
                };
            }
        }
    } catch (e) {}


    if (IS_LOGIN_MODE) {
        console.log(chalk.cyan('[ATHEER] Loading Gateway Handlers...'));
        const loginModule = await import(pathToFileURL(path.join(__dirname, 'accounts', 'loginHandler.js')).href);
        loginHandler = loginModule.handleLoginMessage;
    } else {
        console.log(chalk.cyan(`[ATHEER] Booting account [${ACCOUNT_NAME}]...`));
        try { process.chdir(TARGET_FOLDER); } catch (err) {}

        const configModule = await import(pathToFileURL(path.join(RESOURCE_DIR, 'core', 'config.js')).href);
        config = configModule.default;

        const msgsModule = await import(pathToFileURL(path.join(RESOURCE_DIR, 'engine', 'messages.js')).href);
        handleMessages = msgsModule.handleMessages;
        initializePlugins = msgsModule.initializePlugins;
        attachSocketHandlers = typeof msgsModule.attachSocketHandlers === 'function'
            ? msgsModule.attachSocketHandlers
            : null;
        logToHistory = typeof msgsModule.logToHistory === 'function'
            ? msgsModule.logToHistory
            : null;

        const engineDirs = [
            path.join(RESOURCE_DIR, 'engine'),
            path.join(__dirname, 'accounts', 'atheer', 'engine')
        ];
        waCache = await importFirstAvailable(engineDirs, 'waCache.js');
        deviceMonitor = await importFirstAvailable(engineDirs, 'deviceMonitor.js');
        cachedAuthMod = await importFirstAvailable(engineDirs, 'cachedAuthState.js');

        const coreDirs = [
            path.join(RESOURCE_DIR, 'core'),
            path.join(__dirname, 'accounts', 'atheer', 'core')
        ];
        protectionConfig = await importFirstAvailable(coreDirs, 'protectionConfig.js');
        logControl = await importFirstAvailable(coreDirs, 'logControl.js');
        try { logControl?.initLogControl?.(); } catch (err) {}

        const eliteModule = await import(pathToFileURL(path.join(RESOURCE_DIR, 'engine', 'elite-pro.js')).href);
        elitePro = eliteModule.default;
    }
}

function runCleanup() {
    for (const fn of cleanupFns.splice(0)) {
        try { fn(); } catch (err) {}
    }
    try { deviceMonitor?.stopDeviceMonitor?.(); } catch (err) {}
}

function teardownSocket() {
    runCleanup();

    const sock = currentSock;
    currentSock = null;
    if (!sock) return;

    try { sock.ev?.removeAllListeners?.(); } catch (err) {}
    try { sock.end?.(undefined); } catch (err) {}
}

function scheduleReconnect(statusCode) {
    if (reconnectTimer) return;

    let baseDelay = 3000;
    let maxDelay = 30000;

    if (statusCode === 408) {
        baseDelay = 5000;
        maxDelay = 30000;
    } else if (statusCode === 429) {
        baseDelay = 15000;
        maxDelay = 60000;
    }

    const delayMs = Math.min(maxDelay, baseDelay * Math.pow(2, Math.min(reconnectAttempt, 5)));
    reconnectAttempt += 1;

    console.log(chalk.yellow(`♻️  Reconnecting in ${Math.round(delayMs / 1000)}s (attempt ${reconnectAttempt})...`));

    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        startBot().catch((err) => {
            console.error('Reconnect Error:', err?.message || err);
            scheduleReconnect(statusCode);
        });
    }, delayMs);
}


export async function startBot() {
  if (isStarting) return;
  isStarting = true;

  try {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    // Always tear down a previous socket cleanly before creating a new one.
    teardownSocket();

    await bootstrapSystem();

    const rawPrint = (...args) => (logControl?.rawLog ? logControl.rawLog(...args) : console.log(...args));

    if (themeData.asciiArt) rawPrint(themeData.asciiArt);

    await fs.ensureDir(sessionDir);
    const authResult = (cachedAuthMod && typeof cachedAuthMod.useCachedAuthState === 'function')
        ? await cachedAuthMod.useCachedAuthState(sessionDir)
        : await useMultiFileAuthState(sessionDir);
    const { state, saveCreds, flushKeys } = authResult;
    if (typeof flushKeys === 'function') {
        cleanupFns.push(() => { flushKeys().catch(() => {}); });
    }
    const version = await getBaileysVersionFast();


    const hardLogout = async () => {
        console.log(chalk.red.bold('\n☢️  INITIATING SELF-DESTRUCT...'));
        try {
            const tempSock = makeWASocket({ auth: state, version, logger: pino({ level: 'silent' }) });
            await delay(1000); await tempSock.logout();
        } catch (e) {}
        await fs.remove(sessionDir);
        process.send?.('reset'); process.exit(1);
    };


    if (state.creds && state.creds.registered) {
        let storedData = null;
        let isCorrupt = false;

        if (fs.existsSync(passwordFile)) {
            try {
                const encryptedContent = fs.readFileSync(passwordFile, 'utf8');
                const decryptedJson = decryptTextSafe(encryptedContent);
                if (decryptedJson) storedData = JSON.parse(decryptedJson);
                else isCorrupt = true;
            } catch(e) { isCorrupt = true; }
        } else { isCorrupt = true; }

        if (isCorrupt) {
            // Never self-destruct an existing valid WhatsApp session just because Password.txt is missing!
            const currentFp = getSystemFingerprint();
            const fallbackPass = (config?.pairing?.code || 'ATHEER01').toUpperCase();
            try {
                fs.writeFileSync(passwordFile, encryptText(JSON.stringify({ password: fallbackPass, fingerprint: currentFp })));
                storedData = { password: fallbackPass, fingerprint: currentFp };
            } catch {}
        }

        const currentFingerprint = getSystemFingerprint();

        if (storedData && storedData.fingerprint !== currentFingerprint) {
            process.send?.('pairing');
            rawPrint(chalk.red.bold('\n⚠️  SECURITY ALERT: Hardware ID mismatch (Updating security...)'));
            const rawT = String(themeData.themeColor || '#FF0000').trim();
            const bgColor = rawT.startsWith('#') ? rawT : `#${rawT}`;
            let attempts = 0;

            while (attempts < 3) {
                const rawInput = await question(chalk.bgHex(bgColor).black(` PASSWORD (${3 - attempts}): `));
                const inputPass = rawInput.trim();

                if (inputPass.toUpperCase() === storedData.password) {
                    rawPrint(chalk.green.bold('✅ Access Granted. Updating Fingerprint...'));
                    const newData = JSON.stringify({ password: storedData.password, fingerprint: currentFingerprint });
                    fs.writeFileSync(passwordFile, encryptText(newData));
                    await delay(1000);
                    break;
                } else if (inputPass.toLowerCase() === 'reset') {
                    await hardLogout();
                } else {
                    rawPrint(chalk.red.bold('❌ Denied.'));
                    attempts++;
                }
            }
            if (attempts >= 3) await hardLogout();
        }
    } else {
        if (fs.existsSync(passwordFile)) fs.unlinkSync(passwordFile);
    }

    // Collect phone & 8-char code BEFORE opening socket so handshake never times out while typing!
    let pendingPairingPhone = null;
    let pendingPairingCode = null;
    const rawTheme = String(themeData.themeColor || '#00E5FF').trim();
    const bgColor = rawTheme.startsWith('#') ? rawTheme : `#${rawTheme}`;

    if (!state.creds.registered) {
      process.send?.('pairing');

      if (!IS_LOGIN_MODE && config?.pairing?.phone) {
        pendingPairingPhone = config.pairing.phone.replace(/[^0-9]/g, '');
      } else {
        rawPrint(chalk.hex(bgColor).bold('\n╭────────── ATHEER PAIRING SETUP ──────────╮'));
        rawPrint(chalk.hex('#94A3B8')('│ أدخل رقم هاتفك مع مفتاح الدولة بدون + (مثال: 213555000000)'));
        rawPrint(chalk.hex(bgColor).bold('╰──────────────────────────────────────────╯'));
        const promptText = IS_LOGIN_MODE ? ' PHONE NUMBER : ' : ` PHONE [${ACCOUNT_NAME}] : `;

        while (true) {
          const input = await question(chalk.bgHex(bgColor).black.bold(promptText) + ' ');
          if (/^[0-9\s+\-\(\)]+$/.test(input) && input.trim().length > 0) {
              const clean = input.replace(/[^0-9]/g, '');
              if (clean.length > 6) {
                  pendingPairingPhone = clean;
                  break;
              } else {
                  rawPrint(chalk.red.bold('❌ الرقم قصير جداً — أدخل الرقم كاملاً مع مفتاح الدولة.'));
              }
          } else {
              rawPrint(chalk.red.bold('❌ يرجى إدخال أرقام فقط (مثال: 213555000000).'));
          }
        }
      }

      if (!IS_LOGIN_MODE && pendingPairingPhone && (!config?.owner || !String(config.owner).replace(/\D/g, ''))) {
        try {
          const cfgFile = path.join(RESOURCE_DIR, 'core', 'config.js');
          if (fs.existsSync(cfgFile)) {
            let cfgTxt = fs.readFileSync(cfgFile, 'utf8');
            cfgTxt = cfgTxt.replace(/owner:\s*[^,]+,/, `owner: process.env.OWNER_NUMBER || '${pendingPairingPhone}',`);
            fs.writeFileSync(cfgFile, cfgTxt, 'utf8');
            if (config) config.owner = pendingPairingPhone;
          }
        } catch {}
      }

      if (!IS_LOGIN_MODE && config?.pairing?.code) {
        pendingPairingCode = config.pairing.code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().trim();
      } else {
        rawPrint(chalk.hex('#94A3B8')('  أدخل كود من 8 أرقام أو أحرف إنجليزية (تُحوَّل الحروف تلقائياً لكبيرة)'));
        while (true) {
          const rawInput = await question(chalk.bgHex(bgColor).black.bold(' CODE (8 chars) : ') + ' ');
          const input = rawInput.replace(/[\s\-]/g, '').trim().toUpperCase();

          if (input.length !== 8) {
              rawPrint(chalk.red.bold('❌ يجب أن يتكون الكود من 8 أحرف/أرقام بالضبط.'));
              continue;
          }

          if (!/^[A-Z0-9]{8}$/.test(input)) {
              rawPrint(chalk.red.bold('❌ يُسمح بالأحرف الإنجليزية والأرقام فقط (8 خانات).'));
              continue;
          }

          pendingPairingCode = input;
          break;
        }
      }
      rawPrint(chalk.hex(bgColor)(`⏳ جاري الاتصال بواتساب وطلب كود الربط [${pendingPairingCode}]...`));
    }

    const cachedGroupMetadata = (!IS_LOGIN_MODE && waCache && typeof waCache.cachedGroupMetadataProvider === 'function')
      ? waCache.cachedGroupMetadataProvider
      : undefined;

    const sock = makeWASocket({
      auth: state,
      version,
      printQRInTerminal: false,
      browser: ['MacOS', 'Chrome', '1.0.0'],
      logger: pino({ level: 'silent' }),
      markOnlineOnConnect: true,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      generateHighQualityLinkPreview: false,
      keepAliveIntervalMs: 25_000,
      cachedGroupMetadata,
      getMessageHistory: IS_LOGIN_MODE ? undefined : async () => []
    });

    currentSock = sock;

    if (!IS_LOGIN_MODE) {
      if (waCache && typeof waCache.attachCacheEvents === 'function') {
        try {
          const detachCache = waCache.attachCacheEvents(sock);
          if (typeof detachCache === 'function') cleanupFns.push(detachCache);
        } catch (err) {
          console.log(chalk.yellow(`⚠️ Cache events not attached: ${err?.message || err}`));
        }
      }

      if (typeof attachSocketHandlers === 'function') {
        try {
          const detachHandlers = attachSocketHandlers(sock);
          if (typeof detachHandlers === 'function') cleanupFns.push(detachHandlers);
        } catch (err) {
          console.log(chalk.yellow(`⚠️ Socket handlers not attached: ${err?.message || err}`));
        }
      }
    }

    let pairingRequested = false;
    const triggerPairingRequest = async () => {
      if (pairingRequested || !pendingPairingPhone || !pendingPairingCode) return;
      if (sock.authState.creds.registered) return;
      pairingRequested = true;
      try {
        const code = await sock.requestPairingCode(pendingPairingPhone, pendingPairingCode);
        rawPrint(chalk.hex(bgColor).bold('\n╭────────── Pairing Information ──────────╮'));
        rawPrint(`│ Phone Number : ${chalk.white.bold(pendingPairingPhone)}`);
        rawPrint(`│ Pairing Code : ${chalk.hex('#34D399').bold(code)}`);
        rawPrint(chalk.hex(bgColor).bold('╰─────────────────────────────────────────╯'));
        rawPrint(chalk.hex('#94A3B8')('افتح واتساب > الأجهزة المرتبطة > ربط جهاز > الربط برقم الهاتف وأدخل الكود أعلاه.\n'));

        const securityData = JSON.stringify({ password: pendingPairingCode, fingerprint: getSystemFingerprint() });
        await fs.writeFile(passwordFile, encryptText(securityData));
      } catch (err) {
        pairingRequested = false;
        rawPrint(chalk.red.bold(`\n❌ تعذر طلب كود الربط: ${err?.message || err}\n`));
      }
    };

    if (!state.creds.registered && pendingPairingPhone && pendingPairingCode) {
      const fallbackPairTimer = setTimeout(() => {
        if (sock === currentSock) triggerPairingRequest();
      }, 2500);
      cleanupFns.push(() => clearTimeout(fallbackPairTimer));
    }

    sock.ev.on('connection.update', async (update) => {
      if (sock !== currentSock) return;

      const { connection, lastDisconnect, qr } = update;

      if (qr && !sock.authState.creds.registered) {
        triggerPairingRequest();
      }

      if (connection === 'connecting') {
        if (logger?.info) logger.info('Connecting to WhatsApp...');
        else console.log(chalk.cyan('Connecting to WhatsApp...'));
      }

      if (connection === 'open') {
        reconnectAttempt = 0;
        process.send?.('ready');

        if (IS_LOGIN_MODE) {
            console.log(chalk.green.bold(`✅ LOGIN MODE! Send the command 'start' on any chat in bot's number...`));
            
            const goldArt = `
  █████╗ ████████╗██╗  ██╗███████╗███████╗██████╗
 ██╔══██╗╚══██╔══╝██║  ██║██╔════╝██╔════╝██╔══██╗
 ███████║   ██║   ███████║█████╗  █████╗  ██████╔╝
 ██╔══██║   ██║   ██╔══██║██╔══╝  ██╔══╝  ██╔══██╗
 ██║  ██║   ██║   ██║  ██║███████╗███████╗██║  ██║
 ╚═╝  ╚═╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚══════╝╚═╝  ╚═╝
                 ATHEER LOGIN MODE
`;
            
            
            const themeHex = themeData.themeColor.startsWith('#') 
                ? themeData.themeColor 
                : '#' + (themeData.themeColor || 'D4AF37');
                
            console.log(chalk.hex(themeHex).bold(goldArt));

        } else {
            if (logger?.panel) {
                const liveProt = protectionConfig?.getProtectionConfig?.();
                logger.panel('ATHEER RUNTIME', [
                    ['Account', ACCOUNT_NAME],
                    ['Theme', themeData.themeName || 'Atheer Cyber'],
                    ['Bot JID', sock.user?.id?.split(':')[0] || '-'],
                    ['Protection', `Contact:${liveProt?.antiContact?.enabled !== false ? 'ON' : 'OFF'} | Link:${liveProt?.antiLink?.enabled !== false ? 'ON' : 'OFF'} | BotKick:${liveProt?.antiBotLink?.enabled ? 'ON' : 'OFF'}`],
                    ['Notify Group', liveProt?.notifyGroup || 'Not Set'],
                ], themeData.themeColor || '#00E5FF');
            } else if (logger?.success) {
                logger.success(`CONNECTED! [${ACCOUNT_NAME}]`);
            } else {
                console.log(chalk.green.bold(`CONNECTED! [${ACCOUNT_NAME}]`));
            }
            
            if(initializePlugins) await initializePlugins(themeData.themeColor);
            

            try {
                const botJid = jidNormalizedUser(sock.user.id);
                if (elitePro && !(await elitePro.isElite({ sock, id: botJid }))) {
                    console.log(chalk.yellow(`⚠️ Adding Bot (${botJid}) to Elite...`));
                    await elitePro.addElite({ sock, ids: [botJid] });
                }
            } catch (e) {}

            const prot = protectionConfig?.getProtectionConfig?.();

            if (deviceMonitor && typeof deviceMonitor.startDeviceMonitor === 'function' && prot?.deviceMonitor?.enabled !== false) {
                try {
                    deviceMonitor.startDeviceMonitor(sock, {
                        intervalMs: (prot?.deviceMonitor?.intervalSec || 10) * 1000,
                        logFn: logToHistory
                            ? (message) => { try { logToHistory(message); } catch (e) {} }
                            : undefined,
                        onNewDevices: async (added, devices) => {
                            try {
                                const botJid = jidNormalizedUser(sock.user.id);
                                const lines = (added || [])
                                    .map((device) => `• جهاز ${device.device} — ${device.jid}`)
                                    .join('\n');
                                const timestamp = new Date().toLocaleString('en-US', { hour12: false });
                                const alertText =
                                    `🔔 *تنبيه أمني — جهاز جديد مرتبط*\n\n` +
                                    `تم ربط جهاز/أجهزة جديدة بحساب البوت:\n${lines}\n\n` +
                                    `🕒 ${timestamp}\n\n` +
                                    `إذا لم تكن أنت من قام بالربط، أعد ضبط الجلسة فوراً.`;

                                await sock.sendMessage(botJid, { text: alertText });

                                const ownerDigits = config?.owner
                                    ? String(config.owner).replace(/\D/g, '')
                                    : '';
                                const ownerJid = ownerDigits ? `${ownerDigits}@s.whatsapp.net` : null;
                                if (ownerJid && ownerJid !== botJid) {
                                    await sock.sendMessage(ownerJid, { text: alertText });
                                }

                                // Re-read live config so `.اعدادات` changes apply instantly.
                                const liveProt = protectionConfig?.getProtectionConfig?.();
                                const notifyGroup = typeof liveProt?.notifyGroup === 'string'
                                    ? liveProt.notifyGroup.trim()
                                    : '';
                                if (liveProt?.deviceMonitor?.notifyInGroup !== false && notifyGroup.endsWith('@g.us')) {
                                    try {
                                        await sock.sendMessage(notifyGroup, { text: alertText });
                                    } catch (groupErr) {
                                        console.log(chalk.yellow(`⚠️ Device alert to group failed: ${groupErr?.message || groupErr}`));
                                    }
                                }
                            } catch (err) {
                                console.log(chalk.yellow(`⚠️ Device alert failed: ${err?.message || err}`));
                            }
                        }
                    });
                } catch (err) {
                    console.log(chalk.yellow(`⚠️ Device monitor failed to start: ${err?.message || err}`));
                }
            }
        }
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        const isBanned = statusCode === DisconnectReason.forbidden;

        // Stop the monitor and run every registered cleanup immediately.
        runCleanup();
        try { sock.ev?.removeAllListeners?.(); } catch (err) {}
        if (currentSock === sock) currentSock = null;

        if (statusCode === 440) {
            console.log(chalk.magenta.bold('\n╭──────────────────────────────────────────────────────╮'));
            console.log(chalk.magenta.bold('│  SECURITY ALERT (440) — Session Conflict Detected    │'));
            console.log(chalk.magenta('│  Another session tried to access this connection.    │'));
            console.log(chalk.magenta('│  Revoke linked sessions if this was not you.         │'));
            console.log(chalk.magenta.bold('╰──────────────────────────────────────────────────────╯\n'));
            return;
        }

        
        if (isBanned) {
          console.log(chalk.red.bold('\n[BANNED] Account banned. Send "3" to reset.\n'));
          const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
          rl.question('', async (answer) => {
            if (answer.trim() === '3') {
              rl.close();
              sock.end(undefined);
              await delay(1000);
              await fs.remove(sessionDir);
              process.send?.('reset');
              process.exit();
            } else { process.exit(0); }
          });
          return; 
        }


        if (isLoggedOut) {
          console.log(chalk.red.bold('\n[LOGOUT] Device logged out. Send "2" to reset.\n'));
          const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
          rl.question('', async (answer) => {
            if (answer.trim() === '2') {
              rl.close();
              sock.end(undefined);
              await delay(1000);
              await fs.remove(sessionDir);
              process.send?.('reset');
              process.exit();
            } else { process.exit(0); }
          });
          return;
        }

        if (statusCode === 408) {
            console.log(chalk.yellow.bold('\n╭──────────────────────────────────────────────────────╮'));
            console.log(chalk.yellow.bold('│  NETWORK LOST (408) — Auto-Reconnect Active          │'));
            console.log(chalk.yellow.bold('╰──────────────────────────────────────────────────────╯\n'));
            scheduleReconnect(408);
            return;
        }

        if (statusCode === 429) {
            console.log(chalk.yellow.bold('\n╭──────────────────────────────────────────────────────╮'));
            console.log(chalk.yellow.bold('│  RATE LIMITED (429) — Backing off cleanly            │'));
            console.log(chalk.yellow.bold('╰──────────────────────────────────────────────────────╯\n'));
            scheduleReconnect(429);
            return;
        }

        console.log(chalk.yellow(`Connection closed (${statusCode}). Reconnecting...`));
        scheduleReconnect(statusCode);
      }
    });

    sock.ev.on('messages.upsert', async (m) => {
        if (sock !== currentSock) return;
        try {
            if (IS_LOGIN_MODE) {
                if(loginHandler) await loginHandler(sock, m.messages[0]);
            } else {
                if(handleMessages) await handleMessages(sock, m);
            }
        } catch (err) {
            const message = err?.message || String(err);
            console.error(chalk.red(`[messages.upsert] ${message}`));
        }
    });

    sock.ev.on('creds.update', saveCreds);

  } catch (err) {
    console.error('Startup Error:', err);
    scheduleReconnect(undefined);
  } finally {
    isStarting = false;
  }
}

startBot();
