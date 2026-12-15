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
        expect(papers.map(p => [p.name, p.source, p.kind])).toEqual([
            ['Grand Test Paper 1', 'CST-04P', 'gt'], ['Grand Test Paper 2', 'CST-05P', 'gt'], ['JEE Main 2026 · Paper 1', 'JEE Main', 'pyq'],
        ]);
        expect(papers[2].exam).toBe('JEE');
        expect(papers[2].reference).toBe('Previous year paper · JEE Main 2026');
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

describe('grand test library: uploads, duplicates and previous-year papers', () => {
    const at = (iso) => ({ created_at: iso });
    const paperAt = (source, iso, { chapter = 'Full Syllabus', exams = ['JEE'], subjects = ['Physics', 'Chemistry', 'Mathematics'], answerShift = 0 } = {}) =>
        subjects.flatMap(subject => Array.from({ length: 25 }, (_, i) => row(source, subject, {
            ...at(iso), exams, chapter, q_type: i >= 20 ? 'numerical' : 'mcq_single',
            correct_option: i >= 20 ? '' : 'ABCD'[(i + answerShift) % 4], num_answer: i >= 20 ? String(i + answerShift) : '',
        })));

    test('one source with several uploads gives one paper per upload', () => {
        const rows = [...paperAt('JEE Main', '2026-12-13T16:20:44Z'), ...paperAt('JEE Main', '2026-12-13T16:56:07Z', { answerShift: 1 })];
        const papers = buildLibrary(rows);
        expect(papers).toHaveLength(2);
        expect(papers.every(p => p.total === 75)).toBe(true);
    });

    test('a paper uploaded in two parts a few seconds apart is one paper', () => {
        const rows = [...paperAt('JEE MAINS', '2026-12-14T05:25:36Z', { subjects: ['Chemistry', 'Mathematics'] }),
            ...paperAt('JEE MAINS', '2026-12-14T05:25:39Z', { subjects: ['Physics'] })];
        const [p] = buildLibrary(rows);
        expect(p.total).toBe(75);
        expect(p.subjects.map(s => s.name)).toEqual(['Physics', 'Chemistry', 'Mathematics']);
    });

    test('the same paper uploaded twice is shown once, even with its subjects in another order', () => {
        const a = paperAt('JEE Main', '2026-12-14T00:58:06Z');
        const b = paperAt('JEE Main', '2026-12-14T00:58:40Z', { subjects: ['Mathematics', 'Physics', 'Chemistry'] });
        expect(buildLibrary([...a, ...b])).toHaveLength(1);
    });

    test('a stray question uploaded on its own next to full papers is not a paper', () => {
        const rows = [row('JEE MAINS', 'Chemistry', at('2026-12-15T09:20:20Z')), ...paperAt('JEE MAINS', '2026-12-15T09:24:13Z')];
        expect(buildLibrary(rows).map(p => p.total)).toEqual([75]);
    });

    test('previous-year papers are told apart from grand tests and named by exam and year', () => {
        const rows = [
            ...paperAt('JEE Main', '2026-12-11T14:35:14Z', { chapter: 'Previous Year Questions' }).map(r => ({ ...r, year: '2026' })),
            ...paperAt('JEE MAINS', '2026-12-15T09:24:13Z', { chapter: 'Previous Year Questions', answerShift: 2 }).map(r => ({ ...r, year: '2025' })),
            ...paperAt('Project Phoenix for Re-NEET-2026_CST-04P', '2026-09-07T06:09:40Z', { exams: ['NEET'], subjects: ['Physics'] }),
        ];
        const papers = buildLibrary(rows);
        const byKind = k => papers.filter(p => p.kind === k).map(p => p.name);
        expect(byKind('gt')).toEqual(['Grand Test Paper 1']);
        expect(byKind('pyq')).toEqual(['JEE Main 2026 · Paper 1', 'JEE Main 2025 · Paper 1']);
        expect(new Set(papers.map(p => p.id)).size).toBe(3);
    });
});
