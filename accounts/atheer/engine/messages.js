import { getPlugins, loadPlugins, getPluginIssues } from "./plugins.js";
import configImport from "../core/config.js";
import elitePro from "./elite-pro.js";
import waUtils from "./waUtils.js";
import fs from "fs";
import path from "path";
import chalk from "chalk";
import { DisconnectReason } from "@whiskeysockets/baileys";
import { fileURLToPath } from "url";
import { isRateLimitError, groupMetaStore } from "./waCache.js";
import { extractMessageInput, sendInteractiveCard, selectMenuButton, quickButton, atheerCard } from "../core/ui.js";
import { isEliteModeOn, isBotEnabled } from "../core/modeState.js";
import { rawLog, isCommandLogsEnabled } from "../core/logControl.js";
import { getCommandCooldown, isGroupBotStopped } from "../core/protectionConfig.js";
import { isGrantedOwner } from "../core/owners.js";
import { dispatchGroupParticipantsUpdate } from "./groupModerationDispatch.js";

const userCmdCooldowns = new Map(); // pureJid -> lastTimestampMs

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let plugins = null;

// Persistent per-chat lock registry — NOT wiped per message.
const activeListeners = new Map(); // chatId -> cleanup fn

// في الخاص: القروب الذي اختاره المستخدم لتنفيذ أوامر القروبات عليه.
const privateGroupTargets = new Map(); // private jid -> group jid
const GROUP_JID_RE = /^[0-9]{6,}(?:-[0-9]+)?@g\.us$/;

// أوامر إدارة النظام الحرجة: تبقى للنخبة/الأونر بصمت (بدون أي رد) حتى لا يعطّل أحد البوت.
// كل ما عداها متاح للجميع، والتحكم عبر «وضع النخبة».
const ADMIN_ONLY_COMMANDS = new Set(["اعدادات", "تحديث", "نخبة"]);

// أوامر التحكم بالبوت لكل قروب: تبقى تعمل حتى لو كان البوت موقوفاً في القروب،
// لكن للأونر/النخبة فقط حتى لا يفتحها أي عضو.
const BOT_CONTROL_COMMANDS = new Set(["بوت", "bot", "تشغيل_البوت", "ايقاف_البوت"]);

