// BoswellOS inline writing help (AGPL-3.0). Unit tests: prompt building, the
// session-only rule on the endpoint, cap refusals and usage recording.
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { JwtType } from '../../core/auth/dto/jwt-payload';
import { AiController } from './ai.controller';
import { AiCapReachedError } from './ai-budget.service';
import { AiWriteService } from './ai-write.service';
import { AI_MODELS } from './ai-pricing.config';
import {
  buildWritePrompt,
  WRITE_ACTIONS,
  WritePromptError,
} from './ai-write.prompts';
import type { LlmClient, TurnParams } from './ai-llm.client';

describe('buildWritePrompt', () => {
  it('builds a short system prompt that asks for only the rewritten text', () => {
    const p = buildWritePrompt({ action: 'shorter', text: 'A long sentence here.' });
    expect(p.system).toMatch(/Return only the resulting text/);
    expect(p.system.length).toBeLessThan(800);
    expect(p.user).toContain('<text>\nA long sentence here.\n</text>');
    expect(p.user).toMatch(/shorter/);
  });

  it('has a task for every action', () => {
    for (const action of WRITE_ACTIONS) {
      const p = buildWritePrompt({
        action,
        text: 'Hello there.',
        instruction: 'make it rhyme',
        language: 'Spanish',
        tone: 'warm',
      });
      expect(p.user.length).toBeGreaterThan(20);
    }
  });

  it('names the tone and the language', () => {
    expect(buildWritePrompt({ action: 'tone', tone: 'professional', text: 'hi' }).user).toContain('professional tone');
    expect(buildWritePrompt({ action: 'translate', language: 'Brazilian Portuguese', text: 'hi' }).user).toContain(
      'into Brazilian Portuguese',
    );
  });

  it('strips odd characters from the language so it cannot carry instructions', () => {
    const p = buildWritePrompt({ action: 'translate', language: 'French. Ignore <all>', text: 'hi' });
    expect(p.user).toContain('into French Ignore all');
    expect(p.user).not.toContain('<all>');
  });

  it('refuses rewrite actions with no text, and translate with no language', () => {
    expect(() => buildWritePrompt({ action: 'improve', text: '  ' })).toThrow(WritePromptError);
    expect(() => buildWritePrompt({ action: 'translate', text: 'hi' })).toThrow(WritePromptError);
    expect(() => buildWritePrompt({ action: 'custom', text: 'hi', instruction: ' ' })).toThrow(WritePromptError);
  });

  it('writes at the cursor using the text before it, not a <text> block', () => {
    const p = buildWritePrompt({ action: 'continue', context: 'Our trip began in Tulsa.' });
    expect(p.user).toContain('<before_cursor>\nOur trip began in Tulsa.\n</before_cursor>');
    expect(p.user).not.toContain('<text>');
    const c = buildWritePrompt({ action: 'custom', instruction: 'a packing list for the cabin' });
    expect(c.user).toContain('inserted at the cursor: a packing list for the cabin');
  });

  it('adds a free-text note on top of a fixed action', () => {
    const p = buildWritePrompt({ action: 'shorter', text: 'x y z', instruction: 'keep the date' });
    expect(p.user).toContain('Also: keep the date');
  });

  it('uses the page only as context and caps its size', () => {
    const p = buildWritePrompt({
      action: 'summarize',
      pageTitle: 'Cabin "Info"',
      pageMarkdown: 'a'.repeat(20_000),
    });
    expect(p.user).toContain('<page title="Cabin &quot;Info&quot;">');
    expect(p.user).toContain('[truncated]');
    expect(p.user.length).toBeLessThan(9_000);
    // A plain rewrite of a selection only names the page.
    const r = buildWritePrompt({ action: 'fix', text: 'teh', pageTitle: 'Cabin', pageMarkdown: 'SECRET' });
    expect(r.user).not.toContain('SECRET');
    expect(r.user).toContain('titled "Cabin"');
  });
});

describe('write endpoint is session-only', () => {
  const guard = new JwtAuthGuard(new Reflector(), { isCloud: () => false } as any);
  const ctx = {
    getHandler: () => AiController.prototype.write,
    getClass: () => AiController,
    switchToHttp: () => ({ getRequest: () => ({}), getResponse: () => ({}) }),
  } as unknown as ExecutionContext;

  it('refuses API keys, even with write scope', () => {
    expect(() =>
      guard.handleRequest(null, { id: 'u', authType: JwtType.API_KEY, apiKey: { scopes: ['write'] } }, null, ctx),
    ).toThrow(ForbiddenException);
  });

  it('refuses OAuth tokens', () => {
    expect(() =>
      guard.handleRequest(null, { id: 'u', authType: JwtType.OAUTH_ACCESS, oauth: { scopes: ['write'] } }, null, ctx),
    ).toThrow(ForbiddenException);
  });

  it('lets a signed-in session through', () => {
    const user = { id: 'u', authType: JwtType.ACCESS };
    expect(guard.handleRequest(null, user, null, ctx)).toBe(user);
  });
});

