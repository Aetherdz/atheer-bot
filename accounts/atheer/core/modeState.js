// ══════════════════════════════════════════════════════════════════════════════
//  modeState.js — قراءة مباشرة وحقيقية لمفتاحي «وضع النخبة» و«البوت» من config.js
//  لا تعتمد على أي كاش، فلا تتأخر استجابة الوضع بعد .وضع on/off إطلاقاً.
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.join(__dirname, 'config.js');

/** يقرأ قيمة on/off مباشرة من ملف الإعدادات (بدون كاش). */
export function readConfigFlag(key, fallback = 'off') {
    try {
        const content = fs.readFileSync(configPath, 'utf8');
        const match = content.match(new RegExp(`${key}:\\s*['"](on|off)['"]`));
        return match ? match[1] : fallback;
    } catch {
        return fallback;
    }
}

/** هل وضع النخبة مفعّل الآن؟ (on = البوت يتجاهل غير النخبة بصمت) */
export function isEliteModeOn() {
    return readConfigFlag('mode', 'off') === 'on';
}

/** هل البوت يعمل؟ (off = يتجاهل كل الأوامر) */
export function isBotEnabled() {
    return readConfigFlag('bot', 'on') !== 'off';
}

export default { readConfigFlag, isEliteModeOn, isBotEnabled };
