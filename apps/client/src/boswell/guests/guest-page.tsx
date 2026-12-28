// BoswellOS page sharing (AGPL-3.0).
// /guest/:grantId/:key and /guest/:grantId. Public, outside the app shell, and
// it talks only to /api/guest/* through guest-api.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button, Loader, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { PublicPageCover } from "@/features/page-cover/components/public-page-cover";
import {
  guestApi,
  GuestApiError,
  type GuestComment,
  type GuestPage as GuestPageData,
  type GuestStart,
} from "./guest-api";
import { SourceCodeLink } from "@/boswell/source-code/source-code-link";
import { CodeGate, GoneMessage } from "./code-gate";
import { GuestComments } from "./guest-comments";
import classes from "./guests.module.css";

const GuestEditor = lazy(() =>
  import("./guest-editor").then((m) => ({ default: m.GuestEditor })),
);
const GuestReadonlyBody = lazy(() =>
  import("./guest-editor").then((m) => ({ default: m.GuestReadonlyBody })),
);

export const POLL_MS = 60_000;

type View =
  | { kind: "loading" }
  | { kind: "gate"; start: GuestStart }
  | { kind: "open"; data: GuestPageData }
  | { kind: "gone" }
  | { kind: "needLink" }
  | { kind: "signedOut" }
  | { kind: "error" };

export default function GuestPage() {
  const { t } = useTranslation();
  const { grantId = "", key } = useParams();
  const navigate = useNavigate();
  const [view, setView] = useState<View>({ kind: "loading" });
  const viewRef = useRef(view);
  viewRef.current = view;

  // keep the page out of search and out of Referer headers, whatever the server says
  useEffect(() => {
    const metas = [
      ["robots", "noindex, nofollow"],
      ["referrer", "no-referrer"],
    ].map(([name, content]) => {
      const el = document.createElement("meta");
      el.name = name;
      el.content = content;
      document.head.appendChild(el);
      return el;
    });
    return () => metas.forEach((m) => m.remove());
  }, []);

  const loadPage = useCallback(
    async (signal?: AbortSignal): Promise<GuestPageData | "gone" | "failed"> => {
      try {
        return await guestApi.page(grantId, signal);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return "failed";
        return err instanceof GuestApiError && err.isGone ? "gone" : "failed";
      }
    },
    [grantId],
  );

  const open = useCallback(
    async (fromLink: boolean) => {
      const result = await loadPage();
      if (result === "gone") {
        setView({ kind: fromLink ? "gone" : "needLink" });
      } else if (result === "failed") {
        setView({ kind: "error" });
      } else {
        setView({ kind: "open", data: result });
        // the key stays out of the address bar and the history from here on
        if (key) navigate(`/guest/${grantId}`, { replace: true });
      }
    },
    [grantId, key, loadPage, navigate],
  );

  // first load
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!key) {
        await open(false);
        return;
      }
      try {
        const start = await guestApi.start(grantId, key);
        if (cancelled) return;
        if (start.signedIn) await open(true);
        else setView({ kind: "gate", start });
      } catch (err) {
        if (cancelled) return;
        setView({
          kind: err instanceof GuestApiError && err.status !== 0 ? "gone" : "error",
        });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grantId]);

  // The page may have changed hands: look again. Used by the editor when its connection closes.
  const recheck = useCallback(async () => {
    const result = await loadPage();
    if (result === "gone") setView({ kind: "gone" });
    else if (result !== "failed") setView({ kind: "open", data: result });
  }, [loadPage]);

  // view and comment roles poll, so a role change or removal shows up
  const role = view.kind === "open" ? view.data.role : null;
  useEffect(() => {
    if (role !== "view" && role !== "comment") return;
    const id = setInterval(() => void recheck(), POLL_MS);
    return () => clearInterval(id);
  }, [role, recheck]);

  async function signOut() {
    try {
      await guestApi.signOut(grantId);
    } catch {
      // the cookie may already be gone
    }
    setView({ kind: "signedOut" });
  }

  switch (view.kind) {
    case "loading":
      return (
        <div className={classes.center}>
          <Loader aria-label={t("Loading")} />
        </div>
      );
    case "gone":
      return <GoneMessage />;
    case "needLink":
      return (
        <div className={classes.center}>
          <Text role="alert" maw={400}>
            {t("Open the link in the email we sent you to see this page.")}
          </Text>
        </div>
      );
    case "signedOut":
      return (
        <div className={classes.center}>
          <Text role="status" maw={400}>
            {t("You're signed out. Use the link in your email to come back.")}
          </Text>
        </div>
      );
    case "error":
      return (
        <div className={classes.center}>
          <div role="alert">
            <Text mb="sm">{t("Something went wrong. Check your connection and try again.")}</Text>
            <Button onClick={() => window.location.reload()}>{t("Try again")}</Button>
          </div>
        </div>
      );
    case "gate":
      return (
        <CodeGate
          grantId={grantId}
          linkKey={key as string}
          maskedEmail={view.start.maskedEmail}
          invitedBy={view.start.invitedBy}
          onSignedIn={() => void open(true)}
          onGone={() => setView({ kind: "gone" })}
        />
      );
    case "open":
      return (
        <OpenPage
          grantId={grantId}
          data={view.data}
          onSignOut={() => void signOut()}
          onAccessChanged={() => void recheck()}
          onGone={() => setView({ kind: "gone" })}
        />
      );
  }
}

