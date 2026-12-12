// A long worked solution is printed in pieces, so it can continue in the next column or on the next page instead of being
// shrunk or cut off. Pieces are cut only at line breaks that are outside maths ($...$, $$...$$, \begin...\end). Pure (tested).

/** True when every maths opening in the text is closed. */
export function mathBalanced(text) {
    const s = String(text || '');
    const display = (s.match(/\$\$/g) || []).length;
    const inline = (s.replace(/\$\$/g, '').match(/(^|[^\\])\$/g) || []).length;
    const begins = (s.match(/\\begin\{/g) || []).length;
    const ends = (s.match(/\\end\{/g) || []).length;
    return display % 2 === 0 && inline % 2 === 0 && begins === ends;
}

/**
 * Splits a solution into pieces of about `maxChars` characters or `maxLines` lines. Short solutions stay one piece.
 * Joining the pieces with "\n" gives back the solution (apart from blank lines at the start and end).
 */
export function splitSolution(text, { maxChars = 420, maxLines = 9 } = {}) {
    const clean = String(text || '').replace(/\r\n/g, '\n').replace(/^\s*\n+|\n+\s*$/g, '');
    if (!clean.trim()) return [];
    const lines = clean.split('\n');
    const parts = [];
    let cur = [];
    let len = 0;
    for (const line of lines) {
        cur.push(line);
        len += line.length + 1;
        if ((len >= maxChars || cur.length >= maxLines) && mathBalanced(cur.join('\n'))) {
            parts.push(cur.join('\n'));
            cur = [];
            len = 0;
        }
    }
    if (cur.length) parts.push(cur.join('\n'));
    // a last piece of one short line reads better with the piece before it
    if (parts.length > 1 && parts[parts.length - 1].length < 60 && !parts[parts.length - 1].includes('\n')) {
        const tail = parts.pop();
        parts[parts.length - 1] += `\n${tail}`;
    }
    return parts.map(p => p.replace(/^\n+|\n+$/g, '')).filter(p => p.trim());
}
