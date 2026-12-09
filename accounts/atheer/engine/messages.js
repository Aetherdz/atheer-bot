import { getPlugins, loadPlugins, getPluginIssues } from "./plugins.js";
import configImport from "../core/config.js";
import elitePro from "./elite-pro.js";
import waUtils from "./waUtils.js";
import fs from "fs";
import path from "path";
import chalk from "chalk";
import crypto from "crypto";
import { DisconnectReason } from "@whiskeysockets/baileys";
import { fileURLToPath } from "url";
import { isRateLimitError } from "./waCache.js";
import { extractMessageInput } from "../core/ui.js";
import { rawLog, isCommandLogsEnabled } from "../core/logControl.js";
import { getCommandCooldown } from "../core/protectionConfig.js";
import { isGrantedOwner } from "../core/owners.js";
import { dispatchGroupParticipantsUpdate } from "./groupModerationDispatch.js";

const userCmdCooldowns = new Map(); // pureJid -> lastTimestampMs

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let plugins = null;

// Persistent per-chat lock registry — NOT wiped per message.
const activeListeners = new Map(); // chatId -> cleanup fn

// Per-socket attachment state (WeakMap) + enhanced wrapper cache (WeakMap).
const socketAttachState = new WeakMap(); // sock -> detach()
const enhancedSockCache = new WeakMap(); // sock -> enhancedSock

const passwordPath = path.join(__dirname, "../../../ملف_الاتصال/Password.txt");
const configPath = path.join(__dirname, "..", "core", "config.js");

const dataDir = path.join(__dirname, "..", "core", "data");
const historyPath = path.join(dataDir, "History.txt");

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// ────────────────────────────────────────────────────────────────
//  Async, non-blocking history logging with rotation
// ────────────────────────────────────────────────────────────────
const HISTORY_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
let historyWriteQueue = Promise.resolve();
let historyWriteCount = 0;

export function logToHistory(logData) {
  const timestamp = new Date().toLocaleString("en-US", { hour12: false });
  const entry = `\n[${timestamp}]\n${logData}\n`;

  historyWriteQueue = historyWriteQueue
    .then(() => fs.promises.appendFile(historyPath, entry, "utf8"))
    .then(async () => {
      historyWriteCount++;
      if (historyWriteCount % 100 !== 0) return;
      try {
        const st = await fs.promises.stat(historyPath);
        if (st.size > HISTORY_MAX_BYTES) {
          const oldPath = historyPath + ".old";
          try {
            await fs.promises.rename(historyPath, oldPath);
          } catch (e) {
            // If rename fails (e.g. existing target), replace it explicitly.
            try { await fs.promises.rm(oldPath, { force: true }); } catch (e2) {}
            await fs.promises.rename(historyPath, oldPath);
          }
        }
      } catch (e) {
        // Rotation is best-effort; never break logging.
      }
    })
    .catch(() => {});

  return historyWriteQueue;
}

// ────────────────────────────────────────────────────────────────
//  Crypto / password helpers
// ────────────────────────────────────────────────────────────────
const SECRET_KEY = crypto.createHash("sha256").update(process.env.ATHEER_SESSION_SECRET || "atheer_secure_session_v2").digest();

function decryptTextSafe(text) {
  try {
    const index = text.indexOf(":");
    if (index === -1) return null;
    const ivBase64 = text.slice(0, index);
    const data = text.slice(index + 1);
    const iv = Buffer.from(ivBase64, "base64");
    const decipher = crypto.createDecipheriv("aes-256-cbc", SECRET_KEY, iv);
    let decrypted = decipher.update(data, "base64", "utf8");
    decrypted += decipher.final("utf8");
    return decrypted;
  } catch (err) {
    return null;
  }
}

function getSystemPassword() {
  if (!fs.existsSync(passwordPath)) return null;
  try {
    const encryptedContent = fs.readFileSync(passwordPath, "utf8");
    const decryptedJson = decryptTextSafe(encryptedContent);
    if (decryptedJson) {
      const data = JSON.parse(decryptedJson);
      return data.password;
    }
  } catch (e) {
    return null;
  }
  return null;
}

const normalizeJid = (jid) => (jid ? jid.split("@")[0].split(":")[0] : "");

// ────────────────────────────────────────────────────────────────
//  Live config cache — loaded once, refreshed by fs.watch
// ────────────────────────────────────────────────────────────────
const liveConfigCache = {
  prefix: configImport.prefix,
  botState: "on",
  modeState: "off",
};
let configLoaded = false;
let configWatcher = null;
let configWatchDebounce = null;

