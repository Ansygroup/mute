import type { FastifyInstance, FastifyReply } from 'fastify';
import { createPrepareSilence } from './prepare-silence.ts';
import { z } from 'zod';
import type { SpeechService } from './speech.ts';
import { SpeechProviderError, type LocalSpeechControls } from '../ports/speech.ts';
import type { createPreferencesStore } from './preferences.ts';
import { writeSpeechStream } from './audio-stream.ts';

const previews: Record<string, string> = {
  en: 'Hello, I’m nod. Here’s how I sound. What would you like to work on?',
  pt: 'Olá, sou o nod. Esta é a minha voz. Em que posso ajudar?',
  es: 'Hola, soy nod. Así suena mi voz. ¿En qué puedo ayudarte?',
  fr: 'Bonjour, je suis nod. Voici ma voix. Comment puis-je vous aider ?',
  de: 'Hallo, ich bin nod. So klingt meine Stimme. Wobei kann ich helfen?',
  it: 'Ciao, sono nod. Questa è la mia voce. Come posso aiutarti?',
  ja: 'こんにちは、nodです。これが私の声です。何をお手伝いしましょうか。',
  zh: '你好，我是nod。这是我的声音。有什么我可以帮你的吗？',
  hi: 'नमस्ते, मैं nod हूँ। मेरी आवाज़ ऐसी है। मैं आपकी क्या मदद कर सकता हूँ?',
  ar: 'مرحباً، أنا نود. هذا هو صوتي. كيف يمكنني مساعدتك؟',
  ko: '안녕하세요, 저는 nod입니다. 제 목소리는 이렇습니다. 무엇을 도와드릴까요?',
  ru: 'Здравствуйте, я nod. Так звучит мой голос. Чем я могу помочь?',
};

