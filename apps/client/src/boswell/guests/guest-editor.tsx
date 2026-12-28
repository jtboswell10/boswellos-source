// BoswellOS page sharing (AGPL-3.0).
// What a guest sees of the page body: a read-only view, or, for the edit role,
// a live editor on the page's collaboration room. It has its own provider and
// token (from /collab-token) and uses guest-extensions, so it never calls a
// member API.
import "@/features/editor/styles/index.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, EditorProvider, useEditor } from "@tiptap/react";
import { Collaboration } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { HocuspocusProvider, WebSocketStatus } from "@hocuspocus/provider";
import { notifications } from "@mantine/notifications";
import { Text } from "@mantine/core";
import { jwtDecode } from "jwt-decode";
import * as Y from "yjs";
import { useTranslation } from "react-i18next";
import { getCollaborationUrl } from "@/lib/config";
import { guestApi, GuestApiError } from "./guest-api";
import { guestExtensions } from "./guest-extensions";
import { GuestFilesContext } from "./guest-files";

const REFUSED_FILES = "You can't add files to this page.";

/** The page body for the view and comment roles. */
export function GuestReadonlyBody({ content }: { content: any }) {
  const extensions = useMemo(
    // ids are only assigned in an editor that writes to the page
    () => guestExtensions.filter((ext) => ext.name !== "uniqueID"),
    [],
  );
  return (
    <EditorProvider
      editable={false}
      immediatelyRender={true}
      textDirection="auto"
      extensions={extensions}
      content={content}
    />
  );
}

interface GuestEditorProps {
  grantId: string;
  pageId: string;
  guestName: string;
  /** What the page looked like when it was opened, shown until the live copy arrives. */
  content: any;
  /** The link or role may have changed. The page checks and decides what to show. */
  onAccessChanged: () => void;
}

const CARET_COLORS = ["#958DF1", "#F98181", "#FBBC88", "#70CFF8", "#94FADB"];

export function tokenExpiry(token: string): number {
  try {
    return (jwtDecode(token) as { exp?: number }).exp ?? 0;
  } catch {
    return 0;
  }
}

export function GuestEditor({
  grantId,
  pageId,
  guestName,
  content,
  onAccessChanged,
}: GuestEditorProps) {
  const { t } = useTranslation();
  const [provider, setProvider] = useState<HocuspocusProvider | null>(null);
  const [synced, setSynced] = useState(false);
  const [connected, setConnected] = useState(true);
  const changed = useRef(onAccessChanged);
  changed.current = onAccessChanged;

  useEffect(() => {
    let alive = true;
    let current: { token: string; exp: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let authRetries = 0;
    let lastProbe = 0;
    const ydoc = new Y.Doc();

    const fetchToken = async (): Promise<string> => {
      const { token } = await guestApi.collabToken(grantId);
      current = { token, exp: tokenExpiry(token) };
      schedule();
      return token;
    };
    const freshToken = async (force = false): Promise<string> => {
      const now = Date.now() / 1000;
      if (!force && current && current.exp - now > 60) return current.token;
      try {
        return await fetchToken();
      } catch (err) {
        if (err instanceof GuestApiError && err.isGone) changed.current();
        // a network blip: try the old token, the provider will retry
        return current?.token ?? "";
      }
    };
    // refresh a minute before it runs out, and so notice a removed or changed grant
    function schedule() {
      if (timer) clearTimeout(timer);
      if (!current) return;
      const wait = Math.max(30_000, (current.exp - Date.now() / 1000 - 60) * 1000);
      timer = setTimeout(() => {
        if (alive) void freshToken(true);
      }, wait);
    }

    const next = new HocuspocusProvider({
      url: getCollaborationUrl(),
      name: `page.${pageId}`,
      document: ydoc,
      token: () => freshToken(),
      onSynced: ({ state }) => alive && setSynced(state),
      onStatus: ({ status }) => alive && setConnected(status === WebSocketStatus.Connected),
      onAuthenticated: () => {
        authRetries = 0;
      },
      onAuthenticationFailed: async () => {
        if (!alive) return;
        if (authRetries++ >= 2) {
          changed.current();
          return;
        }
        try {
          await freshToken(true);
          await next.sendToken();
        } catch {
          changed.current();
        }
      },
      // the server closes the connection when access is removed or changes
      onClose: () => {
        if (!alive || Date.now() - lastProbe < 5_000) return;
        lastProbe = Date.now();
        void freshToken(true);
      },
    });
    setProvider(next);

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      next.destroy();
      ydoc.destroy();
      setProvider(null);
      setSynced(false);
    };
  }, [grantId, pageId]);

  return (
    <>
      {!synced && <GuestReadonlyBody content={content} />}
      {provider && (
        <div hidden={!synced} data-testid="guest-live-editor">
          <GuestFilesContext.Provider value={grantId}>
            <LiveEditor provider={provider} guestName={guestName} editable={synced} />
          </GuestFilesContext.Provider>
        </div>
      )}
      {synced && !connected && (
        <Text size="xs" c="dimmed" role="status" mt="xs">
          {t("Reconnecting. Your changes are kept and will go out when you're back.")}
        </Text>
      )}
    </>
  );
}

function LiveEditor({
  provider,
  guestName,
  editable,
}: {
  provider: HocuspocusProvider;
  guestName: string;
  editable: boolean;
}) {
  const { t } = useTranslation();
  const extensions = useMemo(
    () => [
      ...guestExtensions,
      Collaboration.configure({ document: provider.document, provider }),
      CollaborationCaret.configure({
        provider,
        user: {
          name: `${guestName} (guest)`,
          color: CARET_COLORS[Math.floor(Math.random() * CARET_COLORS.length)],
        },
      }),
    ],
    [provider, guestName],
  );

  const editor = useEditor(
    {
      extensions,
      editable,
      textDirection: "auto",
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      editorProps: {
        handlePaste: (_view, event) => {
          if (!event.clipboardData?.files?.length) return false;
          notifications.show({ message: t(REFUSED_FILES) });
          return true;
        },
        handleDrop: (_view, event) => {
          if (!event.dataTransfer?.files?.length) return false;
          notifications.show({ message: t(REFUSED_FILES) });
          return true;
        },
      },
    },
    [extensions],
  );

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  return <EditorContent editor={editor} aria-label={t("Page content")} />;
}
