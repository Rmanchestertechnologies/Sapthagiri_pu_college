import test from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import { braceIonCharges, freeSumSigns, normalizeEquation, ensureMathDelimiters } from '../src/utils/mathNormalize.js';

const R = String.raw;
const render = (m) => katex.renderToString(normalizeEquation(m), { output: 'html', throwOnError: true });

// Real snippets from the question bank that used to fail to render
test('an equation number (\\tag) inside inline maths renders', () => {
    const html = render(R`2f(x)+f(1-x)=x^2.\tag{1}`);
    assert.ok(!html.includes('katex-error'));
    assert.match(html, /class="mord text"><span class="mord">1<\/span><\/span><span class="mclose">\)/); // "(1)" at the end
});

test('a command inside \\text{} (\\text{ \\mu T}) renders as a symbol, not an error', () => {
    const html = render(R`24\text{ \mu T}`);
    assert.ok(html.includes('μ'));
    assert.ok(!html.includes('katex-error'));
});

test('plain \\text{} and unicode symbols are left alone', () => {
    assert.doesNotThrow(() => render(R`5\text{ m/s}`));
    assert.doesNotThrow(() => render('√2 × 3 ° '));
    assert.equal(normalizeEquation(R`5\text{ m/s}`), R`5\text{ m/s}`);
});

test('roots, fractions, left/right and arrows all render without errors', () => {
    for (const m of [R`\frac{P}{\sqrt3}`, R`\sqrt3P`, R`20\sqrt{2}`, R`\left(1-\frac{1}{n^2}\right)`, R`\sqrt{1-\frac{1}{n^2}}`, R`\xrightarrow{\Delta}`, R`\begin{vmatrix}a&b\\c&d\end{vmatrix}`, R`\lim_{x\to0}\frac{\sin x}{x}`]) {
        assert.doesNotThrow(() => render(m), m);
    }
});

// A matrix written inside $$ ... $$ used to be wrapped a second time, which nested the delimiters and printed raw text
test('a matrix already inside $$...$$ is left exactly as written', () => {
    const src = R`Let $$f(x)=\begin{vmatrix}a&1\\a&b\end{vmatrix},\qquad x\ne0.$$ Then`;
    assert.equal(ensureMathDelimiters(src), src);
});

test('a bare matrix outside any maths is still wrapped', () => {
    const out = ensureMathDelimiters(R`Find \begin{pmatrix}1&2\\3&4\end{pmatrix} now`);
    assert.ok(out.startsWith('Find $'));
    assert.ok(out.includes(R`\begin{pmatrix}`));
    assert.ok(!out.includes('$$$'));
});

test('text with several maths spans and one bare matrix keeps every span intact', () => {
    const out = ensureMathDelimiters(R`If $x=1$ and \begin{bmatrix}1\end{bmatrix} then $y=2$`);
    assert.ok(out.includes('$x=1$') && out.includes('$y=2$'));
});

// Reported 2026-12-19: "y = x^3+ax" printed with the plus inside the power, as if it were an ion's charge
test('a power followed by + or - stays a power; only an ion takes the sign as its charge', () => {
    for (const m of ['y=x^3+ax', 'A^2-4A+3I=0', 'p^2+2pq+q^2=1', 'x^2-1', 'x^2-y^2', 'd_{x^2-y^2}', R`\left(\frac{a}{b}\right)^2+y^4`, 'A^2+B^2', '(x-1)^2+(y-2)^2=4', R`sp^3-sp`, R`\eta^6-C_6H_6`, '2^n-1', 'n=2l^2+1']) {
        assert.equal(braceIonCharges(m), m, m);
    }
    assert.equal(braceIonCharges('Fe^2+'), 'Fe^{2+}');
    assert.equal(braceIonCharges('SO_4^2-'), 'SO_4^{2-}');
    assert.equal(braceIonCharges('[Fe(CN)_6]^4-'), '[Fe(CN)_6]^{4-}');
    assert.equal(braceIonCharges(R`Cu^2+ + 2e^- \to Cu`), R`Cu^{2+} + 2e^- \to Cu`);
    assert.equal(braceIonCharges('Cr_2O_7^2-+14H^+'), 'Cr_2O_7^{2-}+14H^+');
    assert.equal(braceIonCharges('Zn^2+(aq)'), 'Zn^{2+}(aq)');
});

test('a sum sign stored inside the power is taken out, an ion keeps its charge', () => {
    const out = { 'x^{2+}6x+25': 'x^{2}+6x+25', [R`[\ln(\tan x)]^{2+}C`]: R`[\ln(\tan x)]^{2}+C`, 'ax^{2+}bx': 'ax^{2}+bx', [R`\sigma_1^{2+}\sigma_2^2`]: R`\sigma_1^{2}+\sigma_2^2`, 'b^{2-}4ac': 'b^{2}-4ac', '(x-1)^{2+}1': '(x-1)^{2}+1', 'R^{2+}L^2': 'R^{2}+L^2', '2^{9-}1': '2^{9}-1' };
    Object.entries(out).forEach(([a, b]) => assert.equal(freeSumSigns(a), b));
    for (const ion of ['Fe^{2+}', 'Ca^{2+}SO_4^{2-}', 'Li^{7+}p', 'O_2^{2-}K', '[Cu(NH_3)_4]^{2+}SO_4', R`\text{Zn}^{2+}(aq)`, R`x^{2+}\to y`, 'x^{2+}']) assert.equal(freeSumSigns(ion), ion);
});
