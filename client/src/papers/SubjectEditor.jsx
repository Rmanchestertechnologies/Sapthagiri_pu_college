// Choose the questions of one subject. Two ways, usable together:
//   * Auto-fill: fills every empty slot with fresh questions from the chosen chapters / concepts (never a repeat).
//   * Pick by hand: browse the bank and press "Add".
// Every chosen question can be swapped or removed. "Save & go back" stores them and returns to the paper.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Wand2, Search, Plus, Repeat2, Trash2, ArrowUp, ArrowDown, Save, Check, X, Loader2 } from 'lucide-react';
import api from '../api';
import QuestionPreviewCard from '../components/question/QuestionPreviewCard';
import { loadExam, saveSubject, errorText, questionKey, qid, isNumericalQ, rememberQuestions } from './paperApi';
import { TopBar, Btn, Loading, ErrorBox, fmtDate } from './ui';
import SwapDialog from './SwapDialog';
import Badges from './Badges';
import { EXAM_TYPES, QUESTION_TYPES, DIFFICULTY_LEVELS, typeKeyOf, levelKeyOf, typeLabel } from './examTypes';
import MixPanel from './MixPanel';
import UsedMark from './UsedMark';
import { repeatBlock } from './repeatRule';
import { fetchRepeatRule } from './repeatRuleApi';
import { mixTooBig } from './mixMath';

const nonZero = (counts) => Object.fromEntries(Object.entries(counts || {}).filter(([, n]) => Number(n) > 0));
const listParams = { paramsSerializer: { indexes: null } }; // chapter=a&chapter=b (chapter names may contain commas)

