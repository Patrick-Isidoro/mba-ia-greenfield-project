import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { Video } from './entities/video.entity';
import {
  ChannelNotFoundException,
  UploadIncompleteException,
  UploadNotInProgressException,
  VideoFileTooLargeException,
  VideoNotFoundException,
  VideoNotReadyException,
} from './exceptions/video.exceptions';
import { VIDEO_PROCESSING_QUEUE } from './videos.constants';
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
    findOne: jest.fn(),
    update: jest.fn(),
  };
  const queue = { add: jest.fn() };
  const channelsService = { findByUserId: jest.fn() };
  const storageService = {
    createMultipartUpload: jest.fn(),
    presignUploadParts: jest.fn(),
    presignGetObject: jest.fn(),
    abortMultipartUpload: jest.fn(),
    listParts: jest.fn(),
    completeMultipartUpload: jest.fn(),
    headObject: jest.fn(),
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
        { provide: getQueueToken(VIDEO_PROCESSING_QUEUE), useValue: queue },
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

  function storedVideo(overrides: Partial<Video> = {}): Video {
    return {
      id: 'video-1',
      public_id: 'abcdefghijk',
      channel_id: 'channel-1',
      status: 'draft',
      source_key: 'videos/video-1/source',
      upload_id: 'upload-1',
      size_bytes: 12 * MIB,
      part_size_bytes: 5 * MIB,
      part_count: 3,
      ...overrides,
    } as Video;
  }

  const part = (n: number, size: number) => ({
    partNumber: n,
    etag: `"e${n}"`,
    sizeBytes: size,
  });
  const allParts = [part(1, 5 * MIB), part(2, 5 * MIB), part(3, 2 * MIB)];

  describe('getUploadStatus', () => {
    it('lists uploaded parts and signs only the missing ones', async () => {
      videoRepository.findOne.mockResolvedValue(storedVideo());
      storageService.listParts.mockResolvedValue([part(1, 5 * MIB)]);

      const result = await service.getUploadStatus('user-1', 'abcdefghijk');

      expect(storageService.presignUploadParts).toHaveBeenCalledWith(
        'videos/video-1/source',
        'upload-1',
        [2, 3],
        21600,
      );
      expect(result.upload.uploadedParts).toEqual([part(1, 5 * MIB)]);
      expect(result.upload.parts.map((p) => p.partNumber)).toEqual([2, 3]);
    });

    it('looks the video up by public id within the caller channel', async () => {
      videoRepository.findOne.mockResolvedValue(storedVideo());
      storageService.listParts.mockResolvedValue([]);

      await service.getUploadStatus('user-1', 'abcdefghijk');

      expect(videoRepository.findOne).toHaveBeenCalledWith({
        where: { public_id: 'abcdefghijk', channel: { user_id: 'user-1' } },
      });
    });

    it('rejects an unknown or foreign video', async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(
        service.getUploadStatus('user-1', 'abcdefghijk'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it.each(['processing', 'ready', 'failed'] as const)(
      'rejects a video in %s',
      async (status) => {
        videoRepository.findOne.mockResolvedValue(storedVideo({ status }));

        await expect(
          service.getUploadStatus('user-1', 'abcdefghijk'),
        ).rejects.toBeInstanceOf(UploadNotInProgressException);
      },
    );
  });

  describe('completeUpload', () => {
    beforeEach(() => {
      videoRepository.findOne.mockResolvedValue(storedVideo());
      storageService.listParts.mockResolvedValue(allParts);
      storageService.headObject.mockResolvedValue({
        sizeBytes: 12 * MIB,
        contentType: 'video/mp4',
      });
      videoRepository.update.mockResolvedValue({ affected: 1 });
    });

    it('completes the multipart upload, moves to processing and then enqueues', async () => {
      const order: string[] = [];
      storageService.completeMultipartUpload.mockImplementation(() => {
        order.push('complete');
        return Promise.resolve();
      });
      videoRepository.update.mockImplementation(() => {
        order.push('update');
        return Promise.resolve({ affected: 1 });
      });
      queue.add.mockImplementation(() => {
        order.push('enqueue');
        return Promise.resolve();
      });

      const video = await service.completeUpload('user-1', 'abcdefghijk');

      expect(order).toEqual(['complete', 'update', 'enqueue']);
      expect(video.status).toBe('processing');
      expect(video.upload_id).toBeNull();
      expect(videoRepository.update).toHaveBeenCalledWith(
        { id: 'video-1', status: 'draft' },
        { status: 'processing', upload_id: null },
      );
      expect(queue.add).toHaveBeenCalledWith(
        'process-video',
        { videoId: 'video-1' },
        expect.objectContaining({
          jobId: 'video-1',
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
        }),
      );
    });

    it('rejects when a part is missing and keeps the draft', async () => {
      storageService.listParts.mockResolvedValue([allParts[0], allParts[2]]);

      await expect(
        service.completeUpload('user-1', 'abcdefghijk'),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
      expect(storageService.completeMultipartUpload).not.toHaveBeenCalled();
      expect(videoRepository.update).not.toHaveBeenCalled();
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('rejects when the received bytes differ from the declared size', async () => {
      storageService.listParts.mockResolvedValue([
        allParts[0],
        allParts[1],
        part(3, MIB),
      ]);

      await expect(
        service.completeUpload('user-1', 'abcdefghijk'),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
    });

    it('only re-enqueues when the video is already processing', async () => {
      videoRepository.findOne.mockResolvedValue(
        storedVideo({ status: 'processing', upload_id: null }),
      );

      const video = await service.completeUpload('user-1', 'abcdefghijk');

      expect(video.status).toBe('processing');
      expect(storageService.completeMultipartUpload).not.toHaveBeenCalled();
      expect(queue.add).toHaveBeenCalledWith(
        'process-video',
        { videoId: 'video-1' },
        expect.objectContaining({ jobId: 'video-1' }),
      );
    });

    it.each(['ready', 'failed'] as const)(
      'rejects a video in %s',
      async (status) => {
        videoRepository.findOne.mockResolvedValue(storedVideo({ status }));

        await expect(
          service.completeUpload('user-1', 'abcdefghijk'),
        ).rejects.toBeInstanceOf(UploadNotInProgressException);
      },
    );
  });

  describe('reading, streaming and download', () => {
    beforeEach(() => {
      storageService.presignGetObject.mockResolvedValue('https://signed');
    });

    it('returns details with a presigned thumbnail URL', async () => {
      videoRepository.findOne.mockResolvedValue(
        storedVideo({
          status: 'ready',
          thumbnail_key: 'videos/video-1/thumbnail.jpg',
        }),
      );

      const details = await service.getDetails('user-1', 'abcdefghijk');

      expect(details.thumbnailUrl).toBe('https://signed');
      expect(storageService.presignGetObject).toHaveBeenCalledWith(
        'videos/video-1/thumbnail.jpg',
        { expiresIn: 3600, audience: 'public' },
      );
    });

    it('returns a null thumbnail URL before processing', async () => {
      videoRepository.findOne.mockResolvedValue(
        storedVideo({ thumbnail_key: null }),
      );

      const details = await service.getDetails('user-1', 'abcdefghijk');

      expect(details.thumbnailUrl).toBeNull();
      expect(storageService.presignGetObject).not.toHaveBeenCalled();
    });

    it('signs a public stream URL for a ready video', async () => {
      videoRepository.findOne.mockResolvedValue(
        storedVideo({ status: 'ready' }),
      );

      expect(await service.getStreamUrl('user-1', 'abcdefghijk')).toBe(
        'https://signed',
      );
      expect(storageService.presignGetObject).toHaveBeenCalledWith(
        'videos/video-1/source',
        { expiresIn: 3600, audience: 'public' },
      );
    });

    it('signs the download URL with the original filename', async () => {
      videoRepository.findOne.mockResolvedValue(
        storedVideo({ status: 'ready', original_filename: 'trip.mp4' }),
      );

      await service.getDownloadUrl('user-1', 'abcdefghijk');

      expect(storageService.presignGetObject).toHaveBeenCalledWith(
        'videos/video-1/source',
        { expiresIn: 3600, audience: 'public', downloadFilename: 'trip.mp4' },
      );
    });

    it.each(['draft', 'processing', 'failed'] as const)(
      'refuses to stream or download a %s video',
      async (status) => {
        videoRepository.findOne.mockResolvedValue(storedVideo({ status }));

        await expect(
          service.getStreamUrl('user-1', 'abcdefghijk'),
        ).rejects.toBeInstanceOf(VideoNotReadyException);
        await expect(
          service.getDownloadUrl('user-1', 'abcdefghijk'),
        ).rejects.toBeInstanceOf(VideoNotReadyException);
      },
    );

    it('returns 404-mapped errors for another channel', async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(
        service.getDetails('user-2', 'abcdefghijk'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
      await expect(
        service.getStreamUrl('user-2', 'abcdefghijk'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });
  });
});
