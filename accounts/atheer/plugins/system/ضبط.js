// ══════════════════════════════════════════════════════════════════════════════
//  ضبط.js — تخصيص حماية القروب الحالي مباشرة بالأزرار (بدون دخول .اعدادات)
//  نفس خيارات «حماية كل قروب» في الإعدادات، لكن من داخل القروب نفسه:
//  .ضبط            يعرض حالة كل قسم + أزرار التبديل
//  .ضبط 1..10      تبديل القسم المطلوب (أو اكتب رقمه)
//  كل التبديلات تخصّ هذا القروب وحده، ولا تمسّ غيره.
// ══════════════════════════════════════════════════════════════════════════════

import config from '../../core/config.js';
import {
    isGroupProtectionSuspended,
    setGroupProtectionSuspended,
    isAntiLinkEnabledForGroup,
    setGroupAntiLink,
    isAntiContactEnabledForGroup,
    setGroupAntiContact,
    isAntiSpamEnabledForGroup,
    setGroupAntiSpam,
    isAntiStatusEnabledForGroup,
    setGroupAntiStatus,
    getJoinGuardForGroup,
    setGroupJoinGuard,
} from '../../core/protectionConfig.js';
import {
    getBotLinkGroupSettings,
    setBotLinkGroupSetting,
    activateGroup,
    deactivateGroup,
} from '../../core/botLinkProtection.js';
import {
    sendInteractiveCard,
    quickButton,
    selectMenuButton,
    atheerCard,
    kvRow,
    statusMark,
} from '../../core/ui.js';

const Atheer = {
    command: ['ضبط', 'حماية_القروب', 'اعدادات_القروب'],
    description: 'تخصيص كل أقسام حماية هذا القروب بالأزرار (بدون دخول الإعدادات)',
    elite: 'off',
    group: true,
    prv: false,
    lock: 'off',
};

const onOff = (v) => statusMark(Boolean(v), 'مفعّل', 'متوقف');

async function groupName(sock, gid) {
    try {
        const meta = await sock.groupMetadata(gid);
        return meta?.subject || gid;
    } catch {
        return gid;
    }
}

async function render(sock, msg, gid) {
    const prefix = config.prefix || '.';
    const name = await groupName(sock, gid);
    const options = getBotLinkGroupSettings(gid);
    const guard = getJoinGuardForGroup(gid);
    const suspended = isGroupProtectionSuspended(gid);

    const body = [
        kvRow('الـقـروب', name),
        suspended ? kvRow('الـحـالـة', '⛔ كل الحماية موقوفة لهذا القروب') : '',
        `${onOff(options.enabled)} البوتات · ${onOff(isAntiLinkEnabledForGroup(gid))} الروابط`,
        `${onOff(isAntiContactEnabledForGroup(gid))} جهات الاتصال · ${onOff(isAntiSpamEnabledForGroup(gid))} السبام`,
        `${onOff(isAntiStatusEnabledForGroup(gid))} الحالات · ${onOff(guard.enabled)} الطلبات`,
        `${onOff(options.kickOnApproval)} طرد الداخل · ${onOff(options.kickOnNewDevice)} طرد الجهاز`,
        `${onOff(guard.rejectLinkedRequests)} رفض أصحاب الأجهزة`,
    ].filter(Boolean).join('\n');

    return sendInteractiveCard(sock, msg.key.remoteJid, {
        title: 'تخصيص حماية هذا القروب.',
        body,
        buttons: [
            selectMenuButton('أقسام الحماية', [{
                title: 'خصّص هذا القروب',
                rows: [
                    { title: options.kickOnApproval ? 'الداخل الجديد: إيقاف' : 'الداخل الجديد: تشغيل', id: `${prefix}ضبط 1` },
                    { title: options.kickOnNewDevice ? 'الجهاز الجديد: إيقاف' : 'الجهاز الجديد: تشغيل', id: `${prefix}ضبط 2` },
                    { title: options.enabled ? 'البوتات: إيقاف' : 'البوتات: تشغيل', id: `${prefix}ضبط 3` },
                    { title: isAntiLinkEnabledForGroup(gid) ? 'الروابط: إيقاف' : 'الروابط: تشغيل', id: `${prefix}ضبط 4` },
                    { title: isAntiContactEnabledForGroup(gid) ? 'جهات الاتصال: إيقاف' : 'جهات الاتصال: تشغيل', id: `${prefix}ضبط 5` },
                    { title: isAntiSpamEnabledForGroup(gid) ? 'السبام: إيقاف' : 'السبام: تشغيل', id: `${prefix}ضبط 6` },
                    { title: isAntiStatusEnabledForGroup(gid) ? 'الحالات: إيقاف' : 'الحالات: تشغيل', id: `${prefix}ضبط 7` },
                    { title: guard.enabled ? 'الطلبات: إيقاف' : 'الطلبات: تشغيل', id: `${prefix}ضبط 8` },
                    { title: guard.rejectLinkedRequests ? 'رفض الأجهزة: إيقاف' : 'رفض الأجهزة: تشغيل', id: `${prefix}ضبط 9` },
                    { title: suspended ? 'إلغاء إيقاف الحماية' : 'إيقاف كل الحماية', id: `${prefix}ضبط 10` },
                ],
            }]),
            quickButton(suspended ? 'استئناف الحماية' : 'إيقاف كل الحماية', `${prefix}ضبط 10`),
        ],
        fallbackHint: '`1` الداخل | `2` الجهاز | `3` البوتات | `4` الروابط | `5` جهات الاتصال | `6` السبام | `7` الحالات | `8` الطلبات | `9` رفض الأجهزة | `10` إيقاف كلي',
        quoted: msg,
    });
}

