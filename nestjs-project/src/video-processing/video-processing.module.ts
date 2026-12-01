import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { VideosModule } from '../videos/videos.module';
import { FfmpegService } from './ffmpeg.service';
import { VideoProcessingService } from './video-processing.service';

@Module({
  imports: [VideosModule, StorageModule],
  providers: [FfmpegService, VideoProcessingService],
  exports: [VideoProcessingService],
})
export class VideoProcessingModule {}
