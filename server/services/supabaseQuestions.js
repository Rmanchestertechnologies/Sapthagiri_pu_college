const primaryPool = require('../config/postgres');
const { assembleByQuotas } = require('./questionSelector');
const {
    DB_CONFIGS,
    QBP_CONTROL_CONFIG,
    qbpControlSupabase,
    pools,
    CLASS_11_BOTANY_CHAPTERS,
    CLASS_11_ZOOLOGY_CHAPTERS,
    CLASS_12_BOTANY_CHAPTERS,
    CLASS_12_ZOOLOGY_CHAPTERS,
    BOTANY_CHAPTERS,
    ZOOLOGY_CHAPTERS,
    BIOLOGY_SYLLABUS,
    canonicalizeChapter,
    normalizeSubject,
    normalizeClass,
    getPoolForTarget,
    getPoolsForQuery,
    getAllPools
} = require('../config/subjectDatabases');
const { sanitizeHtml } = require('../utils/sanitize');
const { questionPrintIsBroken } = require('./printCheck');

const isTest = process.env.NODE_ENV === 'test';
const memoryTestQuestions = new Map();

// In-memory cache for subject metadata (5 min TTL)
const metadataCache = new Map();
const METADATA_TTL_MS = 30 * 60 * 1000; // chapter lists rarely change; the keep-awake job refreshes them every 25 minutes

// UUID to database key routing cache (e.g. 'uuid-123' -> 'math_11')
const MAX_UUID_CACHE_SIZE = 100000;
const uuidToDbKey = new Map();

function cacheQuestionDb(id, dbKey) {
    if (!id || !dbKey) return;
    if (uuidToDbKey.size >= MAX_UUID_CACHE_SIZE) {
        // Drop first 10,000 oldest keys
        const iter = uuidToDbKey.keys();
        for (let i = 0; i < 10000; i++) {
            const k = iter.next().value;
            if (k) uuidToDbKey.delete(k);
            else break;
        }
    }
    uuidToDbKey.set(String(id), dbKey);
}

/**
 * Universal tag cleaner to strip all internal difficulty and QPV/QBP metadata tags.
 */
function cleanDifficultyTags(text) {
    if (!text || typeof text !== 'string') return '';
    return text
        .replace(/\[\s*(?:KCET|CET)[\s\w\-,\(\)]*\d{0,4}\s*\]/gi, '')
        .replace(/\(\s*(?:KCET|CET)[\s\w\-,\(\)]*\d{0,4}\s*\)/gi, '')
        .replace(/\b(?:KCET|CET)\s*[-:]?\s*\d{4}\b/gi, '')
        .replace(/\[(?:QPV_|QBP_)?DIFFICULTY:\s*[^\]]+\]/gi, '')
        .replace(/\[(?:QPV|QBP)_[A-Za-z0-9_]+:[^\]]*\]/gi, '')
        .replace(/\s*\[\s*(?:JEE|NEET|CET|AIPMT|CBSE|KCET|BITSAT|AIIMS|MHT-?CET|IIT|ADVANCED|MAIN)[\s\w\-,\(\)]*\d{4}\s*\]\s*$/i, '')
        .replace(/\s*(?:JEE\s*(?:\(Advanced\)|\(Main\)|Advanced|Main)?|NEET|KCET|MHT-?CET|AIPMT|AIIMS)\s*\(?\d{4}\)?\s*$/i, '')
        .replace(/\s*\[\s*\d{4}\s*\]\s*$/i, '')
        .replace(/\s*\(\s*\d{4}\s*\)\s*$/i, '')
        .replace(/\s*\[\s*\d+\s*(?:Marks?|M)?\s*\]\s*$/i, '')
        .replace(/\s*\[\s*[A-Za-z]{1,5}\s*[-.]?\s*\d{1,5}\s*\]\s*$/i, '')
        .replace(/\s*\[\s*[A-Za-z0-9_\-]{2,8}\s*\]\s*$/i, '')
        .trim();
}

/**
 * Extracts difficulty level ('easy', 'medium', 'hard') from solution or question text.
 */
function extractDifficulty(solutionText, questionText) {
    const diffRegex = /\[(?:QPV_|QBP_)?DIFFICULTY:\s*([A-Za-z]+)\]/i;
    const match = (solutionText || '').match(diffRegex) || (questionText || '').match(diffRegex);
    if (match && match[1]) {
        return match[1].toLowerCase();
    }
    return 'medium';
}

const ROMAN_TO_NUM = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8 };

/** "4", "iv", "(iv)", "r" -> 4 (null if it is none of those) */
function matchTokenToNumber(token) {
    const t = String(token == null ? '' : token).replace(/[()\s.]/g, '').toLowerCase();
    if (/^[1-8]$/.test(t)) return parseInt(t, 10);
    if (ROMAN_TO_NUM[t]) return ROMAN_TO_NUM[t];
    if (/^[p-w]$/.test(t)) return t.charCodeAt(0) - 111; // p=1, q=2, r=3, s=4 ...
    return null;
}

/**
 * The right matching of a match-the-following question as an array of numbers (index = left item), or null when it
 * cannot be read. Sources: the stored key text "A → 4; B → 2; C → 3; D → 1" or QBP_DATA.matchOptions {A:["4"], ...}.
 */
/**
 * The last item of an imported column sometimes carries the next item too: "Vexillary (e) United sepals", "Chalaza E. Nucellus".
 * When an item contains the label that the NEXT row would have (letter or roman numeral, in brackets or followed by a dot), it is
 * split there, so the column gets its missing row back instead of printing two items in one cell.
 */
const ROMANS = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii'];
function splitGluedColumnItems(list) {
    const out = [];
    const items = list || [];
    items.forEach((raw, idx) => {
        let item = String(raw == null ? '' : raw);
        // only the last item: that is where an import glues the rows it could not separate
        for (;;) {
            if (idx !== items.length - 1) break;
            const n = out.length + 1; // label of the row after this one, 0-based index n
            const letter = String.fromCharCode(97 + n); const roman = ROMANS[n];
            const re = new RegExp(String.raw`\s(?:\((?:${letter}|${roman})\)|(?:${letter}|${roman})\.)\s+(?=\S)`, 'i');
            const m = n < 8 ? re.exec(item) : null;
            if (!m || m.index < 2) break;
            out.push(item.slice(0, m.index).trim());
            item = item.slice(m.index + m[0].length);
        }
        out.push(item.trim());
    });
    return out;
}

/**
 * True when a match question's stored columns cannot be printed whole: one column has items and the other has fewer than two,
 * or the answer codes ("i→b, ii→d", "A-(Q)", "A-(4)") name more Column I / Column II items than the columns hold.
 * Questions with no stored columns at all are left to the paper's own text parsing and are not judged here.
 */
function matchColumnsIncomplete(colA, colB, options) {
    const a = (colA || []).length; const b = (colB || []).length;
    if (a === 0 && b === 0) return false;
    if (a < 2 || b < 2) return true;
    const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8 };
    const PQRS = { p: 1, q: 2, r: 3, s: 4, t: 5 };
    const PART = /\(?\s*(viii|vii|vi|iv|iii|ii|i|v|[a-hA-H1-8])\s*\)?\s*(?:[-–—:→]|->|\\to|\\rightarrow)\s*\(?\s*(viii|vii|vi|iv|iii|ii|i|v|[1-8]|[a-hA-Hp-tP-T])\s*\)?/gi;
    // Count the DIFFERENT labels the codes use on each side (Column II may be lettered e-h after a-d, so the highest label
    // says nothing about how many items there are).
    const lefts = new Set(); const rights = new Set();
    for (const opt of options || []) {
        const parts = [...String(opt == null ? '' : opt).matchAll(PART)];
        if (parts.length < 2) continue;
        for (const m of parts) {
            const l = m[1].toLowerCase(); const r = m[2].toLowerCase();
            lefts.add(ROMAN[l] ? `r${ROMAN[l]}` : l);
            rights.add(/^[1-8]$/.test(r) ? `n${r}` : (ROMAN[r] ? `n${ROMAN[r]}` : (PQRS[r] ? `n${PQRS[r]}` : r)));
        }
    }
    return lefts.size > a || rights.size > b;
}

function parseMatchMapping(keyText, matchOptions, pairCount) {
    const out = [];
    const fromText = String(keyText || '');
    const re = /\(?([A-Fa-f])\)?\s*(?:→|->|=>|=|:|–|—|-)\s*\(?([ivxIVX]+|[1-8]|[p-wP-W])\)?/g;
    let m;
    while ((m = re.exec(fromText)) !== null) {
        const n = matchTokenToNumber(m[2]);
        if (n != null) out[m[1].toUpperCase().charCodeAt(0) - 65] = n;
    }
    if (out.length < 2 && matchOptions && typeof matchOptions === 'object') {
        out.length = 0;
        for (const k of Object.keys(matchOptions)) {
            const v = Array.isArray(matchOptions[k]) ? matchOptions[k][0] : matchOptions[k];
            const n = matchTokenToNumber(v);
            if (/^[A-Fa-f]$/.test(k) && n != null) out[k.toUpperCase().charCodeAt(0) - 65] = n;
        }
    }
    const count = Math.max(pairCount || 0, out.length);
    if (out.length < 2 || count > 8) return null;
    const mapping = [];
    for (let i = 0; i < count; i++) {
        if (out[i] == null) return null;
        mapping.push(out[i]);
    }
    return mapping;
}

/**
 * Four match-code choices "A-(4), B-(2), ..." : the true mapping and three different wrong ones (rotations / swaps of it),
 * the true one at a position that depends only on the question id so it is stable between loads.
 */
function buildMatchChoices(mapping, seed) {
    const fmt = map => map.map((n, i) => `${String.fromCharCode(65 + i)}-(${n})`).join(', ');
    const seen = new Set([fmt(mapping)]);
    const wrong = [];
    const push = map => { const s = fmt(map); if (!seen.has(s) && wrong.length < 3) { seen.add(s); wrong.push(s); } };
    const n = mapping.length;
    for (let r = 1; r < n; r++) push(mapping.map((_, i) => mapping[(i + r) % n]));
    for (let i = 0; i < n - 1; i++) { const c = [...mapping]; [c[i], c[i + 1]] = [c[i + 1], c[i]]; push(c); }
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { const c = [...mapping]; [c[i], c[j]] = [c[j], c[i]]; push(c); }
    while (wrong.length < 3) wrong.push(fmt(mapping.map((v, i) => ((v + i + wrong.length) % n) + 1)) + ' ');
    let h = 0;
    for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const correctIndex = h % 4;
    const options = [...wrong];
    options.splice(correctIndex, 0, fmt(mapping));
    return { options: options.map(o => o.trim()), correctIndex };
}

function isUuid(str) {
    return typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
}

/**
 * Maps a Supabase/Postgres `questions` table record to the frontend/system Question DTO.
 */
const STATEMENT_LABEL = String.raw`@?Statement\s*[-–—]?\s*\(?[IVXLCDM0-9A-D]+\)?\s*[:.\-)–—]`;
const EMPTY_STATEMENT_LABEL = new RegExp(`(?:^|\\n)[ \\t]*${STATEMENT_LABEL}[ \\t]*(?=\\r?\\n[ \\t]*${STATEMENT_LABEL}|\\s*$)`, 'i');
/** A "Statement I:" label with nothing after it (the next line is the next label, or the text ends). */
function hasEmptyStatementLabel(text) {
    return EMPTY_STATEMENT_LABEL.test(String(text || '').replace(/\[QBP_[^\]]*\]/g, ''));
}

