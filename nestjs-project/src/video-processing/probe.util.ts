import type { VideoMetadata } from '../videos/entities/video.entity';
import { InvalidMediaException } from './exceptions/media.exceptions';
import { THUMBNAIL_POSITION_RATIO } from './video-processing.constants';

/** Subset of `ffprobe -print_format json -show_format -show_streams`. */
export interface FfprobeOutput {
  format?: {
    duration?: string;
    bit_rate?: string;
    format_name?: string;
  };
  streams?: {
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    disposition?: { attached_pic?: number };
  }[];
}

export interface ProbeResult {
  durationSeconds: number;
  metadata: VideoMetadata;
}

function toNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** `"30000/1001"` → 29.97; `"0/0"` (unknown) → null. */
function parseFrameRate(value: string | undefined): number | null {
  if (!value) return null;
  const [num, den] = value.split('/').map(Number);
  if (!den || !Number.isFinite(num) || !Number.isFinite(den)) return null;
  return Math.round((num / den) * 100) / 100;
}

/**
 * Maps ffprobe output to the video row fields (### Data Model). A source with
 * no real video stream (cover art does not count) or no duration is invalid.
 */
export function parseProbe(raw: FfprobeOutput): ProbeResult {
  const streams = raw.streams ?? [];
  const video = streams.find(
    (s) => s.codec_type === 'video' && !s.disposition?.attached_pic,
  );
  if (!video) {
    throw new InvalidMediaException('no video stream');
  }
  const durationSeconds = toNumber(raw.format?.duration);
  if (durationSeconds === null || durationSeconds <= 0) {
    throw new InvalidMediaException('unknown duration');
  }
  const audio = streams.find((s) => s.codec_type === 'audio');

  return {
    durationSeconds,
    metadata: {
      width: video.width ?? null,
      height: video.height ?? null,
      video_codec: video.codec_name ?? null,
      audio_codec: audio?.codec_name ?? null,
      format_name: raw.format?.format_name ?? null,
      bit_rate: toNumber(raw.format?.bit_rate),
      frame_rate: parseFrameRate(video.avg_frame_rate),
    },
  };
}

/** Frame at 10% of the duration, avoiding black intro frames; 0 below 1 s. */
export function thumbnailTimestamp(durationSeconds: number): number {
  if (durationSeconds < 1) return 0;
  return Math.round(durationSeconds * THUMBNAIL_POSITION_RATIO * 1000) / 1000;
}
