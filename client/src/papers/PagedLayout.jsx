// Lays a paper out on real A4 pages: every block is measured, then the left column is filled, then the right column, then
// the next page. A subject heading spans both columns; when a subject ends half-way down a page its questions are shared
// evenly between the two columns before the next subject starts. A question is never split across columns or pages.
// The screen shows exactly these pages and printing prints exactly these pages, so the preview is the paper.
import { useLayoutEffect, useRef, useState, useCallback, Fragment } from 'react';
import { pack } from './pagePacking.js';

const MM = 96 / 25.4; // CSS px per millimetre
export const PAGE = { widthMm: 188, heightMm: 270, gapMm: 7, footerMm: 6 }; // content area inside @page margins of 12 x 11 mm

export default function PagedLayout({ top, blocks, twoCol, fontSizePt, renderBlock, footer, layoutKey = "" }) {
    const measureRef = useRef(null);
    const [pages, setPages] = useState(null);
    const timer = useRef(null);

    const colWidthMm = twoCol ? (PAGE.widthMm - PAGE.gapMm) / 2 : PAGE.widthMm;
    // both columns exactly the same width as where their blocks were measured (the column rule takes 0.3 mm)
    const itemWidth = twoCol ? `calc(${colWidthMm}mm - 0.3mm)` : `${PAGE.widthMm}mm`;
    const pageHeight = (PAGE.heightMm - PAGE.footerMm) * MM;

    const measure = useCallback(() => {
        const root = measureRef.current;
        // while the print dialog is open the page is laid out for paper; keep the pages exactly as they were shown
        if (!root || window.matchMedia?.('print').matches) return;
        const heights = {};
        root.querySelectorAll('[data-mkey]').forEach(el => { heights[el.getAttribute('data-mkey')] = el.getBoundingClientRect().height; });
        // continued headings are the same height as their originals
        blocks.forEach(b => { if (b.kind === 'head') heights[`${b.key}-contd`] = heights[b.key]; });
        const topHeight = heights.__top || 0;
        setPages({ list: pack(blocks, heights, topHeight, pageHeight, twoCol), heights, topHeight });
    }, [blocks, pageHeight, twoCol]);

    useLayoutEffect(() => {
        measure();
        const again = () => { clearTimeout(timer.current); timer.current = setTimeout(measure, 120); };
        const root = measureRef.current;
        // any block changing height (a picture finished loading and took its real size, a font arrived) lays the pages out again
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(again) : null;
        root?.querySelectorAll('[data-mkey]').forEach(el => ro?.observe(el));
        root?.addEventListener('load', again, true);
        if (document.fonts?.ready) document.fonts.ready.then(again);
        return () => { ro?.disconnect(); root?.removeEventListener('load', again, true); clearTimeout(timer.current); };
    }, [measure, fontSizePt, layoutKey]); // layoutKey: anything else that changes heights (e.g. instructions shown)

    return (
        <>
            {/* invisible copy used only to measure every block at its printed width */}
            <div aria-hidden className="sheet pl-measure" style={{ position: 'absolute', left: -10000, top: 0, visibility: 'hidden', fontSize: `${fontSizePt}pt`, lineHeight: 1.38 }} ref={measureRef}>
                <div data-mkey="__top" style={{ width: `${PAGE.widthMm}mm`, display: 'flow-root' }}>{top}</div>
                {blocks.map(b => (
                    <div key={b.key} data-mkey={b.key} style={{ width: b.kind === 'head' ? `${PAGE.widthMm}mm` : itemWidth, display: 'flow-root' }}>{renderBlock(b)}</div>
                ))}
            </div>

            {!pages && <div className="sheet-page mx-auto bg-white shadow-lg" style={{ width: '210mm', height: '297mm' }} />}
            {pages && pages.list.map((p, pi) => (
                <div key={pi} className="sheet sheet-page mx-auto mb-6 bg-white shadow-lg" style={{ width: '210mm', height: '297mm', padding: '12mm 11mm', fontSize: `${fontSizePt}pt`, lineHeight: 1.38, position: 'relative', overflow: 'hidden' }}>
                    <div style={{ height: `${PAGE.heightMm - PAGE.footerMm}mm`, overflow: 'hidden' }}>
                        {pi === 0 && <div style={{ display: 'flow-root' }}>{top}</div>}
                        {p.bands.map((bd, bi) => (
                            <Fragment key={bi}>
                                {bd.head && <div style={{ display: 'flow-root' }}>{renderBlock(bd.head)}</div>}
                                <div style={{ display: 'flex', gap: 0 }}>
                                    {bd.cols.map((col, ci) => (
                                        <div key={ci} style={{
                                            width: itemWidth, flexShrink: 0, boxSizing: 'content-box',
                                            ...(ci === 1 ? { marginLeft: `${PAGE.gapMm / 2}mm`, paddingLeft: `${PAGE.gapMm / 2}mm`, borderLeft: '0.3mm solid #888' } : {}),
                                        }}>
                                            {col.map(b => {
                                                // a question taller than a whole page (a very long solution) is shrunk to fit instead of being cut off
                                                const room = pageHeight - (bd.head ? (pages.heights[bd.head.key] || 0) : 0) - (pi === 0 ? pages.topHeight : 0);
                                                const bh = pages.heights[b.key] || 0;
                                                const zoom = bh > room && room > 0 ? Math.max(0.5, (room - 8) / bh) : 1;
                                                return <div key={b.key} style={{ display: 'flow-root', ...(zoom < 1 ? { zoom } : {}) }}>{renderBlock(b)}</div>;
                                            })}
                                        </div>
                                    ))}
                                </div>
                            </Fragment>
                        ))}
                    </div>
                    <div className="sheet-foot" style={{ position: 'absolute', left: '11mm', right: '11mm', bottom: '10mm', textAlign: 'center', fontSize: '0.85em' }}>
                        {footer ? footer(pi + 1, pages.list.length) : `Page ${pi + 1} of ${pages.list.length}`}
                    </div>
                </div>
            ))}
        </>
    );
}
