// Small building blocks shared by the paper screens: one look, large clear buttons, plain words.
import { useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';

/** Where "home" is for the signed-in person (the paper list lives on their dashboard). */
export function useHomePath() {
    const { user } = useContext(AuthContext);
    return user?.role === 'admin' ? '/admin/dashboard/create-paper' : '/teacher/dashboard';
}

/** Full-width bar on top of every paper screen. `back` is the screen one step up. */
export function TopBar({ back, backLabel = 'Back', title, subtitle, right }) {
    const navigate = useNavigate();
    return (
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden">
            <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
                {back && (
                    <button
                        type="button"
                        onClick={() => (typeof back === 'function' ? back() : navigate(back))}
                        className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    >
                        <ArrowLeft className="h-4 w-4" /> {backLabel}
                    </button>
                )}
                <div className="min-w-0 flex-1">
                    <h1 className="truncate text-lg font-bold text-slate-900">{title}</h1>
                    {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
                </div>
                {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
            </div>
        </header>
    );
}

export function Btn({ children, onClick, kind = 'primary', disabled, busy, type = 'button', className = '', title }) {
    const look = {
        primary: 'bg-indigo-600 text-white hover:bg-indigo-700 border-indigo-600',
        green: 'bg-emerald-600 text-white hover:bg-emerald-700 border-emerald-600',
        light: 'bg-white text-slate-700 hover:bg-slate-50 border-slate-200',
        danger: 'bg-white text-rose-600 hover:bg-rose-50 border-rose-200',
    }[kind];
    return (
        <button
            type={type}
            title={title}
            onClick={onClick}
            disabled={disabled || busy}
            className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${look} ${className}`}
        >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {children}
        </button>
    );
}

export function ProgressBar({ value, className = '' }) {
    const v = Math.max(0, Math.min(100, value || 0));
    return (
        <div className={`h-2 w-full overflow-hidden rounded-full bg-slate-200 ${className}`}>
            <div className={`h-full rounded-full transition-all ${v >= 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`} style={{ width: `${v}%` }} />
        </div>
    );
}

export function Loading({ text = 'Loading…' }) {
    return (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin" /> {text}
        </div>
    );
}

export function ErrorBox({ text, onRetry }) {
    return (
        <div className="mx-auto my-10 max-w-lg rounded-2xl border border-rose-200 bg-rose-50 p-5 text-center">
            <p className="text-sm font-semibold text-rose-700">{text}</p>
            {onRetry && <Btn kind="light" className="mt-3" onClick={onRetry}>Try again</Btn>}
        </div>
    );
}

export const fmtDate = (d) => {
    if (!d) return '';
    const x = new Date(d);
    return Number.isNaN(x.getTime()) ? String(d) : x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
