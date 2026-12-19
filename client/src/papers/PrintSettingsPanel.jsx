// Left panel of the print screen: every layout choice for the paper, in plain words. Each change shows on the paper at once
// and is saved with the paper.
import { FileText, KeyRound, BookOpenCheck, CheckSquare, Minus, Plus, RotateCcw } from 'lucide-react';
import { FONTS } from './printSettings';

function Group({ title, children }) {
    return (
        <section className="border-t border-slate-100 pt-3 first:border-0 first:pt-0">
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">{title}</p>
            <div className="space-y-2.5">{children}</div>
        </section>
    );
}

function Choice({ label, value, options, onChange, cols }) {
    return (
        <div>
            {label && <p className="mb-1 text-[13px] font-semibold text-slate-700">{label}</p>}
            <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${cols || options.length}, minmax(0, 1fr))` }}>
                {options.map(([v, l]) => (
                    <button key={String(v)} type="button" onClick={() => onChange(v)}
                        className={`rounded-lg border px-1.5 py-1.5 text-xs font-semibold leading-tight ${String(value) === String(v) ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>{l}</button>
                ))}
            </div>
        </div>
    );
}

function Check({ checked, onChange, label, hint }) {
    return (
        <label className="flex cursor-pointer items-start gap-2 text-[13px] font-semibold text-slate-700">
            <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-0.5 accent-indigo-600" />
            <span>{label}{hint && <span className="block text-xs font-normal text-slate-500">{hint}</span>}</span>
        </label>
    );
}

function Step({ label, value, onChange, min, max, step = 1, suffix = '' }) {
    const set = (v) => onChange(Math.min(max, Math.max(min, Math.round(v / step) * step)));
    return (
        <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-slate-700">{label}</span>
            <div className="flex h-8 items-stretch overflow-hidden rounded-lg border border-slate-200 bg-white">
                <button type="button" aria-label={`Less ${label}`} onClick={() => set(value - step)} className="flex w-7 items-center justify-center text-slate-500 hover:bg-slate-50"><Minus className="h-3.5 w-3.5" /></button>
                <span className="flex min-w-[3.4rem] items-center justify-center border-x border-slate-100 text-sm font-bold tabular-nums text-slate-800">{value}{suffix}</span>
                <button type="button" aria-label={`More ${label}`} onClick={() => set(value + step)} className="flex w-7 items-center justify-center text-slate-500 hover:bg-slate-50"><Plus className="h-3.5 w-3.5" /></button>
            </div>
        </div>
    );
}

