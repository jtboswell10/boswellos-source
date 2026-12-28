// BoswellOS inline writing help (AGPL-3.0). The "Ask AI" card that sits
// under the selection (or the cursor), streams a result into a preview, and
// only touches the page when the person clicks Replace or Insert.
import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { useAtom, useSetAtom } from "jotai";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Loader,
  SegmentedControl,
  Text,
  UnstyledButton,
} from "@mantine/core";
import {
  IconArrowUp,
  IconChevronLeft,
  IconChevronRight,
  IconLanguage,
  IconMoodSmile,
  IconRefresh,
  IconSparkles,
} from "@tabler/icons-react";
import { aiModelAtom, inlineAiOpenAtom } from "../ai-atoms";
import { getAiConfig, type AiModelKey } from "../ai-api";
import { AiMarkdown } from "../ai-markdown";
import {
  describeRequest,
  LANGUAGES,
  SELECTION_ACTIONS,
  streamWrite,
  TONES,
  WRITE_ACTIONS,
  type WriteRequest,
} from "./inline-ai-api";
import {
  createInlineAiPlugin,
  getInlineAiRange,
  inlineAiKey,
  setInlineAiRange,
} from "./inline-ai-plugin";
import { onInlineAiOpen, setInlineAiReady, type InlineAiMode } from "./inline-ai-bus";
import {
  applyInlineAiResult,
  selectionMarkdown,
  textBeforeCursor,
  type ApplyKind,
} from "./inline-ai-apply";
import classes from "./inline-ai.module.css";

interface Session {
  mode: InlineAiMode;
  source: string;
  context: string;
}

type Phase = "prompt" | "streaming" | "done";
type MenuView = "main" | "tone" | "translate";
type RequestPart = Omit<WriteRequest, "model" | "text" | "context" | "pageId">;

