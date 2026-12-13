/**
 * deviceMonitor.js
 * ---------------------------------------------------------------------------
 * Linked-devices monitor for WhatsApp (Baileys v7).
 *
 * Checks the bot's linked devices periodically without overlapping polls and
 * without hammering WhatsApp when rate-limited. Uses a recursive setTimeout so
 * adaptive backoff actually changes the real polling cadence.
 * ---------------------------------------------------------------------------
 */

import { jidDecode } from '@whiskeysockets/baileys';
import chalk from 'chalk';
import { isRateLimitError, pacedCall } from './waCache.js';

const DEFAULT_INTERVAL_MS = 60_000;
const FIRST_CHECK_DELAY_MS = 2_500;
const HISTORY_LIMIT = 50;
const MAX_BACKOFF_MS = 120_000;
const MIN_BACKOFF_MS = 20_000;

let active = false;
let intervalMs = DEFAULT_INTERVAL_MS;
let effectiveIntervalMs = DEFAULT_INTERVAL_MS;
let lastCheckedAt = null;

/** @type {Array<{ key: string, user: string, device: number, jid: string, role?: string }>} */
let currentDevices = [];

/** @type {Set<string>} */
let knownKeys = new Set();

let initialized = false;

/** @type {Array<{ type: 'added'|'removed', devices: any[], timestamp: number }>} */
let history = [];

let backoffMs = 0;
let consecutiveErrors = 0;
let myDeviceId = 0;
let inFlight = false;
let timer = null;
let lastBotJid = null;

/**
 * Normalize a Baileys device entry (FullJid object or JID string).
 */
export function normalizeDeviceEntry(entry, defaultUser) {
  let user;
  let device;
  let server = 's.whatsapp.net';

  if (typeof entry === 'string') {
    const [left, serverPart] = entry.split('@');
    const [rawUser, rawDevice] = left.split(':');
    user = rawUser;
    device = rawDevice;
    if (serverPart) server = serverPart;
  } else if (entry && typeof entry === 'object') {
    user = entry.user;
    device = entry.device;
    server = entry.server || server;

    if (!user && typeof entry.id === 'string') {
      const [left] = entry.id.split('@');
      const [rawUser, rawDevice] = left.split(':');
      user = rawUser;
      if (device === undefined || device === null) device = rawDevice;
    }
  }

  const cleanUser = String(user || defaultUser || '')
    .split('@')[0]
    .split(':')[0];

  const deviceNumber = Number(device || 0) || 0;

  return {
    key: `${cleanUser}:${deviceNumber}`,
    user: cleanUser,
    device: deviceNumber,
    jid: deviceNumber
      ? `${cleanUser}:${deviceNumber}@${server}`
      : `${cleanUser}@${server}`,
  };
}

function botBaseJid(sock) {
  const rawId = sock?.user?.id;
  if (!rawId) return null;
  return rawId.split(':')[0].split('@')[0] + '@s.whatsapp.net';
}

function roleForDevice(device) {
  if (device === 0) return 'الهاتف الرئيسي';
  if (device === myDeviceId) return 'جهاز البوت الحالي';
  return 'جهاز مرتبط';
}

function pushHistory(type, devices) {
  history.push({ type, devices, timestamp: Date.now() });
  if (history.length > HISTORY_LIMIT) {
    history.splice(0, history.length - HISTORY_LIMIT);
  }
}

function safeLog(logFn, message) {
  if (typeof logFn !== 'function') return;
  try {
    logFn(message);
  } catch {
    /* logging must never break the monitor */
  }
}

function printDeviceTable(devices) {
  const lines = [];
  lines.push(chalk.cyan.bold('╭─ Linked Devices ─────────────────────────────────────'));
  lines.push(
    chalk.cyan('│ #   Device   JID                            Role')
  );

  devices.forEach((device, index) => {
    const indexText = String(index + 1).padEnd(3);
    const deviceText = String(device.device).padEnd(8);
    const jidText = String(device.jid).padEnd(30);
    lines.push(
      chalk.white(`│ ${indexText} ${deviceText} ${jidText} `) +
        chalk.green(device.role || roleForDevice(device.device))
    );
  });

  if (devices.length === 0) {
    lines.push(chalk.gray('│ No linked devices reported by WhatsApp.'));
  }

  lines.push(chalk.cyan.bold('╰──────────────────────────────────────────────────────'));
  console.log(lines.join('\n'));
}

