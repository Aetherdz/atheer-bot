// ══════════════════════════════════════════════════════════════════════════════
//  وضع.js — مفتاح وضع النخبة (Atheer v2.4.8)
//  - وضع النخبة متوقف: الجميع يستطيع استخدام الأوامر (عدا أوامر النخبة نفسها).
//  - وضع النخبة مفعّل: البوت يتجاهل أوامر غير النخبة تماماً ويرد على النخبة فقط.
//  - .وضع            لعرض الحالة
//  - .وضع on         تشغيل وضع النخبة (النخبة فقط)
//  - .وضع off        فتح الأوامر للجميع
//  التبديل للنخبة والأونر (بما فيهم الأونر الممنوح عبر .اونر) فقط.
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import config from '../../core/config.js';
import { atheerCard, kvRow, statusMark } from '../../core/ui.js';
import { isGrantedOwner, normalizeOwnerId } from '../../core/owners.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.join(__dirname, '../../core/config.js');
const OWNER_NUMBER = config?.owner ? String(config.owner).replace(/\D/g, '') : '';

function readMode() {
    try {
        const content = fs.readFileSync(configPath, 'utf8');
        const match = content.match(/mode:\s*['"](on|off)['"]/);
        return match ? match[1] : 'off';
    } catch {
        return 'off';
    }
}

function writeMode(value) {
    try {
        let content = fs.readFileSync(configPath, 'utf8');
        content = content.replace(/(mode:\s*['"])(on|off)(['"])/, `$1${value}$3`);
        fs.writeFileSync(configPath, content, 'utf8');
        return true;
    } catch {
        return false;
    }
}

const Atheer = {
    command: ['وضع', 'مود', 'mode', 'وضع_النخبة'],
    description: 'تشغيل/إيقاف وضع النخبة: عند التفعيل يتجاهل البوت أوامر غير النخبة',
    elite: 'off',
    group: false,
    prv: false,
    lock: 'off',
};

async function execute({ sock, msg, args = [], sender }) {
    const chat = msg.key.remoteJid;
    const actorIds = [
        msg.key?.participantAlt,
        msg.key?.participant,
        msg.key?.remoteJidAlt,
        sender?.pn,
        sender?.lid,
    ].filter(Boolean);

    const isMainOwner = msg.key?.fromMe === true
        || (OWNER_NUMBER && actorIds.some((id) => normalizeOwnerId(id) === OWNER_NUMBER));
    let isElite = isMainOwner || isGrantedOwner(actorIds);
    if (!isElite) {
        try { isElite = await sock.isElite?.({ id: sender?.pn }); } catch {}
    }

    const arg = String(args[0] || '').trim().toLowerCase();
    const onArgs = ['on', '1', 'تشغيل', 'تفعيل', 'نخبة', 'النخبة'];
    const offArgs = ['off', '0', 'ايقاف', 'إيقاف', 'اطفاء', 'الكل', 'للجميع', 'فتح'];

    if (!arg) {
        const modeOn = readMode() === 'on';
        return sock.sendMessage(chat, {
            text: atheerCard(
                'وضع النخبة.',
                `${kvRow('الحالة', statusMark(modeOn, 'مفعّل — النخبة فقط', 'متوقف — مفتوح للجميع'))}\n` +
                `${kvRow('التشغيل', '.وضع on')}\n` +
                `${kvRow('الإيقاف', '.وضع off')}`
            ),
        }, { quoted: msg });
    }

    if (!isElite) {
        return sock.sendMessage(chat, {
            text: atheerCard('وضع النخبة.', `${kvRow('الصلاحية', 'هذا الأمر للنخبة فقط')}`),
        }, { quoted: msg });
    }

    if (!onArgs.includes(arg) && !offArgs.includes(arg)) {
        return sock.sendMessage(chat, {
            text: atheerCard('وضع النخبة.', `${kvRow('طريقة الاستخدام', '.وضع on أو .وضع off')}`),
        }, { quoted: msg });
    }

    const next = onArgs.includes(arg) ? 'on' : 'off';
    const ok = writeMode(next);
    if (!ok) {
        return sock.sendMessage(chat, {
            text: atheerCard('وضع النخبة.', `${kvRow('الحالة', 'تعذر حفظ الإعداد')}`),
        }, { quoted: msg });
    }

    return sock.sendMessage(chat, {
        text: atheerCard(
            'وضع النخبة.',
            next === 'on'
                ? `${kvRow('الحالة', statusMark(true))}\nالبوت يتجاهل أوامر غير النخبة الآن، ويرد على النخبة فقط.`
                : `${kvRow('الحالة', statusMark(false))}\nالجميع يستطيع استخدام الأوامر الآن (عدا أوامر النخبة).`
        ),
    }, { quoted: msg });
}

export default { Atheer, execute };
