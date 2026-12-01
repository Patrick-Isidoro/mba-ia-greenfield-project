import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { VIDEO_PROCESSING_QUEUE } from './videos/videos.constants';
import { WorkerModule } from './worker.module';

/** Entrypoint of the `video-worker` container: consumes `video-processing`. */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  Logger.log(
    `Video worker consuming queue "${VIDEO_PROCESSING_QUEUE}"`,
    'VideoWorker',
  );
}
void bootstrap();
