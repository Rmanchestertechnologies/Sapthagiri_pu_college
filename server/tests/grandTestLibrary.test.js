const { buildLibrary, referenceOf } = require('../services/grandTestLibrary');

let n = 0;
const row = (source, subject, extra = {}) => {
    n += 1;
    return { id: `q${n}`, source, subject, q_type: 'mcq_single', exams: ['NEET'], marks: '4', neg_marks: '1', year: '2026', created_at: '2026-09-07T06:00:00Z', ...extra };
};

describe('grand test library', () => {
    test('one paper per source, numbered in the order the papers were added', () => {
        const rows = [
            row('JEE Main', 'Physics', { exams: ['JEE'], created_at: '2026-12-11T00:00:00Z' }),
            row('CST-04P', 'Physics', { created_at: '2026-09-07T06:00:00Z' }),
            row('CST-05P', 'Physics', { created_at: '2026-09-07T08:00:00Z' }),
        ];
        const papers = buildLibrary(rows);
        expect(papers.map(p => [p.name, p.source])).toEqual([
            ['Grand Test Paper 1', 'CST-04P'], ['Grand Test Paper 2', 'CST-05P'], ['Grand Test Paper 3', 'JEE Main'],
        ]);
        expect(papers[2].exam).toBe('JEE');
        expect(papers[2].reference).toBe('JEE Main 2026');
    });

    test('subjects in the exam order, stored order kept inside a subject, JEE numericals last', () => {
        const rows = [
            row('J', 'Mathematics', { exams: ['JEE'], id: 'm1' }),
            row('J', 'Physics', { exams: ['JEE'], id: 'p-num', q_type: 'numerical' }),
            row('J', 'Physics', { exams: ['JEE'], id: 'p1' }),
            row('J', 'Chemistry', { exams: ['JEE'], id: 'c1' }),
            row('J', 'Physics', { exams: ['JEE'], id: 'p2' }),
        ];
        const [p] = buildLibrary(rows);
        expect(p.subjects.map(s => s.name)).toEqual(['Physics', 'Chemistry', 'Mathematics']);
        expect(p.subjects[0].ids).toEqual(['p1', 'p2', 'p-num']);
        expect(p.subjects[0].numerical).toBe(1);
    });

    test('marks, duration and missing questions against the official pattern', () => {
        const rows = [
            ...Array.from({ length: 45 }, () => row('N', 'Physics')),
            ...Array.from({ length: 43 }, () => row('N', 'Chemistry')),
            ...Array.from({ length: 90 }, () => row('N', 'Biology')),
        ];
        const [p] = buildLibrary(rows);
        expect(p.exam).toBe('NEET');
        expect(p.total).toBe(178);
        expect(p.expectedTotal).toBe(180);
        expect(p.totalMarks).toBe(712);
        expect(p.duration).toBe(180);
        expect(p.subjects.every(s => s.marks === 4 && s.negative === 1)).toBe(true);
        expect(p.missing).toEqual([{ subject: 'Chemistry', have: 43, expected: 45 }]);
    });

    test('rows without a source are not a paper; the reference reads well', () => {
        expect(buildLibrary([{ id: 'x', subject: 'Physics' }])).toEqual([]);
        expect(referenceOf('Project Phoenix for Re-NEET-2026_CST-04P', '2026')).toBe('Project Phoenix for Re-NEET-2026 · CST-04P');
    });
});
