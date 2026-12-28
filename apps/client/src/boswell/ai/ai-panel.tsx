// BoswellOS AI panel (AGPL-3.0). Right-side drawer available on every page.
// Ctrl/Cmd+J toggles it. On phones it fills the screen.
import { Drawer } from "@mantine/core";
import { useHotkeys, useMediaQuery } from "@mantine/hooks";
import { AiChatView } from "./ai-chat-view";
import { useAiPanel } from "./use-ai-panel";
import classes from "./ai.module.css";

export function AiPanel() {
  const { isOpen, close, toggle } = useAiPanel();
  const isPhone = useMediaQuery("(max-width: 48em)");

  useHotkeys([["mod+J", toggle]], [], true);

  return (
    <Drawer
      opened={isOpen}
      onClose={close}
      position="right"
      size={isPhone ? "100%" : 440}
      withCloseButton={false}
      withOverlay={isPhone}
      lockScroll={isPhone}
      trapFocus={false}
      closeOnClickOutside={false}
      shadow="xl"
      padding={0}
      classNames={{ body: classes.drawerBody }}
      styles={{ content: { display: "flex", flexDirection: "column" }, body: { flex: 1, minHeight: 0 } }}
      aria-label="AI chat"
      data-testid="ai-panel"
    >
      <AiChatView variant="panel" onClose={close} />
    </Drawer>
  );
}

export default AiPanel;
