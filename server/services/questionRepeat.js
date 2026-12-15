/**
 * When may a question be used again in another paper? One rule for the whole college, set by the admin (System page):
 *   'any'  - any time (auto-fill still prefers questions used least)
 *   30 / 60 / 90 / 120 - not until that many days after it was last used in another paper
 *   'never' - never again once it has been used in a paper
 * Stored in public.app_settings (key 'question_repeat'). A paper never blocks its own questions (re-saving or re-opening a
 * paper records its questions as used by that same paper).
 */
const KEY = 'question_repeat';
const CHOICES = ['any', 30, 60, 90, 120, 'never'];
const DEFAULT_RULE = { days: 'never' };
const TTL_MS = 30 * 1000;

let cache = null; // { at, rule }
let tableReady = false;
const pool = () => require('../config/postgres');

/** A stored or sent value made safe: one of CHOICES. */
function normalizeDays(v) {
    if (v === 'any' || v === 'never') return v;
    const n = Number(v);
    return CHOICES.includes(n) ? n : DEFAULT_RULE.days;
}

async function ensureTable() {
    if (tableReady) return;
    await pool().query(`CREATE TABLE IF NOT EXISTS public.app_settings (
        key text PRIMARY KEY,
        value jsonb NOT NULL DEFAULT '{}'::jsonb,
        updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    tableReady = true;
}

async function getRule({ force = false } = {}) {
    if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.rule;
    try {
        await ensureTable();
        const r = await pool().query('SELECT value, updated_at FROM public.app_settings WHERE key = $1', [KEY]);
        const rule = r.rows[0] ? { days: normalizeDays(r.rows[0].value && r.rows[0].value.days), updatedAt: r.rows[0].updated_at } : { ...DEFAULT_RULE };
        cache = { at: Date.now(), rule };
        return rule;
    } catch (e) {
        return cache ? cache.rule : { ...DEFAULT_RULE };
    }
}

async function setRule(days) {
    const value = { days: normalizeDays(days) };
    await ensureTable();
    await pool().query(`INSERT INTO public.app_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [KEY, JSON.stringify(value)]);
    cache = null;
    return getRule({ force: true });
}

/**
 * Of these question ids, the ones the rule does not allow in this paper now (used in ANOTHER paper within the rule's
 * days, or ever when the rule is 'never'). Never throws: if usage cannot be read, nothing is blocked.
 */
async function blockedIds(ids, { paperId = null, rule = null } = {}) {
    const r = rule || await getRule();
    const valid = (ids || []).map(String).filter(x => /^[0-9a-f-]{36}$/i.test(x));
    if (r.days === 'any' || valid.length === 0) return new Set();
    try {
        const days = r.days === 'never' ? null : Number(r.days);
        const res = await pool().query(`
            SELECT DISTINCT question_id::text AS id FROM public.question_usage
            WHERE question_id = ANY($1::uuid[])
              AND ($2::text IS NULL OR paper_id IS DISTINCT FROM $2::text)
              AND ($3::int IS NULL OR used_at > now() - make_interval(days => $3::int))`, [valid, paperId ? String(paperId) : null, days]);
        return new Set(res.rows.map(x => x.id));
    } catch (e) {
        return new Set();
    }
}

module.exports = { getRule, setRule, blockedIds, normalizeDays, CHOICES };
