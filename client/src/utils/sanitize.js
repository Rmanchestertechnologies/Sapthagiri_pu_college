/**
 * client/src/utils/sanitize.js
 * Client-side HTML sanitization using DOMPurify.
 * Apply to ALL dangerouslySetInnerHTML content to prevent XSS.
 */
import DOMPurify from 'dompurify';

// Allowed tags for mathematical/scientific question rendering
const CONFIG = {
    ALLOWED_TAGS: [
        'b', 'i', 'u', 'em', 'strong', 'sup', 'sub', 'br', 'span', 'p',
        'ul', 'ol', 'li', 'table', 'tr', 'td', 'th', 'thead', 'tbody',
        'math', 'mrow', 'mi', 'mn', 'mo', 'mfrac', 'msup', 'msub', 'mspace',
        'mtext', 'mover', 'munder', 'munderover', 'msqrt', 'mroot', 'mfenced',
        'annotation', 'semantics', 'img'
    ],
    ALLOWED_ATTR: ['class', 'style', 'colspan', 'rowspan', 'mathvariant', 'display', 'src', 'alt'],
    FORBID_TAGS: ['script', 'object', 'embed', 'link', 'iframe', 'form', 'input'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur'],
    FORCE_BODY: false,
    // Images may only come from the college's own image store, the upload folder or inline data. A remote address from the
    // question bank could otherwise be used as a tracking pixel.
    ALLOWED_URI_REGEXP: /^(?:https:\/\/res\.cloudinary\.com\/|\/uploads\/|data:image\/(?:png|jpeg|gif|webp);base64,)/i,
};

/**
 * Sanitize HTML for safe rendering in dangerouslySetInnerHTML.
 * @param {string} dirty - Raw HTML string from database
 * @returns {string} - Sanitized HTML safe for rendering
 */
export function sanitize(dirty) {
    if (!dirty || typeof dirty !== 'string') return '';
    return DOMPurify.sanitize(dirty, CONFIG);
}

/**
 * Returns an object ready for dangerouslySetInnerHTML.
 * Usage: <div {...safeHtml(content)} />
 */
export function safeHtml(dirty) {
    return { __html: sanitize(dirty) };
}

/**
 * Returns the option label for a given index based on exam type or explicit optionFormat.
 * @param {number} idx - 0-based option index
 * @param {string[]} classes - array of exam classes on the question (e.g. ['JEE'] or ['NEET'])
 * @param {string} optionFormat - 'alpha' | 'numeric' | null
 * @returns {string} - label string like 'A' or '1'
 */
export function optionLabel(idx, classes = [], optionFormat = 'numeric') {
    if (optionFormat === 'numeric' || optionFormat === '1234') {
        return String(idx + 1);
    }
    if (optionFormat === 'alpha' || optionFormat === 'ABCD') {
        return String.fromCharCode(65 + idx);
    }
    return String(idx + 1);
}

/**
 * Strips leading option prefixes (e.g., '(A) ', '1. ', 'A: ', '[1] ') from option strings,
 * and fixes trailing OCR / LaTeX artifact braces like "40.8 eV.}", "54.4 eV}", "0.49\, A}".
 * Used by every renderer (the question block re-exports this one function).
 */
export function cleanOptionText(text) {
    if (!text) return '';
    let str = String(text)
        .replace(/&#x27;/g, "'")
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .trim();

    // Check if this option is a matching combination mapping like:
    // "a-(iv)", "A-1", "A-P", "A-(P)", "A \to P", "A -> 2", "(a)-(ii), (b)-(iv)", "(p)–(ii)", "p → (iv)"
    const isMatchingCombo = /^(?:\(?[A-Da-d1-4p-tP-T]\)?\s*(?:[-–—:→]|\\to|\\rightarrow|->)\s*\(?[A-Za-z0-9ivxIVX]+\)?)/i.test(str);
    // Check if option is a statement combination reference e.g. "(a) and (b) only", "(1) and (2)", "(a), (b) and (c)", "(a) only", "A, B"
    const isStatementCombo = /^(?:\(?[A-Da-d1-4]\)?\s*(?:and|&|,|or|\/|\+)|(?:\([A-Da-d1-4]\)|\[[A-Da-d1-4]\]|[A-Da-d1-4][\)\.:])\s*(?:only|both|all)\b)/i.test(str);

    if (isMatchingCombo) {
        // If option starts with outer option index like "(1) A-iv, B-ii" or "(1) (p)-(ii)", strip only the outer index
        str = str.replace(/^\s*(?:\([1-4A-Da-d]\)|\[[1-4A-Da-d]\]|[1-4A-Da-d][\.\:\)])\s+(?=\(?[A-Da-d1-4p-tP-T]\)?\s*[-–—:->→\\])/i, '');
    } else if (!isStatementCombo && !/^\s*\(?[A-Da-dR]\)?\s+(?:is|are|was|were|alone|only|and|or|both|correct|incorrect|true|false)\b/i.test(str)) {
        // ("(A) is true but (R) is false" is a sentence about Assertion A, not an option labelled A: its "(A)" stays.)
        // A leading label is "(A)", "[2]", "A.", "1)" ... A bare "1." / "4-" is only a label when whitespace follows it:
        // "1.5 m", "2.5 eV" and "4-methylpentane" are values and must keep their first digit.
        str = str.replace(/^\s*(?:\([A-Da-d1-4]\)|\[[A-Da-d1-4]\]|[A-Da-d1-4][\.\:\-\)](?=\s))\s*(?=\S)/i, '');
    }

    // Clean stray closing braces from OCR / LaTeX like "40.8 eV.}", "54.4 eV}", "0.49\, A}"
    const openBraces = (str.match(/\{/g) || []).length;
    const closeBraces = (str.match(/\}/g) || []).length;
    if (closeBraces > openBraces) {
        str = str.replace(/([0-9a-zA-Z\s\.,\\_]+)\}\s*$/, '$1');
        if ((str.match(/\}/g) || []).length > openBraces) {
            str = str.replace(/\}\s*$/, '');
        }
    }
    // "0.49\, A" is a value in amperes: set the unit as text. Only a standalone A - "\,A_{2+4}" or "\,A^2" is a symbol in a formula
    // and must stay as written (a stray closing brace after the unit was already removed above).
    str = str.replace(/\\,\s*A(?![A-Za-z0-9_^({\\])/g, ' \\text{ A}');
    return str.trim();
}

/**
 * Safely recovers options if q.options is empty or contains empty strings.
 */
// Options typed inside the question text: "(1) .. (2) .. (3) .. (4) .." or "(a) .. (b) .. (c) .. (d) ..".
const INLINE_OPTS_NUM = /(?:^|\n|\s)\(?[1]\)[\.\:\-\s]+([\s\S]*?)(?:^|\n|\s)\(?[2]\)[\.\:\-\s]+([\s\S]*?)(?:^|\n|\s)\(?[3]\)[\.\:\-\s]+([\s\S]*?)(?:^|\n|\s)\(?[4]\)[\.\:\-\s]+([\s\S]*?)(?=(?:\n\s*(?:Answer|Solution|Key|Explanation)|\n\s*\d+\.|$))/i;
const INLINE_OPTS_ALPHA = /(?:^|\n|\s)\(?[A]\)[\.\:\-\s]+([\s\S]*?)(?:^|\n|\s)\(?[B]\)[\.\:\-\s]+([\s\S]*?)(?:^|\n|\s)\(?[C]\)[\.\:\-\s]+([\s\S]*?)(?:^|\n|\s)\(?[D]\)[\.\:\-\s]+([\s\S]*?)(?=(?:\n\s*(?:Answer|Solution|Key|Explanation)|\n\s*\d+\.|$))/i;

const optionTextOf = (o) => (typeof o === 'object' && o ? (o.text || o.optionText || o.option || o.value || '') : String(o || ''));

/**
 * When extractOptionsIfMissing took a question's options out of its text, the text still holds them: cut them off so the
 * question does not print its options twice (once in the text, once as the option list). The text is returned unchanged
 * when the options come from the options array / option columns, and for match questions (their (A)..(D) are Column I).
 */
export function stripInlineOptions(text, q) {
    if (!text || !q) return text;
    // numerical answers have no options: "(a) CoCl3.4NH3, (b) ... and (d) ... Number of complexes" is the question itself
    if (/NUMERICAL|INTEGER/i.test(String(q.type || q.q_type || ''))) return text;
    const opts = Array.isArray(q.options) ? q.options : [];
    if (opts.filter(o => optionTextOf(o).trim()).length >= 2) return text;
    if ([q.opt_a, q.opt_b, q.opt_c, q.opt_d, q.option_a, q.option_b, q.option_c, q.option_d].filter(o => o && String(o).trim()).length >= 2) return text;
    const all = `${q.questionText || q.question || ''}\n${q.raw_question || ''}\n${q.solution_text || q.solution || ''}`;
    if (q.type === 'MATCH_FOLLOWING' || q.questionType === 'MATCH_FOLLOWING' || /(?:Column|List)\s*[-:]?\s*(?:I|1|A)\b/i.test(all)) return text;
    const str = String(text);
    // the same order extractOptionsIfMissing tries: numbered first, then lettered
    for (const re of [INLINE_OPTS_NUM, INLINE_OPTS_ALPHA]) {
        if (!re.test(all)) continue;
        const m = str.match(re);
        const kept = m ? str.slice(0, m.index).trimEnd() : str;
        // never cut a question down to nothing: shown twice is better than not shown
        return kept.trim() ? kept : str;
    }
    return str;
}

export function extractOptionsIfMissing(q) {
    if (!q) return [];
    let opts = Array.isArray(q.options) ? q.options : [];
    const validOpts = opts.filter(o => {
        const t = typeof o === 'object' ? (o.text || o.optionText || o.option || o.value || '') : String(o || '');
        return t.trim().length > 0;
    });
    if (validOpts.length >= 2) {
        return opts;
    }

    // Direct database columns fallback (opt_a, opt_b, opt_c, opt_d / option_a, option_b...)
    const directOpts = [
        q.opt_a, q.opt_b, q.opt_c, q.opt_d,
        q.option_a, q.option_b, q.option_c, q.option_d
    ].filter(o => o && String(o).trim().length > 0);
    if (directOpts.length >= 2) {
        return directOpts;
    }

    const textToSearch = `${q.questionText || q.question || ''}\n${q.raw_question || ''}\n${q.solution_text || q.solution || ''}`;

    // IMPORTANT: For MATCH_FOLLOWING questions, (A), (B), (C), (D) in the question text
    // are items of Column I, NEVER multiple-choice options!
    const isMatch = q.type === 'MATCH_FOLLOWING' || 
                    q.questionType === 'MATCH_FOLLOWING' ||
                    /(?:Column|List)\s*[-:]?\s*(?:I|1|A)\b/i.test(textToSearch);

    if (isMatch) {
        // Look specifically for combination codes after Codes/Options/Choose
        const codesSection = textToSearch.match(/(?:Codes?|Options?|Choose the correct[^:]*:)[\s\n]*([\s\S]*)$/i);
        const searchIn = codesSection ? codesSection[1] : textToSearch;
        const comboMatch = searchIn.match(/(?:^|\n|\s)\(?[1A]\)[\.\:\-\s]+([\s\S]*?)(?:^|\n|\s)\(?[2B]\)[\.\:\-\s]+([\s\S]*?)(?:^|\n|\s)\(?[3C]\)[\.\:\-\s]+([\s\S]*?)(?:^|\n|\s)\(?[4D]\)[\.\:\-\s]+([\s\S]*?)(?=(?:\n\s*(?:Answer|Solution|Key|Explanation)|\n\s*\d+\.|$))/i);
        if (comboMatch) {
            const c1 = comboMatch[1].trim();
            if (/[-–—:\\]|\b(?:i{1,4}|iv|v|vi|p|q|r|s)\b/i.test(c1)) {
                return [comboMatch[1].trim(), comboMatch[2].trim(), comboMatch[3].trim(), comboMatch[4].trim()];
            }
        }
        return validOpts; // Do not falsely parse Column I items as options!
    }

    const optMatchNum = textToSearch.match(INLINE_OPTS_NUM);
    if (optMatchNum) {
        return [optMatchNum[1].trim(), optMatchNum[2].trim(), optMatchNum[3].trim(), optMatchNum[4].trim()];
    }

    const optMatchAlpha = textToSearch.match(INLINE_OPTS_ALPHA);
    if (optMatchAlpha) {
        return [optMatchAlpha[1].trim(), optMatchAlpha[2].trim(), optMatchAlpha[3].trim(), optMatchAlpha[4].trim()];
    }

    return validOpts;
}

/**
 * Detects or generates the exact option labels used by a question (e.g. ['A', 'B', 'C', 'D'] vs ['1', '2', '3', '4'])
 * Honors explicit optionFormat ('alpha' vs 'numeric') when provided.
 */
export function getQuestionOptionLabels(q, optionFormat = null) {
    if (!q) {
        const fmt = String(optionFormat || '').toLowerCase();
        if (fmt.includes('1') || fmt === 'numeric') return ['1', '2', '3', '4'];
        if (fmt.includes('(a) (b) (c) (d)') || fmt === 'lower') return ['a', 'b', 'c', 'd'];
        return ['A', 'B', 'C', 'D'];
    }
    const options = Array.isArray(q.options) ? q.options : [];
    const count = options.length || 4;

    const optFmtStr = String(optionFormat || '').toLowerCase();
    if (optFmtStr.includes('1') || optFmtStr === 'numeric' || optFmtStr === '1234') {
        return Array.from({ length: count }, (_, i) => String(i + 1));
    }
    if (optFmtStr.includes('(a) (b) (c) (d)') || optFmtStr === 'lower' || optFmtStr === 'abcd_lower') {
        return Array.from({ length: count }, (_, i) => String.fromCharCode(97 + i));
    }
    if (optFmtStr.includes('a') || optFmtStr === 'alpha' || optFmtStr === 'abcd') {
        return Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i));
    }

    // 1. If options array contains objects with explicit label property (e.g. { label: '1', text: '...' })
    const explicitLabels = options
        .map(opt => (typeof opt === 'object' && opt && opt.label ? String(opt.label).trim() : null))
        .filter(Boolean);
    if (explicitLabels.length === count && count > 0) {
        return explicitLabels;
    }

    // 2. Explicit question-level format flag
    const fmt = String(q.optionFormat || q.optionLabelFormat || q.optionType || '').toUpperCase();
    if (fmt.includes('1234') || fmt === 'NUMERIC' || fmt === '1') {
        return Array.from({ length: count }, (_, i) => String(i + 1));
    }
    if (fmt.includes('ABCD') || fmt === 'ALPHA' || fmt === 'A') {
        return Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i));
    }

    // 3. Exam type convention (KCET/NEET/CET -> 1, 2, 3, 4; JEE -> A, B, C, D)
    const allClasses = [
        ...(Array.isArray(q.classes) ? q.classes : [q.classes]),
        q.examType,
        q.exam_type
    ].filter(Boolean).map(c => String(c).toUpperCase());

    const isExplicitJEE = allClasses.some(c => c === 'JEE');
    const isExplicitNumericExam = allClasses.some(c => c === 'KCET' || c === 'CET' || c === 'NEET' || c === 'STATE_BOARD');

    if (isExplicitJEE) {
        return Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i));
    }
    if (isExplicitNumericExam) {
        return Array.from({ length: count }, (_, i) => String(i + 1));
    }

    // 4. Detect from answer format: if answer is numeric like '1', '2', '12', '1, 2'
    const rawAns = String(q.answer ?? q.correct_option ?? q.correctAnswer ?? '').trim();
    if (/^[1-4]$/.test(rawAns) || /^[1-4]{2,4}$/.test(rawAns) || /^[1-4]([\s,;&/]+[1-4])+$/.test(rawAns) || /both.*[1-4]/i.test(rawAns)) {
        return Array.from({ length: count }, (_, i) => String(i + 1));
    }
    if (/^[A-Da-d]$/.test(rawAns) || /^[A-Da-d]{2,4}$/.test(rawAns) || /^[A-Da-d]([\s,;&/]+[A-Da-d])+$/.test(rawAns) || /both.*[A-D]/i.test(rawAns)) {
        return Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i));
    }

    // 5. Default fallback to numeric
    return Array.from({ length: count }, (_, i) => String(i + 1));
}

