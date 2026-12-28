// Shared result helpers for the BoswellOS MCP tools (AGPL-3.0).
import { DocmostError } from './docmost.js';
import { TableError } from './tables.js';

export type ToolResult = {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
};

export const ok = (value: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
});

export const fail = (message: string): ToolResult => ({
  content: [{ type: 'text', text: message }],
  isError: true,
});

export function wrap<A>(fn: (args: A) => Promise<unknown>) {
  return async (args: A): Promise<ToolResult> => {
    try {
      const out = await fn(args);
      return (out as ToolResult)?.isError ? (out as ToolResult) : ok(out);
    } catch (err) {
      if (err instanceof TableError) return fail(err.message);
      if (err instanceof DocmostError) {
        const hint =
          err.status === 403
            ? ' (this bot key is not allowed to do that)'
            : err.status === 401
              ? ' (the bot key is missing, revoked or expired)'
              : '';
        return fail(`Docmost refused: ${err.message}${hint}`);
      }
      return fail(`Error: ${(err as Error)?.message ?? String(err)}`);
    }
  };
}
