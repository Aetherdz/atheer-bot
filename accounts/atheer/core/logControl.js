// ══════════════════════════════════════════════════════════════════════════════
//  logControl.js — متحكم إخفاء وإظهار لوق التيرمنال لحظياً (Atheer System v2.0)
//  - يخفي جميع السجلات الروتينية تلقائياً (الافتراضي: مخفي) مع إبقاء الشعار
//    ومعلومات الربط (Pairing Code) نظيفة وواضحة.
//  - يعمل فورياً بدون إعادة تشغيل عبر أمر .لوق أو من .اعدادات -> البوت.
// ══════════════════════════════════════════════════════════════════════════════

import { getProtectionConfig, updateProtectionConfig } from './protectionConfig.js';

const orig = {
    log:   console.log.bind(console),
    info:  console.info.bind(console),
    warn:  console.warn.bind(console),
    debug: console.debug.bind(console),
    error: console.error.bind(console),
};

let installed = false;

export function isConsoleLogsEnabled() {
    try {
        return getProtectionConfig()?.system?.consoleLogs !== false;
    } catch {
        return true;
    }
}

export function isCommandLogsEnabled() {
    try {
        return getProtectionConfig()?.system?.commandLogs !== false;
    } catch {
        return true;
    }
}

export function setConsoleLogs(enabled) {
    const val = Boolean(enabled);
    updateProtectionConfig((cfg) => {
        if (!cfg.system || typeof cfg.system !== 'object') cfg.system = {};
        cfg.system.consoleLogs = val;
        cfg.system.commandLogs = val;
    });
    return val;
}

export function rawLog(...args) {
    orig.log(...args);
}

export function clearTerminal() {
    try {
        process.stdout.write('\x1Bc');
    } catch {}
}

export function initLogControl() {
    if (installed) return;
    installed = true;

    console.log = (...args) => {
        if (isConsoleLogsEnabled()) orig.log(...args);
    };
    console.info = (...args) => {
        if (isConsoleLogsEnabled()) orig.info(...args);
    };
    console.warn = (...args) => {
        if (isConsoleLogsEnabled()) orig.warn(...args);
    };
    console.debug = (...args) => {
        if (isConsoleLogsEnabled()) orig.debug(...args);
    };
    console.error = (...args) => {
        if (isConsoleLogsEnabled()) orig.error(...args);
    };
}

export default {
    initLogControl,
    isConsoleLogsEnabled,
    isCommandLogsEnabled,
    setConsoleLogs,
    rawLog,
    clearTerminal,
};