const ROLE_TEXT = {
  view: "You can read this page.",
  comment: "You can read this page and leave comments.",
  edit: "You can read this page and make changes.",
} as const;

function OpenPage({
  grantId,
  data,
  onSignOut,
  onAccessChanged,
  onGone,
}: {
  grantId: string;
  data: GuestPageData;
  onSignOut: () => void;
  onAccessChanged: () => void;
  onGone: () => void;
}) {
  const { t } = useTranslation();
  const { page, role, guest } = data;
  const canComment = role === "comment" || role === "edit";
  const [comments, setComments] = useState<GuestComment[] | null>(null);
  const [commentsFailed, setCommentsFailed] = useState(false);

  useEffect(() => {
    document.title = page.title || t("Untitled");
  }, [page.title, t]);

  const goneRef = useRef(onGone);
  goneRef.current = onGone;

  const loadComments = useCallback(async () => {
    try {
      setComments(await guestApi.comments(grantId));
      setCommentsFailed(false);
    } catch (err) {
      if (err instanceof GuestApiError && err.isGone) goneRef.current();
      else setCommentsFailed(true);
    }
  }, [grantId]);

  useEffect(() => {
    if (!canComment) return;
    void loadComments();
    const id = setInterval(() => void loadComments(), POLL_MS);
    return () => clearInterval(id);
  }, [canComment, loadComments]);

  return (
    <div className={classes.root}>
      <header className={classes.bar}>
        <div className={classes.barWho}>
          <Text fw={700} size="sm">
            BoswellOS
          </Text>
          <Text size="xs" c="dimmed" className={classes.barEmail}>
            {t("Signed in as {{email}}", { email: guest.email })}
          </Text>
        </div>
        <Button variant="subtle" color="gray" size="compact-sm" flex="none" onClick={onSignOut}>
          {t("Sign out")}
        </Button>
      </header>

      <div className={classes.layout}>
        <main className={classes.main} id="main">
          <PublicPageCover coverPhoto={page.coverPhoto} />
          {page.icon && !/^(https?:)?\//.test(page.icon) && (
            <span className={classes.icon} aria-hidden="true">
              {page.icon}
            </span>
          )}
          <h1 className={classes.title}>{page.title || t("Untitled")}</h1>
          <Text size="xs" c="dimmed" mb="md">
            {t(ROLE_TEXT[role])}
          </Text>
          <Suspense fallback={<Loader size="sm" aria-label={t("Loading")} />}>
            {role === "edit" ? (
              <GuestEditor
                key={`${page.id}-edit`}
                grantId={grantId}
                pageId={page.id}
                guestName={guest.name || guest.email}
                content={page.content}
                onAccessChanged={onAccessChanged}
              />
            ) : (
              <GuestReadonlyBody key={`${role}-${page.updatedAt}`} content={page.content} />
            )}
          </Suspense>
        </main>
        {canComment && (
          <aside className={classes.comments} aria-label={t("Comments")}>
            <GuestComments
              grantId={grantId}
              comments={comments}
              failed={commentsFailed}
              onAdded={(c) => setComments((all) => [...(all ?? []), c])}
              onGone={onGone}
            />
          </aside>
        )}
      </div>
      <SourceCodeLink />
    </div>
  );
}
