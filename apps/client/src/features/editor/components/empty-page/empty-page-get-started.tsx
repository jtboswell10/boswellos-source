import { useEffect, useState } from "react";
import { Button } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { IconTable, IconTemplate } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useAtomValue } from "jotai";
import { useNavigate } from "react-router-dom";
import { tablesApi, tablesErrorMessage } from "@/boswell/tables/api";
import { getPageById } from "@/features/page/services/page-service";
import { buildPageUrl } from "@/features/page/page.utils";
import {
  pageEditorAtom,
  titleEditorAtom,
  yjsSyncedAtom,
} from "@/features/editor/atoms/editor-atoms";
import { TemplatePicker } from "@/boswell/templates/template-picker";
import { templatesApi, templateErrorMessage, type TemplateSummary } from "@/boswell/templates/templates-api";
import classes from "./empty-page-get-started.module.css";

type EmptyPageGetStartedProps = {
  pageId: string;
  spaceId: string;
  editable: boolean;
};

export function EmptyPageGetStarted({
  pageId,
  spaceId,
  editable,
}: EmptyPageGetStartedProps) {
  const { t } = useTranslation();
  const editor = useAtomValue(pageEditorAtom);
  const titleEditor = useAtomValue(titleEditorAtom);
  const isSynced = useAtomValue(yjsSyncedAtom);
  const navigate = useNavigate();
  const [creatingDatabase, setCreatingDatabase] = useState(false);

  // A database lives on its own page. From an empty page we make one as a
  // subpage and open it, so this page is left as it is.
  const createDatabase = async () => {
    setCreatingDatabase(true);
    try {
      const info = await tablesApi.create({ spaceId, parentPageId: pageId });
      const created = await getPageById({ pageId: info.page.id });
      navigate(buildPageUrl(created.space?.slug, created.slugId, created.title));
    } catch (err) {
      notifications.show({
        message: tablesErrorMessage(err, t("Could not create the database")),
        color: "red",
      });
    } finally {
      setCreatingDatabase(false);
    }
  };
  const [
    templatePickerOpened,
    { open: openTemplatePicker, close: closeTemplatePicker },
  ] = useDisclosure(false);

  const [isEmpty, setIsEmpty] = useState(false);
  useEffect(() => {
    if (!editor) return;
    const sync = () => setIsEmpty(editor.isEmpty);
    sync();
    editor.on("update", sync);
    editor.on("create", sync);
    return () => {
      editor.off("update", sync);
      editor.off("create", sync);
    };
  }, [editor]);

  // The server fills the page through the collaboration server, so the open
  // editor picks the content up like any other edit.
  const handleUseTemplate = async (selected: TemplateSummary) => {
    if (!editor || editor.isDestroyed || !titleEditor || titleEditor.isDestroyed) {
      return false;
    }
    if (!editor.isEmpty) {
      notifications.show({
        message: t("This page is no longer empty"),
        color: "red",
      });
      return false;
    }

    try {
      await templatesApi.apply(selected.id, pageId);
    } catch (error) {
      notifications.show({
        message:
          (error as any)?.response?.status === 409
            ? t("This page is no longer empty")
            : templateErrorMessage(error, t("Could not use this template")),
        color: "red",
      });
      return false;
    }

    if (!titleEditor.isDestroyed && titleEditor.isEmpty && selected.title) {
      titleEditor.commands.setContent(selected.title);
    }
    return true;
  };

  const showChips =
    editable && !!editor && isSynced && isEmpty;

  return (
    <>
      {showChips && (
        <div className={classes.wrapper} contentEditable={false}>
          <span className={classes.label}>{t("Get started with")}</span>
          <div className={classes.chipRow}>
            <Button
              variant="subtle"
              color="gray"
              size="sm"
              radius="md"
              className={classes.chip}
              leftSection={<IconTable size={18} color="var(--mantine-color-blue-6)" />}
              loading={creatingDatabase}
              onClick={createDatabase}
            >
              {t("Database")}
            </Button>
            <Button
              variant="subtle"
              color="gray"
              size="sm"
              radius="md"
              className={classes.chip}
              leftSection={<IconTemplate size={18} color="var(--mantine-color-pink-6)" />}
              onClick={openTemplatePicker}
            >
              {t("Template")}
            </Button>
          </div>
        </div>
      )}

      {templatePickerOpened && (
        <TemplatePicker
          opened={templatePickerOpened}
          onClose={closeTemplatePicker}
          spaceId={spaceId}
          onUse={handleUseTemplate}
        />
      )}
    </>
  );
}
