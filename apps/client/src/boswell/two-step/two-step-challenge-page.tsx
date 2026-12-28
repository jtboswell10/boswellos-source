// BoswellOS two-step sign-in (AGPL-3.0).
// /login/mfa: the second step after the password. One field, "Code"; it sends
// itself at 6 digits. "Use a recovery code" switches the field.
import { FormEvent, useEffect, useRef, useState } from "react";
import { Anchor, Box, Button, Container, Text, TextInput, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import APP_ROUTE, { getPostLoginRedirect } from "@/lib/app-route.ts";
import { AuthLayout } from "@/features/auth/components/auth-layout.tsx";
import classes from "@/features/auth/components/auth.module.css";
import { failureOf, twoStepApi } from "./two-step-api";

export function TwoStepChallengePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const sending = useRef(false);

  async function send(value: string) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await twoStepApi.verify(value);
      navigate(getPostLoginRedirect());
    } catch (err) {
      const f = failureOf(err);
      if (f.kind === "signInAgain") {
        // The pending sign-in is gone (too long, or two-step changed). Keep the redirect.
        notifications.show({ message: t("Sign in again."), color: "red" });
        navigate(APP_ROUTE.AUTH.LOGIN + window.location.search);
        return;
      }
      setError(
        f.kind === "wrongCode"
          ? t("That code didn't work.")
          : f.kind === "locked"
            ? t("Too many wrong codes. Try again in 15 minutes.")
            : t("Something went wrong. Try again."),
      );
      setCode("");
      setBusy(false);
      sending.current = false;
      setTimeout(() => input.current?.focus(), 0);
      return;
    }
    sending.current = false;
  }

  useEffect(() => {
    if (!recovery && code.length === 6) void send(code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, recovery]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (code.trim()) void send(code.trim());
  }

  function onChange(value: string) {
    setError(null);
    setCode(recovery ? value : value.replace(/\D/g, "").slice(0, 6));
  }

  function toggle() {
    setRecovery((r) => !r);
    setCode("");
    setError(null);
    setTimeout(() => input.current?.focus(), 0);
  }

  return (
    <AuthLayout>
      <Container size={420} className={classes.container}>
        <Box p="xl" className={classes.containerBox}>
          <Title order={1} size="h2" ta="center" fw={500} mb="xs">
            {t("Two-step sign-in")}
          </Title>
          <Text size="sm" c="dimmed" ta="center" mb="md">
            {recovery
              ? t("Enter one of your recovery codes. Each works once.")
              : t("Enter the 6-digit code from your authenticator app.")}
          </Text>
          <form onSubmit={submit}>
            <TextInput
              ref={input}
              id="code"
              name="code"
              label={recovery ? t("Recovery code") : t("Code")}
              placeholder={recovery ? "xxxxx-xxxxx" : "123456"}
              variant="filled"
              autoFocus
              autoComplete="one-time-code"
              inputMode={recovery ? "text" : "numeric"}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
              value={code}
              onChange={(e) => onChange(e.currentTarget.value)}
              error={error}
              errorProps={{ role: "alert" }}
            />
            {(recovery || code.length > 0) && (
              <Button type="submit" fullWidth mt="md" loading={busy} disabled={!code.trim()}>
                {t("Sign In")}
              </Button>
            )}
          </form>
          <Anchor component="button" type="button" size="sm" mt="md" onClick={toggle} style={{ display: "block" }}>
            {recovery ? t("Use an app code") : t("Use a recovery code")}
          </Anchor>
          <Anchor
            component={Link}
            to={APP_ROUTE.AUTH.LOGIN + window.location.search}
            size="sm"
            mt="xs"
            style={{ display: "block" }}
          >
            {t("Back to sign in")}
          </Anchor>
        </Box>
      </Container>
    </AuthLayout>
  );
}
