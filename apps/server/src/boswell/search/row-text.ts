// BoswellOS connectors (AGPL-3.0).
// The text of a database row, and snippets for search results. Pure.
//
// The SQL side (migration 20261208T000000) indexes the string and number values
// of `cells` with jsonb_to_tsvector. This file is the same idea in code, used
// to cut a snippet out of a row that matched. Select and multi-select cells
// hold option ids, which are not words; they are left out here (option names
// are not resolved: see the report).


/** Text values of a row's cells, in cell order, one per line. */
export function rowSearchText(cells: unknown): string {
  if (!cells || typeof cells !== 'object' || Array.isArray(cells)) return '';
  const out: string[] = [];
  for (const value of Object.values(cells as Record<string, unknown>)) {
    collect(value, out);
  }
  return out.join('\n');
}

function collect(value: unknown, out: string[]) {
  if (typeof value === 'string') {
    const s = value.trim();
    if (s) out.push(s);
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    out.push(String(value));
  } else if (Array.isArray(value)) {
    for (const v of value) collect(v, out);
  }
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Words of a search query: letters and digits only, lowercase, no repeats. */
export function queryTerms(query: string): string[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words)].filter((w) => w.length > 0);
}

/**
 * A short HTML snippet around the first hit of any query word, with the hits
 * wrapped in <b>. Text is escaped first. Empty when nothing matches.
 */
export function highlightSnippet(
  text: string,
  query: string,
  width = 140,
): string {
  const terms = queryTerms(query);
  if (!text || terms.length === 0) return '';
  const flat = text.replace(/\s+/g, ' ');
  const lower = flat.toLowerCase();
  let first = -1;
  for (const t of terms) {
    const i = lower.indexOf(t);
    if (i >= 0 && (first < 0 || i < first)) first = i;
  }
  if (first < 0) return '';
  const start = Math.max(0, first - Math.floor(width / 3));
  const end = Math.min(flat.length, start + width);
  const piece = flat.slice(start, end);
  const lowerPiece = piece.toLowerCase();
  // mark every hit inside the window, longest words first, no overlaps
  const marks: Array<[number, number]> = [];
  for (const t of [...terms].sort((a, b) => b.length - a.length)) {
    let from = 0;
    for (;;) {
      const i = lowerPiece.indexOf(t, from);
      if (i < 0) break;
      if (!marks.some(([s, e]) => i < e && i + t.length > s)) {
        marks.push([i, i + t.length]);
      }
      from = i + t.length;
    }
  }
  marks.sort((a, b) => a[0] - b[0]);
  let html = '';
  let cursor = 0;
  for (const [s, e] of marks) {
    html += escapeHtml(piece.slice(cursor, s)) + '<b>' + escapeHtml(piece.slice(s, e)) + '</b>';
    cursor = e;
  }
  html += escapeHtml(piece.slice(cursor));
  return (start > 0 ? '... ' : '') + html + (end < flat.length ? ' ...' : '');
}

