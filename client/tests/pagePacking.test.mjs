// The printed paper's page layout: columns filled in order, nothing cut off, headings kept with their first question.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pack } from '../src/papers/pagePacking.js';

const item = (key, h) => ({ key, kind: 'item', h });
const head = (key, h = 40) => ({ key, kind: 'head', h });
const run = (blocks, { top = 0, page = 1000, twoCol = true } = {}) => {
    const heights = Object.fromEntries(blocks.map(b => [b.key, b.h]));
    blocks.filter(b => b.kind === 'head').forEach(b => { heights[`${b.key}-contd`] = b.h; });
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
        const used = (i === 0 ? 220 : 0) + p.bands.reduce((n, b) => n + (b.head ? heights[b.head.key.replace(/-contd$/, '')] : 0) + Math.max(0, ...b.cols.map(c => c.reduce((m, x) => m + heights[x.key], 0))), 0);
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
    heights['P-contd'] = 40;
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

test('a long question continues in the next column instead of leaving a gap', () => {
    // one column, page 1000: a (700) leaves 300; b (500) = question part 260 + options 240 -> part here, options on the next page
    const blocks = [item('a', 700), { ...item('b', 500), split: true }, item('c', 100)];
    const heights = { a: 700, b: 500, 'b#head': 260, 'b#tail': 250, c: 100 };
    const pages = pack(blocks, heights, 0, 1000, false);
    assert.deepEqual(pages[0].bands[0].cols[0].map(x => x.key), ['a', 'b#head']);
    assert.deepEqual(pages[1].bands[0].cols[0].map(x => x.key), ['b#tail', 'c']);
    assert.equal(pages[0].bands[0].cols[0][1].part, 'head');
    assert.equal(pages[1].bands[0].cols[0][0].part, 'tail');
});

test('a question is not split when the room left is small or its question part does not fit', () => {
    const heights = { a: 950, b: 500, 'b#head': 260, 'b#tail': 250 };
    let pages = pack([item('a', 950), { ...item('b', 500), split: true }], heights, 0, 1000, false);
    assert.deepEqual(order(pages), ['a', 'b']); // 50 px left: not worth splitting
    const h2 = { a: 800, b: 500, 'b#head': 260, 'b#tail': 250 };
    pages = pack([item('a', 800), { ...item('b', 500), split: true }], h2, 0, 1000, false);
    assert.deepEqual(order(pages), ['a', 'b']); // 200 px left, question part 260: moves whole
});

test('split questions never make a column taller than the page (two columns, many sizes)', () => {
    const blocks = [head('P'), ...Array.from({ length: 50 }, (_, i) => ({ ...item(`p${i}`, 140 + (i * 83) % 420), split: i % 3 !== 0 }))];
    const heights = Object.fromEntries(blocks.map(b => [b.key, b.h]));
    heights['P-contd'] = 40;
    blocks.filter(b => b.split).forEach(b => { heights[`${b.key}#head`] = Math.round(b.h * 0.6); heights[`${b.key}#tail`] = Math.round(b.h * 0.45); });
    const pages = pack(blocks, heights, 150, 1000, true);
    const seen = [];
    pages.forEach((p, pi) => {
        let used = pi === 0 ? 150 : 0;
        p.bands.forEach(bd => {
            used += bd.head ? 40 : 0;
            used += Math.max(0, ...bd.cols.map(c => c.reduce((n, x) => n + heights[x.key], 0)));
            bd.cols.flat().forEach(x => seen.push(x.key));
        });
        assert.ok(used <= 1000 + 0.5, `page ${pi + 1} uses ${used}`);
    });
    // every question appears once, whole or as its two parts in order
    blocks.filter(b => b.kind === 'item').forEach(b => {
        const whole = seen.includes(b.key); const h = seen.indexOf(`${b.key}#head`); const t = seen.indexOf(`${b.key}#tail`);
        assert.ok(whole !== (h >= 0 && t === h + 1) || (whole && h < 0 && t < 0), b.key);
    });
});
