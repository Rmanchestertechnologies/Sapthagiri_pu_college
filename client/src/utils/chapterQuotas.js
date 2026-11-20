// Spreads a total number of questions over the chosen chapters so the counts always add up to exactly the total.
// If the teacher has already weighted the chapters (e.g. 10, 5, 5), the same proportions are kept; otherwise it is an even split.
// Rounding uses the largest remainder, so no chapter is pushed up or down by more than one question.

/** @returns {Record<string, number>} */
export function distributeQuotas(chapters, total, current = {}) {
    const list = Array.isArray(chapters) ? chapters : [];
    const target = Math.max(0, Math.floor(Number(total) || 0));
    if (list.length === 0) return {};
    const weights = list.map(ch => Math.max(0, Number(current[ch]) || 0));
    const sum = weights.reduce((a, b) => a + b, 0);
    const shares = sum > 0 ? weights.map(w => (w / sum) * target) : list.map(() => target / list.length);
    const out = shares.map(Math.floor);
    let left = target - out.reduce((a, b) => a + b, 0);
    // hand out what is left to the largest remainders (earlier chapters win ties, like the even split always did)
    const order = shares.map((s, i) => [s - Math.floor(s), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let k = 0; left > 0 && k < order.length; k++, left--) out[order[k][1]] += 1;
    return Object.fromEntries(list.map((ch, i) => [ch, out[i]]));
}
