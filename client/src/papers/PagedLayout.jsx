// Lays a paper out on real A4 pages: every block is measured, then the left column is filled, then the right column, then
// the next page. A subject heading spans both columns; when a subject ends half-way down a page its questions are shared
// evenly between the two columns before the next subject starts. Questions stay whole; only where that would leave a very
// large gap does one continue in the next column, cut between two lines (lineBreaks below) - never through a line, formula,
// option or match table, and never between its text and its picture or table. Small gaps are shared out between the questions.
// When a question with a picture is a little too tall for the room left in a column, its picture is drawn smaller so the
// question still fits there (no large empty gaps). The screen shows exactly these pages and printing prints exactly these
// pages, so the preview is the paper.
import { useEffect, useLayoutEffect, useRef, useState, useCallback, Fragment } from 'react';
import { pack } from './pagePacking.js';

const MM = 96 / 25.4; // CSS px per millimetre
export const PAGE = { widthMm: 188, heightMm: 270, gapMm: 7, footerMm: 6 }; // content area inside @page margins of 12 x 11 mm
const MAX_SPREAD_MM = 6; // a small gap at the end of a column is shared out: at most this much extra between two questions
const MIN_FIG_MM = 22; // a picture is never drawn smaller than this to make a question fit

/**
 * Picture of a measured question block: how tall its picture is, and how much the block can lose by drawing the picture
 * smaller. Pictures beside the text only make the block shorter while the picture is taller than the text next to it.
 */
function pictureInfo(el) {
    const fig = el.querySelector('.pq-fig');
    const img = fig && fig.querySelector('img');
    if (!img) return null;
    const figPx = img.getBoundingClientRect().height;
    if (!(figPx > 0)) return null;
    const side = fig.classList.contains('side');
    const main = side ? (el.querySelector('.pq-main')?.getBoundingClientRect().height || 0) : 0;
    const minFig = Math.min(figPx, Math.max(MIN_FIG_MM * MM, figPx * 0.55));
    const cut = side ? Math.max(main, figPx) - Math.max(main, minFig) : figPx - minFig;
    return { figPx, side, main, cut: Math.max(0, cut - 2) };
}

// Parts of a question that must never be cut through: a picture, a formula piece, an option, a match table.
const KEEP_OPTS_MM = 60; // options no taller than this stay together
const ATOMS = 'img, svg, .pq-fig, .pq-opt, .pq-match, .pq-num, .pq-key, .katex .base, .katex-display:not(.math-wrap), .resizable-diagram-wrap';

/**
 * Heights (px from the top of a measured question) where it can be cut between two lines: every line of text and every
 * atom (ATOMS) is a box, and a cut is allowed in the gap below one box where no box is crossed. Returned ascending.
 * A question with a picture or a match table is cut only below it: its text and its picture are read together.
 */
function lineBreaks(el) {
    const top = el.getBoundingClientRect().top;
    const boxes = [];
    // short options are one piece: "(a)" is never left alone with (b) (c) (d) in the next column
    el.querySelectorAll('.pq-opts').forEach(o => {
        const r = o.getBoundingClientRect();
        if (r.height <= KEEP_OPTS_MM * MM) boxes.push([r.top - top, r.bottom - top]);
    });
    const together = Math.max(0, ...[...el.querySelectorAll('.pq-fig, .pq-match')].map(x => x.getBoundingClientRect().bottom - top));
    el.querySelectorAll(ATOMS).forEach(a => {
        if (a.parentElement && a.parentElement.closest(ATOMS)) return; // inside a bigger atom
        const r = a.getBoundingClientRect();
        if (r.height > 0) boxes.push([r.top - top, r.bottom - top]);
    });
    // text lines outside the atoms: one box per line fragment
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        // (the measuring copy is visibility: hidden as a whole, so hidden text cannot be told apart here: all text counts)
        if (!n.nodeValue.trim() || (n.parentElement && n.parentElement.closest(ATOMS))) continue;
        range.selectNodeContents(n);
        [...range.getClientRects()].forEach(r => { if (r.height > 0) boxes.push([r.top - top, r.bottom - top]); });
    }
    const out = [];
    boxes.forEach(([, bottom]) => {
        // the next box below this one: the cut goes half-way through the gap between them
        const next = boxes.reduce((m, [t]) => (t >= bottom - 0.5 && t < m ? t : m), Infinity);
        if (!Number.isFinite(next)) return;
        const y = (bottom + Math.max(bottom, next)) / 2;
        if (y < together) return;
        if (boxes.some(([t, b]) => t < y - 0.5 && b > y + 0.5)) return;
        out.push(Math.round(y * 10) / 10);
    });
    return [...new Set(out)].sort((a, b) => a - b);
}