async function execute({ sock, msg, args }) {
    const gid = msg.key.remoteJid;

    if (!String(gid || '').endsWith('@g.us')) {
        return sock.sendMessage(gid, {
            text: atheerCard('تخصيص الحماية.', 'هذا الأمر يعمل داخل القروب فقط.'),
        }, { quoted: msg });
    }

    const action = String(args?.[0] || '').trim().toUpperCase().replace(/^G/, '');
    if (!action) return render(sock, msg, gid);

    const liftSuspension = () => {
        if (isGroupProtectionSuspended(gid)) setGroupProtectionSuspended(gid, false);
    };

    if (action === '1') {
        liftSuspension();
        const cur = getBotLinkGroupSettings(gid).kickOnApproval;
        setBotLinkGroupSetting(gid, 'kickOnApproval', !cur);
        if (!cur) {
            setBotLinkGroupSetting(gid, 'enabled', true);
            activateGroup(gid, sock);
        }
    } else if (action === '2') {
        liftSuspension();
        const cur = getBotLinkGroupSettings(gid).kickOnNewDevice;
        setBotLinkGroupSetting(gid, 'kickOnNewDevice', !cur);
        if (!cur) {
            setBotLinkGroupSetting(gid, 'enabled', true);
            activateGroup(gid, sock);
        }
    } else if (action === '3') {
        liftSuspension();
        const cur = getBotLinkGroupSettings(gid).enabled;
        setBotLinkGroupSetting(gid, 'enabled', !cur);
        if (!cur) activateGroup(gid, sock);
        else deactivateGroup(gid);
    } else if (action === '4') {
        liftSuspension();
        setGroupAntiLink(gid, !isAntiLinkEnabledForGroup(gid));
    } else if (action === '5') {
        liftSuspension();
        setGroupAntiContact(gid, !isAntiContactEnabledForGroup(gid));
    } else if (action === '6') {
        liftSuspension();
        setGroupAntiSpam(gid, !isAntiSpamEnabledForGroup(gid));
    } else if (action === '7') {
        liftSuspension();
        setGroupAntiStatus(gid, !isAntiStatusEnabledForGroup(gid));
    } else if (action === '8') {
        liftSuspension();
        setGroupJoinGuard(gid, { enabled: !getJoinGuardForGroup(gid).enabled });
    } else if (action === '9') {
        liftSuspension();
        setGroupJoinGuard(gid, { rejectLinkedRequests: !getJoinGuardForGroup(gid).rejectLinkedRequests });
    } else if (action === '10') {
        const suspended = isGroupProtectionSuspended(gid);
        setGroupProtectionSuspended(gid, !suspended);
        if (!suspended) deactivateGroup(gid);
        else if (getBotLinkGroupSettings(gid).enabled) activateGroup(gid, sock);
    } else {
        return render(sock, msg, gid);
    }

    return render(sock, msg, gid);
}

export default { Atheer, execute };
