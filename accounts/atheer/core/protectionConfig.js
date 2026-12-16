/**
 * protectionConfig.js
 * ---------------------------------------------------------------------------
 * Zero-latency, in-memory cached JSON config store for protection features
 * (anti-link, anti-contact, admin monitor, device monitor).
 *
 * The file is resolved relative to THIS module (import.meta.url), never
 * process.cwd(), so the bot keeps working after process.chdir(TARGET_FOLDER).
 *
 * Design:
 *  - First read loads JSON from disk and deep-merges it over DEFAULT_CONFIG.
 *  - Every read afterwards is a 0ms RAM lookup on the cached live object.
 *  - Writes are atomic (write .tmp then rename) with a direct-write fallback.
 * ---------------------------------------------------------------------------
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'protection.json');
const TMP_PATH = path.join(DATA_DIR, 'protection.json.tmp');

export const DEFAULT_CONFIG = {
  notifyGroup: '',
  // وجهة الإشعارات الموحّدة: تقبل قروب (@g.us) أو رقماً خاصاً (@s.whatsapp.net).
  // لها الأولوية على notifyGroup عند ضبطها.
  notifyTarget: '',
  // قروبات موقوفة كلياً من كل أقسام الحماية (بلاك ليست للقروب نفسه).
  disabledGroups: {},
  // قروبات أوقف المستخدم البوت فيها كلياً (لا أوامر ولا حماية ولا ردود).
  stoppedGroups: {},
  // قروبات متخطاة كلياً من فحص الأجهزة المرتبطة: { jid: { enabled, name } }
  scanSkip: {
    groups: {},
  },
  antiContact: {
    enabled: true,
    exemptAdmins: true,
    kickNonAdmins: true,
    groups: {},
  },
  antiLink: {
    enabled: true,
    exemptAdmins: true,
    kickNonAdmins: false,
    allowedDomains: [],
    groups: {},
  },
  adminMonitor: {
    enabled: true,
  },
  deviceMonitor: {
    enabled: true,
    intervalSec: 10,
    notifyInGroup: true,
  },
  joinGuard: {
    enabled: true,
    autoApproveClean: false,
    autoApproveNoDevice: false,
    rejectLinkedRequests: false,
    blacklist: [],
    blockedPrefixes: [],
    entryMessage: {
      enabled: false,
      text: 'أهلاً {user} في *{group}* ✨\nيرجى الالتزام بقوانين القروب (يُمنع إرسال الروابط أو جهات الاتصال).',
    },
    groups: {},
  },
  antiBotLink: {
    enabled: false,
    exemptAdmins: true,
    scanIntervalSec: 60,
    groups: {},
    // أشخاص مستثنون من الطرد عند ربط جهاز/بوت لاحقاً: { groupId: [pureId] }
    skip: {},
  },
  antiSpam: {
    enabled: false,
    maxMessages: 5,
    windowSec: 5,
    lockSec: 15,
    antiVirtex: true,
    exemptAdmins: true,
    groups: {},
  },
  raqib: {
    enabled: true,
    intervalSec: 30,
    watchHours: 12,
  },
  antiStatus: {
    enabled: false,
    exemptAdmins: true,
    groups: {},
  },
  system: {
    consoleLogs: true,
    commandLogs: true,
    commandCooldown: {
      enabled: true,
      seconds: 3,
    },
  },
};

/** @type {object|null} live in-RAM cache */
let cachedConfig = null;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cloneValue(value) {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

/**
 * Recursively merge `override` over `base` into a NEW object.
 * Arrays (e.g. allowedDomains) are replaced, plain objects are merged key-wise.
 */
function deepMerge(base, override) {
  if (!isPlainObject(base)) {
    return cloneValue(override === undefined ? base : override);
  }

  const out = cloneValue(base);

  if (!isPlainObject(override)) {
    return out;
  }

  for (const key of Object.keys(override)) {
    const nextValue = override[key];
    if (nextValue === undefined) continue;

    if (isPlainObject(nextValue) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], nextValue);
    } else {
      out[key] = cloneValue(nextValue);
    }
  }

  return out;
}

