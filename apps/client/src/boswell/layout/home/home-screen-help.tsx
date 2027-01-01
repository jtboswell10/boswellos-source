// BoswellOS layout (AGPL-3.0). Helps people put the app on their phone's home screen.
import { useState, useSyncExternalStore } from "react";
import { Button, CloseButton, Group, List, Paper, Text, Title } from "@mantine/core";
import { useTranslation } from "react-i18next";

const DISMISSED_KEY = "boswell-home-screen-help";

interface InstallEvent extends Event {
  prompt: () => Promise<unknown>;
}

// The browser sends this once, often before Home is on screen, so keep it.
let installEvent: InstallEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installEvent = event as InstallEvent;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    installed = true;
    changed();
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function phoneKind(userAgent: string): "iphone" | "android" | null {
  if (/iPhone|iPod/.test(userAgent)) return "iphone";
  // Android tablets leave out "Mobile".
  if (/Android/.test(userAgent) && /Mobile/.test(userAgent)) return "android";
  return null;
}

function isInstalled() {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    !!window.matchMedia?.("(display-mode: standalone)").matches
  );
}

function wasDismissed() {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function HomeScreenHelp() {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(wasDismissed);
  const event = useSyncExternalStore(subscribe, () => installEvent);
  const justInstalled = useSyncExternalStore(subscribe, () => installed);
  const phone = phoneKind(navigator.userAgent);

  if (!phone || dismissed || justInstalled || isInstalled()) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Private browsing: it stays away until the next visit.
    }
  };

  const install = () => {
    if (!event) return;
    void event.prompt().catch(() => undefined);
    // Each event can ask only once.
    installEvent = null;
    dismiss();
  };

  const steps =
    phone === "iphone"
      ? [
          t("Tap the Share button, a square with an arrow pointing up. If you don't see it, tap the three dots first."),
          t("Choose Add to Home Screen, then tap Add."),
        ]
      : [
          t("Open your browser's menu, the three dots."),
          t("Tap Add to Home screen or Install app."),
        ];

  return (
    <Paper component="section" withBorder p="md" radius="md" aria-labelledby="home-screen-help">
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Title order={2} size="h5" id="home-screen-help">
          {t("Keep this on your phone's home screen")}
        </Title>
        <CloseButton size={44} mt={-8} mr={-8} onClick={dismiss} aria-label={t("Hide this tip")} />
      </Group>
      {event ? (
        <>
          <Text size="sm" mb="sm">
            {t("It opens with one tap, like any other app.")}
          </Text>
          <Button mih={44} onClick={install}>
            {t("Add to home screen")}
          </Button>
        </>
      ) : (
        <List type="ordered" size="sm" spacing={4}>
          {steps.map((step) => (
            <List.Item key={step}>{step}</List.Item>
          ))}
        </List>
      )}
    </Paper>
  );
}