// Per-socket attachment state (WeakMap) + enhanced wrapper cache (WeakMap).
const socketAttachState = new WeakMap(); // sock -> detach()
const enhancedSockCache = new WeakMap(); // sock -> enhancedSock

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
    // لا نُبقي عملية Node حيّة بسبب المراقب وحده (يفيد الاختبارات والإيقاف النظيف).
    if (configWatcher && typeof configWatcher.unref === "function") configWatcher.unref();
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
    // قروب أوقف فيه البوت: لا طرد ولا ترحيب ولا أي تدخل تلقائي.
    if (event?.id && isGroupBotStopped(event.id)) return;
    // Baileys process-message emits this canonical event after decoding the
    // GROUP_PARTICIPANT_* stub. Do not separately dispatch the stub message:
    // doing both would duplicate moderation alerts.
    await dispatchGroupParticipantsUpdate(sock, event, global.groupEvHandlers);
  };

  const onJoinRequest = async (event) => {
    // قروب أوقف فيه البوت: لا قبول ولا رفض تلقائي لطلبات الانضمام.
    if (event?.id && isGroupBotStopped(event.id)) return;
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
      // قروب أوقف فيه البوت: لا حماية ولا تفاعل ولا أي رد.
      if (m.key.remoteJid?.endsWith("@g.us") && isGroupBotStopped(m.key.remoteJid)) continue;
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
//  Group selection helpers (private chats)
// ────────────────────────────────────────────────────────────────
const ARABIC_DIGITS_MAP = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
const toWesternDigits = (value) => String(value || '').replace(/[٠-٩]/g, (d) => ARABIC_DIGITS_MAP[d] || d);
const foldGroupName = (value) => String(value || '')
  .replace(/[٠-٩]/g, (d) => ARABIC_DIGITS_MAP[d] || d)
  .toLowerCase()
  .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
  .replace(/[أإآ]/g, 'ا')
  .replace(/ى/g, 'ي')
  .replace(/ة/g, 'ه')
  .trim();

/** قائمة قروبات البوت مرتبة بالاسم — نفس الترتيب في العرض والاختيار بالرقم. */
async function listParticipatingGroups(sock) {
  const entries = await fetchGroupEntries(sock);
  return entries
    .map(([jid, meta]) => ({ jid, name: String(meta?.subject || jid) }))
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

const pureIdOf = (value) => String(value || "").split("@")[0].split(":")[0];

/** أدوار الإشراف في واتساب (admin/superadmin) مع دعم القيم المنطقية القديمة. */
const ADMIN_ROLES = new Set(["admin", "superadmin"]);
function isAdminRole(role) {
  if (role === true) return true;
  if (typeof role !== "string") return false;
  const value = role.trim().toLowerCase();
  return ADMIN_ROLES.has(value) || value === "true";
}

function participantsOf(meta) {
  return Array.isArray(meta?.participants) ? meta.participants : [];
}

/** كل معرّفات عضو واحد بصيغها (رقم / lid / جهاز / بديل). */
function participantIds(participant) {
  return [...new Set(
    [participant?.id, participant?.jid, participant?.phoneNumber, participant?.pn,
      participant?.lid, participant?.lidJid]
      .map(pureIdOf)
      .filter(Boolean)
  )];
}

/** هل أحد المعرّفات الممرّرة مشرف (admin/superadmin) في بيانات هذا القروب؟ */
function metaHasAdmin(meta, ids) {
  const targets = new Set((ids || []).map(pureIdOf).filter(Boolean));
  if (!targets.size) return false;
  return participantsOf(meta).some((p) => {
    if (!isAdminRole(p?.admin)) return false;
    return participantIds(p).some((id) => targets.has(id));
  });
}

// كاش قصير لبيانات القروبات الناقصة: يمنع إعادة جلبها مع كل أمر (مفتاحه الجلسة).
const adminMetaCache = new WeakMap();
const ADMIN_META_TTL_MS = 2 * 60 * 1000;

/**
 * بيانات قروب محدّثة. تُستخدم فقط حين تكون بيانات groupFetchAllParticipating
 * مبتورة (بلا أعضاء أو بلا أي مشرف)، حتى لا نُثقل واتساب بطلب بيانات كل قروب.
 */
async function freshGroupMeta(sock, jid) {
  let cache = adminMetaCache.get(sock);
  if (!cache) {
    cache = new Map();
    adminMetaCache.set(sock, cache);
  }
  const cached = cache.get(jid);
  if (cached && Date.now() - cached.ts < ADMIN_META_TTL_MS) return cached.meta;
  let meta = null;
  try {
    if (typeof sock?.groupMetadata === "function") meta = await sock.groupMetadata(jid);
  } catch {}
  cache.set(jid, { ts: Date.now(), meta: meta || null });
  if (cache.size > 500) {
    // حد أعلى يمنع تراكم بيانات قروبات قديمة في الجلسات الطويلة.
    const now = Date.now();
    for (const [key, entry] of cache) {
      if (!entry || now - entry.ts >= ADMIN_META_TTL_MS) cache.delete(key);
    }
    while (cache.size > 500) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }
  return meta;
}

/**
 * كل قروبات البوت من واتساب، مدموجة مع أي قروب معروف في كاش الميتاداتا.
 * بعض حسابات واتساب لا تُرجع كل القروبات في استعلام participating دفعة واحدة،
 * أو تكون القائمة مخزّنة مؤقتاً؛ الدمج يمنع سقوط قروب حقيقي من القوائم.
 * القروبات المعروفة فقط تُجلب لها البيانات عند الحاجة وبحد أقصى، والباقي يُتجاهل.
 */
async function fetchGroupEntries(sock) {
  let groups = {};
  try {
    groups = await sock.groupFetchAllParticipating();
  } catch {}
  const map = new Map(
    Object.entries(groups || {}).filter(([id]) => String(id).endsWith("@g.us"))
  );
  let extras = 0;
  for (const jid of groupMetaStore.keys()) {
    if (extras >= 50) break;
    if (!String(jid).endsWith("@g.us") || map.has(jid)) continue;
    extras += 1;
    const fresh = await freshGroupMeta(sock, jid);
    if (fresh && Array.isArray(fresh.participants) && fresh.participants.length) {
      map.set(jid, fresh.id ? fresh : { ...fresh, id: jid });
    }
  }
  return [...map.entries()];
}

/** تحويل lid إلى رقم هاتف من مخزن واتساب المحلي (بلا أي طلب شبكة). */
async function resolveLidToPn(sock, lidJid) {
  const lid = String(lidJid || "");
  if (!lid.endsWith("@lid")) return "";
  if (sock?.signalRepository?.lidMapping?.getPNForLID) {
    try {
      const mapped = await sock.signalRepository.lidMapping.getPNForLID(lid);
      const value = typeof mapped === "string"
        ? mapped
        : (mapped?.pn || mapped?.phoneNumber || mapped?.jid);
      if (value) return pureIdOf(value);
    } catch {}
  }
  if (sock?.authState?.keys?.get) {
    try {
      const reverseKey = `${pureIdOf(lid)}_reverse`;
      const data = await sock.authState.keys.get("lid-mapping", [reverseKey]);
      const value = data?.[reverseKey];
      if (typeof value === "string" && value.trim()) return pureIdOf(value);
    } catch {}
  }
  return "";
}

/** تحويل رقم الهاتف إلى lid من مخزن واتساب المحلي (بلا أي طلب شبكة). */
async function resolvePnToLid(sock, pnJid) {
  const pn = String(pnJid || "");
  if (!pn || pn.endsWith("@lid")) return "";
  if (sock?.signalRepository?.lidMapping?.getLIDForPN) {
    try {
      const mapped = await sock.signalRepository.lidMapping.getLIDForPN(
        pn.endsWith("@s.whatsapp.net") ? pn : `${pureIdOf(pn)}@s.whatsapp.net`
      );
      if (mapped) return pureIdOf(mapped);
    } catch {}
  }
  return "";
}

/**
 * جسر هوية المرسل في كلا الاتجاهين بلا لمس معرّفات القروبات:
 * يُستخدم قبل فحص الأونر حتى يُطابق الرقم المخزَّن ولو وصل بـ lid فقط.
 */
async function bridgeSenderIds(sock, ids) {
  const out = [];
  for (const raw of ids || []) {
    const value = String(raw || "");
    if (!value || value.endsWith("@g.us")) continue;
    if (value.endsWith("@lid")) {
      const pn = await resolveLidToPn(sock, value);
      if (pn) out.push(pn);
    } else {
      const lid = await resolvePnToLid(sock, value);
      if (lid) out.push(lid);
    }
  }
  return out;
}

/**
 * توسيع معرّفات هوية المرسل في كلا الاتجاهين (رقم ↔ lid) من مخزن واتساب المحلي.
 * الخاص غالباً يصل بـ lid فقط، بينما بيانات القروب قد تخزّن المشرف برقمه؛
 * التوسيع يقلّل الاعتماد على اتجاه جسر واحد قد يكون ناقصاً في الجهاز.
 */
async function expandIdentityTargets(sock, ids) {
  const out = new Set((ids || []).map(pureIdOf).filter(Boolean));
  for (const bridged of await bridgeSenderIds(sock, ids)) {
    const pure = pureIdOf(bridged);
    if (pure) out.add(pure);
  }
  return [...out];
}

/**
 * مطابقة عميقة لمجموعة مشاركين مع معرّفات المرسل: مباشرة أولاً، ثم جسر
 * lid↔رقم في كلا الاتجاهين (المشارك قد يُخزَّن بالصيغة المعاكسة للمرسل).
 */
async function participantsMatchDeep(sock, participants, ids) {
  const list = Array.isArray(participants) ? participants : [];
  const targets = new Set((ids || []).map(pureIdOf).filter(Boolean));
  if (!targets.size) return false;
  if (list.some((p) => participantIds(p).some((id) => targets.has(id)))) return true;
  for (const participant of list) {
    // المشارك مخزّن بـ lid والمرسل معروف برقمه.
    const lids = [participant?.lid, participant?.lidJid, participant?.id, participant?.jid]
      .filter((value) => String(value || "").endsWith("@lid"));
    for (const lid of lids) {
      const pn = await resolveLidToPn(sock, lid);
      if (pn && targets.has(pn)) return true;
    }
    // المشارك مخزّن برقمه والمرسل معروف بـ lid فقط.
    const pns = [participant?.phoneNumber, participant?.pn, participant?.jid, participant?.id]
      .filter((value) => String(value || "").endsWith("@s.whatsapp.net"));
    for (const pn of pns) {
      const lid = await resolvePnToLid(sock, pn);
      if (lid && targets.has(lid)) return true;
    }
  }
  return false;
}

/** مطابقة إشراف مع جسر lid↔رقم: بيانات القروب قد تخزّن المشرف بأي من الصيغتين. */
async function metaHasAdminDeep(sock, meta, ids) {
  if (metaHasAdmin(meta, ids)) return true;
  const admins = participantsOf(meta).filter((p) => isAdminRole(p?.admin));
  return participantsMatchDeep(sock, admins, ids);
}

/**
 * كل القروبات التي يشارك فيها البوت ويكون المرسل مشرفاً فيها.
 * - يبدأ من بيانات كل القروبات المشاركة (وليس من قائمة محفوظة مسبقاً).
 * - يجلب بيانات القروب من جديد فقط إذا كانت البيانات مخزّنة مبتورة.
 * - يطابق الهوية بالرقم وبالـ lid مع جسر lid↔رقم في كلا الاتجاهين.
 * - includeParticipant: يضم أيضاً القروبات التي المرسل عضو فيها ولو غابت علامة
 *   الإشراف من بيانات واتساب (بيانات مبتورة/قديمة). يُستخدم لأمر .طلبات حتى
 *   لا يسقط قروب صحيح من القائمة.
 */
async function listAdminGroups(sock, ids, { includeParticipant = false, stats = null } = {}) {
  const targets = new Set(await expandIdentityTargets(sock, ids));
  if (!targets.size) return [];
  const entries = await fetchGroupEntries(sock);
  if (stats) {
    stats.totalParticipating = entries.length;
    stats.matched = 0;
  }
  const found = new Map();
  // حد أقصى لجلب البيانات الطازجة في الطلب الواحد حتى لا نُثقل واتساب.
  let freshTries = 0;
  const tryFresh = async (jid) => {
    if (freshTries >= 20) return null;
    freshTries += 1;
    return freshGroupMeta(sock, jid);
  };
  for (const [jid, meta] of entries) {
    if (metaHasAdmin(meta, [...targets])) {
      found.set(jid, String(meta?.subject || jid));
      continue;
    }
    const participants = participantsOf(meta);
    const admins = participants.filter((p) => isAdminRole(p?.admin));
    // بيانات ناقصة (بلا أعضاء أو بلا أي مشرف) أو مشرفون بلا رقم (lid فقط):
    // غالباً البيانات قديمة/مبتورة، وطلبها من جديد يعيد phoneNumber للمشرفين.
    const adminsMissingPn = admins.some((p) => !p?.phoneNumber && !p?.pn
      && !String(p?.id || "").endsWith("@s.whatsapp.net")
      && !String(p?.jid || "").endsWith("@s.whatsapp.net"));
    if (!participants.length || !admins.length || adminsMissingPn) {
      const fresh = await tryFresh(jid);
      if (fresh && (metaHasAdmin(fresh, [...targets])
        || await metaHasAdminDeep(sock, fresh, [...targets]))) {
        found.set(jid, String(fresh?.subject || meta?.subject || jid));
      }
    }
  }

  // جسر lid↔رقم بالاتجاهين لكل قروب لم تُطابقه الهوية المباشرة.
  for (const [jid, meta] of entries) {
    if (found.has(jid)) continue;
    if (await metaHasAdminDeep(sock, meta, [...targets])) {
      found.set(jid, String(meta?.subject || jid));
    }
  }

  // ضمان لأمر .طلبات عند نقص بيانات واتساب: إذا كان المرسل عضواً في قروب
  // لكن بيانات الإشراف غير حاسمة (بلا مشرفين أو مشرفون بلا أرقام)، نضم القروب
  // بدل إسقاطه. لا نضم قروباً ثبت أن المرسل فيه عضو عادي (مشرفون معروفون).
  if (includeParticipant) {
    for (const [jid, meta] of entries) {
      if (found.has(jid)) continue;
      let current = meta;
      let isParticipant = await participantsMatchDeep(sock, participantsOf(current), [...targets]);
      // بيانات بلا أعضاء: قد تكون مبتورة؛ نجلبها مرة واحدة ونعيد الفحص.
      if (!isParticipant && !participantsOf(current).length) {
        const fresh = await tryFresh(jid);
        if (fresh) {
          current = fresh;
          isParticipant = await participantsMatchDeep(sock, participantsOf(current), [...targets]);
        }
      }
      if (!isParticipant) continue;
      if (metaHasAdmin(current, [...targets])
        || await metaHasAdminDeep(sock, current, [...targets])) {
        found.set(jid, String(current?.subject || meta?.subject || jid));
        continue;
      }
      const participants = participantsOf(current);
      const admins = participants.filter((p) => isAdminRole(p?.admin));
      const adminsMissingPn = admins.some((p) => !p?.phoneNumber && !p?.pn
        && !String(p?.id || "").endsWith("@s.whatsapp.net")
        && !String(p?.jid || "").endsWith("@s.whatsapp.net"));
      if (!participants.length || !admins.length || adminsMissingPn) {
        found.set(jid, String(current?.subject || meta?.subject || jid));
      }
    }
  }
  if (stats) stats.matched = found.size;
  return [...found.entries()]
    .map(([jid, name]) => ({ jid, name }))
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

/** معرّفات المرسل بكل الصيغ (رقم / lid / بديل) لمطابقة قوائم المشرفين. */
function callerIdentityIds(sender, msg, chatId) {
  const ids = [sender?.pn];
  // من هاتف البوت: الـ lid قد يُشتق خطأً من محادثة الخاص، فنستبعد الـ lid الذي يطابقها.
  if (sender?.lid && (!msg?.key?.fromMe || pureIdOf(sender.lid) !== pureIdOf(chatId))) {
    ids.push(sender.lid);
  }
  // في الرسائل الواردة فقط تُعتبر حقول المحادثة هوية المرسل.
  if (!msg?.key?.fromMe) {
    ids.push(
      msg?.key?.participant,
      msg?.key?.participantAlt,
      msg?.key?.participantPn,
      msg?.key?.remoteJidAlt,
      msg?.key?.remoteJidPn,
      chatId
    );
  }
  return [...new Set(ids.filter(Boolean))];
}

/** يحوّل وسيطاً (رقم في القائمة / اسم قروب / jid) إلى معرّف قروب. */
async function resolveGroupArg(sock, raw, { adminOnly = false, ids = [], includeParticipant = false } = {}) {
  const value = toWesternDigits(String(raw || '').trim());
  if (!value) return "";
  if (GROUP_JID_RE.test(value)) return value;

  const entries = adminOnly
    ? await listAdminGroups(sock, ids, { includeParticipant })
    : await listParticipatingGroups(sock);
  const index = Number(value);
  if (Number.isInteger(index) && index >= 1 && index <= entries.length) {
    return entries[index - 1].jid;
  }
  const needle = foldGroupName(value);
  if (!needle) return "";
  const exact = entries.find((entry) => foldGroupName(entry.name) === needle);
  return exact ? exact.jid : "";
}

/**
 * يرسل قائمة اختيار قروب عند استخدام أمر قروب من الخاص.
 * - .طلبات: رسالة نصية مرقّمة، ثم `.طلبات <رقم>` مع فحص الرقم والتأكد منه.
 * - الأوامر الأخرى: بطاقة أزرار كالسابق.
 */
async function sendPrivateGroupPicker(sock, chatId, command, msg, prefix, sender = null, isOwner = false, { invalid = null } = {}) {
  // أمر الطلبات وسكيب: الأونر يرى كل قروبات البوت، وغيره يرى قروبات إشرافه فقط.
  const adminOnly = !isOwner && (command === "طلبات" || command === "رابط" || command === "سكيب");
  const stats = {};
  const all = adminOnly
    ? await listAdminGroups(sock, callerIdentityIds(sender, msg, chatId), {
      includeParticipant: command === "طلبات",
      stats,
    })
    : await listParticipatingGroups(sock);
  // واتساب يحدّ قوائم الاختيار: نعرض 30 قروباً كحد أقصى، والبقية عبر `.الأمر <jid>`.
  const entries = all.slice(0, 30);
  const currentTarget = privateGroupTargets.get(chatId) || "";
  const nameOf = (entry) => String(entry?.name || entry?.jid || "");
  if (!entries.length) {
    return safeSendMessage(sock, chatId, {
      text: atheerCard(
        adminOnly ? "اختيار قروب للإشراف." : "تنفيذ الأمر في قروب.",
        adminOnly
          ? "لا توجد قروبات يشارك فيها البوت وأنت عضو أو مشرف فيها.\nتأكد أنك في القروب وأن بيانات الأعضاء متاحة."
          : "لا توجد قروبات يشارك فيها البوت حالياً."
      ),
    }, { quoted: msg });
  }

  // .طلبات: قائمة نصية بسيطة + اختيار برقم مع فحص الرقم قبل التنفيذ.
  if (command === "طلبات") {
    const invalidText = invalid
      ? `الرقم «${toWesternDigits(String(invalid))}» غير موجود في القائمة.\n\n`
      : "";
    const lines = entries.map((entry, index) => `${index + 1}. ${nameOf(entry)}`);
    const totalParticipating = adminOnly
      ? (Number.isFinite(stats.totalParticipating) ? stats.totalParticipating : all.length)
      : all.length;
    const gapNote = all.length < totalParticipating
      ? `\n\nملاحظة: البوت مشارك في ${totalParticipating} قروباً، وتظهر لك ${all.length} منها فقط (الباقي لست عضواً/مشرفاً فيها أو بياناتها غير متاحة).`
      : "";
    const body = `${invalidText}قروبات البوت التي يمكنك فحص طلباتها:\n\n${lines.join("\n")}\n\n`
      + `أرسل رقم القروب ليُفحص ويتأكد:\n${prefix}طلبات <الرقم>\n`
      + `مثال: ${prefix}طلبات 1`
      + (currentTarget ? `\n\nالمحدد حالياً: \`${currentTarget}\`` : "")
      + (all.length > entries.length ? `\n\nلديك ${all.length} قروباً؛ تُعرض أول ${entries.length}. استخدم \`${prefix}طلبات <jid>\` للباقي.` : "")
      + gapNote;
    return safeSendMessage(sock, chatId, {
      text: atheerCard("اختيار قروب.", body),
    }, { quoted: msg });
  }

  const sections = [];
  for (let i = 0; i < entries.length; i += 10) {
    sections.push({
      title: `القروبات ${i + 1}-${Math.min(i + 10, entries.length)}`,
      rows: entries.slice(i, i + 10).map((entry, offset) => {
        const id = entry.jid;
        const index = i + offset + 1;
        return {
          // الاسم مرة واحدة فقط: العنوان يحمل الرقم والاسم، والوصف حالة الاختيار.
          title: `${id === currentTarget ? "✓ " : ""}${index}. ${nameOf(entry)}`,
          description: id === currentTarget ? "المحدد حالياً" : `اختيار القروب ${index}`,
          id: `${prefix}${command} ${id}`,
        };
      }),
    });
  }

  const current = currentTarget;
  const purpose = command === "رابط"
    ? "هذا الأمر يجلب رابط دعوة قروب واحد من قروباتك التي أنت مشرف فيها."
    : command === "سكيب"
      ? "هذا الأمر يعرض رابطي الأجهزة في قروب واحد من قروباتك التي أنت مشرف فيها لتستثنيهم من الطرد."
      : "هذا الأمر يفحص طلبات قروب واحد من قروباتك التي أنت مشرف فيها.";
  return sendInteractiveCard(sock, chatId, {
    title: adminOnly ? "اختر قروباً أنت مشرف فيه." : `تنفيذ .${command} في قروب.`,
    body:
      (adminOnly
        ? `${purpose} اختر القروب من القائمة، أو اكتب رقمه في الأمر.`
        : "هذا الأمر يخص قروباً واحداً. اختر القروب من الزر وسيُنفَّذ عليه،"
          + " والرد يصلك هنا في الخاص.")
      + (current ? `\n\nالمحدد حالياً: \`${current}\`` : "")
      + (all.length > entries.length ? `\n\nلديك ${all.length} قروباً؛ تُعرض أول ${entries.length}. استخدم \`${prefix}${command} <jid>\` للباقي.` : ""),
    buttons: [
      selectMenuButton("اختر القروب", sections),
      quickButton("إلغاء التحديد", `${prefix}الهدف ازالة`),
    ],
    fallbackHint: "اضغط اختيار القروب، أو أرسل الأمر مع معرّف القروب، أو `.الهدف ازالة` للإلغاء.",
    quoted: msg,
  });
}

async function processSingleMessage(sock, msg) {
  if (!msg.message || !msg.key) return;

  const chatId = msg.key.remoteJid;

  const isGroup = chatId.endsWith("@g.us");
  const messageText = extractMessageInput(msg);

  // تجاهل رسائل البوت نفسه المزخرفة لمنع أي تكرار لا نهائي، مع السماح الكامل بأوامر الهاتف (fromMe: true)
  if (!messageText || messageText.startsWith("𓄲 ╏")) return;

  const { prefix } = getLiveSystemConfig();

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

  // هوية المرسل: رقم حقيقي (pn) و/أو معرّف خاص (lid). بعض المستخدمين لا يظهر
  // رقمهم إطلاقاً ولا يصل منهم سوى @lid، فلا يجوز اختراع رقم وهمي من الـ lid.
  const rawPn =
    (msg.key.fromMe ? BIDS.pn : null) ||
    msg.key.participantAlt ||
    msg.key.participantPn ||
    msg.key.remoteJidAlt ||
    msg.key.remoteJidPn ||
    (isGroup ? msg.key.participant : chatId);
  const rawLid =
    (msg.key.fromMe && BIDS.lid ? BIDS.lid : null) ||
    msg.key.participant ||
    msg.key.remoteJid ||
    null;
  const pnIsLid = Boolean(rawPn && String(rawPn).endsWith("@lid"));

  const sender = {
    name: msg.pushName || "Unknown",
    pn: rawPn && !pnIsLid ? normalizeJid(rawPn) + "@s.whatsapp.net" : "",
    lid: rawLid
      ? normalizeJid(rawLid) + (String(rawLid).endsWith("@lid") ? "@lid" : "@s.whatsapp.net")
      : "",
  };

  let args = effectiveText.slice(prefix.length).trim().split(/\s+/);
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
  const senderIds = [
    sender.pn,
    sender.lid,
    msg.key?.participant,
    msg.key?.participantAlt,
    msg.key?.participantPn,
    msg.key?.remoteJidAlt,
    msg.key?.remoteJidPn,
    msg.key?.remoteJid,
  ].filter(Boolean);
  // جسر هوية المرسل (lid ↔ رقم) قبل فحص الأونر: الأونر قد يُخزَّن برقمه
  // بينما الخاص يصل بـ lid فقط، فلا يُعرف أونراً ويسقط في مسار الإشراف.
  const bridgedSenderIds = await bridgeSenderIds(sock, senderIds);
  const identityIds = [...new Set([...senderIds, ...bridgedSenderIds])];
  const isGranted = isGrantedOwner(identityIds);
  // مطابقة الأونر بالرقم الصرف عبر كل صيغ المعرّف (pn/lid/device) لا بصيغة واحدة فقط.
  const isOwner = isGranted || Boolean(ownerNumber && identityIds.some((id) => normalizeJid(id) === ownerNumber));

  // ── تقييد ردود البوت (Cooldown) لمنع سبام الأوامر و 429 (يستثني الأونر والبوت) ──
  if (!msg.key.fromMe && !isOwner) {
    const cd = getCommandCooldown();
    // ضغطات الأزرار إجراء مقصود لمرة واحدة: لا تُحجب بمهلة الأوامر.
    if (cd.enabled && !isButtonReply) {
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
    // جرّب الـ lid أولاً (بحث فوري في القائمة) ثم الرقم، حتى تُعرَف النخبة
    // التي لا يظهر رقمها إطلاقاً (مستخدمون بـ @lid فقط).
    const eliteCandidates = [];
    if (sender.lid && String(sender.lid).endsWith("@lid")) eliteCandidates.push(sender.lid);
    if (sender.pn) eliteCandidates.push(sender.pn);
    if (sender.lid && !String(sender.lid).endsWith("@lid")) eliteCandidates.push(sender.lid);
    for (const candidate of eliteCandidates) {
      try {
        if (await sock.isElite({ sock, id: candidate })) {
          senderIsElite = true;
          break;
        }
      } catch (e) {}
    }
  }

  const senderRole = msg.key.fromMe ? "BOT" : isOwner ? "OWNER" : "USER";
  const eliteStatus = senderIsElite ? "YES" : "NO";
  const locationType = isGroup ? "GROUP" : "PRIVATE";

  let ignoreReason = null;

  // قراءة مباشرة من config.js في كل أمر: لا كاش ولا تأخير بعد .وضع on/off.
  if (!isBotEnabled() && command !== "اعدادات") {
    ignoreReason = "BOT : OFF = IGNORED";
  } else if (isEliteModeOn() && !senderIsElite && !msg.key.fromMe && !isOwner) {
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

  // البوت موقوف في هذا القروب: تجاهل صامت تام لكل الأوامر، إلا أمر .بوت
  // للأونر/النخبة حتى يستطيعوا تشغيله من جديد.
  if (isGroup && isGroupBotStopped(chatId)) {
    const canControl = BOT_CONTROL_COMMANDS.has(command) && (msg.key.fromMe || isOwner || senderIsElite);
    if (!canControl) return;
  }

  plugins = getPlugins();
  const handler = plugins[command];

  if (!handler && !["حدث", "مشاكل", "الهدف", "هدف"].includes(command)) {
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

  if (command === "الهدف" || command === "هدف") {
    const sub = String(args[0] || "").trim().toLowerCase();
    if (["ازالة", "إزالة", "حذف", "مسح", "الغاء", "إلغاء", "off"].includes(sub)) {
      privateGroupTargets.delete(chatId);
      return await safeSendMessage(sock, chatId, { text: atheerCard("هدف الأوامر.", "تم إلغاء تحديد القروب لهذا الخاص.") }, { quoted: msg });
    }
    const current = privateGroupTargets.get(chatId);
    return await safeSendMessage(sock, chatId, {
      text: atheerCard("هدف الأوامر.", current
        ? `القروب المحدد: \`${current}\`\nشغّل أوامر القروبات من الخاص وستُنفَّذ عليه.\nللإلغاء: \`.الهدف ازالة\``
        : "لا يوجد قروب محدد بعد.\nشغّل أي أمر قروب من الخاص (مثل \`.طلبات\` أو \`.ضبط\`) واختر القروب من الأزرار."),
    }, { quoted: msg });
  }

  if (!handler) return;

  msg.chat = chatId;
  msg.args = args;
  msg.sender = sender;

  // أوامر القروبات تعمل من الخاص أيضاً: تُنفَّذ على قروب تختاره، والرد يوصلك في الخاص.
  let execChatId = chatId;
  const replyChatId = chatId;
  if (handler.group === true && !isGroup) {
    let gidArg = args.find((a) => GROUP_JID_RE.test(String(a || "").trim()));
    if (gidArg) {
      args = args.filter((a) => a !== gidArg);
    } else if (args.length && command !== "سكيب") {
      // اختيار القروب برقمه في القائمة أو باسمه (مثل: .طلبات 2 / .طلبات اسم القروب).
      // أمر سكيب يستثنى: أرقامه اختيار من قائمة رابطي الأجهزة لا رقم قروب.
      const adminOnly = !isOwner && (command === "طلبات" || command === "رابط" || command === "سكيب");
      const resolved = await resolveGroupArg(sock, args[0], {
        adminOnly,
        ids: callerIdentityIds(sender, msg, chatId),
        includeParticipant: command === "طلبات",
      });
      if (resolved) {
        gidArg = resolved;
        args = args.slice(1);
      } else if (command === "طلبات" && /^\d+$/.test(toWesternDigits(String(args[0] || "").trim()))) {
        // رقم غير موجود في القائمة: نفحصه ونعيد القائمة برسالة خطأ واضحة بدل التنفيذ الأعمى.
        return await sendPrivateGroupPicker(sock, chatId, command, msg, prefix, sender, isOwner, {
          invalid: args[0],
        });
      }
    }
    const target = gidArg || privateGroupTargets.get(chatId) || "";
    // طلبات/رابط/سكيب من الخاص: القائمة تُعرض كل مرة عند الأمر المجرد حتى يختار المشرف القروب.
    const forcePicker = !gidArg && args.length === 0
      && (command === "طلبات" || command === "رابط" || command === "سكيب");
    if (forcePicker || !target) {
      return await sendPrivateGroupPicker(sock, chatId, command, msg, prefix, sender, isOwner);
    }
    privateGroupTargets.set(chatId, target);
    execChatId = target;
    msg = {
      ...msg,
      key: { ...msg.key, remoteJid: target, participant: msg.key.participant || sender.pn || undefined },
      args,
    };
  }
  if (handler.prv === true && isGroup) {
    return await safeSendMessage(sock, chatId, { text: "❗ هذا الأمر يعمل في الخاص فقط." }, { quoted: msg });
  }

  const executeWithPermissions = async () => {
    // صلاحيات الأوامر أُلغيت بالكامل: كل الأوامر متاحة للجميع.
    // التحكم الوحيد صار عبر «وضع النخبة» (.وضع on/off) من الأعلى.
    // أوامر إدارة النظام الحرجة فقط تبقى للنخبة، وبصمت تام دون أي رد.
    if (ADMIN_ONLY_COMMANDS.has(command) && !senderIsElite && !msg.key.fromMe && !isOwner) return;

    try {
      // Zero-cost prototype delegation; per-message isElite is race-free.
      const scopedSock = Object.create(sock);
      if (execChatId !== replyChatId) {
        // نُجري العمل على القروب المختار، لكن كل الردود تظهر في الخاص.
        const originalSend = sock.sendMessage.bind(sock);
        scopedSock.sendMessage = (jid, content, opts) =>
          originalSend(jid === execChatId ? replyChatId : jid, content, opts);
        // بطاقة الفحص تُرسل للقروب نفسه حتى تظهر المنشنات خضراء فعلياً،
        // ثم يصل للخاص سطر تأكيد قصير.
        scopedSock.privateOrigin = true;
        scopedSock.sendToTarget = (jid, content, opts) => originalSend(jid, content, opts);
      }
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
      // لا نكشف مسارات/تفاصيل داخلية للمستخدم؛ التفاصيل في اللوق أعلاه.
      await safeSendMessage(sock, chatId, {
        text: '❌ حدث خطأ غير متوقع أثناء تنفيذ الأمر.\nتم تسجيل التفاصيل في السجل.',
      }, { quoted: msg });
    }
  };

  await executeWithPermissions();
}

/**
 * طابور تنفيذ لكل مرسل على حدة: كل رسالة تُنفَّذ بعد التي قبلها من نفس المرسل
 * (ترتيب مضمون بلا إسقاط)، بينما أعضاء القروب الآخرون لا ينتظرون.
 * كان القفل السابق يُسقط أي رسالة تصل أثناء أمر طويل، ويحجب كل القروب برسالة عضو واحد.
 */
const chatQueues = new WeakMap(); // sock -> Map<`chatId::sender`, Promise>

function senderQueueKey(msg, chatId) {
  const key = msg?.key || {};
  const raw = key.participant || key.participantAlt || key.participantPn
    || key.remoteJidAlt || key.remoteJid || "unknown";
  // تجاهل رقم الجهاز حتى لا تُفصل رسائل نفس الشخص بين أجهزته.
  const [local, domain = ""] = String(raw).split("@");
  return `${chatId}::${local.split(":")[0]}@${domain}`;
}

async function handleSingleMessage(sock, msg) {
  const chatId = msg?.key?.remoteJid;
  if (!chatId) return processSingleMessage(sock, msg);

  let queues = chatQueues.get(sock);
  if (!queues) {
    queues = new Map();
    chatQueues.set(sock, queues);
  }

  const queueKey = senderQueueKey(msg, chatId);
  const previous = queues.get(queueKey) || Promise.resolve();
  const run = previous.catch(() => {}).then(() => processSingleMessage(sock, msg));
  queues.set(queueKey, run);
  run.finally(() => {
    if (queues.get(queueKey) === run) queues.delete(queueKey);
  }).catch(() => {});
  return run;
}
