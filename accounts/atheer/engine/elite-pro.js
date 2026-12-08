import chalk from "chalk";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { pacedCall } from "./waCache.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ────────────────────────────────────────────────────────────────
//  In-memory cache for engine/elite-pro.json
//  Loaded ONCE on first use — no `new db(...)` per command.
// ────────────────────────────────────────────────────────────────
const DATA_PATH = path.join(__dirname, "elite-pro.json");
const TMP_PATH = DATA_PATH + ".tmp";

const cache = {
  jids: new Set(),
  lids: new Set(),
  twice: {},
  loaded: false,
};

function ensureLoaded() {
  if (cache.loaded) return cache;

  let parsed = null;
  try {
    const raw = fs.readFileSync(DATA_PATH, "utf8");
    parsed = JSON.parse(raw);
  } catch (e) {
    parsed = null;
  }

  const jids = Array.isArray(parsed?.jids) ? parsed.jids : [];
  const lids = Array.isArray(parsed?.lids) ? parsed.lids : [];
  const twice =
    parsed?.twice && typeof parsed.twice === "object" && !Array.isArray(parsed.twice)
      ? parsed.twice
      : {};

  cache.jids = new Set(jids.filter((v) => typeof v === "string" && v));
  cache.lids = new Set(lids.filter((v) => typeof v === "string" && v));
  cache.twice = { ...twice };
  cache.loaded = true;
  return cache;
}

function persist() {
  const data = {
    jids: [...cache.jids],
    lids: [...cache.lids],
    twice: cache.twice,
  };
  const serialized = JSON.stringify(data, null, 2);
  try {
    // Atomic write: temp file + rename.
    fs.writeFileSync(TMP_PATH, serialized, "utf8");
    fs.renameSync(TMP_PATH, DATA_PATH);
  } catch (e) {
    // Fallback: direct write.
    try {
      fs.writeFileSync(DATA_PATH, serialized, "utf8");
    } catch (err) {
      console.error(chalk.red("❌ [ELITE] Failed to persist elite-pro.json:"), err?.message || err);
    }
  }
}

// ────────────────────────────────────────────────────────────────
//  TTL + single-flight cache for sock.onWhatsApp(id)
// ────────────────────────────────────────────────────────────────
const ONWA_POSITIVE_TTL = 10 * 60 * 1000; // 10 min
const ONWA_NEGATIVE_TTL = 3 * 60 * 1000; // 3 min

const onWaCache = new Map(); // id -> { value, expires }
const onWaInFlight = new Map(); // id -> Promise

function getOnWaCached(id) {
  const entry = onWaCache.get(id);
  if (!entry) return undefined;
  if (Date.now() > entry.expires) {
    onWaCache.delete(id);
    return undefined;
  }
  return entry.value;
}

/**
 * Cached, coalesced `sock.onWhatsApp(id)`.
 * Returns `{ jid, lid }` (lid may be null) or `null` when not found.
 * Never throws.
 */
async function lookupOnWhatsApp(sock, id) {
  if (!sock || typeof sock.onWhatsApp !== "function") return null;
  if (typeof id !== "string" || !id) return null;

  const cached = getOnWaCached(id);
  if (cached !== undefined) return cached;

  if (onWaInFlight.has(id)) return onWaInFlight.get(id);

  const promise = (async () => {
    let info = null;
    try {
      const res = await pacedCall("onWhatsApp", () => sock.onWhatsApp(id), { minGapMs: 250 });
      const first = Array.isArray(res) ? res[0] : res;
      if (first && first.jid) {
        info = { jid: first.jid, lid: first.lid || null };
      }
    } catch (e) {
      info = null;
    }

    const ttl = info ? ONWA_POSITIVE_TTL : ONWA_NEGATIVE_TTL;
    onWaCache.set(id, { value: info, expires: Date.now() + ttl });
    return info;
  })().finally(() => {
    onWaInFlight.delete(id);
  });

  onWaInFlight.set(id, promise);
  return promise;
}

