// BoswellOS layout (AGPL-3.0). "New": a page, a page from a template, or a database.
// Opens from `newPanelAtom`. Mounted once, in the app shell.
import { useEffect, useState } from "react";
import { matchPath, useLocation } from "react-router-dom";
import { useAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { Drawer, Loader, Modal, NativeSelect, Stack, Text, UnstyledButton } from "@mantine/core";
import { IconFileText, IconTable, IconTemplate } from "@tabler/icons-react";
import { usePrivateSpace } from "@/boswell/private-space/use-private-space";
import { TemplatePicker } from "@/boswell/templates/template-picker";
import { useTreeMutation } from "@/features/page/tree/hooks/use-tree-mutation.ts";
import { SpaceRole } from "@/lib/types.ts";
import { newPanelAtom } from "../layout-atoms";
import { useIsPhone, useMenuSpaces } from "../use-layout";
import classes from "./shell.module.css";

type Kind = "page" | "database";

export function NewPanel() {
  const { t } = useTranslation();
  const isPhone = useIsPhone();
  const { pathname } = useLocation();
  const [{ opened, spaceId: askedFor }, setPanel] = useAtom(newPanelAtom);
  const [chosen, setChosen] = useState<string | undefined>();
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<Kind | null>(null);
  const spaces = useMenuSpaces();
  const privateSpace = usePrivateSpace(opened || picking);

  const canWrite = spaces.all.filter(
    (s) =>
      !s.archivedAt &&
      (s.membership?.role === SpaceRole.ADMIN || s.membership?.role === SpaceRole.WRITER),
  );
  const currentSlug = matchPath("/s/:slug/*", pathname)?.params.slug;
  const target =
    canWrite.find((s) => s.id === chosen) ??
    canWrite.find((s) => s.id === askedFor) ??
    canWrite.find((s) => s.slug === currentSlug) ??
    canWrite.find((s) => s.id === privateSpace?.id) ??
    canWrite[0];

  const { handleCreate } = useTreeMutation(target?.id ?? "");

  useEffect(() => {
    if (opened) setChosen(undefined);
  }, [opened]);

  const close = () => setPanel({ opened: false });

  const create = async (kind: Kind) => {
    if (busy || !target) return;
    setBusy(kind);
    try {
      const made = await handleCreate(null, {
        database: kind === "database",
        spaceSlug: target.slug,
      });
      if (made) close();
    } catch {
      // The person was already told; the panel stays open so they can try again.
    } finally {
      setBusy(null);
    }
  };

  const choice = (label: string, Icon: typeof IconFileText, onClick: () => void, kind?: Kind) => (
    <UnstyledButton
      className={classes.choice}
      onClick={onClick}
      disabled={!target || !!busy}
      data-disabled={!target || !!busy || undefined}
    >
      {kind && busy === kind ? <Loader size={22} /> : <Icon size={22} aria-hidden />}
      {label}
    </UnstyledButton>
  );

  const body = (
    <Stack gap="xs">
      {target && (
        <NativeSelect
          label={t("In")}
          size="md"
          value={target.id}
          disabled={!!busy}
          onChange={(e) => setChosen(e.currentTarget.value)}
          data={canWrite.map((s) => ({ value: s.id, label: s.name }))}
        />
      )}
      {!target && !spaces.isLoading && (
        <Text size="sm" role="status">
          {spaces.isError
            ? t("Your spaces did not load. Please try again.")
            : t("There is no space you can add to yet.")}
        </Text>
      )}
      <div>
        {choice(t("Page"), IconFileText, () => create("page"), "page")}
        {choice(t("From a template"), IconTemplate, () => {
          setPicking(true);
          // Keep the space: closing forgets which one was asked for.
          setChosen(target?.id);
          close();
        })}
        {choice(t("Database"), IconTable, () => create("database"), "database")}
      </div>
    </Stack>
  );

  const shared = {
    opened,
    onClose: close,
    title: t("New"),
    closeButtonProps: { "aria-label": t("Close"), size: "lg" as const },
  };

  return (
    <>
      {isPhone ? (
        <Drawer
          {...shared}
          position="bottom"
          size="auto"
          styles={{
            content: {
              flex: "0 0 100%",
              height: "auto",
              maxHeight: "85dvh",
              borderRadius: "16px 16px 0 0",
            },
            inner: { alignItems: "flex-end" },
            body: { paddingBottom: "calc(16px + env(safe-area-inset-bottom, 0px))" },
          }}
        >
          {body}
        </Drawer>
      ) : (
        <Modal {...shared} size="sm">
          {body}
        </Modal>
      )}
      <TemplatePicker
        opened={picking}
        onClose={() => setPicking(false)}
        spaceId={target?.id}
        onUse={async (template) => {
          const made = await handleCreate(null, {
            templateId: template.id,
            spaceSlug: target?.slug,
          });
          if (made) setPicking(false);
          return made;
        }}
      />
    </>
  );
}
