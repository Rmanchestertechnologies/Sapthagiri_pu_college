const { normalizeDays, CHOICES } = require('../services/questionRepeat');

describe('question repeat rule', () => {
    test('only the offered choices are stored; anything else falls back to "never"', () => {
        expect(CHOICES).toEqual(['any', 30, 60, 90, 120, 'never']);
        expect(normalizeDays('any')).toBe('any');
        expect(normalizeDays('60')).toBe(60);
        expect(normalizeDays(90)).toBe(90);
        expect(normalizeDays('never')).toBe('never');
        expect(normalizeDays(45)).toBe('never');
        expect(normalizeDays(undefined)).toBe('never');
    });
});
