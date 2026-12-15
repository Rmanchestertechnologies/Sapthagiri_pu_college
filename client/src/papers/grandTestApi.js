// Grand test papers (read-only, from the QBP control question bank). A grand test is shown and printed exactly as it is:
// its own questions in its own order, no editing, no P/Q/R/S sets. Its print layout is remembered on this computer.
import api from '../api';
import { EXAM_TYPES } from './examTypes';
import { qid } from './paperApi';

const settingsKey = (id) => `grand-test-print:${id}`;

/** kind: 'gt' = grand tests, 'pyq' = previous-year papers (both come from the same read-only bank). */
export async function listGrandTests(kind = 'gt', fresh = false) {
    const res = await api.get('/api/grand-tests/library', { params: { kind, ...(fresh ? { fresh: 'true' } : {}) } });
    return Array.isArray(res.data?.papers) ? res.data.papers : [];
}

/** The paper as the print screen uses it: { exam, byId }, plus the paper itself (for the analysis). */
export async function loadGrandTest(id) {
    const res = await api.get(`/api/grand-tests/library/${encodeURIComponent(id)}`);
    const p = res.data;
    const byId = new Map();
    (p.questions || []).forEach(q => byId.set(qid(q), q));
    let print = null;
    try { print = JSON.parse(localStorage.getItem(settingsKey(id)) || 'null'); } catch { print = null; }
    const t = EXAM_TYPES[p.exam] || EXAM_TYPES.NEET;
    const exam = {
        id: p.id,
        name: p.name,
        reference: p.reference,
        kind: p.exam,
        examDate: '',
        classLevel: 'Both',
        duration: p.duration,
        instructions: t.instructions,
        subjects: (p.subjects || []).filter(s => s.count > 0).map(s => ({ name: s.name, count: s.count, numerical: s.numerical, marks: s.marks, negative: s.negative, ids: s.ids })),
        totalMarks: p.totalMarks,
        print,
        notice: missingText(p),
        raw: null,
    };
    return { exam, byId, paper: p };
}

/** "This paper has 178 of the 180 questions (Chemistry 43 of 45)." or '' when it is complete. */
export function missingText(p) {
    if (!p || !p.missing || p.missing.length === 0) return '';
    return `This paper has ${p.total} of the ${p.expectedTotal} questions of the ${p.exam} pattern (${p.missing.map(m => `${m.subject} ${m.have} of ${m.expected}`).join(', ')}). It is printed exactly as it is in the question bank.`;
}

/** Where the list is for this user (inside the admin or the teacher dashboard). */
export const grandTestsHome = (role, kind = 'gt') => `/${role === 'admin' ? 'admin' : 'teacher'}/dashboard/${kind === 'pyq' ? 'previous-year-papers' : 'grand-tests'}`;

/** The print / analysis screens of a paper of this kind. */
export const libraryPath = (kind, id, page = 'print', view = 'paper') =>
    `/${kind === 'pyq' ? 'pyq' : 'grand-tests'}/${encodeURIComponent(id)}/${page}${page === 'print' && view && view !== 'paper' ? `?view=${view}` : ''}`;

/** What the print screen needs to show a grand test or a previous-year paper. */
export function grandTestSource(role, kind = 'gt') {
    return {
        load: (id) => loadGrandTest(id),
        save: async (id, settings) => { localStorage.setItem(settingsKey(id), JSON.stringify(settings)); },
        back: () => grandTestsHome(role, kind),
        backLabel: kind === 'pyq' ? 'Previous year papers' : 'Grand tests',
        noSets: kind === 'pyq' ? 'Previous year papers are printed in their original order.' : 'Grand test papers are printed in their original order.',
    };
}

export async function makeOnlineExam(id) {
    const res = await api.post(`/api/grand-tests/library/${encodeURIComponent(id)}/online-exam`);
    return res.data;
}
