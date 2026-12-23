// Match-the-following parsing: items must come out exactly as written (they used to lose their first letter or digit).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseMatchFromText } from '../src/components/question/parsing.js';
import { buildQuestionPreview } from '../src/components/question/previewModel.js';

const require = createRequire(import.meta.url);
const word = require('../../server/services/wordExport.js');

const q = (c1, c2) => ({ questionText: `Match the following.\n\nColumn I\n${c1.join('\n')}\n\nColumn II\n${c2.join('\n')}` });

const cases = {
    'items that start with A, B or I': [['Acetic acid', 'Ammonia', 'Benzene', 'Iron'], ['Weak acid', 'Weak base', 'Hydrocarbon', 'Metal']],
    'items with a decimal or locant': [['1.5 eV', '2.5 eV', 'p-nitrophenol', '2-butene'], ['Ground state', 'First excited', 'Acidic', 'Alkene']],
    'items that start with the word "with" or a capital I': [['Iodine', 'Isotope', 'Ion', 'Insulator'], ['Halogen', 'Same Z', 'Charged', 'No current']]
};

for (const [name, [left, right]] of Object.entries(cases)) {
    test(`browser parser: ${name}`, () => {
        const { pairs } = parseMatchFromText(q(left, right));
        assert.deepEqual(pairs.map(p => p.left), left);
        assert.deepEqual(pairs.map(p => p.right), right);
    });
    test(`Word export parser: ${name}`, () => {
        const { pairs } = word.parseMatchFromText(q(left, right));
        assert.deepEqual(pairs.map(p => p.left), left);
        assert.deepEqual(pairs.map(p => p.right), right);
    });
}

test('real labels and headers are still removed', () => {
    const labelled = { questionText: 'Match the following.\n\nColumn I\n(A) Acetic acid\n(B) Benzene\n(C) Iron\n\nColumn II\n(p) Weak acid\n(q) Hydrocarbon\n(r) Metal' };
    const { pairs } = parseMatchFromText(labelled);
    assert.deepEqual(pairs.map(p => p.left), ['Acetic acid', 'Benzene', 'Iron']);
    assert.deepEqual(pairs.map(p => p.right), ['Weak acid', 'Hydrocarbon', 'Metal']);
});

// Reported 2026-12-23 (Grand Test Paper 2, Q130): columns stored as one LaTeX table were cut at the words "Column-I" /
// "Column-II" and printed "} &", "text{", "hline" inside a two-column match table
const TABLE_Q = {
    type: 'MATCH_FOLLOWING',
    questionText: "Match the column-I, II and III and select the correct one :\n$$\n\\begin{array}{|l|l|l|}\n\\hline\n\\text{Column-I} & \\text{Column-II} & \\text{Column-III} \\\\\n\\hline\n\\text{(A) Commensalism} & \\text{(i) One inhibited, other unaffected} & \\text{(P) Orchid on mango} \\\\\n\\text{(B) Parasitism} & \\text{(ii) One benefitted, other unaffected} & \\text{(Q) Cuckoo and Crow} \\\\\n\\text{(C) Mutualism} & \\text{(iii) Both are benefitted} & \\text{(R) Mycorrhiza} \\\\\n\\text{(D) Amensalism} & \\text{(iv) One benefitted, other harmed} & \\text{(S) Parthenium} \\\\\n\\hline\n\\end{array}\n$$",
    options: ["A-(ii)-P, B-(iv)-Q, C-(iii)-R, D-(i)-S","A-(ii)-P, B-(iv)-Q, C-(i)-S, D-(i)-R","A-(iii)-R, B-(ii)-P, C-(iv)-Q, D-(i)-S","A-(iv)-P, B-(iii)-Q, C-(i)-R, D-(ii)-S"],
    correct_option: 'A',
};
const TABLE = TABLE_Q.questionText.slice(TABLE_Q.questionText.indexOf('\\begin{array}'), TABLE_Q.questionText.indexOf('\\end{array}') + 11);

test('columns written as a LaTeX table are not cut into rows (browser and Word parsers)', () => {
    for (const parse of [parseMatchFromText, word.parseMatchFromText]) {
        const { introText, pairs } = parse(TABLE_Q);
        assert.equal(pairs.length, 0);
        assert.ok(introText.includes(TABLE), 'the whole table is kept');
    }
});

test('the card and the paper show the LaTeX table whole, as an ordinary question', () => {
    const m = buildQuestionPreview(TABLE_Q);
    assert.equal(m.kind, 'mcq');
    assert.equal(m.columns, null);
    assert.ok(m.stem.includes(TABLE));
    assert.equal(m.options.length, 4);
});

test('a plain-text Column I / Column II question still splits into rows', () => {
    const plain = { type: 'MATCH_FOLLOWING', questionText: 'Match the following.\n\nColumn I\nCommensalism\nParasitism\n\nColumn II\nOrchid on mango\nCuckoo and Crow' };
    assert.equal(parseMatchFromText(plain).pairs.length, 2);
    assert.equal(word.parseMatchFromText(plain).pairs.length, 2);
    assert.equal(buildQuestionPreview(plain).kind, 'match');
});