// ────────────────────────────────────────────────────────────────
//  Elite operations
// ────────────────────────────────────────────────────────────────
async function addElite({ sock, ids }) {
  ensureLoaded();
  const result = { fail: [], success: [] };

  if (!ids || !sock) {
    console.log(chalk.red("should input ids or add sock"));
    return result;
  }

  let mutated = false;

  for (const id of ids) {
    if (typeof id !== "string" || !id) continue;

    const isLid = id.endsWith("@lid");
    const isJid = id.endsWith("@s.whatsapp.net");

    if (isLid) {
      if (cache.lids.has(id)) {
        result.fail.push({
          id,
          type: "lid",
          error: "exist_already",
          success: false,
          action: "add",
        });
        continue;
      }
      cache.lids.add(id);
      mutated = true;
      result.success.push({
        id,
        type: "lid",
        error: null,
        success: true,
        action: "add",
      });
      continue;
    }

    if (isJid) {
      if (cache.jids.has(id)) {
        result.fail.push({
          id,
          type: "jid",
          error: "exist_already",
          success: false,
          action: "add",
        });
        continue;
      }

      // Null-safe: info may be null/not-found, we still add the JID gracefully.
      const info = await lookupOnWhatsApp(sock, id);

      cache.jids.add(id);
      if (info?.lid) {
        cache.lids.add(info.lid);
        const mappedJid = info.jid || id;
        cache.twice[info.lid] = mappedJid;
        cache.twice[mappedJid] = info.lid;
      }
      mutated = true;

      result.success.push({
        id,
        type: "jid",
        error: null,
        success: true,
        action: "add",
      });
      continue;
    }

    // Unknown suffix — skip silently (mirrors original `default: continue`).
  }

  if (mutated) persist();
  return result;
}

async function rmElite({ sock, ids }) {
  ensureLoaded();
  const result = { fail: [], success: [] };

  if (!ids || !sock) {
    console.log(chalk.red("should input ids or add sock"));
    return result;
  }

  let mutated = false;

  for (const id of ids) {
    if (typeof id !== "string" || !id) continue;

    const isLid = id.endsWith("@lid");
    const isJid = id.endsWith("@s.whatsapp.net");

    if (isLid) {
      if (!cache.lids.has(id)) {
        result.fail.push({
          id,
          type: "lid",
          error: "not_exist",
          success: false,
          action: "remove",
        });
        continue;
      }

      cache.lids.delete(id);
      const mappedJid = cache.twice[id];
      if (mappedJid) {
        cache.jids.delete(mappedJid);
        delete cache.twice[mappedJid];
      }
      delete cache.twice[id];
      mutated = true;

      result.success.push({
        id,
        type: "lid",
        error: null,
        success: true,
        action: "remove",
      });
      continue;
    }

    if (isJid) {
      // Null-safe lookup — removal still works without a lid.
      const info = await lookupOnWhatsApp(sock, id);
      const infoLid = info?.lid || cache.twice[id] || null;

      const jidExists = cache.jids.has(id);
      const lidExists = !!infoLid && cache.lids.has(infoLid);

      if (!jidExists && !lidExists) {
        result.fail.push({
          id,
          type: "jid",
          error: "not_exist",
          success: false,
          action: "remove",
        });
        continue;
      }

      if (jidExists) cache.jids.delete(id);
      if (lidExists) cache.lids.delete(infoLid);
      delete cache.twice[id];
      if (infoLid) delete cache.twice[infoLid];
      mutated = true;

      result.success.push({
        id,
        type: "jid",
        error: null,
        success: true,
        action: "remove",
      });
      continue;
    }

    // Unknown suffix — skip silently.
  }

  if (mutated) persist();
  return result;
}

/**
 * Fast elite check.
 * - @lid  → 0ms Set lookup (no disk, no network)
 * - @s.whatsapp.net → 0ms Set lookups first; WhatsApp is only queried
 *   when there are known lids and the id is not matched locally.
 */
