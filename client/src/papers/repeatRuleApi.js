// Reads the college's repeat rule (set by the admin on the System page), kept for 30 seconds.
import api from '../api';

let ruleCache = null;
export async function fetchRepeatRule() {
    if (ruleCache && Date.now() - ruleCache.at < 30000) return ruleCache.rule;
    try {
        const r = await api.get('/api/questions/repeat-rule');
        ruleCache = { at: Date.now(), rule: r.data || { days: 'never' } };
    } catch {
        ruleCache = { at: Date.now(), rule: { days: 'never' } };
    }
    return ruleCache.rule;
}
export function forgetRepeatRule() { ruleCache = null; }
