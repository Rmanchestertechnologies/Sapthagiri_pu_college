// The four kinds of paper and their standard patterns. Every number here is only a starting value: the teacher can change
// the questions per subject, marks and time on the details screen.

export const ALL_SUBJECTS = ['Physics', 'Chemistry', 'Mathematics', 'Biology', 'Botany', 'Zoology'];

export const EXAM_TYPES = {
    NEET: {
        key: 'NEET',
        label: 'NEET',
        blurb: 'Physics, Chemistry, Botany, Zoology',
        subjects: ['Physics', 'Chemistry', 'Botany', 'Zoology'],
        perSubject: 45,
        numerical: 0,
        marks: 4,
        negative: 1,
        duration: 180,
        optionStyle: 'number', // (1) (2) (3) (4) - matches the NEET OMR sheet
        instructions: [
            'Each question has four options; only one is correct.',
            'Each correct answer carries 4 marks. 1 mark is deducted for each wrong answer.',
            'Mark your answers on the OMR sheet with a blue or black ball-point pen only.',
        ],
    },
    JEE: {
        key: 'JEE',
        label: 'JEE',
        blurb: 'Physics, Chemistry, Mathematics',
        subjects: ['Physics', 'Chemistry', 'Mathematics'],
        perSubject: 25,
        numerical: 5, // the last 5 of every subject are numerical-answer questions
        marks: 4,
        negative: 1,
        duration: 180,
        optionStyle: 'letter', // (A) (B) (C) (D) - matches the JEE OMR sheet
        instructions: [
            'Each subject has multiple-choice questions followed by numerical-answer questions.',
            'Multiple choice: +4 for a correct answer, -1 for a wrong answer.',
            'Numerical: write the answer as a number; +4 for a correct answer.',
        ],
    },
    CET: {
        key: 'CET',
        label: 'CET',
        blurb: 'Physics, Chemistry, Mathematics, Biology',
        subjects: ['Physics', 'Chemistry', 'Mathematics', 'Biology'],
        perSubject: 60,
        numerical: 0,
        marks: 1,
        negative: 0,
        duration: 80,
        optionStyle: 'number',
        instructions: [
            'Each question has four options; only one is correct.',
            'Each correct answer carries 1 mark. There is no negative marking.',
        ],
    },
    ASSIGNMENT: {
        key: 'ASSIGNMENT',
        label: 'Assignment',
        blurb: 'One subject or several, any number of questions',
        subjects: [],
        perSubject: 10,
        numerical: 0,
        marks: 1,
        negative: 0,
        duration: 60,
        optionStyle: 'number',
        instructions: ['Answer all questions.'],
    },
};

export const KIND_ORDER = ['NEET', 'JEE', 'CET', 'ASSIGNMENT'];

export const KIND_STYLE = {
    NEET: { chip: 'bg-teal-50 text-teal-700 border-teal-200', solid: 'bg-teal-600', ring: 'hover:border-teal-400' },
    JEE: { chip: 'bg-indigo-50 text-indigo-700 border-indigo-200', solid: 'bg-indigo-600', ring: 'hover:border-indigo-400' },
    CET: { chip: 'bg-amber-50 text-amber-700 border-amber-200', solid: 'bg-amber-500', ring: 'hover:border-amber-400' },
    ASSIGNMENT: { chip: 'bg-rose-50 text-rose-700 border-rose-200', solid: 'bg-rose-500', ring: 'hover:border-rose-400' },
};

export function subjectRow(kind, name) {
    const t = EXAM_TYPES[kind] || EXAM_TYPES.ASSIGNMENT;
    return { name, count: t.perSubject, numerical: t.numerical, marks: t.marks, negative: t.negative };
}

/** Option labels for a paper: JEE uses letters, everything else numbers (the same as their OMR sheets). */
export function optionLabel(kind, i) {
    const style = (EXAM_TYPES[kind] || EXAM_TYPES.ASSIGNMENT).optionStyle;
    return style === 'letter' ? `(${String.fromCharCode(65 + i)})` : `(${i + 1})`;
}

/** Question types a teacher can ask for by number when auto-filling (numericals are set on the details screen). */
export const QUESTION_TYPES = [
    { key: 'MCQ', label: 'Normal MCQ', short: 'MCQ' },
    { key: 'STATEMENT_BASED', label: 'Statement based', short: 'Statements' },
    { key: 'ASSERTION_REASON', label: 'Assertion & Reason', short: 'Assertion-Reason' },
    { key: 'MATCH_FOLLOWING', label: 'Match the columns', short: 'Match' },
    { key: 'DIAGRAM_BASED', label: 'Diagram / picture', short: 'Diagram' },
];
export const DIFFICULTY_LEVELS = [
    { key: 'easy', label: 'Easy' },
    { key: 'medium', label: 'Medium' },
    { key: 'hard', label: 'Hard' },
];
/** The type a question counts as (same rule as the server: true/false and unknown types count as a normal MCQ). */
export function typeKeyOf(q) {
    const t = String((q && (q.type || q.q_type)) || '').toUpperCase();
    if (t.includes('NUMERICAL') || t.includes('INTEGER')) return 'NUMERICAL';
    return QUESTION_TYPES.some(x => x.key === t) ? t : 'MCQ';
}
export function levelKeyOf(q) {
    const l = String((q && q.level) || '').toLowerCase();
    return DIFFICULTY_LEVELS.some(x => x.key === l) ? l : 'medium';
}
export function typeLabel(key) {
    if (key === 'NUMERICAL') return 'Numerical';
    return (QUESTION_TYPES.find(x => x.key === key) || QUESTION_TYPES[0]).short;
}

// Placeholder chapter / concept values some banks store instead of a real one ("Full Syllabus", "PCB", ...).
const PLACEHOLDER_TAGS = new Set(['', 'general', 'full syllabus', 'previous year questions', 'pyq', 'mixed', 'pcb', 'pcm', 'pcmb', 'na', 'n/a', '-']);
/** The question's real chapter and concept, or '' for each that is only a placeholder. */
export function realTags(q) {
    const clean = (v) => { const s = String(v || '').trim(); return PLACEHOLDER_TAGS.has(s.toLowerCase()) ? '' : s; };
    const chapter = clean(q && q.chapter);
    const concept = clean(q && q.concept);
    return { chapter, concept: concept && concept !== chapter ? concept : '' };
}
