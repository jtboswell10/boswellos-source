// BoswellOS AI panel (AGPL-3.0). A proposed write the person must confirm.
import { Anchor, Box, Button, Collapse, Group, Text } from "@mantine/core";
import {
  IconArrowRight,
  IconCheck,
  IconEye,
  IconFilePlus,
  IconMailForward,
  IconPencilPlus,
  IconTable,
  IconTableMinus,
  IconTablePlus,
} from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { buildPageUrl } from "@/features/page/page.utils.ts";
import { AiAction, DraftStatus, getDraftStatus, resolveAiAction } from "./ai-api";
import { AiMarkdown } from "./ai-markdown";
import { canUndo, confirmLabel, doneText, draftStatusText, isDbAction, isDraftAction, undoHint } from "./ai-db-action";
import classes from "./ai.module.css";

export function AiActionCard({
  action,
  messageId,
  onChange,
}: {
  action: AiAction;
  messageId?: string;
  onChange: (a: AiAction) => void;
}) {
  const [busy, setBusy] = useState<"confirm" | "dismiss" | "undo" | null>(null);
  const [showPreview, setShowPreview] = useState(action.status === "pending");
  const queryClient = useQueryClient();
  const isCreate = action.type === "create_page";
  const isDb = isDbAction(action);
  const isDraft = isDraftAction(action);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [drafts, setDrafts] = useState<DraftStatus["drafts"] | null>(null);
  const waiting = action.jobStatus === "needs_approval";

  const checkDraft = async () => {
    if (!messageId) return;
    setChecking(true);
    try {
      const s = await getDraftStatus(messageId, action.id);
      if (s.status) onChange({ ...action, jobStatus: s.status });
      if (s.drafts) setDrafts(s.drafts);
      setDraftNote(s.error ?? null);
    } catch {
      setDraftNote("Could not check just now.");
    } finally {
      setChecking(false);
    }
  };

  // The draft text is fetched on demand and kept only in this component.
  useEffect(() => {
    if (isDraft && action.status === "done" && waiting && !drafts && messageId) checkDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDraft, action.status, waiting, messageId]);
  const isWatch = action.type === "watch_page";

  const resolve = async (decision: "confirm" | "dismiss" | "undo") => {
    if (!messageId) return;
    setBusy(decision);
    try {
      const next = await resolveAiAction(messageId, action.id, decision);
      onChange(next);
      if (next.status === "done" || next.status === "undone") {
        setShowPreview(false);
        // The grid refetches when it sees these change.
        queryClient.invalidateQueries({ queryKey: ["bases"] });
        queryClient.invalidateQueries({ queryKey: ["tables"] });
        queryClient.invalidateQueries({ queryKey: ["pages"] });
        queryClient.invalidateQueries({ queryKey: ["sidebar-pages"] });
        queryClient.invalidateQueries({ queryKey: ["root-sidebar-pages"] });
      }
    } catch {
      onChange({ ...action, status: "failed", error: "That did not work. Please try again." });
    } finally {
      setBusy(null);
    }
  };

  const heading = isDraft
    ? `Reply draft: ${action.subject ?? "a mail thread"}`
    : isDb
    ? (action.summary ?? "Change a database")
    : isWatch
      ? `Watch: ${action.pageTitle ?? "this page"}`
      : isCreate
        ? `New page: ${action.title}`
        : `Add to: ${action.pageTitle ?? "this page"}`;
  const Icon = isDraft
    ? IconMailForward
    : isDb
    ? action.type === "add_rows"
      ? IconTablePlus
      : action.type === "delete_rows"
        ? IconTableMinus
        : IconTable
    : isWatch
      ? IconEye
      : isCreate
        ? IconFilePlus
        : IconPencilPlus;

  return (
    <Box className={classes.actionCard} data-testid="ai-action-card" data-status={action.status}>
      <Group gap={6} wrap="nowrap" mb={4}>
        <Icon size={16} />
        <Text size="sm" fw={600} truncate>
          {heading}
        </Text>
      </Group>
      {isCreate && action.spaceName && (
        <Text size="xs" c="dimmed" mb={4}>
          In {action.spaceName}
        </Text>
      )}
      <Anchor component="button" size="xs" onClick={() => setShowPreview((v) => !v)}>
        {showPreview ? "Hide preview" : "Show preview"}
      </Anchor>
      <Collapse expanded={showPreview}>
        <Box className={classes.actionPreview}>
          {isDraft ? (
            <DraftPreview action={action} />
          ) : isDb ? (
            <DbRows action={action} />
          ) : (
            <AiMarkdown text={action.markdown ?? ""} />
          )}
        </Box>
      </Collapse>

      {action.status === "pending" && (
        <Group gap="xs" mt="xs">
          <Button
            size="xs"
            onClick={() => resolve("confirm")}
            loading={busy === "confirm"}
            disabled={!messageId || busy !== null}
          >
            {confirmLabel(action)}
          </Button>
          <Button
            size="xs"
            variant="default"
            onClick={() => resolve("dismiss")}
            loading={busy === "dismiss"}
            disabled={!messageId || busy !== null}
          >
            Dismiss
          </Button>
        </Group>
      )}
      {action.status === "done" && isDraft && (
        <Group gap={6} mt="xs" wrap="wrap" data-testid="ai-draft-status">
          <IconCheck size={14} color="var(--mantine-color-green-6)" />
          {!waiting && <Text size="xs">{draftStatusText(action.jobStatus)}</Text>}
          {!waiting && action.jobStatus !== "done" && action.jobStatus !== "failed" && (
            <Anchor component="button" size="xs" onClick={checkDraft} data-testid="ai-draft-check">
              {checking ? "Checking..." : "Check status"}
            </Anchor>
          )}
          {waiting && (
            <Box w="100%">
              {drafts?.map((d) => (
                <Box key={d.id} data-testid="ai-draft-readonly" mb={6}>
                  <Text size="xs">To: {d.to}</Text>
                  <Text size="xs">From: {d.from}</Text>
                  <Text size="xs">Subject: {d.subject}</Text>
                  <Text size="xs" mt={4} style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                    {d.body}
                  </Text>
                </Box>
              ))}
              <Text size="xs" fw={600}>
                {draftStatusText("needs_approval")}
              </Text>
            </Box>
          )}
          {draftNote && (
            <Text size="xs" c="dimmed" w="100%">
              {draftNote}
            </Text>
          )}
        </Group>
      )}
      {action.status === "done" && !isDraft && action.result && (
        <Group gap={6} mt="xs" wrap="wrap">
          <IconCheck size={14} color="var(--mantine-color-green-6)" />
          <Text size="xs">
            {doneText(action)}
            <Anchor
              component={Link}
              to={buildPageUrl(action.result.spaceSlug, action.result.slugId, action.result.title)}
              size="xs"
            >
              {action.result.title || "Untitled"}
            </Anchor>
          </Text>
          {canUndo(action) && (
            <Anchor
              component="button"
              size="xs"
              onClick={() => resolve("undo")}
              data-testid="ai-undo"
            >
              {busy === "undo" ? "Undoing..." : "Undo"}
            </Anchor>
          )}
          {undoHint(action) && (
            <Text size="xs" c="dimmed" w="100%">
              {undoHint(action)}
            </Text>
          )}
        </Group>
      )}
      {action.status === "undone" && (
        <Text size="xs" c="dimmed" mt="xs">
          Undone
        </Text>
      )}
      {action.status === "dismissed" && (
        <Text size="xs" c="dimmed" mt="xs">
          Dismissed
        </Text>
      )}
      {action.status === "failed" && (
        <Text size="xs" c="red" mt="xs">
          {action.error ?? "That did not work."}
        </Text>
      )}
    </Box>
  );
}

