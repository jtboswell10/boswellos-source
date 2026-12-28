// BoswellOS private spaces (AGPL-3.0).
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api-client";

interface PrivateSpace {
  id: string;
  name: string;
  slug: string;
}

/** The signed-in person's private space. The server makes it on the first ask;
 * null means they put it in the trash. */
export function usePrivateSpace(enabled: boolean) {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["private-space"],
    queryFn: async () => {
      const res = await api.post<{ space: PrivateSpace | null; created: boolean }>("/private-space");
      return res.data;
    },
    enabled,
    staleTime: 5 * 60 * 1000,
  });

  const created = data?.created;
  useEffect(() => {
    if (created) void queryClient.invalidateQueries({ queryKey: ["spaces"] });
  }, [created, queryClient]);

  return data?.space ?? null;
}
