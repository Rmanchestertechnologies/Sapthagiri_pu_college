// Pictures stored inside question text: removed from the text in one pass (the old pattern took seconds on base64 pictures).
import test from 'node:test';
import assert from 'node:assert/strict';
import { removePictureMarkers, extractDiagramFromText } from '../src/components/question/parsing.js';

const IMG = /\{\{IMG::.*?\}\}/gi;

test('a picture inside a word joins the word again', () => {
    assert.equal(removePictureMarkers('The graph plo{{IMG::https://x/a.png}}ts the data.', IMG), 'The graph plots the data.');
});

test('a picture between words leaves the words apart', () => {
    assert.equal(removePictureMarkers('the sequence {{IMG::x}} and find X', IMG).replace(/\s+/g, ' '), 'the sequence and find X');
    assert.equal(removePictureMarkers('In {{IMG::x}} , the carbocation', IMG).replace(/\s+/g, ' '), 'In , the carbocation');
});

test('two pictures in one sentence keep the text between them', () => {
    assert.equal(removePictureMarkers('two {{IMG::a}} . and {{IMG::b}} end', IMG).replace(/\s+/g, ' '), 'two . and end');
});

test('markdown and html pictures too', () => {
    assert.equal(removePictureMarkers('A ball ![fig](https://x/b.png) is thrown.', /!\[.*?\]\(.*?\)/gi).replace(/\s+/g, ' '), 'A ball is thrown.');
    assert.equal(removePictureMarkers('A block <img src="https://x/c.png"> slides.', /<img[^>]*>/gi).replace(/\s+/g, ' '), 'A block slides.');
    assert.equal(removePictureMarkers('no picture here', IMG), 'no picture here');
});

test('a 300 KB base64 picture inside the text is handled in milliseconds', () => {
    const b64 = 'A'.repeat(300000);
    const text = `Consider the reaction sequence {{IMG::data:image/jpeg;base64,${b64}}} and find the product X.`;
    const t0 = Date.now();
    const { cleanText, diagramUrl } = extractDiagramFromText(text, null);
    const ms = Date.now() - t0;
    assert.ok(ms < 200, `took ${ms} ms`);
    assert.equal(cleanText, 'Consider the reaction sequence and find the product X.');
    assert.ok(diagramUrl.startsWith('data:image/jpeg;base64,AAAA'));
});
