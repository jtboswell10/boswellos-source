// BoswellOS page sharing (AGPL-3.0).
// What a guest is shown of a page. The page body is walked as plain
// ProseMirror JSON with an allow list: a node type that is not listed is
// dropped, and a listed node keeps only the attributes named for it. Nothing
// is looked up for the guest, so a stray id in the body reveals nothing.
//
// An edit-role guest also gets the raw document over the collaboration
// socket, so ids that sit inside this page's own body are visible to them.
// That is accepted. The server never resolves them for a guest.
import { GuestRole } from './guest.constants';

export interface GuestContentOptions {
  role: GuestRole;
  grantId: string;
  /** attachment id -> file name, for files that belong to this page only */
  pageFiles: Map<string, string>;
  /** the app's own origin: links and images pointing at it are internal */
  appOrigin: string;
}

const MAX_DEPTH = 40;
const MAX_NODES = 50_000;
const MAX_STRING = 5_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Nodes kept as they are, with the attributes listed. Everything else is dropped.
const PLAIN_NODES: Record<string, readonly string[]> = {
  paragraph: ['id', 'textAlign', 'indent'],
  heading: ['id', 'level', 'textAlign', 'indent'],
  blockquote: ['id'],
  bulletList: ['id'],
  orderedList: ['id', 'start', 'type'],
  listItem: ['id'],
  taskList: ['id'],
  taskItem: ['id', 'checked'],
  codeBlock: ['id', 'language'],
  horizontalRule: [],
  hardBreak: [],
  table: ['id'],
  tableRow: [],
  tableCell: ['colspan', 'rowspan', 'colwidth', 'backgroundColor', 'backgroundColorName'],
  tableHeader: ['colspan', 'rowspan', 'colwidth', 'backgroundColor', 'backgroundColorName'],
  callout: ['id', 'type', 'icon'],
  details: ['id', 'open'],
  detailsSummary: [],
  detailsContent: [],
  columns: ['id', 'layout', 'widthMode'],
  column: ['width'],
  tabs: ['id'],
  tab: ['id'],
  tabLabel: [],
  tabPanel: [],
  status: ['text', 'color'],
  date: ['date'],
  mathBlock: ['text'],
  mathInline: ['text'],
  footnotes: [],
  footnote: ['id'],
  footnoteDef: ['id'],
  footnoteReference: ['id', 'referenceNumber'],
  footnoteRef: ['id'],
  pageBreak: [],
};

// A synced block's source lives on this page. Its content is kept, the wrapper is not.
const UNWRAP_NODES = new Set(['transclusionSource']);

// File nodes. They survive only when the file belongs to this page.
const FILE_NODES: Record<string, { urlAttr: 'src' | 'url'; keep: readonly string[] }> = {
  image: { urlAttr: 'src', keep: ['alt', 'width', 'height', 'align', 'size', 'aspectRatio'] },
  video: { urlAttr: 'src', keep: ['alt', 'width', 'height', 'align', 'size', 'aspectRatio'] },
  audio: { urlAttr: 'src', keep: ['name', 'size'] },
  pdf: { urlAttr: 'src', keep: ['name', 'size', 'width', 'height'] },
  attachment: { urlAttr: 'url', keep: ['name', 'mime', 'size'] },
  excalidraw: { urlAttr: 'src', keep: ['title', 'alt', 'width', 'height', 'size', 'aspectRatio', 'align'] },
  drawio: { urlAttr: 'src', keep: ['title', 'alt', 'width', 'height', 'size', 'aspectRatio', 'align'] },
};
// Of those, the ones that may also point at an outside address.
const MAY_BE_EXTERNAL = new Set(['image', 'video', 'audio', 'pdf']);

const PLAIN_MARKS: Record<string, readonly string[]> = {
  bold: [],
  italic: [],
  underline: [],
  strike: [],
  code: [],
  subscript: [],
  superscript: [],
  highlight: ['color', 'colorName'],
  textStyle: ['color'],
};

function isPlainValue(v: unknown): boolean {
  if (v === null || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'string') return v.length <= MAX_STRING;
  return false;
}

