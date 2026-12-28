// BoswellOS databases (AGPL-3.0).
import {
  IconAlignLeft,
  IconAt,
  IconCalendar,
  IconCircleChevronDown,
  IconFileText,
  IconHash,
  IconLink,
  IconList,
  IconPhone,
  IconSquareCheck,
  type TablerIcon,
} from "@tabler/icons-react";

const icons: Record<string, TablerIcon> = {
  text: IconAlignLeft,
  number: IconHash,
  checkbox: IconSquareCheck,
  date: IconCalendar,
  select: IconCircleChevronDown,
  multiSelect: IconList,
  url: IconLink,
  email: IconAt,
  phone: IconPhone,
  page: IconFileText,
};

export const iconForType = (type: string): TablerIcon => icons[type] ?? IconAlignLeft;
