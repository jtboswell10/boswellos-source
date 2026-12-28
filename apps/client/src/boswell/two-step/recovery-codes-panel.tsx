// BoswellOS two-step sign-in (AGPL-3.0).
// The 10 recovery codes, shown once: Copy, Download, and a box that has to be
// ticked before "Done" works.
import { useState } from "react";
import { Alert, Button, Checkbox, CopyButton, Group, SimpleGrid, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { recoveryCodesText } from "./two-step-api";

export function RecoveryCodesPanel({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(false);

  function download() {
    const url = URL.createObjectURL(new Blob([recoveryCodesText(codes)], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "boswellos-recovery-codes.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <Stack gap="sm">
      <Text size="sm">
        {t("If you lose your phone, each of these codes lets you sign in once. Keep them somewhere safe. They won't be shown again.")}
      </Text>
      <SimpleGrid cols={2} spacing="xs" aria-label={t("Recovery codes")} role="list">
        {codes.map((c) => (
          <Text key={c} ff="monospace" size="sm" role="listitem" data-testid="recovery-code">
            {c}
          </Text>
        ))}
      </SimpleGrid>
      <Group gap="xs">
        <CopyButton value={codes.join("\n")}>
          {({ copied, copy }) => (
            <Button variant="default" size="xs" onClick={copy}>
              {copied ? t("Copied") : t("Copy")}
            </Button>
          )}
        </CopyButton>
        <Button variant="default" size="xs" onClick={download}>
          {t("Download")}
        </Button>
      </Group>
      <Checkbox
        checked={saved}
        onChange={(e) => setSaved(e.currentTarget.checked)}
        label={t("I've saved these codes")}
      />
      <Group justify="flex-end">
        <Button disabled={!saved} onClick={onDone}>
          {t("Done")}
        </Button>
      </Group>
    </Stack>
  );
}

export function LeaveWarning({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  const { t } = useTranslation();
  return (
    <Alert color="orange" role="alert" title={t("Close without saving your codes?")}>
      <Text size="sm" mb="sm">
        {t("These codes won't be shown again. Two-step sign-in is already on.")}
      </Text>
      <Group gap="xs">
        <Button size="xs" onClick={onStay}>
          {t("Go back to the codes")}
        </Button>
        <Button size="xs" variant="default" onClick={onLeave}>
          {t("Close anyway")}
        </Button>
      </Group>
    </Alert>
  );
}
