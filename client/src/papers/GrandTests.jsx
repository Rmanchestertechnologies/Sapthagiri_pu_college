// Grand test papers: the official grand tests in the question bank, shown exactly as they are (read-only).
//   GrandTestHome     - the list (inside the admin / teacher dashboard)
//   GrandTestPrint    - the paper, paper with answers, answer key and solutions on the print screen (no sets, no editing)
//   GrandTestAnalysis - subjects, chapters, concepts, question types and marks of one paper
import { useContext, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Trophy, Archive, FileText, KeyRound, BookOpenCheck, BarChart3, MonitorPlay, AlertTriangle, RefreshCw, Folder, FolderOpen, ChevronDown } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { listGrandTests, loadGrandTest, grandTestSource, grandTestsHome, libraryPath, makeOnlineExam, missingText } from './grandTestApi';
import { errorText, isNumericalQ } from './paperApi';
import { typeKeyOf, typeLabel, levelKeyOf, KIND_STYLE, realTags } from './examTypes';
import { TopBar, Btn, Loading, ErrorBox } from './ui';
import PrintPaper from './PrintPaper';
import { buildQuestionPreview } from '../components/question/previewModel';

// ── the list ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const LIST_TEXT = {
    gt: { title: 'Grand Test Papers', Icon: Trophy, lead: 'The official grand tests, exactly as they are in the question bank. They cannot be edited.', empty: 'No grand test papers in the question bank yet.', uploaded: 'uploaded grand tests' },
    pyq: { title: 'Previous Year Papers', Icon: Archive, lead: 'Previous years\u2019 exam papers from the question bank, by exam and year. They cannot be edited.', empty: 'No previous year papers in the question bank yet.', uploaded: 'uploaded previous year papers' },
};

