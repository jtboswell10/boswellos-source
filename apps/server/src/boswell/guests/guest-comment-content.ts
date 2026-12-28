// BoswellOS page sharing (AGPL-3.0).
// What a guest may write in a comment: plain paragraphs, text, bold, italic
// and links (http, https, mailto). Mentions and everything else are removed.
import { BadRequestException } from '@nestjs/common';
import { GUEST_COMMENT_MAX_CHARS } from './guest.constants';
import { externalUrl } from './guest-content';

const MAX_PARAGRAPHS = 100;
const MAX_DEPTH = 20;

export function sanitizeGuestCommentInput(input: unknown, appOrigin = ''): any {
  let raw: any = input;
  if (typeof raw === 'string') {
    if (raw.length > GUEST_COMMENT_MAX_CHARS * 20) throw new BadRequestException('That comment is too long.');
    try {
      raw = JSON.parse(raw);
    } catch {
      throw new BadRequestException('That comment could not be read.');
    }
  }
  if (!raw || typeof raw !== 'object') throw new BadRequestException('That comment could not be read.');

  let chars = 0;
  let words = 0;
  const paragraphs: any[] = [];

  const inline = (node: any, into: any[], depth: number) => {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;
    if (node.type === 'text' && typeof node.text === 'string' && node.text) {
      chars += node.text.length;
      if (node.text.trim()) words++;
      const marks: any[] = [];
      for (const m of Array.isArray(node.marks) ? node.marks : []) {
        if (m?.type === 'bold' || m?.type === 'italic') {
          if (!marks.some((x) => x.type === m.type)) marks.push({ type: m.type });
        } else if (m?.type === 'link') {
          const href = externalUrl(m.attrs?.href, appOrigin, true);
          if (href) marks.push({ type: 'link', attrs: { href, target: '_blank', rel: 'noopener noreferrer nofollow' } });
        }
      }
      into.push(marks.length ? { type: 'text', text: node.text, marks } : { type: 'text', text: node.text });
      return;
    }
    if (node.type === 'hardBreak') {
      into.push({ type: 'hardBreak' });
      return;
    }
    // Mentions and any other inline node are dropped; a container is looked through.
    if (node.type !== 'mention' && Array.isArray(node.content)) {
      for (const c of node.content) inline(c, into, depth + 1);
    }
  };

  const blocks = (node: any, depth: number) => {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;
    if (node.type === 'paragraph') {
      const content: any[] = [];
      for (const c of Array.isArray(node.content) ? node.content : []) inline(c, content, depth + 1);
      if (content.length) paragraphs.push({ type: 'paragraph', content });
      return;
    }
    if (node.type === 'text') {
      const content: any[] = [];
      inline(node, content, depth);
      if (content.length) paragraphs.push({ type: 'paragraph', content });
      return;
    }
    if (node.type === 'mention') return;
    for (const c of Array.isArray(node.content) ? node.content : []) blocks(c, depth + 1);
  };

  blocks(raw, 0);

  if (chars > GUEST_COMMENT_MAX_CHARS) {
    throw new BadRequestException(`Comments can be up to ${GUEST_COMMENT_MAX_CHARS} characters.`);
  }
  if (paragraphs.length === 0 || words === 0) throw new BadRequestException('Write something first.');
  if (paragraphs.length > MAX_PARAGRAPHS) throw new BadRequestException('That comment has too many paragraphs.');
  return { type: 'doc', content: paragraphs };
}
