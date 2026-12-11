/**
 * waCache.js
 * ---------------------------------------------------------------------------
 * Zero-dependency (pure Map/Set) rate-limit shield + metadata cache for
 * Baileys background group operations.
 *
 * Goals:
 *  - Never hammer WhatsApp with burst groupMetadata / groupInviteCode calls.
 *  - Deduplicate concurrent fetches (single-flight).
 *  - Keep cached group metadata fresh using local events, with ZERO network.
 *  - Degrade gracefully when WhatsApp answers 429 (rate-overlimit).
 * ---------------------------------------------------------------------------
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rememberFromParticipants } from '../core/lid-map.js';

const GROUP_META_TTL_MS = 5 * 60 * 1000; // 5 minutes
// أثناء الاختبارات لا نقرأ/نكتب كاش القروبات على القرص حتى لا تتلوث القوائم.
const IN_TESTS = Boolean(process.env.NODE_TEST_CONTEXT)
  || process.argv.includes('--test')
  || process.execArgv.includes('--test');

/**
 * Strip a WhatsApp JID down to its bare numeric/identity part.
 * "12345:3@s.whatsapp.net" -> "12345", "12345@lid" -> "12345".
 */
export function normalizePureId(jid) {
  if (jid === null || jid === undefined) return '';
  const str = String(jid).trim();
  if (!str) return '';
  return str.split('@')[0].split(':')[0];
}

/**
 * Build an O(1) lookup Set of every admin participant's pure IDs.
 * Includes all identity fields (id / lid / jid / phoneNumber) so LID and
 * phone-number JIDs both match.
 */
function buildAdminSet(meta) {
  const adminSet = new Set();
  const participants = Array.isArray(meta?.participants) ? meta.participants : [];

  for (const participant of participants) {
    if (!participant) continue;

    const isAdmin =
      participant.admin === 'admin' ||
      participant.admin === 'superadmin' ||
      Boolean(participant.admin);

    if (!isAdmin) continue;

    for (const field of [
      participant.id,
      participant.lid,
      participant.jid,
      participant.phoneNumber,
    ]) {
      const pureId = normalizePureId(field);
      if (pureId) adminSet.add(pureId);
    }
  }

  return adminSet;
}

const GROUP_META_MAX_ENTRIES = 500;
const INVITE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const INVITE_NEGATIVE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_BACKOFF_MS = 120 * 1000;

/** @type {Map<string, { value: any, storedAt: number, expiresAt: number, adminSet: Set<string> }>} */
export const groupMetaStore = new Map();

/** @type {Map<string, { code: string|null, expiresAt: number, negative: boolean }>} */
export const inviteCodeStore = new Map();

/** @type {Map<string, Promise<any>>} */
const inFlightMeta = new Map();

/** @type {Map<string, Promise<any>>} */
const inFlightInvite = new Map();

/**
 * Per-bucket pacing state.
 * @type {Map<string, { tail: Promise<void>, lastStart: number, cooldownUntil: number }>}
 */
const bucketState = new Map();

let rateLimitHits = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

/**
 * سقف صارم لعدد الطلبات في نافذة زمنية لكل نوع طلب.
 * السبب: أي قروب كبير (1500 عضو) يعني ~38 طلب USync في التمريرة الواحدة،
 * فمهما تعددت الميزات (فحص يدوي + مسح دوري + حماية الانضمام) لا يمكن أن
 * تتجاوز السرعة الآمنة لحساب واتساب واحد. السقف هنا هو الحارس الأخير.
 */
const BUCKET_BUDGETS = {
  usyncDeviceCheck: { limit: 26, windowMs: 60_000 },
  fetchGroups: { limit: 15, windowMs: 60_000 },
};
const budgetWindows = new Map(); // bucket -> number[] (طوابع زمنية للإرسال)

/** ينتظر حتى يتوفر مكان في نافذة الطلبات ثم يحجز مكانه. */
async function reserveBudget(bucket, limit, windowMs) {
  if (!Number.isFinite(limit) || limit <= 0) return;
  const key = String(bucket || 'default');
  for (;;) {
    const now = Date.now();
    const stamps = budgetWindows.get(key) || [];
    while (stamps.length && now - stamps[0] >= windowMs) stamps.shift();
    if (stamps.length < limit) {
      stamps.push(now);
      budgetWindows.set(key, stamps);
      return;
    }
    budgetWindows.set(key, stamps);
    await sleep(windowMs - (now - stamps[0]) + 20);
  }
}

