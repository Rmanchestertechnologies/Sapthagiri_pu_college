/**
 * Decides, on the server, whether a question's printed parts can be typeset: every maths snippet must parse in KaTeX and no
 * "$" may be left unpaired. A question that fails is kept out of papers (see keyProblem 'PRINT_BROKEN' in supabaseQuestions).
 *
 * The server is deployed without the client folder, so this is a compact port of the client's own steps
 * (client/src/utils/mathNormalize.js `normalizeEquation`, mathPipeline.js). `npm run check:bank` compares the two verdicts
 * on the whole bank and reports any disagreement, so the copies cannot drift unnoticed.
 */
const katex = require('katex');

/** Port of the client's braceIonCharges: braces round an ion's charge (Fe^2+), never round "x^2+1". */
function braceIonCharges(eq) {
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
function freeSumSigns(eq) {
    const next = String.raw`(?=[A-Za-z0-9(]|\\(?!to\b|rightarrow|longrightarrow|rightleftharpoons|text|quad|qquad|mathrm|xrightarrow|right|end|[,;:! \\]))`;
    const variable = String.raw`(?<![A-Z])[a-z](?:_(?:\w|\{\w+\}))?|[A-Z]x|(?<![A-Za-z])(?:R|I_\w)|(?<![\w.}\])^])[0-9]+|\\right[\])]|\\(?:sigma|alpha|beta|theta|omega|lambda|mu|phi|pi|rho)(?:_(?:\w|\{\w+\}))?|\([^()A-Z]*\)|\[[^[\]A-Z]*\]`;
    return eq.replace(new RegExp(`(${variable})\\^\\{([0-9]+)([+-])\\}${next}`, 'g'), '$1^{$2}$3');
}

/** Port of the client's normalizeEquation (keep in step with client/src/utils/mathNormalize.js). */
function normalizeEquation(rawMath) {
    if (!rawMath) return '';
    let eq = String(rawMath).trim();
    eq = eq.replace(/^[$'"`,;:]+/, '').replace(/[$'"`,;:]+$/, '').trim();
    eq = freeSumSigns(braceIonCharges(eq));
    eq = eq.replace(/\\tag\*?\s*\{([^{}]*)\}/g, '\\quad(\\text{$1})');
    eq = eq.replace(/\\text\{([^{}]*)\}/g, (whole, inner) => {
        if (!/\\[a-zA-Z]+/.test(inner)) return whole;
        return inner.split(/(\\[a-zA-Z]+)/).map(part => (/^\\[a-zA-Z]+$/.test(part) ? `${part} ` : (part ? `\\text{${part}}` : ''))).join('');
    });
    eq = eq.replace(/√/g, '\\surd ').replace(/×/g, '\\times ').replace(/°/g, '^{\\circ}');
    const openB = (eq.match(/\{/g) || []).length;
    const closeB = (eq.match(/\}/g) || []).length;
    if (closeB > openB) {
        eq = eq.replace(/([0-9a-zA-Z\s.,\\_]+)\}\s*$/, '$1');
        if ((eq.match(/\}/g) || []).length > openB) eq = eq.replace(/\}\s*$/, '');
    }
    return eq;
}

const parses = new Map(); // snippet -> boolean (maths repeats a lot across questions)
function snippetParses(math, display) {
    const key = (display ? 'D' : 'I') + math;
    if (parses.has(key)) return parses.get(key);
    let ok = true;
    try { katex.renderToString(normalizeEquation(math), { displayMode: display, throwOnError: true, strict: 'ignore', output: 'html' }); } catch { ok = false; }
    if (parses.size > 50000) parses.clear();
    parses.set(key, ok);
    return ok;
}

