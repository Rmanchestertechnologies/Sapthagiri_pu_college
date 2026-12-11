// The printed paper. Settings on the left, the A4 paper on the right exactly as it prints. "Print / Save as PDF" uses the
// browser's own print, so what you see is what comes out. Options are always labelled the same way in one paper
// (JEE: (A)-(D), NEET / CET / assignments: (1)-(4), matching their OMR sheets) and laid out on a fixed grid so they line up.
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Printer, FileText, KeyRound, BookOpenCheck } from 'lucide-react';
import MathRenderer from '../components/MathRenderer';
import QuestionImage from '../components/QuestionImage';
import { buildQuestionPreview } from '../components/question/previewModel';
import { loadExam, errorText, questionKey, qid, isNumericalQ } from './paperApi';
import { EXAM_TYPES, optionLabel } from './examTypes';
import { TopBar, Btn, Loading, ErrorBox, fmtDate } from './ui';
import PagedLayout from './PagedLayout';

const SERIF = '"Times New Roman", Times, Georgia, serif';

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

/** 4 = all options on one line, 2 = two per line, 1 = one per line. */
function optionColumns(options, twoColumnPage) {
    if (options.some(o => hasImage(o.text))) return 2;
    const longest = Math.max(0, ...options.map(o => visibleLength(o.text)));
    const short = twoColumnPage ? 9 : 16;
    const medium = twoColumnPage ? 22 : 40;
    if (longest <= short) return 4;
    if (longest <= medium) return 2;
    return 1;
}

function T({ v, opt = false }) {
    if (!v) return null;
    return <MathRenderer inline text={v} isOption={opt} />;
}

