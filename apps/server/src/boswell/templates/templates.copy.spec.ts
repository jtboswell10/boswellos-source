// BoswellOS page templates (AGPL-3.0).
import { isEmptyDoc, prepareCopy, referencedAttachmentIds } from './templates.copy';

const OWN = '0195f9d2-7d3e-7b1a-9c3f-1a2b3c4d5e01';
const OTHER = '0195f9d2-7d3e-7b1a-9c3f-1a2b3c4d5e02';
const NEW = '0195f9d2-7d3e-7b1a-9c3f-1a2b3c4d5e99';

const image = (id: string) => ({
  type: 'image',
  attrs: { attachmentId: id, src: `/api/files/${id}/a.png`, alt: 'a' },
});
const doc = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Noted', marks: [{ type: 'comment', attrs: { commentId: 'c1', resolved: false } }] },
        { type: 'text', text: ' bold', marks: [{ type: 'bold' }] },
      ],
    },
    image(OWN),
    image(OTHER),
  ],
};

describe('prepareCopy', () => {
  it('strips comment marks but keeps other marks', () => {
    const { content } = prepareCopy(doc, new Set(), () => NEW);
    const text = JSON.stringify(content);
    expect(text).not.toContain('"comment"');
    expect(text).toContain('"bold"');
    expect(text).toContain('Noted');
  });

  it('gives owned files a new id and leaves no trace of the old one', () => {
    const { content, idMap } = prepareCopy(doc, new Set([OWN]), () => NEW);
    expect([...idMap]).toEqual([[OWN, NEW]]);
    const text = JSON.stringify(content);
    expect(text).toContain(NEW);
    expect(text).not.toContain(OWN);
  });

  it('copies only files the source owns', () => {
    const { content, idMap } = prepareCopy(doc, new Set([OWN]), () => NEW);
    expect(idMap.has(OTHER)).toBe(false);
    expect(JSON.stringify(content)).toContain(OTHER);
  });

  it('does not change the document it was given', () => {
    const before = JSON.stringify(doc);
    prepareCopy(doc, new Set([OWN]), () => NEW);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it('reads a page with no content as an empty document', () => {
    expect(prepareCopy(null, new Set()).content.type).toBe('doc');
    expect(referencedAttachmentIds(doc).sort()).toEqual([OWN, OTHER].sort());
  });
});

describe('isEmptyDoc', () => {
  it.each([
    [null],
    [undefined],
    [{ type: 'doc' }],
    [{ type: 'doc', content: [{ type: 'paragraph' }] }],
    [{ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '  ' }] }, { type: 'paragraph' }] }],
  ])('treats %j as empty', (d) => expect(isEmptyDoc(d)).toBe(true));

  it.each([
    [{ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }] }],
    [{ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 } }] }],
    [{ type: 'doc', content: [image(OWN)] }],
    [{ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'mention' }] }] }],
  ])('treats %j as content', (d) => expect(isEmptyDoc(d)).toBe(false));
});