export default function PrintSettingsPanel({ s, set, onReset, subjectsCount, incomplete, saveState, setsUnavailable, hideSets = false }) {
    const up = (k) => (v) => set({ ...s, [k]: v });
    const isKey = s.view === 'key';
    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between">
                <h2 className="font-bold text-slate-900">Layout & print settings</h2>
                <span className="text-[11px] font-semibold text-slate-400">{saveState}</span>
            </div>

            <Group title="What to print">
                <div className="grid grid-cols-2 gap-1.5">
                    {[['paper', 'Question paper', FileText], ['answers', 'Paper + answers', CheckSquare], ['key', 'Answer key', KeyRound], ['solutions', 'Solutions', BookOpenCheck]].map(([v, l, Icon]) => (
                        <button key={v} type="button" onClick={() => up('view')(v)}
                            className={`flex items-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-semibold ${s.view === v ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                            <Icon className="h-4 w-4 shrink-0" />{l}
                        </button>
                    ))}
                </div>
            </Group>

            {!hideSets && <Group title="4 sets (P, Q, R, S)">
                <Choice value={s.paperSet} onChange={up('paperSet')} options={['P', 'Q', 'R', 'S'].map(x => [x, `Set ${x}`])} />
                {setsUnavailable ? (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs font-semibold text-amber-800">{setsUnavailable}</p>
                ) : (
                    <p className="text-xs text-slate-500">
                        P is the paper in its saved order. Q, R and S shuffle the questions within each subject (R and S also the options).
                        The paper, “Paper + answers” and the answer key of a set always match, and OMR grades each sheet with the key of the set bubbled on it.
                    </p>
                )}
            </Group>}

            {!isKey && (
                <Group title="Page">
                    <Choice label="Columns" value={s.columns} onChange={up('columns')} options={[[1, '1 column'], [2, '2 columns']]} />
                    <Choice label="Space between questions" value={s.gap} onChange={up('gap')} options={[['none', 'None'], ['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']]} />
                    {subjectsCount > 1 && <Check checked={s.subjectNewPage} onChange={up('subjectNewPage')} label="Each subject on a new page" />}
                    {s.columns === 2 && <Check checked={Boolean(s.columnRule)} onChange={up('columnRule')} label="Line between columns" />}
                    <Check checked={s.splitQuestions !== false} onChange={up('splitQuestions')} label="Long questions may continue in the next column" hint="Questions stay whole. Only when that would leave a very large empty space does a long question carry on at the top of the next column (never cut through a line, option or match table, or between its text and its picture). Untick to keep every question whole." />
                </Group>
            )}

            {!isKey && (
                <Group title="Options">
                    <Choice label="Options in one line" value={s.optionsPerLine} onChange={up('optionsPerLine')} cols={4}
                        options={[['auto', 'Auto'], ['4', 'All 4'], ['2', '2 + 2'], ['1', 'One below other']]} />
                    <Choice label="Option labels" value={s.labels} onChange={up('labels')} options={[['number', '(1) (2)'], ['letter', '(A) (B)'], ['small', '(a) (b)']]} />
                </Group>
            )}

            {isKey && (
                <Group title="Answer labels">
                    <Choice value={s.labels} onChange={up('labels')} options={[['number', '1 2 3 4'], ['letter', 'A B C D'], ['small', 'a b c d']]} />
                </Group>
            )}

            {!isKey && (
                <Group title="Pictures">
                    <Choice label="Where" value={s.figure} onChange={up('figure')} options={[['auto', 'Auto'], ['beside', 'Beside text'], ['below', 'Below text']]} />
                    <Choice label="Size" value={s.figureSize} onChange={up('figureSize')} options={[['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]} />
                    <Check checked={s.autoFit} onChange={up('autoFit')} label="Fill pages (no big gaps)" hint="Draws a picture a little smaller when that lets its question fit on the page." />
                </Group>
            )}

            <Group title="Text">
                <div>
                    <p className="mb-1 text-[13px] font-semibold text-slate-700">Font</p>
                    <select value={s.font} onChange={e => up('font')(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-700">
                        {FONTS.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
                    </select>
                </div>
                <Step label="Text size" value={s.fontSize} onChange={up('fontSize')} min={9} max={16} step={0.5} suffix=" pt" />
                <Choice label="Line spacing" value={s.lineHeight} onChange={up('lineHeight')} options={[['compact', 'Compact'], ['normal', 'Normal'], ['relaxed', 'Relaxed']]} />
            </Group>

            <Group title="Numbers & marks">
                <Step label="First question no." value={s.startNo} onChange={up('startNo')} min={1} max={999} />
                {!isKey && <Check checked={s.showMarks} onChange={up('showMarks')} label="Marks beside each question" />}
                {s.view === 'paper' && <Check checked={s.showInstructions} onChange={up('showInstructions')} label="Instructions at the top" />}
            </Group>

            <Group title="Watermark">
                <Check checked={s.watermark} onChange={up('watermark')} label="College emblem behind the text" />
                {s.watermark && (
                    <>
                        <Step label="Darkness" value={s.watermarkOpacity} onChange={up('watermarkOpacity')} min={2} max={30} suffix="%" />
                        <Step label="Size" value={s.watermarkSize} onChange={up('watermarkSize')} min={40} max={160} step={10} suffix="%" />
                    </>
                )}
            </Group>

            {incomplete && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-800">{incomplete}</p>}

            <div className="flex items-center justify-between border-t border-slate-100 pt-3">
                <button type="button" onClick={onReset} className="flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800"><RotateCcw className="h-3.5 w-3.5" />Reset layout</button>
            </div>
            <p className="text-xs text-slate-500">In the print window choose “Save as PDF” for a PDF file. Keep “Margins: Default” and “Scale: 100”.</p>
        </div>
    );
}
