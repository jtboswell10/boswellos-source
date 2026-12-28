// BoswellOS two-step sign-in (AGPL-3.0).
// "New recovery codes" and "Turn off": both ask for the password and a code
// (an app code or a recovery code).
import { FormEvent, useState } from "react";
import { Button, Group, Modal, PasswordInput, Stack, Text, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { failureOf, twoStepApi } from "./two-step-api";
import { LeaveWarning, RecoveryCodesPanel } from "./recovery-codes-panel";

export type ManageMode = "codes" | "off";

interface Props {
  mode: ManageMode | null;
  onClose: () => void;
  /** Called once the change has gone through. */
  onChanged: (mode: ManageMode) => void;
}

export function ManageWindow({ mode, onClose, onChanged }: Props) {
  const { t } = useTranslation();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [warn, setWarn] = useState(false);
  const title = mode === "off" ? t("Turn off two-step sign-in") : t("New recovery codes");

  function close() {
    onClose();
    setTimeout(() => {
      setCodes(null);
      setWarn(false);
    }, 250);
  }
  function tryClose() {
    if (codes) setWarn(true);
    else close();
  }

  return (
    <Modal opened={mode !== null} onClose={tryClose} title={title} centered trapFocus closeOnClickOutside={!codes}>
      {mode && !codes && (
        <AskStep
          mode={mode}
          onDone={(newCodes) => {
            onChanged(mode);
            if (newCodes) setCodes(newCodes);
            else close();
          }}
        />
      )}
      {codes && (
        <Stack>
          {warn && <LeaveWarning onStay={() => setWarn(false)} onLeave={close} />}
          <RecoveryCodesPanel codes={codes} onDone={close} />
        </Stack>
      )}
    </Modal>
  );
}

function AskStep({ mode, onDone }: { mode: ManageMode; onDone: (codes: string[] | null) => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password || !code.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "off") {
        await twoStepApi.disable(password, code.trim());
        onDone(null);
      } else {
        const out = await twoStepApi.newCodes(password, code.trim());
        onDone(out.recoveryCodes);
      }
    } catch (err) {
      const f = failureOf(err);
      setError(
        f.kind === "wrongPassword"
          ? t("That password didn't work.")
          : f.kind === "wrongCode"
            ? t("That code didn't work.")
            : f.message || t("Something went wrong. Try again."),
      );
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <Stack>
        <Text size="sm">
          {mode === "off"
            ? t("Enter your password and a code to turn it off.")
            : t("Enter your password and a code. The old recovery codes will stop working.")}
        </Text>
        <PasswordInput
          data-autofocus
          label={t("Password")}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
        />
        <TextInput
          label={t("Code")}
          description={t("From your authenticator app, or a recovery code.")}
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.currentTarget.value)}
          error={error}
          errorProps={{ role: "alert" }}
        />
        <Group justify="flex-end">
          <Button
            type="submit"
            color={mode === "off" ? "red" : undefined}
            loading={busy}
            disabled={!password || !code.trim()}
          >
            {mode === "off" ? t("Turn off") : t("Make new codes")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
