import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, UnrecoverableError } from 'bullmq';
import { VIDEO_PROCESSING_QUEUE } from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import type { ProcessVideoJobData } from '../videos/videos.types';
import { InvalidMediaException } from './exceptions/media.exceptions';
import {
  type ProcessOutcome,
  VideoProcessingService,
} from './video-processing.service';

/**
 * Consumer of `process-video` (### Events/Messages). Applies the failure
 * policy of phase-03-videos/TD-11:
 * - invalid media → `failed` immediately, no retries (UnrecoverableError);
 * - any other error → rethrown so BullMQ retries with backoff; the video is
 *   only marked `failed` when the last attempt fails.
 * Only `WorkerModule` provides this class — the API never consumes jobs.
 */
@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessingProcessor.name);

  constructor(
    private readonly videoProcessingService: VideoProcessingService,
    private readonly videosService: VideosService,
  ) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<ProcessOutcome> {
    const { videoId } = job.data;
    try {
      return await this.videoProcessingService.process(videoId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      if (error instanceof InvalidMediaException) {
        await this.videosService.markFailed(videoId, message);
        this.logger.warn(`Video ${videoId} failed permanently: ${message}`);
        throw new UnrecoverableError(message);
      }

      const attempts = job.opts.attempts ?? 1;
      const isLastAttempt = job.attemptsMade + 1 >= attempts;
      if (isLastAttempt) {
        await this.videosService.markFailed(videoId, message);
      }
      this.logger.warn(
        `Video ${videoId} attempt ${job.attemptsMade + 1}/${attempts} failed: ${message}`,
      );
      throw error;
    }
  }
}