function pickAttrs(attrs: any, names: readonly string[]): Record<string, unknown> | undefined {
  if (!attrs || typeof attrs !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const name of names) {
    if (!Object.prototype.hasOwnProperty.call(attrs, name)) continue;
    const v = attrs[name];
    if (isPlainValue(v)) out[name] = v;
    else if (name === 'colwidth' && Array.isArray(v) && v.length <= 50 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      out[name] = v;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function cleanLabel(v: unknown): string {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** An outside address a guest may follow: http, https or (links only) mailto, never the app itself. */
export function externalUrl(raw: unknown, appOrigin: string, allowMailto = false): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2000) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol === 'mailto:') return allowMailto ? u.href : null;
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (appOrigin && u.origin === appOrigin) return null;
  return u.href;
}

function cleanMarks(marks: any, o: GuestContentOptions): any[] | undefined {
  if (!Array.isArray(marks)) return undefined;
  const out: any[] = [];
  for (const m of marks) {
    if (!m || typeof m.type !== 'string') continue;
    if (m.type === 'link') {
      const attrs = m.attrs ?? {};
      if (attrs.internal) continue;
      const href = externalUrl(attrs.href, o.appOrigin, true);
      if (href) out.push({ type: 'link', attrs: { href, target: '_blank', rel: 'noopener noreferrer nofollow' } });
    } else if (m.type === 'comment') {
      if (o.role === 'view') continue;
      const id = m.attrs?.commentId;
      if (typeof id === 'string' && UUID.test(id)) {
        out.push({ type: 'comment', attrs: { commentId: id, resolved: m.attrs?.resolved === true } });
      }
    } else if (Object.prototype.hasOwnProperty.call(PLAIN_MARKS, m.type)) {
      const attrs = pickAttrs(m.attrs, PLAIN_MARKS[m.type]);
      out.push(attrs ? { type: m.type, attrs } : { type: m.type });
    }
  }
  return out.length ? out : undefined;
}

function textNode(text: string, marks?: any[]) {
  return marks ? { type: 'text', text, marks } : { type: 'text', text };
}

function fileUrl(grantId: string, id: string, fileName: string): string {
  return `/api/guest/${grantId}/files/${id}/${encodeURIComponent(fileName)}`;
}

export function sanitizeGuestDoc(content: unknown, o: GuestContentOptions): any {
  let budget = MAX_NODES;

  const children = (node: any, depth: number): any[] => {
    if (!Array.isArray(node?.content)) return [];
    const out: any[] = [];
    for (const child of node.content) out.push(...clean(child, depth + 1));
    return out;
  };

  const clean = (node: any, depth: number): any[] => {
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') return [];
    if (depth > MAX_DEPTH || --budget < 0) return [];
    const type: string = node.type;

    if (type === 'text') {
      if (typeof node.text !== 'string' || node.text === '') return [];
      return [textNode(node.text, cleanMarks(node.marks, o))];
    }

    if (type === 'mention') {
      // Both kinds become plain words: the label already in this page's body, nothing looked up.
      const label = cleanLabel(node.attrs?.label);
      if (!label) return [];
      return [textNode(node.attrs?.entityType === 'user' ? `@${label}` : label)];
    }

    if (type === 'linkMention' || type === 'linkCard') {
      const href = externalUrl(node.attrs?.url, o.appOrigin, false);
      if (!href) return [];
      const link = textNode(href, [{ type: 'link', attrs: { href, target: '_blank', rel: 'noopener noreferrer nofollow' } }]);
      return type === 'linkCard' ? [{ type: 'paragraph', content: [link] }] : [link];
    }

    if (UNWRAP_NODES.has(type)) return children(node, depth);

    if (Object.prototype.hasOwnProperty.call(FILE_NODES, type)) {
      return cleanFileNode(node, type);
    }

    if (type === 'embed') {
      const src = externalUrl(node.attrs?.src, o.appOrigin, false);
      if (!src) return [];
      const attrs = { ...(pickAttrs(node.attrs, ['provider', 'align', 'width', 'widthPercent', 'height']) ?? {}), src };
      return [{ type: 'embed', attrs }];
    }

    if (Object.prototype.hasOwnProperty.call(PLAIN_NODES, type)) {
      const out: any = { type };
      const attrs = pickAttrs(node.attrs, PLAIN_NODES[type]);
      if (attrs) out.attrs = attrs;
      const kids = children(node, depth);
      if (kids.length) out.content = kids;
      return [out];
    }

    // Subpage lists, database embeds, synced-block references, "recently
    // updated" and "by label" lists, integration and file-share cards,
    // templates and anything unknown: dropped, content and all.
    return [];
  };

  const cleanFileNode = (node: any, type: string): any[] => {
    const spec = FILE_NODES[type];
    const attrs: Record<string, unknown> = { ...(pickAttrs(node.attrs, spec.keep) ?? {}) };
    const id = node.attrs?.attachmentId;
    if (typeof id === 'string' && UUID.test(id)) {
      const lid = id.toLowerCase();
      const fileName = o.pageFiles.get(lid);
      if (!fileName) return [];
      attrs.attachmentId = lid;
      attrs[spec.urlAttr] = fileUrl(o.grantId, lid, fileName);
      return [{ type, attrs }];
    }
    if (MAY_BE_EXTERNAL.has(type)) {
      const src = externalUrl(node.attrs?.src, o.appOrigin, false);
      if (!src) return [];
      attrs.src = src;
      return [{ type, attrs }];
    }
    return [];
  };

  const root = content && typeof content === 'object' ? (content as any) : null;
  const body = root && root.type === 'doc' ? children(root, 0) : [];
  return { type: 'doc', content: body.length ? body : [{ type: 'paragraph' }] };
}

/** The cover a guest may see: a preset or Unsplash photo, or a file of this page. */
export function guestCover(
  coverPhoto: string | null,
  grantId: string,
  pageFiles: Map<string, string>,
): string | null {
  if (!coverPhoto) return null;
  if (/^preset:[a-z0-9-]{1,64}$/.test(coverPhoto)) return coverPhoto;
  if (/^unsplash:[A-Za-z0-9_-]{1,64}$/.test(coverPhoto)) return coverPhoto;
  const m = coverPhoto.match(/^\/api\/files\/([0-9a-f-]{36})\/[^/?#]+$/i);
  if (!m) return null;
  const id = m[1].toLowerCase();
  const fileName = pageFiles.get(id);
  return fileName ? fileUrl(grantId, id, fileName) : null;
}
