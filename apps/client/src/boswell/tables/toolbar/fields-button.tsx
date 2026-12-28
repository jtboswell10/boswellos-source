// BoswellOS databases (AGPL-3.0).
import { useState } from "react";
import { ActionIcon, Badge, Button, Group, Popover, Stack, Switch, Text } from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconColumns3 } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { FieldsButtonProps, TableProperty } from "../types";
import { moveItem } from "./column-helpers";
import { PROPERTY_TYPE_META } from "./property-types";

/** Columns in display order: the primary first, then `order`, then anything not mentioned in base order. */
export function orderedProperties(properties: TableProperty[], order: string[]): TableProperty[] {
  const byId = new Map(properties.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const out: TableProperty[] = [];
  const primary = properties.find((p) => p.isPrimary);
  if (primary) {
    out.push(primary);
    seen.add(primary.id);
  }
  for (const id of order) {
    const p = byId.get(id);
    if (p && !seen.has(p.id)) {
      out.push(p);
      seen.add(p.id);
    }
  }
  for (const p of properties) {
    if (!seen.has(p.id)) {
      out.push(p);
      seen.add(p.id);
    }
  }
  return out;
}

export function FieldsButton({ properties, hidden, order, onChange, disabled }: FieldsButtonProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const list = orderedProperties(properties, order);
  const primaryId = properties.find((p) => p.isPrimary)?.id;
  const hiddenSet = new Set(hidden.filter((id) => id !== primaryId && properties.some((p) => p.id === id)));

  const emit = (nextList: TableProperty[], nextHidden: Set<string>) =>
    onChange({
      hidden: nextList.filter((p) => nextHidden.has(p.id)).map((p) => p.id),
      order: nextList.map((p) => p.id),
    });

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" withinPortal trapFocus>
      <Popover.Target>
        <Button
          variant={hiddenSet.size ? "light" : "subtle"}
          color={hiddenSet.size ? "blue" : "gray"}
          size="compact-sm"
          disabled={disabled}
          leftSection={<IconColumns3 size={16} />}
          rightSection={hiddenSet.size ? <Badge size="xs" circle>{hiddenSet.size}</Badge> : null}
          onClick={() => setOpened((o) => !o)}
          aria-label={hiddenSet.size ? t("Columns, {{count}} hidden", { count: hiddenSet.size }) : t("Columns")}
          aria-haspopup="dialog"
          aria-expanded={opened}
        >
          {t("Columns")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown style={{ width: "min(320px, calc(100vw - 24px))" }}>
        <Stack gap={4} role="group" aria-label={t("Show and arrange columns")}>
          {list.map((p, i) => {
            const Icon = PROPERTY_TYPE_META[p.type]?.Icon;
            const isPrimary = p.id === primaryId;
            return (
              <Group key={p.id} gap={6} wrap="nowrap" data-testid="field-row">
                <Switch
                  size="xs"
                  checked={!hiddenSet.has(p.id)}
                  disabled={isPrimary}
                  aria-label={t("Show {{name}}", { name: p.name })}
                  onChange={(e) => {
                    const next = new Set(hiddenSet);
                    if (e.currentTarget.checked) next.delete(p.id);
                    else next.add(p.id);
                    emit(list, next);
                  }}
                />
                {Icon && <Icon size={14} />}
                <Text size="sm" style={{ flex: 1, minWidth: 0 }} truncate>
                  {p.name}
                </Text>
                {isPrimary ? (
                  <Text size="xs" c="dimmed">
                    {t("Always shown")}
                  </Text>
                ) : (
                  <>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      size="sm"
                      disabled={i <= (primaryId ? 1 : 0)}
                      aria-label={t("Move {{name}} up", { name: p.name })}
                      onClick={() => emit(moveItem(list, i, -1), hiddenSet)}
                    >
                      <IconArrowUp size={14} />
                    </ActionIcon>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      size="sm"
                      disabled={i === list.length - 1}
                      aria-label={t("Move {{name}} down", { name: p.name })}
                      onClick={() => emit(moveItem(list, i, 1), hiddenSet)}
                    >
                      <IconArrowDown size={14} />
                    </ActionIcon>
                  </>
                )}
              </Group>
            );
          })}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
