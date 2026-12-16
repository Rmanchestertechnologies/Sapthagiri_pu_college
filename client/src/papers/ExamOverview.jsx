// One paper: a box per subject showing every question slot - white while empty, green once saved - and how much of the
// paper is done. Tap a subject to choose its questions.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Printer, Pencil, Trash2, ChevronRight, AlertTriangle, CheckCircle2, SlidersHorizontal } from 'lucide-react';
import { loadExam, deleteExam, errorText, questionKey, isNumericalQ } from './paperApi';
import { EXAM_TYPES, KIND_STYLE } from './examTypes';
import { TopBar, Btn, ProgressBar, Loading, ErrorBox, fmtDate, useHomePath } from './ui';

export default function ExamOverview() {
    const { id } = useParams();
    const navigate = useNavigate();
    const home = useHomePath();
    const [data, setData] = useState(null);
    const [err, setErr] = useState('');
    const [deleting, setDeleting] = useState(false);

    const load = () => {
        setErr('');
        loadExam(id).then(setData).catch(e => setErr(errorText(e, 'Could not open the paper.')));
    };
    useEffect(load, [id]);

    // problems a teacher must know about before printing
    const problems = useMemo(() => {
        if (!data) return [];
        const out = [];
        const seen = new Map();
        data.exam.subjects.forEach(s => s.ids.forEach((qId, i) => {
            const q = data.byId.get(qId);
            if (!q) return;
            if (q.keyProblem) out.push(`${s.name} Q${i + 1} has a fault in the question bank - open ${s.name} and swap it.`);
            const k = questionKey(q);
            if (seen.has(k)) out.push(`${s.name} Q${i + 1} is the same question as ${seen.get(k)} - open ${s.name} and swap it.`);
            else seen.set(k, `${s.name} Q${i + 1}`);
        }));
        return out;
    }, [data]);

    if (err) return <div className="min-h-screen bg-slate-50"><TopBar back={home} title="Paper" /><ErrorBox text={err} onRetry={load} /></div>;
    if (!data) return <div className="min-h-screen bg-slate-50"><TopBar back={home} title="Paper" /><Loading text="Opening the paper…" /></div>;

    const { exam } = data;
    const t = EXAM_TYPES[exam.kind] || EXAM_TYPES.ASSIGNMENT;

    const remove = async () => {
        if (!window.confirm(`Delete "${exam.name}"? This cannot be undone.`)) return;
        setDeleting(true);
        try { await deleteExam(exam.id); navigate(home, { replace: true }); } catch (e) { setDeleting(false); window.alert(errorText(e, 'Could not delete the paper.')); }
    };

    return (
        <div className="min-h-screen bg-slate-50">
            <TopBar
                back={home}
                backLabel="All papers"
                title={exam.name}
                subtitle={`${t.label} · ${fmtDate(exam.examDate)} · ${exam.duration} min · ${exam.totalMarks} marks`}
                right={<>
                    <Btn kind="light" onClick={() => navigate(`/papers/${exam.id}/details`)}><Pencil className="h-4 w-4" /><span className="hidden sm:inline">Details</span></Btn>
                    <Btn kind="green" onClick={() => navigate(`/papers/${exam.id}/print`)} disabled={exam.done === 0}><Printer className="h-4 w-4" />Layout & Print</Btn>
                </>}
            />
            <main className="mx-auto max-w-6xl px-4 py-6">
                <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="mb-2 flex items-end justify-between gap-3">
                        <div>
                            <p className="text-sm font-semibold text-slate-500">Paper ready</p>
                            <p className={`text-3xl font-bold ${exam.percent >= 100 ? 'text-emerald-600' : 'text-slate-900'}`}>{exam.percent}%</p>
                        </div>
                        <p className="text-sm text-slate-600">{exam.done} of {exam.target} questions saved</p>
                    </div>
                    <ProgressBar value={exam.percent} className="h-3" />
                    {exam.percent >= 100 && problems.length === 0 && (
                        <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> All subjects are complete. Press “Layout & Print”.</p>
                    )}
                </section>

                {/* where the paper's look is set: always shown, so nobody has to hunt for it */}
                <section className="mb-6 flex flex-col gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 sm:flex-row sm:items-center">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white"><SlidersHorizontal className="h-5 w-5" /></span>
                    <div className="flex-1">
                        <p className="font-bold text-slate-900">Layout & print settings</p>
                        <p className="text-sm text-slate-600">1 or 2 columns, options in one line or 2 + 2, option labels, pictures beside or below, font and text size, line spacing, marks, watermark, answer key and solutions. Saved with this paper.</p>
                    </div>
                    <Btn onClick={() => navigate(`/papers/${exam.id}/print`)} disabled={exam.done === 0}><Printer className="h-4 w-4" />Open layout & print</Btn>
                </section>

                {problems.length > 0 && (
                    <section className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-4">
                        <p className="mb-1 flex items-center gap-2 font-bold text-amber-800"><AlertTriangle className="h-4 w-4" /> Please fix before printing</p>
                        <ul className="list-disc pl-6 text-sm text-amber-900">{problems.slice(0, 8).map((p, i) => <li key={i}>{p}</li>)}</ul>
                    </section>
                )}

                <div className={`grid grid-cols-1 gap-4 ${exam.subjects.length >= 3 ? 'md:grid-cols-2' : ''} ${exam.subjects.length === 4 ? 'xl:grid-cols-4' : exam.subjects.length === 3 ? 'xl:grid-cols-3' : ''}`}>
                    {exam.subjects.map(s => {
                        const saved = Math.min(s.ids.length, s.count);
                        const pct = s.count ? Math.round((saved / s.count) * 100) : 0;
                        const full = saved >= s.count;
                        // where the gaps really are: numerical slots are the last ones (JEE)
                        const numSlots = Math.min(Number(s.numerical) || 0, s.count);
                        const numSaved = s.ids.filter(x => isNumericalQ(data.byId.get(x))).length;
                        const mcqSaved = s.ids.length - numSaved;
                        const isFilled = (i) => (i < s.count - numSlots ? i < mcqSaved : (i - (s.count - numSlots)) < numSaved);
                        return (
                            <button
                                key={s.name}
                                onClick={() => navigate(`/papers/${exam.id}/subject/${encodeURIComponent(s.name)}`)}
                                className={`flex flex-col rounded-2xl border-2 bg-white p-4 text-left shadow-sm transition hover:shadow-md ${full ? 'border-emerald-400' : 'border-slate-200 hover:border-indigo-400'}`}
                            >
                                <div className="mb-1 flex items-center justify-between">
                                    <h3 className="text-lg font-bold text-slate-900">{s.name}</h3>
                                    <span className={`text-sm font-bold ${full ? 'text-emerald-600' : 'text-slate-600'}`}>{pct}%</span>
                                </div>
                                <p className="mb-3 text-sm text-slate-500">{saved} of {s.count} saved{s.numerical ? ` · last ${s.numerical} numerical` : ''}</p>
                                {/* small boxes of a fixed size that wrap: a wide card (one subject, an assignment) no longer
                                    stretches 10 boxes across it into giant squares */}
                                <div className="mb-4 flex flex-wrap gap-1">
                                    {Array.from({ length: s.count }).map((_, i) => (
                                        <span
                                            key={i}
                                             title={`Q${i + 1}${isFilled(i) ? ' - saved' : ' - empty'}`}
                                            className={`flex h-6 w-6 items-center justify-center rounded-[4px] border text-[10px] font-semibold leading-none ${isFilled(i) ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300 bg-white text-slate-400'} ${s.numerical && i >= s.count - s.numerical ? 'ring-1 ring-indigo-200 ring-offset-1' : ''}`}
                                        >{i + 1}</span>
                                    ))}
                                </div>
                                <span className={`mt-auto flex items-center justify-center gap-1 rounded-xl py-2.5 text-sm font-bold ${full ? 'bg-emerald-50 text-emerald-700' : `${KIND_STYLE[exam.kind]?.solid || 'bg-indigo-600'} text-white`}`}>
                                    {full ? 'Review questions' : saved ? 'Continue choosing' : 'Choose questions'} <ChevronRight className="h-4 w-4" />
                                </span>
                            </button>
                        );
                    })}
                </div>

                <div className="mt-10 flex justify-end">
                    <Btn kind="danger" onClick={remove} busy={deleting}><Trash2 className="h-4 w-4" /> Delete paper</Btn>
                </div>
            </main>
        </div>
    );
}
