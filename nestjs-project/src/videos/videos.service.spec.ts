import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { Video } from './entities/video.entity';
import {
  ChannelNotFoundException,
  VideoFileTooLargeException,
} from './exceptions/video.exceptions';
import { VideosService } from './videos.service';

const MIB = 1024 * 1024;
const CONFIG = {
  uploadMaxSizeBytes: 10737418240,
  uploadPartSizeBytes: 64 * MIB,
  uploadUrlExpirationSeconds: 21600,
  streamUrlExpirationSeconds: 3600,
  processingAttempts: 3,
  processingBackoffMs: 5000,
};

function uniqueViolation(column: string): QueryFailedError {
  const err = new QueryFailedError('INSERT', [], new Error('duplicate'));
  Object.assign(err, {
    code: '23505',
    detail: `Key (${column})=(x) already exists.`,
  });
  return err;
}

describe('VideosService', () => {
  let service: VideosService;
  const videoRepository = {
    create: jest.fn((v: Partial<Video>) => v as Video),
    save: jest.fn(),
  };
  const channelsService = { findByUserId: jest.fn() };
  const storageService = {
    createMultipartUpload: jest.fn(),
    presignUploadParts: jest.fn(),
    abortMultipartUpload: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    videoRepository.create.mockImplementation(
      (v: Partial<Video>) => v as Video,
    );
    videoRepository.save.mockImplementation((v: Video) => Promise.resolve(v));
    channelsService.findByUserId.mockResolvedValue({ id: 'channel-1' });
    storageService.createMultipartUpload.mockResolvedValue('upload-1');
    storageService.presignUploadParts.mockImplementation(
      (_key: string, _uploadId: string, parts: number[]) =>
        Promise.resolve(parts.map((n) => ({ partNumber: n, url: `u${n}` }))),
    );

    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: videoRepository },
        { provide: ChannelsService, useValue: channelsService },
        { provide: StorageService, useValue: storageService },
        { provide: videoConfig.KEY, useValue: CONFIG },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  describe('initiateUpload', () => {
    const dto = {
      filename: 'Minhas Férias.final.mp4',
      size_bytes: 150 * MIB,
      content_type: 'video/mp4' as const,
    };

    it('creates a draft with the part count and returns one URL per part', async () => {
      const result = await service.initiateUpload('user-1', dto);

      expect(result.video).toMatchObject({
        channel_id: 'channel-1',
        status: 'draft',
        title: 'Minhas Férias.final',
        original_filename: dto.filename,
        size_bytes: 150 * MIB,
        upload_id: 'upload-1',
        part_size_bytes: 64 * MIB,
        part_count: 3,
      });
      expect(result.video.source_key).toBe(`videos/${result.video.id}/source`);
      expect(result.video.public_id).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(storageService.presignUploadParts).toHaveBeenCalledWith(
        result.video.source_key,
        'upload-1',
        [1, 2, 3],
        21600,
      );
      expect(result.upload.parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
      expect(result.upload.partCount).toBe(3);
    });

    it('accepts exactly the maximum size', async () => {
      const result = await service.initiateUpload('user-1', {
        ...dto,
        size_bytes: CONFIG.uploadMaxSizeBytes,
      });

      expect(result.video.part_count).toBe(160);
    });

    it('rejects a file above the maximum size without touching the storage', async () => {
      await expect(
        service.initiateUpload('user-1', {
          ...dto,
          size_bytes: CONFIG.uploadMaxSizeBytes + 1,
        }),
      ).rejects.toBeInstanceOf(VideoFileTooLargeException);
      expect(storageService.createMultipartUpload).not.toHaveBeenCalled();
      expect(videoRepository.save).not.toHaveBeenCalled();
    });

    it('rejects a user without channel', async () => {
      channelsService.findByUserId.mockResolvedValue(null);

      await expect(
        service.initiateUpload('user-1', dto),
      ).rejects.toBeInstanceOf(ChannelNotFoundException);
      expect(storageService.createMultipartUpload).not.toHaveBeenCalled();
    });

    it('uses the explicit title when provided', async () => {
      const result = await service.initiateUpload('user-1', {
        ...dto,
        title: 'Viagem',
      });

      expect(result.video.title).toBe('Viagem');
    });

    it('regenerates the public id after a unique collision', async () => {
      videoRepository.save
        .mockRejectedValueOnce(uniqueViolation('public_id'))
        .mockImplementationOnce((v: Video) => Promise.resolve(v));

      const result = await service.initiateUpload('user-1', dto);

      expect(videoRepository.save).toHaveBeenCalledTimes(2);
      const [first] = videoRepository.save.mock.calls[0] as [Video];
      const [second] = videoRepository.save.mock.calls[1] as [Video];
      expect(first.public_id).not.toBe(second.public_id);
      expect(result.video.public_id).toBe(second.public_id);
      expect(storageService.abortMultipartUpload).not.toHaveBeenCalled();
    });

    it('aborts the multipart upload and rethrows when the insert fails', async () => {
      const failure = new Error('database down');
      videoRepository.save.mockRejectedValue(failure);

      await expect(service.initiateUpload('user-1', dto)).rejects.toBe(failure);
      expect(storageService.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/source$/),
        'upload-1',
      );
      expect(storageService.presignUploadParts).not.toHaveBeenCalled();
    });

    it('gives up after repeated public id collisions and aborts', async () => {
      videoRepository.save.mockRejectedValue(uniqueViolation('public_id'));

      await expect(
        service.initiateUpload('user-1', dto),
      ).rejects.toBeInstanceOf(QueryFailedError);
      expect(videoRepository.save).toHaveBeenCalledTimes(5);
      expect(storageService.abortMultipartUpload).toHaveBeenCalledTimes(1);
    });
  });
});
