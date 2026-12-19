import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processMathOnly, stripOuterBraces, splitRomanGroups } from '../src/utils/mathPipeline.js';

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

// Reported 2026-12-19: reactions inside one \mathrm{...} printed over the next cell of a match table
test('a reaction inside one \\mathrm group can wrap between its parts', () => {
    const r = splitRomanGroups('\\mathrm{N_2(g) + 3H_2(g) \\rightleftharpoons 2NH_3(g)}');
    assert.ok(bases(processMathOnly(D + '\\mathrm{N_2(g) + 3H_2(g) \\rightleftharpoons 2NH_3(g)}' + D)) >= 3, r);
    assert.equal(splitRomanGroups('\\mathrm{Na^+}'), '\\mathrm{Na^+}');
    assert.equal(splitRomanGroups('\\mathrm{[Fe(CN)_6]^{4-}}'), '\\mathrm{[Fe(CN)_6]^{4-}}');
    assert.equal(splitRomanGroups('x^\\mathrm{a+b}'), 'x^\\mathrm{a+b}');
    assert.equal(splitRomanGroups('\\mathrm{a+b}^2'), '\\mathrm{a+b}^2');
    assert.equal(splitRomanGroups('\\frac{\\mathrm{a+b}}{2}'), '\\frac{\\mathrm{a+b}}{2}');
});

test('a label on an arrow inside \\mathrm is never cut (real bank question)', () => {
    const m = '\\mathrm{NaCl_{(s)} \\xrightarrow[\\Delta H=30\\,kJ]{I} NaCl_{(l)}}';
    assert.equal(splitRomanGroups(m), m);
    assert.ok(!processMathOnly(D + m + D).includes('inline-math font-medium'));
});

test('a power typed without $ is raised as a whole: 4^0.4, 10^12, T^-2', () => {
    const same = (plain, tex) => assert.equal(processMathOnly(plain), processMathOnly(D + tex + D), plain);
    same('4^0.4', '4^{0.4}');
    same('10^12', '10^{12}');
    same('T^-2', 'T^{-2}');
    same('x^2', 'x^{2}');
});
