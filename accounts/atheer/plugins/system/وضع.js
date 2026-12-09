// ══════════════════════════════════════════════════════════════════════════════
//  وضع.js — مفتاح وضع النخبة (Atheer v2.4.9)
//  - وضع النخبة متوقف: الجميع يستطيع استخدام الأوامر (عدا أوامر النخبة نفسها).
//  - وضع النخبة مفعّل: البوت يتجاهل أوامر أي شخص غير النخبة أو الأونر تماماً ويرد عليهما فقط.
//  - .وضع            لعرض الحالة
//  - .وضع on         تشغيل وضع النخبة (النخبة فقط)
//  - .وضع off        فتح الأوامر للجميع
//  التبديل للنخبة والأونر (بما فيهم الأونر الممنوح عبر .اونر) فقط.
// ══════════════════════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import config from '../../core/config.js';
import { atheerCard, kvRow, statusMark, sendInteractiveCard, quickButton } from '../../core/ui.js';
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
    const prefix = config.prefix || '.';
    const actorIds = [
        msg.key?.participantAlt,
        msg.key?.participant,
        msg.key?.participantPn,
        msg.key?.remoteJidAlt,
        msg.key?.remoteJidPn,
        sender?.pn,
        sender?.lid,
    ].filter(Boolean);

    const isMainOwner = msg.key?.fromMe === true
        || (OWNER_NUMBER && actorIds.some((id) => normalizeOwnerId(id) === OWNER_NUMBER));
    let isElite = isMainOwner || isGrantedOwner(actorIds);
    if (!isElite) {
        // الـ lid أولاً ثم الرقم: بعض الأعضاء لا يظهر رقمهم إطلاقاً.
        const lidId = actorIds.find((id) => String(id).endsWith('@lid'));
        const pnId = [sender?.pn, ...actorIds].find((id) => id && String(id).endsWith('@s.whatsapp.net'));
        for (const candidate of [lidId, pnId].filter(Boolean)) {
            try {
                if (await sock.isElite?.({ id: candidate })) { isElite = true; break; }
            } catch {}
        }
    }

    const arg = String(args[0] || '').trim().toLowerCase();
    const onArgs = ['on', '1', 'تشغيل', 'تفعيل', 'نخبة', 'النخبة'];
    const offArgs = ['off', '0', 'ايقاف', 'إيقاف', 'اطفاء', 'الكل', 'للجميع', 'فتح'];

    const statusCard = (modeOn) => sendInteractiveCard(sock, chat, {
        title: 'وضع النخبة.',
        body:
            `${kvRow('الـحـالـة', statusMark(modeOn, 'مفعّل — النخبة والأونر فقط', 'متوقف — الجميع يستطيع الأوامر'))}\n` +
            (modeOn
                ? 'البوت يتجاهل أوامر أي شخص غير النخبة أو الأونر، في القروبات والخاص، بصمت تام بلا أي رد.'
                : 'كل من في القروب أو الخاص يستطيع استخدام الأوامر الآن.'),
        buttons: modeOn
            ? [
                quickButton('فتح الأوامر للجميع', `${prefix}مود off`),
                quickButton('تحديث الحالة', `${prefix}مود`),
            ]
            : [
                quickButton('تفعيل وضع النخبة', `${prefix}مود on`),
                quickButton('تحديث الحالة', `${prefix}مود`),
            ],
        fallbackHint: modeOn
            ? `\`${prefix}مود off\` لفتح الأوامر للجميع`
            : `\`${prefix}مود on\` لقصر الأوامر على النخبة والأونر`,
        quoted: msg,
    });

    if (!arg) return statusCard(readMode() === 'on');

    if (!isElite) {
        return sock.sendMessage(chat, {
            text: atheerCard('وضع النخبة.', `${kvRow('الصلاحية', 'هذا الأمر للنخبة والأونر فقط')}`),
        }, { quoted: msg });
    }

    if (!onArgs.includes(arg) && !offArgs.includes(arg)) {
        return sendInteractiveCard(sock, chat, {
            title: 'وضع النخبة.',
            body: `${kvRow('الاستخدام', `\`${prefix}مود on\` تفعيل · \`${prefix}مود off\` فتح للجميع`)}`,
            buttons: [quickButton('عرض الحالة', `${prefix}مود`)],
            fallbackHint: `\`${prefix}مود\` لعرض الحالة`,
            quoted: msg,
        });
    }

    const next = onArgs.includes(arg) ? 'on' : 'off';
    const ok = writeMode(next);
    if (!ok || readMode() !== next) {
        return sock.sendMessage(chat, {
            text: atheerCard('وضع النخبة.', `${kvRow('الحالة', 'تعذر حفظ الإعداد، تحقق من صلاحية ملف config.js')}`),
        }, { quoted: msg });
    }

    return statusCard(next === 'on');
}

export default { Atheer, execute };