/**
 * Parses raw answer input into 0-based option index array.
 * Supports:
 * - Single: 1, 2, 3, 4, A, B, C, D
 * - Multi comma/space/slash: "1, 2", "1,2", "A, B", "A,B", "1/2", "A/B", "1 & 2", "A & B", "1 or 2", "A or B"
 * - Concatenated: "12", "23", "34", "123", "AB", "BC", "CD", "AC", "BD", "ABC", "ABCD"
 * - Phrases: "Both A and B", "Both 1 and 2", "Both (A) and (B)", "Both (1) and (2)", "A and B", "1 and 2"
 * - Arrays: ['A', 'B'], [1, 2]
 */
export function parseAnswerIndices(rawAns, options = []) {
    if (rawAns === null || rawAns === undefined) return [];

    if (Array.isArray(rawAns)) {
        const set = new Set();
        rawAns.forEach(item => {
            parseAnswerIndices(item, options).forEach(idx => set.add(idx));
        });
        return Array.from(set).sort((a, b) => a - b);
    }

    if (typeof rawAns === 'number') {
        if (rawAns >= 1 && rawAns <= 4) return [rawAns - 1];
        rawAns = String(rawAns);
    }

    const str = String(rawAns).trim();
    if (!str) return [];

    const indicesSet = new Set();

    // 1. Phrases like "Both A and B", "Both 1 and 2", "Both (A) and (B)", "Both (1) and (2)"
    const bothMatch = str.match(/both\s*(?:\()?\s*([A-D1-4])\s*(?:\))?\s*(?:and|&|\/|,)\s*(?:\()?\s*([A-D1-4])\s*(?:\))?/i);
    if (bothMatch) {
        const toIdx = (char) => {
            const c = char.toUpperCase();
            if (/[1-4]/.test(c)) return parseInt(c, 10) - 1;
            return c.charCodeAt(0) - 65;
        };
        indicesSet.add(toIdx(bothMatch[1]));
        indicesSet.add(toIdx(bothMatch[2]));
        return Array.from(indicesSet).sort((a, b) => a - b);
    }

    // 2. Concatenated digits: "12", "23", "34", "13", "123", "1234", "14"
    if (/^[1-4]{2,4}$/.test(str)) {
        str.split('').forEach(d => indicesSet.add(parseInt(d, 10) - 1));
        return Array.from(indicesSet).sort((a, b) => a - b);
    }

    // 3. Concatenated letters: "AB", "BC", "CD", "AC", "BD", "ABC", "ABCD"
    if (/^[A-Da-d]{2,4}$/.test(str)) {
        str.toUpperCase().split('').forEach(ch => indicesSet.add(ch.charCodeAt(0) - 65));
        return Array.from(indicesSet).sort((a, b) => a - b);
    }

    // 4. Delimited items: "1, 2", "A, B", "1 & 2", "A and B", "1 / 2", "A or B", "1 or 2", "1;2"
    const splitTokens = str
        .split(/[,;&/|\s]+|\band\b|\bor\b/i)
        .map(t => t.trim().replace(/[\(\)\[\]\.]/g, ''))
        .filter(Boolean);

    if (splitTokens.length > 1) {
        let allRecognized = true;
        const tempIndices = [];
        for (const token of splitTokens) {
            if (/^[1-4]$/.test(token)) {
                tempIndices.push(parseInt(token, 10) - 1);
            } else if (/^[A-Da-d]$/.test(token)) {
                tempIndices.push(token.toUpperCase().charCodeAt(0) - 65);
            } else {
                allRecognized = false;
                break;
            }
        }
        if (allRecognized && tempIndices.length > 0) {
            tempIndices.forEach(idx => indicesSet.add(idx));
            return Array.from(indicesSet).sort((a, b) => a - b);
        }
    }

    // 5. Single digit 1-4
    if (/^[1-4]$/.test(str)) {
        return [parseInt(str, 10) - 1];
    }

    // 6. Single letter A-D (or (A), A.)
    const singleLetter = str.match(/^[\(]?([A-Da-d])[\)\.]?$/);
    if (singleLetter) {
        return [singleLetter[1].toUpperCase().charCodeAt(0) - 65];
    }

    // 7. Match against option text
    const cleanStr = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/[\$\s\\{}]/g, '').toLowerCase();
    const targetStr = cleanStr(str);
    if (targetStr && options.length > 0) {
        const matchedIdx = options.findIndex((opt) => {
            const optText = typeof opt === 'object' && opt ? (opt.text || opt.optionText || '') : String(opt || '');
            const candidate = cleanStr(optText);
            if (!candidate) return false;
            if (candidate === targetStr) return true;
            if (targetStr.length > 4 && (candidate.includes(targetStr) || targetStr.includes(candidate))) return true;
            return false;
        });
        if (matchedIdx !== -1) return [matchedIdx];
    }

    return [];
}

