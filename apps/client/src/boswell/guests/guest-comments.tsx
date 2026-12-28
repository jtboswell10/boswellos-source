// BoswellOS page sharing (AGPL-3.0).
// The comments panel on the guest page: read, add, reply. Guests can't edit,
// resolve or delete.
import { Fragment, useState, type ReactNode } from "react";
import { Alert, Button, Stack, Text, Textarea, Title } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { guestApi, type GuestComment } from "./guest-api";
import classes from "./guests.module.css";

export const COMMENT_LIMIT = 5000;

/** Plain text in, the small set of nodes the server accepts out: paragraphs and text. */
export function textToCommentDoc(text: string) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const paragraphs = lines.map((line) =>
    line.length
      ? { type: "paragraph", content: [{ type: "text", text: line }] }
      : { type: "paragraph" },
  );
  return { type: "doc", content: paragraphs };
}

const SAFE_LINK = /^(https?:|mailto:)/i;

function renderInline(node: any, key: number): ReactNode {
  if (node?.type !== "text" || typeof node.text !== "string") return null;
  let out: ReactNode = node.text;
  for (const mark of node.marks ?? []) {
    if (mark.type === "bold") out = <strong>{out}</strong>;
    else if (mark.type === "italic") out = <em>{out}</em>;
    else if (mark.type === "link" && SAFE_LINK.test(mark.attrs?.href ?? "")) {
      out = (
        <a href={mark.attrs.href} target="_blank" rel="noopener noreferrer nofollow">
          {out}
        </a>
      );
    }
  }
  return <Fragment key={key}>{out}</Fragment>;
}

export function CommentBody({ content }: { content: any }) {
  let doc = content;
  if (typeof doc === "string") {
    try {
      doc = JSON.parse(doc);
    } catch {
      return <p>{doc}</p>;
    }
  }
  const blocks: any[] = doc?.content ?? [];
  return (
    <div className={classes.commentBody}>
      {blocks.map((block, i) => (
        <p key={i}>{(block.content ?? []).map(renderInline)}</p>
      ))}
    </div>
  );
}

function Composer({
  label,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  label: string;
  submitLabel: string;
  onSubmit: (text: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit() {
    const value = text.trim();
    if (!value) return;
    setBusy(true);
    setFailed(false);
    try {
      await onSubmit(value);
      setText("");
      onCancel?.();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Stack gap="xs">
        <Textarea
          label={label}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          maxLength={COMMENT_LIMIT}
          autosize
          minRows={2}
          maxRows={8}
          disabled={busy}
          error={failed ? t("Your comment wasn't sent. Please try again.") : undefined}
        />
        <div style={{ display: "flex", gap: 8 }}>
          <Button type="submit" size="xs" loading={busy} disabled={!text.trim()}>
            {submitLabel}
          </Button>
          {onCancel && (
            <Button type="button" size="xs" variant="default" onClick={onCancel}>
              {t("Cancel")}
            </Button>
          )}
        </div>
      </Stack>
    </form>
  );
}

interface GuestCommentsProps {
  grantId: string;
  comments: GuestComment[] | null;
  failed: boolean;
  onAdded: (comment: GuestComment) => void;
  onGone: () => void;
}

export function GuestComments({
  grantId,
  comments,
  failed,
  onAdded,
  onGone,
}: GuestCommentsProps) {
  const { t } = useTranslation();
  const [replyTo, setReplyTo] = useState<string | null>(null);

  async function create(text: string, parentId?: string) {
    try {
      const created = await guestApi.createComment(
        grantId,
        textToCommentDoc(text),
        parentId,
      );
      onAdded(created);
    } catch (err) {
      if ((err as any)?.isGone) onGone();
      throw err;
    }
  }

  const top = (comments ?? []).filter((c) => !c.parentCommentId);
  const repliesOf = (id: string) =>
    (comments ?? []).filter((c) => c.parentCommentId === id);

  return (
    <section aria-labelledby="guest-comments-title">
      <Title order={2} size="h5" id="guest-comments-title" mb="xs">
        {t("Comments")}
      </Title>
      {failed && (
        <Alert color="yellow" variant="light" mb="xs">
          {t("Comments couldn't be loaded. They'll be tried again in a minute.")}
        </Alert>
      )}
      {comments && top.length === 0 && (
        <Text size="sm" c="dimmed" mb="sm">
          {t("No comments yet.")}
        </Text>
      )}
      <div role="list">
        {top.map((c) => (
          <div key={c.id} className={classes.comment} role="listitem">
            <CommentItem comment={c} />
            {repliesOf(c.id).map((r) => (
              <div key={r.id} className={classes.reply}>
                <CommentItem comment={r} />
              </div>
            ))}
            {replyTo === c.id ? (
              <Composer
                label={t("Reply to {{name}}", { name: c.authorName })}
                submitLabel={t("Reply")}
                onSubmit={(text) => create(text, c.id)}
                onCancel={() => setReplyTo(null)}
              />
            ) : (
              <Button
                variant="subtle"
                size="compact-xs"
                onClick={() => setReplyTo(c.id)}
                aria-label={t("Reply to {{name}}", { name: c.authorName })}
              >
                {t("Reply")}
              </Button>
            )}
          </div>
        ))}
      </div>
      <Composer
        label={t("Add a comment")}
        submitLabel={t("Comment")}
        onSubmit={(text) => create(text)}
      />
    </section>
  );
}

function CommentItem({ comment }: { comment: GuestComment }) {
  return (
    <div>
      <Text size="sm" fw={500}>
        {comment.authorName}
      </Text>
      <CommentBody content={comment.content} />
    </div>
  );
}
