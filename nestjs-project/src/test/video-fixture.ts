import { execFile } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const dir = tmpdir();

/**
 * Small real media files generated with FFmpeg lavfi sources
 * (phase-03-videos/TD-15), cached per container.
 */
export const VIDEO_FIXTURE = {
  durationSeconds: 2,
  width: 320,
  height: 240,
};

/** 2 s, 320x240, 25 fps, h264 + aac MP4. */
export async function createVideoFixture(): Promise<string> {
  const path = join(dir, 'streamtube-fixture-320x240-2s.mp4');
  if (!existsSync(path)) {
    await run('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=2:size=320x240:rate=25',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-shortest',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      '-y',
      path,
    ]);
  }
  return path;
}

/** 2 s AAC audio only — a valid media file without a video stream. */
export async function createAudioOnlyFixture(): Promise<string> {
  const path = join(dir, 'streamtube-fixture-audio-only.m4a');
  if (!existsSync(path)) {
    await run('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-c:a',
      'aac',
      '-y',
      path,
    ]);
  }
  return path;
}

/** A text file with a video extension. */
export function createNotMediaFixture(): string {
  const path = join(dir, 'streamtube-fixture-not-media.mp4');
  writeFileSync(path, 'this is not a video file');
  return path;
}

/**
 * 2 s, 640x360 random-noise video (barely compressible): between 5 and
 * 10 MiB, so it is uploaded in exactly two 5 MiB multipart parts in tests.
 */
export async function createTwoPartVideoFixture(): Promise<string> {
  const path = join(dir, 'streamtube-fixture-noise-2s.mp4');
  if (!existsSync(path)) {
    await run('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'nullsrc=s=640x360:r=25:d=2,geq=random(1)*255:128:128',
      '-f',
      'lavfi',
      '-i',
      'sine=duration=2',
      '-shortest',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '10',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      '-y',
      path,
    ]);
  }
  return path;
}
