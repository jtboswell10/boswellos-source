// BoswellOS layout (AGPL-3.0). Panels any part of the app can open.
// The phone's Spaces panel uses the existing `mobileSidebarAtom`.
import { atom } from "jotai";

/** Open "New" (page, from template, database). `spaceId` preselects the space. */
export const newPanelAtom = atom<{ opened: boolean; spaceId?: string }>({ opened: false });

export const customizeOpenAtom = atom(false);
