// BoswellOS page sharing (AGPL-3.0).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  pageGuestsApi,
  type AddGuestInput,
  type GuestList,
  type GuestRole,
} from "./share-api";

export const guestKeys = {
  list: (pageId: string) => ["page-guests", pageId] as const,
  contacts: (query: string) => ["page-guest-contacts", query] as const,
};

export function useGuestList(pageId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: guestKeys.list(pageId ?? ""),
    queryFn: () => pageGuestsApi.list(pageId as string),
    enabled: !!pageId && enabled,
    staleTime: 0,
  });
}

export function useContactSuggestions(query: string, enabled: boolean) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: guestKeys.contacts(trimmed),
    queryFn: () => pageGuestsApi.contacts(trimmed),
    enabled: enabled && trimmed.length >= 2,
    staleTime: 60_000,
  });
}

export function useAddGuest(pageId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<AddGuestInput, "pageId">) =>
      pageGuestsApi.add({ ...input, pageId }),
    onSuccess: (result) => {
      client.setQueryData<GuestList>(guestKeys.list(pageId), (old) => {
        if (!old) return old;
        const others = old.guests.filter((g) => g.id !== result.guest.id);
        return { ...old, guests: [...others, result.guest] };
      });
      void client.invalidateQueries({ queryKey: guestKeys.list(pageId) });
    },
  });
}

/** Change the role or remove a guest. The list changes first and rolls back on failure. */
function useOptimisticGuestChange<V>(
  pageId: string,
  call: (v: V) => Promise<unknown>,
  apply: (list: GuestList, v: V) => GuestList,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: call,
    onMutate: async (v: V) => {
      await client.cancelQueries({ queryKey: guestKeys.list(pageId) });
      const previous = client.getQueryData<GuestList>(guestKeys.list(pageId));
      if (previous) client.setQueryData(guestKeys.list(pageId), apply(previous, v));
      return { previous };
    },
    onError: (_err, _v, ctx) => {
      if (ctx?.previous) client.setQueryData(guestKeys.list(pageId), ctx.previous);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: guestKeys.list(pageId) });
    },
  });
}

export function useUpdateGuestRole(pageId: string) {
  return useOptimisticGuestChange<{ grantId: string; role: GuestRole }>(
    pageId,
    ({ grantId, role }) => pageGuestsApi.update(grantId, role),
    (list, { grantId, role }) => ({
      ...list,
      guests: list.guests.map((g) => (g.id === grantId ? { ...g, role } : g)),
    }),
  );
}

export function useRemoveGuest(pageId: string) {
  return useOptimisticGuestChange<string>(
    pageId,
    (grantId) => pageGuestsApi.remove(grantId),
    (list, grantId) => ({
      ...list,
      guests: list.guests.filter((g) => g.id !== grantId),
    }),
  );
}
