// BoswellOS AI panel (AGPL-3.0). The one place model IDs, prices and spend
// defaults live. Prices are Anthropic first-party USD per million tokens
// (claude-api skill, cached 2026-11-03). Update here when prices change.

export type AiModelKey = 'haiku' | 'sonnet';

export interface ModelPrice {
  id: string;
  label: string;
  inputPerMTok: number;
  outputPerMTok: number;
  // Optional higher rate card above a prompt-size threshold (Haiku 5.5).
  longPrompt?: { aboveTokens: number; inputPerMTok: number; outputPerMTok: number };
}

export const AI_MODELS: Record<AiModelKey, ModelPrice> = {
  haiku: {
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    longPrompt: { aboveTokens: 100_000, inputPerMTok: 0.5, outputPerMTok: 2.5 },
  },
  sonnet: {
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    inputPerMTok: 2,
    outputPerMTok: 10,
  },
};

export const DEFAULT_MODEL: AiModelKey = 'haiku';

// Cache pricing multipliers on the input rate.
export const CACHE_READ_MULTIPLIER = 0.1;
export const CACHE_WRITE_MULTIPLIER = 1.25;

export const DEFAULT_USER_MONTHLY_CAP_USD = 10;
export const DEFAULT_ORG_MONTHLY_CAP_USD = 60;
export const BUDGET_TIMEZONE = 'America/Chicago';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export function modelKeyFromId(id: string): AiModelKey | undefined {
  return (Object.keys(AI_MODELS) as AiModelKey[]).find(
    (k) => AI_MODELS[k].id === id,
  );
}

/** Cost in USD of one API call. */
export function costUsd(modelId: string, u: TokenUsage): number {
  const key = modelKeyFromId(modelId);
  if (!key) throw new Error(`No price configured for model ${modelId}`);
  const p = AI_MODELS[key];
  const cacheRead = u.cacheReadTokens ?? 0;
  const cacheWrite = u.cacheWriteTokens ?? 0;
  const promptTokens = u.inputTokens + cacheRead + cacheWrite;
  const long = p.longPrompt && promptTokens > p.longPrompt.aboveTokens;
  const inRate = long ? p.longPrompt.inputPerMTok : p.inputPerMTok;
  const outRate = long ? p.longPrompt.outputPerMTok : p.outputPerMTok;
  const usd =
    (u.inputTokens * inRate +
      cacheRead * inRate * CACHE_READ_MULTIPLIER +
      cacheWrite * inRate * CACHE_WRITE_MULTIPLIER +
      u.outputTokens * outRate) /
    1_000_000;
  return Math.round(usd * 1e8) / 1e8;
}
