import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isAbsolute, join, normalize, resolve } from 'node:path';
import { buildAss, groupCaptionWords, parseWhisperWords } from '../../shared/video-captions.ts';
import {
  cutFilter,
  keepSpans,
  loudnormFilter,
  measureFilter,
  parseLoudness,
  silenceSpans,
  verticalFilter,
} from '../../shared/video-cut.ts';
import { availableMemory, chooseDecode, cpuLimit } from '../../shared/video-memory.ts';
import { buildQcReport, type CaptionOutcome } from '../../shared/video-qc.ts';

class Stop extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const finish = (codes: string[]): never => {
  console.log(codes.length ? `video-edit: fail codes=${codes.join(',')}` : 'video-edit: ok');
  process.exit(codes.length ? 1 : 0);
};

const inside = (path: string): string => {
  const clean = normalize(path);
  if (!path || isAbsolute(path) || clean === '..' || clean.startsWith('../') || path.includes('\0'))
    throw new Stop('path_outside_workspace');
  return clean;
};

const run = (command: string, args: string[], cwd?: string) => {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    shell: false,
  });
  return {
    status: result.status ?? 1,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
    stdout: result.stdout ?? '',
  };
};

// The language whisper hears, from a detect-only pass over the extracted audio: the same encoder
// pass a transcription starts with, and nothing is transcribed, so a wrong guess costs seconds.
const spokenLanguage = (
  bin: string,
  model: string,
  audio: string,
  output: string,
): string | undefined => {
  const detect = run(bin, ['-m', model, '-f', audio, '-dl', '-ojf', '-of', output]);
  const printed = /auto-detected language:\s*([a-z]{2,3})/.exec(detect.output)?.[1];
  if (printed) return printed;
  if (detect.status || !existsSync(`${output}.json`)) return undefined;
  try {
    const heard = JSON.parse(readFileSync(`${output}.json`, 'utf8')) as {
      result?: { language?: string };
    };
    return heard.result?.language;
  } catch {
    return undefined;
  }
};

