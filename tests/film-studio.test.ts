import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exportPlan,
  planFilm,
  planScenes,
  pickVideoProvider,
  subtitleCues,
  toSrt,
  type Scene,
  type VideoProvider,
} from '../src/shared/film-studio.ts';

// The film studio's planning math.
// A script becomes scenes with frames, cues that stay inside their scene, exports, and a provider.
// The provider choice refuses anything paid.
// Nothing here renders video or calls a provider.

const scenes: Scene[] = [
  { id: 's1', narration: 'The workshop opens before sunrise.', seconds: 4, shot: 'wide' },
  { id: 's2', narration: 'Hands shape the first panel of the day.', seconds: 6, shot: 'close' },
  { id: 's3', narration: 'The finished cabinet leaves on the truck.', seconds: 5 },
];

const freeProvider: VideoProvider = {
  name: 'example-free',
  free: true,
  keyRequired: true,
  quota: 'unverified',
  source: 'https://example.invalid/free-tier',
};

test('scenes plan in order with cumulative start and end times and frame counts', () => {
  const planned = planScenes({ scenes, fps: 30 });
  assert.equal(planned.length, 3);
  assert.equal(planned[0].startSeconds, 0);
  assert.equal(planned[0].endSeconds, 4);
  assert.equal(planned[1].startSeconds, 4);
  assert.equal(planned[1].endSeconds, 10);
  assert.equal(planned[2].endSeconds, 15);
  assert.equal(planned[0].frames, 120);
  assert.equal(planned[1].frames, 180);
  assert.equal(planned[2].shot, 'unassigned');
});

test('a script with no scenes, a scene without length and a bad frame rate are refused', () => {
  assert.throws(() => planScenes({ scenes: [], fps: 30 }), /at least one scene/);
  assert.throws(
    () => planScenes({ scenes: [{ id: 's1', narration: 'x', seconds: 0 }], fps: 30 }),
    /positive length/,
  );
  assert.throws(
    () => planScenes({ scenes: [{ id: 's1', narration: ' ', seconds: 2 }], fps: 30 }),
    /needs narration/,
  );
  assert.throws(() => planScenes({ scenes, fps: 0 }), /frame rate/);
  assert.throws(() => planScenes({ scenes, fps: 24.5 }), /frame rate/);
});

test('cues run in order inside their scene, never overlap and end where the scene ends', () => {
  const cues = subtitleCues({ scenes });
  assert.equal(cues.length, 3);
  cues.forEach((cue, position) => {
    assert.equal(cue.index, position + 1);
    assert.ok(cue.endMs > cue.startMs);
    if (position > 0) assert.ok(cue.startMs >= cues[position - 1].endMs);
  });
  assert.equal(cues[0].startMs, 0);
  assert.equal(cues[1].startMs, 4000);
  assert.equal(cues[2].endMs, 15_000);
  assert.deepEqual(
    cues.map((cue) => cue.sceneId),
    ['s1', 's2', 's3'],
  );
});

test('narration that does not fit its scene is refused instead of squeezed', () => {
  const dense: Scene[] = [
    {
      id: 's1',
      narration: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen',
      seconds: 0.2,
    },
  ];
  assert.throws(() => subtitleCues({ scenes: dense }), /more narration than/);
  assert.throws(() => subtitleCues({ scenes, maxChars: 5 }), /between 20 and 200/);
});

test('a paid provider and a free provider with no source are refused', () => {
  const paid: VideoProvider = { ...freeProvider, name: 'paid-one', free: false };
  assert.throws(
    () => pickVideoProvider({ providers: [paid], keyAvailable: () => true }),
    /No free video provider/,
  );
  assert.throws(
    () =>
      pickVideoProvider({
        providers: [{ ...freeProvider, source: ' ' }],
        keyAvailable: () => true,
      }),
    /documents its free tier/,
  );
  assert.throws(
    () => pickVideoProvider({ providers: [freeProvider], keyAvailable: () => false }),
    /available key/,
  );
  assert.throws(() => pickVideoProvider({ providers: [], keyAvailable: () => true }), /No video/);
  const picked = pickVideoProvider({ providers: [paid, freeProvider], keyAvailable: () => true });
  assert.equal(picked.name, 'example-free');
});

test('the export list names a video, a subtitle file and a poster, and nothing claims a render', () => {
  const files = exportPlan({ title: 'Workshop Morning', ratio: '9:16', scenes, fps: 30 });
  assert.deepEqual(
    files.map((file) => file.name),
    ['workshop-morning.mp4', 'workshop-morning.srt', 'workshop-morning-poster.png'],
  );
  assert.deepEqual(
    files.map((file) => file.kind),
    ['video', 'subtitles', 'poster'],
  );
  assert.throws(() => exportPlan({ title: 'x', ratio: '21:9', scenes, fps: 30 }), /ratio must be/);
});

test('the whole plan carries duration, frames, cues, provider and rendered false', () => {
  const plan = planFilm({
    title: 'Workshop Morning',
    ratio: '16:9',
    fps: 25,
    scenes,
    providers: [freeProvider],
    keyAvailable: () => true,
  });
  assert.equal(plan.durationSeconds, 15);
  assert.equal(plan.totalFrames, 375);
  assert.equal(plan.cues.length, 3);
  assert.equal(plan.provider?.name, 'example-free');
  assert.equal(plan.rendered, false);
  assert.equal(plan.exports.length, 3);
  const srt = toSrt(plan.cues);
  assert.ok(srt.startsWith('1\n00:00:00,000 --> '));
  assert.ok(srt.includes('The workshop opens before sunrise.'));
});
