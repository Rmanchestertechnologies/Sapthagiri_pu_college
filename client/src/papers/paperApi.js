// Loading and saving papers of the simple flow. A paper is one row of the existing papers table (so OMR evaluation and the
// answer keys keep working): `questions` is every question id in print order, `sections` holds the ids per subject, and
// metadata.simple keeps the pattern (subjects, counts, marks) the teacher chose.
import api from '../api';
import { EXAM_TYPES } from './examTypes';
import { legacyExam } from './legacyPaper';

export const FLOW = 'simple-v1';

/** Same key as server/services/autoPick.js questionKey: two copies of one question get the same key. */
export function questionKey(q) {
    if (!q) return '';
    const norm = s => String(s == null ? '' : s).toLowerCase().replace(/\\[a-z]+/g, '').replace(/[^a-z0-9]+/g, '');
    const stem = norm(q.questionText || q.question || q.raw_question || '');
    const stmts = Array.isArray(q.statements) ? q.statements.map(s => norm(s && s.text)).join('') : '';
    const opts = [q.opt_a, q.opt_b, q.opt_c, q.opt_d].map(norm).join('|');
    return `${stem.slice(0, 240)}#${stmts.slice(0, 120)}#${opts.slice(0, 160)}`;
}

export const qid = q => String((q && (q._id || q.id || q.questionId)) || '');

export function isNumericalQ(q) {
    const t = String((q && (q.type || q.q_type)) || '').toUpperCase();
    return t.includes('NUMERICAL') || t.includes('INTEGER');
}

/** The exam as the screens use it, read from a paper row. Papers made by the old wizard are read too (legacyPaper.js). */
export function toExam(paper) {
    if (!paper) return null;
    const meta = paper.metadata || {};
    const simple = meta.simple;
    if (!simple || meta.flow !== FLOW) return legacyExam(paper);
    const sections = Array.isArray(paper.sections) ? paper.sections : [];
    const subjects = (simple.subjects || []).map(s => {
        const sec = sections.find(x => String(x.subject).toLowerCase() === String(s.name).toLowerCase());
        const ids = sec && Array.isArray(sec.questions) ? sec.questions.map(x => (typeof x === 'string' ? x : qid(x))).filter(Boolean) : [];
        return { ...s, ids };
    });
    const target = subjects.reduce((n, s) => n + (Number(s.count) || 0), 0);
    const done = subjects.reduce((n, s) => n + Math.min(s.ids.length, Number(s.count) || 0), 0);
    return {
        id: String(paper._id || paper.id),
        name: paper.title || 'Untitled paper',
        kind: simple.kind,
        examDate: simple.examDate || '',
        classLevel: simple.classLevel || 'Both',
        duration: Number(simple.duration) || Number(paper.duration_minutes) || 0,
        instructions: Array.isArray(simple.instructions) ? simple.instructions : (EXAM_TYPES[simple.kind]?.instructions || []),
        subjects,
        target,
        done,
        percent: target > 0 ? Math.round((done / target) * 100) : 0,
        totalMarks: subjects.reduce((n, s) => n + (Number(s.count) || 0) * (Number(s.marks) || 0), 0),
        updatedAt: paper.updatedAt || paper.createdAt,
        print: meta.print && typeof meta.print === 'object' ? meta.print : null, // layout chosen on the print screen
        raw: paper,
    };
}

/** Database fields for an exam. `subjects` carry their question ids. */
function toPaperFields(exam) {
    const order = exam.subjects.map(s => s.name);
    const sections = exam.subjects.map(s => ({
        subject: s.name,
        questions: s.ids || [],
        status: (s.ids || []).length >= (Number(s.count) || 0) && (s.ids || []).length > 0 ? 'SAVED' : ((s.ids || []).length ? 'IN_PROGRESS' : 'NOT_STARTED'),
        updated_at: new Date().toISOString(),
    }));
    const questions = exam.subjects.flatMap(s => s.ids || []);
    const totalMarks = exam.subjects.reduce((n, s) => n + (Number(s.count) || 0) * (Number(s.marks) || 0), 0);
    const classes = exam.classLevel === 'Both' ? ['11', '12'] : [String(exam.classLevel)];
    return {
        title: exam.name,
        examType: exam.kind === 'ASSIGNMENT' ? 'ASSIGNMENT' : exam.kind,
        exam_type: exam.kind === 'ASSIGNMENT' ? 'ASSIGNMENT' : exam.kind,
        isAssignment: exam.kind === 'ASSIGNMENT',
        subject: order.join(', ') || 'General',
        classes,
        class_level: classes.length > 1 ? '11,12' : classes[0],
        duration: `${exam.duration} mins`,
        duration_minutes: Number(exam.duration) || 0,
        total_marks: totalMarks,
        questions,
        sections,
        status: 'DRAFT',
        metadata: {
            ...(exam.raw?.metadata || {}),
            flow: FLOW,
            simple: {
                kind: exam.kind,
                examDate: exam.examDate,
                classLevel: exam.classLevel,
                duration: Number(exam.duration) || 0,
                instructions: exam.instructions,
                subjects: exam.subjects.map(({ ids, ...s }) => s),
            },
        },
    };
}

