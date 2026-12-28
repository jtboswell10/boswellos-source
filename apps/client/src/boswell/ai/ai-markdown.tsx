// BoswellOS AI panel (AGPL-3.0). Safe Markdown rendering for replies.
import { memo, useMemo, type MouseEvent } from "react";
import { Marked } from "marked";
import DOMPurify from "dompurify";
import { Typography } from "@mantine/core";
import { useNavigate } from "react-router-dom";
import classes from "./ai.module.css";

const marked = new Marked({ gfm: true, breaks: true, async: false });

export function renderAiMarkdown(md: string): string {
  const html = marked.parse(md ?? "") as string;
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

/** A path inside this app ("/s/general/p/abc"), not another site. */
export const isAppPath = (href: string) => href.startsWith("/") && !href.startsWith("//");

export const AiMarkdown = memo(function AiMarkdown({ text }: { text: string }) {
  const html = useMemo(() => renderAiMarkdown(text), [text]);
  const navigate = useNavigate();
  // A link to a page or database inside the app opens it without reloading.
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (a && href && isAppPath(href) && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      navigate(href);
    }
  };
  return (
    <Typography className={classes.markdown}>
      <div onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
    </Typography>
  );
});
