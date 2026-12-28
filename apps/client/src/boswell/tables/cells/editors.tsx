// BoswellOS databases (AGPL-3.0).
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Group,
  Popover,
  ScrollArea,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
  UnstyledButton,
} from "@mantine/core";
import { DatePicker, TimeInput } from "@mantine/dates";
import { IconCheck, IconPlus, IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useSearchSuggestionsQuery } from "@/features/search/queries/search-query";
import { getPageTitle } from "@/features/page/page.utils";
import type { CellValue, DateValue, SelectOption } from "../types";
import {
  filterOptions,
  hasOptionNamed,
  isDateValue,
  joinDateTime,
  normalizeDateValue,
  numberToInput,
  optionsOf,
  parseCellText,
  pillStyle,
  splitDateTime,
  toggleId,
  todayString,
  isPageValue,
} from "./format";
import { useCellEnv, type CommitNav, type EditorProps } from "./env";
import classes from "../tables.module.css";

// ---------------------------------------------------------------------------
// Inline text-like editors: text, number, url, email, phone
// ---------------------------------------------------------------------------

function initialBoxText(props: EditorProps): string {
  if (props.initialText !== undefined) return props.initialText;
  const { property, value } = props;
  if (property.type === "number") return numberToInput(typeof value === "number" ? value : undefined);
  return typeof value === "string" ? value : "";
}

export function InlineEditor(props: EditorProps) {
  const { property, onCommit, onCancel } = props;
  const { t } = useTranslation();
  const [text, setText] = useState(() => initialBoxText(props));
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const multiline = property.type === "text";

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange?.(
      props.initialText !== undefined ? end : 0,
      end,
    );
    // Only on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = (nav: CommitNav = null, viaBlur = false) => {
    if (done.current) return;
    const parsed = parseCellText(property.type, text);
    if (!parsed.ok) {
      if (viaBlur) {
        done.current = true;
        onCancel();
      } else {
        setError(t(parsed.error));
      }
      return;
    }
    done.current = true;
    onCommit(parsed.value, nav);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      done.current = true;
      onCancel();
    } else if (e.key === "Enter" && !(multiline && e.shiftKey)) {
      e.preventDefault();
      finish("down");
    } else if (e.key === "Tab") {
      e.preventDefault();
      finish(e.shiftKey ? "left" : "right");
    }
  };

  const common = {
    value: text,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setText(e.currentTarget.value);
      setError(null);
    },
    onKeyDown,
    onBlur: () => finish(null, true),
    error: error ?? undefined,
    "aria-label": property.name,
    "aria-invalid": error ? true : undefined,
    variant: "unstyled" as const,
    size: "sm" as const,
    className: classes.inlineEditor,
  };

  return multiline ? (
    <Textarea
      {...common}
      ref={ref as React.Ref<HTMLTextAreaElement>}
      autosize
      minRows={1}
      maxRows={8}
    />
  ) : (
    <TextInput
      {...common}
      ref={ref as React.Ref<HTMLInputElement>}
      inputMode={property.type === "number" ? "decimal" : undefined}
    />
  );
}

// ---------------------------------------------------------------------------
// Popover shell shared by select, multiSelect, date and page
// ---------------------------------------------------------------------------

function PopoverShell({
  onClose,
  onEscape,
  children,
  width = 260,
  label,
}: {
  onClose: () => void;
  onEscape: () => void;
  children: React.ReactNode;
  width?: number;
  label: string;
}) {
  return (
    <Popover
      opened
      onClose={onClose}
      closeOnEscape={false}
      position="bottom-start"
      width={width}
      shadow="md"
      withinPortal
      trapFocus
      returnFocus={false}
      middlewares={{ flip: true, shift: true }}
    >
      <Popover.Target>
        <div className={classes.popoverAnchor} />
      </Popover.Target>
      <Popover.Dropdown
        p="xs"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            onEscape();
          }
        }}
      >
        {children}
      </Popover.Dropdown>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// select and multiSelect
// ---------------------------------------------------------------------------

