import { randomBytes } from 'node:crypto';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { ChannelsModule } from '../channels/channels.module';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { putToPresignedUrl } from '../test/presigned-upload';
import { ALL_ENTITIES } from '../test/test-entities';
import { createUserWithChannel, createVideoRow } from '../test/video-test-data';
import { Video } from './entities/video.entity';
import {
  UploadIncompleteException,
  UploadNotInProgressException,
  VideoFileTooLargeException,
  VideoNotFoundException,
  VideoNotReadyException,
} from './exceptions/video.exceptions';
import { VIDEO_PROCESSING_QUEUE } from './videos.constants';
import type { VideoUpload } from './videos.types';
import { VideosService } from './videos.service';

const MIB = 1024 * 1024;

describe('VideosService (integration — DB + MinIO + Redis)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let queue: Queue;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig, queueConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        TypeOrmModule.forFeature([Video]),
        BullModule.forRoot({
          connection: { host: queueConfig().host, port: queueConfig().port },
          prefix: queueConfig().prefix,
        }),
        BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE }),
        ChannelsModule,
        StorageModule,
      ],
      providers: [VideosService],
    }).compile();
    service = module.get(VideosService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  }, 30000);

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
  });

  const PART = 5 * MIB; // UPLOAD_PART_SIZE_BYTES in tests

  async function startTwoPartUpload(userId: string): Promise<{
    started: VideoUpload;
    file: Buffer;
  }> {
    const file = randomBytes(PART + 4096);
    const started = await service.initiateUpload(userId, {
      filename: 'two-parts.mp4',
      size_bytes: file.length,
      content_type: 'video/mp4',
    });
    return { started, file };
  }

  async function sendPart(
    started: VideoUpload,
    file: Buffer,
    partNumber: number,
  ): Promise<void> {
    const url = started.upload.parts.find(
      (p) => p.partNumber === partNumber,
    )!.url;
    const chunk = file.subarray((partNumber - 1) * PART, partNumber * PART);
    const res = await putToPresignedUrl(url, chunk);
    expect(res.status).toBe(200);
  }

  describe('initiateUpload', () => {
    it('persists a draft with an open multipart upload whose part URLs the storage accepts', async () => {
      const { user, channel } = await createUserWithChannel(dataSource);
      const partSize = 5 * MIB; // UPLOAD_PART_SIZE_BYTES in tests
      const file = randomBytes(partSize + 1000);

      const { video, upload } = await service.initiateUpload(user.id, {
        filename: 'holiday.mp4',
        size_bytes: file.length,
        content_type: 'video/mp4',
      });

      const row = await videoRepository.findOneByOrFail({ id: video.id });
      expect(row).toMatchObject({
        channel_id: channel.id,
        status: 'draft',
        title: 'holiday',
        size_bytes: file.length,
        part_size_bytes: partSize,
        part_count: 2,
        source_key: `videos/${video.id}/source`,
      });
      expect(row.upload_id).toEqual(expect.any(String));
      expect(upload.parts).toHaveLength(2);

      const put1 = await putToPresignedUrl(
        upload.parts[0].url,
        file.subarray(0, partSize),
      );
      const put2 = await putToPresignedUrl(
        upload.parts[1].url,
        file.subarray(partSize),
      );
      expect([put1.status, put2.status]).toEqual([200, 200]);

      const parts = await storage.listParts(row.source_key, row.upload_id!);
      expect(parts.map((p) => p.sizeBytes)).toEqual([partSize, 1000]);
      await storage.abortMultipartUpload(row.source_key, row.upload_id!);
    });

    it('gives each draft a distinct 11-character public id', async () => {
      const { user } = await createUserWithChannel(dataSource);
      const dto = {
        filename: 'a.mp4',
        size_bytes: 10,
        content_type: 'video/mp4' as const,
      };

      const first = await service.initiateUpload(user.id, dto);
      const second = await service.initiateUpload(user.id, dto);

      expect(first.video.public_id).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(second.video.public_id).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(first.video.public_id).not.toBe(second.video.public_id);
    });

    it('creates nothing when the file exceeds the limit', async () => {
      const { user } = await createUserWithChannel(dataSource);

      await expect(
        service.initiateUpload(user.id, {
          filename: 'huge.mp4',
          size_bytes: 10737418241,
          content_type: 'video/mp4',
        }),
      ).rejects.toBeInstanceOf(VideoFileTooLargeException);
      expect(await videoRepository.count()).toBe(0);
    });

    it('aborts the multipart upload when the draft cannot be inserted', async () => {
      const { user } = await createUserWithChannel(dataSource);
      const abortSpy = jest.spyOn(storage, 'abortMultipartUpload');
      jest
        .spyOn(videoRepository, 'save')
        .mockRejectedValueOnce(new Error('insert failed'));

      await expect(
        service.initiateUpload(user.id, {
          filename: 'x.mp4',
          size_bytes: 10,
          content_type: 'video/mp4',
        }),
      ).rejects.toThrow('insert failed');

      expect(abortSpy).toHaveBeenCalledTimes(1);
      const [key, uploadId] = abortSpy.mock.calls[0];
      await expect(storage.listParts(key, uploadId)).rejects.toThrow();
      abortSpy.mockRestore();
    });
  });

  describe('getUploadStatus', () => {
    it('lists the part already received and signs only the missing one', async () => {
      const { user } = await createUserWithChannel(dataSource);
      const { started, file } = await startTwoPartUpload(user.id);
      await sendPart(started, file, 1);

      const status = await service.getUploadStatus(
        user.id,
        started.video.public_id,
      );

      expect(status.upload.uploadedParts?.map((p) => p.partNumber)).toEqual([
        1,
      ]);
      expect(status.upload.parts.map((p) => p.partNumber)).toEqual([2]);

      // The fresh URL for the missing part is usable (resume).
      await sendPart(status, file, 2);
    });

    it('hides the video from another user', async () => {
      const owner = await createUserWithChannel(dataSource);
      const other = await createUserWithChannel(dataSource);
      const { started } = await startTwoPartUpload(owner.user.id);

      await expect(
        service.getUploadStatus(other.user.id, started.video.public_id),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });
  });

  describe('completeUpload', () => {
    it('keeps the draft resumable when a part is missing', async () => {
      const { user } = await createUserWithChannel(dataSource);
      const { started, file } = await startTwoPartUpload(user.id);
      await sendPart(started, file, 1);

      await expect(
        service.completeUpload(user.id, started.video.public_id),
      ).rejects.toBeInstanceOf(UploadIncompleteException);

      const row = await videoRepository.findOneByOrFail({
        id: started.video.id,
      });
      expect(row.status).toBe('draft');
      expect(row.upload_id).not.toBeNull();
      expect(await queue.getJob(started.video.id)).toBeUndefined();
    });

    it('stores the file, moves to processing and enqueues process-video once', async () => {
      const { user } = await createUserWithChannel(dataSource);
      const { started, file } = await startTwoPartUpload(user.id);
      await sendPart(started, file, 1);
      await sendPart(started, file, 2);

      const completed = await service.completeUpload(
        user.id,
        started.video.public_id,
      );

      expect(completed.status).toBe('processing');
      const row = await videoRepository.findOneByOrFail({
        id: started.video.id,
      });
      expect(row.status).toBe('processing');
      expect(row.upload_id).toBeNull();
      expect((await storage.headObject(row.source_key))?.sizeBytes).toBe(
        file.length,
      );

      const job = await queue.getJob(started.video.id);
      expect(job?.name).toBe('process-video');
      expect(job?.data).toEqual({ videoId: started.video.id });
      expect(job?.opts.attempts).toBe(3);

      // Retried completion is idempotent: same job, no duplicate.
      await service.completeUpload(user.id, started.video.public_id);
      const counts = await queue.getJobCounts('waiting', 'delayed', 'active');
      expect(counts.waiting + counts.delayed + counts.active).toBe(1);
    });

    it('rejects completion of a ready video', async () => {
      const { user } = await createUserWithChannel(dataSource);
      const { started } = await startTwoPartUpload(user.id);
      await videoRepository.update(
        { id: started.video.id },
        { status: 'ready', upload_id: null },
      );

      await expect(
        service.completeUpload(user.id, started.video.public_id),
      ).rejects.toBeInstanceOf(UploadNotInProgressException);
    });

    it('hides the video from another user', async () => {
      const owner = await createUserWithChannel(dataSource);
      const other = await createUserWithChannel(dataSource);
      const { started } = await startTwoPartUpload(owner.user.id);

      await expect(
        service.completeUpload(other.user.id, started.video.public_id),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });
  });

  describe('status transitions (worker)', () => {
    const result = {
      durationSeconds: 12.5,
      metadata: {
        width: 640,
        height: 360,
        video_codec: 'h264',
        audio_codec: null,
        format_name: 'mp4',
        bit_rate: 800000,
        frame_rate: 25,
      },
      thumbnailKey: 'videos/x/thumbnail.jpg',
    };

    it('markReady moves a processing video to ready with its metadata', async () => {
      const { channel } = await createUserWithChannel(dataSource);
      const video = await createVideoRow(dataSource, channel);

      expect(await service.markReady(video.id, result)).toBe(true);

      const row = await videoRepository.findOneByOrFail({ id: video.id });
      expect(row).toMatchObject({
        status: 'ready',
        duration_seconds: 12.5,
        metadata: result.metadata,
        thumbnail_key: 'videos/x/thumbnail.jpg',
      });
    });

    it('markReady does not touch a video that is not processing', async () => {
      const { channel } = await createUserWithChannel(dataSource);
      const video = await createVideoRow(dataSource, channel, {
        status: 'failed',
      });

      expect(await service.markReady(video.id, result)).toBe(false);
      expect(
        (await videoRepository.findOneByOrFail({ id: video.id })).status,
      ).toBe('failed');
    });

    it('markFailed records the reason', async () => {
      const { channel } = await createUserWithChannel(dataSource);
      const video = await createVideoRow(dataSource, channel);

      expect(await service.markFailed(video.id, 'ffprobe failed')).toBe(true);

      const row = await videoRepository.findOneByOrFail({ id: video.id });
      expect(row.status).toBe('failed');
      expect(row.processing_error).toBe('ffprobe failed');
    });
  });

  describe('reading, streaming and download', () => {
    async function readyVideoWithSource(): Promise<{
      userId: string;
      video: Video;
      source: Buffer;
    }> {
      const { user, channel } = await createUserWithChannel(dataSource);
      const source = randomBytes(4096);
      const video = await createVideoRow(dataSource, channel, {
        status: 'ready',
        size_bytes: source.length,
        original_filename: 'Viagem à praia.mp4',
        thumbnail_key: null,
      });
      await storage.putObject(
        video.source_key,
        source,
        'video/mp4',
        source.length,
      );
      const thumbKey = `videos/${video.id}/thumbnail.jpg`;
      await storage.putObject(thumbKey, Buffer.from('jpeg'), 'image/jpeg', 4);
      await videoRepository.update(
        { id: video.id },
        { thumbnail_key: thumbKey },
      );
      return { userId: user.id, video, source };
    }

    it('serves the first 100 bytes of a ready video with 206', async () => {
      const { userId, video, source } = await readyVideoWithSource();

      const url = await service.getStreamUrl(userId, video.public_id);
      const res = await fetch(url, { headers: { Range: 'bytes=0-99' } });

      expect(res.status).toBe(206);
      const body = Buffer.from(await res.arrayBuffer());
      expect(body.length).toBe(100);
      expect(body.equals(source.subarray(0, 100))).toBe(true);
    });

    it('serves the original file as an attachment', async () => {
      const { userId, video, source } = await readyVideoWithSource();

      const url = await service.getDownloadUrl(userId, video.public_id);
      const res = await fetch(url);

      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toContain('attachment;');
      expect(Buffer.from(await res.arrayBuffer()).equals(source)).toBe(true);
    });

    it('exposes a reachable thumbnail URL in the details', async () => {
      const { userId, video } = await readyVideoWithSource();

      const { thumbnailUrl } = await service.getDetails(
        userId,
        video.public_id,
      );
      const res = await fetch(thumbnailUrl!);

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/jpeg');
    });

    it('refuses to stream a video that is still processing', async () => {
      const { user, channel } = await createUserWithChannel(dataSource);
      const video = await createVideoRow(dataSource, channel);

      await expect(
        service.getStreamUrl(user.id, video.public_id),
      ).rejects.toBeInstanceOf(VideoNotReadyException);
    });
  });
});
