// BoswellOS two-step sign-in (AGPL-3.0).
// "Turn on": password, then the QR code and a code from the app, then the
// recovery codes. Closing on the last step warns that they won't be shown again.
import { FormEvent, useState } from "react";
import { Button, Code, CopyButton, Group, Modal, PasswordInput, Stack, Text, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { failureOf, twoStepApi } from "./two-step-api";
import { QrCode } from "./qr-code";
import { LeaveWarning, RecoveryCodesPanel } from "./recovery-codes-panel";

type Step = "password" | "scan" | "codes";
type Pending = { secret: string; uri: string };

interface Props {
  opened: boolean;
  onClose: () => void;
  /** The server has it on now (called as soon as the app code is accepted). */
  onEnabled: () => void;
}

export function TurnOnWindow({ opened, onClose, onEnabled }: Props) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>("password");
  const [pending, setPending] = useState<Pending | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [warn, setWarn] = useState(false);

  function close() {
    onClose();
    // Forget the key and codes, and start clean next time (after the close animation).
    setTimeout(() => {
      setStep("password");
      setPending(null);
      setCodes([]);
      setWarn(false);
    }, 250);
  }
  function tryClose() {
    if (step === "codes") setWarn(true);
    else close();
  }

  return (
    <Modal
      opened={opened}
      onClose={tryClose}
      title={t("Turn on two-step sign-in")}
      centered
      trapFocus
      closeOnClickOutside={step !== "codes"}
    >
      {step === "password" && (
        <PasswordStep
          onNext={(p) => {
            setPending(p);
            setStep("scan");
          }}
        />
      )}
      {step === "scan" && pending && (
        <ScanStep
          pending={pending}
          onDone={(c) => {
            setPending(null);
            setCodes(c);
            setStep("codes");
            onEnabled();
          }}
        />
      )}
      {step === "codes" && (
        <Stack>
          {warn && <LeaveWarning onStay={() => setWarn(false)} onLeave={close} />}
          <RecoveryCodesPanel codes={codes} onDone={close} />
        </Stack>
      )}
    </Modal>
  );
}

function PasswordStep({ onNext }: { onNext: (p: Pending) => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const started = await twoStepApi.start(password);
      setPassword("");
      onNext(started);
    } catch (err) {
      const f = failureOf(err);
      setError(
        f.kind === "wrongPassword"
          ? t("That password didn't work.")
          : f.message || t("Something went wrong. Try again."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <Stack>
        <Text size="sm">{t("Enter your password to start.")}</Text>
        <PasswordInput
          data-autofocus
          label={t("Password")}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          error={error}
          errorProps={{ role: "alert" }}
        />
        <Group justify="flex-end">
          <Button type="submit" loading={busy} disabled={!password}>
            {t("Continue")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

function ScanStep({ pending, onDone }: { pending: Pending; onDone: (codes: string[]) => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (code.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { recoveryCodes } = await twoStepApi.enable(code);
      onDone(recoveryCodes);
    } catch (err) {
      const f = failureOf(err);
      setError(
        f.kind === "wrongCode" ? t("That code didn't work.") : f.message || t("Something went wrong. Try again."),
      );
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  const { secret, uri } = pending;
  return (
    <form onSubmit={submit}>
      <Stack>
        <Text size="sm">
          {t("Scan this with an authenticator app, such as Google Authenticator, 1Password or Authy.")}
        </Text>
        <Group justify="center">
          <QrCode value={uri} />
        </Group>
        <Text size="sm">{t("Or type this key into the app:")}</Text>
        <Group gap="xs" wrap="nowrap" align="center">
          <Code style={{ overflowWrap: "anywhere", flex: 1 }} aria-label={t("Setup key")}>
            {secret.match(/.{1,4}/g)?.join(" ")}
          </Code>
          <CopyButton value={secret}>
            {({ copied, copy }) => (
              <Button variant="default" size="xs" onClick={copy}>
                {copied ? t("Copied") : t("Copy")}
              </Button>
            )}
          </CopyButton>
        </Group>
        <TextInput
          label={t("Code from the app")}
          description={t("The 6 digits it shows now.")}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.currentTarget.value.replace(/\D/g, "").slice(0, 6))}
          error={error}
          errorProps={{ role: "alert" }}
        />
        <Group justify="flex-end">
          <Button type="submit" loading={busy} disabled={code.length !== 6}>
            {t("Turn on")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
