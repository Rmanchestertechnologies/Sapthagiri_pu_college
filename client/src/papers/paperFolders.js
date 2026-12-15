// How the papers list is arranged (pure, tested).

/** Today as YYYY-MM-DD in local time. */
export function today(now = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** 'over' = its exam date has passed; 'ready' = every question chosen; 'unfinished' = still being made. */
export function paperStatus(e, now = new Date()) {
    if (e.examDate && String(e.examDate).slice(0, 10) < today(now)) return 'over';
    return e.percent >= 100 ? 'ready' : 'unfinished';
}

/**
 * Newest first: papers still to come (or without a date) by when they were last worked on, newest at the top; papers
 * whose exam is over after them, the most recent exam first.
 */
export function sortForFolder(list, now = new Date()) {
    const t = (e) => new Date(e.updatedAt || 0).getTime() || 0;
    const live = list.filter(e => paperStatus(e, now) !== 'over').sort((a, b) => t(b) - t(a));
    const over = list.filter(e => paperStatus(e, now) === 'over').sort((a, b) => String(b.examDate).localeCompare(String(a.examDate)) || t(b) - t(a));
    return [...live, ...over];
}

/** The first subject that still has empty slots (where "Continue" takes the teacher), or null. */
export function firstOpenSubject(e) {
    return (e.subjects || []).find(s => (s.ids || []).length < (Number(s.count) || 0)) || null;
}
