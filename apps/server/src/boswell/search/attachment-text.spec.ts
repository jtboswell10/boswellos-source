// BoswellOS connectors (AGPL-3.0).
import JSZip = require('jszip');
import {
  cleanText,
  ExtractError,
  extractXlsx,
  xmlElements,
  decodeXmlEntities,
  extractAttachmentText,
  isIndexableExtension,
  MAX_TEXT_CHARS,
} from './attachment-text';

// ---- tiny made-up files, built here ------------------------------------

async function makeDocx(paragraphs: string[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    'word/document.xml',
    '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('') +
      '</w:body></w:document>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function makeXlsx(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    '<workbook><sheets><sheet name="Quokka &amp; Co" sheetId="1" r:id="rId1"/></sheets></workbook>',
  );
  zip.file(
    'xl/sharedStrings.xml',
    '<sst><si><t>zorblax gadget</t></si><si><r><t>split </t></r><r><t>rich text</t></r></si></sst>',
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<worksheet><sheetData><row r="1">' +
      '<c r="A1" t="s"><v>0</v></c>' +
      '<c r="B1"><v>48213</v></c>' +
      '<c r="C1" t="inlineStr"><is><t>inline wibble</t></is></c>' +
      '<c r="D1" t="str"><v>formula result</v></c>' +
      '</row></sheetData></worksheet>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('extractAttachmentText', () => {
  it('reads plain text and markdown, dropping a BOM', async () => {
    const txt = Buffer.from('﻿hello   zorblax\n\n\nline two', 'utf8');
    expect(await extractAttachmentText(txt, '.txt')).toBe('hello zorblax\nline two');
    expect(await extractAttachmentText(Buffer.from('# Title\n\nbody wibble'), '.MD')).toContain('body wibble');
  });

  it('refuses binary data posing as text', async () => {
    await expect(
      extractAttachmentText(Buffer.from([104, 105, 0, 1, 2]), '.txt'),
    ).rejects.toThrow(/not text/);
  });

  it('reads a .docx with mammoth', async () => {
    const text = await extractAttachmentText(await makeDocx(['first quokka line', 'second &amp; line']), '.docx');
    expect(text).toContain('first quokka line');
    expect(text).toContain('second & line');
  });

  it('reads a .xlsx: sheet names, shared strings (rich text joined), inline strings, numbers', async () => {
    const text = await extractAttachmentText(await makeXlsx(), '.xlsx');
    expect(text).toContain('Quokka & Co');
    expect(text).toContain('zorblax gadget');
    expect(text).toContain('split rich text');
    expect(text).toContain('inline wibble');
    expect(text).toContain('48213');
    expect(text).toContain('formula result');
  });

  it('throws on a corrupt file and on an unsupported type', async () => {
    await expect(extractAttachmentText(Buffer.from('not a zip'), '.docx')).rejects.toThrow();
    await expect(extractAttachmentText(Buffer.from('not a zip'), '.xlsx')).rejects.toThrow();
    await expect(extractAttachmentText(Buffer.from('x'), '.csv')).rejects.toThrow(/unsupported/);
  });

  it('caps stored text at 1,000,000 characters', async () => {
    const big = Buffer.from('word '.repeat(300_000), 'utf8');
    const text = await extractAttachmentText(big, '.txt');
    expect(text.length).toBe(MAX_TEXT_CHARS);
  });
});

describe('helpers', () => {
  it('xlsx text of an archive without sheets is empty, not an error', async () => {
    const zip = new JSZip();
    zip.file('readme.txt', 'x');
    expect(await extractXlsx(await zip.generateAsync({ type: 'nodebuffer' }))).toBe('');
  });
  it('decodes entities and numeric references', () => {
    expect(decodeXmlEntities('a &amp; b &lt;c&gt; &#65;&#x42; &bogus;')).toBe('a & b <c> AB &bogus;');
  });
  it('cleanText strips NUL and collapses blanks', () => {
    expect(cleanText('a\u0000b   c\t\td \n\n e')).toBe('a b c d\ne');
  });
  it('knows which extensions are indexed (not csv, not images)', () => {
    for (const e of ['.pdf', '.DOCX', '.xlsx', '.txt', '.md']) expect(isIndexableExtension(e)).toBe(true);
    for (const e of ['.csv', '.png', '.mp4', '', null, undefined]) expect(isIndexableExtension(e as any)).toBe(false);
  });
});

describe('hostile input', () => {
  const timed = async (fn: () => Promise<unknown> | unknown) => {
    const t = Date.now();
    await Promise.resolve(fn()).catch(() => undefined);
    return Date.now() - t;
  };

  it('cleanText is linear on a long run of carriage returns and blanks', async () => {
    expect(await timed(() => cleanText('\r'.repeat(2_000_000) + 'x'))).toBeLessThan(1500);
    expect(await timed(() => cleanText(' \n'.repeat(1_000_000)))).toBeLessThan(1500);
    expect(cleanText('a\r\n\r\nb\rc')).toBe('a\nb\nc');
  });

  it('the xml scanner does not backtrack when tags open and never close', async () => {
    const bad = '<c r="A1" '.repeat(100_000);
    expect(await timed(() => [...xmlElements(bad, 'c')])).toBeLessThan(1500);
    const noClose = '<t>'.repeat(200_000);
    expect(await timed(() => [...xmlElements(noClose, 't')])).toBeLessThan(1500);
    expect(await timed(() => [...xmlElements('<si>' + '<t>'.repeat(200_000) + '</si>', 'si')])).toBeLessThan(1500);
  });

  it('xmlElements keeps self-closing, skips look-alike tag names', () => {
    const els = [...xmlElements('<sheets><sheet name="a"/><sheet name="b"></sheet></sheets>', 'sheet')];
    expect(els.map((e) => e.start)).toEqual(['<sheet name="a"/>', '<sheet name="b">']);
  });

  it('an xlsx whose shared strings inflate past the limit is refused, whatever it declares', async () => {
    const zip = new JSZip();
    zip.file('xl/sharedStrings.xml', Buffer.alloc(55 * 1024 * 1024, 32), { compression: 'DEFLATE' });
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    expect(buf.length).toBeLessThan(2 * 1024 * 1024);
    await expect(extractXlsx(buf)).rejects.toMatchObject({ code: 'too_large' });
  }, 60000);

  it('a docx that inflates past the total limit never reaches mammoth', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document/>');
    zip.file('word/media/big.bin', Buffer.alloc(55 * 1024 * 1024), { compression: 'DEFLATE' });
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    await expect(extractAttachmentText(buf, '.docx')).rejects.toMatchObject({ code: 'too_large' });
  }, 60000);

  it('input size caps are enforced before parsing', async () => {
    await expect(extractAttachmentText(Buffer.alloc(5 * 1024 * 1024 + 1, 97), '.txt')).rejects.toMatchObject({ code: 'too_large' });
    await expect(extractAttachmentText(Buffer.alloc(30 * 1024 * 1024 + 1), '.xlsx')).rejects.toBeInstanceOf(ExtractError);
    await expect(extractAttachmentText(Buffer.alloc(30 * 1024 * 1024 + 1), '.docx')).rejects.toMatchObject({ code: 'too_large' });
    await expect(extractAttachmentText(Buffer.alloc(50 * 1024 * 1024 + 1), '.pdf')).rejects.toMatchObject({ code: 'too_large' }); // size cap is checked before the parser loads
  });
});