/** كم طلباً أُرسل في النافذة الحالية (للتشخيص والاختبارات). */
export function bucketUsage(bucket) {
  const budget = BUCKET_BUDGETS[String(bucket || 'default')];
  const stamps = budgetWindows.get(String(bucket || 'default')) || [];
  if (!budget) return stamps.length;
  const now = Date.now();
  return stamps.filter((ts) => now - ts < budget.windowMs).length;
}

/**
 * Detect WhatsApp / Baileys rate-limit errors.
 */
export function isRateLimitError(err) {
  if (!err) return false;
  const message = String(err?.message || err || '');
  return (
    err?.data === 429 ||
    err?.output?.statusCode === 429 ||
    err?.statusCode === 429 ||
    /rate[- ]?overlimit|429/i.test(message)
  );
}

function getBucket(bucket) {
  const key = String(bucket || 'default');
  let state = bucketState.get(key);
  if (!state) {
    state = { tail: Promise.resolve(), lastStart: 0, cooldownUntil: 0 };
    bucketState.set(key, state);
  }
  return state;
}

async function executePaced(bucket, state, fn, maxRetries, baseDelayMs, minGapMs, budget) {
  // أثناء الاختبارات نعطّل السقف الافتراضي فقط (كائنات سوكت وهمية كثيرة في
  // عملية واحدة)؛ أي سقف يُمرَّر صريحاً يبقى مطبَّقاً وقابلاً للاختبار.
  const limits = budget || (IN_TESTS ? null : BUCKET_BUDGETS[String(bucket || 'default')]);
  const limit = limits?.limit;
  const windowMs = limits?.windowMs;

  let attempt = 0;

  while (true) {
    const now = Date.now();

    if (state.cooldownUntil > now) {
      await sleep(state.cooldownUntil - now);
    }

    const gap = state.lastStart + minGapMs - Date.now();
    if (gap > 0) {
      await sleep(gap);
    }

    // الحجز قبل الإرسال: إن امتلأت النافذة ينتظر الطلب دوره بدل أن يُرسل
    // هو والبقية معاً ثم نصطدم بـ rate-overlimit من واتساب.
    await reserveBudget(bucket, limit, windowMs);

    state.lastStart = Date.now();

    try {
      return await fn();
    } catch (err) {
      if (!isRateLimitError(err) || attempt >= maxRetries) {
        throw err;
      }

      rateLimitHits += 1;
      attempt += 1;

      const backoff =
        Math.min(MAX_BACKOFF_MS, baseDelayMs * Math.pow(2, attempt - 1)) +
        Math.floor(Math.random() * 300);

      // Make every subsequent call on this bucket wait as well, instead of
      // hammering WhatsApp while we are already being throttled.
      state.cooldownUntil = Math.max(state.cooldownUntil, Date.now() + backoff);
      await sleep(backoff);
    }
  }
}

/**
 * Serialize calls per bucket, enforce a minimum gap between bursts, cap the
 * requests per time window and retry rate-limit errors with exponential
 * backoff + jitter.
 *
 * @param {string} bucket
 * @param {() => Promise<any>} fn
 * @param {{ maxRetries?: number, baseDelayMs?: number, minGapMs?: number, limit?: number, windowMs?: number }} [options]
 */
export function pacedCall(bucket, fn, options = {}) {
  const maxRetries = Number.isFinite(options.maxRetries) ? options.maxRetries : 2;
  const baseDelayMs = Number.isFinite(options.baseDelayMs) ? options.baseDelayMs : 1500;
  const minGapMs = Number.isFinite(options.minGapMs) ? options.minGapMs : 150;
  const budget = Number.isFinite(options.limit)
    ? { limit: options.limit, windowMs: Number.isFinite(options.windowMs) ? options.windowMs : 60_000 }
    : null;

  const state = getBucket(bucket);
  const previous = state.tail;

  let release;
  state.tail = new Promise((resolve) => {
    release = resolve;
  });

  return (async () => {
    try {
      await previous.catch(() => {});
      return await executePaced(bucket, state, fn, maxRetries, baseDelayMs, minGapMs, budget);
    } finally {
      release();
    }
  })();
}

