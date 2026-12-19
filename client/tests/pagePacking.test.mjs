// The printed paper's page layout: columns filled in order, nothing cut off, headings kept with their first question.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pack } from '../src/papers/pagePacking.js';

const item = (key, h) => ({ key, kind: 'item', h });
const head = (key, h = 40) => ({ key, kind: 'head', h });
const run = (blocks, { top = 0, page = 1000, twoCol = true } = {}) => {
    const heights = Object.fromEntries(blocks.map(b => [b.key, b.h]));
    return pack(blocks, heights, top, page, twoCol);
};
const order = pages => pages.flatMap(p => p.bands.flatMap(b => b.cols.flat().map(x => x.key)));

test('fills the left column, then the right, then the next page, keeping question order', () => {
    const blocks = [head('H'), ...Array.from({ length: 12 }, (_, i) => item(`q${i + 1}`, 300))];
    const pages = run(blocks);
    assert.deepEqual(order(pages), blocks.slice(1).map(b => b.key));
    // 960 px under the heading: 3 per column, 6 on page 1
    assert.equal(pages[0].bands[0].cols[0].length, 3);
    assert.equal(pages[0].bands[0].cols[1].length, 3);
});

test('no column on any page is taller than the page', () => {
    const blocks = [head('P'), ...Array.from({ length: 30 }, (_, i) => item(`p${i}`, 80 + (i * 37) % 260)), head('C'), ...Array.from({ length: 30 }, (_, i) => item(`c${i}`, 60 + (i * 53) % 300))];
    const heights = Object.fromEntries(blocks.map(b => [b.key, b.h]));
    const pages = run(blocks, { top: 220 });
    pages.forEach((p, i) => {
        const used = (i === 0 ? 220 : 0) + p.bands.reduce((n, b) => n + (b.head ? heights[b.head.key] : 0) + Math.max(0, ...b.cols.map(c => c.reduce((m, x) => m + heights[x.key], 0))), 0);
        assert.ok(used <= 1000, `page ${i + 1} uses ${used}px`);
    });
    assert.equal(order(pages).length, 60);
});

test('a subject that ends half-way down is shared evenly between the two columns', () => {
    const pages = run([head('P'), item('a', 100), item('b', 100), item('c', 100), item('d', 100), head('C'), item('e', 100)]);
    const first = pages[0].bands[0];
    assert.deepEqual(first.cols.map(c => c.map(x => x.key)), [['a', 'b'], ['c', 'd']]);
    assert.equal(pages.length, 1);
});

test('a heading is never left alone at the bottom of a page', () => {
    const pages = run([head('P'), item('a', 900), item('b', 900), head('C', 40), item('c', 500)], { page: 1000 });
    const last = pages[pages.length - 1];
    assert.equal(last.bands[0].head.key, 'C');
    assert.deepEqual(last.bands[0].cols[0].map(x => x.key), ['c']);
});

test('a block taller than a page still gets printed on its own page (no endless loop)', () => {
    const pages = run([head('P'), item('huge', 2500), item('b', 100)]);
    assert.ok(order(pages).includes('huge'));
    assert.ok(order(pages).includes('b'));
});

test('one-column layout uses one column', () => {
    const pages = run([head('P'), item('a', 400), item('b', 400), item('c', 400)], { twoCol: false });
    assert.equal(pages[0].bands[0].cols.length, 1);
    assert.equal(pages.length, 2);
});

test('a question that only fits on a page without its heading is never cut off', () => {
    const pages = run([head('P', 80), item('a', 950), item('b', 100)], { top: 300, page: 1000 });
    pages.forEach(p => p.bands.forEach(b => {
        const colMax = Math.max(0, ...b.cols.map(c => c.reduce((n, x) => n + x.h, 0)));
        if (b.cols.flat().some(x => x.key === 'a')) assert.ok((b.head ? 80 : 0) + colMax <= 1000);
    }));
});

test('a question a little too tall is kept on the page with a smaller picture instead of leaving a gap', () => {
    // one column, page 1000: a (600) leaves 400; b is 450 but its picture can give up 120 -> placed with fitPx 51
    const blocks = [item('a', 600), item('b', 450), item('c', 100)];
    const heights = { a: 600, b: 450, c: 100 };
    const pages = pack(blocks, heights, 0, 1000, false, { b: 120 });
    const first = pages[0].bands[0].cols[0];
    assert.deepEqual(first.map(x => x.key), ['a', 'b']);
    const b = first[1];
    assert.ok(b.fitPx >= 50 && b.fitPx <= 120);
    assert.ok(600 + 450 - b.fitPx <= 1000);
    assert.deepEqual(order(pages), ['a', 'b', 'c']);
});

