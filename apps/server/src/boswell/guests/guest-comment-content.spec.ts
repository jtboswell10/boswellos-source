// BoswellOS page sharing (AGPL-3.0).
import { BadRequestException } from '@nestjs/common';
import { sanitizeGuestCommentInput } from './guest-comment-content';

const ORIGIN = 'https://os.example.com';
const p = (...content: any[]) => ({ type: 'paragraph', content });
const text = (t: string, marks?: any[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const doc = (...c: any[]) => ({ type: 'doc', content: c });

describe('guest comment input', () => {
  it('keeps paragraphs, text, bold, italic and outside links', () => {
    const out = sanitizeGuestCommentInput(
      doc(
        p(
          text('hello ', [{ type: 'bold' }, { type: 'italic' }]),
          text('site', [{ type: 'link', attrs: { href: 'https://example.org/x', class: 'evil', internal: false } }]),
          text(' mail', [{ type: 'link', attrs: { href: 'mailto:a@b.com' } }]),
        ),
        p(text('second')),
      ),
      ORIGIN,
    );
    expect(out.content).toHaveLength(2);
    expect(out.content[0].content[0].marks).toEqual([{ type: 'bold' }, { type: 'italic' }]);
    expect(out.content[0].content[1].marks).toEqual([
      { type: 'link', attrs: { href: 'https://example.org/x', target: '_blank', rel: 'noopener noreferrer nofollow' } },
    ]);
    expect(out.content[0].content[2].marks[0].attrs.href).toBe('mailto:a@b.com');
  });

  it('accepts the staff route shape: a JSON string', () => {
    const out = sanitizeGuestCommentInput(JSON.stringify(doc(p(text('hi')))), ORIGIN);
    expect(out.content[0].content[0].text).toBe('hi');
  });

  it('removes mentions and every other kind of node and mark', () => {
    const out = sanitizeGuestCommentInput(
      doc(
        p(
          text('hi '),
          { type: 'mention', attrs: { entityType: 'user', entityId: 'u1', label: 'Sam' } },
          { type: 'mention', attrs: { entityType: 'page', entityId: 'p1', label: 'Secret page' } },
          { type: 'image', attrs: { src: 'https://x/y.png' } },
          text('there', [{ type: 'code' }, { type: 'underline' }, { type: 'comment', attrs: { commentId: 'c' } }]),
        ),
        { type: 'codeBlock', content: [text('x')] },
        { type: 'transclusionReference', attrs: { sourcePageId: 'p1' } },
      ),
      ORIGIN,
    );
    const s = JSON.stringify(out);
    for (const gone of ['mention', 'Sam', 'Secret', 'image', 'u1', 'p1', 'code', 'underline', 'comment', 'transclusion']) {
      expect(s).not.toContain(gone);
    }
    expect(out.content[0].content.map((n: any) => n.text)).toEqual(['hi ', 'there']);
  });

  it('drops links that are not http, https or mailto, or that point inside the app', () => {
    const out = sanitizeGuestCommentInput(
      doc(
        p(
          text('a', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]),
          text('b', [{ type: 'link', attrs: { href: 'data:text/html,x' } }]),
          text('c', [{ type: 'link', attrs: { href: `${ORIGIN}/s/x/p/y` } }]),
          text('d', [{ type: 'link', attrs: { href: '/p/relative' } }]),
        ),
      ),
      ORIGIN,
    );
    expect(out.content[0].content.every((n: any) => !n.marks)).toBe(true);
  });

  it('limits the length to 5,000 characters', () => {
    expect(() => sanitizeGuestCommentInput(doc(p(text('x'.repeat(5001)))), ORIGIN)).toThrow(BadRequestException);
    expect(() => sanitizeGuestCommentInput(doc(p(text('x'.repeat(5000)))), ORIGIN)).not.toThrow();
  });

  it('refuses nothing, blanks and rubbish', () => {
    for (const bad of [doc(), doc(p()), doc(p(text('   '))), null, 'not json', 12, '[]']) {
      expect(() => sanitizeGuestCommentInput(bad, ORIGIN)).toThrow(BadRequestException);
    }
  });

  it('lifts text out of other containers into plain paragraphs', () => {
    const out = sanitizeGuestCommentInput(
      doc({ type: 'blockquote', content: [p(text('quoted'))] }, { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('item'))] }] }),
      ORIGIN,
    );
    expect(out.content.map((n: any) => n.type)).toEqual(['paragraph', 'paragraph']);
  });
});
