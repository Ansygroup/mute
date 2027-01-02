import { createHash } from 'node:crypto';
import { estimateTokens } from '@earendil-works/pi-coding-agent';
import type { ImageContent, TextContent } from '@earendil-works/pi-ai';
import type { WorkspaceSession } from '../../ports/computer.ts';
import { untrustedBlock, untrustedParts } from '../../shared/untrusted.ts';
import { writeWorkspaceFile } from './sandbox.ts';

const imageExtensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
};

export function toolOutputReference(
  name: string,
  content: Array<TextContent | ImageContent>,
  pointer: string,
) {
  return untrustedBlock(
    name === 'skills' &&
      content.some(
        (part) =>
          part.type === 'text' && part.text.startsWith(untrustedParts('learned skill').open),
      )
      ? 'learned skill'
      : name,
    pointer,
  );
}

export function createContextOutput(workspace: WorkspaceSession, ownerHeader?: string) {
  const files = new Map<string, string>();
  /**
   * What this turn has already sent, by content hash, and where its full text lives.
   *
   * A read repeated in one turn was the same perception paid for twice: the second read sent the
   * whole body again, because nothing remembered the first. Measured 2026-12-22: a file read twice
   * in one task is a whole file of input tokens bought twice.
   */
  const sent = new Map<string, { file: string; characters: number }>();
  /**
   * How large a result must be before a repeat of it is answered with a reference.
   *
   * A short result is cheap to send again, and the short ones are confirmations: a write's
   * "Saved" twice in one turn must read as two writes, never as "unchanged". Only a body this
   * large is worth not sending twice, and only a body can safely be pointed at instead.
   */
  const repeatFloorCharacters = 400;
  const save = async (
    content: Array<TextContent | ImageContent>,
    previewCharacters: number,
    signal?: AbortSignal,
  ) => {
    signal?.throwIfAborted();
    const text = content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    const key = createHash('sha256').update(JSON.stringify(content)).digest('hex');
    const tail = Math.floor(previewCharacters / 2);
    const preview =
      text.length > previewCharacters ? text.slice(0, previewCharacters - tail) : text;
    const ending = tail && text.length > previewCharacters ? { tail: text.slice(-tail) } : {};
    if (!files.has(key) && workspace.available?.() === false)
      return JSON.stringify({
        characters: text.length,
        preview,
        ...ending,
        message:
          'Mute’s workspace is unavailable right now, so only this preview of the full content is kept.',
      });
    let file = files.get(key);
    if (!file) {
      const directory = `${workspace.path}/.nod/outputs`;
      const { exitCode } = await workspace.exec(
        `mkdir -p -- '${directory.replaceAll("'", "'\\''")}'`,
        { signal },
      );
      if (exitCode)
        throw new Error(`Could not create the context output folder (exit ${exitCode}).`);
      const stem = `.nod/outputs/${key}`;
      file = `${stem}.txt`;
      if (content.some((part) => part.type === 'image')) {
        const saved = [];
        for (const [index, part] of content.entries()) {
          const mime =
            part.type === 'image' ? part.mimeType.toLowerCase().split(';')[0]!.trim() : '';
          const path = `${stem}-${index}.${part.type === 'image' ? (imageExtensions[mime] ?? 'bin') : 'txt'}`;
          await writeWorkspaceFile(
            workspace,
            `${workspace.path}/${path}`,
            part.type === 'image' ? Buffer.from(part.data, 'base64') : Buffer.from(part.text),
            signal,
          );
          saved.push(
            part.type === 'image'
              ? { type: 'image', path, mimeType: part.mimeType }
              : { type: 'text', path },
          );
        }
        file = `${stem}.json`;
        await writeWorkspaceFile(
          workspace,
          `${workspace.path}/${file}`,
          Buffer.from(JSON.stringify({ content: saved })),
          signal,
        );
      } else
        await writeWorkspaceFile(workspace, `${workspace.path}/${file}`, Buffer.from(text), signal);
      files.set(key, file);
    }
    sent.set(key, { file, characters: text.length });
    return JSON.stringify({
      workspaceFile: file,
      characters: text.length,
      preview,
      ...ending,
    });
  };
  return {
    save,
    /**
     * One line for content this turn already sent, or nothing when it is new.
     *
     * The model keeps what it needs: the size, where the full text is, and that nothing changed.
     * Reading it again after a change is still a normal call, because a changed file is new content.
     */
    repeat(content: Array<TextContent | ImageContent>) {
      const key = createHash('sha256').update(JSON.stringify(content)).digest('hex');
      const earlier = sent.get(key);
      if (earlier === undefined || earlier.characters < repeatFloorCharacters) return undefined;
      const text = content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
      return JSON.stringify({
        unchanged: true,
        characters: text.length,
        ...(earlier.file ? { workspaceFile: earlier.file } : {}),
        note: 'This exact result was already sent earlier in this turn and nothing has changed since. Read it whole again only after a change, with workspace_read on that path.',
      });
    },
    /** Record content this turn has just shown whole, so a repeat is answered from here. */
    shown(content: Array<TextContent | ImageContent>) {
      const text = content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
      sent.set(createHash('sha256').update(JSON.stringify(content)).digest('hex'), {
        file: '',
        characters: text.length,
      });
    },
    async bound(
      message: Parameters<typeof estimateTokens>[0],
      limit: number,
      signal?: AbortSignal,
      /**
       * How this message is counted. The default is the library's chars/4, which under-counts
       * Arabic; the caller passes the model's own calibrated count where it has one.
       */
      estimate: (message: Parameters<typeof estimateTokens>[0]) => number = estimateTokens,
    ) {
      if (message.role === 'system' || !('content' in message) || estimate(message) <= limit)
        return message;
      const content =
        typeof message.content === 'string'
          ? [{ type: 'text' as const, text: message.content }]
          : message.content.filter((part) => part.type === 'text' || part.type === 'image');
      if (!content.length) return message;
      const pointer = await save(content, 1000, signal);
      const text =
        message.role === 'toolResult' && !message.isError
          ? toolOutputReference(message.toolName, content, pointer)
          : (message.role === 'user' || message.role === 'custom') &&
              ownerHeader &&
              content.some((part) => part.type === 'text' && part.text.startsWith(ownerHeader))
            ? `${ownerHeader}\n${pointer}`
            : pointer;
      const replacement = [{ type: 'text' as const, text }];
      const next =
        message.role === 'assistant'
          ? {
              ...message,
              content: [...message.content.filter((part) => part.type !== 'text'), ...replacement],
            }
          : { ...message, content: replacement };
      return estimate(next) < estimate(message) ? next : message;
    },
  };
}
