// BoswellOS page templates (AGPL-3.0).
// Pure helpers for copying a document between a page and a template.
import { v7 as uuid7 } from 'uuid';
import {
  getAttachmentIds,
  getProsemirrorContent,
  removeMarkTypeFromDoc,
  replaceAttachmentIds,
} from '../../common/helpers/prosemirror/utils';
import { jsonToNode } from '../../collaboration/collaboration.util';

export interface PreparedCopy {
  content: any;
  // old attachment id -> new attachment id, only for files the source owns
  idMap: Map<string, string>;
  referencedIds: string[];
}

/** The attachment ids a document shows. */
export function referencedAttachmentIds(content: any): string[] {
  return getAttachmentIds(getProsemirrorContent(content));
}

/**
 * Comments are dropped and every file the source owns gets a new id, the way
 * duplicatePage does it. Files the source does not own keep their id.
 */
export function prepareCopy(
  content: any,
  ownedIds: Set<string>,
  newId: () => string = uuid7,
): PreparedCopy {
  const source = getProsemirrorContent(content);
  const referencedIds = getAttachmentIds(source);
  const stripped = removeMarkTypeFromDoc(jsonToNode(source), 'comment').toJSON();

  const idMap = new Map<string, string>();
  for (const id of referencedIds) {
    if (ownedIds.has(id)) idMap.set(id, newId());
  }
  return { content: replaceAttachmentIds(stripped, idMap), idMap, referencedIds };
}

/** True when a document has nothing in it a person would call content. */
export function isEmptyDoc(doc: any): boolean {
  if (!doc || typeof doc !== 'object') return true;
  const nodes: any[] = Array.isArray(doc.content) ? doc.content : [];
  return nodes.every(
    (node) =>
      node?.type === 'paragraph' &&
      (!Array.isArray(node.content) ||
        node.content.every((c: any) => c?.type === 'text' && !String(c.text ?? '').trim())),
  );
}