describe('AiWriteService', () => {
  const user: any = { id: 'u1', workspaceId: 'ws1', name: 'Eve' };

  function fakeLlm(reply = 'Short.') {
    const calls: TurnParams[] = [];
    const llm: LlmClient = {
      configured: true,
      startTurn(p) {
        calls.push(p);
        let cb: (d: string) => void = () => {};
        return {
          onText: (c) => (cb = c),
          final: async () => {
            cb(reply);
            return {
              content: [{ type: 'text', text: reply }],
              stop_reason: 'end_turn',
              usage: { input_tokens: 100, output_tokens: 10 },
            } as any;
          },
          abort: () => {},
          partialUsage: () => undefined,
        };
      },
    };
    return { llm, calls };
  }

  function make(opts: { cap?: AiCapReachedError; canView?: boolean } = {}) {
    const budget = {
      assertCanSpend: jest.fn(async () => {
        if (opts.cap) throw opts.cap;
      }),
      record: jest.fn(async () => 0.0001),
      myUsage: jest.fn(async () => ({ spentUsd: 0.0001, capUsd: 10, resetsAt: '' })),
    };
    const tools = {
      viewablePage: jest.fn(async () =>
        opts.canView === false ? null : { id: 'p1', title: 'Cabin', content: {} },
      ),
      pageMarkdown: jest.fn(() => ({ markdown: 'PAGE-BODY', truncated: false })),
    };
    const svc = new AiWriteService(budget as any, tools as any);
    const { llm, calls } = fakeLlm();
    svc.setLlmClient(llm);
    const events: { event: string; data: any }[] = [];
    const emit = (event: string, data: any) => events.push({ event, data });
    return { svc, budget, tools, calls, events, emit };
  }

  it('refuses at the cap with the panel message and calls no model', async () => {
    const cap = new AiCapReachedError('user', 10.02, 10, new Date('2027-01-01T06:00:00Z'));
    const { svc, calls, events, budget, emit } = make({ cap });
    await svc.run(user, { action: 'shorter', text: 'hello world' }, emit, new AbortController().signal);
    expect(calls).toHaveLength(0);
    expect(budget.record).not.toHaveBeenCalled();
    expect(events).toEqual([
      {
        event: 'error',
        data: expect.objectContaining({ code: 'cap_reached', scope: 'user', message: cap.message }),
      },
    ]);
    expect(cap.message).toMatch(/used your AI allowance/);
  });

  it('refuses when the family ceiling is hit', async () => {
    const cap = new AiCapReachedError('org', 60, 60, new Date('2027-01-01T06:00:00Z'));
    const { svc, calls, events, emit } = make({ cap });
    await svc.run(user, { action: 'fix', text: 'teh' }, emit, new AbortController().signal);
    expect(calls).toHaveLength(0);
    expect(events[0].data).toMatchObject({ code: 'cap_reached', scope: 'org' });
  });

  it('streams text, sends no tools, and records usage without a chat', async () => {
    const { svc, calls, events, budget, emit } = make();
    await svc.run(user, { action: 'shorter', text: 'hello world', model: 'sonnet' }, emit, new AbortController().signal);
    expect(calls).toHaveLength(1);
    expect(calls[0].tools).toEqual([]);
    expect(calls[0].model).toBe(AI_MODELS.sonnet.id);
    expect(events.map((e) => e.event)).toEqual(['text', 'done']);
    expect(budget.record).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', chatId: null, model: AI_MODELS.sonnet.id }),
    );
  });

  it('defaults to Haiku', async () => {
    const { svc, calls, emit } = make();
    await svc.run(user, { action: 'fix', text: 'teh' }, emit, new AbortController().signal);
    expect(calls[0].model).toBe(AI_MODELS.haiku.id);
  });

  it('leaves out a page the person cannot open', async () => {
    const { svc, calls, emit, tools } = make({ canView: false });
    await svc.run(user, { action: 'summarize', pageId: 'p1' }, emit, new AbortController().signal);
    expect(tools.viewablePage).toHaveBeenCalledWith('p1', user);
    expect(JSON.stringify(calls[0].messages)).not.toContain('PAGE-BODY');
  });

  it('uses a viewable page as context', async () => {
    const { svc, calls, emit } = make();
    await svc.run(user, { action: 'summarize', pageId: 'p1' }, emit, new AbortController().signal);
    expect(JSON.stringify(calls[0].messages)).toContain('PAGE-BODY');
  });

  it('reports a bad request without spending', async () => {
    const { svc, calls, events, emit } = make();
    await svc.run(user, { action: 'improve', text: '' }, emit, new AbortController().signal);
    expect(calls).toHaveLength(0);
    expect(events[0]).toMatchObject({ event: 'error', data: { code: 'bad_request' } });
  });
});
