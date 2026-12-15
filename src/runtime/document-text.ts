import { pdfText } from '../shared/pdf-text.ts';
import { docxText } from '../shared/docx-text.ts';

/**
 * A document's text, read before the request is built.
 *
 * The free tier declares no tools and one call a turn, so a file the model can only open through
 * `workspace_read` is a file it cannot read at all: measured 2026-12-15, the reply was "extracting
 * the reference code requires a PDF-reading tool, which isn't available on this tier".
 *
 * The reading is injected so this can be tested without a workspace or a container: the caller
 * passes the function that returns a file's bytes, and everything after that is the same code the
 * turn runs.
 */

/** A document big enough to be worth reading, and small enough to read in one pass. */
export const documentBytes = 12 * 1024 * 1024;

/**
 * How much of a document's text goes into the request.
 *
 * The whole request is fitted to 14,720 characters (`src/shared/request-ceiling.ts`), and a
 * document that filled it would leave no room for the instruction or the reply. Ten thousand
 * characters is roughly three pages of prose: enough for the owner's question to be answered from
 * the file itself, and the rest is named as cut rather than silently dropped.
 */
export const documentCharacters = 10_000;

export type DocumentAttachment = { id?: string; path: string; mimeType: string };

export type DocumentText = { text?: string; error?: string };

export type ReadDocumentBytes = (
  attachment: DocumentAttachment,
  limit: number,
) => Promise<Uint8Array>;

export async function documentTexts(
  attachments: readonly DocumentAttachment[],
  read: ReadDocumentBytes,
): Promise<Map<string, DocumentText>> {
  const out = new Map<string, DocumentText>();
  for (const attachment of attachments) {
    // Neither the stored type nor the extension can be trusted: measured 2026-12-15, an uploaded
    // PDF arrived as `application/octet-stream` and its workspace path carried no extension.
    const lower = attachment.path.toLowerCase();
    const looksDocument =
      attachment.mimeType === 'application/pdf' ||
      attachment.mimeType ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      lower.endsWith('.pdf') ||
      lower.endsWith('.docx');
    if (!looksDocument && attachment.mimeType !== 'application/octet-stream') continue;
    try {
      const bytes = Buffer.from(await read(attachment, documentBytes));
      if (bytes.length > documentBytes) {
        out.set(attachment.path, {
          error: `This file is larger than the ${Math.round(documentBytes / (1024 * 1024))} MB I can read here, so I have not read it.`,
        });
        continue;
      }
      const isPdf =
        attachment.mimeType === 'application/pdf' ||
        lower.endsWith('.pdf') ||
        new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';
      const isZip = bytes.subarray(0, 2).toString('latin1') === 'PK';
      if (!isPdf && !isZip) continue;
      const text = (isPdf ? await pdfText(bytes) : await docxText(bytes)).trim();
      if (!text) {
        out.set(attachment.path, {
          error: 'This file has no text I can read. It may be a scan or an image-only document.',
        });
        continue;
      }
      out.set(
        attachment.path,
        text.length > documentCharacters
          ? {
              text: `${text.slice(0, documentCharacters)}\n\n[The rest of this file is cut here: ${text.length - documentCharacters} more characters were not sent.]`,
            }
          : { text },
      );
    } catch (error) {
      out.set(attachment.path, {
        error: `I could not read this file: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  return out;
}
