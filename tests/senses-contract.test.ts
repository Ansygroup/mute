import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type {
  Availability,
  SenseCapability,
  SenseContext,
  SenseProvider,
  SenseResult,
  TextPayload,
} from '../src/ports/senses.ts';
import { createSenses, SenseUnavailableError } from '../src/providers/senses/registry.ts';
import {
  digestOf,
  fromWire,
  makeObservation,
  ObservationIntegrityError,
  toWire,
} from '../src/providers/senses/observation.ts';
import { parseEyraSnapshot } from '../src/providers/senses/eyra.ts';
import { normalizeOcrText } from '../src/providers/senses/ocr-text.ts';
import { LocalFiles, LocalImages } from '../src/providers/senses/file.ts';
import {
  decideAction,
  decideActionFor,
  decideSpeech,
  mayShare,
} from '../src/providers/senses/policy.ts';

const context: SenseContext = { timeoutMs: 5_000 };

/** A provider that is ready and returns one text observation. */
class Ready implements SenseProvider<{ source: { type: 'text'; origin?: string } }, TextPayload> {
  readonly id: string;
  constructor(id: string) {
    this.id = id;
  }
  capability(): SenseCapability {
    return {
      id: this.id,
      kinds: ['text'],
      sources: ['text'],
      platforms: ['any'],
      needs: [],
      transport: 'in-process',
    };
  }
  async probe(): Promise<Availability> {
    return { ready: true };
  }
  async run(): Promise<SenseResult<TextPayload>> {
    const observation = makeObservation({
      kind: 'text',
      payload: { kind: 'text', text: 'hello' },
      source: { type: 'text' },
      producer: { provider: this.id, transport: 'in-process' },
      cost: { wallMs: 0, bytes: 0 },
    });
    return { observations: [observation], cost: observation.cost };
  }
}

/** A provider that is registered and cannot run here. */
class NotHere extends Ready {
  async probe(): Promise<Availability> {
    return { ready: false, reason: 'needs a Windows accessibility tree' };
  }
}

describe('one shape for everything perceived', () => {
  it('carries what it is, where it came from, when, and what produced it', () => {
    const screen = makeObservation({
      kind: 'screen',
      payload: {
        kind: 'screen',
        mode: 'tree',
        elements: [
          {
            id: '51',
            role: 'inp',
            name: 'Repository name',
            rect: { x: 1, y: 2, width: 3, height: 4 },
          },
        ],
        text: '#51 inp "Repository name" [1,2,3,4]',
      },
      source: { type: 'window', window: { handle: '0x3C051E', process: 'chrome.exe' } },
      producer: { provider: 'eyra', transport: 'mcp', model: 'uia' },
      cost: { wallMs: 22 },
    });
    const audio = makeObservation({
      kind: 'audio',
      payload: {
        kind: 'audio',
        audio: { uri: 'file:///tmp/a.wav', mime: 'audio/wav', bytes: 10, sha256: 'a'.repeat(64) },
        sampleRate: 16000,
        durationMs: 1200,
      },
      source: { type: 'microphone' },
      producer: { provider: 'bloodasr', transport: 'cli', model: 'tinyasr:ar' },
      cost: { wallMs: 270 },
    });
    for (const observation of [screen, audio]) {
      assert.match(observation.id, /^obs_[0-9a-f]{24}$/);
      assert.ok(observation.kind);
      assert.ok(observation.source.type);
      assert.ok(Date.parse(observation.capturedAt) > 0);
      assert.ok(Date.parse(observation.observedAt) > 0);
      assert.equal(observation.producer.provider.length > 0, true);
      assert.equal(observation.digest, digestOf(observation.kind, observation.payload));
      assert.equal(observation.id, `obs_${observation.digest.slice(0, 24)}`);
    }
  });

  it('gives the same content the same id, and different content a different one', () => {
    const one = makeObservation({
      kind: 'text',
      payload: { kind: 'text', text: 'same' },
      source: { type: 'text' },
      producer: { provider: 'file', transport: 'in-process' },
    });
    const two = makeObservation({
      kind: 'text',
      payload: { kind: 'text', text: 'same' },
      source: { type: 'file', path: '/somewhere/else.txt' },
      producer: { provider: 'eyra', transport: 'mcp' },
    });
    const other = makeObservation({
      kind: 'text',
      payload: { kind: 'text', text: 'different' },
      source: { type: 'text' },
      producer: { provider: 'file', transport: 'in-process' },
    });
    assert.equal(one.id, two.id, 'the same content is the same observation whoever produced it');
    assert.notEqual(one.id, other.id);
  });

  it('survives a round trip between devices and refuses a rewritten one', () => {
    const observation = makeObservation({
      kind: 'text',
      payload: { kind: 'text', text: 'as it was said' },
      source: { type: 'microphone' },
      producer: { provider: 'bloodasr', transport: 'cli' },
    });
    assert.deepEqual(fromWire(toWire(observation)), observation);

    const tampered = {
      ...toWire(observation),
      observation: {
        ...observation,
        payload: { kind: 'text' as const, text: 'as someone else wrote it' },
      },
    };
    assert.throws(() => fromWire(tampered), ObservationIntegrityError);
  });
});