const options = { vertical: false, cutSilence: false, captions: false, transcript: false };
let input = '';
let outDir = 'video-edit-out';
let language = 'auto';
const argv = process.argv.slice(2);
try {
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]!;
    if (argument === '--vertical') options.vertical = true;
    else if (argument === '--cut-silence') options.cutSilence = true;
    else if (argument === '--captions') options.captions = true;
    else if (argument === '--transcript') options.transcript = true;
    else if (argument === '--out') outDir = argv[++index] ?? '';
    else if (argument === '--language') language = argv[++index] ?? '';
    else if (argument.startsWith('-')) throw new Stop('usage');
    else if (!input) input = argument;
    else throw new Stop('usage');
  }
  if (!input || !/^(auto|[a-z]{2,3})$/.test(language)) throw new Stop('usage');
  const source = resolve(inside(input));
  const out = resolve(inside(outDir));
  if (!existsSync(source)) throw new Stop('input_missing');
  mkdirSync(out, { recursive: true });
  const at = (name: string) => join(out, name);
  const shown = (name: string) => join(normalize(outDir), name);

  const probe = run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration:stream=codec_type,width,height',
    '-of',
    'json',
    source,
  ]);
  if (probe.status) throw new Stop('input_unreadable');
  const info = JSON.parse(probe.stdout) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number }[];
  };
  const video = info.streams?.find((stream) => stream.codec_type === 'video');
  const duration = Number(info.format?.duration);
  if (!video?.width || !video.height || !(duration > 0)) throw new Stop('input_unreadable');
  const hasAudio = Boolean(info.streams?.some((stream) => stream.codec_type === 'audio'));

  let keep = [{ start: 0, end: duration }];
  if (options.cutSilence && hasAudio) {
    const detect = run('ffmpeg', [
      '-hide_banner',
      '-i',
      source,
      '-af',
      'silencedetect=noise=-35dB:d=0.4',
      '-f',
      'null',
      '-',
    ]);
    if (detect.status) throw new Stop('ffmpeg_failed');
    const spans = keepSpans(silenceSpans(detect.output, duration), duration);
    if (spans.length) keep = spans;
  }
  const tail = options.vertical ? verticalFilter(video.width, video.height) : '';
  let measured;
  if (hasAudio) {
    writeFileSync(at('measure.filter'), measureFilter(keep));
    const measure = run('ffmpeg', [
      '-hide_banner',
      '-y',
      '-i',
      source,
      '-filter_complex_script',
      at('measure.filter'),
      '-map',
      '[m]',
      '-f',
      'null',
      '-',
    ]);
    if (measure.status) throw new Stop('ffmpeg_failed');
    measured = parseLoudness(measure.output);
  }
  const script = cutFilter(keep, hasAudio, tail, loudnormFilter(measured));
  writeFileSync(at('cut.filter'), script);
  const cutName = options.captions ? 'cut.mp4' : 'edited.mp4';
  const encode = run('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    source,
    '-filter_complex_script',
    at('cut.filter'),
    '-map',
    '[vout]',
    ...(hasAudio ? ['-map', '[aout]'] : []),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    ...(hasAudio ? ['-c:a', 'aac', '-b:a', '160k'] : []),
    '-movflags',
    '+faststart',
    at(cutName),
  ]);
  if (encode.status) throw new Stop('ffmpeg_failed');
  const cutDuration = keep.reduce((total, span) => total + span.end - span.start, 0);

  // The audio exists before the model is chosen, because an Arabic transcript uses the medium model
  // and the language is only known once there is audio to listen to.
  const captionsAudio = options.captions && hasAudio ? at('audio.wav') : undefined;
  const captionsAudioRun = captionsAudio
    ? run('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        at('cut.mp4'),
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        captionsAudio,
      ])
    : undefined;
  let captions: CaptionOutcome = { state: 'not_requested' };
  let finalName = cutName;
  if (options.captions) {
    const bin = process.env.MUTE_WHISPER_CPP_BIN ?? '/usr/local/bin/whisper-cli';
    // The image ships the small model; a medium one fetched by mute-whisper-model is found first,
    // so a workspace can choose accuracy over speed without a rebuild.
    const fetchedModel = '/home/node/.local/share/whisper/ggml-medium.bin';
    const shippedModel = '/usr/local/share/whisper/ggml-model.bin';
    const model =
      process.env.MUTE_WHISPER_MODEL ?? (existsSync(fetchedModel) ? fetchedModel : shippedModel);
    const readText = (path: string) => {
      try {
        return readFileSync(path, 'utf8');
      } catch {
        return undefined;
      }
    };
    // Arabic is the product's first language and the shipped small model garbles it (تاريخ comes
    // out تريخ), so Arabic is transcribed with the medium model. It is fetched once, and the line
    // says what is coming and how big it is: an unnamed 1.4 GiB download reads as a hang.
    let activeModel = model;
    if (captionsAudio && model === shippedModel && !process.env.MUTE_WHISPER_MODEL) {
      const spoken =
        language === 'auto' ? spokenLanguage(bin, model, captionsAudio, at('detect')) : language;
      if (spoken === 'ar') {
        console.log(
          'fetching the medium speech model once (about 1,464 MiB) so Arabic is transcribed accurately',
        );
        const fetched = run('/usr/local/bin/mute-whisper-model', ['medium']);
        const path = fetched.stdout.trim().split('\n').pop() ?? '';
        if (fetched.status === 0 && path && existsSync(path)) activeModel = path;
        else
          console.log(
            'the medium speech model could not be fetched, so Arabic is transcribed with the small model',
          );
      }
    }
    const available = availableMemory(readText);
    const decodeFor = (path: string) =>
      existsSync(path) && available !== undefined
        ? chooseDecode(statSync(path).size, available)
        : { beam: 1 };
    let decode = decodeFor(activeModel);
    // A fetch that does not fit the container must leave the run no worse than it was: the small
    // model still transcribes, and the line says which model the transcript came from.
    if ('error' in decode && activeModel !== model) {
      console.log(
        'not enough memory for the medium speech model, so Arabic is transcribed with the small one',
      );
      activeModel = model;
      decode = decodeFor(activeModel);
    }
    if (!hasAudio) captions = { state: 'failed', detail: 'the video has no audio to transcribe' };
    else if (!bin || !model || !existsSync(bin) || !existsSync(model))
      captions = {
        state: 'not_configured',
        detail: 'local transcription (whisper.cpp binary and model) is not set up',
      };
    else if ('error' in decode) captions = { state: 'failed', detail: decode.error };
    else {
      const words = run(bin, [
        '-m',
        activeModel,
        '-f',
        captionsAudio!,
        '-ojf',
        '-of',
        at('whisper'),
        '-ml',
        '1',
        '-sow',
        '-bs',
        String(decode.beam),
        '-bo',
        String(decode.beam),
        '-t',
        String(cpuLimit(readText, availableParallelism())),
        ...(language === 'auto' ? [] : ['-l', language]),
      ]);
      const parsed =
        captionsAudioRun?.status || words.status || !existsSync(at('whisper.json'))
          ? []
          : parseWhisperWords(JSON.parse(readFileSync(at('whisper.json'), 'utf8')));
      if (captionsAudioRun?.status || words.status)
        captions = { state: 'failed', detail: 'transcription exited with an error' };
      else {
        const cues = groupCaptionWords(parsed);
        writeFileSync(
          at('captions.ass'),
          buildAss(cues, {
            width: 1080,
            height: options.vertical ? 1920 : video.height > video.width ? 1920 : 1080,
          }),
        );
        if (options.transcript)
          writeFileSync(at('transcript.txt'), `${parsed.map((word) => word.text).join(' ')}\n`);
        if (cues.length === 0) captions = { state: 'rendered', cues: 0 };
        else {
          const burn = run(
            'ffmpeg',
            [
              '-v',
              'error',
              '-y',
              '-i',
              'cut.mp4',
              '-vf',
              'ass=captions.ass',
              '-c:v',
              'libx264',
              '-preset',
              'veryfast',
              '-crf',
              '20',
              '-pix_fmt',
              'yuv420p',
              '-c:a',
              'copy',
              '-movflags',
              '+faststart',
              'edited.mp4',
            ],
            out,
          );
          if (burn.status)
            captions = { state: 'failed', detail: 'the caption burn exited with an error' };
          else {
            captions = { state: 'rendered', cues: cues.length };
            finalName = 'edited.mp4';
          }
        }
      }
    }
    if (finalName === 'cut.mp4')
      run('ffmpeg', ['-v', 'error', '-y', '-i', 'cut.mp4', '-c', 'copy', 'edited.mp4'], out);
    finalName = 'edited.mp4';
  }

  const decode = run('ffmpeg', ['-v', 'error', '-i', at(finalName), '-f', 'null', '-']);
  const analysis = run('ffmpeg', [
    '-hide_banner',
    '-i',
    at(finalName),
    '-vf',
    'blackdetect=d=0.5,freezedetect=n=0.001:d=1',
    ...(hasAudio ? ['-af', 'ebur128=peak=true'] : []),
    '-f',
    'null',
    '-',
  ]);
  const report = buildQcReport({
    decodeErrors: decode.output,
    filterLog: analysis.output,
    captions,
    captionsRequested: options.captions,
    durationSeconds: Number(cutDuration.toFixed(2)),
    hasAudio,
  });
  writeFileSync(
    at('qc.json'),
    `${JSON.stringify({ ...report, sourceSeconds: duration, outputSeconds: cutDuration, keptSpans: keep.length }, null, 2)}\n`,
  );
  for (const scratch of [
    'cut.mp4',
    'cut.filter',
    'measure.filter',
    'audio.wav',
    'whisper.json',
    'detect.json',
  ])
    rmSync(at(scratch), { force: true });
  console.log(shown(finalName));
  console.log(shown('qc.json'));
  if (existsSync(at('captions.ass'))) console.log(shown('captions.ass'));
  if (existsSync(at('transcript.txt'))) console.log(shown('transcript.txt'));
  finish(
    report.checks
      .filter((check) => check.status === 'fail')
      .map((check) =>
        check.name === 'captions'
          ? (/^(captions_\w+)/.exec(check.detail)?.[1] ?? 'captions_empty')
          : check.name,
      ),
  );
} catch (error) {
  finish([error instanceof Stop ? error.code : 'video_edit_failed']);
}
