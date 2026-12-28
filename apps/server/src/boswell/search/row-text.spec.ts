// BoswellOS connectors (AGPL-3.0).
import { escapeHtml, highlightSnippet, queryTerms, rowSearchText } from './row-text';

describe('rowSearchText', () => {
  it('takes strings, numbers and lists of strings; skips keys, booleans, nulls', () => {
    const cells = {
      colA: 'Ada Quokka',
      colB: 42,
      colC: true,
      colD: null,
      colE: ['red', ' ', 'blue'],
      colF: { nested: 'object is ignored' },
      colG: '   ',
    };
    expect(rowSearchText(cells)).toBe('Ada Quokka\n42\nred\nblue');
  });
  it('is empty for anything that is not a cell map', () => {
    for (const v of [null, undefined, 'x', 5, [], [['a']]]) expect(rowSearchText(v)).toBe('');
  });
});

describe('queryTerms / highlightSnippet', () => {
  it('splits a query into lowercase words once each', () => {
    expect(queryTerms('Zorblax, zorblax! 2026-gadget')).toEqual(['zorblax', '2026', 'gadget']);
  });
  it('wraps hits in <b>, escapes everything else, and trims long text', () => {
    const text = 'x'.repeat(200) + ' <script>alert(1)</script> Zorblax gadget ' + 'y'.repeat(200);
    const html = highlightSnippet(text, 'zorblax gadget');
    expect(html).toContain('<b>Zorblax</b> <b>gadget</b>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html.startsWith('... ')).toBe(true);
    expect(html.endsWith(' ...')).toBe(true);
  });
  it('is empty when no word is found', () => {
    expect(highlightSnippet('nothing here', 'zorblax')).toBe('');
    expect(highlightSnippet('', 'zorblax')).toBe('');
    expect(highlightSnippet('abc', '!!!')).toBe('');
  });
  it('escapeHtml covers the four characters', () => {
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });
});