describe('reading a window', () => {
  it('parses what EYRA returns into elements an action can click', () => {
    const text = [
      'WIN hwnd=0x3C051E proc=chrome.exe title="New repository - Google Chrome" mode=uia ms=22',
      '#15 inp "Address and search bar" val="github.com/new" [158,46,1060,34]',
      '#51 inp "Repository name *" (focused) [496,333,530,32]',
      '#68 chk "Add README" (unchecked) [978,682,42,24]',
    ].join('\n');
    const snapshot = parseEyraSnapshot(text);
    assert.equal(snapshot.mode, 'tree');
    assert.equal(snapshot.window?.process, 'chrome.exe');
    assert.equal(snapshot.window?.handle, '0x3C051E');
    assert.equal(snapshot.elements.length, 3);
    assert.deepEqual(snapshot.elements[1], {
      id: '51',
      role: 'inp',
      name: 'Repository name *',
      rect: { x: 496, y: 333, width: 530, height: 32 },
      focused: true,
      states: ['focused'],
    });
    assert.equal(snapshot.elements[0].value, 'github.com/new');
    assert.equal(snapshot.text, text, 'the provider text is kept as it came');
  });
});

describe('choosing a provider', () => {
  it('skips a provider that cannot run here and says why', async () => {
    const senses = createSenses({
      providers: [new NotHere('eyra'), new Ready('file')],
      platform: 'linux',
      prefer: ['eyra', 'file'],
    });
    const result = await senses.read({ source: { type: 'text', origin: 'hi' } }, context);
    assert.equal(result.observations[0].producer.provider, 'file');
  });

  it('names every reason when nothing can do the job', async () => {
    const senses = createSenses({ providers: [new NotHere('eyra')], platform: 'linux' });
    await assert.rejects(
      () => senses.read({ source: { type: 'text', origin: 'hi' } }, context),
      (error: unknown) => {
        assert.ok(error instanceof SenseUnavailableError);
        assert.match(error.message, /needs a Windows accessibility tree/);
        return true;
      },
    );
  });

  it('stamps the time the senses layer received it, from its own clock', async () => {
    const fixed = new Date('2027-01-01T05:00:00.000Z');
    const senses = createSenses({
      providers: [new Ready('file')],
      platform: 'linux',
      now: () => fixed,
    });
    const result = await senses.read({ source: { type: 'text', origin: 'timed' } }, context);
    assert.equal(result.observations[0].observedAt, fixed.toISOString());
    assert.equal(senses.trace()[0].observedAt, fixed.toISOString());
  });

  it('keeps a trace a later action can cite', async () => {
    const senses = createSenses({ providers: [new Ready('file')], platform: 'linux' });
    const result = await senses.read({ source: { type: 'text', origin: 'cited' } }, context);
    const id = result.observations[0].id;
    assert.equal(senses.cite(id)?.id, id);
    assert.equal(senses.cite('obs_000000000000000000000000'), undefined);
    assert.equal(senses.trace().length, 1);
  });

  it('routes an audio file to the ear and a text file to the reader', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'senses-test-'));
    const textPath = join(directory, 'notes.txt');
    writeFileSync(textPath, 'the quick brown fox');
    const senses = createSenses({
      providers: [new LocalFiles(), new LocalImages()],
      platform: 'linux',
    });
    const result = await senses.read({ source: { type: 'file', path: textPath } }, context);
    assert.equal(result.observations[0].payload.kind, 'text');
    assert.match((result.observations[0].payload as TextPayload).text, /quick brown fox/);

    await assert.rejects(
      () =>
        senses.read(
          { source: { type: 'file', path: join(directory, 'voice.wav'), mime: 'audio/wav' } },
          context,
        ),
      SenseUnavailableError,
      'a recording is not text until something has heard it',
    );
  });

  it('opens a picture from a file through the same capture call a screen uses', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'senses-test-'));
    const pngPath = join(directory, 'frame.png');
    // A one-pixel PNG is enough: the provider hashes bytes, it does not decode them.
    writeFileSync(
      pngPath,
      Buffer.from(
        '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001',
        'hex',
      ),
    );
    const senses = createSenses({
      providers: [new LocalFiles(), new LocalImages()],
      platform: 'linux',
    });
    const result = await senses.capture({ source: { type: 'file', path: pngPath } }, context);
    assert.equal(result.observations[0].payload.kind, 'image');
    assert.equal(result.observations[0].payload.image.mime, 'image/png');
    assert.equal(result.observations[0].payload.image.sha256.length, 64);
  });
});

