// Print layout settings: safe values, sensible defaults per exam, and the look carried to the next paper.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    defaultPrintSettings, normalizePrintSettings, startingSettings, optionMark, figureBeside, figureHeightMm,
} from '../src/papers/printSettings.js';
import { balancedLevels } from '../src/papers/mixMath.js';

test('JEE options are lettered, NEET / CET / assignments numbered (as on the OMR sheets)', () => {
    assert.equal(defaultPrintSettings('JEE').labels, 'letter');
    for (const k of ['NEET', 'CET', 'ASSIGNMENT']) assert.equal(defaultPrintSettings(k).labels, 'number');
    assert.equal(optionMark('letter', 2), '(C)');
    assert.equal(optionMark('number', 0), '(1)');
    assert.equal(optionMark('small', 3), '(d)');
});

test('bad or old stored values never break the print screen', () => {
    const s = normalizePrintSettings({ columns: 7, fontSize: 99, optionsPerLine: 3, labels: 'roman', startNo: -4, view: 'weird', watermarkOpacity: 'x', junk: 1 }, 'NEET');
    assert.equal(s.columns, 2);
    assert.equal(s.fontSize, 16);
    assert.equal(s.optionsPerLine, 'auto');
    assert.equal(s.labels, 'number');
    assert.equal(s.startNo, 1);
    assert.equal(s.view, 'paper');
    assert.equal(s.watermarkOpacity, 7);
    assert.equal('junk' in s, false);
    assert.deepEqual(normalizePrintSettings(null, 'JEE'), defaultPrintSettings('JEE'));
});

test('a paper keeps its own saved layout', () => {
    const saved = { ...defaultPrintSettings('NEET'), columns: 1, optionsPerLine: '2' };
    const s = startingSettings('NEET', saved, { columns: 2 });
    assert.equal(s.columns, 1);
    assert.equal(s.optionsPerLine, '2');
});

test('a new paper starts with the look used last time, but its own option labels, view and numbering', () => {
    const last = { ...defaultPrintSettings('NEET'), columns: 1, font: 'arial', fontSize: 12, labels: 'number', view: 'key', startNo: 31 };
    const s = startingSettings('JEE', null, last);
    assert.equal(s.columns, 1);
    assert.equal(s.font, 'arial');
    assert.equal(s.fontSize, 12);
    assert.equal(s.labels, 'letter');
    assert.equal(s.view, 'paper');
    assert.equal(s.startNo, 1);
});

test('pictures: beside the text on one column, below on two (unless chosen)', () => {
    const d = defaultPrintSettings('NEET');
    assert.equal(figureBeside({ ...d, columns: 1 }), true);
    assert.equal(figureBeside({ ...d, columns: 2 }), false);
    assert.equal(figureBeside({ ...d, columns: 2, figure: 'beside' }), true);
    assert.equal(figureBeside({ ...d, columns: 1, figure: 'below' }), false);
    assert.ok(figureHeightMm({ ...d, columns: 1 }) > figureHeightMm({ ...d, columns: 2 }));
});

test('balanced difficulty always adds up to the empty slots', () => {
    for (const room of [0, 1, 3, 7, 25, 45, 60]) {
        const b = balancedLevels(room);
        assert.equal(b.easy + b.medium + b.hard, room);
        assert.ok(b.easy >= 0 && b.medium >= 0 && b.hard >= 0);
    }
});

test('the print screen always opens on the question paper, even if the answer key was printed last', () => {
    const saved = { ...defaultPrintSettings('NEET'), view: 'solutions', columns: 1 };
    const s = startingSettings('NEET', saved, null);
    assert.equal(s.view, 'paper');
    assert.equal(s.columns, 1);
});
