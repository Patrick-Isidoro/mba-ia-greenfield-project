import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { Test } from '@nestjs/testing';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import type { Video } from '../videos/entities/video.entity';
import { VideosService } from '../videos/videos.service';
import { InvalidMediaException } from './exceptions/media.exceptions';
import { FfmpegService } from './ffmpeg.service';
import { VideoProcessingService } from './video-processing.service';

const probeOutput = {
  format: { duration: '10', format_name: 'mp4' },
  streams: [
    { codec_type: 'video', codec_name: 'h264', width: 640, height: 360 },
  ],
};

describe('VideoProcessingService', () => {
  let service: VideoProcessingService;
  const order: string[] = [];
  let framePath = '';
  const videosService = {
    findForProcessing: jest.fn(),
    markReady: jest.fn(),
  };
  const storageService = {
    presignGetObject: jest.fn(),
    putObject: jest.fn(),
  };
  const ffmpegService = { probe: jest.fn(), extractFrame: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    order.length = 0;
    videosService.findForProcessing.mockResolvedValue({
      id: 'video-1',
      status: 'processing',
      source_key: 'videos/video-1/source',
    } as Video);
    storageService.presignGetObject.mockResolvedValue('http://minio/src');
    ffmpegService.probe.mockImplementation(() => {
      order.push('probe');
      return Promise.resolve(probeOutput);
    });
    ffmpegService.extractFrame.mockImplementation(
      async (_in: string, _at: number, out: string) => {
        order.push('frame');
        framePath = out;
        await writeFile(out, 'jpeg-bytes');
      },
    );
    storageService.putObject.mockImplementation(() => {
      order.push('upload');
      return Promise.resolve();
    });
    videosService.markReady.mockImplementation(() => {
      order.push('ready');
      return Promise.resolve(true);
    });

    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingService,
        { provide: VideosService, useValue: videosService },
        { provide: StorageService, useValue: storageService },
        { provide: FfmpegService, useValue: ffmpegService },
        {
          provide: videoConfig.KEY,
          useValue: { streamUrlExpirationSeconds: 3600 },
        },
      ],
    }).compile();
    service = module.get(VideoProcessingService);
  });

  it('probes, renders the frame at 10%, uploads the thumbnail and marks ready', async () => {
    const outcome = await service.process('video-1');

    expect(outcome).toBe('processed');
    expect(order).toEqual(['probe', 'frame', 'upload', 'ready']);
    expect(storageService.presignGetObject).toHaveBeenCalledWith(
      'videos/video-1/source',
      { expiresIn: 3600, audience: 'internal' },
    );
    expect(ffmpegService.extractFrame).toHaveBeenCalledWith(
      'http://minio/src',
      1,
      expect.any(String),
    );
    expect(storageService.putObject).toHaveBeenCalledWith(
      'videos/video-1/thumbnail.jpg',
      Buffer.from('jpeg-bytes'),
      'image/jpeg',
      10,
    );
    expect(videosService.markReady).toHaveBeenCalledWith('video-1', {
      durationSeconds: 10,
      metadata: expect.objectContaining({ width: 640, height: 360 }),
      thumbnailKey: 'videos/video-1/thumbnail.jpg',
    });
    expect(existsSync(framePath)).toBe(false);
  });

  it.each(['draft', 'ready', 'failed'])(
    'skips a video in %s without touching the media',
    async (status) => {
      videosService.findForProcessing.mockResolvedValue({
        id: 'video-1',
        status,
      } as Video);

      expect(await service.process('video-1')).toBe('skipped');
      expect(ffmpegService.probe).not.toHaveBeenCalled();
      expect(videosService.markReady).not.toHaveBeenCalled();
    },
  );

  it('skips a missing video', async () => {
    videosService.findForProcessing.mockResolvedValue(null);

    expect(await service.process('gone')).toBe('skipped');
  });

  it('propagates InvalidMediaException without marking the video', async () => {
    ffmpegService.probe.mockResolvedValue({
      format: { duration: '2' },
      streams: [{ codec_type: 'audio', codec_name: 'aac' }],
    });

    await expect(service.process('video-1')).rejects.toBeInstanceOf(
      InvalidMediaException,
    );
    expect(videosService.markReady).not.toHaveBeenCalled();
  });

  it('removes the temporary thumbnail when the upload fails', async () => {
    storageService.putObject.mockRejectedValue(new Error('storage down'));

    await expect(service.process('video-1')).rejects.toThrow('storage down');
    expect(existsSync(framePath)).toBe(false);
    expect(videosService.markReady).not.toHaveBeenCalled();
  });
});
