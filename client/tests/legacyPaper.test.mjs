// Papers made with the old wizard are read as exams of the new screens, in every shape the old wizard saved them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyExam, legacyKind } from '../src/papers/legacyPaper.js';

const ids = (n, p) => Array.from({ length: n }, (_, i) => `${p}${i}`);

test('kind from the exam type, then the title', () => {
    assert.equal(legacyKind({ exam_type: 'NEET_PCB' }), 'NEET');
    assert.equal(legacyKind({ exam_type: 'JEE_PCM' }), 'JEE');
    assert.equal(legacyKind({ exam_type: 'CET' }), 'CET');
    assert.equal(legacyKind({ exam_type: 'ASSIGNMENT' }), 'ASSIGNMENT');
    assert.equal(legacyKind({ exam_type: 'CUSTOM', title: 'ii puc k-cet 1-11-26' }), 'CET');
});

test('sections with ids give the subjects', () => {
    const e = legacyExam({ id: 2, title: '111', exam_type: 'NEET_PCB', questions: [...ids(2, 'p'), ...ids(3, 'c')],
        sections: [{ subject: 'Physics', questions: ids(2, 'p') }, { subject: 'Chemistry', questions: ids(3, 'c') }, { subject: 'Botany', questions: [] }] });
    assert.equal(e.kind, 'NEET');
    assert.deepEqual(e.subjects.map(s => [s.name, s.count, s.ids.length]), [['Physics', 2, 2], ['Chemistry', 3, 3]]);
    assert.equal(e.percent, 100);
    assert.equal(e.legacy, true);
});

test('empty sections: grouped by each question\'s own subject, ids from _id, id or questionId', () => {
    const e = legacyExam({ id: 11, title: 'Grand', exam_type: 'NEET', subject: 'Physics • Chemistry',
        questions: [{ _id: 'a', subject: 'Physics' }, { id: 'b', subject: 'Chemistry' }, { questionId: 'c', subject: 'Physics' }],
        sections: [{ subject: 'Physics', questions: [] }] });
    assert.deepEqual(e.subjects.map(s => [s.name, s.ids]), [['Physics', ['a', 'c']], ['Chemistry', ['b']]]);
});

test('questions only in questionObjects; paper subject as the fallback', () => {
    const e = legacyExam({ id: 5, title: 'x', subject: 'Botany', questions: [], questionObjects: [{ id: 'q1' }, { id: 'q2' }] });
    assert.deepEqual(e.subjects.map(s => [s.name, s.ids]), [['Botany', ['q1', 'q2']]]);
    assert.equal(e.kind, 'ASSIGNMENT');
});

test('JEE: numerical questions counted per subject', () => {
    const e = legacyExam({ id: 6, exam_type: 'JEE', questions: [{ id: 'm1', subject: 'Mathematics', type: 'MCQ' }, { id: 'm2', subject: 'Mathematics', type: 'NUMERICAL' }] });
    assert.equal(e.subjects[0].numerical, 1);
});

test('a paper with no questions is left out', () => {
    assert.equal(legacyExam({ id: 3, title: 'Test Paper', questions: [], sections: [{ subject: 'Physics', questions: [] }] }), null);
});
