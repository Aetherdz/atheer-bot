#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════════════════════
//  check-syntax.js — فحص نحوي لكل ملفات JavaScript في المشروع قبل النشر
//  يستخدم node --check لكل ملف (لا تشغيل، فحص فقط) ويعيد رمز خروج غير صفري
//  عند أول ملف به خطأ، مع طباعة اسمه.
// ══════════════════════════════════════════════════════════════════════════════

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'test', 'tmp', 'dist']);

function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') && entry.name !== '.') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (SKIP_DIRS.has(entry.name)) continue;
            walk(full, out);
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            out.push(full);
        }
    }
    return out;
}

const files = walk(ROOT).sort();
let failures = 0;

for (const file of files) {
    const rel = path.relative(ROOT, file);
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) {
        failures += 1;
        process.stderr.write(`✖ ${rel}\n${result.stderr || ''}\n`);
    }
}

if (failures) {
    process.stderr.write(`\nفشل الفحص النحوي في ${failures} ملف/ملفات.\n`);
    process.exit(1);
}

process.stdout.write(`✔ فحص نحوي سليم لـ ${files.length} ملف JavaScript.\n`);
