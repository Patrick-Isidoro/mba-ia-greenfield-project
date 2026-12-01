import { randomBytes } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ChannelsModule } from '../channels/channels.module';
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
import { createUserWithChannel } from '../test/video-test-data';
import { Video } from './entities/video.entity';
import { VideoFileTooLargeException } from './exceptions/video.exceptions';
import { VideosService } from './videos.service';

const MIB = 1024 * 1024;

describe('VideosService (integration — DB + MinIO)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        TypeOrmModule.forFeature([Video]),
        ChannelsModule,
        StorageModule,
      ],
      providers: [VideosService],
    }).compile();
    service = module.get(VideosService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
  }, 30000);

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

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
});
