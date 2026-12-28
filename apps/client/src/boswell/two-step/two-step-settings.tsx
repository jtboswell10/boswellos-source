// BoswellOS two-step sign-in (AGPL-3.0).
// The "Two-step sign-in" line on My Profile (Account settings).
import { useState } from "react";
import { Badge, Button, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { twoStepApi } from "./two-step-api";
import { TurnOnWindow } from "./turn-on-window";
import { ManageMode, ManageWindow } from "./manage-window";

export const TWO_STEP_STATUS_KEY = ["two-step", "status"];
export const LOW_CODES = 3;

export function TwoStepSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [turningOn, setTurningOn] = useState(false);
  const [manage, setManage] = useState<ManageMode | null>(null);
  const { data } = useQuery({ queryKey: TWO_STEP_STATUS_KEY, queryFn: twoStepApi.status });
  const refresh = () => {
    // Turning it on signs out the other devices, so the list below changes too.
    void qc.invalidateQueries({ queryKey: ['session-list'] });
    return qc.invalidateQueries({ queryKey: TWO_STEP_STATUS_KEY });
  };
  const enabled = data?.enabled === true;
  const left = data?.recoveryCodesLeft ?? 0;
  const low = enabled && left <= LOW_CODES;

  return (
    <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
      <div style={{ minWidth: 0, flex: "1 1 220px" }}>
        <Group gap="xs" align="center">
          <Text size="md">{t("Two-step sign-in")}</Text>
          {data && (
            <Badge color={enabled ? "green" : "gray"} variant="light" aria-label={enabled ? t("On") : t("Off")}>
              {enabled ? t("On") : t("Off")}
            </Badge>
          )}
        </Group>
        <Text size="sm" c="dimmed">
          {t("Asks for a code from an authenticator app when you sign in, as well as your password.")}
        </Text>
        {enabled && (
          <Text size="sm" c={low ? "orange" : "dimmed"} mt={4} role={low ? "alert" : undefined}>
            {low
              ? left === 0
                ? t("You have no recovery codes left. Make new ones.")
                : t("Only {{count}} recovery codes left. Make new ones.", { count: left })
              : t("{{count}} recovery codes left.", { count: left })}
          </Text>
        )}
      </div>

      {data && !enabled && (
        <Button variant="default" onClick={() => setTurningOn(true)} style={{ whiteSpace: "nowrap" }}>
          {t("Turn on")}
        </Button>
      )}
      {enabled && (
        <Group gap="xs">
          <Button variant="default" onClick={() => setManage("codes")}>
            {t("New recovery codes")}
          </Button>
          <Button variant="default" color="red" onClick={() => setManage("off")}>
            {t("Turn off")}
          </Button>
        </Group>
      )}

      <TurnOnWindow opened={turningOn} onClose={() => setTurningOn(false)} onEnabled={refresh} />
      <ManageWindow
        mode={manage}
        onClose={() => setManage(null)}
        onChanged={(m) => {
          refresh();
          if (m === "off") notifications.show({ message: t("Two-step sign-in is off.") });
        }}
      />
    </Group>
  );
}
