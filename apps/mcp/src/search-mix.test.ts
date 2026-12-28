import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixSearchItems } from './search-mix.js';

const p = (n: number) => ({ kind: 'page', n });
const a = (n: number) => ({ kind: 'attachment', n });
const r = (n: number) => ({ kind: 'row', n });

test('a full page of pages no longer cuts off file and row hits', () => {
  const items = [...Array.from({ length: 9 }, (_, i) => p(i)), a(1), r(1)];
  const out = mixSearchItems(items, 9);
  assert.equal(out.length, 9);
  assert.ok(out.some((i) => i.kind === 'attachment'));
  assert.ok(out.some((i) => i.kind === 'row'));
  assert.deepEqual(out.filter((i) => i.kind === 'page').map((i) => i.n), [0, 1, 2, 3, 4, 5, 6]);
});

test('server order is kept, and at most a third is reserved', () => {
  const items = [p(0), a(1), p(1), a(2), a(3), a(4), p(2), p(3)];
  const out = mixSearchItems(items, 6);
  assert.equal(out.length, 6);
  assert.deepEqual(out, [p(0), a(1), p(1), a(2), p(2), p(3)].map((x) => items.find((i) => i.kind === x.kind && i.n === x.n)));
});

test('no extras, or under the limit: plain slice or untouched', () => {
  const pages = Array.from({ length: 5 }, (_, i) => p(i));
  assert.deepEqual(mixSearchItems(pages, 3), pages.slice(0, 3));
  assert.equal(mixSearchItems([p(1), a(1)], 10).length, 2);
});

test('only extras: fills the limit with them', () => {
  const items = Array.from({ length: 6 }, (_, i) => a(i));
  assert.equal(mixSearchItems(items, 4).length, 4);
});