export default function SubjectEditor() {
    const { id, subject: subjectParam } = useParams();
    const subjectName = decodeURIComponent(subjectParam || '');
    const navigate = useNavigate();
    const backTo = `/papers/${id}`;

    const [exam, setExam] = useState(null);
    const [loadErr, setLoadErr] = useState('');
    const [chosen, setChosen] = useState([]); // question objects in paper order
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState(null); // { kind: 'ok' | 'warn' | 'err', text }

    // filters
    const [classLevel, setClassLevel] = useState('Both');
    const [meta, setMeta] = useState({ chapters: [], concepts: [] });
    const [metaLoading, setMetaLoading] = useState(false);
    const [chapters, setChapters] = useState([]);
    const [concepts, setConcepts] = useState([]);
    const [typesOn, setTypesOn] = useState(false);
    const [typeCounts, setTypeCounts] = useState({});
    const [levelsOn, setLevelsOn] = useState(false);
    const [levelCounts, setLevelCounts] = useState({});
    const [browseType, setBrowseType] = useState('');
    const [level, setLevel] = useState(''); // difficulty filter of "Pick by hand"
    const [chapterSearch, setChapterSearch] = useState('');
    const [filling, setFilling] = useState(false);

    // browse
    const [tab, setTab] = useState('chosen');
    const [browse, setBrowse] = useState({ items: [], page: 0, pages: 1, total: 0, loading: false, error: '' });
    const [search, setSearch] = useState('');
    const [swapIndex, setSwapIndex] = useState(null);
    const browseReq = useRef(0);
    // the college's rule for using a question again (System page); questions it blocks cannot be added
    const [rule, setRule] = useState({ days: 'any' });
    useEffect(() => { fetchRepeatRule().then(setRule); }, []);

    const sub = exam?.subjects.find(s => s.name === subjectName);
    const numSlots = sub ? Math.min(Number(sub.numerical) || 0, sub.count) : 0;
    const mcqSlots = sub ? sub.count - numSlots : 0;
    const mcqChosen = chosen.filter(q => !isNumericalQ(q));
    const numChosen = chosen.filter(isNumericalQ);

    // ── load the paper ──────────────────────────────────────────────────────────
    useEffect(() => {
        loadExam(id).then(({ exam: ex, byId }) => {
            const s = ex.subjects.find(x => x.name === subjectName);
            if (!s) { setLoadErr(`${subjectName} is not part of this paper.`); return; }
            setExam({ ...ex, byId });
            setClassLevel(ex.classLevel || 'Both');
            setChosen(s.ids.map(x => byId.get(x)).filter(Boolean));
        }).catch(e => setLoadErr(errorText(e, 'Could not open the paper.')));
    }, [id, subjectName]);

    // ── chapters and concepts for the subject ───────────────────────────────────
    useEffect(() => {
        if (!exam) return;
        setMetaLoading(true);
        api.get('/api/questions/meta', { params: { subject: subjectName, class: classLevel === 'Both' ? undefined : classLevel } })
            .then(r => setMeta({ chapters: r.data.chapters || [], concepts: r.data.concepts || [] }))
            .catch(() => setMeta({ chapters: [], concepts: [] }))
            .finally(() => setMetaLoading(false));
    }, [exam, subjectName, classLevel]);

    // leaving the tab or closing the window with unsaved work asks first
    useEffect(() => {
        if (!dirty) return undefined;
        const h = (e) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', h);
        return () => window.removeEventListener('beforeunload', h);
    }, [dirty]);

    // every question already used anywhere in this paper (other subjects too) - never offered again
    const usedElsewhere = useMemo(() => {
        if (!exam) return { ids: new Set(), keys: new Set() };
        const ids = new Set(); const keys = new Set();
        exam.subjects.filter(s => s.name !== subjectName).forEach(s => s.ids.forEach(x => {
            ids.add(x); const q = exam.byId.get(x); if (q) keys.add(questionKey(q));
        }));
        return { ids, keys };
    }, [exam, subjectName]);
    const takenIds = useMemo(() => new Set([...usedElsewhere.ids, ...chosen.map(qid)]), [usedElsewhere, chosen]);
    const takenKeys = useMemo(() => new Set([...usedElsewhere.keys, ...chosen.map(questionKey)]), [usedElsewhere, chosen]);

    const conceptOptions = useMemo(() => {
        const list = (meta.concepts || []).filter(c => chapters.length === 0 || chapters.includes(c.chapter)).map(c => c.name);
        return [...new Set(list)].filter(n => n && !chapters.includes(n));
    }, [meta.concepts, chapters]);
    useEffect(() => { setConcepts(cs => cs.filter(c => conceptOptions.includes(c))); }, [conceptOptions]);

    const update = (list) => {
        // numerical questions always sit after the others (JEE pattern)
        setChosen([...list.filter(q => !isNumericalQ(q)), ...list.filter(isNumericalQ)]);
        setDirty(true);
        setNotice(null);
    };

    // ── auto-fill ───────────────────────────────────────────────────────────────
    // plain = ignore the type / difficulty numbers (used by "fill the rest with any questions")
    const autoFill = async (plain = false) => {
        const needMcq = Math.max(0, mcqSlots - mcqChosen.length);
        const needNum = Math.max(0, numSlots - numChosen.length);
        if (needMcq + needNum === 0) { setNotice({ kind: 'ok', text: 'Every slot is already filled. Swap or remove a question to change it.' }); return; }
        setFilling(true); setNotice(null);
        try {
            const res = await api.post('/api/questions/auto-pick', {
                subject: subjectName,
                classLevel,
                chapters,
                concepts,
                typeCounts: !plain && typesOn ? nonZero(typeCounts) : undefined,
                levelCounts: !plain && levelsOn ? nonZero(levelCounts) : undefined,
                examType: exam.kind,
                count: needMcq + needNum,
                numericalCount: needNum,
                excludeIds: [...takenIds],
                excludeKeys: [...takenKeys],
                paperId: id, // this paper's own questions are never blocked by the repeat rule
            });
            const got = (res.data.questions || []).filter(q => !takenIds.has(qid(q)) && !takenKeys.has(questionKey(q)));
            update([...chosen, ...got]);
            const short = (needMcq + needNum) - got.length;
            // which asked-for types / levels ran out
            const missing = [
                ...Object.entries(res.data.shortByType || {}).map(([k, n]) => `${n} ${(QUESTION_TYPES.find(t => t.key === k) || {}).label || k}`),
                ...Object.entries(res.data.shortByLevel || {}).map(([k, n]) => `${n} ${k}`),
            ];
            // the notice button calls auto-fill as the screen is when it is pressed, so the questions added just now are kept
            const fillRest = short > 0 && !plain && (typesOn || levelsOn) ? { label: 'Fill the rest with any questions', fillRest: true } : null;
            // questions held back by the college's repeat rule, said plainly when they made the paper short
            const ruleNote = short > 0 && res.data.leftOutByRule > 0
                ? ` ${res.data.leftOutByRule} question${res.data.leftOutByRule === 1 ? ' was' : 's were'} left out because ${res.data.repeatRule === 'never' ? 'they were already used in another paper (the college uses a question only once)' : `they were used in another paper in the last ${res.data.repeatRule} days`}.`
                : '';
            if (res.data.warning) setNotice({ kind: 'warn', text: res.data.warning });
            else if (got.length === 0) setNotice({ kind: 'warn', text: missing.length ? `Not found in these chapters: ${missing.join(', ')}. Choose more chapters or lower the numbers.` : `No new questions found for these chapters. Choose more chapters or clear the filters and try again.${ruleNote}`, action: fillRest });
            else if (short > 0) setNotice({ kind: 'warn', text: `Added ${got.length}. ${missing.length ? `Not enough in these chapters: ${missing.join(', ')}.` : 'Only these many fresh questions are in the chosen chapters.'} Choose more chapters to fill the other ${short}.${ruleNote}`, action: fillRest });
            else setNotice({ kind: 'ok', text: `Added ${got.length} questions. Check them, then press “Save & go back”.` });
            setTab('chosen');
        } catch (e) {
            setNotice({ kind: 'err', text: errorText(e, 'Could not fetch questions. Please try again.') });
        } finally {
            setFilling(false);
        }
    };

    // ── browse the bank ─────────────────────────────────────────────────────────
    const loadBrowse = useCallback(async (page) => {
        const req = ++browseReq.current;
        setBrowse(b => ({ ...b, loading: true, error: '', ...(page === 1 ? { items: [] } : {}) }));
        try {
            const res = await api.get('/api/questions', {
                ...listParams,
                params: {
                    subject: subjectName, paginated: 'true', page, limit: 20,
                    class: classLevel === 'Both' ? undefined : classLevel,
                    chapter: chapters.length ? chapters : undefined,
                    concept: concepts.length ? concepts : undefined,
                    level: level || undefined,
                    type: browseType || undefined,
                    search: search.trim() || undefined,
                },
            });
            if (req !== browseReq.current) return;
            let items = res.data.questions || [];
            if (numSlots === 0) items = items.filter(q => !isNumericalQ(q)); // NEET / CET have no numerical questions
            setBrowse(b => ({
                items: page === 1 ? items : [...b.items, ...items],
                page, pages: res.data.pagination?.pages || 1, total: res.data.pagination?.total || items.length, loading: false, error: '',
            }));
        } catch (e) {
            if (req !== browseReq.current) return;
            setBrowse(b => ({ ...b, loading: false, error: errorText(e, 'Could not load questions.') }));
        }
    }, [subjectName, classLevel, chapters, concepts, level, browseType, search, numSlots]);

    useEffect(() => { if (exam && tab === 'browse') loadBrowse(1); }, [exam, tab, chapters, concepts, level, browseType, classLevel]); // eslint-disable-line react-hooks/exhaustive-deps

    const canAdd = (q) => {
        if (takenIds.has(qid(q))) return 'Added';
        if (takenKeys.has(questionKey(q))) return 'Same as one already chosen';
        const blocked = repeatBlock(q, rule, id);
        if (blocked) return blocked.until ? `Used before · free from ${fmtDate(blocked.until.toISOString().slice(0, 10))}` : 'Used before (college uses it once)';
        if (isNumericalQ(q)) return numChosen.length >= numSlots ? (numSlots ? 'Numerical slots full' : 'No numerical slots') : '';
        return mcqChosen.length >= mcqSlots ? 'All slots full' : '';
    };

    // ── chosen list actions ─────────────────────────────────────────────────────
    const removeAt = (i) => update(chosen.filter((_, j) => j !== i));
    const move = (i, d) => {
        const j = i + d;
        if (j < 0 || j >= chosen.length || isNumericalQ(chosen[i]) !== isNumericalQ(chosen[j])) return;
        const next = [...chosen]; [next[i], next[j]] = [next[j], next[i]]; update(next);
    };
    const replaceAt = (i, q) => { const next = [...chosen]; next[i] = q; update(next); setSwapIndex(null); };

    // ── save ────────────────────────────────────────────────────────────────────
    const save = async (thenBack) => {
        setSaving(true); setNotice(null);
        try {
            const ids = chosen.slice(0, sub.count).map(qid);
            await saveSubject(id, subjectName, ids);
            rememberQuestions(chosen); // the paper screen then shows them without loading them again
            setDirty(false);
            setExam(ex => ({ ...ex, subjects: ex.subjects.map(s => (s.name === subjectName ? { ...s, ids } : s)) }));
            if (thenBack) navigate(backTo);
            else setNotice({ kind: 'ok', text: `Saved ${ids.length} of ${sub.count} questions.` });
        } catch (e) {
            setNotice({ kind: 'err', text: errorText(e, 'Could not save. Please try again.') });
        } finally {
            setSaving(false);
        }
    };
    const goBack = () => {
        if (!dirty) return navigate(backTo);
        if (window.confirm('You have changes that are not saved.\n\nPress OK to save them and go back, or Cancel to stay here.')) save(true);
    };

    if (loadErr) return <div className="min-h-screen bg-slate-50"><TopBar back={backTo} title={subjectName} /><ErrorBox text={loadErr} /></div>;
    if (!exam || !sub) return <div className="min-h-screen bg-slate-50"><TopBar back={backTo} title={subjectName} /><Loading text="Opening…" /></div>;

    const full = chosen.length >= sub.count;
    const roomOther = Math.max(0, mcqSlots - mcqChosen.length);
    const roomNum = Math.max(0, numSlots - numChosen.length);
    const tooBig = mixTooBig({ typesOn, typeCounts, levelsOn, levelCounts, roomOther, roomAll: roomOther + roomNum });
    const mixNow = (f, order) => {
        const m = chosen.reduce((acc, q) => ({ ...acc, [f(q)]: (acc[f(q)] || 0) + 1 }), {});
        return order.filter(k => m[k]).map(k => [k, m[k]]);
    };
    const optionStyle = (EXAM_TYPES[exam.kind] || EXAM_TYPES.ASSIGNMENT).optionStyle;
    const visibleChapters = meta.chapters.filter(c => !chapterSearch.trim() || c.toLowerCase().includes(chapterSearch.trim().toLowerCase()));
    const toggle = (list, setList, v) => setList(list.includes(v) ? list.filter(x => x !== v) : [...list, v]);

    return (
        <div className="min-h-screen bg-slate-50">
            <TopBar
                back={goBack}
                backLabel="Paper"
                title={`${subjectName} · ${Math.min(chosen.length, sub.count)} of ${sub.count} chosen`}
                subtitle={`${exam.name}${numSlots ? ` · questions ${mcqSlots + 1}-${sub.count} are numerical` : ''}`}
                right={<>
                    <Btn kind="light" onClick={() => save(false)} busy={saving} disabled={!dirty}><Save className="h-4 w-4" /><span className="hidden sm:inline">Save</span></Btn>
                    <Btn kind="green" onClick={() => save(true)} busy={saving}><Check className="h-4 w-4" />Save & go back</Btn>
                </>}
            />

            {/* slot strip: white = empty, green = chosen */}
            <div className="border-b border-slate-200 bg-white">
                <div className="mx-auto flex max-w-6xl flex-wrap gap-1 px-4 py-2.5">
                    {Array.from({ length: sub.count }).map((_, i) => {
                        const isNumSlot = i >= mcqSlots;
                        const filled = isNumSlot ? (i - mcqSlots) < numChosen.length : i < mcqChosen.length;
                        return (
                            <span key={i} title={`Q${i + 1}${isNumSlot ? ' (numerical)' : ''}`}
                                className={`flex h-6 min-w-6 items-center justify-center rounded border px-1 text-[10px] font-bold ${filled ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300 bg-white text-slate-400'} ${isNumSlot ? 'ring-1 ring-indigo-300' : ''}`}>
                                {i + 1}
                            </span>
                        );
                    })}
                </div>
            </div>

            <main className="mx-auto grid max-w-6xl grid-cols-1 gap-5 px-4 py-5 lg:grid-cols-[300px_1fr]">
                {/* ── left: where questions come from ── */}
                <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
                    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                        <h2 className="mb-3 font-bold text-slate-900">Questions from</h2>

                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Class</p>
                        <div className="mb-4 flex gap-1.5">
                            {[['11', '11th'], ['12', '12th'], ['Both', 'Both']].map(([v, l]) => (
                                <button key={v} onClick={() => { setClassLevel(v); setChapters([]); }}
                                    className={`flex-1 rounded-lg border px-2 py-1.5 text-sm font-semibold ${classLevel === v ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600'}`}>{l}</button>
                            ))}
                        </div>

                        <div className="mb-1 flex items-center justify-between">
                            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Chapters {chapters.length ? `(${chapters.length})` : '(all)'}</p>
                            {chapters.length > 0 && <button onClick={() => setChapters([])} className="text-xs font-semibold text-indigo-600">Clear</button>}
                        </div>
                        <input value={chapterSearch} onChange={e => setChapterSearch(e.target.value)} placeholder="Find a chapter" className="mb-2 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm outline-none focus:border-indigo-400" />
                        <div className="mb-4 max-h-56 space-y-0.5 overflow-y-auto rounded-lg border border-slate-100 p-1">
                            {metaLoading && <p className="p-2 text-xs text-slate-400">Loading chapters…</p>}
                            {!metaLoading && visibleChapters.length === 0 && <p className="p-2 text-xs text-slate-400">No chapters found.</p>}
                            {visibleChapters.map(c => (
                                <label key={c} className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1 text-sm ${chapters.includes(c) ? 'bg-indigo-50 text-indigo-800' : 'text-slate-700 hover:bg-slate-50'}`}>
                                    <input type="checkbox" checked={chapters.includes(c)} onChange={() => toggle(chapters, setChapters, c)} className="mt-0.5 accent-indigo-600" />
                                    <span>{c}</span>
                                </label>
                            ))}
                        </div>

                        {conceptOptions.length > 0 && chapters.length > 0 && (
                            <>
                                <div className="mb-1 flex items-center justify-between">
                                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Concepts {concepts.length ? `(${concepts.length})` : '(all)'}</p>
                                    {concepts.length > 0 && <button onClick={() => setConcepts([])} className="text-xs font-semibold text-indigo-600">Clear</button>}
                                </div>
                                <div className="mb-4 max-h-40 space-y-0.5 overflow-y-auto rounded-lg border border-slate-100 p-1">
                                    {conceptOptions.map(c => (
                                        <label key={c} className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1 text-sm ${concepts.includes(c) ? 'bg-indigo-50 text-indigo-800' : 'text-slate-700 hover:bg-slate-50'}`}>
                                            <input type="checkbox" checked={concepts.includes(c)} onChange={() => toggle(concepts, setConcepts, c)} className="mt-0.5 accent-indigo-600" />
                                            <span>{c}</span>
                                        </label>
                                    ))}
                                </div>
                            </>
                        )}

                        <MixPanel
                            typesOn={typesOn} setTypesOn={setTypesOn} typeCounts={typeCounts} setTypeCounts={setTypeCounts}
                            levelsOn={levelsOn} setLevelsOn={setLevelsOn} levelCounts={levelCounts} setLevelCounts={setLevelCounts}
                            roomOther={roomOther} roomNum={roomNum} roomAll={roomOther + roomNum}
                        />

                        <Btn onClick={() => autoFill(false)} busy={filling} disabled={full || tooBig} className="w-full py-3">
                            <Wand2 className="h-4 w-4" /> {full ? 'All slots filled' : `Auto-fill ${sub.count - chosen.length} question${sub.count - chosen.length === 1 ? '' : 's'}`}
                        </Btn>
                        <p className="mt-2 text-xs text-slate-500">Auto-fill never repeats a question and prefers questions not used in earlier papers.</p>
                    </section>
                </aside>

                {/* ── right: chosen questions / browse ── */}
                <section className="min-w-0">
                    <div className="mb-3 flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
                        <button onClick={() => setTab('chosen')} className={`flex-1 rounded-lg px-3 py-2 text-sm font-bold ${tab === 'chosen' ? 'bg-slate-900 text-white' : 'text-slate-600'}`}>Chosen ({chosen.length}/{sub.count})</button>
                        <button onClick={() => setTab('browse')} className={`flex-1 rounded-lg px-3 py-2 text-sm font-bold ${tab === 'browse' ? 'bg-slate-900 text-white' : 'text-slate-600'}`}>Pick by hand</button>
                    </div>

                    {notice && (
                        <div className={`mb-3 flex items-start gap-2 rounded-xl border px-4 py-3 text-sm font-semibold ${notice.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : notice.kind === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>
                            <span className="flex-1">
                                {notice.text}
                                {notice.action && <button onClick={() => autoFill(true)} className="mt-2 block rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700">{notice.action.label}</button>}
                            </span>
                            <button onClick={() => setNotice(null)}><X className="h-4 w-4" /></button>
                        </div>
                    )}

                    {tab === 'chosen' && (
                        <div className="space-y-3">
                            {chosen.length > 0 && (
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600">
                                    <span className="font-bold text-slate-800">In this subject:</span>
                                    <span>{mixNow(typeKeyOf, [...QUESTION_TYPES.map(t => t.key), 'NUMERICAL']).map(([k, n]) => `${n} ${typeLabel(k)}`).join(' · ')}</span>
                                    <span className="text-slate-300">|</span>
                                    <span>{mixNow(levelKeyOf, DIFFICULTY_LEVELS.map(l => l.key)).map(([k, n]) => `${n} ${k}`).join(' · ')}</span>
                                </div>
                            )}
                            {chosen.length === 0 && (
                                <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white p-10 text-center">
                                    <p className="font-semibold text-slate-700">No questions chosen yet</p>
                                    <p className="mt-1 text-sm text-slate-500">Press “Auto-fill” on the left, or open “Pick by hand”.</p>
                                </div>
                            )}
                            {chosen.map((q, i) => (
                                <QuestionPreviewCard
                                    optionStyle={optionStyle}
                                    key={qid(q)}
                                    q={q}
                                    number={i + 1}
                                    badges={<><Badges q={q} />{q.keyProblem && <span className="rounded-md bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">Fault - please swap</span>}</>}
                                    actions={<>
                                        <UsedMark q={q} paperId={id} rule={rule} />
                                        <button title="Move up" onClick={() => move(i, -1)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><ArrowUp className="h-4 w-4" /></button>
                                        <button title="Move down" onClick={() => move(i, 1)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><ArrowDown className="h-4 w-4" /></button>
                                        <button onClick={() => setSwapIndex(i)} className="flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><Repeat2 className="h-3.5 w-3.5" />Swap</button>
                                        <button onClick={() => removeAt(i)} className="flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" />Remove</button>
                                    </>}
                                />
                            ))}
                        </div>
                    )}

                    {tab === 'browse' && (
                        <div className="space-y-3">
                            <form onSubmit={e => { e.preventDefault(); loadBrowse(1); }} className="flex gap-2">
                                <div className="flex flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3">
                                    <Search className="h-4 w-4 text-slate-400" />
                                    <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search words in the question" className="w-full bg-transparent py-2.5 text-sm outline-none" />
                                </div>
                                <Btn type="submit" kind="light">Search</Btn>
                            </form>
                            <div className="flex flex-wrap gap-2">
                                <select value={browseType} onChange={e => setBrowseType(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-700">
                                    <option value="">All types</option>
                                    <option value="mcq">Normal MCQ</option>
                                    <option value="statement">Statement based</option>
                                    <option value="assertion">Assertion & Reason</option>
                                    <option value="match">Match the columns</option>
                                    <option value="diagram">Diagram / picture</option>
                                    {numSlots > 0 && <option value="numerical">Numerical</option>}
                                </select>
                                <select value={level} onChange={e => setLevel(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-700">
                                    <option value="">Any difficulty</option>
                                    {DIFFICULTY_LEVELS.map(l => <option key={l.key} value={l.key}>{l.label}</option>)}
                                </select>
                            </div>
                            <p className="text-xs text-slate-500">{chapters.length ? `${chapters.length} chapter(s) chosen on the left` : 'All chapters'} · {browse.total} questions</p>
                            {browse.error && <ErrorBox text={browse.error} onRetry={() => loadBrowse(1)} />}
                            {browse.items.map(q => {
                                const why = canAdd(q);
                                return (
                                    <QuestionPreviewCard
                                    optionStyle={optionStyle}
                                        key={qid(q)}
                                        q={q}
                                        badges={<Badges q={q} />}
                                        actions={<>
                                            <UsedMark q={q} paperId={id} rule={rule} />
                                            {why
                                                ? <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-500">{why}</span>
                                                : <button onClick={() => update([...chosen, q])} className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"><Plus className="h-3.5 w-3.5" />Add</button>}
                                        </>}
                                    />
                                );
                            })}
                            {browse.loading && <Loading text="Loading questions…" />}
                            {!browse.loading && !browse.error && browse.items.length === 0 && <p className="py-10 text-center text-sm text-slate-500">No questions match. Try other chapters or clear the search.</p>}
                            {!browse.loading && browse.page < browse.pages && browse.items.length > 0 && (
                                <div className="text-center"><Btn kind="light" onClick={() => loadBrowse(browse.page + 1)}>Load more</Btn></div>
                            )}
                        </div>
                    )}
                </section>
            </main>

            {swapIndex != null && chosen[swapIndex] && (
                <SwapDialog
                    paperId={id}
                    rule={rule}
                    q={chosen[swapIndex]}
                    number={swapIndex + 1}
                    subject={subjectName}
                    classLevel={classLevel}
                    examType={exam.kind}
                    optionStyle={optionStyle}
                    chapterList={meta.chapters}
                    takenIds={takenIds}
                    takenKeys={takenKeys}
                    onPick={(q) => replaceAt(swapIndex, q)}
                    onClose={() => setSwapIndex(null)}
                />
            )}
            {filling && <div className="fixed inset-0 z-40 flex items-center justify-center bg-white/40"><Loader2 className="h-8 w-8 animate-spin text-indigo-600" /></div>}
        </div>
    );
}
