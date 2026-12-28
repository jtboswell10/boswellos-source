// BoswellOS page sharing (AGPL-3.0).
// Node views for the guest editor. They only read the node itself and call no
// workspace API.
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useTranslation } from "react-i18next";
import classes from "./guests.module.css";

/** A block or inline thing the guest isn't shown. The node stays in the page. */
export function NotSharedView({ node }: NodeViewProps) {
  const { t } = useTranslation();
  return (
    <NodeViewWrapper
      as={node.isInline ? "span" : "div"}
      className={classes.notShared}
      data-not-shared=""
      contentEditable={false}
    >
      {t("Not shared with you")}
    </NodeViewWrapper>
  );
}

/** A @mention shows its saved label and never looks anyone up. */
export function GuestMentionView({ node }: NodeViewProps) {
  const label = String(node.attrs.label ?? "");
  return (
    <NodeViewWrapper as="span" className="mention" contentEditable={false}>
      @{label}
    </NodeViewWrapper>
  );
}

/** A synced block's own content is part of this page, so it shows as plain content. */
export function PlainContentView() {
  return (
    <NodeViewWrapper>
      <NodeViewContent />
    </NodeViewWrapper>
  );
}