test('a picture is never shrunk more than it can be', () => {
    const blocks = [item('a', 600), item('b', 600)];
    const pages = pack(blocks, { a: 600, b: 600 }, 0, 1000, false, { b: 100 });
    assert.equal(pages.length, 2); // 600 - 100 = 500 still does not fit in 400: next page, full size
    assert.equal(pages[1].bands[0].cols[0][0].fitPx, undefined);
});

test('columns with shrunk pictures are never taller than the page (two columns, many sizes)', () => {
    const blocks = [head('P'), ...Array.from({ length: 40 }, (_, i) => item(`p${i}`, 120 + (i * 71) % 330))];
    const heights = Object.fromEntries(blocks.map(b => [b.key, b.h]));
    const cuts = Object.fromEntries(blocks.filter(b => b.kind === 'item' && b.h > 250).map(b => [b.key, 90]));
    const pages = pack(blocks, heights, 150, 1000, true, cuts);
    pages.forEach((p, pi) => {
        let used = pi === 0 ? 150 : 0;
        p.bands.forEach(bd => {
            used += bd.head ? 40 : 0;
            used += Math.max(0, ...bd.cols.map(c => c.reduce((n, x) => n + heights[x.key] - (x.fitPx || 0), 0)));
            bd.cols.flat().forEach(x => assert.ok(!x.fitPx || x.fitPx <= cuts[x.key]));
        });
        assert.ok(used <= 1000 + 0.5, `page ${pi + 1} uses ${used}`);
    });
    assert.equal(order(pages).length, 40);
});

test('a long question continues in the next column at a line break instead of leaving a gap', () => {
    // one column, page 1000: a (700) leaves 300; b (500) can be cut after 120, 260 or 380 px -> the first 260 stay here
    const blocks = [item('a', 700), { ...item('b', 500), split: true }, item('c', 100)];
    const pages = pack(blocks, { a: 700, b: 500, c: 100 }, 0, 1000, false, {}, { breaks: { b: [120, 260, 380] } });
    assert.deepEqual(pages[0].bands[0].cols[0].map(x => x.key), ['a', 'b#head']);
    assert.deepEqual(pages[1].bands[0].cols[0].map(x => x.key), ['b#tail', 'c']);
    assert.deepEqual(pages[0].bands[0].cols[0][1].clip, [0, 260]);
    assert.deepEqual(pages[1].bands[0].cols[0][0].clip, [260, 500]);
});

test('a question is not split when the room left is small or no line break fits', () => {
    let pages = pack([item('a', 950), { ...item('b', 500), split: true }], { a: 950, b: 500 }, 0, 1000, false, {}, { breaks: { b: [30, 260] } });
    assert.deepEqual(order(pages), ['a', 'b']); // 50 px left: not worth splitting
    pages = pack([item('a', 800), { ...item('b', 500), split: true }], { a: 800, b: 500 }, 0, 1000, false, {}, { breaks: { b: [260] } });
    assert.deepEqual(order(pages), ['a', 'b']); // 200 px left, first break at 260: moves whole
    pages = pack([item('a', 700), item('b', 500)], { a: 700, b: 500 }, 0, 1000, false, {}, { breaks: { b: [260] } });
    assert.deepEqual(order(pages), ['a', 'b']); // not marked split (setting off): never cut
    pages = pack([item('a', 700), { ...item('b', 500), split: true }], { a: 700, b: 500 }, 0, 1000, false, {}, { breaks: { b: [20, 470] } });
    assert.deepEqual(order(pages), ['a', 'b']); // only a sliver (20) or almost all (470 > room): moves whole
});

