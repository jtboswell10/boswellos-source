// BoswellOS connectors (AGPL-3.0).
// Plain text out of an attached file. Pure functions: no database, no storage.
// PDF uses unpdf, .docx uses mammoth, .xlsx is read straight from the zip
// (shared strings, inline strings and plain numbers), .txt and .md as UTF-8.
import JSZip = require('jszip');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const mammoth = require('mammoth');

/** Stored text per file is capped here (characters). */
export const MAX_TEXT_CHARS = 1_000_000;
/** Input size caps, checked before any parsing (bytes). */
export const MAX_INPUT_BYTES: Record<string, number> = {
  '.pdf': 50 * 1024 * 1024,
  '.docx': 30 * 1024 * 1024,
  '.xlsx': 30 * 1024 * 1024,
  '.txt': 5 * 1024 * 1024,
  '.md': 5 * 1024 * 1024,
  '.markdown': 5 * 1024 * 1024,
};
/** All inflated bytes of one zip file, summed. */
export const MAX_INFLATED_TOTAL = 50 * 1024 * 1024;
/** One XML part that is scanned. */
export const MAX_XML_PART = 20 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 10_000;

/** code: too_large (input or inflated size over a cap), parse (anything else). */
export class ExtractError extends Error {
  constructor(
    readonly code: 'too_large' | 'parse',
    message: string,
  ) {
    super(message);
    this.name = 'ExtractError';
  }
}

export const INDEXABLE_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.xlsx',
  '.txt',
  '.md',
  '.markdown',
];

export function isIndexableExtension(ext: string | null | undefined): boolean {
  return INDEXABLE_EXTENSIONS.includes((ext ?? '').toLowerCase());
}

/** Postgres text cannot hold NUL; collapse blanks and blank lines, trim, cap. Linear. */
export function cleanText(raw: string): string {
  const lines = raw
    .replace(/\u0000/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v ]+/g, ' ')
    .split('\n');
  const out: string[] = [];
  let size = 0;
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    out.push(t);
    size += t.length + 1;
    if (size > MAX_TEXT_CHARS + 1) break;
  }
  const cleaned = out.join('\n');
  return cleaned.length > MAX_TEXT_CHARS
    ? cleaned.slice(0, MAX_TEXT_CHARS)
    : cleaned;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeXmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, g: string) => {
    if (g[0] === '#') {
      const code =
        g[1] === 'x' || g[1] === 'X'
          ? parseInt(g.slice(2), 16)
          : parseInt(g.slice(1), 10);
      try {
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      } catch {
        return m;
      }
    }
    return ENTITIES[g.toLowerCase()] ?? m;
  });
}

// ---------------------------------------------------------------- XML scan
// A linear scanner built on indexOf. Every search moves forward only, and a
// missing closing tag ends the scan, so no input can make it backtrack.

export interface XmlElement {
  /** Text between the start tag's `>` and the closing tag ('' if self-closed). */
  inner: string;
  /** The start tag text, `<c r="A1" t="s">`. */
  start: string;
}

function isNameEnd(ch: string | undefined): boolean {
  return ch === ' ' || ch === '>' || ch === '/' || ch === '\t' || ch === '\n' || ch === '\r';
}

/** Elements named `tag`, in order. Does not handle same-name nesting (none of our tags nest). */
export function* xmlElements(xml: string, tag: string): Generator<XmlElement> {
  const open = '<' + tag;
  const close = '</' + tag + '>';
  let pos = 0;
  for (;;) {
    const at = xml.indexOf(open, pos);
    if (at < 0) return;
    if (!isNameEnd(xml[at + open.length])) {
      pos = at + open.length;
      continue;
    }
    const gt = xml.indexOf('>', at + open.length);
    if (gt < 0) return;
    const start = xml.slice(at, gt + 1);
    if (xml[gt - 1] === '/') {
      yield { inner: '', start };
      pos = gt + 1;
      continue;
    }
    const end = xml.indexOf(close, gt + 1);
    if (end < 0) return;
    yield { inner: xml.slice(gt + 1, end), start };
    pos = end + close.length;
  }
}

export function xmlAttr(startTag: string, name: string): string | undefined {
  const key = ' ' + name + '="';
  const i = startTag.indexOf(key);
  if (i < 0) return undefined;
  const from = i + key.length;
  const j = startTag.indexOf('"', from);
  return j < 0 ? undefined : startTag.slice(from, j);
}

function textRuns(xml: string): string {
  const out: string[] = [];
  for (const t of xmlElements(xml, 't')) out.push(decodeXmlEntities(t.inner));
  return out.join('');
}

// ------------------------------------------------------------ zip handling

/** Inflate one entry, aborting as soon as the real output passes `max` bytes. */
function inflateBounded(
  entry: JSZip.JSZipObject,
  max: number,
  keep: boolean,
): Promise<{ size: number; data: Buffer }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const helper = (entry as any).internalStream('uint8array');
    helper
      .on('data', (chunk: Uint8Array) => {
        if (done) return;
        size += chunk.length;
        if (size > max) {
          done = true;
          helper.pause();
          reject(new ExtractError('too_large', 'zip entry inflates past the limit'));
          return;
        }
        if (keep) chunks.push(Buffer.from(chunk));
      })
      .on('error', (e: Error) => {
        if (!done) {
          done = true;
          reject(new ExtractError('parse', e?.message ?? 'zip error'));
        }
      })
      .on('end', () => {
        if (!done) {
          done = true;
          resolve({ size, data: keep ? Buffer.concat(chunks) : Buffer.alloc(0) });
        }
      })
      .resume();
  });
}

