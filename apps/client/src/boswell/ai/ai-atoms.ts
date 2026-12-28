// BoswellOS AI panel (AGPL-3.0). Panel state shared across the app.
import { atom, PrimitiveAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import type { AiModelKey } from "./ai-api";

export interface AiPageContext {
  pageId: string;
  title: string;
}

export const aiPanelOpenAtom = atom(false);
// strictNullChecks is off in the client, so nullable atoms need the cast.
export const aiActiveChatIdAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;
export const aiModelAtom = atomWithStorage<AiModelKey>("boswell-ai-model", "haiku");
// The page the panel is talking about (set when opened from a page).
export const aiPageContextAtom = atom<AiPageContext | null>(
  null,
) as PrimitiveAtom<AiPageContext | null>;
// A message to send as soon as the panel mounts (quick actions).
export type AiPendingPrompt = { message: string; quickAction?: "summarize" };
export const aiPendingPromptAtom = atom<AiPendingPrompt | null>(
  null,
) as PrimitiveAtom<AiPendingPrompt | null>;
// True while the editor's inline "Ask AI" card is open (hides the bubble menu).
export const inlineAiOpenAtom = atom(false);
