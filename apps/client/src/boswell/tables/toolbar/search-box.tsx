// BoswellOS databases (AGPL-3.0).
import { useEffect, useRef, useState } from "react";
import { ActionIcon, CloseButton, TextInput } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconSearch } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { SearchBoxProps } from "../types";

export const SEARCH_DEBOUNCE_MS = 250;

export function SearchBox({ value, onChange }: SearchBoxProps) {
  const { t } = useTranslation();
  const phone = useMediaQuery("(max-width: 48em)");
  const [text, setText] = useState(value);
  const [expanded, setExpanded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Follow outside changes (for example a reset), unless the user is mid-typing.
  useEffect(() => {
    if (!pending.current) setText(value);
  }, [value]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const schedule = (next: string) => {
    if (timer.current) clearTimeout(timer.current);
    pending.current = true;
    timer.current = setTimeout(() => {
      pending.current = false;
      timer.current = null;
      onChangeRef.current(next);
    }, SEARCH_DEBOUNCE_MS);
  };

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pending.current = false;
    setText("");
    onChange("");
  };

  if (phone && !expanded && !text) {
    return (
      <ActionIcon variant="subtle" color="gray" aria-label={t("Search")} onClick={() => setExpanded(true)}>
        <IconSearch size={16} />
      </ActionIcon>
    );
  }

  return (
    <TextInput
      size="xs"
      type="search"
      role="searchbox"
      aria-label={t("Search rows")}
      placeholder={t("Search")}
      leftSection={<IconSearch size={14} />}
      value={text}
      autoFocus={!!phone && expanded}
      style={{ width: phone ? 180 : 200 }}
      onChange={(e) => {
        setText(e.currentTarget.value);
        schedule(e.currentTarget.value);
      }}
      onBlur={() => {
        if (phone && !text) setExpanded(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && text) {
          e.preventDefault();
          clear();
        }
      }}
      rightSection={
        text ? <CloseButton size="sm" aria-label={t("Clear search")} onMouseDown={(e) => e.preventDefault()} onClick={clear} /> : null
      }
    />
  );
}
