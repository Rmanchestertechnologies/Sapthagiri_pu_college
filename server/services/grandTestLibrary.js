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

/**
 * Groups bank rows into papers. Pure (tested).
 * Returns papers oldest first, each with its rows in paper order: subjects in the exam's order, within a subject the
 * order the questions were stored in (multiple-choice before numerical, as on the JEE paper).
 */
function buildLibrary(rows) {
    const bySource = new Map();
    (rows || []).forEach((r, i) => {
        if (!r || !r.source || !String(r.source).trim()) return;
        const key = String(r.source).trim();
        if (!bySource.has(key)) bySource.set(key, []);
        bySource.get(key).push({ ...r, __pos: i });
    });

    const papers = [...bySource.entries()].map(([source, list]) => {
        const exam = examOf(list);
        const pattern = PATTERNS[exam];
        const patternOrder = pattern.subjects.map(([s]) => s);
        const subjectNames = [...new Set(list.map(r => String(r.subject || 'General')))].sort((a, b) => {
            const ia = patternOrder.indexOf(a); const ib = patternOrder.indexOf(b);
            const ra = ia >= 0 ? ia : 10 + SUBJECT_ORDER.indexOf(a); const rb = ib >= 0 ? ib : 10 + SUBJECT_ORDER.indexOf(b);
            return ra - rb || a.localeCompare(b);
        });
        // stored order: by the time a question was added, then by its place in the table
        const stored = [...list].sort((a, b) => time(a) - time(b) || a.__pos - b.__pos);
        const subjects = subjectNames.map(name => {
            const rowsOf = stored.filter(r => String(r.subject || 'General') === name);
            const ordered = [...rowsOf.filter(r => !isNumericalRow(r)), ...rowsOf.filter(isNumericalRow)];
            const expected = (pattern.subjects.find(([s]) => s === name) || [null, null])[1];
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
        // subjects of the pattern that have no questions at all
        pattern.subjects.forEach(([name, expected]) => {
            if (!subjects.some(s => s.name === name)) subjects.push({ name, ids: [], count: 0, expected, numerical: 0, marks: 4, negative: 1 });
        });
        const year = common(list.map(r => r.year), '');
        const total = subjects.reduce((n, s) => n + s.count, 0);
        const expectedTotal = pattern.subjects.reduce((n, [, c]) => n + c, 0);
        return {
            source,
            slug: slugOf(source),
            exam,
            year,
            reference: referenceOf(source, year),
            addedAt: new Date(Math.min(...list.map(time))).toISOString(),
            duration: pattern.duration,
            subjects: subjects.filter(s => s.count > 0 || s.expected),
            total,
            expectedTotal,
            totalMarks: subjects.reduce((n, s) => n + s.count * s.marks, 0),
            missing: subjects.filter(s => s.expected && s.count < s.expected).map(s => ({ subject: s.name, have: s.count, expected: s.expected })),
        };
    });

    // numbered in the order they were added: the first paper ever added is Grand Test Paper 1
    papers.sort((a, b) => new Date(a.addedAt) - new Date(b.addedAt) || a.source.localeCompare(b.source));
    papers.forEach((p, i) => { p.number = i + 1; p.name = `Grand Test Paper ${i + 1}`; p.id = p.slug; });
    return papers;
}

// ── reading the bank ────────────────────────────────────────────────────────────────────────────────────────────────
// The list needs only a few small columns (the full rows carry pictures inside the question text: ~3 MB for three papers),
// so the list is read light, and a paper's full rows are read only when that paper is opened.
const CACHE_MS = 10 * 60 * 1000;
const LIST_COLUMNS = 'id,source,subject,q_type,exams,marks,neg_marks,year,created_at';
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

async function paperRows(source, { fresh = false } = {}) {
    const c = client();
    const hit = paperCache.get(source);
    if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
    const rows = await readAll(() => c.from('questions').select('*').eq('source', source));
    paperCache.set(source, { at: Date.now(), rows });
    return rows;
}

/** The list of grand test papers (no questions). */
async function listPapers(opts) {
    return buildLibrary(await listRows(opts));
}

/** One paper with all its questions (as the rest of the app shows questions), or null. */
async function getPaper(id, opts) {
    const summary = buildLibrary(await listRows(opts)).find(p => p.id === String(id));
    if (!summary) return null;
    const rows = await paperRows(summary.source, opts);
    // the paper is built from its full rows (same grouping and order as the list), and keeps the list's number and name
    const built = buildLibrary(rows)[0];
    if (!built) return null;
    const paper = { ...built, number: summary.number, name: summary.name, id: summary.id };
    const { mapSupabaseToQuestion } = require('./supabaseQuestions');
    const byId = new Map(rows.map(r => [String(r.id), r]));
    const questions = paper.subjects.flatMap(s => s.ids).map(x => {
        const q = mapSupabaseToQuestion(byId.get(x));
        return q ? { ...q, subject: q.subject || '', source: 'Grand Test', grandTest: paper.name } : null;
    }).filter(Boolean);
    return { ...paper, questions };
}

module.exports = { buildLibrary, listPapers, getPaper, slugOf, referenceOf, PATTERNS };
