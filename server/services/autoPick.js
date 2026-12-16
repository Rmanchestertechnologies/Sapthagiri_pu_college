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

/** Question types a teacher can ask for by number (numericals are counted separately, see numericalCount). */
const TYPES = ['MCQ', 'STATEMENT_BASED', 'ASSERTION_REASON', 'MATCH_FOLLOWING', 'DIAGRAM_BASED'];
const LEVELS = ['easy', 'medium', 'hard'];

/** The type used for counting: true/false and anything unknown count as a normal MCQ. */
function typeOf(q) {
    if (isNumerical(q)) return 'NUMERICAL';
    const t = String((q && q.type) || '').toUpperCase();
    return TYPES.includes(t) ? t : 'MCQ';
}
function levelOf(q) {
    const l = String((q && q.level) || '').toLowerCase();
    return LEVELS.includes(l) ? l : 'medium';
}

/** Cleans a {key: number} map to whole numbers >= 0 for the allowed keys only. */
function cleanCounts(map, keys) {
    const out = {};
    if (!map || typeof map !== 'object') return out;
    for (const k of keys) {
        const raw = map[k] !== undefined ? map[k] : map[k.toLowerCase()];
        const n = Math.max(0, parseInt(raw, 10) || 0);
        if (n > 0) out[k] = n;
    }
    return out;
}
const sum = o => Object.values(o).reduce((a, b) => a + b, 0);

/**
 * typeCounts  {MCQ: 10, ASSERTION_REASON: 5, ...} - exactly how many of each type among the non-numerical questions; the
 *             rest (count - numericalCount - total of typeCounts) is of the types NOT asked for by number, so a type asked
 *             for never comes more often than asked (when every type is given a number, the rest may be any type).
 * levelCounts {easy: 5, medium: 10, hard: 10} - how many of each difficulty among all the questions; the rest may be any level.
 */
function pickQuestions({ candidates = [], count = 0, numericalCount = 0, chapters = [], excludeIds = [], excludeKeys = [], typeCounts, levelCounts, seed } = {}) {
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

    // slots still open, per type and per level ("any" = no particular type / level asked for)
    const typeLeft = cleanCounts(typeCounts, TYPES);
    let typeTotal = sum(typeLeft);
    // more asked for than there are slots: trim from the last type so the numbers fit
    for (const k of [...TYPES].reverse()) {
        if (typeTotal <= want - wantNum) break;
        if (!typeLeft[k]) continue;
        const cut = Math.min(typeLeft[k], typeTotal - (want - wantNum));
        typeLeft[k] -= cut; typeTotal -= cut;
    }
    const levelLeft = cleanCounts(levelCounts, LEVELS);
    let levelTotal = sum(levelLeft);
    for (const k of [...LEVELS].reverse()) {
        if (levelTotal <= want) break;
        if (!levelLeft[k]) continue;
        const cut = Math.min(levelLeft[k], levelTotal - want);
        levelLeft[k] -= cut; levelTotal -= cut;
    }
    const typeAsked = { ...typeLeft };
    const levelAsked = { ...levelLeft };
    let anyType = want - wantNum - typeTotal;
    let anyLevel = want - levelTotal;
    let numLeft = wantNum;
    // the open slots never take a type asked for by number (the teacher gets exactly that many), unless every type was
    const restExcludes = (t) => typeAsked[t] !== undefined && Object.keys(typeAsked).length < TYPES.length;

    // Takes q if a type slot and a level slot are open for it (a slot asked for by name is used before an "any" slot).
    const take = (q) => {
        const t = typeOf(q);
        const l = levelOf(q);
        let typeSlot;
        if (t === 'NUMERICAL') typeSlot = numLeft > 0 ? 'num' : null;
        else typeSlot = typeLeft[t] > 0 ? t : (anyType > 0 && !restExcludes(t) ? 'any' : null);
        if (!typeSlot) return false;
        const levelSlot = levelLeft[l] > 0 ? l : (anyLevel > 0 ? 'any' : null);
        if (!levelSlot) return false;
        if (typeSlot === 'num') numLeft -= 1; else if (typeSlot === 'any') anyType -= 1; else typeLeft[typeSlot] -= 1;
        if (levelSlot === 'any') anyLevel -= 1; else levelLeft[levelSlot] -= 1;
        return true;
    };

    const numericals = spreadOverChapters(fresh.filter(isNumerical), Infinity, chapters, rng);
    const others = spreadOverChapters(fresh.filter(q => !isNumerical(q)), Infinity, chapters, rng);
    const pickedNum = [];
    const pickedOther = [];
    const chosen = new Set();
    // only = 'type': questions of a type asked for by number; 'level': of a difficulty asked for; 'all': any question
    const run = (list, into, only) => {
        for (const q of list) {
            if (chosen.has(q)) continue;
            if (only === 'type' && !(typeLeft[typeOf(q)] > 0)) continue;
            if (only === 'level' && !(levelLeft[levelOf(q)] > 0)) continue;
            if (take(q)) { chosen.add(q); into.push(q); }
        }
    };
    // The scarce ones choose first: a type asked for by number (e.g. assertion-reason) before a difficulty asked for, and
    // both before everything else - otherwise common questions could take the difficulty slots a rare type needs.
    run(numericals, pickedNum, 'level');
    run(numericals, pickedNum, 'all');
    run(others, pickedOther, 'type');
    run(others, pickedOther, 'level');
    run(others, pickedOther, 'all');

    const shortByType = {};
    for (const k of Object.keys(typeAsked)) if (typeLeft[k] > 0) shortByType[k] = typeLeft[k];
    const shortByLevel = {};
    for (const k of Object.keys(levelAsked)) if (levelLeft[k] > 0) shortByLevel[k] = levelLeft[k];

    return {
        questions: [...pickedOther, ...pickedNum],
        requested: want,
        delivered: pickedOther.length + pickedNum.length,
        shortNumerical: Math.max(0, wantNum - pickedNum.length),
        shortOther: Math.max(0, want - wantNum - pickedOther.length),
        shortByType,
        shortByLevel,
    };
}

module.exports = { pickQuestions, questionKey, isNumerical, typeOf, levelOf, TYPES, LEVELS };