/** true when this text cannot be typeset cleanly */
function textIsBroken(raw) {
    if (raw == null) return false;
    let text = String(raw);
    if (!text.includes('$') && !text.includes('\\(') && !text.includes('\\[') && !text.includes('\\begin{')) return false;
    // the paper's ensureMathDelimiters: \[ \( first, then a \begin..\end block typed without $ is wrapped (display for align/gather)
    text = text.replace(/\\\[([\s\S]*?)\\\]/g, '$$$$$1$$$$').replace(/\\\(([\s\S]*?)\\\)/g, '$$$1$$');
    text = text.split(/(\$\$[\s\S]*?\$\$|\$[^$]*?\\begin\{[A-Za-z*]+\}[\s\S]*?\\end\{[A-Za-z*]+\}[^$]*?\$|\$[^$\n]+?\$)/g).map((part, i) => (
        i % 2 === 1 ? part : part.replace(/\\begin\{(matrix|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|smallmatrix|aligned|align\*?|gather\*?|split|array|cases)\}([\s\S]*?)\\end\{\1\}/g, (_w, env, body) => {
            const wrap = /^(?:align|gather|split)/.test(env) ? '$$' : '$';
            return `${wrap}\\begin{${env}}${body}\\end{${env}}${wrap}`;
        })
    )).join('');
    let broken = false;
    // display maths first, as the paper does; each rendered block separates the text into stretches
    const BLOCK = '\u0000';
    text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_m, math) => { if (!snippetParses(math, true)) broken = true; return BLOCK; });
    if (broken) return true;
    // the paper looks at each stretch between rendered blocks on its own: an unpaired $ is closed at the end of the stretch when
    // what follows looks like maths; then the $...$ pairs are typeset (same pattern as the paper) and any $ still left shows
    for (let chunk of text.split(BLOCK)) {
        if (((chunk.match(/\$/g) || []).length % 2) === 1) {
            const tail = chunk.slice(chunk.lastIndexOf('$') + 1);
            if (/[\\^_=]/.test(tail)) chunk = `${chunk.replace(/\s*$/, '')}$`;
        }
        const rest = chunk.replace(/\$([\s\S]+?)\$/g, (_m, math) => { if (!snippetParses(math, false)) broken = true; return ' '; });
        if (broken || rest.includes('$')) return true;
        // last safety net: with every equation taken out, an environment or integral / limit / sum command left in the plain
        // text prints as code
        if (/\\(?:begin|end)\{|\\(?:int|iint|oint|sum|prod|lim|frac|dfrac|sqrt|sin|cos|tan|log)(?![A-Za-z])/.test(rest)) return true;
    }
    return false;
}

/** Text with no $ at all whose sentence carries an integral / sum / limit command: the paper cannot typeset it as a whole. */
function bareLatexInSentence(raw) {
    const text = String(raw || '');
    if (text.includes('$') || text.includes('\\(') || text.includes('\\[')) return false;
    return /\\(?:int|iint|oint|sum|prod|lim)(?![A-Za-z])/.test(text) && /[A-Za-z]{3,}\s+[A-Za-z]{2,}/.test(text.replace(/\\[a-zA-Z]+/g, ''));
}

/** A literal "\n" typed instead of a line break ("statements –\n(i) ..."): it prints as code. Not \neq, \nu, \nabla ... */
const LITERAL_NEWLINE = /\\n(?![A-Za-z])/;

/** true when any printed part of a mapped question cannot be typeset - the solution too, as it prints in the answer key */
function questionPrintIsBroken(q) {
    if (textIsBroken(q.questionText) || LITERAL_NEWLINE.test(String(q.questionText || '')) || bareLatexInSentence(q.questionText)) return true;
    if (textIsBroken(q.solutionText)) return true;
    if ((q.options || []).some(o => textIsBroken(typeof o === 'object' ? (o.text || o.option || '') : o))) return true;
    if (q.type === 'STATEMENT_BASED' && (q.statements || []).some(s => textIsBroken(typeof s === 'object' ? s.text : s))) return true;
    if (q.type === 'ASSERTION_REASON' && (textIsBroken(q.assertion) || textIsBroken(q.reason))) return true;
    if (q.type === 'MATCH_FOLLOWING' && ([...(q.columnA || []), ...(q.columnB || [])].some(textIsBroken))) return true;
    return false;
}

module.exports = { textIsBroken, questionPrintIsBroken, normalizeEquation };
