// BoswellOS databases (AGPL-3.0).
// The two ways a database shows up in the app: as a full page, and inline in
// another page.
import type { ReactNode } from "react";
import { DeletedPageBanner } from "@/features/page/trash/components/deleted-page-banner.tsx";
import { TableView } from "./table-view";

export interface TablePageViewProps {
  page: { id: string; slugId: string; deletedAt?: Date | string | null };
  /** True when the person can edit the page. A page in the trash is always read-only. */
  editable: boolean;
  titleSlot?: ReactNode;
  loadingTitleSlot?: ReactNode;
}

/** The full-page database screen: title, toolbar row, grid. */
export function TablePageView({ page, editable, titleSlot, loadingTitleSlot }: TablePageViewProps) {
  return (
    <>
      {page.deletedAt && <DeletedPageBanner slugId={page.slugId} />}
      <TableView
        pageId={page.id}
        editable={editable && !page.deletedAt}
        titleSlot={titleSlot}
        loadingTitleSlot={loadingTitleSlot}
      />
    </>
  );
}

/** The same grid inline in a page, with its own height and scroll. */
export function TableEmbed({ pageId, editable }: { pageId: string; editable: boolean }) {
  return <TableView pageId={pageId} editable={editable} embedded />;
}
