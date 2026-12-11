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
});