async function emitAdded(added, devices, callbacks) {
  const rows = added
    .map(
      (device) =>
        `• ID ${device.device} → ${device.jid} (${device.role || roleForDevice(device.device)})`
    )
    .join('\n');

  const divider = '═'.repeat(58);
  console.log('\n' + chalk.bgRed.white.bold(divider));
  console.log(chalk.bgRed.white.bold(' [DEVICE MONITOR] ⚠️  NEW LINKED DEVICE DETECTED '));
  console.log(chalk.red(rows));
  console.log(chalk.gray(` Time: ${new Date().toISOString()}`));
  console.log(chalk.bgRed.white.bold(divider) + '\n');

  pushHistory('added', added);
  safeLog(
    callbacks?.logFn,
    `[DEVICE MONITOR] 🚨 New device(s) linked: ${added
      .map((device) => device.jid)
      .join(', ')}`
  );

  if (typeof callbacks?.onNewDevices === 'function') {
    try {
      await callbacks.onNewDevices(added, devices);
    } catch (err) {
      console.log(
        chalk.yellow(
          `[DEVICE MONITOR] onNewDevices callback failed: ${err?.message || err}`
        )
      );
    }
  }
}

async function emitRemoved(removed, devices, callbacks) {
  const rows = removed.map((device) => `• ${device.jid}`).join('\n');
  console.log(
    chalk.yellow(`\n[DEVICE MONITOR] ℹ️ Device(s) removed/unlinked:\n${rows}\n`)
  );

  pushHistory('removed', removed);
  safeLog(
    callbacks?.logFn,
    `[DEVICE MONITOR] ℹ️ Device(s) removed: ${removed
      .map((device) => device.jid)
      .join(', ')}`
  );

  if (typeof callbacks?.onRemovedDevices === 'function') {
    try {
      await callbacks.onRemovedDevices(removed, devices);
    } catch (err) {
      console.log(
        chalk.yellow(
          `[DEVICE MONITOR] onRemovedDevices callback failed: ${err?.message || err}`
        )
      );
    }
  }
}

/**
 * Fetch, dedupe and sort the bot's linked devices.
 */
export async function fetchLinkedDevices(sock) {
  const baseJid = botBaseJid(sock);
  if (!baseJid) {
    throw new Error('Bot user is not available yet');
  }

  const defaultUser = baseJid.split('@')[0];
  const decoded = jidDecode(sock.user.id);
  myDeviceId = decoded?.device ?? 0;

  // سقف خاص بأجهزة البوت نفسه: لا يستهلك من ميزانية فحص الأعضاء.
  const rawDevices = await pacedCall(
    'usyncSelfDevices',
    () => sock.getUSyncDevices([baseJid], false, false),
    { minGapMs: 400, limit: 3, windowMs: 60_000 }
  );
  const list = Array.isArray(rawDevices) ? rawDevices : [];

  const unique = new Map();
  for (const raw of list) {
    const normalized = normalizeDeviceEntry(raw, defaultUser);
    if (!normalized.user) continue;
    if (!unique.has(normalized.key)) unique.set(normalized.key, normalized);
  }

  const devices = Array.from(unique.values()).sort(
    (a, b) => a.device - b.device
  );

  for (const device of devices) {
    device.role = roleForDevice(device.device);
  }

  return devices;
}

/**
 * Run a single check. Never throws; returns the outcome.
 */
