import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processMathOnly, stripOuterBraces } from '../src/utils/mathPipeline.js';

// a long reaction in an option must be able to wrap after + and the arrow: KaTeX can break a formula only between its
// top-level pieces (.base), so it must never come out as one piece
const bases = (html) => (html.match(/class="base"/g) || []).length;
const D = '$';
const reaction = '3Na_4[Fe(CN)_6] + 4FeCl_3 \\rightarrow Fe_4[Fe(CN)_6]_3 + 12NaCl';

test('a reaction in braces wraps like one without them', () => {
    const plain = bases(processMathOnly(D + reaction + D));
    assert.ok(plain >= 4, `plain reaction has ${plain} pieces`);
    assert.equal(bases(processMathOnly(D + '{' + reaction + '}' + D)), plain);
    assert.equal(bases(processMathOnly(D + '{{' + reaction + '}}' + D)), plain);
});

test('every way of writing the reaction gives pieces to wrap at', () => {
    [
        '3Na_4[Fe(CN)_6] + 4FeCl_3 → Fe_4[Fe(CN)_6]_3 + 12NaCl',
        D + reaction.replace('\\rightarrow', '\\to') + D,
        D + D + reaction + D + D,
        D + '\\text{3Na}_4[\\text{Fe(CN)}_6] + 4\\text{FeCl}_3 \\rightarrow \\text{Fe}_4[\\text{Fe(CN)}_6]_3 + 12\\text{NaCl}' + D,
    ].forEach(t => assert.ok(bases(processMathOnly(t)) >= 4, t));
});

test('only braces around the whole formula are taken off', () => {
    assert.equal(stripOuterBraces('{a+b}'), 'a+b');
    assert.equal(stripOuterBraces('{{a+b}}'), 'a+b');
    assert.equal(stripOuterBraces('{a}+{b}'), '{a}+{b}');
    assert.equal(stripOuterBraces('{a\\}+b}'), 'a\\}+b');
    assert.equal(stripOuterBraces('\\frac{a}{b}'), '\\frac{a}{b}');
    assert.equal(stripOuterBraces('{a}^{2}'), '{a}^{2}');
});
