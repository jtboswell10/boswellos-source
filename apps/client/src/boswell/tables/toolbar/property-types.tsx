// BoswellOS databases (AGPL-3.0).
// Registry keyed by column type: label, one-line description and icon.
import type { ComponentType } from "react";
import {
  IconAlignLeft,
  IconCalendar,
  IconCircleChevronDown,
  IconFileText,
  IconHash,
  IconLink,
  IconListCheck,
  IconMail,
  IconPhone,
  IconSquareCheck,
} from "@tabler/icons-react";
import { PROPERTY_TYPES, type PropertyType } from "../types";

export interface PropertyTypeMeta {
  label: string;
  description: string;
  Icon: ComponentType<{ size?: number | string; stroke?: number }>;
}

export const PROPERTY_TYPE_META: Record<PropertyType, PropertyTypeMeta> = {
  text: { label: "Text", description: "Plain words or notes.", Icon: IconAlignLeft },
  number: { label: "Number", description: "Amounts, counts and percentages.", Icon: IconHash },
  checkbox: { label: "Checkbox", description: "A yes or no tick box.", Icon: IconSquareCheck },
  date: { label: "Date", description: "A day, with an optional time or end date.", Icon: IconCalendar },
  select: { label: "Select", description: "Pick one option from a list.", Icon: IconCircleChevronDown },
  multiSelect: { label: "Multi-select", description: "Pick several options from a list.", Icon: IconListCheck },
  url: { label: "Link", description: "A web address.", Icon: IconLink },
  email: { label: "Email", description: "An email address.", Icon: IconMail },
  phone: { label: "Phone", description: "A phone number.", Icon: IconPhone },
  page: { label: "Page", description: "A link to another page.", Icon: IconFileText },
};

export const TYPE_ORDER: PropertyType[] = [...PROPERTY_TYPES];
