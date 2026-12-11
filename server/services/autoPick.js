/**
 * Auto-pick for the simple paper flow (pure, no database access).
 *
 * Given candidate questions for one subject, chooses `count` questions so that:
 *   1. no question is used twice in the paper - not by id, and not as a copy with the same text stored under another id;
 *   2. questions already in the paper (excludeIds / excludeKeys) are never chosen again;
 *   3. questions that were used in fewer earlier papers come first, so two papers from the same chapter get different
 *      questions (random order among questions used equally often);
 *   4. the questions are spread evenly over the chosen chapters;
 *   5. `numericalCount` of them (JEE) are numerical questions, placed last.
 * Questions with any known fault (keyProblem) or without at least two options (non-numerical) are never chosen.
 */

/** A key that is the same for two copies of one question (spacing, case, punctuation and maths markup ignored). */
function questionKey(q) {
    if (!q) return '';
    const norm = s => String(s == null ? '' : s).toLowerCase().replace(/\\[a-z]+/g, '').replace(/[^a-z0-9]+/g, '');
    const stem = norm(q.questionText || q.question || q.raw_question || '');
    const stmts = Array.isArray(q.statements) ? q.statements.map(s => norm(s && s.text)).join('') : '';
    const opts = [q.opt_a, q.opt_b, q.opt_c, q.opt_d].map(norm).join('|');
    return `${stem.slice(0, 240)}#${stmts.slice(0, 120)}#${opts.slice(0, 160)}`;
}

const idOf = q => String((q && (q._id || q.id || q.questionId)) || '');

function isNumerical(q) {
    const t = String((q && (q.type || q.q_type)) || '').toUpperCase();
    return t.includes('NUMERICAL') || t.includes('INTEGER');
}

const filled = o => String(o == null ? '' : (typeof o === 'object' ? (o.text || o.value || '') : o)).trim().length > 0;
function hasOptions(q) {
    const list = Array.isArray(q.options) && q.options.length ? q.options : [q.opt_a, q.opt_b, q.opt_c, q.opt_d];
    return list.filter(filled).length >= 2;
}

/** Deterministic PRNG when a seed is given (tests), Math.random otherwise. */
function rngFor(seed) {
    if (seed === undefined || seed === null || seed === '') return Math.random;
    let a = 0;
    for (const ch of String(seed)) a = (Math.imul(a ^ ch.charCodeAt(0), 2654435761) + 1) >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Least-used first, random among equals. */
function orderByFreshness(list, rng) {
    return list
        .map(q => ({ q, used: Number(q.usedCount) || 0, r: rng() }))
        .sort((a, b) => a.used - b.used || a.r - b.r)
        .map(x => x.q);
}

/** Takes `n` questions round-robin over the chapters (in the given chapter order). */
function spreadOverChapters(list, n, chapterOrder, rng) {
    if (n <= 0) return [];
    const byChapter = new Map();
    for (const q of list) {
        const ch = String(q.chapter || 'General');
        if (!byChapter.has(ch)) byChapter.set(ch, []);
        byChapter.get(ch).push(q);
    }
    const order = [
        ...chapterOrder.filter(ch => byChapter.has(ch)),
        ...[...byChapter.keys()].filter(ch => !chapterOrder.includes(ch)),
    ];
    const queues = order.map(ch => orderByFreshness(byChapter.get(ch), rng));
    const out = [];
    let progressed = true;
    while (out.length < n && progressed) {
        progressed = false;
        for (const queue of queues) {
            if (out.length >= n) break;
            if (queue.length) { out.push(queue.shift()); progressed = true; }
        }
    }
    return out;
}

function pickQuestions({ candidates = [], count = 0, numericalCount = 0, chapters = [], excludeIds = [], excludeKeys = [], seed } = {}) {
    const rng = rngFor(seed);
    const want = Math.max(0, parseInt(count, 10) || 0);
    const wantNum = Math.min(want, Math.max(0, parseInt(numericalCount, 10) || 0));
    const usedIds = new Set((excludeIds || []).map(String));
    const usedKeys = new Set((excludeKeys || []).filter(Boolean));

    const fresh = [];
    for (const q of candidates) {
        if (!q || q.keyProblem) continue;
        const id = idOf(q);
        if (!id || usedIds.has(id)) continue;
        const key = questionKey(q);
        if (usedKeys.has(key)) continue;
        if (!isNumerical(q) && !hasOptions(q)) continue;
        usedIds.add(id);
        usedKeys.add(key);
        fresh.push(q);
    }

    const numericals = fresh.filter(isNumerical);
    const others = fresh.filter(q => !isNumerical(q));
    const pickedNum = spreadOverChapters(numericals, wantNum, chapters, rng);
    const pickedOther = spreadOverChapters(others, want - wantNum, chapters, rng);

    return {
        questions: [...pickedOther, ...pickedNum],
        requested: want,
        delivered: pickedOther.length + pickedNum.length,
        shortNumerical: Math.max(0, wantNum - pickedNum.length),
        shortOther: Math.max(0, want - wantNum - pickedOther.length),
    };
}

module.exports = { pickQuestions, questionKey, isNumerical };
