// "How many of each" for auto-fill: question types and difficulty levels.
// Left on "Any", auto-fill takes any type / any difficulty. Switched to "Choose how many", the teacher types a number per
// type (or level). A type given a number comes exactly that many times; the other slots get the types not given a number.
import { Minus, Plus } from 'lucide-react';
import { QUESTION_TYPES, DIFFICULTY_LEVELS } from './examTypes';
import { countTotal as total, balancedLevels } from './mixMath';

export function Stepper({ value, onChange, max }) {
    const n = Number(value) || 0;
    const set = (v) => onChange(Math.max(0, Math.min(max ?? 999, Number.isFinite(v) ? Math.round(v) : 0)));
    return (
        <div className="flex h-8 items-stretch overflow-hidden rounded-lg border border-slate-200 bg-white">
            <button type="button" aria-label="Less" onClick={() => set(n - 1)} className="flex w-7 items-center justify-center text-slate-500 hover:bg-slate-50"><Minus className="h-3.5 w-3.5" /></button>
            <input type="number" min={0} value={n || ''} placeholder="0" onChange={e => set(parseInt(e.target.value, 10) || 0)}
                className="w-10 border-x border-slate-100 text-center text-sm font-bold text-slate-800 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
            <button type="button" aria-label="More" onClick={() => set(n + 1)} className="flex w-7 items-center justify-center text-slate-500 hover:bg-slate-50"><Plus className="h-3.5 w-3.5" /></button>
        </div>
    );
}

export function Toggle({ on, onChange, offLabel = 'Any', onLabel = 'Choose how many' }) {
    return (
        <div className="mb-2 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
            <button type="button" onClick={() => onChange(false)} className={`rounded-md py-1 text-xs font-bold ${!on ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500'}`}>{offLabel}</button>
            <button type="button" onClick={() => onChange(true)} className={`rounded-md py-1 text-xs font-bold ${on ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500'}`}>{onLabel}</button>
        </div>
    );
}

function Footer({ used, room, what }) {
    if (room <= 0) return <p className="mt-2 text-xs text-slate-500">Every slot is filled.</p>;
    if (used > room) return <p className="mt-2 text-xs font-semibold text-rose-600">That is {used - room} more than the {room} empty slot{room === 1 ? '' : 's'}. Lower a number.</p>;
    const rest = room - used;
    return (
        <p className="mt-2 text-xs text-slate-500">
            {used} of {room} empty slot{room === 1 ? '' : 's'} set{rest > 0 ? ` · the other ${rest}: ${what === 'type' && used > 0 ? 'types not given a number (you get exactly the numbers above)' : `any ${what}`}` : ''}
        </p>
    );
}

export default function MixPanel({ typesOn, setTypesOn, typeCounts, setTypeCounts, levelsOn, setLevelsOn, levelCounts, setLevelCounts, roomOther, roomNum, roomAll }) {
    return (
        <>
            <div className="mb-4">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Question types</p>
                <Toggle on={typesOn} onChange={setTypesOn} />
                {typesOn && (
                    <div className="rounded-lg border border-slate-100 p-2">
                        {QUESTION_TYPES.map(t => (
                            <div key={t.key} className="flex items-center justify-between gap-2 py-1">
                                <span className="text-sm text-slate-700">{t.label}</span>
                                <Stepper value={typeCounts[t.key]} max={roomOther} onChange={v => setTypeCounts({ ...typeCounts, [t.key]: v })} />
                            </div>
                        ))}
                        {roomNum > 0 && (
                            <div className="flex items-center justify-between gap-2 border-t border-slate-100 py-1 pt-2">
                                <span className="text-sm text-slate-700">Numerical (last)</span>
                                <span className="w-[94px] text-center text-sm font-bold text-slate-500">{roomNum}</span>
                            </div>
                        )}
                        <Footer used={total(typeCounts)} room={roomOther} what="type" />
                    </div>
                )}
            </div>

            <div className="mb-4">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Difficulty</p>
                <Toggle on={levelsOn} onChange={setLevelsOn} />
                {levelsOn && (
                    <div className="rounded-lg border border-slate-100 p-2">
                        {DIFFICULTY_LEVELS.map(l => (
                            <div key={l.key} className="flex items-center justify-between gap-2 py-1">
                                <span className="text-sm text-slate-700">{l.label}</span>
                                <Stepper value={levelCounts[l.key]} max={roomAll} onChange={v => setLevelCounts({ ...levelCounts, [l.key]: v })} />
                            </div>
                        ))}
                        {roomAll > 0 && (
                            <button type="button" onClick={() => setLevelCounts(balancedLevels(roomAll))}
                                className="mt-1 w-full rounded-md border border-dashed border-indigo-200 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50">
                                Balanced: 30% easy · 50% medium · 20% hard
                            </button>
                        )}
                        <Footer used={total(levelCounts)} room={roomAll} what="difficulty" />
                    </div>
                )}
            </div>
        </>
    );
}