function persist(config) {
  const serialized = JSON.stringify(config, null, 2);

  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch {
    /* directory already exists or cannot be created */
  }

  try {
    fs.writeFileSync(TMP_PATH, serialized, 'utf8');
    fs.renameSync(TMP_PATH, CONFIG_PATH);
    return;
  } catch {
    /* fall through to a direct write */
  }

  try {
    fs.writeFileSync(CONFIG_PATH, serialized, 'utf8');
  } catch {
    /* best-effort persistence; RAM cache stays authoritative */
  }

  try {
    if (fs.existsSync(TMP_PATH)) fs.unlinkSync(TMP_PATH);
  } catch {
    /* ignore stale tmp cleanup failure */
  }
}

function ensureConfigFile() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch {
    /* ignore */
  }

  if (!fs.existsSync(CONFIG_PATH)) {
    persist(cloneValue(DEFAULT_CONFIG));
  }
}

function loadFromDisk() {
  ensureConfigFile();

  let parsed = {};
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    parsed = {};
  }

  return deepMerge(DEFAULT_CONFIG, isPlainObject(parsed) ? parsed : {});
}

/**
 * Returns the cached live config object. 0ms RAM read after the first load.
 */
export function getProtectionConfig() {
  if (!cachedConfig) cachedConfig = loadFromDisk();
  return cachedConfig;
}

/**
 * Reloads the config from disk into the RAM cache.
 */
export function reloadProtectionConfig() {
  cachedConfig = loadFromDisk();
  return cachedConfig;
}

/**
 * Applies a partial object OR a callback `(cfg) => ...` updater, deep-merges
 * over the current config, persists atomically and returns the updated config.
 */
export function updateProtectionConfig(updater) {
  const current = getProtectionConfig();

  let nextInput;
  if (typeof updater === 'function') {
    const draft = cloneValue(current);
    const result = updater(draft);
    nextInput =
      isPlainObject(result) ? result : draft;
  } else {
    nextInput = updater;
  }

  const merged = deepMerge(current, isPlainObject(nextInput) ? nextInput : {});
  cachedConfig = merged;
  persist(cachedConfig);
  return cachedConfig;
}

/* -------------------------------------------------------------------------- */
/*                              Notify group helpers                          */
/* -------------------------------------------------------------------------- */

export function getNotifyGroup() {
  const cfg = getProtectionConfig();
  return typeof cfg?.notifyGroup === 'string' ? cfg.notifyGroup.trim() : '';
}

export function setNotifyGroup(jid) {
  const raw =
    jid === null || jid === undefined ? '' : String(jid).trim();

  let value = '';
  if (raw) {
    if (raw.includes('@')) value = raw;
    else if (/^\d+$/.test(raw)) value = `${raw}@g.us`;
    else value = raw;
  }

  updateProtectionConfig((cfg) => {
    cfg.notifyGroup = value;
  });

  return value;
}

/** وجهة الإشعارات الموحّدة: قروب (@g.us) أو رقم خاص (أرقام → @s.whatsapp.net). */
export function getNotifyTarget() {
  const cfg = getProtectionConfig();
  return typeof cfg?.notifyTarget === 'string' ? cfg.notifyTarget.trim() : '';
}

export function setNotifyTarget(raw) {
  const s = raw === null || raw === undefined ? '' : String(raw).trim();
  let value = '';
  if (s) {
    if (s.includes('@')) value = s;
    else if (/^\d+$/.test(s)) value = `${s}@s.whatsapp.net`;
  }
  updateProtectionConfig((cfg) => {
    cfg.notifyTarget = value;
  });
  return value;
}

/* -------------------------------------------------------------------------- */
/*                    Group-level master switch (blacklist)                   */
/* -------------------------------------------------------------------------- */

/** هل هذا القروب موقوف كلياً من كل أقسام الحماية؟ */
export function isGroupProtectionSuspended(chatId) {
  const cfg = getProtectionConfig();
  const map = cfg?.disabledGroups;
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  if (!key || !isPlainObject(map)) return false;
  return Boolean(map[key]);
}