test('split questions never make a column taller than the page, and every part follows on (two columns, many sizes)', () => {
    const blocks = [head('P'), ...Array.from({ length: 50 }, (_, i) => ({ ...item(`p${i}`, 140 + (i * 83) % 420), split: i % 3 !== 0 }))];
    const heights = Object.fromEntries(blocks.map(b => [b.key, b.h]));
    const breaks = Object.fromEntries(blocks.filter(b => b.split).map(b => [b.key, Array.from({ length: Math.floor(b.h / 30) - 1 }, (_, k) => (k + 1) * 30)]));
    const pages = pack(blocks, heights, 150, 1000, true, {}, { breaks });
    const hOf = x => (x.clip ? x.clip[1] - x.clip[0] : heights[x.key]);
    const seen = [];
    pages.forEach((p, pi) => {
        let used = pi === 0 ? 150 : 0;
        p.bands.forEach(bd => {
            used += bd.head ? 40 : 0;
            used += Math.max(0, ...bd.cols.map(c => c.reduce((n, x) => n + hOf(x), 0)));
            bd.cols.flat().forEach(x => seen.push(x));
        });
        assert.ok(used <= 1000 + 0.5, `page ${pi + 1} uses ${used}`);
    });
    // every question appears once: whole, or as its two parts one after the other that together are the whole question
    blocks.filter(b => b.kind === 'item').forEach(b => {
        const keys = seen.map(x => x.key);
        const whole = keys.indexOf(b.key); const h = keys.indexOf(`${b.key}#head`); const t = keys.indexOf(`${b.key}#tail`);
        if (whole >= 0) { assert.ok(h < 0 && t < 0, b.key); return; }
        assert.ok(h >= 0 && t === h + 1, b.key);
        assert.equal(seen[h].clip[0], 0); assert.equal(seen[h].clip[1], seen[t].clip[0]); assert.equal(seen[t].clip[1], heights[b.key]);
        assert.ok(breaks[b.key].includes(seen[h].clip[1]), `${b.key} cut only at a line break`);
    });
    // splitting fills columns: fewer pages than keeping every question whole
    assert.ok(pages.length <= pack(blocks.map(b => ({ ...b, split: false })), heights, 150, 1000, true).length);
});

test('a page that continues a subject starts with its next question, not a "(continued)" heading', () => {
    const blocks = [head('P'), ...Array.from({ length: 12 }, (_, i) => item(`q${i}`, 300))];
    const pages = pack(blocks, Object.fromEntries(blocks.map(b => [b.key, b.h])), 0, 1000, true);
    assert.ok(pages.length > 1);
    assert.equal(pages[0].bands[0].head.key, 'P');
    pages.slice(1).forEach(p => p.bands.forEach(bd => assert.equal(bd.head, null)));
    assert.ok(!pages.some(p => p.bands.some(bd => bd.head && /contd/.test(bd.head.key))));
});

test('a subject that ends half-way down is evened out by cutting a tall question at a line break', () => {
    // a 100, b 400 (can be cut every 20 px), c 100: whole questions give 500 / 100 at best; cutting b gives 300 / 300
    const blocks = [head('P'), item('a', 100), { ...item('b', 400), split: true }, item('c', 100), head('C'), item('d', 100)];
    const heights = Object.fromEntries(blocks.map(x => [x.key, x.h]));
    const breaks = { b: Array.from({ length: 19 }, (_, k) => (k + 1) * 20) };
    const pages = pack(blocks, heights, 0, 1000, true, {}, { breaks });
    const band = pages[0].bands[0];
    const colH = band.cols.map(c => c.reduce((n, x) => n + (x.clip ? x.clip[1] - x.clip[0] : heights[x.key]), 0));
    assert.deepEqual(colH, [300, 300]);
    assert.deepEqual(band.cols.map(c => c.map(x => x.key)), [['a', 'b#head'], ['b#tail', 'c']]);
    assert.deepEqual(band.cols[0][1].clip, [0, 200]);
    assert.deepEqual(band.cols[1][0].clip, [200, 400]);
});

test('a question cut in two that ends up in one column is put back together', () => {
    // one column fills: a 900 leaves 100, b (300, breaks at 60) is cut; then the subject ends and the band is evened out
    const blocks = [head('P', 0), item('a', 500), { ...item('b', 300), split: true }, head('C'), item('d', 100)];
    const heights = Object.fromEntries(blocks.map(x => [x.key, x.h]));
    const pages = pack(blocks, heights, 400, 1000, true, {}, { breaks: { b: [60, 150, 240] } });
    const keys = pages.flatMap(p => p.bands.flatMap(bd => bd.cols.map(c => c.map(x => x.key))));
    keys.forEach(col => assert.ok(!(col.includes('b#head') && col.includes('b#tail')), `both halves in one column: ${col}`));
});

test('a subject starts under the end of the previous one when the first lines of its question fit there', () => {
    // one column, page 1000: a 750, heading 40 -> 210 left; c (500) cannot fit whole but its first 180 px can
    const blocks = [head('P', 0), item('a', 750), head('C', 40), { ...item('c', 500), split: true }];
    const heights = Object.fromEntries(blocks.map(x => [x.key, x.h]));
    let pages = pack(blocks, heights, 0, 1000, false, {}, { breaks: { c: [90, 180, 300] } });
    assert.equal(pages[0].bands[1].head.key, 'C');
    assert.deepEqual(pages[0].bands[1].cols[0].map(x => x.key), ['c#head']);
    // without line breaks the heading goes to the next page with its question (never left alone at the bottom)
    pages = pack(blocks, heights, 0, 1000, false);
    assert.equal(pages[1].bands[0].head.key, 'C');
});

