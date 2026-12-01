import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  createAudioOnlyFixture,
  createNotMediaFixture,
  createVideoFixture,
  VIDEO_FIXTURE,
} from '../test/video-fixture';
import {
  InvalidMediaException,
  MediaToolException,
} from './exceptions/media.exceptions';
import { FfmpegService } from './ffmpeg.service';
import { parseProbe } from './probe.util';

/** Reads width/height from a baseline JPEG SOF0/SOF2 marker. */
function jpegSize(path: string): { width: number; height: number } {
  const buf = readFileSync(path);
  let offset = 2;
  while (offset < buf.length) {
    const marker = buf.readUInt16BE(offset);
    const length = buf.readUInt16BE(offset + 2);
    if (marker === 0xffc0 || marker === 0xffc2) {
      return {
        height: buf.readUInt16BE(offset + 5),
        width: buf.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  throw new Error('not a JPEG');
}

describe('FfmpegService (integration — real FFmpeg)', () => {
  const ffmpeg = new FfmpegService();
  let fixture: string;

  beforeAll(async () => {
    fixture = await createVideoFixture();
  }, 60000);

  it('probes the fixture: duration, resolution and codecs', async () => {
    const result = parseProbe(await ffmpeg.probe(fixture));

    expect(result.durationSeconds).toBeCloseTo(
      VIDEO_FIXTURE.durationSeconds,
      0,
    );
    expect(result.metadata).toMatchObject({
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      frame_rate: 25,
    });
  });

  it('extracts one frame as a 1280px-wide JPEG', async () => {
    const out = join(tmpdir(), `thumb-${randomUUID()}.jpg`);
    try {
      await ffmpeg.extractFrame(fixture, 0.2, out);

      expect(existsSync(out)).toBe(true);
      expect(jpegSize(out)).toEqual({ width: 1280, height: 960 });
    } finally {
      rmSync(out, { force: true });
    }
  });

  it('rejects a file that is not media with MediaToolException', async () => {
    await expect(ffmpeg.probe(createNotMediaFixture())).rejects.toBeInstanceOf(
      MediaToolException,
    );
  });

  it('flags an audio-only file as invalid media', async () => {
    const audioOnly = await createAudioOnlyFixture();

    const raw = await ffmpeg.probe(audioOnly);

    expect(() => parseProbe(raw)).toThrow(InvalidMediaException);
  });
});
