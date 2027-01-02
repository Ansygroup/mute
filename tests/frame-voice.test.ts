import assert from 'node:assert/strict';
import test from 'node:test';
import {
  joinHeard,
  voiceCanHold,
  voiceCheckingLine,
  voiceHint,
  voiceHold,
  voiceNoThreadLine,
  voiceOffLine,
  voicePrepareAttempts,
  voicePrepareFailedLine,
  voicePrepareOverdueLine,
  voicePrepareRetryDelay,
  voicePrepareShowsRefusal,
  voicePrepareStalledLine,
  voicePrepareStalledMs,
  voicePrepareStoppedLine,
  voicePreparingLine,
  voicePreparingUnreportedLine,
  voiceSends,
  voiceUnknownTurnLine,
  voiceUnreachableLine,
  voiceUnsentLine,
  voiceWorkingLine,
} from '../src/frame/voice.ts';

const idle = {
  thread: true,
  checked: true,
  available: true,
  recording: false,
  sending: false,
  working: false,
  text: '',
};

test('heard lines join into one message and never replace what came before', () => {
  assert.equal(joinHeard('', ' hello '), 'hello');
  assert.equal(joinHeard('hello', '  '), 'hello');
  assert.equal(joinHeard('hello', 'there'), 'hello there');
  assert.equal(joinHeard('hello ', 'there'), 'hello there');
});

test('only a non-empty transcript is worth sending', () => {
  assert.equal(voiceSends(''), false);
  assert.equal(voiceSends('   '), false);
  assert.equal(voiceSends('hello'), true);
});

test('the circle invites a hold only once a build that can hear has said so', () => {
  const no = { thread: true, checked: false, available: false, sending: false, working: false };
  assert.equal(voiceCanHold(no), false);
  assert.equal(voiceCanHold({ ...no, checked: true }), false);
  assert.equal(voiceCanHold({ ...no, checked: true, available: true, sending: true }), false);
  assert.equal(voiceCanHold({ ...no, checked: true, available: true }), true);
});

test('a hold while a turn is worked on is a stop, and needs no microphone', () => {
  assert.equal(
    voiceHold({ thread: true, checked: true, available: true, sending: false, working: true }),
    'stop',
  );
  // A build that cannot hear can still stop what Mute is doing.
  assert.equal(
    voiceHold({ thread: true, checked: true, available: false, sending: false, working: true }),
    'stop',
  );
  assert.equal(
    voiceHold({ thread: true, checked: true, available: true, sending: false, working: false }),
    'hear',
  );
  assert.equal(
    voiceHold({ thread: true, checked: true, available: false, sending: false, working: false }),
    'none',
  );
  assert.equal(
    voiceHold({ thread: true, checked: false, available: false, sending: false, working: false }),
    'none',
  );
});

test('an address with no conversation offers no hold, and does not blame the microphone', () => {
  assert.equal(
    voiceHold({ thread: false, checked: true, available: true, sending: false, working: false }),
    'none',
  );
  assert.deepEqual(voiceHint({ ...idle, thread: false }), {
    text: voiceNoThreadLine,
    tone: 'quiet',
  });
});

test('the bar says what Mute is doing, and what a hold would do about it', () => {
  assert.deepEqual(voiceHint({ ...idle, working: true }), {
    text: voiceWorkingLine,
    tone: 'hint',
  });
  // Sending a message outranks the turn it just started.
  assert.deepEqual(voiceHint({ ...idle, working: true, sending: true }), {
    text: 'Sending',
    tone: 'hint',
  });
});

test('a build that cannot hear says so, and does not say "hold to talk"', () => {
  const off = voiceHint({ ...idle, available: false });
  assert.deepEqual(off, { text: voiceOffLine, tone: 'quiet' });
  assert.ok(!off.text.includes('Hold to talk'));
});

test('before the status read comes back the bar says it is checking', () => {
  assert.deepEqual(voiceHint({ ...idle, checked: false }), {
    text: voiceCheckingLine,
    tone: 'quiet',
  });
});

test('the bar states what is happening, in one line', () => {
  assert.deepEqual(voiceHint(idle), { text: 'Hold to talk', tone: 'hint' });
  assert.deepEqual(voiceHint({ ...idle, recording: true }), { text: 'Listening', tone: 'hint' });
  assert.deepEqual(voiceHint({ ...idle, sending: true }), { text: 'Sending', tone: 'hint' });
});

test('an error is the line, and it wins over the state underneath it', () => {
  const blocked = 'Microphone access is blocked.';
  assert.deepEqual(voiceHint({ ...idle, recording: true, error: blocked }), {
    text: blocked,
    tone: 'error',
  });
});

test('text that did not send stays and says so', () => {
  assert.deepEqual(voiceHint({ ...idle, text: 'hello' }), {
    text: voiceUnsentLine,
    tone: 'error',
  });
});

