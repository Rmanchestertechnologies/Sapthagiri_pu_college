// Marks per question and paper totals used by the older paper screens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMarks, calcTotal } from '../src/components/paper-renderer/marks.js';

test('marks: NEET and JEE are 4 per question, CET is 1, mixed papers add each question', () => {
    assert.equal(formatMarks('MCQ', ['NEET']), '4 Marks');
    assert.equal(formatMarks('MCQ', ['CET']), '1 Mark');
    assert.equal(calcTotal(new Array(180).fill({}), [], 'NEET'), 720);
    assert.equal(calcTotal(new Array(60).fill({}), [], 'CET'), 60);
    assert.equal(calcTotal(new Array(75).fill({}), [], 'JEE Main'), 300);
    assert.equal(calcTotal([{ type: '2M' }, { type: '3M' }, { type: '5M' }, { marks: '7' }], ['12'], 'CUSTOM'), 2 + 3 + 5 + 7);
    assert.equal(calcTotal([], [], 'NEET'), 0);
});
