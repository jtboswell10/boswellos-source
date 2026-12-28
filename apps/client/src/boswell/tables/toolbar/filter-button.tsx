// BoswellOS databases (AGPL-3.0).
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActionIcon,
  Badge,
  Button,
  Chip,
  Group,
  NativeSelect,
  NumberInput,
  Popover,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { DateInput } from "@mantine/dates";
import { IconFilter, IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { FilterButtonProps, FilterCondition, FilterGroup, TableProperty } from "../types";
import {
  MAX_CONDITIONS,
  countConditions,
  defaultCondition,
  dropMissingColumns,
  emptyGroup,
  isGroup,
  operatorLabel,
  operatorsFor,
  pruneFilter,
  sameFilter,
  updateGroupAt,
  valueKind,
  withOperator,
  withProperty,
} from "./filter-model";
import classes from "./toolbar.module.css";

interface ConditionRowProps {
  condition: FilterCondition;
  properties: TableProperty[];
  label: string;
  onChange: (next: FilterCondition) => void;
  onRemove: () => void;
}

function ConditionRow({ condition, properties, label, onChange, onRemove }: ConditionRowProps) {
  const { t } = useTranslation();
  const property = properties.find((p) => p.id === condition.propertyId);
  const kind = property ? valueKind(property.type, condition.operator) : "none";
  const options = property?.typeOptions?.options ?? [];
  const v = condition.value;

  let input: React.ReactNode = null;
  if (property) {
    if (kind === "text") {
      input = (
        <TextInput
          size="xs"
          aria-label={t("Value, {{label}}", { label })}
          value={typeof v === "string" ? v : ""}
          onChange={(e) => onChange({ ...condition, value: e.currentTarget.value })}
        />
      );
    } else if (kind === "number") {
      input = (
        <NumberInput
          size="xs"
          aria-label={t("Value, {{label}}", { label })}
          value={typeof v === "number" ? v : ""}
          onChange={(n) => {
            const next = { ...condition };
            if (typeof n === "number" && Number.isFinite(n)) next.value = n;
            else delete next.value;
            onChange(next);
          }}
        />
      );
    } else if (kind === "date") {
      input = (
        <DateInput
          size="xs"
          clearable
          aria-label={t("Value, {{label}}", { label })}
          placeholder={t("Pick a date")}
          popoverProps={{ withinPortal: false }}
          value={typeof v === "string" && v ? v : null}
          onChange={(d) => {
            const next = { ...condition };
            if (d) next.value = String(d).slice(0, 10);
            else delete next.value;
            onChange(next);
          }}
        />
      );
    } else if (kind === "option") {
      input = (
        <NativeSelect
          size="xs"
          aria-label={t("Value, {{label}}", { label })}
          data={[{ value: "", label: t("Choose an option") }, ...options.map((o) => ({ value: o.id, label: o.name }))]}
          value={typeof v === "string" ? v : ""}
          onChange={(e) => {
            const next = { ...condition };
            if (e.currentTarget.value) next.value = e.currentTarget.value;
            else delete next.value;
            onChange(next);
          }}
        />
      );
    } else if (kind === "options") {
      const picked = Array.isArray(v) ? v : [];
      input = (
        <Chip.Group
          multiple
          value={picked}
          onChange={(ids) => {
            const next = { ...condition };
            if (ids.length) next.value = ids;
            else delete next.value;
            onChange(next);
          }}
        >
          <div className={classes.chips} role="group" aria-label={t("Options, {{label}}", { label })}>
            {options.length === 0 && (
              <Text size="xs" c="dimmed">
                {t("This column has no options yet.")}
              </Text>
            )}
            {options.map((o) => (
              <Chip key={o.id} value={o.id} size="xs">
                {o.name}
              </Chip>
            ))}
          </div>
        </Chip.Group>
      );
    }
  }

  return (
    <div className={classes.row} role="group" aria-label={label} data-testid="filter-row">
      <NativeSelect
        size="xs"
        className={classes.rowGrow}
        aria-label={t("Column, {{label}}", { label })}
        data={properties.map((p) => ({ value: p.id, label: p.name }))}
        value={condition.propertyId}
        onChange={(e) => {
          const next = properties.find((p) => p.id === e.currentTarget.value);
          if (next) onChange(withProperty(condition, next));
        }}
      />
      <NativeSelect
        size="xs"
        className={classes.rowGrow}
        aria-label={t("Operator, {{label}}", { label })}
        data={(property ? operatorsFor(property.type) : []).map((op) => ({ value: op, label: t(operatorLabel(op)) }))}
        value={condition.operator}
        onChange={(e) => {
          if (property) onChange(withOperator(condition, property, e.currentTarget.value as FilterCondition["operator"]));
        }}
      />
      {input && <div className={classes.rowGrow}>{input}</div>}
      <ActionIcon variant="subtle" color="red" aria-label={t("Remove condition, {{label}}", { label })} onClick={onRemove}>
        <IconTrash size={14} />
      </ActionIcon>
    </div>
  );
}

interface GroupEditorProps {
  group: FilterGroup;
  path: number[];
  properties: TableProperty[];
  total: number;
  update: (path: number[], fn: (g: FilterGroup) => FilterGroup) => void;
  onRemoveGroup?: () => void;
}

function GroupEditor({ group, path, properties, total, update, onRemoveGroup }: GroupEditorProps) {
  const { t } = useTranslation();
  const nested = path.length > 0;
  const canAdd = total < MAX_CONDITIONS && properties.length > 0;
  const addCondition = () =>
    update(path, (g) => ({ ...g, conditions: [...g.conditions, defaultCondition(properties[0])] }));

  return (
    <div className={nested ? classes.group : undefined} role="group" aria-label={nested ? t("Condition group") : t("Conditions")}>
      <Stack gap={6}>
        {(group.conditions.length > 1 || nested) && (
          <Group justify="space-between" gap="xs">
            {group.conditions.length > 1 ? (
              <SegmentedControl
                size="xs"
                aria-label={t("Combine conditions with")}
                data={[
                  { value: "and", label: t("And") },
                  { value: "or", label: t("Or") },
                ]}
                value={group.op}
                onChange={(op) => update(path, (g) => ({ ...g, op: op as "and" | "or" }))}
              />
            ) : (
              <span />
            )}
            {nested && onRemoveGroup && (
              <ActionIcon variant="subtle" color="red" aria-label={t("Remove group")} onClick={onRemoveGroup}>
                <IconTrash size={14} />
              </ActionIcon>
            )}
          </Group>
        )}
        {group.conditions.map((item, i) => {
          if (isGroup(item)) {
            return (
              <GroupEditor
                key={i}
                group={item}
                path={[...path, i]}
                properties={properties}
                total={total}
                update={update}
                onRemoveGroup={() => update(path, (g) => ({ ...g, conditions: g.conditions.filter((_, idx) => idx !== i) }))}
              />
            );
          }
          const n = i + 1;
          const label = nested ? t("group condition {{n}}", { n }) : t("condition {{n}}", { n });
          return (
            <ConditionRow
              key={i}
              condition={item}
              properties={properties}
              label={label}
              onChange={(next) =>
                update(path, (g) => ({ ...g, conditions: g.conditions.map((c, idx) => (idx === i ? next : c)) }))
              }
              onRemove={() => update(path, (g) => ({ ...g, conditions: g.conditions.filter((_, idx) => idx !== i) }))}
            />
          );
        })}
        <Group gap="xs">
          <Button size="compact-sm" variant="subtle" leftSection={<IconPlus size={14} />} disabled={!canAdd} onClick={addCondition}>
            {nested ? t("Add condition to group") : t("Add condition")}
          </Button>
          {!nested && (
            <Button
              size="compact-sm"
              variant="subtle"
              disabled={!canAdd || group.conditions.some(isGroup)}
              onClick={() =>
                update([], (g) => ({
                  ...g,
                  conditions: [...g.conditions, { op: group.op === "and" ? "or" : "and", conditions: [defaultCondition(properties[0])] }],
                }))
              }
            >
              {t("Add group")}
            </Button>
          )}
        </Group>
      </Stack>
    </div>
  );
}

export function FilterButton({ properties, value, onChange, disabled, openRequest }: FilterButtonProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const cleaned = useMemo(() => dropMissingColumns(value, properties), [value, properties]);
  const [draft, setDraft] = useState<FilterGroup>(() => cleaned ?? emptyGroup());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // The grid asks for the builder to open (for example from a column menu).
  useEffect(() => {
    if (openRequest) setOpened(true);
  }, [openRequest]);

  // Follow outside changes to the saved filter, but never throw away unfinished rows.
  const key = JSON.stringify(cleaned);
  useEffect(() => {
    setDraft((d) => (sameFilter(pruneFilter(d, properties), pruneFilter(cleaned, properties)) ? d : cleaned ?? emptyGroup()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const count = countConditions(cleaned);
  const total = countConditions(draft);

  const apply = (next: FilterGroup) => {
    setDraft(next);
    const pruned = pruneFilter(next, properties);
    if (!sameFilter(pruned, pruneFilter(value, properties))) onChangeRef.current(pruned);
  };

  const update = (path: number[], fn: (g: FilterGroup) => FilterGroup) => apply(updateGroupAt(draft, path, fn));

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" withinPortal trapFocus>
      <Popover.Target>
        <Button
          variant={count ? "light" : "subtle"}
          color={count ? "blue" : "gray"}
          size="compact-sm"
          disabled={disabled}
          leftSection={<IconFilter size={16} />}
          rightSection={count ? <Badge size="xs" circle>{count}</Badge> : null}
          onClick={() => setOpened((o) => !o)}
          aria-label={count ? t("Filter, {{count}} active", { count }) : t("Filter")}
          aria-haspopup="dialog"
          aria-expanded={opened}
        >
          {t("Filter")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown style={{ width: "min(620px, calc(100vw - 24px))" }}>
        <Stack gap="xs">
          {draft.conditions.length === 0 && (
            <Text size="sm" c="dimmed">
              {t("No filters yet. Add one to show only the rows you want.")}
            </Text>
          )}
          <GroupEditor group={draft} path={[]} properties={properties} total={total} update={update} />
          {draft.conditions.length > 0 && (
            <Group justify="flex-end">
              <Button
                size="compact-sm"
                variant="subtle"
                color="gray"
                onClick={() => {
                  setDraft(emptyGroup());
                  if (value) onChange(null);
                }}
              >
                {t("Clear all")}
              </Button>
            </Group>
          )}
          {total >= MAX_CONDITIONS && (
            <Text size="xs" c="dimmed">
              {t("A filter can have up to 30 conditions.")}
            </Text>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
