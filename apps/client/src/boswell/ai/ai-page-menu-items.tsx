// BoswellOS AI panel (AGPL-3.0). Items for the page "..." menu.
import { Menu } from "@mantine/core";
import { IconListDetails, IconSparkles } from "@tabler/icons-react";
import { useAiPanel } from "./use-ai-panel";

export function AiPageMenuItems() {
  const { open } = useAiPanel();
  return (
    <>
      <Menu.Item
        leftSection={<IconSparkles size={16} />}
        onClick={() => open({ withPage: true })}
        data-testid="ai-menu-ask"
      >
        Ask AI about this page
      </Menu.Item>
      <Menu.Item
        leftSection={<IconListDetails size={16} />}
        onClick={() => open({ withPage: true, quickAction: "summarize" })}
        data-testid="ai-menu-summarize"
      >
        Summarize with AI
      </Menu.Item>
      <Menu.Divider />
    </>
  );
}
