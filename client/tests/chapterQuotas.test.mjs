// Step 4 "Questions From Each Chapter": typing a total must re-spread it over the chapters so they add up to exactly that total.
import test from 'node:test';
import assert from 'node:assert/strict';
import { distributeQuotas } from '../src/utils/chapterQuotas.js';

const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const CH = ['Alternating Current', 'Current Electricity', 'Dual Nature', 'Atoms'];

test('the case from the screenshot: total 100 over chapters set to 8, 8, 7, 7 adds up to 100', () => {
    const out = distributeQuotas(CH, 100, { 'Alternating Current': 8, 'Current Electricity': 8, 'Dual Nature': 7, Atoms: 7 });
    assert.equal(sum(out), 100);
    assert.deepEqual(out, { 'Alternating Current': 27, 'Current Electricity': 27, 'Dual Nature': 23, Atoms: 23 });
});

test('with no counts yet it is an even split, earlier chapters taking the remainder', () => {
    assert.deepEqual(distributeQuotas(CH, 10), { 'Alternating Current': 3, 'Current Electricity': 3, 'Dual Nature': 2, Atoms: 2 });
});

test('the teacher\'s weighting is kept: 10/5/5 stays 2:1:1', () => {
    assert.deepEqual(distributeQuotas(['A', 'B', 'C'], 40, { A: 10, B: 5, C: 5 }), { A: 20, B: 10, C: 10 });
});

test('the counts always add up to the total, for every total from 1 to 300', () => {
    for (let t = 1; t <= 300; t++) {
        assert.equal(sum(distributeQuotas(CH, t, { 'Alternating Current': 3, 'Current Electricity': 1, 'Dual Nature': 0, Atoms: 2 })), t, `total ${t}`);
        assert.equal(sum(distributeQuotas(CH, t)), t, `even ${t}`);
    }
});

test('a chapter set to 0 stays 0; no chapters gives nothing', () => {
    assert.equal(distributeQuotas(['A', 'B'], 9, { A: 3, B: 0 }).B, 0);
    assert.deepEqual(distributeQuotas([], 50), {});
});
