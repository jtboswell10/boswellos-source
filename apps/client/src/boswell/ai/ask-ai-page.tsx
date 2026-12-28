// BoswellOS AI panel (AGPL-3.0). Full-page "Ask AI" view at /ask.
import { useEffect } from "react";
import { useParams } from "react-router-dom";
import { useSetAtom } from "jotai";
import { DocumentTitle } from "@/components/ui/document-title.tsx";
import { AiChatView } from "./ai-chat-view";
import { aiActiveChatIdAtom, aiPageContextAtom, aiPanelOpenAtom } from "./ai-atoms";

export default function AskAiPage() {
  const { chatId } = useParams();
  const setChatId = useSetAtom(aiActiveChatIdAtom);
  const setPanelOpen = useSetAtom(aiPanelOpenAtom);
  const setPageContext = useSetAtom(aiPageContextAtom);

  useEffect(() => {
    setPanelOpen(false);
    setPageContext(null);
    if (chatId) setChatId(chatId);
  }, [chatId]);

  return (
    <>
      <DocumentTitle title="Ask AI" />
      <AiChatView variant="page" />
    </>
  );
}
