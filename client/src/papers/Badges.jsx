// Small labels on a question card: chapter, type, difficulty. (Earlier use is the UsedMark at the right end of the card.)
import { typeKeyOf, typeLabel } from './examTypes';

export default function Badges({ q }) {
    const t = typeKeyOf(q);
    return (
        <>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">{q.chapter}</span>
            {t !== 'MCQ' && <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">{typeLabel(t)}</span>}
            {q.level && <span className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold capitalize text-amber-700">{q.level}</span>}
        </>
    );
}