export function registerSpeechSettings(
  app: FastifyInstance,
  options: {
    speech: SpeechService;
    preferences: ReturnType<typeof createPreferencesStore>;
    local?: LocalSpeechControls;
    inputFormat?: (voice: string | null) => 'wav' | undefined;
    /** The words of a reply that was spoken, looked up by the audio it produced. */
    replyText?: (artifactId: string) => Promise<string | null>;
  },
) {
  const { speech, preferences } = options;
  let preview: AbortController | undefined;
  const preparations = new Set<AbortController>();
  async function current(reply: FastifyReply, force = false) {
    reply.header('Cache-Control', 'no-store');
    const controller = new AbortController();
    const stop = () => controller.abort();
    reply.raw.once('close', stop);
    let voicesError: string | undefined;
    try {
      await speech.refreshVoices(controller.signal, force);
    } catch (error) {
      controller.signal.throwIfAborted();
      voicesError =
        error instanceof SpeechProviderError
          ? error.message
          : 'ElevenLabs voices could not be loaded. Try again.';
    } finally {
      reply.raw.off('close', stop);
    }
    const saved = await preferences.get();
    silence.observed(options.local?.transcriptionStatus().state ?? 'none', Date.now());
    const transcriptionFormat = options.inputFormat?.(saved.speechVoice);
    return {
      transcription: saved.speechVoice?.startsWith('local:')
        ? options.local?.transcriptionStatus().state === 'ready'
        : speech.transcriptionConfigured,
      synthesis: speech.configured,
      voices: speech.voices,
      speechVoice: saved.speechVoice,
      defaultVoice: speech.defaultVoice,
      speechReply: saved.speechReply,
      voiceInputEnabled: saved.voiceInputEnabled,
      ...(voicesError ? { voicesError } : {}),
      ...(options.local
        ? {
            local: options.local.status(),
            localInput: options.local.transcriptionStatus(),
            // The second voice's own download, so the settings page can say what each one
            // Costs before a person picks it rather than after a reply goes quiet.
            ...(options.local.englishStatus ? { localEnglish: options.local.englishStatus() } : {}),
          }
        : {}),
      ...(transcriptionFormat ? { transcriptionFormat } : {}),
    };
  }
  app.get('/api/speech', async (_request, reply) => current(reply));
  app.post('/api/speech/voices/refresh', async (request, reply) => {
    z.object({})
      .strict()
      .parse(request.body ?? {});
    return current(reply, true);
  });
  /*
   * One line per prepare request, with the answer.
   *
   * The first-run walks spent a night asking "was the model ever asked for" of `engine.log`, and
   * `engine.log` records model calls, not requests: a run with a download and a run without one
   * produce the same file, so the absence of a line proved nothing and two diagnoses were built on
   * it. A product whose own log cannot say whether a download was asked for cannot be diagnosed by
   * anyone, including us. This is that line: the status code the engine gave, whether it was the
   * input recogniser or the spoken-reply voices, and how long it took.
   */
  const prepareStartedAt = new WeakMap<object, number>();
  /*
   * The one line that fires when nothing happens: a prepare was answered, and later reads find the
   * recogniser still in `not_downloaded`. Everything else here records events, and a log that can only
   * record events cannot answer a question about their absence.
   */
  const silence = createPrepareSilence();
  app.post(
    '/api/speech/prepare',
    {
      onRequest: (request, _reply, done) => {
        prepareStartedAt.set(request, Date.now());
        done();
      },
      /*
       * A request whose socket closed before an answer is a request that was made, and it is the
       * one most worth knowing about: this handler aborts the download when the reply closes, so a
       * prepare that started and then lost its client is a download that was asked for and stopped.
       * Without this hook it would leave the log silent, which is the same "absence proves nothing"
       * trap this line exists to close.
       */
      onRequestAbort: (request) => {
        const started = prepareStartedAt.get(request);
        prepareStartedAt.delete(request);
        /*
         * No `input`/`reply` here: the body may not have been read when the socket closed, so
         * asking which one it was would answer "reply" for every aborted input prepare - a
         * plausible value from a line that cannot support it.
         */
        console.info(
          `[voice] prepare status=aborted ` +
            `ms=${started === undefined ? 'unknown' : Date.now() - started}`,
        );
      },
      onResponse: (request, reply, done) => {
        const started = prepareStartedAt.get(request);
        prepareStartedAt.delete(request);
        const asked = (request.body as { inputOnly?: unknown } | undefined)?.inputOnly;
        /*
         * The recogniser's state after the answer, because the status code alone cannot say whether
         * the model landed: run 567's first prepare answered 200 after 17,722 ms and nothing recorded
         * whether that meant "downloaded" or "already there", so "did it download" was unanswerable
         * from the log. `localInput` is what the response body already carries; this is the same
         * value on the line a person reads without the walk's JSON.
         */
        const localInput = (() => {
          try {
            return options.local?.transcriptionStatus().state;
          } catch {
            return undefined;
          }
        })();
        console.info(
          `[voice] prepare ${asked === true ? 'input' : 'reply'} status=${reply.statusCode} ` +
            `ms=${started === undefined ? 'unknown' : Date.now() - started}` +
            `${localInput ? ` localInput=${localInput}` : ''}`,
        );
        // An acknowledged prepare starts the clock the silence line measures against.
        if (reply.statusCode === 200) silence.asked(Date.now(), asked === true ? 'input' : 'reply');
        done();
      },
    },
    async (request, reply) => {
      /*
       * A body this route cannot read is the caller's mistake, and it used to be answered with a
       * 500: the strict parse throws a `ZodError`, and Fastify only maps its own schema failures to
       * a 400. A client mistake reported as a server fault is read as an outage by whoever is on
       * the other end of it, so it is answered as what it is.
       */
      let body: { locale?: string; inputOnly?: boolean };
      try {
        body = z
          .object({ locale: z.string().max(35).optional(), inputOnly: z.boolean().optional() })
          .strict()
          .parse(request.body ?? {});
      } catch {
        return reply.code(400).send({ error: 'The speech prepare request was not understood.' });
      }
      const { inputOnly } = body;
      const saved = await preferences.get();
      // Preparing the recogniser is part of listening. While voice input is off,
      // nothing downloads for it, whoever asks; the explicit free-voices download
      // for spoken replies is a different request and stays available.
      if (inputOnly && !saved.voiceInputEnabled)
        return reply.code(403).send({
          error: 'Voice input is off. Turn it on in Settings, Voice and audio, then try again.',
        });
      /*
       * Skipped only when something else will do the listening.
       *
       * This asked `transcriptionConfigured`, which counts the on-device recogniser itself, so on a
       * keyless Windows install it was true while the model was absent: the route answered 200 in
       * 2 ms, `prepareTranscription` was never entered, `localInput.state` stayed `not_downloaded`
       * on every poll, and the bar kept its resting hint. Run 53297843757 on 2027-01-02 is that
       * sequence in eight lines of engine.log, with no `[voice] prepare branch=` line because the
       * provider was never reached.
       */
      if (
        inputOnly &&
        !saved.speechVoice?.startsWith('local:') &&
        speech.remoteTranscriptionConfigured
      )
        return {
          transcription: true,
          transcriptionFormat: options.inputFormat?.(saved.speechVoice),
        };
      if (!options.local) return reply.code(404).send({ error: 'On-device audio is unavailable.' });
      const controller = new AbortController();
      preparations.add(controller);
      const stop = () => controller.abort();
      reply.raw.once('close', stop);
      try {
        if (inputOnly) await options.local.prepareTranscription(controller.signal);
        else await options.local.prepare(controller.signal);
        controller.signal.throwIfAborted();
        return {
          local: options.local.status(),
          localInput: options.local.transcriptionStatus(),
          transcription: true,
          transcriptionFormat: options.inputFormat?.(saved.speechVoice),
        };
      } finally {
        preparations.delete(controller);
        reply.raw.off('close', stop);
      }
    },
  );
  app.post('/api/speech/preview', async (request, reply) => {
    const { voice, locale } = z
      .object({
        voice: z.string().max(128).nullable(),
        locale: z.string().max(35).optional(),
      })
      .strict()
      .parse(request.body);
    const chosen = speech.voices.find((item) => item.id === (voice ?? speech.defaultVoice));
    if (!chosen) return reply.code(400).send({ error: 'Choose an available voice.' });
    if (preview) return reply.code(409).send({ error: 'A voice preview is already playing.' });
    const controller = new AbortController();
    preview = controller;
    const stop = () => controller.abort();
    reply.raw.once('close', stop);
    try {
      const language = (chosen.language ?? locale ?? 'en').toLowerCase().split('-')[0];
      // Written sentence by sentence, so the preview starts playing while the
      // Rest of the sentence is still being made.
      const out = reply.raw;
      try {
        await writeSpeechStream(
          speech.synthesizeStream(previews[language] ?? previews.en, controller.signal, {
            voice: chosen.id,
          }),
          (bytes) =>
            new Promise<void>((resolve) => {
              if (out.write(bytes)) resolve();
              else out.once('drain', resolve);
            }),
          (mimeType) => {
            reply.hijack();
            out.writeHead(200, {
              'Cache-Control': 'no-store',
              'Content-Type': mimeType,
              'X-Accel-Buffering': 'no',
            });
          },
        );
        if (!out.headersSent) {
          reply.header('Cache-Control', 'no-store');
          return reply.code(204).send();
        }
        out.end();
      } catch (error) {
        controller.signal.throwIfAborted();
        out.destroy(error as Error);
      }
      return reply;
    } finally {
      reply.raw.off('close', stop);
      if (preview === controller) preview = undefined;
    }
  });

  // A spoken reply, made while it is played. The stored audio stays the
  // Fallback for a player that cannot read a clip of unknown length.
  app.get<{ Params: { artifactId: string } }>(
    '/api/speech/reply/:artifactId',
    async (request, reply) => {
      const lookup = options.replyText;
      if (!lookup) return reply.code(404).send({ error: 'There is no voice for this reply.' });
      const text = (await lookup(request.params.artifactId))?.trim();
      if (!text) return reply.code(404).send({ error: 'There is no voice for this reply.' });
      if (preview) return reply.code(409).send({ error: 'A voice is already playing.' });
      const controller = new AbortController();
      preview = controller;
      reply.raw.once('close', () => controller.abort());
      const out = reply.raw;
      try {
        await writeSpeechStream(
          speech.synthesizeStream(text, controller.signal),
          (bytes) =>
            new Promise<void>((resolve) => {
              if (out.write(bytes)) resolve();
              else out.once('drain', resolve);
            }),
          (mimeType) => {
            reply.hijack();
            out.writeHead(200, {
              'Cache-Control': 'private, no-store',
              'Content-Type': mimeType,
              'X-Accel-Buffering': 'no',
            });
          },
        );
        if (!out.headersSent) {
          reply.header('Cache-Control', 'no-store');
          return reply.code(204).send();
        }
        out.end();
      } catch (error) {
        if (!controller.signal.aborted) out.destroy(error as Error);
      } finally {
        if (preview === controller) preview = undefined;
      }
      return reply;
    },
  );
  app.addHook('preClose', async () => {
    preview?.abort();
    for (const controller of preparations) controller.abort();
  });
}
