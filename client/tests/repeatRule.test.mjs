// The repeat rule: which earlier papers count, and until when a question is blocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { usedElsewhere, repeatBlock } from '../src/papers/repeatRule.js';

const now = new Date('2026-12-15T10:00:00Z');
const q = { usageHistory: [
    { paper_id: 'this', exam_name: 'This paper', used_at: '2026-12-14T10:00:00Z' },
    { paper_id: 'p1', exam_name: 'NEET Test 1', used_at: '2026-11-20T10:00:00Z' },
    { paper_id: 'p1', exam_name: 'NEET Test 1', used_at: '2026-11-21T10:00:00Z' },
    { paper_id: 'p0', exam_name: 'JEE Test', used_at: '2026-08-01T10:00:00Z' },
] };

test('earlier papers: one entry each, newest first, the paper being made left out', () => {
    assert.deepEqual(usedElsewhere(q, 'this').map(u => u.paper_id), ['p1', 'p0']);
    assert.deepEqual(usedElsewhere({}, 'x'), []);
});

test('the rule blocks until the days have passed since the last other use', () => {
    assert.equal(repeatBlock(q, { days: 'any' }, 'this', now), null);
    const b30 = repeatBlock(q, { days: 30 }, 'this', now);
    assert.equal(b30.last.paper_id, 'p1');
    assert.equal(b30.until.toISOString().slice(0, 10), '2026-12-21');
    assert.equal(repeatBlock(q, { days: 30 }, 'this', new Date('2026-12-22T10:00:00Z')), null);
    assert.equal(repeatBlock(q, { days: 'never' }, 'this', now).until, null);
    // its own paper never blocks it
    assert.equal(repeatBlock({ usageHistory: [q.usageHistory[0]] }, { days: 'never' }, 'this', now), null);
});
