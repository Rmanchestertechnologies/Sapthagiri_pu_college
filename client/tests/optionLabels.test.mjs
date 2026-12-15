// Option texts and option labels: "(A) is true ..." keeps its (A); options never use the labels the question itself uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanOptionText } from '../src/utils/sanitize.js';
import { questionOptionLabels } from '../src/papers/printSettings.js';

test('an assertion-reason option that starts with (A) keeps it', () => {
    assert.equal(cleanOptionText('(A) is true but (R) is false'), '(A) is true but (R) is false');
    assert.equal(cleanOptionText('(A) is false but (R) is true'), '(A) is false but (R) is true');
    assert.equal(cleanOptionText('A is correct'), 'A is correct');
});

test('a real option label is still removed', () => {
    assert.equal(cleanOptionText('(A) 3.33'), '3.33');
    assert.equal(cleanOptionText('(2) Pyridoxine'), 'Pyridoxine');
    assert.equal(cleanOptionText('1.5 m'), '1.5 m');
});

test('options are labelled with what the question does not already use', () => {
    // statements (A)..(E) and options "A and B only": options become (1)..(4)
    assert.equal(questionOptionLabels({ statements: [{ label: '(A)' }, { label: '(B)' }] }, 'letter'), 'number');
    // match rows A..D and 1..4: options become (a)..(d)
    assert.equal(questionOptionLabels({ columns: { left: [{ label: 'A' }], right: [{ label: '1' }] } }, 'letter'), 'small');
    assert.equal(questionOptionLabels({ columns: { left: [{ label: 'A' }], right: [{ label: '1' }] } }, 'number'), 'small');
    // Statement I / II do not clash with anything
    assert.equal(questionOptionLabels({ statements: [{ label: 'Statement I:' }, { label: 'Statement II:' }] }, 'letter'), 'letter');
    // an ordinary question keeps the paper's labels
    assert.equal(questionOptionLabels({ statements: [] }, 'letter'), 'letter');
    assert.equal(questionOptionLabels(null, 'number'), 'number');
});