/** kind: 'gt' grand tests, 'pyq' previous-year papers. Papers are shown in folders (exam + year), newest folder first. */
export function GrandTestHome({ kind = 'gt' }) {
    const { user } = useContext(AuthContext);
    const navigate = useNavigate();
    const [papers, setPapers] = useState(null);
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState('');
    const [done, setDone] = useState(null); // { id, text }
    const [open, setOpen] = useState({}); // folder -> shown
    const isAdmin = user?.role === 'admin';
    const text = LIST_TEXT[kind] || LIST_TEXT.gt;

    const load = (fresh) => {
        setErr('');
        listGrandTests(kind, fresh).then(setPapers).catch(e => setErr(errorText(e, `Could not load the ${text.title.toLowerCase()}.`)));
    };
    useEffect(() => { setPapers(null); load(false); }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

    const giveToStudents = async (p) => {
        if (!window.confirm(`Give ${p.name} (${p.reference}) to students as an online practice exam?\n\nIt appears in the lab straight away, with the same ${p.total} questions, ${p.duration} minutes and +${p.subjects[0]?.marks ?? 4} / −${p.subjects[0]?.negative ?? 1} marks. You can hide or delete it later in Online exams.`)) return;
        setBusy(p.id); setDone(null);
        try {
            await makeOnlineExam(p.id);
            setDone({ id: p.id, text: 'Done. Students can now take it in the lab. Manage it in Online exams.' });
        } catch (e) {
            setDone({ id: p.id, text: errorText(e, 'Could not create the online exam. Please try again.'), error: true });
        } finally { setBusy(''); }
    };

    // folders: previous-year papers by exam and year (newest year first); grand tests by exam
    const folders = useMemo(() => {
        const map = new Map();
        (papers || []).forEach(p => {
            const name = kind === 'pyq' ? `${p.source} ${p.year}`.trim() : `${p.exam} grand tests`;
            if (!map.has(name)) map.set(name, { name, year: Number(p.year) || 0, papers: [] });
            map.get(name).papers.push(p);
        });
        return [...map.values()].sort((a, b) => b.year - a.year || a.name.localeCompare(b.name));
    }, [papers, kind]);
    const isOpen = (name, i) => (open[name] === undefined ? i === 0 : open[name]);
    const { Icon } = text;

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h2 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><Icon className="h-6 w-6 text-amber-500" />{text.title}</h2>
                    <p className="text-sm text-slate-500">{text.lead}</p>
                </div>
                <Btn kind="light" onClick={() => { setPapers(null); load(true); }}><RefreshCw className="h-4 w-4" />Refresh</Btn>
            </div>

            {err && <ErrorBox text={err} onRetry={() => load(true)} />}
            {!err && !papers && <Loading text={`Loading ${text.title.toLowerCase()}…`} />}
            {papers && papers.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">{text.empty}</p>}

            <div className="space-y-3">
                {folders.map((folder, fi) => (
                    <section key={folder.name} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                        <button type="button" onClick={() => setOpen(o => ({ ...o, [folder.name]: !isOpen(folder.name, fi) }))}
                            className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50">
                            {isOpen(folder.name, fi) ? <FolderOpen className="h-5 w-5 text-amber-500" /> : <Folder className="h-5 w-5 text-amber-500" />}
                            <span className="flex-1 font-bold text-slate-900">{folder.name}</span>
                            <span className="text-sm text-slate-500">{folder.papers.length} paper{folder.papers.length === 1 ? '' : 's'}</span>
                            <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${isOpen(folder.name, fi) ? 'rotate-180' : ''}`} />
                        </button>
                        {isOpen(folder.name, fi) && (
                            <ul className="divide-y divide-slate-100 border-t border-slate-100">
                                {folder.papers.map(p => {
                                    const style = KIND_STYLE[p.exam] || KIND_STYLE.NEET;
                                    const warn = missingText(p);
                                    return (
                                        <li key={p.id} className="px-4 py-3">
                                            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                                <div className="min-w-[220px] flex-1">
                                                    <div className="flex items-center gap-2">
                                                        <span className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${style.chip}`}>{p.exam}</span>
                                                        <span className="font-bold text-slate-900">{p.name}</span>
                                                    </div>
                                                    <p className="mt-0.5 text-xs text-slate-500">
                                                        {kind === 'gt' ? <>Reference: <b>{p.reference}</b> · </> : null}
                                                        {p.total} questions · {p.totalMarks} marks · {p.duration} min · +{p.subjects[0]?.marks ?? 4} / −{p.subjects[0]?.negative ?? 1}
                                                        {' · '}{p.subjects.map(s => `${s.name} ${s.count}`).join(', ')}
                                                    </p>
                                                </div>
                                                <div className="flex flex-wrap gap-1.5">
                                                    <Btn onClick={() => navigate(libraryPath(kind, p.id, 'print', 'paper'))}><FileText className="h-4 w-4" />Paper</Btn>
                                                    <Btn kind="light" onClick={() => navigate(libraryPath(kind, p.id, 'print', 'key'))}><KeyRound className="h-4 w-4" />Key</Btn>
                                                    <Btn kind="light" onClick={() => navigate(libraryPath(kind, p.id, 'print', 'solutions'))}><BookOpenCheck className="h-4 w-4" />Solutions</Btn>
                                                    <Btn kind="light" onClick={() => navigate(libraryPath(kind, p.id, 'analysis'))}><BarChart3 className="h-4 w-4" />Analysis</Btn>
                                                    {isAdmin && <Btn kind="green" busy={busy === p.id} onClick={() => giveToStudents(p)}><MonitorPlay className="h-4 w-4" />Give to students</Btn>}
                                                </div>
                                            </div>
                                            {warn && <p className="mt-2 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2 text-xs font-semibold text-amber-800"><AlertTriangle className="h-4 w-4 shrink-0" />{warn}</p>}
                                            {done?.id === p.id && <p className={`mt-2 text-sm font-semibold ${done.error ? 'text-rose-600' : 'text-emerald-700'}`}>{done.text}</p>}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </section>
                ))}
            </div>
            <p className="text-xs text-slate-500">
                Papers that were uploaded by hand earlier are in <button type="button" onClick={() => navigate(`${grandTestsHome(user?.role, kind)}/uploaded`)} className="font-semibold text-indigo-600 underline">{text.uploaded}</button>.
            </p>
        </div>
    );
}

// ── print screen ─────────────────────────────────────────────────────────────────────────────────────────────────────
export function GrandTestPrint({ kind = 'gt' }) {
    const { user } = useContext(AuthContext);
    const source = useMemo(() => grandTestSource(user?.role, kind), [user?.role, kind]);
    return <PrintPaper source={source} />;
}

// what a stored fault means, in plain words
const BANK_FAULTS = {
    DIAGRAM_MISSING: 'its picture was never uploaded (the text says "[DIAGRAM REQUIRED]")',
    PRINT_BROKEN: 'its maths cannot be typeset (prints as code)',
    AR_INCOMPLETE: 'the Reason is missing',
    STATEMENTS_MISSING: 'a statement is empty',
    QUESTION_TEXT_MISSING: 'the question text is empty',
    DUPLICATE_OPTIONS: 'two options are the same',
    KEY_EMPTY_OPTION: 'the marked answer is an empty option',
    KEY_NOT_AN_OPTION: 'the marked answer is not one of the options',
    NUMERICAL_NO_ANSWER: 'the numerical answer is missing',
    MATCH_KEY_UNKNOWN: 'the answer of the match question is not set',
    MATCH_COLUMNS_INCOMPLETE: 'a match column is incomplete',
    OPTION_GAP: 'an option is missing between others',
};