describe('policy above the providers', () => {
  const heard = (addressed: boolean | undefined) =>
    makeObservation({
      kind: 'audio',
      payload: {
        kind: 'audio',
        audio: { uri: 'file:///tmp/a.wav', mime: 'audio/wav', bytes: 10, sha256: 'b'.repeat(64) },
        sampleRate: 16000,
        durationMs: 900,
        ...(addressed === undefined ? {} : { addressed }),
      },
      source: { type: 'microphone' },
      producer: { provider: 'bloodasr', transport: 'cli' },
    });

  it('stays silent when the speech was not addressed to it', () => {
    assert.equal(decideSpeech(heard(false)).kind, 'stay-silent');
    assert.equal(decideSpeech(heard(true)).kind, 'act');
  });

  it('treats an unknown address signal as silence, unless the caller says otherwise', () => {
    assert.equal(decideSpeech(heard(undefined)).kind, 'stay-silent');
    assert.equal(decideSpeech(heard(undefined), { whenUnknown: 'act' }).kind, 'act');
  });

  it('asks the owner before money, publishing, deletion or sending', () => {
    const policy = { allowedApps: ['Mute'] };
    for (const kind of ['pay', 'publish', 'delete', 'send']) {
      const decision = decideAction({ kind, app: 'Mute' }, policy);
      assert.equal(decision.kind, 'confirm', kind);
      assert.equal(decision.kind === 'confirm' && decision.who, 'owner');
    }
    assert.equal(decideAction({ kind: 'tap', app: 'Mute' }, policy).kind, 'act');
  });

  it('refuses out of scope before it offers to confirm', () => {
    const decision = decideAction({ kind: 'pay', app: 'Bank' }, { allowedApps: ['Mute'] });
    assert.equal(decision.kind, 'deny');
  });
});

describe('scope, privacy and escalation on the observation', () => {
  const observed = (extra: Record<string, unknown>) =>
    makeObservation({
      kind: 'screen',
      payload: { kind: 'screen', mode: 'tree', elements: [{ id: '7', role: 'btn', name: 'Pay' }] },
      source: { type: 'window', window: { handle: '0x1', process: 'Bank' } },
      producer: { provider: 'eyra', transport: 'mcp' },
      ...extra,
    });

  it('refuses to act on an observation that never said it may be acted on', () => {
    const decision = decideActionFor(
      observed({}),
      { kind: 'tap', app: 'Mute' },
      { allowedApps: ['Mute'] },
    );
    assert.equal(decision.kind, 'deny');
    assert.match(decision.kind === 'deny' ? decision.reason : '', /not observed for acting/);
  });

  it('acts only inside the apps the observation covers', () => {
    const scoped = observed({ scope: { purposes: ['act'], apps: ['Mute'] } });
    assert.equal(
      decideActionFor(scoped, { kind: 'tap', app: 'Mute' }, { allowedApps: ['Mute'] }).kind,
      'act',
    );
    assert.equal(
      decideActionFor(scoped, { kind: 'tap', app: 'Bank' }, { allowedApps: ['Mute', 'Bank'] }).kind,
      'deny',
    );
  });

  it('still confirms money even when the scope allows acting', () => {
    const scoped = observed({ scope: { purposes: ['act'], apps: ['Mute'] } });
    assert.equal(
      decideActionFor(scoped, { kind: 'pay', app: 'Mute' }, { allowedApps: ['Mute'] }).kind,
      'confirm',
    );
  });

  it('keeps secret observations off the wire, and carries the escalation reason', () => {
    const secret = observed({ privacyClass: 'secret', escalationReason: 'password field in view' });
    assert.equal(mayShare(secret), false);
    assert.equal(mayShare(observed({ privacyClass: 'personal' })), true);
    assert.equal(secret.escalationReason, 'password field in view');
  });
});

describe('the zero that OCR reads as Ø', () => {
  it('repairs the two lines that actually failed', () => {
    assert.equal(
      normalizeOcrText('invoice 418Ø, total 125Ø.ØØ EGP'),
      'invoice 4180, total 1250.00 EGP',
    );
    assert.equal(normalizeOcrText('2027-Ø1-Ø1 Ø5:3Ø Cairo'), '2027-01-01 05:30 Cairo');
  });

  it('leaves a real Ø alone', () => {
    for (const text of ['Ørsted', 'BØRGE Hansen', 'Ø', 'Århus Ø', 'café Ø斯特']) {
      assert.equal(normalizeOcrText(text), text, text);
    }
  });

  it('repairs a run of them inside a number, and keeps the punctuation around it', () => {
    assert.equal(normalizeOcrText('(1ØØ), 1Ø.5%'), '(100), 10.5%');
    assert.equal(normalizeOcrText('Ø.5 kg'), '0.5 kg');
  });

  it('keeps the raw reading in the snapshot text and repairs only the elements', () => {
    const raw = [
      'WIN hwnd=0x1 proc=notepad.exe title="invoice.txt - Notepad" mode=ocr ms=80',
      '#1 txt "invoice 418Ø, total 125Ø.ØØ EGP" [10,10,300,20]',
    ].join('\n');
    const snapshot = parseEyraSnapshot(raw);
    assert.equal(snapshot.mode, 'ocr');
    assert.equal(snapshot.elements[0].name, 'invoice 4180, total 1250.00 EGP');
    assert.match(snapshot.text, /418Ø/, 'the provider text stays as it came');
  });
});