/** What Ammon will be asked, in plain words. The reply itself is never written here. */
function DraftPreview({ action }: { action: AiAction }) {
  return (
    <Box data-testid="ai-draft-preview">
      <Text size="xs">{action.summary}</Text>
      <Text size="xs" c="dimmed" mt={4}>
        Mailbox: {action.mailbox}
        {action.mailboxKind === "church" ? " (church)" : ""}
      </Text>
      {action.guidance && (
        <Text size="xs" c="dimmed" mt={4}>
          Your notes for Ammon: {action.guidance}
        </Text>
      )}
    </Box>
  );
}

/** The rows a database proposal will touch, in plain words. */
function DbRows({ action }: { action: AiAction }) {
  const rows = action.rows ?? [];
  return (
    <Box data-testid="ai-db-rows">
      {rows.map((r, i) => (
        <Box key={r.rowId ?? i} mb={i === rows.length - 1 ? 0 : 8}>
          <Text size="xs" fw={600}>
            {r.title}
          </Text>
          {r.values?.map((v) => (
            <Text key={v.column} size="xs" c="dimmed">
              {v.column}: {v.value}
            </Text>
          ))}
          {r.changes?.map((c) => (
            <Group key={c.column} gap={4} wrap="nowrap" align="flex-start">
              <Text size="xs" c="dimmed">
                {c.column}: {c.before}
              </Text>
              <IconArrowRight size={12} style={{ marginTop: 3, flexShrink: 0 }} />
              <Text size="xs">{c.after}</Text>
            </Group>
          ))}
        </Box>
      ))}
    </Box>
  );
}
