/**
 * Grand test papers, read from the QBP control question bank (read-only).
 *
 * Every question there carries the paper it came from in `source` (e.g. "Project Phoenix for Re-NEET-2026_CST-04P",
 * "JEE Main"). All questions of one source are one grand test paper. Papers are numbered by when they were added
 * ("Grand Test Paper 1", "Grand Test Paper 2", ...) and keep the source as their reference. Nothing here writes to any
 * database: the papers are shown and printed exactly as they are stored.
 */

// The official pattern of each exam: subjects in paper order and questions per subject.
const PATTERNS = {
    NEET: { subjects: [['Physics', 45], ['Chemistry', 45], ['Biology', 90]], duration: 180 },
    JEE: { subjects: [['Physics', 25], ['Chemistry', 25], ['Mathematics', 25]], duration: 180 },
};
const SUBJECT_ORDER = ['Physics', 'Chemistry', 'Mathematics', 'Biology', 'Botany', 'Zoology'];

/** A stable address for a source, e.g. "project-phoenix-for-re-neet-2026-cst-04p". */
function slugOf(source) {
    return String(source || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'untitled';
}

function examOf(rows) {
    const tags = rows.flatMap(r => (Array.isArray(r.exams) ? r.exams : [])).map(e => String(e).toUpperCase());
    if (tags.some(t => t.includes('NEET'))) return 'NEET';
    if (tags.some(t => t.includes('JEE'))) return 'JEE';
    const src = String(rows[0] && rows[0].source || '').toUpperCase();
    if (src.includes('NEET')) return 'NEET';
    if (src.includes('JEE')) return 'JEE';
    return rows.some(r => /math/i.test(r.subject)) ? 'JEE' : 'NEET';
}

/** The most common value (marks per question are the same in a paper; this is robust to a stray blank). */
function common(values, fallback) {
    const counts = new Map();
    values.filter(v => v !== null && v !== undefined && String(v).trim() !== '').forEach(v => counts.set(String(v), (counts.get(String(v)) || 0) + 1));
    let best = null;
    counts.forEach((n, v) => { if (!best || n > best.n) best = { v, n }; });
    return best ? best.v : fallback;
}

/** "Project Phoenix for Re-NEET-2026_CST-04P" -> "Project Phoenix for Re-NEET-2026 · CST-04P"; adds the year when missing. */
function referenceOf(source, year) {
    let ref = String(source || '').replace(/_/g, ' · ').replace(/\s+/g, ' ').trim();
    if (year && !ref.includes(String(year))) ref = `${ref} ${year}`;
    return ref;
}

const isNumericalRow = r => /numerical|integer/i.test(String(r.q_type || ''));
const time = r => new Date(r.created_at || 0).getTime() || 0;

/** "JEE MAINS" and "JEE Main" are the same exam; other names are kept (spacing tidied). */
function normalizeSource(source) {
    const s = String(source || '').replace(/\s+/g, ' ').trim();
    if (/^jee\s*mains?$/i.test(s)) return 'JEE Main';
    if (/^jee\s*adv(anced)?$/i.test(s)) return 'JEE Advanced';
    if (/^neet(\s*ug)?$/i.test(s)) return 'NEET';
    return s;
}

/**
 * A previous-year paper rather than a grand test: its questions are tagged "Previous Year Questions", or its source is
 * only an exam name ("JEE Main", "NEET") with no test code.
 */
function isPreviousYear(rows, source) {
    const tagged = rows.filter(r => /previous\s*year/i.test(String(r.chapter || ''))).length;
    if (tagged >= rows.length * 0.8) return true;
    return /^(JEE Main|JEE Advanced|NEET|KCET|CET)$/i.test(source);
}

// One upload is one paper: its questions arrive within seconds of each other. A new paper starts after a gap.
const UPLOAD_GAP_MS = 30 * 1000;
// A piece this small next to full papers is a stray (e.g. one question uploaded again on its own), not a paper.
const MIN_PAPER_QUESTIONS = 10;

/** What a paper's questions are, in any order (to spot the same paper uploaded twice, even with its subjects stored in another order). */
const signatureOf = (rows) => rows.map(r => [r.subject, r.q_type, r.correct_option || '', r.num_answer || ''].join('|')).sort().join('~');

/**
 * Groups bank rows into papers. Pure (tested).
 * - one paper per upload (same source, questions added within UPLOAD_GAP_MS of each other);
 * - the same paper uploaded twice is shown once; stray pieces of a few questions are left out;
 * - each paper is a grand test (kind 'gt') or a previous-year paper (kind 'pyq');
 * - rows in paper order: subjects in the exam's order, within a subject the order the questions were stored in
 *   (multiple-choice before numerical, as on the JEE paper).
 * Grand tests are named "Grand Test Paper N", previous-year papers "<exam> <year> · Paper N", both in upload order.
 */
function buildLibrary(rows) {
    const list = (rows || [])
        .map((r, i) => ({ ...r, __pos: i }))
        .filter(r => r && r.source && String(r.source).trim())
        .sort((a, b) => time(a) - time(b) || a.__pos - b.__pos);

    // uploads
    const groups = [];
    const lastOf = new Map(); // normalized source -> open group
    for (const r of list) {
        const src = normalizeSource(r.source);
        const g = lastOf.get(src);
        if (g && time(r) - g.last <= UPLOAD_GAP_MS) { g.rows.push(r); g.last = time(r); continue; }
        const ng = { source: src, rows: [r], first: time(r), last: time(r) };
        groups.push(ng);
        lastOf.set(src, ng);
    }
    const sizeBySource = new Map();
    groups.forEach(g => sizeBySource.set(g.source, Math.max(sizeBySource.get(g.source) || 0, g.rows.length)));
    const seen = new Set();
    const kept = groups.filter(g => {
        if (g.rows.length < MIN_PAPER_QUESTIONS && (sizeBySource.get(g.source) || 0) >= MIN_PAPER_QUESTIONS) return false;
        const sig = `${g.source}::${signatureOf(g.rows)}`; // the same paper uploaded twice under one exam
        if (seen.has(sig)) return false;
        seen.add(sig);
        return true;
    });

    const papers = kept.map(g => {
        const groupRows = g.rows;
        const exam = examOf(groupRows);
        const pattern = PATTERNS[exam];
        const patternOrder = pattern.subjects.map(([x]) => x);
        const subjectNames = [...new Set(groupRows.map(r => String(r.subject || 'General')))].sort((a, b) => {
            const ia = patternOrder.indexOf(a); const ib = patternOrder.indexOf(b);
            const ra = ia >= 0 ? ia : 10 + SUBJECT_ORDER.indexOf(a); const rb = ib >= 0 ? ib : 10 + SUBJECT_ORDER.indexOf(b);
            return ra - rb || a.localeCompare(b);
        });
        const subjects = subjectNames.map(name => {
            const rowsOf = groupRows.filter(r => String(r.subject || 'General') === name);
            const ordered = [...rowsOf.filter(r => !isNumericalRow(r)), ...rowsOf.filter(isNumericalRow)];
            const expected = (pattern.subjects.find(([x]) => x === name) || [null, null])[1];
            return {
                name,
                ids: ordered.map(r => String(r.id)),
                count: ordered.length,
                expected,
                numerical: ordered.filter(isNumericalRow).length,
                marks: Number(common(ordered.map(r => r.marks), 4)) || 4,
                negative: Math.abs(Number(common(ordered.map(r => r.neg_marks), exam === 'JEE' || exam === 'NEET' ? 1 : 0)) || 0),
            };
        });
        pattern.subjects.forEach(([name, expected]) => {
            if (!subjects.some(x => x.name === name)) subjects.push({ name, ids: [], count: 0, expected, numerical: 0, marks: 4, negative: 1 });
        });
        const year = common(groupRows.map(r => r.year), '');
        const total = subjects.reduce((n, x) => n + x.count, 0);
        const expectedTotal = pattern.subjects.reduce((n, [, c]) => n + c, 0);
        const firstIso = new Date(g.first).toISOString();
        return {
            source: g.source,
            rawSources: [...new Set(groupRows.map(r => String(r.source)))],
            kind: isPreviousYear(groupRows, g.source) ? 'pyq' : 'gt',
            exam,
            year,
            // the stored times of the upload's first and last question (to read exactly this paper's rows later)
            from: groupRows[0].created_at,
            to: groupRows[groupRows.length - 1].created_at,
            addedAt: firstIso,
            id: `${slugOf(g.source)}-${firstIso.replace(/[^0-9]/g, '').slice(0, 14)}`,
            duration: pattern.duration,
            subjects: subjects.filter(x => x.count > 0 || x.expected),
            total,
            expectedTotal,
            totalMarks: subjects.reduce((n, x) => n + x.count * x.marks, 0),
            missing: subjects.filter(x => x.expected && x.count < x.expected).map(x => ({ subject: x.name, have: x.count, expected: x.expected })),
        };
    });

    // names, in the order the papers were added
    papers.sort((a, b) => new Date(a.addedAt) - new Date(b.addedAt) || a.source.localeCompare(b.source));
    let gt = 0;
    const pyqCount = new Map();
    papers.forEach(p => {
        if (p.kind === 'gt') {
            gt += 1;
            p.number = gt;
            p.name = `Grand Test Paper ${gt}`;
            p.reference = referenceOf(p.source, p.year);
        } else {
            const key = `${p.source} ${p.year}`.trim();
            const k = (pyqCount.get(key) || 0) + 1;
            pyqCount.set(key, k);
            p.number = k;
            p.name = `${key} · Paper ${k}`;
            p.reference = `Previous year paper · ${key}`;
        }
    });
    return papers;
}

// ── reading the bank ────────────────────────────────────────────────────────────────────────────────────────────────
// The list needs only a few small columns (the full rows carry pictures inside the question text: ~3 MB for three papers),
// so the list is read light, and a paper's full rows are read only when that paper is opened.
const CACHE_MS = 10 * 60 * 1000;
const LIST_COLUMNS = 'id,source,subject,chapter,q_type,exams,marks,neg_marks,year,created_at,correct_option,num_answer';
let listCache = null;           // { at, rows }
const paperCache = new Map();   // source -> { at, rows }

function client() {
    const { qbpControlSupabase } = require('../config/subjectDatabases');
    if (!qbpControlSupabase) {
        const err = new Error('The grand test question bank is not connected (DB_QBP_CONTROL_KEY is not set on the server).');
        err.code = 'QBP_NOT_CONFIGURED';
        throw err;
    }
    return qbpControlSupabase;
}

/** Reads every row of a query page by page (no ORDER BY: the table's own order is the order questions were entered). */
async function readAll(build) {
    const all = [];
    const PAGE = 500;
    for (let from = 0; from < 50000; from += PAGE) {
        let res;
        for (let attempt = 1; attempt <= 2; attempt++) {
            try {
                res = await build().range(from, from + PAGE - 1);
                if (!res.error) break;
            } catch (e) {
                res = { error: e };
            }
            if (attempt === 1) await new Promise(r => setTimeout(r, 800));
        }
        if (res.error) {
            const err = new Error(`Grand test question bank: ${res.error.message || res.error}`);
            err.code = 'QBP_READ_FAILED';
            throw err;
        }
        all.push(...(res.data || []));
        if (!res.data || res.data.length < PAGE) break;
    }
    return all;
}

async function listRows({ fresh = false } = {}) {
    const c = client();
    if (!fresh && listCache && Date.now() - listCache.at < CACHE_MS) return listCache.rows;
    const rows = await readAll(() => c.from('questions').select(LIST_COLUMNS).not('source', 'is', null));
    listCache = { at: Date.now(), rows };
    return rows;
}

/** The full rows of one paper (by id, a hundred at a time), cached. */
async function paperRows(paper, { fresh = false } = {}) {
    const c = client();
    const hit = paperCache.get(paper.id);
    if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
    const ids = paper.subjects.flatMap(x => x.ids);
    const rows = [];
    for (let i = 0; i < ids.length; i += 100) {
        const part = ids.slice(i, i + 100);
        rows.push(...await readAll(() => c.from('questions').select('*').in('id', part)));
    }
    paperCache.set(paper.id, { at: Date.now(), rows });
    return rows;
}

/** The list of papers (no questions): grand tests and previous-year papers, each with its kind. */
async function listPapers(opts) {
    return buildLibrary(await listRows(opts));
}

/** One paper with all its questions (as the rest of the app shows questions), or null. */
async function getPaper(id, opts) {
    const paper = buildLibrary(await listRows(opts)).find(p => p.id === String(id));
    if (!paper) return null;
    const rows = await paperRows(paper, opts);
    const { mapSupabaseToQuestion } = require('./supabaseQuestions');
    const byId = new Map(rows.map(r => [String(r.id), r]));
    const label = paper.kind === 'pyq' ? 'Previous Year' : 'Grand Test';
    const questions = paper.subjects.flatMap(x => x.ids).map(x => {
        const q = mapSupabaseToQuestion(byId.get(x));
        return q ? { ...q, subject: q.subject || '', source: label, grandTest: paper.name } : null;
    }).filter(Boolean);
    return { ...paper, questions };
}

module.exports = { buildLibrary, listPapers, getPaper, slugOf, referenceOf, normalizeSource, PATTERNS };