async function isElite({ sock, id } = {}) {
  if (typeof id !== "string" || !id) return false;

  ensureLoaded();

  if (id.endsWith("@lid")) {
    return cache.lids.has(id);
  }

  if (id.endsWith("@s.whatsapp.net")) {
    // 0ms — zero network calls for already-known JIDs.
    if (cache.jids.has(id)) return true;

    // 0ms — mapped lid that is already elite.
    if (cache.twice[id] && cache.lids.has(cache.twice[id])) return true;

    // Nothing to match against, or no socket to query with.
    if (cache.lids.size === 0 || !sock) return false;

    const info = await lookupOnWhatsApp(sock, id);
    if (!info?.lid) return false;

    if (cache.lids.has(info.lid)) {
      const mappedJid = info.jid || id;
      cache.jids.add(id);
      cache.twice[id] = info.lid;
      cache.twice[info.lid] = mappedJid;
      persist();
      return true;
    }
  }

  return false;
}

function getElites() {
  ensureLoaded();
  return cache.lids.size > 0 ? [...cache.lids] : null;
}

/**
 * Snapshot of the elite list for display & mentions.
 * Combines mapped phone JIDs and unmapped @lid accounts without duplicates.
 */
function getEliteList() {
  ensureLoaded();
  const entries = [];
  const seenLids = new Set();

  for (const jid of cache.jids) {
    entries.push(jid);
    const mappedLid = cache.twice[jid];
    if (mappedLid) seenLids.add(mappedLid);
  }
  for (const lid of cache.lids) {
    if (seenLids.has(lid)) continue;
    const mappedJid = cache.twice[lid];
    if (typeof mappedJid === "string" && mappedJid.endsWith("@s.whatsapp.net")) {
      if (!entries.includes(mappedJid)) entries.push(mappedJid);
    } else {
      entries.push(lid);
    }
  }

  return {
    entries,
    jids: entries.filter((e) => e.endsWith("@s.whatsapp.net")),
    lids: [...cache.lids],
    count: entries.length,
  };
}

async function eliteReset({ sock } = {}) {
  ensureLoaded();

  if (!sock) {
    console.log(chalk.red("❌ Error: sock is required for smart eliteReset"));
    cache.lids = new Set();
    cache.jids = new Set();
    cache.twice = {};
    persist();
    return true;
  }

  const botPlain = sock.user?.id ? sock.user.id.split(":")[0] : null;
  const botJid = botPlain ? botPlain + "@s.whatsapp.net" : null;

  const isBotInJids = !!botJid && cache.jids.has(botJid);

  if (isBotInJids) {
    console.log(chalk.green(`Elite Reset: Keeping Bot (${botJid}) in Elite.`));

    const botLid = cache.twice[botJid];

    cache.jids = new Set([botJid]);

    if (botLid) {
      cache.lids = new Set([botLid]);
      cache.twice = {
        [botJid]: botLid,
        [botLid]: botJid,
      };
    } else {
      cache.lids = new Set();
      cache.twice = {};
    }
  } else {
    console.log(chalk.yellow(`Elite Reset: Bot not found, clearing all.`));
    cache.jids = new Set();
    cache.lids = new Set();
    cache.twice = {};
  }

  persist();
  return true;
}

/**
 * Drop all in-memory state so the next access reloads from disk.
 */
function clearCache() {
  cache.jids = new Set();
  cache.lids = new Set();
  cache.twice = {};
  cache.loaded = false;
  onWaCache.clear();
  onWaInFlight.clear();
}

function linkEliteAlias(pnJid, lidJid) {
  ensureLoaded();
  if (!pnJid?.endsWith("@s.whatsapp.net") || !lidJid?.endsWith("@lid")) return false;
  cache.jids.add(pnJid);
  cache.lids.add(lidJid);
  cache.twice[pnJid] = lidJid;
  cache.twice[lidJid] = pnJid;
  persist();
  return true;
}

const elitePro = { addElite, rmElite, isElite, getElites, getEliteList, linkEliteAlias, eliteReset, clearCache };

export { addElite, rmElite, isElite, getElites, getEliteList, linkEliteAlias, eliteReset, clearCache };
export default elitePro;
