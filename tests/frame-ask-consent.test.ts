import assert from 'node:assert/strict';
import test from 'node:test';
import {
  approvedBy,
  askCopy,
  consentFrom,
  isAffirmative,
  releaseHold,
} from '../src/frame/ask-consent.ts';
import type { Hear } from '../src/frame/hear.ts';

// The card used to send on a 900ms press timer while its copy said "say yes" and "say nothing and
// nothing sends". These are the cases that hold the copy and the behaviour to the same fact.

test('a silent hold sends nothing', () => {
  // The regression: holding the circle without a word approved the action.
  const consent = consentFrom({ heard: [], listening: true });
  assert.equal(consent, 'silent');
  assert.equal(approvedBy(consent), false);
});

test('a hold that lands only whitespace or a failed transcription sends nothing', () => {
  for (const heard of [[''], ['   '], ['...']])
    assert.equal(approvedBy(consentFrom({ heard, listening: true })), false);
});

test('a heard yes sends, in either language', () => {
  for (const heard of [['yes'], ['Yes, go ahead.'], ['أيوه'], ['نعم'], ['تمام', 'موافق']])
    assert.equal(
      approvedBy(consentFrom({ heard: [heard.join(' ')], listening: true })),
      true,
      `"${heard.join(' ')}" should be a yes`,
    );
});

test('a heard no sends nothing, and so does anything that is not a yes', () => {
  for (const heard of [['no'], ['not now'], ['لا'], ['استنى']])
    assert.equal(
      approvedBy(consentFrom({ heard: [heard.join(' ') as string], listening: true })),
      false,
      `"${heard.join(' ')}" should not be a yes`,
    );
});

test('a yes inside a longer sentence still counts, and a refusal that contains one does not win', () => {
  assert.equal(isAffirmative('ok, send it to him'), true);
  assert.equal(isAffirmative('no, do not do it'), false);
});

test('a build that cannot hear takes the press and says the press is the yes', () => {
  const consent = consentFrom({ heard: [], listening: false });
  assert.equal(consent, 'pressed');
  assert.equal(approvedBy(consent), true);
  const copy = askCopy(false);
  assert.match(copy.safe, /the hold is the yes/);
  assert.ok(!/say yes/i.test(copy.hold), 'a build that cannot hear must not ask for a spoken yes');
});

test('the copy for a build that can hear never promises a press', () => {
  const copy = askCopy(true);
  assert.match(copy.hold, /say yes/i);
  assert.match(copy.safe, /nothing sends/i);
  assert.ok(!/hold is the yes/i.test(copy.safe));
});

test('a question is not a yes', () => {
  // "sure", "ok" and "are you ok" contain a word that is a yes on its own. Taking any of them as
  // consent is the defect the card exists to remove.
  for (const heard of ['are you sure?', 'sure?', 'ok?', 'are you ok', 'هل أنت متأكد؟'])
    assert.equal(isAffirmative(heard), false, `"${heard}" is a question, not a yes`);
  for (const heard of ['are you sure?', 'ok?'])
    assert.equal(consentFrom({ heard: [heard], listening: true }), 'said-other');
});

/** A microphone that answers the way a build that can hear does, and has nothing to fetch. */
function hearing(): Pick<Hear, 'status' | 'input' | 'prepare'> {
  return {
    status: async () => 'yes' as const,
    input: async () => ({ state: 'ready' as const }),
    // A build that can hear and has nothing to fetch: the engine answers at once that no
    // download started, which is what takes the bar down rather than leaving it claiming a wait.
    prepare: async () => ({ state: 'idle' as const }),
  };
}

/** A microphone whose last line lands while stop() is awaited, the way the real one does. */
function hearThatSpeaksOnStop(line: string, heard: string[]): Hear {
  let emit: (text: string) => void = () => {};
  return {
    ...hearing(),
    start: async (onLine) => {
      emit = onLine;
    },
    stop: async () => {
      emit(line);
      heard.push(line);
    },
  };
}

test('a spoken yes that lands while stop() is awaited still approves', async () => {
  // The regression the review gate found: the lines were read before stop(), so every hold shorter
  // than one transcription window heard nothing.
  const heard: string[] = [];
  const { consent } = await releaseHold({
    hear: hearThatSpeaksOnStop('yes', heard),
    listening: true,
    heard,
  });
  assert.equal(consent, 'said-yes');
  assert.equal(approvedBy(consent), true);
});

test('a microphone that fails on release sends nothing and reports the failure', async () => {
  const heard: string[] = [];
  const blocked = {
    ...hearing(),
    start: async () => undefined,
    stop: async () => {
      throw Object.assign(new Error('blocked'), { name: 'NotAllowedError' });
    },
  } satisfies Hear;
  const { consent, failure } = await releaseHold({ hear: blocked, listening: true, heard });
  assert.equal(consent, 'silent');
  assert.equal(approvedBy(consent), false);
  assert.ok(failure instanceof Error);
});

test('a build with no microphone approves on the press and needs no hearing', async () => {
  const { consent } = await releaseHold({ listening: false, heard: [] });
  assert.equal(consent, 'pressed');
  assert.equal(approvedBy(consent), true);
});

/*
 * The table the review gate wrote, one case per row. The transcription window is 4000ms
 * (src/shared/live-transcription.ts) and the ring fills at 900ms, so a normal hold is a single
 * window whose line lands while stop() is awaited. Before the fix, every row here sent nothing.
 */
const rows = [
  { hold: '900ms hold, "yes" inside the window', said: 'yes', sends: true },
  { hold: 'hold with "no"', said: 'no', sends: false },
  { hold: 'hold with "are you sure?"', said: 'are you sure?', sends: false },
  { hold: 'hold with nothing said', said: '', sends: false },
];

for (const row of rows)
  test(`the consent table: ${row.hold}`, async () => {
    const heard: string[] = [];
    const hear = {
      ...hearing(),
      start: async () => undefined,
      stop: async () => {
        if (row.said) heard.push(row.said);
      },
    } satisfies Hear;
    const { consent } = await releaseHold({ hear, listening: true, heard });
    assert.equal(
      approvedBy(consent),
      row.sends,
      `${row.hold}: expected ${row.sends ? 'the card to confirm' : 'nothing to be sent'}, got ${consent}`,
    );
  });

/*
 * Both sides of the question guard, because a guard that withholds a yes is the same defect from the
 * other side: the owner says yes and nothing sends. Bare auxiliaries were in the question list once
 * and turned "do it" and "yes, that will work" into a no.
 */
const boundary = [
  ['are you sure?', false],
  ['are you ok', false],
  ['should I', false],
  ['sure?', false],
  ['ok?', false],
  ['هل أنت متأكد؟', false],
  ['do it', true],
  ['yes, do it', true],
  ['ok, do it', true],
  ['yes, that will work', true],
  ['ok, I can do that', true],
  ['go ahead, do it', true],
  ['yes', true],
  ['yes please', true],
  ['Yes, go ahead.', true],
  ['no', false],
] as const;

for (const [said, confirms] of boundary)
  test(`the boundary: "${said}" ${confirms ? 'confirms' : 'is withheld'}`, () => {
    assert.equal(isAffirmative(said), confirms);
  });
