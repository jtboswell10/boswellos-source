// BoswellOS layout (AGPL-3.0). One function per /api/layout route.
import api from "@/lib/api-client";

export interface StartPage {
  id: string;
  slugId: string;
  title: string | null;
  icon: string | null;
  spaceSlug: string;
  spaceName: string;
}

export interface LayoutPrefs {
  /** Ordered ids of the spaces in the person's menu. null: never customized. */
  pinned: string[] | null;
  /** Spaces left out of the menu entirely. They stay on the All spaces page. */
  hidden: string[];
  /** The person's busiest spaces, most used first. Used until they customize. */
  suggested: string[];
  welcomeDismissed: boolean;
  /** null when none is chosen or this person can't read it. */
  startPage: StartPage | null;
}

export interface UpdateLayoutInput {
  pinned?: string[];
  hidden?: string[];
  welcomeDismissed?: boolean;
}

export const layoutApi = {
  get: async () => (await api.post<LayoutPrefs>("/layout/get")).data,
  update: async (input: UpdateLayoutInput) =>
    (await api.post<LayoutPrefs>("/layout/update", input)).data,
  setStartPage: async (pageId: string | null) =>
    (await api.post<LayoutPrefs>("/layout/start-page", { pageId })).data,
};
