// Create a paper in two steps: 1) NEET / JEE / CET / Assignment, 2) name, date, time and how many questions per subject.
// The same details form is used later to change a paper's details.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Atom, FlaskConical, Calculator, Leaf, NotebookPen, Check } from 'lucide-react';
import { ALL_SUBJECTS, EXAM_TYPES, KIND_ORDER, KIND_STYLE, subjectRow } from './examTypes';
import { createExam, loadExam, saveDetails, errorText } from './paperApi';
import { TopBar, Btn, Loading, ErrorBox, useHomePath } from './ui';

const KIND_ICON = { NEET: Leaf, JEE: Atom, CET: FlaskConical, ASSIGNMENT: NotebookPen };
const today = () => new Date().toISOString().slice(0, 10);

/** Step 1 - choose the kind of paper. */
export function ChooseKind() {
    const navigate = useNavigate();
    const home = useHomePath();
    return (
        <div className="min-h-screen bg-slate-50">
            <TopBar back={home} title="Create paper" subtitle="Step 1 of 2 · Choose the kind of paper" />
            <main className="mx-auto max-w-4xl px-4 py-8">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {KIND_ORDER.map(k => {
                        const t = EXAM_TYPES[k];
                        const Icon = KIND_ICON[k] || Calculator;
                        return (
                            <button
                                key={k}
                                onClick={() => navigate(`/papers/new/${k}`)}
                                className={`flex items-start gap-4 rounded-2xl border-2 border-slate-200 bg-white p-6 text-left shadow-sm transition hover:shadow-md ${KIND_STYLE[k].ring}`}
                            >
                                <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-white ${KIND_STYLE[k].solid}`}><Icon className="h-6 w-6" /></span>
                                <span>
                                    <span className="block text-xl font-bold text-slate-900">{t.label}</span>
                                    <span className="mt-0.5 block text-sm text-slate-600">{t.blurb}</span>
                                    {k !== 'ASSIGNMENT' && (
                                        <span className="mt-2 block text-xs text-slate-500">
                                            {t.perSubject} questions per subject{t.numerical ? ` (last ${t.numerical} numerical)` : ''} · +{t.marks}{t.negative ? ` / −${t.negative}` : ''} · {t.duration} min
                                        </span>
                                    )}
                                </span>
                            </button>
                        );
                    })}
                </div>
                <p className="mt-6 text-center text-sm text-slate-500">You can change the number of questions, marks and time on the next screen.</p>
            </main>
        </div>
    );
}

function NumberBox({ value, onChange, min = 0, max = 200, step = 1, className = '' }) {
    return (
        <input
            type="number" min={min} max={max} step={step} value={value}
            onChange={e => onChange(e.target.value === '' ? '' : Math.max(min, Math.min(max, Number(e.target.value))))}
            className={`w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-center text-sm focus:border-indigo-500 focus:outline-none ${className}`}
        />
    );
}

/** The details form. `initial` is an exam (editing) or a blank one built from the kind (creating). */
function DetailsForm({ initial, onSubmit, submitLabel, busy }) {
    const [form, setForm] = useState(initial);
    const [err, setErr] = useState('');
    const isAssignment = form.kind === 'ASSIGNMENT';
    const set = (patch) => setForm(f => ({ ...f, ...patch }));
    const setSub = (name, patch) => set({ subjects: form.subjects.map(s => (s.name === name ? { ...s, ...patch } : s)) });

    const toggleSubject = (name) => {
        const has = form.subjects.some(s => s.name === name);
        if (has) {
            const sub = form.subjects.find(s => s.name === name);
            if (sub.ids?.length && !window.confirm(`${name} already has ${sub.ids.length} chosen questions. Remove ${name} from this paper?`)) return;
            set({ subjects: form.subjects.filter(s => s.name !== name) });
        } else {
            set({ subjects: [...form.subjects, { ...subjectRow('ASSIGNMENT', name), ids: [] }].sort((a, b) => ALL_SUBJECTS.indexOf(a.name) - ALL_SUBJECTS.indexOf(b.name)) });
        }
    };

    const totals = useMemo(() => ({
        q: form.subjects.reduce((n, s) => n + (Number(s.count) || 0), 0),
        m: form.subjects.reduce((n, s) => n + (Number(s.count) || 0) * (Number(s.marks) || 0), 0),
    }), [form.subjects]);

    const submit = (e) => {
        e.preventDefault();
        setErr('');
        if (!form.name.trim()) return setErr('Please give the paper a name.');
        if (form.subjects.length === 0) return setErr('Choose at least one subject.');
        const bad = form.subjects.find(s => !(Number(s.count) > 0));
        if (bad) return setErr(`Enter how many questions for ${bad.name} (at least 1).`);
        const badNum = form.subjects.find(s => Number(s.numerical) > Number(s.count));
        if (badNum) return setErr(`${badNum.name}: numerical questions cannot be more than the total questions.`);
        const shrunk = form.subjects.find(s => (s.ids || []).length > Number(s.count));
        if (shrunk && !window.confirm(`${shrunk.name} already has ${shrunk.ids.length} questions. Keep the first ${shrunk.count} and remove the rest?`)) return;
        onSubmit({
            ...form,
            name: form.name.trim(),
            subjects: form.subjects.map(s => ({ ...s, count: Number(s.count), numerical: Number(s.numerical) || 0, marks: Number(s.marks) || 0, negative: Number(s.negative) || 0, ids: (s.ids || []).slice(0, Number(s.count)) })),
        });
    };

    return (
        <form onSubmit={submit} className="space-y-6">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="mb-4 font-bold text-slate-900">Paper details</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block sm:col-span-2">
                        <span className="text-sm font-semibold text-slate-700">Paper name</span>
                        <input value={form.name} onChange={e => set({ name: e.target.value })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 focus:border-indigo-500 focus:outline-none" placeholder="e.g. NEET Weekly Test 5" />
                    </label>
                    <label className="block">
                        <span className="text-sm font-semibold text-slate-700">Exam date</span>
                        <input type="date" value={form.examDate} onChange={e => set({ examDate: e.target.value })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 focus:border-indigo-500 focus:outline-none" />
                    </label>
                    <label className="block">
                        <span className="text-sm font-semibold text-slate-700">Time (minutes)</span>
                        <input type="number" min={5} max={600} value={form.duration} onChange={e => set({ duration: e.target.value })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 focus:border-indigo-500 focus:outline-none" />
                    </label>
                    <div className="sm:col-span-2">
                        <span className="text-sm font-semibold text-slate-700">Class (questions come from)</span>
                        <div className="mt-1 flex gap-2">
                            {[['11', 'I PUC (11th)'], ['12', 'II PUC (12th)'], ['Both', 'Both']].map(([v, label]) => (
                                <button type="button" key={v} onClick={() => set({ classLevel: v })}
                                    className={`flex-1 rounded-xl border px-3 py-2.5 text-sm font-semibold ${form.classLevel === v ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-300 bg-white text-slate-600'}`}>
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            </section>

            {isAssignment && (
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h2 className="mb-1 font-bold text-slate-900">Subjects</h2>
                    <p className="mb-3 text-sm text-slate-500">Pick one subject or several. Biology mixes Botany and Zoology chapters.</p>
                    <div className="flex flex-wrap gap-2">
                        {ALL_SUBJECTS.map(name => {
                            const on = form.subjects.some(s => s.name === name);
                            return (
                                <button type="button" key={name} onClick={() => toggleSubject(name)}
                                    className={`flex items-center gap-1.5 rounded-xl border px-4 py-2 text-sm font-semibold ${on ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
                                    {on && <Check className="h-4 w-4" />}{name}
                                </button>
                            );
                        })}
                    </div>
                </section>
            )}

            {form.subjects.length > 0 && (
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h2 className="mb-1 font-bold text-slate-900">Questions and marks</h2>
                    <p className="mb-4 text-sm text-slate-500">How many questions you want from each subject, and the marks for each question.</p>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                                    <th className="py-2 pr-3">Subject</th>
                                    <th className="px-2 py-2 text-center">Questions</th>
                                    {form.kind === 'JEE' && <th className="px-2 py-2 text-center">of which numerical (last)</th>}
                                    <th className="px-2 py-2 text-center">Marks if correct</th>
                                    <th className="px-2 py-2 text-center">Minus if wrong</th>
                                </tr>
                            </thead>
                            <tbody>
                                {form.subjects.map(s => (
                                    <tr key={s.name} className="border-b border-slate-100">
                                        <td className="py-2.5 pr-3 font-semibold text-slate-800">{s.name}</td>
                                        <td className="px-2 py-2 text-center"><NumberBox value={s.count} min={1} onChange={v => setSub(s.name, { count: v })} /></td>
                                        {form.kind === 'JEE' && <td className="px-2 py-2 text-center"><NumberBox value={s.numerical} onChange={v => setSub(s.name, { numerical: v })} /></td>}
                                        <td className="px-2 py-2 text-center"><NumberBox value={s.marks} max={20} step={0.5} onChange={v => setSub(s.name, { marks: v })} /></td>
                                        <td className="px-2 py-2 text-center"><NumberBox value={s.negative} max={20} step={0.25} onChange={v => setSub(s.name, { negative: v })} /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <p className="mt-3 text-sm font-semibold text-slate-700">Total: {totals.q} questions · {totals.m} marks</p>
                </section>
            )}

            {err && <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{err}</p>}
            <div className="flex justify-end">
                <Btn type="submit" busy={busy} className="px-6 py-3 text-base">{submitLabel}</Btn>
            </div>
        </form>
    );
}

/** Step 2 - details of a new paper. */
export function NewPaperDetails() {
    const { kind } = useParams();
    const navigate = useNavigate();
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const t = EXAM_TYPES[kind];
    if (!t) return <ErrorBox text="Unknown kind of paper." />;

    const initial = {
        kind,
        name: `${t.label} ${kind === 'ASSIGNMENT' ? '' : 'Test '}- ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`.replace(/\s+/g, ' '),
        examDate: today(),
        duration: t.duration,
        classLevel: 'Both',
        instructions: t.instructions,
        subjects: t.subjects.map(name => ({ ...subjectRow(kind, name), ids: [] })),
    };

    const submit = async (form) => {
        setBusy(true); setErr('');
        try {
            const id = await createExam(form);
            navigate(`/papers/${id}`, { replace: true });
        } catch (e) {
            setErr(errorText(e, 'Could not create the paper.'));
            setBusy(false);
        }
    };

    return (
        <div className="min-h-screen bg-slate-50">
            <TopBar back="/papers/new" title={`New ${t.label} paper`} subtitle="Step 2 of 2 · Details" />
            <main className="mx-auto max-w-3xl px-4 py-6">
                {err && <ErrorBox text={err} />}
                <DetailsForm initial={initial} onSubmit={submit} submitLabel="Create paper" busy={busy} />
            </main>
        </div>
    );
}

/** Change the details of an existing paper. */
export function EditPaperDetails() {
    const { id } = useParams();
    const navigate = useNavigate();
    const [exam, setExam] = useState(null);
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        loadExam(id).then(r => setExam(r.exam)).catch(e => setErr(errorText(e, 'Could not open the paper.')));
    }, [id]);

    const submit = async (form) => {
        setBusy(true); setErr('');
        try {
            await saveDetails(form);
            navigate(`/papers/${id}`, { replace: true });
        } catch (e) {
            setErr(errorText(e, 'Could not save the details.'));
            setBusy(false);
        }
    };

    return (
        <div className="min-h-screen bg-slate-50">
            <TopBar back={`/papers/${id}`} title="Paper details" subtitle={exam?.name} />
            <main className="mx-auto max-w-3xl px-4 py-6">
                {err && <ErrorBox text={err} />}
                {!exam && !err && <Loading />}
                {exam && <DetailsForm initial={exam} onSubmit={submit} submitLabel="Save details" busy={busy} />}
            </main>
        </div>
    );
}
