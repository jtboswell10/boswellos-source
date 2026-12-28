// BoswellOS AI panel (AGPL-3.0). Thin wrapper over the official Anthropic SDK
// so the chat loop can be exercised offline (BOSWELL_AI_FAKE=1) without
// spending API credit. The real client reads ANTHROPIC_API_KEY from the env.
import Anthropic from '@anthropic-ai/sdk';

export interface TurnParams {
  model: string;
  system: string;
  messages: Anthropic.MessageParam[];
  tools: Anthropic.Tool[];
  toolChoiceNone?: boolean;
  maxTokens: number;
}

export interface TurnHandle {
  onText(cb: (delta: string) => void): void;
  final(): Promise<Anthropic.Message>;
  abort(): void;
  /** Usage seen so far, for billing a turn that was cut off. */
  partialUsage(): Anthropic.Usage | undefined;
}

export interface LlmClient {
  readonly configured: boolean;
  startTurn(p: TurnParams): TurnHandle;
}

export class AnthropicLlmClient implements LlmClient {
  private client?: Anthropic;

  get configured() {
    return Boolean(process.env.ANTHROPIC_API_KEY);
  }

  private get sdk(): Anthropic {
    // Read lazily so a key added to the env is picked up on restart, and the
    // app still boots without one.
    this.client ??= new Anthropic({ maxRetries: 2, timeout: 120_000 });
    return this.client;
  }

  startTurn(p: TurnParams): TurnHandle {
    const stream = this.sdk.messages.stream({
      model: p.model,
      max_tokens: p.maxTokens,
      system: p.system,
      messages: p.messages,
      // Inline writing help sends no tools at all.
      ...(p.tools.length ? { tools: p.tools } : {}),
      ...(p.toolChoiceNone && p.tools.length ? { tool_choice: { type: 'none' as const } } : {}),
      // Family chat: low effort keeps replies quick and cheap.
      output_config: { effort: 'low' },
    });
    return {
      onText: (cb) => {
        stream.on('text', (delta) => cb(delta));
      },
      final: () => stream.finalMessage(),
      abort: () => stream.abort(),
      partialUsage: () => stream.currentMessage?.usage,
    };
  }
}

/**
 * Offline stand-in used only when BOSWELL_AI_FAKE=1 (dev and UI screenshots).
 * It streams a canned Markdown reply and, if the person's message contains
 * "search:<words>", calls search_pages first so the tool path can be checked.
 * A line like `db:query_database {"databaseId":"..."}` calls that tool with
 * that JSON input, so the database tools and proposals can be tested offline.
 */
export class FakeLlmClient implements LlmClient {
  readonly configured = true;

  startTurn(p: TurnParams): TurnHandle {
    let textCb: (d: string) => void = () => {};
    let aborted = false;
    const last = p.messages[p.messages.length - 1];
    const lastText = Array.isArray(last.content)
      ? last.content
          .map((b: any) => (b.type === 'text' ? b.text : b.type === 'tool_result' ? `[tool:${typeof b.content === 'string' ? b.content : ''}]` : ''))
          .join('\n')
      : String(last.content);
    const isToolResult = Array.isArray(last.content) && last.content.some((b: any) => b.type === 'tool_result');
    const canCall = !isToolResult && !p.toolChoiceNone && p.tools.length > 0;
    const search = canCall ? /search:([^\n]+)/.exec(lastText) : null;
    const dbCall = canCall ? /db:([a-z_]+) (\{[^\n]*\})/.exec(lastText) : null;
    let dbInput: unknown;
    try {
      dbInput = dbCall ? JSON.parse(dbCall[2]) : undefined;
    } catch {
      dbInput = undefined;
    }

    const usage: Anthropic.Usage = {
      input_tokens: Math.ceil(JSON.stringify(p.messages).length / 4) + 400,
      output_tokens: 60,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    } as Anthropic.Usage;

    const final = async (): Promise<Anthropic.Message> => {
      let content: any[];
      let stop: Anthropic.Message['stop_reason'] = 'end_turn';
      if (dbCall && dbInput !== undefined && p.tools.some((t) => t.name === dbCall[1])) {
        content = [{ type: 'tool_use', id: `toolu_fake_${Date.now()}`, name: dbCall[1], input: dbInput }];
        stop = 'tool_use';
      } else if (search) {
        content = [
          { type: 'tool_use', id: `toolu_fake_${Date.now()}`, name: 'search_pages', input: { query: search[1].trim() } },
        ];
        stop = 'tool_use';
      } else if (p.tools.length === 0) {
        // Inline writing help: echo a shortened version of the <text> block.
        const src = /<text>\n([\s\S]*?)\n<\/text>/.exec(lastText)?.[1] ?? '';
        const words = src.split(/\s+/).filter(Boolean);
        const reply = src
          ? `Offline rewrite: ${words.slice(0, Math.max(3, Math.ceil(words.length / 2))).join(' ')}`
          : 'Offline draft: **new text** written at the cursor.';
        for (const chunk of reply.match(/.{1,24}/gs) ?? []) {
          if (aborted) break;
          textCb(chunk);
          await new Promise((r) => setTimeout(r, 15));
        }
        content = [{ type: 'text', text: reply, citations: null }];
      } else {
        const reply = isToolResult
          ? `Here is what I found:\n\n${lastText.slice(0, 600)}`
          : `**Offline test reply.** You said:\n\n> ${lastText.split('\n').pop()?.slice(0, 200)}\n\n- Markdown works\n- So do lists`;
        for (const chunk of reply.match(/.{1,24}/gs) ?? []) {
          if (aborted) break;
          textCb(chunk);
          await new Promise((r) => setTimeout(r, 15));
        }
        content = [{ type: 'text', text: reply, citations: null }];
      }
      return {
        id: `msg_fake_${Date.now()}`,
        type: 'message',
        role: 'assistant',
        model: p.model,
        content,
        stop_reason: stop,
        stop_sequence: null,
        usage,
      } as unknown as Anthropic.Message;
    };

    return {
      onText: (cb) => {
        textCb = cb;
      },
      final,
      abort: () => {
        aborted = true;
      },
      partialUsage: () => usage,
    };
  }
}

export function createLlmClient(): LlmClient {
  return process.env.BOSWELL_AI_FAKE === '1' ? new FakeLlmClient() : new AnthropicLlmClient();
}
