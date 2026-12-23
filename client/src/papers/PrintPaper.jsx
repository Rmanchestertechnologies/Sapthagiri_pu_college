// The printed paper. Layout settings on the left, the A4 paper on the right exactly as it prints. "Print / Save as PDF" uses
// the browser's own print, so what you see is what comes out. The settings (columns, options per line, labels, pictures,
// font, spacing, marks, watermark, ...) are saved with the paper, and the look is remembered for the next paper.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useParams, useLocation } from 'react-router-dom';
import { Printer } from 'lucide-react';
import MathRenderer from '../components/MathRenderer';
import QuestionImage from '../components/QuestionImage';
import { buildQuestionPreview } from '../components/question/previewModel';
import { loadExam, errorText, questionKey, qid, isNumericalQ, savePrintSettings } from './paperApi';
import { EXAM_TYPES, realTags } from './examTypes';
import { TopBar, Btn, Loading, ErrorBox, fmtDate } from './ui';
import PagedLayout, { PAGE } from './PagedLayout';
import PrintSettingsPanel from './PrintSettingsPanel';
import { buildPaperSet, setsUnavailableReason, printedCorrectIndices } from './paperSets';
import { splitSolution } from './solutionParts';
import {
    FONTS, LINE_HEIGHTS, GAPS, defaultPrintSettings, normalizePrintSettings, startingSettings, optionMark, questionOptionLabels, figureBeside, figureHeightMm,
} from './printSettings';

const LAST_LOOK_KEY = 'paper-print-look'; // the look last used on this computer, the starting point for the next paper
const LOGO = '/SapthagiriLogo.png';

