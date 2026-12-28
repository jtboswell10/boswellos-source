// BoswellOS databases (AGPL-3.0).
import { useId, useState } from "react";
import { ActionIcon, Button, Popover, Stack, Text, TextInput } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { AddPropertyButtonProps, PropertyType, SelectOption } from "../types";
import { hasOptions, isNameTaken } from "./column-helpers";
import { SelectOptionsEditor } from "./select-options-editor";
import { TypePicker } from "./type-picker";

export function AddPropertyButton({ existingNames, onAdd }: AddPropertyButtonProps) {
  const { t } = useTranslation();
  const uid = useId();
  const [opened, setOpened] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<PropertyType>("text");
  const [options, setOptions] = useState<SelectOption[]>([]);

  const trimmed = name.trim();
  const taken = isNameTaken(trimmed, existingNames);
  const error = taken ? t("A column with that name already exists.") : null;
  const canSubmit = trimmed !== "" && !taken;

  const reset = () => {
    setName("");
    setType("text");
    setOptions([]);
  };

  const submit = () => {
    if (!canSubmit) return;
    onAdd({
      name: trimmed,
      type,
      ...(hasOptions(type) ? { typeOptions: { options } } : {}),
    });
    reset();
    setOpened(false);
  };

  return (
    <Popover
      opened={opened}
      onChange={(o) => {
        setOpened(o);
        if (!o) reset();
      }}
      position="bottom-end"
      shadow="md"
      withinPortal
      trapFocus
    >
      <Popover.Target>
        <ActionIcon variant="subtle" color="gray" aria-label={t("Add column")} aria-haspopup="dialog" aria-expanded={opened} onClick={() => setOpened((o) => !o)}>
          <IconPlus size={16} />
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown style={{ width: "min(340px, calc(100vw - 24px))", maxHeight: "calc(100dvh - 140px)", overflowY: "auto" }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Stack gap="xs">
            <TextInput
              size="xs"
              data-autofocus
              label={t("Column name")}
              value={name}
              error={error}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            <Text size="xs" fw={500}>
              {t("Type")}
            </Text>
            <TypePicker name={`${uid}-type`} value={type} onChange={setType} legend={t("Column type")} />
            {hasOptions(type) && (
              <Stack gap={4}>
                <Text size="xs" fw={500}>
                  {t("Options")}
                </Text>
                <SelectOptionsEditor options={options} onChange={setOptions} />
              </Stack>
            )}
            <Button type="submit" size="xs" disabled={!canSubmit}>
              {t("Add column")}
            </Button>
          </Stack>
        </form>
      </Popover.Dropdown>
    </Popover>
  );
}