async function openZip(buffer: Buffer): Promise<JSZip> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (e) {
    throw new ExtractError('parse', (e as Error)?.message ?? 'not a zip');
  }
  if (Object.keys(zip.files).length > MAX_ZIP_ENTRIES) {
    throw new ExtractError('too_large', 'zip has too many entries');
  }
  return zip;
}

/** Inflate every entry under the total limit, keeping nothing. Declared sizes are not trusted. */
async function assertInflatesWithin(zip: JSZip, total: number): Promise<void> {
  let left = total;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    left -= (await inflateBounded(entry, left, false)).size;
  }
}

export async function extractXlsx(buffer: Buffer): Promise<string> {
  const zip = await openZip(buffer);
  const budget = { left: MAX_INFLATED_TOTAL };
  const part = async (name: string): Promise<string | null> => {
    const entry = zip.file(name);
    if (!entry) return null;
    const { size, data } = await inflateBounded(entry, Math.min(MAX_XML_PART, budget.left), true);
    budget.left -= size;
    return data.toString('utf8');
  };

  const parts: string[] = [];
  let size = 0;
  const push = (s: string) => {
    if (!s || size > MAX_TEXT_CHARS) return;
    parts.push(s);
    size += s.length + 1;
  };

  const workbook = await part('xl/workbook.xml');
  if (workbook) {
    for (const sh of xmlElements(workbook, 'sheet')) {
      const n = xmlAttr(sh.start, 'name');
      if (n) push(decodeXmlEntities(n));
    }
  }
  const shared = await part('xl/sharedStrings.xml');
  if (shared) for (const si of xmlElements(shared, 'si')) push(textRuns(si.inner));

  const sheetNames = Object.keys(zip.files)
    .filter((n) => /^xl\/worksheets\/[^/]+\.xml$/i.test(n))
    .sort();
  for (const name of sheetNames) {
    if (size > MAX_TEXT_CHARS) break;
    const xml = await part(name);
    if (!xml) continue;
    for (const c of xmlElements(xml, 'c')) {
      const type = xmlAttr(c.start, 't');
      if (type === 'inlineStr') push(textRuns(c.inner));
      else if (!type || type === 'n' || type === 'str') {
        for (const v of xmlElements(c.inner, 'v')) {
          push(type === 'str' ? decodeXmlEntities(v.inner) : v.inner);
          break;
        }
      }
      // t="s" points into the shared strings, which are already in
      if (size > MAX_TEXT_CHARS) break;
    }
  }
  return parts.join('\n');
}

// PDF text comes from unpdf, a current pdf.js build that is ESM-only. The server
// compiles to CommonJS, where TypeScript would turn import() into require(), so
// the import goes through Function and stays a real dynamic import. That only
// works in a plain Node thread, which is where extraction runs (the worker);
// Jest's module system cannot run it, so PDF tests go through the worker.
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const dynImport = new Function('s', 'return import(s)') as (s: string) => Promise<any>;
const MAX_PDF_PAGES = 500;

async function extractPdf(buffer: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await dynImport('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  try {
    if (pdf.numPages > MAX_PDF_PAGES) {
      // read the first MAX_PDF_PAGES pages only
      const parts: string[] = [];
      for (let i = 1; i <= MAX_PDF_PAGES; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        parts.push(content.items.map((it: any) => it.str ?? '').join(' '));
      }
      return parts.join('\n');
    }
    const { text } = await extractText(pdf, { mergePages: true });
    return String(text ?? '');
  } finally {
    await pdf.destroy?.();
  }
}

async function extractDocx(buffer: Buffer): Promise<string> {
  const zip = await openZip(buffer);
  await assertInflatesWithin(zip, MAX_INFLATED_TOTAL);
  const res = await mammoth.extractRawText({ buffer });
  return String(res?.value ?? '');
}

function extractPlain(buffer: Buffer): string {
  // a text file with NUL bytes is binary under a wrong name
  if (buffer.subarray(0, 4096).includes(0)) {
    throw new ExtractError('parse', 'file is not text');
  }
  return buffer.toString('utf8').replace(/^﻿/, '');
}

/**
 * Text of one file, cleaned and capped at MAX_TEXT_CHARS. Throws ExtractError
 * (too_large or parse) or a parser's own error; the caller logs the attachment
 * id and moves on. An empty string means the file parsed but holds no text.
 * Runs in a worker thread in production (see extract-runner.ts).
 */
export async function extractAttachmentText(
  buffer: Buffer,
  ext: string,
): Promise<string> {
  const e = ext.toLowerCase();
  const cap = MAX_INPUT_BYTES[e];
  if (cap === undefined) throw new ExtractError('parse', `unsupported file type ${e}`);
  if (buffer.length > cap) throw new ExtractError('too_large', 'file too large to read');
  let raw: string;
  switch (e) {
    case '.pdf':
      raw = await extractPdf(buffer);
      break;
    case '.docx':
      raw = await extractDocx(buffer);
      break;
    case '.xlsx':
      raw = await extractXlsx(buffer);
      break;
    default:
      raw = extractPlain(buffer);
  }
  return cleanText(raw);
}
