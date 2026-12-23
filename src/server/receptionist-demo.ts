import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ModelReview } from '../ports/decisions.ts';
import { SpeechProviderError, type GeneratedAudio } from '../ports/speech.ts';
import { SpeechSetupError, TranscriptionLengthError } from './speech.ts';
import {
  businessFactsSchema,
  receptionistGreeting,
  receptionistReply,
  type BusinessFacts,
  type ReceptionistReply,
} from './receptionist.ts';

// What a visitor reads when audio is unavailable. No provider, command or settings page.
const unavailableInput = 'Voice input is not available right now. Type your question instead.';
const unavailableOutput = 'Voice answers are not available right now.';

export const sampleBusinessFacts: BusinessFacts = businessFactsSchema.parse({
  name: 'Sample Harbor Dental',
  hours: ['Monday to Friday 8:00 to 17:00', 'Saturday 9:00 to 13:00', 'Sunday closed'],
  services: [
    { name: 'Checkup and cleaning', price: '$95' },
    { name: 'Fillings' },
    { name: 'Teeth whitening', price: '$250' },
    { name: 'Children’s visits' },
  ],
  address: '200 Oak Avenue, Anytown, USA',
  answers: [
    { question: 'Do you take walk-ins?', answer: 'Appointments only. Call to book a time.' },
    { question: 'What is your phone number?', answer: '(555) 555-0100' },
    { question: 'Is there parking?', answer: 'Yes, there is free parking behind the building.' },
  ],
  handoff: { contact: 'the front desk at (555) 555-0100' },
});

interface DemoSpeech {
  configured: boolean;
  transcriptionConfigured: boolean;
  transcribe(
    audio: { bytes: Uint8Array; mimeType: string; name: string },
    signal?: AbortSignal,
  ): Promise<string>;
  synthesize(text: string, signal?: AbortSignal): Promise<GeneratedAudio>;
}

export interface ReceptionistDemoView {
  enabled: boolean;
  sample: true;
  business?: { name: string; address?: string };
  greeting?: string;
  listen: boolean;
  speak: boolean;
}

export function registerReceptionistDemo(
  app: FastifyInstance,
  options: {
    enabled: boolean;
    review: ModelReview;
    speech?: DemoSpeech;
    facts?: BusinessFacts;
  },
) {
  const facts = options.facts ?? sampleBusinessFacts;
  const { speech, review } = options;
  if (!options.enabled)
    console.warn('receptionist demo is off; set MUTE_RECEPTIONIST_DEMO=on to enable it');
  const view = (): ReceptionistDemoView =>
    options.enabled
      ? {
          enabled: true,
          sample: true,
          business: { name: facts.name, address: facts.address },
          greeting: receptionistGreeting(facts),
          listen: Boolean(speech?.transcriptionConfigured),
          speak: Boolean(speech?.configured),
        }
      : { enabled: false, sample: true, listen: false, speak: false };
  const spoken = new Set<string>([receptionistGreeting(facts)]);
  const replyView = (reply: ReceptionistReply) => {
    spoken.add(reply.text);
    while (spoken.size > 50) spoken.delete(spoken.values().next().value!);
    return { text: reply.text, handoff: Boolean(reply.handoff) };
  };
  // A visitor sees plain words. The switch that turns the demo on stays in the server log.
  const off = { error: 'The receptionist demo is off.' };

  app.get('/api/receptionist-demo', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return view();
  });

  app.post('/api/receptionist-demo/ask', async (request, reply) => {
    if (!options.enabled) return reply.code(404).send(off);
    const { text } = z
      .object({ text: z.string().trim().min(1).max(1000) })
      .strict()
      .parse(request.body);
    const controller = new AbortController();
    const stop = () => controller.abort();
    reply.raw.once('close', stop);
    try {
      return {
        question: text,
        ...replyView(await receptionistReply(facts, text, review, controller.signal)),
      };
    } finally {
      reply.raw.off('close', stop);
    }
  });

  app.post('/api/receptionist-demo/listen', async (request, reply) => {
    if (!options.enabled) return reply.code(404).send(off);
    if (!speech?.transcriptionConfigured) return reply.code(409).send({ error: unavailableInput });
    const file = await request.file();
    if (!file || file.fieldname !== 'file' || !file.mimetype.startsWith('audio/'))
      return reply.code(400).send({ error: 'Choose an audio recording.' });
    const bytes = await file.toBuffer();
    if (file.file.truncated || !bytes.length)
      return reply.code(400).send({ error: 'Record a shorter question.' });
    const controller = new AbortController();
    const stop = () => controller.abort();
    reply.raw.once('close', stop);
    try {
      const question = await speech.transcribe(
        { bytes, mimeType: file.mimetype, name: file.filename || 'question.webm' },
        controller.signal,
      );
      return {
        question,
        ...replyView(await receptionistReply(facts, question, review, controller.signal)),
      };
    } catch (error) {
      if (error instanceof TranscriptionLengthError)
        return reply
          .code(400)
          .send({ error: 'That recording is too long. Record a shorter question.' });
      if (error instanceof SpeechSetupError || error instanceof SpeechProviderError) {
        console.warn('receptionist demo transcription failed:', error.message);
        return reply
          .code(error instanceof SpeechSetupError ? 409 : 503)
          .send({ error: unavailableInput });
      }
      throw error;
    } finally {
      reply.raw.off('close', stop);
    }
  });

  app.post('/api/receptionist-demo/speak', async (request, reply) => {
    if (!options.enabled) return reply.code(404).send(off);
    if (!speech?.configured) return reply.code(409).send({ error: unavailableOutput });
    const { text } = z
      .object({ text: z.string().trim().min(1).max(600) })
      .strict()
      .parse(request.body);
    if (!spoken.has(text))
      return reply.code(400).send({ error: 'Only receptionist replies can be spoken.' });
    const controller = new AbortController();
    const stop = () => controller.abort();
    reply.raw.once('close', stop);
    try {
      const audio = await speech.synthesize(text, controller.signal);
      return reply.header('Cache-Control', 'no-store').type(audio.mimeType).send(audio.bytes);
    } catch (error) {
      if (error instanceof SpeechProviderError) {
        console.warn('receptionist demo speech failed:', error.message);
        return reply.code(503).send({ error: unavailableOutput });
      }
      throw error;
    } finally {
      reply.raw.off('close', stop);
    }
  });
}
