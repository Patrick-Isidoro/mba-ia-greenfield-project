import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { VIDEO_STATUS, videoThumbnailKey } from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { FfmpegService } from './ffmpeg.service';
import { parseProbe, thumbnailTimestamp } from './probe.util';

export type ProcessOutcome = 'processed' | 'skipped';

/**
 * Processes one uploaded video (phase-03-videos/TD-08): reads the source from
 * the storage through an internal presigned URL, extracts duration/metadata,
 * renders the thumbnail and marks the video ready.
 */
@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
    private readonly ffmpegService: FfmpegService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async process(videoId: string): Promise<ProcessOutcome> {
    const video = await this.videosService.findForProcessing(videoId);
    if (video?.status !== VIDEO_STATUS.PROCESSING) {
      // At-least-once delivery: a duplicate job for a finished video is a no-op.
      this.logger.warn(
        `Skipping video ${videoId}: status ${video?.status ?? 'missing'}`,
      );
      return 'skipped';
    }

    const sourceUrl = await this.storageService.presignGetObject(
      video.source_key,
      {
        expiresIn: this.config.streamUrlExpirationSeconds,
        audience: 'internal',
      },
    );
    const { durationSeconds, metadata } = parseProbe(
      await this.ffmpegService.probe(sourceUrl),
    );

    const thumbnailPath = join(tmpdir(), `${video.id}-${randomUUID()}.jpg`);
    try {
      await this.ffmpegService.extractFrame(
        sourceUrl,
        thumbnailTimestamp(durationSeconds),
        thumbnailPath,
      );
      const thumbnail = await readFile(thumbnailPath);
      const thumbnailKey = videoThumbnailKey(video.id);
      await this.storageService.putObject(
        thumbnailKey,
        thumbnail,
        'image/jpeg',
        thumbnail.length,
      );
      await this.videosService.markReady(video.id, {
        durationSeconds,
        metadata,
        thumbnailKey,
      });
    } finally {
      await rm(thumbnailPath, { force: true });
    }

    this.logger.log(`Video ${video.id} ready (${durationSeconds}s)`);
    return 'processed';
  }
}
