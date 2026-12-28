// BoswellOS AI panel (AGPL-3.0). The chat itself, shared by the side panel
// and the full-page "Ask AI" view.
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Menu,
  ScrollArea,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import {
  IconArrowUp,
  IconArrowsMaximize,
  IconFileText,
  IconHistory,
  IconPlayerStopFilled,
  IconPlus,
  IconSparkles,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { useAtom } from "jotai";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { notifications } from "@mantine/notifications";
import {
  AiAction,
  AiModelKey,
  deleteAiChat,
  getAiConfig,
  getAiMessages,
  getConnectorStatus,
  listAiChats,
  streamAiTurn,
} from "./ai-api";
import {
  aiActiveChatIdAtom,
  aiModelAtom,
  aiPageContextAtom,
  aiPendingPromptAtom,
} from "./ai-atoms";
import { AiMarkdown } from "./ai-markdown";
import { AiActionCard } from "./ai-action-card";
import classes from "./ai.module.css";

interface ToolStatus {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  summary?: string;
  link?: { title: string; url: string };
}

interface UiMessage {
  key: string;
  id?: string;
  role: "user" | "assistant";
  content: string;
  actions: AiAction[];
  tools: ToolStatus[];
  streaming?: boolean;
  error?: { message: string; code: string; resetsAt?: string };
}

const TOOL_LABELS: Record<string, string> = {
  search_pages: "Searching pages",
  read_page: "Reading a page",
  list_spaces: "Looking at spaces",
  propose_create_page: "Drafting a page",
  propose_append_to_page: "Drafting an addition",
  list_databases: "Looking for databases",
  describe_database: "Looking at a database",
  query_database: "Reading a database",
  summarize_database: "Counting rows",
  propose_add_rows: "Drafting new rows",
  propose_update_rows: "Drafting changes",
  propose_delete_rows: "Drafting a delete",
  search_mail: "Searching mail",
  read_mail_thread: "Reading a mail thread",
  mail_waiting: "Checking mail waiting",
  calendar_events: "Looking at the calendar",
  search_drive: "Searching Drive",
  read_drive_file: "Reading a Drive file",
  crm_search: "Searching the CRM",
  crm_get: "Reading a CRM record",
  planner_today: "Reading the planner",
  goals: "Reading the goals",
  stripe_summary: "Reading Stripe",
  connections_status: "Checking connections",
  propose_draft_reply: "Setting up a reply draft",
};

function money(n: number) {
  return n < 0.01 && n > 0 ? "<$0.01" : `$${n.toFixed(2)}`;
}

export function AiChatView({
  variant,
  onClose,
}: {
  variant: "panel" | "page";
  onClose?: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [chatId, setChatId] = useAtom(aiActiveChatIdAtom);
  const [model, setModel] = useAtom(aiModelAtom);
  const [pageContext, setPageContext] = useAtom(aiPageContextAtom);
  const [pendingPrompt, setPendingPrompt] = useAtom(aiPendingPromptAtom);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const liveChatRef = useRef<string | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const { data: config } = useQuery({
    queryKey: ["boswell-ai", "config"],
    queryFn: getAiConfig,
    staleTime: 30_000,
  });
  // Only the gated owner gets a line here; for everyone else this is { enabled: false }.
  const { data: connectors } = useQuery({
    queryKey: ["boswell-ai", "connectors"],
    queryFn: getConnectorStatus,
    staleTime: 60_000,
    retry: false,
  });
  const { data: chats } = useQuery({
    queryKey: ["boswell-ai", "chats"],
    queryFn: listAiChats,
    staleTime: 10_000,
  });

  // Load a chat's history when switching to it (but not the one we are
  // streaming into right now).
  useEffect(() => {
    if (!chatId) {
      setMessages([]);
      return;
    }
    if (chatId === liveChatRef.current) return;
    let cancelled = false;
    setLoadingChat(true);
    getAiMessages(chatId)
      .then(({ messages: rows }) => {
        if (cancelled) return;
        setMessages(
          rows.map((m) => ({
            key: m.id,
            id: m.id,
            role: m.role,
            content: m.content,
            actions: m.actions ?? [],
            tools: [],
          })),
        );
      })
      .catch(() => {
        if (!cancelled) setChatId(null);
      })
      .finally(() => !cancelled && setLoadingChat(false));
    return () => {
      cancelled = true;
    };
  }, [chatId]);

  // Keep the newest message in view.
  useEffect(() => {
    const el = viewportRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight });
  }, [messages]);

  const patchLast = (fn: (m: UiMessage) => UiMessage) =>
    setMessages((ms) => {
      const copy = ms.slice();
      copy[copy.length - 1] = fn(copy[copy.length - 1]);
      return copy;
    });

  const send = useCallback(
    async (text: string, quickAction?: "summarize") => {
      if (busy) return;
      const message = text.trim();
      if (!message && !quickAction) return;
      setInput("");
      setBusy(true);
      const shown = message || "Summarize this page";
      setMessages((ms) => [
        ...ms,
        { key: `u${Date.now()}`, role: "user", content: shown, actions: [], tools: [] },
        { key: `a${Date.now()}`, role: "assistant", content: "", actions: [], tools: [], streaming: true },
      ]);
      const controller = new AbortController();
      abortRef.current = controller;
      liveChatRef.current = chatId;
      try {
        await streamAiTurn(
          {
            chatId: chatId ?? undefined,
            message,
            model,
            pageId: pageContext?.pageId,
            quickAction,
          },
          (e) => {
            switch (e.event) {
              case "chat":
                liveChatRef.current = e.data.chatId;
                setChatId(e.data.chatId);
                break;
              case "title":
                queryClient.invalidateQueries({ queryKey: ["boswell-ai", "chats"] });
                break;
              case "text":
                patchLast((m) => ({ ...m, content: m.content + e.data.delta }));
                break;
              case "tool":
                patchLast((m) => {
                  const others = m.tools.filter((t) => t.id !== e.data.id);
                  return { ...m, tools: [...others, e.data] };
                });
                break;
              case "action":
                patchLast((m) => ({ ...m, actions: [...m.actions, e.data] }));
                break;
              case "done":
                patchLast((m) => ({ ...m, id: e.data.messageId ?? undefined, streaming: false }));
                queryClient.setQueryData(["boswell-ai", "config"], (c: any) =>
                  c ? { ...c, usage: e.data.usage } : c,
                );
                break;
              case "error":
                patchLast((m) => ({ ...m, streaming: false, error: e.data }));
                if (e.data.code === "cap_reached") {
                  queryClient.invalidateQueries({ queryKey: ["boswell-ai", "config"] });
                }
                break;
            }
          },
          controller.signal,
        );
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") {
          patchLast((m) => ({
            ...m,
            error: { code: "network", message: "Connection lost. Please try again." },
          }));
        }
      } finally {
        patchLast((m) => ({ ...m, streaming: false }));
        setBusy(false);
        abortRef.current = null;
        queryClient.invalidateQueries({ queryKey: ["boswell-ai", "chats"] });
        inputRef.current?.focus();
      }
    },
    [busy, chatId, model, pageContext, queryClient, setChatId],
  );

  // Quick actions queued by the page menu.
  useEffect(() => {
    if (pendingPrompt && !busy) {
      setPendingPrompt(null);
      send(pendingPrompt.message, pendingPrompt.quickAction);
    }
  }, [pendingPrompt, busy]);

  const newChat = () => {
    abortRef.current?.abort();
    liveChatRef.current = null;
    setChatId(null);
    setMessages([]);
    inputRef.current?.focus();
  };

  const removeChat = async (id: string) => {
    await deleteAiChat(id);
    if (id === chatId) newChat();
    queryClient.invalidateQueries({ queryKey: ["boswell-ai", "chats"] });
    notifications.show({ message: "Chat deleted" });
  };

  const usage = config?.usage;
  const notConfigured = config && !config.configured;

  return (
    <Box className={classes.chat} data-variant={variant}>
      <Group className={classes.chatHeader} justify="space-between" wrap="nowrap" gap={4}>
        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
          <IconSparkles size={18} className={classes.sparkle} />
          <Text fw={600} size="sm" truncate>
            {variant === "page" ? "Ask AI" : "AI"}
          </Text>
        </Group>
        <Group gap={2} wrap="nowrap">
          <Menu position="bottom-end" width={280} shadow="md" withinPortal>
            <Menu.Target>
              <Tooltip label="Chat history" withArrow>
                <ActionIcon variant="subtle" color="gray" aria-label="Chat history">
                  <IconHistory size={18} />
                </ActionIcon>
              </Tooltip>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Label>Your chats</Menu.Label>
              <ScrollArea.Autosize mah={360}>
                {(chats ?? []).length === 0 && (
                  <Text size="xs" c="dimmed" px="sm" py={6}>
                    No chats yet
                  </Text>
                )}
                {(chats ?? []).map((c) => (
                  <Menu.Item
                    key={c.id}
                    onClick={() => {
                      liveChatRef.current = null;
                      setChatId(c.id);
                    }}
                    rightSection={
                      <ActionIcon
                        component="span"
                        size="sm"
                        variant="subtle"
                        color="gray"
                        aria-label="Delete chat"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeChat(c.id);
                        }}
                      >
                        <IconTrash size={14} />
                      </ActionIcon>
                    }
                    fw={c.id === chatId ? 600 : undefined}
                  >
                    <Text size="sm" truncate>
                      {c.title || "Untitled chat"}
                    </Text>
                  </Menu.Item>
                ))}
              </ScrollArea.Autosize>
            </Menu.Dropdown>
          </Menu>
          <Tooltip label="New chat" withArrow>
            <ActionIcon variant="subtle" color="gray" aria-label="New chat" onClick={newChat}>
              <IconPlus size={18} />
            </ActionIcon>
          </Tooltip>
          {chatId && (
            <Tooltip label="Delete this chat" withArrow>
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label="Delete this chat"
                onClick={() => removeChat(chatId)}
              >
                <IconTrash size={18} />
              </ActionIcon>
            </Tooltip>
          )}
          {variant === "panel" && (
            <Tooltip label="Open full page" withArrow>
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label="Open full page"
                visibleFrom="sm"
                onClick={() => {
                  onClose?.();
                  navigate(chatId ? `/ask/${chatId}` : "/ask");
                }}
              >
                <IconArrowsMaximize size={18} />
              </ActionIcon>
            </Tooltip>
          )}
          {onClose && (
            <Tooltip label="Close (Ctrl/⌘ J)" withArrow>
              <ActionIcon variant="subtle" color="gray" aria-label="Close AI panel" onClick={onClose}>
                <IconX size={18} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </Group>

      <ScrollArea className={classes.messages} viewportRef={viewportRef} type="auto">
        <Stack gap="md" p="md">
          {loadingChat && <Loader size="sm" mx="auto" />}
          {!loadingChat && messages.length === 0 && (
            <EmptyState
              hasPage={Boolean(pageContext)}
              onPick={(t, qa) => send(t, qa)}
            />
          )}
          {messages.map((m) => (
            <MessageBubble key={m.key} m={m} onActionChange={(a) =>
              setMessages((ms) =>
                ms.map((x) =>
                  x.key === m.key
                    ? { ...x, actions: x.actions.map((y) => (y.id === a.id ? a : y)) }
                    : x,
                ),
              )
            } />
          ))}
        </Stack>
      </ScrollArea>

      <Box className={classes.composer}>
        {notConfigured && (
          <Alert color="yellow" mb="xs" p="xs">
            AI is not set up on this server yet.
          </Alert>
        )}
        {pageContext && (
          <Group gap={6} mb={6} wrap="nowrap">
            <Badge
              variant="light"
              color="gray"
              leftSection={<IconFileText size={12} />}
              rightSection={
                <UnstyledButton
                  aria-label="Stop using this page"
                  onClick={() => setPageContext(null)}
                  style={{ display: "flex" }}
                >
                  <IconX size={12} />
                </UnstyledButton>
              }
              className={classes.contextBadge}
              title={pageContext.title}
            >
              {pageContext.title || "Untitled"}
            </Badge>
            <Button
              size="compact-xs"
              variant="subtle"
              disabled={busy}
              onClick={() => send("", "summarize")}
            >
              Summarize
            </Button>
          </Group>
        )}
        <Box className={classes.inputWrap}>
          <Textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.currentTarget.value)}
            placeholder={pageContext ? "Ask about this page, or anything…" : "Ask anything about the family wiki…"}
            autosize
            minRows={1}
            maxRows={8}
            variant="unstyled"
            className={classes.textarea}
            aria-label="Message"
            data-autofocus
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(input);
              }
            }}
          />
          <Group justify="space-between" wrap="nowrap" gap={6}>
            <SegmentedControl
              size="xs"
              value={model}
              onChange={(v) => setModel(v as AiModelKey)}
              data={[
                { value: "haiku", label: "Haiku" },
                { value: "sonnet", label: "Sonnet" },
              ]}
              aria-label="Model"
            />
            {busy ? (
              <Tooltip label="Stop" withArrow>
                <ActionIcon
                  radius="xl"
                  size="lg"
                  color="dark"
                  aria-label="Stop"
                  onClick={() => abortRef.current?.abort()}
                >
                  <IconPlayerStopFilled size={16} />
                </ActionIcon>
              </Tooltip>
            ) : (
              <ActionIcon
                radius="xl"
                size="lg"
                aria-label="Send"
                disabled={!input.trim()}
                onClick={() => send(input)}
              >
                <IconArrowUp size={18} />
              </ActionIcon>
            )}
          </Group>
        </Box>
        {usage && (
          <Text size="xs" c="dimmed" mt={4} ta="center">
            {money(usage.spentUsd)} of {money(usage.capUsd)} used this month
          </Text>
        )}
        {connectors?.enabled && (
          <Text size="xs" c="dimmed" ta="center" data-testid="ai-connector-status">
            {connectors.line}
          </Text>
        )}
      </Box>
    </Box>
  );
}

