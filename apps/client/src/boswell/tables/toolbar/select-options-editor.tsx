// BoswellOS databases (AGPL-3.0).
import { useState } from "react";
import { ActionIcon, ColorSwatch, Group, Menu, Stack, Text, TextInput, Button } from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { OPTION_COLORS, type OptionColor, type SelectOption, type SelectOptionsEditorProps } from "../types";
import { COLOR_LABELS, MANTINE_COLOR, newOptionId } from "./option-colors";
import { moveItem } from "./column-helpers";

function uniqueId(options: SelectOption[]): string {
  const taken = new Set(options.map((o) => o.id));
  let id = newOptionId();
  while (taken.has(id)) id = newOptionId();
  return id;
}

function swatchColor(color: OptionColor): string {
  return `var(--mantine-color-${MANTINE_COLOR[color]}-filled)`;
}

interface RowProps {
  option: SelectOption;
  index: number;
  count: number;
  onRename: (name: string) => void;
  onColor: (color: OptionColor) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
}

function OptionRow({ option, index, count, onRename, onColor, onMove, onRemove }: RowProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(option.name);
  const [seen, setSeen] = useState(option.name);
  if (seen !== option.name) {
    setSeen(option.name);
    setText(option.name);
  }
  const commit = () => {
    const next = text.trim();
    if (!next) {
      setText(option.name);
      return;
    }
    if (next !== option.name) onRename(next);
    setText(next);
  };
  return (
    <Group gap={4} wrap="nowrap" role="group" aria-label={option.name} data-testid="option-row">
      <Menu withinPortal={false} position="bottom-start" shadow="md">
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            color="gray"
            aria-label={t("Color for {{name}}: {{color}}", { name: option.name, color: t(COLOR_LABELS[option.color]) })}
          >
            <ColorSwatch color={swatchColor(option.color)} size={16} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          {OPTION_COLORS.map((c) => (
            <Menu.Item
              key={c}
              leftSection={<ColorSwatch color={swatchColor(c)} size={14} />}
              onClick={() => onColor(c)}
              aria-current={c === option.color ? "true" : undefined}
              fw={c === option.color ? 600 : undefined}
            >
              {t(COLOR_LABELS[c])}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
      <TextInput
        size="xs"
        style={{ flex: 1, minWidth: 0 }}
        aria-label={t("Option name")}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            setText(option.name);
          }
        }}
      />
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        disabled={index === 0}
        aria-label={t("Move {{name}} up", { name: option.name })}
        onClick={() => onMove(-1)}
      >
        <IconArrowUp size={14} />
      </ActionIcon>
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        disabled={index === count - 1}
        aria-label={t("Move {{name}} down", { name: option.name })}
        onClick={() => onMove(1)}
      >
        <IconArrowDown size={14} />
      </ActionIcon>
      <ActionIcon
        variant="subtle"
        color="red"
        size="sm"
        aria-label={t("Remove {{name}}", { name: option.name })}
        onClick={onRemove}
      >
        <IconTrash size={14} />
      </ActionIcon>
    </Group>
  );
}

export function SelectOptionsEditor({ options, onChange }: SelectOptionsEditorProps) {
  const { t } = useTranslation();
  const [newName, setNewName] = useState("");

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    const color = OPTION_COLORS[options.length % OPTION_COLORS.length];
    onChange([...options, { id: uniqueId(options), name, color }]);
    setNewName("");
  };

  return (
    <Stack gap={6}>
      {options.length === 0 && (
        <Text size="xs" c="dimmed">
          {t("No options yet.")}
        </Text>
      )}
      {options.map((o, i) => (
        <OptionRow
          key={o.id}
          option={o}
          index={i}
          count={options.length}
          onRename={(name) => onChange(options.map((x) => (x.id === o.id ? { ...x, name } : x)))}
          onColor={(color) => onChange(options.map((x) => (x.id === o.id ? { ...x, color } : x)))}
          onMove={(d) => onChange(moveItem(options, i, d))}
          onRemove={() => onChange(options.filter((x) => x.id !== o.id))}
        />
      ))}
      <Group gap={6} wrap="nowrap">
        <TextInput
          size="xs"
          style={{ flex: 1, minWidth: 0 }}
          aria-label={t("New option name")}
          placeholder={t("New option")}
          value={newName}
          onChange={(e) => setNewName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button
          size="compact-sm"
          variant="light"
          leftSection={<IconPlus size={14} />}
          disabled={!newName.trim()}
          onClick={add}
        >
          {t("Add option")}
        </Button>
      </Group>
    </Stack>
  );
}
