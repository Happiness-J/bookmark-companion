import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveSummaryEvidence } from '../src/summary-evidence.js';

test('page text is the basis and the quote is its verbatim opening', () => {
  const page = { status: 'ok', title: 'Example', description: 'A short description.', text: 'First sentence. Second sentence.' };
  assert.deepEqual(deriveSummaryEvidence(page), { basis: 'page-text', evidenceQuote: 'First sentence. Second sentence.' });
});

test('page description is the basis when no page text was fetched', () => {
  const page = { status: 'ok', title: 'Example', description: 'A short description.', text: '' };
  assert.deepEqual(deriveSummaryEvidence(page), { basis: 'page-description', evidenceQuote: 'A short description.' });
});

test('title-only evidence degrades to a title/URL inference with no quote', () => {
  assert.deepEqual(deriveSummaryEvidence({ status: 'ok', title: 'Example', description: '', text: '' }), { basis: 'title-url', evidenceQuote: '' });
});

test('failed or missing evidence degrades to a title/URL inference', () => {
  for (const page of [
    null, undefined, {}, { status: 'network_error' }, { status: 'timeout' },
    { status: 'not_found' }, { status: 'ok', text: 42, description: null },
  ]) {
    assert.deepEqual(deriveSummaryEvidence(page), { basis: 'title-url', evidenceQuote: '' }, JSON.stringify(page));
  }
});

test('quotes are trimmed and capped so the stored metadata stays small', () => {
  const longText = `  ${'x'.repeat(200)}  `;
  const result = deriveSummaryEvidence({ status: 'ok', title: '', description: '', text: longText });
  assert.equal(result.basis, 'page-text');
  assert.equal(result.evidenceQuote.length, 140);
  assert.equal(result.evidenceQuote, 'x'.repeat(140));
  const longDescription = 'y'.repeat(300);
  assert.equal(deriveSummaryEvidence({ status: 'ok', title: '', description: longDescription, text: ' ' }).evidenceQuote.length, 140);
});

test('page text wins over the description when both were fetched', () => {
  const page = { status: 'ok', title: 'T', description: 'Desc.', text: 'Body.' };
  assert.equal(deriveSummaryEvidence(page).basis, 'page-text');
});

test('non-object evidence degrades to a title/URL inference', () => {
  for (const page of ['text', 42, true, [], () => {}]) {
    assert.deepEqual(deriveSummaryEvidence(page), { basis: 'title-url', evidenceQuote: '' }, typeof page);
  }
});

test('whitespace-only text and description degrade instead of quoting blanks', () => {
  assert.deepEqual(
    deriveSummaryEvidence({ status: 'ok', text: '   ', description: '  ' }),
    { basis: 'title-url', evidenceQuote: '' });
  assert.deepEqual(
    deriveSummaryEvidence({ status: 'ok', text: '  ', description: '  Real description.  ' }),
    { basis: 'page-description', evidenceQuote: 'Real description.' });
});

test('a non-string text falls back to the description; a non-string description falls back', () => {
  assert.deepEqual(
    deriveSummaryEvidence({ status: 'ok', text: 42, description: 'Desc.' }),
    { basis: 'page-description', evidenceQuote: 'Desc.' });
  assert.deepEqual(
    deriveSummaryEvidence({ status: 'ok', text: '', description: 42 }),
    { basis: 'title-url', evidenceQuote: '' });
  assert.deepEqual(
    deriveSummaryEvidence({ status: 'ok', text: null, description: null }),
    { basis: 'title-url', evidenceQuote: '' });
});

test('quotes at exactly the cap are kept whole; quotes are trimmed before capping', () => {
  const exact = 'z'.repeat(140);
  assert.deepEqual(
    deriveSummaryEvidence({ status: 'ok', text: exact, description: '' }),
    { basis: 'page-text', evidenceQuote: exact });
  assert.equal(
    deriveSummaryEvidence({ status: 'ok', text: 'z'.repeat(141), description: '' }).evidenceQuote.length, 140);
  assert.equal(
    deriveSummaryEvidence({ status: 'ok', text: '', description: 'y'.repeat(140) }).evidenceQuote, 'y'.repeat(140));
  assert.equal(
    deriveSummaryEvidence({ status: 'ok', text: '  Hello world.  ', description: '' }).evidenceQuote, 'Hello world.');
});
