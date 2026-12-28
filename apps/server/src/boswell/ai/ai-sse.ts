// BoswellOS AI (AGPL-3.0). Server-Sent Events over a hijacked Fastify reply,
// shared by the panel chat and the inline writing endpoint.
import type { FastifyReply } from 'fastify';

export interface SseStream {
  emit(event: string, data: unknown): void;
  signal: AbortSignal;
  end(): void;
}

export function openSse(res: FastifyReply): SseStream {
  res.hijack();
  const raw = res.raw;
  raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const controller = new AbortController();
  raw.on('close', () => {
    if (!raw.writableFinished) controller.abort();
  });
  const keepAlive = setInterval(() => {
    if (!raw.writableEnded) raw.write(': ping\n\n');
  }, 15_000);
  return {
    signal: controller.signal,
    emit(event, data) {
      if (raw.writableEnded) return;
      raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end() {
      clearInterval(keepAlive);
      if (!raw.writableEnded) raw.end();
    },
  };
}
