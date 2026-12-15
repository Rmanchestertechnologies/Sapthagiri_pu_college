// The papers list: status, order (new on top, exams over at the bottom) and where "Continue" goes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { paperStatus, sortForFolder, firstOpenSubject } from '../src/papers/paperFolders.js';

const now = new Date('2026-12-15T10:00:00');
const e = (id, { examDate = '', percent = 50, updatedAt = '2026-12-01', subjects = [] } = {}) => ({ id, examDate, percent, updatedAt, subjects });

test('status: exam over, ready, unfinished', () => {
    assert.equal(paperStatus(e('a', { examDate: '2026-12-14' }), now), 'over');
    assert.equal(paperStatus(e('b', { examDate: '2026-12-15', percent: 100 }), now), 'ready');
    assert.equal(paperStatus(e('c', { examDate: '2026-12-20' }), now), 'unfinished');
    assert.equal(paperStatus(e('d', { percent: 100 }), now), 'ready');
});

test('newest papers on top, papers whose exam is over at the bottom', () => {
    const list = [
        e('old-exam', { examDate: '2026-11-01', updatedAt: '2026-12-14' }),
        e('new', { updatedAt: '2026-12-14' }),
        e('older', { updatedAt: '2026-12-02' }),
        e('recent-exam', { examDate: '2026-12-10', updatedAt: '2026-11-01' }),
    ];
    assert.deepEqual(sortForFolder(list, now).map(x => x.id), ['new', 'older', 'recent-exam', 'old-exam']);
});

test('Continue goes to the first subject with empty slots', () => {
    const p = e('x', { subjects: [{ name: 'Physics', count: 45, ids: Array(45).fill('q') }, { name: 'Chemistry', count: 45, ids: ['q'] }, { name: 'Botany', count: 45, ids: [] }] });
    assert.equal(firstOpenSubject(p).name, 'Chemistry');
    assert.equal(firstOpenSubject(e('y', { subjects: [{ name: 'Physics', count: 1, ids: ['q'] }] })), null);
});
