// P / Q / R / S on the print screen: for every set, the printed answer key (and the answers marked on "Paper + answers",
// which read the same positions) must be the key OMR grades that set with (server/services/pqrsKeys.js via omr.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildPaperSet, setsUnavailableReason, printedKey, printedCorrectIndices, savedQuestionIds, SETS } from '../src/papers/paperSets.js';
import { buildQuestionPreview } from '../src/components/question/previewModel.js';
import { normalizePrintSettings, startingSettings } from '../src/papers/printSettings.js';

const require = createRequire(import.meta.url);
const server = require('../../server/services/pqrsKeys.js');

let seed = 987;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A question as /api/questions/by-ids (and OMR's getQuestionsByIds) return it. */
function question(n, subject, extra = {}) {
    const c = Math.floor(rnd() * 4);
    const options = [0, 1, 2, 3].map(k => `${subject} q${n} option ${k + 1}`);
    const form = n % 3;
    return {
        _id: uuid(n), id: uuid(n), questionId: uuid(n), subject, type: 'MCQ', q_type: 'MCQ',
        questionText: `${subject} question ${n}: which one?`,
        options, opt_a: options[0], opt_b: options[1], opt_c: options[2], opt_d: options[3],
        answer: form === 0 ? 'ABCD'[c] : String(c + 1),
        correct_option: form === 2 ? undefined : 'ABCD'[c],
        ...extra,
    };
}

/** A simple-flow paper: the row (as stored, which OMR reads), the loaded questions and the printed master sections. */
function makePaper({ id = '41', subjects = [['Physics', 12], ['Chemistry', 10], ['Biology', 14]], metadata = {}, tweak } = {}) {
    let n = 0;
    const subs = subjects.map(([name, count]) => ({ name, marks: 4, negative: 1, qs: Array.from({ length: count }, () => question(++n, name)) }));
    if (tweak) tweak(subs);
    const all = subs.flatMap(s => s.qs);
    const row = { id, _id: id, title: 'Test', questions: all.map(q => q._id), metadata: { flow: 'simple-v1', ...metadata } };
    const byId = new Map(all.map(q => [q._id, q]));
    let no = 0;
    const sections = subs.map(s => ({ name: s.name, marks: s.marks, items: s.qs.map(q => ({ q, number: ++no })) }));
    return { row, byId, sections, all };
}

/** What OMR grades with: the row from the database and the questions it loads for it (fresh copies). */
function omrKey(row, all, set) {
    const dbRow = { id: row.id, metadata: JSON.parse(JSON.stringify(row.metadata)), questions: row.questions };
    const loaded = savedQuestionIds(dbRow).map(x => JSON.parse(JSON.stringify(all.find(q => q._id === x))));
    return server.buildSeriesKey(dbRow, loaded, set);
}

function assertKeyMatchesOmr(p, set) {
    const r = buildPaperSet(p.row, p.sections, p.byId, set);
    assert.equal(r.ok, true, r.reason);
    const printed = printedKey(r.sections);
    const omr = omrKey(p.row, p.all, set);
    assert.equal(printed.length, omr.length);
    printed.forEach((k, i) => {
        assert.equal(k.number, omr[i].position, `set ${set}: number`);
        assert.equal(k.id, omr[i].questionId, `set ${set} Q${k.number}: question`);
        assert.deepEqual(k.indices, omr[i].correctIndices, `set ${set} Q${k.number}: correct option`);
    });
    return r;
}

for (const id of ['41', '7', 'b6d1c3a0-1111-4222-8333-444455556666']) {
    test(`printed key of every set == the key OMR grades it with (paper ${id})`, () => {
        const p = makePaper({ id });
        for (const set of SETS) assertKeyMatchesOmr(p, set);
    });
}

test('a paper with metadata.pqrsSeed: sets follow the seed, on paper and in OMR', () => {
    const a = makePaper({ id: '5', metadata: { pqrsSeed: 'seed-xyz' } });
    for (const set of SETS) assertKeyMatchesOmr(a, set);
    const order = s => printedKey(buildPaperSet(a.row, a.sections, a.byId, s).sections).map(k => k.id);
    const sameSeedOtherId = { ...a, row: { ...a.row, id: '999', _id: '999' } };
    const noSeed = { ...a, row: { ...a.row, metadata: { flow: 'simple-v1' } } };
    for (const set of ['Q', 'R', 'S']) {
        assert.deepEqual(printedKey(buildPaperSet(sameSeedOtherId.row, a.sections, a.byId, set).sections).map(k => k.id), order(set));
        assert.notDeepEqual(printedKey(buildPaperSet(noSeed.row, a.sections, a.byId, set).sections).map(k => k.id), order(set));
    }
});

test('P is the master order; Q / R / S reorder only within each subject and keep its numbers', () => {
    const p = makePaper();
    const master = printedKey(p.sections);
    assert.deepEqual(printedKey(buildPaperSet(p.row, p.sections, p.byId, 'P').sections), master);
    for (const set of ['Q', 'R', 'S']) {
        const r = buildPaperSet(p.row, p.sections, p.byId, set);
        assert.notDeepEqual(printedKey(r.sections).map(k => k.id), master.map(k => k.id), `set ${set} is shuffled`);
        r.sections.forEach((s, si) => {
            assert.equal(s.name, p.sections[si].name);
            assert.deepEqual(s.items.map(it => it.number), p.sections[si].items.map(it => it.number));
            assert.deepEqual(new Set(s.items.map(it => it.q._id)), new Set(p.sections[si].items.map(it => it.q._id)));
        });
    }
});

test('R / S: the option marked correct on the printed set is the same option text as on the master', () => {
    const p = makePaper();
    const masterCorrect = new Map(p.all.map(q => [q._id, buildQuestionPreview(q).options.filter(o => o.correct).map(o => o.text)]));
    let moved = 0;
    for (const set of ['R', 'S']) {
        const r = buildPaperSet(p.row, p.sections, p.byId, set);
        r.sections.flatMap(s => s.items).forEach(({ q }) => {
            const m = buildQuestionPreview(q);
            assert.deepEqual(m.options.filter(o => o.correct).map(o => o.text), masterCorrect.get(q._id));
            if (printedCorrectIndices(q)[0] !== printedCorrectIndices(p.byId.get(q._id))[0]) moved += 1;
        });
    }
    assert.ok(moved > 10, 'options really are shuffled in R / S');
});

test('options that refer to each other by position keep their order, and the key still matches OMR', () => {
    const p = makePaper({
        tweak: subs => { subs[0].qs[3] = question(500, 'Physics', { options: ['x', 'y', 'Both (1) and (2)', 'None of these'], answer: '3', correct_option: 'C' }); },
    });
    for (const set of SETS) {
        const r = assertKeyMatchesOmr(p, set);
        const q = r.sections[0].items.find(it => it.q._id === uuid(500)).q;
        assert.deepEqual(q.options, ['x', 'y', 'Both (1) and (2)', 'None of these']);
        assert.deepEqual(printedCorrectIndices(q), [2]);
    }
});

test('no set but P when the printed paper is not what OMR grades', () => {
    // a question saved twice: the printed paper shows it once, OMR would count it twice
    const dup = makePaper();
    dup.row.questions = [...dup.row.questions.slice(0, 5), dup.row.questions[2], ...dup.row.questions.slice(5)];
    assert.match(setsUnavailableReason(dup.row, dup.sections, dup.byId), /saved question order/);
    const r = buildPaperSet(dup.row, dup.sections, dup.byId, 'R');
    assert.equal(r.ok, false);
    assert.equal(r.sections, dup.sections);
    // P always prints
    assert.equal(buildPaperSet(dup.row, dup.sections, dup.byId, 'P').ok, true);

    // numerical questions sit in fixed rows of the JEE OMR sheet; a shuffle would move them
    const jee = makePaper({ tweak: subs => { subs[0].qs[11] = question(600, 'Physics', { type: 'NUMERICAL', q_type: 'NUMERICAL', options: [], answer: '42', num_answer: '42', correct_option: undefined }); } });
    assert.match(setsUnavailableReason(jee.row, jee.sections, jee.byId), /numerical/);

    // a question tagged with another subject would be shuffled into that subject's block by the OMR key
    const tagged = makePaper({ tweak: subs => { subs[1].qs[4] = { ...subs[1].qs[4], subject: 'Physics' }; } });
    const t = buildPaperSet(tagged.row, tagged.sections, tagged.byId, 'Q');
    assert.equal(t.ok, false);
    assert.match(t.reason, /tagged with the subject/);

    // an empty option is dropped when printed, which would shift the option numbers against the key
    const gap = makePaper({ tweak: subs => { subs[2].qs[0] = { ...subs[2].qs[0], options: ['a', '', 'c', 'd'], answer: 'D', correct_option: 'D' }; } });
    assert.match(setsUnavailableReason(gap.row, gap.sections, gap.byId), /OMR key would read differently/);
});

test('the set picker setting: only P/Q/R/S, opens on P, never carried to the next paper', () => {
    assert.equal(normalizePrintSettings({ paperSet: 'r' }, 'NEET').paperSet, 'R');
    assert.equal(normalizePrintSettings({ paperSet: 'X' }, 'NEET').paperSet, 'P');
    assert.equal(normalizePrintSettings({}, 'NEET').paperSet, 'P');
    assert.equal(startingSettings('NEET', { paperSet: 'S', columns: 1 }, null).paperSet, 'P');
    assert.equal(startingSettings('NEET', null, { paperSet: 'Q', columns: 1 }).paperSet, 'P');
});
