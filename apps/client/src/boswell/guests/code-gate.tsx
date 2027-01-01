// BoswellOS page sharing (AGPL-3.0).
// The sign-in step of the guest page: "{name} shared a page with you", send a
// 6-digit code to the masked address, one field for the code.
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Paper, Stack, Text, TextInput, Title } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { codeErrorKind, guestApi, GuestApiError } from "./guest-api";
import classes from "./guests.module.css";

export const RESEND_WAIT_SECONDS = 60;

export function GoneMessage() {
  const { t } = useTranslation();
  return (
    <div className={classes.center}>
      <Paper className={classes.card} p="lg" withBorder role="alert">
        <Text>
          {t("This link doesn't work any more. Ask the person who shared it for a new one.")}
        </Text>
      </Paper>
    </div>
  );
}

interface CodeGateProps {
  grantId: string;
  linkKey: string;
  maskedEmail: string;
  invitedBy: string;
  onSignedIn: () => void;
  onGone: () => void;
}

type Message = "wrong" | "expired" | "tooMany" | "network" | "sendLimit" | null;

export function CodeGate({
  grantId,
  linkKey,
  maskedEmail,
  invitedBy,
  onSignedIn,
  onGone,
}: CodeGateProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<"intro" | "code">("intro");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const input = useRef<HTMLInputElement>(null);
  // state is a render late: the last digit and the button can both get past `busy`
  const inFlight = useRef(false);

  useEffect(() => {
    if (sentAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [sentAt]);

  const waitLeft =
    sentAt === null
      ? 0
      : Math.max(0, RESEND_WAIT_SECONDS - Math.floor((now - sentAt) / 1000));

  async function send() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await guestApi.sendCode(grantId, linkKey);
      setStep("code");
      setCode("");
      setNow(Date.now());
      setSentAt(Date.now());
      setTimeout(() => input.current?.focus(), 0);
    } catch (err) {
      const kind = codeErrorKind(err);
      if (kind === "gone") onGone();
      else if (err instanceof GuestApiError && err.status === 429) setMessage("sendLimit");
      else setMessage("network");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function verify(value: string) {
    if (inFlight.current || value.length !== 6) return;
    inFlight.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await guestApi.verify(grantId, linkKey, value);
      // stays locked: the page is about to replace this screen
      onSignedIn();
    } catch (err) {
      inFlight.current = false;
      setBusy(false);
      const kind = codeErrorKind(err);
      if (kind === "gone") {
        onGone();
        return;
      }
      setMessage(kind);
      if (kind === "wrong") {
        setCode("");
        setTimeout(() => input.current?.focus(), 0);
      }
    }
  }

  function onChange(raw: string) {
    // a pasted "123 456" or "123-456" works
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    if (message === "wrong") setMessage(null);
    if (digits.length === 6) void verify(digits);
  }

  const errorText: Record<Exclude<Message, null>, string> = {
    wrong: t("That code isn't right. Check it and try again."),
    expired: t("That code has expired. Send a new code."),
    tooMany: t("Too many tries. Wait a little, then send a new code."),
    sendLimit: t("We've sent a few codes already. Wait a few minutes and try again."),
    network: t("Something went wrong. Check your connection and try again."),
  };

  return (
    <div className={classes.center}>
      <Paper className={classes.card} p="lg" withBorder component="main">
        <Stack gap="md">
          <Title order={2} size="h3">
            {t("{{name}} shared a page with you", { name: invitedBy })}
          </Title>

          {step === "intro" ? (
            <>
              <Text>
                {t("We'll send a 6-digit code to {{email}}", { email: maskedEmail })}
              </Text>
              {message && (
                <Alert color="red" variant="light" role="alert">
                  {errorText[message]}
                </Alert>
              )}
              <Button onClick={() => void send()} loading={busy}>
                {t("Send code")}
              </Button>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void verify(code);
              }}
            >
              <Stack gap="md">
                <Text>
                  {t("We sent a 6-digit code to {{email}}. It works for 10 minutes.", {
                    email: maskedEmail,
                  })}
                </Text>
                <TextInput
                  ref={input}
                  className={classes.codeInput}
                  label={t("6-digit code")}
                  value={code}
                  onChange={(e) => onChange(e.currentTarget.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={12}
                  disabled={busy}
                  error={message ? errorText[message] : undefined}
                  data-autofocus
                />
                <Button type="submit" loading={busy} disabled={code.length !== 6}>
                  {t("Open the page")}
                </Button>
                <Button
                  variant="subtle"
                  onClick={() => void send()}
                  disabled={busy || waitLeft > 0}
                >
                  {waitLeft > 0
                    ? t("Send a new code in {{seconds}} s", { seconds: waitLeft })
                    : t("Send a new code")}
                </Button>
              </Stack>
            </form>
          )}
        </Stack>
      </Paper>
    </div>
  );
}
