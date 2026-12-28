import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkShrink, contentSize, docToText, textToCommentDoc } from './content.js';

const long = '# Title\n\n' + 'word '.repeat(60);

test('contentSize ignores whitespace', () => {
  assert.equal(contentSize(' a b\n c '), 3);
  assert.equal(contentSize(null), 0);
});

test('replace that keeps most of the page is allowed', () => {
  assert.equal(checkShrink(long, long + ' more', false).refused, false);
  assert.equal(checkShrink(long, long.slice(0, Math.ceil(long.length * 0.8)), false).refused, false);
});

test('replace that drops more than half is refused unless confirmed', () => {
  const r = checkShrink(long, 'tiny', false);
  assert.equal(r.refused, true);
  assert.ok(r.ratio < 0.5);
  assert.equal(checkShrink(long, 'tiny', true).refused, false);
});

test('small pages are not guarded', () => {
  assert.equal(checkShrink('hello world', '', false).refused, false);
});

test('comment text round-trips through ProseMirror JSON', () => {
  const doc = textToCommentDoc('First line\nsecond\n\nNew paragraph');
  assert.equal(doc.content.length, 2);
  assert.equal(docToText(JSON.stringify(doc)), 'First line\nsecond\nNew paragraph');
});
