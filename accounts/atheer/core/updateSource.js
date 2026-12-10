// ══════════════════════════════════════════════════════════════════════════════
//  updateSource.js — منطق نقّي (بلا شبكة) لاختيار أصل الإصدار الصحيح من GitHub
//  سبب وجوده: أمر .تحديث كان يبني اسم الحزمة تخميناً (atheer-bot-v<tag>.zip)،
//  فأي إصدار يُنشر باسم مختلف (مثل -ready.zip) ينتهي بـ 404 ولا يتحدث البوت.
//  هنا: أسماء مرشحة، اختيار من قائمة الأصول الحقيقية، ومقارنة إصدارات سليمة.
// ══════════════════════════════════════════════════════════════════════════════

export const REPO = 'Aetherdz/atheer-bot';
export const RELEASE_WEB_LATEST = `https://github.com/${REPO}/releases/latest`;
export const RAW_PACKAGE_URL = `https://raw.githubusercontent.com/${REPO}/main/package.json`;
export const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;

/** tag بلا بداية v. */
export function bareVersion(tag) {
    return String(tag || '').trim().replace(/^v/i, '');
}

/** أسماء الحزم المرشحة بالترتيب: الحزمة المصدرية أولاً ثم الجاهزة. */
export function releaseAssetCandidates(tag, ver = bareVersion(tag)) {
    const t = String(tag || '').trim();
    const v = String(ver || bareVersion(t)).trim();
    const names = [];
    const push = (name) => { if (name && !names.includes(name)) names.push(name); };
    if (t) push(`atheer-bot-${t}.zip`);
    push(`atheer-bot-${v}.zip`);
    if (t) push(`atheer-bot-${t}-ready.zip`);
    push(`atheer-bot-${v}-ready.zip`);
    if (t) push(`${t}.zip`);
    return names;
}

/**
 * يختار أفضل أصل من قائمة أصول الإصدار الحقيقية (GitHub API).
 * يفضّل الحزمة المصدرية الخفيفة (node_modules محفوظ في التثبيت) ثم الجاهزة.
 * @param {Array<{name?:string,browser_download_url?:string}>} assets
 */
export function pickReleaseAsset(assets, tag, ver = bareVersion(tag)) {
    const list = (Array.isArray(assets) ? assets : []).filter((a) => a && typeof a.name === 'string');
    if (!list.length) return null;

    const v = String(ver || bareVersion(tag)).trim();
    const t = String(tag || '').trim();
    const preferred = [
        t ? `atheer-bot-${t}.zip` : '',
        `atheer-bot-${v}.zip`,
        t ? `atheer-bot-${t}-ready.zip` : '',
        `atheer-bot-${v}-ready.zip`,
    ].filter(Boolean);

    for (const name of preferred) {
        const hit = list.find((a) => a.name.toLowerCase() === name.toLowerCase());
        if (hit) return { name: hit.name, url: String(hit.browser_download_url || '') };
    }

    // مطابقة مرنة لكن مقيّدة بالنسخة نفسها: لا يجوز سحب حزمة إصدار آخر أبداً.
    if (!v) return null;
    const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const sameVersion = new RegExp(`^(?:atheer-bot-)?v?${escaped}(?:-ready)?\\.zip$`, 'i');
    const matches = list.filter((a) => sameVersion.test(a.name));
    if (!matches.length) return null;
    // الحزمة المصدرية (بلا -ready) أولاً: أصغر وأسرع للتحديث.
    const source = matches.find((a) => !/-ready\.zip$/i.test(a.name));
    const chosen = source || matches[0];
    return { name: chosen.name, url: String(chosen.browser_download_url || '') };
}

export function tagDownloadUrl(tag, name) {
    return `https://github.com/${REPO}/releases/download/${tag}/${name}`;
}

export function latestDownloadUrl(name) {
    return `https://github.com/${REPO}/releases/latest/download/${name}`;
}

/** يقارن نسختين رقميتين: يرجع 1 إذا كانت a أحدث، -1 إذا أقدم، 0 إذا تساوت. */
export function compareVersions(a, b) {
    const split = (value) => {
        const raw = String(value || '').trim().replace(/^v/i, '');
        const [core, suffix = ''] = raw.split(/-(.+)/);
        const nums = core.split('.').map((part) => {
            const digits = String(part).replace(/[^\d]/g, '');
            return digits ? Number(digits) : 0;
        });
        while (nums.length < 3) nums.push(0);
        return { nums, suffix: String(suffix).trim() };
    };
    const left = split(a);
    const right = split(b);
    const len = Math.max(left.nums.length, right.nums.length);
    for (let i = 0; i < len; i++) {
        const x = left.nums[i] || 0;
        const y = right.nums[i] || 0;
        if (x !== y) return x > y ? 1 : -1;
    }
    // النسخة النهائية أحدث من أي لاحقة تجريبية (2.4.32 > 2.4.32-beta).
    if (left.suffix === right.suffix) return 0;
    if (!left.suffix) return 1;
    if (!right.suffix) return -1;
    return left.suffix > right.suffix ? 1 : -1;
}

/** هل latest أحدث فعلاً من local؟ (القديم كان يقارن بـ !== فيُحدّث للأسفل أيضاً) */
export function isNewerVersion(latest, local) {
    if (!bareVersion(latest)) return false;
    return compareVersions(latest, local) > 0;
}

export default {
    REPO,
    RELEASE_WEB_LATEST,
    RAW_PACKAGE_URL,
    RELEASE_API,
    bareVersion,
    releaseAssetCandidates,
    pickReleaseAsset,
    tagDownloadUrl,
    latestDownloadUrl,
    compareVersions,
    isNewerVersion,
};
