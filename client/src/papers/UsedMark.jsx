// The mark at the right end of a question that was used in an earlier paper. Tap it: which papers, when, by whom.
import { useEffect, useRef, useState } from 'react';
import { History, X } from 'lucide-react';
import { usedElsewhere, repeatBlock } from './repeatRule';
import { fmtDate } from './ui';

export default function UsedMark({ q, paperId, rule }) {
    const [open, setOpen] = useState(false);
    const box = useRef(null);
    const uses = usedElsewhere(q, paperId);
    const block = repeatBlock(q, rule, paperId);

    useEffect(() => {
        if (!open) return undefined;
        const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);

    if (uses.length === 0) return null;
    return (
        <span ref={box} className="relative inline-flex">
            <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
                title="Used in an earlier paper: tap to see where and when"
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-bold ${block ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
                <History className="h-3.5 w-3.5" />Used {uses.length}×
            </button>
            {open && (
                <span role="dialog" className="absolute right-0 top-full z-30 mt-1 block w-80 rounded-xl border border-slate-200 bg-white p-3 text-left text-xs font-normal text-slate-700 shadow-xl">
                    <span className="mb-2 flex items-center justify-between">
                        <b className="text-sm text-slate-900">Used before in</b>
                        <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded p-0.5 text-slate-400 hover:bg-slate-100"><X className="h-3.5 w-3.5" /></button>
                    </span>
                    <span className="block max-h-56 space-y-1.5 overflow-y-auto">
                        {uses.map((u, i) => (
                            <span key={i} className="block rounded-lg bg-slate-50 px-2 py-1.5">
                                <b className="block text-slate-900">{u.exam_name || 'A paper'}</b>
                                <span className="block text-slate-500">
                                    {u.exam_date ? `Exam ${fmtDate(String(u.exam_date).slice(0, 10))} · ` : ''}
                                    used on {fmtDate(String(u.used_at || '').slice(0, 10))}{u.teacher_name ? ` · by ${u.teacher_name}` : ''}
                                </span>
                            </span>
                        ))}
                    </span>
                    {block && (
                        <span className="mt-2 block rounded-lg bg-rose-50 px-2 py-1.5 font-semibold text-rose-700">
                            {block.until ? `By the college's rule it can be used again from ${fmtDate(block.until.toISOString().slice(0, 10))}.` : 'By the college’s rule a question is used only once.'}
                        </span>
                    )}
                </span>
            )}
        </span>
    );
}
