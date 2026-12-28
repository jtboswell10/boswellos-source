// BoswellOS page sharing (AGPL-3.0).
// Images, video, audio, PDFs and attachments on a guest's page. The live page
// holds the members' file addresses, which a guest can't open, so each view gets
// a copy of its node with the guest address. The document is never changed.
import { createContext, useContext, useEffect, useMemo, useState, type ComponentType } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import ImageView from "@/features/editor/components/image/image-view";
import VideoView from "@/features/editor/components/video/video-view";
import AudioView from "@/features/editor/components/audio/audio-view";
import PdfView from "@/features/editor/components/pdf/pdf-view";
import AttachmentView from "@/features/editor/components/attachment/attachment-view";
import { NotSharedView } from "./guest-views";

/** The grant whose file route to use. Null when the server already rewrote the addresses. */
export const GuestFilesContext = createContext<string | null>(null);

export function guestFileUrl(url: unknown, grantId: string | null): unknown {
  if (!grantId || typeof url !== "string") return url;
  const own = /^(?:\/api)?\/files\/([0-9a-f-]{36}\/.+)$/i.exec(url.trim());
  return own ? `/api/guest/${grantId}/files/${own[1]}` : url;
}

function forGuest(View: ComponentType<any>, attr: "src" | "url", readOnly = false) {
  return function GuestFileView(props: NodeViewProps) {
    const { node, editor } = props;
    const grantId = useContext(GuestFilesContext);
    const url = guestFileUrl(node.attrs[attr], grantId);
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [url]);

    const shown = useMemo(
      () =>
        url === node.attrs[attr]
          ? node
          : node.type.create({ ...node.attrs, [attr]: url }, node.content, node.marks),
      [node, url],
    );
    const shownEditor = useMemo(
      () => (readOnly ? Object.create(editor, { isEditable: { value: false } }) : editor),
      [editor],
    );

    // the server answers 404 for a file that belongs to another page
    if (failed) return <NotSharedView {...props} />;
    return (
      <NodeViewWrapper style={{ display: "contents" }} onErrorCapture={() => setFailed(true)}>
        <View {...props} node={shown} editor={shownEditor} />
      </NodeViewWrapper>
    );
  };
}

export const guestFileViews: Record<string, ComponentType<any>> = {
  image: forGuest(ImageView, "src"),
  video: forGuest(VideoView, "src"),
  audio: forGuest(AudioView, "src"),
  pdf: forGuest(PdfView, "src"),
  // its "Embed as" buttons would write the guest address into the page
  attachment: forGuest(AttachmentView, "url", true),
};