/** إيقاف/تشغيل كل الحماية لهذا القروب وحده (كأنه بلاك ليست للقروب). */
export function setGroupProtectionSuspended(chatId, suspended) {
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  if (!key) return Boolean(suspended);
  const value = Boolean(suspended);
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.disabledGroups)) cfg.disabledGroups = {};
    // false بدل الحذف: updateProtectionConfig يدمج عميقاً فلا يحذف المفاتيح.
    cfg.disabledGroups[key] = value;
  });
  return value;
}

/** هل أوقف المستخدم البوت كلياً في هذا القروب؟ */
export function isGroupBotStopped(chatId) {
  const cfg = getProtectionConfig();
  const map = cfg?.stoppedGroups;
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  if (!key || !isPlainObject(map)) return false;
  return Boolean(map[key]);
}

/** إيقاف/تشغيل البوت كلياً في قروب واحد (لا يمسّ بقية القروبات ولا الحماية). */
export function setGroupBotStopped(chatId, stopped) {
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  if (!key) return Boolean(stopped);
  const value = Boolean(stopped);
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.stoppedGroups)) cfg.stoppedGroups = {};
    // false بدل الحذف: الدمج العميق لا يحذف المفاتيح.
    cfg.stoppedGroups[key] = value;
  });
  return value;
}

/** قائمة القروبات الموقوفة حالياً (بدون القيم false). */
export function getStoppedGroups() {
  const cfg = getProtectionConfig();
  const map = cfg?.stoppedGroups;
  if (!isPlainObject(map)) return [];
  return Object.keys(map).filter((jid) => Boolean(map[jid]));
}

/* -------------------------------------------------------------------------- */
/*                    تخطي القروبات من فحص الأجهزة                            */
/* -------------------------------------------------------------------------- */

/**
 * هل هذا القروب متخطى كلياً من فحص الأجهزة؟
 * القروب المتخطى لا يُفحص دورياً ولا عند الدخول ولا بالأمر اليدوي.
 */
export function isGroupScanSkipped(chatId) {
  const cfg = getProtectionConfig();
  const map = cfg?.scanSkip?.groups;
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  if (!key || !isPlainObject(map)) return false;
  const entry = map[key];
  if (isPlainObject(entry)) return Boolean(entry.enabled);
  return Boolean(entry);
}

/** تخطي/إلغاء تخطي قروب واحد مع حفظ اسمه للعرض. */
export function setGroupScanSkipped(chatId, skipped, name = '') {
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  if (!key) return Boolean(skipped);
  const value = Boolean(skipped);
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.scanSkip)) cfg.scanSkip = { groups: {} };
    if (!isPlainObject(cfg.scanSkip.groups)) cfg.scanSkip.groups = {};
    const previous = isPlainObject(cfg.scanSkip.groups[key]) ? cfg.scanSkip.groups[key] : {};
    cfg.scanSkip.groups[key] = {
      enabled: value,
      // false بدل الحذف: الدمج العميق لا يحذف المفاتيح.
      name: String(name || previous.name || ''),
    };
  });
  return value;
}

/** كل القروبات المتخطاة حالياً مع أسمائها. */
export function getSkippedScanGroups() {
  const map = getProtectionConfig()?.scanSkip?.groups;
  if (!isPlainObject(map)) return [];
  return Object.entries(map)
    .filter(([, entry]) => (isPlainObject(entry) ? Boolean(entry.enabled) : Boolean(entry)))
    .map(([jid, entry]) => ({
      jid,
      name: String((isPlainObject(entry) && entry.name) || ''),
    }));
}

/* -------------------------------------------------------------------------- */
/*                             Anti-link helpers                              */
/* -------------------------------------------------------------------------- */