// ── analysis ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Question numbers as printed: subjects in paper order, numericals last in a subject. */
function numbered(exam, byId) {
    let n = 0;
    return exam.subjects.map(s => {
        const qs = s.ids.map(x => byId.get(x)).filter(Boolean);
        const ordered = [...qs.filter(q => !isNumericalQ(q)), ...qs.filter(isNumericalQ)];
        return { ...s, items: ordered.map(q => ({ q, number: ++n })) };
    });
}

/** "1-3, 7, 9-10" */
function ranges(nums) {
    const out = [];
    nums.forEach(x => {
        const last = out[out.length - 1];
        if (last && x === last[1] + 1) last[1] = x; else out.push([x, x]);
    });
    return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}

function Bar({ value, max }) {
    return <div className="h-2 w-full rounded-full bg-slate-100"><div className="h-2 rounded-full bg-indigo-500" style={{ width: `${max ? Math.round((value / max) * 100) : 0}%` }} /></div>;
}

export function GrandTestAnalysis({ kind = 'gt' }) {
    const { id } = useParams();
    const { user } = useContext(AuthContext);
    const navigate = useNavigate();
    const [data, setData] = useState(null);
    const [err, setErr] = useState('');
    const [open, setOpen] = useState({}); // chapter -> concepts shown

    useEffect(() => { loadGrandTest(id).then(setData).catch(e => setErr(errorText(e, 'Could not open the grand test.'))); }, [id]);
    const back = grandTestsHome(user?.role, kind);
    const backLabel = kind === 'pyq' ? 'Previous year papers' : 'Grand tests';

    const subjects = useMemo(() => (data ? numbered(data.exam, data.byId) : []), [data]);

    if (err) return <div className="min-h-screen bg-slate-50"><TopBar back={back} backLabel={backLabel} title="Analysis" /><ErrorBox text={err} /></div>;
    if (!data) return <div className="min-h-screen bg-slate-50"><TopBar back={back} backLabel={backLabel} title="Analysis" /><Loading text="Opening the grand test…" /></div>;

    const { exam, paper } = data;
    const all = subjects.flatMap(s => s.items);
    const tally = (list, f) => list.reduce((m, it) => { const k = f(it.q); m[k] = (m[k] || 0) + 1; return m; }, {});
    const typesAll = tally(all, typeKeyOf);
    const levelsAll = tally(all, levelKeyOf);
    const withFigure = all.filter(it => Boolean(buildQuestionPreview(it.q)?.diagramUrl)).length;

    return (
        <div className="min-h-screen bg-slate-50">
            <TopBar back={back} backLabel={backLabel} title={`${exam.name} · Analysis`} subtitle={`Reference: ${exam.reference}`}
                right={<Btn kind="green" onClick={() => navigate(libraryPath(kind, id, 'print', 'paper'))}><FileText className="h-4 w-4" />Open the paper</Btn>} />
            <main className="mx-auto max-w-6xl space-y-5 px-4 py-6">
                {/* summary */}
                <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
                    {[['Exam', exam.kind], ['Questions', `${paper.total}${paper.total !== paper.expectedTotal ? ` / ${paper.expectedTotal}` : ''}`], ['Total marks', paper.totalMarks], ['Time', `${exam.duration} min`], ['Marking', `+${exam.subjects[0]?.marks ?? 4} / −${exam.subjects[0]?.negative ?? 1}`]].map(([k, v]) => (
                        <div key={k} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{k}</p>
                            <p className="mt-1 text-xl font-bold text-slate-900">{v}</p>
                        </div>
                    ))}
                </section>
                {exam.notice && <p className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-800"><AlertTriangle className="h-4 w-4 shrink-0" />{exam.notice}</p>}
                {/* faults stored in the bank (the paper prints them as they are; this tells whoever keeps the bank what to fix) */}
                {all.some(it => it.q.keyProblem) && (
                    <section className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
                        <h2 className="mb-1 flex items-center gap-2 font-bold text-rose-800"><AlertTriangle className="h-4 w-4" />Questions with a fault in the question bank</h2>
                        <p className="mb-2 text-xs text-rose-700">They are printed as they are stored. Please correct them in the question bank.</p>
                        <ul className="space-y-0.5 text-sm text-rose-900">
                            {all.filter(it => it.q.keyProblem).map(it => (
                                <li key={it.number}><b>Q{it.number}</b> ({it.q.subject}): {BANK_FAULTS[it.q.keyProblem] || it.q.keyProblem}</li>
                            ))}
                        </ul>
                    </section>
                )}

                {/* subjects */}
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h2 className="mb-3 font-bold text-slate-900">Subjects</h2>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead><tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-2 pr-3">Subject</th><th className="py-2 pr-3">Questions</th><th className="py-2 pr-3">Question nos.</th><th className="py-2 pr-3">Marks</th><th className="py-2 pr-3">Types</th></tr></thead>
                            <tbody>
                                {subjects.map(s => {
                                    const types = tally(s.items, typeKeyOf);
                                    return (
                                        <tr key={s.name} className="border-b last:border-0 align-top">
                                            <td className="py-2 pr-3 font-semibold text-slate-800">{s.name}</td>
                                            <td className="py-2 pr-3">{s.items.length}{s.expected && s.items.length < s.expected ? <span className="text-amber-700"> of {s.expected}</span> : null}</td>
                                            <td className="py-2 pr-3 text-slate-600">{s.items.length ? ranges(s.items.map(i => i.number)) : '—'}</td>
                                            <td className="py-2 pr-3">{s.items.length * (s.marks || 0)}</td>
                                            <td className="py-2 pr-3 text-slate-600">{Object.entries(types).map(([k, n]) => `${n} ${typeLabel(k)}`).join(' · ')}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-600">
                        <span><b>Question types:</b> {Object.entries(typesAll).map(([k, n]) => `${n} ${typeLabel(k)}`).join(' · ')}</span>
                        <span><b>Difficulty:</b> {Object.entries(levelsAll).map(([k, n]) => `${n} ${k}`).join(' · ')}</span>
                        <span><b>With a figure:</b> {withFigure}</span>
                    </div>
                </section>

                {/* chapters and concepts, per subject (only where the bank has real chapter tags) */}
                {!all.some(it => realTags(it.q).chapter) && (
                    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                        <h2 className="mb-1 font-bold text-slate-900">Chapters and concepts</h2>
                        <p className="text-sm text-slate-600">
                            The question bank has no chapter or concept for the questions of this paper (they are stored only as
                            “{all[0]?.q.chapter || 'General'}” / “{all[0]?.q.concept || '—'}”). When the chapter and concept of each question are filled in
                            the bank, a chapter-wise and concept-wise breakdown appears here and under every solution.
                        </p>
                    </section>
                )}
                {all.some(it => realTags(it.q).chapter) && subjects.filter(s => s.items.length).map(s => {
                    const chapters = new Map();
                    s.items.forEach(it => {
                        const ch = realTags(it.q).chapter || 'Not tagged';
                        if (!chapters.has(ch)) chapters.set(ch, []);
                        chapters.get(ch).push(it);
                    });
                    const rows = [...chapters.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
                    const max = Math.max(...rows.map(r => r[1].length));
                    return (
                        <section key={s.name} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                            <h2 className="mb-1 font-bold text-slate-900">{s.name}: chapters and concepts</h2>
                            <p className="mb-3 text-xs text-slate-500">{rows.length} chapters · press a chapter to see its concepts</p>
                            <div className="space-y-1">
                                {rows.map(([ch, items]) => {
                                    const key = `${s.name}|${ch}`;
                                    const concepts = tally(items, q => realTags(q).concept || 'Not tagged');
                                    return (
                                        <div key={ch}>
                                            <button type="button" onClick={() => setOpen(o => ({ ...o, [key]: !o[key] }))} className="grid w-full grid-cols-[minmax(0,1fr)_120px_70px] items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-50 md:grid-cols-[minmax(0,1fr)_200px_70px_220px]">
                                                <span className="font-semibold text-slate-800">{ch}</span>
                                                <Bar value={items.length} max={max} />
                                                <span className="text-right text-slate-700">{items.length} <span className="text-xs text-slate-400">({Math.round((items.length / s.items.length) * 100)}%)</span></span>
                                                <span className="hidden truncate text-xs text-slate-500 md:block">Q {ranges(items.map(i => i.number))}</span>
                                            </button>
                                            {open[key] && (
                                                <ul className="mb-2 ml-4 mt-1 space-y-0.5 border-l-2 border-indigo-100 pl-3 text-sm text-slate-600">
                                                    {Object.entries(concepts).sort((a, b) => b[1] - a[1]).map(([c, n]) => (
                                                        <li key={c} className="flex justify-between gap-3"><span>{c}</span><span className="text-xs text-slate-400">{n} question{n > 1 ? 's' : ''} · Q {ranges(items.filter(i => (realTags(i.q).concept || 'Not tagged') === c).map(i => i.number))}</span></li>
                                                    ))}
                                                </ul>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </section>
                    );
                })}
            </main>
        </div>
    );
}
