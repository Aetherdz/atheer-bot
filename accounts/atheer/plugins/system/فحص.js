// ══════════════════════════════════════════════════════════════════════════════
//  فحص.js — فحص الأداء والكاش والـ Rate Limit بشريط تحميل حي (Atheer V2)
// ══════════════════════════════════════════════════════════════════════════════

import { getCacheStats } from '../../engine/waCache.js';
import { getDeviceMonitorState } from '../../engine/deviceMonitor.js';
import { getProtectionConfig, getNotifyGroup, getNotifyTarget } from '../../core/protectionConfig.js';
import { getPlugins } from '../../engine/plugins.js';
import { startAtheerLoader, progressBar } from '../../core/ui.js';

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function execute({ sock, msg }) {
    const t0 = Date.now();
    const chatId = msg.key.remoteJid;

    const loader = await startAtheerLoader(sock, chatId, 'فحص نظام أثير.', 'قياس الاستجابة والكاش والدروع', msg, 30);

    const cache = getCacheStats();
    const dev = getDeviceMonitorState();
    const prot = getProtectionConfig();
    const memMB = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
    const uptime = formatUptime(process.uptime());
    const cmdCount = Object.keys(getPlugins()).length;
    const localMs = Date.now() - t0;

    await sleep(180);
    await loader.update(75, '⚡ _تجميع إحصائيات الحماية..._');
    await sleep(160);

    const body =
`${progressBar(100)}

*📊 أداء النظام*
✦ زمن الاستجابة  ┊  \`${localMs} ms\`
✦ مدة التشغيل  ┊  \`${uptime}\`
✦ استهلاك الذاكرة  ┊  \`${memMB} MB\`
✦ الأوامر المحمّلة  ┊  \`${cmdCount}\`

*🚀 كاش المجموعات ودرع Rate Limit*
✦ قروبات بالكاش  ┊  \`${cache.groupsCached}\`
✦ روابط بالكاش  ┊  \`${cache.invitesCached}\`
✦ صد أخطاء 429  ┊  \`${cache.rateLimitHits}\`

*📱 مراقب الأجهزة*
✦ الحالة  ┊  ${dev.active ? '✅ نشط' : '⛔ متوقف'} (كل \`${Math.round((dev.effectiveIntervalMs || 10000) / 1000)}ث\`)
✦ الأجهزة المرصودة  ┊  \`${dev.currentDevices?.length || 0}\`

*🛡️ حالة الدروع*
${dot(prot?.antiContact?.enabled !== false)} جهات الاتصال  ┊  ${dot(prot?.antiLink?.enabled !== false)} الروابط
${dot(prot?.antiBotLink?.enabled)} طرد البوتات  ┊  ${dot(prot?.joinGuard?.enabled !== false)} الطلبات
${dot(prot?.adminMonitor?.enabled !== false)} مراقب المشرفين  ┊  🔔 \`${(getNotifyTarget() || getNotifyGroup()) ? 'مربوط' : 'غير محدد'}\``;

    await loader.finish('نتيجة فحص النظام.', body);
}

export default { Atheer, execute };
