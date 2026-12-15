// Print layout settings of a paper: what the print screen's left panel controls. Pure (tested).
// Saved with the paper (metadata.print) and also remembered on this computer as the starting point for the next paper.

export const FONTS = [
    { key: 'times', label: 'Times New Roman', css: '"Times New Roman", Times, Georgia, serif' },
    { key: 'georgia', label: 'Georgia', css: 'Georgia, "Times New Roman", serif' },
    { key: 'cambria', label: 'Cambria', css: 'Cambria, Georgia, "Times New Roman", serif' },
    { key: 'arial', label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
    { key: 'calibri', label: 'Calibri', css: 'Calibri, Candara, Segoe UI, Arial, sans-serif' },
];
export const LINE_HEIGHTS = { compact: 1.25, normal: 1.38, relaxed: 1.55 };
// space above / below every question, in mm
export const GAPS = { none: [0.4, 0.6], small: [0.9, 1.2], normal: [1.3, 1.7], large: [2.6, 3.4] };
// picture height in mm: [two-column page, one-column page]
export const FIGURE_SIZES = { small: [26, 32], medium: [34, 42], large: [44, 56] };
export const LABEL_STYLES = { number: ['1', '2', '3', '4', '5', '6'], letter: ['A', 'B', 'C', 'D', 'E', 'F'], small: ['a', 'b', 'c', 'd', 'e', 'f'] };
export const VIEWS = ['paper', 'answers', 'key', 'solutions'];
export const PAPER_SETS = ['P', 'Q', 'R', 'S'];

/** Starting settings for a paper of this kind (JEE options are lettered, the others numbered, as on their OMR sheets). */
export function defaultPrintSettings(kind) {
    return {
        view: 'paper',
        paperSet: 'P', // P is the master order; Q / R / S are the shuffled sets OMR grades by the series bubbled on the sheet
        columns: 2,
        optionsPerLine: 'auto',
        labels: kind === 'JEE' ? 'letter' : 'number',
        figure: 'auto',
        figureSize: 'medium',
        autoFit: true,
        splitQuestions: true, // a long question may continue in the next column (no big gaps)
        columnRule: false, // thin line between the two columns
        font: 'times',
        fontSize: 11.5,
        lineHeight: 'normal',
        gap: 'normal',
        showMarks: false,
        showInstructions: true,
        subjectNewPage: false,
        startNo: 1,
        watermark: true, // faint college emblem behind the text, as on the older papers
        watermarkOpacity: 7,
        watermarkSize: 100,
    };
}

const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);
const num = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Any stored value made safe: unknown keys dropped, every value inside its allowed range. */
export function normalizePrintSettings(raw, kind) {
    const d = defaultPrintSettings(kind);
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
        view: pick(s.view, VIEWS, d.view),
        paperSet: pick(String(s.paperSet || '').toUpperCase(), PAPER_SETS, d.paperSet),
        columns: Number(s.columns) === 1 ? 1 : 2,
        optionsPerLine: pick(String(s.optionsPerLine), ['auto', '4', '2', '1'], d.optionsPerLine),
        labels: pick(s.labels, Object.keys(LABEL_STYLES), d.labels),
        figure: pick(s.figure, ['auto', 'beside', 'below'], d.figure),
        figureSize: pick(s.figureSize, Object.keys(FIGURE_SIZES), d.figureSize),
        autoFit: s.autoFit === undefined ? d.autoFit : Boolean(s.autoFit),
        splitQuestions: s.splitQuestions === undefined ? d.splitQuestions : Boolean(s.splitQuestions),
        columnRule: Boolean(s.columnRule),
        font: pick(s.font, FONTS.map(f => f.key), d.font),
        fontSize: Math.round(num(s.fontSize, 9, 16, d.fontSize) * 2) / 2,
        lineHeight: pick(s.lineHeight, Object.keys(LINE_HEIGHTS), d.lineHeight),
        gap: pick(s.gap, Object.keys(GAPS), d.gap),
        showMarks: Boolean(s.showMarks),
        showInstructions: s.showInstructions === undefined ? d.showInstructions : Boolean(s.showInstructions),
        subjectNewPage: Boolean(s.subjectNewPage),
        startNo: Math.round(num(s.startNo, 1, 999, d.startNo)),
        watermark: s.watermark === undefined ? d.watermark : Boolean(s.watermark),
        watermarkOpacity: Math.round(num(s.watermarkOpacity, 2, 30, d.watermarkOpacity)),
        watermarkSize: Math.round(num(s.watermarkSize, 40, 160, d.watermarkSize)),
    };
}

/** Label of option i, e.g. "(1)", "(A)", "(a)". */
export function optionMark(labels, i) {
    const list = LABEL_STYLES[labels] || LABEL_STYLES.number;
    return `(${list[i] || String(i + 1)})`;
}

/** Whether pictures go beside the question text: "auto" puts them beside on a one-column page, below on two columns. */
export function figureBeside(settings) {
    if (settings.figure === 'beside') return true;
    if (settings.figure === 'below') return false;
    return settings.columns === 1;
}

/** Picture height in mm for these settings. */
export function figureHeightMm(settings) {
    const [two, one] = FIGURE_SIZES[settings.figureSize] || FIGURE_SIZES.medium;
    return settings.columns === 1 ? one : two;
}

// Settings that belong to the paper's content rather than its look: not carried over to the next paper.
const PER_PAPER = ['view', 'paperSet', 'startNo'];

/** Settings for a new paper: the look last used on this computer, with this paper's own defaults for the rest. */
export function startingSettings(kind, saved, lastUsed) {
    // the print screen always opens on the master question paper (answer key / solutions / other sets are one click away)
    if (saved) return { ...normalizePrintSettings(saved, kind), view: 'paper', paperSet: 'P' };
    if (!lastUsed) return defaultPrintSettings(kind);
    const look = { ...lastUsed };
    PER_PAPER.forEach(k => delete look[k]);
    // option labels follow the exam (JEE lettered, others numbered) unless chosen on this paper
    delete look.labels;
    return normalizePrintSettings({ ...defaultPrintSettings(kind), ...look }, kind);
}

/**
 * The option labels for one question: the paper's labels, unless the question already uses them for its own statements or
 * match rows ("(A) A and B only" or "(1) A-(2), B-(1)" would be confusing). Then the first style it does not use.
 * m: the question's preview model (statements, columns).
 */
export function questionOptionLabels(m, paperLabels) {
    if (!m) return paperLabels;
    const style = (label) => {
        const l = String(label || '').replace(/[()\s.:]/g, '');
        if (/^[A-H]$/.test(l)) return 'letter';
        if (/^[a-h]$/.test(l)) return 'small';
        if (/^\d+$/.test(l)) return 'number';
        return null;
    };
    const used = new Set([
        ...(m.statements || []).map(s => style(s.label)),
        ...(m.columns ? [...(m.columns.left || []), ...(m.columns.right || [])].map(c => style(c.label)) : []),
    ].filter(Boolean));
    if (!used.has(paperLabels)) return paperLabels;
    return ['number', 'letter', 'small'].find(x => !used.has(x)) || paperLabels;
}
