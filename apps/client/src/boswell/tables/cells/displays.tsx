// BoswellOS databases (AGPL-3.0).
import { ActionIcon, Anchor, Checkbox, Text } from "@mantine/core";
import { IconPencil } from "@tabler/icons-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { usePageQuery } from "@/features/page/queries/page-query";
import { buildPageUrl, getPageTitle } from "@/features/page/page.utils";
import {
  formatDateValue,
  formatNumber,
  hrefFor,
  isDateValue,
  isEmptyCell,
  isPageValue,
  optionById,
  optionsOf,
  pillStyle,
} from "./format";
import type { DisplayProps } from "./env";
import classes from "../tables.module.css";

const textClass = (wrap: boolean) => (wrap ? classes.textWrap : classes.textClip);

export function TextDisplay({ value, wrap }: DisplayProps) {
  if (typeof value !== "string" || value === "") return null;
  return <span className={textClass(wrap)}>{value}</span>;
}

export function NumberDisplay({ property, value, wrap }: DisplayProps) {
  if (typeof value !== "number") return null;
  return (
    <span className={`${textClass(wrap)} ${classes.numberText}`}>
      {formatNumber(value, property.typeOptions?.format ?? "plain")}
    </span>
  );
}

export function CheckboxDisplay({ value, property }: DisplayProps) {
  return (
    <Checkbox
      checked={value === true}
      readOnly
      tabIndex={-1}
      size="xs"
      aria-label={property.name}
      styles={{ input: { pointerEvents: "none" } }}
    />
  );
}

export function DateDisplay({ property, value, wrap }: DisplayProps) {
  if (!isDateValue(value)) return null;
  return (
    <span className={textClass(wrap)}>
      {formatDateValue(value, !!property.typeOptions?.includeTime)}
    </span>
  );
}

function Pill({ name, color }: { name: string; color: string }) {
  return (
    <span className={classes.pill} style={pillStyle(color)}>
      {name}
    </span>
  );
}

export function SelectDisplay({ property, value }: DisplayProps) {
  if (typeof value !== "string") return null;
  const option = optionById(optionsOf(property), value);
  if (!option) return null;
  return <Pill name={option.name} color={option.color} />;
}

export function MultiSelectDisplay({ property, value, wrap }: DisplayProps) {
  if (!Array.isArray(value)) return null;
  const options = optionsOf(property);
  const chosen = value
    .map((id) => optionById(options, id))
    .filter((o): o is NonNullable<typeof o> => !!o);
  if (chosen.length === 0) return null;
  return (
    <span className={wrap ? classes.pillsWrap : classes.pillsClip}>
      {chosen.map((o) => (
        <Pill key={o.id} name={o.name} color={o.color} />
      ))}
    </span>
  );
}

export function LinkDisplay({ property, value, wrap, onEdit }: DisplayProps) {
  const { t } = useTranslation();
  const text = typeof value === "string" ? value : "";
  const href = text ? hrefFor(property.type, text) : null;
  return (
    <span className={classes.linkCell}>
      {text &&
        (href ? (
          <Anchor
            href={href}
            target={property.type === "url" ? "_blank" : undefined}
            rel="noopener noreferrer"
            size="sm"
            className={textClass(wrap)}
            onClick={(e) => e.stopPropagation()}
          >
            {text}
          </Anchor>
        ) : (
          <span className={textClass(wrap)}>{text}</span>
        ))}
      {onEdit && (
        <ActionIcon
          variant="subtle"
          color="gray"
          size="xs"
          className={classes.pencil}
          aria-label={t("Edit {{name}}", { name: property.name })}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
        >
          <IconPencil size={13} />
        </ActionIcon>
      )}
    </span>
  );
}

export function PageDisplay({ value }: DisplayProps) {
  const { t } = useTranslation();
  const pageId = isPageValue(value) ? value.pageId : undefined;
  const { data: page, isError } = usePageQuery({ pageId });
  if (!pageId) return null;
  if (isError) return <Text size="sm" c="dimmed">{t("Page not available")}</Text>;
  if (!page) return <Text size="sm" c="dimmed">{"…"}</Text>;
  return (
    <Anchor
      component={Link}
      to={buildPageUrl(page.space?.slug, page.slugId, page.title)}
      size="sm"
      className={classes.textClip}
      onClick={(e: React.MouseEvent) => e.stopPropagation()}
    >
      {page.icon ? `${page.icon} ` : ""}
      {getPageTitle(page.title, page.isBase, t)}
    </Anchor>
  );
}

