import { Module } from '@nestjs/common';
import { rootModules } from './root-modules';
import { UsersModule } from './users/users.module';
import { VideoProcessingModule } from './video-processing/video-processing.module';
import { VideoProcessingProcessor } from './video-processing/video-processing.processor';
import { VideosModule } from './videos/videos.module';

/**
 * Root module of the video worker process (phase-03-videos/TD-07): no HTTP,
 * same config/DB/queue wiring as the API, plus the queue consumer.
 * `UsersModule` registers the `User` entity, required by the Channel ↔ User
 * relation that `Video` → `Channel` pulls into the TypeORM metadata.
 */
@Module({
  imports: [...rootModules, UsersModule, VideosModule, VideoProcessingModule],
  providers: [VideoProcessingProcessor],
})
export class WorkerModule {}