/**
 * Returns the exact option label for a question's correct answer.
 * Seamlessly resolves single or multiple options:
 * - If question options are numeric (1, 2, 3, 4) and answer is 1 & 2 / AB / Both A and B -> returns "12" or "1, 2"
 * - If question options are alphabetic (A, B, C, D) and answer is 1 & 2 / AB / Both A and B -> returns "AB" or "A, B"
 */
export function getResolvedAnswerLabel(q, optionFormat = null) {
    if (!q) return 'N/A';
    const rawAns = q.correct_option ?? q.answer ?? q.correctAnswer ?? q.num_answer ?? '';
    const options = Array.isArray(q.options) ? q.options : [];
    const labels = getQuestionOptionLabels(q, optionFormat);

    const indices = parseAnswerIndices(rawAns, options);
    if (indices.length > 0) {
        const mapped = indices
            .filter(idx => idx >= 0 && idx < labels.length)
            .map(idx => labels[idx]);
        if (mapped.length > 0) {
            if (mapped.length === 1) return mapped[0];

            // If raw input was strictly compact like "12" or "AB", return compact "12" or "AB"
            const cleanRaw = String(rawAns).trim();
            if (/^[1-4]{2,4}$/.test(cleanRaw) || /^[A-Da-d]{2,4}$/.test(cleanRaw)) {
                return mapped.join('');
            }
            return mapped.join(', ');
        }
    }

    const cleanRaw = String(rawAns).trim();
    return cleanRaw || 'N/A';
}