function PrintQuestion({ q, number, kind, twoCol, showAnswer, showSolution }) {
    const m = buildQuestionPreview(q);
    if (!m) return null;
    const cols = optionColumns(m.options, twoCol);
    const correctIdx = m.options.findIndex(o => o.correct);
    return (
        <div className="pq" style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}>
            <div className="pq-row">
                <span className="pq-no">{number}.</span>
                <div className="pq-body">
                    {m.stem && <div className="pq-stem"><T v={m.stem} /></div>}
                    {m.statements.length > 0 && (
                        <div className="pq-statements">
                            {m.statements.map((s, i) => (
                                <div key={i} className="pq-stmt"><b className="pq-stmt-l">{s.label}</b><span><T v={s.text} /></span></div>
                            ))}
                        </div>
                    )}
                    {m.outro && <div className="pq-stem"><T v={m.outro} /></div>}
                    {m.kind === 'assertion' && (
                        <div className="pq-statements">
                            <div className="pq-stmt"><b className="pq-stmt-l">Assertion (A):</b><span><T v={m.assertion} /></span></div>
                            {m.reason && <div className="pq-stmt"><b className="pq-stmt-l">Reason (R):</b><span><T v={m.reason} /></span></div>}
                        </div>
                    )}
                    {m.columns && (
                        <table className="pq-match">
                            <thead><tr><th colSpan={2}>Column I</th><th colSpan={2}>Column II</th></tr></thead>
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
                    {m.diagramUrl && (
                        <div className="pq-fig"><QuestionImage src={m.diagramUrl} alt={`Figure for question ${number}`} style={{ height: twoCol ? '36mm' : '46mm', width: 'auto', maxWidth: '100%', objectFit: 'contain', objectPosition: 'left center' }} /></div>
                    )}
                    {m.options.length > 0 && (
                        <div className="pq-opts" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                            {m.options.map((o, i) => (
                                <div key={i} className={`pq-opt ${showAnswer && o.correct ? 'pq-correct' : ''}`}>
                                    <span className="pq-ol">{optionLabel(kind, i)}</span>
                                    <span className="pq-ot"><T v={o.text} opt /></span>
                                </div>
                            ))}
                        </div>
                    )}
                    {m.options.length === 0 && (
                        <div className="pq-num">Answer: {showAnswer ? <b>{m.answerText || '—'}</b> : <span className="pq-blank" />}</div>
                    )}
                    {showAnswer && m.options.length > 0 && correctIdx < 0 && <div className="pq-num"><b>Answer: {m.answerText || 'not set'}</b></div>}
                    {showSolution && m.solution && (
                        <div className="pq-sol"><b>Solution: </b><span className="whitespace-pre-line"><T v={m.solution} /></span></div>
                    )}
                </div>
            </div>
        </div>
    );
}

function answerOf(q, kind) {
    const m = buildQuestionPreview(q);
    if (!m) return '—';
    if (m.options.length === 0) return m.answerText || '—';
    const idx = m.options.map((o, i) => (o.correct ? i : -1)).filter(i => i >= 0);
    return idx.length ? idx.map(i => optionLabel(kind, i).replace(/[()]/g, '')).join(', ') : (m.answerText || '—');
}

const PRINT_CSS = `
@page { size: A4; margin: 12mm 11mm; }
.sheet { font-family: ${SERIF}; color: #000; background: #fff; }
.sheet .katex { font-size: 1.02em; }
.sheet .diagram-resize-toolbar { display: none !important; }
.pq { padding: 1.6mm 0 2.2mm; }
.pq-row { display: flex; gap: 1.6mm; align-items: flex-start; }
.pq-no { font-weight: 700; min-width: 7mm; flex-shrink: 0; }
.pq-body { flex: 1; min-width: 0; }
.pq-stem { white-space: pre-line; margin-bottom: 1mm; }
.pq-statements { margin: 0.6mm 0 1mm; }
.pq-stmt { display: flex; gap: 1.6mm; margin-bottom: 0.5mm; }
.pq-stmt-l { flex-shrink: 0; }
.pq-match { width: 100%; border-collapse: collapse; margin: 1mm 0 1.4mm; font-size: 0.95em; }
.pq-match th, .pq-match td { border: 0.3mm solid #444; padding: 0.8mm 1.5mm; text-align: left; vertical-align: top; }
.pq-match th { background: #f1f1f1; }
.pq-ml { width: 7mm; text-align: center !important; font-weight: 700; }
.pq-fig { margin: 1mm 0 1.4mm; }
.pq-opts { display: grid; column-gap: 3mm; row-gap: 0.8mm; }
.pq-opt { display: flex; gap: 1.4mm; align-items: baseline; min-width: 0; }
.pq-ol { flex-shrink: 0; font-weight: 600; min-width: 6.5mm; }
.pq-ot { min-width: 0; overflow-wrap: anywhere; }
.pq-correct .pq-ol, .pq-correct .pq-ot { font-weight: 700; text-decoration: underline; }
.pq-num { margin-top: 1mm; }
.pq-blank { display: inline-block; width: 30mm; border-bottom: 0.3mm solid #000; }
.pq-sol { margin-top: 1.2mm; padding: 1.2mm 2mm; border-left: 0.6mm solid #999; background: #fafafa; font-size: 0.93em; }
.sec-head { text-align: center; font-weight: 700; letter-spacing: 0.08em; border-top: 0.4mm solid #000; border-bottom: 0.4mm solid #000; padding: 1.2mm 0; margin: 3mm 0 2mm; break-after: avoid; }
.sec-sub { text-align: center; font-size: 0.9em; margin: -1mm 0 2mm; }
.key-table { width: 100%; border-collapse: collapse; margin-bottom: 4mm; table-layout: fixed; }
.key-table td { border: 0.3mm solid #555; padding: 1mm 1mm; text-align: center; font-size: 0.95em; overflow-wrap: anywhere; }
.key-table td.k-no { background: #f1f1f1; font-weight: 700; }
@media print {
  .no-print { display: none !important; }
  html, body { background: #fff !important; }
  .print-wrap { padding: 0 !important; background: #fff !important; display: block !important; }
  .sheet { box-shadow: none !important; width: auto !important; min-height: 0 !important; padding: 0 !important; margin: 0 !important; }
  .sheet-page { width: 188mm !important; height: 270mm !important; break-after: page; page-break-after: always; }
  .sheet-page:last-child { break-after: auto; page-break-after: auto; }
  .sheet-foot { left: 0 !important; right: 0 !important; bottom: 0 !important; }
  /* the invisible measuring copy must not add blank pages at the end */
  .pl-measure { height: 0 !important; overflow: hidden !important; }
}
`;

export default function PrintPaper() {
    const { id } = useParams();
    const [data, setData] = useState(null);
    const [err, setErr] = useState('');
    const [view, setView] = useState('paper'); // paper | key | solutions
    const [twoCol, setTwoCol] = useState(true);
    const [size, setSize] = useState(11.5);
    const [showInstr, setShowInstr] = useState(true);
    const [newPagePerSubject, setNewPagePerSubject] = useState(false);

    useEffect(() => {
        loadExam(id).then(setData).catch(e => setErr(errorText(e, 'Could not open the paper.')));
    }, [id]);

    // questions per subject in print order; a repeat (same id or same text) is printed only once
    const sections = useMemo(() => {
        if (!data) return [];
        const seenIds = new Set(); const seenKeys = new Set();
        let n = 0;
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
    }, [data]);

    // the paper as a list of blocks for the page layout: a heading per subject, then its questions
    const blocks = useMemo(() => {
        const out = [];
        sections.forEach((s, si) => {
            out.push({ key: `h-${s.name}-${view}`, kind: 'head', section: s, pageBreak: newPagePerSubject && si > 0 });
            s.items.forEach(({ q, number }) => {
                if (s.numStart === number) out.push({ key: `n-${s.name}-${view}`, kind: 'item', note: `Numerical questions (${number}–${s.items[s.items.length - 1].number}): write the answer as a number`, keepWithNext: true });
                out.push({ key: `${qid(q)}-${view}`, kind: 'item', q, number });
            });
        });
        return out;
    }, [sections, view, newPagePerSubject]);

    useEffect(() => {
        if (data) document.title = `${data.exam.name}${view === 'key' ? ' - Answer key' : view === 'solutions' ? ' - Solutions' : ''}`;
        return () => { document.title = 'Sapthagiri PU College'; };
    }, [data, view]);

    if (err) return <div className="min-h-screen bg-slate-50"><TopBar back={`/papers/${id}`} title="Print" /><ErrorBox text={err} /></div>;
    if (!data) return <div className="min-h-screen bg-slate-50"><TopBar back={`/papers/${id}`} title="Print" /><Loading text="Preparing the paper…" /></div>;

    const { exam } = data;
    const t = EXAM_TYPES[exam.kind] || EXAM_TYPES.ASSIGNMENT;
    const total = sections.reduce((n, s) => n + s.items.length, 0);
    const marks = sections.reduce((n, s) => n + s.items.length * (Number(s.marks) || 0), 0);
    const incomplete = exam.subjects.filter(s => s.ids.length < s.count);
    const solutions = view === 'solutions';

    const renderBlock = (b) => {
        if (b.kind === 'head') {
            const s = b.section;
            return (
                <>
                    {sections.length > 1 && <div className="sec-head">{s.name.toUpperCase()}{b.contd ? ' (continued)' : ''}</div>}
                    {!b.contd && <div className="sec-sub">Questions {s.items[0].number}–{s.items[s.items.length - 1].number} · +{s.marks} for correct{Number(s.negative) ? `, −${s.negative} for wrong` : ''}</div>}
                </>
            );
        }
        if (b.note) return <div className="sec-sub" style={{ fontWeight: 700, margin: '1mm 0' }}>{b.note}</div>;
        return <PrintQuestion q={b.q} number={b.number} kind={exam.kind} twoCol={twoCol} showAnswer={solutions} showSolution={solutions} />;
    };

    const header = (
        <div style={{ textAlign: 'center', borderBottom: '0.5mm solid #000', paddingBottom: '2mm', marginBottom: '2.5mm' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3mm' }}>
                <img src="/SapthagiriLogo.png" alt="" style={{ height: '13mm', width: 'auto' }} onError={e => { e.currentTarget.style.display = 'none'; }} />
                <div>
                    <div style={{ fontSize: '1.45em', fontWeight: 700, letterSpacing: '0.04em' }}>SAPTHAGIRI PU COLLEGE, DAVANAGERE</div>
                    <div style={{ fontSize: '1.12em', fontWeight: 700, marginTop: '0.5mm' }}>
                        {exam.name}{view === 'key' ? ' — ANSWER KEY' : view === 'solutions' ? ' — SOLUTIONS' : ''}
                    </div>
                </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2mm', fontSize: '0.95em', fontWeight: 600 }}>
                <span>Date: {fmtDate(exam.examDate) || '__________'}</span>
                <span>{t.label}{exam.classLevel !== 'Both' ? ` · ${exam.classLevel === '11' ? 'I PUC' : 'II PUC'}` : ''}</span>
                <span>Time: {exam.duration} min</span>
                <span>Max. Marks: {marks}</span>
            </div>
        </div>
    );

    const instructions = showInstr && view === 'paper' && exam.instructions?.length > 0 && (
        <div style={{ marginBottom: '2mm', fontSize: '0.93em' }}>
            <b>Instructions:</b>
            <ol style={{ margin: '0.5mm 0 0 5mm', padding: 0, listStyle: 'decimal' }}>
                {exam.instructions.map((x, i) => <li key={i}>{x}</li>)}
                <li>This paper has {total} questions{sections.length > 1 ? ` in ${sections.length} subjects (${sections.map(s => `${s.name} ${s.items[0].number}-${s.items[s.items.length - 1].number}`).join(', ')})` : ''}.</li>
            </ol>
        </div>
    );

    return (
        <div className="min-h-screen bg-slate-100">
            <style>{PRINT_CSS}</style>
            <div className="no-print">
                <TopBar back={`/papers/${id}`} backLabel="Paper" title={exam.name} subtitle={`${total} questions · ${marks} marks`}
                    right={<Btn kind="green" onClick={() => window.print()}><Printer className="h-4 w-4" />Print / Save as PDF</Btn>} />
            </div>

            <div className="print-wrap mx-auto flex max-w-[1400px] flex-col gap-5 px-4 py-5 lg:flex-row lg:items-start">
                {/* settings */}
                <aside className="no-print w-full shrink-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:sticky lg:top-20 lg:w-72">
                    <div>
                        <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">What to print</p>
                        <div className="space-y-1.5">
                            {[['paper', 'Question paper', FileText], ['key', 'Answer key', KeyRound], ['solutions', 'Solutions', BookOpenCheck]].map(([v, l, Icon]) => (
                                <button key={v} onClick={() => setView(v)} className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold ${view === v ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                                    <Icon className="h-4 w-4" />{l}
                                </button>
                            ))}
                        </div>
                    </div>
                    {view !== 'key' && (
                        <div>
                            <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">Layout</p>
                            <div className="grid grid-cols-2 gap-1.5">
                                <button onClick={() => setTwoCol(false)} className={`rounded-lg border px-2 py-2 text-sm font-semibold ${!twoCol ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600'}`}>1 column</button>
                                <button onClick={() => setTwoCol(true)} className={`rounded-lg border px-2 py-2 text-sm font-semibold ${twoCol ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600'}`}>2 columns</button>
                            </div>
                        </div>
                    )}
                    <div>
                        <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">Text size</p>
                        <div className="grid grid-cols-3 gap-1.5">
                            {[[10.5, 'Small'], [11.5, 'Normal'], [13, 'Large']].map(([v, l]) => (
                                <button key={v} onClick={() => setSize(v)} className={`rounded-lg border px-2 py-2 text-sm font-semibold ${size === v ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600'}`}>{l}</button>
                            ))}
                        </div>
                    </div>
                    {view === 'paper' && (
                        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" checked={showInstr} onChange={e => setShowInstr(e.target.checked)} className="accent-indigo-600" /> Show instructions</label>
                    )}
                    {sections.length > 1 && view !== 'key' && (
                        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" checked={newPagePerSubject} onChange={e => setNewPagePerSubject(e.target.checked)} className="accent-indigo-600" /> Each subject on a new page</label>
                    )}
                    {incomplete.length > 0 && (
                        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-800">
                            Not complete yet: {incomplete.map(s => `${s.name} ${s.ids.length}/${s.count}`).join(', ')}. The paper prints what is saved.
                        </p>
                    )}
                    <p className="text-xs text-slate-500">In the print window choose “Save as PDF” to get a PDF file. Keep “Margins: Default” and “Scale: 100”.</p>
                </aside>

                {/* the A4 pages */}
                <div className="min-w-0 flex-1 overflow-x-auto">
                    {view === 'key' ? (
                        <div className="sheet mx-auto bg-white shadow-lg" style={{ width: '210mm', minHeight: '297mm', padding: '12mm 11mm', fontSize: `${size}pt`, lineHeight: 1.38 }}>
                            {header}
                            {sections.map(s => (
                                <div key={s.name}>
                                    <div className="sec-head">{s.name.toUpperCase()}</div>
                                    {Array.from({ length: Math.ceil(s.items.length / 10) }).map((_, row) => {
                                        const slice = s.items.slice(row * 10, row * 10 + 10);
                                        return (
                                            <table key={row} className="key-table">
                                                <tbody>
                                                    <tr>{slice.map(it => <td key={it.number} className="k-no">{it.number}</td>)}{Array.from({ length: 10 - slice.length }).map((_, i) => <td key={`e${i}`} style={{ border: 'none' }} />)}</tr>
                                                    <tr>{slice.map(it => <td key={it.number}><T v={answerOf(it.q, exam.kind)} /></td>)}{Array.from({ length: 10 - slice.length }).map((_, i) => <td key={`e${i}`} style={{ border: 'none' }} />)}</tr>
                                                </tbody>
                                            </table>
                                        );
                                    })}
                                </div>
                            ))}
                            <div style={{ textAlign: 'center', marginTop: '4mm', fontWeight: 700, fontSize: '0.9em' }}>*** End of answer key ***</div>
                        </div>
                    ) : (
                        <PagedLayout
                            top={<>{header}{instructions}</>}
                            blocks={blocks}
                            twoCol={twoCol}
                            fontSizePt={size}
                            renderBlock={renderBlock}
                            layoutKey={`${showInstr}`}
                            footer={(n, total) => `${exam.name} · Page ${n} of ${total}`}
                        />
                    )}
                </div>
            </div>
        </div>
    );
}
