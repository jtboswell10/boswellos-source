// BoswellOS databases (AGPL-3.0).
import { useState } from "react";
import { ActionIcon, Badge, Button, Group, NativeSelect, Popover, Stack, Text } from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconPlus, IconSortAscending, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { SortButtonProps, SortRule } from "../types";
import { moveItem } from "./column-helpers";

export const MAX_SORTS = 3;

export function SortButton({ properties, value, onChange, disabled }: SortButtonProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);

  const choices = [
    ...properties.map((p) => ({ value: p.id, label: p.name })),
    { value: "createdAt", label: t("Created") },
    { value: "updatedAt", label: t("Updated") },
  ];
  const known = new Set(choices.map((c) => c.value));
  const rules = value.filter((r) => known.has(r.propertyId));
  const used = new Set(rules.map((r) => r.propertyId));
  const nextChoice = choices.find((c) => !used.has(c.value));

  const set = (next: SortRule[]) => onChange(next);
  const update = (i: number, patch: Partial<SortRule>) =>
    set(rules.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" withinPortal trapFocus>
      <Popover.Target>
        <Button
          variant={rules.length ? "light" : "subtle"}
          color={rules.length ? "blue" : "gray"}
          size="compact-sm"
          disabled={disabled}
          leftSection={<IconSortAscending size={16} />}
          rightSection={rules.length ? <Badge size="xs" circle>{rules.length}</Badge> : null}
          onClick={() => setOpened((o) => !o)}
          aria-label={rules.length ? t("Sort, {{count}} active", { count: rules.length }) : t("Sort")}
          aria-haspopup="dialog"
          aria-expanded={opened}
        >
          {t("Sort")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown style={{ width: "min(420px, calc(100vw - 24px))" }}>
        <Stack gap="xs" role="group" aria-label={t("Sort rules")}>
          {rules.length === 0 && (
            <Text size="sm" c="dimmed">
              {t("No sorting. Rows are in the order you arranged them.")}
            </Text>
          )}
          {rules.map((rule, i) => {
            const label = choices.find((c) => c.value === rule.propertyId)?.label ?? rule.propertyId;
            return (
              <Group key={rule.propertyId} gap={4} wrap="wrap" data-testid="sort-rule">
                <NativeSelect
                  size="xs"
                  style={{ flex: "1 1 120px", minWidth: 0 }}
                  aria-label={t("Sort by, rule {{n}}", { n: i + 1 })}
                  data={choices.filter((c) => c.value === rule.propertyId || !used.has(c.value))}
                  value={rule.propertyId}
                  onChange={(e) => update(i, { propertyId: e.currentTarget.value })}
                />
                <NativeSelect
                  size="xs"
                  style={{ flex: "0 0 120px" }}
                  aria-label={t("Direction for {{name}}", { name: label })}
                  data={[
                    { value: "asc", label: t("Ascending") },
                    { value: "desc", label: t("Descending") },
                  ]}
                  value={rule.direction}
                  onChange={(e) => update(i, { direction: e.currentTarget.value as "asc" | "desc" })}
                />
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  disabled={i === 0}
                  aria-label={t("Move sort {{name}} up", { name: label })}
                  onClick={() => set(moveItem(rules, i, -1))}
                >
                  <IconArrowUp size={14} />
                </ActionIcon>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  disabled={i === rules.length - 1}
                  aria-label={t("Move sort {{name}} down", { name: label })}
                  onClick={() => set(moveItem(rules, i, 1))}
                >
                  <IconArrowDown size={14} />
                </ActionIcon>
                <ActionIcon
                  variant="subtle"
                  color="red"
                  aria-label={t("Remove sort {{name}}", { name: label })}
                  onClick={() => set(rules.filter((_, idx) => idx !== i))}
                >
                  <IconTrash size={14} />
                </ActionIcon>
              </Group>
            );
          })}
          <Group justify="space-between">
            <Button
              size="compact-sm"
              variant="subtle"
              leftSection={<IconPlus size={14} />}
              disabled={rules.length >= MAX_SORTS || !nextChoice}
              onClick={() => nextChoice && set([...rules, { propertyId: nextChoice.value, direction: "asc" }])}
            >
              {t("Add sort")}
            </Button>
            {rules.length > 0 && (
              <Button size="compact-sm" variant="subtle" color="gray" onClick={() => set([])}>
                {t("Clear all")}
              </Button>
            )}
          </Group>
          {rules.length >= MAX_SORTS && (
            <Text size="xs" c="dimmed">
              {t("You can sort by up to three columns.")}
            </Text>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
