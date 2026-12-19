// Page packing for PagedLayout, kept free of React so the tests can run it.

/**
 * Packs measured blocks into pages. Pure (tested). heights: block key -> px.
 * cuts (optional): block key -> px the block can lose by drawing its picture smaller. A block that is a little too tall for
 * the room left is placed anyway with a smaller picture (it is returned as { ...block, fitPx }) instead of leaving the rest
 * of the column empty.
 * block.splitGapPx (optional): a `split` block is kept whole unless that would leave more than this many px empty (a question
 * with its options in another column is hard to read, so it is cut only when the gap would be really large).
 * block.splitGapPagePx: the same when the rest would go to the next page, which is worse still.
 */
export function pack(blocks, heights, topHeight, pageHeight, twoCol, cuts = {}, { minSplitPx = 90, breaks = {} } = {}) {
    const nCols = twoCol ? 2 : 1;
    // a part of a question that continues in the next column is a window [from, to] of the whole measured question
    const h = (b) => (b.clip ? b.clip[1] - b.clip[0] : (heights[b.key] || 0) - (b.fitPx || 0));
    // what must stay with a block kept with the next one (a question with the start of its solution): the next block in
    // full - or, when that one may continue in the next column itself, only its first lines
    const startOf = (nb) => {
        if (!nb.split) return h(nb);
        const first = (breaks[nb.key] || []).find(y => y >= minSplitPx / 2 && h(nb) - y >= minSplitPx / 2);
        return first === undefined ? h(nb) : Math.min(h(nb), Math.max(first, minSplitPx));
    };
    const splitGap = (b, toNextPage) => (toNextPage && b.splitGapPagePx) || b.splitGapPx || 0;
    const pages = [];
    let page = { bands: [], used: topHeight, fresh: !topHeight };
    let band = null;

    const startBand = (head) => {
        band = { head, cols: Array.from({ length: nCols }, () => []), colH: Array(nCols).fill(0), col: 0, height: 0 };
        page.bands.push(band);
        if (head) page.used += h(head);
    };
    const closeBand = (full) => {
        if (!band) return;
        if (!full && nCols === 2) {
            // a question cut in two inside this band is whole again before the columns are evened out
            const items = [];
            [...band.cols[0], ...band.cols[1]].forEach(b => {
                const prev = items[items.length - 1];
                if (b.part === 'tail' && prev && prev.part === 'head' && prev.whole === b.whole) items[items.length - 1] = b.whole;
                else items.push(b);
            });
            const total = items.reduce((n, b) => n + h(b), 0);
            // the columns as they are now are the fallback, so evening out never makes the band taller
            let best = { k: -1, max: Math.max(...band.colH) }; let left = 0;
            // the best height with every question whole: a cut has to save more than the question's splitGapPx over it
            let wholeMax = Infinity;
            for (let k = 0, sum = 0; k <= items.length; k++) { wholeMax = Math.min(wholeMax, Math.max(sum, total - sum)); if (k < items.length) sum += h(items[k]); }
            const bandRoom = pageHeight - page.used;
            if (wholeMax > bandRoom) wholeMax = Infinity; // whole questions do not fit here at all
            for (let k = 0; k <= items.length; k++) {
                const max = Math.max(left, total - left);
                if (max < best.max - 0.5) best = { k, max };
                if (k < items.length) {
                    // or the question at k continues in the right column, cut at one of its line breaks
                    const b = items[k]; const full = h(b);
                    if (b.split && !b.clip && !b.fitPx) {
                        (breaks[b.key] || []).filter(y => y >= minSplitPx / 2 && full - y >= minSplitPx / 2).forEach(y => {
                            const m = Math.max(left + y, total - left - y);
                            if (m < Math.min(best.max, wholeMax - splitGap(b)) - 0.5) best = { k, max: m, cutAt: y };
                        });
                    }
                    left += full;
                }
            }
            if (best.k >= 0) {
                if (best.cutAt) {
                    const b = items[best.k];
                    band.cols = [
                        [...items.slice(0, best.k), { ...b, key: `${b.key}#head`, part: 'head', split: false, clip: [0, best.cutAt], whole: b }],
                        [{ ...b, key: `${b.key}#tail`, part: 'tail', split: false, clip: [best.cutAt, h(b)], whole: b }, ...items.slice(best.k + 1)],
                    ];
                } else {
                    band.cols = [items.slice(0, best.k), items.slice(best.k)];
                }
                band.colH = band.cols.map(c => c.reduce((n, b) => n + h(b), 0));
            }
        }
        band.height = Math.max(...band.colH);
        page.used += band.height;
        band = null;
    };
    const newPage = () => { pages.push(page); page = { bands: [], used: 0, fresh: true }; };

    // A question marked `split` may continue in the next column: breaks[key] lists the heights (from its top) where it can
    // be cut between two lines - never through a line, a formula, a picture or an option. The part up to the lowest break
    // that fits stays in the room left and the rest starts the next column, instead of the whole question moving on and
    // leaving the rest of the column empty. Nothing is added to either part (no "continued" note).
    let i = 0;
    let pending = null; // the options part of a question that continues in the next column
    const take = () => { if (pending) pending = null; else i += 1; };
    const following = () => (pending ? blocks[i] : blocks[i + 1]);
    while (pending || i < blocks.length) {
        const b = pending || blocks[i];
        if (b.kind === 'head') {
            closeBand(false);
            const next = blocks[i + 1];
            // the heading needs room for its first question under it - or for that question cut at a line break: its first
            // lines under the heading and the rest (with whatever must stay with it) in the right column (two columns) or
            // at the top of the next page (one column)
            const left = pageHeight - page.used - h(b);
            const keep = next && next.keepWithNext && blocks[i + 2] ? startOf(blocks[i + 2]) : 0;
            let fits = !next || h(next) + keep <= left;
            if (!fits && next.split && left >= Math.max(minSplitPx, splitGap(next, nCols === 1))) {
                fits = (breaks[next.key] || []).some(y => y >= minSplitPx / 2 && y <= left && h(next) - y >= minSplitPx / 2
                    && (nCols === 1 || h(next) - y + keep <= left));
            }
            if (page.bands.length > 0 && (b.pageBreak || !fits)) newPage();
            startBand(b);
            i += 1;
            continue;
        }
        if (!band) startBand(null);
        const avail = pageHeight - page.used;
        const bh = h(b);
        const need = b.keepWithNext && following() ? bh + startOf(following()) : bh;
        // a block taller than a whole page still goes on its own page instead of being pushed on forever
        const freshPage = page.fresh && page.bands.length === 1 && band.colH.every(x => x === 0);
        const room = avail - band.colH[band.col];
        const cut = Math.max(0, cuts[b.key] || 0);
        const full = heights[b.key] || 0;
        // the rest goes to the top of the next column of this band, so it must fit there (with whatever must stay with
        // it); from the last column it goes to the next page
        const nextColRoom = band.col < nCols - 1 ? avail - band.colH[band.col + 1] : Infinity;
        const keepH = b.keepWithNext && following() ? startOf(following()) : 0;
        const cutAt = b.split && !pending && room >= Math.max(minSplitPx, splitGap(b, band.col === nCols - 1))
            ? (breaks[b.key] || []).filter(y => y <= room && y >= minSplitPx / 2 && full - y >= minSplitPx / 2 && full - y + keepH <= nextColRoom).pop()
            : undefined;
        if (band.colH[band.col] + need <= avail || freshPage) {
            band.cols[band.col].push(b); band.colH[band.col] += bh; take();
        } else if (!b.keepWithNext && cut > 0 && bh - cut <= room) {
            // fits with a smaller picture: shrink the picture just enough
            const fitPx = Math.min(cut, Math.ceil(bh - room) + 1);
            const placed = { ...b, fitPx };
            band.cols[band.col].push(placed); band.colH[band.col] += bh - fitPx; take();
        } else if (cutAt) {
            // the first lines fit here, the rest continues at the top of the next column
            band.cols[band.col].push({ ...b, key: `${b.key}#head`, part: 'head', split: false, clip: [0, cutAt], whole: b });
            band.colH[band.col] += cutAt;
            take();
            pending = { ...b, key: `${b.key}#tail`, part: 'tail', split: false, clip: [cutAt, full], whole: b };
        } else if (band.col < nCols - 1 && !(band.head && !page.fresh && band.cols.every(c => c.length === 0) && h(band.head) + need <= pageHeight)) {
            // (a heading's band never starts in its right column with the left one empty: see below)
            band.col += 1;
        } else if (band.head && !band.head.contd && band.colH.every(x => x === 0) && !page.fresh && h(band.head) + need <= pageHeight) {
            // nothing of this subject fits on this page: take its heading along to the next page
            const head = band.head;
            page.bands.pop();
            page.used -= h(head);
            band = null;
            newPage();
            startBand(head);
        } else {
            const head = band.head;
            closeBand(true);
            newPage();
            // the subject's heading is printed once, where it starts: a page it runs on to starts with its next question
            startBand(null);
        }
    }
    closeBand(false);
    pages.push(page);
    // the first page always stays: it carries the paper header
    return pages.filter((p, i) => i === 0 || p.bands.some(bd => bd.head || bd.cols.some(c => c.length)));
}