/**
 * Returns compact code for answer (e.g. "12" or "AB")
 */
export function getResolvedAnswerCode(q) {
    if (!q) return 'N/A';
    const rawAns = q.correct_option ?? q.answer ?? q.correctAnswer ?? '';
    const options = Array.isArray(q.options) ? q.options : [];
    const labels = getQuestionOptionLabels(q);
    const indices = parseAnswerIndices(rawAns, options);
    if (indices.length > 0) {
        return indices
            .filter(idx => idx >= 0 && idx < labels.length)
            .map(idx => labels[idx])
            .join('');
    }
    return String(rawAns).trim() || 'N/A';
}

/**
 * Checks whether a given option index (0-based) is among the correct answers.
 * Supports questions with multiple correct options (e.g. 1 & 2, A & B).
 */
export function isOptionCorrect(q, optIndex) {
    if (!q || optIndex === undefined) return false;
    const rawAns = q.correct_option ?? q.answer ?? q.correctAnswer ?? '';
    const options = Array.isArray(q.options) ? q.options : [];
    const indices = parseAnswerIndices(rawAns, options);
    return indices.includes(optIndex);
}

/**
 * Strips QPV, QBP, and internal metadata difficulty tags before display.
 * Removes patterns like [QPV_DIFFICULTY:Easy], [QBP_DIFFICULTY:Medium], [DIFFICULTY:Hard], etc.
 * @param {string} text
 * @returns {string}
 */
export function stripQBPTags(text) {
    if (!text || typeof text !== 'string') return '';
    return text
        .replace(/\[(?:QPV_|QBP_)?DIFFICULTY:\s*[^\]]+\]/gi, '')
        .replace(/\[(?:QPV|QBP)_[A-Za-z0-9_]+:[^\]]*\]/gi, '')
        .trim();
}

