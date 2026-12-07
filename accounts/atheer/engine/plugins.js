// ══════════════════════════════════════════════════════════════════════════════
//  Atheer Plugin Engine — محرك تحميل الإضافات المتوازي (Atheer System v2.0)
// ══════════════════════════════════════════════════════════════════════════════

import fs from "fs-extra";
import path from "path";
import { pathToFileURL, fileURLToPath } from "url";
import chalk from "chalk";

let commandRegistry = {};
let pluginIssues = [];
let loadedSummary = [];

export function getPluginIssues() {
  return pluginIssues;
}

export function getPlugins() {
  return commandRegistry;
}

export function getLoadedSummary() {
  return loadedSummary;
}

async function discoverPluginFiles(dir) {
  const results = [];
  if (!(await fs.pathExists(dir))) return results;

  const entries = await fs.readdir(dir, { withFileTypes: true });
  await Promise.all(
    entries.map(async (item) => {
      const fullPath = path.join(dir, item.name);
      if (item.isDirectory()) {
        const nested = await discoverPluginFiles(fullPath);
        results.push(...nested);
      } else if (item.isFile() && item.name.endsWith(".js") && !item.name.endsWith("-state.js")) {
        results.push(fullPath);
      }
    })
  );
  return results.sort();
}

function extractPluginMeta(mod) {
  const def = mod?.default;
  if (def && typeof def.execute === "function") {
    const meta = def.Atheer || def.meta || def.config || def;
    return { ...meta, execute: def.execute };
  }
  if (typeof mod?.execute === "function") {
    const meta = mod.Atheer || mod.meta || mod.config || mod;
    return { ...meta, execute: mod.execute };
  }
  return null;
}

async function importPluginFile(filePath, pluginsRoot) {
  const relPath = path.relative(pluginsRoot, filePath);
  const category = relPath.includes(path.sep) ? relPath.split(path.sep)[0] : "root";

  try {
    const fileUrl = pathToFileURL(filePath).href + `?v=${Date.now()}`;
    const mod = await import(fileUrl);
    const handler = extractPluginMeta(mod);

    if (!handler || typeof handler.execute !== "function") {
      return null; // ملفات مساعدة أو حالات مشتركة بدون execute
    }

    handler.filePath = filePath;
    handler.category = category;

    let commands = handler.command;
    if (!commands) {
      // إضافة تعمل كحدث خلفي فقط (مثل anti-contact)
      return { category, file: path.basename(filePath), commands: [], background: true, handler };
    }

    if (typeof commands === "string") {
      commands = [commands];
    } else if (!Array.isArray(commands)) {
      pluginIssues.push(`تنسيق أمر غير صالح في: ${relPath}`);
      return null;
    }

    const cleanCmds = commands
      .filter((c) => typeof c === "string" && c.trim().length > 0)
      .map((c) => c.toLowerCase().trim());

    return { category, file: path.basename(filePath), commands: cleanCmds, background: false, handler };
  } catch (err) {
    pluginIssues.push(`فشل تحميل ${relPath}: ${err?.message || err}`);
    return null;
  }
}

export async function loadPlugins(themeColor = "#00E5FF") {
  const t0 = Date.now();
  commandRegistry = {};
  pluginIssues = [];
  loadedSummary = [];

  const accent = themeColor && themeColor.startsWith("#") ? themeColor : `#${themeColor || "00E5FF"}`;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const pluginsDir = path.join(__dirname, "../plugins");

  await fs.ensureDir(pluginsDir);

  const files = await discoverPluginFiles(pluginsDir);
  const loaded = (await Promise.all(files.map((f) => importPluginFile(f, pluginsDir)))).filter(Boolean);

  const byCategory = new Map();
  let bgCount = 0;

  for (const item of loaded) {
    loadedSummary.push({
      category: item.category,
      file: item.file,
      commands: item.commands,
      background: item.background,
    });

    if (item.background) {
      bgCount += 1;
      continue;
    }

    if (!byCategory.has(item.category)) byCategory.set(item.category, []);
    for (const cmd of item.commands) {
      if (commandRegistry[cmd]) {
        pluginIssues.push(`تكرار الأمر "${cmd}" في ${item.file}`);
      }
      commandRegistry[cmd] = item.handler;
      byCategory.get(item.category).push(cmd);
    }
  }

  const elapsed = Date.now() - t0;
  const cmdTotal = Object.keys(commandRegistry).length;
  const border = chalk.hex(accent);
  const W = 56;
  const header = ` ATHEER PLUGINS (${cmdTotal} cmds · ${bgCount} guards · ${elapsed}ms) `;
  const dashLen = Math.max(2, W - header.length - 2);

  console.log(border(`╭──${chalk.bold(header)}${"─".repeat(dashLen)}╮`));
  for (const [cat, cmds] of byCategory.entries()) {
    const label = chalk.hex("#94A3B8")(cat.toUpperCase().padEnd(10));
    const list = chalk.hex("#E2E8F0")(cmds.join(", "));
    console.log(`${border("│")}  ${label} ${list}`);
  }
  if (pluginIssues.length > 0) {
    console.log(`${border("│")}  ${chalk.hex("#FBBF24")("ISSUES".padEnd(10))} ${chalk.hex("#FCA5A5")(String(pluginIssues.length) + " warning(s)")}`);
  }
  console.log(border(`╰${"─".repeat(W)}╯`));

  return commandRegistry;
}
