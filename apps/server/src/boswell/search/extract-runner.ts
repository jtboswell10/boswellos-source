// BoswellOS connectors (AGPL-3.0).
// Runs file extraction in a worker thread with a wall-clock timeout and memory
// limits, so one bad file cannot freeze or crash the server. On timeout or a
// dead worker the thread is terminated and ExtractAbortedError is thrown.
import { Worker } from 'node:worker_threads';
import * as path from 'node:path';
import { ExtractError } from './attachment-text';

export const EXTRACT_TIMEOUT_MS = 30_000;
export const EXTRACT_MAX_OLD_MB = 256;

export class ExtractAbortedError extends Error {
  constructor(readonly reason: 'timeout' | 'crash', message: string) {
    super(message);
    this.name = 'ExtractAbortedError';
  }
}

export interface RunnerOpts {
  timeoutMs?: number;
  maxOldGenerationSizeMb?: number;
  /** Test hook: a JavaScript worker file to run instead of the real one. */
  workerFile?: string;
}

function startWorker(
  file: string | undefined,
  data: { bytes: ArrayBuffer; ext: string },
  opts: RunnerOpts,
): Worker {
  const resourceLimits = {
    maxOldGenerationSizeMb: opts.maxOldGenerationSizeMb ?? EXTRACT_MAX_OLD_MB,
    maxYoungGenerationSizeMb: 32,
  };
  const target = file ?? path.join(__dirname, 'extract-worker' + path.extname(__filename));
  const transferList = [data.bytes];
  if (target.endsWith('.ts')) {
    // source run (tests, tsx): load the TypeScript file through ts-node
    const boot = `require('ts-node/register/transpile-only'); require(${JSON.stringify(target)});`;
    return new Worker(boot, { eval: true, workerData: data, transferList, resourceLimits });
  }
  return new Worker(target, { workerData: data, transferList, resourceLimits });
}

export function extractIsolated(
  buffer: Buffer,
  ext: string,
  opts: RunnerOpts = {},
): Promise<string> {
  const bytes = new Uint8Array(buffer).buffer as ArrayBuffer; // a copy we may transfer
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let worker: Worker;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker?.terminate();
      fn();
    };
    const timer = setTimeout(
      () => finish(() => reject(new ExtractAbortedError('timeout', 'extraction timed out'))),
      opts.timeoutMs ?? EXTRACT_TIMEOUT_MS,
    );
    try {
      worker = startWorker(opts.workerFile, { bytes, ext }, opts);
    } catch (e) {
      clearTimeout(timer);
      settled = true;
      return reject(new ExtractAbortedError('crash', `worker did not start: ${(e as Error)?.message}`));
    }
    worker.on('message', (m: any) =>
      finish(() =>
        m?.ok
          ? resolve(String(m.text ?? ''))
          : reject(new ExtractError(m?.code === 'too_large' ? 'too_large' : 'parse', String(m?.message ?? 'parse failed'))),
      ),
    );
    worker.on('error', (e: Error) =>
      finish(() => reject(new ExtractAbortedError('crash', `worker died: ${String(e?.message).slice(0, 120)}`))),
    );
    worker.on('exit', (code) =>
      finish(() => reject(new ExtractAbortedError('crash', `worker exited (${code}) without an answer`))),
    );
  });
}
