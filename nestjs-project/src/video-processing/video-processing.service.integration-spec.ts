import { readFile } from 'node:fs/promises';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { ALL_ENTITIES } from '../test/test-entities';
import {
  createAudioOnlyFixture,
  createVideoFixture,
} from '../test/video-fixture';
import { createUserWithChannel, createVideoRow } from '../test/video-test-data';
import { Video } from '../videos/entities/video.entity';
import { InvalidMediaException } from './exceptions/media.exceptions';
import { VideoProcessingModule } from './video-processing.module';
import { VideoProcessingService } from './video-processing.service';

describe('VideoProcessingService (integration — DB + MinIO + FFmpeg)', () => {
  let module: TestingModule;
  let service: VideoProcessingService;
  let storage: StorageService;
  let dataSource: DataSource;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig, queueConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        BullModule.forRoot({
          connection: { host: queueConfig().host, port: queueConfig().port },
          prefix: queueConfig().prefix,
        }),
        VideoProcessingModule,
      ],
    }).compile();
    service = module.get(VideoProcessingService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
  }, 60000);

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  async function processingVideoWithSource(path: string): Promise<Video> {
    const { channel } = await createUserWithChannel(dataSource);
    const body = await readFile(path);
    const video = await createVideoRow(dataSource, channel, {
      size_bytes: body.length,
    });
    await storage.putObject(video.source_key, body, 'video/mp4', body.length);
    return video;
  }

  it('stores duration, metadata and a JPEG thumbnail, and marks the video ready', async () => {
    const video = await processingVideoWithSource(await createVideoFixture());

    expect(await service.process(video.id)).toBe('processed');

    const row = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(row.status).toBe('ready');
    expect(row.duration_seconds).toBeCloseTo(2, 0);
    expect(row.metadata).toMatchObject({
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
    });
    expect(row.thumbnail_key).toBe(`videos/${video.id}/thumbnail.jpg`);
    expect(await storage.headObject(row.thumbnail_key!)).toEqual({
      sizeBytes: expect.any(Number),
      contentType: 'image/jpeg',
    });
  }, 60000);

  it.each(['draft', 'ready'] as const)(
    'leaves a %s video untouched',
    async (status) => {
      const { channel } = await createUserWithChannel(dataSource);
      const video = await createVideoRow(dataSource, channel, { status });

      expect(await service.process(video.id)).toBe('skipped');

      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: video.id });
      expect(row.status).toBe(status);
      expect(row.thumbnail_key).toBeNull();
    },
  );

  it('rejects an audio-only source and keeps the video processing', async () => {
    const video = await processingVideoWithSource(
      await createAudioOnlyFixture(),
    );

    await expect(service.process(video.id)).rejects.toBeInstanceOf(
      InvalidMediaException,
    );

    const row = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(row.status).toBe('processing');
  }, 60000);
});