export async function listExams() {
    const res = await api.get('/api/papers', { params: { light: 'true' } });
    return (Array.isArray(res.data) ? res.data : []).map(toExam).filter(Boolean);
}

// Questions already loaded while the app is open (id -> question). Moving between a paper, its subjects and its print screen
// then only loads the paper itself, not all its questions again.
const questionCache = new Map();
const CACHE_LIMIT = 6000;

/** Keeps these questions for the next screens. */
export function rememberQuestions(list) {
    (list || []).forEach(q => { if (q && typeof q === 'object' && qid(q)) questionCache.set(qid(q), q); });
    // oldest first out when the cache is very large
    while (questionCache.size > CACHE_LIMIT) questionCache.delete(questionCache.keys().next().value);
}

// Loads run one after another, so two screens (or a double start) asking at once share one download.
let queue = Promise.resolve();
function fetchQuestions(ids) {
    const run = queue.then(async () => {
        const missing = [...new Set(ids)].filter(x => !questionCache.has(x));
        for (let i = 0; i < missing.length; i += 500) {
            const res = await api.post('/api/questions/by-ids', { ids: missing.slice(i, i + 500) });
            rememberQuestions(res.data && res.data.questions);
        }
    });
    queue = run.catch(() => {});
    return run;
}

/** The exam with every question loaded: { exam, byId: Map(id -> question) }. */
export async function loadExam(id) {
    let res = await api.get(`/api/papers/${id}`, { params: { light: 'true' } });
    let exam = toExam(res.data);
    if (!exam) throw new Error('This paper has no questions.');
    const ids = exam.subjects.flatMap(s => s.ids);
    try {
        await fetchQuestions(ids);
        // an old-wizard paper can hold questions that are not in the bank (kept whole in the paper): read them from it
        if (exam.legacy && ids.some(x => !questionCache.has(x))) throw new Error('missing');
    } catch {
        // the quick way failed: load the paper with all its questions in one go
        res = await api.get(`/api/papers/${id}`);
        if (!exam.legacy) exam = toExam(res.data) || exam;
        const kept = Array.isArray(res.data.questions) ? res.data.questions : [];
        // (an old paper's stored copy only fills the gaps: the bank's own copy of a question stays the one shown)
        rememberQuestions(exam.legacy ? kept.filter(q => q && typeof q === 'object' && !questionCache.has(qid(q))) : kept);
    }
    const byId = new Map();
    ids.forEach(x => { const q = questionCache.get(x); if (q) byId.set(x, q); });
    // a question deleted from the bank since it was chosen simply drops out (it can no longer be printed)
    exam.subjects = exam.subjects.map(s => ({ ...s, ids: s.ids.filter(x => byId.has(x)) }));
    return { exam, byId };
}

export async function createExam(exam) {
    const res = await api.post('/api/papers', { ...toPaperFields({ ...exam, subjects: exam.subjects.map(s => ({ ...s, ids: [] })) }), silent: true });
    return String(res.data._id || res.data.id);
}

/** Saves the details (name, date, counts, marks) and keeps every subject's chosen questions. */
export async function saveDetails(exam) {
    await api.put(`/api/papers/${exam.id}`, { ...toPaperFields(exam), silent: true });
}

/** Saves one subject's questions. Reads the paper first so a save never wipes another subject. */
export async function saveSubject(examId, subjectName, ids) {
    const res = await api.get(`/api/papers/${examId}`, { params: { light: 'true' } });
    const exam = toExam(res.data);
    if (!exam) throw new Error('Paper not found.');
    exam.subjects = exam.subjects.map(s => (s.name === subjectName ? { ...s, ids } : s));
    await api.put(`/api/papers/${examId}`, { ...toPaperFields(exam), silent: true });
    return exam;
}

/** Saves the print layout (columns, options per line, fonts, watermark, ...) with the paper. Reads the paper first. */
export async function savePrintSettings(examId, print) {
    const res = await api.get(`/api/papers/${examId}`, { params: { light: 'true' } });
    const exam = toExam(res.data);
    if (!exam) throw new Error('Paper not found.');
    const fields = toPaperFields(exam);
    fields.metadata = { ...fields.metadata, print };
    await api.put(`/api/papers/${examId}`, { ...fields, silent: true });
}

export async function deleteExam(id) {
    await api.delete(`/api/papers/${id}`);
}

export function errorText(err, fallback = 'Something went wrong. Please try again.') {
    return err?.response?.data?.msg || err?.message || fallback;
}
