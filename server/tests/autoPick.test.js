const { pickQuestions, questionKey } = require('../services/autoPick');

const mk = (id, chapter, extra = {}) => ({
    _id: id, chapter, type: 'MCQ', questionText: `Question ${id} text`,
    opt_a: 'one', opt_b: 'two', opt_c: 'three', opt_d: 'four', usedCount: 0, ...extra,
});

describe('autoPick.pickQuestions', () => {
    test('never returns the same question twice, even as a copy under another id', () => {
        const a = mk('a', 'Ch1');
        const copy = { ...mk('a-copy', 'Ch1'), questionText: '  QUESTION a TEXT ' };
        const res = pickQuestions({ candidates: [a, copy, mk('b', 'Ch1')], count: 3, seed: 1 });
        expect(res.questions.map(q => q._id)).toContain('b');
        expect(res.delivered).toBe(2);
        expect(new Set(res.questions.map(questionKey)).size).toBe(2);
    });

    test('skips questions already in the paper (by id and by text)', () => {
        const res = pickQuestions({
            candidates: [mk('a', 'Ch1'), mk('b', 'Ch1'), mk('c', 'Ch1')],
            count: 3, excludeIds: ['a'], excludeKeys: [questionKey(mk('b', 'Ch1'))], seed: 2,
        });
        expect(res.questions.map(q => q._id)).toEqual(['c']);
        expect(res.shortOther).toBe(2);
    });

    test('prefers questions used in fewer earlier papers', () => {
        const cands = [mk('old1', 'Ch1', { usedCount: 3 }), mk('new1', 'Ch1'), mk('old2', 'Ch1', { usedCount: 1 }), mk('new2', 'Ch1')];
        const res = pickQuestions({ candidates: cands, count: 2, seed: 3 });
        expect(res.questions.map(q => q._id).sort()).toEqual(['new1', 'new2']);
    });

    test('spreads questions over the chosen chapters', () => {
        const cands = [...'abcdef'].map(x => mk(`1${x}`, 'Ch1')).concat([...'abcdef'].map(x => mk(`2${x}`, 'Ch2')));
        const res = pickQuestions({ candidates: cands, count: 6, chapters: ['Ch1', 'Ch2'], seed: 4 });
        const per = res.questions.reduce((m, q) => ({ ...m, [q.chapter]: (m[q.chapter] || 0) + 1 }), {});
        expect(per).toEqual({ Ch1: 3, Ch2: 3 });
    });

    test('JEE numericals come last and count separately', () => {
        const cands = [mk('m1', 'Ch1'), mk('m2', 'Ch1'), mk('m3', 'Ch1'),
            { ...mk('n1', 'Ch1'), type: 'NUMERICAL', opt_a: '', opt_b: '', opt_c: '', opt_d: '' },
            { ...mk('n2', 'Ch1'), type: 'NUMERICAL', opt_a: '', opt_b: '', opt_c: '', opt_d: '' }];
        const res = pickQuestions({ candidates: cands, count: 4, numericalCount: 2, seed: 5 });
        expect(res.questions.slice(-2).every(q => q.type === 'NUMERICAL')).toBe(true);
        expect(res.questions.slice(0, 2).every(q => q.type === 'MCQ')).toBe(true);
    });

    test('never picks faulty questions or MCQs without options', () => {
        const res = pickQuestions({
            candidates: [mk('bad', 'Ch1', { keyProblem: 'STATEMENTS_MISSING' }), mk('noopt', 'Ch1', { opt_a: '', opt_b: '', opt_c: '', opt_d: '' }), mk('ok', 'Ch1')],
            count: 3, seed: 6,
        });
        expect(res.questions.map(q => q._id)).toEqual(['ok']);
    });

    test('two papers from the same chapter share nothing while the bank has enough fresh questions', () => {
        const bank = Array.from({ length: 40 }, (_, i) => mk(`q${i}`, 'Ch1'));
        const first = pickQuestions({ candidates: bank, count: 15 });
        // the first paper's questions are now "used once"
        const usedIds = new Set(first.questions.map(q => q._id));
        const bankAfter = bank.map(q => (usedIds.has(q._id) ? { ...q, usedCount: 1 } : q));
        const second = pickQuestions({ candidates: bankAfter, count: 15 });
        expect(second.questions.some(q => usedIds.has(q._id))).toBe(false);
    });

    // a mixed bank: 10 of each type x level
    const mixedBank = () => {
        const out = [];
        let n = 0;
        for (const type of ['MCQ', 'STATEMENT_BASED', 'ASSERTION_REASON', 'MATCH_FOLLOWING', 'DIAGRAM_BASED'])
            for (const level of ['easy', 'medium', 'hard'])
                for (let i = 0; i < 4; i++) { n += 1; out.push(mk(`${type}-${level}-${i}`, i % 2 ? 'Ch1' : 'Ch2', { type, level, questionText: `Q number ${n}` })); }
        return out;
    };
    const tally = (list, f) => list.reduce((m, q) => ({ ...m, [f(q)]: (m[f(q)] || 0) + 1 }), {});

    test('gives exactly the number of each question type asked for; the rest are of the other types', () => {
        // reported 2026-12-16: asking for 3 assertion-reason gave more than 3 (the open slots took them too)
        for (const seed of [7, 8, 9, 10, 11]) {
            const res = pickQuestions({ candidates: mixedBank(), count: 12, typeCounts: { ASSERTION_REASON: 3, MATCH_FOLLOWING: 2 }, seed });
            const t = tally(res.questions, q => q.type);
            expect(res.delivered).toBe(12);
            expect(t.ASSERTION_REASON).toBe(3);
            expect(t.MATCH_FOLLOWING).toBe(2);
            expect(res.shortByType).toEqual({});
        }
    });

    test('a type asked for that runs short is not made up by the open slots', () => {
        const res = pickQuestions({ candidates: mixedBank(), count: 20, typeCounts: { MATCH_FOLLOWING: 15 }, seed: 3 });
        expect(tally(res.questions, q => q.type).MATCH_FOLLOWING).toBe(12); // all 12 there are, no more
    });

    test('when every slot is given a type, the paper has exactly that mix', () => {
        const res = pickQuestions({ candidates: mixedBank(), count: 10, typeCounts: { MCQ: 4, STATEMENT_BASED: 3, DIAGRAM_BASED: 3 }, seed: 8 });
        expect(tally(res.questions, q => q.type)).toEqual({ MCQ: 4, STATEMENT_BASED: 3, DIAGRAM_BASED: 3 });
    });

    test('gives exactly the difficulty mix asked for', () => {
        const res = pickQuestions({ candidates: mixedBank(), count: 12, levelCounts: { easy: 2, medium: 4, hard: 6 }, seed: 9 });
        expect(tally(res.questions, q => q.level)).toEqual({ easy: 2, medium: 4, hard: 6 });
    });

    test('type mix and difficulty mix together', () => {
        const res = pickQuestions({ candidates: mixedBank(), count: 10, typeCounts: { ASSERTION_REASON: 4, MCQ: 6 }, levelCounts: { hard: 5, easy: 5 }, seed: 10 });
        expect(tally(res.questions, q => q.type)).toEqual({ ASSERTION_REASON: 4, MCQ: 6 });
        expect(tally(res.questions, q => q.level)).toEqual({ hard: 5, easy: 5 });
    });

    test('says how many of a type or level could not be found', () => {
        const res = pickQuestions({ candidates: mixedBank(), count: 20, typeCounts: { MATCH_FOLLOWING: 15 }, seed: 11 });
        expect(res.shortByType.MATCH_FOLLOWING).toBe(3); // only 12 match questions exist
        const hard = pickQuestions({ candidates: mixedBank(), count: 30, levelCounts: { hard: 25 }, seed: 11 });
        expect(hard.shortByLevel.hard).toBe(5); // only 20 hard questions exist
        expect(new Set(res.questions.map(q => q._id)).size).toBe(res.questions.length);
    });

    test('numericals stay last and difficulty counts include them', () => {
        const num = (id, level) => ({ ...mk(id, 'Ch1'), type: 'NUMERICAL', level, questionText: 'num ' + id, opt_a: '', opt_b: '', opt_c: '', opt_d: '' });
        const cands = [...mixedBank(), num('n1', 'hard'), num('n2', 'hard'), num('n3', 'easy')];
        const res = pickQuestions({ candidates: cands, count: 6, numericalCount: 2, levelCounts: { hard: 6 }, seed: 12 });
        expect(res.questions.slice(-2).map(q => q._id).sort()).toEqual(['n1', 'n2']);
        expect(res.questions.every(q => q.level === 'hard')).toBe(true);
    });

    test('a rare type asked for is not crowded out when every difficulty slot is given a number', () => {
        // many medium MCQs come first; the only assertion-reason question is also medium
        const mcqs = Array.from({ length: 30 }, (_, i) => mk('m' + i, 'Ch1', { level: i % 3 === 0 ? 'hard' : i % 3 === 1 ? 'easy' : 'medium', questionText: 'mcq ' + i }));
        const ar = mk('ar', 'Ch1', { type: 'ASSERTION_REASON', level: 'medium', questionText: 'the only AR' });
        const res = pickQuestions({ candidates: [...mcqs, ar], count: 9, typeCounts: { ASSERTION_REASON: 1 }, levelCounts: { easy: 3, medium: 3, hard: 3 }, seed: 13 });
        expect(res.questions.map(q => q._id)).toContain('ar');
        expect(res.shortByType).toEqual({});
        expect(res.shortByLevel).toEqual({});
    });
});
