// BoswellOS connectors (AGPL-3.0).
// Runs inside a worker thread: extracts the text of one file and posts it back.
// Started by extract-runner.ts, which kills it on timeout.
import { parentPort, workerData } from 'node:worker_threads';
import { extractAttachmentText, ExtractError } from './attachment-text';

(async () => {
  try {
    const { bytes, ext } = workerData as { bytes: ArrayBuffer; ext: string };
    const text = await extractAttachmentText(Buffer.from(bytes), ext);
    parentPort?.postMessage({ ok: true, text });
  } catch (err) {
    parentPort?.postMessage({
      ok: false,
      code: err instanceof ExtractError ? err.code : 'parse',
      message: String((err as Error)?.message ?? err).slice(0, 200),
    });
  }
})();
