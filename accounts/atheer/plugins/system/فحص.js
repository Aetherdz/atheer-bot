// ══════════════════════════════════════════════════════════════════════════════
//  فحص.js — لوحة فحص الأداء والـ Rate Limit ودرع أثير (Atheer Health Check)
// ══════════════════════════════════════════════════════════════════════════════

import { getCacheStats } from '../../engine/waCache.js';
import { getDeviceMonitorState } from '../../engine/deviceMonitor.js';
import { getProtectionConfig, getNotifyGroup } from '../../core/protectionConfig.js';
import { getPlugins } from '../../engine/plugins.js';

const Atheer = {
    command:     ['فحص', 'حالة', 'بينج', 'ping', 'status'],
    description: 'يعرض سرعة الاستجابة، إحصائيات الكاش، منع الـ Rate Limit، وحالة الحماية',
    elite:       'on',
    group:       false,
    prv:         false,
    lock:        'off',
};

function formatUptime(sec) {
    const s = Math.floor(sec);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const parts = [];
    if (d) parts.push(`${d}ي`);
    if (h) parts.push(`${h}س`);
    if (m) parts.push(`${m}د`);
    parts.push(`${r}ث`);
    return parts.join(' ');
}

const dot = (v) => (v ? '🟢' : '🔴');

async function execute({ sock, msg }) {
    const t0 = Date.now();
    const chatId = msg.key.remoteJid;

    const cache = getCacheStats();
    const dev = getDeviceMonitorState();
    const prot = getProtectionConfig();
    const memMB = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
    const uptime = formatUptime(process.uptime());
    const cmdCount = Object.keys(getPlugins()).length;
    const localMs = Date.now() - t0;

    const text =
`✧━── ❝ ⚡ *𝐀𝐓𝐇𝐄𝐄𝐑 𝐇𝐄𝐀𝐋𝐓𝐇* ❞ ──━✧

*📊 أداء النظام*
✦ زمن المعالجة المحلي  ┊  \`${localMs} ms\`
✦ مدة التشغيل  ┊  \`${uptime}\`
✦ استهلاك الذاكرة  ┊  \`${memMB} MB\`
✦ الأوامر المحمّلة  ┊  \`${cmdCount}\`

*🚀 كاش المجموعات ودرع Rate Limit*
✦ قروبات بالكاش (RAM)  ┊  \`${cache.groupsCached}\`
✦ روابط دعوة بالكاش  ┊  \`${cache.invitesCached}\`
✦ طلبات جارية الآن  ┊  \`${cache.inFlightCount}\`
✦ صد أخطاء 429  ┊  \`${cache.rateLimitHits}\`

*📱 مراقب الأجهزة المرتبطة*
✦ الحالة  ┊  ${dev.active ? '✅ نشط' : '⛔ متوقف'} (كل \`${Math.round((dev.effectiveIntervalMs || 10000) / 1000)}ث\`)
✦ الأجهزة المرصودة  ┊  \`${dev.currentDevices?.length || 0}\`

*🛡️ حالة الدروع*
${dot(prot?.antiContact?.enabled !== false)} جهات الاتصال  ┊  ${dot(prot?.antiLink?.enabled !== false)} الروابط
${dot(prot?.antiBotLink?.enabled)} طرد البوتات  ┊  ${dot(prot?.joinGuard?.enabled !== false)} حارس الطلبات
${dot(prot?.adminMonitor?.enabled !== false)} مراقب المشرفين  ┊  🔔 \`${getNotifyGroup() ? 'مربوط' : 'غير محدد'}\`

*◈─────⋆⋅☆⋅⋆─────◈*
╰━━〔 _𝐴𝑇𝐻𝐸𝐸𝑅 𝑆𝑌𝑆𝑇𝐸𝑀 𝑣2.0_ 〕━━╯`;

    await sock.sendMessage(chatId, { text }, { quoted: msg });
}

export default { Atheer, execute };
