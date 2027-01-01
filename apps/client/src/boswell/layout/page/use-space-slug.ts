// BoswellOS layout (AGPL-3.0). The menu lists pages of several spaces at once.
import { useGetSpacesQuery } from "@/features/space/queries/space-query.ts";

/**
 * The slug of the space a page lives in, whatever screen is open. Undefined
 * while unknown: `buildPageUrl` then makes a `/p/` link, which finds the space.
 */
export function useSpaceSlug(spaceId: string, known?: string) {
  const { data } = useGetSpacesQuery({ limit: 100 }, !known);
  return known ?? data?.items?.find((space) => space.id === spaceId)?.slug;
}