function hasOwn(obj, key) {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

export function isAntiLinkEnabledForGroup(chatId) {
  if (isGroupProtectionSuspended(chatId)) return false;
  const cfg = getProtectionConfig();
  const groups = cfg?.antiLink?.groups;

  if (isPlainObject(groups) && hasOwn(groups, chatId)) {
    return Boolean(groups[chatId]);
  }

  return Boolean(cfg?.antiLink?.enabled);
}

export function setGroupAntiLink(chatId, enabled) {
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  const value = Boolean(enabled);
  if (!key) return value;

  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.antiLink)) {
      cfg.antiLink = cloneValue(DEFAULT_CONFIG.antiLink);
    }
    if (!isPlainObject(cfg.antiLink.groups)) cfg.antiLink.groups = {};
    cfg.antiLink.groups[key] = value;
  });

  return value;
}

/* -------------------------------------------------------------------------- */
/*                            Anti-contact helpers                            */
/* -------------------------------------------------------------------------- */

export function isAntiContactEnabledForGroup(chatId) {
  if (isGroupProtectionSuspended(chatId)) return false;
  const cfg = getProtectionConfig();
  const groups = cfg?.antiContact?.groups;

  if (isPlainObject(groups) && hasOwn(groups, chatId)) {
    return Boolean(groups[chatId]);
  }

  return Boolean(cfg?.antiContact?.enabled);
}

export function setGroupAntiContact(chatId, enabled) {
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  const value = Boolean(enabled);
  if (!key) return value;

  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.antiContact)) {
      cfg.antiContact = cloneValue(DEFAULT_CONFIG.antiContact);
    }
    if (!isPlainObject(cfg.antiContact.groups)) cfg.antiContact.groups = {};
    cfg.antiContact.groups[key] = value;
  });

  return value;
}

/* -------------------------------------------------------------------------- */
/*                     Join-Guard / Blacklist / Entry helpers                 */
/* -------------------------------------------------------------------------- */

function normalizeDigits(value) {
  if (value === null || value === undefined) return '';
  return String(value).split('@')[0].split(':')[0].replace(/\D/g, '');
}

export function isBlacklisted(candidates) {
  const cfg = getProtectionConfig();
  const list = Array.isArray(cfg?.joinGuard?.blacklist) ? cfg.joinGuard.blacklist : [];
  if (!list.length) return false;
  const set = new Set(list.map(normalizeDigits).filter(Boolean));
  const arr = Array.isArray(candidates) ? candidates : [candidates];
  for (const c of arr) {
    const pure = normalizeDigits(c);
    if (pure && set.has(pure)) return true;
  }
  return false;
}

export function addToBlacklist(id) {
  const pure = normalizeDigits(id);
  if (!pure) return false;
  let added = false;
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.joinGuard)) cfg.joinGuard = cloneValue(DEFAULT_CONFIG.joinGuard);
    if (!Array.isArray(cfg.joinGuard.blacklist)) cfg.joinGuard.blacklist = [];
    if (!cfg.joinGuard.blacklist.includes(pure)) {
      cfg.joinGuard.blacklist.push(pure);
      added = true;
    }
  });
  return added;
}

export function removeFromBlacklist(id) {
  const pure = normalizeDigits(id);
  if (!pure) return false;
  let removed = false;
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.joinGuard) || !Array.isArray(cfg.joinGuard.blacklist)) return;
    const before = cfg.joinGuard.blacklist.length;
    cfg.joinGuard.blacklist = cfg.joinGuard.blacklist.filter((x) => normalizeDigits(x) !== pure);
    removed = cfg.joinGuard.blacklist.length < before;
  });
  return removed;
}

export function matchesBlockedPrefix(candidates) {
  const cfg = getProtectionConfig();
  const prefixes = Array.isArray(cfg?.joinGuard?.blockedPrefixes) ? cfg.joinGuard.blockedPrefixes : [];
  if (!prefixes.length) return null;
  const arr = Array.isArray(candidates) ? candidates : [candidates];
  for (const c of arr) {
    const pure = normalizeDigits(c);
    if (!pure) continue;
    for (const rawPref of prefixes) {
      const pref = String(rawPref || '').replace(/\D/g, '');
      if (pref && pure.startsWith(pref)) return pref;
    }
  }
  return null;
}

