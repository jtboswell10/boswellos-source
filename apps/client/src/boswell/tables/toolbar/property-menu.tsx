// BoswellOS databases (AGPL-3.0).
import { useId, useState, type KeyboardEvent } from "react";
import { Alert, Button, Group, Menu, Modal, Radio, Stack, Text, TextInput } from "@mantine/core";
import {
  IconArrowsExchange,
  IconCheck,
  IconEyeOff,
  IconFilter,
  IconHash,
  IconListDetails,
  IconPencil,
  IconSortAscending,
  IconSortDescending,
  IconTrash,
  IconClock,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { PropertyMenuProps, PropertyType, PropertyTypeOptions, SelectOption } from "../types";
import { ConfirmDialog } from "./confirm-dialog";
import { hasOptions, isNameTaken } from "./column-helpers";
import { SelectOptionsEditor } from "./select-options-editor";
import { TypePicker } from "./type-picker";
import classes from "./toolbar.module.css";

type Panel = null | "type" | "options" | "format" | "delete";

const FORMATS: { value: NonNullable<PropertyTypeOptions["format"]>; label: string }[] = [
  { value: "plain", label: "Plain number" },
  { value: "comma", label: "With commas" },
  { value: "currency", label: "Currency" },
  { value: "percent", label: "Percent" },
];

export function PropertyMenu(props: PropertyMenuProps) {
  const { property, canEdit, existingNames, children } = props;
  const { t } = useTranslation();
  const uid = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState(property.name);
  const [typeDraft, setTypeDraft] = useState<PropertyType>(property.type);
  const [optionsDraft, setOptionsDraft] = useState<SelectOption[]>([]);
  const [formatDraft, setFormatDraft] = useState<NonNullable<PropertyTypeOptions["format"]>>("plain");

  const primary = property.isPrimary;
  const type = property.type;
  const currentOptions = property.typeOptions?.options ?? [];

  const open = (next: Panel) => {
    if (next === "type") {
      setTypeDraft(property.type);
      setOptionsDraft(hasOptions(property.type) ? currentOptions : []);
    } else if (next === "options") {
      setOptionsDraft(currentOptions);
    } else if (next === "format") {
      setFormatDraft(property.typeOptions?.format ?? "plain");
    }
    setPanel(next);
  };

  const renameTaken = isNameTaken(renameText, existingNames, property.name);
  const finishRename = (commit: boolean) => {
    const next = renameText.trim();
    if (commit && next && !renameTaken && next !== property.name) props.onRename(next);
    setRenaming(false);
  };

  const onTargetKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
      e.preventDefault();
      setMenuOpen(true);
    }
  };

  if (renaming) {
    return (
      <TextInput
        size="xs"
        autoFocus
        aria-label={t("Column name")}
        value={renameText}
        error={renameTaken ? t("A column with that name already exists.") : null}
        onChange={(e) => setRenameText(e.currentTarget.value)}
        onFocus={(e) => e.currentTarget.select()}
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
    );
  }

  const typeChanged = typeDraft !== property.type;
  const applyType = () => {
    if (!typeChanged) return;
    props.onChangeType(typeDraft, hasOptions(typeDraft) && optionsDraft.length ? { options: optionsDraft } : undefined);
    setPanel(null);
  };

  return (
    <>
      <Menu opened={menuOpen} onChange={setMenuOpen} position="bottom-start" shadow="md" width={230} withinPortal>
        <Menu.Target>
          <div
            className={classes.menuTarget}
            role="button"
            tabIndex={0}
            aria-label={t("{{name}} column menu", { name: property.name })}
            onKeyDown={onTargetKey}
          >
            {children}
          </div>
        </Menu.Target>
        <Menu.Dropdown>
          {canEdit && (
            <>
              <Menu.Item
                leftSection={<IconPencil size={14} />}
                onClick={() => {
                  setRenameText(property.name);
                  setRenaming(true);
                }}
              >
                {t("Rename")}
              </Menu.Item>
              {!primary && (
                <Menu.Item leftSection={<IconArrowsExchange size={14} />} onClick={() => open("type")}>
                  {t("Change type")}
                </Menu.Item>
              )}
              {hasOptions(type) && (
                <Menu.Item leftSection={<IconListDetails size={14} />} onClick={() => open("options")}>
                  {t("Edit options")}
                </Menu.Item>
              )}
              {type === "number" && (
                <Menu.Item leftSection={<IconHash size={14} />} onClick={() => open("format")}>
                  {t("Number format")}
                </Menu.Item>
              )}
              {type === "date" && (
                <Menu.Item
                  leftSection={<IconClock size={14} />}
                  rightSection={property.typeOptions?.includeTime ? <IconCheck size={14} /> : null}
                  aria-label={`${t("Include time")}, ${property.typeOptions?.includeTime ? t("on") : t("off")}`}
                  onClick={() =>
                    props.onSetFormat({ ...(property.typeOptions ?? {}), includeTime: !property.typeOptions?.includeTime })
                  }
                >
                  {t("Include time")}
                </Menu.Item>
              )}
              <Menu.Divider />
            </>
          )}
          <Menu.Item leftSection={<IconSortAscending size={14} />} onClick={() => props.onSort("asc")}>
            {t("Sort ascending")}
          </Menu.Item>
          <Menu.Item leftSection={<IconSortDescending size={14} />} onClick={() => props.onSort("desc")}>
            {t("Sort descending")}
          </Menu.Item>
          <Menu.Item leftSection={<IconFilter size={14} />} onClick={props.onFilter}>
            {t("Filter by this column")}
          </Menu.Item>
          {!primary && (
            <Menu.Item leftSection={<IconEyeOff size={14} />} onClick={props.onHide}>
              {t("Hide column")}
            </Menu.Item>
          )}
          {canEdit && !primary && (
            <>
              <Menu.Divider />
              <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => open("delete")}>
                {t("Delete column")}
              </Menu.Item>
            </>
          )}
        </Menu.Dropdown>
      </Menu>

      <Modal opened={panel === "type"} onClose={() => setPanel(null)} title={t("Change type of {{name}}", { name: property.name })} size="sm" centered>
        <Stack gap="sm">
          <TypePicker name={`${uid}-newtype`} value={typeDraft} onChange={setTypeDraft} legend={t("New column type")} />
          {hasOptions(typeDraft) && (
            <Stack gap={4}>
              <Text size="xs" fw={500}>
                {t("Options")}
              </Text>
              <SelectOptionsEditor options={optionsDraft} onChange={setOptionsDraft} />
            </Stack>
          )}
          {typeChanged && (
            <Alert color="yellow" role="alert">
              {t("Values that do not fit the new type are cleared. You will be asked first if any would be.")}
            </Alert>
          )}
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setPanel(null)}>
              {t("Cancel")}
            </Button>
            <Button disabled={!typeChanged} onClick={applyType}>
              {t("Change type")}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={panel === "options"} onClose={() => setPanel(null)} title={t("Options for {{name}}", { name: property.name })} size="sm" centered>
        <Stack gap="sm">
          <SelectOptionsEditor options={optionsDraft} onChange={setOptionsDraft} />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setPanel(null)}>
              {t("Cancel")}
            </Button>
            <Button
              onClick={() => {
                props.onEditOptions(optionsDraft);
                setPanel(null);
              }}
            >
              {t("Save options")}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={panel === "format"} onClose={() => setPanel(null)} title={t("Number format")} size="sm" centered>
        <Stack gap="sm">
          <Radio.Group value={formatDraft} onChange={(v) => setFormatDraft(v as typeof formatDraft)} label={t("Show numbers as")}>
            <Stack gap={6} mt={6}>
              {FORMATS.map((f) => (
                <Radio key={f.value} value={f.value} label={t(f.label)} />
              ))}
            </Stack>
          </Radio.Group>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setPanel(null)}>
              {t("Cancel")}
            </Button>
            <Button
              onClick={() => {
                props.onSetFormat({ ...(property.typeOptions ?? {}), format: formatDraft });
                setPanel(null);
              }}
            >
              {t("Save format")}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <ConfirmDialog
        opened={panel === "delete"}
        title={t("Delete column")}
        message={t("Delete the column “{{name}}”? It disappears from every view of this database.", { name: property.name })}
        confirmLabel={t("Delete column")}
        onCancel={() => setPanel(null)}
        onConfirm={() => {
          setPanel(null);
          props.onDelete();
        }}
      />
    </>
  );
}