test('a question is cut only when the rest fits in the next column (with what must stay with it)', () => {
    // two columns, a short band under a mid-page heading: 200 px left. q (300) cut at 150 leaves 150 for the right
    // column; its solution (keepWithNext) adds 120 -> 270 does not fit in 200, so q is not cut there
    const blocks = [head('P', 0), item('a', 780), head('C', 20), { ...item('q', 300), split: true, keepWithNext: true }, item('s', 120)];
    const heights = Object.fromEntries(blocks.map(x => [x.key, x.h]));
    const pages = pack(blocks, heights, 0, 1000, true, {}, { breaks: { q: [50, 100, 150, 250] } });
    // never a lone first part under the heading with an empty right column
    pages.forEach(p => p.bands.forEach(bd => {
        if (bd.cols[0].some(x => x.key === 'q#head')) assert.ok(bd.cols[1].some(x => x.key === 'q#tail'), 'rest is beside it');
    }));
    const where = pages.findIndex(p => p.bands.some(bd => bd.head && bd.head.key === 'C'));
    assert.equal(where, 1, 'the subject moves to the next page with its question and solution');
});

test('a subject never starts in the right column with the left one empty', () => {
    // 200 px left under the end of P: q (150) fits alone, but it must stay with its solution s (120): 270 > 200
    const blocks = [head('P', 0), item('a', 780), head('C', 20), { ...item('q', 150), keepWithNext: true }, item('s', 120)];
    const heights = Object.fromEntries(blocks.map(x => [x.key, x.h]));
    const pages = pack(blocks, heights, 0, 1000, true);
    pages.forEach(p => p.bands.forEach(bd => {
        if (bd.cols[1].length) assert.ok(bd.cols[0].length, 'left column empty while the right one is used');
    }));
    assert.equal(pages.findIndex(p => p.bands.some(bd => bd.head && bd.head.key === 'C')), 1);
});

test('a question stays whole with the first lines of its solution, which carries on in the next column', () => {
    // one column, page 1000: a 700 leaves 300; q 120 + solution s 400 (cut every 40 px): q whole here with s's first 160
    const blocks = [item('a', 700), { ...item('q', 120), keepWithNext: true, split: true }, { ...item('s', 400), split: true }];
    const heights = Object.fromEntries(blocks.map(x => [x.key, x.h]));
    const breaks = { q: [60], s: Array.from({ length: 9 }, (_, k) => (k + 1) * 40) };
    const pages = pack(blocks, heights, 0, 1000, false, {}, { breaks });
    assert.deepEqual(pages[0].bands[0].cols[0].map(x => x.key), ['a', 'q', 's#head']);
    assert.deepEqual(pages[0].bands[0].cols[0][2].clip, [0, 160]);
    assert.deepEqual(pages[1].bands[0].cols[0].map(x => x.key), ['s#tail']);
});

// Reported 2026-12-19: a question's text in one column and its options in the next, though keeping it whole left little empty
test('a question is kept whole unless that leaves more than its allowed gap (more again for the next page)', () => {
    const run = (room, twoCol) => {
        const blocks = [item('a', 1000 - room), { ...item('b', 500), split: true, splitGapPx: 170, splitGapPagePx: 260 }];
        return pack(blocks, { a: 1000 - room, b: 500 }, 0, 1000, twoCol, {}, { breaks: { b: [100, 200, 300] } }).flatMap(p => p.bands.flatMap(x => x.cols.flat())).map(x => x.key);
    };
    assert.deepEqual(run(220, false), ['a', 'b']); // the rest would be on the next page: 220 px empty is allowed
    assert.deepEqual(run(280, false), ['a', 'b#head', 'b#tail']);
    const three = [item('a', 800), { ...item('b', 500), split: true, splitGapPx: 170, splitGapPagePx: 260 }, item('c', 490), item('d', 900)];
    const cols = pack(three, { a: 800, b: 500, c: 490, d: 900 }, 0, 1000, true, {}, { breaks: { b: [100, 200, 300] } })[0].bands[0].cols.map(c => c.map(x => x.key));
    assert.deepEqual(cols[0], ['a', 'b#head']); // 200 px empty beside the next column is too much
});