export function addBlockedPrefix(prefix) {
  const pref = String(prefix || '').replace(/\D/g, '');
  if (!pref) return false;
  let added = false;
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.joinGuard)) cfg.joinGuard = cloneValue(DEFAULT_CONFIG.joinGuard);
    if (!Array.isArray(cfg.joinGuard.blockedPrefixes)) cfg.joinGuard.blockedPrefixes = [];
    if (!cfg.joinGuard.blockedPrefixes.includes(pref)) {
      cfg.joinGuard.blockedPrefixes.push(pref);
      added = true;
    }
  });
  return added;
}

export function removeBlockedPrefix(prefix) {
  const pref = String(prefix || '').replace(/\D/g, '');
  if (!pref) return false;
  let removed = false;
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.joinGuard) || !Array.isArray(cfg.joinGuard.blockedPrefixes)) return;
    const before = cfg.joinGuard.blockedPrefixes.length;
    cfg.joinGuard.blockedPrefixes = cfg.joinGuard.blockedPrefixes.filter((p) => String(p).replace(/\D/g, '') !== pref);
    removed = cfg.joinGuard.blockedPrefixes.length < before;
  });
  return removed;
}

export function getJoinGuardForGroup(chatId) {
  const cfg = getProtectionConfig();
  const jg = isPlainObject(cfg?.joinGuard) ? cfg.joinGuard : DEFAULT_CONFIG.joinGuard;
  const grp = isPlainObject(jg.groups) && hasOwn(jg.groups, chatId) && isPlainObject(jg.groups[chatId])
    ? jg.groups[chatId]
    : {};
  return {
    enabled: isGroupProtectionSuspended(chatId)
      ? false
      : (hasOwn(grp, 'enabled') ? Boolean(grp.enabled) : Boolean(jg.enabled)),
    autoApproveClean: hasOwn(grp, 'autoApproveClean') ? Boolean(grp.autoApproveClean) : Boolean(jg.autoApproveClean),
    autoApproveNoDevice: hasOwn(grp, 'autoApproveNoDevice') ? Boolean(grp.autoApproveNoDevice) : Boolean(jg.autoApproveNoDevice),
    rejectLinkedRequests: hasOwn(grp, 'rejectLinkedRequests') ? Boolean(grp.rejectLinkedRequests) : Boolean(jg.rejectLinkedRequests),
    entryMessageEnabled: hasOwn(grp, 'entryMessageEnabled')
      ? Boolean(grp.entryMessageEnabled)
      : Boolean(jg.entryMessage?.enabled),
    entryText: (typeof grp.entryText === 'string' && grp.entryText.trim())
      ? grp.entryText
      : (jg.entryMessage?.text || DEFAULT_CONFIG.joinGuard.entryMessage.text),
  };
}

export function isAntiBotLinkEnabledForGroup(chatId) {
  if (isGroupProtectionSuspended(chatId)) return false;
  const cfg = getProtectionConfig();
  const ab = cfg?.antiBotLink;
  if (isPlainObject(ab?.groups) && hasOwn(ab.groups, chatId)) {
    const group = ab.groups[chatId];
    return Boolean(isPlainObject(group) && hasOwn(group, 'enabled') ? group.enabled : group);
  }
  return Boolean(ab?.enabled);
}

export function setGroupAntiBotLink(chatId, enabled) {
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  const value = Boolean(enabled);
  if (!key) return value;
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.antiBotLink)) cfg.antiBotLink = cloneValue(DEFAULT_CONFIG.antiBotLink);
    if (!isPlainObject(cfg.antiBotLink.groups)) cfg.antiBotLink.groups = {};
    const existing = isPlainObject(cfg.antiBotLink.groups[key]) ? cfg.antiBotLink.groups[key] : {};
    cfg.antiBotLink.groups[key] = { ...existing, enabled: value };
  });
  return value;
}

export function isAntiSpamEnabledForGroup(chatId) {
  if (isGroupProtectionSuspended(chatId)) return false;
  const cfg = getProtectionConfig();
  const sp = cfg?.antiSpam;
  if (isPlainObject(sp?.groups) && hasOwn(sp.groups, chatId)) {
    return Boolean(sp.groups[chatId]);
  }
  return Boolean(sp?.enabled);
}

