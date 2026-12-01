import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { Video } from './entities/video.entity';
import {
  ChannelNotFoundException,
  VideoFileTooLargeException,
} from './exceptions/video.exceptions';
import { generatePublicId } from './public-id.util';
import { resolveDraftTitle } from './video-title.util';
import { VIDEO_STATUS, videoSourceKey } from './videos.constants';
import type { UploadSession, VideoUpload } from './videos.types';

const PUBLIC_ID_COLUMN = 'public_id';
const MAX_PUBLIC_ID_ATTEMPTS = 5;

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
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