function parseLiveConfig() {
  try {
    const content = fs.readFileSync(configPath, "utf8");
    const prefixMatch = content.match(/let\s+prefix\s*=\s*(?:process\.env\.BOT_PREFIX\s*\|\|\s*)?['"](.*?)['"];/);
    const botMatch = content.match(/bot:\s*['"](on|off)['"]/);
    const modeMatch = content.match(/mode:\s*['"](on|off)['"]/);
    return {
      prefix: prefixMatch ? prefixMatch[1] : configImport.prefix,
      botState: botMatch ? botMatch[1] : "on",
      modeState: modeMatch ? modeMatch[1] : "off",
    };
  } catch (e) {
    return { prefix: configImport.prefix, botState: "on", modeState: "off" };
  }
}

function refreshConfigCache() {
  const next = parseLiveConfig();
  liveConfigCache.prefix = next.prefix;
  liveConfigCache.botState = next.botState;
  liveConfigCache.modeState = next.modeState;
  configLoaded = true;
}

/** Force the in-memory config cache to refresh (used by settings.js). */
export function invalidateConfigCache() {
  refreshConfigCache();
}

function getLiveSystemConfig() {
  if (!configLoaded) refreshConfigCache();
  return liveConfigCache;
}

function ensureConfigWatcher() {
  if (configWatcher) return;
  try {
    configWatcher = fs.watch(configPath, () => {
      if (configWatchDebounce) clearTimeout(configWatchDebounce);
      configWatchDebounce = setTimeout(() => {
        configWatchDebounce = null;
        try { refreshConfigCache(); } catch (e) {}
      }, 150);
    });
    if (configWatcher && typeof configWatcher.on === "function") {
      configWatcher.on("error", () => {});
    }
  } catch (e) {
    configWatcher = null;
  }
}

// Kick off the cache + watcher on startup.
refreshConfigCache();
ensureConfigWatcher();

// ────────────────────────────────────────────────────────────────
//  Reliable send with rate-limit retry (backoff 1.5s / 3s / 6s)
// ────────────────────────────────────────────────────────────────
const RETRY_DELAYS = [1500, 3000, 6000];

async function safeSendMessage(sock, jid, msg, options = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await sock.sendMessage(jid, msg, options);
    } catch (err) {
      if (isRateLimitError(err) && attempt < RETRY_DELAYS.length) {
        await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
        attempt++;
        continue;
      }
      throw err;
    }
  }
}

// ────────────────────────────────────────────────────────────────
//  Per-socket handlers (attached once, tracked with a WeakMap)
// ────────────────────────────────────────────────────────────────
function logConnectionUpdate(sock, update) {
  try {
    const { connection, lastDisconnect } = update || {};

    if (connection === "close") {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      let logMsg = "";

      if (statusCode === 408) {
        logMsg = "⚠ [SYSTEM CRITICAL]: Internet Connection Lost (408).";
      } else if (statusCode === 440) {
        logMsg = "👮‍♂️ [SECURITY ALERT]: Session Conflict (440).";
      } else if (statusCode === DisconnectReason.loggedOut) {
        logMsg = "⛔ [SYSTEM]: Device Logged Out.";
      } else if (statusCode === DisconnectReason.forbidden) {
        logMsg = "🚫 [SYSTEM]: Account BANNED.";
      } else {
        logMsg = `ℹ [SYSTEM]: Connection Closed (${statusCode}).`;
      }
      logToHistory(`__________________\n${logMsg}\n__________________`);
    }

    if (connection === "open") {
      logToHistory(`__________________\n✅ [SYSTEM]: Bot Connected (${sock.user?.id})\n__________________`);
    }
  } catch (e) {
    // Logging must never throw into the socket event loop.
  }
}

/**
 * Attach connection + group-participants listeners exactly once per socket.
 * Returns a `detach()` cleanup function.
 */
export function attachSocketHandlers(sock) {
  if (!sock || !sock.ev) return () => {};

  if (socketAttachState.has(sock)) return socketAttachState.get(sock);

  const onConnectionUpdate = (update) => logConnectionUpdate(sock, update);

  const onGroupUpdate = async (event) => {
    // Baileys process-message emits this canonical event after decoding the
    // GROUP_PARTICIPANT_* stub. Do not separately dispatch the stub message:
    // doing both would duplicate moderation alerts.
    await dispatchGroupParticipantsUpdate(sock, event, global.groupEvHandlers);
  };

  const onJoinRequest = async (event) => {
    const handlers = global.joinRequestEvHandlers;
    if (!handlers?.length) return;
    for (const jh of handlers) {
      try {
        await jh(sock, event);
      } catch (e) {
        console.error(chalk.red(`[JOIN REQ EV ERROR]`), e?.message);
      }
    }
  };

  sock.ev.on("connection.update", onConnectionUpdate);
  sock.ev.on("group-participants.update", onGroupUpdate);
  sock.ev.on("group.join-request", onJoinRequest);

  const detach = () => {
    try { sock.ev.off("connection.update", onConnectionUpdate); } catch (e) {}
    try { sock.ev.off("group-participants.update", onGroupUpdate); } catch (e) {}
    try { sock.ev.off("group.join-request", onJoinRequest); } catch (e) {}
    socketAttachState.delete(sock);
  };

  socketAttachState.set(sock, detach);
  console.log(chalk.green(`✅ [SOCKET] listeners attached`));
  return detach;
}

/**
 * Build (once) a zero-copy enhanced wrapper around the raw socket.
 * Prototype delegation via Object.create — no `{ ...sock }` copying.
 */
function getEnhancedSock(sock) {
  const cached = enhancedSockCache.get(sock);
  if (cached) return cached;

  const enhanced = Object.create(sock);
  Object.assign(enhanced, elitePro, waUtils);
  enhanced.elitePro = elitePro;
  enhanced.waUtils = waUtils;
  enhanced.activeListeners = activeListeners;
  enhanced.isElite = async (opts) => {
    const idToCheck = opts?.id || opts;
    return elitePro.isElite({ sock: enhanced, id: idToCheck });
  };

  enhancedSockCache.set(sock, enhanced);
  return enhanced;
}

// ────────────────────────────────────────────────────────────────
//  Plugin initialization
// ────────────────────────────────────────────────────────────────
export async function initializePlugins(themeColor) {
  try {
    let hexColor = themeColor || "#00FF00";
    if (!hexColor.startsWith("#")) hexColor = "#" + hexColor;

    plugins = await loadPlugins(hexColor);

    console.log(chalk.hex(hexColor).bold("🔌 PLUGINS LOADED & READY."));
  } catch (err) {
    console.error("Error loading plugins:", err);
    logToHistory(`__________________\n❌ [ERROR]: Plugin Loading Failed\nMSG: ${err.message}\n__________________`);
  }
}

// ────────────────────────────────────────────────────────────────
//  Entry point — no polling buffer, fully concurrent dispatch
// ────────────────────────────────────────────────────────────────
export async function handleMessages(sock, { messages }) {
  if (!sock) return;

  const enhancedSock = getEnhancedSock(sock);

  // Lazily attach per-socket listeners (no duplicates).
  if (!socketAttachState.has(sock)) attachSocketHandlers(sock);

  const list = Array.isArray(messages) ? messages : [];

  // Dispatch global message event handlers directly + concurrently so even
  // the very first message triggers anti-contact etc. No duplicate
  // `messages.upsert` listener is ever attached here.
  const evHandlers = global.messageEvHandlers;
  if (evHandlers?.length) {
    for (const m of list) {
      if (!m || !m.message || !m.key || m.key.remoteJid?.endsWith("status@broadcast")) continue;
      for (const mh of evHandlers) {
        Promise.resolve()
          .then(() => mh(enhancedSock, m))
          .catch((e) => console.error(chalk.red(`[MSG EV ERROR]`), e?.message));
      }
    }
  }

  // Process command messages immediately and concurrently — fast commands
  // never wait on (or stall behind) slow ones.
  for (const msg of list) {
    Promise.resolve()
      .then(() => handleSingleMessage(enhancedSock, msg))
      .catch((err) => console.error("[MSG ERR]", err?.message || err));
  }
}

// ────────────────────────────────────────────────────────────────
//  Single-message handling
// ────────────────────────────────────────────────────────────────
async function handleSingleMessage(sock, msg) {
  if (!msg.message || !msg.key) return;

  const chatId = msg.key.remoteJid;

  // Persistent per-chat lock: block duplicate command execution.
  if (sock.activeListeners && sock.activeListeners.has(chatId)) {
    return;
  }

  const isGroup = chatId.endsWith("@g.us");
  const messageText = extractMessageInput(msg);

  // تجاهل رسائل البوت نفسه المزخرفة لمنع أي تكرار لا نهائي، مع السماح الكامل بأوامر الهاتف (fromMe: true)
  if (!messageText || messageText.startsWith("𓄲 ╏")) return;

  const { prefix, botState, modeState } = getLiveSystemConfig();

  // دعم أزرار الأوامر حتى لو غيّر المستخدم البريفكس من . إلى رمز آخر
  const isButtonReply = Boolean(
    msg.message?.interactiveResponseMessage ||
    msg.message?.buttonsResponseMessage ||
    msg.message?.listResponseMessage ||
    msg.message?.deviceSentMessage?.message?.interactiveResponseMessage ||
    msg.message?.ephemeralMessage?.message?.interactiveResponseMessage
  );
  let effectiveText = messageText;
  if (isButtonReply && prefix && prefix !== "." && effectiveText.startsWith(".")) {
    effectiveText = prefix + effectiveText.slice(1);
  }

  if (!effectiveText.startsWith(prefix)) return;

  const botBaseNum = (sock.user?.id || "").split(":")[0].split("@")[0];
  const BIDS = {
    pn: botBaseNum ? `${botBaseNum}@s.whatsapp.net` : "",
    lid: sock.user?.lid ? sock.user.lid.split(":")[0] + "@lid" : "",
  };

  const sender = {
    name: msg.pushName || "Unknown",
    pn:
      (msg.key.fromMe ? BIDS.pn : null) ||
      msg.key.participantAlt ||
      msg.key.remoteJidAlt ||
      (isGroup ? msg.key.participant : chatId),
    lid:
      (msg.key.fromMe && BIDS.lid ? BIDS.lid : null) ||
      msg.key.participant ||
      msg.key.remoteJid ||
      null,
  };

  if (sender.pn) sender.pn = normalizeJid(sender.pn) + "@s.whatsapp.net";

  const args = effectiveText.slice(prefix.length).trim().split(/\s+/);
  const command = args.shift()?.toLowerCase();

  if (!command) return;

  // تحميل الإضافات تلقائياً إذا وصلت رسالة قبل اكتمال التهيئة
  plugins = getPlugins();
  if (!plugins || Object.keys(plugins).length === 0) {
    await initializePlugins();
    plugins = getPlugins();
  }

  const ownerNumber = configImport.owner ? configImport.owner.toString().replace(/\D/g, "") : "";
  // أونر أصلي (config) أو أونر ممنوح عبر .اونر — كلاهما يتجاوز الباسورد والنخبة والتقييد.
  const isGranted = isGrantedOwner(
    sender.pn,
    sender.lid,
    msg.key?.participant,
    msg.key?.participantAlt,
    msg.key?.remoteJidAlt
  );
  const isOwner = isGranted || (ownerNumber && sender.pn === ownerNumber + "@s.whatsapp.net");

  // ── تقييد ردود البوت (Cooldown) لمنع سبام الأوامر و 429 (يستثني الأونر والبوت) ──
  if (!msg.key.fromMe && !isOwner) {
    const cd = getCommandCooldown();
    if (cd.enabled) {
      const pureSender = normalizeJid(sender.pn || sender.lid || chatId);
      const now = Date.now();
      const prevTs = userCmdCooldowns.get(pureSender) || 0;
      if (now - prevTs < cd.seconds * 1000) {
        return; // تجاهل صامت بدون هدر رد
      }
      userCmdCooldowns.set(pureSender, now);
      if (userCmdCooldowns.size > 2000) {
        for (const [k, v] of userCmdCooldowns.entries()) {
          if (now - v > 60_000) userCmdCooldowns.delete(k);
        }
      }
    }
  }

  let senderIsElite = isGranted;
  if (!senderIsElite) {
    try {
      senderIsElite = await sock.isElite({ sock, id: sender.pn });
    } catch (e) {}
  }

  const senderRole = msg.key.fromMe ? "BOT" : isOwner ? "OWNER" : "USER";
  const eliteStatus = senderIsElite ? "YES" : "NO";
  const locationType = isGroup ? "GROUP" : "PRIVATE";

  let ignoreReason = null;

  if (botState === "off" && command !== "اعدادات" && command !== "bot") {
    ignoreReason = "BOT : OFF = IGNORED";
  } else if (modeState === "on" && !senderIsElite && !msg.key.fromMe && !isOwner) {
    ignoreReason = "MODE : ON = IGNORED";
  }

  let logDetails = `__________________
SENDER : ${senderRole}
CMD    : ${command}
JID    : ${sender.pn}
LID    : ${sender.lid}
LOC    : ${locationType}
ELITE  : ${eliteStatus}`;

  if (ignoreReason) {
    logDetails += `\n${ignoreReason}`;
  }
  logDetails += `\n__________________`;

  const ts = new Date().toTimeString().slice(0, 8);
  const roleTag = senderRole === "OWNER"
    ? chalk.bgHex("#7C3AED").white.bold(" OWNER ")
    : (senderRole === "BOT" ? chalk.bgHex("#0284C7").white.bold(" BOT ") : chalk.bgHex("#334155").white(" USER "));
  const locTag = isGroup ? chalk.hex("#38BDF8")("GRP") : chalk.hex("#A78BFA")("PRV");
  const eliteTag = senderIsElite ? chalk.hex("#34D399")("ELITE") : chalk.hex("#64748B")("STD");
  if (isCommandLogsEnabled()) {
    rawLog(
      `${chalk.hex("#64748B")(ts)} ${roleTag} ${chalk.hex("#00E5FF").bold("." + command)} ` +
      `${chalk.hex("#475569")("│")} ${locTag} ${chalk.hex("#475569")("│")} ${eliteTag} ` +
      `${chalk.hex("#475569")("│")} ${chalk.hex("#FBBF24")(normalizeJid(sender.pn))}` +
      (ignoreReason ? ` ${chalk.bgRed.white.bold(" " + ignoreReason + " ")}` : "")
    );
  }

  logToHistory(logDetails);

  if (ignoreReason) return;

  plugins = getPlugins();
  const handler = plugins[command];

  if (!handler && !["حدث", "مشاكل"].includes(command)) {
    console.log(chalk.hex("#FFA500")(`[UNKNOWN] .${command} (${normalizeJid(sender.pn)})`));
    logToHistory(`__________________\nUNKNOWN: ${command}\nSENDER: ${sender.pn}\n__________________`);
    return;
  }

  if (command === "حدث") {
    if (!senderIsElite && !msg.key.fromMe && !isOwner) return;
    try {
      await loadPlugins();
      console.log(chalk.green(`[SYSTEM] Plugins reloaded`));
      return await safeSendMessage(sock, chatId, { react: { text: "✅", key: msg.key } });
    } catch (err) {
      logToHistory(`__________________\n[ERROR] RELOAD FAILED\nMSG: ${err.message}\n__________________`);
      return;
    }
  }

  if (command === "مشاكل") {
    if (!senderIsElite && !msg.key.fromMe && !isOwner) return;
    const issues = getPluginIssues();
    const text = issues.length ? `⚠ مشاكل البلوجينات:\n\n${issues.join("\n")}` : "✨ لا توجد مشاكل برمجية.";
    return await safeSendMessage(sock, chatId, { text }, { quoted: msg });
  }

  if (!handler) return;

  msg.chat = chatId;
  msg.args = args;
  msg.sender = sender;

  if (handler.group === true && !isGroup) {
    return await safeSendMessage(sock, chatId, { text: "❗ هذا الأمر يعمل في المجموعات فقط." }, { quoted: msg });
  }
  if (handler.prv === true && isGroup) {
    return await safeSendMessage(sock, chatId, { text: "❗ هذا الأمر يعمل في الخاص فقط." }, { quoted: msg });
  }

  const executeWithPermissions = async () => {
    if (handler.elite === "on" && !senderIsElite && !msg.key.fromMe && !isOwner) {
      return await safeSendMessage(sock, chatId, { text: "تسويها ثاني تنجلد" }, { quoted: msg });
    }

    try {
      // Zero-cost prototype delegation; per-message isElite is race-free.
      const scopedSock = Object.create(sock);
      scopedSock.isElite = async (opts) => {
        const idToCheck = opts?.id || opts;
        if (typeof idToCheck === "string" && normalizeJid(idToCheck) === normalizeJid(ownerNumber)) {
          return true;
        }
        return elitePro.isElite({ sock, id: idToCheck });
      };

      await handler.execute({ sock: scopedSock, msg, args, BIDS, sender });
    } catch (err) {
      console.error(`[ERROR] ${command}:`, err);
      logToHistory(`__________________\n[ERROR] EXECUTION FAILED\nCMD: ${command}\nMSG: ${err.message}\n__________________`);
      await safeSendMessage(sock, chatId, { text: `❌ خطأ برمجي:\n${err.message}` }, { quoted: msg });
    }
  };

  if (handler.lock === "on" && !msg.key.fromMe && !isOwner) {
    const storedPassword = getSystemPassword();

    if (!storedPassword) {
      await executeWithPermissions();
      return;
    }

    const password = storedPassword.trim().toUpperCase();

    await safeSendMessage(sock, chatId, { react: { text: "🔐", key: msg.key } });
    console.log(chalk.cyan(`[LOCK] Password Required for ${command}`));
    logToHistory(`__________________\n[LOCK] REQ PASS\nCMD: ${command}\nUSER: ${sender.pn}\n__________________`);

    let attempts = 0;
    let timeoutId = null;

    const cleanupLock = () => {
      if (timeoutId) clearTimeout(timeoutId);
      try { sock.ev.off("messages.upsert", lockListener); } catch (e) {}
      sock.activeListeners.delete(chatId);
    };

    sock.activeListeners.set(chatId, cleanupLock);

    timeoutId = setTimeout(async () => {
      cleanupLock();
      console.log(chalk.red(`[LOCK] TIMEOUT`));
      logToHistory(`__________________\n[LOCK] TIMEOUT\nCMD: ${command}\n__________________`);
      await safeSendMessage(sock, chatId, { react: { text: "🔒", key: msg.key } });
    }, 30000);

    const lockListener = async ({ messages }) => {
      for (const m of messages || []) {
        if (!m.message) continue;

        const input = extractMessageInput(m);
        if (!input) continue;

        const incomingIsGroup = m.key.remoteJid.endsWith("@g.us");
        const botJid = sock.user.id.split(":")[0] + "@s.whatsapp.net";

        const rawSenderPn =
          m.key.participantAlt ||
          (m.key.remoteJidAlt?.endsWith("s.whatsapp.net") && m.key.fromMe ? botJid : m.key.remoteJidAlt) ||
          (m.key.fromMe ? botJid : incomingIsGroup ? m.key.participant : m.key.remoteJid);

        if (!rawSenderPn) continue;

        const incomingJidPure = normalizeJid(rawSenderPn);
        const originalSenderPure = normalizeJid(sender.pn);
        const originalChatPure = normalizeJid(chatId);
        const currentChatPure = normalizeJid(m.key.remoteJid);

        const listenerRole = m.key.fromMe ? "BOT" : isOwner ? "OWNER" : "USER";
        const listenerLoc = incomingIsGroup ? "GROUP" : "PRIVATE";

        const isSameUser = incomingJidPure === originalSenderPure;
        const isSameChat = currentChatPure === originalChatPure;
        const isPrivate = !incomingIsGroup;

        const isPasswordCorrect = input.toUpperCase() === password;
        const passStatus = isPasswordCorrect ? "TRUE" : "FALSE";

        const listenerLog = `__________________
[LOCK LISTENER]
SENDER : ${listenerRole}
INPUT  : ${input}
JID    : ${incomingJidPure}
LOC    : ${listenerLoc}
MATCH  : ${passStatus}
__________________`;

        console.log(chalk.bgBlue.white(` [LOCK LISTENER] `));
        console.log(chalk.cyan(`SENDER : ${listenerRole}`));
        console.log(chalk.white(`INPUT  : ${input}`));
        console.log(chalk.yellow(`JID    : ${incomingJidPure}@s.whatsapp.net`));
        console.log(chalk.blue(`LOC    : ${listenerLoc}`));

        if (!isSameUser) continue;
        if (!isSameChat && !isPrivate) continue;

        logToHistory(listenerLog);

        console.log(chalk.bold(isPasswordCorrect ? chalk.green(`PASS MATCH : TRUE`) : chalk.red(`PASS MATCH : FALSE`)));
        console.log(chalk.cyan(`__________________`));

        if (isPasswordCorrect) {
          cleanupLock();
          await safeSendMessage(sock, m.key.remoteJid, { react: { text: "✅", key: m.key } });
          await safeSendMessage(sock, chatId, { react: { text: "🔓", key: msg.key } });
          await executeWithPermissions();
          return;
        } else {
          attempts++;
          logToHistory(`__________________\n[LOCK] WRONG PASS (${attempts}/3)\nUSER: ${incomingJidPure}\n__________________`);

          await safeSendMessage(sock, m.key.remoteJid, { react: { text: "❌", key: m.key } });

          if (attempts >= 3) {
            cleanupLock();
            await safeSendMessage(sock, chatId, { react: { text: "🔒", key: msg.key } });
            return;
          }
        }
      }
    };

    sock.ev.on("messages.upsert", lockListener);
  } else {
    await executeWithPermissions();
  }
}