/* -------------------------------------------------------------------------- */
/*                         Participating groups list                          */
/* -------------------------------------------------------------------------- */

const GROUP_LIST_TTL_MS = 3 * 60 * 1000;
const GROUPS_CACHE_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)), '..', 'core', 'data', 'groups-cache.json'
);
const GROUP_LIST_MAX = 1000;

/** @type {WeakMap<object, { at: number, entries: Array<{jid: string, name: string}> }>} */
const groupListCache = new WeakMap();
/** @type {WeakMap<object, Promise<Array<{jid: string, name: string}>>>} */
const groupListInFlight = new WeakMap();

let persistedGroups = null;

/** آخر قائمة قروبات ناجحة من القرص: تنجّي القوائم بعد إعادة التشغيل عند ضغط واتساب. */
function loadPersistedGroups() {
  if (persistedGroups) return persistedGroups;
  persistedGroups = [];
  if (IN_TESTS) return persistedGroups;
  try {
    const raw = JSON.parse(fs.readFileSync(GROUPS_CACHE_PATH, 'utf8'));
    if (Array.isArray(raw)) {
      persistedGroups = raw
        .filter((entry) => entry && String(entry.jid || '').endsWith('@g.us'))
        .map((entry) => ({ jid: String(entry.jid), name: String(entry.name || entry.jid) }));
    }
  } catch {
    /* أول تشغيل أو ملف تالف: نبدأ بقائمة فارغة */
  }
  return persistedGroups;
}

