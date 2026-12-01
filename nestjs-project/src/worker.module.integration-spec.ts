import { HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AppModule } from './app.module';
import { VideoProcessingProcessor } from './video-processing/video-processing.processor';
import { VIDEO_PROCESSING_QUEUE } from './videos/videos.constants';
import { WorkerModule } from './worker.module';

describe('WorkerModule (integration)', () => {
  it('boots without HTTP and starts a worker on the video-processing queue', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    try {
      await module.init();
      const { worker } = module.get(VideoProcessingProcessor);
      await worker.waitUntilReady();

      expect(worker.name).toBe(VIDEO_PROCESSING_QUEUE);
      expect(worker.isRunning()).toBe(true);
      expect(module.get(HttpAdapterHost).httpAdapter).toBeUndefined();
    } finally {
      await module.close();
    }
  }, 60000);

  it('keeps the API (AppModule) free of queue consumers', async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    try {
      expect(() =>
        module.get(VideoProcessingProcessor, { strict: false }),
      ).toThrow();
    } finally {
      await module.close();
    }
  }, 60000);
});
