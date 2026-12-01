import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { Video, type VideoMetadata } from './entities/video.entity';
import {
  ChannelNotFoundException,
  UploadIncompleteException,
  UploadNotInProgressException,
  VideoFileTooLargeException,
  VideoNotFoundException,
  VideoNotReadyException,
} from './exceptions/video.exceptions';
import { generatePublicId } from './public-id.util';
import { resolveDraftTitle } from './video-title.util';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
  VIDEO_STATUS,
  videoSourceKey,
} from './videos.constants';
import type {
  ProcessVideoJobData,
  UploadSession,
  VideoDetails,
  VideoUpload,
} from './videos.types';

const PUBLIC_ID_COLUMN = 'public_id';
const MAX_PUBLIC_ID_ATTEMPTS = 5;
const ONE_DAY_SECONDS = 86400;
const ONE_WEEK_SECONDS = 604800;
const PROCESSING_ERROR_MAX_LENGTH = 1000;

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly processingQueue: Queue<ProcessVideoJobData>,
  ) {}

  /**
   * Pre-registers the video as a draft and opens the multipart upload
   * (phase-03-videos/TD-04, TD-05, TD-06). The file bytes never reach the API:
   * the client PUTs each part straight to the storage.
   */
  async initiateUpload(
    userId: string,
    dto: InitiateUploadDto,
  ): Promise<VideoUpload> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      throw new ChannelNotFoundException();
    }
    if (dto.size_bytes > this.config.uploadMaxSizeBytes) {
      throw new VideoFileTooLargeException();
    }

    const id = randomUUID();
    const sourceKey = videoSourceKey(id);
    const partSizeBytes = this.config.uploadPartSizeBytes;
    const partCount = Math.ceil(dto.size_bytes / partSizeBytes);
    const uploadId = await this.storageService.createMultipartUpload(
      sourceKey,
      dto.content_type,
    );

    let video: Video;
    try {
      video = await this.insertDraft(
        this.videoRepository.create({
          id,
          channel_id: channel.id,
          title: resolveDraftTitle(dto.filename, dto.title),
          original_filename: dto.filename,
          content_type: dto.content_type,
          size_bytes: dto.size_bytes,
          status: VIDEO_STATUS.DRAFT,
          source_key: sourceKey,
          upload_id: uploadId,
          part_size_bytes: partSizeBytes,
          part_count: partCount,
        }),
      );
    } catch (error) {
      // Compensation: no draft row means nobody can resume or complete it.
      await this.storageService.abortMultipartUpload(sourceKey, uploadId);
      throw error;
    }

    const partNumbers = Array.from({ length: partCount }, (_, i) => i + 1);
    return { video, upload: await this.signParts(video, partNumbers) };
  }

  /**
   * Resume (phase-03-videos/TD-04): lists the parts the storage already has
   * and signs fresh URLs only for the missing ones.
   */
  async getUploadStatus(
    userId: string,
    publicId: string,
  ): Promise<VideoUpload> {
    const video = await this.findOwnedByPublicId(userId, publicId);
    if (video.status !== VIDEO_STATUS.DRAFT) {
      throw new UploadNotInProgressException();
    }

    const uploadedParts = await this.storageService.listParts(
      video.source_key,
      video.upload_id!,
    );
    const received = new Set(uploadedParts.map((p) => p.partNumber));
    const missing = Array.from(
      { length: video.part_count },
      (_, i) => i + 1,
    ).filter((n) => !received.has(n));

    const upload = await this.signParts(video, missing);
    return { video, upload: { ...upload, uploadedParts } };
  }

  /**
   * Closes the multipart upload, moves the video to `processing` and only
   * then publishes the processing job (phase-03-videos/TD-11, TD-12).
   * Idempotent while the video is `processing`: the job id is the video id,
   * so a retried call never creates a second job.
   */
  async completeUpload(userId: string, publicId: string): Promise<Video> {
    const video = await this.findOwnedByPublicId(userId, publicId);

    if (video.status === VIDEO_STATUS.PROCESSING) {
      await this.enqueueProcessing(video.id);
      return video;
    }
    if (video.status !== VIDEO_STATUS.DRAFT) {
      throw new UploadNotInProgressException();
    }

    const parts = await this.storageService.listParts(
      video.source_key,
      video.upload_id!,
    );
    const receivedBytes = parts.reduce((sum, p) => sum + p.sizeBytes, 0);
    const hasEveryPart =
      parts.length === video.part_count &&
      parts.every((p, i) => p.partNumber === i + 1);
    if (!hasEveryPart || receivedBytes !== video.size_bytes) {
      throw new UploadIncompleteException();
    }

    await this.storageService.completeMultipartUpload(
      video.source_key,
      video.upload_id!,
      parts,
    );
    const stored = await this.storageService.headObject(video.source_key);
    if (stored?.sizeBytes !== video.size_bytes) {
      throw new Error(
        `Stored object ${video.source_key} has ${stored?.sizeBytes ?? 'no'} bytes, expected ${video.size_bytes}`,
      );
    }

    const { affected } = await this.videoRepository.update(
      { id: video.id, status: VIDEO_STATUS.DRAFT },
      { status: VIDEO_STATUS.PROCESSING, upload_id: null },
    );
    if (!affected) {
      // A concurrent completion won the transition; behave idempotently.
      return this.completeUpload(userId, publicId);
    }

    await this.enqueueProcessing(video.id);
    return { ...video, status: VIDEO_STATUS.PROCESSING, upload_id: null };
  }

  /** The video behind the unique URL, for its owner (phase-03-videos/TD-13). */
  async getDetails(userId: string, publicId: string): Promise<VideoDetails> {
    const video = await this.findOwnedByPublicId(userId, publicId);
    const thumbnailUrl = video.thumbnail_key
      ? await this.storageService.presignGetObject(video.thumbnail_key, {
          expiresIn: this.config.streamUrlExpirationSeconds,
          audience: 'public',
        })
      : null;
    return { video, thumbnailUrl };
  }

  /**
   * Streaming (phase-03-videos/TD-10): a short-lived URL the client reads
   * with Range requests; the storage answers 206 Partial Content.
   */
  async getStreamUrl(userId: string, publicId: string): Promise<string> {
    const video = await this.findReadyByPublicId(userId, publicId);
    return this.storageService.presignGetObject(video.source_key, {
      expiresIn: this.config.streamUrlExpirationSeconds,
      audience: 'public',
    });
  }

  /** Download of the original file under its original name. */
  async getDownloadUrl(userId: string, publicId: string): Promise<string> {
    const video = await this.findReadyByPublicId(userId, publicId);
    return this.storageService.presignGetObject(video.source_key, {
      expiresIn: this.config.streamUrlExpirationSeconds,
      audience: 'public',
      downloadFilename: video.original_filename,
    });
  }

  /** Used by the worker: any channel, may return null. */
  async findForProcessing(videoId: string): Promise<Video | null> {
    return this.videoRepository.findOne({ where: { id: videoId } });
  }

  /**
   * `processing → ready` (phase-03-videos/TD-11). Conditional, so a duplicate
   * delivery cannot overwrite a finished video. Returns whether it applied.
   */
  async markReady(
    videoId: string,
    result: {
      durationSeconds: number;
      metadata: VideoMetadata;
      thumbnailKey: string;
    },
  ): Promise<boolean> {
    const { affected } = await this.videoRepository.update(
      { id: videoId, status: VIDEO_STATUS.PROCESSING },
      {
        status: VIDEO_STATUS.READY,
        duration_seconds: result.durationSeconds,
        metadata: result.metadata,
        thumbnail_key: result.thumbnailKey,
        processing_error: null,
      },
    );
    return Boolean(affected);
  }

  /** `processing → failed` with the reason (phase-03-videos/TD-11). */
  async markFailed(videoId: string, message: string): Promise<boolean> {
    const { affected } = await this.videoRepository.update(
      { id: videoId, status: VIDEO_STATUS.PROCESSING },
      {
        status: VIDEO_STATUS.FAILED,
        processing_error: message.slice(0, PROCESSING_ERROR_MAX_LENGTH),
      },
    );
    return Boolean(affected);
  }

  /** Owner-only lookup (phase-03-videos/TD-13): other channels get 404. */
  private async findOwnedByPublicId(
    userId: string,
    publicId: string,
  ): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { public_id: publicId, channel: { user_id: userId } },
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  private async findReadyByPublicId(
    userId: string,
    publicId: string,
  ): Promise<Video> {
    const video = await this.findOwnedByPublicId(userId, publicId);
    if (video.status !== VIDEO_STATUS.READY) {
      throw new VideoNotReadyException();
    }
    return video;
  }

  private async enqueueProcessing(videoId: string): Promise<void> {
    await this.processingQueue.add(
      PROCESS_VIDEO_JOB,
      { videoId },
      {
        jobId: videoId,
        attempts: this.config.processingAttempts,
        backoff: {
          type: 'exponential',
          delay: this.config.processingBackoffMs,
        },
        removeOnComplete: { age: ONE_DAY_SECONDS },
        removeOnFail: { age: ONE_WEEK_SECONDS },
      },
    );
  }

  /** Inserts the draft, regenerating `public_id` on the (rare) collision. */
  private async insertDraft(draft: Video): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.videoRepository.save({
          ...draft,
          public_id: generatePublicId(),
        });
      } catch (error) {
        const retryable =
          isPgUniqueViolationOnColumn(error, PUBLIC_ID_COLUMN) &&
          attempt < MAX_PUBLIC_ID_ATTEMPTS;
        if (!retryable) throw error;
      }
    }
  }

  private async signParts(
    video: Video,
    partNumbers: number[],
  ): Promise<UploadSession> {
    const expiresIn = this.config.uploadUrlExpirationSeconds;
    const parts = await this.storageService.presignUploadParts(
      video.source_key,
      video.upload_id!,
      partNumbers,
      expiresIn,
    );
    return {
      partSizeBytes: video.part_size_bytes,
      partCount: video.part_count,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      parts,
    };
  }
}
