// The main window: the teacher's papers.
//   - Unfinished papers first, each with a "Continue" button that opens the subject still to be filled.
//   - Then folders, like on a computer: NEET, JEE, CET, Assignments. A folder lists its papers newest first; papers whose
//     exam date has passed are kept apart at the bottom ("Exam over").
//   - A filter (exam, status) and a search at the top right; while filtering, the matching papers are listed directly.
import { useContext, useEffect, useMemo, useState } from 'react';
import { AuthContext } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { Plus, Search, FileText, CalendarDays, Folder, FolderOpen, ChevronRight, PlayCircle, Clock, CheckCircle2, ArrowLeft } from 'lucide-react';
import { listExams, errorText } from './paperApi';
import { EXAM_TYPES, KIND_ORDER, KIND_STYLE } from './examTypes';
import { Btn, ProgressBar, Loading, ErrorBox, fmtDate } from './ui';
import { paperStatus, sortForFolder, firstOpenSubject } from './paperFolders';

const STATUS = [['all', 'Any status'], ['unfinished', 'Unfinished'], ['ready', 'Ready'], ['over', 'Exam over']];

function PaperRow({ e, onOpen }) {
    const st = paperStatus(e);
    return (
        <button type="button" onClick={onOpen}
            className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50">
            <FileText className={`h-5 w-5 shrink-0 ${st === 'over' ? 'text-slate-300' : 'text-indigo-500'}`} />
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                    <span className={`truncate font-semibold ${st === 'over' ? 'text-slate-500' : 'text-slate-900'}`}>{e.name}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${KIND_STYLE[e.kind]?.chip || ''}`}>{EXAM_TYPES[e.kind]?.label || e.kind}</span>
                    {st === 'over' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">Exam over</span>}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
                    {e.examDate && <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{fmtDate(e.examDate)}</span>}
                    <span>{e.subjects.map(s => `${s.name} ${Math.min(s.ids.length, s.count)}/${s.count}`).join(' · ')}</span>
                </div>
            </div>
            <div className="hidden w-32 shrink-0 sm:block"><ProgressBar value={e.percent} /></div>
            <span className={`w-12 shrink-0 text-right text-sm font-bold ${e.percent >= 100 ? 'text-emerald-600' : 'text-slate-700'}`}>{e.percent}%</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
        </button>
    );
}

export default function PaperHome() {
    const navigate = useNavigate();
    const { user } = useContext(AuthContext);
    // papers made with the old screens (before the new paper maker) are kept on their own page
    const olderPath = user?.role === 'admin' ? '/admin/dashboard/older-papers' : '/teacher/dashboard/saved-papers';
    const [exams, setExams] = useState(null);
    const [error, setError] = useState('');
    const [kind, setKind] = useState('ALL');
    const [status, setStatus] = useState('all');
    const [search, setSearch] = useState('');
    const [folder, setFolder] = useState(null); // open folder (an exam kind) or null for the folder view

    const load = () => {
        setError('');
        listExams().then(setExams).catch(err => setError(errorText(err, 'Could not load your papers.')));
    };
    useEffect(load, []);

    const all = useMemo(() => exams || [], [exams]);
    const unfinished = useMemo(() => sortForFolder(all.filter(e => paperStatus(e) === 'unfinished')), [all]);
    const filtering = kind !== 'ALL' || status !== 'all' || search.trim() !== '';
    const filtered = useMemo(() => sortForFolder(all
        .filter(e => kind === 'ALL' || e.kind === kind)
        .filter(e => status === 'all' || paperStatus(e) === status)
        .filter(e => !search.trim() || e.name.toLowerCase().includes(search.trim().toLowerCase()))), [all, kind, status, search]);
    const folders = KIND_ORDER.map(k => ({ kind: k, papers: all.filter(e => e.kind === k) }));
    const open = (e) => navigate(`/papers/${e.id}`);
    const continuePaper = (e) => {
        const s = firstOpenSubject(e);
        navigate(s ? `/papers/${e.id}/subject/${encodeURIComponent(s.name)}` : `/papers/${e.id}`);
    };

    const list = (papers) => {
        const live = papers.filter(e => paperStatus(e) !== 'over');
        const over = papers.filter(e => paperStatus(e) === 'over');
        return (
            <div className="space-y-4">
                <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                    {live.length === 0 && <p className="px-4 py-6 text-center text-sm text-slate-500">No upcoming papers here.</p>}
                    {live.map(e => <PaperRow key={e.id} e={e} onOpen={() => open(e)} />)}
                </div>
                {over.length > 0 && (
                    <div>
                        <p className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-400"><Clock className="h-3.5 w-3.5" />Exam over ({over.length})</p>
                        <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50/60">
                            {over.map(e => <PaperRow key={e.id} e={e} onOpen={() => open(e)} />)}
                        </div>
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="mx-auto max-w-6xl space-y-6">
            {/* title, create button, and the filter at the top right */}
            <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-[16rem] flex-1">
                    <h2 className="text-xl font-bold text-slate-900">Question papers</h2>
                    <p className="text-sm text-slate-500">Your papers in folders. Unfinished ones are at the top with a Continue button.</p>
                </div>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                    <select value={kind} onChange={e => setKind(e.target.value)} aria-label="Exam" className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700">
                        <option value="ALL">All exams</option>
                        {KIND_ORDER.map(k => <option key={k} value={k}>{EXAM_TYPES[k].label}</option>)}
                    </select>
                    <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Status" className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700">
                        {STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                    <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                        <Search className="h-4 w-4 text-slate-400" />
                        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name" className="w-40 bg-transparent text-sm outline-none" />
                    </div>
                    <Btn onClick={() => navigate('/papers/new')} className="px-5"><Plus className="h-5 w-5" />Create paper</Btn>
                </div>
            </div>

            {error && <ErrorBox text={error} onRetry={load} />}
            {!error && exams === null && <Loading text="Loading your papers…" />}
            {!error && exams && all.length === 0 && (
                <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white p-12 text-center">
                    <FileText className="mx-auto h-10 w-10 text-slate-300" />
                    <p className="mt-3 font-semibold text-slate-700">No papers yet</p>
                    <p className="mt-1 text-sm text-slate-500">Press “Create paper” to make your first one.</p>
                </div>
            )}

            {exams && all.length > 0 && filtering && (
                <section>
                    <p className="mb-2 text-sm font-semibold text-slate-600">{filtered.length} paper{filtered.length === 1 ? '' : 's'} found</p>
                    {filtered.length > 0 ? list(filtered) : <p className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">No papers match.</p>}
                </section>
            )}

            {exams && all.length > 0 && !filtering && (
                <>
                    {/* unfinished papers: one tap to carry on where it was left */}
                    {unfinished.length > 0 && !folder && (
                        <section>
                            <h3 className="mb-2 flex items-center gap-2 font-bold text-slate-900"><PlayCircle className="h-5 w-5 text-amber-500" />Unfinished papers ({unfinished.length})</h3>
                            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                                {unfinished.map(e => {
                                    const next = firstOpenSubject(e);
                                    return (
                                        <div key={e.id} className="flex flex-col rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
                                            <div className="mb-1 flex items-center gap-2">
                                                <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${KIND_STYLE[e.kind]?.chip || ''}`}>{EXAM_TYPES[e.kind]?.label || e.kind}</span>
                                                {e.examDate && <span className="text-xs text-slate-500">{fmtDate(e.examDate)}</span>}
                                                <span className="ml-auto text-sm font-bold text-slate-700">{e.percent}%</span>
                                            </div>
                                            <p className="mb-2 line-clamp-2 font-semibold text-slate-900">{e.name}</p>
                                            <ProgressBar value={e.percent} />
                                            <p className="mt-2 text-xs text-slate-600">{next ? `Next: ${next.name} (${Math.min(next.ids.length, next.count)} of ${next.count} chosen)` : 'All subjects chosen'}</p>
                                            <div className="mt-3 flex gap-2">
                                                <Btn onClick={() => continuePaper(e)} className="flex-1"><PlayCircle className="h-4 w-4" />Continue</Btn>
                                                <Btn kind="light" onClick={() => open(e)}>Open</Btn>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </section>
                    )}

                    {/* folders */}
                    {!folder ? (
                        <section>
                            <h3 className="mb-2 font-bold text-slate-900">Folders</h3>
                            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                                {folders.map(f => {
                                    const ready = f.papers.filter(e => paperStatus(e) === 'ready').length;
                                    return (
                                        <button key={f.kind} type="button" onClick={() => setFolder(f.kind)}
                                            className="group flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-amber-300 hover:shadow-md">
                                            <Folder className="mb-2 h-10 w-10 text-amber-400 transition group-hover:text-amber-500" fill="currentColor" fillOpacity={0.25} />
                                            <span className="font-bold text-slate-900">{f.kind === 'ASSIGNMENT' ? 'Assignments' : `${EXAM_TYPES[f.kind].label} papers`}</span>
                                            <span className="text-xs text-slate-500">{f.papers.length} paper{f.papers.length === 1 ? '' : 's'}{ready ? ` · ${ready} ready` : ''}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </section>
                    ) : (
                        <section>
                            <div className="mb-3 flex items-center gap-2 text-sm">
                                <button type="button" onClick={() => setFolder(null)} className="flex items-center gap-1 rounded-lg px-2 py-1 font-semibold text-indigo-600 hover:bg-indigo-50"><ArrowLeft className="h-4 w-4" />All folders</button>
                                <ChevronRight className="h-4 w-4 text-slate-300" />
                                <span className="flex items-center gap-1.5 font-bold text-slate-900"><FolderOpen className="h-5 w-5 text-amber-500" />{folder === 'ASSIGNMENT' ? 'Assignments' : `${EXAM_TYPES[folder].label} papers`}</span>
                            </div>
                            {list(sortForFolder(all.filter(e => e.kind === folder)))}
                        </section>
                    )}

                    {!folder && unfinished.length === 0 && (
                        <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" />No unfinished papers.</p>
                    )}
                </>
            )}
            {exams && (
                <p className="text-xs text-slate-500">
                    Papers made before these screens are in <button type="button" onClick={() => navigate(olderPath)} className="font-semibold text-indigo-600 underline">older papers</button>.
                </p>
            )}
        </div>
    );
}
