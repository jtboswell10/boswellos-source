// Pure helpers for page content: the shrink guard and comment conversion.

/** Characters that carry meaning: whitespace is ignored when sizing a page. */
export function contentSize(markdown: string | null | undefined): number {
  return (markdown ?? '').replace(/\s+/g, '').length;
}

// Pages smaller than this are not worth guarding; tiny drafts change freely.
export const SHRINK_GUARD_MIN_SIZE = 40;
export const SHRINK_GUARD_RATIO = 0.5;

export interface ShrinkCheck {
  refused: boolean;
  before: number;
  after: number;
  ratio: number;
}

/**
 * A replace that would leave less than half of a page is refused unless the
 * caller confirms it. This stops an agent from wiping a page by accident
 * (for example by sending only the section it meant to change).
 */
export function checkShrink(
  currentMarkdown: string | null | undefined,
  nextMarkdown: string,
  confirmShrink: boolean,
): ShrinkCheck {
  const before = contentSize(currentMarkdown);
  const after = contentSize(nextMarkdown);
  const ratio = before === 0 ? 1 : after / before;
  const refused =
    !confirmShrink && before >= SHRINK_GUARD_MIN_SIZE && ratio < SHRINK_GUARD_RATIO;
  return { refused, before, after, ratio };
}

/** Plain text (paragraphs split by blank lines) to a ProseMirror doc for comments. */
export function textToCommentDoc(text: string) {
  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  return {
    type: 'doc',
    content: (paragraphs.length ? paragraphs : ['']).map((p) => ({
      type: 'paragraph',
      content: p
        ? p.split('\n').flatMap((line, i) => [
            ...(i > 0 ? [{ type: 'hardBreak' }] : []),
            ...(line ? [{ type: 'text', text: line }] : []),
          ])
        : [],
    })),
  };
}

/** ProseMirror JSON (object or string) to plain text. */
export function docToText(doc: unknown): string {
  let node: any = doc;
  if (typeof node === 'string') {
    try {
      node = JSON.parse(node);
    } catch {
      return node;
    }
  }
  const blocks = new Set([
    'paragraph',
    'heading',
    'blockquote',
    'listItem',
    'codeBlock',
    'taskItem',
  ]);
  const walk = (n: any): string => {
    if (!n || typeof n !== 'object') return '';
    if (n.type === 'text') return n.text ?? '';
    if (n.type === 'hardBreak') return '\n';
    if (n.type === 'mention') return `@${n.attrs?.label ?? n.attrs?.id ?? ''}`;
    const inner = Array.isArray(n.content) ? n.content.map(walk).join('') : '';
    return blocks.has(n.type) ? `${inner}\n` : inner;
  };
  return walk(node).replace(/\n{3,}/g, '\n\n').trim();
}
