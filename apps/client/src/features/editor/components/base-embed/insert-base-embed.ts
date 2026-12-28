import type { Editor, Range } from "@tiptap/core";
import { v7 as uuid7 } from "uuid";
import { notifications } from "@mantine/notifications";
import i18n from "@/i18n.ts";
import { getApiErrorMessage } from "@/lib/api-error";
import { getPageById } from "@/features/page/services/page-service";
import { tablesApi } from "@/boswell/tables/api";

function findBaseEmbedPlaceholderPos(
  editor: Editor,
  pendingKey: string,
): number | null {
  let foundPos: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "base" && node.attrs.pendingKey === pendingKey) {
      foundPos = pos;
      return false;
    }
    return true;
  });
  return foundPos;
}

export async function insertBaseEmbedBlock(
  editor: Editor,
  opts: { range?: Range } = {},
): Promise<void> {
  // @ts-ignore
  const parentPageId = editor.storage?.pageId as string | undefined;
  if (!parentPageId) return;

  const pendingKey = uuid7();

  const chain = editor.chain().focus();
  if (opts.range) chain.deleteRange(opts.range);
  chain.insertBaseEmbed({ pageId: null, pendingKey }).run();

  try {
    const parent = await getPageById({ pageId: parentPageId });
    const info = await tablesApi.create({
      spaceId: parent.spaceId,
      parentPageId,
    });

    const pos = findBaseEmbedPlaceholderPos(editor, pendingKey);
    if (pos === null) return;
    editor
      .chain()
      .command(({ tr }) => {
        tr.setNodeMarkup(pos, undefined, {
          pageId: info.page.id,
          pendingKey: null,
        });
        return true;
      })
      .run();
  } catch (err) {
    const pos = findBaseEmbedPlaceholderPos(editor, pendingKey);
    if (pos !== null) {
      editor
        .chain()
        .command(({ tr }) => {
          const node = tr.doc.nodeAt(pos);
          if (node) tr.delete(pos, pos + node.nodeSize);
          return true;
        })
        .run();
    }
    notifications.show({
      message: getApiErrorMessage(err, i18n.t("Failed to create database")),
      color: "red",
    });
  }
}