export async function checkNow(sock, callbacks = {}) {
  if (inFlight) {
    return {
      devices: currentDevices.slice(),
      added: [],
      removed: [],
      error: null,
      skipped: true,
    };
  }

  inFlight = true;
  let added = [];
  let removed = [];
  let error = null;

  try {
    const devices = await fetchLinkedDevices(sock);
    lastCheckedAt = Date.now();

    const nextKeys = new Set(devices.map((device) => device.key));

    if (!initialized) {
      knownKeys = nextKeys;
      currentDevices = devices;
      initialized = true;
      printDeviceTable(devices);
      safeLog(
        callbacks?.logFn,
        `[DEVICE MONITOR] ✅ Initialized with ${devices.length} linked device(s).`
      );
    } else {
      added = devices.filter((device) => !knownKeys.has(device.key));
      removed = currentDevices.filter((device) => !nextKeys.has(device.key));

      currentDevices = devices;
      knownKeys = nextKeys;

      if (added.length > 0) {
        await emitAdded(added, devices, callbacks);
      }
      if (removed.length > 0) {
        await emitRemoved(removed, devices, callbacks);
      }
    }

    consecutiveErrors = 0;
    backoffMs = 0;
    effectiveIntervalMs = intervalMs;
  } catch (err) {
    error = err;
    consecutiveErrors += 1;

    if (isRateLimitError(err)) {
      backoffMs = Math.min(
        MAX_BACKOFF_MS,
        Math.max(MIN_BACKOFF_MS, (backoffMs || intervalMs) * 2)
      );
      effectiveIntervalMs = backoffMs;
      console.log(
        chalk.yellow(
          `[DEVICE MONITOR] ⚠️ Rate limited — backing off to ${Math.round(
            backoffMs / 1000
          )}s.`
        )
      );
    } else {
      console.log(
        chalk.yellow(
          `[DEVICE MONITOR] ⚠️ Check failed: ${err?.message || err}`
        )
      );
    }

    safeLog(
      callbacks?.logFn,
      `[DEVICE MONITOR] ⚠️ Error: ${err?.message || err}`
    );
  } finally {
    inFlight = false;
  }

  return {
    devices: currentDevices.slice(),
    added,
    removed,
    error,
  };
}

function scheduleNext(sock, callbacks, delayMs) {
  if (!active) return;
  if (timer) clearTimeout(timer);

  timer = setTimeout(async () => {
    timer = null;
    if (!active) return;

    try {
      await checkNow(sock, callbacks);
    } catch (err) {
      console.log(
        chalk.yellow(
          `[DEVICE MONITOR] Unexpected error: ${err?.message || err}`
        )
      );
    } finally {
      if (active) scheduleNext(sock, callbacks, effectiveIntervalMs);
    }
  }, Math.max(500, delayMs));

  if (typeof timer.unref === 'function') timer.unref();
}

/**
 * Start (or restart) the monitor. Returns stopDeviceMonitor for convenience.
 */
export function startDeviceMonitor(sock, options = {}) {
  stopDeviceMonitor();

  const desired = Number(options.intervalMs);
  intervalMs = Number.isFinite(desired) && desired > 0 ? desired : DEFAULT_INTERVAL_MS;
  effectiveIntervalMs = intervalMs;

  const currentBotJid = botBaseJid(sock);

  // Only reset state when the bot account changed. On reconnects we keep the
  // known device set, so existing devices do NOT trigger false alerts.
  if (currentBotJid !== lastBotJid) {
    initialized = false;
    knownKeys = new Set();
    currentDevices = [];
    history = [];
    backoffMs = 0;
    consecutiveErrors = 0;
    myDeviceId = 0;
    lastBotJid = currentBotJid;
  }

  const callbacks = {
    logFn: options.logFn,
    onNewDevices: options.onNewDevices,
    onRemovedDevices: options.onRemovedDevices,
    ...(options.callbacks || {}),
  };

  active = true;
  scheduleNext(sock, callbacks, FIRST_CHECK_DELAY_MS);

  return stopDeviceMonitor;
}

/**
 * Stop the monitor and clear any pending timer.
 */
export function stopDeviceMonitor() {
  active = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  return true;
}

/**
 * Safe snapshot of the monitor state.
 */
export function getDeviceMonitorState() {
  return {
    active,
    intervalMs,
    effectiveIntervalMs,
    lastCheckedAt,
    currentDevices: currentDevices.map((device) => ({ ...device })),
    history: history.map((event) => ({
      ...event,
      devices: event.devices.map((device) => ({ ...device })),
    })),
    backoffMs,
    consecutiveErrors,
    myDeviceId,
  };
}

/**
 * Run a check immediately (still protected by the overlap guard).
 */
export async function forceDeviceCheck(sock) {
  return checkNow(sock);
}

const deviceMonitor = {
  normalizeDeviceEntry,
  fetchLinkedDevices,
  checkNow,
  startDeviceMonitor,
  stopDeviceMonitor,
  getDeviceMonitorState,
  forceDeviceCheck,
};

export default deviceMonitor;
