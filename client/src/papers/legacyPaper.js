// Papers made with the old paper wizard, read as an exam of the new screens (pure, tested), so they sit in the same
// folders as the new papers and open in the same paper, subject and print screens.
//
// The old wizard stored papers in several shapes:
//   - `questions` as ids or as whole question objects (id in _id, id or questionId),
//   - `sections` with each subject's ids, or sections left empty while `questions` holds everything,
//   - only `questionObjects` filled.
// The subjects come from the sections when they hold questions, otherwise from each question's own subject, otherwise
// from the paper's subject. Every subject counts the questions it already has, so an old paper opens complete.
import { EXAM_TYPES } from './examTypes.js';

const idOf = (q) => (q && typeof q === 'object' ? String(q._id || q.id || q.questionId || '') : String(q == null ? '' : q));

const isNumerical = (q) => {
    if (!q || typeof q !== 'object') return false;
    if (q.isNumerical === true) return true;
    const t = String(q.type || q.q_type || '').toUpperCase();
    return t.includes('NUMERICAL') || t.includes('INTEGER');
};

/** NEET, JEE, CET or ASSIGNMENT for an old paper. */
export function legacyKind(paper) {
    const t = `${paper.exam_type || paper.examType || ''}`.toUpperCase();
    if (paper.isAssignment || t.includes('ASSIGN')) return 'ASSIGNMENT';
    if (t.includes('NEET')) return 'NEET';
    if (t.includes('JEE')) return 'JEE';
    if (t.includes('CET')) return 'CET';
    const title = String(paper.title || '');
    if (/NEET/i.test(title)) return 'NEET';
    if (/JEE/i.test(title)) return 'JEE';
    if (/K-?CET/i.test(title)) return 'CET';
    return 'ASSIGNMENT';
}

function classLevelOf(paper) {
    const c = String(paper.class_level || '').toUpperCase();
    if (c.includes(',') || (c.includes('11') && c.includes('12'))) return 'Both';
    if (c.includes('12') || c.includes('II-PUC') || c.includes('II PUC')) return '12';
    if (c.includes('11') || c.includes('I-PUC') || c.includes('I PUC')) return '11';
    return 'Both';
}

const firstSubject = (s) => String(s || '').split(/[,•·]/)[0].trim() || 'General';

/** The exam for an old-wizard paper row, or null when it has no questions at all. */
export function legacyExam(paper) {
    if (!paper) return null;
    const stored = Array.isArray(paper.questions) && paper.questions.length ? paper.questions
        : (Array.isArray(paper.questionObjects) ? paper.questionObjects : []);
    const objects = new Map(); // id -> stored question object (when the paper kept the whole question)
    const order = [];
    stored.forEach(q => {
        const id = idOf(q);
        if (!id || objects.has(id) || order.includes(id)) return;
        order.push(id);
        if (q && typeof q === 'object') objects.set(id, q);
    });
    (Array.isArray(paper.questionObjects) ? paper.questionObjects : []).forEach(q => { const id = idOf(q); if (id && q && typeof q === 'object' && !objects.has(id)) objects.set(id, q); });

    const groups = new Map(); // subject name -> ids, in print order
    const add = (name, id) => { if (!groups.has(name)) groups.set(name, []); if (!groups.get(name).includes(id)) groups.get(name).push(id); };
    const placed = new Set();
    (Array.isArray(paper.sections) ? paper.sections : []).forEach(sec => {
        const ids = (Array.isArray(sec && sec.questions) ? sec.questions : []).map(idOf).filter(Boolean);
        ids.forEach(id => { add(String(sec.subject || firstSubject(paper.subject)), id); placed.add(id); });
    });
    const fallback = firstSubject(paper.subject);
    order.forEach(id => { if (!placed.has(id)) add(String((objects.get(id) || {}).subject || fallback), id); });
    if (groups.size === 0) return null;

    const kind = legacyKind(paper);
    const t = EXAM_TYPES[kind] || EXAM_TYPES.ASSIGNMENT;
    const subjects = [...groups.entries()].map(([name, ids]) => ({
        name,
        count: ids.length,
        numerical: kind === 'JEE' ? ids.filter(id => isNumerical(objects.get(id))).length : 0,
        marks: t.marks,
        negative: t.negative,
        ids,
    }));
    const target = subjects.reduce((n, s) => n + s.count, 0);
    return {
        id: String(paper._id || paper.id),
        name: paper.title || 'Untitled paper',
        kind,
        examDate: '',
        classLevel: classLevelOf(paper),
        duration: Number(paper.duration_minutes) || parseInt(paper.duration, 10) || t.duration,
        instructions: t.instructions,
        subjects,
        target,
        done: target,
        percent: 100,
        totalMarks: subjects.reduce((n, s) => n + s.count * s.marks, 0),
        updatedAt: paper.updatedAt || paper.createdAt,
        print: null,
        legacy: true, // made with the old wizard; saving it from the new screens stores it in the new form
        raw: paper,
    };
}
