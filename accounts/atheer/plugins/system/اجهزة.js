// ══════════════════════════════════════════════════════════════
//  اجهزة.js — عرض وفحص الأجهزة المرتبطة بحساب واتساب
//  ✅ فحص فوري مباشر (forceDeviceCheck) + حالة المراقب التلقائي
//  ✅ عرض الأجهزة الحالية وأدوارها + آخر الأحداث المكتشفة
// ══════════════════════════════════════════════════════════════

import { forceDeviceCheck, getDeviceMonitorState } from '../../engine/deviceMonitor.js';

const Atheer = {
    command:     ['اجهزة', 'الاجهزة', 'devices'],
    description: 'عرض وفحص الأجهزة المرتبطة بالحساب',
    elite:       'on',
    group:       false,
    prv:         false,
    lock:        'off',
};

const fmtTime = (t) => {
    if (!t) return '—';
    try {
        const ms = typeof t === 'number' && t < 1e12 ? t * 1000 : t;
        const d = new Date(ms);
        if (Number.isNaN(d.getTime())) return '—';
        return d.toLocaleString('ar-DZ', { hour12: false });
    } catch (e) {
        return '—';
    }
};

function normalizeDevices(state, checkResult) {
    const raw =
        (Array.isArray(checkResult?.devices) && checkResult.devices.length && checkResult.devices) ||
        state?.currentDevices ||
        state?.devices ||
        state?.linkedDevices ||
        state?.list ||
        [];
    return Array.isArray(raw) ? raw : [];
}

function normalizeHistory(state) {
    const raw = state?.history || state?.events || state?.recentEvents || [];
    return Array.isArray(raw) ? raw : [];
}

const ROLE_ICON = {
    'الهاتف الرئيسي': '📱',
    'جهاز البوت الحالي': '🤖',
    'جهاز مرتبط': '🔗',
};

function deviceRole(device) {
    let role = device?.role;
    if (!role) {
        role = Number(device?.device) === 0 ? 'الهاتف الرئيسي' : 'جهاز مرتبط';
    }
    return `${ROLE_ICON[role] || '🔗'} ${role}`;
}

function deviceLabel(device, index) {
    return String(
        device?.jid ||
        device?.user ||
        device?.deviceId ||
        device?.id ||
        device?.phoneNumber ||
        `جهاز ${index + 1}`
    );
}

function describeEvent(ev) {
    const devices = Array.isArray(ev?.devices) ? ev.devices : [];
    const ids = devices
        .map((d) => d?.jid || d?.user || d?.deviceId || d?.id || (typeof d === 'string' ? d : ''))
        .filter(Boolean)
        .join(', ');

    const type = String(ev?.type || '').toLowerCase();
    let label = ev?.message || ev?.text || '';
    if (!label) {
        if (type === 'added' || type.includes('add') || type.includes('new') || type.includes('link')) {
            label = '➕ أجهزة جديدة';
        } else if (type === 'removed' || type.includes('remove') || type.includes('unlink') || type.includes('logout')) {
            label = '➖ أجهزة مفصولة';
        } else {
            label = ev?.type || ev?.event || 'تحديث';
        }
    }

    const time = ev?.timestamp ?? ev?.time ?? ev?.at ?? ev?.date ?? ev?.createdAt;
    return `• ${label}: \`${ids || '—'}\` — ${fmtTime(time)}`;
}

async function execute({ sock, msg }) {
    const chatId = msg.key.remoteJid;

    try {
        // فحص فوري حتى يرى المستخدم نتيجة حيّة وليست حالة قديمة
        let checkResult = null;
        try {
            checkResult = await forceDeviceCheck(sock);
        } catch (e) {
            console.log('[اجهزة] فشل الفحص الفوري:', e?.message);
        }

        const state = getDeviceMonitorState() || {};
        const devices = normalizeDevices(state, checkResult);
        const history = normalizeHistory(state);

        const intervalMs = Number(state.intervalMs ?? state.interval ?? state.pollIntervalMs ?? 0) || 0;
        const backoffMs = Number(state.backoffMs ?? state.backoff ?? 0) || 0;
        const enabled =
            state.active !== false &&
            state.enabled !== false &&
            state.running !== false;

        const intervalSec = intervalMs ? Math.round(intervalMs / 1000) : 0;
        const effectiveSec = state.effectiveIntervalMs
            ? Math.round(Number(state.effectiveIntervalMs) / 1000)
            : intervalSec + (backoffMs ? Math.round(backoffMs / 1000) : 0);

        let text = '📱 *الأجهزة المرتبطة بالحساب*\n\n';
        text += `🛰️ *حالة المراقب التلقائي:* ${enabled ? 'مفعل ✅' : 'متوقف ⛔'}\n`;
        text += intervalSec
            ? `⏱️ *فترة الفحص:* كل ${intervalSec} ثانية\n`
            : `⏱️ *فترة الفحص:* غير محددة\n`;

        if (backoffMs > 0) {
            text += `⚠️ *تباطؤ بسبب الضغط:* الفترة الفعلية ${effectiveSec} ثانية\n`;
        }

        if (state.lastCheckedAt) {
            text += `🕐 *آخر فحص ناجح:* ${fmtTime(state.lastCheckedAt)}\n`;
        }

        const addedNow = Array.isArray(checkResult?.added) ? checkResult.added : [];
        if (addedNow.length) {
            text += `\n🚨 *أجهزة جديدة اكتُشفت الآن:*\n`;
            addedNow.forEach((d, i) => {
                text += `• \`${deviceLabel(d, i)}\` — ${deviceRole(d)}\n`;
            });
        }

        if (checkResult?.error) {
            const reason = String(checkResult.error?.message || checkResult.error).slice(0, 80);
            text += `\n⚠️ *آخر فحص:* فشل — ${reason}\n`;
        }

        text += `\n📋 *الأجهزة الحالية (${devices.length}):*\n`;
        if (!devices.length) {
            text += '_لا توجد أجهزة معروضة حالياً._\n';
        } else {
            devices.forEach((d, i) => {
                text += `${i + 1}. \`${deviceLabel(d, i)}\` — ${deviceRole(d)}\n`;
            });
        }

        const recent = history.slice(-5);
        if (recent.length) {
            text += `\n🕐 *آخر الأجهزة المكتشفة:*\n`;
            recent.forEach((ev) => {
                text += describeEvent(ev) + '\n';
            });
        } else {
            text += `\n🕐 *آخر الأجهزة المكتشفة:* لا يوجد سجل بعد.\n`;
        }

        await sock.sendMessage(chatId, { text }, { quoted: msg });
    } catch (err) {
        console.error('[اجهزة]', err?.message);
        await sock
            .sendMessage(chatId, { text: '❌ تعذر جلب حالة الأجهزة حالياً، حاول مرة أخرى.' }, { quoted: msg })
            .catch(() => {});
    }
}

export default { Atheer, execute };
