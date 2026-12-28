// BoswellOS page templates (AGPL-3.0).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  templatesApi,
  type SaveTemplateInput,
  type TemplateDetail,
  type TemplateSummary,
  type UpdateTemplateInput,
} from "./templates-api";

export const templateKeys = {
  all: ["page-templates"] as const,
  list: (spaceId?: string) => ["page-templates", "list", spaceId ?? "all"] as const,
  detail: (templateId: string) => ["page-templates", "get", templateId] as const,
};

export function useTemplateList(spaceId?: string, enabled = true) {
  return useQuery<TemplateSummary[]>({
    queryKey: templateKeys.list(spaceId),
    queryFn: () => templatesApi.list(spaceId),
    enabled,
    staleTime: 0,
  });
}

export function useTemplate(templateId: string | undefined) {
  return useQuery<TemplateDetail>({
    queryKey: templateKeys.detail(templateId ?? ""),
    queryFn: () => templatesApi.get(templateId as string),
    enabled: !!templateId,
    staleTime: 0,
  });
}

function useRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: templateKeys.all });
}

export function useSaveAsTemplate() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: SaveTemplateInput) => templatesApi.savePage(input),
    onSuccess: () => void refresh(),
  });
}

export function useUpdateTemplate() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: UpdateTemplateInput) => templatesApi.update(input),
    onSuccess: () => void refresh(),
  });
}

export function useReplaceTemplate() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (v: { templateId: string; pageId: string }) =>
      templatesApi.replace(v.templateId, v.pageId),
    onSuccess: () => void refresh(),
  });
}

/** The list drops the template at once and comes back if the server says no. */
export function useDeleteTemplate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (templateId: string) => templatesApi.remove(templateId),
    onMutate: async (templateId) => {
      await client.cancelQueries({ queryKey: templateKeys.all });
      const previous = client.getQueriesData<TemplateSummary[]>({
        queryKey: ["page-templates", "list"],
      });
      client.setQueriesData<TemplateSummary[]>(
        { queryKey: ["page-templates", "list"] },
        (old) => old?.filter((t) => t.id !== templateId),
      );
      return { previous };
    },
    onError: (_e, _id, ctx) => {
      ctx?.previous.forEach(([key, data]) => client.setQueryData(key, data));
    },
    onSettled: () => void client.invalidateQueries({ queryKey: templateKeys.all }),
  });
}