function EmptyState({
  hasPage,
  onPick,
}: {
  hasPage: boolean;
  onPick: (text: string, quickAction?: "summarize") => void;
}) {
  const ideas = hasPage
    ? [
        { label: "Summarize this page", quick: true },
        { label: "What should I do next from this page?" },
        { label: "Turn this page into a checklist" },
      ]
    : [
        { label: "What did we write down about the next family trip?" },
        { label: "Which pages changed this week?" },
        { label: "Draft a page for this week's meal plan" },
      ];
  return (
    <Stack gap="xs" align="stretch" mt="lg">
      <Text ta="center" fw={600}>
        How can I help?
      </Text>
      <Text ta="center" size="sm" c="dimmed" mb="xs">
        I can search and read the pages you can open, and draft new ones for you to confirm.
      </Text>
      {ideas.map((i) => (
        <Button
          key={i.label}
          variant="default"
          size="sm"
          justify="flex-start"
          styles={{ label: { whiteSpace: "normal", textAlign: "left" } }}
          h="auto"
          py={8}
          onClick={() => onPick(i.quick ? "" : i.label, i.quick ? "summarize" : undefined)}
        >
          {i.label}
        </Button>
      ))}
    </Stack>
  );
}

function MessageBubble({
  m,
  onActionChange,
}: {
  m: UiMessage;
  onActionChange: (a: AiAction) => void;
}) {
  if (m.role === "user") {
    return (
      <Box className={classes.userBubble}>
        <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
          {m.content}
        </Text>
      </Box>
    );
  }
  return (
    <Box className={classes.assistant} data-testid="ai-assistant-message">
      {m.tools.length > 0 && (
        <Stack gap={2} mb={6}>
          {m.tools.map((t) => (
            <Group key={t.id} gap={6} wrap="nowrap">
              {t.status === "running" ? (
                <Loader size={10} />
              ) : (
                <Box className={classes.toolDot} data-status={t.status} />
              )}
              <Text size="xs" c="dimmed" data-testid="ai-tool-status">
                {t.summary ?? TOOL_LABELS[t.name] ?? t.name}
              </Text>
              {t.link && t.status === "done" && (
                <Anchor component={Link} to={t.link.url} size="xs" data-testid="ai-tool-link">
                  Open
                </Anchor>
              )}
            </Group>
          ))}
        </Stack>
      )}
      {m.content ? (
        <AiMarkdown text={m.content} />
      ) : m.streaming ? (
        <Loader type="dots" size="sm" />
      ) : null}
      {m.actions.map((a) => (
        <AiActionCard key={a.id} action={a} messageId={m.id} onChange={onActionChange} />
      ))}
      {m.error && (
        <Alert
          color={m.error.code === "cap_reached" ? "orange" : "red"}
          variant="light"
          mt="xs"
          p="xs"
          data-testid="ai-error"
        >
          <Text size="sm">{m.error.message}</Text>
        </Alert>
      )}
    </Box>
  );
}
