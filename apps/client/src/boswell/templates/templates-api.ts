// BoswellOS page templates (AGPL-3.0).
// One function per /api/page-templates route. Member calls, so the shared client.
import api from "@/lib/api-client";
import type { IPage } from "@/features/page/types/page.types";

export interface TemplateSummary {
  id: string;
  title: string;
  description: string | null;
  icon: string | null;
  /** null means the whole workspace. */
  spaceId: string | null;
  spaceName?: string | null;
  builtIn: boolean;
  creatorName?: string | null;
  updatedAt?: string | null;
  canManage: boolean;
}

export interface TemplateDetail extends TemplateSummary {
  content: any;
}

export interface SaveTemplateInput {
  pageId: string;
  title: string;
  description?: string;
  spaceId: string | null;
}

export interface UpdateTemplateInput {
  templateId: string;
  title?: string;
  description?: string;
  icon?: string;
}

export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 500;

async function post<T>(url: string, body: unknown): Promise<T> {
  const res: any = await api.post(url, body);
  return res.data as T;
}

export const templatesApi = {
  list: async (spaceId?: string): Promise<TemplateSummary[]> => {
    const out = await post<{ items: TemplateSummary[] }>(
      "/page-templates/list",
      spaceId ? { spaceId } : {},
    );
    return out?.items ?? [];
  },
  get: (templateId: string) =>
    post<TemplateDetail>("/page-templates/get", { templateId }),
  savePage: (input: SaveTemplateInput) =>
    post<TemplateSummary>("/page-templates/save-page", input),
  update: (input: UpdateTemplateInput) =>
    post<TemplateSummary>("/page-templates/update", input),
  replace: (templateId: string, pageId: string) =>
    post<TemplateSummary>("/page-templates/replace", { templateId, pageId }),
  remove: (templateId: string) =>
    post<unknown>("/page-templates/delete", { templateId }),
  use: (input: { templateId: string; spaceId: string; parentPageId?: string }) =>
    post<IPage>("/page-templates/use", input),
  apply: (templateId: string, pageId: string) =>
    post<unknown>("/page-templates/apply", { templateId, pageId }),
};

/** The server's own words when it has some, otherwise ours. */
export function templateErrorMessage(err: unknown, fallback: string): string {
  const data = (err as any)?.response?.data;
  const message = data?.message;
  if (Array.isArray(message)) return message.join(" ");
  if (typeof message === "string" && message.trim()) return message;
  return fallback;
}
