// Reads the text out of a PDF in this process.
// An attachment the owner sends can then be read without a computer or a shell tool.
// The runtime already ships pdfjs for the web viewer; this loads it on demand.
// A server that never sees a PDF pays nothing for it.
const maxPages = 60;

export async function pdfText(bytes: Uint8Array): Promise<string> {
  const head = new TextDecoder().decode(bytes.subarray(0, 5));
  if (head !== '%PDF-') throw new Error('This file is not a PDF.');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // A Buffer is a Uint8Array, and pdfjs refuses anything that is not exactly one.
  const data = new Uint8Array(bytes);
  const loading = getDocument({ data });
  const document = await loading.promise;
  const pages: string[] = [];
  const count = Math.min(document.numPages, maxPages);
  for (let number = 1; number <= count; number += 1) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    const line = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (line) pages.push(line);
  }
  await loading.destroy();
  return pages.join('\n\n');
}
