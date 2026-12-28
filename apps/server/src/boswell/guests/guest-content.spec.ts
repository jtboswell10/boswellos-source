// BoswellOS page sharing (AGPL-3.0).
import { guestCover, sanitizeGuestDoc } from './guest-content';

const GRANT = '0192a0b4-0000-7000-8000-000000000001';
const OWN_FILE = '11111111-1111-4111-8111-111111111111';
const OTHER_FILE = '22222222-2222-4222-8222-222222222222';
const OTHER_PAGE = '33333333-3333-4333-8333-333333333333';
const ORIGIN = 'https://os.example.com';

const opts = (role: 'view' | 'comment' | 'edit' = 'view') => ({
  role,
  grantId: GRANT,
  pageFiles: new Map([[OWN_FILE, 'My Photo.png']]),
  appOrigin: ORIGIN,
});
const doc = (...content: any[]) => ({ type: 'doc', content });
const p = (...content: any[]) => ({ type: 'paragraph', content });
const text = (t: string, marks?: any[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const walk = (n: any, f: (n: any) => void) => {
  f(n);
  (n?.content ?? []).forEach((c: any) => walk(c, f));
};
const types = (d: any) => {
  const t: string[] = [];
  walk(d, (n) => t.push(n.type));
  return t;
};

describe('guest page content', () => {
  it('keeps ordinary writing', () => {
    const out = sanitizeGuestDoc(
      doc(
        { type: 'heading', attrs: { level: 2, id: 'h1' }, content: [text('Title')] },
        p(text('plain '), text('bold', [{ type: 'bold' }])),
        { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('item'))] }] },
        { type: 'codeBlock', attrs: { language: 'js' }, content: [text('x = 1')] },
        { type: 'callout', attrs: { type: 'info', icon: 'bulb' }, content: [p(text('careful'))] },
      ),
      opts(),
    );
    expect(types(out)).toEqual([
      'doc', 'heading', 'text', 'paragraph', 'text', 'text', 'bulletList', 'listItem', 'paragraph', 'text',
      'codeBlock', 'text', 'callout', 'paragraph', 'text',
    ]);
    expect(out.content[0].attrs).toEqual({ id: 'h1', level: 2 });
  });

  it('returns an empty paragraph for a missing or broken document', () => {
    for (const bad of [null, undefined, 'x', 7, { type: 'paragraph' }]) {
      expect(sanitizeGuestDoc(bad, opts())).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
    }
  });

  describe('nodes that point at other pages', () => {
    it('drops synced-block references, subpage lists, database embeds and the like', () => {
      const out = sanitizeGuestDoc(
        doc(
          p(text('before')),
          { type: 'transclusionReference', attrs: { sourcePageId: OTHER_PAGE, transclusionId: 'abc' } },
          { type: 'subpages' },
          { type: 'base', attrs: { baseId: OTHER_PAGE, title: 'Secret database' } },
          { type: 'recentlyUpdated' },
          { type: 'itemsByLabel', attrs: { label: 'private' } },
          { type: 'integrationCard', attrs: { url: 'https://x' } },
          { type: 'microsoftFile', attrs: { url: 'https://x' } },
          { type: 'templatePlaceholder' },
          { type: 'somethingNew', content: [p(text('mystery'))] },
          p(text('after')),
        ),
        opts(),
      );
      expect(types(out)).toEqual(['doc', 'paragraph', 'text', 'paragraph', 'text']);
      expect(JSON.stringify(out)).not.toContain(OTHER_PAGE);
      expect(JSON.stringify(out)).not.toContain('Secret');
    });

    it('keeps the words of a synced block that lives on this page, not the wrapper', () => {
      const out = sanitizeGuestDoc(
        doc({ type: 'transclusionSource', attrs: { id: 'src1' }, content: [p(text('shared words'))] }),
        opts(),
      );
      expect(types(out)).toEqual(['doc', 'paragraph', 'text']);
      expect(JSON.stringify(out)).not.toContain('src1');
    });

    it('turns page mentions and user mentions into plain text from their own label', () => {
      const out = sanitizeGuestDoc(
        doc(
          p(
            { type: 'mention', attrs: { id: 'm1', label: 'Quarterly plan', entityType: 'page', entityId: OTHER_PAGE, slugId: 'abc123', creatorId: 'u1' } },
            text(' and '),
            { type: 'mention', attrs: { id: 'm2', label: 'Sam Smith', entityType: 'user', entityId: 'u2', creatorId: 'u1' } },
          ),
        ),
        opts(),
      );
      expect(out.content[0].content).toEqual([
        { type: 'text', text: 'Quarterly plan' },
        { type: 'text', text: ' and ' },
        { type: 'text', text: '@Sam Smith' },
      ]);
      const s = JSON.stringify(out);
      for (const leak of [OTHER_PAGE, 'abc123', 'u1', 'u2', 'entityId']) expect(s).not.toContain(leak);
    });

    it('drops a mention that has no label', () => {
      const out = sanitizeGuestDoc(doc(p({ type: 'mention', attrs: { entityType: 'page', entityId: OTHER_PAGE } })), opts());
      expect(JSON.stringify(out)).not.toContain(OTHER_PAGE);
    });

    it('turns internal links into plain text and keeps outside links', () => {
      const out = sanitizeGuestDoc(
        doc(
          p(
            text('internal', [{ type: 'link', attrs: { href: '/s/space/p/title-abc123', internal: true } }]),
            text(' same origin', [{ type: 'link', attrs: { href: `${ORIGIN}/s/space/p/other-xyz` } }]),
            text(' relative', [{ type: 'link', attrs: { href: '/p/other-xyz' } }]),
            text(' js', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]),
            text(' outside', [{ type: 'link', attrs: { href: 'https://example.org/a?b=1' } }]),
            text(' mail', [{ type: 'link', attrs: { href: 'mailto:a@b.com' } }]),
          ),
        ),
        opts(),
      );
      const nodes = out.content[0].content;
      expect(nodes.map((n: any) => !!n.marks)).toEqual([false, false, false, false, true, true]);
      expect(nodes[4].marks[0].attrs).toEqual({
        href: 'https://example.org/a?b=1',
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
      });
      expect(JSON.stringify(out)).not.toContain('abc123');
      expect(JSON.stringify(out)).not.toContain('other-xyz"');
    });

    it('does not let an image link point inside the app', () => {
      const out = sanitizeGuestDoc(
        doc({ type: 'image', attrs: { src: '/api/files/x/y.png', href: '/s/space/p/secret-abc', attachmentId: OWN_FILE } }),
        opts(),
      );
      expect(JSON.stringify(out)).not.toContain('secret-abc');
    });

    it('keeps outside embeds and drops embeds of the app itself', () => {
      const out = sanitizeGuestDoc(
        doc(
          { type: 'embed', attrs: { src: 'https://www.youtube.com/embed/xyz', provider: 'youtube' } },
          { type: 'embed', attrs: { src: `${ORIGIN}/share/abc/p/page`, provider: 'iframe' } },
          { type: 'embed', attrs: { src: '/share/abc/p/page', provider: 'iframe' } },
        ),
        opts(),
      );
      expect(types(out)).toEqual(['doc', 'embed']);
    });

    it('turns link cards into a plain link and drops the preview data', () => {
      const out = sanitizeGuestDoc(
        doc({ type: 'linkCard', attrs: { url: 'https://example.org/x', title: 'T', description: 'D', image: 'https://i/x.png' } }),
        opts(),
      );
      expect(out.content[0].type).toBe('paragraph');
      expect(JSON.stringify(out)).not.toContain('"title"');
    });
  });

  describe('files', () => {
    it('rewrites a file of this page to the guest route', () => {
      const out = sanitizeGuestDoc(
        doc({ type: 'image', attrs: { src: `/api/files/${OWN_FILE}/old.png`, attachmentId: OWN_FILE, width: 100, align: 'left' } }),
        opts(),
      );
      expect(out.content[0].attrs).toEqual({
        width: 100,
        align: 'left',
        attachmentId: OWN_FILE,
        src: `/api/guest/${GRANT}/files/${OWN_FILE}/My%20Photo.png`,
      });
    });

    it('drops a file that belongs to another page', () => {
      const out = sanitizeGuestDoc(
        doc(
          { type: 'image', attrs: { src: `/api/files/${OTHER_FILE}/a.png`, attachmentId: OTHER_FILE } },
          { type: 'attachment', attrs: { url: `/api/files/${OTHER_FILE}/a.pdf`, attachmentId: OTHER_FILE, name: 'a.pdf' } },
          { type: 'excalidraw', attrs: { src: `/api/files/${OTHER_FILE}/d.svg`, attachmentId: OTHER_FILE } },
          { type: 'drawio', attrs: { src: `/api/files/${OTHER_FILE}/d.svg`, attachmentId: OTHER_FILE } },
        ),
        opts(),
      );
      expect(types(out)).toEqual(['doc', 'paragraph']);
    });

    it('drops an internal file link that names no attachment id', () => {
      const out = sanitizeGuestDoc(
        doc(
          { type: 'image', attrs: { src: `/api/files/${OTHER_FILE}/a.png` } },
          { type: 'pdf', attrs: { src: `${ORIGIN}/api/files/${OTHER_FILE}/a.pdf` } },
          { type: 'attachment', attrs: { url: 'https://example.org/a.pdf', name: 'a.pdf' } },
        ),
        opts(),
      );
      expect(types(out)).toEqual(['doc', 'paragraph']);
    });

    it('keeps an image from outside the app', () => {
      const out = sanitizeGuestDoc(doc({ type: 'image', attrs: { src: 'https://cdn.example.org/a.png', alt: 'a' } }), opts());
      expect(out.content[0].attrs).toEqual({ alt: 'a', src: 'https://cdn.example.org/a.png' });
    });

    it('rewrites diagram files of this page too', () => {
      const out = sanitizeGuestDoc(doc({ type: 'drawio', attrs: { src: 'x', attachmentId: OWN_FILE, title: 'flow' } }), opts());
      expect(out.content[0].attrs.src).toBe(`/api/guest/${GRANT}/files/${OWN_FILE}/My%20Photo.png`);
    });
  });

  describe('comment marks', () => {
    const commented = doc(p(text('hi', [{ type: 'comment', attrs: { commentId: OWN_FILE, resolved: true, extra: 'x' } }])));
    it('are removed for a viewer', () => {
      expect(sanitizeGuestDoc(commented, opts('view')).content[0].content[0].marks).toBeUndefined();
    });
    it('stay for comment and edit roles, with only their two attributes', () => {
      for (const role of ['comment', 'edit'] as const) {
        expect(sanitizeGuestDoc(commented, opts(role)).content[0].content[0].marks).toEqual([
          { type: 'comment', attrs: { commentId: OWN_FILE, resolved: true } },
        ]);
      }
    });
  });

  it('drops attributes it was not told to keep', () => {
    const out = sanitizeGuestDoc(
      doc({ type: 'paragraph', attrs: { textAlign: 'left', sourcePageId: OTHER_PAGE, __proto__: { x: 1 }, nested: { a: 1 } } }),
      opts(),
    );
    expect(out.content[0].attrs).toEqual({ textAlign: 'left' });
  });

  it('stops at a sane depth', () => {
    let node: any = p(text('deep'));
    for (let i = 0; i < 200; i++) node = { type: 'blockquote', content: [node] };
    const out = sanitizeGuestDoc(doc(node), opts());
    expect(JSON.stringify(out)).not.toContain('deep');
  });
});

describe('guest cover', () => {
  const files = new Map([[OWN_FILE, 'c.png']]);
  it('allows presets and Unsplash photos', () => {
    expect(guestCover('preset:sunrise', GRANT, files)).toBe('preset:sunrise');
    expect(guestCover('unsplash:abc_DEF-1', GRANT, files)).toBe('unsplash:abc_DEF-1');
  });
  it('rewrites a cover file of this page', () => {
    expect(guestCover(`/api/files/${OWN_FILE}/c.png`, GRANT, files)).toBe(`/api/guest/${GRANT}/files/${OWN_FILE}/c.png`);
  });
  it('drops a cover from another page, and anything odd', () => {
    expect(guestCover(`/api/files/${OTHER_FILE}/c.png`, GRANT, files)).toBeNull();
    expect(guestCover('https://evil.example/x.png', GRANT, files)).toBeNull();
    expect(guestCover(null, GRANT, files)).toBeNull();
  });
});
