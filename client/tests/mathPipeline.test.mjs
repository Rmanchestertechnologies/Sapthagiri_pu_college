import test from 'node:test';
import assert from 'node:assert/strict';
import { processMathOnly } from '../src/utils/mathPipeline.js';

const R = String.raw;
const fellBack = (h) => h.includes('inline-math font-medium') || h.includes('katex-error');
const noPlaceholder = (h) => !h.includes('___MATH_BLOCK_');

test('a single unclosed $ no longer swallows the equations after it (real solution text)', () => {
    const t = R`We have
$$g(0)=4,\qquad g(5)=-\frac16.$$
By Lagrange's Mean Value Theorem, for some $c\in(0,5),
$$g'(c)=\frac{g(5)-g(0)}5$$
Hence
$$\frac{P+q}{Pq}=\frac56.$$`;
    const h = processMathOnly(t);
    assert.ok(!fellBack(h));
    assert.ok(noPlaceholder(h));
    assert.ok(!h.includes('$'));
    assert.equal((h.match(/class="katex"/g) || []).length, 4);
});

test('balanced maths is untouched by the repair', () => {
    const h = processMathOnly(R`If $x=1$ and $y=2$ then $$z=3$$ holds`);
    assert.equal((h.match(/class="katex"/g) || []).length, 3);
    assert.ok(!h.includes('$'));
});

test('maths typed without $ (powers and subscripts) is rendered', () => {
    for (const t of ['If y = 3^{x−1} + 3^{−x−1}, then', 'the term (−b)^{1/(n+1)} is', 'roots α and α^{n+1} = c/a', 'with y = (7 + 4√3)^{|x| − 8}', 'at x = (b/(2a))^{1/3}, so']) {
        const h = processMathOnly(t);
        assert.ok(h.includes('class="katex"'), t);
        assert.ok(!/\^\{/.test(h.replace(/<[^>]+>/g, '')), t);
        assert.ok(!fellBack(h), t);
    }
});

test('plain text with no maths is returned as it was', () => {
    assert.equal(processMathOnly('Which of the following is a prime number?'), 'Which of the following is a prime number?');
});

test('bare \\textit and an align* block render', () => {
    const a = processMathOnly(R`\textit{Haemophilus influenzae} is responsible for pneumonia`);
    assert.ok(a.includes('class="katex"') && !a.includes('\\textit'));
    const b = processMathOnly(R`Expand:
\begin{align*}
(\sec x+\tan x)^2 &= \sec^2 x + 2\sec x\tan x + \tan^2 x \\
&= 2\sec^2 x + 2\sec x\tan x - 1
\end{align*}
Done`);
    assert.ok(!fellBack(b));
    assert.ok(b.includes('class="katex'));
});

test('a bare command never swallows an already rendered equation', () => {
    const h = processMathOnly(R`so \int dx/$$x^2$$ + x`);
    assert.ok(noPlaceholder(h));
});

test('an option that is a bare formula (no $) is typeset whole, not only its first command', () => {
    const h = processMathOnly(String.raw`-\frac{x\sec x}{x\sin x+\cos x}+\tan x+c`);
    assert.ok(h.includes('class="katex"'));
    assert.ok(!/\tan/.test(h.replace(/<[^>]+>/g, '')));
    assert.equal((h.match(/class="katex"/g) || []).length, 1);
});

test('plain words with a unit command are not turned into a formula', () => {
    const h = processMathOnly(String.raw`The current is 0.49 \text{ A} in the wire`);
    assert.ok(h.startsWith('The current is'));
});

test('*Species name* becomes italic, maths asterisks stay as they are', async () => {
    const { tokenizeMarkdown } = await import('../src/utils/mathPipeline.js');
    assert.equal(tokenizeMarkdown('Who wrote *Species Plantarum* and'), 'Who wrote <em>Species Plantarum</em> and');
    assert.equal(tokenizeMarkdown('*Rhizobium* fixes nitrogen'), '<em>Rhizobium</em> fixes nitrogen');
    assert.equal(tokenizeMarkdown('Find 2*3*4'), 'Find 2*3*4');
    assert.equal(tokenizeMarkdown('a * b * c'), 'a * b * c');
    assert.equal(tokenizeMarkdown('$x*y*z$'), '$x*y*z$');
    assert.equal(tokenizeMarkdown('**bold** and *it*'), '<strong>bold</strong> and <em>it</em>');
    assert.equal(tokenizeMarkdown('A* and B* are excited states'), 'A* and B* are excited states');
});

// Reported 2026-12-16 (JEE Main 2026 PYQ, C-H bond enthalpy): a $$ line wider than the printed column was cut off behind a
// scroll bar ("... = Y kJ m"), and every $$ line had an empty line above and below it.
test('a display line wraps (no scroll bar) and leaves no empty lines around it', () => {
    const html = processMathOnly('Consider the following data :\n$$\n\\text{Enthalpy of sublimation of graphite} = Y\\ kJ\\,mol^{-1}\n$$\nThe bond enthalpy of C–H bond is given by :');
    assert.match(html, /class="katex-display math-wrap"/);
    assert.doesNotMatch(html, /katex-error/);
    assert.doesNotMatch(html, /\n/, 'no line break left around the display line');
    assert.match(html, /^Consider the following data :<span class="katex-display math-wrap">/);
    assert.match(html, /<\/span>The bond enthalpy/);
    assert.match(html, /−/, 'the minus of mol^-1 is there');
});

test('a display line KaTeX cannot set inline (\\tag) still renders in display mode', () => {
    const html = processMathOnly('$$x = 1 \\tag{1}$$');
    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /katex-display/);
});

test('a power after a bracket typed without $ is typeset ("rate = k[Y][Z]^{1/2}")', () => {
    const html = processMathOnly('The slow step sets the rate law: rate = k[Y][Z]^{1/2}. Doubling [Z] multiplies the rate.');
    assert.doesNotMatch(html.replace(/<span class="katex[\s\S]*<\/span>/g, ''), /\^\{/);
    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /Doubling \[Z\] multiplies/, 'a bracket with no power stays text');
});
