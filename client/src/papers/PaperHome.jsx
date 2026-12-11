// The main window: every paper the teacher has made, with how far along it is, and one big "Create paper" button.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search, FileText, CalendarDays } from 'lucide-react';
import { listExams, errorText } from './paperApi';
import { EXAM_TYPES, KIND_ORDER, KIND_STYLE } from './examTypes';
import { Btn, ProgressBar, Loading, ErrorBox, fmtDate } from './ui';

export default function PaperHome() {
    const navigate = useNavigate();
    const [exams, setExams] = useState(null);
    const [error, setError] = useState('');
    const [filter, setFilter] = useState('ALL');
    const [search, setSearch] = useState('');

    const load = () => {
        setError('');
        listExams().then(setExams).catch(err => setError(errorText(err, 'Could not load your papers.')));
    };
    useEffect(load, []);

    const shown = useMemo(() => (exams || [])
        .filter(e => filter === 'ALL' || e.kind === filter)
        .filter(e => !search.trim() || e.name.toLowerCase().includes(search.trim().toLowerCase())), [exams, filter, search]);

    return (
        <div className="mx-auto max-w-6xl">
            <div className="mb-5 flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                    <h2 className="text-xl font-bold text-slate-900">Question papers</h2>
                    <p className="text-sm text-slate-500">Create a paper, open it, and fill each subject. Green means done.</p>
                </div>
                <Btn onClick={() => navigate('/papers/new')} className="px-5 py-3 text-base">
                    <Plus className="h-5 w-5" /> Create paper
                </Btn>
            </div>

            <div className="mb-4 flex flex-wrap items-center gap-2">
                {['ALL', ...KIND_ORDER].map(k => (
                    <button
                        key={k}
                        onClick={() => setFilter(k)}
                        className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold ${filter === k ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
                    >
                        {k === 'ALL' ? 'All' : EXAM_TYPES[k].label}
                    </button>
                ))}
                <div className="ml-auto flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5">
                    <Search className="h-4 w-4 text-slate-400" />
                    <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name" className="w-44 bg-transparent text-sm outline-none" />
                </div>
            </div>

            {error && <ErrorBox text={error} onRetry={load} />}
            {!error && exams === null && <Loading text="Loading your papers…" />}
            {!error && exams && shown.length === 0 && (
                <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white p-12 text-center">
                    <FileText className="mx-auto h-10 w-10 text-slate-300" />
                    <p className="mt-3 font-semibold text-slate-700">{exams.length === 0 ? 'No papers yet' : 'No papers match'}</p>
                    {exams.length === 0 && <p className="mt-1 text-sm text-slate-500">Press “Create paper” to make your first one.</p>}
                </div>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {shown.map(e => (
                    <button
                        key={e.id}
                        onClick={() => navigate(`/papers/${e.id}`)}
                        className={`group rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:shadow-md ${KIND_STYLE[e.kind]?.ring || ''}`}
                    >
                        <div className="mb-2 flex items-center gap-2">
                            <span className={`rounded-full border px-2 py-0.5 text-xs font-bold ${KIND_STYLE[e.kind]?.chip || ''}`}>{EXAM_TYPES[e.kind]?.label || e.kind}</span>
                            {e.examDate && <span className="flex items-center gap-1 text-xs text-slate-500"><CalendarDays className="h-3.5 w-3.5" />{fmtDate(e.examDate)}</span>}
                            <span className={`ml-auto text-sm font-bold ${e.percent >= 100 ? 'text-emerald-600' : 'text-slate-700'}`}>{e.percent}%</span>
                        </div>
                        <h3 className="mb-3 line-clamp-2 font-bold text-slate-900">{e.name}</h3>
                        <ProgressBar value={e.percent} />
                        <div className="mt-3 flex flex-wrap gap-1.5">
                            {e.subjects.map(s => {
                                const full = s.ids.length >= s.count && s.count > 0;
                                return (
                                    <span key={s.name} className={`rounded-lg border px-2 py-0.5 text-xs font-semibold ${full ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                                        {s.name} {Math.min(s.ids.length, s.count)}/{s.count}
                                    </span>
                                );
                            })}
                        </div>
                    </button>
                ))}
            </div>
        </div>
    );
}
