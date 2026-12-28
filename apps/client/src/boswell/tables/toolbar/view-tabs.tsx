// BoswellOS databases (AGPL-3.0).
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ActionIcon, Button, Menu, Popover, SegmentedControl, TextInput } from "@mantine/core";
import { IconDots, IconLayoutKanban, IconPencil, IconPlus, IconTable, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { TableView, ViewTabsProps } from "../types";
import { ConfirmDialog } from "./confirm-dialog";
import classes from "./toolbar.module.css";

export function ViewTabs({ views, activeViewId, canEdit, onSelect, onCreate, onRename, onDelete }: ViewTabsProps) {
  const { t } = useTranslation();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addType, setAddType] = useState<TableView["type"]>("table");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const el = activeRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [activeViewId]);

  const startRename = (id: string, name: string) => {
    setRenamingId(id);
    setRenameText(name);
  };
  const finishRename = (commit: boolean) => {
    const id = renamingId;
    if (!id) return;
    setRenamingId(null);
    const view = views.find((v) => v.id === id);
    const next = renameText.trim();
    if (commit && view && next && next !== view.name) onRename(id, next);
  };

  const submitAdd = () => {
    const name = addName.trim();
    if (!name) return;
    onCreate(name, addType);
    setAddName("");
    setAddType("table");
    setAddOpen(false);
  };

  const onTabKey = (e: KeyboardEvent, index: number) => {
    let to = -1;
    if (e.key === "ArrowRight") to = (index + 1) % views.length;
    else if (e.key === "ArrowLeft") to = (index - 1 + views.length) % views.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = views.length - 1;
    if (to < 0) return;
    e.preventDefault();
    const target = views[to];
    onSelect(target.id);
    tabRefs.current[target.id]?.focus();
  };

  const confirmView = views.find((v) => v.id === confirmId);

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0 }}>
      <div className={classes.tabScroller} role="tablist" aria-label={t("Views")}>
        {views.map((view, index) => {
          const active = view.id === activeViewId;
          if (renamingId === view.id) {
            return (
              <div key={view.id} className={classes.tabWrap} role="presentation">
                <TextInput
                  size="xs"
                  autoFocus
                  aria-label={t("View name")}
                  value={renameText}
                  onChange={(e) => setRenameText(e.currentTarget.value)}
                  onBlur={() => finishRename(true)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      finishRename(true);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      finishRename(false);
                    }
                  }}
                />
              </div>
            );
          }
          return (
            <div
              key={view.id}
              role="presentation"
              className={`${classes.tabWrap} ${active ? classes.tabWrapActive : ""}`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={`${classes.tab} ${active ? classes.tabActive : ""}`}
                ref={(el) => {
                  tabRefs.current[view.id] = el;
                  if (active) activeRef.current = el;
                }}
                onClick={() => onSelect(view.id)}
                onKeyDown={(e) => onTabKey(e, index)}
              >
                {view.type === "board" ? (
                  <IconLayoutKanban size={14} aria-hidden="true" className={classes.tabIcon} />
                ) : (
                  <IconTable size={14} aria-hidden="true" className={classes.tabIcon} />
                )}
                {view.name}
              </button>
              {active && canEdit && (
                <Menu position="bottom-start" shadow="md" withinPortal>
                  <Menu.Target>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      size="sm"
                      aria-label={t("View options for {{name}}", { name: view.name })}
                    >
                      <IconDots size={14} />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => startRename(view.id, view.name)}>
                      {t("Rename view")}
                    </Menu.Item>
                    {views.length > 1 && (
                      <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => setConfirmId(view.id)}>
                        {t("Delete view")}
                      </Menu.Item>
                    )}
                  </Menu.Dropdown>
                </Menu>
              )}
            </div>
          );
        })}
      </div>
      {canEdit && (
        <Popover opened={addOpen} onChange={setAddOpen} position="bottom-start" shadow="md" trapFocus withinPortal>
          <Popover.Target>
            <ActionIcon variant="subtle" color="gray" aria-label={t("Add view")} onClick={() => setAddOpen((o) => !o)}>
              <IconPlus size={16} />
            </ActionIcon>
          </Popover.Target>
          <Popover.Dropdown>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitAdd();
              }}
              style={{ display: "flex", flexDirection: "column", gap: 8 }}
            >
              <SegmentedControl
                size="xs"
                fullWidth
                aria-label={t("View type")}
                value={addType}
                onChange={(v) => setAddType(v === "board" ? "board" : "table")}
                data={[
                  { value: "table", label: t("Table") },
                  { value: "board", label: t("Board") },
                ]}
              />
              <div style={{ display: "flex", gap: 6, alignItems: "flex-end" }}>
                <TextInput
                  size="xs"
                  data-autofocus
                  label={t("View name")}
                  value={addName}
                  onChange={(e) => setAddName(e.currentTarget.value)}
                />
                <Button type="submit" size="xs" disabled={!addName.trim()}>
                  {t("Add view")}
                </Button>
              </div>
            </form>
          </Popover.Dropdown>
        </Popover>
      )}
      <ConfirmDialog
        opened={!!confirmView}
        title={t("Delete view")}
        message={t("Delete the view “{{name}}”? Your rows are not affected.", { name: confirmView?.name ?? "" })}
        confirmLabel={t("Delete view")}
        onCancel={() => setConfirmId(null)}
        onConfirm={() => {
          if (confirmId) onDelete(confirmId);
          setConfirmId(null);
        }}
      />
    </div>
  );
}