/** Visible length of a piece of text (maths commands and markup do not take space on paper). */
function visibleLength(text) {
    return String(text || '')
        .replace(/\\(?:frac|dfrac)\{([^}]*)\}\{([^}]*)\}/g, '$1/$2')
        .replace(/\\[a-zA-Z]+/g, 'x')
        .replace(/[{}$^_]/g, '')
        .replace(/<[^>]+>/g, '')
        .trim().length;
}
const hasImage = (t) => /\{\{IMG::|!\[|<img|res\.cloudinary\.com|\.(png|jpe?g|webp|gif|svg)\b/i.test(String(t || ''));

/** 4 = all options on one line, 2 = two per line, 1 = one per line. "auto" decides from the longest option. */
function optionColumns(options, twoColumnPage, choice) {
    if (choice !== 'auto') return Number(choice) || 4;
    if (options.some(o => hasImage(o.text))) return 2;
    const longest = Math.max(0, ...options.map(o => visibleLength(o.text)));
    // two per line up to ~30 characters on a half-page column (match codes such as "A-(2), B-(3), C-(1), D-(4)" fit);
    // anything that still does not fit its cell is moved to fewer per line after measuring (see fitCols)
    const short = twoColumnPage ? 10 : 18;
    const medium = twoColumnPage ? 30 : 60;
    if (longest <= short) return 4;
    if (longest <= medium) return 2;
    return 1;
}

function T({ v, opt = false }) {
    if (!v) return null;
    return <MathRenderer inline text={v} isOption={opt} />;
}

/**
 * A question's picture at a fixed height (upscaled when the file is small), narrower when a wide picture would not fit the
 * width. `overridePx` draws it smaller so its question fits the page.
 */
// height / width of each picture file, once loaded (shared, so the measuring copy and the page decide alike)
const pictureRatio = new Map();
// a picture wider than this (width / height) goes below the text even when pictures sit beside it: beside the text a
// long reaction scheme or a wide graph would be squeezed into a narrow strip
const WIDE_PICTURE = 1.8;

/**
 * A question's text. A displayed formula wider than the column (a LaTeX table of match columns cannot wrap) is drawn smaller
 * until it fits, instead of being cut off at the column's edge.
 */
function Stem({ v }) {
    const ref = useRef(null);
    useLayoutEffect(() => {
        let live = true;
        const fit = () => {
            const box = ref.current;
            if (!live || !box) return;
            box.querySelectorAll('.katex-display').forEach(el => {
                el.style.zoom = '';
                if (el.scrollWidth > box.clientWidth + 1) el.style.zoom = String(Math.max(0.5, box.clientWidth / el.scrollWidth));
            });
        };
        fit();
        document.fonts?.ready?.then(fit);
        return () => { live = false; };
    }, [v]);
    return <div className="pq-stem" ref={ref}><T v={v} /></div>;
}

function Figure({ src, number, heightMm, maxWidthMm, overridePx, onRatio }) {
    const [ratio, setRatio] = useState(() => pictureRatio.get(src) || 0); // height / width of the picture file
    const mm = ratio > 0 ? Math.min(heightMm, maxWidthMm * ratio) : heightMm;
    const height = overridePx ? `${overridePx}px` : `${mm}mm`;
    return (
        <QuestionImage src={src} alt={`Figure for question ${number}`}
            onLoad={e => { const im = e.currentTarget; if (im.naturalWidth > 0) { const r = im.naturalHeight / im.naturalWidth; pictureRatio.set(src, r); setRatio(r); if (onRatio) onRatio(r); } }}
            style={{ height, width: 'auto', maxWidth: '100%', objectFit: 'contain', objectPosition: 'left center', display: 'block' }} />
    );
}

// memo: the pages are laid out again when a picture loads; questions whose props did not change are not drawn again
// (a long question that continues in the next column is drawn whole and shown through two windows: PagedLayout.jsx)
// the smallest an option is set to make a long formula fit its column (below that it would be hard to read)
const MIN_OPT_SCALE = 0.7;
const MIN_TABLE_SCALE = 0.65; // a match table with a very wide formula is set smaller down to this; past it the formula wraps

const PrintQuestion = memo(function PrintQuestion({ q, number, marks, ps, colWidthMm, figPx, showAnswer, showSolution, showTags, fitCols, optScale, wide }) {
    const m = buildQuestionPreview(q);
    const [figRatio, setFigRatio] = useState(0); // the picture's shape once loaded (decides beside / below)
    const twoCol = ps.columns === 2;
    const planned = m ? optionColumns(m.options, twoCol, ps.optionsPerLine) : 1;
    // The plan above guesses widths from the text; a formula can print wider. The page layout checks every question's
    // options in one go when it measures (PagedLayout) and asks for fewer per line (fitCols) where one does not fit its cell.
    const cols = fitCols ? Math.min(planned, fitCols) : planned;
    if (!m) return null;
    const correctIdx = m.options.findIndex(o => o.correct);
    // beside the text only when the picture is not a wide one (its shape is known once it has loaded)
    const shape = m.diagramUrl ? (pictureRatio.get(m.diagramUrl) || figRatio) : 0;
    const beside = figureBeside(ps) && Boolean(m.diagramUrl) && shape > 0 && 1 / shape <= WIDE_PICTURE;
    const [padTop, padBottom] = GAPS[ps.gap] || GAPS.normal;
    const bodyWidthMm = colWidthMm - 9; // number column
    const figure = m.diagramUrl && (
        <div className={`pq-fig${beside ? ' side' : ''}`} style={beside ? { maxWidth: `${bodyWidthMm * 0.45}mm` } : undefined}>
            <Figure src={m.diagramUrl} number={number} heightMm={figureHeightMm(ps)} maxWidthMm={beside ? bodyWidthMm * 0.45 : bodyWidthMm} overridePx={figPx} onRatio={setFigRatio} />
        </div>
    );
    const main = (
        <>
            {m.stem && <Stem v={m.stem} />}
            {m.statements.length > 0 && (
                <div className="pq-statements">
                    {m.statements.map((s, i) => (
                        <div key={i} className="pq-stmt"><b className="pq-stmt-l">{s.label}</b><span><T v={s.text} /></span></div>
                    ))}
                </div>
            )}
            {m.outro && <Stem v={m.outro} />}
            {m.kind === 'assertion' && (
                <div className="pq-statements">
                    <div className="pq-stmt"><b className="pq-stmt-l">Assertion (A):</b><span><T v={m.assertion} /></span></div>
                    {m.reason && <div className="pq-stmt"><b className="pq-stmt-l">Reason (R):</b><span><T v={m.reason} /></span></div>}
                </div>
            )}
            {m.columns && (
                <table className={`pq-match${[...m.columns.left, ...m.columns.right].some(c => hasImage(c.text)) ? ' imgs' : ''}`} style={wide && wide < 1 ? { fontSize: `${0.9 * Math.max(MIN_TABLE_SCALE, wide)}em` } : undefined}>
                    <colgroup><col className="pq-mlc" /><col /><col className="pq-mlc" /><col /></colgroup>
                    <thead><tr><th colSpan={2}>Column I{m.columns.leftTitle ? <span style={{ fontWeight: 400 }}> ({m.columns.leftTitle})</span> : null}</th><th colSpan={2}>Column II{m.columns.rightTitle ? <span style={{ fontWeight: 400 }}> ({m.columns.rightTitle})</span> : null}</th></tr></thead>
                    <tbody>
                        {Array.from({ length: Math.max(m.columns.left.length, m.columns.right.length) }).map((_, i) => {
                            const l = m.columns.left[i]; const r = m.columns.right[i];
                            return (
                                <tr key={i}>
                                    <td className="pq-ml">{l ? `(${l.label})` : ''}</td><td>{l && <T v={l.text} />}</td>
                                    <td className="pq-ml">{r ? `(${r.label})` : ''}</td><td>{r && <T v={r.text} />}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
        </>
    );
    return (
        <div className={`pq${wide ? ' pq-wide' : ''}${wide && wide < MIN_TABLE_SCALE ? ' pq-tight' : ''}`} style={{ breakInside: 'avoid', pageBreakInside: 'avoid', padding: `${padTop}mm 0 ${padBottom}mm` }}>
            <div className="pq-row">
                <span className="pq-no">{number}.</span>
                <div className="pq-body">
                    {beside ? (
                        <div className="pq-top"><div className="pq-main">{main}</div>{figure}</div>
                    ) : (
                        <>{main}{figure}</>
                    )}
                    <>
                    {m.options.length > 0 && (
                        <div className="pq-opts" data-opts={qid(q)} data-cols={cols} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                            {m.options.map((o, i) => (
                                <div key={i} className={`pq-opt ${optScale?.[i] === 0 ? 'pq-squeeze' : ''}`}
                                    style={optScale?.[i] < 1 ? { fontSize: `${optScale[i] || MIN_OPT_SCALE}em` } : undefined}>
                                    <span className="pq-ol">{optionMark(questionOptionLabels(m, ps.labels), i)}</span>
                                    <span className="pq-ot"><T v={o.text} opt /></span>
                                </div>
                            ))}
                        </div>
                    )}
                    {m.options.length === 0 && (
                        <div className="pq-num">Answer: {showAnswer ? <b>{m.answerText || '—'}</b> : <span className="pq-blank" />}</div>
                    )}
                    {/* the right option is written as "Key: B" in the labels the options print with (1 2 3 4 / A B C D /
                        a b c d), never by underlining it */}
                    {showAnswer && m.options.length > 0 && correctIdx >= 0 && <div className="pq-key"><b>Key: {answerOf(q, ps.labels)}</b></div>}
                    {showAnswer && m.options.length > 0 && correctIdx < 0 && <div className="pq-num"><b>Answer: {m.answerText || 'not set'}</b></div>}
                    {showSolution && m.solution && (
                        <div className="pq-sol"><b>Solution: </b><span className="whitespace-pre-line"><T v={m.solution} /></span></div>
                    )}
                    {showTags && <Tags q={q} />}
                    </>
                </div>
                {ps.showMarks && marks ? <span className="pq-marks">[{marks}]</span> : null}
            </div>
        </div>
    );
});

/** One piece of a question's solution (in the Solutions view); the last piece carries the chapter and concept. */
const SolutionPart = memo(function SolutionPart({ q, number, text, first, last, wide }) {
    return (
        <div className={`pq-solpart${first ? ' first' : ''}${last ? ' last' : ''}${wide ? ' pq-wide' : ''}`}>
            <div className="pq-row">
                <span className="pq-no" aria-hidden style={{ visibility: 'hidden' }}>{number}.</span>
                <div className="pq-body">
                    <div className="pq-sol">
                        {first ? <b>Solution: </b> : null}
                        <span className="whitespace-pre-line"><T v={text} /></span>
                    </div>
                    {last && <Tags q={q} />}
                </div>
            </div>
        </div>
    );
});

/** Chapter and concept under a solution (nothing when the bank only has placeholders such as "Full Syllabus"). */
function Tags({ q }) {
    const { chapter, concept } = realTags(q);
    if (!chapter && !concept) return null;
    return <div className="pq-tag">{chapter ? <>Chapter: {chapter}</> : null}{concept ? <>{chapter ? ' · ' : ''}Concept: {concept}</> : null}</div>;
}

function answerOf(q, labels) {
    const m = buildQuestionPreview(q);
    if (!m) return '—';
    if (m.options.length === 0) return m.answerText || '—';
    const idx = printedCorrectIndices(q); // the same positions the set's OMR key checks (tests/paperSets.test.mjs)
    // the key uses the same labels as the question's printed options (see questionOptionLabels)
    const own = questionOptionLabels(m, labels);
    return idx.length ? idx.map(i => optionMark(own, i).replace(/[()]/g, '')).join(', ') : (m.answerText || '—');
}

const PRINT_CSS = `
@page { size: A4; margin: 12mm 11mm; }
.sheet { color: #000; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sheet .katex { font-size: 1.02em; }
.sheet .diagram-resize-toolbar { display: none !important; }
.pq-row { display: flex; gap: 1.6mm; align-items: flex-start; }
.pq-no { font-weight: 700; min-width: 7mm; flex-shrink: 0; }
.pq-body { flex: 1; min-width: 0; }
.pq-marks { flex-shrink: 0; font-weight: 600; font-size: 0.92em; }
.pq-top { display: flex; gap: 3mm; align-items: flex-start; }
.pq-main { flex: 1; min-width: 0; }
.pq-stem { white-space: pre-line; margin-bottom: 1mm; }
.pq-statements { margin: 0.6mm 0 1mm; }
.pq-stmt { display: flex; gap: 1.6mm; margin-bottom: 0.5mm; }
.pq-stmt-l { flex-shrink: 0; }
/* Match table: the frame is drawn inside the table (separate borders, box-sizing), so no edge falls outside the question's
   box and gets clipped (the bottom and side lines went missing with border-collapse). A full grid: a line between every
   row and every column (labels in their own column), each cell drawing only its right and bottom line so none doubles. */
.pq-match { width: 100%; box-sizing: border-box; border-collapse: separate; border-spacing: 0; border: 0.3mm solid #333; margin: 1mm 0 1.4mm; font-size: 0.9em; line-height: 1.3; }
.pq-match.imgs { table-layout: fixed; }
.pq-match img { height: auto !important; max-height: 20mm !important; min-height: 0 !important; max-width: 100% !important; width: auto !important; }
.pq-match .resizable-diagram-wrap { display: inline-block !important; margin: 0 !important; }
.pq-match th, .pq-match td { border: 0; border-right: 0.25mm solid #333; border-bottom: 0.25mm solid #333; padding: 0.7mm 1.2mm; text-align: left; vertical-align: top; overflow-wrap: break-word; }
.pq-match th:last-child, .pq-match td:last-child { border-right: 0; }
.pq-match tbody tr:last-child td { border-bottom: 0; }
.pq-match th { background: #f1f1f1; font-weight: 700; }
.pq-match td.pq-ml { text-align: center; font-weight: 700; padding: 0.7mm 0; white-space: nowrap; }
.pq-match col.pq-mlc { width: 8.5mm; }
.pq-fig { margin: 1mm 0 1.4mm; }
.pq-fig.side { margin: 0.5mm 0 1mm; flex-shrink: 0; }
.pq-opts { display: grid; column-gap: 3mm; row-gap: 0.8mm; }
.pq-opt { display: flex; gap: 1.4mm; align-items: baseline; min-width: 0; }
/* stacked fractions in options must not touch the line above or below */
.pq-opt:has(.mfrac) { padding: 0.7mm 0; }
.pq-ol { flex-shrink: 0; font-weight: 600; min-width: 6.5mm; }
.pq-ot { min-width: 0; overflow-wrap: anywhere; }
/* last resort for a formula wider than the column even when set smaller (PrintPaper optScale): it may wrap between its
   symbols rather than draw into the next column. KaTeX keeps each piece between + = → on one line (nowrap on .base). */
.pq-squeeze .katex .base { white-space: normal !important; width: auto !important; }
/* (the same for a formula in the text or a match cell, see onWideMath) */
.pq-wide :is(.pq-stem, .pq-stmt, .pq-sol) .katex .base, .pq-tight .pq-match .katex .base { white-space: normal !important; width: auto !important; }
.pq-tight .pq-match { table-layout: fixed; }
.pq-ot img { height: auto !important; max-height: 24mm !important; min-height: 12mm !important; max-width: 100% !important; width: auto !important; }
.pq-ot .resizable-diagram-wrap { display: inline-block !important; margin: 0.5mm 0 !important; }
.pq-key { margin-top: 1mm; }
.pq-num { margin-top: 1mm; }
.pq-blank { display: inline-block; width: 30mm; border-bottom: 0.3mm solid #000; }
.pq-solpart .pq-sol { margin-top: 0; border-radius: 0; }
.pq-solpart.first .pq-sol { margin-top: -0.6mm; }
.pq-solpart.last { padding-bottom: 2mm; }
.pq-tag { margin-top: 0.8mm; font-size: 0.82em; color: #333; font-style: italic; }
.pq-sol { margin-top: 1.2mm; padding: 1.2mm 2mm; border-left: 0.6mm solid #999; background: #fafafa; font-size: 0.93em; }
.sec-head { text-align: center; font-weight: 700; letter-spacing: 0.08em; border-top: 0.4mm solid #000; border-bottom: 0.4mm solid #000; padding: 1.2mm 0; margin: 3mm 0 2mm; break-after: avoid; }
.sec-sub { text-align: center; font-size: 0.9em; margin: -1mm 0 2mm; }
.key-table { break-inside: avoid; width: 100%; border-collapse: collapse; margin-bottom: 4mm; table-layout: fixed; }
.key-table td { border: 0.3mm solid #555; padding: 1mm 1mm; text-align: center; font-size: 0.95em; overflow-wrap: anywhere; }
.key-table td.k-no { background: #f1f1f1; font-weight: 700; }
@media print {
  .no-print { display: none !important; }
  html, body { background: #fff !important; }
  .print-wrap { padding: 0 !important; background: #fff !important; display: block !important; }
  .sheet { box-shadow: none !important; width: auto !important; min-height: 0 !important; padding: 0 !important; margin: 0 !important; }
  /* One sheet = one printed page, whatever paper or margins are chosen in the print dialog. A sheet is 188 x 270 mm (A4 inside
     our margins). With wider margins or smaller paper the end of every sheet spilled onto a page of its own (a 10-page paper
     came out as 20). 100vh x 100vw is the space inside the chosen margins; tan(atan2(a, b)) is a / b as a plain number: the
     sheet is drawn just small enough to fit. With margins "None" it keeps its own margins (--pad) instead of touching the edge. */
  .sheet-page {
    --pad: clamp(0mm, (100vh - 272mm) / 2, 12mm);
    box-sizing: border-box; width: 188mm !important; height: calc(270mm + var(--pad)) !important; padding-top: var(--pad) !important; margin: 0 auto !important;
    break-after: page; page-break-after: always; break-inside: avoid; content-visibility: visible !important;
    zoom: min(1, tan(atan2(100vh - 1mm, 270mm)), tan(atan2(100vw, 188mm)));
  }
  .sheet-key { padding: clamp(0mm, (100vh - 272mm) / 2, 12mm) clamp(0mm, (100vw - 188mm) / 2, 11mm) !important; }
  .sheet-page:last-child { break-after: auto; page-break-after: auto; }
  .sheet-foot { left: 0 !important; right: 0 !important; bottom: 0 !important; }
  /* the invisible measuring copy must not add blank pages at the end */
  .pl-measure { height: 0 !important; overflow: hidden !important; }
}
`;

function readLastLook() {
    try { return JSON.parse(localStorage.getItem(LAST_LOOK_KEY) || 'null'); } catch { return null; }
}

/**
 * source (optional) - papers that are not rows of the papers table (grand tests):
 *   { load(id) -> Promise<{ exam, byId }>, save(id, settings) -> Promise, back(id) -> path, backLabel, noSets: 'reason' }
 */
export default function PrintPaper({ source = null }) {
    const { id } = useParams();
    // ?view=key / solutions / answers opens the screen on that view (the grand test list links straight to them)
    const askedView = new URLSearchParams(useLocation().search).get('view');
    const [data, setData] = useState(null);
    const [err, setErr] = useState('');
    const [ps, setPs] = useState(null); // print settings
    const [saveState, setSaveState] = useState('');
    const [progress, setProgress] = useState({ shown: 0, total: 0 }); // pages drawn so far (printing waits for all)
    // questions whose options did not fit their cells at the planned number per line: qid -> options per line (PagedLayout)
    const [optFit, setOptFit] = useState({});
    // ... and options still wider than the column at one per line: qid -> font scale of each option (1 = as set, down to
    // MIN_OPT_SCALE; 0 = at MIN_OPT_SCALE and allowed to wrap inside the formula)
    const [optScale, setOptScale] = useState({});
    const widthKey = ps ? JSON.stringify([ps.fontSize, ps.font, ps.columns, ps.optionsPerLine, ps.labels, ps.lineHeight]) : '';
    const [wideKeys, setWideKeys] = useState({}); // block key -> scale of its match table (1 = only its formulas may wrap), see PagedLayout
    const onWideMath = (found) => setWideKeys(prev => { // (a table measured again, with its fonts loaded, may need to be smaller still)
        const next = { ...prev };
        found.forEach(([k, scale]) => { next[k] = (prev[k] || 1) * scale; });
        return next;
    });
    useEffect(() => { setOptFit({}); setOptScale({}); setWideKeys({}); }, [widthKey]);
    const onOptionsOverflow = (list) => {
        setOptFit(prev => {
            const next = { ...prev };
            list.forEach(([key, cols]) => { if (!next[key] || next[key] > cols) next[key] = cols; });
            return next;
        });
        setOptScale(prev => {
            let changed = false;
            const next = { ...prev };
            list.forEach(([key, , fits]) => {
                if (!fits) return;
                const row = [...(next[key] || fits.map(() => 1))];
                fits.forEach((fit, i) => {
                    if (fit >= 1 || row[i] === 0) return; // fits, or already at its last resort
                    const want = Math.floor((row[i] || 1) * fit * 0.98 * 100) / 100;
                    // smaller, down to MIN_OPT_SCALE; past that it may wrap inside the formula (0: see .pq-squeeze)
                    row[i] = want >= MIN_OPT_SCALE ? want : (row[i] > MIN_OPT_SCALE ? MIN_OPT_SCALE : 0);
                    changed = true;
                });
                next[key] = row;
            });
            return changed ? next : prev;
        });
    };
    const saveTimer = useRef(null);
    const firstSettings = useRef(null);

    useEffect(() => {
        (source ? source.load(id) : loadExam(id)).then(d => {
            setData(d);
            const start0 = startingSettings(d.exam.kind, d.exam.print, readLastLook());
            const start = ['answers', 'key', 'solutions'].includes(askedView) ? { ...start0, view: askedView } : start0;
            firstSettings.current = JSON.stringify(start);
            setPs(start);
        }).catch(e => setErr(errorText(e, 'Could not open the paper.')));
    }, [id]); // eslint-disable-line react-hooks/exhaustive-deps -- source is fixed for a route

    // every change is saved with the paper (a moment after the last click) and remembered as the look for the next paper
    useEffect(() => {
        if (!ps || !data) return undefined;
        const json = JSON.stringify(ps);
        if (json === firstSettings.current) return undefined;
        try { localStorage.setItem(LAST_LOOK_KEY, json); } catch { /* storage full or blocked */ }
        setSaveState('Saving…');
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
            (source ? source.save(id, ps) : savePrintSettings(id, ps))
                .then(() => { firstSettings.current = json; setSaveState('Saved'); })
                .catch(() => setSaveState('Not saved (works for this print)'));
        }, 1200);
        return () => clearTimeout(saveTimer.current);
    }, [ps, data, id]); // eslint-disable-line react-hooks/exhaustive-deps -- source is fixed for a route

    const startNo = ps?.startNo || 1;

    // questions per subject in print order; a repeat (same id or same text) is printed only once
    const sections = useMemo(() => {
        if (!data) return [];
        const seenIds = new Set(); const seenKeys = new Set();
        let n = startNo - 1;
        return data.exam.subjects.map(s => {
            const qs = [];
            s.ids.slice(0, s.count).forEach(x => {
                const q = data.byId.get(x);
                if (!q || seenIds.has(qid(q))) return;
                const k = questionKey(q);
                if (seenKeys.has(k)) return;
                seenIds.add(qid(q)); seenKeys.add(k);
                qs.push(q);
            });
            const nonNum = qs.filter(q => !isNumericalQ(q)); const num = qs.filter(isNumericalQ);
            const ordered = [...nonNum, ...num].map(q => ({ q, number: ++n }));
            return { ...s, items: ordered, numStart: num.length ? ordered[nonNum.length]?.number : null };
        }).filter(s => s.items.length > 0);
    }, [data, startNo]);

    // the set being printed: P is the master order above; Q / R / S come from the same input OMR grades with (paperSets.js)
    const paperSet = useMemo(() => {
        if (!data) return null;
        const unavailable = source?.noSets ? source.noSets : data.exam.kind === 'ASSIGNMENT'
            ? 'Assignments have no OMR sheet, so they print in one order.'
            : setsUnavailableReason(data.exam.raw, sections, data.byId);
        const r = buildPaperSet(data.exam.raw, sections, data.byId, unavailable ? 'P' : (ps?.paperSet || 'P'));
        return { name: r.ok && !unavailable ? (ps?.paperSet || 'P') : 'P', sections: r.sections, unavailable: r.ok ? unavailable : r.reason };
    }, [data, sections, ps?.paperSet]); // eslint-disable-line react-hooks/exhaustive-deps -- source is fixed for a route
    const setName = paperSet?.name || 'P';
    const printSections = paperSet?.sections || sections;

    const view = ps?.view || 'paper';
    const newPagePerSubject = Boolean(ps?.subjectNewPage);
    // a long question may continue in the next column (its options there) instead of leaving a big gap; off = keep whole
    const splitGapPx = 45 * (96 / 25.4); // a question is cut only when keeping it whole would leave more than 45 mm empty
    const splitGapPagePx = 70 * (96 / 25.4); // ... or 70 mm when the rest would be on the next page
    const splitOk = ps ? ps.splitQuestions !== false : true;
    // the paper as a list of blocks for the page layout: a heading per subject, then its questions
    const blocks = useMemo(() => {
        const out = [];
        printSections.forEach((s, si) => {
            out.push({ key: `h-${s.name}-${view}-${setName}`, kind: 'head', section: s, pageBreak: newPagePerSubject && si > 0 });
            s.items.forEach(({ q, number }) => {
                if (s.numStart === number) out.push({ key: `n-${s.name}-${view}`, kind: 'item', note: `Numerical questions (${number}–${s.items[s.items.length - 1].number}): write the answer as a number`, keepWithNext: true });
                // Solutions: the question, then its solution in pieces that can run on into the next column / page (a long
                // worked solution no longer has to fit on one page). The first piece stays with its question.
                const parts = view === 'solutions' ? splitSolution(buildQuestionPreview(q)?.solution || '') : [];
                out.push({ key: `${qid(q)}-${view}-${setName}`, kind: 'item', q, number, marks: s.marks, hasParts: parts.length > 0, keepWithNext: parts.length > 0, split: splitOk, splitGapPx, splitGapPagePx });
                // (a long piece of a solution may carry on in the next column too, cut between two lines)
                parts.forEach((text, pi) => out.push({ key: `${qid(q)}-sol${pi}-${setName}`, kind: 'item', solutionOf: q, number, text, first: pi === 0, last: pi === parts.length - 1, split: splitOk }));
            });
        });
        return out;
    }, [printSections, view, newPagePerSubject, setName, splitOk]);

    useEffect(() => {
        if (data) document.title = `${data.exam.name}${paperSet && !paperSet.unavailable ? ` - Set ${setName}` : ''}${view === 'key' ? ' - Answer key' : view === 'solutions' ? ' - Solutions' : view === 'answers' ? ' - With answers' : ''}`;
        return () => { document.title = 'Sapthagiri PU College'; };
    }, [data, view, setName, paperSet?.unavailable]);

    const backPath = source ? source.back(id) : `/papers/${id}`;
    if (err) return <div className="min-h-screen bg-slate-50"><TopBar back={backPath} title="Print" /><ErrorBox text={err} /></div>;
    if (!data || !ps) return <div className="min-h-screen bg-slate-50"><TopBar back={backPath} title="Print" /><Loading text="Preparing the paper…" /></div>;

    const { exam } = data;
    const t = EXAM_TYPES[exam.kind] || EXAM_TYPES.ASSIGNMENT;
    const total = sections.reduce((n, s) => n + s.items.length, 0);
    const marks = sections.reduce((n, s) => n + s.items.length * (Number(s.marks) || 0), 0);
    const incomplete = exam.subjects.filter(s => s.ids.length < s.count);
    const showAnswer = view === 'answers' || view === 'solutions';
    const showSolution = view === 'solutions';
    const twoCol = ps.columns === 2;
    const colWidthMm = twoCol ? (PAGE.widthMm - PAGE.gapMm) / 2 - 0.3 : PAGE.widthMm;
    const fontCss = (FONTS.find(f => f.key === ps.font) || FONTS[0]).css;
    const lineHeight = LINE_HEIGHTS[ps.lineHeight] || LINE_HEIGHTS.normal;
    // the set is printed on every set paper (students bubble it on the OMR sheet); not on assignments, which have no OMR sheet
    const showSet = !paperSet.unavailable;
    const titleSuffix = (showSet ? ` — SET ${setName}` : '') + (view === 'key' ? ' — ANSWER KEY' : view === 'solutions' ? ' — SOLUTIONS' : view === 'answers' ? ' — WITH ANSWERS' : '');

    const renderBlock = (b, extra) => {
        if (b.kind === 'head') {
            const s = b.section;
            return (
                <>
                    {sections.length > 1 && <div className="sec-head">{s.name.toUpperCase()}</div>}
                    {<div className="sec-sub">Questions {s.items[0].number}–{s.items[s.items.length - 1].number} · +{s.marks} for correct{Number(s.negative) ? `, −${s.negative} for wrong` : ''}</div>}
                </>
            );
        }
        if (b.note) return <div className="sec-sub" style={{ fontWeight: 700, margin: '1mm 0' }}>{b.note}</div>;
        if (b.solutionOf) return <SolutionPart q={b.solutionOf} number={b.number} text={b.text} first={b.first} last={b.last} wide={wideKeys[b.key]} />;
        return <PrintQuestion q={b.q} number={b.number} marks={b.marks} ps={ps} colWidthMm={colWidthMm} figPx={extra?.figPx} showAnswer={showAnswer} showSolution={showSolution && !b.hasParts} showTags={showSolution && !b.hasParts} fitCols={optFit[qid(b.q)]} optScale={optScale[qid(b.q)]} wide={wideKeys[b.key]} />;
    };

    const header = (
        <div style={{ textAlign: 'center', borderBottom: '0.5mm solid #000', paddingBottom: '2mm', marginBottom: '2.5mm' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3mm' }}>
                <img src={LOGO} alt="" style={{ height: '13mm', width: 'auto' }} onError={e => { e.currentTarget.style.display = 'none'; }} />
                <div>
                    <div style={{ fontSize: '1.45em', fontWeight: 700, letterSpacing: '0.04em' }}>SAPTHAGIRI PU COLLEGE, DAVANAGERE</div>
                    <div style={{ fontSize: '1.12em', fontWeight: 700, marginTop: '0.5mm' }}>{exam.name}{titleSuffix}</div>
                    {exam.reference && <div style={{ fontSize: '0.92em', marginTop: '0.3mm' }}>Reference: {exam.reference}</div>}
                </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2mm', fontSize: '0.95em', fontWeight: 600 }}>
                <span>Date: {fmtDate(exam.examDate) || '__________'}</span>
                <span>{t.label}{exam.classLevel !== 'Both' ? ` · ${exam.classLevel === '11' ? 'I PUC' : 'II PUC'}` : ''}</span>
                {showSet && <span style={{ border: '0.4mm solid #000', padding: '0 2mm' }}>SET {setName}</span>}
                <span>Time: {exam.duration} min</span>
                <span>Max. Marks: {marks}</span>
            </div>
        </div>
    );

    const instructions = ps.showInstructions && view === 'paper' && exam.instructions?.length > 0 && (
        <div style={{ marginBottom: '2mm', fontSize: '0.93em' }}>
            <b>Instructions:</b>
            <ol style={{ margin: '0.5mm 0 0 5mm', padding: 0, listStyle: 'decimal' }}>
                {exam.instructions.map((x, i) => <li key={i}>{x}</li>)}
                {showSet && <li>This is <b>SET {setName}</b>. Bubble the series <b>{setName}</b> on your OMR sheet; a sheet with the wrong series is graded with the wrong key.</li>}
                <li>This paper has {total} questions{sections.length > 1 ? ` in ${sections.length} subjects (${sections.map(s => `${s.name} ${s.items[0].number}-${s.items[s.items.length - 1].number}`).join(', ')})` : ''}.</li>
            </ol>
        </div>
    );

    const watermark = ps.watermark ? { src: LOGO, opacity: ps.watermarkOpacity / 100, scale: ps.watermarkSize / 100 } : null;
    // anything besides the blocks themselves that changes their heights
    const layoutKey = JSON.stringify([optFit, optScale, wideKeys, ps.showInstructions, ps.columns, ps.optionsPerLine, ps.labels, ps.figure, ps.figureSize, ps.gap, ps.showMarks, ps.autoFit]);

    return (
        <div className="min-h-screen bg-slate-100">
            <style>{PRINT_CSS}</style>
            <div className="no-print">
                <TopBar back={backPath} backLabel={source ? source.backLabel : 'Paper'} title={exam.name} subtitle={`${total} questions · ${marks} marks`}
                    right={view !== 'key' && (progress.total === 0 || progress.shown < progress.total)
                        ? <Btn kind="green" disabled busy><Printer className="h-4 w-4" />Preparing pages {progress.shown}/{progress.total}</Btn>
                        : <Btn kind="green" onClick={() => window.print()}><Printer className="h-4 w-4" />Print / Save as PDF</Btn>} />
            </div>

            <div className="print-wrap mx-auto flex max-w-[1500px] flex-col gap-5 px-4 py-5 lg:flex-row lg:items-start">
                <aside className="no-print w-full shrink-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:w-80 lg:overflow-y-auto">
                    <PrintSettingsPanel
                        s={{ ...ps, paperSet: setName }}
                        set={(next) => setPs(normalizePrintSettings(next, exam.kind))}
                        onReset={() => setPs({ ...defaultPrintSettings(exam.kind), view: ps.view, paperSet: ps.paperSet })}
                        setsUnavailable={paperSet.unavailable}
                        hideSets={Boolean(source?.noSets)}
                        subjectsCount={sections.length}
                        incomplete={exam.notice || (incomplete.length > 0 ? `Not complete yet: ${incomplete.map(s => `${s.name} ${s.ids.length}/${s.count}`).join(', ')}. The paper prints what is saved.` : '')}
                        saveState={saveState}
                    />
                </aside>

                {/* the A4 pages */}
                <div className="min-w-0 flex-1 overflow-x-auto">
                    {view === 'key' ? (
                        <div className="sheet sheet-key mx-auto bg-white shadow-lg" style={{ width: '210mm', minHeight: '297mm', padding: '12mm 11mm', fontSize: `${ps.fontSize}pt`, lineHeight, fontFamily: fontCss, position: 'relative' }}>
                            {watermark && <img src={LOGO} alt="" aria-hidden style={{ position: 'absolute', left: '50%', top: '148mm', transform: 'translate(-50%, -50%)', width: `${Math.round(110 * watermark.scale)}mm`, opacity: watermark.opacity, pointerEvents: 'none' }} onError={e => { e.currentTarget.style.display = 'none'; }} />}
                            <div style={{ position: 'relative' }}>
                                {header}
                                {printSections.map(s => (
                                    <div key={s.name}>
                                        <div className="sec-head">{s.name.toUpperCase()}</div>
                                        {Array.from({ length: Math.ceil(s.items.length / 10) }).map((_, row) => {
                                            const slice = s.items.slice(row * 10, row * 10 + 10);
                                            return (
                                                <table key={row} className="key-table">
                                                    <tbody>
                                                        <tr>{slice.map(it => <td key={it.number} className="k-no">{it.number}</td>)}{Array.from({ length: 10 - slice.length }).map((_, i) => <td key={`e${i}`} style={{ border: 'none' }} />)}</tr>
                                                        <tr>{slice.map(it => <td key={it.number}><T v={answerOf(it.q, ps.labels)} /></td>)}{Array.from({ length: 10 - slice.length }).map((_, i) => <td key={`e${i}`} style={{ border: 'none' }} />)}</tr>
                                                    </tbody>
                                                </table>
                                            );
                                        })}
                                    </div>
                                ))}
                                <div style={{ textAlign: 'center', marginTop: '4mm', fontWeight: 700, fontSize: '0.9em' }}>*** End of answer key ***</div>
                            </div>
                        </div>
                    ) : (
                        <PagedLayout
                            top={<>{header}{instructions}</>}
                            blocks={blocks}
                            twoCol={twoCol}
                            fontSizePt={ps.fontSize}
                            lineHeight={lineHeight}
                            fontFamily={fontCss}
                            renderBlock={renderBlock}
                            onOptionsOverflow={onOptionsOverflow}
                            onWideMath={onWideMath}
                            columnRule={Boolean(ps.columnRule)}
                            onProgress={(shown, totalPages) => setProgress({ shown, total: totalPages })}
                            layoutKey={layoutKey}
                            autoFit={ps.autoFit}
                            watermark={watermark}
                            footer={(n, totalPages) => `${exam.name}${showSet ? ` · Set ${setName}` : ''} · Page ${n} of ${totalPages}`}
                        />
                    )}
                </div>
            </div>
        </div>
    );
}
