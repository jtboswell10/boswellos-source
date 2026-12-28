// BoswellOS inline writing help (AGPL-3.0). One streamed rewrite per request,
// no chat history. Shares the panel's model list, caps and usage ledger.
import { Injectable, Logger } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import { User } from '@docmost/db/types/entity.types';
import { AI_MODELS, AiModelKey, DEFAULT_MODEL } from './ai-pricing.config';
import { AiBudgetService, AiCapReachedError } from './ai-budget.service';
import { AiToolsService } from './ai-tools.service';
import { createLlmClient, LlmClient } from './ai-llm.client';
import {
  buildWritePrompt,
  WriteAction,
  WritePromptError,
  WriteTone,
} from './ai-write.prompts';

const MAX_TOKENS = 4000;

export type Emit = (event: string, data: unknown) => void;

export interface WriteRequest {
  action: WriteAction;
  text?: string;
  context?: string;
  instruction?: string;
  tone?: WriteTone;
  language?: string;
  pageId?: string;
  model?: AiModelKey;
}

@Injectable()
export class AiWriteService {
  private readonly logger = new Logger('BoswellAiWrite');
  private llm: LlmClient = createLlmClient();

  constructor(
    private readonly budget: AiBudgetService,
    private readonly tools: AiToolsService,
  ) {}

  /** For tests. */
  setLlmClient(llm: LlmClient) {
    this.llm = llm;
  }

  async run(user: User, req: WriteRequest, emit: Emit, signal: AbortSignal) {
    const modelKey: AiModelKey = req.model && AI_MODELS[req.model] ? req.model : DEFAULT_MODEL;
    const model = AI_MODELS[modelKey].id;

    if (!this.llm.configured) {
      emit('error', { code: 'not_configured', message: 'AI is not set up on this server yet (no API key).' });
      return;
    }
    // Caps first, before anything is sent. Same message as the panel.
    try {
      await this.budget.assertCanSpend(user.workspaceId, user.id);
    } catch (err) {
      if (err instanceof AiCapReachedError) {
        emit('error', { code: 'cap_reached', scope: err.scope, message: err.message, resetsAt: err.resetsAt.toISOString() });
        return;
      }
      throw err;
    }

    // The page is read as this person, only for context. If they cannot open
    // it, it is silently left out.
    let pageTitle: string | undefined;
    let pageMarkdown: string | undefined;
    if (req.pageId) {
      const page = await this.tools.viewablePage(req.pageId, user);
      if (page) {
        pageTitle = page.title || 'Untitled';
        pageMarkdown = this.tools.pageMarkdown(page).markdown;
      }
    }

    let prompt;
    try {
      prompt = buildWritePrompt({ ...req, pageTitle, pageMarkdown });
    } catch (err) {
      if (err instanceof WritePromptError) {
        emit('error', { code: 'bad_request', message: err.message });
        return;
      }
      throw err;
    }

    const handle = this.llm.startTurn({
      model,
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
      tools: [],
      maxTokens: MAX_TOKENS,
    });
    const onAbort = () => handle.abort();
    signal.addEventListener('abort', onAbort);
    handle.onText((delta) => emit('text', { delta }));

    let message: Anthropic.Message;
    try {
      message = await handle.final();
    } catch (err) {
      const partial = handle.partialUsage();
      if (partial) await this.recordUsage(user, model, partial);
      if (signal.aborted) return;
      this.logger.warn(`model call failed: ${(err as any)?.status ?? ''} ${(err as Error)?.message}`);
      emit('error', { code: 'model_error', message: 'The AI service had a problem. Please try again in a moment.' });
      return;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }

    const costUsd = await this.recordUsage(user, model, message.usage);
    if (message.stop_reason === 'refusal') {
      emit('error', { code: 'refusal', message: "I can't help with that one." });
      return;
    }
    const usage = await this.budget.myUsage(user.workspaceId, user.id);
    emit('done', { costUsd, usage, truncated: message.stop_reason === 'max_tokens' });
  }

  private recordUsage(user: User, model: string, u: Anthropic.Usage) {
    return this.budget.record({
      workspaceId: user.workspaceId,
      userId: user.id,
      chatId: null,
      model,
      usage: {
        inputTokens: u.input_tokens ?? 0,
        outputTokens: u.output_tokens ?? 0,
        cacheReadTokens: u.cache_read_input_tokens ?? 0,
        cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      },
    });
  }
}