test('a status read that did not arrive is not a build that cannot hear', () => {
  const unreachable = voiceHint({ ...idle, available: false, statusFailed: true });
  assert.deepEqual(unreachable, { text: voiceUnreachableLine, tone: 'quiet' });
  assert.ok(!unreachable.text.includes(voiceOffLine));
  // The two failures keep their own words, so a working build is never reported as deaf.
  assert.deepEqual(voiceHint({ ...idle, available: false, statusFailed: false }), {
    text: voiceOffLine,
    tone: 'quiet',
  });
  // A read that failed is not an invitation to hold either.
  assert.equal(
    voiceCanHold({
      thread: true,
      checked: true,
      available: false,
      statusFailed: true,
      sending: false,
      working: false,
    }),
    false,
  );
});

test('the first-use download says what it is doing, and holds no one', () => {
  assert.match(voicePreparingLine(42), /\(42%\)/);
  // A percentage outside the range cannot be printed as one.
  assert.match(voicePreparingLine(140), /\(100%\)/);
  assert.match(voicePreparingLine(-3), /\(0%\)/);
  const preparing = voiceHint({ ...idle, preparing: { progress: 42 } });
  assert.deepEqual(preparing, { text: voicePreparingLine(42), tone: 'hint' });
  // A recording that cannot be read is worse than a circle that says why it cannot start.
  assert.equal(
    voiceHold({
      thread: true,
      checked: true,
      available: true,
      preparing: { progress: 42 },
      sending: false,
      working: false,
    }),
    'none',
  );
  // Stopping still works while the download runs.
  assert.equal(
    voiceHold({
      thread: true,
      checked: true,
      available: true,
      preparing: { progress: 42 },
      sending: false,
      working: true,
    }),
    'stop',
  );
  // Once it is ready the circle invites the hold again.
  assert.deepEqual(voiceHint({ ...idle, preparing: undefined }), {
    text: 'Hold to talk',
    tone: 'hint',
  });
});

test('a download with no number says so instead of borrowing the line with one', () => {
  // The sentence that carried a percentage and the sentence that carried none were the same
  // sentence, which is how a prepare that had stopped looked exactly like one that was racing.
  const unreported = voiceHint({ ...idle, preparing: {} });
  assert.deepEqual(unreported, { text: voicePreparingUnreportedLine, tone: 'hint' });
  assert.notEqual(voicePreparingUnreportedLine, voicePreparingLine(0));
  assert.doesNotMatch(voicePreparingUnreportedLine, /%/);
});

test('a download past the ceiling says it is slow and still going, and a moving one never gets there', () => {
  // The ceiling answers a different question from the stall clock: not "has this stopped" but
  // "has this taken unreasonably long". It must be true either way, so it says both things, and
  // it is unreachable while a number is being reported - a download that is moving is already
  // saying something better than this line could.
  const overdue = voiceHint({ ...idle, preparing: { overdue: true } });
  assert.deepEqual(overdue, { text: voicePrepareOverdueLine, tone: 'hint' });
  assert.match(voicePrepareOverdueLine, /taking longer than it should/);
  assert.match(voicePrepareOverdueLine, /still going/);
  assert.doesNotMatch(voicePrepareOverdueLine, /stopped/);
  const moving = voiceHint({ ...idle, preparing: { progress: 62, stalledMs: 0, overdue: true } });
  assert.deepEqual(moving, { text: voicePreparingLine(62), tone: 'hint' });
});

test('a download with no number is never reported as stopped, however long it has been quiet', () => {
  // The stall sentence is a claim about a number: "has not moved" needs something that could have
  // moved. With no percentage to read, the clock says only that the engine has not reported one,
  // and the honest line for that is the unreported one - at ten seconds, at a minute, at any
  // duration. Found by the review gate at ca54201.
  const quiet = voiceHint({ ...idle, preparing: { stalledMs: 20_000 } });
  assert.deepEqual(quiet, { text: voicePreparingUnreportedLine, tone: 'hint' });
  const veryQuiet = voiceHint({ ...idle, preparing: { stalledMs: 600_000 } });
  assert.deepEqual(veryQuiet, { text: voicePreparingUnreportedLine, tone: 'hint' });
  assert.doesNotMatch(quiet.text, /stopped|not moved/);
});

test('a download that has not moved for ten seconds says the number and says it stopped', () => {
  const moving = voiceHint({ ...idle, preparing: { progress: 43, stalledMs: 0 } });
  assert.deepEqual(moving, { text: voicePreparingLine(43), tone: 'hint' });
  const nearly = voiceHint({
    ...idle,
    preparing: { progress: 43, stalledMs: voicePrepareStalledMs - 1 },
  });
  assert.deepEqual(nearly, { text: voicePreparingLine(43), tone: 'hint' });
  const stopped = voiceHint({
    ...idle,
    preparing: { progress: 43, stalledMs: voicePrepareStalledMs },
  });
  assert.deepEqual(stopped, { text: voicePrepareStalledLine(43), tone: 'error' });
  assert.match(stopped.text, /43%/);
  assert.match(stopped.text, /stopped/);
  assert.match(stopped.text, /10 seconds/);
  // A stalled download is not an invitation: a hold would record words nothing can read.
  assert.equal(
    voiceHold({
      thread: true,
      checked: true,
      available: true,
      preparing: { progress: 43, stalledMs: voicePrepareStalledMs },
      sending: false,
      working: false,
    }),
    'none',
  );
});

