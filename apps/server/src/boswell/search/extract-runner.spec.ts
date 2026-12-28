// BoswellOS connectors (AGPL-3.0).
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ExtractAbortedError, extractIsolated } from './extract-runner';
import { ExtractError } from './attachment-text';
import { makePdf } from './pdf-fixture';

const tmp = mkdtempSync(join(tmpdir(), 'bos-worker-'));
const js = (name: string, code: string) => {
  const f = join(tmp, name);
  writeFileSync(f, code);
  return f;
};

/** Counts timer ticks on the main thread while `p` runs. */
async function withTicks<T>(p: Promise<T>) {
  let ticks = 0;
  const iv = setInterval(() => ticks++, 25);
  try {
    return { result: await p.then((v) => ({ v }), (e) => ({ e })), ticks };
  } finally {
    clearInterval(iv);
  }
}

describe('extractIsolated (worker thread)', () => {
  it('extracts text through the real worker file', async () => {
    expect(await extractIsolated(Buffer.from('hello  quillnorb\n\n\nworld'), '.txt')).toBe('hello quillnorb\nworld');
  }, 30000);

  // PDF runs only in a plain Node thread (unpdf is ESM, loaded by dynamic import),
  // so these go through the real worker, not Jest's module system.
  it('reads a small PDF written by a real generator (Ghostscript, made-up words)', async () => {
    const gs = readFileSync(join(__dirname, 'fixtures', 'gs-small.pdf'));
    expect(gs.length).toBeLessThan(4096);
    expect(await extractIsolated(gs, '.pdf')).toContain('Frobnicate the quillnorb gadget');
  }, 30000);

  it('reads a hand-built PDF whose table offsets match its bytes', async () => {
    const pdf = makePdf('hello quillnorb world');
    const s = pdf.toString('latin1');
    const offs = [...s.matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    offs.forEach((o, i) => expect(s.slice(o, o + 8)).toBe(`${i + 1} 0 obj\n`));
    expect(Number(/startxref\n(\d+)/.exec(s)![1])).toBe(s.indexOf('xref\n0 '));
    expect(await extractIsolated(pdf, '.pdf')).toContain('hello quillnorb world');
  }, 30000);

  it('a corrupt PDF is a parse error, not a crash', async () => {
    await expect(extractIsolated(Buffer.from('%PDF-1.4 garbage'), '.pdf')).rejects.toBeInstanceOf(ExtractError);
  }, 30000);

  it('the PDF size cap is answered before the parser loads', async () => {
    await expect(extractIsolated(Buffer.alloc(50 * 1024 * 1024 + 1), '.pdf')).rejects.toMatchObject({ code: 'too_large' });
  }, 30000);

  it('carries a parse error and a too-large error back as ExtractError', async () => {
    await expect(extractIsolated(Buffer.from('nope'), '.docx')).rejects.toBeInstanceOf(ExtractError);
    await expect(extractIsolated(Buffer.alloc(5 * 1024 * 1024 + 1, 97), '.txt')).rejects.toMatchObject({ code: 'too_large' });
  }, 30000);

  it('kills a looping worker at the timeout while the main thread stays responsive', async () => {
    const f = js('loop.js', 'while (true) {}');
    const t = Date.now();
    const { result, ticks } = await withTicks(extractIsolated(Buffer.from('x'), '.txt', { workerFile: f, timeoutMs: 600 }));
    const took = Date.now() - t;
    expect((result as any).e).toBeInstanceOf(ExtractAbortedError);
    expect((result as any).e.reason).toBe('timeout');
    expect(took).toBeGreaterThanOrEqual(550);
    expect(took).toBeLessThan(3000);
    expect(ticks).toBeGreaterThanOrEqual(10); // ~24 expected; a blocked main thread would give ~0
  });

  it('a worker that throws or exits is a crash, not a hang', async () => {
    const boom = js('boom.js', 'throw new Error("boom")');
    await expect(extractIsolated(Buffer.from('x'), '.txt', { workerFile: boom, timeoutMs: 5000 })).rejects.toMatchObject({ reason: 'crash' });
    const quit = js('quit.js', 'process.exit(3)');
    await expect(extractIsolated(Buffer.from('x'), '.txt', { workerFile: quit, timeoutMs: 5000 })).rejects.toMatchObject({ reason: 'crash' });
  });

  it('a worker that runs out of memory is stopped by the resource limit', async () => {
    const hog = js('hog.js', 'const a=[]; for(;;){ a.push(new Array(1e5).fill({x:1})); }');
    await expect(
      extractIsolated(Buffer.from('x'), '.txt', { workerFile: hog, timeoutMs: 20000, maxOldGenerationSizeMb: 24 }),
    ).rejects.toMatchObject({ reason: 'crash' });
  }, 30000);
});