export function InlineAi({ editor, pageId }: { editor: Editor; pageId?: string }) {
  const queryClient = useQueryClient();
  const [model, setModel] = useAtom(aiModelAtom);
  const [session, setSession] = useState<Session | null>(null);
  const setOpenAtom = useSetAtom(inlineAiOpenAtom);
  const [phase, setPhase] = useState<Phase>("prompt");
  const [menu, setMenu] = useState<MenuView>("main");
  const [instruction, setInstruction] = useState("");
  const [language, setLanguage] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [lastReq, setLastReq] = useState<RequestPart | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  const { data: config } = useQuery({
    queryKey: ["boswell-ai", "config"],
    queryFn: getAiConfig,
    staleTime: 30_000,
  });
  const configured = config?.configured === true;
  const configuredRef = useRef(configured);
  configuredRef.current = configured;

  const container =
    (editor.view.dom.closest(".editor-container") as HTMLElement | null) ??
    (editor.view.dom.parentElement as HTMLElement | null);

  const open = useCallback(
    (mode: InlineAiMode) => {
      if (editor.isDestroyed || !editor.isEditable) return false;
      abortRef.current?.abort();
      const { from, to, empty } = editor.state.selection;
      let next: Session;
      if (mode === "selection" && !empty) {
        const range = { from, to };
        next = { mode, source: selectionMarkdown(editor, range), context: "" };
        setInlineAiRange(editor, range);
      } else {
        next = { mode: "write", source: "", context: textBeforeCursor(editor, from) };
        setInlineAiRange(editor, { from, to: from });
      }
      setSession(next);
      setPhase("prompt");
      setMenu("main");
      setInstruction("");
      setLanguage("");
      setResult("");
      setError(null);
      setLastReq(null);
      return true;
    },
    [editor],
  );

  const close = useCallback(
    (refocus = true) => {
      abortRef.current?.abort();
      abortRef.current = null;
      setSession(null);
      setPos(null);
      if (!editor.isDestroyed) {
        if (getInlineAiRange(editor.state)) setInlineAiRange(editor, null);
        if (refocus) editor.commands.focus();
      }
    },
    [editor],
  );

  // The plugin: range tracking, highlight, Space on an empty line.
  useEffect(() => {
    if (editor.isDestroyed) return;
    const plugin = createInlineAiPlugin({
      onSpaceOnEmptyLine: () => (configuredRef.current ? open("write") : false),
    });
    editor.registerPlugin(plugin);
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(inlineAiKey);
    };
  }, [editor, open]);

  useEffect(
    () =>
      onInlineAiOpen((r) => {
        if (r.editor === editor) open(r.mode);
      }),
    [editor, open],
  );

  useEffect(() => {
    setInlineAiReady(editor, configured);
    return () => setInlineAiReady(editor, false);
  }, [editor, configured]);

  useEffect(() => {
    setOpenAtom(session !== null);
  }, [session, setOpenAtom]);
  useEffect(() => () => setOpenAtom(false), [setOpenAtom]);

  // Abort any stream when the editor goes away.
  useEffect(() => () => abortRef.current?.abort(), []);

  const updatePos = useCallback(() => {
    if (!sessionRef.current || !container || editor.isDestroyed) return;
    const range = getInlineAiRange(editor.state);
    if (!range) return;
    try {
      const rect = container.getBoundingClientRect();
      const start = editor.view.coordsAtPos(range.from);
      const end = editor.view.coordsAtPos(range.to);
      const width = Math.min(560, rect.width);
      const left = Math.max(0, Math.min(start.left - rect.left - 8, rect.width - width));
      const top = Math.max(start.bottom, end.bottom) - rect.top + 8;
      setPos((p) =>
        p && p.top === top && p.left === left && p.width === width ? p : { top, left, width },
      );
    } catch {
      // position not in the document any more
    }
  }, [container, editor]);

  useLayoutEffect(() => {
    if (!session) return;
    updatePos();
    editor.on("transaction", updatePos);
    window.addEventListener("resize", updatePos);
    return () => {
      editor.off("transaction", updatePos);
      window.removeEventListener("resize", updatePos);
    };
  }, [session, editor, updatePos]);

  // Bring the card into view and focus the prompt when it opens.
  useEffect(() => {
    if (!session || !pos) return;
    if (phase === "prompt") inputRef.current?.focus({ preventScroll: true });
    cardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, phase, pos === null]);

  // A click outside an unused prompt closes it, like any menu.
  useEffect(() => {
    if (!session || phase !== "prompt") return;
    const onDown = (e: PointerEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [session, phase, close]);

  const run = useCallback(
    async (part: RequestPart, modelKey: AiModelKey = model) => {
      const s = sessionRef.current;
      if (!s) return;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      const req: WriteRequest = {
        ...part,
        model: modelKey,
        pageId,
        ...(s.mode === "selection" ? { text: s.source } : { context: s.context }),
      };
      setLastReq(part);
      setResult("");
      setError(null);
      setPhase("streaming");
      let text = "";
      try {
        await streamWrite(
          req,
          (e) => {
            if (abortRef.current !== ac) return;
            if (e.event === "text") {
              text += e.data.delta;
              setResult(text);
            } else if (e.event === "error") {
              setError({ code: e.data.code, message: e.data.message });
              if (e.data.code === "cap_reached") {
                queryClient.invalidateQueries({ queryKey: ["boswell-ai", "config"] });
              }
            } else if (e.event === "done") {
              queryClient.invalidateQueries({ queryKey: ["boswell-ai", "config"] });
            }
          },
          ac.signal,
        );
      } catch {
        if (!ac.signal.aborted && abortRef.current === ac) {
          setError({ code: "network", message: "Could not reach the AI service." });
        }
      }
      if (abortRef.current === ac) {
        abortRef.current = null;
        setPhase("done");
      }
    },
    [model, pageId, queryClient],
  );

  const stop = () => {
    const ac = abortRef.current;
    abortRef.current = null;
    ac?.abort();
    setPhase("done");
  };

  const apply = (kind: ApplyKind) => {
    const range = getInlineAiRange(editor.state);
    if (!range || !result.trim()) return;
    setInlineAiRange(editor, null);
    applyInlineAiResult(editor, kind, range, result);
    setSession(null);
    setPos(null);
  };

  const submitInstruction = (e?: FormEvent) => {
    e?.preventDefault();
    const ins = instruction.trim();
    if (!ins) return;
    if (menu === "translate") {
      run({ action: "translate", language: ins });
      return;
    }
    run({ action: "custom", instruction: ins });
  };

  if (!session || !container || !pos) return null;
  const isSelection = session.mode === "selection";
  const extra = instruction.trim() || undefined;

  const card = (
    <div
      ref={cardRef}
      className={classes.card}
      style={{ top: pos.top, left: pos.left, width: pos.width }}
      data-testid="inline-ai-card"
      role="dialog"
      aria-label="Ask AI"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {phase !== "prompt" && lastReq && (
        <div className={classes.preview} data-testid="inline-ai-preview">
          <div className={classes.previewLabel}>
            <IconSparkles size={14} />
            <span>{describeRequest(lastReq)}</span>
          </div>
          {result ? (
            <div className={classes.previewBody} data-testid="inline-ai-result">
              <AiMarkdown text={result} />
            </div>
          ) : phase === "streaming" ? (
            <Loader type="dots" size="sm" my={6} />
          ) : null}
          {error && (
            <Alert
              color={error.code === "cap_reached" ? "orange" : "red"}
              variant="light"
              p="xs"
              mt={6}
              data-testid="inline-ai-error"
            >
              <Text size="sm">{error.message}</Text>
            </Alert>
          )}
          <Group gap={6} mt={8} className={classes.buttons}>
            {phase === "streaming" ? (
              <Button size="xs" variant="default" onClick={stop}>
                Stop
              </Button>
            ) : (
              <>
                {isSelection ? (
                  <>
                    <Button
                      size="xs"
                      onClick={() => apply("replace")}
                      disabled={!result.trim()}
                      data-testid="inline-ai-replace"
                    >
                      Replace selection
                    </Button>
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => apply("below")}
                      disabled={!result.trim()}
                      data-testid="inline-ai-insert-below"
                    >
                      Insert below
                    </Button>
                  </>
                ) : (
                  <Button
                    size="xs"
                    onClick={() => apply("insert")}
                    disabled={!result.trim()}
                    data-testid="inline-ai-insert"
                  >
                    Insert
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<IconRefresh size={14} />}
                  onClick={() => run(lastReq)}
                  data-testid="inline-ai-retry"
                >
                  Try again
                </Button>
                <Button
                  size="xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => close()}
                  data-testid="inline-ai-discard"
                >
                  Discard
                </Button>
              </>
            )}
          </Group>
        </div>
      )}

      {phase === "prompt" && (
        <>
          <form className={classes.inputRow} onSubmit={submitInstruction}>
            <IconSparkles size={18} className={classes.sparkle} />
            <input
              ref={inputRef}
              className={classes.input}
              value={instruction}
              onChange={(e) => setInstruction(e.currentTarget.value)}
              placeholder={menu === "translate" ? "Other language..." : "Tell AI what to do..."}
              aria-label={menu === "translate" ? "Language" : "Tell AI what to do"}
              data-testid="inline-ai-input"
              enterKeyHint="send"
            />
            <ActionIcon
              type="submit"
              radius="xl"
              size="md"
              aria-label="Send"
              disabled={!instruction.trim()}
            >
              <IconArrowUp size={16} />
            </ActionIcon>
          </form>

          <div className={classes.menu} role="menu">
            {menu === "main" &&
              (isSelection ? SELECTION_ACTIONS : WRITE_ACTIONS).map((a) => (
                <UnstyledButton
                  key={a.action}
                  className={classes.item}
                  role="menuitem"
                  data-testid={`inline-ai-action-${a.action}`}
                  onClick={() => run({ action: a.action, instruction: extra })}
                >
                  {a.label}
                </UnstyledButton>
              ))}
            {menu === "main" && isSelection && (
              <>
                <UnstyledButton className={classes.item} role="menuitem" onClick={() => setMenu("tone")}>
                  <IconMoodSmile size={16} />
                  <span className={classes.grow}>Change tone</span>
                  <IconChevronRight size={14} />
                </UnstyledButton>
                <UnstyledButton
                  className={classes.item}
                  role="menuitem"
                  onClick={() => {
                    setMenu("translate");
                    setInstruction("");
                  }}
                >
                  <IconLanguage size={16} />
                  <span className={classes.grow}>Translate</span>
                  <IconChevronRight size={14} />
                </UnstyledButton>
              </>
            )}
            {menu !== "main" && (
              <UnstyledButton className={classes.back} onClick={() => setMenu("main")}>
                <IconChevronLeft size={14} /> Back
              </UnstyledButton>
            )}
            {menu === "tone" &&
              TONES.map((t) => (
                <UnstyledButton
                  key={t.tone}
                  className={classes.item}
                  role="menuitem"
                  onClick={() => run({ action: "tone", tone: t.tone, instruction: extra })}
                >
                  {t.label}
                </UnstyledButton>
              ))}
            {menu === "translate" &&
              LANGUAGES.map((l) => (
                <UnstyledButton
                  key={l}
                  className={classes.item}
                  role="menuitem"
                  onClick={() => {
                    setLanguage(l);
                    run({ action: "translate", language: l });
                  }}
                  data-active={language === l || undefined}
                >
                  {l}
                </UnstyledButton>
              ))}
          </div>
        </>
      )}

      {phase !== "streaming" && (
        <div className={classes.footer}>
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
          {phase === "prompt" && (
            <Text size="xs" c="dimmed" className={classes.hint}>
              Esc to close
            </Text>
          )}
        </div>
      )}
    </div>
  );

  return createPortal(card, container);
}
