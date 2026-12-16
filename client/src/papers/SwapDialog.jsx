// Swap one chosen question for another from the same chapter (or another chapter the teacher picks), and if wanted from
// one concept of that chapter. Each alternative is shown whole - question, statements, columns, diagram and options -
// exactly as it will print.
import { useEffect, useState, useCallback, useRef } from 'react';
import { X, Wand2, Repeat2 } from 'lucide-react';
import api from '../api';
import QuestionPreviewCard, { QuestionPreviewBody } from '../components/question/QuestionPreviewCard';
import { questionKey, qid, isNumericalQ, errorText } from './paperApi';
import { Btn, Loading, ErrorBox } from './ui';
import Badges from './Badges';
import UsedMark from './UsedMark';
import { repeatBlock } from './repeatRule';

export default function SwapDialog({ q, number, subject, classLevel, examType, optionStyle = 'letter', chapterList, conceptList = [], takenIds, takenKeys, onPick, onClose, paperId = null, rule = { days: 'any' } }) {
    const [chapter, setChapter] = useState(q.chapter || '');
    const [concept, setConcept] = useState(''); // '' = the whole chapter
    // the concepts of the chosen chapter (the one of the question being swapped first)
    const concepts = [...new Set([...(chapter === q.chapter && q.concept ? [q.concept] : []), ...conceptList.filter(c => c.chapter === chapter).map(c => c.name)])]
        .filter(n => n && n !== chapter && n !== 'General');
    const [state, setState] = useState({ items: [], page: 0, pages: 1, loading: true, error: '' });
    const [autoBusy, setAutoBusy] = useState(false);
    const req = useRef(0);
    const wantNumerical = isNumericalQ(q);

    // alternatives: same kind (numerical or not), not already in the paper, no fault, and allowed by the college's repeat rule
    const fits = useCallback((x) => isNumericalQ(x) === wantNumerical && !takenIds.has(qid(x)) && !takenKeys.has(questionKey(x)) && !x.keyProblem && !repeatBlock(x, rule, paperId), [wantNumerical, takenIds, takenKeys, rule, paperId]);

    const load = useCallback(async (page) => {
        const r = ++req.current;
        setState(s => ({ ...s, loading: true, error: '', ...(page === 1 ? { items: [] } : {}) }));
        try {
            const res = await api.get('/api/questions', {
                paramsSerializer: { indexes: null },
                params: {
                    subject, paginated: 'true', page, limit: 25,
                    class: classLevel === 'Both' ? undefined : classLevel,
                    chapter: chapter ? [chapter] : undefined,
                    concept: chapter && concept ? [concept] : undefined,
                    type: wantNumerical ? 'numerical' : undefined,
                },
            });
            if (r !== req.current) return;
            const items = (res.data.questions || []).filter(fits);
            setState(s => ({ items: page === 1 ? items : [...s.items, ...items], page, pages: res.data.pagination?.pages || 1, loading: false, error: '' }));
        } catch (e) {
            if (r !== req.current) return;
            setState(s => ({ ...s, loading: false, error: errorText(e, 'Could not load questions.') }));
        }
    }, [subject, classLevel, chapter, concept, wantNumerical, fits]);

    useEffect(() => { load(1); }, [load]);

    useEffect(() => {
        const h = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', h);
        document.body.style.overflow = 'hidden';
        return () => { window.removeEventListener('keydown', h); document.body.style.overflow = ''; };
    }, [onClose]);

    const autoSwap = async () => {
        setAutoBusy(true);
        try {
            const res = await api.post('/api/questions/auto-pick', {
                subject, classLevel, examType,
                chapters: chapter ? [chapter] : [],
                ...(chapter && concept ? { chapterConcepts: { [chapter]: [concept] } } : {}),
                count: 1, numericalCount: wantNumerical ? 1 : 0,
                excludeIds: [...takenIds], excludeKeys: [...takenKeys], paperId,
            });
            const pick = (res.data.questions || []).find(fits);
            if (pick) onPick(pick);
            else setState(s => ({ ...s, error: concept ? 'No other fresh question in this concept. Choose another concept or the whole chapter.' : 'No other fresh question in this chapter. Choose another chapter above.' }));
        } catch (e) {
            setState(s => ({ ...s, error: errorText(e, 'Could not pick a question.') }));
        } finally {
            setAutoBusy(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-slate-900/50 p-0 sm:items-center sm:p-6" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
            <div className="flex max-h-full w-full max-w-4xl flex-col overflow-hidden bg-slate-50 shadow-2xl sm:rounded-2xl">
                <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-5 py-3">
                    <Repeat2 className="h-5 w-5 text-indigo-600" />
                    <div className="min-w-0 flex-1">
                        <h2 className="font-bold text-slate-900">Swap question {number}</h2>
                        <p className="text-xs text-slate-500">Choose the question that should take its place</p>
                    </div>
                    <button onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close"><X className="h-5 w-5" /></button>
                </div>

                <div className="overflow-y-auto px-5 py-4">
                    <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">Now in the paper</p>
                    <div className="mb-4 rounded-2xl border border-amber-300 bg-amber-50/50 px-4 py-3">
                        <QuestionPreviewBody q={q} number={number} showAnswer optionStyle={optionStyle} />
                    </div>

                    <div className="mb-3 flex flex-wrap items-center gap-2">
                        <label className="text-sm font-semibold text-slate-700">Chapter</label>
                        <select value={chapter} onChange={e => { setChapter(e.target.value); setConcept(''); }} className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm">
                            <option value="">All chapters</option>
                            {[...new Set([q.chapter, ...(chapterList || [])])].filter(Boolean).map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                        <label className="text-sm font-semibold text-slate-700">Concept</label>
                        <select value={concept} onChange={e => setConcept(e.target.value)} disabled={!chapter || concepts.length === 0}
                            title={!chapter ? 'Choose a chapter first' : concepts.length === 0 ? 'This chapter has no concepts listed' : ''}
                            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-400">
                            <option value="">{chapter ? 'Whole chapter' : 'Choose a chapter first'}</option>
                            {concepts.map(c => <option key={c} value={c}>{c}{c === q.concept && chapter === q.chapter ? ' (this question’s)' : ''}</option>)}
                        </select>
                        <Btn onClick={autoSwap} busy={autoBusy}><Wand2 className="h-4 w-4" /> Pick one for me</Btn>
                    </div>

                    {state.error && <ErrorBox text={state.error} />}
                    <div className="space-y-3">
                        {state.items.map(x => (
                            <QuestionPreviewCard
                                optionStyle={optionStyle}
                                key={qid(x)}
                                q={x}
                                badges={<Badges q={x} />}
                                actions={<><UsedMark q={x} paperId={paperId} rule={rule} /><button onClick={() => onPick(x)} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700">Use this</button></>}
                            />
                        ))}
                    </div>
                    {state.loading && <Loading text="Finding questions…" />}
                    {!state.loading && !state.error && state.items.length === 0 && <p className="py-8 text-center text-sm text-slate-500">No other questions on this page. Try “Load more” or another chapter.</p>}
                    {!state.loading && state.page < state.pages && (
                        <div className="mt-3 text-center"><Btn kind="light" onClick={() => load(state.page + 1)}>Load more</Btn></div>
                    )}
                </div>
                <div className="border-t border-slate-200 bg-white px-5 py-3 text-right">
                    <Btn kind="light" onClick={onClose}>Cancel</Btn>
                </div>
            </div>
        </div>
    );
}
