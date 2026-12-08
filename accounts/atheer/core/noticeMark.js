const marks = new Map();
const TTL = 15_000;

const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [key, expiresAt] of marks) if (expiresAt <= now) marks.delete(key);
}, 60_000);
sweeper.unref?.();

export function markNoticed(groupId, ...keys) {
    const expiresAt = Date.now() + TTL;
    for (const alias of keys.flat().filter(Boolean)) marks.set(`${String(groupId || '')}|${String(alias)}`, expiresAt);
}

export function wasNoticed(groupId, ...keys) {
    const now = Date.now();
    for (const alias of keys.flat().filter(Boolean)) {
        const key = `${String(groupId || '')}|${String(alias)}`;
        const expiresAt = marks.get(key);
        if (expiresAt > now) return true;
        if (expiresAt) marks.delete(key);
    }
    return false;
}
