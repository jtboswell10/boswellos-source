// BoswellOS AI panel (AGPL-3.0). "Ask AI" button in the app header.
import { ActionIcon, Button, Tooltip } from "@mantine/core";
import { IconSparkles } from "@tabler/icons-react";
import { useAiPanel } from "./use-ai-panel";

export function AiHeaderButton() {
  const { isOpen, open, close } = useAiPanel();
  const onClick = () => (isOpen ? close() : open());
  return (
    <>
      <Tooltip label="Ask AI (Ctrl/⌘ J)" openDelay={250} withArrow>
        <Button
          variant="light"
          color="violet"
          size="compact-sm"
          radius="xl"
          leftSection={<IconSparkles size={16} />}
          onClick={onClick}
          visibleFrom="sm"
          data-testid="ai-header-button"
        >
          Ask AI
        </Button>
      </Tooltip>
      <ActionIcon
        variant="subtle"
        color="violet"
        size="md"
        hiddenFrom="sm"
        aria-label="Ask AI"
        onClick={onClick}
        data-testid="ai-header-button-mobile"
      >
        <IconSparkles size={20} stroke={2} />
      </ActionIcon>
    </>
  );
}
