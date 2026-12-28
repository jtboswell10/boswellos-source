// BoswellOS databases (AGPL-3.0).
import { Button, Menu } from "@mantine/core";
import { IconCheck, IconLayoutKanban } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { TableProperty } from "../types";

export interface GroupByMenuProps {
  /** The select columns. */
  properties: TableProperty[];
  value: string | undefined;
  onChange: (propertyId: string) => void;
}

export function GroupByMenu({ properties, value, onChange }: GroupByMenuProps) {
  const { t } = useTranslation();
  const current = properties.find((p) => p.id === value);
  return (
    <Menu position="bottom-end" shadow="md" withinPortal>
      <Menu.Target>
        <Button
          variant="subtle"
          color="gray"
          size="compact-sm"
          leftSection={<IconLayoutKanban size={16} />}
          aria-label={t("Group by")}
          aria-haspopup="menu"
        >
          {current ? `${t("Group by")}: ${current.name}` : t("Group by")}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t("Group by")}</Menu.Label>
        {properties.length === 0 && <Menu.Item disabled>{t("No select columns")}</Menu.Item>}
        {properties.map((p) => (
          <Menu.Item
            key={p.id}
            aria-current={p.id === value ? "true" : undefined}
            rightSection={p.id === value ? <IconCheck size={14} /> : null}
            onClick={() => onChange(p.id)}
          >
            {p.name}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
