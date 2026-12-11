// P / Q / R / S sets of a simple-flow paper, for the print screen. Pure (tested in tests/paperSets.test.mjs).
//
// OMR grading (server/routes/omr.js) builds each set's key with server/services/pqrsKeys.js from the paper row: its
// `questions` ids in saved order, and its seed (metadata.pqrsSeed, else the paper id). The browser's generatePaperSet gives
// the same order and the same correct options for the same input (tests/pqrsServerParity.test.mjs), so a set is printed
// from exactly that input. When the printed paper and the saved order differ, or a set would not fit the OMR sheet,
// no set but P is offered, with the reason, instead of printing a paper that would be graded against another key.
import { generatePaperSet } from '../utils/pqrsGenerator.js';
import { parseAnswerIndices } from '../utils/sanitize.js';
import { buildQuestionPreview } from '../components/question/previewModel.js';

export const SETS = ['P', 'Q', 'R', 'S'];

const idOf = q => String((q && (q._id || q.id || q.questionId)) || '');
const isNumerical = q => /NUMERICAL|INTEGER/.test(String((q && (q.type || q.q_type)) || '').toUpperCase());

/** The ids OMR grades with, in its order: the paper row's `questions` (ids, or question objects as old rows hold them). */
export function savedQuestionIds(paper) {
    const raw = Array.isArray(paper && paper.questions) ? paper.questions : [];
    return raw.map(x => (typeof x === 'string' ? x : idOf(x))).filter(Boolean).map(String);
}

/** The paper as the server's key builder sees it: same seed precedence (pqrsSeed, metadata.pqrsSeed, id). */
function seedPaper(paper) {
    return {
        pqrsSeed: paper.pqrsSeed,
        metadata: paper.metadata,
        _id: paper._id !== undefined ? paper._id : paper.id,
        id: paper.id,
    };
}

/** Correct option positions as the printed paper shows them (the "Paper + answers" view and the answer key read these). */
export function printedCorrectIndices(q) {
    const m = buildQuestionPreview(q);
    if (!m) return [];
    return m.options.map((o, i) => (o.correct ? i : -1)).filter(i => i >= 0);
}

/**
 * The paper's sections for one set.
 * @param paper     the paper row (questions ids, metadata, id)
 * @param sections  the printed master paper: [{ ...subject, items: [{ q, number }] }] in print order
 * @param byId      Map id -> question (loaded questions; a question missing here is missing for OMR too)
 * @param set       'P' | 'Q' | 'R' | 'S'
 * @returns {{ ok: boolean, reason?: string, sections }}  sections in the set's order, numbered from the master's first
 *          number; when ok is false, the master sections unchanged.
 */
export function buildPaperSet(paper, sections, byId, set = 'P') {
    const name = SETS.includes(String(set).toUpperCase()) ? String(set).toUpperCase() : 'P';
    const printed = sections.flatMap(s => s.items.map(it => it.q));
    const fail = reason => ({ ok: false, reason, sections });
    if (name === 'P') return { ok: true, sections };
    const why = setsUnavailableReason(paper, sections, byId);
    if (why) return fail(why);

    const master = savedQuestionIds(paper).map(x => byId.get(x)).filter(Boolean);
    const generated = generatePaperSet({ ...seedPaper(paper), questions: master }, name, 1);
    // the set must keep every subject in its own block, in the same place as on the master paper
    const sectionOfId = new Map();
    sections.forEach((s, si) => s.items.forEach(it => sectionOfId.set(idOf(it.q), si)));
    const firstNo = printed.length ? sections[0].items[0].number : 1;
    const out = sections.map(s => ({ ...s, items: [], numStart: null }));
    for (let i = 0; i < generated.questions.length; i += 1) {
        const q = generated.questions[i];
        const si = sectionOfId.get(idOf(q));
        if (si === undefined || si !== sectionOfId.get(idOf(printed[i]))) {
            return fail('Sets need every question tagged with the subject it is printed under; some are not, so only set P prints here.');
        }
        out[si].items.push({ q, number: firstNo + i });
    }
    return { ok: true, sections: out };
}

/** Why only set P can be printed for this paper, or '' when Q / R / S are safe. */
export function setsUnavailableReason(paper, sections, byId) {
    const printed = sections.flatMap(s => s.items.map(it => it.q));
    if (printed.length === 0) return 'The paper has no questions yet.';
    if (printed.some(isNumerical)) {
        return 'Sets are not offered for papers with numerical questions: the OMR sheet keeps numerical answers in fixed rows, and a shuffled set would move them.';
    }
    const saved = savedQuestionIds(paper).filter(x => byId.has(x));
    const shown = printed.map(idOf);
    if (saved.length !== shown.length || saved.some((x, i) => x !== shown[i])) {
        return 'The saved question order differs from this printed paper (a repeated question, or more questions saved than the subject count). Open each subject and save it again, then sets can be printed.';
    }
    // the printed options must be the ones the key is worked out from
    const bad = printed.filter(q => {
        const opts = Array.isArray(q.options) ? q.options : [];
        if (opts.length < 2) return false;
        const shownIdx = printedCorrectIndices(q);
        const keyIdx = parseAnswerIndices(q.correct_option ?? q.answer ?? q.correctAnswer, opts);
        return shownIdx.length !== keyIdx.length || shownIdx.some((x, i) => x !== keyIdx[i]) || buildQuestionPreview(q).options.length !== opts.length;
    });
    if (bad.length) return `Sets are not offered: ${bad.length} question${bad.length > 1 ? 's have' : ' has'} options or an answer the OMR key would read differently from the printed paper.`;
    return '';
}

/** The answer key of printed sections: [{ number, id, indices }] in print order. */
export function printedKey(sections) {
    return sections.flatMap(s => s.items.map(it => ({ number: it.number, id: idOf(it.q), indices: printedCorrectIndices(it.q) })));
}
