import { InvalidMediaException } from './exceptions/media.exceptions';
import {
  parseProbe,
  thumbnailTimestamp,
  type FfprobeOutput,
} from './probe.util';

const videoStream = {
  codec_type: 'video',
  codec_name: 'h264',
  width: 1920,
  height: 1080,
  avg_frame_rate: '30000/1001',
};
const audioStream = { codec_type: 'audio', codec_name: 'aac' };
const format = {
  duration: '125.400000',
  bit_rate: '4500000',
  format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
};

describe('parseProbe', () => {
  it('maps duration and metadata from ffprobe output', () => {
    const result = parseProbe({ format, streams: [videoStream, audioStream] });

    expect(result).toEqual({
      durationSeconds: 125.4,
      metadata: {
        width: 1920,
        height: 1080,
        video_codec: 'h264',
        audio_codec: 'aac',
        format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
        bit_rate: 4500000,
        frame_rate: 29.97,
      },
    });
  });

  it('accepts a video without audio', () => {
    expect(
      parseProbe({ format, streams: [videoStream] }).metadata.audio_codec,
    ).toBeNull();
  });

  it('returns null for unknown frame rate and bit rate', () => {
    const raw: FfprobeOutput = {
      format: { duration: '3' },
      streams: [{ ...videoStream, avg_frame_rate: '0/0' }],
    };

    const { metadata } = parseProbe(raw);

    expect(metadata.frame_rate).toBeNull();
    expect(metadata.bit_rate).toBeNull();
  });

  it('rejects a source without a video stream', () => {
    expect(() => parseProbe({ format, streams: [audioStream] })).toThrow(
      InvalidMediaException,
    );
  });

  it('does not count cover art as a video stream', () => {
    const coverArt = { ...videoStream, disposition: { attached_pic: 1 } };

    expect(() =>
      parseProbe({ format, streams: [audioStream, coverArt] }),
    ).toThrow(InvalidMediaException);
  });

  it('rejects a source without duration', () => {
    expect(() =>
      parseProbe({ format: { format_name: 'mp4' }, streams: [videoStream] }),
    ).toThrow(InvalidMediaException);
  });
});

describe('thumbnailTimestamp', () => {
  it('picks the frame at 10% of the duration', () => {
    expect(thumbnailTimestamp(120)).toBe(12);
    expect(thumbnailTimestamp(2)).toBe(0.2);
  });

  it('uses the first frame for clips shorter than one second', () => {
    expect(thumbnailTimestamp(0.5)).toBe(0);
  });
});
