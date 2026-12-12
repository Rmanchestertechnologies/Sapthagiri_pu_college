// Long solutions are printed in pieces that can continue on the next column / page; maths is never cut in half.
import test from 'node:test';
import assert from 'node:assert/strict';
import { splitSolution, mathBalanced } from '../src/papers/solutionParts.js';

test('a short solution stays one piece', () => {
    assert.deepEqual(splitSolution('Use $v = u + at$.\nSo $v = 20$ m/s.'), ['Use $v = u + at$.\nSo $v = 20$ m/s.']);
    assert.deepEqual(splitSolution(''), []);
    assert.deepEqual(splitSolution('  \n '), []);
});

test('a long solution is cut into pieces that give back the whole text', () => {
    const lines = Array.from({ length: 80 }, (_, i) => `Step ${i + 1}: some working here with $x_${i} = ${i}$.`);
    const text = lines.join('\n');
    const parts = splitSolution(text);
    assert.ok(parts.length >= 8, `pieces: ${parts.length}`);
    assert.equal(parts.join('\n'), text);
    parts.forEach(p => assert.ok(mathBalanced(p), p));
});

test('display maths across several lines is never split', () => {
    const text = ['First line.', ...Array.from({ length: 12 }, () => 'more text here'), '$$', 'a = b + c', 'd = e', 'f = g', '$$', 'Last line.'].join('\n');
    const parts = splitSolution(text, { maxChars: 60, maxLines: 3 });
    parts.forEach(p => assert.ok(mathBalanced(p), `cut inside maths: ${JSON.stringify(p)}`));
    assert.equal(parts.join('\n'), text);
});

test('\\begin ... \\end blocks stay whole', () => {
    const text = ['Matrix:', '$\\begin{bmatrix}', '1 & 2 \\\\', '3 & 4', '\\end{bmatrix}$', 'Done.', 'And more.', 'And more.'].join('\n');
    splitSolution(text, { maxChars: 10, maxLines: 2 }).forEach(p => assert.ok(mathBalanced(p), p));
});

test('an escaped dollar is not maths', () => {
    assert.equal(mathBalanced('It costs \\$5'), true);
    assert.equal(mathBalanced('$x'), false);
});
