// Arithmetic of the "how many of each type / difficulty" panel (pure, tested).

export const countTotal = (counts) => Object.values(counts || {}).reduce((a, b) => a + (Number(b) || 0), 0);

/** Splits `room` slots 30 / 50 / 20 % over easy / medium / hard (whole numbers that add up to room). */
export function balancedLevels(room) {
    const easy = Math.round(room * 0.3);
    const hard = Math.round(room * 0.2);
    return { easy, medium: Math.max(0, room - easy - hard), hard };
}

/** True when the numbers asked for do not fit in the empty slots (auto-fill is then disabled). */
export function mixTooBig({ typesOn, typeCounts, levelsOn, levelCounts, roomOther, roomAll }) {
    return (typesOn && countTotal(typeCounts) > roomOther) || (levelsOn && countTotal(levelCounts) > roomAll);
}

/** Splits `total` into whole numbers in proportion to `weights` (largest remainder; they add up to total). */
export function shareCounts(total, weights) {
    const t = Math.max(0, Math.round(Number(total) || 0));
    const w = weights.map(x => Math.max(0, Number(x) || 0));
    const sum = w.reduce((a, b) => a + b, 0);
    if (!sum || !t) return w.map(() => 0);
    const raw = w.map(x => (t * x) / sum);
    const out = raw.map(Math.floor);
    let left = t - out.reduce((a, b) => a + b, 0);
    raw.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i]) => { if (left > 0 && w[i] > 0) { out[i] += 1; left -= 1; } });
    return out;
}

/**
 * "How many from each chapter": one auto-fill request per chapter given a number. The numerical slots and the type /
 * difficulty numbers are shared over those chapters in proportion to their numbers (never more numericals than a chapter's
 * own number). chapterCounts {chapter: n}; returns [{ chapter, count, numericalCount, typeCounts, levelCounts }].
 */
export function planChapterFill({ chapters, chapterCounts, numericalCount = 0, typeCounts = null, levelCounts = null }) {
    const list = chapters.map(ch => [ch, Math.max(0, Math.round(Number(chapterCounts?.[ch]) || 0))]).filter(([, n]) => n > 0);
    const counts = list.map(([, n]) => n);
    const total = counts.reduce((a, b) => a + b, 0);
    const nums = shareCounts(Math.min(numericalCount, total), counts).map((x, i) => Math.min(x, counts[i]));
    const others = counts.map((n, i) => n - nums[i]);
    const split = (map, weights) => {
        if (!map) return list.map(() => null);
        const per = list.map(() => ({}));
        Object.entries(map).forEach(([k, n]) => shareCounts(n, weights).forEach((x, i) => { if (x > 0) per[i][k] = x; }));
        return per;
    };
    const types = split(typeCounts, others);
    const levels = split(levelCounts, counts);
    return list.map(([chapter, count], i) => ({ chapter, count, numericalCount: nums[i], typeCounts: types[i], levelCounts: levels[i] }));
}
