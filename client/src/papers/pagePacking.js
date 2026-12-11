// Page packing for PagedLayout, kept free of React so the tests can run it.

/**
 * Packs measured blocks into pages. Pure (tested). heights: block key -> px.
 * cuts (optional): block key -> px the block can lose by drawing its picture smaller. A block that is a little too tall for
 * the room left is placed anyway with a smaller picture (it is returned as { ...block, fitPx }) instead of leaving the rest
 * of the column empty.
 */
export function pack(blocks, heights, topHeight, pageHeight, twoCol, cuts = {}) {
    const nCols = twoCol ? 2 : 1;
    const h = (b) => (heights[b.key] || 0) - (b.fitPx || 0);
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
            const items = [...band.cols[0], ...band.cols[1]];
            const total = items.reduce((n, b) => n + h(b), 0);
            let best = { k: items.length, max: total }; let left = 0;
            for (let k = 0; k <= items.length; k++) {
                const max = Math.max(left, total - left);
                if (max < best.max - 0.5) best = { k, max };
                if (k < items.length) left += h(items[k]);
            }
            band.cols = [items.slice(0, best.k), items.slice(best.k)];
            band.colH = band.cols.map(c => c.reduce((n, b) => n + h(b), 0));
        }
        band.height = Math.max(...band.colH);
        page.used += band.height;
        band = null;
    };
    const newPage = () => { pages.push(page); page = { bands: [], used: 0, fresh: true }; };

    let i = 0;
    while (i < blocks.length) {
        const b = blocks[i];
        if (b.kind === 'head') {
            closeBand(false);
            const next = blocks[i + 1];
            if (page.bands.length > 0 && (b.pageBreak || page.used + h(b) + (next ? h(next) : 0) > pageHeight)) newPage();
            startBand(b);
            i += 1;
            continue;
        }
        if (!band) startBand(null);
        const avail = pageHeight - page.used;
        const bh = h(b);
        const need = b.keepWithNext && blocks[i + 1] ? bh + h(blocks[i + 1]) : bh;
        // a block taller than a whole page still goes on its own page instead of being pushed on forever
        const freshPage = page.fresh && page.bands.length === 1 && band.colH.every(x => x === 0);
        const room = avail - band.colH[band.col];
        const cut = Math.max(0, cuts[b.key] || 0);
        if (band.colH[band.col] + need <= avail || freshPage) {
            band.cols[band.col].push(b); band.colH[band.col] += bh; i += 1;
        } else if (!b.keepWithNext && cut > 0 && bh - cut <= room) {
            // fits with a smaller picture: shrink the picture just enough
            const fitPx = Math.min(cut, Math.ceil(bh - room) + 1);
            const placed = { ...b, fitPx };
            band.cols[band.col].push(placed); band.colH[band.col] += bh - fitPx; i += 1;
        } else if (band.col < nCols - 1) {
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
            // the "continued" heading is left out when it would not leave room for the next question
            const fits = head && h(head) + need <= pageHeight;
            startBand(fits ? (head.contd ? head : { ...head, key: `${head.key}-contd`, contd: true }) : null);
        }
    }
    closeBand(false);
    pages.push(page);
    // the first page always stays: it carries the paper header
    return pages.filter((p, i) => i === 0 || p.bands.some(bd => bd.head || bd.cols.some(c => c.length)));
}