function mapSupabaseToQuestion(row, usageMap = null) {
    if (!row) return null;

    const rawQuestion = row.question || '';
    const rawSolution = row.solution_text || '';
    const rawAssertion = row.assertion || '';
    const rawReason = row.reason || '';
    const qTypeLower = (row.q_type || '').toLowerCase();

    // 0. Hidden Metadata Extraction from solution_text (Part 1 Standard)
    let qbpType = null;
    const typeMatch = rawSolution.match(/\[QBP_TYPE:(statement_based|match|true_false)\]/i);
    if (typeMatch) {
        qbpType = typeMatch[1].toLowerCase();
    }

    let qbpDifficulty = null;
    const diffMatch = rawSolution.match(/\[QBP_DIFFICULTY:(Easy|Medium|Hard)\]/i);
    if (diffMatch) {
        qbpDifficulty = diffMatch[1];
    }

    let qbpData = null;
    const qbpMatch = rawSolution.match(/\[QBP_DATA:([A-Za-z0-9+/=]*)\]/i) || rawQuestion.match(/\[QBP_DATA:([A-Za-z0-9+/=]*)\]/i);
    if (qbpMatch && qbpMatch[1]) {
        try {
            qbpData = JSON.parse(Buffer.from(qbpMatch[1], 'base64').toString('utf8'));
        } catch (e) {}
    }

    // Crucial: Strip markers from solution_text so users never see internal tags
    let cleanSolution = rawSolution
        .replace(/(?:^|\r?\n)\[QBP_(?:DIFFICULTY|TYPE|DATA):[^\]\r\n]*\]/gi, '')
        .replace(/\[(?:QPV|QBP)_[A-Za-z0-9_]+:[^\]]*\]/gi, '')
        .replace(/\[(?:QPV_|QBP_)?DIFFICULTY:\s*[^\]]+\]/gi, '')
        .trim();
    cleanSolution = cleanDifficultyTags(cleanSolution);

    // 1. Column A and Column B extraction (for match the following)
    let colA = (Array.isArray(row.column_a) && row.column_a.length > 0) ? [...row.column_a] : [];
    let colB = (Array.isArray(row.column_b) && row.column_b.length > 0) ? [...row.column_b] : [];
    if (colA.length === 0 && qbpData && Array.isArray(qbpData.columnA) && qbpData.columnA.length > 0) {
        colA = [...qbpData.columnA];
    }
    if (colB.length === 0 && qbpData && Array.isArray(qbpData.columnB) && qbpData.columnB.length > 0) {
        colB = [...qbpData.columnB];
    }
    // Match the Following string splitting: If column_b is a single string "(i)... (ii)...", split into rows
    if (typeof row.column_b === 'string' && row.column_b.trim()) {
        colB = row.column_b.split(/(?=\([ivx0-9]+\))/i).map(s => s.trim()).filter(Boolean);
    } else if (colB.length === 1 && typeof colB[0] === 'string' && /\([ivx0-9]+\)/i.test(colB[0])) {
        colB = colB[0].split(/(?=\([ivx0-9]+\))/i).map(s => s.trim()).filter(Boolean);
    }

    // Stored columns with blank entries (some bank rows keep two empty strings in the hidden column data) would pair the wrong
    // items or drop some. The question text itself is complete, so the stored columns are ignored and the text is parsed.
    const hasBlank = list => list.some(item => !String(item == null ? '' : item).trim());
    if (hasBlank(colA) || hasBlank(colB)) { colA = []; colB = []; }

    // Clean column items and auto-merge accidental sentence continuations
    const isColumnSubheader = (s) => /^[\(\[]?\s*(?:elements|properties|compounds|reagents|reactants|quantities|units|column\s*[i|1|2|a|b]|list\s*[i|1|2|a|b])\s*[\)\]]?$/i.test(String(s || '').trim());
    function cleanColumnList(list) {
        if (!Array.isArray(list)) return [];
        const filtered = list.filter(item => item && !isColumnSubheader(item));
        if (filtered.length <= 1) return filtered;
        const merged = [];
        const contPhrases = ['approximate increase', 'approximate decrease', 'percentage increase', 'percentage decrease', 'rate of increase', 'rate of decrease'];
        for (let i = 0; i < filtered.length; i++) {
            const item = String(filtered[i] || '').trim();
            const lower = item.toLowerCase();
            const isCont = contPhrases.some(p => lower.startsWith(p));
            if (merged.length > 0 && isCont) {
                merged[merged.length - 1] += ' ' + item;
            } else {
                merged.push(item);
            }
        }
        return merged;
    }
    // Items are stored as "A. Newton's First Law" / "1. F = ma"; the label is added again when the column is shown, so it is
    // removed here (a bracketed label always; a bare "A." / "1)" only when whitespace follows, so "1.5 eV" and "p-nitrophenol" stay).
    const LABEL = /^(?:[\(\[](?:[A-Ea-e1-8]|i{1,3}|iv|v|vi{0,3}|[p-tP-T])[\)\]]|(?:[A-Ea-e1-8]|i{1,3}|iv|v|vi{0,3}|[p-tP-T])[\)\.:\-](?=\s))\s*/;
    const stripItemLabel = s => { let t = String(s == null ? '' : s).trim(); for (let i = 0; i < 2; i++) t = t.replace(LABEL, ''); return t.trim(); };
    colA = splitGluedColumnItems(cleanColumnList(colA)).map(stripItemLabel).filter(Boolean);
    colB = splitGluedColumnItems(cleanColumnList(colB)).map(stripItemLabel).filter(Boolean);

    // 2. Options Extraction
    let rawOptions = [];
    if (row.opt_a) rawOptions.push(row.opt_a);
    if (row.opt_b) rawOptions.push(row.opt_b);
    if (row.opt_c) rawOptions.push(row.opt_c);
    if (row.opt_d) rawOptions.push(row.opt_d);

    if (rawOptions.length === 0) {
        if (row.option_a) rawOptions.push(row.option_a);
        if (row.option_b) rawOptions.push(row.option_b);
        if (row.option_c) rawOptions.push(row.option_c);
        if (row.option_d) rawOptions.push(row.option_d);
    }

    if (rawOptions.length === 0 && row.options) {
        if (Array.isArray(row.options)) {
            rawOptions.push(...row.options);
        } else if (typeof row.options === 'string') {
            try {
                const parsed = JSON.parse(row.options);
                if (Array.isArray(parsed)) rawOptions.push(...parsed);
            } catch (e) {}
        }
    }

    if (rawOptions.length === 0 && row.options_json) {
        try {
            const parsed = typeof row.options_json === 'string' ? JSON.parse(row.options_json) : row.options_json;
            if (Array.isArray(parsed)) rawOptions.push(...parsed);
        } catch (e) {}
    }

    // QBP_DATA.matchOptions is {A:["4"], B:["2"], ...}: the right match for each left item, not four choices. It is used to
    // build the choices further down; only a map of ready-made option strings counts as options here.
    if (rawOptions.length === 0 && qbpData && qbpData.matchOptions && typeof qbpData.matchOptions === 'object') {
        const mo = qbpData.matchOptions;
        const moArr = [mo.A || mo.a, mo.B || mo.b, mo.C || mo.c, mo.D || mo.d].filter(v => typeof v === 'string' && v.trim().length > 3);
        if (moArr.length >= 2) rawOptions.push(...moArr);
    }

    // Fallback: parse predef_options if present
    if (rawOptions.length === 0 && row.predef_options && typeof row.predef_options === 'string') {
        const poMatches = row.predef_options.match(/(?:^|\n)\s*[A-D1-4][:\.\)]\s*([^\n]+)/gi);
        if (poMatches && poMatches.length >= 2) {
            poMatches.forEach(m => {
                const cleaned = m.replace(/^\s*[A-D1-4][:\.\)]\s*/, '').trim();
                if (cleaned) rawOptions.push(cleaned);
            });
        }
    }

    // Effective question type (QBP_TYPE overrides stored q_type)
    let effectiveQType = qbpType || qTypeLower;

    // True/False handling
    let correctOption = row.correct_option || '';
    if (effectiveQType === 'true_false') {
        rawOptions = ['True', 'False'];
        if (/^(?:true|t)$/i.test(String(correctOption).trim())) {
            correctOption = 'A';
        } else if (/^(?:false|f)$/i.test(String(correctOption).trim())) {
            correctOption = 'B';
        }
    }

    let options = rawOptions.map(cleanDifficultyTags).filter(Boolean);
    let cleanQuestion = cleanDifficultyTags(rawQuestion || '');

    // Field-Specific Fallbacks: Assertion-Reason
    let assertion = row.assertion || '';
    let reason = row.reason || '';
    // Only text that really is an assertion-reason question is split into A and R: it says "Assertion", or it has
    // "(A):" and "(R):" lines. Otherwise any "A." plus an "r." (as in "w.r.t.") turned a statement list, a pedigree
    // question or a numerical question into an assertion-reason question with the wrong options.
    const looksAR = /\bAssertion\b/i.test(cleanQuestion)
        || (/(?:^|\n)\s*\(A\)\s*[:.\-]/.test(cleanQuestion) && /(?:^|\n)\s*\(R\)\s*[:.\-]/.test(cleanQuestion));
    if ((!assertion || !reason) && looksAR) {
        const aMatch = cleanQuestion.match(/(?:Assertion\s*(?:\(A\))?|\(A\)|A)\s*[:.\-]\s*([\s\S]*?)(?=\n\s*(?:Reason\s*(?:\(R\))?|\(R\)|R)\s*[:.\-]|$)/i);
        const rMatch = cleanQuestion.match(/(?:Reason\s*(?:\(R\))?|\(R\)|R)\s*[:.\-]\s*([\s\S]*)$/i);
        if (!assertion && aMatch) assertion = aMatch[1].trim();
        if (!reason && rMatch) reason = rMatch[1].trim();
    }
    // Some uploads put the instruction line in "Assertion" and the real assertion in "Reason":
    //   "Assertion: Given below are two statements: one is labelled as Assertion A ... Reason: Assertion A : <text>"
    // The instruction becomes the question line and the real assertion the Assertion. When the real reason is not in the
    // bank at all, the question is marked (it cannot be answered) instead of printing the assertion as the reason.
    let arReasonLost = false;
    if (/^\s*Given below are two statements/i.test(assertion) && /^\s*Assertion\s*(?:\(?A\)?)?\s*:/i.test(reason)) {
        const intro = assertion.trim();
        const rest = reason.replace(/^\s*Assertion\s*(?:\(?A\)?)?\s*:\s*/i, '');
        const split = rest.match(/^([\s\S]*?)\s+Reason\s*(?:\(?R\)?)?\s*:\s*([\s\S]+)$/i);
        if (split) { assertion = split[1].trim(); reason = split[2].trim(); } else { assertion = rest.trim(); reason = ''; arReasonLost = true; }
        cleanQuestion = `${intro}\nAssertion (A): ${assertion}${reason ? `\nReason (R): ${reason}` : ''}`;
    }

    // Field-Specific Fallbacks: Statement-Based
    // Ground truth: Support multi-statement questions (Statement I, II, III, IV...) without dropping statements or diagrams
    let statement1 = row.statement1 || '';
    let statement2 = row.statement2 || '';
    const qbpHasMissingDiagram = (qbpData?.statement1 && qbpData.statement1.includes('[DIAGRAM REQUIRED]')) ||
                                 (qbpData?.statement2 && qbpData.statement2.includes('[DIAGRAM REQUIRED]'));
    if (!statement1 && qbpData?.statement1 && !qbpHasMissingDiagram) statement1 = qbpData.statement1;
    if (!statement2 && qbpData?.statement2 && !qbpHasMissingDiagram) statement2 = qbpData.statement2;

    let dynamicStatements = [];
    let statementOutro = '';
    const hasStatementPatterns = /(?:^|\r?\n|\s{2,}|\b)\s*@?Statement\s*[-–—]?\s*(?:\(?[IVXLCDM0-9A-D]+\)?)\s*[:.\-)–—]/i.test(cleanQuestion);

    if (hasStatementPatterns) {
        const stmtRegex = /(?:^|\r?\n|\s{2,}|\b)\s*@?Statement\s*[-–—]?\s*(?:\(?([IVXLCDM0-9A-D]+)\)?)\s*[:.\-)–—]\s*([\s\S]*?)(?=(?:(?:\r?\n|\s{2,})\s*@?Statement\s*[-–—]?\s*(?:\(?[IVXLCDM0-9A-D]+\)?)\s*[:.\-)–—])|$)/gi;
        let sm;
        let firstStmtIdx = -1;
        let lastStmtEndIdx = -1;
        while ((sm = stmtRegex.exec(cleanQuestion)) !== null) {
            if (firstStmtIdx === -1) firstStmtIdx = sm.index;
            lastStmtEndIdx = stmtRegex.lastIndex;
            let sText = sm[2].trim();
            const outroLineMatch = sText.match(/(?:\r?\n|\s{2,})?(?:In the light of|Choose the correct|Select the|Which of the|How many of|The (?:correct|incorrect) statement|From the above|Identify the|The (?:correct|incorrect) combination is)[\s\S]*$/i);
            if (outroLineMatch) {
                statementOutro = (outroLineMatch[0] + (statementOutro ? '\n' + statementOutro : '')).trim();
                sText = sText.substring(0, outroLineMatch.index).trim();
            }
            if (sText) {
                dynamicStatements.push({
                    label: `Statement ${sm[1]}:`,
                    text: cleanDifficultyTags(sText)
                });
            }
        }
        if (dynamicStatements.length >= 2) {
            const preamble = firstStmtIdx > 0 ? cleanQuestion.substring(0, firstStmtIdx).trim() : '';
            const trailing = cleanQuestion.substring(lastStmtEndIdx).trim();
            if (trailing && !statementOutro) statementOutro = trailing;
            cleanQuestion = preamble;
        }
    } else if (statement1 && statement2) {
        dynamicStatements = [
            { label: 'Statement I:', text: cleanDifficultyTags(statement1) },
            { label: 'Statement II:', text: cleanDifficultyTags(statement2) }
        ];
    }

    // Numerical answer fallback
    let numAnswer = row.num_answer;
    if (!numAnswer && (effectiveQType === 'numerical' || (!options.length && (row.num_answer || row.correct_option || row.answer)))) {
        numAnswer = row.correct_option || row.answer || '';
    }

    const isLikelyMatch = (
        qTypeLower.includes('match') || 
        colA.length > 0 || 
        /(?:Column|List)\s*[-:]?\s*(?:I|1|A)\b/i.test(cleanQuestion)
    );

    const isLikelyStatement = (
        qTypeLower.includes('statement') || 
        /(?:Statement\s*[-–—]?(?:I|1)\b|statements? are given|consider the following statements?)/i.test(cleanQuestion)
    );

    // Fallback: extract embedded (A), (B), (C), (D) options from question text if options empty
    // NOTE: For Match & Statement questions, (A), (B), (C), (D) in question text are NOT options!
    if (options.length === 0 && cleanQuestion && !isLikelyMatch && !isLikelyStatement) {
        const embeddedOptRegex = /(?:\n\s*|^)(?:\([A-Da-d1-4]\)|[A-Da-d1-4][\.\:\-])\s+([\s\S]*?)(?=(?:\n\s*(?:\([A-Da-d1-4]\)|[A-Da-d1-4][\.\:\-])\s+)|$)/g;
        const found = [];
        let m;
        let firstIndex = -1;
        while ((m = embeddedOptRegex.exec(cleanQuestion)) !== null) {
            if (firstIndex === -1) firstIndex = m.index;
            found.push(m[1].trim());
        }
        if (found.length >= 3 && firstIndex > 10) {
            options = found.map(cleanDifficultyTags).filter(Boolean);
            cleanQuestion = cleanQuestion.substring(0, firstIndex).trim();
        }
    } else if (options.length === 0 && cleanQuestion && isLikelyMatch) {
        // Look specifically for combination codes after Codes/Options/Choose
        const codesSection = cleanQuestion.match(/(?:Codes?|Options?|Choose the correct[^:]*:)[\s\n]*([\s\S]*)$/i);
        if (codesSection) {
            const codesText = codesSection[1];
            const embeddedComboRegex = /(?:\n\s*|^)(?:\([A-Da-d1-4]\)|[A-Da-d1-4][\.\:\-])\s+([\s\S]*?)(?=(?:\n\s*(?:\([A-Da-d1-4]\)|[A-Da-d1-4][\.\:\-])\s+)|$)/g;
            const combos = [];
            let cm;
            while ((cm = embeddedComboRegex.exec(codesText)) !== null) {
                combos.push(cm[1].trim());
            }
            if (combos.length >= 2) {
                options = combos.map(cleanDifficultyTags).filter(Boolean);
                cleanQuestion = cleanQuestion.substring(0, codesSection.index).trim();
            }
        }
    }

    // Format Columns in cleanQuestion for Match Questions if missing
    if (colA.length > 0 && colB.length > 0) {
        const hasColumnsInText = /(?:\n|^)\s*(?:\*\*)?(?:Column|List)\s*[-:]?\s*(?:I|1|A)\b[\s\S]*?(?:\n|^)\s*(?:\*\*)?(?:Column|List)\s*[-:]?\s*(?:II|2|B)\b/i.test(cleanQuestion);
        if (!hasColumnsInText) {
            const colLabelsLeft = ['(a)', '(b)', '(c)', '(d)', '(e)', '(f)'];
            const colLabelsRight = ['(i)', '(ii)', '(iii)', '(iv)', '(v)', '(vi)'];
            const leftSection = colA.map((item, idx) => `${colLabelsLeft[idx] || `${idx + 1}.`} ${cleanDifficultyTags(item)}`).join('\n');
            const rightSection = colB.map((item, idx) => `${colLabelsRight[idx] || `${idx + 1}.`} ${cleanDifficultyTags(item)}`).join('\n');
            cleanQuestion = `${cleanQuestion.trim()}\n\n**Column I**\n${leftSection}\n\n**Column II**\n${rightSection}`;
        }
    }

    // Build matchPairs array
    const matchPairs = [];
    if (colA.length > 0 && colB.length > 0) {
        const maxMatchLen = Math.max(colA.length, colB.length);
        for (let i = 0; i < maxMatchLen; i++) {
            matchPairs.push({
                left: cleanDifficultyTags(colA[i] || ''),
                right: cleanDifficultyTags(colB[i] || '')
            });
        }
    }

    // Smart Question Type Auto-Classification
    let type = 'MCQ';
    const isAR = (
        effectiveQType === 'assertion_reason' ||
        effectiveQType.includes('assertion') || 
        Boolean(assertion && reason) || 
        (/Assertion\s*(?:\(A\))?/i.test(cleanQuestion) && /Reason\s*(?:\(R\))?/i.test(cleanQuestion))
    );
    const hasLetteredStatements = /(?:statements?|consider the following)[\s\S]*?(?:^|\r?\n)\s*(?:\([A-Da-d]\)|[A-Da-d][\.:\)])\s+[\s\S]*?(?:^|\r?\n)\s*(?:\([B-Db-d]\)|[B-Db-d][\.:\)])\s+/i.test(cleanQuestion);
    const hasRomanStatements = /(?:statements?|consider the following)[\s\S]*?(?:^|\r?\n)\s*(?:\([ivx]+\)|[ivx]+[\.:\)])\s+[\s\S]*?(?:^|\r?\n)\s*(?:\([ivx]+\)|[ivx]+[\.:\)])\s+/i.test(cleanQuestion);
    // A question that has two columns (or says "match") is a match question even when its items are lettered A, B, C - the
    // lettered/roman "statements" patterns below would otherwise steal it and give it Statement I/II options.
    // Some plain multiple-choice rows carry a stray [QBP_TYPE:statement_based] marker. The marker only counts when the
    // question really has statements; otherwise the stored type (mcq_single, ...) is used, so it is not shown as a statement question.
    if (qbpType === 'statement_based' && /^mcq/.test(qTypeLower) && dynamicStatements.length === 0 && !(statement1 && statement2) &&
        !hasLetteredStatements && !hasRomanStatements && !/Statements?/i.test(cleanQuestion)) {
        effectiveQType = qTypeLower;
    }
    const hasMatchSignal = (
        effectiveQType.includes('match') ||
        colA.length > 0 ||
        /(?:Column|List)\s*[-:]?\s*I\b[\s\S]*(?:Column|List)\s*[-:]?\s*II\b/i.test(cleanQuestion) ||
        /Match (?:List|the following|Column|the laws|the items)/i.test(cleanQuestion)
    );
    const hasExplicitStatements = (
        effectiveQType === 'statement_based' ||
        effectiveQType.includes('statement') ||
        Boolean(statement1 && statement2) ||
        (/Statement\s*[-–—]?\s*(?:I|1)\b/i.test(cleanQuestion) && /Statement\s*[-–—]?\s*(?:II|2)\b/i.test(cleanQuestion))
    );
    const isStatement = hasExplicitStatements || (!hasMatchSignal && (hasLetteredStatements || hasRomanStatements));
    const isMatch = (
        effectiveQType === 'match' ||
        effectiveQType.includes('match') || 
        colA.length > 0 || 
        matchPairs.length > 0 ||
        /(?:Column|List)\s*I[\s\S]*(?:Column|List)\s*II/i.test(cleanQuestion) ||
        /Match (?:List|the following|Column)/i.test(cleanQuestion)
    );
    const isTF = (
        effectiveQType === 'true_false' ||
        effectiveQType === 'tf'
    );
    const isNumeric = (
        effectiveQType === 'numerical' ||
        effectiveQType.includes('numerical') || 
        (!options.length && Boolean(numAnswer))
    );
    const allOptStrings = [row.opt_a, row.opt_b, row.opt_c, row.opt_d, ...options].filter(Boolean);
    const hasOptImages = allOptStrings.some(opt => /\{\{IMG::|!\[|\[DIAGRAM:|<img|https?:\/\/.*?\.(png|jpg|jpeg|webp|svg|gif)|https?:\/\/res\.cloudinary\.com\//i.test(String(opt)));
    const hasDiag = Boolean(row.image_url || row.imageUrl || /\{\{IMG::|!\[|<img|https?:\/\/res\.cloudinary\.com\//i.test(cleanQuestion) || hasOptImages);

    if (isAR) {
        type = 'ASSERTION_REASON';
    } else if (isStatement) {
        type = 'STATEMENT_BASED';
    } else if (isMatch) {
        type = 'MATCH_FOLLOWING';
    } else if (isTF) {
        type = 'TRUE_FALSE';
    } else if (isNumeric) {
        type = 'NUMERICAL';
    } else if (hasDiag || effectiveQType.includes('diagram') || effectiveQType.includes('image')) {
        type = 'DIAGRAM_BASED';
    } else {
        type = 'MCQ';
    }

    let matchKeyUnknown = false;
    // Default standard options for Assertion-Reason & Statement questions if options still empty
    if (type === 'ASSERTION_REASON' && options.length === 0) {
        const isStatementType = /Statement\s*(?:I|1)/i.test(cleanQuestion);
        if (isStatementType) {
            options = [
                'Both Statement I and Statement II are correct',
                'Both Statement I and Statement II are incorrect',
                'Statement I is correct but Statement II is incorrect',
                'Statement I is incorrect but Statement II is correct'
            ];
        } else {
            options = [
                'Both (A) and (R) are true and (R) is the correct explanation of (A)',
                'Both (A) and (R) are true but (R) is not the correct explanation of (A)',
                '(A) is true but (R) is false',
                '(A) is false but (R) is true'
            ];
        }
    } else if (type === 'STATEMENT_BASED' && options.length === 0) {
        options = [
            'Both Statement I and Statement II are correct',
            'Both Statement I and Statement II are incorrect',
            'Statement I is correct but Statement II is incorrect',
            'Statement I is incorrect but Statement II is correct'
        ];
    } else if (type === 'MATCH_FOLLOWING' && options.length === 0) {
        // The bank stores the right matching ("A → 4; B → 2; ...") but no choices. Build real match-code choices around it:
        // the true mapping plus three wrong ones, with the true one at a stable (per-question) position - never a generic
        // "A-(i), B-(ii)" ladder that is not tied to the question.
        const pairCount = matchPairs.length || colA.length || 4;
        const mapping = parseMatchMapping(correctOption, qbpData && qbpData.matchOptions, pairCount);
        if (mapping) {
            const built = buildMatchChoices(mapping, String(row.id || ''));
            options = built.options;
            correctOption = 'ABCD'[built.correctIndex];
        } else {
            matchKeyUnknown = true;
            const leftKeys = Array.from({ length: pairCount }, (_, idx) => String.fromCharCode(65 + idx));
            options = [0, 1, 2, 3].map(shift => leftKeys.map((k, i) => `${k}-(${((i + shift) % pairCount) + 1})`).join(', '));
        }
    } else if (type === 'MCQ' && options.length === 0) {
        // If still no options and not numerical, treat as numerical / free-response
        type = 'NUMERICAL';
    }

    let answer = correctOption || numAnswer || '';
    // The four stored option slots, by position. The list above drops empty options, which moves every later option up one
    // place; a letter such as "C" must be looked up in its own slot, not in the shortened list.
    const slotColumns = (row.opt_a != null || row.opt_b != null || row.opt_c != null || row.opt_d != null)
        ? [row.opt_a, row.opt_b, row.opt_c, row.opt_d]
        : ((row.option_a != null || row.option_b != null || row.option_c != null || row.option_d != null) ? [row.option_a, row.option_b, row.option_c, row.option_d] : null);
    // Slots only count when the options really came from the four columns (not true/false, not a match question's QBP options).
    const slotValues = slotColumns ? slotColumns.map(v => (v == null ? '' : String(v))) : null;
    const slots = (slotValues && effectiveQType !== 'true_false' && slotValues.some(v => v.trim())) ? slotValues : null;
    // keyProblem marks a question that must not be put in a paper: its marked answer is empty/missing, or an option is missing
    // between two others (the labels would shift). The paper generator skips these; the bank review lists them.
    let keyProblem = null;
    if (slots) {
        let sawEmpty = false;
        for (const v of slots) {
            if (!v.trim()) sawEmpty = true;
            else if (sawEmpty) { keyProblem = 'OPTION_GAP'; break; }
        }
    }
    if (correctOption && options.length > 0) {
        const marked = String(correctOption).trim();
        let slotIdx = -1;
        if (/^[A-D]$/i.test(marked)) slotIdx = marked.toUpperCase().charCodeAt(0) - 65;
        else if (/^[1-4]$/.test(marked)) slotIdx = parseInt(marked, 10) - 1;
        if (slotIdx >= 0) {
            const text = slots ? slots[slotIdx] : options[slotIdx];
            if (text != null && String(text).trim()) answer = typeof text === 'string' && slots ? cleanDifficultyTags(text) : text;
            else if (effectiveQType !== 'true_false') keyProblem = keyProblem || 'KEY_EMPTY_OPTION';
        }
    }

    // Some rows store the answer's value ("90") instead of its letter. When exactly one option reads the same, that option is
    // the key; when none does, the key points at nothing the student can tick. (Multi-answer keys such as "A, B, D" are fine.)
    if (!keyProblem && correctOption && options.length >= 2 && (type === 'MCQ' || type === 'DIAGRAM_BASED')) {
        const marked = String(correctOption).trim();
        if (!/^[A-D1-4]$/i.test(marked) && !/^[A-D](?:\s*[,;&]\s*[A-D])+$/i.test(marked)) {
            const norm = s => String(s).replace(/[\s$]/g, '').toLowerCase();
            const hits = options.map((o, i) => (norm(o) === norm(marked) ? i : -1)).filter(i => i >= 0);
            if (hits.length === 1) { correctOption = 'ABCD'[hits[0]]; answer = options[hits[0]]; }
            else keyProblem = 'KEY_NOT_AN_OPTION';
        }
    }
    if (!keyProblem && type === 'NUMERICAL' && !String(answer == null ? '' : answer).trim()) keyProblem = 'NUMERICAL_NO_ANSWER';
    if (matchKeyUnknown && !keyProblem) keyProblem = 'MATCH_KEY_UNKNOWN';
    // A printed part (question, option, statement, assertion/reason, match column) whose maths cannot be typeset: the paper would
    // show plain text or raw LaTeX, so the question is kept out of papers until it is corrected.
    if (!keyProblem && questionPrintIsBroken({ type, questionText: cleanQuestion, options, statements: dynamicStatements, assertion, reason, columnA: colA, columnB: colB, solutionText: cleanSolution })) keyProblem = 'PRINT_BROKEN';
    // Nothing for the student to read: the question text is empty (or only "Statement I: / Statement II:" labels with nothing after
    // them) and there is no diagram, statement, column or assertion to show instead. It would print as a number and four options.
    const readable = s => String(s || '').replace(/@?Statement\s*[-–—]?\s*\(?[IVXLCDM0-9A-D]+\)?\s*[:.\-)–—]/gi, '').replace(/\[[^\]]*\]/g, '').trim();
    if (!keyProblem && !hasDiag && !readable(cleanQuestion) && !dynamicStatements.some(s => readable(s.text)) && !(statement1 && statement2)
        && colA.length === 0 && !readable(assertion)) keyProblem = hasStatementPatterns ? 'STATEMENTS_MISSING' : 'QUESTION_TEXT_MISSING';
    // One statement lost its text ("Statement I: \nStatement II: Urea is ionic."): the paper would print "Statement I:" with nothing
    // after it and the question cannot be answered.
    if (!keyProblem && hasEmptyStatementLabel(rawQuestion)) keyProblem = 'STATEMENTS_MISSING';
    // A diagram placeholder that was never filled in would print as the words "[DIAGRAM REQUIRED]".
    if (!keyProblem && !hasDiag && [cleanQuestion, ...options].some(t => /\[DIAGRAM REQUIRED\]/i.test(String(t)))) keyProblem = 'DIAGRAM_MISSING';
    // Two options that read exactly the same make the question unanswerable (a student cannot tell A from C).
    if (!keyProblem && options.length >= 2 && type !== 'TRUE_FALSE') {
        // capitals matter in maths and genetics ("d/D" is not "D/d", "X^H" is not "X^h"); plain words ignore them
        const norm = o => { const s = String(o).replace(/\s+/g, ''); return /[$\\^_]/.test(s) ? s : s.toLowerCase(); };
        if (new Set(options.map(norm)).size < options.length) keyProblem = 'DUPLICATE_OPTIONS';
    }

    // A match question whose columns are cut short in the bank (e.g. Column II holds one item while the codes name a, b, c, d)
    // would print with an empty column, so it is kept out of papers until the missing items are added.
    if (!keyProblem && type === 'MATCH_FOLLOWING' && matchColumnsIncomplete(colA, colB, options)) keyProblem = 'MATCH_COLUMNS_INCOMPLETE';

    // An assertion-reason question whose Reason is missing (the bank text stops after "Reason:") cannot be answered.
    if (!keyProblem && arReasonLost) keyProblem = 'AR_INCOMPLETE';
    if (!keyProblem && type === 'ASSERTION_REASON') {
        const reasonColumn = String(row.reason || '').trim();
        const reasonInText = /Reason\s*(?:\(R\))?\s*[:\-]\s*\S[\s\S]{6,}/i.test(rawQuestion || '');
        if (!reasonColumn && !reasonInText) keyProblem = 'AR_INCOMPLETE';
    }

    const cleanExamsList = (Array.isArray(row.exams) ? row.exams : []).filter(e => !['KCET', 'CET'].includes(String(e).toUpperCase()));
    const classesList = [...cleanExamsList];
    if (row.klass && !classesList.includes(row.klass)) {
        classesList.push(`Class ${row.klass}`);
    }
    if (classesList.length === 0) classesList.push('JEE', 'NEET');

    const level = (qbpDifficulty ? qbpDifficulty.toLowerCase() : extractDifficulty(rawSolution, rawQuestion)) || 'medium';

    const qIdStr = (row.id || '').toString();
    const usage = (usageMap && usageMap.get(qIdStr)) || null;

    const statementsArray = dynamicStatements.length > 0 ? dynamicStatements : ((statement1 && statement2) ? [
        { label: 'Statement I:', text: cleanDifficultyTags(statement1) },
        { label: 'Statement II:', text: cleanDifficultyTags(statement2) }
    ] : undefined);

    return {
        _id: row.id,
        id: row.id,
        questionId: row.id,
        subject: row.subject || 'Physics',
        classes: classesList,
        chapter: canonicalizeChapter(row.chapter || 'General'),
        concept: row.topic || row.chapter || 'General',
        subConcept: '',
        level: level,
        type: type,
        q_type: effectiveQType,
        questionText: cleanQuestion,
        // the question exactly as stored (questionText has statements / columns pulled out); used by the bank's fix dialog
        raw_question: row.question || '',
        outroText: statementOutro || null,
        imageUrl: row.image_url || row.imageUrl || null,
        solutionImageUrl: row.solution_image_url || row.solutionImageUrl || null,
        options: options,
        opt_a: row.opt_a || options[0] || '',
        opt_b: row.opt_b || options[1] || '',
        opt_c: row.opt_c || options[2] || '',
        opt_d: row.opt_d || options[3] || '',
        answer: answer,
        correct_option: correctOption,
        keyProblem,
        num_answer: numAnswer,
        solutionText: cleanSolution,
        questionTextTranslation: cleanDifficultyTags(row.question_text_translation || ''),
        optionsTranslation: Array.isArray(row.options_translation) ? row.options_translation.map(cleanDifficultyTags) : [],
        assertion: cleanDifficultyTags(assertion),
        reason: cleanDifficultyTags(reason),
        statement1: cleanDifficultyTags(statement1),
        statement2: cleanDifficultyTags(statement2),
        statements: statementsArray,
        column_a: colA.map(cleanDifficultyTags),
        column_b: colB.map(cleanDifficultyTags),
        columnA: colA.map(cleanDifficultyTags),
        columnB: colB.map(cleanDifficultyTags),
        matchPairs: matchPairs,
        match_options: (qbpData && qbpData.matchOptions) || row.match_options || {},
        sourceType: 'REGULAR',
        sourceExam: cleanExamsList.length > 0 ? cleanExamsList.join(', ') : 'JEE, NEET',
        createdBy: row.created_by,
        createdByName: row.created_by_name || 'Admin',
        createdAt: row.created_at || new Date().toISOString(),
        // Usage history attributes
        usedCount: usage ? parseInt(usage.used_count, 10) || 0 : 0,
        lastUsedAt: usage ? usage.last_used_at : null,
        lastUsedTeacher: usage ? usage.last_teacher_name : '',
        lastUsedExam: usage ? usage.last_exam_name : '',
        lastUsedDate: usage ? usage.last_exam_date : null,
        usageHistory: usage && Array.isArray(usage.usage_history) ? usage.usage_history : []
    };
}

/**
 * Maps a system/frontend question object to Supabase database row format.
 */
function mapQuestionToSupabase(dto, userId = null, userName = 'Admin') {
    const qType = (dto.type || 'MCQ').toLowerCase();
    const isNumerical = qType === 'numerical';

    let optionsArr = Array.isArray(dto.options) ? dto.options : [];
    if (typeof dto.options === 'string') {
        try { optionsArr = JSON.parse(dto.options); } catch(e) { optionsArr = []; }
    }
    if (!Array.isArray(optionsArr)) optionsArr = [];

    const optA = cleanDifficultyTags(optionsArr[0] || '');
    const optB = cleanDifficultyTags(optionsArr[1] || '');
    const optC = cleanDifficultyTags(optionsArr[2] || '');
    const optD = cleanDifficultyTags(optionsArr[3] || '');

    let correctOpt = '';
    if (optionsArr.length > 0 && dto.answer) {
        const idx = optionsArr.findIndex(opt => opt === dto.answer);
        if (idx !== -1) correctOpt = String(idx + 1);
    }

    const klassVal = Array.isArray(dto.classes)
        ? (dto.classes.find(c => c.includes('11') || c.includes('12')) || '12').replace(/Class\s*/i, '')
        : '12';

    const examsList = Array.isArray(dto.classes)
        ? dto.classes.filter(c => ['JEE', 'NEET', 'CET', 'JEE Main', 'JEE Advanced'].includes(c))
        : ['JEE'];

    if (examsList.length === 0) examsList.push('JEE');

    const validUserId = isUuid(userId) ? userId : null;

    const levelTag = dto.level ? `[QBP_DIFFICULTY:${dto.level.charAt(0).toUpperCase() + dto.level.slice(1)}]` : '';
    const cleanSolution = cleanDifficultyTags(dto.solutionText || '');
    const solutionWithTag = levelTag ? `${cleanSolution}\n${levelTag}` : cleanSolution;

    return {
        subject: dto.subject || 'Physics',
        klass: klassVal,
        chapter: dto.chapter || 'General',
        topic: dto.concept || dto.subConcept || 'General',
        exams: examsList,
        q_type: isNumerical ? 'numerical' : 'mcq_single',
        question: sanitizeHtml(cleanDifficultyTags(dto.questionText || '')),
        opt_a: sanitizeHtml(optA),
        opt_b: sanitizeHtml(optB),
        opt_c: sanitizeHtml(optC),
        opt_d: sanitizeHtml(optD),
        assertion: sanitizeHtml(cleanDifficultyTags(dto.assertion || '')),
        reason: sanitizeHtml(cleanDifficultyTags(dto.reason || '')),
        num_answer: isNumerical ? (dto.answer || '') : '',
        correct_option: correctOpt,
        solution_text: sanitizeHtml(solutionWithTag),
        created_by: validUserId,
        created_by_name: userName,
        updated_by: validUserId,
        updated_by_name: userName,
        updated_at: new Date().toISOString()
    };
}

/**
 * Fetch usage map for a list of question UUIDs from primary database.
 */
async function fetchUsageMap(questionIds) {
    const validUuids = (questionIds || []).filter(isUuid);
    const usageMap = new Map();
    if (validUuids.length === 0) return usageMap;

    try {
        const res = await primaryPool.query(`
            SELECT 
                qu.question_id,
                count(*)::bigint AS used_count,
                max(qu.used_at) AS last_used_at,
                (array_agg(qu.teacher_name ORDER BY qu.used_at DESC))[1] AS last_teacher_name,
                (array_agg(qu.exam_name ORDER BY qu.used_at DESC))[1] AS last_exam_name,
                (array_agg(qu.exam_date ORDER BY qu.used_at DESC))[1] AS last_exam_date,
                jsonb_agg(
                    jsonb_build_object(
                        'id', qu.id,
                        'paper_id', qu.paper_id,
                        'teacher_id', qu.teacher_id,
                        'teacher_name', qu.teacher_name,
                        'exam_name', qu.exam_name,
                        'exam_date', qu.exam_date,
                        'used_at', qu.used_at
                    ) ORDER BY qu.used_at DESC
                ) AS usage_history
            FROM public.question_usage qu
            WHERE qu.question_id = ANY($1::uuid[])
            GROUP BY qu.question_id;
        `, [validUuids]);

        for (const row of res.rows) {
            usageMap.set(row.question_id.toString(), row);
        }
    } catch (e) {
        // Graceful non-blocking fallback if usage table is idle
        // console.warn('[USAGE] Lookup notice:', e.message);
    }

    return usageMap;
}

/**
 * Parse a chapter filter into a list of chapter names.
 * Arrays are taken as-is. A string is treated BOTH as one whole chapter name and as a
 * comma-separated list, because real chapter names contain commas
 * (e.g. "Semiconductor Electronics: Materials, Devices and Simple Circuits").
 * Splitting only on commas made such chapters match nothing.
 */
function parseChapterList(chapter) {
    if (!chapter) return [];
    if (Array.isArray(chapter)) return chapter.map(c => String(c).trim()).filter(Boolean);
    const whole = String(chapter).trim();
    const parts = whole.split(',').map(c => c.trim()).filter(Boolean);
    return Array.from(new Set([whole, ...parts])).filter(Boolean);
}

/**
 * Build WHERE clauses and values for a question query.
 */
function buildQueryFilters(filters) {
    const whereClauses = [];
    const values = [];
    let paramIndex = 1;

    // Exclude True/False questions completely
    whereClauses.push("(q.q_type IS NULL OR (q.q_type NOT ILIKE '%true%' AND q.q_type NOT ILIKE '%false%'))");

    // Subject specific chapter isolation for Botany vs Zoology
    const normSub = normalizeSubject(filters.subject);
    const filterClass = normalizeClass(filters.classes || filters.class);
    let allowedBotanyChapters = BOTANY_CHAPTERS;
    let allowedZoologyChapters = ZOOLOGY_CHAPTERS;
    if (filterClass === '11') {
        allowedBotanyChapters = CLASS_11_BOTANY_CHAPTERS;
        allowedZoologyChapters = CLASS_11_ZOOLOGY_CHAPTERS;
    } else if (filterClass === '12') {
        allowedBotanyChapters = CLASS_12_BOTANY_CHAPTERS;
        allowedZoologyChapters = CLASS_12_ZOOLOGY_CHAPTERS;
    }

    if (normSub === 'Botany') {
        if (filters.chapter) {
            const rawChapters = parseChapterList(filters.chapter);
            const canonicalList = rawChapters.map(canonicalizeChapter).filter(ch => allowedBotanyChapters.includes(ch));
            // none of the requested chapters is a Botany chapter: match nothing (it used to widen to the whole Botany syllabus)
            const chaptersToUse = canonicalList.length > 0 ? canonicalList : ['__no_such_chapter__'];
            whereClauses.push(`lower(q.chapter) = ANY($${paramIndex++}::text[])`); // spelling variants of one chapter differ only in case
            values.push((chaptersToUse).map(c => String(c).toLowerCase()));
        } else {
            whereClauses.push(`lower(q.chapter) = ANY($${paramIndex++}::text[])`); // spelling variants of one chapter differ only in case
            values.push((allowedBotanyChapters).map(c => String(c).toLowerCase()));
        }
    } else if (normSub === 'Zoology') {
        if (filters.chapter) {
            const rawChapters = parseChapterList(filters.chapter);
            const canonicalList = rawChapters.map(canonicalizeChapter).filter(ch => allowedZoologyChapters.includes(ch));
            const chaptersToUse = canonicalList.length > 0 ? canonicalList : ['__no_such_chapter__'];
            whereClauses.push(`lower(q.chapter) = ANY($${paramIndex++}::text[])`); // spelling variants of one chapter differ only in case
            values.push((chaptersToUse).map(c => String(c).toLowerCase()));
        } else {
            whereClauses.push(`lower(q.chapter) = ANY($${paramIndex++}::text[])`); // spelling variants of one chapter differ only in case
            values.push((allowedZoologyChapters).map(c => String(c).toLowerCase()));
        }
    } else if (filters.chapter) {
        // Standard chapter filter for Physics, Chemistry, Maths, Biology
        const chapters = parseChapterList(filters.chapter);
        const canonicalList = chapters.map(canonicalizeChapter);
        if (canonicalList.length > 0) {
            whereClauses.push(`lower(q.chapter) = ANY($${paramIndex++}::text[])`); // spelling variants of one chapter differ only in case
            values.push((canonicalList).map(c => String(c).toLowerCase()));
        }
    }

    // Topic / Concept filter
    if (filters.concept) {
        const concepts = Array.isArray(filters.concept) ? filters.concept : filters.concept.split(',').map(c => c.trim()).filter(Boolean);
        if (concepts.length > 0) {
            whereClauses.push(`q.topic = ANY($${paramIndex++}::text[])`);
            values.push(concepts);
        }
    }

    // Question Type filter — supports both q_type column and text-pattern fallback
    // This ensures assertion/match/statement questions stored as 'mcq_single' are still fetched
    if (filters.type) {
        const typeArr = Array.isArray(filters.type) ? filters.type : filters.type.split(',').map(t => t.trim().toLowerCase());
        const qTypeClauses = [];

        typeArr.forEach(t => {
            if (t.includes('numerical')) {
                qTypeClauses.push(`q.q_type ILIKE '%numerical%'`);
            } else if (t.includes('assertion') || t.includes('ar')) {
                // Match by q_type OR by text pattern (Assertion...Reason)
                qTypeClauses.push(`(q.q_type ILIKE '%assertion%' OR (q.assertion IS NOT NULL AND q.assertion != '') OR (q.question ILIKE '%Assertion%' AND q.question ILIKE '%Reason%'))`);
            } else if (t.includes('match')) {
                // Match by q_type OR by Column I / match text patterns. "Column I" / "List-I" as whole words only: a plain
                // "air column is" or "mercury column in" is not a match question.
                qTypeClauses.push(`(q.q_type ILIKE '%match%' OR q.question ~ '(Column|List)[[:space:]]*[-:]?[[:space:]]*I[[:>:]]' OR q.question ILIKE '%Match the following%' OR q.question ILIKE '%Match the Following%' OR (q.column_a IS NOT NULL AND q.column_a != '{}'))`);
            } else if (t.includes('statement')) {
                // Match by q_type OR by Statement I / Statement II patterns ("Statement I" / "Statement-1" as whole words, so
                // "which statement is correct" is not counted)
                qTypeClauses.push(`(q.q_type ILIKE '%statement%' OR q.question ~* 'Statement[[:space:]]*[-–—]?[[:space:]]*(I|1)[[:>:]]')`);
            } else if (t.includes('diagram') || t.includes('image')) {
                qTypeClauses.push(`(
                    q.q_type ILIKE '%diagram%' OR q.q_type ILIKE '%image%'
                    OR q.question ILIKE '%{{IMG::%' OR q.question ILIKE '%<img%' OR q.question ILIKE '%![%' OR q.question ILIKE '%https://res.cloudinary.com/%'
                    OR q.opt_a ILIKE '%{{IMG::%' OR q.opt_b ILIKE '%{{IMG::%' OR q.opt_c ILIKE '%{{IMG::%' OR q.opt_d ILIKE '%{{IMG::%'
                    OR q.opt_a ILIKE '%https://res.cloudinary.com/%' OR q.opt_b ILIKE '%https://res.cloudinary.com/%' OR q.opt_c ILIKE '%https://res.cloudinary.com/%' OR q.opt_d ILIKE '%https://res.cloudinary.com/%'
                )`);
            } else if (t.includes('mcq')) {
                // Standard MCQ: q_type is mcq_single OR mcq, but NOT assertion/match/statement/diagram patterns
                qTypeClauses.push(`(q.q_type IN ('mcq_single', 'mcq', 'mcq_multiple') AND NOT (q.question ILIKE '%Assertion%' AND q.question ILIKE '%Reason%') AND NOT (q.question ~ '(Column|List)[[:space:]]*[-:]?[[:space:]]*I[[:>:]]') AND NOT (q.question ~* 'Statement[[:space:]]*[-–—]?[[:space:]]*(I|1)[[:>:]]'))`);
            }
        });

        if (qTypeClauses.length > 0) {
            whereClauses.push(`(${qTypeClauses.join(' OR ')})`);
        }
    }

    // Level / Difficulty filter
    if (filters.level) {
        const levelArr = Array.isArray(filters.level) ? filters.level : filters.level.split(',').map(l => l.trim().toLowerCase()).filter(Boolean);
        if (levelArr.length > 0) {
            const levelPatterns = levelArr.map(lvl => {
                const cap = lvl.charAt(0).toUpperCase() + lvl.slice(1).toLowerCase();
                return `%DIFFICULTY:${cap}%`;
            });
            whereClauses.push(`(q.solution_text ILIKE ANY($${paramIndex}::text[]) OR q.question ILIKE ANY($${paramIndex++}::text[]))`);
            values.push(levelPatterns);
        }
    }

    // Search text filter
    if (filters.search && filters.search.trim()) {
        const searchStr = filters.search.trim();
        whereClauses.push(`(q.question ILIKE $${paramIndex} OR q.chapter ILIKE $${paramIndex} OR q.topic ILIKE $${paramIndex++})`);
        values.push(`%${searchStr}%`);
    }

    // Exclude specific question IDs (e.g. questions already in active paper)
    if (filters.excludeIds) {
        const rawIds = Array.isArray(filters.excludeIds)
            ? filters.excludeIds
            : String(filters.excludeIds).split(',').map(id => id.trim()).filter(Boolean);
        const validUuids = rawIds.filter(isUuid);
        if (validUuids.length > 0) {
            whereClauses.push(`NOT (q.id = ANY($${paramIndex++}::uuid[]))`);
            values.push(validUuids);
        }
    }

    // Exclude True/False questions explicitly from all queries
    whereClauses.push("(q.q_type IS NULL OR (q.q_type NOT ILIKE '%true%' AND q.q_type NOT ILIKE '%false%' AND q.q_type NOT ILIKE '%tf%'))");
    whereClauses.push("NOT (q.opt_a ILIKE 'true' AND q.opt_b ILIKE 'false')");
    whereClauses.push("NOT (q.opt_a ILIKE 'false' AND q.opt_b ILIKE 'true')");

    // STRICT INSTITUTIONAL RULE:
    // ZERO CET/KCET questions for CET, NEET, JEE, ALL OF THEM!
    // Under no circumstances may any question containing CET or KCET be fetched.
    whereClauses.push("NOT (q.exams && ARRAY['KCET', 'CET', 'kcet', 'cet', 'K-CET', 'Karnataka CET']::text[])");

    // All questions must be fetched exclusively from the JEE and/or NEET pools:
    const reqExam = (filters.examType || filters.exam || '').toString().trim().toUpperCase();

    if (reqExam === 'JEE') {
        whereClauses.push("q.exams && ARRAY['JEE', 'JEE Main', 'JEE Advanced']::text[]");
    } else if (reqExam === 'NEET') {
        whereClauses.push("q.exams && ARRAY['NEET', 'NEET/JEE']::text[]");
    } else {
        // For CET exam, or any general query: fetch ONLY JEE and NEET questions (0 CET questions)
        whereClauses.push("q.exams && ARRAY['JEE', 'JEE Main', 'JEE Advanced', 'NEET', 'NEET/JEE']::text[]");
    }

    return { whereClauses, values };
}

// ─────────────────────────────────────────────────────────────────────────────
// Queries & API Methods
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Query questions with multi-database routing, indexed filters, and usage history.
 */
async function getQuestions(filters = {}, page = 1, limit = 50) {
    if (isTest && memoryTestQuestions.size > 0) {
        let list = Array.from(memoryTestQuestions.values());
        if (filters.subject) list = list.filter(q => q.subject.toLowerCase() === filters.subject.toLowerCase());
        return {
            questions: list,
            pagination: { page: Number(page), limit: Number(limit), total: list.length, pages: 1 }
        };
    }

    const requestedLimit = Math.max(1, Math.min(20000, Number(limit) || 50));
    const requestedPage = Math.max(1, Number(page) || 1);
    const offset = (requestedPage - 1) * requestedLimit;
    // If a chapter filter is provided, query all class pools for that subject so chapters from any class level are never missed
    // strictClass keeps the query inside the requested class database. Quota-based generation uses it
    // so a Class 12 paper can never draw from a Class 11 database, and vice versa.
    // A class that was asked for is honoured (the chapter filter used to widen every request to both class databases, so a
    // Class 11 paper could receive Class 12 questions). Only a request with a chapter and NO class searches both.
    const effectiveClasses = filters.classes ? filters.classes : (filters.chapter ? 'Both' : filters.classes);
    const targetPoolEntries = getPoolsForQuery(filters.subject, effectiveClasses);
    const { whereClauses, values } = buildQueryFilters(filters);
    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    try {
        // Query target pools in parallel
        let poolFailures = 0;
        const poolResults = await Promise.all(
            targetPoolEntries.map(async (entry) => {
                try {
                    // 1. Fetch total matching count
                    const countRes = await entry.pool.query(
                        `SELECT count(*)::bigint as total FROM public.questions q ${whereSql};`,
                        values
                    );
                    const total = parseInt(countRes.rows[0]?.total || 0, 10);

                    // 2. Fetch rows
                    // For single target pool: limit/offset applied directly in SQL
                    // For multi-pool union: fetch up to (offset + requestedLimit) to allow accurate global sorting
                    const queryLimit = targetPoolEntries.length === 1 ? requestedLimit : (offset + requestedLimit);
                    const queryOffset = targetPoolEntries.length === 1 ? offset : 0;

                    const queryValues = [...values, queryLimit, queryOffset];
                    const limitParam = `$${queryValues.length - 1}`;
                    const offsetParam = `$${queryValues.length}`;

                    const sql = `
                        SELECT 
                            q.id, q.subject, q.klass, q.chapter, q.topic, q.exams,
                            q.q_type, q.question, q.opt_a, q.opt_b, q.opt_c, q.opt_d,
                            q.assertion, q.reason, q.correct_option, q.num_answer,
                            q.solution_text, q.created_by, q.created_by_name, q.created_at
                        FROM public.questions q
                        ${whereSql}
                        ORDER BY ${filters.randomOrder ? 'random()' : 'q.created_at DESC'}
                        LIMIT ${limitParam} OFFSET ${offsetParam};
                    `;

                    const rowsRes = await entry.pool.query(sql, queryValues);
                    
                    // Cache UUIDs to this pool key
                    for (const r of rowsRes.rows) {
                        cacheQuestionDb(r.id, entry.key);
                    }

                    return {
                        total,
                        rows: rowsRes.rows,
                        dbKey: entry.key
                    };
                } catch (err) {
                    console.error(`[POOL ERROR - ${entry.name}]:`, err.message);
                    poolFailures++;
                    return { total: 0, rows: [], dbKey: entry.key };
                }
            })
        );

        // Query QBP Control (PYQ & Grand Tests database) if source is all or qbp_control
        let qbpRows = [];
        let qbpTotal = 0;
        const includeQbp = filters.source === 'qbp_control' || filters.source === 'all' || filters.source === 'pyq' || filters.source === 'grand_test' || !filters.source;
        if (includeQbp && qbpControlSupabase) {
            try {
                let qbpQuery = qbpControlSupabase.from('questions').select('*', { count: 'exact' });
                if (filters.subject) {
                    qbpQuery = qbpQuery.ilike('subject', `%${filters.subject}%`);
                }
                if (filters.chapter) {
                    const chapters = parseChapterList(filters.chapter);
                    if (chapters.length > 0) {
                        qbpQuery = qbpQuery.in('chapter', chapters);
                    }
                }
                if (filters.concept) {
                    const concepts = Array.isArray(filters.concept) ? filters.concept : filters.concept.split(',').map(c => c.trim()).filter(Boolean);
                    if (concepts.length > 0) {
                        qbpQuery = qbpQuery.in('topic', concepts);
                    }
                }
                if (filters.type) {
                    qbpQuery = qbpQuery.ilike('q_type', `%${filters.type}%`);
                }
                if (filters.search) {
                    qbpQuery = qbpQuery.or(`question.ilike.%${filters.search}%,chapter.ilike.%${filters.search}%,topic.ilike.%${filters.search}%`);
                }
                qbpQuery = qbpQuery.order('created_at', { ascending: false }).range(0, requestedLimit - 1);
                const qbpRes = await qbpQuery;
                if (qbpRes.data && qbpRes.data.length > 0) {
                    const filteredQbp = qbpRes.data.filter(r => {
                        const exams = Array.isArray(r.exams) ? r.exams : [];
                        const isPureCet = exams.length > 0 && exams.every(e => ['KCET', 'CET'].includes(String(e).toUpperCase()));
                        return !isPureCet;
                    });
                    qbpTotal = filteredQbp.length;
                    qbpRows = filteredQbp;
                    for (const r of qbpRows) {
                        cacheQuestionDb(r.id, 'qbp_control');
                    }
                }
            } catch (e) {
                console.error('[QBP CONTROL FETCH ERROR]:', e.message);
            }
        }

        // Aggregate counts & rows
        const subjectTotal = poolResults.reduce((acc, r) => acc + r.total, 0);
        const grandTotal = filters.source === 'qbp_control' ? qbpTotal : (subjectTotal + qbpTotal);

        let mergedRows = [];
        if (filters.source === 'qbp_control') {
            mergedRows = qbpRows.slice(offset, offset + requestedLimit);
        } else if (targetPoolEntries.length === 1 && qbpRows.length === 0) {
            mergedRows = poolResults[0].rows;
        } else {
            // Merge subject rows and QBP control rows, sort descending by created_at, apply global pagination
            for (const pr of poolResults) {
                mergedRows.push(...pr.rows);
            }
            mergedRows.push(...qbpRows);
            if (!filters.randomOrder) {
                mergedRows.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
            }
            mergedRows = mergedRows.slice(offset, offset + requestedLimit);
        }

        // Fetch usage data from primary database
        const qIds = mergedRows.map(r => r.id);
        const usageMap = await fetchUsageMap(qIds);

        // Filter by usage if specified ('never_used' or 'used_before')
        if (filters.usage) {
            const u = filters.usage.toString().toLowerCase().trim();
            if (u === 'never_used' || u === 'never') {
                mergedRows = mergedRows.filter(r => !usageMap.has(r.id.toString()));
            } else if (u === 'used_before' || u === 'used') {
                mergedRows = mergedRows.filter(r => usageMap.has(r.id.toString()));
            }
        }

        const mappedQuestions = mergedRows.map(r => mapSupabaseToQuestion(r, usageMap)).filter(Boolean);

        return {
            questions: mappedQuestions,
            pagination: {
                page: requestedPage,
                limit: requestedLimit,
                total: grandTotal,
                pages: Math.ceil(grandTotal / requestedLimit)
            },
            // true when every targeted subject database failed: "0 rows" then means "unknown", not "empty"
            dbError: targetPoolEntries.length > 0 && poolFailures === targetPoolEntries.length
        };
    } catch (err) {
        console.error('[DATABASE] getQuestions error:', err.message);
        return {
            questions: [],
            pagination: { page: requestedPage, limit: requestedLimit, total: 0, pages: 0 },
            dbError: true
        };
    }
}

/**
 * Fast cached metadata query across subject databases.
 */
async function getSubjectMetadata(subject = '', klass = null) {
    const normSub = normalizeSubject(subject) || 'ALL';
    const normKlass = normalizeClass(klass) || 'ALL';
    const cacheKey = `${normSub.toLowerCase()}_${normKlass.toLowerCase()}`;

    const cached = metadataCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < METADATA_TTL_MS)) {
        return cached.data;
    }

    try {
        const targetPools = getPoolsForQuery(subject, klass);

        const results = await Promise.all(
            targetPools.map(async (entry) => {
                try {
                    const [countRes, chaptersRes, conceptsRes] = await Promise.all([
                        entry.pool.query("SELECT count(*)::bigint as total FROM public.questions q WHERE NOT (q.exams && ARRAY['KCET', 'CET', 'kcet', 'cet']::text[]) AND (q.exams && ARRAY['JEE', 'JEE Main', 'JEE Advanced', 'NEET', 'NEET/JEE']::text[]);"),
                        entry.pool.query("SELECT DISTINCT chapter FROM public.questions q WHERE chapter IS NOT NULL AND NOT (q.exams && ARRAY['KCET', 'CET', 'kcet', 'cet']::text[]) AND (q.exams && ARRAY['JEE', 'JEE Main', 'JEE Advanced', 'NEET', 'NEET/JEE']::text[]) ORDER BY chapter;"),
                        entry.pool.query("SELECT DISTINCT chapter, topic as name FROM public.questions q WHERE chapter IS NOT NULL AND topic IS NOT NULL AND NOT (q.exams && ARRAY['KCET', 'CET', 'kcet', 'cet']::text[]) AND (q.exams && ARRAY['JEE', 'JEE Main', 'JEE Advanced', 'NEET', 'NEET/JEE']::text[]) ORDER BY chapter, topic;")
                    ]);

                    return {
                        total: parseInt(countRes.rows[0]?.total || 0, 10),
                        chapters: chaptersRes.rows.map(r => r.chapter).filter(Boolean),
                        concepts: conceptsRes.rows.map(r => ({ chapter: r.chapter, name: r.name })).filter(c => c.name)
                    };
                } catch (e) {
                    console.error(`[META ERROR - ${entry.name}]:`, e.message);
                    return { total: 0, chapters: [], concepts: [] };
                }
            })
        );

        let total = 0;
        const chaptersSet = new Set();
        const conceptsList = [];

        // Pre-seed taxonomy chapters & concepts from BIOLOGY_SYLLABUS
        const isBioRelated = ['Botany', 'Zoology', 'Biology'].includes(normSub);
        if (isBioRelated) {
            const classesToInclude = normKlass === '11' ? ['class_11'] : normKlass === '12' ? ['class_12'] : ['class_11', 'class_12'];
            const subTracks = normSub === 'Botany' ? ['botany'] : normSub === 'Zoology' ? ['zoology'] : ['botany', 'zoology'];

            for (const cls of classesToInclude) {
                const classData = BIOLOGY_SYLLABUS[cls];
                if (!classData) continue;
                for (const track of subTracks) {
                    const chList = classData[track] || [];
                    for (const item of chList) {
                        const canonCh = canonicalizeChapter(item.chapter);
                        chaptersSet.add(canonCh);
                        if (Array.isArray(item.concepts)) {
                            for (const cpt of item.concepts) {
                                conceptsList.push({ chapter: canonCh, name: cpt });
                            }
                        }
                    }
                }
            }
        }

        // Allowed chapters filter for database results
        let allowedChapters = null;
        if (normSub === 'Botany') {
            allowedChapters = normKlass === '11' ? CLASS_11_BOTANY_CHAPTERS : normKlass === '12' ? CLASS_12_BOTANY_CHAPTERS : BOTANY_CHAPTERS;
        } else if (normSub === 'Zoology') {
            allowedChapters = normKlass === '11' ? CLASS_11_ZOOLOGY_CHAPTERS : normKlass === '12' ? CLASS_12_ZOOLOGY_CHAPTERS : ZOOLOGY_CHAPTERS;
        } else if (normSub === 'Biology') {
            allowedChapters = normKlass === '11' 
                ? [...CLASS_11_BOTANY_CHAPTERS, ...CLASS_11_ZOOLOGY_CHAPTERS]
                : normKlass === '12'
                    ? [...CLASS_12_BOTANY_CHAPTERS, ...CLASS_12_ZOOLOGY_CHAPTERS]
                    : [...BOTANY_CHAPTERS, ...ZOOLOGY_CHAPTERS];
        }

        for (const r of results) {
            total += r.total;
            r.chapters.forEach(ch => {
                const canonCh = canonicalizeChapter(ch);
                if (!allowedChapters || allowedChapters.includes(canonCh)) {
                    chaptersSet.add(canonCh);
                }
            });
            r.concepts.forEach(c => {
                const canonCh = canonicalizeChapter(c.chapter);
                if (!allowedChapters || allowedChapters.includes(canonCh)) {
                    conceptsList.push({ chapter: canonCh, name: c.name });
                }
            });
        }

        // Deduplicate concepts by chapter + name
        const conceptSeen = new Set();
        const distinctConcepts = [];
        for (const c of conceptsList) {
            const canonCh = canonicalizeChapter(c.chapter);
            if (allowedChapters && !allowedChapters.includes(canonCh)) continue;
            const key = `${canonCh}:::${c.name.trim()}`;
            if (!conceptSeen.has(key)) {
                conceptSeen.add(key);
                distinctConcepts.push({ chapter: canonCh, name: c.name.trim() });
            }
        }

        const result = {
            total,
            chapters: Array.from(chaptersSet).sort(),
            concepts: distinctConcepts
        };

        metadataCache.set(cacheKey, { timestamp: Date.now(), data: result });
        return result;
    } catch (err) {
        console.error('[METADATA] getSubjectMetadata error:', err.message);
        return { total: 0, chapters: [], concepts: [] };
    }
}

/**
 * Get a single question by UUID with usage history attached.
 */
async function getQuestionById(id) {
    if (isTest && memoryTestQuestions.has(id)) {
        return memoryTestQuestions.get(id);
    }
    if (!isUuid(id)) return null;

    try {
        let targetDbKey = uuidToDbKey.get(String(id));
        let foundRow = null;

        if (targetDbKey === 'qbp_control' && qbpControlSupabase) {
            try {
                const { data } = await qbpControlSupabase.from('questions').select('*').eq('id', id).single();
                if (data) foundRow = data;
            } catch (e) {}
        }

        if (targetDbKey && pools.has(targetDbKey) && !foundRow) {
            const poolEntry = pools.get(targetDbKey);
            const res = await poolEntry.pool.query('SELECT * FROM public.questions WHERE id = $1 LIMIT 1;', [id]);
            if (res.rows.length > 0) {
                foundRow = res.rows[0];
            }
        }

        // If not found in cached pool, search all pools in parallel
        if (!foundRow) {
            const all = getAllPools();
            const lookups = await Promise.all(
                all.map(async (entry) => {
                    try {
                        const res = await entry.pool.query('SELECT * FROM public.questions WHERE id = $1 LIMIT 1;', [id]);
                        if (res.rows.length > 0) {
                            return { row: res.rows[0], key: entry.key };
                        }
                    } catch (e) {}
                    return null;
                })
            );

            const match = lookups.find(Boolean);
            if (match) {
                foundRow = match.row;
                cacheQuestionDb(id, match.key);
            }
        }

        // Fallback to QBP Control
        if (!foundRow && qbpControlSupabase) {
            try {
                const { data } = await qbpControlSupabase.from('questions').select('*').eq('id', id).single();
                if (data) {
                    foundRow = data;
                    cacheQuestionDb(id, 'qbp_control');
                }
            } catch (e) {}
        }

        if (!foundRow) return null;

        const usageMap = await fetchUsageMap([id]);
        return mapSupabaseToQuestion(foundRow, usageMap);
    } catch (err) {
        console.error('[DATABASE] getQuestionById error:', err.message);
        return null;
    }
}

/**
 * Batch lookup questions by UUIDs with usage history.
 */
async function getQuestionsByIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return [];

    if (isTest) {
        return ids.map(id => memoryTestQuestions.get(id)).filter(Boolean);
    }

    const validUuids = ids.filter(isUuid);
    if (validUuids.length === 0) return [];

    try {
        const foundRowsMap = new Map();

        // 1. Group cached UUIDs by known DB key
        const byPool = new Map();
        const uncached = [];

        for (const id of validUuids) {
            const key = uuidToDbKey.get(String(id));
            if (key === 'qbp_control' && qbpControlSupabase) {
                uncached.push(id);
            } else if (key && pools.has(key)) {
                if (!byPool.has(key)) byPool.set(key, []);
                byPool.get(key).push(id);
            } else {
                uncached.push(id);
            }
        }

        // 2. Query known pools
        const knownPromises = Array.from(byPool.entries()).map(async ([key, pIds]) => {
            const entry = pools.get(key);
            try {
                const res = await entry.pool.query('SELECT * FROM public.questions WHERE id = ANY($1::uuid[]);', [pIds]);
                res.rows.forEach(r => foundRowsMap.set(r.id.toString(), r));
            } catch (e) {
                console.error(`[BATCH ERROR - ${key}]:`, e.message);
            }
        });

        // 3. For any uncached IDs, query all pools in parallel
        const uncachedPromises = uncached.length > 0 ? getAllPools().map(async (entry) => {
            try {
                const res = await entry.pool.query('SELECT * FROM public.questions WHERE id = ANY($1::uuid[]);', [uncached]);
                res.rows.forEach(r => {
                    foundRowsMap.set(r.id.toString(), r);
                    cacheQuestionDb(r.id, entry.key);
                });
            } catch (e) {}
        }) : [];

        await Promise.all([...knownPromises, ...uncachedPromises]);

        // 4. For any still missing IDs, check QBP Control
        const missingIds = validUuids.filter(id => !foundRowsMap.has(id.toString()));
        if (missingIds.length > 0 && qbpControlSupabase) {
            try {
                const { data } = await qbpControlSupabase.from('questions').select('*').in('id', missingIds);
                if (Array.isArray(data)) {
                    data.forEach(r => {
                        foundRowsMap.set(r.id.toString(), r);
                        cacheQuestionDb(r.id, 'qbp_control');
                    });
                }
            } catch (e) {}
        }

        // 5. Fetch usage
        const foundUuids = Array.from(foundRowsMap.keys());
        const usageMap = await fetchUsageMap(foundUuids);

        // 6. Return ordered according to requested IDs
        return validUuids
            .map(id => foundRowsMap.get(id.toString()))
            .filter(Boolean)
            .map(r => mapSupabaseToQuestion(r, usageMap));
    } catch (err) {
        console.error('[DATABASE] getQuestionsByIds error:', err.message);
        return [];
    }
}

/**
 * Assemble questions strictly honoring chapter quotas, then type allocations and
 * difficulty distribution. Selection logic lives in ./questionSelector (pure, unit-tested);
 * this function only fetches one candidate pool per chapter.
 *
 * Guarantees:
 *  - a chapter's quota is only ever filled from that chapter (no cross-chapter backfill);
 *  - queries stay inside the requested class database(s);
 *  - shortfalls and database failures are reported in the result, never hidden.
 */
async function getQuestionsWithChapterQuotas({
    subject = 'Physics',
    classes = '12',
    chapterQuotas = {},
    typeAllocations = null,
    difficultyDistribution = null,
    sources = ['subject', 'qbp_control'],
    concepts = [],
    examType = 'CET',
    excludeIds = [],
    seed
}) {
    // A combined subject list ("Physics, Chemistry, ...") must be routed as a list, not collapsed to one subject.
    const normSub = String(subject).includes(',') ? String(subject) : normalizeSubject(subject);
    const normKlass = normalizeClass(classes);
    const reqExam = String(examType || 'CET').toUpperCase();
    const isJee = reqExam === 'JEE';

    const sourceParam = sources.includes('all') || (sources.includes('subject') && sources.includes('qbp_control'))
        ? 'all'
        : (sources.includes('qbp_control') ? 'qbp_control' : 'subject');

    const entries = Object.entries(chapterQuotas)
        .map(([chapter, qty]) => [chapter, parseInt(qty, 10)])
        .filter(([chapter, qty]) => chapter && Number.isFinite(qty) && qty > 0);

    const chapterPools = {};
    const chapterAvailable = {};
    const failedChapters = [];

    // Text-level CET guard, mirrors isCetQ on the client (SQL already excludes CET-tagged rows).
    const looksCet = q => {
        const src = String(q.sourceExam || '').toUpperCase();
        const txt = String(q.questionText || '').toUpperCase();
        return src.includes('CET') || txt.includes('[KCET') || txt.includes('(KCET') || txt.includes('[CET') || txt.includes('(CET');
    };

    const fetchChapter = async ([chapterName, qty]) => {
        const filters = {
            subject: normSub,
            classes: normKlass === 'both' ? null : normKlass,
            chapter: [chapterName],            // array => chapter names containing commas stay intact
            strictClass: Boolean(normKlass && normKlass !== 'both'),
            randomOrder: true,                 // sample the whole chapter, not just the newest rows
            source: sourceParam,
            examType: reqExam
        };
        if (Array.isArray(excludeIds) && excludeIds.length > 0) filters.excludeIds = excludeIds;
        // Oversample so type and difficulty targets can be met without loading the whole chapter.
        const sampleSize = Math.min(800, Math.max(150, qty * 8));
        const res = await getQuestions(filters, 1, sampleSize);
        if (res.dbError) failedChapters.push(chapterName);
        // Chapter fidelity guard: the Botany/Zoology filter widens to the whole syllabus when a
        // chapter name is not recognised, so verify every row really belongs to this chapter.
        const wanted = canonicalizeChapter(chapterName).toLowerCase();
        const fetched = res.questions || [];
        let pool = fetched.filter(q => String(q.chapter || '').toLowerCase() === wanted);
        const widened = pool.length < fetched.length;
        if (reqExam !== 'CET') pool = pool.filter(q => !looksCet(q));
        let availableTotal = widened ? pool.length : Math.max(res.pagination?.total || 0, pool.length);

        // Most of the bank is tagged JEE and far less NEET (or the other way round): a NEET paper that only looked at NEET-tagged
        // questions found 9 of the 125 questions of one chapter and the paper came out short. Questions with the requested tag
        // stay preferred; when they leave too little room to choose from (fewer than twice the quota), the multiple-choice
        // questions tagged for the other exam are added to the pool. CET/KCET-tagged questions are never used.
        if ((reqExam === 'NEET' || reqExam === 'JEE') && pool.length < qty * 2) {
            const resAny = await getQuestions({ ...filters, examType: 'ANY' }, 1, sampleSize);
            if (resAny.dbError && !failedChapters.includes(chapterName)) failedChapters.push(chapterName);
            const have = new Set(pool.map(q => String(q._id || q.id)));
            const extra = (resAny.questions || []).filter(q =>
                String(q.chapter || '').toLowerCase() === wanted && !looksCet(q) && !have.has(String(q._id || q.id)));
            pool = pool.concat(extra);
            availableTotal = Math.max(availableTotal, resAny.pagination?.total || 0, pool.length);
        }
        chapterPools[chapterName] = pool;
        chapterAvailable[chapterName] = availableTotal;
    };

    // Bounded concurrency: each chapter costs 2 queries per target database.
    const CONCURRENCY = 4;
    for (let i = 0; i < entries.length; i += CONCURRENCY) {
        await Promise.all(entries.slice(i, i + CONCURRENCY).map(fetchChapter));
    }

    const result = assembleByQuotas({
        chapterPools,
        chapterQuotas: Object.fromEntries(entries),
        typeAllocations,
        difficultyDistribution,
        chapterAvailable,
        preferredConcepts: Array.isArray(concepts) ? concepts : [],
        isJee,
        seed
    });

    if (failedChapters.length > 0) {
        result.warnings.unshift(`Could not reach the question database for: ${failedChapters.map(c => `"${c}"`).join(', ')}. Those chapters are incomplete - please retry.`);
        result.databaseError = true;
    }
    return result;
}

/**
 * Record usage of questions in a paper / exam into primary database.
 */
async function recordQuestionUsage(questionIds, paperId, teacherId, teacherName, examName, examDate) {
    if (!Array.isArray(questionIds) || questionIds.length === 0) return;

    const validUuids = questionIds.map(q => (typeof q === 'string' ? q : (q._id || q.id))).filter(isUuid);
    if (validUuids.length === 0) return;

    try {
        // One statement for the whole paper (a paper of 180 questions used to make 180 round trips to the database on every
        // save). Saving the same paper again must not count its questions as used again.
        await primaryPool.query(`
            INSERT INTO public.question_usage (
                question_id, paper_id, teacher_id, teacher_name, exam_name, exam_date, used_at
            )
            SELECT q.id, $2::text, $3::text, $4::text, $5::text, COALESCE($6::date, CURRENT_DATE), NOW()
            FROM (SELECT DISTINCT unnest($1::uuid[]) AS id) q
            WHERE $2::text IS NULL OR NOT EXISTS (
                SELECT 1 FROM public.question_usage u WHERE u.question_id = q.id AND u.paper_id = $2::text
            );
        `, [
            validUuids,
            paperId ? paperId.toString() : null,
            teacherId ? teacherId.toString() : null,
            teacherName || 'Faculty',
            examName || 'Assessment',
            examDate || null
        ]);
    } catch (err) {
        console.error('[PRIMARY DB] recordQuestionUsage error:', err.message);
    }
}

/**
 * Create a question in the appropriate subject/class database.
 */
async function createQuestion(dto, userId = null, userName = 'Admin') {
    const payload = mapQuestionToSupabase(dto, userId, userName);

    if (isTest) {
        const fakeId = `q_test_${Date.now()}_${Math.random().toString(36).substring(7)}`;
        const mapped = {
            _id: fakeId,
            id: fakeId,
            questionId: fakeId,
            subject: dto.subject || 'Physics',
            classes: dto.classes || ['JEE'],
            chapter: dto.chapter || 'General',
            concept: dto.concept || 'General',
            type: dto.type || 'MCQ',
            questionText: sanitizeHtml(cleanDifficultyTags(dto.questionText || '')),
            options: (dto.options || []).map(cleanDifficultyTags),
            answer: dto.answer || '',
            solutionText: sanitizeHtml(cleanDifficultyTags(dto.solutionText || '')),
            questionTextTranslation: dto.questionTextTranslation || '',
            optionsTranslation: dto.optionsTranslation || [],
            createdBy: userId,
            createdAt: payload.created_at
        };
        memoryTestQuestions.set(fakeId, mapped);
        return mapped;
    }

    const targetPoolEntry = getPoolForTarget(payload.subject, payload.klass);

    const insertSql = `
        INSERT INTO public.questions (
            subject, klass, chapter, topic, exams, q_type,
            question, opt_a, opt_b, opt_c, opt_d, assertion, reason,
            num_answer, correct_option, solution_text,
            created_by, created_by_name, updated_by, updated_by_name, updated_at
        ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11, $12, $13,
            $14, $15, $16,
            $17, $18, $19, $20, $21
        )
        RETURNING *;
    `;

    const values = [
        payload.subject, payload.klass, payload.chapter, payload.topic, payload.exams, payload.q_type,
        payload.question, payload.opt_a, payload.opt_b, payload.opt_c, payload.opt_d, payload.assertion, payload.reason,
        payload.num_answer, payload.correct_option, payload.solution_text,
        payload.created_by, payload.created_by_name, payload.updated_by, payload.updated_by_name, payload.updated_at
    ];

    const res = await targetPoolEntry.pool.query(insertSql, values);
    const row = res.rows[0];

    cacheQuestionDb(row.id, targetPoolEntry.key);
    metadataCache.clear();

    return mapSupabaseToQuestion(row);
}

/**
 * Update an existing question in its database.
 */
async function updateQuestion(id, dto, userId = null, userName = 'Admin') {
    if (isTest && memoryTestQuestions.has(id)) {
        const existing = memoryTestQuestions.get(id);
        const updated = { ...existing, ...dto };
        memoryTestQuestions.set(id, updated);
        return updated;
    }

    let targetDbKey = uuidToDbKey.get(String(id));
    let targetPoolEntry = targetDbKey ? pools.get(targetDbKey) : null;

    if (!targetPoolEntry) {
        // Find which pool has it
        for (const entry of getAllPools()) {
            const check = await entry.pool.query('SELECT id FROM public.questions WHERE id = $1 LIMIT 1;', [id]);
            if (check.rows.length > 0) {
                targetPoolEntry = entry;
                cacheQuestionDb(id, entry.key);
                break;
            }
        }
    }

    if (!targetPoolEntry) {
        throw new Error(`Question ${id} not found in any database.`);
    }

    const payload = mapQuestionToSupabase(dto, userId, userName);

    const updateSql = `
        UPDATE public.questions SET
            subject = $1, klass = $2, chapter = $3, topic = $4, exams = $5, q_type = $6,
            question = $7, opt_a = $8, opt_b = $9, opt_c = $10, opt_d = $11,
            assertion = $12, reason = $13, num_answer = $14, correct_option = $15,
            solution_text = $16, updated_by = $17, updated_by_name = $18, updated_at = $19
        WHERE id = $20
        RETURNING *;
    `;

    const values = [
        payload.subject, payload.klass, payload.chapter, payload.topic, payload.exams, payload.q_type,
        payload.question, payload.opt_a, payload.opt_b, payload.opt_c, payload.opt_d,
        payload.assertion, payload.reason, payload.num_answer, payload.correct_option,
        payload.solution_text, payload.updated_by, payload.updated_by_name, payload.updated_at,
        id
    ];

    const res = await targetPoolEntry.pool.query(updateSql, values);
    metadataCache.clear();

    return mapSupabaseToQuestion(res.rows[0]);
}

/**
 * The only columns a "fix this question" edit may change, and how each value is checked. Everything else on the row (type,
 * chapter, hidden match/statement data, difficulty, image, ...) is left exactly as it is - unlike updateQuestion, which
 * rewrites the whole row from a simplified question and would turn a match or statement question into a plain one.
 */
const FIX_FIELDS = {
    question: { column: 'question', max: 20000 },
    opt_a: { column: 'opt_a', max: 5000 },
    opt_b: { column: 'opt_b', max: 5000 },
    opt_c: { column: 'opt_c', max: 5000 },
    opt_d: { column: 'opt_d', max: 5000 },
    assertion: { column: 'assertion', max: 5000 },
    reason: { column: 'reason', max: 5000 },
    solution_text: { column: 'solution_text', max: 30000 },
    correct_option: { column: 'correct_option', max: 40 },
};

/** Validates the submitted fields; returns { values } (only the allowed, changed fields) or { error }. */
function validateFixFields(body) {
    const values = {};
    for (const [key, spec] of Object.entries(FIX_FIELDS)) {
        if (body == null || body[key] === undefined) continue;
        if (typeof body[key] !== 'string') return { error: `${key} must be text.` };
        if (body[key].length > spec.max) return { error: `${key} is too long (limit ${spec.max} characters).` };
        values[key] = body[key];
    }
    if ('question' in values && !values.question.trim()) return { error: 'The question text cannot be empty.' };
    if ('correct_option' in values && values.correct_option.trim()) {
        const k = values.correct_option.trim();
        const single = /^[A-D1-4](?:\s*[,;&]\s*[A-D])*$/i;                                         // A   or   A, C
        const pairs = /^(?:[A-F]\s*(?:→|->|=|-)\s*\(?[0-9ivxIVX]+\)?\s*[;,]?\s*)+$/;                  // A → 4; B → 2   (match questions)
        if (!single.test(k) && !pairs.test(k)) return { error: 'The answer must be A, B, C or D (or a combination such as "A, C"; for a match question "A → 4; B → 2").' };
    }
    if (Object.keys(values).length === 0) return { error: 'Nothing to change.' };
    return { values };
}

/** The hidden "[QBP_TYPE:..]/[QBP_DATA:..]/[QBP_DIFFICULTY:..]" lines at the end of a stored solution. */
function extractHiddenMarkers(solutionText) {
    return (String(solutionText || '').match(/\[QBP_(?:TYPE|DATA|DIFFICULTY):[^\]\r\n]*\]/gi) || []);
}

/**
 * Builds the UPDATE for a fix (exported for tests). Text is cleaned like every other save; a changed solution keeps the row's
 * hidden marker lines so the question keeps its type and match/statement data.
 */
function buildFixUpdate(values, existingSolutionText, userId, userName) {
    const sets = []; const params = [];
    const add = (column, value) => { params.push(value); sets.push(`${column} = $${params.length}`); };
    for (const [key, raw] of Object.entries(values)) {
        let v = sanitizeHtml(String(raw));
        if (key === 'solution_text') {
            const markers = extractHiddenMarkers(existingSolutionText);
            v = [cleanDifficultyTags(v).trim(), ...markers].filter(Boolean).join('\n');
        } else if (key === 'correct_option') {
            v = String(raw).trim().toUpperCase();
        }
        add(FIX_FIELDS[key].column, v);
    }
    add('updated_by', isUuid(userId) ? userId : null);
    add('updated_by_name', userName || 'User');
    add('updated_at', new Date().toISOString());
    return { sets, params };
}

/** Applies a "fix this question" edit. Returns the question as the app sees it, or null if it does not exist. */
async function fixQuestionFields(id, body, userId = null, userName = 'User') {
    const checked = validateFixFields(body);
    if (checked.error) { const e = new Error(checked.error); e.status = 400; throw e; }
    const { values } = checked;

    if (isTest && memoryTestQuestions.has(id)) {
        const existing = memoryTestQuestions.get(id);
        const map = { question: 'questionText', correct_option: 'correct_option', solution_text: 'solutionText', assertion: 'assertion', reason: 'reason' };
        const updated = { ...existing };
        const options = Array.isArray(existing.options) ? [...existing.options] : [];
        for (const [k, v] of Object.entries(values)) {
            const m = /^opt_([a-d])$/.exec(k);
            if (m) options['abcd'.indexOf(m[1])] = v; else updated[map[k]] = v;
        }
        updated.options = options;
        memoryTestQuestions.set(id, updated);
        return updated;
    }

    let entry = uuidToDbKey.get(String(id)) ? pools.get(uuidToDbKey.get(String(id))) : null;
    if (!entry) {
        for (const e of getAllPools()) {
            const check = await e.pool.query('SELECT id FROM public.questions WHERE id = $1 LIMIT 1;', [id]);
            if (check.rows.length > 0) { entry = e; cacheQuestionDb(id, e.key); break; }
        }
    }
    if (!entry) return null;

    const current = await entry.pool.query('SELECT solution_text FROM public.questions WHERE id = $1;', [id]);
    const { sets, params } = buildFixUpdate(values, current.rows[0] && current.rows[0].solution_text, userId, userName);
    params.push(id);
    const res = await entry.pool.query(`UPDATE public.questions SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *;`, params);
    metadataCache.clear();
    return mapSupabaseToQuestion(res.rows[0]);
}

/**
 * Delete a question from its database.
 */
async function deleteQuestion(id) {
    if (isTest) {
        memoryTestQuestions.delete(id);
        return true;
    }

    let targetDbKey = uuidToDbKey.get(String(id));
    let targetPoolEntry = targetDbKey ? pools.get(targetDbKey) : null;

    if (!targetPoolEntry) {
        for (const entry of getAllPools()) {
            const check = await entry.pool.query('SELECT id FROM public.questions WHERE id = $1 LIMIT 1;', [id]);
            if (check.rows.length > 0) {
                targetPoolEntry = entry;
                break;
            }
        }
    }

    if (!targetPoolEntry) {
        throw new Error(`Question ${id} not found.`);
    }

    await targetPoolEntry.pool.query('DELETE FROM public.questions WHERE id = $1;', [id]);
    uuidToDbKey.delete(String(id));
    metadataCache.clear();

    return true;
}

/**
 * Fast multi-pool daily question addition statistics for Admin Overview
 */
async function getDailyQuestionStats() {
    const all = getAllPools();
    const results = await Promise.allSettled(
        all.map(async (entry) => {
            try {
                const todayRes = await entry.pool.query(`
                    SELECT count(*)::bigint as count
                    FROM public.questions
                    WHERE created_at >= CURRENT_DATE;
                `);

                const yesterdayRes = await entry.pool.query(`
                    SELECT count(*)::bigint as count
                    FROM public.questions
                    WHERE created_at >= CURRENT_DATE - INTERVAL '1 day' AND created_at < CURRENT_DATE;
                `);

                const totalRes = await entry.pool.query(`
                    SELECT count(*)::bigint as count FROM public.questions;
                `);

                const dailyRes = await entry.pool.query(`
                    SELECT 
                        to_char(created_at::date, 'YYYY-MM-DD') as date,
                        count(*)::bigint as count
                    FROM public.questions
                    WHERE created_at >= CURRENT_DATE - INTERVAL '14 days'
                    GROUP BY created_at::date
                    ORDER BY date DESC;
                `);

                return {
                    key: entry.key,
                    name: entry.name,
                    subject: entry.subject,
                    klass: entry.klass,
                    total: parseInt(totalRes.rows[0]?.count || 0, 10),
                    today: parseInt(todayRes.rows[0]?.count || 0, 10),
                    yesterday: parseInt(yesterdayRes.rows[0]?.count || 0, 10),
                    dailyHistory: dailyRes.rows.map(r => ({ date: r.date, count: parseInt(r.count, 10) }))
                };
            } catch (err) {
                console.error(`[DAILY STATS ERROR - ${entry.name}]:`, err.message);
                return {
                    key: entry.key,
                    name: entry.name,
                    subject: entry.subject,
                    klass: entry.klass,
                    total: 0,
                    today: 0,
                    yesterday: 0,
                    dailyHistory: []
                };
            }
        })
    );

    const poolStats = results.map(r => r.status === 'fulfilled' ? r.value : null).filter(Boolean);

    const totalQuestions = poolStats.reduce((sum, p) => sum + p.total, 0);
    const addedToday = poolStats.reduce((sum, p) => sum + p.today, 0);
    const addedYesterday = poolStats.reduce((sum, p) => sum + p.yesterday, 0);

    const subjectsToday = {
        Physics: 0,
        Chemistry: 0,
        Mathematics: 0,
        Biology: 0
    };
    poolStats.forEach(p => {
        const sub = p.subject;
        if (subjectsToday[sub] !== undefined) {
            subjectsToday[sub] += p.today;
        } else {
            subjectsToday[sub] = p.today;
        }
    });

    const dailyMap = new Map();
    poolStats.forEach(p => {
        p.dailyHistory.forEach(dh => {
            const current = dailyMap.get(dh.date) || 0;
            dailyMap.set(dh.date, current + dh.count);
        });
    });

    const dailyTimeline = Array.from(dailyMap.entries())
        .map(([date, count]) => ({ date, count }))
        .sort((a, b) => b.date.localeCompare(a.date));

    return {
        totalQuestions,
        addedToday,
        addedYesterday,
        subjectsToday,
        dailyTimeline,
        pools: poolStats,
        fetchedAt: new Date().toISOString()
    };
}

module.exports = {
    hasEmptyStatementLabel,
    getQuestions,
    getQuestionById,
    getQuestionsByIds,
    getQuestionsWithChapterQuotas,
    getSubjectMetadata,
    getDailyQuestionStats,
    recordQuestionUsage,
    createQuestion,
    updateQuestion,
    fixQuestionFields,
    validateFixFields,
    buildFixUpdate,
    deleteQuestion,
    mapSupabaseToQuestion,
    mapQuestionToSupabase,
    cleanDifficultyTags,
    matchColumnsIncomplete
};
