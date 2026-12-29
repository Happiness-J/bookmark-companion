// Run directly with Node's built-in test runner; no browser or network required.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resultPopulationTotal } from '../src/library-count.js';

const all = [
  { id: 'n1', title: 'New one', url: 'https://new.example/1' },
  { id: 'n2', title: 'New two', url: 'https://new.example/2' },
  { id: 'o1', title: 'Old one', url: 'https://old.example/1' },
  { id: 'o2', title: 'Old two', url: 'https://old.example/2' }
];
const newOnlyIds = new Set(['n1', 'n2']);
const shelf = [all[0], all[2]]; // n1 (added) + o1 (not added)

test('no search keeps the whole library as the total', () => {
  assert.equal(resultPopulationTotal('', false, all, newOnlyIds, all.length), all.length);
});

test('searching every bookmark without the filter counts the whole library', () => {
  assert.equal(resultPopulationTotal('new', false, all, newOnlyIds, all.length), all.length);
});

test('searching one folder without the filter counts that folder', () => {
  assert.equal(resultPopulationTotal('new', false, shelf, newOnlyIds, all.length), shelf.length);
});

test('searching one folder with the filter counts the folder subset', () => {
  assert.equal(resultPopulationTotal('new', true, shelf, newOnlyIds, all.length), 1);
});

test('searching every bookmark with the filter counts the added subset, not the whole library', () => {
  // Regression: the search population is the added-since-access subset, not all
  // bookmarks. The old inline count reported all bookmarks here.
  assert.equal(resultPopulationTotal('new', true, all, newOnlyIds, all.length), 2);
  assert.notEqual(resultPopulationTotal('new', true, all, newOnlyIds, all.length), all.length);
});