/*
 * The bar told a person to turn on voice input at the moment they turned it on. The route refuses a
 * prepare with a 403 while `voiceInputEnabled` is false, the frame asks at the instant the page
 * writes that preference, and the first ask is refused in 3 ms against the old value. The refusal
 * is not the answer while a retry is pending, and the retry is what made the run work at all.
 */
const voiceInputOff = {
  state: 'failed' as const,
  status: 403,
  message: 'Voice input is off.',
  said: 'Voice input is off. Turn it on in Settings, Voice and audio, then try again.',
};

test('a 403 while a retry is pending is not shown, and the ask goes out again', () => {
  assert.equal(voicePrepareShowsRefusal({ attempt: 0, answer: voiceInputOff }), null);
  assert.equal(voicePrepareRetryDelay(0), 2_000);
});

test('a 403 on the last attempt is shown, in the engine own words', () => {
  const last = voicePrepareAttempts;
  assert.equal(voicePrepareRetryDelay(last), null, 'this is the last attempt');
  assert.equal(
    voicePrepareShowsRefusal({ attempt: last, answer: voiceInputOff }),
    voiceInputOff.said,
  );
});

test('a 500 is shown at once, because it is not a preference that might still land', () => {
  assert.equal(
    voicePrepareShowsRefusal({
      attempt: 0,
      answer: { state: 'failed', status: 500, message: 'boom' },
    }),
    voicePrepareFailedLine,
  );
  assert.equal(voicePrepareShowsRefusal({ attempt: 0, answer: { state: 'started' } }), null);
  assert.equal(voicePrepareShowsRefusal({ attempt: 0, answer: { state: 'idle' } }), null);
});

test('a voice that could not be prepared says so in one line', () => {
  assert.match(voicePrepareFailedLine, /could not be got ready/);
});

/*
 * A read that did not come back is not a turn running. The bar drew "Working" from a snapshot it
 * could not refresh, and offered a stop for a turn it could not see. It says what it knows instead.
 */
test('a bar that could not read the turn says so, and offers no stop', () => {
  assert.deepEqual(voiceHint({ ...idle, unknown: true }), {
    text: voiceUnknownTurnLine,
    tone: 'quiet',
  });
  assert.equal(voiceHold({ ...idle, unknown: true }), 'none');
  // Even with a running turn in the last snapshot: the snapshot is what could not be refreshed.
  assert.equal(voiceHint({ ...idle, unknown: true, working: true }).text, voiceUnknownTurnLine);
  assert.equal(voiceHold({ ...idle, unknown: true, working: true }), 'none');
});

test('a bar that read the turn says Working and offers the stop, as before', () => {
  assert.deepEqual(voiceHint({ ...idle, working: true }), {
    text: voiceWorkingLine,
    tone: 'hint',
  });
  assert.equal(voiceHold({ ...idle, working: true }), 'stop');
});

test('the bar asks again a few times, on growing delays, and then stops', () => {
  assert.equal(voicePrepareAttempts, 3);
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((attempt) => voicePrepareRetryDelay(attempt)),
    [2000, 10000, 30000, null, null],
    'a failing prepare is retried, and a permanently failing one stops being retried',
  );
  assert.equal(voicePrepareRetryDelay(-1), 2000, 'a nonsense attempt still waits before asking');
});

test('a download that had a percentage and stopped says so, with the number', () => {
  // Run 53323156686, 2027-01-02: the bar held `Getting the voice ready (18%)`, the network was
  // cut, and twelve seconds later it drew `Hold to talk` - the resting line, which says nothing
  // happened. This is the line it should have drawn instead.
  assert.deepEqual(voiceHint({ ...idle, stopped: { progress: 18 } }), {
    text: voicePrepareStoppedLine(18),
    tone: 'error',
  });
  assert.match(voicePrepareStoppedLine(18), /stopped/);
  assert.match(voicePrepareStoppedLine(18), /18%/);
});

test('a stopped download with no number names no number, and says it stopped', () => {
  const line = voicePrepareStoppedLine();
  assert.match(line, /stopped/);
  assert.doesNotMatch(line, /undefined|NaN/);
  assert.deepEqual(voiceHint({ ...idle, stopped: {} }), { text: line, tone: 'error' });
});

test('a stopped download does not invite a hold, and a running one outranks it', () => {
  assert.equal(voiceHold({ ...idle, stopped: { progress: 18 } }), 'none');
  // A retry that is downloading again is a wait, not a stop: the fresher fact wins.
  assert.deepEqual(
    voiceHint({ ...idle, preparing: { progress: 40, stalledMs: 0 }, stopped: { progress: 18 } }),
    {
      text: voicePreparingLine(40),
      tone: 'hint',
    },
  );
});
