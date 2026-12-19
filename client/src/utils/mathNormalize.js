/**
 * An ion's charge typed without braces ("Fe^2+", "SO_4^2-") gets them: Fe^{2+}. Only a real charge: it stands on an element
 * symbol (or a "]") and nothing it could be added to follows. "x^3+ax", "A^2-4A" and "p^2+2pq" are sums: they were printed
 * with the sign inside the power (reported 2026-12-19; some 7,800 places in the bank, where charges are stored as ^{2+}).
 */
export function braceIonCharges(eq) {
    return eq.replace(/\^([0-9]+[+-])/g, (whole, charge, at) => {
        const before = eq.slice(0, at);
        const after = eq.slice(at + whole.length);
        const onIon = /(?:(?:^|[^\\a-z])[A-Z][a-z]?|\])(?:_\{?[0-9]+\}?)?$/.test(before);
        const ends = /^(?:$|[)\]},;:/]|\.(?![0-9])|\((?:aq|s|l|g)\)|\s*(?:$|[+=)\]}]|\|\||\\(?:to|rightarrow|longrightarrow|rightleftharpoons|rightleftarrows|xrightarrow)(?![a-zA-Z])|[a-z]{2,}))/.test(after);
        return onIon && ends ? `^{${charge}}` : whole;
    });
}

/**
 * The opposite slip, stored in about 240 places of the bank: the sign of a sum closed into the power, "x^{2+}6x" for "x^2+6x",
 * "[\ln x]^{2+}C". Taken out only where it cannot be a charge: on a variable (a small letter that is no part of an element, R, I_1, with or
 * without an index) or a bracket without capital letters, with the next term directly after it.
 */
export function freeSumSigns(eq) {
    const next = String.raw`(?=[A-Za-z0-9(]|\\(?!to\b|rightarrow|longrightarrow|rightleftharpoons|text|quad|qquad|mathrm|xrightarrow|right|end|[,;:! \\]))`;
    const variable = String.raw`(?<![A-Z])[a-z](?:_(?:\w|\{\w+\}))?|[A-Z]x|(?<![A-Za-z])(?:R|I_\w)|(?<![\w.}\])^])[0-9]+|\\right[\])]|\\(?:sigma|alpha|beta|theta|omega|lambda|mu|phi|pi|rho)(?:_(?:\w|\{\w+\}))?|\([^()A-Z]*\)|\[[^[\]A-Z]*\]`;
    return eq.replace(new RegExp(`(${variable})\\^\\{([0-9]+)([+-])\\}${next}`, 'g'), '$1^{$2}$3');
}

/**
 * STEP 4: Equation Normalization before passing to KaTeX
 * - put braces round an ion's charge (Li^2+ -> Li^{2+}), see braceIonCharges
 * - replace √ with \surd
 * - replace × with \times
 * - replace ° with ^{\circ}
 */
export function normalizeEquation(rawMath) {
    if (!rawMath) return '';
    let eq = String(rawMath).trim();

    // Strip leading / trailing quotes or stray punctuation that break math mode
    eq = eq.replace(/^[\$'"`,;:]+/, '').replace(/[\$'"`,;:]+$/, '').trim();

    eq = freeSumSigns(braceIonCharges(eq));

    // \tag only works in display maths; in inline maths show the equation number as plain "(1)" instead of failing
    eq = eq.replace(/\\tag\*?\s*\{([^{}]*)\}/g, '\\quad(\\text{$1})');

    // A command typed inside \text{...} (e.g. \text{ \mu T}) is not allowed by KaTeX: step out of the text for it
    eq = eq.replace(/\\text\{([^{}]*)\}/g, (whole, inner) => {
        if (!/\\[a-zA-Z]+/.test(inner)) return whole;
        return inner.split(/(\\[a-zA-Z]+)/).map(part => (/^\\[a-zA-Z]+$/.test(part) ? `${part} ` : (part ? `\\text{${part}}` : ''))).join('');
    });

    // Convert unicode symbols to LaTeX
    eq = eq.replace(/√/g, '\\surd ');
    eq = eq.replace(/×/g, '\\times ');
    eq = eq.replace(/°/g, '^{\\circ}');

    // Clean unmatched closing braces
    const openB = (eq.match(/\{/g) || []).length;
    const closeB = (eq.match(/\}/g) || []).length;
    if (closeB > openB) {
        eq = eq.replace(/([0-9a-zA-Z\s\.,\\_]+)\}\s*$/, '$1');
        if ((eq.match(/\}/g) || []).length > openB) {
            eq = eq.replace(/\}\s*$/, '');
        }
    }

    return eq;
}

/**
 * STEP 1: ensureMathDelimiters(text)
 * - Fix broken LaTeX boundaries
 * - Convert \( and \) to standard $, and \[ and \] to standard $$...$$
 * - Wrap naked \begin{...} \end{...} blocks in $$...$$
 */
export function ensureMathDelimiters(text) {
    if (!text || typeof text !== 'string') return '';
    let res = text;
    // \[...\] and \(...\) become $$...$$ / $...$ FIRST, so a matrix inside them counts as maths already (it used to be wrapped
    // in $ a second time: "\[ f(x)= \begin{vmatrix}..\end{vmatrix} \]" printed as "$beginvmatrix ...").
    res = res.replace(/\\\[([\s\S]*?)\\\]/g, '$$$$$1$$$$');
    res = res.replace(/\\\(([\s\S]*?)\\\)/g, '$$$1$$');
    // Wrap naked \begin{...}...\end{...} blocks in $$...$$ - but only blocks that are NOT already inside $...$ / $$...$$ maths
    // (a matrix written as "$$ f(x) = \begin{vmatrix} ... \end{vmatrix} $$" used to get wrapped a second time and broke).
    // Inline maths that holds a \begin..\end block may run over several lines ("$f(x)=\n\begin{cases}..\end{cases}$").
    res = res.split(/(\$\$[\s\S]*?\$\$|\$[^$]*?\\begin\{[A-Za-z*]+\}[\s\S]*?\\end\{[A-Za-z*]+\}[^$]*?\$|\$[^$\n]+?\$)/g).map((part, i) => (
        i % 2 === 1 ? part : part.replace(/\\begin\{(matrix|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|smallmatrix|aligned|align\*?|gather\*?|split|array|cases)\}([\s\S]*?)\\end\{\1\}/g, (_whole, env, body) => {
            // align / gather / split only work in display maths; the matrix kinds stay inline as before
            const wrap = /^(?:align|gather|split)/.test(env) ? '$$' : '$';
            return `${wrap}\\begin{${env}}${body}\\end{${env}}${wrap}`;
        })
    )).join('');
    return res;
}