export function SelectEditor(props: EditorProps) {
  const { property, value, onCommit, onCancel } = props;
  const { t } = useTranslation();
  const env = useCellEnv();
  const multi = property.type === "multiSelect";
  const [options, setOptions] = useState<SelectOption[]>(() => optionsOf(property));
  const [query, setQuery] = useState(props.initialText ?? "");
  const [chosen, setChosen] = useState<string[]>(() =>
    multi ? (Array.isArray(value) ? value : []) : typeof value === "string" ? [value] : [],
  );
  const [busy, setBusy] = useState(false);
  const finished = useRef(false);

  const shown = useMemo(() => filterOptions(options, query), [options, query]);
  const canCreate = query.trim() !== "" && !hasOptionNamed(options, query);

  const finish = (ids: string[], nav: CommitNav = null) => {
    if (finished.current) return;
    finished.current = true;
    onCommit(multi ? (ids.length ? ids : null) : ids[0] ?? null, nav);
  };

  const pick = (id: string) => {
    if (multi) setChosen((c) => toggleId(c, id));
    else finish([id]);
  };

  const create = async () => {
    const name = query.trim();
    if (!name || busy) return;
    setBusy(true);
    const made = await env.createOption(property, name);
    setBusy(false);
    if (!made) return;
    setOptions((o) => (o.some((x) => x.id === made.id) ? o : [...o, made]));
    setQuery("");
    if (multi) setChosen((c) => (c.includes(made.id) ? c : [...c, made.id]));
    else finish([made.id]);
  };

  return (
    <PopoverShell
      label={property.name}
      onClose={() => finish(chosen)}
      onEscape={() => {
        finished.current = true;
        onCancel();
      }}
    >
      <Stack gap={6}>
        <TextInput
          autoFocus
          size="xs"
          placeholder={t("Search or create an option")}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          aria-label={t("Search options")}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              // A partial name picks the first match; a name that matches nothing makes a new option.
              if (shown.length > 0) pick(shown[0].id);
              else if (canCreate) void create();
              else finish(chosen, "down");
            } else if (e.key === "Tab") {
              e.preventDefault();
              finish(chosen, e.shiftKey ? "left" : "right");
            }
          }}
        />
        <ScrollArea.Autosize mah={220}>
          <Stack gap={2} role="listbox" aria-label={t("Options")} aria-multiselectable={multi}>
            {shown.map((o) => {
              const on = chosen.includes(o.id);
              return (
                <UnstyledButton
                  key={o.id}
                  role="option"
                  aria-selected={on}
                  className={classes.optionRow}
                  onClick={() => pick(o.id)}
                >
                  <span className={classes.pill} style={pillStyle(o.color)}>
                    {o.name}
                  </span>
                  {on && <IconCheck size={14} />}
                </UnstyledButton>
              );
            })}
            {canCreate && (
              <UnstyledButton className={classes.optionRow} onClick={() => void create()}>
                <Group gap={6} wrap="nowrap">
                  <IconPlus size={14} />
                  <Text size="sm">{t("Create \"{{name}}\"", { name: query.trim() })}</Text>
                </Group>
              </UnstyledButton>
            )}
            {shown.length === 0 && !canCreate && (
              <Text size="xs" c="dimmed" px={6}>
                {t("No options yet. Type a name to make one.")}
              </Text>
            )}
          </Stack>
        </ScrollArea.Autosize>
        <Group justify="space-between" gap="xs">
          <Button
            size="compact-xs"
            variant="subtle"
            color="gray"
            leftSection={<IconX size={12} />}
            onClick={() => finish([])}
          >
            {t("Clear")}
          </Button>
          {multi && (
            <Button size="compact-xs" onClick={() => finish(chosen)}>
              {t("Done")}
            </Button>
          )}
        </Group>
      </Stack>
    </PopoverShell>
  );
}

// ---------------------------------------------------------------------------
// date
// ---------------------------------------------------------------------------

