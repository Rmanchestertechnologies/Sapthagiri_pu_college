// "How many from each chapter" and the shares of the type / difficulty numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { shareCounts, planChapterFill } from '../src/papers/mixMath.js';

test('shares add up to the total and follow the weights', () => {
    assert.deepEqual(shareCounts(10, [1, 1]), [5, 5]);
    assert.deepEqual(shareCounts(5, [10, 5]), [3, 2]);
    assert.deepEqual(shareCounts(3, [0, 4]), [0, 3]);
    assert.deepEqual(shareCounts(0, [2, 3]), [0, 0]);
    for (const [t, w] of [[7, [3, 3, 3]], [45, [10, 20, 15]], [1, [1, 1, 1]]]) assert.equal(shareCounts(t, w).reduce((a, b) => a + b, 0), t);
});

test('one request per chapter with a number, in the chapter order', () => {
    const plan = planChapterFill({ chapters: ['Optics', 'Waves', 'Heat'], chapterCounts: { Optics: 10, Heat: 5, Waves: 0 } });
    assert.deepEqual(plan.map(p => [p.chapter, p.count]), [['Optics', 10], ['Heat', 5]]);
});

test('numericals and type numbers are shared over the chapters and add up', () => {
    const plan = planChapterFill({ chapters: ['A', 'B'], chapterCounts: { A: 15, B: 10 }, numericalCount: 5, typeCounts: { ASSERTION_REASON: 4, MATCH_FOLLOWING: 2 }, levelCounts: { hard: 5 } });
    assert.equal(plan.reduce((n, p) => n + p.numericalCount, 0), 5);
    assert.equal(plan.reduce((n, p) => n + (p.typeCounts.ASSERTION_REASON || 0), 0), 4);
    assert.equal(plan.reduce((n, p) => n + (p.typeCounts.MATCH_FOLLOWING || 0), 0), 2);
    assert.equal(plan.reduce((n, p) => n + (p.levelCounts.hard || 0), 0), 5);
    plan.forEach(p => assert.ok(p.numericalCount <= p.count));
});