export default function PagedLayout({
    top, blocks, twoCol, fontSizePt, lineHeight = 1.38, fontFamily, renderBlock, footer, layoutKey = '', autoFit = true, watermark = null,
    onOptionsOverflow = null,
    onWideMath = null, // ([block key, scale]): a formula in its text is wider than its place (1), or its match table is wider than the column (< 1: how much smaller the table must be)
    onProgress = null, // (shown, total): pages are put on screen a few at a time; printing waits until all are there
    columnRule = false, // a thin line between the two columns
}) {
    const measureRef = useRef(null);
    const [pages, setPages] = useState(null);
    const timer = useRef(null);
    const lastSig = useRef('');
    // Pages are put on screen a few at a time (a 60-page solutions paper drawn in one go froze the browser for seconds).
    const [shown, setShown] = useState(0);
    const shownRef = useRef(0);
    const totalPages = pages ? pages.list.length : 0;
    useEffect(() => {
        if (!totalPages) return undefined;
        let n = Math.min(totalPages, Math.max(shownRef.current, 3));
        let timer = null;
        const step = () => {
            shownRef.current = n;
            setShown(n);
            if (n < totalPages) {
                n = Math.min(totalPages, n + 4);
                timer = setTimeout(step, 16);
            }
        };
        step();
        return () => clearTimeout(timer);
    }, [pages, totalPages]);
    useEffect(() => { if (onProgress) onProgress(Math.min(shown, totalPages), totalPages); }, [shown, totalPages]); // eslint-disable-line react-hooks/exhaustive-deps

    const colWidthMm = twoCol ? (PAGE.widthMm - PAGE.gapMm) / 2 : PAGE.widthMm;
    // both columns exactly the same width as where their blocks were measured (the column rule takes 0.3 mm)
    const itemWidth = twoCol ? `calc(${colWidthMm}mm - 0.3mm)` : `${PAGE.widthMm}mm`;
    const pageHeight = (PAGE.heightMm - PAGE.footerMm) * MM;
    const textStyle = { fontSize: `${fontSizePt}pt`, lineHeight, ...(fontFamily ? { fontFamily } : {}) };

    const measureBlocks = blocks;
    // The measuring copy is drawn a batch at a time too (drawing 600 questions and solution pieces at once froze the
    // browser); the pages are laid out once every block is drawn.
    const [drawn, setDrawn] = useState(0);
    useEffect(() => {
        let n = 0;
        let timer = null;
        const step = () => {
            n = Math.min(measureBlocks.length, n + 40);
            setDrawn(n);
            if (n < measureBlocks.length) timer = setTimeout(step, 0);
        };
        step();
        return () => clearTimeout(timer);
    }, [measureBlocks]);
    const allDrawn = drawn >= measureBlocks.length;

    const measure = useCallback(() => {
        const root = measureRef.current;
        // while the print dialog is open the page is laid out for paper; keep the pages exactly as they were shown
        if (!root || window.matchMedia?.('print').matches) return;
        // options wider than their cells (a formula prints wider than its text suggests): ask for fewer per line and measure
        // again once they are redrawn. All questions are checked in one pass here (checking each question on its own made
        // the browser lay out the whole paper again for every question).
        if (onOptionsOverflow) {
            const tight = [];
            // an option whose text breaks onto a second line ("0.003 / 4 nm", "6.27 × / 10^7 J") gets a wider cell: four in a line
            // become two, two become one
            const twoLines = fontSizePt * (96 / 72) * lineHeight * 1.7;
            root.querySelectorAll('.pq-opts[data-opts]').forEach(el => {
                const cols = Number(el.getAttribute('data-cols')) || 1;
                const opts = [...el.children];
                if (cols <= 1) {
                    // one per line and still wider than the column (a piece of a formula that cannot wrap): that option is set
                    // smaller so nothing draws into the next column. fits[i] = how much of option i fits (1 = all of it)
                    const fits = opts.map(o => (o.scrollWidth > o.clientWidth + 1 ? o.clientWidth / o.scrollWidth : 1));
                    if (fits.some(f => f < 1)) tight.push([el.getAttribute('data-opts'), 1, fits]);
                    return;
                }
                const overflow = opts.some(o => o.scrollWidth > o.clientWidth + 1);
                // (a picture is taller than two lines anyway: picture options stay two in a line)
                const wraps = opts.some(o => !o.querySelector('img') && o.getBoundingClientRect().height > twoLines);
                if (overflow || wraps) tight.push([el.getAttribute('data-opts'), cols >= 4 ? 2 : 1]);
            });
            // fewer per line: measure again once redrawn. A smaller font only (or one already at its smallest) does not hold up
            // the layout: the page is packed now and again when the smaller options are drawn
            if (tight.length) onOptionsOverflow(tight);
            if (tight.some(t => t.length === 2)) return;
        }
        // the same for a formula in the question's text or in a match table's cell: that question is drawn again with formulas
        // that may wrap anywhere between their symbols, so nothing is printed over the next cell or column
        if (onWideMath) {
            const wide = [];
            root.querySelectorAll('[data-mkey] .pq, [data-mkey] .pq-solpart').forEach(el => {
                const over = !el.matches('.pq-wide') && [...el.querySelectorAll('.katex .base')].some(x => {
                    const place = x.closest('td, .pq-stem, .pq-stmt > span, .pq-sol');
                    return place && place.tagName !== 'TD' && x.getBoundingClientRect().right > place.getBoundingClientRect().right + 1;
                });
                const table = el.querySelector('.pq-match');
                const room = table ? table.parentElement.getBoundingClientRect().width : 0;
                const scale = table && !el.matches('.pq-tight') && table.getBoundingClientRect().width > room + 1 ? (room / table.getBoundingClientRect().width) * 0.97 : 1;
                if (over || scale < 1) wide.push([el.closest('[data-mkey]').getAttribute('data-mkey'), scale]);
            });
            if (wide.length) { onWideMath(wide); return; }
        }
        const heights = {};
        const cuts = {};
        const pics = {};
        const breaks = {}; // a question that may continue in the next column: where it can be cut between two lines
        root.querySelectorAll('[data-mkey]').forEach(el => {
            const key = el.getAttribute('data-mkey');
            const box = el.getBoundingClientRect();
            heights[key] = box.height;
            if (el.getAttribute('data-split') === '1') breaks[key] = lineBreaks(el);
            const info = autoFit ? pictureInfo(el) : null;
            if (info) { pics[key] = info; if (info.cut > 0) cuts[key] = info.cut; }
        });
        const topHeight = heights.__top || 0;
        const list = pack(blocks, heights, topHeight, pageHeight, twoCol, cuts, { breaks });
        // same pages as before (a picture loaded but nothing moved): keep the current pages, nothing is drawn again
        // (heights and picture sizes are part of it: a shrunk picture's size and an oversized block's zoom depend on them)
        const sig = JSON.stringify([
            list.map(p => p.bands.map(bd => [bd.head && bd.head.key, bd.cols.map(c => c.map(b => `${b.key}:${b.fitPx || 0}:${b.clip ? b.clip.join('-') : ''}`))])),
            Object.entries(heights).map(([k, v]) => `${k}=${Math.round(v)}`),
            Object.entries(pics).map(([k, v]) => `${k}=${Math.round(v.figPx)}/${Math.round(v.main)}`),
        ]);
        if (sig === lastSig.current) return;
        lastSig.current = sig;
        setPages({ list, heights, topHeight, pics });
    }, [blocks, pageHeight, twoCol, autoFit, fontSizePt, lineHeight]); // eslint-disable-line react-hooks/exhaustive-deps -- onOptionsOverflow and onWideMath only set state

    useLayoutEffect(() => {
        if (!allDrawn) return undefined;
        measure();
        const again = () => { clearTimeout(timer.current); timer.current = setTimeout(measure, 120); };
        const root = measureRef.current;
        // any block changing height (a picture finished loading and took its real size, a font arrived) lays the pages out again
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(again) : null;
        root?.querySelectorAll('[data-mkey]').forEach(el => ro?.observe(el));
        root?.addEventListener('load', again, true);
        root?.addEventListener('error', again, true);
        if (document.fonts?.ready) document.fonts.ready.then(again);
        return () => { ro?.disconnect(); root?.removeEventListener('load', again, true); root?.removeEventListener('error', again, true); clearTimeout(timer.current); };
    }, [measure, fontSizePt, lineHeight, fontFamily, layoutKey, allDrawn]); // layoutKey: anything else that changes heights

    // what a block on a page needs to know (the measuring copy gets nothing):
    //   colStart - it is the first block of its column (a continued solution then says whose solution it is)
    //   figPx    - picture height for a block that was fitted with a smaller picture
    const extraFor = (b, colStart) => {
        const out = { colStart };
        const info = b.fitPx && pages?.pics[b.key];
        if (info) {
            const figPx = info.side ? Math.max(info.main, info.figPx) - b.fitPx : info.figPx - b.fitPx;
            out.figPx = Math.max(MIN_FIG_MM * MM * 0.9, figPx);
        }
        return out;
    };

    // Extra space between the questions of each column of a page that runs on to the next one, so that its columns end near
    // the foot of the page instead of leaving the rest empty there.
    const spreadOf = (p, pi, bi) => {
        const bd = p.bands[bi];
        const next = pages.list[pi + 1];
        if (bi !== p.bands.length - 1 || !next || next.bands[0]?.head) return bd.cols.map(() => 0);
        const headH = (x) => (x.head ? pages.heights[x.head.key] || 0 : 0);
        const before = p.bands.slice(0, bi).reduce((n, x) => n + headH(x) + x.height, pi === 0 ? pages.topHeight : 0);
        const room = pageHeight - before - headH(bd) - 2;
        return bd.cols.map((c, ci) => (c.length > 1 ? Math.max(0, Math.min(MAX_SPREAD_MM * MM, (room - bd.colH[ci]) / (c.length - 1))) : 0));
    };

    return (
        <>
            {/* invisible copy used only to measure every block at its printed width */}
            <div aria-hidden className="sheet pl-measure" style={{ position: 'absolute', left: -10000, top: 0, visibility: 'hidden', ...textStyle }} ref={measureRef}>
                <div data-mkey="__top" style={{ width: `${PAGE.widthMm}mm`, display: 'flow-root' }}>{top}</div>
                {measureBlocks.slice(0, drawn).map(b => (
                    <div key={b.key} data-mkey={b.key} data-split={b.split ? '1' : undefined} style={{ width: b.kind === 'head' ? `${PAGE.widthMm}mm` : itemWidth, display: 'flow-root' }}>{renderBlock(b)}</div>
                ))}
            </div>

            {!pages && <div className="sheet-page mx-auto bg-white shadow-lg" style={{ width: '210mm', height: '297mm' }} />}
            {pages && pages.list.map((p, pi) => (pi >= shown ? (
                // not drawn yet: an empty page of the same size keeps the scroll position steady
                <div key={pi} className="sheet-page mx-auto mb-6 bg-white shadow-lg" style={{ width: '210mm', height: '297mm' }} />
            ) : (
                <div key={pi} className="sheet sheet-page mx-auto mb-6 bg-white shadow-lg" style={{ width: '210mm', height: '297mm', padding: '12mm 11mm', ...textStyle, position: 'relative', overflow: 'hidden', contentVisibility: 'auto', containIntrinsicSize: '210mm 297mm' }}>
                    {watermark && (
                        <div className="sheet-mark" aria-hidden style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', zIndex: 0 }}>
                            <img src={watermark.src} alt="" style={{ width: `${Math.round(110 * watermark.scale)}mm`, height: 'auto', opacity: watermark.opacity }} onError={e => { e.currentTarget.style.display = 'none'; }} />
                        </div>
                    )}
                    <div style={{ height: `${PAGE.heightMm - PAGE.footerMm}mm`, overflow: 'hidden', position: 'relative', zIndex: 1 }}>
                        {pi === 0 && <div style={{ display: 'flow-root' }}>{top}</div>}
                        {p.bands.map((bd, bi) => {
                            const spread = spreadOf(p, pi, bi);
                            return (
                            <Fragment key={bi}>
                                {bd.head && <div style={{ display: 'flow-root' }}>{renderBlock(bd.head)}</div>}
                                <div style={{ display: 'flex', gap: 0 }}>
                                    {bd.cols.map((col, ci) => (
                                        <div key={ci} style={{
                                            width: itemWidth, flexShrink: 0, boxSizing: 'content-box',
                                            ...(ci === 1 ? { marginLeft: `${PAGE.gapMm / 2}mm`, paddingLeft: `${PAGE.gapMm / 2}mm`, borderLeft: columnRule ? '0.3mm solid #888' : '0.3mm solid transparent' } : {}),
                                        }}>
                                            {col.map((b, bIndex) => {
                                                // a question taller than a whole page (a very long solution) is shrunk to fit instead of being cut off
                                                const room = pageHeight - (bd.head ? (pages.heights[bd.head.key] || 0) : 0) - (pi === 0 ? pages.topHeight : 0);
                                                if (b.clip) {
                                                    // part of a question that runs on into the next column: the whole question, shown through a
                                                    // window from one line break to the next (exactly as it was measured, so under the key it was measured with:
                                                    // what was found for that key, such as a smaller table, changes its height)
                                                    const [from, to] = b.clip;
                                                    return (
                                                        <div key={b.key} style={{ height: `${to - from}px`, overflow: 'hidden', ...(bIndex ? { marginTop: `${spread[ci]}px` } : {}) }}>
                                                            <div style={{ display: 'flow-root', marginTop: `${-from}px` }}>{renderBlock({ ...b, key: b.key.replace(/(#head|#tail)+$/, ''), part: undefined, clip: undefined }, extraFor(b, bIndex === 0))}</div>
                                                        </div>
                                                    );
                                                }
                                                const bh = (pages.heights[b.key] || 0) - (b.fitPx || 0);
                                                const zoom = bh > room && room > 0 ? Math.max(0.5, (room - 8) / bh) : 1;
                                                return <div key={b.key} style={{ display: 'flow-root', ...(bIndex && spread[ci] ? { marginTop: `${spread[ci]}px` } : {}), ...(zoom < 1 ? { zoom } : {}) }}>{renderBlock(b, extraFor(b, bIndex === 0))}</div>;
                                            })}
                                        </div>
                                    ))}
                                </div>
                            </Fragment>
                            );
                        })}
                    </div>
                    <div className="sheet-foot" style={{ position: 'absolute', left: '11mm', right: '11mm', bottom: '10mm', textAlign: 'center', fontSize: '0.85em', zIndex: 1 }}>
                        {footer ? footer(pi + 1, pages.list.length) : `Page ${pi + 1} of ${pages.list.length}`}
                    </div>
                </div>
            )))}
        </>
    );
}