function persistGroups(entries) {
  persistedGroups = entries.slice(0, GROUP_LIST_MAX).map(({ jid, name }) => ({ jid, name }));
  if (IN_TESTS) return;
  try {
    fs.mkdirSync(path.dirname(GROUPS_CACHE_PATH), { recursive: true });
    const tmp = `${GROUPS_CACHE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(persistedGroups), 'utf8');
    fs.renameSync(tmp, GROUPS_CACHE_PATH);
  } catch {
    /* الكاش تحسيني: فشل الكتابة لا يعطّل أي أمر */
  }
}

function entriesFromGroups(groups) {
  if (!groups || typeof groups !== 'object') return [];
  return Object.entries(groups)
    .filter(([jid]) => String(jid).endsWith('@g.us'))
    .map(([jid, meta]) => ({ jid, name: String(meta?.subject || jid), meta }));
}

/** قروبات معروفة من كاش الميتاداتا (بلا أي طلب شبكة) عند تعذّر جلب القائمة. */
function entriesFromMetaCache() {
  const seen = new Set();
  const entries = [];
  for (const [jid, entry] of groupMetaStore.entries()) {
    if (!String(jid).endsWith('@g.us') || seen.has(jid)) continue;
    seen.add(jid);
    entries.push({ jid, name: String(entry?.value?.subject || jid), meta: entry?.value });
  }
  return entries;
}

/**
 * قائمة قروبات البوت مع كاش قصير ومنع تداخل الطلبات.
 * عند فشل واتساب (rate-overlimit/انقطاع) نُرجع آخر قائمة ناجحة أو الكاش
 * المحلي بدل أن تظهر «لا توجد قروبات». بلا أي طلب شبكة إضافي.
 */
export async function getParticipatingGroups(sock, { ttlMs = GROUP_LIST_TTL_MS, force = false } = {}) {
  if (!sock) return [];
  const cached = groupListCache.get(sock);
  if (!force && cached && Date.now() - cached.at < ttlMs) return cached.entries;

  if (typeof sock.groupFetchAllParticipating !== 'function') {
    if (cached?.entries?.length) return cached.entries;
    const saved = loadPersistedGroups();
    return saved.length ? saved : entriesFromMetaCache();
  }

  const pending = groupListInFlight.get(sock);
  if (pending) return pending;

  const task = (async () => {
    let entries = [];
    try {
      const groups = await pacedCall(
        'fetchGroups',
        () => sock.groupFetchAllParticipating(),
        { minGapMs: 200, maxRetries: 2 }
      );
      entries = entriesFromGroups(groups);
    } catch {
      // نكمل إلى البدائل أدناه بدل إظهار خطأ للمستخدم.
    }
    if (entries.length) {
      groupListCache.set(sock, { at: Date.now(), entries });
      persistGroups(entries);
      return entries;
    }
    if (cached?.entries?.length) return cached.entries;
    const saved = loadPersistedGroups();
    if (saved.length) return saved;
    return entriesFromMetaCache();
  })();

  groupListInFlight.set(sock, task);
  try {
    return await task;
  } finally {
    if (groupListInFlight.get(sock) === task) groupListInFlight.delete(sock);
  }
}

/* -------------------------------------------------------------------------- */
/*                            Group metadata cache                            */
/* -------------------------------------------------------------------------- */

function getFreshGroupMeta(jid) {
  const entry = groupMetaStore.get(jid);
  if (!entry) return null;
  if (!Number.isFinite(entry.expiresAt) || entry.expiresAt <= Date.now()) {
    return null;
  }
  return entry;
}

function getAnyGroupMeta(jid) {
  return groupMetaStore.get(jid) || null;
}

function setGroupMeta(jid, value) {
  // كل بيانات قروب تُحصد فوراً لتغذية سجل lid↔pn الذي يعتمد عليه كل منشن.
  try { rememberFromParticipants(value?.participants); } catch { /* never break cache */ }
  // Re-insert so the entry becomes the newest for simple oldest-eviction.
  if (groupMetaStore.has(jid)) groupMetaStore.delete(jid);
  const now = Date.now();
  groupMetaStore.set(jid, {
    value,
    storedAt: now,
    expiresAt: now + GROUP_META_TTL_MS,
    adminSet: buildAdminSet(value),
  });

  while (groupMetaStore.size > GROUP_META_MAX_ENTRIES) {
    const oldestKey = groupMetaStore.keys().next().value;
    if (oldestKey === undefined) break;
    groupMetaStore.delete(oldestKey);
  }
}

let boundRawGroupMetadata = null;

/**
 * Provider for `makeWASocket({ cachedGroupMetadata })`.
 * Returns fresh cached metadata immediately, or populates cache once via
 * single-flight paced fetch so Baileys never spams groupMetadata on every send.
 */
export async function cachedGroupMetadataProvider(jid) {
  const fresh = getFreshGroupMeta(jid);
  if (fresh) return fresh.value;
  if (!boundRawGroupMetadata) return undefined;
  try {
    return await getCachedGroupMetadata({ groupMetadata: boundRawGroupMetadata }, jid);
  } catch {
    const stale = getAnyGroupMeta(jid);
    return stale ? stale.value : undefined;
  }
}

/**
 * Get group metadata with cache + single-flight dedupe + rate-limit shield.
 * Falls back to stale cache when WhatsApp rate-limits us.
 */
export async function getCachedGroupMetadata(sock, jid, options = {}) {
  const forceRefresh = Boolean(options && options.forceRefresh);

  if (!forceRefresh) {
    const fresh = getFreshGroupMeta(jid);
    if (fresh) return fresh.value;
  }

  const existing = inFlightMeta.get(jid);
  if (existing) return existing;

  const rawFetcher =
    sock && typeof sock._rawGroupMetadata === 'function'
      ? sock._rawGroupMetadata
      : (sock && typeof sock.groupMetadata === 'function'
          ? sock.groupMetadata.bind(sock)
          : boundRawGroupMetadata);

  if (typeof rawFetcher !== 'function') {
    throw new Error('groupMetadata fetcher unavailable');
  }

  const promise = (async () => {
    try {
      const value = await pacedCall(
        'groupMetadata',
        () => rawFetcher(jid),
        { minGapMs: 250 }
      );
      if (value) setGroupMeta(jid, value);
      return value;
    } catch (err) {
      const stale = getAnyGroupMeta(jid);
      if (isRateLimitError(err) && stale) return stale.value;
      throw err;
    }
  })();

  inFlightMeta.set(jid, promise);
  try {
    return await promise;
  } finally {
    if (inFlightMeta.get(jid) === promise) inFlightMeta.delete(jid);
  }
}

const META_PATCH_FIELDS = [
  'subject',
  'subjectOwner',
  'subjectTime',
  'desc',
  'descId',
  'descOwner',
  'descTime',
  'announce',
  'restrict',
  'owner',
  'creation',
  'linkedParent',
  'memberAddMode',
  'joinApprovalMode',
  'isCommunity',
  'isCommunityAnnounce',
];

/**
 * Patch cached metadata from a `groups.update` event.
 * Accepts a single update object or an array of updates.
 */
export function patchGroupMetadataFromUpdate(update) {
  const updates = Array.isArray(update) ? update : [update];
  let patched = 0;

  for (const item of updates) {
    if (!item || typeof item !== 'object') continue;
    const jid = item.id || item.jid || item.groupJid;
    if (!jid) continue;

    const entry = groupMetaStore.get(jid);
    if (!entry || !entry.value || typeof entry.value !== 'object') continue;

    const next = { ...entry.value };
    let changed = false;
    for (const field of META_PATCH_FIELDS) {
      if (item[field] !== undefined) {
        next[field] = item[field];
        changed = true;
      }
    }
    if (!changed) continue;

    groupMetaStore.set(jid, {
      value: next,
      storedAt: entry.storedAt,
      expiresAt: Date.now() + GROUP_META_TTL_MS,
      adminSet: entry.adminSet instanceof Set ? entry.adminSet : buildAdminSet(next),
    });
    patched += 1;
  }

  return patched;
}

function participantJid(participant) {
  if (!participant) return null;
  if (typeof participant === 'string') return participant;
  if (typeof participant === 'object') {
    return (
      participant.id ||
      participant.jid ||
      participant.phoneNumber ||
      participant.lid ||
      null
    );
  }
  return null;
}

function participantBaseId(jid) {
  if (!jid) return '';
  return String(jid).split('@')[0].split(':')[0];
}

/**
 * Patch cached participants from a `group-participants.update` event.
 * Handles add / remove / promote / demote with participant strings or objects.
 */
export function patchGroupParticipantsUpdate(event) {
  const events = Array.isArray(event) ? event : [event];
  let patched = 0;

  for (const item of events) {
    if (!item || typeof item !== 'object') continue;

    const jid = item.id || item.jid || item.groupJid;
    const action = String(item.action || '').toLowerCase();
    const incoming = Array.isArray(item.participants) ? item.participants : [];

    if (!jid || incoming.length === 0) continue;
    if (!['add', 'remove', 'promote', 'demote', 'modify'].includes(action)) continue;

    const entry = groupMetaStore.get(jid);
    if (
      !entry ||
      !entry.value ||
      typeof entry.value !== 'object' ||
      !Array.isArray(entry.value.participants)
    ) {
      continue;
    }

    const participants = entry.value.participants.slice();
    let touched = false;
    try { rememberFromParticipants(incoming); } catch { /* identity harvest is best-effort */ }

    for (const raw of incoming) {
      const rawJid = participantJid(raw);
      if (!rawJid) continue;

      const baseId = participantBaseId(rawJid);
      const index = participants.findIndex(
        (p) => participantBaseId(participantJid(p)) === baseId
      );

      if (action === 'add') {
        if (index === -1) {
          participants.push(
            raw && typeof raw === 'object'
              ? { ...raw, id: rawJid }
              : { id: rawJid, admin: null }
          );
          touched = true;
        }
      } else if (action === 'remove') {
        if (index !== -1) {
          participants.splice(index, 1);
          touched = true;
        }
      } else if (action === 'promote' || action === 'demote') {
        const admin = action === 'promote' ? 'admin' : null;
        if (index !== -1) {
          // Baileys group-participants.update carries GroupParticipant values;
          // normalize object/string forms while retaining all useful identity
          // aliases and role fields from the protocol event.
          if (participants[index]?.admin !== admin) {
            participants[index] = raw && typeof raw === 'object'
              ? { ...participants[index], ...raw, id: rawJid, admin }
              : { ...participants[index], admin };
            touched = true;
          }
        } else {
          participants.push(
            raw && typeof raw === 'object'
              ? { ...raw, id: rawJid, admin }
              : { id: rawJid, admin }
          );
          touched = true;
        }
      } else if (action === 'modify') {
        // A protocol-level participant modification can carry updated role or
        // identity fields; merge the event instead of silently ignoring it.
        if (index === -1) {
          participants.push(raw && typeof raw === 'object'
            ? { ...raw, id: rawJid }
            : { id: rawJid, admin: null });
          touched = true;
        } else if (raw && typeof raw === 'object') {
          participants[index] = { ...participants[index], ...raw, id: rawJid };
          touched = true;
        }
      }
    }

    if (!touched) continue;

    const nextValue = { ...entry.value, participants };
    groupMetaStore.set(jid, {
      value: nextValue,
      storedAt: entry.storedAt,
      expiresAt: Date.now() + GROUP_META_TTL_MS,
      adminSet: buildAdminSet(nextValue),
    });
    patched += 1;
  }

  return patched;
}

/* -------------------------------------------------------------------------- */
/*                          Fast admin resolution helpers                     */
/* -------------------------------------------------------------------------- */

/**
 * Resolve whether any candidate is a group admin with an O(1) RAM fast path.
 *
 * Returns { isAdmin, verified }:
 *  - verified: true  -> the answer is trustworthy (warm cache or fresh fetch)
 *  - verified: false -> metadata was unavailable AND no stale cache exists, so
 *                       callers MUST fail-safe (never kick on an unverified id).
 *
 * @param {any} sock
 * @param {string} chatId
 * @param {string|string[]} [candidates]
 */
export async function isGroupAdminFast(sock, chatId, candidates = []) {
  const rawCandidates = Array.isArray(candidates) ? candidates : [candidates];
  const pureIds = [];
  for (const candidate of rawCandidates) {
    const pureId = normalizePureId(candidate);
    if (pureId && !pureIds.includes(pureId)) pureIds.push(pureId);
  }

  if (pureIds.length === 0) {
    return { isAdmin: false, verified: true };
  }

  // Fast path: synchronous RAM check (~0.005ms).
  const fresh = getFreshGroupMeta(chatId);
  if (fresh && fresh.adminSet instanceof Set) {
    const isAdmin = pureIds.some((pureId) => fresh.adminSet.has(pureId));
    return { isAdmin, verified: true };
  }

  // Cache miss: fetch (single-flight + paced) and check its admin index.
  try {
    const meta = await getCachedGroupMetadata(sock, chatId);
    let adminSet = groupMetaStore.get(chatId)?.adminSet;
    if (!(adminSet instanceof Set)) adminSet = buildAdminSet(meta);
    const isAdmin = pureIds.some((pureId) => adminSet.has(pureId));
    return { isAdmin, verified: true };
  } catch (err) {
    // Rate-limit / network error: trust stale metadata if we still have it.
    const stale = groupMetaStore.get(chatId);
    if (stale) {
      const adminSet =
        stale.adminSet instanceof Set ? stale.adminSet : buildAdminSet(stale.value);
      const isAdmin = pureIds.some((pureId) => adminSet.has(pureId));
      return { isAdmin, verified: true };
    }
    return { isAdmin: false, verified: false };
  }
}

/**
 * Fire-and-forget metadata pre-warm so `adminSet` is byte-hot in RAM before a
 * spam burst arrives. Does zero work when already fresh or in flight.
 */
export function prewarmGroupMetadata(sock, chatId) {
  if (typeof chatId !== 'string' || !chatId.endsWith('@g.us')) return;
  if (getFreshGroupMeta(chatId)) return;
  if (inFlightMeta.has(chatId)) return;

  try {
    const pending = getCachedGroupMetadata(sock, chatId);
    if (pending && typeof pending.catch === 'function') {
      pending.catch(() => {});
    }
  } catch {
    /* pre-warming must never throw into the caller */
  }
}

/* -------------------------------------------------------------------------- */
/*                            Group invite code cache                         */
/* -------------------------------------------------------------------------- */

function getFreshInvite(jid) {
  const entry = inviteCodeStore.get(jid);
  if (!entry) return null;
  if (!Number.isFinite(entry.expiresAt) || entry.expiresAt <= Date.now()) {
    return null;
  }
  return entry;
}

function isNotAuthorizedError(err) {
  const code = err?.data ?? err?.output?.statusCode ?? err?.statusCode;
  if (code === 401 || code === 403) return true;
  return /not[-_ ]?authori[sz]ed|forbidden|not[-_ ]?admin/i.test(
    String(err?.message || err || '')
  );
}

/**
 * Get a group invite code with cache + single-flight + negative caching.
 * Returns null when the bot is not authorized (not admin) instead of throwing.
 */
export async function getCachedInviteCode(sock, jid, options = {}) {
  const forceRefresh = Boolean(options && options.forceRefresh);

  if (!forceRefresh) {
    const fresh = getFreshInvite(jid);
    if (fresh) return fresh.code;
  }

  const existing = inFlightInvite.get(jid);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const code = await pacedCall(
        'groupInviteCode',
        () => sock.groupInviteCode(jid),
        { minGapMs: 250 }
      );
      if (code) {
        inviteCodeStore.set(jid, {
          code,
          expiresAt: Date.now() + INVITE_TTL_MS,
          negative: false,
        });
      }
      return code;
    } catch (err) {
      if (isNotAuthorizedError(err)) {
        inviteCodeStore.set(jid, {
          code: null,
          expiresAt: Date.now() + INVITE_NEGATIVE_TTL_MS,
          negative: true,
        });
        return null;
      }

      const stale = inviteCodeStore.get(jid);
      if (isRateLimitError(err) && stale) return stale.code;
      throw err;
    }
  })();

  inFlightInvite.set(jid, promise);
  try {
    return await promise;
  } finally {
    if (inFlightInvite.get(jid) === promise) inFlightInvite.delete(jid);
  }
}

/* -------------------------------------------------------------------------- */
/*                                  Events                                    */
/* -------------------------------------------------------------------------- */

/**
 * Attach cache-patching listeners. Returns a clean detach() function.
 */
export function attachCacheEvents(sock) {
  const ev = sock?.ev;
  if (!ev || typeof ev.on !== 'function') {
    return () => {};
  }

  let originalGroupMetadata = null;
  if (typeof sock.groupMetadata === 'function' && !sock._rawGroupMetadata) {
    originalGroupMetadata = sock.groupMetadata.bind(sock);
    sock._rawGroupMetadata = originalGroupMetadata;
    boundRawGroupMetadata = originalGroupMetadata;
    sock.groupMetadata = (jid) => getCachedGroupMetadata(sock, jid);
  }

  const onGroupsUpdate = (update) => {
    try {
      patchGroupMetadataFromUpdate(update);
    } catch {
      /* cache patching must never break the socket */
    }
  };

  const onParticipantsUpdate = (event) => {
    try {
      patchGroupParticipantsUpdate(event);
    } catch {
      /* cache patching must never break the socket */
    }
  };

  ev.on('groups.update', onGroupsUpdate);
  ev.on('group-participants.update', onParticipantsUpdate);

  return function detach() {
    if (originalGroupMetadata && boundRawGroupMetadata === originalGroupMetadata) {
      boundRawGroupMetadata = null;
    }
    try {
      ev.off?.('groups.update', onGroupsUpdate);
    } catch {
      /* ignore */
    }
    try {
      ev.off?.('group-participants.update', onParticipantsUpdate);
    } catch {
      /* ignore */
    }
  };
}

/**
 * Safe cache statistics snapshot.
 */
export function getCacheStats() {
  return {
    groupsCached: groupMetaStore.size,
    invitesCached: inviteCodeStore.size,
    rateLimitHits,
    inFlightCount: inFlightMeta.size + inFlightInvite.size,
  };
}

const waCache = {
  isRateLimitError,
  pacedCall,
  cachedGroupMetadataProvider,
  getCachedGroupMetadata,
  patchGroupMetadataFromUpdate,
  patchGroupParticipantsUpdate,
  isGroupAdminFast,
  prewarmGroupMetadata,
  normalizePureId,
  getCachedInviteCode,
  attachCacheEvents,
  getCacheStats,
  groupMetaStore,
  inviteCodeStore,
};

export default waCache;