export function DateEditor(props: EditorProps) {
  const { property, value, onCommit, onCancel } = props;
  const { t } = useTranslation();
  const includeTime = !!property.typeOptions?.includeTime;
  const current: DateValue | null = isDateValue(value) ? value : null;
  const s0 = splitDateTime(current?.start);
  const e0 = splitDateTime(current?.end);
  const [startDate, setStartDate] = useState<string | null>(s0.date);
  const [startTime, setStartTime] = useState<string>(s0.time ?? "");
  const [hasEnd, setHasEnd] = useState<boolean>(!!current?.end);
  const [endDate, setEndDate] = useState<string | null>(e0.date);
  const [endTime, setEndTime] = useState<string>(e0.time ?? "");
  const finished = useRef(false);

  const build = (overrides?: { start?: string | null; end?: string | null }): DateValue | null => {
    const sd = overrides && "start" in overrides ? overrides.start : startDate;
    if (!sd) return null;
    const ed = overrides && "end" in overrides ? overrides.end : endDate;
    const out: DateValue = {
      start: joinDateTime(sd, includeTime && startTime ? startTime : null),
    };
    if (hasEnd && ed) out.end = joinDateTime(ed, includeTime && endTime ? endTime : null);
    return normalizeDateValue(out);
  };

  const finish = (v: DateValue | null, nav: CommitNav = null) => {
    if (finished.current) return;
    finished.current = true;
    onCommit(v, nav);
  };

  const simple = !includeTime && !hasEnd;

  return (
    <PopoverShell
      width={includeTime || hasEnd ? 300 : 280}
      label={property.name}
      onClose={() => finish(build())}
      onEscape={() => {
        finished.current = true;
        onCancel();
      }}
    >
      <Stack gap="xs" align="stretch">
        {hasEnd ? (
          <DatePicker
            type="range"
            value={[startDate, endDate]}
            onChange={([a, b]) => {
              setStartDate(a);
              setEndDate(b);
            }}
          />
        ) : (
          <DatePicker
            value={startDate}
            onChange={(d) => {
              setStartDate(d);
              if (simple && d) finish({ start: d });
            }}
          />
        )}
        {includeTime && (
          <Group grow gap="xs">
            <TimeInput
              size="xs"
              label={t("Start time")}
              value={startTime}
              onChange={(e) => setStartTime(e.currentTarget.value)}
            />
            {hasEnd && (
              <TimeInput
                size="xs"
                label={t("End time")}
                value={endTime}
                onChange={(e) => setEndTime(e.currentTarget.value)}
              />
            )}
          </Group>
        )}
        <Switch
          size="xs"
          label={t("End date")}
          checked={hasEnd}
          onChange={(e) => {
            const on = e.currentTarget.checked;
            setHasEnd(on);
            if (!on) setEndDate(null);
          }}
        />
        <Group justify="space-between" gap="xs">
          <Group gap={4}>
            <Button size="compact-xs" variant="subtle" onClick={() => finish({ start: todayString() })}>
              {t("Today")}
            </Button>
            <Button size="compact-xs" variant="subtle" color="gray" onClick={() => finish(null)}>
              {t("Clear")}
            </Button>
          </Group>
          {!simple && (
            <Button size="compact-xs" onClick={() => finish(build())}>
              {t("Done")}
            </Button>
          )}
        </Group>
      </Stack>
    </PopoverShell>
  );
}

// ---------------------------------------------------------------------------
// page
// ---------------------------------------------------------------------------

export function PageEditor(props: EditorProps) {
  const { property, onCommit, onCancel } = props;
  const { t } = useTranslation();
  const env = useCellEnv();
  const [query, setQuery] = useState(props.initialText ?? "");
  const [debounced, setDebounced] = useState(query);
  const finished = useRef(false);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query), 200);
    return () => clearTimeout(id);
  }, [query]);

  const { data, isFetching } = useSearchSuggestionsQuery({
    query: debounced,
    includePages: true,
    spaceId: env.spaceId,
    limit: 10,
    preload: true,
  });
  const pages = (data?.pages ?? []).filter(Boolean);

  const finish = (v: CellValue | null) => {
    if (finished.current) return;
    finished.current = true;
    onCommit(v);
  };

  return (
    <PopoverShell
      width={300}
      label={property.name}
      onClose={() => {
        if (!finished.current) {
          finished.current = true;
          onCancel();
        }
      }}
      onEscape={() => {
        finished.current = true;
        onCancel();
      }}
    >
      <Stack gap={6}>
        <TextInput
          autoFocus
          size="xs"
          placeholder={t("Search for a page")}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          aria-label={t("Search pages")}
        />
        <ScrollArea.Autosize mah={240}>
          <Stack gap={2} role="listbox" aria-label={t("Pages")}>
            {pages.map((p) => (
              <UnstyledButton
                key={p.id}
                role="option"
                aria-selected={false}
                className={classes.optionRow}
                onClick={() => finish({ pageId: p.id })}
              >
                <Text size="sm" lineClamp={1}>
                  {p.icon ? `${p.icon} ` : ""}
                  {getPageTitle(p.title, p.isBase, t)}
                </Text>
              </UnstyledButton>
            ))}
            {pages.length === 0 && !isFetching && (
              <Text size="xs" c="dimmed" px={6}>
                {t("No pages found")}
              </Text>
            )}
          </Stack>
        </ScrollArea.Autosize>
        <Button
          size="compact-xs"
          variant="subtle"
          color="gray"
          leftSection={<IconX size={12} />}
          onClick={() => finish(null)}
          style={{ alignSelf: "flex-start" }}
        >
          {t("Clear")}
        </Button>
      </Stack>
    </PopoverShell>
  );
}

