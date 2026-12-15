// Where a question was used before, and whether the college's repeat rule lets it into this paper now.
// Pure (tested); the rule itself is read from the server in repeatRuleApi.js. The same rule as the server (server/services/questionRepeat.js); the paper being made never blocks its own questions.

export const REPEAT_CHOICES = [
    ['any', 'Any time (questions used least come first)'],
    [30, 'After 30 days'],
    [60, 'After 60 days'],
    [90, 'After 90 days'],
    [120, 'After 120 days'],
    ['never', 'Never (a question is used only once)'],
];


/** Earlier papers that used this question (one entry per paper, newest first), leaving out the paper being made. */
export function usedElsewhere(q, paperId) {
    const seen = new Set();
    return (Array.isArray(q && q.usageHistory) ? q.usageHistory : [])
        .filter(u => u && String(u.paper_id || '') !== String(paperId || ''))
        .sort((a, b) => new Date(b.used_at || 0) - new Date(a.used_at || 0))
        .filter(u => { const k = String(u.paper_id || u.exam_name || u.id); if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * null when the rule lets the question in; otherwise { last, until } - the latest other use and the day it is free again
 * (until = null for "never").
 */
export function repeatBlock(q, rule, paperId, now = new Date()) {
    const days = rule && rule.days;
    if (!days || days === 'any') return null;
    const uses = usedElsewhere(q, paperId);
    if (uses.length === 0) return null;
    const last = uses[0];
    if (days === 'never') return { last, until: null };
    const until = new Date(new Date(last.used_at).getTime() + Number(days) * 86400000);
    return until > now ? { last, until } : null;
}
