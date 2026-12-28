// BoswellOS databases (AGPL-3.0).
// The row panel: a drawer with every field of one row stacked, using the same
// cells and editors as the grid. Full screen on phones.
import { useState } from "react";
import { Button, Drawer, Group, Stack, Text } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconExternalLink, IconFilePlus } from "@tabler/icons-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { buildPageUrl } from "@/features/page/page.utils";
import type { CellValue, TableProperty, TableRow } from "./types";
import { EditableCell } from "./cells/cell";
import { cellToText, isEmptyCell } from "./cells/format";
import { getCellType } from "./cells/registry";
import { iconForType } from "./grid/icons";
import classes from "./tables.module.css";

export interface RowPanelProps {
  row: TableRow | undefined;
  properties: TableProperty[]; // all columns, primary first
  canEdit: boolean;
  spaceSlug?: string;
  onClose: () => void;
  onCommit: (rowId: string, propertyId: string, value: CellValue | null) => void;
  onAddPage: (rowId: string) => Promise<unknown> | void;
  addingPage?: boolean;
}

export function RowPanel({
  row,
  properties,
  canEdit,
  spaceSlug,
  onClose,
  onCommit,
  onAddPage,
  addingPage,
}: RowPanelProps) {
  const { t } = useTranslation();
  const mobile = useMediaQuery("(max-width: 36em)");
  const [editingId, setEditingId] = useState<string | null>(null);
  const primary = properties.find((p) => p.isPrimary);
  const title = row && primary ? cellToText(primary, row.cells[primary.id]) : "";

  return (
    <Drawer
      opened={!!row}
      onClose={() => {
        setEditingId(null);
        onClose();
      }}
      position="right"
      size={mobile ? "100%" : "md"}
      title={<Text fw={600}>{title || t("Untitled")}</Text>}
      overlayProps={{ backgroundOpacity: 0.3 }}
      closeButtonProps={{ "aria-label": t("Close") }}
      // Escape while a field is open cancels that edit, not the whole panel.
      closeOnEscape={!editingId}
      zIndex={250}
    >
      {row && (
        <Stack gap="md">
          <Group gap="xs">
            {row.rowPage ? (
              <Button
                component={Link}
                to={buildPageUrl(spaceSlug, row.rowPage.slugId, row.rowPage.title ?? undefined)}
                size="compact-sm"
                variant="light"
                leftSection={<IconExternalLink size={14} />}
              >
                {t("Open page")}
              </Button>
            ) : (
              canEdit && (
                <Button
                  size="compact-sm"
                  variant="light"
                  leftSection={<IconFilePlus size={14} />}
                  loading={addingPage}
                  onClick={() => void onAddPage(row.id)}
                >
                  {t("Add page")}
                </Button>
              )
            )}
          </Group>

          <div className={classes.fieldList}>
            {properties.map((property) => {
              const Icon = iconForType(property.type);
              const value = row.cells[property.id];
              const editing = editingId === property.id;
              const toggle = getCellType(property.type).mode === "toggle";
              return (
                <div key={property.id} className={classes.field}>
                  <Group gap={6} wrap="nowrap" c="dimmed" pt={6}>
                    <Icon size={14} style={{ flex: "none" }} />
                    <Text size="xs" fw={500} lineClamp={1}>
                      {property.name}
                    </Text>
                  </Group>
                  <div
                    className={`${classes.fieldCell} ${editing ? classes.fieldCellEditing : ""}`}
                    data-field={property.id}
                    onClick={() => {
                      if (canEdit && !toggle && !editing) setEditingId(property.id);
                    }}
                  >
                    <EditableCell
                      property={property}
                      value={value}
                      canEdit={canEdit}
                      editing={editing}
                      wrap
                      onStartEdit={() => setEditingId(property.id)}
                      onCommit={(v) => {
                        setEditingId(null);
                        if (JSON.stringify(v ?? null) !== JSON.stringify(value ?? null)) {
                          onCommit(row.id, property.id, v);
                        }
                      }}
                      onCancel={() => setEditingId(null)}
                    />
                    {!editing && isEmptyCell(value) && !toggle && (
                      <Text size="sm" c="dimmed">
                        {canEdit ? t("Empty") : ""}
                      </Text>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Stack>
      )}
    </Drawer>
  );
}
