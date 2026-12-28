// BoswellOS inline writing help (AGPL-3.0). The "Ask AI" button in the
// editor's text-selection bubble menu. Hidden when AI is not set up.
import type { Editor } from "@tiptap/core";
import { Button } from "@mantine/core";
import { IconSparkles } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { getAiConfig } from "../ai-api";
import { openInlineAi } from "./inline-ai-bus";

export function InlineAiBubbleButton({
  editor,
  className,
  dividerClassName,
}: {
  editor: Editor | null;
  className?: string;
  dividerClassName?: string;
}) {
  const { data: config } = useQuery({
    queryKey: ["boswell-ai", "config"],
    queryFn: getAiConfig,
    staleTime: 30_000,
  });
  if (!editor || !config?.configured) return null;
  return (
    <>
      <Button
        variant="default"
        className={className}
        leftSection={<IconSparkles size={16} />}
        data-testid="inline-ai-button"
        // Keep the selection: do not let the button take focus first.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => openInlineAi({ editor, mode: "selection" })}
      >
        Ask AI
      </Button>
      <div className={dividerClassName} />
    </>
  );
}
