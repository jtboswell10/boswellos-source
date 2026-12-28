// BoswellOS page templates (AGPL-3.0).
// "Save as template": new, or replace one you already manage.
import { useEffect, useState } from "react";
import { Alert, Button, Group, Modal, Radio, Select, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import useUserRole from "@/hooks/use-user-role";
import {
  DESCRIPTION_MAX,
  TITLE_MAX,
  templateErrorMessage,
} from "./templates-api";
import { useReplaceTemplate, useSaveAsTemplate, useTemplateList } from "./templates-queries";

export interface SaveTemplateModalProps {
  opened: boolean;
  onClose: () => void;
  pageId: string;
  spaceId: string;
  spaceName?: string;
  defaultTitle?: string;
}

export function SaveTemplateModal({
  opened,
  onClose,
  pageId,
  spaceId,
  spaceName,
  defaultTitle,
}: SaveTemplateModalProps) {
  const { t } = useTranslation();
  const { isAdmin } = useUserRole();
  const save = useSaveAsTemplate();
  const replace = useReplaceTemplate();
  const [mode, setMode] = useState<"new" | "replace">("new");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [where, setWhere] = useState<"space" | "everyone">("space");
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const list = useTemplateList(spaceId, opened);
  const manageable = (list.data ?? []).filter((x) => x.canManage && !x.builtIn);

  useEffect(() => {
    if (!opened) return;
    setMode("new");
    setTitle((defaultTitle ?? "").slice(0, TITLE_MAX));
    setDescription("");
    setWhere("space");
    setReplaceId(null);
    setError(null);
  }, [opened, defaultTitle]);

  const busy = save.isPending || replace.isPending;
  const titleOk = title.trim().length > 0 && title.length <= TITLE_MAX;
  const canSubmit =
    !busy && (mode === "new" ? titleOk && description.length <= DESCRIPTION_MAX : !!replaceId);

  const submit = async () => {
    if (!canSubmit) return;
    setError(null);
    try {
      if (mode === "new") {
        await save.mutateAsync({
          pageId,
          title: title.trim(),
          description: description.trim() || undefined,
          spaceId: where === "everyone" ? null : spaceId,
        });
        notifications.show({ message: t("Saved as a template") });
      } else {
        await replace.mutateAsync({ templateId: replaceId as string, pageId });
        notifications.show({ message: t("Template replaced") });
      }
      onClose();
    } catch (err) {
      setError(templateErrorMessage(err, t("Could not save the template. Try again.")));
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("Save as template")}
      closeButtonProps={{ "aria-label": t("Close") }}
      fullScreen={false}
      size={480}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {mode === "new"
              ? t("This saves a copy of the page's title, icon and content. Later changes to either one don't touch the other.")
              : t("The template takes the icon and content of this page and keeps its own title and description. Later changes to either one don't touch the other.")}
          </Text>

          {manageable.length > 0 && (
            <Radio.Group
              value={mode}
              onChange={(v) => setMode(v as "new" | "replace")}
              label={t("What to do")}
            >
              <Stack gap={6} mt={6}>
                <Radio value="new" label={t("Make a new template")} />
                <Radio value="replace" label={t("Replace a template I manage")} />
              </Stack>
            </Radio.Group>
          )}

          {mode === "new" ? (
            <>
              <TextInput
                label={t("Title")}
                value={title}
                onChange={(e) => setTitle(e.currentTarget.value)}
                maxLength={TITLE_MAX}
                required
                data-autofocus
              />
              <Textarea
                label={t("Description")}
                description={t("Optional. Shown in the list.")}
                value={description}
                onChange={(e) => setDescription(e.currentTarget.value)}
                maxLength={DESCRIPTION_MAX}
                autosize
                minRows={2}
                maxRows={5}
              />
              <Radio.Group
                value={where}
                onChange={(v) => setWhere(v as "space" | "everyone")}
                label={t("Who can use it")}
              >
                <Stack gap={6} mt={6}>
                  <Radio
                    value="space"
                    label={
                      spaceName
                        ? t("People in {{name}}", { name: spaceName })
                        : t("People in this space")
                    }
                  />
                  {isAdmin && (
                    <Radio value="everyone" label={t("Everyone in the workspace")} />
                  )}
                </Stack>
              </Radio.Group>
            </>
          ) : (
            <Select
              label={t("Template to replace")}
              placeholder={t("Choose a template")}
              data={manageable.map((x) => ({ value: x.id, label: x.title }))}
              value={replaceId}
              onChange={(v) => setReplaceId(v ? String(v) : null)}
              allowDeselect={false}
              comboboxProps={{ withinPortal: true }}
            />
          )}

          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button type="submit" loading={busy} disabled={!canSubmit}>
              {mode === "new" ? t("Save template") : t("Replace template")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
