#!/usr/bin/env node
/**
 * explainer-video · core/render/render-video.mjs
 * Deterministic frame-by-frame headless renderer -> H.264 MP4, Animated WebP preview, and WebP poster.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { startStaticServer, REPO_ROOT, isDirectCliRun, resolvePythonBin } from './server.mjs';
import { launchHeadlessBrowser, resolveTargetUrl } from './browser.mjs';

// Frames captured against frames reused, so a caller can print what the reuse actually saved.
let renderStats = null;

export const lastRenderStats = () => renderStats;

export async function renderExplainer({
  target,
  aspect = '16:9',
  fps = 30,
  captureFormat = 'jpeg',
  reuseStaticFrames = false,
  captureQuality = 95,
  duration = null,
  startTime = 0,
  scale = 1,
  outMp4 = null,
  outWebp = null,
  webpFps = 15,
  webpWidth = 640,
  webpDuration = 5.0,
  webpTrailer = false,
  outPoster = null,
  posterTime = null,
  posterWidth = 960,
  audioPath = null,
  browserInstance = null,
} = {}) {
  renderStats = null;
  const resolved = resolveTargetUrl(target, '', REPO_ROOT);
  const srv = await startStaticServer({ rootDir: REPO_ROOT, extraMount: resolved.extraMount });
  const ownBrowser = !browserInstance;
  const browser = browserInstance || (await launchHeadlessBrowser());

  const normAspect = aspect.replace('x', ':') === '9:16' ? '9:16' : '16:9';
  const baseW = normAspect === '9:16' ? 1080 : 1920;
  const baseH = normAspect === '9:16' ? 1920 : 1080;
  const viewW = Math.round(baseW * scale);
  const viewH = Math.round(baseH * scale);

  try {
    const context = await browser.newContext({
      viewport: { width: baseW, height: baseH },
      deviceScaleFactor: scale,
    });
    const page = await context.newPage();
    const extraQ = resolved.extraQuery ? `&${resolved.extraQuery}` : '';
    const fullUrl = `${srv.baseUrl}${resolved.urlPath}?aspect=${encodeURIComponent(normAspect)}&capture=1${extraQ}`;
    await page.goto(fullUrl, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForFunction(
      () => window.READY === true && typeof window.seekTo === 'function',
      null,
      {
        timeout: 15000,
      },
    );

    const pageMeta = await page.evaluate(() => ({
      duration: window.DUR || (window.EXPLAINER_META && window.EXPLAINER_META.duration) || 12,
      id: (window.EXPLAINER_META && window.EXPLAINER_META.id) || 'explainer',
      title: (window.EXPLAINER_META && window.EXPLAINER_META.title) || '',
    }));

    const totalDur = duration !== null ? Number(duration) : Number(pageMeta.duration) - startTime;

    // 1. Capture Poster if requested
    if (outPoster) {
      fs.mkdirSync(path.dirname(path.resolve(outPoster)), { recursive: true });
      const pTime =
        posterTime !== null ? Number(posterTime) : Math.min(pageMeta.duration * 0.42, 4.2);
      await page.evaluate((t) => window.seekTo(t), pTime);
      const pngBuf = await page.screenshot({ type: 'png' });
      const tmpPng = path.join(
        os.tmpdir(),
        `poster-${Date.now()}-${Math.random().toString(36).slice(2)}.png`,
      );
      fs.writeFileSync(tmpPng, pngBuf);
      convertPngToWebp(tmpPng, path.resolve(outPoster), posterWidth);
      fs.unlinkSync(tmpPng);
    }

    // 2. Capture Animated WebP preview if requested
    if (outWebp) {
      fs.mkdirSync(path.dirname(path.resolve(outWebp)), { recursive: true });
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-webp-'));
      if (webpTrailer && pageMeta.duration >= 14) {
        // Multi-Act Highlight Trailer: sample 3 distinct shots (16%, 50%, 82% of film) so cards show full multi-shot variety!
        const d = pageMeta.duration;
        const shotDur = webpDuration / 3;
        const anchors = [Math.max(0.8, d * 0.14), d * 0.46, Math.min(d - shotDur - 0.3, d * 0.78)];
        const framesPerShot = Math.max(6, Math.round(shotDur * webpFps));
        let frameIdx = 0;
        for (const anchor of anchors) {
          for (let s = 0; s < framesPerShot; s++) {
            const t = clampTime(anchor + s / webpFps, 0, d - 0.05);
            await page.evaluate((sec) => window.seekTo(sec), t);
            const jpg = await page.screenshot({ type: 'jpeg', quality: 88 });
            fs.writeFileSync(
              path.join(tmpDir, `f_${String(frameIdx++).padStart(4, '0')}.jpg`),
              jpg,
            );
          }
        }
      } else {
        const clipDur = Math.min(webpDuration, pageMeta.duration - startTime);
        const frameCount = Math.max(8, Math.round(clipDur * webpFps));
        for (let i = 0; i < frameCount; i++) {
          const t = startTime + i / webpFps;
          await page.evaluate((sec) => window.seekTo(sec), t);
          const jpg = await page.screenshot({ type: 'jpeg', quality: 88 });
          fs.writeFileSync(path.join(tmpDir, `f_${String(i).padStart(4, '0')}.jpg`), jpg);
        }
      }
      assembleAnimatedWebp(tmpDir, path.resolve(outWebp), webpFps, webpWidth);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // 3. Render Full H.264 MP4 Video if requested
    if (outMp4) {
      const absOut = path.resolve(outMp4);
      fs.mkdirSync(path.dirname(absOut), { recursive: true });
      const totalFrames = Math.max(1, Math.round(totalDur * fps));

      const tmpSilent = audioPath ? `${absOut}.silent.mp4` : absOut;
      const ffArgs = [
        '-y',
        '-f',
        'image2pipe',
        '-vcodec',
        captureFormat === 'png' ? 'png' : 'mjpeg',
        '-framerate',
        String(fps),
        '-i',
        '-',
      ];
      if (viewW % 2 !== 0 || viewH % 2 !== 0) {
        ffArgs.push('-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2');
      }
      ffArgs.push(
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        tmpSilent,
      );

      await new Promise((resolve, reject) => {
        const ff = spawn('ffmpeg', ffArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
        let errLog = '';
        ff.stderr.on('data', (d) => (errLog += d.toString()));
        ff.on('error', reject);
        ff.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`FFmpeg exited with code ${code}: ${errLog.slice(-500)}`));
        });

        (async () => {
          let lastThumb = null;
          let lastBuf = null;
          let captured = 0;
          let reused = 0;
          try {
            for (let f = 0; f < totalFrames; f++) {
              const t = startTime + f / fps;
              await page.evaluate((sec) => window.seekTo(sec), t);
              // A frame that draws exactly what the last one drew does not need a second capture.
              // The check is a 16x16 thumbnail hash: a drawImage and 256 pixels instead of a full
              // Screenshot, so it only pays for itself when frames actually repeat.
              const thumb = !reuseStaticFrames
                ? null
                : await page.evaluate(() => {
                    const canvases = Array.from(document.querySelectorAll('canvas'));
                    const canvas = canvases.sort(
                      (a, b) => b.width * b.height - a.width * a.height,
                    )[0];
                    if (!canvas) return null;
                    const small = document.createElement('canvas');
                    small.width = 16;
                    small.height = 16;
                    const ctx = small.getContext('2d');
                    ctx.drawImage(canvas, 0, 0, 16, 16);
                    const data = ctx.getImageData(0, 0, 16, 16).data;
                    let hash = 0;
                    for (let i = 0; i < data.length; i += 4) {
                      hash = (hash * 31 + data[i] + data[i + 1] * 3 + data[i + 2] * 7) | 0;
                    }
                    return hash;
                  });
              // JPEG q95 unless a lossless master is asked for: the screenshot is what a frame
              // Costs, not the scene draw, so the format is the lever and q95 keeps small text clean.
              // Canvas capture reads the drawing buffer directly instead of asking the browser to
              // Compose and encode the page, so it skips the compositor step a screenshot pays for.
              if (thumb !== null && thumb === lastThumb && lastBuf) {
                reused += 1;
                if (!ff.stdin.write(lastBuf)) {
                  await new Promise((r) => ff.stdin.once('drain', r));
                }
                continue;
              }
              const buf =
                captureFormat === 'canvas'
                  ? await page
                      .evaluate((q) => {
                        const canvases = Array.from(document.querySelectorAll('canvas'));
                        const canvas = canvases.sort(
                          (a, b) => b.width * b.height - a.width * a.height,
                        )[0];
                        return canvas ? canvas.toDataURL('image/jpeg', q) : null;
                      }, captureQuality / 100)
                      .then((url) => Buffer.from(url.split(',')[1], 'base64'))
                  : captureFormat === 'png'
                    ? await page.screenshot({ type: 'png' })
                    : await page.screenshot({ type: 'jpeg', quality: captureQuality });
              captured += 1;
              lastThumb = thumb;
              lastBuf = buf;
              if (!ff.stdin.write(buf)) {
                await new Promise((r) => ff.stdin.once('drain', r));
              }
            }
            renderStats = { frames: totalFrames, captured, reused };
            ff.stdin.end();
          } catch (e) {
            ff.kill('SIGKILL');
            reject(e);
          }
        })();
      });

      if (audioPath && fs.existsSync(audioPath)) {
        execFileSync(
          'ffmpeg',
          [
            '-y',
            '-i',
            tmpSilent,
            '-i',
            path.resolve(audioPath),
            '-c:v',
            'copy',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-shortest',
            '-movflags',
            '+faststart',
            absOut,
          ],
          { stdio: 'ignore' },
        );
        fs.unlinkSync(tmpSilent);
      }
    }

    await context.close();
    return { meta: pageMeta, aspect: normAspect, outMp4, outWebp, outPoster };
  } finally {
    if (ownBrowser) await browser.close();
    await srv.close();
  }
}

function clampTime(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function convertPngToWebp(inPng, outWebp, targetWidth) {
  const py = `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB")
tw = int(sys.argv[3])
if tw > 0 and im.width != tw:
    th = round(im.height * (tw / im.width))
    im = im.resize((tw, th), Image.Resampling.LANCZOS)
im.save(sys.argv[2], format="WEBP", quality=88, method=4)
`;
  execFileSync(resolvePythonBin({ imaging: true }), [
    '-c',
    py,
    inPng,
    outWebp,
    String(targetWidth),
  ]);
}

function assembleAnimatedWebp(framesDir, outWebp, fps, targetWidth) {
  const py = `
import glob, os, sys
from PIL import Image
files = sorted(glob.glob(os.path.join(sys.argv[1], "f_*.jpg")))
tw = int(sys.argv[4])
frames = []
for f in files:
    im = Image.open(f).convert("RGB")
    if tw > 0 and im.width != tw:
        th = round(im.height * (tw / im.width))
        im = im.resize((tw, th), Image.Resampling.LANCZOS)
    frames.append(im)
dur_ms = max(20, round(1000.0 / float(sys.argv[3])))
frames[0].save(
    sys.argv[2],
    format="WEBP",
    save_all=True,
    append_images=frames[1:],
    duration=dur_ms,
    loop=0,
    quality=78,
    method=3,
)
`;
  execFileSync(resolvePythonBin({ imaging: true }), [
    '-c',
    py,
    framesDir,
    outWebp,
    String(fps),
    String(targetWidth),
  ]);
}

// CLI entrypoint
if (isDirectCliRun(import.meta.url)) {
  const args = process.argv.slice(2);
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    console.log(`Usage: node core/render/render-video.mjs <style-or-html> [options]
Options:
  --aspect <16:9|9:16>    Canvas aspect ratio (default: 16:9)
  --fps <number>          Video frame rate (default: 30)
  --duration <sec>        Override render duration in seconds
  --scale <number>        Viewport scale factor (default: 1)
  --out <path.mp4>        Output MP4 file path
  --webp <path.webp>      Output looping animated WebP preview path
  --webp-width <px>       Animated WebP width (default: 640)
  --webp-dur <sec>        Animated WebP duration (default: 5.0)
  --poster <path.webp>    Output static WebP poster path
  --poster-time <sec>     Timestamp for poster frame
  --reuse-static          Reuse the previous frame when the 16x16 thumbnail hash is unchanged
  --capture <jpeg|png|canvas>
                          Frame capture (default: jpeg; png is the lossless master, canvas reads
                          The drawing buffer directly and skips the page compositor)
  --quality <1-100>       JPEG capture quality (default: 95)
  --audio <path.wav>      Optional audio track to mux into MP4`);
    process.exit(0);
  }

  const getOpt = (flag, def = null) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : def;
  };

  const target = args[0];
  const outMp4 = getOpt('--out');
  const outWebp = getOpt('--webp');
  const outPoster = getOpt('--poster');

  renderExplainer({
    target,
    aspect: getOpt('--aspect', '16:9'),
    fps: Number(getOpt('--fps', '30')),
    duration: getOpt('--duration') ? Number(getOpt('--duration')) : null,
    scale: Number(getOpt('--scale', '1')),
    captureFormat: getOpt('--capture', 'jpeg'),
    captureQuality: Number(getOpt('--quality', '95')),
    outMp4,
    outWebp,
    webpWidth: Number(getOpt('--webp-width', '640')),
    webpDuration: Number(getOpt('--webp-dur', '5.0')),
    outPoster,
    posterTime: getOpt('--poster-time') ? Number(getOpt('--poster-time')) : null,
    audioPath: getOpt('--audio'),
  })
    .then((res) => {
      console.log(
        JSON.stringify({
          ok: true,
          id: res.meta.id,
          aspect: res.aspect,
          outMp4,
          outWebp,
          outPoster,
          framesCaptured: renderStats?.captured ?? null,
          framesReused: renderStats?.reused ?? null,
        }),
      );
    })
    .catch((err) => {
      console.error('Render failed:', err.message);
      process.exit(1);
    });
}