export function setGroupAntiSpam(chatId, enabled) {
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  const value = Boolean(enabled);
  if (!key) return value;
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.antiSpam)) cfg.antiSpam = cloneValue(DEFAULT_CONFIG.antiSpam);
    if (!isPlainObject(cfg.antiSpam.groups)) cfg.antiSpam.groups = {};
    cfg.antiSpam.groups[key] = value;
  });
  return value;
}

export function isAntiStatusEnabledForGroup(chatId) {
  if (isGroupProtectionSuspended(chatId)) return false;
  const cfg = getProtectionConfig();
  const st = cfg?.antiStatus;
  if (isPlainObject(st?.groups) && hasOwn(st.groups, chatId)) {
    return Boolean(st.groups[chatId]);
  }
  return Boolean(st?.enabled);
}

export function setGroupAntiStatus(chatId, enabled) {
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  const value = Boolean(enabled);
  if (!key) return value;
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.antiStatus)) cfg.antiStatus = cloneValue(DEFAULT_CONFIG.antiStatus);
    if (!isPlainObject(cfg.antiStatus.groups)) cfg.antiStatus.groups = {};
    cfg.antiStatus.groups[key] = value;
  });
  return value;
}

export function getCommandCooldown() {
  const cfg = getProtectionConfig();
  const cd = cfg?.system?.commandCooldown || DEFAULT_CONFIG.system.commandCooldown;
  const sec = Number(cd.seconds);
  return {
    enabled: cd.enabled !== false,
    seconds: Number.isFinite(sec) && sec > 0 ? sec : 3,
  };
}

export function setCommandCooldown(patch) {
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.system)) cfg.system = cloneValue(DEFAULT_CONFIG.system);
    if (!isPlainObject(cfg.system.commandCooldown)) {
      cfg.system.commandCooldown = cloneValue(DEFAULT_CONFIG.system.commandCooldown);
    }
    if (patch.enabled !== undefined) cfg.system.commandCooldown.enabled = Boolean(patch.enabled);
    if (patch.seconds !== undefined) {
      const s = Number(patch.seconds);
      if (Number.isFinite(s) && s >= 1 && s <= 60) cfg.system.commandCooldown.seconds = Math.round(s);
    }
  });
  return getCommandCooldown();
}

export function setGroupJoinGuard(chatId, patch) {
  const key = chatId === null || chatId === undefined ? '' : String(chatId).trim();
  if (!key || !isPlainObject(patch)) return;
  updateProtectionConfig((cfg) => {
    if (!isPlainObject(cfg.joinGuard)) cfg.joinGuard = cloneValue(DEFAULT_CONFIG.joinGuard);
    if (!isPlainObject(cfg.joinGuard.groups)) cfg.joinGuard.groups = {};
    const current = isPlainObject(cfg.joinGuard.groups[key]) ? cfg.joinGuard.groups[key] : {};
    cfg.joinGuard.groups[key] = { ...current, ...patch };
  });
}

const protectionConfig = {
  DEFAULT_CONFIG,
  getProtectionConfig,
  reloadProtectionConfig,
  updateProtectionConfig,
  getNotifyGroup,
  setNotifyGroup,
  getNotifyTarget,
  setNotifyTarget,
  isGroupProtectionSuspended,
  setGroupProtectionSuspended,
  isAntiLinkEnabledForGroup,
  setGroupAntiLink,
  isAntiContactEnabledForGroup,
  setGroupAntiContact,
  isBlacklisted,
  addToBlacklist,
  removeFromBlacklist,
  matchesBlockedPrefix,
  addBlockedPrefix,
  removeBlockedPrefix,
  getJoinGuardForGroup,
  setGroupJoinGuard,
  isAntiBotLinkEnabledForGroup,
  setGroupAntiBotLink,
  isAntiSpamEnabledForGroup,
  setGroupAntiSpam,
  isAntiStatusEnabledForGroup,
  setGroupAntiStatus,
  getCommandCooldown,
  setCommandCooldown,
};

export default protectionConfig;
