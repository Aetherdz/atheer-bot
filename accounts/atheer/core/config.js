let prefix = process.env.BOT_PREFIX || '.';

// إعدادات أثير الأساسية (Atheer Config)
// يمكنك تعديل هذا الملف يدوياً أو تشغيل الأمر السريع: npm run setup
const config = {
    botName: 'Atheer',
    version: '2.4.17',

    // ضع رقمك هنا بصيغة دولية بدون + (مثال: 213555000000) أو عبر متغير OWNER_NUMBER
    owner: process.env.OWNER_NUMBER || '',

    defaultPrefix: '.',

    // اختياري: اتركهما فارغين ليطلبهم البوت تلقائياً في التيرمنال عند أول تشغيل
    pairing: {
        phone: process.env.PAIRING_PHONE || '',
        code: process.env.PAIRING_CODE || '',
    },

    botState: {
        bot: "on",
        mode: "off",
    },

    get prefix() {
        return prefix;
    },

    set prefix(newPrefix) {
        if (typeof newPrefix === 'string') {
            prefix = newPrefix;
        }
    },

    allowedGroups: [],

    messages: {
        error: '❌ حدث خطأ أثناء تنفيذ الأمر',
        noPermission: 'ليس لديك صلاحية لاستخدام هذا الأمر',
        groupOnly: 'هذا الأمر متاح فقط في المجموعات',
        ownerOnly: 'هذا الأمر متاح فقط للنخبة',
        notAllowedGroup: 'عذراً، البوت لا يعمل في هذه المجموعة',
    },

    colors: {
        success: '\x1b[38;2;52;211;153m',
        error:   '\x1b[38;2;248;113;113m',
        info:    '\x1b[38;2;56;189;248m',
        warn:    '\x1b[38;2;251;191;36m',
        reset:   '\x1b[0m',
    },
};

export default config;
